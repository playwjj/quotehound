import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let sales: Client;
let finance: Client;
let guest: Client;
const PASSWORD = 'long enough 1';
async function staff(role: string): Promise<Client> {
  await admin.ok('POST', '/api/admin/admins', { email: `${role}@shop.test`, name: `The ${role}`, password: PASSWORD, role });
  const c = ctx.client();
  await c.ok('POST', '/api/admin/auth/login', { email: `${role}@shop.test`, password: PASSWORD });
  return c;
}
before(async () => {
  ctx = await startApp('staff');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'Shop', bankName: 'Bank', accountNumber: '1' }] });
  await admin.ok('POST', '/api/admin/products', product());
  await admin.ok('POST', '/api/admin/products', product({ name: 'Members Price', sku: 'MP', priceVisibility: 'login' }));
  sales = await staff('sales');
  finance = await staff('finance');
});
after(() => ctx?.stop());

const inquire = async (over: Record<string, unknown> = {}) => {
  const { number, token } = await guest.ok('POST', '/api/inquiries', { email: 'buyer@acme.test', items: [{ slug: 'steel-bolt', qty: 1000 }], ...over });
  const id = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id;
  return { id, token };
};
const quoteBody = (q: any, price: string, over: Record<string, unknown> = {}) => ({
  currency: 'USD', taxInclusive: false, validUntil: '2099-01-01', send: true, revision: q.revision, lines: q.lines.map((l: any) => ({ ...l, unitPrice: price, discount: '0', taxRate: '0' })), ...over,
});

test('each role can do its own work and nothing else', async () => {
  const { id, token } = await inquire();
  const q = await finance.ok('GET', `/api/admin/quotes/${id}`);
  assert.equal((await finance.req('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2'))).status, 403);
  await sales.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2'));
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  const { id: pi } = await sales.ok('POST', '/api/admin/invoices/proforma', { quoteId: id, bankAccounts: [0], terms: [{ label: 'All', kind: 'percent', value: '100' }] });
  const term = (await sales.ok('GET', `/api/admin/invoices/${pi}`)).terms[0].id;
  const payment = { termId: term, amount: '10', currency: 'USD', paidAt: '2026-01-01' };
  assert.equal((await sales.req('POST', `/api/admin/invoices/${pi}/payments`, payment)).status, 403);
  await finance.ok('POST', `/api/admin/invoices/${pi}/payments`, payment);

  for (const c of [sales, finance]) {
    for (const [method, path, body] of [
      ['PUT', '/api/admin/settings', { siteName: 'Hacked' }], ['POST', '/api/admin/products', product({ sku: 'X' })], ['GET', '/api/admin/admins'], ['GET', '/api/admin/audit'], ['GET', '/api/admin/emails'],
      ['POST', '/api/admin/admins', { email: 'x@x.test', name: 'X', password: PASSWORD, role: 'admin' }], ['DELETE', '/api/admin/products/1'], ['POST', '/api/admin/price-lists', {}], ['POST', '/api/admin/pages', {}],
    ] as const) assert.equal((await c.req(method, path, body)).status, 403, `${method} ${path}`);
    assert.equal((await c.req('GET', '/api/admin/settings')).status, 200);
    assert.equal((await c.req('GET', '/api/admin/dashboard')).status, 200);
    assert.equal((await c.req('POST', '/api/admin/prices/suggest', { tier: 'standard', currency: 'USD', lines: [{ productId: 1, variantId: null, qty: 1 }] })).status < 300, true);
    await c.ok('PUT', '/api/admin/auth/password', { current: PASSWORD, next: PASSWORD });
  }
  assert.equal((await finance.req('GET', '/api/admin/inbound')).status, 403);
});

test('a role change works at once and an administrator always remains', async () => {
  const all = await admin.ok('GET', '/api/admin/admins');
  const boss = all.find((a: any) => a.role === 'admin');
  const s = all.find((a: any) => a.role === 'sales');
  assert.equal((await admin.req('PUT', `/api/admin/admins/${boss.id}`, { role: 'sales' })).status, 400);
  await admin.ok('PUT', `/api/admin/admins/${s.id}`, { role: 'finance' });
  assert.equal((await sales.req('GET', '/api/admin/inbound')).status, 403);
  // Two administrators demoting each other at the same moment: one of them wins.
  await admin.ok('PUT', `/api/admin/admins/${s.id}`, { role: 'admin' });
  const r = await Promise.all([admin.req('PUT', `/api/admin/admins/${s.id}`, { role: 'sales' }), sales.req('PUT', `/api/admin/admins/${boss.id}`, { role: 'sales' })]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 403]);
  const winner = r[0].status === 200 ? admin : sales;
  for (const a of await winner.ok('GET', '/api/admin/admins')) {
    const role = { 'boss@shop.test': 'admin', 'sales@shop.test': 'sales' }[a.email as string];
    if (winner === admin && role && a.role !== role) await admin.ok('PUT', `/api/admin/admins/${a.id}`, { role });
  }
  if (winner !== admin) {
    await sales.ok('PUT', `/api/admin/admins/${boss.id}`, { role: 'admin' });
    await admin.ok('PUT', `/api/admin/admins/${s.id}`, { role: 'sales' });
  }
});

