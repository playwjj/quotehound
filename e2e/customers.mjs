// The history of a customer: guest, note, opened quotation, registering with the same address.
import { a, ADMIN, call, finish, mailTo, password, ready, s, setup, SHOP, shot, step } from './lib.mjs';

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
  await a.getByText('游客', { exact: true }).click();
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
await finish();
