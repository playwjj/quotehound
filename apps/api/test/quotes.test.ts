import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
const BANK = { label: 'USD', currency: 'USD', beneficiary: 'Test Shop Ltd', bankName: 'Bank 银行', accountNumber: '123-456', swift: 'ABCDEF' };
before(async () => {
  ctx = await startApp('quotes');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('PUT', '/api/admin/settings', { companyName: '测试工厂 Test Factory', bankAccounts: [BANK] });
  await admin.ok('POST', '/api/admin/products', product({ hsCode: '7318.15', originCountry: 'China', netWeightKg: '0.25', translations: { zh: { name: '钢螺栓' } } }));
});
after(() => ctx?.stop());

const inquire = (over: Record<string, unknown> = {}, c = guest) =>
  c.ok('POST', '/api/inquiries', { email: 'Buyer@Acme.test', company: 'Acme <b>', items: [{ slug: 'steel-bolt', qty: 1000 }], utm: { source: 'fair' }, ...over });
const idOf = async (number: string) => (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id as number;
const body = (q: any, over: Record<string, unknown> = {}) => ({
  currency: 'USD', incoterm: 'FOB', destination: 'Ningbo', taxInclusive: false, discount: '100', freight: '80', duty: null, validUntil: '2099-01-01', sellerNote: 'Lead time 20 days',
  lines: q.lines.map((l: any) => ({ ...l, unitPrice: '2.35', discount: '0', taxRate: '0' })), send: true, revision: q.revision, ...over,
});
async function quoted(over: Record<string, unknown> = {}) {
  const { number, token } = await inquire();
  const id = await idOf(number);
  const q = await admin.ok('PUT', `/api/admin/quotes/${id}`, body(await admin.ok('GET', `/api/admin/quotes/${id}`), over));
  return { id, token, q };
}
async function accepted() {
  const r = await quoted();
  await guest.ok('POST', `/api/quotes/${r.token}/accept`, { revision: 1 });
  return r;
}
const pi = (quoteId: number, over = {}) => ({
  quoteId, bankAccounts: [0], terms: [{ label: 'Deposit', kind: 'percent', value: '30', dueDate: '2020-01-01' }, { label: 'Balance', kind: 'balance', dueDate: '2099-01-01' }], ...over,
});
const pay = (termId: number, amount: string, over = {}) => ({ termId, amount, currency: 'USD', paidAt: '2026-01-05', ...over });

test('inquiry checks MOQ and availability, and tells both sides', async () => {
  const low = await guest.req('POST', '/api/inquiries', { email: 'a@b.co', items: [{ slug: 'steel-bolt', qty: 99 }] });
  assert.deepEqual([low.status, low.body.code, low.body.moq], [400, 'below_moq', 100]);
  assert.equal((await guest.req('POST', '/api/inquiries', { email: 'a@b.co', items: [{ slug: 'gone', qty: 1 }] })).body.code, 'unavailable');
  assert.equal((await guest.req('POST', '/api/inquiries', { email: 'nope', items: [{ slug: 'steel-bolt', qty: 100 }] })).status, 400);
  const { number, token } = await inquire({ locale: 'zh' });
  assert.match(number, /^Q-\d{4}-\d{4}$/);
  const view = await guest.ok('GET', `/api/quotes/${token}`);
  assert.equal(view.lines[0].productName, '钢螺栓');
  assert.equal(view.lines[0].inquiryUnitPrice, '2.5000');
  assert.equal(view.totals, null);
  const mails = await ctx.db.selectFrom('emails').selectAll().orderBy('id', 'desc').limit(2).execute();
  assert.deepEqual(mails.map((m) => m.recipient).sort(), ['boss@shop.test', 'buyer@acme.test']);
  assert.ok(mails.some((m) => m.html.includes(`http://shop.test/zh/quotes/${token}`)));
  assert.ok(mails.every((m) => !m.html.includes('Acme <b>')), 'buyer text is escaped');
  // Honeypot answers normally but stores nothing.
  assert.equal((await guest.ok('POST', '/api/inquiries', { email: 'bot@x.co', website: 'x', items: [{ slug: 'steel-bolt', qty: 100 }] })).number, '');
});

test('a draft stays private; sending publishes it with computed totals', async () => {
  const { number, token } = await inquire();
  const id = await idOf(number);
  const fresh = await admin.ok('GET', `/api/admin/quotes/${id}`);
  const draft = await admin.ok('PUT', `/api/admin/quotes/${id}`, body(fresh, { send: false, internalNote: 'margin 12%' }));
  assert.equal(draft.totals.total, '2330.0000');
  const hidden = await guest.ok('GET', `/api/quotes/${token}`);
  assert.deepEqual([hidden.totals, hidden.lines[0].quotedUnitPrice, hidden.sellerNote, hidden.validUntil], [null, null, null, null]);
  assert.equal((await guest.req('GET', `/api/quotes/${token}/pdf`)).status, 404);
  assert.equal((await guest.req('POST', `/api/quotes/${token}/accept`, { revision: 1 })).status, 409);

  const noPrice = body(draft);
  noPrice.lines[0].unitPrice = null as never;
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${id}`, noPrice)).status, 400);
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(draft));
  const open = await guest.ok('GET', `/api/quotes/${token}`);
  assert.equal(open.status, 'quoted');
  assert.equal(open.totals.total, '2330.0000'); // 1000 x 2.35 - 100 + 80
  assert.ok(!JSON.stringify(open).includes('margin'), 'internal note never reaches the buyer');
  const pdf = await guest.req('GET', `/api/quotes/${token}/pdf?lang=zh`);
  assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await guest.req('GET', `/api/quotes/${token.slice(0, -1)}`)).status, 404);
});

test('buyers accept the revision they saw, once', async () => {
  const { id, token, q } = await quoted();
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(q, { discount: '0' }));
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${id}`, body(q))).status, 409, 'stale editor');
  const stale = await guest.req('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  assert.deepEqual([stale.status, stale.body.code], [409, 'revised']);
  const both = await Promise.all([1, 2, 3].map(() => guest.req('POST', `/api/quotes/${token}/accept`, { revision: 2 })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await guest.req('POST', `/api/quotes/${token}/decline`, { revision: 2 })).status, 409);
});

