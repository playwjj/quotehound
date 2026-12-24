import { Inject, Injectable } from '@nestjs/common';
import { sql, type RawBuilder } from 'kysely';
import type { FollowUp, FollowUpReason, SiteSettings } from '@quotehound/shared';
import { addDays, asLocale, today } from '../common/util';
import { ContactsService, type Contact } from '../customers/contacts.service';
import { DB, type Db, type Executor } from '../db/database';
import { env } from '../env';
import { addEvent, buyerUrl } from '../invoices/invoices.service';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { SettingsService } from '../settings/settings.service';

const DAY = 86_400_000;
/** Lines in the daily mail; the rest is only counted. */
const MAX_LINES = 50;
const LAST_RUN = 'follow_ups_sent_on';

interface Item { id: number; reason: FollowUpReason; occasion: string; detail: string | null }

const why: Record<FollowUpReason, (detail: string) => string> = {
  overdue: (d) => `付款逾期 / Payment overdue: ${d}`,
  counter: () => '客户已还价，待回复 / Counter-offer to answer',
  pending: () => '尚未报价 / Not quoted yet',
  date: (d) => `跟进 / Follow up${d && `: ${d}`}`,
  expiring: (d) => `报价 ${d} 到期 / Quotation expires on ${d}`,
  ship_late: (d) => `计划 ${d} 发货，尚未发货 / Planned to ship ${d}, not shipped yet`,
  unanswered: () => '客户未回复 / No answer yet',
  unopened: () => '客户还没打开报价 / Not opened yet',
  sample: () => '样品寄出后没有反馈 / No feedback on the sample yet',
  due: (d) => `付款即将到期 / Payment due soon: ${d}`,
};
const whyContact = (c: Contact): string =>
  c.reason === 'reorder' ? `预计 ${c.nextOrderOn} 前后再次下单 / Next order expected around ${c.nextOrderOn}` : '老客户很久没有询价 / Ordered before, quiet for a long time';
const ORDER = Object.keys(why) as FollowUpReason[];

