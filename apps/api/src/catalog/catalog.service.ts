import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type Selectable } from 'kysely';
import {
  compareMoney, type CategoryNode, type Facet, type Locale, type PriceBreak, type ProductDetail, type SiteSettings, type ProductListing, type ProductSummary,
} from '@quotehound/shared';
import { tierOf, type Customer } from '../auth/sessions';
import { plainText, renderContent } from '../common/render';
import { escapeLike, translated } from '../common/util';
import { DB, type CategoriesTable, type Db, type ProductsTable } from '../db/database';
import { MediaService } from '../media/media.service';
import { priceAt, priceKey, PricingService, type PriceRef } from '../pricing/pricing.service';
import { SettingsService } from '../settings/settings.service';

type ProductRow = Selectable<ProductsTable>;

export interface ProductQuery {
  page: number;
  pageSize: number;
  q?: string;
  category?: string;
  sort?: 'default' | 'newest' | 'name';
  priceMin?: string | null;
  priceMax?: string | null;
  /** attribute code -> accepted values */
  attrs: Record<string, string[]>;
}

const BOOKLET_MAX = 500;
export interface BookletItem {
  name: string;
  sku: string | null;
  moq: number;
  unit: string;
  summary: string;
  imageId: number | null;
  specs: string[];
  /** null: catalog without prices; []: on request. */
  prices: PriceBreak[] | null;
}
export interface BookletGroup { title: string | null; items: BookletItem[] }

/** "Login" prices also wait for the merchant's approval, unless the site turned that off. */
export function canSeePrice(p: Pick<ProductRow, 'price_visibility'>, viewer: Customer | null, site: Pick<SiteSettings, 'loginPriceNeedsApproval'>): boolean {
  if (p.price_visibility !== 'login') return p.price_visibility === 'public';
  return viewer !== null && (viewer.approval_status === 'approved' || !site.loginPriceNeedsApproval);
}