test('expired quotations cannot be accepted but can be quoted again', async () => {
  const { id, token } = await quoted();
  await ctx.db.updateTable('quote_requests').set({ valid_until: '2020-01-01' }).where('id', '=', id).execute();
  assert.equal((await guest.req('POST', `/api/quotes/${token}/accept`, { revision: 1 })).status, 409);
  const q = await admin.ok('GET', `/api/admin/quotes/${id}`);
  assert.equal(q.status, 'expired');
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${id}`, body(q, { validUntil: '2020-01-01' }))).status, 400);
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(q));
  await guest.ok('POST', `/api/quotes/${token}/decline`, { revision: 2, reason: 'too expensive' });
  const done = await admin.ok('GET', `/api/admin/quotes/${id}`);
  assert.deepEqual(done.events.map((e: any) => e.type), ['submitted', 'quoted', 'expired', 'quoted', 'declined']);
  assert.equal(done.events.at(-1).data.reason, 'too expensive');
});

test('proforma, payments, commercial invoice: one amount, frozen', async () => {
  const { id, token } = await quoted();
  assert.equal((await admin.req('POST', '/api/admin/invoices/proforma', pi(id))).status, 409, 'not accepted yet');
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  assert.equal((await admin.req('POST', '/api/admin/invoices/proforma', pi(id, { bankAccounts: [] }))).status, 400);
  assert.equal((await admin.req('POST', '/api/admin/invoices/proforma', pi(id, { terms: [{ label: 'D', kind: 'percent', value: '30' }] }))).status, 400);
  const two = await Promise.all([1, 2].map(() => admin.req('POST', '/api/admin/invoices/proforma', pi(id))));
  assert.deepEqual(two.map((r) => r.status).sort(), [201, 409]);
  const invId = two.find((r) => r.status === 201)!.body.id;
  let inv = await admin.ok('GET', `/api/admin/invoices/${invId}`);
  assert.deepEqual(inv.terms.map((t: any) => [t.amount, t.status, t.overdue]), [['699.0000', 'unpaid', true], ['1631.0000', 'unpaid', false]]);
  assert.equal((await admin.ok('GET', '/api/admin/invoices?payment=overdue')).total, 1);

  // Later changes to settings do not reach issued documents.
  await admin.ok('PUT', '/api/admin/settings', { companyName: 'Renamed', bankAccounts: [] });
  const again = await admin.ok('GET', `/api/admin/invoices/${invId}`);
  assert.equal(again.snapshot.seller.name, '测试工厂 Test Factory');
  assert.equal(again.snapshot.bankAccounts[0].accountNumber, '123-456');
  await admin.ok('PUT', '/api/admin/settings', { companyName: 'Test Factory', bankAccounts: [BANK] });
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${id}`, body(await admin.ok('GET', `/api/admin/quotes/${id}`)))).status, 409, 'invoiced quote is locked');

  const [dep, bal] = inv.terms;
  const url = `/api/admin/invoices/${invId}/payments`;
  assert.equal((await admin.req('POST', url, pay(dep.id, '700'))).status, 400, 'more than outstanding');
  inv = await admin.ok('POST', url, pay(dep.id, '300'));
  assert.deepEqual([inv.terms[0].status, inv.terms[0].overdue, inv.paymentStatus], ['partial', true, 'partial']);
  assert.equal((await admin.req('POST', url, pay(dep.id, '370', { currency: 'EUR' }))).status, 400, 'needs applied amount');
  inv = await admin.ok('POST', url, pay(dep.id, '370', { currency: 'EUR', appliedAmount: '399' }));
  assert.deepEqual([inv.terms[0].status, inv.terms[0].overdue, inv.paid], ['paid', false, '699.0000']);
  assert.equal((await admin.req('POST', `/api/admin/invoices/${invId}/void`, { reason: 'x' })).status, 409, 'has payments');
  const race = await Promise.all([1, 2].map(() => admin.req('POST', url, pay(bal.id, '1631'))));
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 400], 'no double booking');

  const customs = await admin.ok('GET', `/api/admin/quotes/${id}/customs-defaults`);
  assert.deepEqual([customs[0].hsCode, customs[0].netWeightKg], ['7318.15', '250']);
  const ci = await admin.ok('POST', '/api/admin/invoices/commercial', { quoteId: id, customs });
  const quote = await guest.ok('GET', `/api/quotes/${token}`);
  assert.deepEqual(quote.invoices.map((i: any) => i.total), [quote.totals.total, quote.totals.total], 'quote = PI = CI');
  assert.equal(quote.invoices[0].terms[1].status, 'paid');
  for (const i of quote.invoices) assert.equal((await guest.req('GET', `/api/quotes/${token}/invoices/${i.id}/pdf`)).bytes.subarray(0, 5).toString(), '%PDF-');
  const other = await quoted();
  assert.equal((await guest.req('GET', `/api/quotes/${other.token}/invoices/${ci.id}/pdf`)).status, 404, 'token opens only its own invoices');

  const last = (await admin.ok('GET', `/api/admin/invoices/${invId}`)).payments.at(-1);
  await admin.ok('DELETE', `/api/admin/payments/${last.id}`);
  assert.equal((await admin.ok('GET', `/api/admin/invoices/${invId}`)).terms[1].status, 'unpaid');
});

