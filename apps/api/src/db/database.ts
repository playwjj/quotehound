import { Kysely, MysqlDialect } from 'kysely';
import { createPool } from 'mysql2';
import type { Generated } from 'kysely';

// Money columns are DECIMAL in MariaDB; mysql2 returns them as strings,
// which matches the shared `Money` type. Never parse money into floats.

export interface ProductsTable {
  id: Generated<number>;
  slug: string;
  name: string;
  description: string | null;
  category_id: number | null;
  sku: string | null;
  moq: number;
  unit: string;
  price_visibility: 'public' | 'login' | 'inquiry';
  status: 'draft' | 'published' | 'hidden';
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CategoriesTable {
  id: Generated<number>;
  slug: string;
  name: string;
  parent_id: number | null;
  sort_order: number;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Database {
  products: ProductsTable;
  categories: CategoriesTable;
  // customers / price_lists / price_tiers / quote_requests / quote_lines /
  // invoices / payment_terms / payments / pages / media / settings are created
  // by the initial migration; typed interfaces land with their modules.
}

export function createDb(url = process.env.DATABASE_URL): Kysely<Database> {
  if (!url) throw new Error('DATABASE_URL is not set');
  const u = new URL(url);
  return new Kysely<Database>({
    dialect: new MysqlDialect({
      pool: createPool({
        host: u.hostname,
        port: Number(u.port || 3306),
        user: decodeURIComponent(u.username),
        password: decodeURIComponent(u.password),
        database: u.pathname.replace(/^\//, ''),
        connectionLimit: 10,
      }) as never,
    }),
  });
}

export const DB = Symbol('DB');
