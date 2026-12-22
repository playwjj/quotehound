import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { matchStep, totp } from '../src/auth/totp';
import { setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
before(async () => {
  // Configured but never delivered: background jobs are off in tests.
  ctx = await startApp('accounts', { MAIL_FROM: 'shop@shop.test', SMTP_URL: 'smtp://127.0.0.1:1' });
  admin = await setupAdmin(ctx.client());
});
after(() => ctx?.stop());

const PASSWORD = 'correct horse 9';
const mails = (to: string) => ctx.db.selectFrom('emails').selectAll().where('recipient', '=', to).orderBy('id').execute();
const tokenIn = (html: string) => /token=([\w-]+)/.exec(html)![1]!;
const step = () => Math.floor(Date.now() / 30_000);
const customer = async () => (await admin.ok('GET', '/api/admin/customers')).data[0];

test('registering sends a link that confirms the address once', async () => {
  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'ann@acme.test', password: 'long enough 1', companyName: 'Acme', locale: 'zh' });
  assert.equal((await buyer.ok('GET', '/api/auth/me')).customer.emailVerified, false);
  assert.equal((await customer()).emailVerified, false);
  const [mail] = await mails('ann@acme.test');
  assert.match(mail!.html, /http:\/\/shop\.test\/zh\/account\/verify\?token=/);
  const token = tokenIn(mail!.html);
  assert.equal((await ctx.client().req('POST', '/api/auth/reset', { token, password: 'stolen password 1' })).status, 400, 'a confirmation link does not reset the password');
  await ctx.client().ok('POST', '/api/auth/verify', { token });
  assert.equal((await buyer.ok('GET', '/api/auth/me')).customer.emailVerified, true);
  assert.equal((await ctx.client().req('POST', '/api/auth/verify', { token })).body.code, 'reset_expired');
  await buyer.ok('POST', '/api/auth/verify/resend', {});
  assert.equal((await mails('ann@acme.test')).length, 1, 'nothing to resend once confirmed');
  assert.equal((await ctx.client().req('POST', '/api/auth/verify/resend', {})).status, 401);
});

test('a password reset by email confirms the address; expired links do not', async () => {
  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'bob@acme.test', password: 'long enough 1' });
  await ctx.db.updateTable('password_resets').set({ expires_at: new Date(Date.now() - 1000) }).execute();
  assert.equal((await buyer.req('POST', '/api/auth/verify', { token: tokenIn((await mails('bob@acme.test'))[0]!.html) })).status, 400);
  await buyer.ok('POST', '/api/auth/verify/resend', { locale: 'en' });
  await buyer.ok('POST', '/api/auth/forgot', { email: 'bob@acme.test' });
  const reset = tokenIn((await mails('bob@acme.test')).at(-1)!.html);
  assert.equal((await buyer.req('POST', '/api/auth/verify', { token: reset })).status, 400, 'nor the other way round');
  await buyer.ok('POST', '/api/auth/reset', { token: reset, password: 'long enough 2' });
  assert.equal((await buyer.ok('GET', '/api/auth/me')).customer.emailVerified, true);
});

test('codes follow RFC 6238 and work once', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) {
    assert.equal(totp(secret, Math.floor(seconds / 30)), code);
    assert.equal(matchStep(secret, code, null, seconds * 1000), Math.floor(seconds / 30));
  }
  assert.equal(matchStep(secret, '287 082', null, 89_000), 1, 'one step late');
  assert.equal(matchStep(secret, '287082', null, 120_000), null, 'two steps late');
  assert.equal(matchStep(secret, '287082', 1, 59_000), null, 'spent');
  for (const bad of ['', '28708', '2870820', 'abcdef']) assert.equal(matchStep(secret, bad, null, 59_000), null);
});

