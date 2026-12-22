// Keeping the price, order progress, exports, phone layout of the quotation, and the admin in English.
import { readFile } from 'node:fs/promises';
import { a, ADMIN, call, field, finish, ready, s, setup, SHOP, shot, step } from './lib.mjs';

await step('logo and browser icon', async () => {
  await a.goto(`${ADMIN}/login`); await ready(a); await a.getByRole('img', { name: 'QuoteHound' }).waitFor(); await shot(a, '00-setup', false);
  if (await a.evaluate(() => [...document.images].some((i) => !i.naturalWidth))) throw new Error('broken image');
  const icon = await a.context().request.get(await a.evaluate(() => document.querySelector('link[rel=icon]').href));
  if (icon.headers()['content-type'] !== 'image/png') throw new Error(`icon: ${icon.status()} ${icon.headers()['content-type']}`);
});
await setup();
const post = async (path, data) => { const r = await s.context().request.post(SHOP + path, { data }); if (!r.ok()) throw new Error(await r.text()); return r.json(); };
const { token } = await post('/api/inquiries', { email: 'buyer@acme.example', company: 'ACME GmbH', items: [{ slug: 'demo-widget', qty: 1000 }] });
const [{ id }] = (await call('GET', '/admin/quotes')).data;
const q = await call('GET', `/admin/quotes/${id}`);
await call('PUT', `/admin/quotes/${id}`, { ...q, discount: null, freight: '80', duty: null, validUntil: '2099-01-01', lines: q.lines.map((l) => ({ ...l, unitPrice: '3.40', discount: '50', taxRate: '0' })), send: true });
const page = `${SHOP}/en/quotes/${token}`;
await post(`/api/quotes/${token}/counter`, { revision: 1, note: 'Can you do 3.00?', lines: [{ lineId: q.lines[0].id, qty: 1000, unitPrice: '3.00' }] });

