import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { whatsappUrl } from '@quotehound/shared';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
before(async () => {
  ctx = await startApp('v1x');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'Shop', bankName: 'Bank', accountNumber: '1' }] });
  await admin.ok('POST', '/api/admin/products', product({ sampleAvailable: true, samplePrice: '15' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'No Samples', sku: 'NS', priceVisibility: 'inquiry' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'Members Only', sku: 'MO', visibility: 'login' }));
});
after(() => ctx?.stop());

const inquire = (over: Record<string, unknown> = {}) => guest.ok('POST', '/api/inquiries', { email: 'buyer@acme.test', items: [{ slug: 'steel-bolt', qty: 1000 }], ...over });
const open = async (number: string) => admin.ok('GET', `/api/admin/quotes/${(await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id}`);
const send = (q: any, price: string, over: Record<string, unknown> = {}) =>
  admin.ok('PUT', `/api/admin/quotes/${q.id}`, {
    currency: 'USD', incoterm: null, destination: null, taxInclusive: false, freight: null, validUntil: '2099-01-01', send: true, revision: q.revision,
    lines: q.lines.map((l: any) => ({ ...l, unitPrice: price, discount: '0', taxRate: '0' })), ...over,
  });
async function acceptedSample(over: Record<string, unknown> = {}) {
  const { number, token } = await inquire({ kind: 'sample', items: [{ slug: 'steel-bolt', qty: 2 }], ...over });
  const q = await send(await open(number), '15', { freight: '20' });
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  return q;
}

test('samples skip the MOQ but only where they are offered', async () => {
  const no = await guest.req('POST', '/api/inquiries', { kind: 'sample', email: 'a@b.co', items: [{ slug: 'no-samples', qty: 1 }] });
  assert.deepEqual([no.status, no.body.code], [400, 'no_sample']);
  assert.deepEqual((await guest.ok('GET', '/api/products/steel-bolt')).sample, { price: '15.0000' });
  assert.equal((await guest.ok('GET', '/api/products/no-samples')).sample, null);
  const { number, token } = await inquire({ kind: 'sample', items: [{ slug: 'steel-bolt', qty: 1 }] });
  const view = await guest.ok('GET', `/api/quotes/${token}`);
  assert.deepEqual([view.kind, view.lines[0].inquiryUnitPrice], ['sample', '15.0000']);
  const q = await open(number);
  assert.equal((await admin.ok('POST', '/api/admin/prices/suggest', { sample: true, tier: 'standard', currency: 'USD', lines: [{ productId: q.lines[0].productId, variantId: null, qty: 1 }] }))[0].unitPrice, '15.0000');
});

test('a sample fee is credited once, for the same buyer, and reaches the invoice', async () => {
  const sample = await acceptedSample();
  const bulk = await open((await inquire()).number);
  const offers = await admin.ok('GET', `/api/admin/quotes/${bulk.id}/samples`);
  assert.deepEqual(offers.map((o: any) => [o.number, o.goods, o.total]), [[sample.number, '30.0000', '50.0000']]);
  const credit = { sampleQuoteId: sample.id, credit: '30' };
  const put = (q: any, over: Record<string, unknown>) => admin.req('PUT', `/api/admin/quotes/${q.id}`, {
    currency: 'USD', taxInclusive: false, send: true, revision: q.revision, lines: q.lines.map((l: any) => ({ ...l, unitPrice: '2', discount: '0', taxRate: '0' })), ...over,
  });
  assert.equal((await put(bulk, { ...credit, credit: '51' })).status, 400, 'more than the sample order');
  assert.equal((await put(bulk, { ...credit, currency: 'EUR' })).status, 400, 'other currency');
  const sent = (await put(bulk, credit)).body;
  assert.deepEqual([sent.totals.credit, sent.totals.total, sent.sampleQuote.number], ['30.0000', '1970.0000', sample.number]);

  const second = await open((await inquire()).number);
  assert.deepEqual(await admin.ok('GET', `/api/admin/quotes/${second.id}/samples`), []);
  assert.equal((await put(second, credit)).status, 409);
  const stranger = await open((await inquire({ email: 'other@x.test' })).number);
  assert.equal((await put(stranger, credit)).status, 400);

  await guest.ok('POST', `/api/quotes/${sent.token}/accept`, { revision: 1 });
  const { id } = await admin.ok('POST', '/api/admin/invoices/proforma', { quoteId: bulk.id, bankAccounts: [0], terms: [{ label: 'All', kind: 'percent', value: '100' }] });
  const pi = await admin.ok('GET', `/api/admin/invoices/${id}`);
  assert.deepEqual([pi.total, pi.snapshot.totals.credit], ['1970.0000', '30.0000']);
  assert.ok((await admin.req('GET', `/api/admin/invoices/${id}/pdf?lang=zh`)).bytes.subarray(0, 5).toString() === '%PDF-');
});

