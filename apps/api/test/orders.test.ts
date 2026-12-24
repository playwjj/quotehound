import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
const PASSWORD = 'correct horse 9';
before(async () => {
  ctx = await startApp('orders');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'T', bankName: 'B', accountNumber: '1' }] });
  await admin.ok('POST', '/api/admin/products', product());
});
after(() => ctx?.stop());

const get = (id: number) => admin.ok('GET', `/api/admin/quotes/${id}`);
const send = async (id: number, over: Record<string, unknown> = {}) => {
  const q = await get(id);
  return admin.req('PUT', `/api/admin/quotes/${id}`, {
    currency: 'USD', incoterm: 'FOB', destination: 'Ningbo', taxInclusive: false, discount: null, freight: null, duty: null, validUntil: '2099-01-01',
    lines: q.lines.map((l: any) => ({ ...l, unitPrice: '2.35', discount: '0', taxRate: '0' })), send: true, revision: q.revision, ...over,
  });
};
async function quoted(over: Record<string, unknown> = {}) {
  const { number, token } = await guest.ok('POST', '/api/inquiries', { email: 'buyer@acme.test', company: 'Acme', items: [{ slug: 'steel-bolt', qty: 1000 }], ...over });
  const id = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id as number;
  assert.equal((await send(id)).status, 200);
  return { id, number: number as string, token: token as string };
}
const mails = (to: string) => ctx.db.selectFrom('emails').selectAll().where('recipient', '=', to).orderBy('id', 'desc').execute();
const listed = async (view: string, id: number) => (await admin.ok('GET', `/api/admin/quotes?view=${view}&pageSize=200`)).data.find((r: any) => r.id === id);
const progress = (over: Record<string, unknown> = {}) => ({ stage: 'production', shipOn: '2099-03-01', arriveOn: '', carrier: '', trackingNumber: '', trackingUrl: '', notify: false, ...over });