await step('staff keep the price', async () => {
  await a.goto(`${ADMIN}/quotes/${id}`); await ready(a);
  await a.getByRole('button', { name: '维持原价' }).click(); await a.waitForTimeout(400);
  await a.locator('.el-message-box textarea').fill('Steel prices went up.'); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click();
  await a.getByText('已回复：维持原价').waitFor(); await a.waitForTimeout(400); await shot(a, '01-kept');
  await a.goto(`${ADMIN}/quotes`); await ready(a); await a.getByText('待跟进 0').waitFor();
});
await step('buyer reads the answer on a phone, no sideways scroll, then accepts', async () => {
  await s.setViewportSize({ width: 375, height: 740 });
  await s.goto(page); await ready(s); await s.getByText('Steel prices went up.').waitFor();
  const card = s.locator('ul li', { hasText: 'Demo Widget' }).first(); await card.getByText('USD 3,350.00').waitFor();
  const wide = await s.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'auto').length);
  if (wide) throw new Error('something still scrolls sideways');
  await shot(s, '02-phone');
  await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('Accept this quotation for').waitFor(); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('You accepted this quotation').waitFor();
});
await step('staff enter the progress', async () => {
  await a.goto(`${ADMIN}/quotes?view=orders`); await ready(a); await a.getByText('进行中订单 1').click(); await a.getByRole('link', { name: /^Q-/ }).click(); await ready(a);
  await a.locator('.el-radio-button', { hasText: '已发货' }).click();
  await field('承运商').locator('input').fill('Maersk'); await field('运单号').locator('input').fill('MSKU1234567'); await field('查询链接').locator('input').fill('https://www.example.com/track');
  await field('预计到达').locator('input').fill('2099-02-03'); await a.keyboard.press('Enter');
  if (!(await field('发货日期').locator('input').inputValue())) throw new Error('no shipping date');
  await a.getByRole('button', { name: '保存进度' }).click(); await a.getByText('已保存，并通知客户').waitFor(); await a.waitForTimeout(400); await shot(a, '03-progress');
});
await step('buyer sees it', async () => {
  await s.reload(); await ready(s); await s.getByRole('heading', { name: 'Order status' }).waitFor(); await s.getByText('Your order has been shipped.').waitFor(); await s.getByText('Expected arrival').waitFor(); await s.getByText('3 Feb 2099').waitFor();
  if (await s.getByRole('link', { name: 'MSKU1234567' }).getAttribute('href') !== 'https://www.example.com/track') throw new Error('link');
  await shot(s, '04-phone-progress'); await s.setViewportSize({ width: 1280, height: 900 }); await shot(s, '05-progress');
});
await step('export', async () => {
  await a.goto(`${ADMIN}/quotes`); await ready(a); await a.getByRole('button', { name: '导出 CSV' }).click(); await a.waitForTimeout(400); await shot(a, '06-export', false);
  await a.locator('.el-dialog .el-date-editor').click(); await a.getByRole('button', { name: '今年' }).click();
  const [d] = await Promise.all([a.waitForEvent('download'), a.locator('.el-dialog__footer').getByText('下载').click()]);
  const text = await readFile(await d.path(), 'utf8'); if (!text.includes('单号') || !text.includes('ACME GmbH')) throw new Error(text.slice(0, 200));
});
await step('admin in English', async () => {
  await a.keyboard.press('Escape'); await a.goto(`${ADMIN}/quotes/${id}`); await ready(a);
  await a.getByRole('button', { name: 'English' }).click(); await a.getByRole('heading', { name: 'Order status' }).waitFor(); await ready(a); await shot(a, '10-en-quote');
  for (const p of ['dashboard', 'quotes', 'inbound', 'invoices', 'customers', 'products', 'products/new', 'taxonomy', 'price-lists', 'content', 'settings', 'account']) {
    await a.goto(`${ADMIN}/${p}`); await ready(a); await a.waitForTimeout(200); await shot(a, `11-en-${p.replace('/', '-')}`);
    const left = await a.evaluate(() => (document.body.innerText.match(/.*[\u4e00-\u9fff].*/g) ?? []).filter((x) => !/^\s*中文( ·)?/.test(x) && !/演示|材质|铝|钢|关于|出口零税率|增值税/.test(x)));
    // Names from the demo data and the tax presets are content.
    if (left.length) throw new Error(`${p}: ${left.slice(0, 5).join(' | ')}`);
  }
  await call('POST', '/admin/categories', { name: 'Bolts', slug: 'bolts' });
  await a.goto(`${ADMIN}/settings?tab=audit`); await ready(a); await a.getByText('Created category').first().waitFor(); await shot(a, '13-en-audit');
  await a.goto(`${ADMIN}/taxonomy`); await ready(a); await a.getByRole('row', { name: /Bolts/ }).getByRole('button', { name: 'Delete' }).click();
  await a.locator('.el-message-box').getByRole('button', { name: 'Delete' }).waitFor(); await a.waitForTimeout(400); await shot(a, '14-en-delete', false); await a.locator('.el-message-box').getByRole('button', { name: 'Cancel' }).click();
  await a.goto(`${ADMIN}/quotes/${id}`); await ready(a); await a.getByRole('button', { name: 'Issue proforma invoice' }).click(); await a.waitForTimeout(400); await shot(a, '15-en-proforma', false);
  await a.goto(`${ADMIN}/settings?tab=bank`); await ready(a); await a.getByRole('button', { name: 'Add bank account' }).click(); await a.getByText('Account number').first().waitFor(); await shot(a, '16-en-bank');
  await a.goto(`${ADMIN}/settings?tab=admins`); await ready(a); await a.getByRole('button', { name: 'Add staff account' }).waitFor(); await shot(a, '17-en-staff');
  const { id: copy } = await call('POST', `/admin/quotes/${id}/copy`); await a.goto(`${ADMIN}/quotes/${copy}`); await ready(a); await shot(a, '12-en-edit');
  await a.getByRole('button', { name: '中文' }).click(); await a.getByText('报价明细').waitFor();
});
await finish();
