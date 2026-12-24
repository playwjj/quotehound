// The whole path of an order: setup, product, inquiry, quotation, invoices, payment.
import { writeFile } from 'node:fs/promises';
import { a, ADMIN, finish, OUT, password, ready, s, SHOP, shopCtx, shot, step } from './lib.mjs';

await step('admin setup wizard', async () => {
  await a.goto(ADMIN + '/'); await ready(a);
  await a.getByRole('heading', { name: '初始化' }).waitFor();
  const f = (l) => a.locator('.el-form-item', { hasText: l }).locator('input');
  await f('站点名称').fill('Ningbo Fasteners'); await f('您的姓名').fill('Boss'); await f('邮箱').fill('boss@example.com'); await f('密码').fill(password);
  await shot(a, '01-setup');
  await a.getByRole('button', { name: '完成初始化' }).click(); await a.waitForURL((u) => u.pathname.endsWith('/quotes')); await ready(a);
});
await step('settings: company, bank', async () => {
  await a.goto(ADMIN + '/settings'); await ready(a);
  await a.locator('.el-form-item', { hasText: '公司全称' }).locator('input').fill('宁波紧固件有限公司 Ningbo Fasteners Co., Ltd.');
  await a.getByRole('tab', { name: '收款账户' }).click();
  await a.getByRole('button', { name: '添加账户' }).click();
  const f = (l) => a.locator('.el-tab-pane:visible .el-form-item', { hasText: l }).first().locator('input');
  await f('内部名称').fill('USD 主账户'); await f('收款人').fill('Ningbo Fasteners'); await f('开户行').fill('Bank of China 中国银行'); await f('账号').fill('TEST-000-111'); await f('SWIFT').fill('BKCHCNBJ92A');
  await a.getByRole('button', { name: '保存', exact: true }).click(); await a.getByText('设置已保存').waitFor(); await shot(a, '02-bank');
});
await step('product: create with image', async () => {
  await a.goto(ADMIN + '/products/new'); await ready(a);
  const f = (l) => a.locator('.el-form-item', { hasText: l }).first().locator('input,textarea').first();
  await f('名称（英文').fill('Hex Bolt M8'); await f('名称（中文').fill('六角螺栓 M8'); await f('基准价（').fill('1.25'); await f('SKU').fill('HB-M8');
  await a.locator('.el-form-item', { hasText: '状态' }).first().locator('.el-select').click(); await a.getByRole('option', { name: '已发布' }).click();
  await a.locator('.el-form-item', { hasText: '谁能看到价格' }).locator('.el-select').click(); await a.getByRole('option', { name: '公开价' }).click();
  await a.locator('input[type=file]').setInputFiles(`${OUT}/01-setup.png`); await a.locator('figure img').waitFor();
  await a.getByRole('button', { name: '添加规格' }).click(); await a.getByPlaceholder('名称（英文/默认）').last().fill('Zinc'); await a.getByPlaceholder('名称（中文）').last().fill('镀锌');
  await a.getByRole('button', { name: '保存', exact: true }).click(); await a.waitForURL(/products\/\d+/); await ready(a); await a.getByRole('heading', { name: 'Hex Bolt M8' }).waitFor(); await shot(a, '03-product');
});
await step('shop home + list + filter', async () => {
  await s.goto(SHOP + '/en?utm_source=fair'); await ready(s); await shot(s, '10-home');
  await s.goto(SHOP + '/en/products'); await ready(s); await s.getByText('Filters').click(); await s.getByLabel(/Aluminium/).check(); await s.getByText('2 products').waitFor(); await shot(s, '11-list');
});
await step('shop product + basket', async () => {
  await s.goto(SHOP + '/en/products/hex-bolt-m8'); await ready(s);
  await s.getByRole('button', { name: 'Add to inquiry' }).click(); await s.getByRole('alert').getByText('Choose an option').waitFor();
  await s.getByText('Zinc').click(); await s.getByLabel(/Quantity/).fill('5000'); await s.getByRole('button', { name: 'Add to inquiry' }).click(); await shot(s, '12-product');
  await s.goto(SHOP + '/en/products/demo-widget'); await ready(s); await s.getByLabel(/Quantity/).fill('5'); await s.getByRole('button', { name: 'Add to inquiry' }).click(); await s.getByText('The minimum order is 100').waitFor();
  await s.getByLabel(/Quantity/).fill('2000'); await s.getByRole('button', { name: 'Add to inquiry' }).click(); await s.getByRole('link', { name: 'View basket' }).click();
  await s.getByText('Your details').waitFor(); await ready(s);
});
let token;
await step('inquiry', async () => {
  await s.getByLabel('Email').fill('buyer@acme.example'); await s.getByLabel('Company').fill('ACME GmbH'); await s.getByLabel('Country').fill('Germany'); await s.getByLabel('Notes', { exact: true }).fill('Need by March');
  await shot(s, '13-inquiry');
  await s.getByRole('button', { name: 'Send inquiry' }).click(); await s.waitForURL(/quotes\//); await s.getByText('Inquiry sent').waitFor(); await shot(s, '14-sent');
  token = s.url().split('/quotes/')[1].split('?')[0];
});
await step('admin quote', async () => {
  await a.goto(ADMIN + '/quotes'); await ready(a); await shot(a, '20-quotes'); await a.getByRole('link', { name: /^Q-/ }).first().click();
  await a.getByText('报价明细').waitFor(); await ready(a);
  await a.locator('.el-form-item', { hasText: '运费' }).locator('input').fill('120');
  await a.locator('.el-form-item', { hasText: '给客户的备注' }).locator('textarea').fill('T/T 30% deposit, 70% before shipment. 交期 20 天');
  await shot(a, '21-quote'); await a.getByRole('button', { name: '发送报价' }).click(); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click(); await a.getByText('报价已发送').waitFor();
});
await step('buyer accepts', async () => {
  await s.reload(); await ready(s); await shot(s, '30-buyer-quote'); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('Accept this quotation for').waitFor(); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('You accepted this quotation').waitFor();
});
await step('proforma', async () => {
  await a.reload(); await ready(a); await a.getByRole('button', { name: '开形式发票' }).click(); await a.getByText('付款计划').waitFor(); await a.waitForTimeout(400); await shot(a, '40-pi', false);
  await a.getByRole('button', { name: '开具并通知客户' }).click(); await a.waitForURL(/invoices\/\d+/); await ready(a);
});
await step('payment', async () => {
  await a.getByRole('button', { name: '登记收款' }).first().click(); await a.waitForTimeout(400); await a.locator('.el-dialog').getByRole('button', { name: '登记', exact: true }).click(); await a.getByText('收款记录').waitFor(); await a.waitForTimeout(400); await shot(a, '41-invoice');
});
await step('commercial invoice', async () => {
  await a.getByRole('link', { name: /报价单 Q-/ }).click(); await a.getByRole('button', { name: '开商业发票' }).click(); await a.getByText('报关信息均可不填').waitFor(); await a.getByRole('button', { name: '开具并通知客户' }).last().click(); await a.waitForURL(/invoices\/\d+/); await ready(a);
});
await step('buyer sees payment', async () => {
  await s.goto(`${SHOP}/zh/quotes/${token}`); await ready(s); await s.getByText('部分').or(s.getByText('已付清')).first().waitFor(); await shot(s, '42-buyer-zh');
});
await step('register + account', async () => {
  await s.goto(SHOP + '/en/account/register'); await ready(s); await s.getByLabel('Email').fill(`w${Date.now()}@acme.example`); await s.getByLabel('Password').fill(password); await s.getByLabel('Company').fill('ACME'); await s.getByRole('button', { name: 'Create account' }).click(); await s.getByText('awaiting approval').waitFor(); await shot(s, '50-account');
});
await step('admin approves customer', async () => {
  await a.goto(ADMIN + '/customers'); await ready(a); await a.getByText('ACME').first().click(); await a.getByRole('button', { name: '审核客户' }).click(); await a.getByRole('button', { name: '审核通过' }).click(); await a.getByText('已保存').waitFor();
});
await step('other admin pages render', async () => {
  for (const p of ['products', 'taxonomy', 'price-lists', 'content', 'invoices', 'customers']) { await a.goto(`${ADMIN}/${p}`); await ready(a); await shot(a, `60-${p}`, false); }
});
await step('mobile, no sideways scroll', async () => {
  await s.setViewportSize({ width: 375, height: 740 });
  for (const p of ['/en', '/en/products', '/en/products/demo-widget', '/en/inquiry', `/en/quotes/${token}`, '/en/account']) {
    await s.goto(SHOP + p); await ready(s);
    const over = await s.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) throw new Error(`${p} overflows by ${over}px`);
  }
  await s.goto(SHOP + '/en/products'); await ready(s); await shot(s, '70-mobile', false);
});
for (const [n, u] of [['quote-en', `/api/quotes/${token}/pdf`], ['quote-zh', `/api/quotes/${token}/pdf?lang=zh`]]) await writeFile(`${OUT}/${n}.pdf`, await (await shopCtx.request.get(SHOP + u)).body());
const inv = (await (await shopCtx.request.get(`${SHOP}/api/quotes/${token}`)).json()).invoices;
for (const i of inv) await writeFile(`${OUT}/${i.type}.pdf`, await (await shopCtx.request.get(`${SHOP}/api/quotes/${token}/invoices/${i.id}/pdf?lang=zh`)).body());
await finish();
