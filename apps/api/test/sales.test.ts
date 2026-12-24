import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
before(async () => {
  ctx = await startApp('sales');
  admin = await setupAdmin(ctx.client());
  guest = ctx.client();
  await admin.ok('POST', '/api/admin/products', product({ sampleAvailable: true, samplePrice: '5' }));
  const account = (currency: string) => ({ label: currency, currency, beneficiary: 'S', bankName: 'B', accountNumber: '1' });
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [account('USD')] });
});
after(() => ctx?.stop());

const DAY = 86_400_000;
const at = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + days * DAY);
/** By the calendar of the shop. */
const date = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(at(days));
const row = (id: number, values: Record<string, unknown>) => ctx.db.updateTable('quote_requests').set(values).where('id', '=', id).execute();
const event = (id: number, type: string, when: Date) => ctx.db.updateTable('quote_events').set({ created_at: when }).where('quote_request_id', '=', id).where('type', '=', type).execute();

async function inquire(email: string, by = guest, more = {}) {
  const r = await by.ok('POST', '/api/inquiries', { email, items: [{ slug: 'steel-bolt', qty: 100 }], ...more });
  return { id: (await admin.ok('GET', `/api/admin/quotes?q=${r.number}`)).data[0].id as number, token: r.token as string };
}
/** Price per piece, for 100 pieces. */
async function quoted(email: string, unitPrice = '1', currency = 'USD', by = guest) {
  const q = await inquire(email, by);
  await requote(q.id, unitPrice, currency);
  return q;
}
async function requote(id: number, unitPrice = '1', currency = 'USD') {
  const v = await admin.ok('GET', `/api/admin/quotes/${id}`);
  await admin.ok('PUT', `/api/admin/quotes/${id}`, { ...v, currency, discount: null, freight: null, duty: null, validUntil: '2099-01-01', lines: v.lines.map((l: any) => ({ ...l, unitPrice, discount: '0' })), send: true });
}
async function won(...a: Parameters<typeof quoted>) {
  const q = await quoted(...a);
  await guest.ok('POST', `/api/quotes/${q.token}/accept`, { revision: 1 });
  return q;
}
async function pay(quoteId: number, paidAt: string[], terms = 2) {
  const plan = terms === 1 ? [{ label: 'All', kind: 'balance' }] : [{ label: 'Deposit', kind: 'percent', value: '30' }, { label: 'Balance', kind: 'balance' }];
  const { id } = await admin.ok('POST', '/api/admin/invoices/proforma', { quoteId, bankAccounts: [0], terms: plan });
  const inv = await admin.ok('GET', `/api/admin/invoices/${id}`);
  for (const [i, day] of paidAt.entries()) await admin.ok('POST', `/api/admin/invoices/${id}/payments`, { termId: inv.terms[i].id, amount: inv.terms[i].amount, currency: 'USD', paidAt: day });
}
const dashboard = () => admin.ok('GET', '/api/admin/dashboard?days=90');
const ranking = (more = '') => admin.ok('GET', `/api/admin/dashboard/customers?days=90${more}`);
const overview = (email: string) => admin.ok('GET', `/api/admin/customers/overview?email=${email}`);

test('the funnel counts how far inquiries got and how long it took', async () => {
  await inquire('a@acme.test');
  await quoted('a@acme.test');
  const half = await won('a@acme.test');
  await row(half.id, { created_at: at(-20) });
  await event(half.id, 'quoted', at(-18));
  await event(half.id, 'accepted', at(-14));
  await pay(half.id, [date(-10)]);
  const full = await won('a@acme.test');
  await row(full.id, { created_at: at(-20) });
  await event(full.id, 'quoted', at(-19));
  await event(full.id, 'accepted', at(-14));
  await pay(full.id, [date(-12), date(-2)]);
  await inquire('a@acme.test', guest, { kind: 'sample', items: [{ slug: 'steel-bolt', qty: 1 }] });

  const { funnel, daysToPay } = await overview('a@acme.test');
  assert.deepEqual([funnel.inquiries, funnel.quoted, funnel.accepted, funnel.deposit, funnel.paid], [4, 3, 2, 2, 1]);
  assert.deepEqual([funnel.days.accepted, funnel.days.deposit, funnel.days.paid, daysToPay], [4.5, 3, 10, 12]);
  assert.equal(funnel.days.quoted, 1, 'the average of 2, 1 and 0');
  const d = await dashboard();
  assert.deepEqual(d.current, funnel, 'the dashboard uses the same rules');
  assert.equal(d.samples, 1);
});

test('one payment is deposit and balance at once; one made before the order took no time', async () => {
  const q = await won('b@acme.test');
  await pay(q.id, [date(-5)], 1);
  const { funnel, daysToPay } = await overview('b@acme.test');
  assert.deepEqual([funnel.deposit, funnel.paid, funnel.days.deposit, funnel.days.paid, daysToPay], [1, 1, 0, null, 0]);
});