/** What needs the merchant's attention: the list in the admin and one mail a day come from the same rules. */
@Injectable()
export class FollowUpsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly mail: MailService, private readonly contacts: ContactsService) {}

  /**
   * One SELECT with a row per quotation and reason. `occasion` changes when the same reason comes up anew,
   * so staff are told again: a new version, another date, another payment term.
   */
  private rules(site: SiteSettings, at: Date): { list: RawBuilder<Item>; all: RawBuilder<Item> } {
    const now = today(site.timezone, at);
    const ago = (days: number) => new Date(at.getTime() - days * DAY);
    const row = (reason: FollowUpReason, occasion: RawBuilder<unknown>, detail: RawBuilder<unknown>, where: RawBuilder<unknown>) =>
      sql`SELECT q.id, ${sql.lit(reason)} AS reason, CAST(${occasion} AS CHAR) AS occasion, CAST(${detail} AS CHAR) AS detail FROM quote_requests q WHERE ${where}`;
    const none = sql`NULL`;
    const version = sql`CONCAT(q.revision, IF(q.counter_answered_at IS NULL, '', 'a'))`;
    // The buyer's turn: quoted, and no counter-offer that waits for us.
    const theirs = sql`q.status = 'quoted' AND (q.counter_offer IS NULL OR q.counter_answered_at IS NOT NULL)`;
    const since = sql`COALESCE(q.counter_answered_at, q.quoted_at)`;
    const payment = (reason: FollowUpReason, when: RawBuilder<unknown>) =>
      sql`SELECT q.id, ${sql.lit(reason)} AS reason, CAST(t.id AS CHAR) AS occasion, CONCAT(i.number, ' · ', t.label, ' · ', t.due_date) AS detail
          FROM quote_requests q JOIN invoices i ON i.quote_request_id = q.id JOIN payment_terms t ON t.invoice_id = i.id
          WHERE i.status = 'issued' AND t.status <> 'paid' AND ${when}`;

    const parts = [
      row('counter', sql`CONCAT(q.revision, ':', COALESCE(JSON_VALUE(q.counter_offer, '$.at'), ''))`, none, sql`q.status = 'quoted' AND q.counter_offer IS NOT NULL AND q.counter_answered_at IS NULL`),
      row('date', sql`q.follow_up_on`, sql`q.follow_up_note`, sql`q.follow_up_on <= ${now}`),
      row('ship_late', sql`CONCAT(q.revision, ':', q.ship_on)`, sql`q.ship_on`, sql`q.status = 'accepted' AND q.ship_on < ${now} AND COALESCE(q.stage, 'production') = 'production'`),
      payment('overdue', sql`t.due_date < ${now}`),
    ];
    if (site.pendingReminderDays) parts.push(row('pending', sql`''`, none, sql`q.status = 'pending' AND q.created_at <= ${ago(site.pendingReminderDays)}`));
    if (site.unopenedReminderDays) parts.push(row('unopened', version, none, sql`${theirs} AND q.view_count = 0 AND ${since} <= ${ago(site.unopenedReminderDays)}`));
    // Without the rule above, a quotation nobody opened is simply not answered.
    if (site.quotedReminderDays) parts.push(row('unanswered', version, none, sql`${theirs} AND ${since} <= ${ago(site.quotedReminderDays)}${site.unopenedReminderDays ? sql` AND q.view_count > 0` : sql``}`));
    if (site.expiringReminderDays) parts.push(row('expiring', version, sql`q.valid_until`, this.expiring(site, at)));
    if (site.sampleReminderDays) {
      const from = addDays(now, -site.sampleReminderDays);
      const arrived = sql`COALESCE(q.arrive_on, q.ship_on, DATE(q.progress_at))`;
      // Settled by a new inquiry of the buyer, by a note about them once the time is up, or by completing the order.
      parts.push(row('sample', sql`''`, none, sql`q.kind = 'sample' AND q.status = 'accepted' AND q.stage = 'shipped' AND ${arrived} <= ${from}
        AND NOT EXISTS (SELECT 1 FROM quote_requests n WHERE (n.guest_email = q.guest_email OR n.customer_id = q.customer_id) AND n.id > q.id AND n.created_at >= ${arrived})
        AND NOT EXISTS (SELECT 1 FROM customer_activities a WHERE a.email IN (q.guest_email, (SELECT c.email FROM customers c WHERE c.id = q.customer_id)) AND a.type = 'note' AND a.created_at >= ${arrived} + INTERVAL ${sql.lit(site.sampleReminderDays)} DAY)`));
    }
    const join = (list: typeof parts) => sql.join(list, sql` UNION ALL `) as RawBuilder<Item>;
    // Nothing to do yet about a payment that is only due soon: it is announced, not listed.
    return { list: join(parts), all: join([...parts, payment('due', sql`t.due_date >= ${now} AND t.due_date <= ${addDays(now, site.reminderDays)}`)]) };
  }

  /** Still open, valid for a few days at most, and not sent just now. Alias `q`. */
  private expiring(site: SiteSettings, at: Date): RawBuilder<boolean> {
    const now = today(site.timezone, at);
    return sql<boolean>`(q.status = 'quoted' AND q.valid_until >= ${now} AND q.valid_until <= ${addDays(now, site.expiringReminderDays)} AND q.quoted_at <= ${new Date(at.getTime() - DAY)})`;
  }

  /** Condition for the list "follow up". Alias `q`. */
  async filter() {
    const { list } = this.rules(await this.settings.site(), new Date());
    // A callback, because Kysely expressions cannot be returned from async functions.
    return () => sql<boolean>`q.id IN (SELECT f.id FROM (${list}) f)`;
  }

  /** Why these quotations are on the list, most urgent first. */
  async reasons(ids: number[]): Promise<Map<number, FollowUp[]>> {
    const { list } = this.rules(await this.settings.site(), new Date());
    const { rows } = await sql<Item>`SELECT * FROM (${list}) f WHERE f.id IN (${sql.join([0, ...ids])})`.execute(this.db);
    rows.sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason));
    const by = new Map<number, FollowUp[]>();
    for (const { id, reason, detail } of rows) by.set(id, [...(by.get(id) ?? []), { reason, detail }]);
    return by;
  }

  /** A date set again is a new reminder, even if it is the same day. */
  async forgetDate(db: Executor, id: number): Promise<void> {
    await db.deleteFrom('follow_up_notices').where('quote_request_id', '=', id).where('reason', '=', 'date').execute();
  }

  /** Runs often, acts once a day: from the hour the merchant chose, by the merchant's clock. */
  async runDaily(at = new Date()): Promise<boolean> {
    const site = await this.settings.site();
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: site.timezone, hour: '2-digit', hourCycle: 'h23' }).format(at));
    const day = today(site.timezone, at);
    if (hour < site.digestHour || (await this.settings.read<{ day: string }>(LAST_RUN))?.day === day) return false;
    await this.sendDigest(at);
    if (site.expiryMailCustomer && site.expiringReminderDays) await this.remindBuyers(at);
    // Last: after a crash the notices already written keep the next run from repeating itself.
    // An object: the driver may parse JSON itself, and a bare text would not survive parsing twice.
    await this.settings.write(LAST_RUN, { day });
    return true;
  }

  /** One mail with everything staff were not told about yet. No news, no mail. Returns the number of quotations and customers. */
  async sendDigest(at = new Date()): Promise<number> {
    const site = await this.settings.site();
    const { all, list } = this.rules(site, at);
    // BINARY: texts made in the query may have another collation than the column.
    const { rows: news } = await sql<Item>`
      SELECT f.* FROM (${all}) f
      LEFT JOIN follow_up_notices n ON n.quote_request_id = f.id AND BINARY n.reason = BINARY f.reason AND BINARY n.occasion = BINARY f.occasion
      WHERE n.quote_request_id IS NULL`.execute(this.db);
    const people = await this.newContacts(at);
    if (!news.length && !people.length) return 0;
    news.sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || a.id - b.id);
    const ids = [...new Set(news.map((x) => x.id))];
    const shown = ids.slice(0, MAX_LINES);
    const [quotes, open] = await Promise.all([
      this.db.selectFrom('quote_requests').select(['id', 'number', 'guest_company', 'guest_email']).where('id', 'in', [0, ...shown]).execute(),
      sql<{ n: number }>`SELECT COUNT(DISTINCT f.id) AS n FROM (${list}) f`.execute(this.db),
    ]);
    const named = people.slice(0, MAX_LINES);
    const heading = [
      ids.length ? `${ids.length} 张询价单需要跟进 / Quotations to follow up: ${ids.length}` : '',
      people.length ? `${people.length} 位客户值得联系 / Customers to contact: ${people.length}` : '',
    ].filter(Boolean).join(' · ');
    const total = Number(open.rows[0]!.n);
    await this.db.transaction().execute(async (trx) => {
      if (people.length) await trx.insertInto('customer_notices').ignore().values(people.map((p) => ({ email: p.email, ...p.notice! }))).execute();
      if (news.length) await trx.insertInto('follow_up_notices').ignore().values(news.map((x) => ({ quote_request_id: x.id, reason: x.reason, occasion: x.occasion }))).execute();
      await this.mail.queue(trx, {
        to: site.notifyEmail,
        subject: heading,
        html: layout({
          siteName: site.siteName, heading,
          paragraphs: [
            ids.length > shown.length ? `以下是其中 ${shown.length} 张 / The first ${shown.length} of them:` : '',
            ids.length ? `待跟进列表中共有 ${total} 张 / On the follow-up list in total: ${total}` : '',
            people.length > named.length ? `客户只列出前 ${named.length} 位 / Only the first ${named.length} customers are listed` : '',
          ],
          rows: [...shown.map((id): [string, string, string] => {
            const q = quotes.find((x) => x.id === id)!;
            const reasons = news.filter((x) => x.id === id).map((x) => why[x.reason](x.detail ?? ''));
            return [q.number, `${q.guest_company ?? q.guest_email ?? ''} · ${reasons.join('；')}`, `${env.appUrl}/admin/quotes/${id}`];
          }), ...named.map((p): [string, string, string] => ['客户 / Customer', `${p.companyName ?? p.email} · ${whyContact(p)}`, `${env.appUrl}/admin/customers/view?email=${encodeURIComponent(p.email)}`])],
          button: { label: '查看全部 / Open the list', url: `${env.appUrl}/admin/${ids.length ? 'quotes?view=followup' : 'customers?view=contact'}` },
        }),
      });
    });
    return ids.length + people.length;
  }

  /** Customers worth contacting that staff were not told about for this reason yet. */
  private async newContacts(at: Date): Promise<Contact[]> {
    const due = (await this.contacts.all(at)).filter((p) => p.notice);
    if (!due.length) return [];
    const told = await this.db.selectFrom('customer_notices').select(['email', 'reason', 'occasion']).where('email', 'in', due.map((p) => p.email)).execute();
    const id = (n: { email: string; reason: string; occasion: string }) => `${n.email.toLowerCase()} ${n.reason} ${n.occasion}`;
    const known = new Set(told.map(id));
    return due.filter((p) => !known.has(id({ email: p.email, ...p.notice! })));
  }

  /** Tells buyers, once per version, that their quotation is about to expire. Not while their counter-offer waits for us. */
  private async remindBuyers(at: Date): Promise<void> {
    const site = await this.settings.site();
    const due = await this.db.selectFrom('quote_requests as q').select('q.id').where(this.expiring(site, at)).execute();
    for (const { id } of due) {
      await this.db.transaction().execute(async (trx) => {
        const q = await trx.selectFrom('quote_requests').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
        if (!q || q.status !== 'quoted' || (q.counter_offer && !q.counter_answered_at)) return;
        const r = await trx.insertInto('follow_up_notices').ignore().values({ quote_request_id: id, reason: 'buyer_expiry', occasion: String(q.revision) }).executeTakeFirst();
        if (!r.numInsertedOrUpdatedRows) return;
        const t = buyerText[asLocale(q.locale)];
        const heading = t.expiring(q.number);
        await this.mail.queue(trx, {
          to: q.guest_email ?? '', quoteId: id, replyTo: site.contactEmail || site.notifyEmail, subject: `${heading} — ${site.siteName}`,
          html: layout({ siteName: site.siteName, heading, paragraphs: [t.expiringBody], rows: [[t.validUntil, q.valid_until ?? '']], button: { label: t.view, url: buyerUrl(q) } }),
        });
        await addEvent(trx, id, 'system', 'expiry_reminder');
      });
    }
  }
}
