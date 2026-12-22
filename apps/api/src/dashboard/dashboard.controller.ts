import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import { addMoney, compareMoney, fromUnits, subMoney, toUnits, type Dashboard, type Money } from '@quotehound/shared';
import { AdminGuard } from '../auth/sessions';
import { zod } from '../common/http';
import { addDays, today } from '../common/util';
import { DB, type Db } from '../db/database';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';

const Period = z.object({ days: z.enum(['30', '90', '365']).default('30').transform(Number) });

/**
 * Follows the inquiries received in the period to their present state, so the
 * steps of the funnel describe the same quotations. Amounts are never added
 * across currencies.
 */
@Controller('api/admin/dashboard')
@UseGuards(AdminGuard)
export class DashboardController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly quotes: QuotesService) {}

  @Get()
  async get(@Query(zod(Period)) { days }: z.output<typeof Period>): Promise<Dashboard> {
    await this.quotes.expireDue();
    const { timezone } = await this.settings.site();
    const to = today(timezone);
    const from = addDays(to, 1 - days);
    const before = addDays(from, -days);
    const rows = (
      await this.db
        .selectFrom('quote_requests')
        .select(['kind', 'status', 'revision', 'currency', 'total_amount', 'guest_email', 'guest_company', 'customer_id', 'created_at'])
        // A copy counts once it was sent; until then it is the merchant's own preparation.
        .where((eb) => eb.or([eb('copied_from_id', 'is', null), eb('revision', '>', 0)]))
        // A day of margin on the UTC column; the merchant's calendar decides below.
        .where('created_at', '>=', new Date(`${addDays(before, -1)}T00:00:00Z`))
        .orderBy('id')
        .execute()
    ).map((r) => ({ ...r, day: today(timezone, r.created_at) }));
    const bulk = rows.filter((r) => r.kind === 'bulk' && r.day >= from);
    const funnel = (list: typeof rows) => ({
      inquiries: list.length,
      quoted: list.filter((r) => r.revision > 0).length,
      accepted: list.filter((r) => r.status === 'accepted').length,
    });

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
      const { inquiries, accepted } = funnel(bulk.filter((r) => r.day >= start && r.day < end));
      return { from: start, to: starts[i + 1] ? addDays(starts[i + 1]!, -1) : to, inquiries, accepted };
    });

    const buyers = new Map<string, Dashboard['customers'][number]>();
    for (const r of bulk) {
      const email = r.guest_email ?? '';
      const b = buyers.get(email) ?? { email, company: null, customerId: null, inquiries: 0, accepted: 0, amounts: [] };
      b.company = r.guest_company ?? b.company;
      b.customerId = r.customer_id ?? b.customerId;
      b.inquiries++;
      if (r.status === 'accepted') {
        b.accepted++;
        const sum = b.amounts.find((a) => a.currency === r.currency);
        if (sum) sum.amount = addMoney(sum.amount, r.total_amount ?? '0');
        else b.amounts.push({ currency: r.currency, amount: r.total_amount ?? '0.0000' });
      }
      buyers.set(email, b);
    }

    return {
      from, to,
      current: funnel(bulk),
      previous: funnel(rows.filter((r) => r.kind === 'bulk' && r.day >= before && r.day < from)),
      samples: rows.filter((r) => r.kind === 'sample' && r.day >= from).length,
      trend,
      money: await this.collection(from, timezone, to),
      customers: [...buyers.values()].sort((a, b) => b.accepted - a.accepted || b.inquiries - a.inquiries || a.email.localeCompare(b.email)).slice(0, 10),
    };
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
