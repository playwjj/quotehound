import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type Selectable } from 'kysely';
import {
  computeTotals, formatMoney,
  type AdminQuote, type AdminQuoteSummary, type BuyerQuote, type Locale, type Money, type Page, type QuoteEventView, type QuoteLineView, type QuoteStatus, type QuoteSummary,
} from '@quotehound/shared';
import { STANDARD_TIER } from '@quotehound/shared';
import { tierOf, type Customer } from '../auth/sessions';
import { canSeePrice, CatalogService } from '../catalog/catalog.service';
import { asLocale, escapeLike, newToken, nextNumber, parseJson, toJson, today, translated } from '../common/util';
import { DB, type Db, type Executor, type QuoteLinesTable, type QuoteRequestsTable } from '../db/database';
import { env } from '../env';
import { addEvent, buyerUrl, InvoicesService } from '../invoices/invoices.service';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { priceAt, priceKey, PricingService } from '../pricing/pricing.service';
import { SettingsService } from '../settings/settings.service';

type QuoteRow = Selectable<QuoteRequestsTable>;
type LineRow = Selectable<QuoteLinesTable>;

export interface InquiryInput {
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

export interface QuoteInput {
  currency: string;
  incoterm: string | null;
  destination: string | null;
  taxInclusive: boolean;
  discount: Money | null;
  freight: Money | null;
  duty: Money | null;
  validUntil: string | null;
  sellerNote: string | null;
  internalNote: string | null;
  lines: Array<{
    id?: number | null;
    productId?: number | null;
    variantId?: number | null;
    productName: string;
    variantName: string | null;
    sku: string | null;
    unit: string;
    qty: number;
    unitPrice: Money | null;
    discount: Money | null;
    taxRate: string;
    note: string | null;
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
      if (item.qty < product.moq) {
        throw new BadRequestException({ message: `The minimum order for "${product.name}" is ${product.moq} ${product.unit}`, code: 'below_moq', slug: item.slug, moq: product.moq });
      }
      return { product, variant, qty: item.qty, note: item.note };
    });
    const keys = lines.map((l) => priceKey({ productId: l.product.id, variantId: l.variant?.id }));
    if (new Set(keys).size !== keys.length) throw new BadRequestException('Each product may appear only once');

