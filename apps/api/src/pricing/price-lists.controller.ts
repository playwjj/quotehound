import { BadRequestException, Body, Controller, Delete, Get, Inject, NotFoundException, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { PriceBreak } from '@quotehound/shared';
import { priceAt, PricingService, priceKey } from './pricing.service';
import { AdminGuard } from '../auth/sessions';
import { diff, noteChanges } from '../auth/audit';
import { ReadOnly } from '../auth/roles';
import { f, zod } from '../common/http';
import { DB, type Db } from '../db/database';
import { SettingsService } from '../settings/settings.service';

const ListBody = z.object({
  name: f.text(128),
  tier: f.text(64),
  currency: f.currency,
  taxInclusive: z.boolean().default(false),
  discountPct: f.optionalPercent,
});
/** All price rows of one product (or one variant of it) in one list. */
const EntriesBody = z.object({
  productId: f.id,
  variantId: f.id.nullish().transform((v) => v ?? null),
  tiers: z
    .array(z.object({ minQty: z.number().int().min(1), unitPrice: f.optionalMoney, discountPct: f.optionalPercent }))
    .max(20)
    .refine((t) => t.every((x) => (x.unitPrice === null) !== (x.discountPct === null)), 'each row needs either a price or a discount')
    .refine((t) => new Set(t.map((x) => x.minQty)).size === t.length, 'minimum quantities must be different'),
});
const SuggestBody = z.object({
  tier: f.text(64),
  currency: f.currency,
  /** Sample prices instead of the price list. */
  sample: z.boolean().default(false),
  lines: z.array(z.object({ productId: f.id, variantId: f.id.nullish(), qty: z.number().int().min(1) })).max(200),
});

@Controller('api/admin')
@UseGuards(AdminGuard)
export class PriceListsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
  ) {}

  @Get('price-lists')
  async list() {
    const rows = await this.db
      .selectFrom('price_lists')
      .selectAll()
      .select((eb) => eb.selectFrom('price_tiers').select(eb.fn.countAll<number>().as('n')).whereRef('price_tiers.price_list_id', '=', 'price_lists.id').as('n'))
      .orderBy('tier')
      .orderBy('currency')
      .execute();
    return rows.map((r) => ({
      id: r.id, name: r.name, tier: r.tier, currency: r.currency, taxInclusive: !!r.tax_inclusive, discountPct: r.discount_pct, rowCount: Number(r.n),
    }));
  }

  private async values(body: z.output<typeof ListBody>) {
    if (body.discountPct !== null) await this.assertPercentAllowed(body.currency);
    return { name: body.name, tier: body.tier, currency: body.currency, tax_inclusive: body.taxInclusive ? 1 : 0, discount_pct: body.discountPct };
  }

  private async assertPercentAllowed(currency: string): Promise<void> {
    const site = await this.settings.site();
    if (currency !== site.currency) {
      throw new BadRequestException(`Discounts are taken from the base price, which is in ${site.currency}; enter fixed prices for ${currency}`);
    }
  }

  @Post('price-lists')
  async create(@Body(zod(ListBody)) body: z.output<typeof ListBody>) {
    const r = await this.db.insertInto('price_lists').values(await this.values(body)).executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Put('price-lists/:id')
  async update(@Param('id', ParseIntPipe) id: number, @Body(zod(ListBody)) body: z.output<typeof ListBody>) {
    const values = await this.values(body);
    noteChanges(diff(await this.find(id), values));
    await this.db.updateTable('price_lists').set(values).where('id', '=', id).execute();
    return { ok: true };
  }

  @Delete('price-lists/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.db.deleteFrom('price_lists').where('id', '=', id).execute();
    return { ok: true };
  }

  private async find(id: number) {
    const row = await this.db.selectFrom('price_lists').selectAll().where('id', '=', id).executeTakeFirst();
    if (!row) throw new NotFoundException('Price list not found');
    return row;
  }

  @Get('price-lists/:id/entries')
  async entries(@Param('id', ParseIntPipe) id: number) {
    await this.find(id);
    const rows = await this.db
      .selectFrom('price_tiers as t')
      .innerJoin('products as p', 'p.id', 't.product_id')
      .leftJoin('product_variants as v', 'v.id', 't.variant_id')
      .select(['t.product_id', 't.variant_id', 't.min_qty', 't.unit_price', 't.discount_pct', 'p.name', 'p.sku', 'p.base_price', 'v.name as variant_name'])
      .where('t.price_list_id', '=', id)
      .orderBy('p.name')
      .orderBy('t.variant_id')
      .orderBy('t.min_qty')
      .execute();
    const groups = new Map<string, {
      productId: number; variantId: number | null; name: string; variantName: string | null; sku: string | null; basePrice: string | null;
      tiers: Array<{ minQty: number; unitPrice: string | null; discountPct: string | null }>;
    }>();
    for (const r of rows) {
      const k = priceKey({ productId: r.product_id, variantId: r.variant_id });
      const g = groups.get(k) ?? {
        productId: r.product_id, variantId: r.variant_id, name: r.name, variantName: r.variant_name, sku: r.sku, basePrice: r.base_price, tiers: [],
      };
      g.tiers.push({ minQty: r.min_qty, unitPrice: r.unit_price, discountPct: r.discount_pct });
      groups.set(k, g);
    }
    return [...groups.values()];
  }

  /** Replaces the rows of one product/variant; an empty list removes them. */
  @Put('price-lists/:id/entries')
  async setEntries(@Param('id', ParseIntPipe) id: number, @Body(zod(EntriesBody)) body: z.output<typeof EntriesBody>) {
    const list = await this.find(id);
    if (body.tiers.some((t) => t.discountPct !== null)) await this.assertPercentAllowed(list.currency);
    if (body.variantId) {
      const v = await this.db.selectFrom('product_variants').select('id').where('id', '=', body.variantId).where('product_id', '=', body.productId).executeTakeFirst();
      if (!v) throw new BadRequestException('The variant does not belong to this product');
    }
    const own = await this.db
      .selectFrom('price_tiers as t').innerJoin('products as p', 'p.id', 't.product_id').select(['p.name', 't.min_qty', 't.unit_price', 't.discount_pct'])
      .where('t.price_list_id', '=', id).where('t.product_id', '=', body.productId).where('t.variant_id', body.variantId ? '=' : 'is', body.variantId)
      .orderBy('t.min_qty').execute();
    const label = (minQty: number, price: string | null, pct: string | null) => `≥${minQty}: ${price !== null ? Number(price) : `-${Number(pct)}%`}`;
    noteChanges(diff(
      { tiers: own.map((r) => label(r.min_qty, r.unit_price, r.discount_pct)).join(', ') },
      { tiers: [...body.tiers].sort((x, y) => x.minQty - y.minQty).map((r) => label(r.minQty, r.unitPrice, r.discountPct)).join(', ') },
      own[0]?.name ?? (await this.db.selectFrom('products').select('name').where('id', '=', body.productId).executeTakeFirst())?.name,
    ));
    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('price_tiers')
        .where('price_list_id', '=', id)
        .where('product_id', '=', body.productId)
        .where('variant_id', body.variantId ? '=' : 'is', body.variantId)
        .execute();
      if (body.tiers.length) {
        await trx
          .insertInto('price_tiers')
          .values(body.tiers.map((t) => ({
            price_list_id: id, product_id: body.productId, variant_id: body.variantId, min_qty: t.minQty, unit_price: t.unitPrice, discount_pct: t.discountPct,
          })))
          .execute();
      }
    });
    return { ok: true };
  }

  /** Price-list prices for quotation lines, to prefill the editor. */
  @Post('prices/suggest')
  @ReadOnly()
  async suggest(@Body(zod(SuggestBody)) body: z.output<typeof SuggestBody>): Promise<Array<PriceBreak | null>> {
    if (body.sample) {
      const site = await this.settings.site();
      const rows = body.lines.length && body.currency === site.currency
        ? await this.db.selectFrom('products').select(['id', 'sample_price']).where('id', 'in', body.lines.map((l) => l.productId)).execute()
        : [];
      return body.lines.map((l) => {
        const price = rows.find((r) => r.id === l.productId)?.sample_price;
        return price ? { minQty: 1, unitPrice: price, taxInclusive: site.pricesTaxInclusive } : null;
      });
    }
    const prices = await this.pricing.resolve(body.lines, body.tier, body.currency);
    return body.lines.map((l) => priceAt(prices.get(priceKey(l)) ?? [], l.qty));
  }
}
