// The history of a customer: guest, note, opened quotation, registering with the same address.
import { a, ADMIN, call, finish, mailTo, password, query, ready, s, setup, SHOP, shot, step } from './lib.mjs';

const email = 'ann@acme.example';
await setup();
const r = await s.context().request.post(`${SHOP}/api/inquiries`, { data: { email, company: 'ACME GmbH', country: 'Germany', items: [{ slug: 'demo-widget', qty: 1000 }] } });
if (!r.ok()) throw new Error(await r.text());
const { token, number } = await r.json();
const [{ id }] = (await call('GET', '/admin/quotes')).data;
const q = await call('GET', `/admin/quotes/${id}`);
await call('PUT', `/admin/quotes/${id}`, { ...q, discount: null, freight: null, duty: null, validUntil: '2099-01-01', lines: q.lines.map((l) => ({ ...l, unitPrice: '3.40', discount: '0' })), send: true });

await step('a guest is listed and has a history', async () => {
  await s.goto(`${SHOP}/en/quotes/${token}`); await ready(s);
  await a.goto(`${ADMIN}/customers`); await ready(a);
  await a.locator('.el-radio-group').getByText('游客', { exact: true }).click();
  await a.getByRole('link', { name: 'ACME GmbH' }).waitFor(); await shot(a, '01-guests');
  await a.getByRole('link', { name: 'ACME GmbH' }).click();
  await a.getByRole('heading', { name: '客户动态' }).waitFor();
  await a.getByText('首次查看报价').waitFor();
  await a.locator('.el-descriptions').getByText(/刚刚|分钟前/).last().waitFor();
});
await step('staff add and delete notes', async () => {
  for (const text of ['Called: wants a price for 5000 pcs.\nCall again on Monday.', 'Wrong customer']) {
    await a.getByRole('textbox', { name: '跟进记录' }).fill(text);
    await a.getByRole('button', { name: '添加跟进记录' }).click();
    await a.locator('.el-timeline').getByText(text.split('\n')[0]).waitFor();
  }
  await a.locator('.el-timeline-item', { hasText: 'Wrong customer' }).getByRole('button', { name: '删除' }).click();
  await a.locator('.el-message-box').getByRole('button', { name: '删除' }).click();
  await a.locator('.el-timeline').getByText('Wrong customer').waitFor({ state: 'detached' });
  await a.waitForTimeout(400); await shot(a, '02-guest');
});
await step('the filter shows mails only', async () => {
  await a.getByText('邮件', { exact: true }).click();
  await a.locator('.el-timeline').getByText('Called: wants').waitFor({ state: 'detached' });
  await a.locator('.el-timeline').getByText('等待发送').first().waitFor();
});
await step('after registering, the inquiry is in the account once the address is verified', async () => {
  const post = (path, data) => s.context().request.post(`${SHOP}/api/auth/${path}`, { data });
  if (!(await post('register', { email, password, companyName: 'ACME GmbH', locale: 'en' })).ok()) throw new Error('register');
  await a.reload(); await a.getByText('其中 1 张是未登录时提交的').waitFor(); await shot(a, '04-unverified');
  await s.goto(`${SHOP}/en/account`); await ready(s);
  if (await s.getByText(number).count()) throw new Error('visible before the address is verified');
  const token = /account\/verify\?token=([\w-]+)/.exec(await mailTo(email))[1];
  if (!(await post('verify', { token })).ok()) throw new Error('verify');
  await s.reload(); await s.getByText(number).first().waitFor();
  await a.reload(); await a.getByText('将游客询价归入账号').waitFor();
});
await step('staff approve the customer from here', async () => {
  await a.getByRole('button', { name: '审核客户' }).click(); await a.waitForTimeout(400); await shot(a, '05-review', false);
  await a.getByRole('dialog').getByRole('button', { name: '审核通过' }).click();
  await a.locator('.el-timeline').getByText('Boss 审核客户').waitFor(); await a.waitForTimeout(400); await shot(a, '06-approved');
});
await step('the quotation links to the history and shows when it was opened', async () => {
  await a.goto(`${ADMIN}/quotes`); await a.getByText(/已看 1 次 · (刚刚|\d+分钟前)/).waitFor(); await shot(a, '07-quotes');
  await a.goto(`${ADMIN}/quotes/${id}`); await a.getByRole('link', { name: '客户动态' }).click();
  await a.getByRole('heading', { name: 'ACME GmbH' }).waitFor();
});
await step('a conversation in ChatHound is in the history, with a link', async () => {
  const headers = { authorization: 'Bearer e2e-token-e2e-token-e2e-token-e2e' };
  const told = await a.context().request.post(`${SHOP}/api/chathound/conversations`, { headers, data: { id: '01KTEST', number: 42, channel: 'widget', email, startedAt: new Date().toISOString(), url: 'https://help.example.com/inbox/01KTEST' } });
  if (!told.ok()) throw new Error(await told.text());
  await a.goto(`${ADMIN}/customers/view?email=${email}`); await a.getByText('客服对话（网站聊天）').waitFor();
  if (await a.getByRole('link', { name: '在 ChatHound 中打开 #42' }).getAttribute('href') !== 'https://help.example.com/inbox/01KTEST') throw new Error('link');
  await a.waitForTimeout(600); await shot(a, '07-chat');
  await a.goto(`${ADMIN}/settings`); await a.getByRole('tab', { name: '在线客服' }).click(); await a.getByText('客服查看报价：已启用').waitFor(); await a.waitForTimeout(600); await shot(a, '07-chat-settings');
});
await step('a regular customer is due for the next order; a tag, a mail with the catalog', async () => {
  const regular = 'bo@regular.example';
  for (const days of [100, 70, 38]) {
    const { number: n, token: t } = await call('POST', '/inquiries', { email: regular, name: 'Bo', company: 'Regular Ltd', items: [{ slug: 'demo-widget', qty: 1000 }] });
    const { id: o } = (await call('GET', `/admin/quotes?q=${n}`)).data[0]; const v = await call('GET', `/admin/quotes/${o}`);
    await call('PUT', `/admin/quotes/${o}`, { ...v, discount: null, freight: null, duty: null, validUntil: '2099-01-01', lines: v.lines.map((l) => ({ ...l, unitPrice: '3', discount: '0' })), send: true });
    await call('POST', `/quotes/${t}/accept`, { revision: 1 });
    await query('UPDATE quote_requests SET created_at = NOW() - INTERVAL ? DAY WHERE id = ?', [days, o]); await query('UPDATE quote_events SET created_at = NOW() - INTERVAL ? DAY WHERE quote_request_id = ?', [days, o]);
  }
  await a.goto(`${ADMIN}/customers`); await ready(a); await a.getByText('建议联系 1').click(); await a.getByText(/前后再次下单（平均每 31 天一次）/).waitFor(); await a.waitForTimeout(600); await shot(a, '08-contact');
  await a.getByRole('link', { name: 'Regular Ltd' }).click(); await a.getByText('建议联系：预计').waitFor();
  await a.locator('.el-select', { has: a.getByRole('combobox', { name: '标签' }) }).click(); await a.keyboard.type('价格敏感'); await a.keyboard.press('Enter'); await a.getByText('已保存').waitFor(); await a.keyboard.press('Escape');
  await a.waitForTimeout(400); await shot(a, '09-regular');
  await a.getByRole('button', { name: '写邮件' }).click(); const d = a.getByRole('dialog'); await a.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => t.value.includes('Hello Bo')));
  await d.locator('.el-select').click(); await a.getByRole('option', { name: 'standard' }).click(); await a.waitForTimeout(300); await shot(a, '10-letter', false);
  await d.getByRole('button', { name: '发送' }).click(); await a.getByText('邮件已加入发送队列').waitFor(); await a.getByText('建议联系：预计').waitFor({ state: 'detached' }); await a.locator('.el-timeline').getByText(/catalog-en\.pdf/).waitFor();
  await a.goto(`${ADMIN}/customers`); await ready(a); await a.locator('.el-select', { has: a.getByRole('combobox', { name: '标签' }) }).click(); await a.getByRole('option', { name: '价格敏感 (1)' }).click();
  await a.getByText('ACME GmbH').waitFor({ state: 'detached' }); await a.getByRole('link', { name: 'Regular Ltd' }).waitFor(); await a.waitForTimeout(300); await shot(a, '11-tag');
});
await step('the customer unsubscribes with the link in the mail', async () => {
  const link = /href="([^"]+\/unsubscribe\?token=[^"]+)"/.exec(await mailTo('bo@regular.example'))[1];
  await s.goto(link); await ready(s); await shot(s, '12-unsubscribe'); await s.getByRole('button', { name: 'Unsubscribe' }).click(); await s.getByText('You will not receive follow-up emails any more').waitFor(); await s.getByRole('button', { name: 'Undo' }).waitFor();
  await a.goto(`${ADMIN}/customers/view?email=bo@regular.example`); await a.getByText('客户已退订跟进邮件').first().waitFor(); if (await a.getByRole('button', { name: '写邮件' }).isEnabled()) throw new Error('can still write');
});
await step('the settings page shows the new reminders', async () => {
  await a.goto(`${ADMIN}/settings`); await ready(a); await a.getByRole('tab', { name: '价格与提醒' }).click(); await a.getByText('预计再次采购前几天提醒我').waitFor(); await shot(a, '13-settings');
});
await finish();
