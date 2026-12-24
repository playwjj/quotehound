import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

const TOKEN = 'a-token-that-is-long-enough-for-this';
let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
before(async () => {
  ctx = await startApp('chathound', { CHATHOUND_TOKEN: TOKEN });
  admin = await setupAdmin(ctx.client());
  await admin.ok('POST', '/api/admin/products', product());
});
after(() => ctx?.stop());

const as = (token: string | null, method: string, path: string, body?: unknown) =>
  ctx.client().req(method, `/api/chathound${path}`, body, token ? { authorization: `Bearer ${token}` } : {});
const quotes = async (email: string) => {
  const r = await as(TOKEN, 'GET', `/quotes?email=${encodeURIComponent(email)}`);
  assert.equal(r.status, 200, r.bytes.toString());
  return r.body.quotes as any[];
};
const inquire = async (email: string) => {
  const { number, token } = await ctx.client().ok('POST', '/api/inquiries', { email, items: [{ slug: 'steel-bolt', qty: 1000 }] });
  const { id } = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0];
  return { number, token, id };
};
const price = async (id: number, send: boolean, validUntil = '2099-01-01') => {
  const q = await admin.ok('GET', `/api/admin/quotes/${id}`);
  await admin.ok('PUT', `/api/admin/quotes/${id}`, { ...q, discount: null, freight: null, duty: null, validUntil, lines: q.lines.map((l: any) => ({ ...l, unitPrice: '2', discount: '0' })), send });
};

test('only the token opens it; a staff session or a short token does not', async () => {
  assert.deepEqual((await as(TOKEN, 'GET', '')).body, { app: 'quotehound', siteName: 'Test Shop' });
  for (const token of [null, 'wrong', `${TOKEN}x`, '']) assert.equal((await as(token, 'GET', '')).status, 401, String(token));
  assert.equal((await admin.req('GET', '/api/chathound/quotes?email=a@b.test')).status, 401);
  assert.equal((await admin.ok('GET', '/api/admin/settings')).chatQuotes, true);
  process.env.CHATHOUND_TOKEN = 'short';
  assert.equal((await as('short', 'GET', '')).status, 401);
  assert.equal((await admin.ok('GET', '/api/admin/settings')).chatQuotes, false);
  process.env.CHATHOUND_TOKEN = '';
  assert.equal((await as('', 'GET', '')).status, 401);
  process.env.CHATHOUND_TOKEN = TOKEN;
});

test('the latest quotations with status and total, but no total before it is sent', async () => {
  const first = await inquire('ann@acme.test');
  await price(first.id, false);
  const [draft] = await quotes('Ann@acme.test');
  assert.deepEqual([draft.number, draft.status, draft.total, draft.validUntil, draft.quotedAt], [first.number, 'pending', null, null, null]);
  await price(first.id, true);
  const [sent] = await quotes('ann@acme.test');
  assert.deepEqual([sent.status, sent.total, sent.currency, sent.validUntil, sent.stage], ['quoted', '2000.0000', 'USD', '2099-01-01', null]);
  assert.equal(sent.adminUrl, `http://shop.test/admin/quotes/${first.id}`);
  assert.ok(!JSON.stringify(sent).includes(first.token), 'the private link of the customer is not passed on');
  await ctx.client().ok('POST', `/api/quotes/${first.token}/accept`, { revision: 1 });
  await admin.ok('POST', `/api/admin/quotes/${first.id}/copy`);
  const second = await inquire('ann@acme.test');
  assert.deepEqual((await quotes('ann@acme.test')).map((q) => [q.number, q.status]), [[second.number, 'pending'], [first.number, 'accepted']], 'latest first, without the unsent copy');
});

test('nobody gets the quotations of a similar address', async () => {
  await inquire('jose@acme.test');
  await ctx.db.updateTable('quote_requests').set({ guest_email: 'josé@acme.test' }).where('guest_email', '=', 'jose@acme.test').execute();
  assert.deepEqual(await quotes('jose@acme.test'), []);
  assert.deepEqual(await quotes('nobody@acme.test'), []);
  assert.equal((await as(TOKEN, 'GET', '/quotes?email=nonsense')).status, 400);
});

test('a conversation is one entry in the history with a link, moved when ChatHound says so', async () => {
  const talk = { id: '01KABC', number: 7, channel: 'widget', email: 'ann@acme.test', startedAt: '2026-01-02T03:04:05.678Z', url: 'https://help.test/inbox/01KABC' };
  const history = async (email: string, filter = '') => (await admin.ok('GET', `/api/admin/customers/timeline?email=${email}&page=1&pageSize=50${filter}`)).data.filter((e: any) => e.source === 'chat');
  assert.equal((await as(null, 'POST', '/conversations', talk)).status, 401);
  for (let i = 0; i < 2; i++) assert.equal((await as(TOKEN, 'POST', '/conversations', { ...talk, subject: 'secret' })).status, 204);
  const [entry, ...more] = await history('ann@acme.test');
  assert.equal(more.length, 0);
  assert.deepEqual([entry.type, entry.data, entry.at], ['chat', { conversation: 7, channel: 'widget', url: talk.url }, '2026-01-02T03:04:05.000Z']);
  assert.deepEqual(await history('ann@acme.test', '&filter=notes'), []);
  await as(TOKEN, 'POST', '/conversations', { ...talk, email: 'jose@acme.test' });
  assert.equal((await history('ann@acme.test')).length, 0);
  assert.equal((await history('jose@acme.test')).length, 1);
  for (const bad of [{ url: 'javascript:alert(1)' }, { url: '/inbox/1' }, { email: 'x' }, { channel: 'phone' }, { id: 'a b' }]) assert.equal((await as(TOKEN, 'POST', '/conversations', { ...talk, ...bad })).status, 400, JSON.stringify(bad));
});
