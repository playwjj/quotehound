import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { setupAdmin, startApp, type Client } from './helpers';

// Stand-in for CatalogHound's /v1 API and for Resend, shaped like the real ones.
let server: Server;
let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let png: Buffer;
let failProducts = false;
let mailFails = 1;
const mails: any[] = [];
const requests: string[] = [];
const snapshot = (id: string, versionNo: number, over = {}) => ({
  id, versionNo, code: `C-${id}`, name: `主名 ${id}`, description: '<p>说明</p>', category: { id: 'cat2' }, translations: { 'en-US': { name: `Item ${id}`, description: null } },
  attributes: { color: 'red', length: { value: 5, unit: 'cm' }, tags: ['a', 'b'] }, media: [{ assetId: 'img1', position: 0, isPrimary: true, filename: 'x.png', mimeType: 'image/png', alt: null }],
  variants: [{ id: `${id}-v1`, sku: `${id}-1`, title: 'S', optionValues: {}, weightGrams: 500, position: 0 }, { id: `${id}-v2`, sku: `${id}-2`, title: 'L', optionValues: {}, weightGrams: 500, position: 1 }], ...over,
});
let products: Record<string, any> = { p1: snapshot('p1', 1), p2: snapshot('p2', 1) };

before(async () => {
  png = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#0c0' } }).png().toBuffer();
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    requests.push(url.pathname);
    const json = (v: unknown, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    if (url.pathname === '/emails') {
      let raw = '';
      req.on('data', (d) => (raw += d)).on('end', () => {
        if (mailFails-- > 0) return json({ message: 'busy' }, 500);
        mails.push(JSON.parse(raw));
        json({ id: '1' });
      });
      return;
    }
    if (req.headers.authorization !== 'Bearer chk_test') return json({ error: {} }, 401);
    const page = (data: unknown[]) => json({ data, page: 1, pageSize: 200, total: data.length });
    if (url.pathname === '/v1/settings') return json({ defaultLocale: 'zh-CN' });
    if (url.pathname === '/v1/categories') return page([{ id: 'cat2', parentId: 'cat1', code: 'sub', name: 'Sub', depth: 1, position: 0 }, { id: 'cat1', parentId: null, code: 'top', name: 'Top', depth: 0, position: 0 }]);
    if (url.pathname === '/v1/attributes') return page([{ id: 'a1', code: 'color', name: 'Colour', unit: null, options: [{ code: 'red', label: 'Bright red' }] }]);
    if (url.pathname === '/v1/products') {
      if (failProducts) return json({}, 503);
      return page(Object.values(products).map((p) => ({ id: p.id, publishedVersion: p.versionNo, prices: p.variants.map((v: any, i: number) => ({ variantId: v.id, amount: i ? '4.50' : '3.00' })) })));
    }
    const m = /^\/v1\/products\/(\w+)\/published$/.exec(url.pathname);
    if (m) return json(products[m[1]!]);
    if (url.pathname === '/v1/media/img1/file') return void res.writeHead(200, { 'content-type': 'image/png' }).end(png);
    json({}, 404);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ctx = await startApp('sync', { CATALOGHOUND_URL: base, CATALOGHOUND_TOKEN: 'chk_test', MAIL_FROM: 'shop@shop.test', RESEND_API_KEY: 're_test', RESEND_API_URL: `${base}/emails` });
  admin = await setupAdmin(ctx.client());
});
after(async () => {
  await ctx?.stop();
  server.close();
});
const sync = async () => {
  const { CatalogHoundSync } = await import('../src/sync/cataloghound.service');
  return ctx.app.get(CatalogHoundSync).run();
};
const local = async (q: string) => (await admin.ok('GET', `/api/admin/products?q=${q}`)).data[0];

test('mirrors categories, texts, attributes, variants, images and prices', async () => {
  const state = await sync();
  assert.equal(state.error, null);
  assert.deepEqual(state.result, { updated: 2, unchanged: 0, hidden: 0, warnings: [] });
  const p = await ctx.client().ok('GET', '/api/products/item-p1');
  assert.equal(p.name, 'Item p1');
  assert.equal(p.category.name, 'Sub');
  assert.deepEqual(p.specs.map((s: any) => [s.name, s.value]), [['Colour', 'Bright red'], ['length', '5 cm'], ['tags', 'a, b']]);
  assert.deepEqual(p.variants.map((v: any) => v.name), ['S', 'L']);
  assert.equal(p.images.length, 1);
  assert.equal((await ctx.client().ok('GET', '/api/products/item-p1?locale=zh')).name, '主名 p1');
  assert.equal(requests.filter((r) => r.endsWith('/file')).length, 1, 'shared image downloaded once');
});

test('mirrored texts are read-only, merchant fields survive a sync', async () => {
  const row = await local('p1');
  const full = await admin.ok('GET', `/api/admin/products/${row.id}`);
  assert.equal(full.basePrice, '3.0000');
  await admin.ok('PUT', `/api/admin/products/${row.id}`, { ...full, name: 'Hacked', moq: 77, priceVisibility: 'public' });
  products = { ...products, p1: snapshot('p1', 2, { variants: products.p1.variants.slice(0, 1) }) };
  assert.deepEqual((await sync()).result, { updated: 1, unchanged: 1, hidden: 0, warnings: [] });
  const after = await admin.ok('GET', `/api/admin/products/${row.id}`);
  assert.deepEqual([after.name, after.moq, after.priceVisibility, after.variants.length, after.sku], ['Item p1', 77, 'public', 0, 'p1-1']);
  assert.equal((await admin.req('DELETE', `/api/admin/products/${row.id}`)).status, 400);
});

test('withdrawn products hide and return; an outage hides nothing', async () => {
  failProducts = true;
  assert.match((await sync()).error ?? '', /503/);
  failProducts = false;
  assert.equal((await local('p2')).status, 'published');
  const { p2, ...rest } = products;
  products = rest;
  assert.equal((await sync()).result?.hidden, 1);
  assert.equal((await local('p2')).status, 'hidden');
  products = { ...rest, p2 };
  await sync();
  assert.equal((await local('p2')).status, 'published');
  await admin.ok('PATCH', '/api/admin/products', { ids: [(await local('p2')).id], status: 'hidden' });
  products = { ...products, p2: snapshot('p2', 2) };
  await sync();
  assert.equal((await local('p2')).status, 'hidden', 'hidden by hand stays hidden');
});

test('mail outbox retries after a failure', async () => {
  const { MailService } = await import('../src/mail/mail.service');
  const mail = ctx.app.get(MailService);
  await ctx.client().ok('POST', '/api/auth/register', { email: 'm@buyer.test', password: 'long enough 1' });
  // Registering also writes to the buyer; this test follows the shop's mail.
  await ctx.db.deleteFrom('emails').where('recipient', '=', 'm@buyer.test').execute();
  await mail.flush();
  assert.equal(mails.length, 0);
  const row = await ctx.db.selectFrom('emails').selectAll().executeTakeFirstOrThrow();
  assert.deepEqual([row.status, row.attempts], ['queued', 1]);
  await mail.flush();
  assert.equal(mails.length, 0, 'waits for the back-off');
  await ctx.db.updateTable('emails').set({ next_attempt_at: new Date(0) }).execute();
  await mail.flush();
  assert.deepEqual([mails.length, mails[0].reply_to, mails[0].to], [1, 'm@buyer.test', ['boss@shop.test']]);
});