/** What visitors see: published products, their visible prices, the category tree. */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly pricing: PricingService,
    private readonly media: MediaService,
    private readonly settings: SettingsService,
  ) {}

  /** Published products this visitor may open. */
  visible(viewer: Customer | null) {
    const q = this.db.selectFrom('products').where('products.status', '=', 'published');
    return viewer ? q : q.where('products.visibility', '=', 'public');
  }

  async categoryTree(locale: Locale): Promise<CategoryNode[]> {
    const rows = await this.db.selectFrom('categories').selectAll().orderBy('sort_order').orderBy('name').execute();
    const nodes = new Map(rows.map((r) => [r.id, { id: r.id, slug: r.slug, name: translated(r.name, r.translations, locale, 'name'), children: [] as CategoryNode[] }]));
    const roots: CategoryNode[] = [];
    for (const r of rows) (nodes.get(r.parent_id ?? 0)?.children ?? roots).push(nodes.get(r.id)!);
    return roots;
  }

  private descendants(rows: Array<Pick<Selectable<CategoriesTable>, 'id' | 'parent_id'>>, root: number): number[] {
    const ids = [root];
    for (let i = 0; i < ids.length; i++) for (const r of rows) if (r.parent_id === ids[i] && !ids.includes(r.id)) ids.push(r.id);
    return ids;
  }

  async list(query: ProductQuery, viewer: Customer | null, locale: Locale): Promise<ProductListing> {
    let base = this.visible(viewer);
    if (query.category) {
      const categories = await this.db.selectFrom('categories').select(['id', 'slug', 'parent_id']).execute();
      const category = categories.find((c) => c.slug === query.category);
      if (!category) throw new NotFoundException('Category not found');
      base = base.where('products.category_id', 'in', this.descendants(categories, category.id));
    }
    for (const word of (query.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8)) {
      const like = `%${escapeLike(word)}%`;
      base = base.where((eb) =>
        eb.or([
          eb('products.name', 'like', like),
          eb('products.sku', 'like', like),
          sql<boolean>`JSON_VALUE(products.translations, '$.zh.name') LIKE ${like}`,
          eb.exists(eb.selectFrom('product_variants as v').select('v.id').whereRef('v.product_id', '=', 'products.id').where('v.sku', 'like', like)),
        ]),
      );
    }

    // Facets count products before attribute filters, so options never vanish while choosing.
    const facets = await this.facets(base.select('products.id'), locale);
    let filtered = base;
    for (const [code, values] of Object.entries(query.attrs)) {
      if (!values.length) continue;
      filtered = filtered.where((eb) =>
        eb.exists(
          eb
            .selectFrom('product_attributes as pa')
            .innerJoin('attributes as a', 'a.id', 'pa.attribute_id')
            .select('pa.id')
            .whereRef('pa.product_id', '=', 'products.id')
            .where('a.code', '=', code)
            .where('pa.value', 'in', values),
        ),
      );
    }
    const sorted =
      query.sort === 'newest'
        ? filtered.orderBy('products.id', 'desc')
        : query.sort === 'name'
          ? filtered.orderBy('products.name').orderBy('products.id')
          : filtered.orderBy('products.sort_order').orderBy('products.id', 'desc');
    let hits = await sorted.select(['products.id', 'products.moq', 'products.price_visibility']).execute();

    if (query.priceMin || query.priceMax) {
      // Filter on the price this visitor sees; hidden prices never match, so the filter cannot probe them.
      const site = await this.settings.site();
      const open = hits.filter((h) => canSeePrice(h, viewer, site));
      const prices = await this.pricing.resolve(open.map((h) => ({ productId: h.id })), tierOf(viewer));
      hits = open.filter((h) => {
        const price = priceAt(prices.get(priceKey({ productId: h.id })) ?? [], h.moq)?.unitPrice;
        return (
          !!price &&
          (!query.priceMin || compareMoney(price, query.priceMin) >= 0) &&
          (!query.priceMax || compareMoney(price, query.priceMax) <= 0)
        );
      });
    }
    const ids = hits.slice((query.page - 1) * query.pageSize, query.page * query.pageSize).map((h) => h.id);
    return { data: await this.summaries(ids, viewer, locale), page: query.page, pageSize: query.pageSize, total: hits.length, facets };
  }

  private async facets(ids: ReturnType<ReturnType<CatalogService['visible']>['select']>, locale: Locale): Promise<Facet[]> {
    const rows = await this.db
      .selectFrom('product_attributes as pa')
      .innerJoin('attributes as a', 'a.id', 'pa.attribute_id')
      .where('a.filterable', '=', 1)
      .where('pa.product_id', 'in', ids as never)
      .select(['a.code', 'a.name', 'a.translations as attr_tr', 'pa.value'])
      .select((eb) => [eb.fn.max('pa.translations').as('value_tr'), eb.fn.count<number>('pa.product_id').distinct().as('n')])
      .groupBy(['a.id', 'a.code', 'a.name', 'a.translations', 'a.sort_order', 'pa.value'])
      .orderBy('a.sort_order')
      .orderBy('a.id')
      .orderBy('pa.value')
      .execute();
    const out = new Map<string, Facet>();
    for (const r of rows) {
      const facet = out.get(r.code) ?? { code: r.code, name: translated(r.name, r.attr_tr, locale, 'name'), values: [] };
      facet.values.push({ value: r.value, label: translated(r.value, r.value_tr, locale, 'value'), count: Number(r.n) });
      out.set(r.code, facet);
    }
    return [...out.values()];
  }

  private async imagesFor(ids: number[]) {
    const out = new Map<number, ProductDetail['images']>();
    if (!ids.length) return out;
    const rows = await this.db
      .selectFrom('product_media as pm')
      .innerJoin('media as m', 'm.id', 'pm.media_id')
      .selectAll('m')
      .select('pm.product_id')
      .where('pm.product_id', 'in', ids)
      .orderBy('pm.sort_order')
      .execute();
    for (const r of rows) out.set(r.product_id, [...(out.get(r.product_id) ?? []), this.media.toRef(r)]);
    return out;
  }

  private summary(p: ProductRow, currency: string, images: ProductDetail['images'], breaks: PriceBreak[] | null, locale: Locale): ProductSummary {
    const name = translated(p.name, p.translations, locale, 'name');
    return {
      id: p.id,
      slug: p.slug,
      name,
      summary: plainText(translated(p.description, p.translations, locale, 'description'), 160),
      sku: p.sku,
      moq: p.moq,
      unit: p.unit,
      image: images[0] ? { ...images[0], alt: images[0].alt || name } : null,
      currency,
      priceVisibility: p.price_visibility,
      priceBreaks: breaks?.length ? breaks : null,
    };
  }

  async summaries(ids: number[], viewer: Customer | null, locale: Locale): Promise<ProductSummary[]> {
    if (!ids.length) return [];
    const [rows, images, site] = await Promise.all([
      this.db.selectFrom('products').selectAll().where('id', 'in', ids).execute(),
      this.imagesFor(ids),
      this.settings.site(),
    ]);
    const open = rows.filter((r) => canSeePrice(r, viewer, site));
    const prices = await this.pricing.resolve(open.map((r) => ({ productId: r.id })), tierOf(viewer));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => {
      const p = byId.get(id);
      return p ? [this.summary(p, site.currency, images.get(id) ?? [], prices.get(priceKey({ productId: id })) ?? null, locale)] : [];
    });
  }

  async detail(slug: string, viewer: Customer | null, locale: Locale): Promise<ProductDetail> {
    const p = await this.visible(viewer).selectAll('products').where('products.slug', '=', slug).executeTakeFirst();
    if (!p) throw new NotFoundException('Product not found');
    const [variants, attrs, category, imagesBy, site] = await Promise.all([
      this.db.selectFrom('product_variants').selectAll().where('product_id', '=', p.id).orderBy('sort_order').orderBy('id').execute(),
      this.db
        .selectFrom('product_attributes as pa')
        .innerJoin('attributes as a', 'a.id', 'pa.attribute_id')
        .select(['a.code', 'a.name', 'a.translations as attr_tr', 'pa.value', 'pa.translations as value_tr'])
        .where('pa.product_id', '=', p.id)
        .orderBy('a.sort_order')
        .orderBy('a.id')
        .orderBy('pa.id')
        .execute(),
      p.category_id ? this.db.selectFrom('categories').selectAll().where('id', '=', p.category_id).executeTakeFirst() : undefined,
      this.imagesFor([p.id]),
      this.settings.site(),
    ]);
    const refs: PriceRef[] = [{ productId: p.id }, ...variants.map((v) => ({ productId: p.id, variantId: v.id }))];
    const prices = canSeePrice(p, viewer, site) ? await this.pricing.resolve(refs, tierOf(viewer)) : null;
    const images = imagesBy.get(p.id) ?? [];
    const specs = new Map<string, ProductDetail['specs'][number]>();
    for (const a of attrs) {
      const value = translated(a.value, a.value_tr, locale, 'value');
      const s = specs.get(a.code);
      if (s) s.value += `, ${value}`;
      else specs.set(a.code, { code: a.code, name: translated(a.name, a.attr_tr, locale, 'name'), value });
    }
    const base = this.summary(p, site.currency, images, prices?.get(priceKey(refs[0]!)) ?? null, locale);
    return {
      ...base,
      descriptionHtml: renderContent(translated(p.description, p.translations, locale, 'description')),
      seoTitle: translated(p.seo_title, p.translations, locale, 'seoTitle'),
      seoDescription: translated(p.seo_description, p.translations, locale, 'seoDescription'),
      category: category ? { slug: category.slug, name: translated(category.name, category.translations, locale, 'name') } : null,
      sample: p.sample_available ? { price: canSeePrice(p, viewer, site) ? p.sample_price : null } : null,
      images: images.map((i) => ({ ...i, alt: i.alt || base.name })),
      specs: [...specs.values()],
      variants: variants.map((v) => {
        const breaks = prices?.get(priceKey({ productId: p.id, variantId: v.id }));
        return { id: v.id, sku: v.sku, name: translated(v.name, v.translations, locale, 'name'), priceBreaks: breaks?.length ? breaks : null };
      }),
    };
  }

  /** Public products for the PDF catalog, grouped by category; `tier` null leaves prices out. */
  async booklet(locale: Locale, categoryId: number | null, tier: string | null): Promise<BookletGroup[]> {
    const categories = await this.db.selectFrom('categories').selectAll().orderBy('sort_order').orderBy('name').execute();
    let q = this.visible(null).selectAll('products');
    if (categoryId) q = q.where('products.category_id', 'in', this.descendants(categories, categoryId));
    const rows = await q.orderBy('products.sort_order').orderBy('products.id', 'desc').limit(BOOKLET_MAX + 1).execute();
    if (rows.length > BOOKLET_MAX) throw new BadRequestException(`A catalog holds up to ${BOOKLET_MAX} products; choose a category`);
    if (!rows.length) throw new BadRequestException('There are no public products to print');
    const ids = rows.map((r) => r.id);
    const [cover, attrs, prices] = await Promise.all([
      this.db.selectFrom('product_media').select(['product_id', 'media_id']).where('product_id', 'in', ids).orderBy('sort_order').execute(),
      this.db
        .selectFrom('product_attributes as pa')
        .innerJoin('attributes as a', 'a.id', 'pa.attribute_id')
        .select(['pa.product_id', 'a.name', 'a.translations as attr_tr', 'pa.value', 'pa.translations as value_tr'])
        .where('pa.product_id', 'in', ids)
        .orderBy('a.sort_order').orderBy('a.id').orderBy('pa.id')
        .execute(),
      tier === null ? null : this.pricing.resolve(ids.map((productId) => ({ productId })), tier),
    ]);
    const item = (p: ProductRow): BookletItem => ({
      name: translated(p.name, p.translations, locale, 'name'), sku: p.sku, moq: p.moq, unit: p.unit,
      summary: plainText(translated(p.description, p.translations, locale, 'description'), 220),
      imageId: cover.find((c) => c.product_id === p.id)?.media_id ?? null,
      specs: attrs.filter((a) => a.product_id === p.id).slice(0, 6).map((a) => `${translated(a.name, a.attr_tr, locale, 'name')}: ${translated(a.value, a.value_tr, locale, 'value')}`),
      prices: !prices ? null : p.price_visibility === 'inquiry' ? [] : (prices.get(priceKey({ productId: p.id })) ?? []),
    });
    // Category tree order; products without a category come last.
    const order: Array<Selectable<CategoriesTable>> = [];
    const walk = (parent: number | null) => categories.filter((c) => c.parent_id === parent).forEach((c) => { order.push(c); walk(c.id); });
    walk(null);
    return [
      ...order.map((c) => ({ title: translated(c.name, c.translations, locale, 'name') as string | null, items: rows.filter((r) => r.category_id === c.id).map(item) })),
      { title: null, items: rows.filter((r) => !order.some((c) => c.id === r.category_id)).map(item) },
    ].filter((g) => g.items.length);
  }
}