    const prices = await this.pricing.resolve(
      lines.filter((l) => canSeePrice(l.product, viewer)).map((l) => ({ productId: l.product.id, variantId: l.variant?.id })),
      tierOf(viewer),
    );
    const shown = keys.map((k, i) => priceAt(prices.get(k) ?? [], lines[i]!.qty));
    const token = newToken();
    const number = await this.db.transaction().execute(async (trx) => {
      const no = await nextNumber(trx, 'Q', today(site.timezone).slice(0, 4));
      const r = await trx
        .insertInto('quote_requests')
        .values({
          number: no, customer_id: viewer?.id ?? null, guest_email: input.email, guest_name: input.name, guest_company: input.company,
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
      await this.mail.queue(trx, {
        to: input.email,
        replyTo: site.contactEmail || site.notifyEmail,
        subject: `${t.received(no)} — ${site.siteName}`,
        html: layout({ siteName: site.siteName, heading: t.received(no), paragraphs: [t.receivedBody], button: { label: t.view, url: buyerUrl({ locale: input.locale, access_token: token }) } }),
      });
      await this.mail.queue(trx, {
        to: site.notifyEmail,
        replyTo: input.email,
        subject: `新询价 / New inquiry ${no}: ${input.company ?? input.email}`,
        html: layout({
          siteName: site.siteName,
          heading: `新询价 / New inquiry ${no}`,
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

  /** `draft` also shows prices the merchant saved but has not sent. */
  private async view(q: QuoteRow, draft: boolean): Promise<BuyerQuote> {
    const [lines, invoices] = await Promise.all([
      this.db.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', q.id).orderBy('sort_order').execute(),
      this.invoices.forBuyer(q.id),
    ]);
    const open = draft || (q.status !== 'pending' && q.revision > 0);
    return {
      number: q.number, token: q.access_token, revision: q.revision, status: q.status, createdAt: q.created_at.toISOString(), currency: q.currency,
      incoterm: q.incoterm, destination: q.destination, deliveryRequest: q.delivery_request, note: q.note,
      sellerNote: open ? q.seller_note : null, validUntil: open ? q.valid_until : null, taxInclusive: !!q.tax_inclusive,
      lines: lines.map((l) => this.lineView(l, open)),
      totals: open && q.total_amount !== null
        ? {
            subtotal: q.subtotal_amount ?? '0.0000', discount: q.discount_amount, tax: q.tax_amount,
            freight: q.freight_amount ?? '0.0000', duty: q.duty_amount ?? '0.0000', total: q.total_amount,
          }
        : null,
      invoices,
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
    if (!q) throw new NotFoundException('Quote not found');
    return q;
  }

  async adminView(id: number): Promise<AdminQuote> {
    await this.expireDue();
    const q = await this.row(id);
    const [view, customer, events, adminInvoices] = await Promise.all([
      this.view(q, true),
      q.customer_id ? this.db.selectFrom('customers').selectAll().where('id', '=', q.customer_id).executeTakeFirst() : undefined,
      this.db.selectFrom('quote_events').selectAll().where('quote_request_id', '=', id).orderBy('id').execute(),
      this.invoices.forQuotes([id]),
    ]);
    return {
      ...view,
      id: q.id,
      buyer: {
        customerId: q.customer_id, tier: customer ? tierOf(customer) : STANDARD_TIER, taxExempt: !!customer?.tax_exempt,
        email: q.guest_email ?? '', name: q.guest_name, company: q.guest_company, country: q.guest_country, phone: q.guest_phone,
      },
      locale: asLocale(q.locale), internalNote: q.internal_note, sourcePage: q.source_page, referrer: q.referrer,
      utm: parseJson<Record<string, string> | null>(q.utm, null), buyerUrl: buyerUrl(q),
      events: events.map((e): QuoteEventView => ({ id: e.id, actor: e.actor, type: e.type, data: parseJson<Record<string, unknown> | null>(e.data, null), createdAt: e.created_at.toISOString() })),
      adminInvoices,
    };
  }

  async list(q: { page: number; pageSize: number; q?: string; status?: QuoteStatus; customerId?: number }): Promise<Page<AdminQuoteSummary>> {
    await this.expireDue();
    let query = this.db.selectFrom('quote_requests as q');
    if (q.status) query = query.where('q.status', '=', q.status);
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
          id: r.id, number: r.number, token: r.access_token, status: r.status, createdAt: r.created_at.toISOString(), currency: r.currency, total: r.total_amount,
          lineCount: Number(r.n), validUntil: r.valid_until, paymentStatus: pi?.paymentStatus ?? null, overdue: pi?.overdue ?? false,
          email: r.guest_email ?? '', company: r.guest_company, country: r.guest_country,
        };
      }),
      page: q.page, pageSize: q.pageSize, total: Number(count.n),
    };
  }

  async statusCounts(): Promise<Record<string, number>> {
    await this.expireDue();
    const rows = await this.db.selectFrom('quote_requests').select('status').select((eb) => eb.fn.countAll<number>().as('n')).groupBy('status').execute();
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  }

  /** A customer's own list; a draft total is not theirs to see yet. */
  async forCustomer(customerId: number, page: number, pageSize: number): Promise<Page<QuoteSummary>> {
    const list = await this.list({ page, pageSize, customerId });
    return {
      ...list,
      data: list.data.map(({ email: _e, company: _c, country: _n, ...s }) => (s.status === 'pending' ? { ...s, total: null, validUntil: null } : s)),
    };
  }

  // ----------------------------------------------------------- merchant side

  private async lock(trx: Executor, id: number): Promise<QuoteRow> {
    const q = await trx.selectFrom('quote_requests').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!q) throw new NotFoundException('Quote not found');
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
      currency: input.currency, taxInclusive: input.taxInclusive, discount: input.discount, freight: input.freight, duty: input.duty,
      lines: input.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice ?? '0', discount: l.unitPrice === null ? '0' : l.discount, taxRate: l.taxRate })),
    });
    const complete = input.lines.every((l) => l.unitPrice !== null);

