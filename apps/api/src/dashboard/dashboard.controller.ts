import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import { addMoney, compareMoney, CUSTOMER_SORTS, fromUnits, subMoney, toUnits, type CustomerRanking, type Dashboard, type Money } from '@quotehound/shared';
import { AdminGuard } from '../auth/sessions';
import { f, zod } from '../common/http';
import { addDays, today } from '../common/util';
import { DB, type Db } from '../db/database';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';
import { SalesService } from './sales.service';

const days = z.enum(['30', '90', '365']).default('30').transform(Number);
const Period = z.object({ days });
const RankingQuery = f.page.extend({ days, sort: z.enum(CUSTOMER_SORTS).default('amount'), currency: z.preprocess((v) => v || undefined, f.currency.optional()) });

/**
 * Follows the inquiries received in the period to their present state, so the
 * steps of the funnel describe the same quotations. Amounts are never added
 * across currencies.
 */
@Controller('api/admin/dashboard')
@UseGuards(AdminGuard)
export class DashboardController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly quotes: QuotesService, private readonly sales: SalesService) {}

  @Get()
  async get(@Query(zod(Period)) { days }: z.output<typeof Period>): Promise<Dashboard> {
    await this.quotes.expireDue();
    const { timezone } = await this.settings.site();
    const to = today(timezone);
    const from = addDays(to, 1 - days);
    const before = addDays(from, -days);
    // A day of margin on the UTC column; the merchant's calendar decides below.
    const since = new Date(`${addDays(before, -1)}T00:00:00Z`);
    const [all, sampleRows] = await Promise.all([
      this.sales.facts(sql<boolean>`q.created_at >= ${since}`),
      this.db.selectFrom('quote_requests').select('created_at').where('kind', '=', 'sample').where('created_at', '>=', since)
        // A copy counts once it was sent; until then it is the merchant's own preparation.
        .where((eb) => eb.or([eb('copied_from_id', 'is', null), eb('revision', '>', 0)])).execute(),
    ]);
    const bulk = all.filter((r) => r.day >= from);

    // Buckets: days, weeks or months, whichever stays readable.
    const step = days === 30 ? 1 : days === 90 ? 7 : 0;
    const starts: string[] = [];
    if (step) for (let d = from; d <= to; d = addDays(d, step)) starts.push(d);
    else {
      starts.push(from);
      for (let d = from; d <= to; d = addDays(d, 1)) if (d.endsWith('-01') && d !== from) starts.push(d);
    }
    const trend = starts.map((start, i) => {
      const end = starts[i + 1] ?? '9999';
      const list = bulk.filter((r) => r.day >= start && r.day < end);
      return { from: start, to: starts[i + 1] ? addDays(starts[i + 1]!, -1) : to, inquiries: list.length, accepted: list.filter((r) => r.accepted).length };
    });

    return {
      from, to,
      current: this.sales.funnel(bulk),
      previous: this.sales.funnel(all.filter((r) => r.day >= before && r.day < from)),
      samples: sampleRows.filter((r) => today(timezone, r.created_at) >= from).length,
      trend,
      money: await this.collection(from, timezone, to),
      lost: this.sales.lost(bulk),
    };
  }

  @Get('customers')
  async customers(@Query(zod(RankingQuery)) q: z.output<typeof RankingQuery>): Promise<CustomerRanking> {
    await this.quotes.expireDue();
    const site = await this.settings.site();
    const from = addDays(today(site.timezone), 1 - q.days);
    const facts = (await this.sales.facts(sql<boolean>`q.created_at >= ${new Date(`${addDays(from, -1)}T00:00:00Z`)}`)).filter((r) => r.day >= from);
    const currencies = [...new Set(facts.filter((x) => x.accepted).map((x) => x.currency))].sort();
    // The shop's own currency, unless there are only orders in others.
    const usual = currencies.includes(site.currency) ? site.currency : currencies[0] ?? site.currency;
    const currency = q.currency && currencies.includes(q.currency) ? q.currency : usual;
    const all = this.sales.customers(facts, q.sort, currency);
    return { data: all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), page: q.page, pageSize: q.pageSize, total: all.length, currency, currencies };
  }

  /** Proformas issued in the period, and how much of them is paid. */
  private async collection(from: string, timezone: string, now: string): Promise<Dashboard['money']> {
    const terms = await this.db
      .selectFrom('payment_terms as t')
      .innerJoin('invoices as i', 'i.id', 't.invoice_id')
      .leftJoin('payments as p', 'p.payment_term_id', 't.id')
      .select(['t.id', 't.amount', 't.due_date', 'i.currency', 'i.issued_at'])
      .select(sql<string>`COALESCE(SUM(p.applied_amount), 0)`.as('paid'))
      .where('i.type', '=', 'proforma')
      .where('i.status', '=', 'issued')
      .where('i.issued_at', '>=', new Date(`${addDays(from, -1)}T00:00:00Z`))
      .groupBy(['t.id', 't.amount', 't.due_date', 'i.currency', 'i.issued_at'])
      .execute();
    const by = new Map<string, { currency: string; invoiced: Money; paid: Money; overdue: Money }>();
    for (const t of terms) {
      if (today(timezone, t.issued_at) < from) continue;
      const m = by.get(t.currency) ?? { currency: t.currency, invoiced: '0.0000', paid: '0.0000', overdue: '0.0000' };
      const paid = fromUnits(toUnits(t.paid));
      m.invoiced = addMoney(m.invoiced, t.amount);
      m.paid = addMoney(m.paid, paid);
      if (t.due_date && t.due_date < now && compareMoney(paid, t.amount) < 0) m.overdue = addMoney(m.overdue, subMoney(t.amount, paid));
      by.set(t.currency, m);
    }
    return [...by.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  }
}
