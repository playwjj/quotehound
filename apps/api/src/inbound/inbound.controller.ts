import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { INBOUND_STATUSES } from '@quotehound/shared';
import { Roles } from '../auth/roles';
import { AdminGuard } from '../auth/sessions';
import { f, zod } from '../common/http';
import { InboundService } from './inbound.service';

const ListQuery = f.page.extend({ status: z.enum(INBOUND_STATUSES).optional() });
const PasteBody = z.object({ from: f.email, fromName: f.optionalText(128), subject: z.string().trim().max(500).default(''), body: f.text(100_000) });

@Controller('api/admin/inbound')
@UseGuards(AdminGuard)
@Roles('sales')
export class InboundController {
  constructor(private readonly inbound: InboundService) {}

  @Get()
  async list(@Query(zod(ListQuery)) q: z.output<typeof ListQuery>) {
    const [page, waiting, imap] = await Promise.all([this.inbound.list(q), this.inbound.waiting(), this.inbound.state()]);
    return { ...page, waiting, imap };
  }

  @Post()
  async paste(@Body(zod(PasteBody)) b: z.output<typeof PasteBody>) {
    return { id: await this.inbound.paste(b) };
  }

  @Post('check')
  @HttpCode(200)
  async check() {
    if (!this.inbound.configured) throw new BadRequestException('No mailbox is configured: set IMAP_URL');
    try {
      return { imported: await this.inbound.poll() };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post(':id/convert')
  @HttpCode(200)
  async convert(@Param('id', ParseIntPipe) id: number) {
    return { quoteId: await this.inbound.convert(id) };
  }

  @Put(':id')
  async ignore(@Param('id', ParseIntPipe) id: number, @Body(zod(z.object({ ignored: z.boolean() }))) b: { ignored: boolean }) {
    await this.inbound.setIgnored(id, b.ignored);
    return { ok: true };
  }
}
