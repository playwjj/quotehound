import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type Selectable } from 'kysely';
import {
  compareMoney, computeTotals, formatMoney, subMoney,
  type Change, type QuoteKind, type SampleCredit, type AdminQuote, type AdminQuoteSummary, type BuyerQuote, type CounterOffer, type OrderProgress, type Locale, type Money, type Page, type QuoteEventView, type QuoteLineView, type QuoteStatus, type QuoteSummary,
} from '@quotehound/shared';
import { fromUnits, INCOTERMS, STANDARD_TIER, toUnits, type PriceHistory } from '@quotehound/shared';
import { diff, noteChanges } from '../auth/audit';
import { tierOf, type Customer } from '../auth/sessions';
import { canSeePrice, CatalogService } from '../catalog/catalog.service';
import { addDays, asLocale, escapeLike, newToken, nextNumber, parseJson, toJson, today, translated } from '../common/util';
import { DB, type Db, type Executor, type ProductsTable, type QuoteLinesTable, type QuoteRequestsTable } from '../db/database';
import { env } from '../env';
import { addEvent, buyerUrl, InvoicesService } from '../invoices/invoices.service';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { priceAt, priceKey, PricingService } from '../pricing/pricing.service';
import { SettingsService } from '../settings/settings.service';

type QuoteRow = Selectable<QuoteRequestsTable>;
/** As stored; counts only while the quotation is still at `revision`. */
type StoredOffer = Omit<CounterOffer, 'answer'> & { revision: number };
/** Reloads and quick returns within this time are one visit. */
const VISIT_MS = 30 * 60_000;
type LineRow = Selectable<QuoteLinesTable>;

const isOpen = (o: CounterOffer | null): boolean => !!o && !o.answer;
/** Accepted and not completed. Alias `q`. */
const openOrder = sql<boolean>`(q.status = 'accepted' AND COALESCE(q.stage, '') <> 'completed')`;

export interface InquiryInput {
  kind: QuoteKind;
  items: Array<{ slug: string; variantId?: number | null; qty: number; note: string | null }>;
  email: string;
  name: string | null;
  company: string | null;
  country: string | null;
  phone: string | null;
  note: string | null;
  deliveryRequest: string | null;
  incoterm: string | null;
  destination: string | null;
  locale: Locale;
  sourcePage: string | null;
  referrer: string | null;
  utm: Record<string, string> | null;
}

export interface ImportedLine { product: Selectable<ProductsTable> | null; name: string; unit: string; qty: number; qtyKnown: boolean }
export interface ImportedInquiry {
  kind: QuoteKind; email: string; name: string | null; company: string | null; country: string | null; phone: string | null; deliveryRequest: string | null;
  incoterm: string | null; destination: string | null; locale: Locale; note: string; lines: ImportedLine[];
}

export interface QuoteInput {
  currency: string;
  incoterm: string | null;
  destination: string | null;
  taxInclusive: boolean;
  discount: Money | null;
  freight: Money | null;
  duty: Money | null;
  sampleQuoteId: number | null;
  credit: Money | null;
  validUntil: string | null;
  sellerNote: string | null;
  internalNote: string | null;
  lines: Array<{
    id?: number | null;
    productId?: number | null;
    variantId?: number | null;
    productName: string;
    /** undefined = not sent: an existing line keeps its value. */
    variantName?: string | null;
    sku?: string | null;
    unit: string;
    qty: number;
    unitPrice: Money | null;
    discount: Money | null;
    taxRate: string;
    note?: string | null;
  }>;
  send: boolean;
  /** Revision the editor was opened on, to catch two people quoting at once. */
  revision: number;
}

/**
 * pending -> quoted -> accepted | declined | expired. Declined, expired and
 * accepted (not yet invoiced) quotations can be quoted again as a new revision.
 */
