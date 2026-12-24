import { Controller, Get, Inject, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { subMoney, type InvoiceSnapshot, type Locale } from '@quotehound/shared';
import { AdminGuard } from '../auth/sessions';
import { toCsv } from '../catalog/csv';
import { f, zod } from '../common/http';
import { addDays, parseJson, today } from '../common/util';
import { contactFilters, ContactsService } from '../customers/contacts.service';
import { DB, type Db } from '../db/database';
import { InvoicesService } from '../invoices/invoices.service';
import { SettingsService } from '../settings/settings.service';
import { QuotesService } from './quotes.service';

const Range = z.object({ from: f.date, to: f.date, lang: f.locale.default('en') }).refine((r) => r.from <= r.to, 'the start date is after the end date');
type Range = z.output<typeof Range>;
const CustomersQuery = z.object({ ...contactFilters, lang: f.locale.default('en') });
type Cell = string | number | null;

const WORDS: Record<Locale, Record<string, string>> = {
  en: {},
  zh: {
    Number: '单号', Kind: '类型', Status: '状态', Stage: '订单进度', Created: '提交日期', Quoted: '报价日期', Company: '公司', Contact: '联系人', Email: '邮箱', Country: '国家/地区', Currency: '币种', Subtotal: '小计', Discount: '整单折扣',
    Tax: '税额', Freight: '运费', Duty: '关税', 'Sample credit': '样品费抵扣', Total: '合计', Incoterm: '贸易术语', Destination: '目的地', 'Valid until': '有效期', Proforma: '形式发票', Source: '来源',
    Invoice: '发票号', Quotation: '报价单号', Issued: '开具日期', Paid: '已收', Outstanding: '未收', Payment: '付款状态', Overdue: '逾期', 'Next due': '最近到期日', 'Void reason': '作废原因',
    'Paid on': '收款日期', Term: '款项', Received: '实收金额', 'Received currency': '实收币种', Applied: '计入发票金额', 'Invoice currency': '发票币种', Reference: '流水号', Note: '备注',
    bulk: '大货', sample: '样品', pending: '待报价', quoted: '已报价', accepted: '已接受', declined: '已拒绝', expired: '已过期', production: '生产中', shipped: '已发货', completed: '已完成',
    proforma: '形式发票', commercial: '商业发票', issued: '有效', void: '已作废', 'Lost reason': '流失原因', Phone: '电话', Tier: '客户等级', Approval: '审核', Tags: '标签', Inquiries: '询价数', Orders: '成交数', 'Last inquiry': '最近询价', 'Last order': '最近下单', 'Days between orders': '平均采购间隔（天）', 'Next order expected': '预计下次下单', 'No emails': '不接收邮件',
    new: '新客户', active: '活跃', dormant: '沉睡', lost: '流失', approved: '已通过', rejected: '未通过', price: '价格', lead_time: '交期', competitor: '选择了其他供应商', no_reply: '无回复', other: '其他', unpaid: '未付', partial: '部分付款', paid: '已付清', yes: '是',
  },
};
/** "2330.0000" -> "2330.00"; further decimals stay when they are used. */
const amount = (v: string | null) => (v === null ? '' : v.replace(/(\.\d\d\d*?)0*$/, '$1'));
/** Text typed by strangers must not run as a formula in Excel. */
const text = (v: string | null) => (v && /^[=+\-@\t\r]/.test(v) ? `'${v}` : (v ?? ''));

/** Lists for the bookkeeper. Dates are days in the shop's time zone, both ends included. */
@Controller('api/admin/exports')
@UseGuards(AdminGuard)
export class ExportController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly quotes: QuotesService, private readonly invoices: InvoicesService, private readonly contacts: ContactsService) {}

  private send(res: Response, name: string, lang: Locale, head: string[], rows: Cell[][]): void {
    const word = (w: string) => WORDS[lang][w] ?? w;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv([head.map(word), ...rows]));
  }

  private async days(r: Range) {
    const { timezone } = await this.settings.site();
    const day = (d: Date | null) => (d ? today(timezone, d) : '');
    return {
      day, word: (w: string | null) => (w ? (WORDS[r.lang][w] ?? w) : ''),
      // A day of margin on the UTC column; `within` decides by the shop's calendar.
      start: new Date(`${addDays(r.from, -1)}T00:00:00Z`), end: new Date(`${addDays(r.to, 2)}T00:00:00Z`),
      within: (d: Date) => day(d) >= r.from && day(d) <= r.to,
    };
  }

  @Get('quotes.csv')
  async quoteList(@Query(zod(Range)) r: Range, @Res() res: Response) {
    await this.quotes.expireDue();
    const { day, word, start, end, within } = await this.days(r);
    const rows = (await this.db.selectFrom('quote_requests').selectAll().where('created_at', '>=', start).where('created_at', '<', end)
      .where((eb) => eb.or([eb('copied_from_id', 'is', null), eb('revision', '>', 0)])).orderBy('id').execute()).filter((q) => within(q.created_at));
    const proformas = (await this.invoices.forQuotes(rows.map((q) => q.id))).filter((i) => i.type === 'proforma' && i.status === 'issued');
    this.send(res, `quotations-${r.from}-${r.to}`, r.lang,
      ['Number', 'Kind', 'Status', 'Stage', 'Created', 'Quoted', 'Company', 'Contact', 'Email', 'Country', 'Currency', 'Subtotal', 'Discount', 'Tax', 'Freight', 'Duty', 'Sample credit', 'Total', 'Incoterm', 'Destination', 'Valid until', 'Proforma', 'Source', 'Lost reason'],
      rows.map((q) => {
        // Prices that were never sent are a draft, not a quotation.
        const sent = q.revision > 0;
        const money = (v: string | null) => (sent ? amount(v) : '');
        return [
          q.number, word(q.kind), word(q.status), word(q.stage), day(q.created_at), day(q.quoted_at), text(q.guest_company), text(q.guest_name), text(q.guest_email), text(q.guest_country), q.currency,
          money(q.subtotal_amount), money(q.discount_amount), money(q.tax_amount), money(q.freight_amount), money(q.duty_amount), money(q.credit_amount), money(q.total_amount),
          q.incoterm, text(q.destination), q.valid_until, proformas.find((i) => i.quoteId === q.id)?.number ?? '', text(q.source_page), word(q.lost_reason),
        ];
      }));
  }

  /** The customer list with its filters, not by date. */
  @Get('customers.csv')
  async customerList(@Query(zod(CustomersQuery)) q: z.output<typeof CustomersQuery>, @Res() res: Response) {
    const { timezone } = await this.settings.site();
    const word = (w: string | null) => (w ? (WORDS[q.lang][w] ?? w) : '');
    const { list } = await this.contacts.find(q);
    this.send(res, `customers-${today(timezone)}`, q.lang,
      ['Company', 'Contact', 'Email', 'Country', 'Phone', 'Tier', 'Approval', 'Status', 'Tags', 'Inquiries', 'Orders', 'Last inquiry', 'Last order', 'Days between orders', 'Next order expected', 'No emails'],
      list.map((c) => [
        text(c.companyName), text(c.contactName), text(c.email), text(c.country), text(c.phone), text(c.account?.tier ?? null), c.account ? (c.account.approvalStatus === 'pending' ? (q.lang === 'zh' ? '待审核' : 'pending') : word(c.account.approvalStatus)) : '',
        word(c.stage), text(c.tags.join(', ')), c.inquiries, c.orders, c.lastInquiryAt ? today(timezone, new Date(c.lastInquiryAt)) : '', c.lastOrderOn, c.cycleDays, c.nextOrderOn, c.unsubscribed ? word('yes') : '',
      ]));
  }

  @Get('invoices.csv')
  async invoiceList(@Query(zod(Range)) r: Range, @Res() res: Response) {
    const { day, word, start, end, within } = await this.days(r);
    const rows = (await this.db.selectFrom('invoices').selectAll().where('issued_at', '>=', start).where('issued_at', '<', end).orderBy('id').execute()).filter((i) => within(i.issued_at));
    const states = await this.invoices.paymentStates(rows.map((i) => i.id));
    this.send(res, `invoices-${r.from}-${r.to}`, r.lang,
      ['Invoice', 'Kind', 'Status', 'Issued', 'Quotation', 'Company', 'Email', 'Country', 'Currency', 'Tax', 'Total', 'Paid', 'Outstanding', 'Payment', 'Overdue', 'Next due', 'Void reason'],
      rows.map((i) => {
        const snap = parseJson<InvoiceSnapshot>(i.snapshot, null as never);
        const s = i.status === 'issued' ? states.get(i.id) : undefined;
        const open = s?.terms.filter((t) => t.status !== 'paid') ?? [];
        return [
          i.number, word(i.type), word(i.status), day(i.issued_at), snap.quoteNumber, text(snap.buyer.company || snap.buyer.name), text(snap.buyer.email), text(snap.buyer.country), i.currency, amount(i.tax_amount), amount(i.total_amount),
          s ? amount(s.paid) : '', s ? amount(subMoney(i.total_amount, s.paid)) : '', word(s?.status ?? null), s?.overdue ? word('yes') : '', open.map((t) => t.dueDate).filter(Boolean).sort()[0] ?? '', text(i.void_reason),
        ];
      }));
  }

  @Get('payments.csv')
  async paymentList(@Query(zod(Range)) r: Range, @Res() res: Response) {
    const rows = await this.db
      .selectFrom('payments as p').innerJoin('payment_terms as t', 't.id', 'p.payment_term_id').innerJoin('invoices as i', 'i.id', 't.invoice_id')
      .select(['p.paid_at', 'p.amount', 'p.currency', 'p.applied_amount', 'p.reference', 'p.note', 't.label', 'i.number', 'i.currency as invoice_currency'])
      .select(sql<string | null>`JSON_VALUE(i.snapshot, '$.quoteNumber')`.as('quote_number'))
      .select(sql<string | null>`COALESCE(NULLIF(JSON_VALUE(i.snapshot, '$.buyer.company'), ''), JSON_VALUE(i.snapshot, '$.buyer.email'))`.as('company'))
      .where('p.paid_at', '>=', r.from).where('p.paid_at', '<=', r.to).orderBy('p.paid_at').orderBy('p.id').execute();
    this.send(res, `payments-${r.from}-${r.to}`, r.lang,
      ['Paid on', 'Invoice', 'Quotation', 'Company', 'Term', 'Received', 'Received currency', 'Applied', 'Invoice currency', 'Reference', 'Note'],
      rows.map((p) => [p.paid_at, p.number, p.quote_number, text(p.company), text(p.label), amount(p.amount), p.currency, amount(p.applied_amount), p.invoice_currency, text(p.reference), text(p.note)]));
  }
}
