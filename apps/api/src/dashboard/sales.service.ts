import { Inject, Injectable } from '@nestjs/common';
import { sql, type RawBuilder } from 'kysely';
import { addMoney, compareMoney, LOST_REASONS, type CustomerSales, type CustomerSort, type Funnel, type LostReasons, type Money } from '@quotehound/shared';
import { today } from '../common/util';
import { DB, type Db } from '../db/database';
import { SettingsService } from '../settings/settings.service';

const DAY = 86_400_000;

/** How far one bulk inquiry got, and how many days each step took. Steps not taken, or of unknown length, are null. */
export interface SalesFact {
  /** Day of the inquiry by the merchant's calendar. */
  day: string;
  /** Address of the account if there is one: it stays the same customer when an inquiry names a colleague. */
  email: string;
  company: string | null;
  status: string;
  quoted: boolean;
  accepted: boolean;
  deposit: boolean;
  paid: boolean;
  days: Record<Step, number | null>;
  /** From the order to the last payment. */
  daysToPay: number | null;
  lostReason: string | null;
  currency: string;
  total: Money;
}
type Step = keyof Funnel['days'];

const average = (list: Array<number | null>): number | null => {
  const known = list.filter((n): n is number => n !== null);
  return known.length ? Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 10) / 10 : null;
};
const between = (from: Date | null | undefined, to: Date | null | undefined) => (from && to ? Math.max(0, (to.getTime() - from.getTime()) / DAY) : null);
/** Payments carry a date without a time. A deposit that came before the order was entered took no time. */
const daysBetween = (from: string | null, to: string | null) => (from && to ? Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY) : null);

