import '../env';
import { DEFAULT_SETTINGS } from '../settings/settings.service';
import { createDb } from './database';

// Demo data for local development. Idempotent by slug; it never touches the
// site settings of an installation that already has some.
const PRODUCTS = [
  { slug: 'demo-widget', name: 'Demo Widget', zh: '演示小部件', sku: 'DEMO-001', moq: 100, price: '2.5000', visibility: 'public', material: ['Stainless steel', '不锈钢'], hs: '8479.90' },
  { slug: 'demo-gadget', name: 'Demo Gadget', zh: '演示小工具', sku: 'DEMO-002', moq: 50, price: '8.2000', visibility: 'login', material: ['Aluminium', '铝'], hs: '8509.80' },
  { slug: 'demo-module', name: 'Demo Module', zh: '演示模块', sku: 'DEMO-003', moq: 10, price: '45.0000', visibility: 'inquiry', material: ['Aluminium', '铝'], hs: '8537.10' },
] as const;

async function main(): Promise<void> {
  const db = createDb();
  try {
    await db
      .insertInto('categories')
      .values({ slug: 'demo', name: 'Demo Category', parent_id: null, sort_order: 0, translations: JSON.stringify({ zh: { name: '演示分类' } }), external_id: null })
      .onDuplicateKeyUpdate({ name: 'Demo Category' })
      .execute();
    const category = await db.selectFrom('categories').select('id').where('slug', '=', 'demo').executeTakeFirstOrThrow();
    await db
      .insertInto('attributes')
      .values({ code: 'material', name: 'Material', translations: JSON.stringify({ zh: { name: '材质' } }), sort_order: 0 })
      .onDuplicateKeyUpdate({ name: 'Material' })
      .execute();
    const material = await db.selectFrom('attributes').select('id').where('code', '=', 'material').executeTakeFirstOrThrow();
    await db
      .insertInto('price_lists')
      .values([
        { name: 'Standard', tier: 'standard', currency: 'USD', discount_pct: null },
        { name: 'Gold', tier: 'gold', currency: 'USD', discount_pct: '12' },
      ])
      .onDuplicateKeyUpdate({ currency: 'USD' })
      .execute();
    const standard = await db.selectFrom('price_lists').select('id').where('tier', '=', 'standard').where('currency', '=', 'USD').executeTakeFirstOrThrow();

    for (const p of PRODUCTS) {
      if (await db.selectFrom('products').select('id').where('slug', '=', p.slug).executeTakeFirst()) continue;
      const r = await db
        .insertInto('products')
        .values({
          slug: p.slug, name: p.name, sku: p.sku, moq: p.moq, unit: 'pcs', description: `**${p.name}** — sample product for local development.`,
          category_id: category.id, base_price: p.price, price_visibility: p.visibility, status: 'published',
          translations: JSON.stringify({ zh: { name: p.zh, description: `**${p.zh}** —— 本地开发用示例商品。` } }),
          seo_title: null, seo_description: null, hs_code: p.hs, origin_country: 'China', net_weight_kg: '0.2500', gross_weight_kg: '0.3000', external_id: null, external_version: null,
        })
        .executeTakeFirstOrThrow();
      const product_id = Number(r.insertId);
      await db.insertInto('product_attributes').values({ product_id, attribute_id: material.id, value: p.material[0], translations: JSON.stringify({ zh: { value: p.material[1] } }) }).execute();
      await db.insertInto('price_tiers').values({ price_list_id: standard.id, product_id, variant_id: null, min_qty: p.moq * 10, unit_price: null, discount_pct: '10' }).execute();
    }

    await db
      .insertInto('pages')
      .values({
        slug: 'about', title: JSON.stringify({ en: 'About us', zh: '关于我们' }), status: 'published', seo_description: null,
        body: JSON.stringify({ en: 'We are a demo manufacturer.\n\n## Our factory\n\nReplace this text in the admin.', zh: '我们是一家演示工厂。\n\n## 工厂介绍\n\n请在后台替换此内容。' }),
      })
      .onDuplicateKeyUpdate({ slug: 'about' })
      .execute();
    await db
      .insertInto('settings')
      .values({ key: 'site', value: JSON.stringify({ ...DEFAULT_SETTINGS, nav: [{ label: { en: 'About', zh: '关于我们' }, url: '/pages/about' }] }) })
      .onDuplicateKeyUpdate({ key: 'site' })
      .execute();
    console.log('Seeded demo category, 3 products, price lists and an about page.');
  } finally {
    await db.destroy();
  }
}

void main();
