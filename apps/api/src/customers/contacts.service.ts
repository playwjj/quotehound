import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { CUSTOMER_STAGES, type ContactReason, type CustomerCare, type CustomerStage, type CustomerSummary, type Locale } from '@quotehound/shared';
import { noteChanges } from '../auth/audit';
import { CatalogService } from '../catalog/catalog.service';
import { f } from '../common/http';
import { addDays, asLocale, newToken, today } from '../common/util';
import { DB, type Db } from '../db/database';
import { env } from '../env';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { PdfService } from '../pdf/pdf.service';
import { SettingsService } from '../settings/settings.service';
import { addActivity } from './activities';

const DAY = 86_400_000;
/** Fewer orders tell no rhythm: with two there is only one interval. */
const MIN_ORDERS = 3;
/** Who orders more often than this needs no reminder. */
const MIN_CYCLE = 14;
const MAX_ATTACHMENT = 10 * 1024 * 1024;

/** Filters of the customer list; the export takes the same. */
export const contactFilters = {
  kind: z.enum(['registered', 'guests']).optional(),
  approval: z.enum(['pending', 'approved', 'rejected']).optional(),
  stage: z.enum(CUSTOMER_STAGES).optional(),
  tag: z.string().trim().max(40).optional(),
  view: z.enum(['contact']).optional(),
  q: z.string().trim().max(100).optional(),
};
const Filters = z.object(contactFilters);
export type ContactFilters = z.output<typeof Filters>;
export const TagsBody = z.object({ email: f.email, tags: z.array(f.text(40)).max(20) });
export const LetterBody = z.object({
  email: f.email,
  subject: f.text(200),
  body: f.text(10_000),
  /** Attach the PDF catalog: with the prices of a tier, or without prices when it is empty. */
  catalog: z.object({ tier: z.string().max(64) }).nullish().transform((v) => v ?? null),
});

