import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { parseCsv, toCsv } from '../src/catalog/csv';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
before(async () => {
  ctx = await startApp('import');
  admin = await setupAdmin(ctx.client());
});
after(() => ctx?.stop());
const send = (csv: string, apply = false) => admin.ok('POST', '/api/admin/products/import', { csv, apply });
const count = async () => (await admin.ok('GET', '/api/admin/products')).total;
const bySku = async (sku: string) => admin.ok('GET', `/api/admin/products/${(await admin.ok('GET', `/api/admin/products?q=${sku}`)).data[0].id}`);

test('CSV: quotes, line breaks, separators and line numbers', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","two\nlines"\r\n\r\n1,2'), [
    { line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['x, "y"', 'two\nlines'] }, { line: 5, cells: ['1', '2'] },
  ]);
  assert.deepEqual(parseCsv('a;b\n1,5;2')[1]!.cells, ['1,5', '2']);
  assert.deepEqual(parseCsv('a\tb\n1\t2')[1]!.cells, ['1', '2']);
  assert.throws(() => parseCsv('a,b\n"open,1'), /Line 2/);
  const rows = [['a"b', 'c,d', 'e\nf', null, 5]];
  assert.deepEqual(parseCsv(toCsv(rows))[0]!.cells, ['a"b', 'c,d', 'e\nf', '', '5']);
});

test('a preview reports every problem with its line and writes nothing', async () => {
  const csv = ['SKU,名称,起订量,基准价,状态,规格', 'A-1,Bolt,100,2.50,已发布,', 'A-2,,10,1,,', 'A-3,Nut,1.5,abc,sold,', ',No sku,1,1,,', 'A-1,Bolt again,1,1,,'].join('\n');
  const r = await send(csv, true);
  assert.equal(r.applied, false);
  assert.deepEqual([...new Set(r.errors.map((e: { line: number }) => e.line))], [3, 4, 5, 6]);
  assert.equal(r.errors.filter((e: { line: number }) => e.line === 4).length, 3);
  assert.equal(await count(), 0, 'one bad line stops the whole file');
  for (const bad of ['name\nx', 'sku,colour\nA,red', 'sku,SKU\nA,B', '']) assert.equal((await admin.req('POST', '/api/admin/products/import', { csv: bad })).status, 400, bad);
});

test('creates products with variants, categories and attributes', async () => {
  await admin.ok('POST', '/api/admin/attributes', { code: 'material', name: 'Material', translations: {}, filterable: true, sortOrder: 0 });
  const csv = [
    'sku,name,name_zh,category,moq,unit,base_price,price_visibility,status,attr:material,variant,variant_price',
    'B-1,Hex Bolt,六角螺栓,Fasteners,500,pcs,0.12,公开价,published,Steel,M6,0.12',
    'B-1,,,,,,,,,,M8,0.18',
    'B-2,不锈钢垫圈,,fasteners,,,,,,,,',
  ].join('\n');
  const preview = await send(csv);
  assert.deepEqual([preview.created, preview.updated, preview.newCategories, preview.errors, preview.applied], [2, 0, ['Fasteners'], [], false]);
  assert.equal(await count(), 0);
  assert.equal((await send(csv, true)).applied, true);
  const bolt = await bySku('B-1');
  assert.deepEqual([bolt.slug, bolt.moq, bolt.basePrice, bolt.priceVisibility, bolt.status, bolt.translations.zh.name], ['hex-bolt', 500, '0.1200', 'public', 'published', '六角螺栓']);
  assert.deepEqual(bolt.variants.map((v: { name: string; basePrice: string }) => [v.name, v.basePrice]), [['M6', '0.1200'], ['M8', '0.1800']]);
  assert.equal(bolt.attributes[0].value, 'Steel');
  const washer = await bySku('B-2');
  assert.deepEqual([washer.status, washer.priceVisibility, washer.slug, washer.categoryId], ['draft', 'inquiry', 'b-2', bolt.categoryId]);
});