test('reasons: from the buyer, from staff, afterwards; a new version starts over', async () => {
  const [a, b, c] = [await quoted('lost@acme.test'), await quoted('lost@acme.test'), await quoted('lost@acme.test')];
  assert.equal((await guest.req('POST', `/api/quotes/${a.token}/decline`, { revision: 1, lostReason: 'no_reply' })).status, 400, 'not for buyers');
  const view = await guest.ok('POST', `/api/quotes/${a.token}/decline`, { revision: 1, lostReason: 'price', reason: 'Too much' });
  assert.ok(!('lostReason' in view));
  const byStaff = await admin.ok('POST', `/api/admin/quotes/${b.id}/mark`, { answer: 'declined', lostReason: 'competitor' });
  assert.deepEqual([byStaff.lostReason, byStaff.events.at(-1).data.lostReason], ['competitor', 'competitor']);
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${c.id}/lost-reason`, { lostReason: 'price' })).status, 409, 'still open');
  await row(c.id, { valid_until: '2020-01-01' });

  const lost = async () => (await overview('lost@acme.test')).lost;
  assert.deepEqual(await lost(), { total: 3, unmarked: 1, reasons: [{ reason: 'price', count: 1 }, { reason: 'competitor', count: 1 }] });
  const unmarked = async () => (await admin.ok('GET', '/api/admin/quotes?view=unmarked')).data.map((q: any) => q.id);
  assert.deepEqual(await unmarked(), [c.id]);
  const set = await admin.ok('PUT', `/api/admin/quotes/${c.id}/lost-reason`, { lostReason: 'price' });
  assert.deepEqual([set.lostReason, set.events.at(-1).type, set.events.at(-1).admin], ['price', 'lost_reason', 'Boss']);
  assert.deepEqual([(await lost()).reasons[0], await unmarked()], [{ reason: 'price', count: 2 }, []]);
  assert.equal((await admin.req('PUT', `/api/admin/quotes/${c.id}/lost-reason`, { lostReason: 'mood' })).status, 400);
  assert.deepEqual((await dashboard()).lost.total, 3);

  await requote(a.id);
  assert.equal((await admin.ok('GET', `/api/admin/quotes/${a.id}`)).lostReason, null);
  const refused = await inquire('lost@acme.test');
  const r = await admin.ok('POST', `/api/admin/quotes/${refused.id}/mark`, { answer: 'declined', lostReason: 'price' });
  assert.equal(r.lostReason, null, 'we never quoted');
  assert.equal((await lost()).total, 2);
  const csv = (await admin.req('GET', `/api/admin/exports/quotes.csv?from=${date(-1)}&to=${date(1)}&lang=zh`)).bytes.toString();
  assert.ok(csv.includes('流失原因') && csv.includes('选择了其他供应商'));
});

test('ranking by value in one currency, inquiries, win rate and payment speed', async () => {
  await won('big@acme.test', '900');
  await won('euro@acme.test', '5000', 'EUR');
  await won('euro@acme.test', '1', 'EUR');
  const order = async (more: string) => (await ranking(more)).data.map((c: any) => c.email);
  const usd = await ranking();
  assert.deepEqual([usd.currency, usd.currencies], ['USD', ['EUR', 'USD']]);
  assert.equal(usd.data[0].email, 'big@acme.test');
  assert.equal((await order('&currency=EUR'))[0], 'euro@acme.test');
  assert.deepEqual((await ranking('&currency=EUR')).data[0].amounts, [{ currency: 'EUR', amount: '500100.0000' }]);
  assert.equal((await order('&sort=inquiries')).indexOf('a@acme.test') < 2, true);
  assert.equal((await order('&sort=rate'))[0], 'euro@acme.test', 'two of two before one of one');
  assert.deepEqual((await order('&sort=speed')).slice(0, 2), ['b@acme.test', 'a@acme.test'], 'who never paid in full comes last');
  const pages = await Promise.all([1, 2, 3].map((p) => ranking(`&pageSize=2&page=${p}`)));
  assert.deepEqual(pages.flatMap((p: any) => p.data), usd.data.slice(0, 6));
  assert.equal((await guest.req('GET', '/api/admin/dashboard/customers')).status, 401);
});

test('an account is one customer, whatever address its inquiries name', async () => {
  const c = ctx.client();
  await c.ok('POST', '/api/auth/register', { email: 'buyer@corp.test', password: 'long enough 1' });
  await quoted('buyer@corp.test', '1', 'USD', c);
  await quoted('assistant@corp.test', '1', 'USD', c);
  const mine = (await ranking('&sort=inquiries&pageSize=100')).data.filter((x: any) => x.email.endsWith('corp.test'));
  assert.deepEqual(mine.map((x: any) => [x.email, x.inquiries]), [['buyer@corp.test', 2]]);
  assert.equal((await overview('buyer@corp.test')).funnel.inquiries, 2);
  assert.ok(!('lostReason' in (await c.ok('GET', '/api/account/quotes')).data[0]), 'staff information');
});
