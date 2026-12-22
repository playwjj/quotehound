import { BadRequestException, Body, Controller, Delete, Get, Inject, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { PRICE_VISIBILITIES, PRODUCT_STATUSES } from '@quotehound/shared';
import { AdminGuard } from '../auth/sessions';
import { diff, noteChanges } from '../auth/audit';
import { f, zod } from '../common/http';
import { escapeLike, parseJson, slugify, toJson } from '../common/util';
import { DB, type Db, type Executor } from '../db/database';
import { MediaService } from '../media/media.service';
import { PdfService, sendPdf } from '../pdf/pdf.service';
import { CatalogService } from './catalog.service';

const nameTranslations = z.object({ zh: z.object({ name: f.optionalText(255) }).optional() }).default({});
const weight = f.optionalMoney;

const CategoryBody = z.object({
  name: f.text(255),
  slug: f.slug.optional(),
  parentId: f.id.nullish().transform((v) => v ?? null),
  sortOrder: z.number().int().default(0),
  translations: nameTranslations,
});
const AttributeBody = z.object({
  code: z.string().trim().max(64).regex(/^[a-z0-9_-]+$/, 'use lowercase letters, digits, - and _'),
  name: f.text(128),
  translations: nameTranslations,
  filterable: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

/** Fields the merchant always owns, also for products mirrored from CatalogHound. */
const OwnFields = z.object({
  slug: f.slug.optional(),
  moq: z.number().int().min(1),
  unit: f.text(32),
  basePrice: f.optionalMoney,
  priceVisibility: z.enum(PRICE_VISIBILITIES),
  visibility: z.enum(['public', 'login']),
  sampleAvailable: z.boolean().default(false),
  samplePrice: f.optionalMoney,
  status: z.enum(PRODUCT_STATUSES),
  hsCode: f.optionalText(32),
  originCountry: f.optionalText(64),
  netWeightKg: weight,
  grossWeightKg: weight,
  sortOrder: z.number().int().default(0),
});
const ProductBody = OwnFields.extend({
  name: f.text(255),
  sku: f.optionalText(128),
  description: f.optionalText(60_000),
  categoryId: f.id.nullish().transform((v) => v ?? null),
  seoTitle: f.optionalText(255),
  seoDescription: f.optionalText(512),
  translations: z
    .object({
      zh: z
        .object({ name: f.optionalText(255), description: f.optionalText(60_000), seoTitle: f.optionalText(255), seoDescription: f.optionalText(512) })
        .optional(),
    })
    .default({}),
  imageIds: z.array(f.id).max(30).default([]).transform((ids) => [...new Set(ids)]),
  attributes: z.array(z.object({ attributeId: f.id, value: f.text(255), valueZh: f.optionalText(255) })).max(100).default([]),
  variants: z
    .array(z.object({ id: f.id.nullish(), name: f.text(255), nameZh: f.optionalText(255), sku: f.optionalText(128), basePrice: f.optionalMoney }))
    .max(200)
    .default([]),
});
const BulkBody = z.object({
  ids: z.array(f.id).min(1).max(500),
  status: z.enum(PRODUCT_STATUSES).optional(),
  priceVisibility: z.enum(PRICE_VISIBILITIES).optional(),
  visibility: z.enum(['public', 'login']).optional(),
});
const ProductListQuery = f.page.extend({ status: z.enum(PRODUCT_STATUSES).optional(), categoryId: f.id.optional() });

const BookletQuery = z.object({ lang: f.locale.default('en'), categoryId: f.id.optional(), tier: z.string().max(64).optional() });

export type ProductInput = z.output<typeof ProductBody>;

/** A slug nobody else uses: `wanted`, `wanted-2`, … */
export async function freeSlug(db: Executor, table: 'products' | 'categories' | 'pages' | 'posts', wanted: string, ownId = 0): Promise<string> {
  const base = slugify(wanted) || 'item';
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const taken = await db.selectFrom(table).select('id').where('slug', '=', slug).where('id', '!=', ownId).executeTakeFirst();
    if (!taken) return slug;
  }
}

@Controller('api/admin')
@UseGuards(AdminGuard)
export class AdminCatalogController {
  constructor(@Inject(DB) private readonly db: Db, private readonly media: MediaService, private readonly catalog: CatalogService, private readonly pdf: PdfService) {}

  /** Printable catalog of the public products; `tier` empty = without prices. */
  @Get('catalog.pdf')
  async booklet(@Query(zod(BookletQuery)) q: z.output<typeof BookletQuery>, @Res() res: Response) {
    const groups = await this.catalog.booklet(q.lang, q.categoryId ?? null, q.tier || null);
    await sendPdf(res, `catalog-${q.lang}.pdf`, await this.pdf.catalog(groups, q.lang));
  }

  // ---- categories

  @Get('categories')
  async categories() {
    const rows = await this.db.selectFrom('categories').selectAll().orderBy('sort_order').orderBy('name').execute();
    return rows.map((r) => ({
      id: r.id, name: r.name, slug: r.slug, parentId: r.parent_id, sortOrder: r.sort_order, translations: parseJson(r.translations, {}), external: !!r.external_id,
    }));
  }

  @Post('categories')
  async addCategory(@Body(zod(CategoryBody)) b: z.output<typeof CategoryBody>) {
    const r = await this.db
      .insertInto('categories')
      .values({
        name: b.name, slug: await freeSlug(this.db, 'categories', b.slug || b.name), parent_id: b.parentId,
        sort_order: b.sortOrder, translations: toJson(b.translations), external_id: null,
      })
      .executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Put('categories/:id')
  async updateCategory(@Param('id', ParseIntPipe) id: number, @Body(zod(CategoryBody)) b: z.output<typeof CategoryBody>) {
    const all = await this.db.selectFrom('categories').select(['id', 'parent_id']).execute();
    if (!all.some((c) => c.id === id)) throw new NotFoundException('Category not found');
    for (let p = b.parentId; p; p = all.find((c) => c.id === p)?.parent_id ?? null) {
      if (p === id) throw new BadRequestException('A category cannot be placed under itself');
    }
    await this.db
      .updateTable('categories')
      .set({
        name: b.name, parent_id: b.parentId, sort_order: b.sortOrder, translations: toJson(b.translations),
        ...(b.slug ? { slug: await freeSlug(this.db, 'categories', b.slug, id) } : {}),
      })
      .where('id', '=', id)
      .execute();
    return { ok: true };
  }

  /** Products and subcategories stay; they just lose this parent. */
  @Delete('categories/:id')
  async removeCategory(@Param('id', ParseIntPipe) id: number) {
    await this.db.deleteFrom('categories').where('id', '=', id).execute();
    return { ok: true };
  }

  // ---- attributes

  @Get('attributes')
  async attributes() {
    const rows = await this.db.selectFrom('attributes').selectAll().orderBy('sort_order').orderBy('id').execute();
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, translations: parseJson(r.translations, {}), filterable: !!r.filterable, sortOrder: r.sort_order }));
  }

  private attributeValues(b: z.output<typeof AttributeBody>) {
    return { code: b.code, name: b.name, translations: toJson(b.translations), filterable: b.filterable ? 1 : 0, sort_order: b.sortOrder };
  }

  @Post('attributes')
  async addAttribute(@Body(zod(AttributeBody)) b: z.output<typeof AttributeBody>) {
    const r = await this.db.insertInto('attributes').values(this.attributeValues(b)).executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Put('attributes/:id')
  async updateAttribute(@Param('id', ParseIntPipe) id: number, @Body(zod(AttributeBody)) b: z.output<typeof AttributeBody>) {
    await this.db.updateTable('attributes').set(this.attributeValues(b)).where('id', '=', id).execute();
    return { ok: true };
  }

  @Delete('attributes/:id')
  async removeAttribute(@Param('id', ParseIntPipe) id: number) {
    await this.db.deleteFrom('attributes').where('id', '=', id).execute();
    return { ok: true };
  }

  // ---- products

  @Get('products')
  async products(@Query(zod(ProductListQuery)) q: z.output<typeof ProductListQuery>) {
    let query = this.db.selectFrom('products');
    if (q.status) query = query.where('products.status', '=', q.status);
    if (q.categoryId) query = query.where('products.category_id', '=', q.categoryId);
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      query = query.where((eb) => eb.or([eb('products.name', 'like', like), eb('products.sku', 'like', like), eb('products.translations', 'like', like)]));
    }
    const [rows, count] = await Promise.all([
      query
        .leftJoin('categories as c', 'c.id', 'products.category_id')
        .selectAll('products')
        .select('c.name as category_name')
        .select((eb) => eb.selectFrom('product_media as pm').select('pm.media_id').whereRef('pm.product_id', '=', 'products.id').orderBy('pm.sort_order').limit(1).as('image_id'))
        .orderBy('products.id', 'desc')
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    const images = await this.media.refs(rows.map((r) => r.image_id));
    return {
      data: rows.map((r) => ({
        id: r.id, name: r.name, sku: r.sku, slug: r.slug, moq: r.moq, unit: r.unit, basePrice: r.base_price, status: r.status,
        visibility: r.visibility, priceVisibility: r.price_visibility, category: r.category_name, image: images.get(r.image_id ?? 0) ?? null, external: !!r.external_id,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total: Number(count.n),
    };
  }

  @Get('products/:id')
  async product(@Param('id', ParseIntPipe) id: number) {
    const p = await this.db.selectFrom('products').selectAll().where('id', '=', id).executeTakeFirst();
    if (!p) throw new NotFoundException('Product not found');
    const [variants, attributes, media] = await Promise.all([
      this.db.selectFrom('product_variants').selectAll().where('product_id', '=', id).orderBy('sort_order').orderBy('id').execute(),
      this.db.selectFrom('product_attributes').selectAll().where('product_id', '=', id).orderBy('id').execute(),
      this.db.selectFrom('product_media').select('media_id').where('product_id', '=', id).orderBy('sort_order').execute(),
    ]);
    const refs = await this.media.refs(media.map((m) => m.media_id));
    type Zh = { zh?: { name?: string | null; value?: string | null } };
    return {
      id: p.id, external: !!p.external_id, name: p.name, slug: p.slug, sku: p.sku, description: p.description, categoryId: p.category_id,
      moq: p.moq, unit: p.unit, basePrice: p.base_price, priceVisibility: p.price_visibility, visibility: p.visibility, status: p.status,
      sampleAvailable: !!p.sample_available, samplePrice: p.sample_price,
      hsCode: p.hs_code, originCountry: p.origin_country, netWeightKg: p.net_weight_kg, grossWeightKg: p.gross_weight_kg, sortOrder: p.sort_order,
      seoTitle: p.seo_title, seoDescription: p.seo_description, translations: parseJson(p.translations, {}),
      images: media.flatMap((m) => refs.get(m.media_id) ?? []),
      attributes: attributes.map((a) => ({ attributeId: a.attribute_id, value: a.value, valueZh: parseJson<Zh>(a.translations, {}).zh?.value ?? null })),
      variants: variants.map((v) => ({ id: v.id, name: v.name, nameZh: parseJson<Zh>(v.translations, {}).zh?.name ?? null, sku: v.sku, basePrice: v.base_price })),
    };
  }

  private ownValues(b: z.output<typeof OwnFields>) {
    return {
      moq: b.moq, unit: b.unit, base_price: b.basePrice, price_visibility: b.priceVisibility, visibility: b.visibility, status: b.status,
      sample_available: b.sampleAvailable ? 1 : 0, sample_price: b.samplePrice,
      hs_code: b.hsCode, origin_country: b.originCountry, net_weight_kg: b.netWeightKg, gross_weight_kg: b.grossWeightKg, sort_order: b.sortOrder,
    };
  }

  private catalogValues(b: ProductInput) {
    return {
      name: b.name, sku: b.sku, description: b.description, category_id: b.categoryId, seo_title: b.seoTitle, seo_description: b.seoDescription,
      translations: toJson(b.translations),
    };
  }

  @Post('products')
  async addProduct(@Body(zod(ProductBody)) b: ProductInput) {
    const id = await this.db.transaction().execute(async (trx) => {
      const slug = await freeSlug(trx, 'products', b.slug || b.name || b.sku || '');
      const r = await trx
        .insertInto('products')
        .values({ slug, ...this.ownValues(b), ...this.catalogValues(b), external_id: null, external_version: null })
        .executeTakeFirstOrThrow();
      await this.saveParts(trx, Number(r.insertId), b);
      return Number(r.insertId);
    });
    return { id };
  }

  @Put('products/:id')
  async updateProduct(@Param('id', ParseIntPipe) id: number, @Body() raw: unknown) {
    const current = await this.db.selectFrom('products').selectAll().where('id', '=', id).executeTakeFirst();
    if (!current) throw new NotFoundException('Product not found');
    if (current.external_id) {
      // Mirrored product: name, texts, images, attributes and variants belong to CatalogHound.
      const own = zod(OwnFields).transform(raw, { type: 'body' }) as z.output<typeof OwnFields>;
      const slug = own.slug ? { slug: await freeSlug(this.db, 'products', own.slug, id) } : {};
      noteChanges(diff(current, { ...this.ownValues(own), ...slug }));
      await this.db.updateTable('products').set({ ...this.ownValues(own), ...slug }).where('id', '=', id).execute();
      return { ok: true };
    }
    const b = zod(ProductBody).transform(raw, { type: 'body' }) as ProductInput;
    await this.db.transaction().execute(async (trx) => {
      const slug = b.slug ? { slug: await freeSlug(trx, 'products', b.slug, id) } : {};
      noteChanges(diff(current, { ...this.ownValues(b), ...this.catalogValues(b), ...slug }));
      await trx.updateTable('products').set({ ...this.ownValues(b), ...this.catalogValues(b), ...slug }).where('id', '=', id).execute();
      await this.saveParts(trx, id, b);
    });
    return { ok: true };
  }

  private async saveParts(trx: Executor, id: number, b: ProductInput): Promise<void> {
    await trx.deleteFrom('product_media').where('product_id', '=', id).execute();
    if (b.imageIds.length) {
      await trx.insertInto('product_media').values(b.imageIds.map((media_id, sort_order) => ({ product_id: id, media_id, sort_order }))).execute();
    }
    await trx.deleteFrom('product_attributes').where('product_id', '=', id).execute();
    if (b.attributes.length) {
      await trx
        .insertInto('product_attributes')
        .values(b.attributes.map((a) => ({ product_id: id, attribute_id: a.attributeId, value: a.value, translations: toJson(a.valueZh ? { zh: { value: a.valueZh } } : null) })))
        .execute();
    }
    // Variants keep their ids: price lists and old quotes point at them.
    const before = await trx.selectFrom('product_variants').select(['id', 'name', 'sku', 'base_price']).where('product_id', '=', id).execute();
    const existing = before.map((v) => v.id);
    const kept = b.variants.map((v) => v.id).filter((v): v is number => !!v && existing.includes(v));
    const gone = existing.filter((v) => !kept.includes(v));
    if (gone.length) await trx.deleteFrom('product_variants').where('id', 'in', gone).execute();
    for (const [sort_order, v] of b.variants.entries()) {
      const values = { name: v.name, sku: v.sku, base_price: v.basePrice, translations: toJson(v.nameZh ? { zh: { name: v.nameZh } } : null), sort_order };
      const old = before.find((x) => x.id === v.id);
      if (old) noteChanges(diff(old, { name: v.name, sku: v.sku, base_price: v.basePrice }, old.name));
      if (v.id && kept.includes(v.id)) await trx.updateTable('product_variants').set(values).where('id', '=', v.id).execute();
      else await trx.insertInto('product_variants').values({ ...values, product_id: id, external_id: null }).execute();
    }
  }

  @Patch('products')
  async bulk(@Body(zod(BulkBody)) b: z.output<typeof BulkBody>) {
    const set = {
      ...(b.status ? { status: b.status } : {}),
      ...(b.priceVisibility ? { price_visibility: b.priceVisibility } : {}),
      ...(b.visibility ? { visibility: b.visibility } : {}),
    };
    noteChanges(diff({}, { ...set, ids: b.ids.join(', ') }));
    if (!Object.keys(set).length) throw new BadRequestException('Nothing to change');
    await this.db.updateTable('products').set(set).where('id', 'in', b.ids).execute();
    return { ok: true };
  }

  /** Quotes and invoices keep their own copy of the product text. */
  @Delete('products/:id')
  async removeProduct(@Param('id', ParseIntPipe) id: number) {
    const p = await this.db.selectFrom('products').select(['name', 'external_id']).where('id', '=', id).executeTakeFirst();
    if (!p) throw new NotFoundException('Product not found');
    if (p.external_id) throw new BadRequestException('This product is synced from CatalogHound and would come back; hide it instead');
    noteChanges([{ field: 'name', from: p.name, to: '' }]);
    await this.db.deleteFrom('products').where('id', '=', id).execute();
    return { ok: true };
  }
}