test('updates change only filled cells and keep variant ids', async () => {
  const before = await bySku('B-1');
  const r = await send('sku,name,base_price,variant,variant_price\nb-1,,0.15,m8,0.2', true);
  assert.deepEqual([r.created, r.updated], [0, 1]);
  assert.deepEqual(r.items[0].changes.map((c: { field: string }) => c.field), ['base_price', 'base_price']);
  const now = await bySku('B-1');
  assert.deepEqual([now.name, now.basePrice, now.moq, now.translations], [before.name, '0.1500', 500, before.translations]);
  assert.deepEqual(now.variants.map((v: { id: number }) => v.id), before.variants.map((v: { id: number }) => v.id));
  assert.equal(now.variants[1].basePrice, '0.2000');
  const log = (await admin.ok('GET', '/api/admin/audit')).data[0];
  assert.equal(log.action, 'POST products/import');
  assert.ok(log.changes.some((c: { to: string }) => c.to === '0.15'));
});

test('an export can be imported again without changes, mirrored products included', async () => {
  await ctx.db.updateTable('products').set({ external_id: 'ch-1' }).where('sku', '=', 'B-1').execute();
  const file = await admin.req('GET', '/api/admin/products.csv');
  assert.match(file.headers.get('content-type')!, /text\/csv/);
  const r = await send(file.bytes.toString());
  assert.deepEqual([r.errors, r.updated, r.items.flatMap((i: { changes: unknown[] }) => i.changes)], [[], 2, []]);
  const own = await send('sku,name,moq,category\nB-1,Renamed,600,Else', true);
  assert.deepEqual([own.newCategories, own.items[0].mirrored], [[], true]);
  const now = await bySku('B-1');
  assert.deepEqual([now.name, now.moq], ['Hex Bolt', 600]);
  assert.match((await send('sku,variant\nB-1,M99')).errors[0].message, /CatalogHound/);
});

test('price lists: replaces the breaks of listed products only', async () => {
  const { id } = await admin.ok('POST', '/api/admin/price-lists', { name: 'Gold', tier: 'gold', currency: 'USD', taxInclusive: false, discountPct: null });
  const eur = (await admin.ok('POST', '/api/admin/price-lists', { name: 'Euro', tier: 'standard', currency: 'EUR', taxInclusive: false, discountPct: null })).id;
  const other = (await admin.ok('POST', '/api/admin/products', product({ sku: 'KEEP' }))).id;
  await admin.ok('PUT', `/api/admin/price-lists/${id}/entries`, { productId: other, variantId: null, tiers: [{ minQty: 1, unitPrice: '9', discountPct: null }] });
  const prices = (csv: string, apply = false, list = id) => admin.ok('POST', `/api/admin/price-lists/${list}/import`, { csv, apply });
  const bad = await prices('sku,variant,min_qty,unit_price,discount_pct\nNOPE,,1,1,\nB-1,M99,1,1,\nB-1,,1,,\nB-1,,1,1,5\nB-2,,1,1,\nB-2,,1,2,', true);
  assert.deepEqual(bad.errors.map((e: { line: number }) => e.line), [2, 3, 4, 5, 7]);
  assert.equal(bad.applied, false);
  assert.match((await prices('sku,discount_pct\nB-1,5', false, eur)).errors[0].message, /USD/);
  const good = 'sku,variant,min_qty,unit_price,discount_pct\nB-1,,1,0.11,\nB-1,,1000,,10%\nB-1,M8,1,0.17,\nB-2,,,3,';
  assert.deepEqual([(await prices(good)).created, (await prices(good, true)).applied], [3, true]);
  const entries = await admin.ok('GET', `/api/admin/price-lists/${id}/entries`);
  assert.equal(entries.length, 4);
  const again = (await admin.req('GET', `/api/admin/price-lists/${id}/prices.csv`)).bytes.toString();
  const r = await prices(again);
  assert.deepEqual([r.errors, r.updated, r.items.flatMap((i: { changes: unknown[] }) => i.changes)], [[], 4, []]);
});

test('only administrators import', async () => {
  await admin.ok('POST', '/api/admin/admins', { email: 's@shop.test', name: 'S', password: 'long enough 1', role: 'sales' });
  const sales = ctx.client();
  await sales.ok('POST', '/api/admin/auth/login', { email: 's@shop.test', password: 'long enough 1' });
  assert.equal((await sales.req('POST', '/api/admin/products/import', { csv: 'sku\nx' })).status, 403);
});
