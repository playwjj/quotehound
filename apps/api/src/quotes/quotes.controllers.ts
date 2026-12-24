import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { INCOTERMS, LOST_REASONS, ORDER_STAGES, QUOTE_STATUSES } from '@quotehound/shared';
import { AdminGuard, Sessions, Viewer, ViewerGuard, type Customer } from '../auth/sessions';
import { Roles } from '../auth/roles';
import { f, RateLimiter, zod } from '../common/http';
import { asLocale } from '../common/util';
import { InvoicesService } from '../invoices/invoices.service';
import { PdfService, sendPdf } from '../pdf/pdf.service';
import { QuotesService } from './quotes.service';

const qty = z.number().int().min(1).max(100_000_000);
/** Absent stays absent, so saving a quotation cannot wipe a field the caller did not send. */
const keepable = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === undefined ? undefined : v || null));
const InquiryFields = z.object({
  kind: z.enum(['bulk', 'sample']).default('bulk'),
  items: z.array(z.object({ slug: z.string().max(191), variantId: f.id.nullish(), qty, note: f.optionalText(500) })).min(1).max(100),
  email: f.email,
  name: f.optionalText(128),
  company: f.optionalText(255),
  country: f.optionalText(64),
  phone: f.optionalText(64),
  note: f.optionalText(5000),
  deliveryRequest: f.optionalText(255),
  incoterm: f.incoterm,
  destination: f.optionalText(255),
  locale: f.locale.default('en'),
  sourcePage: z.string().nullish().transform((v) => v?.slice(0, 512) || null),
  referrer: z.string().nullish().transform((v) => v?.slice(0, 512) || null),
  utm: z.record(z.string().max(32), z.string().max(255)).nullish().transform((v) => (v && Object.keys(v).length ? Object.fromEntries(Object.entries(v).slice(0, 10)) : null)),
  /** Honeypot: people never see this field. */
  website: z.string().optional(),
});
/** Customer profiles say contactName/companyName; accept those names here too. */
const InquiryBody = z.preprocess((v) => {
  const b = (v ?? {}) as Record<string, unknown>;
  return { ...b, name: b.name ?? b.contactName, company: b.company ?? b.companyName };
}, InquiryFields);
const AnswerBody = z.object({ revision: z.number().int().min(1), reason: f.optionalText(1000) });
const lostReason = z.enum(LOST_REASONS).nullish().transform((v) => v ?? null);
const DeclineBody = AnswerBody.extend({ lostReason: z.enum(LOST_REASONS).exclude(['no_reply']).nullish().transform((v) => v ?? null) });
const CounterBody = z.object({
  revision: z.number().int().min(1),
  note: f.optionalText(1000),
  lines: z.array(z.object({ lineId: f.id, qty, unitPrice: f.money.refine((v) => Number(v) > 0, 'must be greater than zero') })).max(200),
});
const SeenBody = z.object({ revision: z.number().int().min(0) });
const MarkBody = z.object({ answer: z.enum(['accepted', 'declined']), reason: f.optionalText(1000), lostReason });
const QuoteBody = z.object({
  currency: f.currency,
  incoterm: z.preprocess((v) => v || null, z.enum(INCOTERMS).nullable()),
  destination: f.optionalText(255),
  taxInclusive: z.boolean(),
  discount: f.optionalMoney,
  freight: f.optionalMoney,
  duty: f.optionalMoney,
  sampleQuoteId: f.id.nullish().transform((v) => v ?? null),
  credit: f.optionalMoney,
  validUntil: f.optionalDate,
  sellerNote: f.optionalText(5000),
  internalNote: f.optionalText(5000),
  lines: z
    .array(
      z.object({
        id: f.id.nullish(),
        productId: f.id.nullish(),
        variantId: f.id.nullish(),
        productName: f.text(255),
        variantName: keepable(255),
        sku: keepable(128),
        unit: f.text(32),
        qty,
        unitPrice: f.optionalMoney,
        discount: f.optionalMoney,
        taxRate: f.percent,
        note: keepable(512),
      }),
    )
    .min(1)
    .max(200),
  send: z.boolean(),
  revision: z.number().int().min(0),
});
const ListQuery = f.page.extend({ status: z.enum(QUOTE_STATUSES).optional(), customerId: f.id.optional(), kind: z.enum(['bulk', 'sample']).optional(), view: z.enum(['followup', 'orders', 'unmarked']).optional() });
const KeepBody = z.object({ at: z.string().max(40), note: f.optionalText(1000) });
const ProgressBody = z.object({
  stage: z.preprocess((v) => v || null, z.enum(ORDER_STAGES).nullable()),
  shipOn: f.optionalDate,
  arriveOn: f.optionalDate,
  carrier: f.optionalText(128),
  trackingNumber: f.optionalText(128),
  trackingUrl: f.optionalText(500).refine((v) => !v || /^https?:\/\//i.test(v), 'must start with http:// or https://'),
  notify: z.boolean(),
});
const MessageBody = z.object({ subject: f.text(200), body: f.text(20_000) });
const FollowUpBody = z.object({ on: f.optionalDate, note: f.optionalText(512) });

@Controller('api')
@UseGuards(ViewerGuard)
export class BuyerQuotesController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly invoices: InvoicesService,
    private readonly pdf: PdfService,
    private readonly limiter: RateLimiter,
    private readonly sessions: Sessions,
  ) {}

  @Post('inquiries')
  async inquire(@Body(zod(InquiryBody)) body: z.output<typeof InquiryBody>, @Viewer() viewer: Customer | null, @Req() req: Request) {
    if (body.website) return { number: '', token: '' };
    this.limiter.take(`inquiry:${req.ip}`, 20, 60);
    return this.quotes.createInquiry(body, viewer);
  }

  @Get('quotes/:token')
  view(@Param('token') token: string) {
    return this.quotes.buyerView(token);
  }

  @Post('quotes/:token/accept')
  @HttpCode(200)
  async accept(@Param('token') token: string, @Body(zod(AnswerBody)) b: z.output<typeof AnswerBody>) {
    await this.quotes.respond(token, 'accepted', b.revision, null);
    return this.quotes.buyerView(token);
  }

  @Post('quotes/:token/decline')
  @HttpCode(200)
  async decline(@Param('token') token: string, @Body(zod(DeclineBody)) b: z.output<typeof DeclineBody>) {
    await this.quotes.respond(token, 'declined', b.revision, b.reason, b.lostReason);
    return this.quotes.buyerView(token);
  }

  @Post('quotes/:token/counter')
  @HttpCode(200)
  async counter(@Param('token') token: string, @Body(zod(CounterBody)) b: z.output<typeof CounterBody>) {
    this.limiter.take(`counter:${token}`, 10, 60);
    await this.quotes.counter(token, b);
    return this.quotes.buyerView(token);
  }

  @Post('quotes/:token/seen')
  @HttpCode(200)
  async seen(@Param('token') token: string, @Body(zod(SeenBody)) b: z.output<typeof SeenBody>, @Req() req: Request) {
    // Staff checking the buyer's page are not the buyer.
    if (!(await this.sessions.admin(req))) await this.quotes.seen(token, b.revision);
    return { ok: true };
  }

  @Get('quotes/:token/pdf')
  async quotePdf(@Param('token') token: string, @Query('lang') lang: string | undefined, @Res() res: Response) {
    const quote = await this.quotes.adminView(await this.quotes.buyerQuoteId(token));
    if (!quote.revision || quote.status === 'pending' || !quote.totals) throw new NotFoundException('Not quoted yet');
    await sendPdf(res, `${quote.number}.pdf`, await this.pdf.quote(quote, asLocale(lang, quote.locale)));
  }

  @Get('quotes/:token/invoices/:id/pdf')
  async invoicePdf(@Param('token') token: string, @Param('id', ParseIntPipe) id: number, @Query('lang') lang: string | undefined, @Res() res: Response) {
    const invoice = await this.invoices.get(id);
    if (invoice.quoteId !== (await this.quotes.buyerQuoteId(token)) || invoice.status !== 'issued') throw new NotFoundException('Invoice not found');
    await sendPdf(res, `${invoice.number}.pdf`, await this.pdf.invoice(invoice, asLocale(lang, invoice.snapshot.locale)));
  }
}

