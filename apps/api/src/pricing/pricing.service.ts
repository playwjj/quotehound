import { Inject, Injectable } from '@nestjs/common';
import { STANDARD_TIER, applyDiscountPct, type Money, type PriceBreak } from '@quotehound/shared';
import { DB, type Db } from '../db/database';
import { SettingsService } from '../settings/settings.service';

export interface PriceRef {
  productId: number;
  variantId?: number | null;
}
export const priceKey = (r: PriceRef): string => `${r.productId}:${r.variantId ?? 0}`;

/** Break that applies to a quantity: the largest minimum it reaches. */
export function priceAt(breaks: PriceBreak[], qty: number): PriceBreak | null {
  let best: PriceBreak | null = null;
  for (const b of breaks) if (b.minQty <= qty && (!best || b.minQty > best.minQty)) best = b;
  return best;
}

/**
 * Price lookup order: the customer's tier list, then the standard list, then
 * the product's base price. Within a list, variant rows beat product rows,
 * and both beat the list-wide discount. Percentages apply to the base price,
 * which exists only in the site's default currency.
 */
@Injectable()
export class PricingService {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService) {}

  async resolve(refs: PriceRef[], tier: string, currency?: string): Promise<Map<string, PriceBreak[]>> {
    const out = new Map<string, PriceBreak[]>();
    if (!refs.length) return out;
    const site = await this.settings.site();
    const cur = currency ?? site.currency;
    const productIds = [...new Set(refs.map((r) => r.productId))];
    const variantIds = [...new Set(refs.map((r) => r.variantId).filter((v): v is number => !!v))];
    const tiers = [...new Set([tier, STANDARD_TIER])];

    const [products, variants, lists] = await Promise.all([
      this.db.selectFrom('products').select(['id', 'base_price']).where('id', 'in', productIds).execute(),
      variantIds.length
        ? this.db.selectFrom('product_variants').select(['id', 'base_price']).where('id', 'in', variantIds).execute()
        : [],
      this.db.selectFrom('price_lists').selectAll().where('tier', 'in', tiers).where('currency', '=', cur).execute(),
    ]);
    lists.sort((a, b) => tiers.indexOf(a.tier) - tiers.indexOf(b.tier));
    const rows = lists.length
      ? await this.db
          .selectFrom('price_tiers')
          .selectAll()
          .where('price_list_id', 'in', lists.map((l) => l.id))
          .where('product_id', 'in', productIds)
          .execute()
      : [];
    const rowsBy = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = `${r.price_list_id}/${priceKey({ productId: r.product_id, variantId: r.variant_id })}`;
      rowsBy.set(k, [...(rowsBy.get(k) ?? []), r]);
    }
    const productBase = new Map(products.map((p) => [p.id, p.base_price]));
    const variantBase = new Map(variants.map((v) => [v.id, v.base_price]));

    for (const ref of refs) {
      const base: Money | null =
        cur === site.currency ? ((ref.variantId && variantBase.get(ref.variantId)) || productBase.get(ref.productId) || null) : null;
      const baseBreak: PriceBreak | null = base ? { minQty: 1, unitPrice: base, taxInclusive: site.pricesTaxInclusive } : null;
      let breaks: PriceBreak[] = [];
      for (const list of lists) {
        const taxInclusive = !!list.tax_inclusive;
        const own =
          (ref.variantId ? rowsBy.get(`${list.id}/${priceKey(ref)}`) : undefined) ??
          rowsBy.get(`${list.id}/${priceKey({ productId: ref.productId })}`) ??
          [];
        breaks = own.flatMap((r) => {
          if (r.unit_price !== null) return [{ minQty: r.min_qty, unitPrice: r.unit_price, taxInclusive }];
          // A percentage keeps the tax basis of the price it is taken from.
          if (r.discount_pct !== null && baseBreak) {
            return [{ ...baseBreak, minQty: r.min_qty, unitPrice: applyDiscountPct(baseBreak.unitPrice, r.discount_pct) }];
          }
          return [];
        });
        if (!breaks.length && list.discount_pct !== null && baseBreak) {
          breaks = [{ ...baseBreak, unitPrice: applyDiscountPct(baseBreak.unitPrice, list.discount_pct) }];
        }
        if (breaks.length) break;
      }
      breaks.sort((a, b) => a.minQty - b.minQty);
      if (baseBreak && (breaks[0]?.minQty ?? Infinity) > 1) breaks.unshift(baseBreak);
      out.set(priceKey(ref), breaks);
    }
    return out;
  }
}
