import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

const SECRET = 'channel-secret';
let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let chat: Server;
let url: string;
let origin: string | undefined;
before(async () => {
  chat = createServer((req, res) => {
    origin = req.headers.origin;
    const key = /^\/v1\/widget\/(\w+)\/config$/.exec(req.url ?? '')?.[1];
    res.statusCode = key === 'wg_ok' ? 200 : key === 'wg_blocked' ? 403 : 404;
    res.end(JSON.stringify({ storeName: 'Desk', contactFields: [{ key: 'inquiries' }] }));
  });
  await new Promise<void>((r) => chat.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(chat.address() as AddressInfo).port}`;
  ctx = await startApp('chat', { CHATHOUND_IDENTITY_SECRET: SECRET });
  admin = await setupAdmin(ctx.client());
  await admin.ok('POST', '/api/admin/products', product());
});
after(async () => {
  chat?.close();
  await ctx?.stop();
});
const inquire = (c: Client) => c.ok('POST', '/api/inquiries', { email: 'ann@acme.test', items: [{ slug: 'steel-bolt', qty: 1000 }] });

test('the chat is off until address and channel are set; the secret never leaves the server', async () => {
  const guest = ctx.client();
  assert.equal((await guest.ok('GET', '/api/site')).chat, null);
  assert.deepEqual(await guest.ok('GET', '/api/chat'), {});
  for (const chatUrl of ['javascript:alert(1)', 'https://x.test/widget', 'x.test', 'https://u:p@x.test']) assert.equal((await admin.req('PUT', '/api/admin/settings', { chatUrl })).status, 400, chatUrl);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { chatChannel: 'a"b' })).status, 400);
  await admin.ok('PUT', '/api/admin/settings', { chatUrl: `${url}/`, chatChannel: 'wg_ok', chatField: 'inquiries' });
  assert.deepEqual((await guest.ok('GET', '/api/site')).chat, { url, channel: 'wg_ok' });
  const settings = await admin.ok('GET', '/api/admin/settings');
  assert.equal(settings.chatIdentity, true);
  assert.ok(!JSON.stringify(settings).includes(SECRET));
});

test('only approved customers with a confirmed address are signed; inquiries of others stay private', async () => {
  const guest = ctx.client();
  const theirs = await inquire(guest);
  assert.deepEqual(await guest.ok('GET', '/api/chat'), {});
  assert.deepEqual(await guest.ok('GET', `/api/chat?quote=${theirs.token}`), { customAttributes: { inquiries: `${theirs.number} (pending)` } });
  assert.deepEqual(await guest.ok('GET', '/api/chat?quote=guess'), {});

  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'Ann@acme.test', password: 'long enough 1', contactName: 'Ann' });
  assert.deepEqual(await buyer.ok('GET', '/api/chat'), { email: 'ann@acme.test', name: 'Ann' }, 'same address, but not proven: no signature and no guest inquiry');

  const { id } = (await admin.ok('GET', '/api/admin/customers')).data[0];
  const body = { contactName: 'Ann', companyName: null, country: null, phone: null, tier: 'standard', approvalStatus: 'approved', taxExempt: false, merchantNote: null };
  await admin.ok('PUT', `/api/admin/customers/${id}`, body);
  assert.equal((await buyer.ok('GET', '/api/chat')).identifierHash, undefined, 'approved, but the address is not confirmed');
  await admin.ok('PUT', `/api/admin/customers/${id}`, { ...body, emailVerified: true });
  const own = await inquire(buyer);
  const me = await buyer.ok('GET', '/api/chat');
  assert.equal(me.identifierHash, createHmac('sha256', SECRET).update(`ann@acme.test:${me.expires}`).digest('hex'));
  const left = me.expires - Date.now() / 1000;
  assert.ok(left > 86_400 && left <= 2 * 86_400);
  assert.deepEqual(me.customAttributes, { inquiries: `${own.number} (pending), ${theirs.number} (pending)` }, 'with the address confirmed, the guest inquiry is theirs');
});

test('the connection check asks like a browser on this site and explains failures', async () => {
  const check = (chatChannel: string, chatField = '') => admin.req('POST', '/api/admin/chat/check', { chatUrl: url, chatChannel, chatField });
  assert.deepEqual((await check('wg_ok', 'inquiries')).body, { storeName: 'Desk', fieldFound: true });
  assert.equal(origin, 'http://shop.test');
  assert.equal((await check('wg_ok', 'other')).body.fieldFound, false);
  assert.equal((await check('wg_ok')).body.fieldFound, null);
  assert.match((await check('wg_blocked')).body.message, /allowed origins/);
  assert.match((await check('wg_nope')).body.message, /channel key/);
  assert.equal((await ctx.client().req('POST', '/api/admin/chat/check', { chatUrl: url, chatChannel: 'wg_ok', chatField: '' })).status, 401);
  await admin.ok('POST', '/api/admin/admins', { email: 's@shop.test', name: 'S', password: 'long enough 1', role: 'sales' });
  const sales = ctx.client();
  await sales.ok('POST', '/api/admin/auth/login', { email: 's@shop.test', password: 'long enough 1' });
  assert.equal((await sales.req('POST', '/api/admin/chat/check', { chatUrl: url, chatChannel: 'wg_ok', chatField: '' })).status, 403);
});
