import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type Selectable } from 'kysely';
import {
  addMoney, compareMoney, formatMoney, fromUnits, splitTerms, subMoney, toUnits,
  type AdminInvoice, type AdminInvoiceSummary, type BuyerInvoice, type CustomsLine, type InvoiceSnapshot, type InvoiceType,
  type Money, type Page, type PaymentStatus, type PaymentTermView, type TermInput,
} from '@quotehound/shared';
import { currentAdmin } from '../auth/audit';
import { asLocale, addDays, escapeLike, nextNumber, parseJson, toJson, today } from '../common/util';
import { DB, type Db, type Executor, type InvoicesTable, type QuoteRequestsTable } from '../db/database';
import { env } from '../env';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { SettingsService } from '../settings/settings.service';

type QuoteRow = Selectable<QuoteRequestsTable>;
type InvoiceRow = Selectable<InvoicesTable>;

export interface PaymentInput {
  termId: number;
  amount: Money;
  currency: string;
  appliedAmount: Money | null;
  paidAt: string;
  reference: string | null;
  note: string | null;
  attachmentId: number | null;
  notifyBuyer: boolean;
}

export interface PaymentState {
  terms: PaymentTermView[];
  paid: Money;
  status: PaymentStatus | null;
  overdue: boolean;
}

export const buyerUrl = (q: Pick<QuoteRow, 'locale' | 'access_token'>): string => `${env.appUrl}/${asLocale(q.locale)}/quotes/${q.access_token}`;

function statusOf(amount: Money, paid: Money): PaymentStatus {
  return toUnits(paid) <= 0n ? 'unpaid' : compareMoney(paid, amount) >= 0 ? 'paid' : 'partial';
}

export async function addEvent(db: Executor, quoteId: number, actor: 'customer' | 'merchant' | 'system', type: string, data?: Record<string, unknown>): Promise<void> {
  const by = actor === 'merchant' ? currentAdmin() : null;
  await db.insertInto('quote_events').values({ quote_request_id: quoteId, actor, admin_id: by?.id, admin_name: by?.name, type, data: toJson(data) }).execute();
}

