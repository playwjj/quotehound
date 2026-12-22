import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Viewer, ViewerGuard, tierOf, type Customer } from '../auth/sessions';
import { f, zod } from '../common/http';
import { asLocale } from '../common/util';
import { DB, type Db } from '../db/database';
import { priceAt, priceKey, PricingService } from '../pricing/pricing.service';
import { SettingsService } from '../settings/settings.service';
import { CatalogService } from './catalog.service';

const ListQuery = f.page.extend({
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
  category: z.string().max(191).optional(),
  sort: z.enum(['default', 'newest', 'name']).default('default'),
  priceMin: f.optionalMoney,
  priceMax: f.optionalMoney,
  /** Repeated "code:value". */
  attr: z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string().max(400)).max(50)),
});
const BasketBody = z.object({
  items: z.array(z.object({ slug: z.string().max(191), variantId: f.id.nullish(), qty: z.number().int().min(1).max(100_000_000) })).max(100),
});

@Controller('api')
@UseGuards(ViewerGuard)
export class CatalogController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly catalog: CatalogService,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
  ) {}

  @Get('categories')
  categories(@Query('locale') locale?: string) {
    return this.catalog.categoryTree(asLocale(locale));
  }

  @Get('products')
  list(@Query(zod(ListQuery)) q: z.output<typeof ListQuery>, @Query('locale') locale: string | undefined, @Viewer() viewer: Customer | null) {
    const attrs: Record<string, string[]> = Object.create(null);
    for (const a of q.attr) {
      const i = a.indexOf(':');
      if (i > 0) (attrs[a.slice(0, i)] ??= []).push(a.slice(i + 1));
    }
    return this.catalog.list({ ...q, attrs }, viewer, asLocale(locale));
  }

  @Get('products/:slug')
  detail(@Param('slug') slug: string, @Query('locale') locale: string | undefined, @Viewer() viewer: Customer | null) {
    return this.catalog.detail(slug, viewer, asLocale(locale));
  }

  /** Current names, MOQ and visible prices for the basket; items no longer sold are left out. */
  @Post('basket')
  @HttpCode(200)
  async basket(@Body(zod(BasketBody)) body: z.output<typeof BasketBody>, @Query('locale') rawLocale: string | undefined, @Viewer() viewer: Customer | null) {
    const locale = asLocale(rawLocale);
    if (!body.items.length) return [];
    const ids = await this.catalog
      .visible(viewer)
      .select(['products.id', 'products.slug'])
      .where('products.slug', 'in', body.items.map((i) => i.slug))
      .execute();
    const summaries = new Map((await this.catalog.summaries(ids.map((i) => i.id), viewer, locale)).map((s) => [s.slug, s]));
    const variants = ids.length
      ? await this.db.selectFrom('product_variants').select(['id', 'product_id', 'name', 'sku']).where('product_id', 'in', ids.map((i) => i.id)).execute()
      : [];
    const prices = await this.pricing.resolve(
      body.items.flatMap((i) => (summaries.has(i.slug) ? [{ productId: summaries.get(i.slug)!.id, variantId: i.variantId }] : [])),
      tierOf(viewer),
    );
    return body.items.flatMap((i) => {
      const p = summaries.get(i.slug);
      if (!p) return [];
      const own = variants.filter((v) => v.product_id === p.id);
      const variant = own.find((v) => v.id === i.variantId);
      if (own.length ? !variant : i.variantId) return [];
      return [{
        slug: p.slug, variantId: variant?.id ?? null, variantName: variant?.name ?? null, qty: i.qty,
        name: p.name, sku: variant?.sku ?? p.sku, moq: p.moq, unit: p.unit, image: p.image, currency: p.currency,
        price: p.priceBreaks ? priceAt(prices.get(priceKey({ productId: p.id, variantId: i.variantId })) ?? [], i.qty) : null,
      }];
    });
  }

  /** Public URLs for sitemap.xml. */
  @Get('sitemap')
  async sitemap() {
    const [site, products, categories, pages, posts] = await Promise.all([
      this.settings.site(),
      this.catalog.visible(null).select(['products.slug', 'products.updated_at']).execute(),
      this.db.selectFrom('categories').select('slug').execute(),
      this.db.selectFrom('pages').select(['slug', 'updated_at']).where('status', '=', 'published').execute(),
      this.db.selectFrom('posts').select(['slug', 'updated_at']).where('status', '=', 'published').where('published_at', '<=', new Date()).execute(),
    ]);
    return {
      locales: site.locales,
      entries: [
        { path: '' },
        { path: '/products' },
        ...(posts.length ? [{ path: '/blog' }] : []),
        ...(site.certificates.length ? [{ path: '/certificates' }] : []),
        ...categories.map((c) => ({ path: `/products?category=${encodeURIComponent(c.slug)}` })),
        ...products.map((p) => ({ path: `/products/${p.slug}`, updatedAt: p.updated_at })),
        ...pages.map((p) => ({ path: `/pages/${p.slug}`, updatedAt: p.updated_at })),
        ...posts.map((p) => ({ path: `/blog/${p.slug}`, updatedAt: p.updated_at })),
      ],
    };
  }
}