/** A customer with what the reminders need besides the list. `occasion` tells a new reason from the one already reported. */
export interface Contact extends CustomerSummary { locale: Locale; notice: { reason: ContactReason; occasion: string } | null }

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** All customers, registered or not: how active they are, when they may order again, and writing to them. */
@Injectable()
export class ContactsService {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly mail: MailService,
    private readonly catalog: CatalogService, private readonly pdf: PdfService,
  ) {}

  /**
   * Everybody at once: stage and rhythm depend on all orders of a customer, and a wholesale shop has thousands
   * of them, not millions. Latest first.
   */
  async all(at = new Date()): Promise<Contact[]> {
    const [site, accounts, quotes, orders, tags, preferences, contacts] = await Promise.all([
      this.settings.site(),
      this.db.selectFrom('customers').select(['id', 'email', 'contact_name', 'company_name', 'country', 'phone', 'tier', 'approval_status', 'email_verified_at', 'locale', 'created_at']).execute(),
      this.db
        .selectFrom('quote_requests as q').leftJoin('customers as c', 'c.id', 'q.customer_id')
        .select(['q.status', 'q.guest_email', 'q.guest_name', 'q.guest_company', 'q.guest_country', 'q.guest_phone', 'q.locale', 'q.created_at', 'c.email as account'])
        // A copy is the merchant's own preparation until it is sent.
        .where((eb) => eb.or([eb('q.copied_from_id', 'is', null), eb('q.revision', '>', 0)])).orderBy('q.id').execute(),
      this.db
        .selectFrom('quote_events as e').innerJoin('quote_requests as q', 'q.id', 'e.quote_request_id').leftJoin('customers as c', 'c.id', 'q.customer_id')
        .select((eb) => ['q.id', 'q.guest_email', 'c.email as account', eb.fn.max('e.created_at').as('at')])
        .where('e.type', '=', 'accepted').where('q.status', '=', 'accepted').where('q.kind', '=', 'bulk').groupBy(['q.id', 'q.guest_email', 'c.email']).execute(),
      this.db.selectFrom('customer_tags').selectAll().orderBy('tag').execute(),
      this.db.selectFrom('mail_preferences').select('email').where('unsubscribed_at', 'is not', null).execute(),
      this.db.selectFrom('customer_activities').select((eb) => ['email', eb.fn.max('created_at').as('at')]).where('type', 'in', ['note', 'message_sent']).groupBy('email').execute(),
    ]);
    // The account's address if there is one: it stays the same customer when an inquiry names a colleague.
    const key = (r: { account?: string | null; guest_email: string | null }) => (r.account ?? r.guest_email ?? '').toLowerCase();
    const group = <T>(rows: T[], by: (r: T) => string) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(by(r), [...(m.get(by(r)) ?? []), r]);
      return m;
    };
    const accountOf = new Map(accounts.map((c) => [c.email.toLowerCase(), c]));
    const quotesOf = group(quotes, key);
    const ordersOf = group(orders, key);
    const tagsOf = group(tags, (t) => t.email.toLowerCase());
    const contactOf = new Map(contacts.map((c) => [c.email.toLowerCase(), c.at as Date]));
    const out = new Set(preferences.map((p) => p.email.toLowerCase()));
    const now = today(site.timezone, at);

    const people = [...new Set([...accountOf.keys(), ...quotesOf.keys()])].filter(Boolean).map((email): Contact => {
      const c = accountOf.get(email);
      const own = quotesOf.get(email) ?? [];
      const latest = own.at(-1);
      const name = <K extends 'guest_name' | 'guest_company' | 'guest_country' | 'guest_phone'>(k: K) => own.filter((q) => q[k]).at(-1)?.[k] ?? null;
      const bought = (ordersOf.get(email) ?? []).map((o) => o.at as Date);
      const orderDays = [...new Set(bought.map((d) => today(site.timezone, d)))].sort();
      const lastOrderOn = orderDays.at(-1) ?? null;
      const cycle = orderDays.length >= MIN_ORDERS ? Math.round(daysBetween(orderDays[0]!, lastOrderOn!) / (orderDays.length - 1)) : 0;
      const cycleDays = cycle >= MIN_CYCLE ? cycle : null;
      const nextOrderOn = cycleDays ? addDays(lastOrderOn!, cycleDays) : null;
      const inquiredOn = latest ? today(site.timezone, latest.created_at) : null;
      const lastOn = [inquiredOn, lastOrderOn].filter((d): d is string => !!d).sort().at(-1) ?? null;

      // Somebody who orders twice a year is not dormant after three months.
      const dormantAfter = Math.max(site.dormantDays, Math.round((cycleDays ?? 0) * 1.5));
      const lostAfter = dormantAfter + Math.max(1, site.lostDays - site.dormantDays);
      const idle = lastOn ? daysBetween(lastOn, now) : 0;
      const stage: CustomerStage | null = !lastOn ? null : idle >= lostAfter ? 'lost' : idle >= dormantAfter ? 'dormant' : own.length === 1 ? 'new' : 'active';

      const contactedOn = contactOf.has(email) ? today(site.timezone, contactOf.get(email)) : null;
      const due = (reason: ContactReason, from: string, occasion: string) => (now >= from && (!contactedOn || contactedOn < from) ? { reason, occasion } : null);
      // Business under way has its own reminders, per quotation.
      const open = own.some((q) => q.status === 'pending' || q.status === 'quoted');
      const lastOrderAt = Math.max(...bought.map(Number));
      const askedSince = own.some((q) => q.created_at.getTime() > lastOrderAt);
      const notice = open || !lastOrderOn || stage === 'lost' ? null
        : stage === 'dormant' ? (site.dormantReminder ? due('dormant', addDays(lastOn!, dormantAfter), lastOn!) : null)
        : nextOrderOn && site.reorderReminderDays && !askedSince ? due('reorder', addDays(nextOrderOn, -site.reorderReminderDays), lastOrderOn)
        : null;
      return {
        email,
        account: c ? { id: c.id, tier: c.tier, approvalStatus: c.approval_status, emailVerified: !!c.email_verified_at } : null,
        contactName: c?.contact_name || name('guest_name'), companyName: c?.company_name || name('guest_company'), country: c?.country || name('guest_country'), phone: c?.phone || name('guest_phone'),
        inquiries: own.length, orders: bought.length, lastInquiryAt: latest?.created_at.toISOString() ?? null, lastOrderOn, createdAt: (c?.created_at ?? own[0]!.created_at).toISOString(),
        stage, cycleDays, nextOrderOn, tags: (tagsOf.get(email) ?? []).map((t) => t.tag), unsubscribed: out.has(email),
        reason: notice?.reason ?? null, notice, locale: asLocale(latest?.locale ?? c?.locale),
      };
    });
    const recent = (p: Contact) => (p.lastInquiryAt && p.lastInquiryAt > p.createdAt ? p.lastInquiryAt : p.createdAt);
    return people.sort((a, b) => recent(b).localeCompare(recent(a)) || a.email.localeCompare(b.email));
  }

  /** The customers that match, and how many are worth contacting in total. */
  async find(q: ContactFilters): Promise<{ list: Contact[]; contact: number }> {
    const all = await this.all();
    const text = q.q?.toLowerCase();
    const tag = q.tag?.toLowerCase();
    const list = all.filter((p) =>
      (!q.kind || (q.kind === 'guests') === !p.account)
      && (!q.approval || p.account?.approvalStatus === q.approval)
      && (!q.stage || p.stage === q.stage)
      && (!tag || p.tags.some((t) => t.toLowerCase() === tag))
      && (!q.view || p.reason)
      && (!text || [p.email, p.companyName, p.contactName].some((v) => v?.toLowerCase().includes(text))));
    // Expected orders first, the earliest on top; then those who were quiet for the shortest time.
    if (q.view) list.sort((a, b) => (b.reason ?? '').localeCompare(a.reason ?? '') || (a.reason === 'reorder' ? a.nextOrderOn!.localeCompare(b.nextOrderOn!) : 0));
    return { list, contact: all.filter((p) => p.reason).length };
  }

  async one(email: string): Promise<Contact | null> {
    return (await this.all()).find((p) => p.email === email.toLowerCase()) ?? null;
  }

  /** For the customer's page. Somebody who only appears on inquiries of a colleague's account has no stage of their own. */
  async care(email: string): Promise<CustomerCare> {
    const p = await this.one(email);
    if (p) return { stage: p.stage, cycleDays: p.cycleDays, nextOrderOn: p.nextOrderOn, reason: p.reason, tags: p.tags, unsubscribed: p.unsubscribed };
    const [tags, off] = await Promise.all([
      this.db.selectFrom('customer_tags').select('tag').where('email', '=', email).orderBy('tag').execute(),
      this.db.selectFrom('mail_preferences').select('email').where('email', '=', email).where('unsubscribed_at', 'is not', null).executeTakeFirst(),
    ]);
    return { stage: null, cycleDays: null, nextOrderOn: null, reason: null, tags: tags.map((t) => t.tag), unsubscribed: !!off };
  }

  async tags(): Promise<Array<{ tag: string; count: number }>> {
    const rows = await this.db.selectFrom('customer_tags').select((eb) => ['tag', eb.fn.countAll<number>().as('n')]).groupBy('tag').orderBy('tag').execute();
    return rows.map((r) => ({ tag: r.tag, count: Number(r.n) }));
  }

  /** The caller has checked that the customer exists. Spelling in capitals makes no other tag. */
  async setTags(email: string, wanted: string[]): Promise<void> {
    const tags = [...new Map(wanted.map((t) => [t.toLowerCase(), t])).values()];
    await this.db.transaction().execute(async (trx) => {
      const before = (await trx.selectFrom('customer_tags').select('tag').where('email', '=', email).orderBy('tag').forUpdate().execute()).map((t) => t.tag);
      await trx.deleteFrom('customer_tags').where('email', '=', email).execute();
      // Ignore: the database also takes "é" for "e".
      if (tags.length) await trx.insertInto('customer_tags').ignore().values(tags.map((tag) => ({ email, tag }))).execute();
      const [from, to] = [before.join(', '), [...tags].sort().join(', ')];
      if (from !== to) noteChanges([{ item: email, field: 'tags', from, to }]);
    });
  }

  /** A text to start from, in the customer's language. Staff edit it before sending. */
  async draft(email: string): Promise<{ subject: string; body: string }> {
    const p = await this.one(email);
    if (!p) return { subject: '', body: '' };
    const t = buyerText[p.locale].letter;
    const reorder = p.reason === 'reorder';
    if (!reorder && p.stage !== 'dormant' && p.stage !== 'lost') return { subject: '', body: t.frame(p.contactName ?? '', '') };
    return { subject: reorder ? t.reorder : t.dormant, body: t.frame(p.contactName ?? '', reorder ? t.reorderBody : t.dormantBody) };
  }

  /** One mail to one customer, through the outbox. There is no way to write to several at once, on purpose. */
  async write(b: z.output<typeof LetterBody>): Promise<void> {
    if (!this.mail.provider) throw new BadRequestException('Email is not configured: set MAIL_FROM and RESEND_API_KEY or SMTP_URL');
    const site = await this.settings.site();
    const p = await this.one(b.email);
    if (!p) throw new NotFoundException('Customer not found');
    if (b.catalog?.tier && !site.tiers.includes(b.catalog.tier)) throw new BadRequestException('Unknown tier');
    const content = b.catalog ? await this.pdf.catalog(await this.catalog.booklet(p.locale, null, b.catalog.tier || null), p.locale) : null;
    if (content && content.length > MAX_ATTACHMENT) throw new BadRequestException('The PDF catalog is larger than 10 MB and cannot be attached');
    const attachment = content ? { name: `catalog-${p.locale}.pdf`, content } : null;
    await this.db.transaction().execute(async (trx) => {
      await trx.insertInto('mail_preferences').ignore().values({ email: p.email, token: newToken() }).execute();
      const pref = await trx.selectFrom('mail_preferences').selectAll().where('email', '=', p.email).forUpdate().executeTakeFirstOrThrow();
      if (pref.unsubscribed_at) throw new ConflictException('This customer does not want to receive such emails');
      const t = buyerText[p.locale];
      await this.mail.queue(trx, {
        to: p.email, replyTo: site.contactEmail || site.notifyEmail, subject: b.subject,
        unsubscribeUrl: `${env.appUrl}/api/unsubscribe/${pref.token}`, attachment,
        html: layout({
          siteName: site.siteName, heading: b.subject, paragraphs: b.body.split(/\n{2,}/), button: { label: t.letter.browse, url: `${env.appUrl}/${p.locale}/products` },
          footer: { text: t.letter.why, label: t.letter.unsubscribe, url: `${env.appUrl}/${p.locale}/unsubscribe?token=${pref.token}` },
        }),
      });
      await addActivity(trx, p.email, 'merchant', 'message_sent', { data: { subject: b.subject, body: b.body, ...(attachment ? { attachment: attachment.name } : {}) } });
    });
  }

  /** From the link in a mail, so without signing in. Doing it twice changes nothing. */
  async subscribe(token: string, wanted: boolean): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const pref = await trx.selectFrom('mail_preferences').selectAll().where('token', '=', token).forUpdate().executeTakeFirst();
      if (!pref) throw new NotFoundException({ message: 'This link is not valid', code: 'bad_link' });
      if (!pref.unsubscribed_at === wanted) return;
      await trx.updateTable('mail_preferences').set({ unsubscribed_at: wanted ? null : new Date() }).where('email', '=', pref.email).execute();
      await addActivity(trx, pref.email, 'customer', wanted ? 'subscribed' : 'unsubscribed');
    });
  }
}
