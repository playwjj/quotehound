import { createHmac } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { ChatCheck, ChatIdentity } from '@quotehound/shared';
import { AdminGuard, Viewer, ViewerGuard, type Customer } from '../auth/sessions';
import { ReadOnly, Roles } from '../auth/roles';
import { zod } from '../common/http';
import { DB, type Db } from '../db/database';
import { env } from '../env';
import { QuotesService } from '../quotes/quotes.service';
import { chatChannel, chatField, chatUrl, SettingsService } from '../settings/settings.service';

const DAY = 86_400;
const VisitorQuery = z.object({ quote: z.string().max(100).optional() });
const CheckBody = z.object({ chatUrl: chatUrl.refine((v) => v, 'is required'), chatChannel: chatChannel.refine((v) => v, 'is required'), chatField });

/** The signature ChatHound checks: hex HMAC-SHA256 of "<lowercased email>:<expires>". */
export const signIdentity = (secret: string, email: string, expires: number): string =>
  createHmac('sha256', secret).update(`${email.trim().toLowerCase()}:${expires}`).digest('hex');

/** What the storefront tells the ChatHound widget about its visitor. */
@Controller('api/chat')
@UseGuards(ViewerGuard)
export class ChatController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly quotes: QuotesService) {}

  @Get()
  async identity(@Viewer() me: Customer | null, @Query(zod(VisitorQuery)) q: z.output<typeof VisitorQuery>): Promise<ChatIdentity> {
    const site = await this.settings.site();
    if (!site.chatUrl || !site.chatChannel) return {};
    const inquiries = site.chatField ? await this.inquiries(me, q.quote) : '';
    return {
      ...(me && { email: me.email, name: me.contact_name ?? undefined }),
      ...(me && this.signature(me)),
      ...(inquiries && { customAttributes: { [site.chatField]: inquiries } }),
    };
  }

  /**
   * ChatHound treats a signed visitor as that customer, so the merchant must have approved
   * the account and the address must be confirmed as theirs.
   */
  private signature(me: Customer): Pick<ChatIdentity, 'expires' | 'identifierHash'> {
    const secret = process.env.CHATHOUND_IDENTITY_SECRET;
    if (!secret || me.approval_status !== 'approved' || !me.email_verified_at) return {};
    // The same value all day: the widget sends an identity again whenever it changes.
    const expires = (Math.floor(Date.now() / 1000 / DAY) + 2) * DAY;
    return { expires, identifierHash: signIdentity(secret, me.email, expires) };
  }

  /** The open quotation first, then the customer's latest: "Q-2026-0007 (quoted), Q-2026-0003 (accepted)". */
  private async inquiries(me: Customer | null, token: string | undefined): Promise<string> {
    if (!me && !token) return '';
    await this.quotes.expireDue();
    const base = this.db.selectFrom('quote_requests').select(['number', 'status', 'stage']);
    const [open, own] = await Promise.all([
      token ? base.where('access_token', '=', token).execute() : [],
      me ? base.where('customer_id', '=', me.id).where((eb) => eb.or([eb('copied_from_id', 'is', null), eb('revision', '>', 0)])).orderBy('id', 'desc').limit(5).execute() : [],
    ]);
    const all = new Map([...open, ...own].map((x) => [x.number, `${x.number} (${(x.status === 'accepted' && x.stage) || x.status})`]));
    return [...all.values()].slice(0, 5).join(', ');
  }
}

@Controller('api/admin/chat')
@UseGuards(AdminGuard)
export class AdminChatController {
  /** Asks ChatHound for the channel the way a buyer's browser on this site would. */
  @Post('check')
  @HttpCode(200)
  @ReadOnly()
  @Roles()
  async check(@Body(zod(CheckBody)) b: z.output<typeof CheckBody>): Promise<ChatCheck> {
    const origin = new URL(env.appUrl).origin;
    let res: Response;
    try {
      res = await fetch(`${b.chatUrl}/v1/widget/${encodeURIComponent(b.chatChannel)}/config`, { headers: { origin }, redirect: 'error', signal: AbortSignal.timeout(8000) });
    } catch {
      throw new BadRequestException('ChatHound cannot be reached at this address');
    }
    if (res.status === 403) throw new BadRequestException(`ChatHound does not allow this website; add ${origin} to the channel's allowed origins`);
    if (res.status === 404) throw new BadRequestException('ChatHound does not know this channel key');
    const config = z.object({ storeName: z.string(), contactFields: z.array(z.object({ key: z.string() })).default([]) }).safeParse(res.ok ? await res.json().catch(() => null) : null);
    if (!config.success) throw new BadRequestException(`This address does not answer like ChatHound (HTTP ${res.status})`);
    return { storeName: config.data.storeName, fieldFound: b.chatField ? config.data.contactFields.some((x) => x.key === b.chatField) : null };
  }
}
