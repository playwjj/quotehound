// The buyer makes a counter-offer, staff answer with a new version, a repeat order is copied.
import { a, ADMIN, call, finish, ready, s, setup, SHOP, shot, step } from './lib.mjs';

const token = await (async () => {
  await setup();
  const r = await s.context().request.post(`${SHOP}/api/inquiries`, { data: { email: 'buyer@acme.example', company: 'ACME GmbH', items: [{ slug: 'demo-widget', qty: 1000 }] } });
  if (!r.ok()) throw new Error(await r.text());
  return (await r.json()).token;
})();
const [{ id }] = (await call('GET', '/admin/quotes')).data;
const q = await call('GET', `/admin/quotes/${id}`);
await call('PUT', `/admin/quotes/${id}`, { ...q, discount: null, freight: '80', duty: null, validUntil: '2099-01-01', lines: q.lines.map((l) => ({ ...l, unitPrice: '3.40', discount: '0' })), send: true });
const page = `${SHOP}/en/quotes/${token}`;

await step('admin shows that nobody looked yet', async () => {
  await a.goto(`${ADMIN}/quotes/${id}`); await ready(a);
  await a.getByText('本版暂无查看记录').waitFor();
});
await step('staff opening the buyer page is not a visit', async () => {
  const p = await a.context().newPage(); await p.goto(page); await ready(p); await p.close();
  if ((await call('GET', `/admin/quotes/${id}`)).views.count) throw new Error('counted');
});
await step('buyer proposes a price and quantity', async () => {
  await s.goto(page); await ready(s);
  await s.getByRole('button', { name: 'Propose changes' }).click();
  const price = s.getByLabel(/Target price/);
  if ((await price.inputValue()) !== '3.4') throw new Error(`starts at ${await price.inputValue()}`);
  await price.fill('3,10'); await s.getByRole('button', { name: 'Send proposal' }).click();
  await s.getByRole('alert').getByText('Enter prices as numbers').waitFor();
  await price.fill('3.10'); await s.getByRole('alert').waitFor({ state: 'detached' }); await s.getByLabel('Qty').fill('2000'); await s.getByLabel(/Message/).fill('We can order 2000 pcs at this price.');
  await shot(s, '01-form');
  await s.setViewportSize({ width: 375, height: 740 }); await shot(s, '02-form-mobile');
  const over = await s.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) throw new Error(`overflows by ${over}px`);
  await s.setViewportSize({ width: 1280, height: 900 });
  await s.getByRole('button', { name: 'Send proposal' }).click();
  await s.getByRole('heading', { name: 'Your proposal' }).waitFor(); await s.getByRole('button', { name: 'Change your proposal' }).waitFor(); await shot(s, '03-sent');
});
await step('admin sees the offer and the visit', async () => {
  await a.goto(`${ADMIN}/quotes?view=followup`); await ready(a); await a.locator('.el-table').getByText('客户还价，待回复').waitFor(); await a.getByText('已看 1 次').waitFor(); await shot(a, '10-list');
  await a.goto(`${ADMIN}/quotes/${id}`); await ready(a); await a.getByText('本版已查看 1 次').waitFor(); await a.getByRole('heading', { name: '客户还价' }).waitFor(); await shot(a, '11-offer');
});
await step('admin adopts it and sends version 2', async () => {
  await a.getByRole('button', { name: '按还价填写新报价' }).click();
  if ((await a.getByRole('textbox', { name: '单价', exact: true }).inputValue()) !== '3.1') throw new Error('price not filled in');
  await shot(a, '12-adopted');
  await a.getByRole('button', { name: '发送报价' }).click(); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click(); await a.getByText('报价已发送').waitFor();
  await a.getByText('第 2 版').waitFor();
});
await step('buyer accepts version 2', async () => {
  await s.reload(); await ready(s); await s.getByText('USD 6,280.00').first().waitFor();
  await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('Accept this quotation for').waitFor(); await s.getByRole('button', { name: 'Accept quotation' }).click(); await s.getByText('You accepted this quotation').waitFor();
});
await step('repeat order: copy, then send', async () => {
  await a.reload(); await ready(a); await a.getByRole('button', { name: '复制为新报价' }).click();
  await a.waitForURL((u) => /quotes\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${id}`)); await ready(a);
  await a.getByText('复制自：').waitFor(); await a.waitForTimeout(400); await shot(a, '20-copy');
  if ((await a.getByRole('textbox', { name: '单价', exact: true }).inputValue()) !== '3.1') throw new Error('price not copied');
  await a.getByRole('button', { name: '发送报价' }).click(); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click(); await a.getByText('报价已发送').waitFor();
});
await step('admin explains refusals in Chinese', async () => {
  const stale = await call('GET', `/admin/quotes/${id}`);
  await a.goto(`${ADMIN}/quotes/${id}`); await ready(a);
  await call('PUT', `/admin/quotes/${id}`, { ...stale, discount: null, freight: null, duty: null, lines: stale.lines.map((l) => ({ ...l, unitPrice: '3.00' })), send: true });
  await a.getByRole('button', { name: '修改并重新报价' }).click(); await a.getByRole('button', { name: '发送报价' }).click(); await a.locator('.el-message-box').getByRole('button', { name: '发送' }).click();
  await a.getByText('此报价单已在其他窗口修改').waitFor(); await a.waitForTimeout(400); await shot(a, '30-error', false);
});
await finish();
