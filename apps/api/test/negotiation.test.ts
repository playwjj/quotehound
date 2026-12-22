import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
before(async () => {
  ctx = await startApp('negotiation');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('POST', '/api/admin/products', product());
  await admin.ok('POST', '/api/admin/products', product({ name: 'Nut', sku: 'NUT' }));
});
after(() => ctx?.stop());

const body = (q: any, over: Record<string, unknown> = {}) => ({
  currency: 'USD', incoterm: 'FOB', destination: 'Ningbo', taxInclusive: false, discount: '100', freight: '80', duty: null, validUntil: '2099-01-01', sellerNote: 'Lead time 20 days',
  lines: q.lines.map((l: any) => ({ ...l, unitPrice: '2.35', discount: '0', taxRate: '0' })), send: true, revision: q.revision, ...over,
});
const get = (id: number) => admin.ok('GET', `/api/admin/quotes/${id}`);
async function quoted(c = guest) {
  const { number, token } = await c.ok('POST', '/api/inquiries', { email: 'buyer@acme.test', company: 'Acme', items: [{ slug: 'steel-bolt', qty: 1000 }, { slug: 'nut', qty: 500 }] });
  const id = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id as number;
  return { id, number: number as string, token: token as string, q: await admin.ok('PUT', `/api/admin/quotes/${id}`, body(await get(id))) };
}

test('a buyer proposes a price and quantity; only a new revision changes the quotation', async () => {
  const { id, number, token, q } = await quoted();
  const offer = (over: Record<string, unknown> = {}) => guest.req('POST', `/api/quotes/${token}/counter`, { revision: 1, note: 'For 2000 pcs?', lines: [{ lineId: q.lines[0].id, qty: 2000, unitPrice: '2.1' }], ...over });
  const seen = await offer();
  assert.equal(seen.status, 200);
  assert.equal(seen.body.status, 'quoted');
  assert.equal(seen.body.totals.total, q.totals.total, 'the quotation itself is unchanged');
  assert.deepEqual(seen.body.counter.lines.map((l: any) => [l.qty, Number(l.unitPrice)]), [[2000, 2.1], [500, 2.35]]);

  const event = (await get(id)).events.at(-1);
  assert.deepEqual([event.type, event.actor, event.data.reason], ['countered', 'customer', 'For 2000 pcs?']);
  assert.deepEqual(event.data.changes.map((c: any) => [c.item, c.field, c.to]), [['Steel Bolt', 'qty', '2000'], ['Steel Bolt', 'quoted_unit_price', '2.1']]);
  const mail = await ctx.db.selectFrom('emails').selectAll().orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow();
  assert.equal(mail.recipient, 'boss@shop.test');
  assert.match(mail.subject, new RegExp(number));
  const listed = (await admin.ok('GET', '/api/admin/quotes?view=followup')).data.find((r: any) => r.id === id);
  assert.equal(listed.countered, true);

  assert.equal((await offer({ note: 'Or 2.05', lines: [{ lineId: q.lines[0].id, qty: 3000, unitPrice: '2.05' }] })).body.counter.lines[0].qty, 3000, 'a later offer replaces the first');
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(await get(id)));
  const next = await guest.ok('GET', `/api/quotes/${token}`);
  assert.deepEqual([next.revision, next.counter], [2, null]);
  assert.equal((await offer()).body.code, 'revised');
  assert.equal((await admin.ok('GET', '/api/admin/quotes?view=followup')).data.some((r: any) => r.id === id), false);
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 2 });
  assert.equal((await offer({ revision: 2 })).body.code, 'not_open');
});

