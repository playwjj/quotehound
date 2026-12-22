import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { DB, type Database } from './db/database';

function toProduct(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    description: row.description,
    categoryId: row.category_id == null ? null : Number(row.category_id),
    sku: row.sku,
    moq: Number(row.moq),
    unit: row.unit,
    priceVisibility: row.price_visibility,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

@Controller('api/products')
export class ProductsController {
  constructor(@Inject(DB) private readonly db: Kysely<Database>) {}

  @Get()
  async list() {
    const rows = await this.db
      .selectFrom('products')
      .selectAll()
      .where('status', '=', 'published')
      .orderBy('id', 'asc')
      .execute();
    return rows.map((r) => toProduct(r as unknown as Record<string, unknown>));
  }

  @Get(':slug')
  async detail(@Param('slug') slug: string) {
    const row = await this.db
      .selectFrom('products')
      .selectAll()
      .where('slug', '=', slug)
      .where('status', '=', 'published')
      .executeTakeFirst();
    if (!row) throw new NotFoundException(`Product not found: ${slug}`);
    return toProduct(row as unknown as Record<string, unknown>);
  }
}