@Injectable()
export class InvoicesService {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly mail: MailService) {}

  /** Terms with what was paid on them, per invoice. */
  async paymentStates(invoiceIds: number[], db: Executor = this.db): Promise<Map<number, PaymentState>> {
    const out = new Map<number, PaymentState>();
    if (!invoiceIds.length) return out;
    const [rows, site] = await Promise.all([
      db
        .selectFrom('payment_terms as t')
        .leftJoin('payments as p', 'p.payment_term_id', 't.id')
        .select(['t.id', 't.invoice_id', 't.label', 't.amount', 't.due_date', 't.sort_order'])
        .select(sql<string>`COALESCE(SUM(p.applied_amount), 0)`.as('paid'))
        .where('t.invoice_id', 'in', invoiceIds)
        .groupBy(['t.id', 't.invoice_id', 't.label', 't.amount', 't.due_date', 't.sort_order'])
        .orderBy('t.sort_order')
        .execute(),
      this.settings.site(),
    ]);
    const now = today(site.timezone);
    for (const r of rows) {
      const state = out.get(r.invoice_id) ?? { terms: [], paid: '0.0000', status: null, overdue: false };
      const paid = fromUnits(toUnits(r.paid));
      const status = statusOf(r.amount, paid);
      const overdue = status !== 'paid' && r.due_date !== null && r.due_date < now;
      state.terms.push({ id: r.id, label: r.label, amount: r.amount, paid, dueDate: r.due_date, status, overdue });
      state.paid = addMoney(state.paid, paid);
      state.overdue ||= overdue;
      out.set(r.invoice_id, state);
    }
    for (const s of out.values()) s.status = statusOf(addMoney(...s.terms.map((t) => t.amount)), s.paid);
    return out;
  }

  private summary(r: InvoiceRow, state?: PaymentState): AdminInvoiceSummary {
    const snap = parseJson<InvoiceSnapshot>(r.snapshot, null as never);
    return {
      id: r.id, quoteId: r.quote_request_id, type: r.type, status: r.status, number: r.number,
      company: snap.buyer.company || snap.buyer.name || null, email: snap.buyer.email, currency: r.currency, total: r.total_amount,
      paid: state?.paid ?? '0.0000',
      // Payments are tracked on the proforma; a void document owes nothing.
      paymentStatus: r.status === 'issued' ? (state?.status ?? null) : null,
      overdue: r.status === 'issued' && !!state?.overdue,
      issuedAt: r.issued_at.toISOString(),
    };
  }

  async list(q: { page: number; pageSize: number; q?: string; type?: InvoiceType; payment?: 'open' | 'overdue' | 'paid' }): Promise<Page<AdminInvoiceSummary>> {
    const now = today((await this.settings.site()).timezone);
    let query = this.db.selectFrom('invoices as i');
    if (q.type) query = query.where('i.type', '=', q.type);
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      query = query.where((eb) => eb.or([
        eb('i.number', 'like', like),
        sql<boolean>`JSON_VALUE(i.snapshot, '$.buyer.company') LIKE ${like}`,
        sql<boolean>`JSON_VALUE(i.snapshot, '$.buyer.email') LIKE ${like}`,
      ]));
    }
    if (q.payment) {
      const open = sql<boolean>`EXISTS (SELECT 1 FROM payment_terms t WHERE t.invoice_id = i.id AND t.status <> 'paid')`;
      query = query.where('i.type', '=', 'proforma').where('i.status', '=', 'issued').where(
        q.payment === 'open' ? open
          : q.payment === 'paid' ? sql<boolean>`NOT ${open}`
            : sql<boolean>`EXISTS (SELECT 1 FROM payment_terms t WHERE t.invoice_id = i.id AND t.status <> 'paid' AND t.due_date < ${now})`,
      );
    }
    const [rows, count] = await Promise.all([
      query.selectAll('i').orderBy('i.id', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    const states = await this.paymentStates(rows.map((r) => r.id));
    return { data: rows.map((r) => this.summary(r, states.get(r.id))), page: q.page, pageSize: q.pageSize, total: Number(count.n) };
  }

  async get(id: number): Promise<AdminInvoice> {
    const r = await this.row(id);
    const [states, payments] = await Promise.all([
      this.paymentStates([id]),
      this.db
        .selectFrom('payments as p')
        .innerJoin('payment_terms as t', 't.id', 'p.payment_term_id')
        .selectAll('p')
        .where('t.invoice_id', '=', id)
        .orderBy('p.paid_at')
        .orderBy('p.id')
        .execute(),
    ]);
    const state = states.get(id);
    return {
      ...this.summary(r, state),
      voidReason: r.void_reason,
      snapshot: parseJson<InvoiceSnapshot>(r.snapshot, null as never),
      terms: state?.terms ?? [],
      payments: payments.map((p) => ({
        id: p.id, termId: p.payment_term_id, amount: p.amount, currency: p.currency, appliedAmount: p.applied_amount,
        paidAt: p.paid_at, reference: p.reference, note: p.note, attachmentId: p.attachment_media_id,
      })),
    };
  }

  async row(id: number, db: Executor = this.db): Promise<InvoiceRow> {
    const r = await db.selectFrom('invoices').selectAll().where('id', '=', id).executeTakeFirst();
    if (!r) throw new NotFoundException('Invoice not found');
    return r;
  }

  async forQuotes(quoteIds: number[], db: Executor = this.db): Promise<AdminInvoiceSummary[]> {
    if (!quoteIds.length) return [];
    const rows = await db.selectFrom('invoices').selectAll().where('quote_request_id', 'in', quoteIds).orderBy('id').execute();
    const states = await this.paymentStates(rows.map((r) => r.id), db);
    return rows.map((r) => this.summary(r, states.get(r.id)));
  }

  /** Issued documents only: the buyer never sees a voided one. */
  async forBuyer(quoteId: number): Promise<BuyerInvoice[]> {
    const issued = (await this.forQuotes([quoteId])).filter((i) => i.status === 'issued');
    const states = await this.paymentStates(issued.map((i) => i.id));
    return issued.map((i) => ({
      id: i.id, type: i.type, number: i.number, currency: i.currency, total: i.total, issuedAt: i.issuedAt, terms: states.get(i.id)?.terms ?? [],
    }));
  }

  /** Locks the quote row, so two clicks cannot issue two documents. */
  private async acceptedQuote(trx: Executor, quoteId: number, type: InvoiceType): Promise<QuoteRow> {
    const q = await trx.selectFrom('quote_requests').selectAll().where('id', '=', quoteId).forUpdate().executeTakeFirst();
    if (!q) throw new NotFoundException('Quotation not found');
    if (q.status !== 'accepted' || q.total_amount === null) throw new ConflictException('Invoices can only be issued for an accepted quotation');
    const active = await trx
      .selectFrom('invoices').select('number').where('quote_request_id', '=', quoteId).where('type', '=', type).where('status', '=', 'issued').executeTakeFirst();
    if (active) throw new ConflictException(`${active.number} is already issued for this quotation; void it first`);
    return q;
  }

  private async baseSnapshot(trx: Executor, q: QuoteRow, type: InvoiceType, number: string, date: string): Promise<InvoiceSnapshot> {
    const [site, lines] = await Promise.all([
      this.settings.site(),
      trx.selectFrom('quote_lines').selectAll().where('quote_request_id', '=', q.id).orderBy('sort_order').execute(),
    ]);
    return {
      number, type, date, locale: asLocale(q.locale), quoteNumber: q.number, proformaNumber: null,
      seller: { name: site.companyName || site.siteName, address: site.companyAddress, email: site.contactEmail, phone: site.contactPhone },
      buyer: { name: q.guest_name ?? '', company: q.guest_company ?? '', country: q.guest_country ?? '', email: q.guest_email ?? '', phone: q.guest_phone ?? '' },
      currency: q.currency, taxInclusive: !!q.tax_inclusive, incoterm: q.incoterm, destination: q.destination,
      lines: lines.map((l) => ({
        productName: l.product_name, variantName: l.variant_name, sku: l.sku, unit: l.unit, qty: l.qty, unitPrice: l.quoted_unit_price ?? '0.0000',
        discount: l.line_discount_amount, taxRate: l.tax_rate, amount: l.amount ?? '0.0000', customs: null,
      })),
      totals: {
        subtotal: q.subtotal_amount ?? '0.0000', discount: q.discount_amount, tax: q.tax_amount,
        freight: q.freight_amount ?? '0.0000', duty: q.duty_amount ?? '0.0000', ...(Number(q.credit_amount) ? { credit: q.credit_amount } : {}), total: q.total_amount!,
      },
      terms: [], bankAccounts: [], note: null,
    };
  }

  private async store(trx: Executor, q: QuoteRow, snap: InvoiceSnapshot): Promise<number> {
    const r = await trx
      .insertInto('invoices')
      .values({
        quote_request_id: q.id, type: snap.type, number: snap.number, currency: snap.currency, total_amount: snap.totals.total,
        tax_amount: snap.totals.tax, snapshot: JSON.stringify(snap), void_reason: null,
      })
      .executeTakeFirstOrThrow();
    await addEvent(trx, q.id, 'merchant', 'invoice_issued', { number: snap.number, type: snap.type });
    const t = buyerText[snap.locale];
    const site = await this.settings.site();
    const [subject, body] = snap.type === 'proforma' ? [t.proforma(snap.number), t.proformaBody] : [t.commercial(snap.number), t.commercialBody];
    await this.mail.queue(trx, {
      to: snap.buyer.email, quoteId: q.id,
      replyTo: site.contactEmail || site.notifyEmail,
      subject: `${subject} — ${site.siteName}`,
      html: layout({ siteName: site.siteName, heading: subject, paragraphs: [body], rows: [[t.total, formatMoney(snap.totals.total, snap.currency)]], button: { label: t.viewInvoice, url: buyerUrl(q) } }),
    });
    return Number(r.insertId);
  }

  async issueProforma(quoteId: number, input: { terms: TermInput[]; bankAccounts: number[]; note: string | null }): Promise<number> {
    const site = await this.settings.site();
    const banks = input.bankAccounts.map((i) => site.bankAccounts[i]);
    if (!banks.length || banks.some((b) => !b)) throw new BadRequestException('Choose at least one bank account (add them in Settings)');
    const date = today(site.timezone);
    return this.db.transaction().execute(async (trx) => {
      const q = await this.acceptedQuote(trx, quoteId, 'proforma');
      if (toUnits(q.total_amount) === 0n) throw new BadRequestException('The total is zero, so there is nothing to invoice');
      const amounts = splitTerms(q.total_amount!, q.currency, input.terms);
      const snap = await this.baseSnapshot(trx, q, 'proforma', await nextNumber(trx, 'PI', date.slice(0, 4)), date);
      snap.terms = input.terms.map((t, i) => ({ label: t.label, amount: amounts[i]!, dueDate: t.dueDate ?? null }));
      snap.bankAccounts = banks as InvoiceSnapshot['bankAccounts'];
      snap.note = input.note;
      const id = await this.store(trx, q, snap);
      await trx
        .insertInto('payment_terms')
        .values(snap.terms.map((t, sort_order) => ({ invoice_id: id, label: t.label, amount: t.amount, due_date: t.dueDate, sort_order, reminded_due_at: null, reminded_overdue_at: null })))
        .execute();
      return id;
    });
  }

  /** Same amounts as the proforma when there is one, plus customs data per line. */
  async issueCommercial(quoteId: number, input: { customs: CustomsLine[]; note: string | null }): Promise<number> {
    const date = today((await this.settings.site()).timezone);
    return this.db.transaction().execute(async (trx) => {
      const q = await this.acceptedQuote(trx, quoteId, 'commercial');
      const pi = await trx
        .selectFrom('invoices').selectAll().where('quote_request_id', '=', quoteId).where('type', '=', 'proforma').where('status', '=', 'issued').executeTakeFirst();
      const number = await nextNumber(trx, 'CI', date.slice(0, 4));
      const snap = await this.baseSnapshot(trx, q, 'commercial', number, date);
      if (pi) {
        const p = parseJson<InvoiceSnapshot>(pi.snapshot, null as never);
        Object.assign(snap, { proformaNumber: p.number, lines: p.lines, totals: p.totals, seller: p.seller, buyer: p.buyer });
      }
      if (input.customs.length !== snap.lines.length) throw new BadRequestException('Customs data must cover every line');
      snap.lines = snap.lines.map((l, i) => ({ ...l, customs: input.customs[i]! }));
      snap.note = input.note;
      return this.store(trx, q, snap);
    });
  }

  /** Defaults for the commercial invoice form, from the products. */
  async customsDefaults(quoteId: number): Promise<Array<CustomsLine & { productName: string }>> {
    const rows = await this.db
      .selectFrom('quote_lines as l')
      .leftJoin('products as p', 'p.id', 'l.product_id')
      .select(['l.product_name', 'l.qty', 'p.hs_code', 'p.origin_country', 'p.net_weight_kg', 'p.gross_weight_kg'])
      .where('l.quote_request_id', '=', quoteId)
      .orderBy('l.sort_order')
      .execute();
    const weight = (perUnit: string | null, qty: number) => (perUnit ? fromUnits(toUnits(perUnit) * BigInt(qty)).replace(/\.?0+$/, '') : '');
    return rows.map((r) => ({
      productName: r.product_name, hsCode: r.hs_code ?? '', origin: r.origin_country ?? '',
      netWeightKg: weight(r.net_weight_kg, r.qty), grossWeightKg: weight(r.gross_weight_kg, r.qty),
    }));
  }

  async void(id: number, reason: string): Promise<void> {
    const { quote_request_id: quoteId } = await this.row(id);
    await this.db.transaction().execute(async (trx) => {
      await trx.selectFrom('quote_requests').select('id').where('id', '=', quoteId).forUpdate().execute();
      const inv = await this.row(id, trx);
      if (inv.status === 'void') throw new ConflictException('The invoice is already void');
      if (inv.type === 'proforma') {
        if (toUnits((await this.paymentStates([id], trx)).get(id)?.paid) > 0n) {
          throw new ConflictException('Payments are recorded on this invoice; remove them before voiding it');
        }
        const ci = await trx
          .selectFrom('invoices').select('number').where('quote_request_id', '=', quoteId).where('type', '=', 'commercial').where('status', '=', 'issued').executeTakeFirst();
        if (ci) throw new ConflictException(`Commercial invoice ${ci.number} is based on this one; void it first`);
      }
      await trx.updateTable('invoices').set({ status: 'void', void_reason: reason }).where('id', '=', id).execute();
      await addEvent(trx, quoteId, 'merchant', 'invoice_voided', { number: inv.number, reason });
    });
  }

  /** Locks quote, then recomputes; every payment change goes through here. */
  private async withTerm<T>(termId: number, fn: (trx: Executor, inv: InvoiceRow, term: PaymentTermView, q: QuoteRow) => Promise<T>): Promise<T> {
    const ref = await this.db
      .selectFrom('payment_terms as t')
      .innerJoin('invoices as i', 'i.id', 't.invoice_id')
      .select(['i.id', 'i.quote_request_id'])
      .where('t.id', '=', termId)
      .executeTakeFirst();
    if (!ref) throw new NotFoundException('Payment term not found');
    return this.db.transaction().execute(async (trx) => {
      const q = await trx.selectFrom('quote_requests').selectAll().where('id', '=', ref.quote_request_id).forUpdate().executeTakeFirstOrThrow();
      const inv = await this.row(ref.id, trx);
      if (inv.status !== 'issued') throw new ConflictException('The invoice is void');
      const read = async () => (await this.paymentStates([ref.id], trx)).get(ref.id)!.terms.find((t) => t.id === termId)!;
      const result = await fn(trx, inv, await read(), q);
      await trx.updateTable('payment_terms').set({ status: (await read()).status }).where('id', '=', termId).execute();
      return result;
    });
  }

  async addPayment(invoiceId: number, p: PaymentInput): Promise<void> {
    await this.withTerm(p.termId, async (trx, inv, term, q) => {
      if (inv.id !== invoiceId) throw new BadRequestException('The payment term belongs to another invoice');
      const applied = p.currency === inv.currency ? p.amount : p.appliedAmount;
      if (!applied) throw new BadRequestException(`Enter how much of the payment settles the invoice, in ${inv.currency}`);
      if (toUnits(p.amount) <= 0n || toUnits(applied) <= 0n) throw new BadRequestException('The amount must be greater than zero');
      const outstanding = subMoney(term.amount, term.paid);
      if (compareMoney(applied, outstanding) > 0) {
        throw new BadRequestException(`Only ${formatMoney(outstanding, inv.currency)} is outstanding on "${term.label}"; book the rest on another term`);
      }
      if (p.attachmentId) {
        const file = await trx.selectFrom('media').select('id').where('id', '=', p.attachmentId).where('kind', '=', 'file').executeTakeFirst();
        if (!file) throw new BadRequestException('Attachment not found');
      }
      await trx
        .insertInto('payments')
        .values({
          payment_term_id: p.termId, amount: p.amount, currency: p.currency, applied_amount: applied, paid_at: p.paidAt,
          reference: p.reference, note: p.note, attachment_media_id: p.attachmentId,
        })
        .execute();
      await addEvent(trx, q.id, 'merchant', 'payment_recorded', { number: inv.number, term: term.label, amount: formatMoney(p.amount, p.currency) });
      if (p.notifyBuyer) {
        const site = await this.settings.site();
        const t = buyerText[asLocale(q.locale)];
        await this.mail.queue(trx, {
          to: q.guest_email ?? '', quoteId: q.id,
          replyTo: site.contactEmail || site.notifyEmail,
          subject: `${t.payment(inv.number)} — ${site.siteName}`,
          html: layout({
            siteName: site.siteName, heading: t.payment(inv.number), paragraphs: [t.paymentBody],
            rows: [[t.term, term.label], [t.amount, formatMoney(p.amount, p.currency)], [t.outstanding, formatMoney(subMoney(outstanding, applied), inv.currency)]],
            button: { label: t.view, url: buyerUrl(q) },
          }),
        });
      }
    });
  }

  async removePayment(paymentId: number): Promise<void> {
    const p = await this.db.selectFrom('payments').selectAll().where('id', '=', paymentId).executeTakeFirst();
    if (!p) throw new NotFoundException('Payment not found');
    await this.withTerm(p.payment_term_id, async (trx, inv, term, q) => {
      await trx.deleteFrom('payments').where('id', '=', paymentId).execute();
      await addEvent(trx, q.id, 'merchant', 'payment_removed', { number: inv.number, term: term.label, amount: formatMoney(p.amount, p.currency) });
    });
  }

  /** One "due soon" and one "overdue" reminder per term, to buyer and merchant. */
  async sendReminders(): Promise<number> {
    const site = await this.settings.site();
    const now = today(site.timezone);
    const due = await this.db
      .selectFrom('payment_terms as t')
      .innerJoin('invoices as i', 'i.id', 't.invoice_id')
      .select(['t.id', 't.due_date'])
      .where('i.status', '=', 'issued')
      .where('t.status', '!=', 'paid')
      .where((eb) =>
        eb.or([
          eb.and([eb('t.due_date', '<', now), eb('t.reminded_overdue_at', 'is', null)]),
          eb.and([eb('t.due_date', '>=', now), eb('t.due_date', '<=', addDays(now, site.reminderDays)), eb('t.reminded_due_at', 'is', null)]),
        ]),
      )
      .execute();
    for (const { id, due_date } of due) {
      const overdue = due_date! < now;
      await this.withTerm(id, async (trx, inv, term, q) => {
        if (term.status === 'paid') return;
        await trx.updateTable('payment_terms').set(overdue ? { reminded_overdue_at: new Date() } : { reminded_due_at: new Date() }).where('id', '=', id).execute();
        const outstanding = formatMoney(subMoney(term.amount, term.paid), inv.currency);
        const t = buyerText[asLocale(q.locale)];
        const heading = overdue ? t.overdue(inv.number) : t.due(inv.number);
        await this.mail.queue(trx, {
          to: q.guest_email ?? '', quoteId: q.id,
          replyTo: site.contactEmail || site.notifyEmail,
          subject: `${heading} — ${site.siteName}`,
          html: layout({ siteName: site.siteName, heading, paragraphs: [t.dueBody], rows: [[t.term, term.label], [t.outstanding, outstanding], [t.dueDate, term.dueDate!]], button: { label: t.view, url: buyerUrl(q) } }),
        });
        const merchant = overdue ? `付款已逾期 / Payment overdue: ${inv.number}` : `付款即将到期 / Payment due soon: ${inv.number}`;
        await this.mail.queue(trx, {
          to: site.notifyEmail,
          subject: merchant,
          html: layout({ siteName: site.siteName, heading: merchant, paragraphs: [], rows: [['Customer', q.guest_company ?? q.guest_email ?? ''], ['Term', term.label], ['Outstanding', outstanding], ['Due', term.dueDate!]] }),
        });
        await addEvent(trx, q.id, 'system', overdue ? 'overdue_reminder' : 'due_reminder', { number: inv.number, term: term.label });
      });
    }
    return due.length;
  }
}