test('offers must make sense', async () => {
  const { token, q } = await quoted();
  const other = await quoted();
  const line = { lineId: q.lines[0].id, qty: 1000, unitPrice: '2.35' };
  const offer = async (over: Record<string, unknown>) => (await guest.req('POST', `/api/quotes/${token}/counter`, { revision: 1, note: null, lines: [line], ...over }));
  assert.equal((await offer({})).body.code, 'counter_empty');
  assert.equal((await offer({ note: 'Ship in May?' })).status, 200, 'a message alone is fine');
  for (const bad of [{ ...line, unitPrice: '0' }, { ...line, unitPrice: '-1' }, { ...line, unitPrice: '1,5' }, { ...line, qty: 0 }, { ...line, qty: 1.5 }, { ...line, lineId: other.q.lines[0].id }]) {
    assert.equal((await offer({ lines: [bad] })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await offer({ lines: [{ ...line, qty: 1 }, { ...line, qty: 2 }] })).status, 400, 'a line twice');
  assert.equal((await guest.req('POST', '/api/quotes/nope/counter', { revision: 1, lines: [] })).status, 404);
  // The old revision can still be accepted after an offer; the offer is then settled.
  const done = await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  assert.deepEqual([done.status, done.counter], ['accepted', null]);
});

test('visits of the buyer are counted, not reloads, staff or plain downloads', async () => {
  const { id, token } = await quoted();
  const views = async () => (await get(id)).views;
  await guest.ok('GET', `/api/quotes/${token}`);
  await guest.req('GET', `/api/quotes/${token}/pdf`);
  await admin.ok('POST', `/api/quotes/${token}/seen`, { revision: 1 });
  assert.equal((await views()).count, 0);
  await Promise.all([1, 2, 3].map(() => guest.ok('POST', `/api/quotes/${token}/seen`, { revision: 1 })));
  const first = await views();
  assert.equal(first.count, 1);
  assert.ok(Math.abs(Date.parse(first.firstAt) - Date.now()) < 60_000);
  await ctx.db.updateTable('quote_requests').set({ last_viewed_at: new Date(Date.now() - 31 * 60_000) }).where('id', '=', id).execute();
  await guest.ok('POST', `/api/quotes/${token}/seen`, { revision: 1 });
  assert.equal((await views()).count, 2);
  assert.equal((await get(id)).events.filter((e: any) => e.type === 'viewed').length, 1);
  assert.equal((await admin.ok('GET', '/api/admin/quotes')).data.find((r: any) => r.id === id).viewCount, 2);
  assert.ok(!JSON.stringify(await guest.ok('GET', `/api/quotes/${token}`)).includes('view'), 'buyers are not shown the count');
  await admin.ok('PUT', `/api/admin/quotes/${id}`, body(await get(id)));
  assert.equal((await views()).count, 0, 'a new revision starts at zero');
  await guest.ok('POST', `/api/quotes/${token}/seen`, { revision: 1 });
  assert.equal((await views()).count, 0, 'a page still open on the old one does not count');
});

test('an earlier quotation is copied into a new draft', async () => {
  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'buyer@acme.test', password: 'correct horse 9', companyName: 'Acme' });
  const { id, number, token } = await quoted(buyer);
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  const outbox = () => ctx.db.selectFrom('emails').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
  const mails = Number((await outbox()).n);
  const { id: copyId } = await admin.ok('POST', `/api/admin/quotes/${id}/copy`);
  const [old, copy] = [await get(id), await get(copyId)];
  assert.notEqual(copy.number, number);
  assert.notEqual(copy.token, token);
  assert.deepEqual([copy.status, copy.revision, copy.copiedFrom.number, copy.buyer.email, copy.sellerNote], ['pending', 0, number, 'buyer@acme.test', 'Lead time 20 days']);
  assert.deepEqual(copy.totals, old.totals);
  assert.deepEqual(copy.lines.map((l: any) => [l.productName, l.qty, l.quotedUnitPrice]), old.lines.map((l: any) => [l.productName, l.qty, l.quotedUnitPrice]));
  assert.ok(copy.validUntil > new Date().toISOString().slice(0, 10));
  assert.equal(Number((await outbox()).n), mails, 'copying mails nobody');

  const mine = async () => (await buyer.ok('GET', '/api/account/quotes')).data.map((r: any) => r.number);
  assert.ok((await mine()).includes(number));
  assert.ok(!(await mine()).includes(copy.number), 'an unsent copy is not shown to the buyer');
  const inquiries = async () => (await admin.ok('GET', '/api/admin/dashboard?days=30')).current.inquiries;
  const counted = await inquiries();
  await admin.ok('PUT', `/api/admin/quotes/${copyId}`, body(copy, { validUntil: copy.validUntil }));
  assert.ok((await mine()).includes(copy.number));
  assert.equal(await inquiries(), counted + 1);
  assert.equal((await admin.req('POST', '/api/admin/quotes/999999/copy')).status, 404);
  assert.equal((await guest.req('POST', `/api/admin/quotes/${id}/copy`)).status, 401);
});

test('secrets in the database are encrypted with a key that is not in it', async () => {
  const { seal, unseal } = await import('../src/auth/secrets');
  const text = seal('JBSWY3DPEHPK3PXP', 'admin:1');
  assert.ok(!text.includes('JBSWY3DPEHPK3PXP'));
  assert.notEqual(seal('JBSWY3DPEHPK3PXP', 'admin:1'), text);
  assert.equal(unseal(text, 'admin:1'), 'JBSWY3DPEHPK3PXP');
  assert.equal(unseal(text, 'admin:2'), null, 'useless on another account');
  assert.equal(unseal(`${text.slice(0, -4)}AAAA`, 'admin:1'), null);
  const file = join(process.env.DATA_DIR!, 'secret.key');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal((await guest.req('GET', '/media/../secret.key')).bytes.includes(readFileSync(file, 'utf8')), false);
  process.env.SECRET_KEY = 'another key';
  assert.equal(unseal(text, 'admin:1'), null);
  assert.equal(unseal(seal('x', 'a'), 'a'), 'x');
  delete process.env.SECRET_KEY;
  rmSync(file);
  assert.equal(unseal(text, 'admin:1'), null, 'a new key does not open old secrets');
});
