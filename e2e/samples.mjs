// Samples, WhatsApp, follow-ups, PDF catalog.
import { writeFile } from 'node:fs/promises';
import { a, ADMIN, adminCtx, call, field, finish, OUT, ready, s, setup, SHOP, shot, step } from './lib.mjs';

await step('setup', async () => { await setup(); await call('PUT', '/admin/settings', { companyName: '宁波紧固件 Ningbo Fasteners', tagline: { en: 'Fasteners for industry', zh: '工业紧固件' }, bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'X', bankName: 'BOC', accountNumber: 'T-1' }] }); });
await step('settings UI: WhatsApp and reminders', async () => {
  await a.goto(ADMIN + '/settings'); await ready(a); await field('WhatsApp').locator('input').fill('+86 138 0000 0000');
  await a.getByRole('button', { name: '保存', exact: true }).click(); await a.getByText('设置已保存').waitFor(); await a.getByRole('tab', { name: '价格与提醒' }).click(); await a.getByText('未报价时提醒我').waitFor(); await shot(a, 'x1-settings');
});
await step('product UI: sample', async () => {
  await a.goto(ADMIN + '/products'); await ready(a); await a.getByRole('link', { name: 'Demo Widget' }).click(); await a.getByText('提供样品').click(); await field('样品单价').locator('input').fill('15'); await a.getByRole('button', { name: '保存', exact: true }).click(); await a.getByText('已保存').waitFor();
});
let sampleUrl;
await step('shop: WhatsApp button and sample request', async () => {
  await s.goto(SHOP + '/en/products/demo-widget'); await ready(s);
  const href = await s.getByRole('link', { name: 'Ask on WhatsApp' }).getAttribute('href'); if (!href.startsWith('https://wa.me/8613800000000?text=Hello')) throw new Error(href); console.log('  ', decodeURIComponent(href.split('text=')[1]));
  await shot(s, 'x2-product'); await s.getByRole('link', { name: 'Request a sample' }).click(); await s.getByRole('heading', { name: 'Request a sample' }).waitFor(); await ready(s);
  await s.getByLabel('Email').fill('buyer@acme.example'); await s.getByLabel('Phone').fill('+49 170 1234567'); await shot(s, 'x3-sample'); await s.getByRole('button', { name: 'Send inquiry' }).click(); await s.waitForURL(/quotes\//); await s.getByText('Sample order').waitFor(); sampleUrl = s.url();
  console.log('  ', decodeURIComponent((await s.getByRole('link', { name: /on WhatsApp/ }).getAttribute('href')).split('text=')[1]).replace(/quotes\/.*/, 'quotes/…').replaceAll('\n', ' | '));
});
await step('admin quotes the sample (price prefilled), buyer accepts', async () => {
  await a.goto(ADMIN + '/quotes'); await ready(a); await a.getByRole('link', { name: /^Q-/ }).click(); await a.getByText('报价明细').waitFor(); await ready(a);
  if (await a.getByLabel('单价').last().inputValue() !== '15') throw new Error('not prefilled'); await a.getByRole('link', { name: 'WhatsApp 联系' }).waitFor();
  await field('运费').locator('input').fill('20'); await a.getByRole('button', { name: '发送报价' }).click(); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click(); await a.getByText('报价已发送').waitFor();
  await s.goto(sampleUrl); await ready(s); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('Accept this quotation for USD 35.00').waitFor(); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('You accepted').waitFor();
});
await step('bulk order credits the sample', async () => {
  const { number } = await call('POST', '/inquiries', { email: 'buyer@acme.example', items: [{ slug: 'demo-widget', qty: 2000 }] });
  await a.goto(ADMIN + '/quotes'); await ready(a); await a.getByRole('link', { name: number }).click(); await a.getByText('报价明细').waitFor(); await ready(a);
  await field('抵扣样品单').locator('.el-select').click(); await a.getByRole('option', { name: /Q-/ }).click(); if (await field('抵扣金额').locator('input').inputValue() !== '15') throw new Error('credit default');
  await a.getByPlaceholder('日期', { exact: true }).fill('2020-01-01'); await a.keyboard.press('Enter'); await a.getByPlaceholder('跟进事项').fill('Call back'); await a.locator('.panel', { hasText: '下次跟进' }).getByRole('button', { name: '保存', exact: true }).click(); await a.getByText('到期会邮件提醒您').waitFor();
  await shot(a, 'x4-credit'); await a.getByRole('button', { name: '保存草稿' }).click(); await a.getByText('草稿已保存').waitFor();
});
await step('follow-up tab', async () => { await a.goto(ADMIN + '/quotes?view=followup'); await ready(a); await a.getByText('待跟进 1').waitFor(); await a.getByText('跟进 2020-01-01').waitFor(); await a.getByText('跟进日期已到').waitFor(); await a.getByText('Call back').waitFor(); await shot(a, 'x5-follow', false); });
await step('catalog PDF dialog', async () => {
  const png = await a.screenshot(); const up = await adminCtx.request.post(`${SHOP}/api/admin/media`, { multipart: { file: { name: 'x.png', mimeType: 'image/png', buffer: png } } }); const id = (await up.json()).id;
  const list = (await call('GET', '/admin/products?q=DEMO')).data; for (const p of list.slice(0, 2)) { const d = await call('GET', `/admin/products/${p.id}`); await call('PUT', `/admin/products/${p.id}`, { ...d, imageIds: [id], attributes: d.attributes, variants: d.variants }); }
  await a.goto(ADMIN + '/products'); await ready(a); await a.getByRole('button', { name: '导出 PDF 目录' }).click(); await field('价格').locator('.el-select').click(); await a.getByRole('option', { name: 'gold' }).click(); await a.waitForTimeout(300); await shot(a, 'x6-dialog', false);
  const href = await a.getByRole('link', { name: '生成 PDF' }).or(a.locator('a', { hasText: '生成 PDF' })).first().getAttribute('href'); console.log('  ', href);
  for (const l of ['en', 'zh']) await writeFile(`${OUT}/catalog-${l}.pdf`, await (await adminCtx.request.get(SHOP + href.replace('lang=en', `lang=${l}`))).body());
});
await finish();
