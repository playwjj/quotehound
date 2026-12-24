// Confirming an address, two-step sign-in, CSV import.
import { createHmac } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { a, ADMIN, call, field, finish, mailTo, OUT, password, ready, s, setup, SHOP, shot, signIn, step } from './lib.mjs';

/** What the phone shows; `ahead` = the next code. */
function code(secret, ahead = 0) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const h = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

await step('setup', setup);
await step('buyer registers and is asked to confirm the address', async () => {
  await s.goto(`${SHOP}/en/account/register`);
  await ready(s);
  const form = s.locator('main form');
  await form.getByLabel(/Email/).fill('ann@acme.example');
  await form.locator('input[type=password]').fill(password);
  await form.getByLabel(/Company/).fill('Acme GmbH');
  await form.getByRole('button').click();
  await s.getByText('Please confirm your email address with the link we sent to ann@acme.example').waitFor();
  await shot(s, 'verify-1-account');
});
await step('staff see that it is unconfirmed', async () => {
  await a.goto(`${ADMIN}/customers`);
  await a.getByText('邮箱未验证').first().waitFor();
  await a.getByText('Acme GmbH').click();
  await a.getByRole('button', { name: '审核客户' }).click();
  await a.getByText('我已通过其他方式核实此邮箱').waitFor();
  await a.waitForTimeout(400);
  await shot(a, 'verify-2-admin', false);
});
await step('the link in the mail confirms it', async () => {
  const link = /href="([^"]*account\/verify[^"]*)"/.exec(await mailTo('ann@acme.example'))[1].replaceAll('&#38;', '&');
  await s.goto(SHOP + new URL(link).pathname + new URL(link).search);
  await ready(s);
  await s.getByRole('button', { name: 'Confirm address' }).click();
  await s.getByText('Thank you, your address is confirmed').waitFor();
  if (await s.getByRole('button', { name: 'Confirm address' }).count()) throw new Error('the button is still there');
  await shot(s, 'verify-3-done');
  await s.getByRole('link', { name: 'Go to my account' }).click();
  await s.getByText('awaiting approval').waitFor();
  if (await s.getByText('Please confirm').count()) throw new Error('still asked');
  await a.reload();
  await a.getByRole('heading', { name: 'Acme GmbH' }).waitFor();
  if (await a.getByText('邮箱未验证').count()) throw new Error('still unconfirmed');
});

let secret;
await step('two-step sign-in: switch on', async () => {
  await a.goto(`${ADMIN}/account`);
  await a.getByRole('button', { name: '开启两步验证' }).click();
  await a.getByAltText('两步验证二维码').waitFor();
  secret = (await a.locator('code').innerText()).replace(/\s/g, '');
  await a.waitForTimeout(400);
  await shot(a, 'totp-1-setup', false);
  const panel = a.locator('.panel', { hasText: '两步验证' });
  await panel.getByPlaceholder('6 位验证码').fill(code(secret));
  await panel.getByPlaceholder('当前密码').fill(password);
  await panel.getByRole('button', { name: '确认开启' }).click();
  await a.getByText('已开启', { exact: true }).waitFor();
});
await step('two-step sign-in: login asks for the code', async () => {
  await a.context().clearCookies();
  await signIn('boss@example.com', '000000');
  await a.getByText('验证码不正确').first().waitFor();
  await a.waitForTimeout(400);
  await shot(a, 'totp-2-login', false);
  await field('验证码').locator('input').fill(code(secret, 1)); // the current one was spent on setup
  await a.getByRole('button', { name: '登录' }).click();
  await a.waitForURL(/quotes/);
});

await step('products: errors, preview, import', async () => {
  const pick = async (name, content) => {
    await writeFile(`${OUT}/${name}`, content);
    await a.locator('input[type=file]').setInputFiles(`${OUT}/${name}`);
  };
  await a.goto(`${ADMIN}/products`);
  await ready(a);
  await a.getByRole('button', { name: '导入 / 导出 CSV' }).click();
  const dialog = a.getByRole('dialog');
  const template = decodeURIComponent((await dialog.locator('a', { hasText: '下载模板' }).getAttribute('href')).split(',').slice(1).join(','));
  await pick('bad.csv', 'SKU,名称,起订量\nX-1,Bolt,ten\nX-2,,5\n');
  await dialog.getByText('起订量：必须是整数').waitFor();
  await dialog.getByText('名称：新商品必须填写').waitFor();
  await a.waitForTimeout(400);
  await shot(a, 'import-1-errors', false);
  await pick('template.csv', template);
  await dialog.getByText('将新增 1，更新 0').waitFor();
  await dialog.getByText('会新建分类：Fasteners').waitFor();
  await a.waitForTimeout(400);
  await shot(a, 'import-2-preview', false);
  // "名称" and "螺栓" as Excel on Chinese Windows saves them (GB18030).
  await pick('gbk.csv', Buffer.concat([Buffer.from('SKU,'), Buffer.from([0xc3, 0xfb, 0xb3, 0xc6]), Buffer.from('\nGB-1,'), Buffer.from([0xc2, 0xdd, 0xcb, 0xa8]), Buffer.from('\n')]));
  await dialog.getByText('螺栓').waitFor();
  await pick('template.csv', template);
  await dialog.getByText('会新建分类：Fasteners').waitFor();
  await dialog.getByRole('button', { name: '确认导入' }).click();
  await dialog.getByText('导入完成：新增 1，更新 0').waitFor();
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click();
  await a.getByRole('link', { name: 'Hex Bolt' }).waitFor();
});
await step('price list: import from the template', async () => {
  await call('POST', '/admin/price-lists', { name: 'Gold Euro', tier: 'gold', currency: 'EUR', taxInclusive: false, discountPct: null });
  await a.goto(`${ADMIN}/price-lists`);
  await ready(a);
  await a.getByText('Gold Euro').first().click();
  await a.getByRole('button', { name: '导入 / 导出 CSV' }).click();
  const dialog = a.getByRole('dialog');
  await writeFile(`${OUT}/prices.csv`, 'SKU,起始数量,单价\nBOLT-M8,500,0.11\nBOLT-M8-60,5000,0.09\n');
  await a.locator('input[type=file]').setInputFiles(`${OUT}/prices.csv`);
  await dialog.getByText('将新增 2，更新 0').waitFor();
  await a.waitForTimeout(400);
  await shot(a, 'import-3-prices', false);
  await dialog.getByRole('button', { name: '确认导入' }).click();
  await dialog.getByText('导入完成').waitFor();
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click();
  await a.getByText('≥ 5000').waitFor();
});
await step('settings: retention, staff list', async () => {
  await a.goto(`${ADMIN}/settings`);
  await ready(a);
  await a.getByText('操作记录保留天数').waitFor();
  await shot(a, 'settings-retention');
  await a.getByRole('tab', { name: '员工账号' }).click();
  await a.getByText('已开启').waitFor();
});
await finish();
