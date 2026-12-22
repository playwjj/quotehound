import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { PRICE_VISIBILITIES, PRODUCT_STATUSES, type Change, type ImportResult } from '@quotehound/shared';
import { diff, noteChanges } from '../auth/audit';
import { AdminGuard } from '../auth/sessions';
import { f, zod } from '../common/http';
import { parseJson, toJson, type Translations } from '../common/util';
import { DB, type Db, type Executor } from '../db/database';
import { SettingsService } from '../settings/settings.service';
import { freeSlug } from './admin-catalog.controller';
import { readTable, toCsv } from './csv';

const ImportBody = z.object({ csv: z.string().min(1), apply: z.boolean().default(false) });

const PRODUCT_COLUMNS = {
  sku: ['SKU', '货号'], name: ['名称', '品名', '英文名称'], name_zh: ['中文名称'], category: ['分类'], description: ['描述', '英文描述'], description_zh: ['中文描述'],
  moq: ['起订量', 'MOQ'], unit: ['单位'], base_price: ['基准价', '价格', 'price'], sample_price: ['样品价'], price_visibility: ['价格可见'], visibility: ['商品可见'], status: ['状态'],
  hs_code: ['HS编码'], origin_country: ['原产地'], net_weight_kg: ['净重', '净重kg'], gross_weight_kg: ['毛重', '毛重kg'],
  variant: ['规格', '规格名称'], variant_zh: ['规格中文名'], variant_sku: ['规格SKU'], variant_price: ['规格价格'],
};
type ProductColumn = keyof typeof PRODUCT_COLUMNS;
const PRICE_COLUMNS = { sku: ['SKU', '货号'], variant: ['规格', '规格名称'], min_qty: ['起始数量', '数量'], unit_price: ['单价', '价格', 'price'], discount_pct: ['折扣', '折扣%'] };

/** Accept the words the admin shows, too. */
const WORDS: Record<string, string> = {
  公开: 'public', 公开价: 'public', 所有人可见: 'public', 仅登录可见: 'login', 所有人: 'public', 登录可见: 'login', 仅登录: 'login', 询价: 'inquiry', 草稿: 'draft', 已发布: 'published', 发布: 'published', 已隐藏: 'hidden', 隐藏: 'hidden',
};
const word = <const T extends readonly [string, ...string[]]>(values: T) => z.preprocess((v) => WORDS[String(v)] ?? String(v).toLowerCase(), z.enum(values));
const integer = z.string().regex(/^\d{1,9}$/, 'must be a whole number').transform(Number).refine((n) => n >= 1, 'must be at least 1');
/** Cells that are filled in; an empty cell leaves the product as it is. */
const Cells = z.object({
  name: f.text(255), name_zh: f.text(255), category: f.text(255), description: f.text(60_000), description_zh: f.text(60_000),
  moq: integer, unit: f.text(32), base_price: f.money, sample_price: f.money, price_visibility: word(PRICE_VISIBILITIES), visibility: word(['public', 'login']), status: word(PRODUCT_STATUSES),
  hs_code: f.text(32), origin_country: f.text(64), net_weight_kg: f.money, gross_weight_kg: f.money,
  variant: f.text(255), variant_zh: f.text(255), variant_sku: f.text(128), variant_price: f.money,
}).partial();
const PriceCells = z.object({ min_qty: integer.default(1), unit_price: f.money.optional(), discount_pct: z.preprocess((v) => (typeof v === 'string' ? v.replace(/\s*%$/, '') : v), f.percent.optional()) });

const lower = (s: string) => s.trim().toLowerCase();

