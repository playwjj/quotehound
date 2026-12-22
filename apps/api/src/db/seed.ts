import { createDb } from './database';

// Demo seed: one category, three published products. Idempotent by slug.
async function main(): Promise<void> {
  const db = createDb();
  await db
    .insertInto('categories')
    .values({ slug: 'demo', name: 'Demo Category', parent_id: null, sort_order: 0 })
    .onDuplicateKeyUpdate({ name: 'Demo Category' })
    .execute();
  const category = await db
    .selectFrom('categories')
    .selectAll()
    .where('slug', '=', 'demo')
    .executeTakeFirstOrThrow();

  const products = [
    { slug: 'demo-widget', name: 'Demo Widget', sku: 'DEMO-001', moq: 100 },
    { slug: 'demo-gadget', name: 'Demo Gadget', sku: 'DEMO-002', moq: 50 },
    { slug: 'demo-module', name: 'Demo Module', sku: 'DEMO-003', moq: 10 },
  ];
  for (const p of products) {
    await db
      .insertInto('products')
      .values({
        ...p,
        description: `${p.name} — sample product for local development.`,
        category_id: category.id,
        unit: 'pcs',
        price_visibility: 'inquiry',
        status: 'published',
      })
      .onDuplicateKeyUpdate({ name: p.name, status: 'published' })
      .execute();
  }
  console.log('Seeded demo category and 3 products.');
  await db.destroy();
}

void main();
