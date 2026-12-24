import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import type { CustomerOverview, GuestSummary, Page, TimelineEntry, TimelineFilter } from '@quotehound/shared';
import { currentAdmin, noteChanges } from '../auth/audit';
import { escapeLike, parseJson } from '../common/util';
import { SalesService } from '../dashboard/sales.service';
import { DB, type Db } from '../db/database';
import { QuotesService } from '../quotes/quotes.service';
import { addActivity } from './activities';

interface Ref { source: TimelineEntry['source']; id: number }

/** What happened with one customer, registered or not. The email address identifies them. */
@Injectable()
export class CustomerHistoryService {
  constructor(@Inject(DB) private readonly db: Db, private readonly quotes: QuotesService, private readonly sales: SalesService) {}

  /** Quotations of the account, and those sent with the address without signing in. Alias `q`. */
  private async scope(email: string) {
    const account = await this.db.selectFrom('customers').select('id').where('email', '=', email).executeTakeFirst();
    return { account, own: account ? sql<boolean>`(q.guest_email = ${email} OR q.customer_id = ${account.id})` : sql<boolean>`q.guest_email = ${email}` };
  }

  /** Without the account's own fields; null when nobody uses this address. */
  async overview(email: string): Promise<Omit<CustomerOverview, 'account'> | null> {
    await this.quotes.expireDue();
    const { account, own } = await this.scope(email);
    const rows = await this.db
      .selectFrom('quote_requests as q')
      .select(['q.id', 'q.number', 'q.status', 'q.customer_id', 'q.guest_name', 'q.guest_company', 'q.guest_country', 'q.guest_phone', 'q.last_viewed_at', 'q.created_at'])
      .where(own)
      // A copy is the merchant's own preparation until it is sent.
      .where((eb) => eb.or([eb('q.copied_from_id', 'is', null), eb('q.revision', '>', 0)]))
      .orderBy('q.id', 'desc')
      .execute();
    if (!account && !rows.length) return null;
    const facts = await this.sales.facts(own);
    const latest = <K extends 'guest_name' | 'guest_company' | 'guest_country' | 'guest_phone'>(k: K) => rows.find((r) => r[k])?.[k] ?? null;
    const viewed = rows.filter((r) => r.last_viewed_at).sort((a, b) => b.last_viewed_at!.getTime() - a.last_viewed_at!.getTime())[0];
    return {
      email,
      contactName: latest('guest_name'), companyName: latest('guest_company'), country: latest('guest_country'), phone: latest('guest_phone'),
      inquiries: rows.length,
      open: rows.filter((r) => r.status === 'pending' || r.status === 'quoted').length,
      accepted: rows.filter((r) => r.status === 'accepted').length,
      unlinked: rows.filter((r) => !r.customer_id).length,
      lastInquiryAt: rows[0]?.created_at.toISOString() ?? null,
      lastView: viewed ? { quoteId: viewed.id, number: viewed.number, at: viewed.last_viewed_at!.toISOString() } : null,
      funnel: this.sales.funnel(facts), lost: this.sales.lost(facts), daysToPay: this.sales.daysToPay(facts),
    };
  }