@Controller('api/admin/quotes')
@UseGuards(AdminGuard)
export class AdminQuotesController {
  constructor(private readonly quotes: QuotesService, private readonly invoices: InvoicesService, private readonly pdf: PdfService) {}

  @Get()
  async list(@Query(zod(ListQuery)) q: z.output<typeof ListQuery>) {
    const [page, counts] = await Promise.all([this.quotes.list(q), this.quotes.statusCounts()]);
    return { ...page, counts };
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.quotes.adminView(id);
  }

  @Put(':id')
  @Roles('sales')
  async save(@Param('id', ParseIntPipe) id: number, @Body(zod(QuoteBody)) body: z.output<typeof QuoteBody>) {
    await this.quotes.save(id, body);
    return this.quotes.adminView(id);
  }

  @Put(':id/internal-note')
  @Roles('sales', 'finance')
  async note(@Param('id', ParseIntPipe) id: number, @Body(zod(z.object({ note: f.optionalText(5000) }))) b: { note: string | null }) {
    await this.quotes.setInternalNote(id, b.note);
    return { ok: true };
  }

  @Put(':id/follow-up')
  @Roles('sales', 'finance')
  async followUp(@Param('id', ParseIntPipe) id: number, @Body(zod(FollowUpBody)) b: z.output<typeof FollowUpBody>) {
    await this.quotes.setFollowUp(id, b.on, b.note);
    return { ok: true };
  }

