import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AdminGuard } from '../auth/sessions';
import { Roles } from '../auth/roles';
import { f, zod } from '../common/http';
import { asLocale } from '../common/util';
import { PdfService, sendPdf } from '../pdf/pdf.service';
import { InvoicesService } from './invoices.service';

const ListQuery = f.page.extend({ type: z.enum(['proforma', 'commercial']).optional(), payment: z.enum(['open', 'overdue', 'paid']).optional() });
const ProformaBody = z.object({
  quoteId: f.id,
  terms: z.array(z.object({ label: f.text(128), kind: z.enum(['percent', 'amount', 'balance']), value: f.optionalMoney, dueDate: f.optionalDate })).min(1).max(12),
  bankAccounts: z.array(z.number().int().min(0)).max(20),
  note: f.optionalText(5000),
});
const short = (max: number) => z.string().trim().max(max).default('');
const CommercialBody = z.object({
  quoteId: f.id,
  customs: z.array(z.object({ hsCode: short(32), origin: short(64), netWeightKg: short(20), grossWeightKg: short(20) })).max(200),
  note: f.optionalText(5000),
});
const PaymentBody = z.object({
  termId: f.id,
  amount: f.money,
  currency: f.currency,
  appliedAmount: f.optionalMoney,
  paidAt: f.date,
  reference: f.optionalText(191),
  note: f.optionalText(2000),
  attachmentId: f.id.nullish().transform((v) => v ?? null),
  notifyBuyer: z.boolean().default(true),
});

@Controller('api/admin')
@UseGuards(AdminGuard)
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService, private readonly pdf: PdfService) {}

  @Get('invoices')
  list(@Query(zod(ListQuery)) q: z.output<typeof ListQuery>) {
    return this.invoices.list(q);
  }

  @Get('invoices/:id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.invoices.get(id);
  }

  @Post('invoices/proforma')
  @Roles('sales', 'finance')
  async proforma(@Body(zod(ProformaBody)) b: z.output<typeof ProformaBody>) {
    return { id: await this.invoices.issueProforma(b.quoteId, b) };
  }

  @Post('invoices/commercial')
  @Roles('sales', 'finance')
  async commercial(@Body(zod(CommercialBody)) b: z.output<typeof CommercialBody>) {
    return { id: await this.invoices.issueCommercial(b.quoteId, b) };
  }

  @Post('invoices/:id/void')
  @Roles('finance')
  async void(@Param('id', ParseIntPipe) id: number, @Body(zod(z.object({ reason: f.text(512) }))) b: { reason: string }) {
    await this.invoices.void(id, b.reason);
    return this.invoices.get(id);
  }

  @Post('invoices/:id/payments')
  @Roles('finance')
  async pay(@Param('id', ParseIntPipe) id: number, @Body(zod(PaymentBody)) b: z.output<typeof PaymentBody>) {
    await this.invoices.addPayment(id, b);
    return this.invoices.get(id);
  }

  @Delete('payments/:id')
  @Roles('finance')
  async unpay(@Param('id', ParseIntPipe) id: number) {
    await this.invoices.removePayment(id);
    return { ok: true };
  }

  @Get('invoices/:id/pdf')
  async download(@Param('id', ParseIntPipe) id: number, @Query('lang') lang: string | undefined, @Res() res: Response) {
    const invoice = await this.invoices.get(id);
    await sendPdf(res, `${invoice.number}.pdf`, await this.pdf.invoice(invoice, asLocale(lang, invoice.snapshot.locale)));
  }
}
