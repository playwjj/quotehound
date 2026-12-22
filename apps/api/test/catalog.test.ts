import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
before(async () => {
  ctx = await startApp('catalog');
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
});
after(() => ctx?.stop());

const slugs = (r: any) => r.data.map((p: any) => p.slug).sort();

test('setup runs once and admin routes need a session', async () => {
  assert.equal((await guest.req('POST', '/api/admin/auth/setup', { email: 'x@y.zz', name: 'x', password: 'whatever 123', siteName: 's', currency: 'USD', defaultLocale: 'en', timezone: 'UTC' })).status, 409);
  for (const p of ['products', 'quotes', 'invoices', 'customers', 'settings', 'price-lists', 'pages', 'media', 'attachments/1', 'cataloghound']) {
    assert.equal((await guest.req('GET', `/api/admin/${p}`)).status, 401, p);
  }
  assert.equal((await admin.req('PUT', '/api/admin/settings', {}, { Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const wrong = await guest.req('POST', '/api/admin/auth/login', { email: 'boss@shop.test', password: 'nope' });
  assert.equal(wrong.status, 401);
});

test('drafts and login-only products stay hidden; prices follow visibility', async () => {
  await admin.ok('POST', '/api/admin/products', product({ name: 'Open' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'Ask', priceVisibility: 'inquiry' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'Members', priceVisibility: 'login' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'Secret', visibility: 'login' }));
  await admin.ok('POST', '/api/admin/products', product({ name: 'Draft', status: 'draft' }));
  const list = await guest.ok('GET', '/api/products');
  assert.deepEqual(slugs(list), ['ask', 'members', 'open']);
  const price = (l: any, s: string) => l.data.find((p: any) => p.slug === s).priceBreaks;
  assert.equal(price(list, 'open')[0].unitPrice, '2.5000');
  assert.equal(price(list, 'ask'), null);
  assert.equal(price(list, 'members'), null);
  assert.equal((await guest.req('GET', '/api/products/secret')).status, 404);
  assert.equal((await guest.req('GET', '/api/products/draft')).status, 404);
  // A price filter must not reveal hidden prices.
  assert.deepEqual(slugs(await guest.ok('GET', '/api/products?priceMin=1&priceMax=3')), ['open']);

  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'b@buyer.test', password: 'long enough 1' });
  const mine = await buyer.ok('GET', '/api/products');
  assert.deepEqual(slugs(mine), ['ask', 'members', 'open', 'secret']);
  assert.equal(price(mine, 'members'), null, 'login prices wait for approval');
  assert.equal(price(mine, 'ask'), null);
});

test('tier prices need approval; variant rows beat product rows', async () => {
  const { id } = await admin.ok('POST', '/api/admin/products', product({
    name: 'Tiered', basePrice: '10', variants: [{ name: 'Red', sku: 'T-R' }, { name: 'Blue', sku: 'T-B', basePrice: '20' }],
  }));
  const std = await admin.ok('POST', '/api/admin/price-lists', { name: 'Std', tier: 'standard', currency: 'USD' });
  const gold = await admin.ok('POST', '/api/admin/price-lists', { name: 'Gold', tier: 'gold', currency: 'USD', discountPct: '20' });
  await admin.ok('PUT', `/api/admin/price-lists/${std.id}/entries`, { productId: id, tiers: [{ minQty: 1000, discountPct: '10' }] });
  const read = async (c: Client) => c.ok('GET', '/api/products/tiered');
  let p = await read(guest);
  assert.deepEqual(p.priceBreaks.map((b: any) => [b.minQty, b.unitPrice]), [[1, '10.0000'], [1000, '9.0000']]);
  assert.deepEqual(p.variants[1].priceBreaks.map((b: any) => b.unitPrice), ['20.0000', '18.0000']);

  const buyer = ctx.client();
  await buyer.ok('POST', '/api/auth/register', { email: 'gold@buyer.test', password: 'long enough 1' });
  const c = (await admin.ok('GET', '/api/admin/customers?q=gold')).data[0];
  await admin.ok('PUT', `/api/admin/customers/${c.id}`, { tier: 'gold', approvalStatus: 'pending', taxExempt: false });
  assert.equal((await read(buyer)).priceBreaks[0].unitPrice, '10.0000', 'tier without approval changes nothing');
  await admin.ok('PUT', `/api/admin/customers/${c.id}`, { tier: 'gold', approvalStatus: 'approved', taxExempt: false });
  p = await read(buyer);
  assert.deepEqual(p.priceBreaks.map((b: any) => b.unitPrice), ['8.0000']);
  await admin.ok('PUT', `/api/admin/price-lists/${gold.id}/entries`, { productId: id, variantId: p.variants[0].id, tiers: [{ minQty: 1, unitPrice: '5.5' }] });
  p = await read(buyer);
  assert.equal(p.variants[0].priceBreaks[0].unitPrice, '5.5000');
  assert.equal(p.variants[1].priceBreaks[0].unitPrice, '16.0000');

  const eur = await admin.req('POST', '/api/admin/price-lists', { name: 'E', tier: 'gold', currency: 'EUR', discountPct: '5' });
  assert.equal(eur.status, 400, 'no percentages off a base price in another currency');
});

test('category subtree, attribute facets, search and translations', async () => {
  const parent = await admin.ok('POST', '/api/admin/categories', { name: 'Tools', translations: { zh: { name: '工具' } } });
  const child = await admin.ok('POST', '/api/admin/categories', { name: 'Drills', parentId: parent.id });
  assert.equal((await admin.req('PUT', `/api/admin/categories/${parent.id}`, { name: 'Tools', parentId: child.id })).status, 400);
  const attr = await admin.ok('POST', '/api/admin/attributes', { code: 'material', name: 'Material', translations: { zh: { name: '材质' } } });
  const mk = (name: string, value: string, valueZh: string) => admin.ok('POST', '/api/admin/products', product({
    name, categoryId: child.id, translations: { zh: { name: `${name}中文` } }, attributes: [{ attributeId: attr.id, value, valueZh }],
  }));
  await mk('Drill A', 'Steel', '钢');
  await mk('Drill B', 'Alloy', '合金');
  const all = await guest.ok('GET', '/api/products?category=tools&locale=zh');
  assert.equal(all.total, 2);
  assert.deepEqual(all.facets, [{ code: 'material', name: '材质', values: [{ value: 'Alloy', label: '合金', count: 1 }, { value: 'Steel', label: '钢', count: 1 }] }]);
  const steel = await guest.ok('GET', '/api/products?category=tools&attr=material:Steel&locale=zh');
  assert.deepEqual(steel.data.map((p: any) => p.name), ['Drill A中文']);
  assert.equal(steel.facets[0].values.length, 2);
  assert.equal((await guest.ok('GET', `/api/products?q=${encodeURIComponent('A中文')}`)).total, 1);
  assert.equal((await guest.ok('GET', '/api/products?q=%25')).total, 0, 'wildcards are literal');
  assert.equal((await guest.req('GET', '/api/products?category=nope')).status, 404);
  assert.equal((await guest.ok('GET', '/api/categories?locale=zh'))[0].name, '工具');
});

test('images become WebP sizes; non-images are refused; content is sanitised', async () => {
  const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c00' } }).png().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(png)]), 'a.png');
  const m = await admin.ok('POST', '/api/admin/media', form);
  assert.match(m.srcset, /w320\.webp 320w.*w640\.webp 640w.*w900\.webp 900w/);
  const img = await guest.req('GET', m.url);
  assert.equal(img.headers.get('content-type'), 'image/webp');
  assert.equal((await sharp(img.bytes).metadata()).width, 900);
  const bad = new FormData();
  bad.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>']), 'a.png');
  assert.equal((await admin.req('POST', '/api/admin/media', bad)).status, 400);
  assert.equal((await guest.req('GET', '/media/../files/x')).status, 404);

  await admin.ok('POST', '/api/admin/pages', { title: { en: 'About' }, body: { en: '# Hi\n<script>alert(1)</script><img src=x onerror=alert(1)>[x](javascript:alert(1))' }, status: 'published' });
  const page = await guest.ok('GET', '/api/pages/about?locale=zh');
  assert.equal(page.title, 'About');
  assert.doesNotMatch(page.html, /<script|onerror|href="javascript/);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { nav: [{ label: { en: 'x' }, url: 'javascript:alert(1)' }] })).status, 400);
});

test('password reset signs in once and ends other sessions', async () => {
  const c = ctx.client();
  await c.ok('POST', '/api/auth/register', { email: 'forgot@buyer.test', password: 'long enough 1' });
  assert.equal((await guest.req('POST', '/api/auth/register', { email: 'Forgot@buyer.test', password: 'long enough 1' })).status, 409);
  await guest.ok('POST', '/api/auth/forgot', { email: 'forgot@buyer.test' });
  await guest.ok('POST', '/api/auth/forgot', { email: 'nobody@buyer.test' });
  const mail = await ctx.db.selectFrom('emails').selectAll().where('recipient', '=', 'forgot@buyer.test').orderBy('id', 'desc').executeTakeFirstOrThrow();
  const token = /token=([\w-]+)/.exec(mail.html)![1];
  const fresh = ctx.client();
  await fresh.ok('POST', '/api/auth/reset', { token, password: 'brand new pass 2' });
  assert.equal((await fresh.ok('GET', '/api/auth/me')).customer.email, 'forgot@buyer.test');
  assert.equal((await c.ok('GET', '/api/auth/me')).customer, null);
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token, password: 'brand new pass 3' })).status, 400);
});