test('progress of an accepted order: staff enter it, the buyer sees it', async () => {
  const { id, token } = await quoted();
  const put = (over = {}, c = admin) => c.req('PUT', `/api/admin/quotes/${id}/progress`, progress(over));
  assert.equal((await put()).status, 409, 'not accepted yet');
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  assert.equal((await guest.ok('GET', `/api/quotes/${token}`)).progress, null);
  assert.ok(await listed('orders', id));

  const before = (await mails('buyer@acme.test')).length;
  assert.equal((await put()).status, 200);
  assert.equal((await mails('buyer@acme.test')).length, before, 'no mail unless asked for');
  assert.equal((await guest.ok('GET', `/api/quotes/${token}`)).progress.stage, 'production');
  assert.equal((await send(id)).status, 409, 'an order in progress is not quoted again');

  assert.equal((await put({ stage: 'shipped', trackingUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await put({ stage: 'lost' })).status, 400);
  await put({ stage: 'shipped', shipOn: '2026-12-01', arriveOn: '2099-04-01', carrier: 'Maersk', trackingNumber: 'MSKU1', trackingUrl: 'https://example.com/t', notify: true });
  const seen = (await guest.ok('GET', `/api/quotes/${token}`)).progress;
  assert.deepEqual([seen.stage, seen.shipOn, seen.carrier, seen.trackingNumber, seen.trackingUrl], ['shipped', '2026-12-01', 'Maersk', 'MSKU1', 'https://example.com/t']);
  const [mail] = await mails('buyer@acme.test');
  assert.match(mail!.subject, /has been shipped/);
  assert.match(mail!.html, /<a href="https:\/\/example\.com\/t"[^>]*>MSKU1<\/a>/);
  assert.match(mail!.html, /2099-04-01/);
  const event = (await get(id)).events.at(-1);
  assert.deepEqual([event.type, event.data.stage, event.data.notified], ['progress', 'shipped', true]);

  await put({ stage: 'completed', shipOn: '2026-12-01' });
  assert.equal(await listed('orders', id), undefined);
  assert.equal((await admin.ok('GET', '/api/admin/quotes')).counts.orders, 0);
  assert.equal((await put({}, ctx.client())).status, 401);
});

test('an order that should have left is followed up once by mail', async () => {
  const { id, number, token } = await quoted();
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  await admin.ok('PUT', `/api/admin/quotes/${id}/progress`, progress({ shipOn: '2026-01-05' }));
  assert.equal((await listed('followup', id)).shipLate, true);
  const { FollowUpsService } = await import('../src/quotes/follow-ups.service');
  const followUps = ctx.app.get(FollowUpsService);
  const mine = async () => (await mails('boss@shop.test')).filter((m) => m.html.includes(number) && m.html.includes('not shipped yet')).length;
  await followUps.sendDigest();
  await followUps.sendDigest();
  assert.equal(await mine(), 1);
  await admin.ok('PUT', `/api/admin/quotes/${id}/progress`, progress({ shipOn: '2026-01-06' }));
  await followUps.sendDigest();
  assert.equal(await mine(), 2, 'a new date is watched again');
  await admin.ok('PUT', `/api/admin/quotes/${id}/progress`, progress({ stage: 'shipped', shipOn: '2026-01-06' }));
  assert.equal(await listed('followup', id), undefined);
});

test('a counter-offer can be turned down; the quotation stays open', async () => {
  const { id, token } = await quoted();
  const offer = () => guest.ok('POST', `/api/quotes/${token}/counter`, { revision: 1, note: 'Cheaper?', lines: [] });
  const keep = (at: string, note: string | null = 'Steel went up') => admin.req('POST', `/api/admin/quotes/${id}/counter/decline`, { at, note });
  assert.equal((await keep('x')).status, 409, 'nothing to answer');
  await ctx.db.updateTable('quote_requests').set({ quoted_at: new Date(Date.now() - 40 * 86_400_000) }).where('id', '=', id).execute();
  const first = (await offer()).counter;
  await new Promise((r) => setTimeout(r, 5));
  const second = (await offer()).counter;
  assert.equal((await keep(first.at)).status, 409, 'an offer that was replaced meanwhile');
  assert.ok((await listed('followup', id)).countered);
  assert.equal((await keep(second.at)).status, 200);
  assert.equal((await keep(second.at)).status, 409, 'answered once');
  assert.equal(await listed('followup', id), undefined, 'also when the quotation itself is old');
  const seen = await guest.ok('GET', `/api/quotes/${token}`);
  assert.deepEqual([seen.status, seen.revision, seen.counter.answer.note], ['quoted', 1, 'Steel went up']);
  assert.match((await mails('buyer@acme.test'))[0]!.html, /Steel went up/);
  assert.equal((await offer()).counter.answer, null, 'the buyer may try again');
  assert.ok((await listed('followup', id)).countered);
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
});

test('exports for the bookkeeper', async () => {
  const { id, number, token } = await quoted({ company: '=HYPERLINK("http://x")', email: 'evil@acme.test' });
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  const { id: invoiceId } = await admin.ok('POST', '/api/admin/invoices/proforma', { quoteId: id, bankAccounts: [0], terms: [{ label: 'All', kind: 'percent', value: '100', dueDate: '2099-01-01' }] });
  const inv = await admin.ok('GET', `/api/admin/invoices/${invoiceId}`);
  await admin.ok('POST', `/api/admin/invoices/${invoiceId}/payments`, { termId: inv.terms[0].id, amount: '1000', currency: 'USD', paidAt: '2026-01-31', reference: 'TT-1' });
  const { parseCsv } = await import('../src/catalog/csv');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const file = async (name: string, from: string, to: string, lang = 'en', c = admin) => {
    const r = await c.req('GET', `/api/admin/exports/${name}.csv?from=${from}&to=${to}&lang=${lang}`);
    if (r.status !== 200) return r.status as never;
    assert.match(r.headers.get('content-type')!, /text\/csv/);
    const [head, ...rows] = parseCsv(r.bytes.toString());
    return rows.map((x) => Object.fromEntries(head!.cells.map((h, i) => [h, x.cells[i]!])));
  };
  const quote = (await file('quotes', today, today)).find((r) => r.Number === number)!;
  assert.deepEqual([quote.Status, quote.Total, quote.Company, quote.Proforma], ['accepted', '2350.00', `'=HYPERLINK("http://x")`, inv.number]);
  assert.equal((await file('quotes', today, today, 'zh')).find((r) => r['单号'] === number)!['状态'], '已接受');
  assert.deepEqual(await file('quotes', '2020-01-01', '2020-12-31'), []);

  const [row] = (await file('invoices', today, today)).filter((r) => r.Invoice === inv.number);
  assert.deepEqual([row!.Total, row!.Paid, row!.Outstanding, row!.Payment, row!['Next due']], ['2350.00', '1000.00', '1350.00', 'partial', '2099-01-01']);
  assert.deepEqual((await file('payments', '2026-01-31', '2026-01-31')).map((r) => [r.Invoice, r.Quotation, r.Received, r.Reference]), [[inv.number, number, '1000.00', 'TT-1']]);
  assert.deepEqual(await file('payments', '2026-02-01', '2026-02-28'), []);

  // Both ends are days in the shop's time zone, not UTC.
  await ctx.db.updateTable('quote_requests').set({ created_at: new Date('2025-05-31T16:30:00Z') }).where('id', '=', id).execute();
  assert.equal((await file('quotes', '2025-06-01', '2025-06-01')).length, 1);
  assert.equal((await file('quotes', '2025-05-31', '2025-05-31')).length, 0);

  assert.equal(await file('quotes', '2026-02-01', '2026-01-01'), 400 as never);
  assert.equal(await file('payments', today, today, 'en', guest), 401 as never);
  await admin.ok('POST', '/api/admin/admins', { email: 'fin@shop.test', name: 'Fin', password: PASSWORD, role: 'finance' });
  const fin = ctx.client();
  await fin.ok('POST', '/api/admin/auth/login', { email: 'fin@shop.test', password: PASSWORD });
  assert.equal((await file('payments', '2026-01-31', '2026-01-31', 'en', fin)).length, 1);
  assert.equal((await fin.req('PUT', `/api/admin/quotes/${id}/progress`, progress())).status, 403);
});