@Injectable()
export class QuotesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly catalog: CatalogService,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
    private readonly invoices: InvoicesService,
    private readonly mail: MailService,
  ) {}

  // ---------------------------------------------------------------- inquiry

  async createInquiry(input: InquiryInput, viewer: Customer | null): Promise<{ number: string; token: string }> {
    const site = await this.settings.site();
    const slugs = [...new Set(input.items.map((i) => i.slug))];
    const products = await this.catalog.visible(viewer).selectAll('products').where('products.slug', 'in', slugs).execute();
    const bySlug = new Map(products.map((p) => [p.slug, p]));
    const variants = products.length
      ? await this.db.selectFrom('product_variants').selectAll().where('product_id', 'in', products.map((p) => p.id)).execute()
      : [];

    const lines = input.items.map((item) => {
      const product = bySlug.get(item.slug);
      if (!product) throw new BadRequestException({ message: `"${item.slug}" is no longer available`, code: 'unavailable', slug: item.slug });
      const own = variants.filter((v) => v.product_id === product.id);
      const variant = own.find((v) => v.id === item.variantId) ?? null;
      if (own.length ? !variant : item.variantId) throw new BadRequestException({ message: `Choose an option for "${product.name}"`, code: 'variant_required', slug: item.slug });
      if (input.kind === 'sample') {
        if (!product.sample_available) throw new BadRequestException({ message: `Samples of "${product.name}" are not offered`, code: 'no_sample', slug: item.slug });
      } else if (item.qty < product.moq) {
        throw new BadRequestException({ message: `The minimum order for "${product.name}" is ${product.moq} ${product.unit}`, code: 'below_moq', slug: item.slug, moq: product.moq });
      }
      return { product, variant, qty: item.qty, note: item.note };
    });
    const keys = lines.map((l) => priceKey({ productId: l.product.id, variantId: l.variant?.id }));
    if (new Set(keys).size !== keys.length) throw new BadRequestException('Each product may appear only once');

    const prices = await this.pricing.resolve(
      lines.filter((l) => canSeePrice(l.product, viewer, site)).map((l) => ({ productId: l.product.id, variantId: l.variant?.id })),
      tierOf(viewer),
    );
    const shown = keys.map((k, i) => {
      if (input.kind === 'bulk') return priceAt(prices.get(k) ?? [], lines[i]!.qty);
      const p = lines[i]!.product;
      return p.sample_price !== null && canSeePrice(p, viewer, site) ? { minQty: 1, unitPrice: p.sample_price, taxInclusive: site.pricesTaxInclusive } : null;
    });
    const token = newToken();
    const number = await this.db.transaction().execute(async (trx) => {
      const no = await nextNumber(trx, 'Q', today(site.timezone).slice(0, 4));
      const r = await trx
        .insertInto('quote_requests')
        .values({
          number: no, kind: input.kind, customer_id: viewer?.id ?? null, guest_email: input.email, guest_name: input.name, guest_company: input.company,
          guest_country: input.country, guest_phone: input.phone, access_token: token, currency: site.currency, incoterm: input.incoterm,
          destination: input.destination, delivery_request: input.deliveryRequest,
          tax_inclusive: (shown.find(Boolean)?.taxInclusive ?? site.pricesTaxInclusive) ? 1 : 0,
          freight_amount: null, duty_amount: null, subtotal_amount: null, total_amount: null, valid_until: null,
          note: input.note, seller_note: null, internal_note: null, source_page: input.sourcePage, referrer: input.referrer, utm: toJson(input.utm), locale: input.locale,
        })
        .executeTakeFirstOrThrow();
      const quoteId = Number(r.insertId);
      await trx
        .insertInto('quote_lines')
        .values(lines.map((l, i) => ({
          quote_request_id: quoteId, product_id: l.product.id, variant_id: l.variant?.id ?? null,
          product_name: translated(l.product.name, l.product.translations, input.locale, 'name'),
          variant_name: l.variant ? translated(l.variant.name, l.variant.translations, input.locale, 'name') : null,
          sku: l.variant?.sku ?? l.product.sku, qty: l.qty, unit: l.product.unit, inquiry_unit_price: shown[i]?.unitPrice ?? null,
          quoted_unit_price: null, note: l.note, amount: null, sort_order: i,
        })))
        .execute();
      await addEvent(trx, quoteId, 'customer', 'submitted');

      const t = buyerText[input.locale];
      const label = input.kind === 'sample' ? '样品申请 / Sample request' : '新询价 / New inquiry';
      await this.mail.queue(trx, {
        to: input.email, quoteId,
        replyTo: site.contactEmail || site.notifyEmail,
        subject: `${t.received(no)} — ${site.siteName}`,
        html: layout({ siteName: site.siteName, heading: t.received(no), paragraphs: [t.receivedBody], button: { label: t.view, url: buyerUrl({ locale: input.locale, access_token: token }) } }),
      });
      await this.mail.queue(trx, {
        to: site.notifyEmail,
        replyTo: input.email,
        subject: `${label} ${no}: ${input.company ?? input.email}`,
        html: layout({
          siteName: site.siteName,
          heading: `${label} ${no}`,
          paragraphs: [lines.map((l) => `${l.product.name}${l.variant ? ` (${l.variant.name})` : ''} × ${l.qty} ${l.product.unit}`).join('\n'), input.note ?? ''],
          rows: [
            ['Email', input.email], ['Name', input.name ?? ''], ['Company', input.company ?? ''], ['Country', input.country ?? ''], ['Phone', input.phone ?? ''],
            ['Delivery', input.deliveryRequest ?? ''], ['Source', input.sourcePage ?? ''],
          ],
          button: { label: '去报价 / Quote', url: `${env.appUrl}/admin/quotes/${quoteId}` },
        }),
      });
      return no;
    });
    return { number, token };
  }

  /** An inquiry read from an email. The buyer gets no automatic mail; staff check it first. */
  async createFromEmail(inboundId: number, x: ImportedInquiry): Promise<number> {
    const site = await this.settings.site();
    const customer = await this.db.selectFrom('customers').select('id').where('email', '=', x.email)
      // Anyone can register with this address; the account only gets the inquiry once somebody vouched for it.
      .where((eb) => eb.or([eb('email_verified_at', 'is not', null), eb('approval_status', '=', 'approved')])).executeTakeFirst();
    const cut = (v: string | null, max: number) => v?.trim().slice(0, max) || null;
    const incoterm = INCOTERMS.find((i) => i === x.incoterm?.trim().toUpperCase()) ?? null;
    return this.db.transaction().execute(async (trx) => {
      const mail = await trx.selectFrom('inbound_emails').select('status').where('id', '=', inboundId).forUpdate().executeTakeFirst();
      if (!mail || mail.status === 'converted') throw new ConflictException('This email already became an inquiry');
      const number = await nextNumber(trx, 'Q', today(site.timezone).slice(0, 4));
      const r = await trx
        .insertInto('quote_requests')
        .values({
          number, kind: x.kind, customer_id: customer?.id ?? null, guest_email: x.email, guest_name: cut(x.name, 128), guest_company: cut(x.company, 255), guest_country: cut(x.country, 64),
          guest_phone: cut(x.phone, 64), access_token: newToken(), currency: site.currency, incoterm, destination: cut(x.destination, 255), delivery_request: cut(x.deliveryRequest, 255),
          tax_inclusive: site.pricesTaxInclusive ? 1 : 0, freight_amount: null, duty_amount: null, subtotal_amount: null, total_amount: null, valid_until: null,
          note: x.note, seller_note: null, internal_note: null, source_page: 'email', referrer: null, utm: null, locale: x.locale,
        })
        .executeTakeFirstOrThrow();
      const id = Number(r.insertId);
      await trx
        .insertInto('quote_lines')
        .values(x.lines.map((l, i) => ({
          quote_request_id: id, product_id: l.product?.id ?? null, variant_id: null, product_name: l.product ? translated(l.product.name, l.product.translations, x.locale, 'name') : l.name,
          variant_name: null, sku: l.product?.sku ?? null, qty: l.qty, unit: l.unit, inquiry_unit_price: null, quoted_unit_price: null, note: null, amount: null, sort_order: i,
        })))
        .execute();
      await trx.updateTable('inbound_emails').set({ status: 'converted', quote_request_id: id, error: null }).where('id', '=', inboundId).execute();
      await addEvent(trx, id, 'customer', 'submitted', { source: 'email', inboundId });
      const heading = `邮件询价 / Email inquiry ${number}`;
      await this.mail.queue(trx, {
        to: site.notifyEmail, replyTo: x.email, subject: `${heading}: ${x.company ?? x.email}`,
        html: layout({
          siteName: site.siteName, heading, paragraphs: [x.lines.map((l) => `${l.product?.name ?? l.name} × ${l.qtyKnown ? l.qty : '?'} ${l.unit}`).join('\n'), '数量和产品由系统识别，请对照原邮件核对。/ Please check products and quantities against the email.'],
          rows: [['Email', x.email], ['Name', x.name ?? ''], ['Company', x.company ?? '']], button: { label: '去报价 / Quote', url: `${env.appUrl}/admin/quotes/${id}` },
        }),
      });
      return id;
    });
  }

  /** Up to 8 earlier answered quotations per line: same product, option, kind, currency and tax basis. */
  async priceHistory(id: number): Promise<PriceHistory[]> {
    const q = await this.row(id);
    const lines = await this.db.selectFrom('quote_lines').select(['id', 'product_id', 'variant_id']).where('quote_request_id', '=', id).where('product_id', 'is not', null).orderBy('sort_order').execute();
    return Promise.all(lines.map(async (l) => {
      const rows = await this.db
        .selectFrom('quote_lines as l')
        .innerJoin('quote_requests as q', 'q.id', 'l.quote_request_id')
        .select(['q.number', 'q.status', 'q.guest_email', 'q.guest_company', 'q.quoted_at', 'q.created_at', 'l.qty', 'l.quoted_unit_price', 'l.line_discount_amount'])
        .where('l.product_id', '=', l.product_id)
        .where('l.variant_id', l.variant_id ? '=' : 'is', l.variant_id)
        .where('l.quoted_unit_price', 'is not', null)
        .where('q.id', '!=', id).where('q.kind', '=', q.kind).where('q.currency', '=', q.currency).where('q.tax_inclusive', '=', q.tax_inclusive)
        .where('q.status', 'in', ['accepted', 'declined']).where('q.revision', '>', 0)
        .orderBy('q.id', 'desc')
        .limit(8)
        .execute();
      return {
        lineId: l.id,
        entries: rows.map((r) => ({
          number: r.number, date: (r.quoted_at ?? r.created_at).toISOString().slice(0, 10), company: r.guest_company ?? r.guest_email, sameBuyer: r.guest_email === q.guest_email,
          accepted: r.status === 'accepted', qty: r.qty, unitPrice: fromUnits(toUnits(r.quoted_unit_price) - toUnits(r.line_discount_amount) / BigInt(r.qty)),
        })),
      };
    }));
  }

  /** Free-text mail to the buyer, with the link to the quotation. */
  async message(id: number, subject: string, body: string): Promise<void> {
    if (!this.mail.provider) throw new BadRequestException('Email is not configured: set MAIL_FROM and RESEND_API_KEY or SMTP_URL');
    const q = await this.row(id);
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      await this.mail.queue(trx, {
        to: q.guest_email ?? '', quoteId: id, replyTo: site.contactEmail || site.notifyEmail,
        // The number lets the buyer's answer find its way back here.
        subject: subject.includes(q.number) ? subject : `${subject} [${q.number}]`,
        html: layout({ siteName: site.siteName, heading: subject, paragraphs: body.split(/\n{2,}/), button: { label: buyerText[asLocale(q.locale)].view, url: buyerUrl(q) } }),
      });
      await addEvent(trx, id, 'merchant', 'message_sent', { subject, body });
    });
  }

  // ------------------------------------------------------------------ views

  /** Quotations past their validity date become `expired`. Run before every read. */
  async expireDue(): Promise<void> {
    const now = today((await this.settings.site()).timezone);
    const due = await this.db.selectFrom('quote_requests').select('id').where('status', '=', 'quoted').where('valid_until', '<', now).execute();
    for (const { id } of due) {
      await this.db.transaction().execute(async (trx) => {
        const r = await trx.updateTable('quote_requests').set({ status: 'expired' }).where('id', '=', id).where('status', '=', 'quoted').where('valid_until', '<', now).executeTakeFirst();
        if (r.numUpdatedRows > 0n) await addEvent(trx, id, 'system', 'expired');
      });
    }
  }

  private lineView(l: LineRow, showPrices: boolean): QuoteLineView {
    return {
      id: l.id, productId: l.product_id, variantId: l.variant_id, productName: l.product_name, variantName: l.variant_name, sku: l.sku, unit: l.unit, qty: l.qty,
      inquiryUnitPrice: l.inquiry_unit_price, quotedUnitPrice: showPrices ? l.quoted_unit_price : null,
      discount: showPrices ? l.line_discount_amount : '0.0000', taxRate: showPrices ? l.tax_rate : '0.000', note: l.note, amount: showPrices ? l.amount : null,
    };
  }

  private offer(q: QuoteRow): CounterOffer | null {
    const o = parseJson<StoredOffer | null>(q.counter_offer, null);
    return o && o.revision === q.revision && (q.status === 'quoted' || q.status === 'expired')
      ? { at: o.at, note: o.note, lines: o.lines, answer: q.counter_answered_at ? { at: q.counter_answered_at.toISOString(), note: q.counter_answer } : null }
      : null;
  }

  private progress(q: QuoteRow): OrderProgress | null {
    if (q.status !== 'accepted' || !(q.stage || q.ship_on || q.arrive_on || q.carrier || q.tracking_number || q.tracking_url)) return null;
    return {
      stage: q.stage, shipOn: q.ship_on, arriveOn: q.arrive_on, carrier: q.carrier, trackingNumber: q.tracking_number, trackingUrl: q.tracking_url, updatedAt: q.progress_at?.toISOString() ?? null,
    };
  }

  /** `draft` also shows prices the merchant saved but has not sent. */
  private async view(q: QuoteRow, draft: boolean): Promise<BuyerQuote> {
    const [lines, invoices] = await Promise.all([
      this.db.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', q.id).orderBy('sort_order').execute(),
      this.invoices.forBuyer(q.id),
    ]);
    const open = draft || (q.status !== 'pending' && q.revision > 0);
    return {
      kind: q.kind, number: q.number, token: q.access_token, revision: q.revision, status: q.status, createdAt: q.created_at.toISOString(), currency: q.currency,
      incoterm: q.incoterm, destination: q.destination, deliveryRequest: q.delivery_request, note: q.note,
      sellerNote: open ? q.seller_note : null, validUntil: open ? q.valid_until : null, taxInclusive: !!q.tax_inclusive,
      lines: lines.map((l) => this.lineView(l, open)),
      totals: open && q.total_amount !== null
        ? {
            subtotal: q.subtotal_amount ?? '0.0000', discount: q.discount_amount, tax: q.tax_amount,
            freight: q.freight_amount ?? '0.0000', duty: q.duty_amount ?? '0.0000', ...(Number(q.credit_amount) ? { credit: q.credit_amount } : {}), total: q.total_amount,
          }
        : null,
      invoices,
      counter: this.offer(q),
      progress: this.progress(q),
    };
  }

  private async byToken(token: string): Promise<QuoteRow> {
    await this.expireDue();
    const q = await this.db.selectFrom('quote_requests').selectAll().where('access_token', '=', token).executeTakeFirst();
    // MariaDB compares case-insensitively; a token must match exactly.
    if (!q || q.access_token !== token) throw new NotFoundException('Quotation not found');
    return q;
  }

  async buyerView(token: string): Promise<BuyerQuote> {
    return this.view(await this.byToken(token), false);
  }

  async buyerQuoteId(token: string): Promise<number> {
    return (await this.byToken(token)).id;
  }

  private async row(id: number): Promise<QuoteRow> {
    const q = await this.db.selectFrom('quote_requests').selectAll().where('id', '=', id).executeTakeFirst();
    if (!q) throw new NotFoundException('Quotation not found');
    return q;
  }

  async adminView(id: number): Promise<AdminQuote> {
    await this.expireDue();
    const q = await this.row(id);
    const numberOf = (x: number | null) => (x ? this.db.selectFrom('quote_requests').select(['id', 'number']).where('id', '=', x).executeTakeFirst() : undefined);
    const [view, customer, events, adminInvoices, sample, copied] = await Promise.all([
      this.view(q, true),
      q.customer_id ? this.db.selectFrom('customers').selectAll().where('id', '=', q.customer_id).executeTakeFirst() : undefined,
      this.db.selectFrom('quote_events').selectAll().where('quote_request_id', '=', id).orderBy('id').execute(),
      this.invoices.forQuotes([id]),
      numberOf(q.sample_quote_id),
      numberOf(q.copied_from_id),
    ]);
    return {
      ...view,
      id: q.id,
      buyer: {
        customerId: q.customer_id, account: customer?.email ?? null, tier: customer ? tierOf(customer) : STANDARD_TIER, taxExempt: !!customer?.tax_exempt,
        email: q.guest_email ?? '', name: q.guest_name, company: q.guest_company, country: q.guest_country, phone: q.guest_phone,
      },
      locale: asLocale(q.locale), internalNote: q.internal_note, followUpOn: q.follow_up_on, followUpNote: q.follow_up_note, sampleQuote: sample ?? null, copiedFrom: copied ?? null,
      views: { count: q.view_count, firstAt: q.first_viewed_at?.toISOString() ?? null, lastAt: q.last_viewed_at?.toISOString() ?? null }, sourcePage: q.source_page, referrer: q.referrer,
      utm: parseJson<Record<string, string> | null>(q.utm, null), buyerUrl: buyerUrl(q),
      events: events.map((e): QuoteEventView => ({ id: e.id, actor: e.actor, admin: e.admin_name, type: e.type, data: parseJson<Record<string, unknown> | null>(e.data, null), createdAt: e.created_at.toISOString() })),
      adminInvoices,
    };
  }

  async list(q: { page: number; pageSize: number; q?: string; status?: QuoteStatus; customerId?: number; kind?: QuoteKind; view?: 'followup' | 'orders'; sentOnly?: boolean }): Promise<Page<AdminQuoteSummary>> {
    await this.expireDue();
    const now = today((await this.settings.site()).timezone);
    let query = this.db.selectFrom('quote_requests as q');
    if (q.status) query = query.where('q.status', '=', q.status);
    if (q.kind) query = query.where('q.kind', '=', q.kind);
    if (q.view === 'followup') query = query.where(await this.needsFollowUp());
    if (q.view === 'orders') query = query.where(openOrder);
    // A copy is the merchant's own preparation until it is sent.
    if (q.sentOnly) query = query.where((eb) => eb.or([eb('q.copied_from_id', 'is', null), eb('q.revision', '>', 0)]));
    if (q.customerId) query = query.where('q.customer_id', '=', q.customerId);
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      query = query.where((eb) => eb.or([eb('q.number', 'like', like), eb('q.guest_email', 'like', like), eb('q.guest_company', 'like', like), eb('q.guest_name', 'like', like)]));
    }
    const [rows, count] = await Promise.all([
      query
        .selectAll('q')
        .select(sql<number>`(SELECT COUNT(*) FROM quote_lines l WHERE l.quote_request_id = q.id)`.as('n'))
        .orderBy('q.id', 'desc')
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    const invoices = (await this.invoices.forQuotes(rows.map((r) => r.id))).filter((i) => i.type === 'proforma' && i.status === 'issued');
    return {
      data: rows.map((r) => {
        const pi = invoices.find((i) => i.quoteId === r.id);
        return {
          id: r.id, kind: r.kind, number: r.number, token: r.access_token, status: r.status, createdAt: r.created_at.toISOString(), currency: r.currency, total: r.total_amount,
          lineCount: Number(r.n), validUntil: r.valid_until, paymentStatus: pi?.paymentStatus ?? null, overdue: pi?.overdue ?? false,
          email: r.guest_email ?? '', company: r.guest_company, country: r.guest_country, followUpOn: r.follow_up_on, stage: r.status === 'accepted' ? r.stage : null, countered: isOpen(this.offer(r)),
          shipLate: r.status === 'accepted' && !!r.ship_on && r.ship_on < now && (!r.stage || r.stage === 'production'), viewCount: r.view_count, lastViewedAt: r.last_viewed_at?.toISOString() ?? null,
        };
      }),
      page: q.page, pageSize: q.pageSize, total: Number(count.n),
    };
  }

  async statusCounts(): Promise<Record<string, number>> {
    await this.expireDue();
    const rows = await this.db.selectFrom('quote_requests').select('status').select((eb) => eb.fn.countAll<number>().as('n')).groupBy('status').execute();
    const followup = await this.db.selectFrom('quote_requests as q').select((eb) => eb.fn.countAll<number>().as('n')).where(await this.needsFollowUp()).executeTakeFirstOrThrow();
    const orders = await this.db.selectFrom('quote_requests as q').select((eb) => eb.fn.countAll<number>().as('n')).where(openOrder).executeTakeFirstOrThrow();
    return { ...Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])), followup: Number(followup.n), orders: Number(orders.n) };
  }

  /** A customer's own list; a draft total is not theirs to see yet. */
  async forCustomer(customerId: number, page: number, pageSize: number): Promise<Page<QuoteSummary>> {
    const list = await this.list({ page, pageSize, customerId, sentOnly: true });
    return {
      ...list,
      data: list.data.map(({ email: _e, company: _c, country: _n, followUpOn: _f, countered: _o, shipLate: _l, viewCount: _v, lastViewedAt: _a, ...s }) => (s.status === 'pending' ? { ...s, total: null, validUntil: null } : s)),
    };
  }

  // ----------------------------------------------------------- merchant side

  private async lock(trx: Executor, id: number): Promise<QuoteRow> {
    const q = await trx.selectFrom('quote_requests').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!q) throw new NotFoundException('Quotation not found');
    return q;
  }

  /** Save a draft (only while pending) or send the quotation to the buyer. */
  async save(id: number, input: QuoteInput): Promise<void> {
    const site = await this.settings.site();
    if (input.send) {
      if (input.lines.some((l) => l.unitPrice === null)) throw new BadRequestException('Every line needs a unit price before the quotation can be sent');
      if (input.validUntil && input.validUntil < today(site.timezone)) throw new BadRequestException('The validity date is in the past');
    }
    const totals = computeTotals({
      currency: input.currency, taxInclusive: input.taxInclusive, discount: input.discount, freight: input.freight, duty: input.duty, credit: input.sampleQuoteId ? input.credit : null,
      lines: input.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice ?? '0', discount: l.unitPrice === null ? '0' : l.discount, taxRate: l.taxRate })),
    });
    const complete = input.lines.every((l) => l.unitPrice !== null);

    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      if (q.revision !== input.revision) throw new ConflictException('This quotation was changed in another window; reload it first');
      if (!input.send && q.status !== 'pending') throw new ConflictException('A quotation the customer has seen can only be changed by sending a new version');
      if (q.status === 'accepted') {
        const active = await trx.selectFrom('invoices').select('number').where('quote_request_id', '=', id).where('status', '=', 'issued').executeTakeFirst();
        if (active) throw new ConflictException(`${active.number} is issued for this quotation; void it before quoting again`);
        if (q.stage) throw new ConflictException('This order is already in progress; set it back to "not started" before quoting again');
      }
      if (input.sampleQuoteId) await this.assertCreditable(trx, q, input.sampleQuoteId, input.currency, totals.credit ?? '0');
      const before = await trx.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', id).execute();
      const byId = new Map(before.map((l) => [l.id, l]));
      if (input.lines.some((l) => l.id && !byId.has(l.id))) throw new BadRequestException('A line does not belong to this quotation');
      const changes: Change[] = before
        .filter((l) => !input.lines.some((x) => x.id === l.id))
        .map((l) => ({ item: l.product_name, field: 'line', from: `${l.qty} ${l.unit}`, to: '' }));
      const kept = input.lines.map((l) => l.id).filter((x): x is number => !!x);
      await trx.deleteFrom('quote_lines').where('quote_request_id', '=', id).$if(kept.length > 0, (d) => d.where('id', 'not in', kept)).execute();
      for (const [i, l] of input.lines.entries()) {
        const old = l.id ? byId.get(l.id) : undefined;
        const keep = (next: string | null | undefined, now: string | null | undefined) => (next === undefined ? now ?? null : next);
        const values = {
          product_name: l.productName, variant_name: keep(l.variantName, old?.variant_name), sku: keep(l.sku, old?.sku), unit: l.unit, qty: l.qty, quoted_unit_price: l.unitPrice,
          tax_rate: l.taxRate, line_discount_amount: l.discount ?? '0', note: keep(l.note, old?.note), amount: l.unitPrice === null ? null : totals.lines[i]!.amount, sort_order: i,
        };
        const { amount: _a, sort_order: _s, ...content } = values;
        if (l.id) changes.push(...diff(old!, content, l.productName));
        else changes.push({ item: l.productName, field: 'line', from: '', to: `${l.qty} ${l.unit}${l.unitPrice === null ? '' : ` @ ${Number(l.unitPrice)}`}` });
        if (l.id) await trx.updateTable('quote_lines').set(values).where('id', '=', l.id).execute();
        else await trx.insertInto('quote_lines').values({ ...values, quote_request_id: id, product_id: l.productId ?? null, variant_id: l.variantId ?? null, inquiry_unit_price: null }).execute();
      }
      const header = {
        currency: input.currency, incoterm: input.incoterm, destination: input.destination, tax_inclusive: input.taxInclusive ? 1 : 0,
        freight_amount: totals.freight, duty_amount: totals.duty, discount_amount: totals.discount, credit_amount: totals.credit ?? '0',
        valid_until: input.validUntil, seller_note: input.sellerNote, total_amount: complete ? totals.total : null,
      };
      // An amount that was never entered and zero mean the same.
      changes.push(...diff({ ...q, freight_amount: q.freight_amount ?? '0', duty_amount: q.duty_amount ?? '0' }, header));
      noteChanges(changes);
      await trx
        .updateTable('quote_requests')
        .set({
          ...header, subtotal_amount: totals.subtotal, tax_amount: totals.tax, sample_quote_id: input.sampleQuoteId, internal_note: input.internalNote,
          ...(input.send ? { status: 'quoted' as const, revision: q.revision + 1, quoted_at: new Date(), reminded_quoted_at: null, counter_offer: null, counter_answer: null, counter_answered_at: null, ship_on: null, arrive_on: null, carrier: null, tracking_number: null, tracking_url: null, progress_at: null, reminded_ship_on: null, view_count: 0, first_viewed_at: null, last_viewed_at: null } : {}),
        })
        .where('id', '=', id)
        .execute();
      if (!input.send) {
        if (changes.length) await addEvent(trx, id, 'merchant', 'draft_saved', { changes });
        return;
      }
      await addEvent(trx, id, 'merchant', 'quoted', { revision: q.revision + 1, total: formatMoney(totals.total, input.currency), ...(changes.length ? { changes } : {}) });
      const t = buyerText[asLocale(q.locale)];
      await this.mail.queue(trx, {
        to: q.guest_email ?? '', quoteId: id,
        replyTo: site.contactEmail || site.notifyEmail,
        subject: `${t.quoted(q.number)} — ${site.siteName}`,
        html: layout({
          siteName: site.siteName, heading: t.quoted(q.number), paragraphs: [t.quotedBody],
          rows: [[t.total, formatMoney(totals.total, input.currency)], [t.validUntil, input.validUntil ?? '']], button: { label: t.view, url: buyerUrl(q) },
        }),
      });
    });
  }

  // --------------------------------------------------------------- samples

  /** Accepted sample orders of the same buyer that no other quotation credits. */
  async sampleCredits(id: number): Promise<SampleCredit[]> {
    const q = await this.row(id);
    const rows = await this.db
      .selectFrom('quote_requests as s')
      .selectAll('s')
      .where('s.kind', '=', 'sample')
      .where('s.status', '=', 'accepted')
      .where('s.total_amount', '>', '0')
      .where('s.id', '!=', id)
      .where((eb) => eb.or([eb('s.guest_email', '=', q.guest_email ?? ''), ...(q.customer_id ? [eb('s.customer_id', '=', q.customer_id)] : [])]))
      .where(({ not, exists, selectFrom }) =>
        not(exists(selectFrom('quote_requests as o').select('o.id').whereRef('o.sample_quote_id', '=', 's.id').where('o.id', '!=', id).where('o.status', 'not in', ['declined', 'expired']))))
      .orderBy('s.id', 'desc')
      .execute();
    const invoices = (await this.invoices.forQuotes(rows.map((r) => r.id))).filter((i) => i.type === 'proforma' && i.status === 'issued');
    return rows.map((r) => ({
      id: r.id, number: r.number, currency: r.currency, total: r.total_amount!, goods: subMoney(r.subtotal_amount ?? '0', r.discount_amount),
      paymentStatus: invoices.find((i) => i.quoteId === r.id)?.paymentStatus ?? null,
    }));
  }

  /** Locks the sample order, so two quotations cannot both credit it. */
  private async assertCreditable(trx: Executor, q: QuoteRow, sampleId: number, currency: string, credit: Money): Promise<void> {
    const s = await trx.selectFrom('quote_requests').selectAll().where('id', '=', sampleId).forUpdate().executeTakeFirst();
    const sameBuyer = !!s && (s.guest_email === q.guest_email || (!!q.customer_id && s.customer_id === q.customer_id));
    if (!s || s.kind !== 'sample' || s.status !== 'accepted' || s.id === q.id || !sameBuyer) throw new BadRequestException('Only an accepted sample order of this customer can be credited');
    if (s.currency !== currency) throw new BadRequestException(`The sample order is in ${s.currency}; quote in the same currency to credit it`);
    if (compareMoney(credit, s.total_amount ?? '0') > 0) throw new BadRequestException(`At most ${formatMoney(s.total_amount, s.currency)} can be credited`);
    const other = await trx
      .selectFrom('quote_requests').select('number').where('sample_quote_id', '=', sampleId).where('id', '!=', q.id).where('status', 'not in', ['declined', 'expired']).executeTakeFirst();
    if (other) throw new ConflictException(`This sample order is already credited on ${other.number}`);
  }

  // ------------------------------------------------------------- follow-ups

  private async dueRules() {
    const site = await this.settings.site();
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    return {
      now: today(site.timezone),
      pending: site.pendingReminderDays ? ago(site.pendingReminderDays) : null,
      quoted: site.quotedReminderDays ? ago(site.quotedReminderDays) : null,
    };
  }

  /** Not quoted in time, not answered in time, a date the merchant set, or an overdue payment. Alias `q`. */
  private async needsFollowUp() {
    const { now, pending, quoted } = await this.dueRules();
    // A callback, because Kysely expressions cannot be returned from async functions.
    return () => sql<boolean>`(
      ${pending ? sql`(q.status = 'pending' AND q.created_at <= ${pending}) OR` : sql``}
      ${quoted ? sql`(q.status = 'quoted' AND COALESCE(q.counter_answered_at, q.quoted_at) <= ${quoted}) OR` : sql``}
      (q.status = 'quoted' AND q.counter_offer IS NOT NULL AND q.counter_answered_at IS NULL)
      OR (q.status = 'accepted' AND q.ship_on < ${now} AND COALESCE(q.stage, 'production') = 'production')
      OR q.follow_up_on <= ${now}
      OR EXISTS (
        SELECT 1 FROM invoices i JOIN payment_terms t ON t.invoice_id = i.id
        WHERE i.quote_request_id = q.id AND i.status = 'issued' AND t.status <> 'paid' AND t.due_date < ${now}
      ))`;
  }

  async setFollowUp(id: number, on: string | null, note: string | null): Promise<void> {
    await this.row(id);
    await this.db.updateTable('quote_requests').set({ follow_up_on: on, follow_up_note: note, reminded_follow_up_on: null }).where('id', '=', id).execute();
  }

  /** One mail listing everything newly due; overdue payments have their own reminder. */
  async sendFollowUps(): Promise<number> {
    await this.expireDue();
    const site = await this.settings.site();
    const { now, pending, quoted } = await this.dueRules();
    const rows = await this.db
      .selectFrom('quote_requests')
      .selectAll()
      .where((eb) =>
        eb.or([
          ...(pending ? [eb.and([eb('status', '=', 'pending'), eb('created_at', '<=', pending), eb('reminded_pending_at', 'is', null)])] : []),
          ...(quoted ? [eb.and([eb('status', '=', 'quoted'), eb(eb.fn.coalesce('counter_answered_at', 'quoted_at'), '<=', quoted), eb('reminded_quoted_at', 'is', null)])] : []),
          eb.and([eb('follow_up_on', '<=', now), eb('reminded_follow_up_on', 'is', null)]),
          eb.and([eb('status', '=', 'accepted'), eb('ship_on', '<', now), eb('reminded_ship_on', 'is', null), eb.or([eb('stage', 'is', null), eb('stage', '=', 'production')])]),
        ]),
      )
      .orderBy('id')
      .limit(100)
      .execute();
    if (!rows.length) return 0;
    const lines = rows.map((q): [string, string] => {
      const why = q.follow_up_on && q.follow_up_on <= now && !q.reminded_follow_up_on
        ? `跟进 / Follow up${q.follow_up_note ? `: ${q.follow_up_note}` : ''}`
        : q.status === 'accepted' ? `计划 ${q.ship_on} 发货，尚未发货 / Planned to ship ${q.ship_on}, not shipped yet`
        : q.status === 'pending' ? '尚未报价 / Not quoted yet' : isOpen(this.offer(q)) ? '客户已还价，待回复 / Counter-offer to answer' : '客户未回复 / No answer yet';
      return [q.number, `${q.guest_company ?? q.guest_email ?? ''} · ${why}`];
    });
    const heading = `${rows.length} 张询价单需要跟进 / Quotations to follow up: ${rows.length}`;
    await this.db.transaction().execute(async (trx) => {
      for (const q of rows) {
        await trx
          .updateTable('quote_requests')
          .set({
            ...(q.status === 'pending' && pending && q.created_at <= pending ? { reminded_pending_at: new Date() } : {}),
            ...(q.status === 'quoted' && quoted && (q.counter_answered_at ?? q.quoted_at ?? new Date()) <= quoted ? { reminded_quoted_at: new Date() } : {}),
            ...(q.status === 'accepted' && q.ship_on && q.ship_on < now && (!q.stage || q.stage === 'production') ? { reminded_ship_on: q.ship_on } : {}),
            ...(q.follow_up_on && q.follow_up_on <= now ? { reminded_follow_up_on: q.follow_up_on } : {}),
          })
          .where('id', '=', q.id)
          .execute();
      }
      await this.mail.queue(trx, {
        to: site.notifyEmail,
        subject: heading,
        html: layout({ siteName: site.siteName, heading, paragraphs: [], rows: lines, button: { label: '查看 / Open', url: `${env.appUrl}/admin/quotes?view=followup` } }),
      });
    });
    return rows.length;
  }

  async setInternalNote(id: number, note: string | null): Promise<void> {
    await this.row(id);
    await this.db.updateTable('quote_requests').set({ internal_note: note }).where('id', '=', id).execute();
  }

  // -------------------------------------------------------------- responses

  /** Buyer answers through the link; `revision` proves which prices they saw. */
  async respond(token: string, answer: 'accepted' | 'declined', revision: number, reason: string | null): Promise<void> {
    const q = await this.byToken(token);
    await this.close(q.id, answer, 'customer', revision, reason);
  }

  /**
   * The buyer proposes other quantities or prices. The quotation stays open: they can still accept it,
   * and only a new revision from the merchant changes it. A second offer replaces the first.
   */
  async counter(token: string, input: { revision: number; note: string | null; lines: Array<{ lineId: number; qty: number; unitPrice: Money }> }): Promise<void> {
    const { id } = await this.byToken(token);
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      if (q.status !== 'quoted') throw new ConflictException({ message: `This quotation is ${q.status} and can no longer be answered`, code: 'not_open' });
      if (input.revision !== q.revision) throw new ConflictException({ message: 'The quotation was updated; please review the new version', code: 'revised' });
      const lines = await trx.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', id).orderBy('sort_order').execute();
      const wanted = new Map(input.lines.map((l) => [l.lineId, l]));
      if (wanted.size !== input.lines.length || input.lines.some((l) => !lines.some((x) => x.id === l.lineId))) throw new BadRequestException('A line does not belong to this quotation');
      const offer: StoredOffer = {
        revision: q.revision, at: new Date().toISOString(), note: input.note,
        lines: lines.map((l) => ({ lineId: l.id, qty: wanted.get(l.id)?.qty ?? l.qty, unitPrice: wanted.get(l.id)?.unitPrice ?? l.quoted_unit_price! })),
      };
      const changes = lines.flatMap((l, i) => diff(l, { qty: offer.lines[i]!.qty, quoted_unit_price: offer.lines[i]!.unitPrice }, [l.product_name, l.variant_name].filter(Boolean).join(' / ')));
      if (!changes.length && !input.note) throw new BadRequestException({ message: 'Change a price or quantity, or write a message', code: 'counter_empty' });
      await trx.updateTable('quote_requests').set({ counter_offer: toJson(offer), counter_answer: null, counter_answered_at: null }).where('id', '=', id).execute();
      await addEvent(trx, id, 'customer', 'countered', { revision: q.revision, ...(input.note ? { reason: input.note } : {}), ...(changes.length ? { changes } : {}) });
      const heading = `客户还价 / Counter-offer: ${q.number}`;
      const text = (c: Change) => `${c.item} · ${c.field === 'qty' ? '数量 / Qty' : `单价 / Price (${q.currency})`}: ${c.from} → ${c.to}`;
      await this.mail.queue(trx, {
        to: site.notifyEmail, replyTo: q.guest_email, subject: `${heading} (${q.guest_company ?? q.guest_email ?? ''})`,
        html: layout({ siteName: site.siteName, heading, paragraphs: [changes.map(text).join('\n'), input.note ?? ''], rows: [['Customer', q.guest_company ?? q.guest_email ?? '']], button: { label: '去处理 / Answer', url: `${env.appUrl}/admin/quotes/${id}` } }),
      });
    });
  }

  /** Turns the buyer's offer down; the quotation stays open as it is. `at` names the offer that was read. */
  async keepPrices(id: number, at: string, note: string | null): Promise<void> {
    await this.expireDue();
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      const offer = this.offer(q);
      if (q.status !== 'quoted' || !isOpen(offer)) throw new ConflictException('There is no counter-offer to answer');
      if (offer!.at !== at) throw new ConflictException('The customer sent a new offer in the meantime; reload the page');
      // Waiting for the buyer starts again from today.
      await trx.updateTable('quote_requests').set({ counter_answer: note, counter_answered_at: new Date(), reminded_quoted_at: null }).where('id', '=', id).execute();
      await addEvent(trx, id, 'merchant', 'counter_declined', note ? { reason: note } : undefined);
      const t = buyerText[asLocale(q.locale)];
      await this.mail.queue(trx, {
        to: q.guest_email ?? '', quoteId: id, replyTo: site.contactEmail || site.notifyEmail, subject: `${t.kept(q.number)} — ${site.siteName}`,
        html: layout({
          siteName: site.siteName, heading: t.kept(q.number), paragraphs: [t.keptBody, note ?? ''],
          rows: [[t.total, formatMoney(q.total_amount, q.currency)], [t.validUntil, q.valid_until ?? '']], button: { label: t.view, url: buyerUrl(q) },
        }),
      });
    });
  }

  /** What staff know about an accepted order. The buyer sees it on the quotation page and, if asked for, gets a mail. */
  async setProgress(id: number, p: Omit<OrderProgress, 'updatedAt'>, notify: boolean): Promise<void> {
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      if (q.status !== 'accepted') throw new ConflictException('Only an accepted order has a progress');
      const next = { stage: p.stage, ship_on: p.shipOn, arrive_on: p.arriveOn, carrier: p.carrier, tracking_number: p.trackingNumber, tracking_url: p.trackingUrl };
      const changes = diff(q, next);
      noteChanges(changes);
      if (changes.length) {
        await trx.updateTable('quote_requests').set({ ...next, progress_at: new Date(), ...(p.shipOn !== q.ship_on ? { reminded_ship_on: null } : {}) }).where('id', '=', id).execute();
        await addEvent(trx, id, 'merchant', 'progress', { stage: p.stage, notified: notify, changes });
      }
      if (!notify) return;
      const t = buyerText[asLocale(q.locale)];
      const heading = p.stage ? t.stage[p.stage](q.number) : t.orderUpdate(q.number);
      const left = p.stage === 'shipped' || p.stage === 'completed';
      await this.mail.queue(trx, {
        to: q.guest_email ?? '', quoteId: id, replyTo: site.contactEmail || site.notifyEmail, subject: `${heading} — ${site.siteName}`,
        html: layout({
          siteName: site.siteName, heading, paragraphs: [t.orderBody],
          rows: [[left ? t.shippedOn : t.shipOn, p.shipOn ?? ''], [t.arriveOn, p.stage === 'completed' ? '' : p.arriveOn ?? ''], [t.carrier, p.carrier ?? ''], [t.tracking, p.trackingNumber || p.trackingUrl || '', p.trackingUrl ?? undefined]],
          button: { label: t.viewOrder, url: buyerUrl(q) },
        }),
      });
    });
  }

  /** The buyer's browser shows the open quotation. Sent by the page itself, so link previews and mail scanners do not count. */
  async seen(token: string, revision: number): Promise<void> {
    const { id } = await this.byToken(token);
    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      if (q.status !== 'quoted' || q.revision !== revision) return;
      const now = new Date();
      if (q.last_viewed_at && now.getTime() - q.last_viewed_at.getTime() < VISIT_MS) return;
      await trx.updateTable('quote_requests').set({ view_count: q.view_count + 1, first_viewed_at: q.first_viewed_at ?? now, last_viewed_at: now }).where('id', '=', id).execute();
      if (!q.view_count) await addEvent(trx, id, 'customer', 'viewed', { revision });
    });
  }

  /** A new draft for the same buyer with the same lines and prices, for repeat orders. Sample credits are not repeated. */
  async copy(id: number): Promise<number> {
    const site = await this.settings.site();
    return this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      const lines = await trx.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', id).orderBy('sort_order').execute();
      const totals = computeTotals({
        currency: q.currency, taxInclusive: !!q.tax_inclusive, discount: q.discount_amount, freight: q.freight_amount, duty: q.duty_amount, credit: null,
        lines: lines.map((l) => ({ qty: l.qty, unitPrice: l.quoted_unit_price ?? '0', discount: l.quoted_unit_price === null ? '0' : l.line_discount_amount, taxRate: l.tax_rate })),
      });
      const day = today(site.timezone);
      const number = await nextNumber(trx, 'Q', day.slice(0, 4));
      const r = await trx
        .insertInto('quote_requests')
        .values({
          number, kind: q.kind, customer_id: q.customer_id, guest_email: q.guest_email, guest_name: q.guest_name, guest_company: q.guest_company, guest_country: q.guest_country, guest_phone: q.guest_phone,
          access_token: newToken(), currency: q.currency, incoterm: q.incoterm, destination: q.destination, delivery_request: null, tax_inclusive: q.tax_inclusive,
          freight_amount: totals.freight, duty_amount: totals.duty, subtotal_amount: totals.subtotal, discount_amount: totals.discount, tax_amount: totals.tax,
          total_amount: lines.every((l) => l.quoted_unit_price !== null) ? totals.total : null, valid_until: addDays(day, 14),
          note: null, seller_note: q.seller_note, internal_note: null, source_page: null, referrer: null, utm: null, locale: q.locale, copied_from_id: q.id,
        })
        .executeTakeFirstOrThrow();
      const copyId = Number(r.insertId);
      await trx
        .insertInto('quote_lines')
        .values(lines.map((l, i) => ({
          quote_request_id: copyId, product_id: l.product_id, variant_id: l.variant_id, product_name: l.product_name, variant_name: l.variant_name, sku: l.sku, qty: l.qty, unit: l.unit,
          inquiry_unit_price: null, quoted_unit_price: l.quoted_unit_price, tax_rate: l.tax_rate, line_discount_amount: l.line_discount_amount, note: l.note, amount: l.quoted_unit_price === null ? null : totals.lines[i]!.amount, sort_order: i,
        })))
        .execute();
      await addEvent(trx, copyId, 'merchant', 'copied', { number: q.number });
      return copyId;
    });
  }

  /** Merchant records an answer received by phone or email, or turns an inquiry down. */
  async mark(id: number, answer: 'accepted' | 'declined', reason: string | null): Promise<void> {
    await this.expireDue();
    await this.close(id, answer, 'merchant', null, reason);
  }

  private async close(id: number, answer: 'accepted' | 'declined', actor: 'customer' | 'merchant', revision: number | null, reason: string | null): Promise<void> {
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      const turnDown = actor === 'merchant' && answer === 'declined' && q.status === 'pending';
      if (q.status !== 'quoted' && !turnDown) throw new ConflictException({ message: `This quotation is ${q.status} and can no longer be answered`, code: 'not_open' });
      if (revision !== null && revision !== q.revision) {
        throw new ConflictException({ message: 'The quotation was updated; please review the new version', code: 'revised' });
      }
      await trx.updateTable('quote_requests').set({ status: answer, counter_offer: null }).where('id', '=', id).execute();
      await addEvent(trx, id, actor, answer, { ...(reason ? { reason } : {}), ...(q.total_amount && !turnDown ? { total: formatMoney(q.total_amount, q.currency) } : {}) });
      if (actor === 'customer') {
        const heading = answer === 'accepted' ? `报价已接受 / Quotation accepted: ${q.number}` : `报价被拒绝 / Quotation declined: ${q.number}`;
        await this.mail.queue(trx, {
          to: site.notifyEmail,
          replyTo: q.guest_email,
          subject: heading,
          html: layout({
            siteName: site.siteName, heading, paragraphs: [reason ?? ''],
            rows: [['Customer', q.guest_company ?? q.guest_email ?? ''], ['Total', q.total_amount ? formatMoney(q.total_amount, q.currency) : '']],
            button: { label: '打开 / Open', url: `${env.appUrl}/admin/quotes/${id}` },
          }),
        });
      }
    });
  }
}