test('two-step sign-in: setup, login, replay, switching off', async () => {
  const me = ctx.client();
  const login = (code?: string) => me.req('POST', '/api/admin/auth/login', { email: 'boss@shop.test', password: PASSWORD, code });
  await login();
  const other = ctx.client();
  await other.ok('POST', '/api/admin/auth/login', { email: 'boss@shop.test', password: PASSWORD });
  const { secret, url } = await me.ok('POST', '/api/admin/auth/two-factor/new');
  assert.match(url, /^otpauth:\/\/totp\/Test%20Shop:boss%40shop\.test\?secret=[A-Z2-7]{32}&issuer=Test%20Shop$/);
  assert.equal((await me.req('POST', '/api/admin/auth/two-factor', { secret, code: '000000', password: 'wrong' })).status, 400);
  const first = step();
  await me.ok('POST', '/api/admin/auth/two-factor', { secret, code: totp(secret, first), password: PASSWORD });
  assert.equal((await other.req('GET', '/api/admin/settings')).status, 401, 'other sessions end');
  const status = await me.ok('GET', '/api/admin/auth/status');
  assert.equal(status.admin.twoFactor, true);
  assert.ok(!JSON.stringify([status, await me.ok('GET', '/api/admin/admins')]).includes(secret));

  const asked = await login();
  assert.deepEqual([asked.status, asked.body.code], [401, 'two_factor']);
  assert.equal((await me.req('POST', '/api/admin/auth/login', { email: 'boss@shop.test', password: 'nope nope nope' })).body.code, undefined, 'a wrong password does not reveal it');
  const stored = (await ctx.db.selectFrom('admins').select('totp_secret').where('email', '=', 'boss@shop.test').executeTakeFirstOrThrow()).totp_secret!;
  assert.ok(stored.startsWith('v1.') && !stored.includes(secret), 'encrypted in the database');
  assert.equal((await login(totp(secret, first))).body.code, 'two_factor_wrong', 'the setup code is spent');
  process.env.SECRET_KEY = 'not the key it was sealed with';
  assert.equal((await login(totp(secret, first + 1))).body.code, 'two_factor_key', 'a wrong key never lets anyone in');
  delete process.env.SECRET_KEY;
  const next = totp(secret, first + 1);
  assert.equal((await login(next)).status, 200);
  assert.equal((await login(next)).status, 400);

  await ctx.db.updateTable('admins').set({ totp_step: first - 5 }).execute();
  assert.equal((await me.req('POST', '/api/admin/auth/two-factor/off', { code: '000000', password: PASSWORD })).status, 400);
  await me.ok('POST', '/api/admin/auth/two-factor/off', { code: totp(secret, step()), password: PASSWORD });
  assert.equal((await login()).status, 200);
  admin = me;
});

test('an administrator can switch it off for a colleague, not for themselves', async () => {
  const { id } = await admin.ok('POST', '/api/admin/admins', { email: 'sam@shop.test', name: 'Sam', password: PASSWORD, role: 'sales' });
  const sam = ctx.client();
  const login = () => sam.req('POST', '/api/admin/auth/login', { email: 'sam@shop.test', password: PASSWORD });
  await login();
  const { secret } = await sam.ok('POST', '/api/admin/auth/two-factor/new');
  await sam.ok('POST', '/api/admin/auth/two-factor', { secret, code: totp(secret, step()), password: PASSWORD });
  assert.equal((await sam.req('DELETE', `/api/admin/admins/${id}/two-factor`)).status, 403);
  await admin.ok('DELETE', `/api/admin/admins/${id}/two-factor`);
  assert.equal((await login()).status, 200);
  const own = (await admin.ok('GET', '/api/admin/admins'))[0].id;
  assert.equal((await admin.req('DELETE', `/api/admin/admins/${own}/two-factor`)).status, 400);
});

test('every administrator is told when bank accounts change', async () => {
  await admin.ok('POST', '/api/admin/admins', { email: 'eve@shop.test', name: 'Eve', password: PASSWORD, role: 'admin' });
  const bankAccounts = [{ label: 'Main', currency: 'USD', beneficiary: 'Shop', bankName: 'Big Bank', accountNumber: '1234567890', swift: '', bankAddress: '' }];
  const warned = async (to: string) => (await mails(to)).filter((m) => m.subject.includes('Bank accounts changed')).length;
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts });
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts, companyName: 'Shop Ltd' });
  assert.deepEqual(await Promise.all(['boss@shop.test', 'eve@shop.test', 'sam@shop.test'].map(warned)), [1, 1, 0]);
  const html = (await mails('eve@shop.test'))[0]!.html;
  assert.ok(html.includes('7890') && !html.includes('1234567890'));
});

test('old logs are deleted only when a period is set', async () => {
  const { SettingsService } = await import('../src/settings/settings.service');
  const settings = ctx.app.get(SettingsService);
  const count = async (t: 'emails' | 'audit_log' | 'inbound_emails') => Number((await ctx.db.selectFrom(t).select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);
  await ctx.db.updateTable('emails').set({ status: 'sent' }).where('recipient', '=', 'ann@acme.test').execute();
  const later = Date.now() + 40 * 86_400_000;
  const before = [await count('emails'), await count('audit_log')];
  await settings.purgeLogs(later);
  assert.deepEqual([await count('emails'), await count('audit_log')], before);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { mailRetentionDays: 7 })).status, 400);
  await admin.ok('PUT', '/api/admin/settings', { mailRetentionDays: 30, auditRetentionDays: 60 });
  await settings.purgeLogs(later);
  assert.equal(await count('emails'), before[0]! - 1, 'queued mail stays');
  assert.ok((await count('audit_log')) >= before[1]!, '60 days are not over');
  await settings.purgeLogs(Date.now() + 61 * 86_400_000);
  assert.equal(await count('audit_log'), 0);
});
