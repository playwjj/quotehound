import { createHash, timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Injectable, Post, Query, UnauthorizedException, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import type { ChatQuote } from '@quotehound/shared';
import { f, RateLimiter, zod } from '../common/http';
import { DB, type Db } from '../db/database';
import { env } from '../env';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';

const MIN_TOKEN = 32;
const QuotesQuery = z.object({ email: f.email });
const ConversationBody = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/, 'is not a conversation id'),
  number: z.number().int().positive().max(4_294_967_295),
  channel: z.enum(['email', 'widget']),
  email: f.email,
  startedAt: z.iso.datetime().transform((v) => new Date(v)),
  // Staff click on it, so nothing but a web address.
  url: z.url({ protocol: /^https?$/ }).max(512),
});

/** The token ChatHound's server signs in with; a short one counts as none. */
export function chatToken(): string | null {
  const token = process.env.CHATHOUND_TOKEN?.trim() ?? '';
  return token.length >= MIN_TOKEN ? token : null;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

@Injectable()
export class ChatTokenGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = chatToken();
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (token && given && timingSafeEqual(digest(given), digest(token))) return true;
    this.limiter.take(`chathound:${req.ip}`, 30, 15);
    throw new UnauthorizedException('The token is not valid');
  }
}

/** For ChatHound's server, not for browsers: what its agents see of a customer, and that a conversation took place. */
@Controller('api/chathound')
@UseGuards(ChatTokenGuard)
export class ChatHoundController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly quotes: QuotesService) {}

  @Get()
  async about(): Promise<{ app: 'quotehound'; siteName: string }> {
    return { app: 'quotehound', siteName: (await this.settings.site()).siteName };
  }

  /** The customer's latest quotations. A total the merchant has not sent yet stays here: an agent might mention it. */
  @Get('quotes')
  async latest(@Query(zod(QuotesQuery)) q: z.output<typeof QuotesQuery>): Promise<{ quotes: ChatQuote[] }> {
    await this.quotes.expireDue();
    const rows = await this.db
      .selectFrom('quote_requests as q').leftJoin('customers as c', 'c.id', 'q.customer_id')
      .select(['q.id', 'q.number', 'q.kind', 'q.status', 'q.stage', 'q.currency', 'q.total_amount', 'q.valid_until', 'q.quoted_at', 'q.created_at'])
      // The columns' collation takes "é" for "e"; those are different mailboxes.
      .where(sql<boolean>`((q.guest_email = ${q.email} AND BINARY LOWER(q.guest_email) = BINARY ${q.email}) OR (c.email = ${q.email} AND BINARY LOWER(c.email) = BINARY ${q.email}))`)
      // A copy is the merchant's own preparation until it is sent.
      .where((eb) => eb.or([eb('q.copied_from_id', 'is', null), eb('q.revision', '>', 0)]))
      .orderBy('q.id', 'desc').limit(5).execute();
    return {
      quotes: rows.map((r) => {
        const sent = r.status !== 'pending';
        return {
          number: r.number, kind: r.kind, status: r.status, stage: r.status === 'accepted' ? r.stage : null, currency: r.currency,
          total: sent ? r.total_amount : null, validUntil: sent ? r.valid_until : null,
          createdAt: r.created_at.toISOString(), quotedAt: r.quoted_at?.toISOString() ?? null, adminUrl: `${env.appUrl}/admin/quotes/${r.id}`,
        };
      }),
    };
  }

  /** Again for the same conversation: it belongs to another customer now, or the first answer got lost. */
  @Post('conversations')
  @HttpCode(204)
  async report(@Body(zod(ConversationBody)) b: z.output<typeof ConversationBody>): Promise<void> {
    const values = { number: b.number, channel: b.channel, email: b.email, url: b.url, started_at: b.startedAt };
    await this.db.insertInto('chat_conversations').values({ external_id: b.id, ...values }).onDuplicateKeyUpdate(values).execute();
  }
}