@Controller('api/admin')
@UseGuards(AdminGuard)
export class ImportController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService) {}

  /** The same columns the import reads: export, edit in Excel, import again. */
  @Get('products.csv')
  async exportProducts(@Res() res: Response) {
    const [products, variants, categories] = await Promise.all([
      this.db.selectFrom('products').selectAll().orderBy('id').execute(),
      this.db.selectFrom('product_variants').selectAll().orderBy('product_id').orderBy('sort_order').orderBy('id').execute(),
      this.db.selectFrom('categories').select(['id', 'name']).execute(),
    ]);
    const header = Object.keys(PRODUCT_COLUMNS) as ProductColumn[];
    const rows = products.flatMap((p) => {
      const zh = parseJson<Translations>(p.translations, {}).zh ?? {};
      const cells: Partial<Record<ProductColumn, string | number | null>> = {
        sku: p.sku, name: p.name, name_zh: zh.name ?? null, category: categories.find((c) => c.id === p.category_id)?.name ?? null, description: p.description, description_zh: zh.description ?? null,
        moq: p.moq, unit: p.unit, base_price: p.base_price, sample_price: p.sample_price, price_visibility: p.price_visibility, visibility: p.visibility, status: p.status,
        hs_code: p.hs_code, origin_country: p.origin_country, net_weight_kg: p.net_weight_kg, gross_weight_kg: p.gross_weight_kg,
      };
      const own = variants.filter((v) => v.product_id === p.id);
      if (!own.length) return [header.map((h) => cells[h] ?? null)];
      return own.map((v, i) => {
        const more = { variant: v.name, variant_zh: parseJson<Translations>(v.translations, {}).zh?.name ?? null, variant_sku: v.sku, variant_price: v.base_price };
        const row: typeof cells = i ? { sku: p.sku, ...more } : { ...cells, ...more };
        return header.map((h) => row[h] ?? null);
      });
    });
    this.send(res, 'products.csv', [header, ...rows]);
  }

  private send(res: Response, name: string, rows: Array<Array<string | number | null>>): void {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(toCsv(rows));
  }

  /** Reads the whole file first; writes all of it or, when anything is wrong, nothing. */
  @Post('products/import')
  @HttpCode(200)
  async products(@Body(zod(ImportBody)) b: z.output<typeof ImportBody>): Promise<ImportResult> {
    const attributes = await this.db.selectFrom('attributes').select(['id', 'code', 'name']).execute();
    const table = readTable(b.csv, PRODUCT_COLUMNS, (title) => {
      const name = /^(?:attr|attribute|属性)\s*[:：]\s*(.+)$/i.exec(title)?.[1];
      const a = name && attributes.find((x) => lower(x.code) === lower(name) || lower(x.name) === lower(name));
      return a ? `attribute:${a.id}` : null;
    });
    if (!table.has('sku')) throw new RangeError('The column "sku" is required: it identifies the product');
    return this.db.transaction().execute(async (trx) => {
      const result = await this.readProducts(trx, table.rows);
      if (b.apply && !result.errors.length) await this.writeProducts(trx, result.groups, result.newCategories);
      return this.finish(result, b.apply);
    });
  }

  private finish(r: ImportResult & { groups?: unknown }, apply: boolean): ImportResult {
    const { groups: _groups, ...result } = r;
    result.applied = apply && !r.errors.length;
    if (result.applied) {
      noteChanges([{ field: 'import', from: '', to: `+${r.created}, ~${r.updated}` }]);
      noteChanges(r.items.flatMap((i) => i.changes.map((c) => ({ ...c, item: i.name }))).slice(0, 200));
    }
    // A preview only needs a readable excerpt.
    return { ...result, items: r.items.slice(0, 200), errors: r.errors.slice(0, 100) };
  }

  private async readProducts(trx: Executor, rows: Array<{ line: number; values: Record<string, string | undefined> }>) {
    const [products, variants, categories] = await Promise.all([
      trx.selectFrom('products').selectAll().forUpdate().execute(),
      trx.selectFrom('product_variants').selectAll().execute(),
      trx.selectFrom('categories').select(['id', 'name', 'slug']).execute(),
    ]);
    const bySku = new Map<string, typeof products>();
    for (const p of products) if (p.sku) bySku.set(lower(p.sku), [...(bySku.get(lower(p.sku)) ?? []), p]);
    const errors: ImportResult['errors'] = [];
    const newCategories = new Map<string, string>();
    const groups = new Map<string, ProductGroup>();
    for (const { line, values } of rows) {
      const fail = (message: string) => void errors.push({ line, message });
      const sku = values.sku;
      if (!sku) { fail('sku: is required'); continue; }
      if (sku.length > 128) { fail('sku: is too long'); continue; }
      const r = Cells.safeParse(values);
      if (!r.success) { r.error.issues.forEach((i) => fail(`${i.path.join('.')}: ${i.message}`)); continue; }
      const c = r.data;
      const found = bySku.get(lower(sku)) ?? [];
      if (found.length > 1) { fail(`sku: ${found.length} products share "${sku}"; change that first`); continue; }
      const known = found[0] ?? null;
      let g = groups.get(lower(sku));
      if (g && !c.variant) { fail(`sku: "${sku}" is already on line ${g.line}; further lines of a product need a variant`); continue; }
      if (!g) {
        if (!known && !c.name) { fail('name: is required for a new product'); continue; }
        const zh = parseJson<Translations>(known?.translations, {});
        const translations = c.name_zh || c.description_zh
          ? { translations: toJson({ ...zh, zh: { ...zh.zh, ...(c.name_zh ? { name: c.name_zh } : {}), ...(c.description_zh ? { description: c.description_zh } : {}) } }) } : {};
        const own = {
          moq: c.moq, unit: c.unit, base_price: c.base_price, price_visibility: c.price_visibility, visibility: c.visibility, status: c.status, hs_code: c.hs_code,
          origin_country: c.origin_country, net_weight_kg: c.net_weight_kg, gross_weight_kg: c.gross_weight_kg, ...(c.sample_price ? { sample_price: c.sample_price, sample_available: 1 } : {}),
        };
        // Texts of a mirrored product belong to CatalogHound and would be overwritten by the next sync.
        const mirrored = !!known?.external_id;
        g = {
          line, sku, id: known?.id ?? null, name: c.name ?? known!.name, mirrored, category: mirrored ? undefined : c.category, attributes: [], variants: [],
          values: mirrored ? own : { name: c.name, description: c.description, ...translations, ...own },
          changes: [],
        };
        if (g.category) {
          const wanted = g.category;
          const hit = categories.filter((x) => lower(x.name) === lower(wanted) || x.slug === lower(wanted));
          if (hit.length > 1) { fail(`category: ${hit.length} categories are called "${wanted}"; use the URL name of one`); continue; }
          if (hit[0]) { g.values.category_id = hit[0].id; g.category = undefined; } else newCategories.set(lower(wanted), newCategories.get(lower(wanted)) ?? wanted);
        }
        if (!mirrored) g.attributes = Object.entries(values).flatMap(([k, v]) => (k.startsWith('attribute:') && v ? [{ id: Number(k.slice(10)), value: v.slice(0, 255) }] : []));
        g.changes = known ? diff(known, g.values) : [];
        groups.set(lower(sku), g);
      }
      if (!c.variant) {
        if (c.variant_sku || c.variant_price || c.variant_zh) fail('variant: name the variant these cells belong to');
        continue;
      }
      if (g.variants.some((v) => lower(v.name) === lower(c.variant!))) { fail(`variant: "${c.variant}" appears twice`); continue; }
      const old = variants.find((v) => v.product_id === g.id && lower(v.name) === lower(c.variant!));
      if (g.mirrored) {
        // An export lists these too; only a variant that is not there is a mistake.
        if (!old) fail(`variant: "${c.variant}" is not known; variants of this product come from CatalogHound`);
        continue;
      }
      const set = { sku: c.variant_sku, base_price: c.variant_price, ...(c.variant_zh ? { translations: toJson({ zh: { name: c.variant_zh } }) } : {}) };
      g.variants.push({ id: old?.id ?? null, name: c.variant, set });
      g.changes.push(...(old ? diff(old, set, c.variant) : g.id ? [{ item: c.variant, field: 'variant_name', from: '', to: c.variant }] : []));
    }
    const all = [...groups.values()];
    return {
      groups: all, errors, applied: false, newCategories: [...newCategories.values()],
      created: all.filter((g) => !g.id).length, updated: all.filter((g) => g.id).length,
      items: all.map((g) => ({ line: g.line, sku: g.sku, name: g.name, isNew: !g.id, mirrored: g.mirrored, variants: g.variants.length, changes: g.changes })),
    };
  }

  private async writeProducts(trx: Executor, groups: ProductGroup[], newCategories: string[]): Promise<void> {
    const categoryIds = new Map<string, number>();
    for (const name of newCategories) {
      const r = await trx.insertInto('categories').values({ name, slug: await freeSlug(trx, 'categories', name), parent_id: null, sort_order: 0, translations: null, external_id: null }).executeTakeFirstOrThrow();
      categoryIds.set(lower(name), Number(r.insertId));
    }
    for (const g of groups) {
      const values = { ...g.values, ...(g.category ? { category_id: categoryIds.get(lower(g.category))! } : {}) };
      let id = g.id;
      if (!id) {
        // Drafts without a shown price: nothing goes public by accident.
        const r = await trx.insertInto('products').values({
          description: null, category_id: null, moq: 1, unit: 'pcs', base_price: null, price_visibility: 'inquiry', status: 'draft', translations: null, seo_title: null, seo_description: null,
          hs_code: null, origin_country: null, net_weight_kg: null, gross_weight_kg: null, external_id: null, external_version: null,
          ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)), name: g.name, sku: g.sku, slug: await freeSlug(trx, 'products', slugSource(g)),
        }).executeTakeFirstOrThrow();
        id = Number(r.insertId);
      } else if (Object.values(values).some((v) => v !== undefined)) await trx.updateTable('products').set(values).where('id', '=', id).execute();
      for (const a of g.attributes) {
        await trx.deleteFrom('product_attributes').where('product_id', '=', id).where('attribute_id', '=', a.id).execute();
        await trx.insertInto('product_attributes').values({ product_id: id, attribute_id: a.id, value: a.value, translations: null }).execute();
      }
      if (!g.variants.length) continue;
      const last = await trx.selectFrom('product_variants').select((eb) => eb.fn.max('sort_order').as('n')).where('product_id', '=', id).executeTakeFirst();
      let order = Number(last?.n ?? -1);
      for (const v of g.variants) {
        if (!v.id) await trx.insertInto('product_variants').values({ product_id: id, name: v.name, sku: v.set.sku ?? null, base_price: v.set.base_price ?? null, translations: v.set.translations ?? null, sort_order: ++order, external_id: null }).execute();
        else if (Object.values(v.set).some((x) => x !== undefined)) await trx.updateTable('product_variants').set(v.set).where('id', '=', v.id).execute();
      }
    }
  }

  // ---- price lists

  private async list(id: number) {
    const list = await this.db.selectFrom('price_lists').selectAll().where('id', '=', id).executeTakeFirst();
    if (!list) throw new NotFoundException('Price list not found');
    return list;
  }

  @Get('price-lists/:id/prices.csv')
  async exportPrices(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const list = await this.list(id);
    const rows = await this.db
      .selectFrom('price_tiers as t').innerJoin('products as p', 'p.id', 't.product_id').leftJoin('product_variants as v', 'v.id', 't.variant_id')
      .select(['p.sku', 'v.name as variant', 't.min_qty', 't.unit_price', 't.discount_pct']).where('t.price_list_id', '=', id)
      .orderBy('p.id').orderBy('t.variant_id').orderBy('t.min_qty').execute();
    this.send(res, `prices-${list.id}.csv`, [Object.keys(PRICE_COLUMNS), ...rows.map((r) => [r.sku, r.variant, r.min_qty, r.unit_price, r.discount_pct])]);
  }

  /** Products in the file get exactly the price breaks of the file; other products keep theirs. */
  @Post('price-lists/:id/import')
  @HttpCode(200)
  async prices(@Param('id', ParseIntPipe) id: number, @Body(zod(ImportBody)) b: z.output<typeof ImportBody>): Promise<ImportResult> {
    const list = await this.list(id);
    const { currency } = await this.settings.site();
    const table = readTable(b.csv, PRICE_COLUMNS);
    if (!table.has('sku')) throw new RangeError('The column "sku" is required: it identifies the product');
    return this.db.transaction().execute(async (trx) => {
      const [products, variants, before] = await Promise.all([
        trx.selectFrom('products').select(['id', 'sku', 'name']).execute(),
        trx.selectFrom('product_variants').select(['id', 'product_id', 'sku', 'name']).execute(),
        trx.selectFrom('price_tiers').selectAll().where('price_list_id', '=', id).orderBy('min_qty').forUpdate().execute(),
      ]);
      const errors: ImportResult['errors'] = [];
      const groups = new Map<string, { line: number; sku: string; name: string; productId: number; variantId: number | null; tiers: Array<{ min_qty: number; unit_price: string | null; discount_pct: string | null }> }>();
      for (const { line, values } of table.rows) {
        const fail = (message: string) => void errors.push({ line, message });
        const sku = values.sku;
        if (!sku) { fail('sku: is required'); continue; }
        const r = PriceCells.safeParse(values);
        if (!r.success) { r.error.issues.forEach((i) => fail(`${i.path.join('.')}: ${i.message}`)); continue; }
        const { min_qty, unit_price = null, discount_pct = null } = r.data;
        if ((unit_price === null) === (discount_pct === null)) { fail('fill in either unit_price or discount_pct'); continue; }
        if (discount_pct !== null && list.currency !== currency) { fail(`discount_pct: only for price lists in ${currency}, the currency of the base prices`); continue; }
        // The SKU of a variant names the variant directly.
        const ownProducts = products.filter((p) => p.sku && lower(p.sku) === lower(sku));
        const ownVariants = ownProducts.length ? [] : variants.filter((v) => v.sku && lower(v.sku) === lower(sku));
        if (ownProducts.length + ownVariants.length > 1) { fail(`sku: "${sku}" is used more than once`); continue; }
        const p = ownProducts[0] ?? products.find((x) => x.id === ownVariants[0]?.product_id);
        if (!p) { fail(`sku: no product has "${sku}"`); continue; }
        const v = values.variant ? variants.find((x) => x.product_id === p.id && lower(x.name) === lower(values.variant!)) : ownVariants[0];
        if (values.variant && !v) { fail(`variant: "${sku}" has no variant "${values.variant}"`); continue; }
        const key = `${p.id}:${v?.id ?? ''}`;
        const g = groups.get(key) ?? { line, sku, name: [p.name, v?.name].filter(Boolean).join(' / '), productId: p.id, variantId: v?.id ?? null, tiers: [] };
        if (g.tiers.some((t) => t.min_qty === min_qty)) { fail(`min_qty: ${min_qty} appears twice for "${sku}"`); continue; }
        if (g.tiers.length >= 20) { fail('at most 20 price breaks per product'); continue; }
        g.tiers.push({ min_qty, unit_price, discount_pct });
        groups.set(key, g);
      }
      const label = (tiers: Array<{ min_qty: number; unit_price: string | null; discount_pct: string | null }>) =>
        [...tiers].sort((x, y) => x.min_qty - y.min_qty).map((t) => `≥${t.min_qty}: ${t.unit_price !== null ? Number(t.unit_price) : `-${Number(t.discount_pct)}%`}`).join(', ');
      const items = [...groups.values()].map((g) => {
        const old = before.filter((t) => t.product_id === g.productId && t.variant_id === g.variantId);
        return { ...g, isNew: !old.length, changes: diff({ tiers: label(old) }, { tiers: label(g.tiers) }) };
      });
      if (b.apply && !errors.length) {
        for (const g of items) {
          if (!g.changes.length) continue;
          await trx.deleteFrom('price_tiers').where('price_list_id', '=', id).where('product_id', '=', g.productId).where('variant_id', g.variantId ? '=' : 'is', g.variantId).execute();
          await trx.insertInto('price_tiers').values(g.tiers.map((t) => ({ price_list_id: id, product_id: g.productId, variant_id: g.variantId, ...t }))).execute();
        }
      }
      return this.finish({
        errors, applied: false, newCategories: [], created: items.filter((i) => i.isNew).length, updated: items.filter((i) => !i.isNew).length,
        items: items.map((i) => ({ line: i.line, sku: i.sku, name: i.name, isNew: i.isNew, mirrored: false, variants: 0, changes: i.changes })),
      }, b.apply);
    });
  }
}

interface ProductGroup {
  line: number; sku: string; id: number | null; name: string; mirrored: boolean;
  /** Set only when the category does not exist yet. */
  category: string | undefined;
  values: {
    name?: string; description?: string; translations?: string | null; category_id?: number; moq?: number; unit?: string; base_price?: string; sample_price?: string; sample_available?: number;
    price_visibility?: (typeof PRICE_VISIBILITIES)[number]; visibility?: 'public' | 'login'; status?: (typeof PRODUCT_STATUSES)[number];
    hs_code?: string; origin_country?: string; net_weight_kg?: string; gross_weight_kg?: string;
  };
  attributes: Array<{ id: number; value: string }>;
  variants: Array<{ id: number | null; name: string; set: { sku?: string; base_price?: string; translations?: string | null } }>;
  changes: Change[];
}
/** Chinese names leave no letters for the address; the SKU does. */
const slugSource = (g: ProductGroup): string => (/[a-z0-9]{2}/i.test(g.name) ? g.name : g.sku);