  @Post(':id/message')
  @HttpCode(200)
  @Roles('sales', 'finance')
  async message(@Param('id', ParseIntPipe) id: number, @Body(zod(MessageBody)) b: z.output<typeof MessageBody>) {
    await this.quotes.message(id, b.subject, b.body);
    return this.quotes.adminView(id);
  }

  @Get(':id/samples')
  samples(@Param('id', ParseIntPipe) id: number) {
    return this.quotes.sampleCredits(id);
  }

  @Post(':id/mark')
  @Roles('sales')
  async mark(@Param('id', ParseIntPipe) id: number, @Body(zod(MarkBody)) b: z.output<typeof MarkBody>) {
    await this.quotes.mark(id, b.answer, b.reason, b.lostReason);
    return this.quotes.adminView(id);
  }

  @Put(':id/lost-reason')
  @Roles('sales')
  async lostReason(@Param('id', ParseIntPipe) id: number, @Body(zod(z.object({ lostReason }))) b: { lostReason: z.output<typeof lostReason> }) {
    await this.quotes.setLostReason(id, b.lostReason);
    return this.quotes.adminView(id);
  }

  @Post(':id/counter/decline')
  @HttpCode(200)
  @Roles('sales')
  async keep(@Param('id', ParseIntPipe) id: number, @Body(zod(KeepBody)) b: z.output<typeof KeepBody>) {
    await this.quotes.keepPrices(id, b.at, b.note);
    return this.quotes.adminView(id);
  }

  @Put(':id/progress')
  @Roles('sales')
  async progress(@Param('id', ParseIntPipe) id: number, @Body(zod(ProgressBody)) { notify, ...b }: z.output<typeof ProgressBody>) {
    await this.quotes.setProgress(id, b, notify);
    return this.quotes.adminView(id);
  }

  @Post(':id/copy')
  @Roles('sales')
  async copy(@Param('id', ParseIntPipe) id: number) {
    return { id: await this.quotes.copy(id) };
  }

  @Get(':id/customs-defaults')
  customs(@Param('id', ParseIntPipe) id: number) {
    return this.invoices.customsDefaults(id);
  }

  @Get(':id/pdf')
  async quotePdf(@Param('id', ParseIntPipe) id: number, @Query('lang') lang: string | undefined, @Res() res: Response) {
    const quote = await this.quotes.adminView(id);
    if (!quote.totals) throw new NotFoundException('Price every line first');
    await sendPdf(res, `${quote.number}.pdf`, await this.pdf.quote(quote, asLocale(lang, quote.locale)));
  }
}