test('voided invoices disappear for the buyer and free the quotation', async () => {
  const { id, token } = await accepted();
  const inv = await admin.ok('POST', '/api/admin/invoices/proforma', pi(id));
  await admin.ok('POST', `/api/admin/invoices/${inv.id}/void`, { reason: 'wrong bank' });
  assert.equal((await guest.ok('GET', `/api/quotes/${token}`)).invoices.length, 0);
  assert.equal((await guest.req('GET', `/api/quotes/${token}/invoices/${inv.id}/pdf`)).status, 404);
  const next = await admin.ok('POST', '/api/admin/invoices/proforma', pi(id));
  const numbers = (await admin.ok('GET', `/api/admin/quotes/${id}`)).adminInvoices.map((i: any) => i.number);
  assert.equal(new Set(numbers).size, 2);
  await admin.ok('POST', `/api/admin/invoices/${next.id}/void`, { reason: 'requote' });
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(await admin.ok('GET', `/api/admin/quotes/${id}`)));
});

test('payment reminders go out once per term to the buyer', async () => {
  const { InvoicesService } = await import('../src/invoices/invoices.service');
  const { id } = await accepted();
  await admin.ok('POST', '/api/admin/invoices/proforma', pi(id));
  const count = async () => (await ctx.db.selectFrom('emails').select('id').where('subject', 'like', '%overdue%').execute()).length;
  const before = await count();
  await ctx.app.get(InvoicesService).sendReminders();
  assert.equal(await count(), before + 1);
  assert.equal(await ctx.app.get(InvoicesService).sendReminders(), 0);
});

test('customers see only their own quotations', async () => {
  const a = ctx.client();
  const b = ctx.client();
  await a.ok('POST', '/api/auth/register', { email: 'a@buyer.test', password: 'long enough 1' });
  await b.ok('POST', '/api/auth/register', { email: 'buyer@acme.test', password: 'long enough 1' });
  const { number, token } = await inquire({ email: 'a@buyer.test' }, a);
  assert.deepEqual((await a.ok('GET', '/api/account/quotes')).data.map((q: any) => q.number), [number]);
  // Same email as the guest inquiries above: an unverified address must not unlock them.
  assert.equal((await b.ok('GET', '/api/account/quotes')).total, 0);
  assert.equal((await guest.req('GET', '/api/account/quotes')).status, 401);
  // Reorder: the lines of one's own quotation only.
  assert.ok((await a.ok('GET', `/api/account/quotes/${token}/items`)).every((l: any) => l.slug && l.qty > 0));
  assert.ok((await a.ok('GET', `/api/account/quotes/${token}/items`)).length > 0);
  assert.deepEqual(await b.ok('GET', `/api/account/quotes/${token}/items`), []);
});