    await this.db.transaction().execute(async (trx) => {
      const q = await this.lock(trx, id);
      if (q.revision !== input.revision) throw new ConflictException('This quotation was changed in another window; reload it first');
      if (!input.send && q.status !== 'pending') throw new ConflictException('A quotation the buyer has seen can only be changed by sending a new revision');
      if (q.status === 'accepted') {
        const active = await trx.selectFrom('invoices').select('number').where('quote_request_id', '=', id).where('status', '=', 'issued').executeTakeFirst();
        if (active) throw new ConflictException(`${active.number} is issued for this quotation; void it before quoting again`);
      }
      const before = await trx.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', id).execute();
      const byId = new Map(before.map((l) => [l.id, l]));
      if (input.lines.some((l) => l.id && !byId.has(l.id))) throw new BadRequestException('A line does not belong to this quotation');
      const kept = input.lines.map((l) => l.id).filter((x): x is number => !!x);
      await trx.deleteFrom('quote_lines').where('quote_request_id', '=', id).$if(kept.length > 0, (d) => d.where('id', 'not in', kept)).execute();
      for (const [i, l] of input.lines.entries()) {
        const values = {
          product_name: l.productName, variant_name: l.variantName, sku: l.sku, unit: l.unit, qty: l.qty, quoted_unit_price: l.unitPrice,
          tax_rate: l.taxRate, line_discount_amount: l.discount ?? '0', note: l.note, amount: l.unitPrice === null ? null : totals.lines[i]!.amount, sort_order: i,
        };
        if (l.id) await trx.updateTable('quote_lines').set(values).where('id', '=', l.id).execute();
        else await trx.insertInto('quote_lines').values({ ...values, quote_request_id: id, product_id: l.productId ?? null, variant_id: l.variantId ?? null, inquiry_unit_price: null }).execute();
      }
      await trx
        .updateTable('quote_requests')
        .set({
          currency: input.currency, incoterm: input.incoterm, destination: input.destination, tax_inclusive: input.taxInclusive ? 1 : 0,
          freight_amount: totals.freight, duty_amount: totals.duty, discount_amount: totals.discount, subtotal_amount: totals.subtotal, tax_amount: totals.tax,
          total_amount: complete ? totals.total : null, valid_until: input.validUntil, seller_note: input.sellerNote, internal_note: input.internalNote,
          ...(input.send ? { status: 'quoted' as const, revision: q.revision + 1 } : {}),
        })
        .where('id', '=', id)
        .execute();
      if (!input.send) return;
      await addEvent(trx, id, 'merchant', 'quoted', { revision: q.revision + 1, total: formatMoney(totals.total, input.currency) });
      const t = buyerText[asLocale(q.locale)];
      await this.mail.queue(trx, {
        to: q.guest_email ?? '',
        replyTo: site.contactEmail || site.notifyEmail,
        subject: `${t.quoted(q.number)} — ${site.siteName}`,
        html: layout({
          siteName: site.siteName, heading: t.quoted(q.number), paragraphs: [t.quotedBody],
          rows: [[t.total, formatMoney(totals.total, input.currency)], [t.validUntil, input.validUntil ?? '']], button: { label: t.view, url: buyerUrl(q) },
        }),
      });
    });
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
      await trx.updateTable('quote_requests').set({ status: answer }).where('id', '=', id).execute();
      await addEvent(trx, id, actor, answer, { ...(reason ? { reason } : {}), ...(q.total_amount && !turnDown ? { total: formatMoney(q.total_amount, q.currency) } : {}) });
      if (actor === 'customer') {
        const heading = answer === 'accepted' ? `报价已接受 / Quotation accepted: ${q.number}` : `报价被拒绝 / Quotation declined: ${q.number}`;
        await this.mail.queue(trx, {
          to: site.notifyEmail,
          replyTo: q.guest_email,
          subject: heading,
          html: layout({
            siteName: site.siteName, heading, paragraphs: [reason ?? ''],
            rows: [['Buyer', q.guest_company ?? q.guest_email ?? ''], ['Total', q.total_amount ? formatMoney(q.total_amount, q.currency) : '']],
            button: { label: '打开 / Open', url: `${env.appUrl}/admin/quotes/${id}` },
          }),
        });
      }
    });
  }
}
