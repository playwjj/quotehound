// Dashboard, email inquiries and AI (a local stand-in, never the real API), staff roles.
import { a, ADMIN, call, field, finish, password, ready, s, setup, SHOP, shot, step } from './lib.mjs';

const quote = async (id, price, over = {}) => { const q = await call('GET', `/admin/quotes/${id}`); return call('PUT', `/admin/quotes/${id}`, { currency: 'USD', taxInclusive: false, send: true, revision: q.revision, validUntil: '2099-01-01', lines: q.lines.map((l) => ({ ...l, unitPrice: price, discount: '0', taxRate: '0' })), ...over }); };
await step('setup and some business', async () => {
  await setup(); await call('PUT', '/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'X', bankName: 'BOC', accountNumber: 'T-1' }] });
  for (let i = 0; i < 9; i++) {
    const { number, token } = await call('POST', '/inquiries', { email: `buyer${i % 4}@acme.example`, company: ['Acme GmbH', 'Bolt Ltd', null, 'Dana SA'][i % 4], items: [{ slug: 'demo-widget', qty: 1000 + i * 100 }] });
    const id = (await call('GET', `/admin/quotes?q=${number}`)).data[0].id; if (i > 6) continue; await quote(id, '2.2'); if (i > 5) continue;
    await call('POST', `/quotes/${token}/${i % 3 ? 'accept' : 'decline'}`, { revision: 1, ...(i === 3 && { lostReason: 'price' }) });
    if (i % 3) { const { id: pi } = await call('POST', '/admin/invoices/proforma', { quoteId: id, bankAccounts: [0], terms: [{ label: 'Deposit', kind: 'percent', value: '30', dueDate: '2026-01-01' }, { label: 'Balance', kind: 'balance' }] }); if (i > 1) { const v = await call('GET', `/admin/invoices/${pi}`); await call('POST', `/admin/invoices/${pi}/payments`, { termId: v.terms[0].id, amount: v.terms[0].amount, currency: 'USD', paidAt: '2026-12-20' }); } }
  }
});
await step('dashboard', async () => {
  await a.goto(ADMIN + '/dashboard'); await ready(a); await a.getByText('询价趋势').waitFor(); await a.locator('svg rect').last().hover(); await shot(a, 'y1-dash');
  await a.getByText('近 90 天').click(); await a.waitForTimeout(500); await shot(a, 'y0-90', false); await a.getByText('近一年').click(); await a.waitForTimeout(600); await shot(a, 'y2-year', false); await a.getByRole('button', { name: '看表格' }).click(); await a.getByRole('button', { name: '看图' }).waitFor();
});
await step('funnel, lost quotations, ranking', async () => {
  await a.goto(ADMIN + '/dashboard'); await ready(a);
  const funnel = a.locator('.panel', { hasText: '转化漏斗' }); await funnel.getByText('已付定金', { exact: true }).waitFor(); await funnel.getByText(/上一步的 \d+%/).first().waitFor();
  const lost = a.locator('.panel', { hasText: '流失原因' }); await lost.getByText('价格', { exact: true }).waitFor(); await lost.getByText('未填写', { exact: true }).waitFor();
  const ranking = a.locator('.panel', { hasText: '客户排行' }); await ranking.getByText('付款速度').click(); await ranking.getByText(/USD/).first().waitFor(); await a.waitForTimeout(400); await shot(a, 'y6-sales');
  await lost.getByRole('link', { name: '补填流失原因' }).click(); await a.getByText('未填写流失原因').waitFor(); await ready(a);
  await a.locator('.el-table a', { hasText: 'Q-' }).first().click(); await a.getByText('报价明细').waitFor();
  await a.locator('.el-select', { has: a.getByRole('combobox', { name: '流失原因' }) }).click(); await a.getByRole('option', { name: '交期' }).click(); await a.getByText('已保存').waitFor(); await a.getByText('修改流失原因').waitFor(); await shot(a, 'y7-reason');
});
await step('staff mark a quotation as declined, with a reason', async () => {
  const open = (await call('GET', '/admin/quotes?status=quoted')).data[0]; await a.goto(`${ADMIN}/quotes/${open.id}`); await ready(a);
  await a.getByRole('button', { name: '标记拒绝' }).click(); const d = a.getByRole('dialog'); await d.getByText('选择了其他供应商').click(); await d.locator('textarea').fill('Cheaper from Vietnam'); await a.waitForTimeout(300); await shot(a, 'y8-decline', false);
  await d.getByRole('button', { name: '标记拒绝' }).click(); await a.getByText('已更新').waitFor(); await a.getByText('选择了其他供应商 · Cheaper from Vietnam').or(a.getByText(/选择了其他供应商.*Cheaper from Vietnam/)).first().waitFor();
});
await step('buyer declines and says why', async () => {
  const { number, token } = await call('POST', '/inquiries', { email: 'no@acme.example', items: [{ slug: 'demo-widget', qty: 1000 }] }); const id = (await call('GET', `/admin/quotes?q=${number}`)).data[0].id; await quote(id, '9');
  await s.goto(`${SHOP}/en/quotes/${token}`); await ready(s); await s.getByRole('button', { name: 'Decline', exact: true }).click(); await s.getByLabel('Reason (optional)').selectOption('price'); await shot(s, 'y9-shop'); await s.getByRole('button', { name: 'Decline quotation' }).click(); await s.getByText('This inquiry is closed').first().waitFor();
  if ((await call('GET', `/admin/quotes/${id}`)).lostReason !== 'price') throw new Error('reason not saved');
});
await step('paste an email, AI reads it', async () => {
  await a.goto(ADMIN + '/inbound'); await ready(a); await a.getByRole('button', { name: '粘贴邮件' }).click(); await field('客户邮箱').locator('input').fill('buyer0@acme.example'); await field('正文').locator('textarea').fill('We need 5000 widgets DEMO-001 CIF Hamburg.');
  await a.getByRole('button', { name: '生成询价单' }).last().click(); await a.waitForURL(/quotes\/\d+/); await a.getByText('报价明细').waitFor(); await ready(a); await a.getByText('Hamburg').or(a.locator('input')).first().waitFor();
});
await step('price history and AI price', async () => {
  await a.getByRole('button', { name: '历史价格' }).click(); await a.getByText('同一客户').first().waitFor(); await a.getByRole('button', { name: 'AI 建议价格' }).click(); await a.getByText('AI 建议 USD 2.15').waitFor(); await a.waitForTimeout(300); await shot(a, 'y3-history', false);
  await a.getByRole('button', { name: '采用' }).click(); await a.getByRole('button', { name: '关闭', exact: true }).click(); if (await a.getByLabel('单价').last().inputValue() !== '2.15') throw new Error('not adopted');
});
await step('reply draft, draft history', async () => {
  await a.getByRole('button', { name: '写邮件' }).click(); await a.getByRole('button', { name: 'AI 起草' }).click(); await a.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => t.value.includes('packaging'))); await shot(a, 'y4-letter', false); await a.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await a.getByRole('button', { name: '保存草稿' }).click(); await a.getByText('处改动').first().click(); await a.waitForTimeout(300); await shot(a, 'y5-quote');
});
await step('product translation fills empty fields', async () => {
  const { id } = await call('POST', '/admin/products', { name: 'Hex Nut', description: 'Strong **nut**', moq: 1, unit: 'pcs', priceVisibility: 'login', visibility: 'public', status: 'published', variants: [{ name: 'Black' }] });
  await a.goto(`${ADMIN}/products/${id}`); await ready(a); await a.getByRole('button', { name: 'AI 译成中文' }).click(); await a.getByText('已填入译文').waitFor(); if (await field('名称（中文）').locator('input').inputValue() !== '译：Hex Nut') throw new Error('name'); await shot(a, 'y6-product', false);
});
await step('staff and audit', async () => {
  await a.goto(ADMIN + '/settings?tab=admins'); await ready(a); await a.getByPlaceholder('姓名').fill('小王'); await a.getByPlaceholder('邮箱').fill('wang@example.com'); await a.getByPlaceholder('初始密码').fill(password); await a.getByRole('button', { name: '添加账号' }).click(); await a.getByText('已添加').waitFor(); await shot(a, 'y7-staff', false);
  await a.getByRole('tab', { name: '操作记录' }).click(); await a.getByText('修改报价').first().waitFor(); await a.waitForTimeout(300); await shot(a, 'y8-audit', false);
});
await step('sales sees only its menu', async () => {
  await a.context().clearCookies(); await a.goto(ADMIN + '/login'); await ready(a); await a.locator('input').first().fill('wang@example.com'); await a.locator('input[type=password]').fill(password); await a.locator('button').last().click(); await a.getByText('小王').waitFor(); await ready(a);
  const menu = await a.locator('.el-menu-item').allInnerTexts(); if (menu.join() !== '经营看板,询价与报价,邮件询价,发票与收款,客户,商品') throw new Error(menu.join()); await a.goto(ADMIN + '/settings'); await a.waitForURL(/quotes/);
  await a.getByRole('link', { name: /^Q-/ }).first().click(); await a.getByText('报价明细').waitFor(); await shot(a, 'y9-sales', false); await a.goto(ADMIN + '/invoices'); await ready(a); await a.getByRole('link', { name: /^PI-/ }).first().click(); await a.getByText('付款计划').waitFor(); if (await a.getByRole('button', { name: /登记收款|作废/ }).count()) throw new Error('finance buttons');
});
await step('pending customer waits for login prices', async () => {
  await s.goto(SHOP + '/en/account/register'); await ready(s); await s.getByLabel(/Email/).fill('new@x.example'); await s.locator('input[type=password]').first().fill(password); await s.getByLabel(/Company/).fill('X'); await s.locator('form button').last().click(); await s.waitForURL((u) => !u.pathname.includes('register')); await s.goto(SHOP + '/en/products/hex-nut'); await s.getByText('Price shown after your account is approved').waitFor();
});
await finish();
