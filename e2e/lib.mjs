// Two browsers, one visiting the shop and one the admin; started by run.mjs.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createConnection } from 'mysql2/promise';
import { chromium } from 'playwright-core';

export const { SHOP, ADMIN = `${SHOP}/admin`, OUT } = process.env;
const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Google Chrome not found; set CHROME_PATH');
const browser = await chromium.launch({ executablePath: chrome });
export const shopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
export const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
export const s = await shopCtx.newPage();
export const a = await adminCtx.newPage();

/** Unexpected errors in the page fail the flow at the end, even when every step worked. */
const problems = [];
for (const [name, page] of [['shop', s], ['admin', a]]) {
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  // Refused requests are logged by the browser; steps that expect a refusal check it themselves.
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && problems.push(`${name}: ${m.text().slice(0, 300)}`));
}
export const shot = (page, name, fullPage = true) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
export async function step(name, run) {
  try {
    await run();
    console.log('  ok  ', name);
  } catch (e) {
    console.log('  FAIL', name, '\n', e.stack.split('\n').slice(0, 12).join('\n  '));
    await Promise.all([shot(s, 'fail-shop'), shot(a, 'fail-admin')]);
    await browser.close();
    process.exit(1);
  }
}
export async function finish() {
  await browser.close();
  problems.forEach((p) => console.log('  page error:', p));
  process.exit(problems.length ? 1 : 0);
}
export const ready = (page) => page.waitForLoadState('networkidle');
export const password = `${randomBytes(9).toString('base64url')}1a`;
export const field = (label) => a.locator('.el-form-item:visible', { hasText: label }).first();
/** API call with the admin's session. */
export async function call(method, path, data) {
  const r = await adminCtx.request.fetch(`${SHOP}/api${path}`, { method, data });
  if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()} ${await r.text()}`);
  return r.json();
}
export const setup = () => call('POST', '/admin/auth/setup', { email: 'boss@example.com', name: 'Boss', password, siteName: 'Ningbo Fasteners', currency: 'USD', defaultLocale: 'en', timezone: 'Asia/Shanghai' });
export async function signIn(email, code) {
  await a.goto(`${ADMIN}/login`);
  await ready(a);
  await field('邮箱').locator('input').fill(email);
  await field('密码').locator('input').fill(password);
  await a.getByRole('button', { name: '登录' }).click();
  if (code) {
    await field('验证码').locator('input').fill(code);
    await a.getByRole('button', { name: '登录' }).click();
  }
}
/** For what no request can do, such as making something older. */
export async function query(sql, values) {
  const db = await createConnection(process.env.DATABASE_URL);
  try {
    return (await db.query(sql, values))[0];
  } finally {
    await db.end();
  }
}
/** Text of the newest mail to an address, read from the outbox (nothing is sent). */
export const mailTo = async (address) => (await query('SELECT html FROM emails WHERE recipient = ? ORDER BY id DESC LIMIT 1', [address]))[0].html;