test('quotation changes show who changed what, from and to', async () => {
  const { id, token } = await inquire();
  let q = await sales.ok('GET', `/api/admin/quotes/${id}`);
  q = await sales.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2.5', { send: false }));
  await sales.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2.50', { send: false })); // nothing changed, nothing logged
  q = await admin.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2.4', { freight: '30' }));
  const events = q.events.map((e: any) => [e.type, e.admin]);
  assert.deepEqual(events, [['submitted', null], ['draft_saved', 'The sales'], ['quoted', 'Boss']]);
  const changes = q.events[2].data.changes;
  assert.deepEqual(changes.find((c: any) => c.field === 'quoted_unit_price'), { item: 'Steel Bolt', field: 'quoted_unit_price', from: '2.5', to: '2.4' });
  assert.deepEqual(changes.find((c: any) => c.field === 'freight_amount'), { field: 'freight_amount', from: '0', to: '30' });
  assert.deepEqual(changes.find((c: any) => c.field === 'total_amount'), { field: 'total_amount', from: '2500', to: '2430' });
  assert.ok(!JSON.stringify(await guest.ok('GET', `/api/quotes/${token}`)).includes('The sales'), 'buyers do not see staff names');

  const log = (await admin.ok('GET', '/api/admin/audit?q=quotes')).data;
  assert.deepEqual([log[0].admin, log[0].action, log[0].targetId, log[0].changes.length], ['Boss', 'PUT quotes/:id', id, changes.length]);
});

test('the audit log keeps bank account changes but no passwords', async () => {
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'Shop', bankName: 'Bank', accountNumber: '999' }] });
  const { data } = await admin.ok('GET', '/api/admin/audit?pageSize=200');
  const change = data[0].changes[0];
  assert.equal(change.field, 'bankAccounts');
  assert.ok(change.from.includes('"accountNumber":"1"') && change.to.includes('"accountNumber":"999"'));
  assert.ok(data.some((e: any) => e.action === 'POST auth/login'));
  assert.ok(!JSON.stringify(data).includes(PASSWORD));
  await admin.req('PUT', '/api/admin/products/1', { nonsense: true });
  assert.equal((await admin.ok('GET', '/api/admin/audit')).total, data.length, 'failed requests are not changes');
});

test('login prices wait for approval unless the site says otherwise', async () => {
  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'new@acme.test', password: PASSWORD, companyName: 'Acme', contactName: 'Al' });
  const price = async () => (await buyer.ok('GET', '/api/products/members-price')).priceBreaks?.[0]?.unitPrice ?? null;
  assert.equal(await price(), null);
  await admin.ok('PUT', '/api/admin/settings', { loginPriceNeedsApproval: false });
  assert.equal(await price(), '2.5000');
  await admin.ok('PUT', '/api/admin/settings', { loginPriceNeedsApproval: true });
  const c = (await admin.ok('GET', '/api/admin/customers')).data[0];
  await admin.ok('PUT', `/api/admin/customers/${c.id}`, { ...c, approvalStatus: 'approved' });
  assert.equal(await price(), '2.5000');
});

test('inquiries accept both spellings of name and company; saving keeps fields that were not sent', async () => {
  const { id } = await inquire({ contactName: 'Ann', companyName: 'Acme GmbH' });
  const q = await admin.ok('GET', `/api/admin/quotes/${id}`);
  assert.deepEqual([q.buyer.name, q.buyer.company, q.lines[0].sku], ['Ann', 'Acme GmbH', 'BOLT']);
  const [l] = q.lines;
  const line = { id: l.id, productId: l.productId, productName: l.productName, unit: l.unit, qty: l.qty, unitPrice: '2', discount: '0', taxRate: '0' };
  const saved = await admin.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2', { send: false, lines: [line] }));
  assert.equal(saved.lines[0].sku, 'BOLT');
  assert.equal((await admin.ok('PUT', `/api/admin/quotes/${id}`, quoteBody(q, '2', { send: false, lines: [{ ...line, sku: '' }] }))).lines[0].sku, null, 'an empty value still clears it');
});