  async timeline(email: string, filter: TimelineFilter | undefined, page: number, pageSize: number): Promise<Page<TimelineEntry>> {
    const { own } = await this.scope(email);
    const all = {
      // Saving a draft is no contact with the customer; the quotation itself lists it.
      quote: sql`SELECT 'quote' AS source, e.id, e.created_at AS at FROM quote_events e JOIN quote_requests q ON q.id = e.quote_request_id WHERE ${own} AND e.type <> 'draft_saved'`,
      activity: sql`SELECT 'activity' AS source, a.id, a.created_at AS at FROM customer_activities a WHERE a.email = ${email}`,
      note: sql`SELECT 'activity' AS source, a.id, a.created_at AS at FROM customer_activities a WHERE a.email = ${email} AND a.type = 'note'`,
      outbox: sql`SELECT 'mail' AS source, m.id, m.created_at AS at FROM emails m JOIN quote_requests q ON q.id = m.quote_request_id WHERE ${own}`,
      // Mails that belong to a quotation are among its events.
      inbox: sql`SELECT 'inbound' AS source, i.id, i.received_at AS at FROM inbound_emails i WHERE i.from_email = ${email} AND i.status = 'new'`,
      received: sql`SELECT 'quote' AS source, e.id, e.created_at AS at FROM quote_events e JOIN quote_requests q ON q.id = e.quote_request_id WHERE ${own} AND e.type = 'email_received'`,
    };
    const parts = filter === 'quotes' ? [all.quote] : filter === 'mail' ? [all.outbox, all.inbox, all.received] : filter === 'notes' ? [all.note] : [all.quote, all.activity, all.outbox, all.inbox];
    const union = sql.join(parts, sql` UNION ALL `);
    // Latest first; a mail follows the event it was sent for, often within the same second.
    const [{ rows: refs }, { rows: count }] = await Promise.all([
      sql<Ref>`SELECT source, id FROM (${union}) t ORDER BY at DESC, source = 'mail' DESC, source, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`.execute(this.db),
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM (${union}) t`.execute(this.db),
    ]);
    const entries = await this.load(refs);
    return { data: refs.flatMap((r) => entries.get(`${r.source}:${r.id}`) ?? []), page, pageSize, total: Number(count[0]!.n) };
  }

  private async load(refs: Ref[]): Promise<Map<string, TimelineEntry>> {
    const ids = (source: Ref['source']) => [0, ...refs.filter((r) => r.source === source).map((r) => r.id)];
    const [events, activities, mails, inbound] = await Promise.all([
      this.db
        .selectFrom('quote_events as e').innerJoin('quote_requests as q', 'q.id', 'e.quote_request_id')
        .select(['e.id', 'e.actor', 'e.admin_name', 'e.type', 'e.data', 'e.created_at', 'q.id as quoteId', 'q.number']).where('e.id', 'in', ids('quote')).execute(),
      this.db.selectFrom('customer_activities').selectAll().where('id', 'in', ids('activity')).execute(),
      // Never the text: it holds the buyer's private link.
      this.db
        .selectFrom('emails as m').innerJoin('quote_requests as q', 'q.id', 'm.quote_request_id')
        .select(['m.id', 'm.subject', 'm.status', 'm.created_at', 'q.id as quoteId', 'q.number']).where('m.id', 'in', ids('mail')).execute(),
      this.db.selectFrom('inbound_emails').select(['id', 'subject', 'received_at']).where('id', 'in', ids('inbound')).execute(),
    ]);
    const me = currentAdmin();
    const none = { admin: null, note: null, data: null, quote: null, deletable: false };
    const list: TimelineEntry[] = [
      ...events.map((e): TimelineEntry => ({
        ...none, source: 'quote', id: e.id, actor: e.actor, admin: e.admin_name, type: e.type, data: parseJson<Record<string, unknown> | null>(e.data, null),
        quote: { id: e.quoteId, number: e.number }, at: e.created_at.toISOString(),
      })),
      ...activities.map((a): TimelineEntry => ({
        ...none, source: 'activity', id: a.id, actor: a.actor, admin: a.admin_name, type: a.type, note: a.note, data: parseJson<Record<string, unknown> | null>(a.data, null),
        deletable: a.type === 'note' && !!me && (me.role === 'admin' || me.id === a.admin_id), at: a.created_at.toISOString(),
      })),
      ...mails.map((m): TimelineEntry => ({
        ...none, source: 'mail', id: m.id, actor: 'system', type: 'mail', data: { subject: m.subject, status: m.status }, quote: { id: m.quoteId, number: m.number }, at: m.created_at.toISOString(),
      })),
      ...inbound.map((i): TimelineEntry => ({ ...none, source: 'inbound', id: i.id, actor: 'customer', type: 'inbound', data: { subject: i.subject }, at: i.received_at.toISOString() })),
    ];
    return new Map(list.map((x) => [`${x.source}:${x.id}`, x]));
  }

  async addNote(email: string, note: string): Promise<number> {
    if (!(await this.overview(email))) throw new NotFoundException('Customer not found');
    return addActivity(this.db, email, 'merchant', 'note', { note });
  }

  /** Staff delete their own notes, administrators any. The audit log keeps the text. */
  async deleteNote(id: number): Promise<void> {
    const me = currentAdmin();
    const a = await this.db.selectFrom('customer_activities').selectAll().where('id', '=', id).where('type', '=', 'note').executeTakeFirst();
    if (!a) throw new NotFoundException('Note not found');
    if (me?.role !== 'admin' && me?.id !== a.admin_id) throw new ForbiddenException('You can only delete your own notes');
    noteChanges([{ item: a.email, field: 'customer_note', from: a.note ?? '', to: '' }]);
    await this.db.deleteFrom('customer_activities').where('id', '=', id).execute();
  }

  /** People who sent inquiries and have no account, latest first. */
  async guests(page: number, pageSize: number, q?: string): Promise<Page<GuestSummary>> {
    let base = this.db
      .selectFrom('quote_requests as q')
      .where('q.guest_email', 'is not', null)
      .where('q.customer_id', 'is', null)
      .where((eb) => eb.not(eb.exists(eb.selectFrom('customers as c').select('c.id').whereRef('c.email', '=', 'q.guest_email'))));
    if (q) {
      const like = `%${escapeLike(q)}%`;
      base = base.where((eb) => eb.or([eb('q.guest_email', 'like', like), eb('q.guest_company', 'like', like), eb('q.guest_name', 'like', like)]));
    }
    const [groups, count] = await Promise.all([
      base.select((eb) => [eb.fn.max('q.id').as('last'), eb.fn.countAll<number>().as('n')]).groupBy('q.guest_email').orderBy('last', 'desc').limit(pageSize).offset((page - 1) * pageSize).execute(),
      base.select((eb) => eb.fn.count<number>('q.guest_email').distinct().as('n')).executeTakeFirstOrThrow(),
    ]);
    const rows = await this.db.selectFrom('quote_requests').select(['id', 'guest_email', 'guest_name', 'guest_company', 'guest_country', 'created_at']).where('id', 'in', [0, ...groups.map((g) => Number(g.last))]).execute();
    return {
      data: groups.flatMap((g) => {
        const r = rows.find((x) => x.id === Number(g.last));
        return r ? [{ email: r.guest_email!, contactName: r.guest_name, companyName: r.guest_company, country: r.guest_country, quoteCount: Number(g.n), lastInquiryAt: r.created_at.toISOString() }] : [];
      }),
      page, pageSize, total: Number(count.n),
    };
  }
}
