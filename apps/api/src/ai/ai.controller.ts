import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AiPrice, PriceHistory } from '@quotehound/shared';
import { Roles } from '../auth/roles';
import { AdminGuard } from '../auth/sessions';
import { f, zod } from '../common/http';
import { priceAt, priceKey, PricingService } from '../pricing/pricing.service';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';
import { AiService } from './ai.service';

const ReplyBody = z.object({ instructions: f.optionalText(1000) });
const PricesBody = z.object({ language: f.locale.default('zh') });
const TranslateBody = z.object({
  target: f.locale,
  texts: z.record(z.string().max(64), z.string().max(30_000)).refine((t) => {
    const n = Object.keys(t).length;
    return n > 0 && n <= 200 && Object.values(t).join('').length <= 60_000;
  }, 'must hold 1 to 200 texts with at most 60,000 characters'),
});

@Controller('api/admin')
@UseGuards(AdminGuard)
export class AiController {
  constructor(private readonly ai: AiService, private readonly quotes: QuotesService, private readonly settings: SettingsService, private readonly pricing: PricingService) {}

  /** Works without AI: what these products sold for before. */
  @Get('quotes/:id/price-history')
  history(@Param('id', ParseIntPipe) id: number): Promise<PriceHistory[]> {
    return this.quotes.priceHistory(id);
  }

  @Post('quotes/:id/ai/reply')
  @HttpCode(200)
  @Roles('sales')
  async reply(@Param('id', ParseIntPipe) id: number, @Body(zod(ReplyBody)) b: z.output<typeof ReplyBody>) {
    const site = await this.settings.site();
    return this.ai.replyDraft(await this.quotes.adminView(id), site.companyName || site.siteName, b.instructions);
  }

  @Post('quotes/:id/ai/prices')
  @HttpCode(200)
  @Roles('sales')
  async prices(@Param('id', ParseIntPipe) id: number, @Body(zod(PricesBody)) { language }: z.output<typeof PricesBody>): Promise<AiPrice[]> {
    const q = await this.quotes.adminView(id);
    const ref = (l: (typeof q.lines)[number]) => ({ productId: l.productId!, variantId: l.variantId });
    const list = await this.pricing.resolve(q.lines.filter((l) => l.productId).map(ref), q.buyer.tier, q.currency);
    return this.ai.prices(q, await this.quotes.priceHistory(id), q.lines.map((l) => (l.productId ? priceAt(list.get(priceKey(ref(l))) ?? [], l.qty) : null)), language);
  }

  @Post('ai/translate')
  @HttpCode(200)
  async translate(@Body(zod(TranslateBody)) b: z.output<typeof TranslateBody>) {
    return this.ai.translate(b.target, b.texts);
  }
}
