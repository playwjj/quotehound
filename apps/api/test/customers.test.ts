import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sql } from 'kysely';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
before(async () => {
  ctx = await startApp('customers', { MAIL_FROM: 'shop@shop.test', SMTP_URL: 'smtp://127.0.0.1:1' });
  admin = await setupAdmin(ctx.client());
  await admin.ok('POST', '/api/admin/products', product());
});
after(() => ctx?.stop());

const PASSWORD = 'long enough 1';
const inquire = (c: Client, email: string, more = {}) => c.ok('POST', '/api/inquiries', { email, items: [{ slug: 'steel-bolt', qty: 100 }], ...more });
const q = (email: string) => `email=${encodeURIComponent(email)}`;
const overview = (email: string) => admin.ok('GET', `/api/admin/customers/overview?${q(email)}`);
const timeline = async (email: string, more = '', as = admin) => as.ok('GET', `/api/admin/customers/timeline?${q(email)}${more}`);
const types = async (email: string, more = '') => (await timeline(email, more)).data.map((e: any) => e.type);
const lastMail = (to: string, about: string) => ctx.db.selectFrom('emails').selectAll().where('recipient', '=', to).where('html', 'like', `%${about}%`).orderBy('id', 'desc').executeTakeFirstOrThrow();
const idOf = async (number: string) => (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id;
async function send(number: string, unitPrice = '2.00') {
  const id = await idOf(number);
  const v = await admin.ok('GET', `/api/admin/quotes/${id}`);
  await admin.ok('PUT', `/api/admin/quotes/${id}`, { ...v, discount: null, freight: null, duty: null, validUntil: '2099-01-01', lines: v.lines.map((l: any) => ({ ...l, unitPrice, discount: '0' })), send: true });
  return id;
}
async function register(email: string) {
  const c = ctx.client();
  await c.ok('POST', '/api/auth/register', { email, password: PASSWORD, companyName: 'Registered Ltd' });
  return { c, token: /token=([\w-]+)/.exec((await lastMail(email, 'account/verify')).html)![1]! };
}

test('a guest has a history with quotations, mails and notes', async () => {
  const guest = ctx.client();
  const { number, token } = await inquire(guest, 'guest@acme.test', { company: 'Acme', country: 'Chile' });
  const id = await send(number);
  await guest.ok('POST', `/api/quotes/${token}/seen`, { revision: 1 });
  const { id: noteId } = await admin.ok('POST', '/api/admin/customers/notes', { email: 'Guest@acme.test ', note: 'Called, wants FOB' });
  await guest.ok('POST', `/api/quotes/${token}/accept`, { revision: 1 });
  await inquire(guest, 'other@acme.test');

  const o = await overview('guest@acme.test');
  assert.deepEqual([o.account, o.companyName, o.country, o.inquiries, o.open, o.accepted, o.unlinked], [null, 'Acme', 'Chile', 1, 0, 1, 1]);
  assert.equal(o.lastView.quoteId, id);
  const all = await timeline('guest@acme.test');
  assert.deepEqual([...all.data.map((e: any) => e.type)].filter((t) => t !== 'mail').sort(), ['accepted', 'note', 'quoted', 'submitted', 'viewed']);
  assert.equal(all.total, all.data.length);
  const note = all.data.find((e: any) => e.type === 'note');
  assert.deepEqual([note.id, note.note, note.admin, note.deletable], [noteId, 'Called, wants FOB', 'Boss', true]);
  assert.deepEqual(all.data.find((e: any) => e.type === 'quoted').quote, { id, number });
  const times = all.data.map((e: any) => e.at);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.ok(!JSON.stringify(all).includes(token), 'the private link stays private');

  const mail = await timeline('guest@acme.test', '&filter=mail');
  assert.ok(mail.total >= 2 && mail.data.every((e: any) => e.type === 'mail' && e.data.status === 'queued' && e.quote.number === number), 'mails to the merchant are not listed');
  assert.deepEqual(await types('guest@acme.test', '&filter=notes'), ['note']);
  assert.ok(!(await types('guest@acme.test', '&filter=quotes')).includes('note'));
  const pages = await Promise.all([1, 2, 3, 4].map((n) => timeline('guest@acme.test', `&pageSize=2&page=${n}`)));
  assert.deepEqual(pages.flatMap((p: any) => p.data), all.data.slice(0, 8), 'pages neither repeat nor skip');

  const list = await admin.ok('GET', '/api/admin/quotes');
  assert.ok(list.data.find((r: any) => r.id === id).lastViewedAt);
});

test('guests are listed once each, without registered customers', async () => {
  await inquire(ctx.client(), 'guest@acme.test', { company: 'Acme New' });
  await register('member@acme.test');
  await inquire(ctx.client(), 'member@acme.test');
  const g = await admin.ok('GET', '/api/admin/customers/all?kind=guests');
  assert.deepEqual(g.data.map((x: any) => [x.email, x.companyName, x.inquiries]), [['guest@acme.test', 'Acme New', 2], ['other@acme.test', null, 1]]);
  assert.equal(g.total, 2);
  assert.deepEqual((await admin.ok('GET', '/api/admin/customers/all?kind=guests&q=new')).data.map((x: any) => x.email), ['guest@acme.test']);
});

test('guest inquiries join the account when the address is verified, not before', async () => {
  const { number } = await inquire(ctx.client(), 'ann@acme.test');
  await send(number);
  const { c, token } = await register('ann@acme.test');
  const mine = async () => (await c.ok('GET', '/api/account/quotes')).data.map((x: any) => x.number);
  assert.deepEqual(await mine(), [], 'anyone can register with this address');
  assert.equal((await overview('ann@acme.test')).unlinked, 1);
  assert.ok((await types('ann@acme.test')).includes('quoted'), 'staff see it all along');

  await ctx.client().ok('POST', '/api/auth/verify', { token });
  assert.deepEqual(await mine(), [number]);
  const [first] = (await c.ok('GET', '/api/account/quotes')).data;
  assert.ok(!('lastViewedAt' in first), 'staff information');
  assert.equal((await overview('ann@acme.test')).unlinked, 0);
  const linked = (await timeline('ann@acme.test')).data.filter((e: any) => e.type === 'inquiries_linked');
  assert.deepEqual(linked.map((e: any) => e.data.count), [1]);
});

test('a password reset and staff can verify the address, too', async () => {
  for (const [email, how] of [['reset@acme.test', 'reset'], ['staff@acme.test', 'staff']] as const) {
    const { number } = await inquire(ctx.client(), email);
    const { c } = await register(email);
    if (how === 'reset') {
      await c.ok('POST', '/api/auth/forgot', { email });
      await c.ok('POST', '/api/auth/reset', { token: /token=([\w-]+)/.exec((await lastMail(email, 'account/reset')).html)![1], password: 'long enough 2' });
    } else {
      const { account } = await overview(email);
      await admin.ok('PUT', `/api/admin/customers/${account.id}`, { ...account, tier: account.tier, approvalStatus: 'approved' });
      assert.deepEqual((await c.ok('GET', '/api/account/quotes')).data, [], 'approval alone does not');
      await admin.ok('PUT', `/api/admin/customers/${account.id}`, { ...account, approvalStatus: 'approved', emailVerified: true });
      const entries = (await timeline(email)).data;
      assert.deepEqual(entries.filter((e: any) => e.type === 'approval').map((e: any) => [e.admin, e.data.to]), [['Boss', 'approved']]);
    }
    assert.deepEqual((await c.ok('GET', '/api/account/quotes')).data.map((x: any) => x.number), [number], how);
  }
});

test('an address that only looks the same is another customer', async () => {
  const { number } = await inquire(ctx.client(), 'jose@acme.test');
  await ctx.db.updateTable('quote_requests').set({ guest_email: 'josé@acme.test' }).where('number', '=', number).execute();
  const { c, token } = await register('jose@acme.test');
  await c.ok('POST', '/api/auth/verify', { token });
  assert.deepEqual((await c.ok('GET', '/api/account/quotes')).data, []);
});

test('an inquiry sent while signed in belongs to the account, whatever address it names', async () => {
  const { c } = await register('buyer@acme.test');
  const { number } = await inquire(c, 'assistant@acme.test');
  const o = await overview('buyer@acme.test');
  assert.deepEqual([o.inquiries, o.unlinked], [1, 0]);
  assert.equal((await admin.ok('GET', `/api/admin/quotes/${await idOf(number)}`)).buyer.account, 'buyer@acme.test');
});

test('notes: who may write and delete them', async () => {
  const staff = async (role: string) => {
    await admin.ok('POST', '/api/admin/admins', { email: `${role}@shop.test`, name: role, password: PASSWORD, role });
    const c = ctx.client();
    await c.ok('POST', '/api/admin/auth/login', { email: `${role}@shop.test`, password: PASSWORD });
    return c;
  };
  const [sales, finance] = [await staff('sales'), await staff('finance')];
  const email = 'guest@acme.test';
  const { id } = await sales.ok('POST', '/api/admin/customers/notes', { email, note: 'Price sensitive' });
  const seen = (await timeline(email, '&filter=notes', finance)).data.find((e: any) => e.id === id);
  assert.deepEqual([seen.admin, seen.deletable], ['sales', false]);
  assert.equal((await finance.req('DELETE', `/api/admin/customers/notes/${id}`)).status, 403);
  await sales.ok('DELETE', `/api/admin/customers/notes/${id}`);
  const [entry] = (await admin.ok('GET', '/api/admin/audit?q=customers')).data;
  assert.deepEqual([entry.admin, entry.action, entry.changes[0].from], ['sales', 'DELETE customers/notes/:id', 'Price sensitive']);

  const other = await finance.ok('POST', '/api/admin/customers/notes', { email, note: 'Pays late' });
  await admin.ok('DELETE', `/api/admin/customers/notes/${other.id}`);
  const registered = await ctx.db.selectFrom('customer_activities').select('id').where('type', '=', 'registered').executeTakeFirstOrThrow();
  assert.equal((await admin.req('DELETE', `/api/admin/customers/notes/${registered.id}`)).status, 404, 'only notes can be deleted');
  assert.equal((await admin.req('POST', '/api/admin/customers/notes', { email, note: '  ' })).status, 400);
  assert.equal((await admin.req('POST', '/api/admin/customers/notes', { email: 'nobody@acme.test', note: 'x' })).status, 404);
  assert.equal((await admin.req('GET', '/api/admin/customers/overview?email=nobody@acme.test')).status, 404);
  assert.equal((await ctx.client().req('GET', `/api/admin/customers/timeline?email=${email}`)).status, 401);
});

test('the update fills in what happened before', async () => {
  const { number } = await inquire(ctx.client(), 'old@acme.test');
  await register('old@acme.test');
  await ctx.db.updateTable('customers').set({ email_verified_at: new Date() }).where('email', '=', 'old@acme.test').execute();
  // Back to 0.6.
  await sql`DROP TABLE customer_activities`.execute(ctx.db);
  await sql`ALTER TABLE emails DROP INDEX idx_emails_quote, DROP COLUMN quote_request_id`.execute(ctx.db);
  await sql`ALTER TABLE quote_requests DROP INDEX idx_quote_requests_email`.execute(ctx.db);
  await sql`ALTER TABLE inbound_emails DROP INDEX idx_inbound_from`.execute(ctx.db);
  await (await import('../src/db/migrations/008_customer_history')).up(ctx.db as never);

  const o = await overview('old@acme.test');
  assert.deepEqual([o.inquiries, o.unlinked], [1, 0]);
  assert.deepEqual([...await types('old@acme.test')].sort(), ['mail', 'registered', 'submitted']);
  assert.equal((await timeline('old@acme.test', '&filter=mail')).data[0].quote.number, number);
  assert.equal((await overview('member@acme.test')).unlinked, 1, 'not verified');
});