test('a free sample can be accepted but has nothing to invoice', async () => {
  const { number, token } = await inquire({ kind: 'sample', items: [{ slug: 'steel-bolt', qty: 1 }] });
  const q = await send(await open(number), '0');
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  const r = await admin.req('POST', '/api/admin/invoices/proforma', { quoteId: q.id, bankAccounts: [0], terms: [{ label: 'All', kind: 'percent', value: '100' }] });
  assert.equal(r.status, 400);
});

test('follow-ups list what waits too long and remind the merchant once', async () => {
  const { QuotesService } = await import('../src/quotes/quotes.service');
  const quotes = ctx.app.get(QuotesService);
  await ctx.db.updateTable('quote_requests').set({ reminded_pending_at: null }).execute();
  assert.equal((await admin.ok('GET', '/api/admin/quotes?view=followup')).total, 0);
  assert.equal(await quotes.sendFollowUps(), 0);

  const waiting = await open((await inquire()).number);
  const old = new Date(Date.now() - 5 * 86_400_000);
  await ctx.db.updateTable('quote_requests').set({ created_at: old }).where('id', '=', waiting.id).execute();
  const silent = await send(await open((await inquire()).number), '2');
  await ctx.db.updateTable('quote_requests').set({ quoted_at: old }).where('id', '=', silent.id).execute();
  const dated = await open((await inquire()).number);
  await admin.ok('PUT', `/api/admin/quotes/${dated.id}/follow-up`, { on: '2020-01-01', note: 'Call back' });

  const list = await admin.ok('GET', '/api/admin/quotes?view=followup');
  assert.deepEqual(list.data.map((q: any) => q.id).sort(), [waiting.id, silent.id, dated.id].sort());
  assert.equal(list.counts.followup, 3);
  assert.equal(await quotes.sendFollowUps(), 3);
  const mail = await ctx.db.selectFrom('emails').selectAll().orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow();
  assert.ok(mail.recipient === 'boss@shop.test' && [waiting, silent, dated].every((q) => mail.html.includes(q.number)) && mail.html.includes('Call back'));
  assert.equal(await quotes.sendFollowUps(), 0, 'once only');

  await send(silent, '1.9');
  assert.equal((await admin.ok('GET', '/api/admin/quotes?view=followup')).total, 2, 'a new revision starts the clock again');
  await admin.ok('PUT', `/api/admin/quotes/${dated.id}/follow-up`, { on: null, note: null });
  await admin.ok('PUT', '/api/admin/settings', { pendingReminderDays: 0 });
  assert.equal((await admin.ok('GET', '/api/admin/quotes?view=followup')).total, 0);
});

test('PDF catalog: public products, with or without prices, admin only', async () => {
  for (const query of ['lang=en', 'lang=zh&tier=standard']) {
    const r = await admin.req('GET', `/api/admin/catalog.pdf?${query}`);
    assert.deepEqual([r.status, r.bytes.subarray(0, 5).toString()], [200, '%PDF-']);
  }
  const { CatalogService } = await import('../src/catalog/catalog.service');
  const groups = await ctx.app.get(CatalogService).booklet('en', null, 'standard');
  const items = groups.flatMap((g) => g.items);
  assert.deepEqual(items.map((i) => i.name).sort(), ['No Samples', 'Steel Bolt'], 'members-only products stay out');
  assert.deepEqual(items.find((i) => i.name === 'No Samples')!.prices, [], 'price on request stays hidden');
  assert.equal((await guest.req('GET', '/api/admin/catalog.pdf')).status, 401);
});

test('WhatsApp links need an international number', async () => {
  assert.equal(whatsappUrl('+86 138-0000-0000', 'Hi & bye'), 'https://wa.me/8613800000000?text=Hi%20%26%20bye');
  assert.equal(whatsappUrl('0044 20 7946 0000', ''), 'https://wa.me/442079460000?text=');
  assert.equal(whatsappUrl('020 7946 0000', ''), null);
  assert.equal(whatsappUrl('', ''), null);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { whatsapp: '12345' })).status, 400);
  await admin.ok('PUT', '/api/admin/settings', { whatsapp: '+86 138 0000 0000' });
  assert.equal((await guest.ok('GET', '/api/site')).whatsapp, '+86 138 0000 0000');
});