/** Follows inquiries to their present state: the funnel, the ranking of customers and lost quotations all count the same ones. */
@Injectable()
export class SalesService {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService) {}

  /** `where` picks the quotations, alias `q`. Samples and copies that were never sent do not count. */
  async facts(where: RawBuilder<boolean>): Promise<SalesFact[]> {
    const { timezone } = await this.settings.site();
    const scope = sql<boolean>`(${where} AND q.kind = 'bulk' AND (q.copied_from_id IS NULL OR q.revision > 0))`;
    const [rows, events, terms] = await Promise.all([
      this.db
        .selectFrom('quote_requests as q').leftJoin('customers as c', 'c.id', 'q.customer_id')
        .select(['q.id', 'q.status', 'q.revision', 'q.currency', 'q.total_amount', 'q.guest_email', 'q.guest_company', 'q.lost_reason', 'q.created_at', 'c.email as account'])
        .where(scope).orderBy('q.id').execute(),
      this.db
        .selectFrom('quote_events as e').innerJoin('quote_requests as q', 'q.id', 'e.quote_request_id')
        .select((eb) => ['e.quote_request_id as id', 'e.type', eb.fn.min('e.created_at').as('first'), eb.fn.max('e.created_at').as('last')])
        .where('e.type', 'in', ['quoted', 'accepted']).where(scope).groupBy(['e.quote_request_id', 'e.type']).execute(),
      this.db
        .selectFrom('payment_terms as t').innerJoin('invoices as i', 'i.id', 't.invoice_id').innerJoin('quote_requests as q', 'q.id', 'i.quote_request_id').leftJoin('payments as p', 'p.payment_term_id', 't.id')
        .select((eb) => ['q.id', 't.status', eb.fn.max('p.paid_at').as('paidOn')])
        .where('i.type', '=', 'proforma').where('i.status', '=', 'issued').where('q.status', '=', 'accepted').where(scope)
        .groupBy(['q.id', 't.id', 't.status', 't.sort_order']).orderBy('t.sort_order').orderBy('t.id').execute(),
    ]);
    const eventOf = new Map(events.map((e) => [`${e.id}:${e.type}`, e]));
    const termsOf = new Map<number, typeof terms>();
    for (const t of terms) termsOf.set(t.id, [...(termsOf.get(t.id) ?? []), t]);

    return rows.map((q) => {
      const quotedAt = eventOf.get(`${q.id}:quoted`)?.first as Date | undefined;
      const acceptedAt = eventOf.get(`${q.id}:accepted`)?.last as Date | undefined;
      const quoted = q.revision > 0;
      const accepted = q.status === 'accepted';
      const plan = termsOf.get(q.id) ?? [];
      const deposit = plan[0]?.status === 'paid';
      const paid = deposit && plan.every((t) => t.status === 'paid');
      const depositOn = deposit ? plan[0]!.paidOn : null;
      const paidOn = paid ? plan.map((t) => t.paidOn ?? '').sort().at(-1)! : null;
      const orderedOn = accepted && acceptedAt ? today(timezone, acceptedAt) : null;
      return {
        day: today(timezone, q.created_at), email: q.account ?? q.guest_email ?? '', company: q.guest_company, status: q.status, quoted, accepted, deposit, paid,
        days: {
          quoted: quoted ? between(q.created_at, quotedAt) : null,
          accepted: accepted ? between(quotedAt, acceptedAt) : null,
          deposit: daysBetween(orderedOn, depositOn),
          // With a single payment there is no second step to wait for.
          paid: plan.length > 1 ? daysBetween(depositOn, paidOn) : null,
        },
        daysToPay: daysBetween(orderedOn, paidOn),
        lostReason: q.lost_reason, currency: q.currency, total: q.total_amount ?? '0.0000',
      };
    });
  }

  funnel(facts: SalesFact[]): Funnel {
    const count = (step: 'quoted' | 'accepted' | 'deposit' | 'paid') => facts.filter((x) => x[step]).length;
    const days = (step: Step) => average(facts.map((x) => x.days[step]));
    return {
      inquiries: facts.length, quoted: count('quoted'), accepted: count('accepted'), deposit: count('deposit'), paid: count('paid'),
      days: { quoted: days('quoted'), accepted: days('accepted'), deposit: days('deposit'), paid: days('paid') },
    };
  }

  daysToPay(facts: SalesFact[]): number | null {
    return average(facts.map((x) => x.daysToPay));
  }

  /** Quotations that were sent and came to nothing. Inquiries we chose not to quote are not among them. */
  lost(facts: SalesFact[]): LostReasons {
    const list = facts.filter((x) => x.quoted && (x.status === 'declined' || x.status === 'expired'));
    return {
      total: list.length,
      unmarked: list.filter((x) => !x.lostReason).length,
      reasons: LOST_REASONS.map((reason) => ({ reason, count: list.filter((x) => x.lostReason === reason).length })).filter((x) => x.count).sort((a, b) => b.count - a.count),
    };
  }

  /** Amounts of different currencies are never added up, so ranking by amount looks at one of them. */
  customers(facts: SalesFact[], sort: CustomerSort, currency: string): CustomerSales[] {
    const by = new Map<string, SalesFact[]>();
    for (const x of facts) by.set(x.email.toLowerCase(), [...(by.get(x.email.toLowerCase()) ?? []), x]);
    const list = [...by.values()].map((own): CustomerSales => {
      const amounts: CustomerSales['amounts'] = [];
      for (const x of own.filter((o) => o.accepted)) {
        const sum = amounts.find((a) => a.currency === x.currency);
        if (sum) sum.amount = addMoney(sum.amount, x.total);
        else amounts.push({ currency: x.currency, amount: x.total });
      }
      const count = (step: 'quoted' | 'accepted') => own.filter((x) => x[step]).length;
      return { email: own[0]!.email, company: own.filter((x) => x.company).at(-1)?.company ?? null, inquiries: own.length, quoted: count('quoted'), accepted: count('accepted'), amounts, daysToPay: this.daysToPay(own) };
    });
    const amount = (c: CustomerSales) => c.amounts.find((a) => a.currency === currency)?.amount ?? '0';
    const rate = (c: CustomerSales) => (c.quoted ? c.accepted / c.quoted : -1);
    const order: Record<CustomerSort, (a: CustomerSales, b: CustomerSales) => number> = {
      amount: (a, b) => compareMoney(amount(b), amount(a)),
      inquiries: (a, b) => b.inquiries - a.inquiries,
      // 5 of 5 says more than 1 of 1.
      rate: (a, b) => rate(b) - rate(a) || b.quoted - a.quoted,
      speed: (a, b) => (a.daysToPay ?? Infinity) - (b.daysToPay ?? Infinity) || 0,
    };
    return list.sort((a, b) => order[sort](a, b) || b.accepted - a.accepted || b.inquiries - a.inquiries || a.email.localeCompare(b.email));
  }
}
