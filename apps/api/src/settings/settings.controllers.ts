import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe,
  Post, Put, Query, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LOCALES, STANDARD_TIER, pickText, type PublicSite } from '@quotehound/shared';
import { hashPassword, verifyPassword } from '../auth/password';
import { AdminGuard, CurrentAdmin, Sessions, type Admin } from '../auth/sessions';
import { f, RateLimiter, safeUrl, zod } from '../common/http';
import { asLocale } from '../common/util';
import { DB, type Db } from '../db/database';
import { MailService } from '../mail/mail.service';
import { MediaService } from '../media/media.service';
import { SettingsService } from './settings.service';

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'is not a known timezone');

const SettingsBody = z
  .object({
    siteName: f.text(100),
    companyName: z.string().trim().max(255),
    companyAddress: z.string().trim().max(500),
    contactEmail: z.union([z.literal(''), f.email]),
    contactPhone: z.string().trim().max(64),
    notifyEmail: z.union([z.literal(''), f.email]),
    logoMediaId: f.id.nullable(),
    themeColor: z.string().regex(/^#[0-9a-f]{6}$/i, 'must look like #0f4c81'),
    locales: z.array(f.locale).min(1).transform((l) => LOCALES.filter((x) => l.includes(x))),
    defaultLocale: f.locale,
    currency: f.currency,
    timezone,
    pricesTaxInclusive: z.boolean(),
    tagline: f.localized(300),
    seoDescription: f.localized(300),
    nav: z.array(z.object({ label: f.localized(60), url: safeUrl })).max(20),
    banners: z.array(z.object({ mediaId: f.id.nullable(), title: f.localized(200), text: f.localized(500), url: safeUrl })).max(10),
    certificates: z.array(z.object({ mediaId: f.id, title: f.localized(200) })).max(60),
    bankAccounts: z
      .array(
        z.object({
          label: f.text(100),
          currency: f.currency,
          beneficiary: f.text(200),
          bankName: f.text(200),
          accountNumber: f.text(64),
          swift: z.string().trim().max(32).default(''),
          bankAddress: z.string().trim().max(300).default(''),
        }),
      )
      .max(20),
    taxPresets: z.array(z.object({ label: f.text(60), rate: f.percent })).max(20),
    tiers: z.array(f.text(64)).max(20).transform((t) => [...new Set([STANDARD_TIER, ...t])]),
    reminderDays: z.number().int().min(0).max(60),
  })
  .partial();

const SetupBody = z.object({
  email: f.email,
  name: f.text(128),
  password: f.password,
  siteName: f.text(100),
  currency: f.currency,
  defaultLocale: f.locale,
  timezone,
});
const LoginBody = z.object({ email: f.email, password: z.string().max(200) });
const AdminBody = z.object({ email: f.email, name: f.text(128), password: f.password });
const PasswordBody = z.object({ current: z.string().max(200), next: f.password });

@Controller('api/site')
export class SiteController {
  constructor(private readonly settings: SettingsService, private readonly media: MediaService) {}

  @Get()
  async site(@Query('locale') rawLocale?: string): Promise<PublicSite> {
    const s = await this.settings.site();
    const locale = asLocale(rawLocale, s.defaultLocale);
    const refs = await this.media.refs([
      s.logoMediaId,
      ...s.banners.map((b) => b.mediaId),
      ...s.certificates.map((c) => c.mediaId),
    ]);
    return {
      siteName: s.siteName,
      companyName: s.companyName || s.siteName,
      companyAddress: s.companyAddress,
      contactEmail: s.contactEmail,
      contactPhone: s.contactPhone,
      logo: refs.get(s.logoMediaId ?? 0) ?? null,
      themeColor: s.themeColor,
      locales: s.locales,
      defaultLocale: s.defaultLocale,
      currency: s.currency,
      tagline: pickText(s.tagline, locale),
      seoDescription: pickText(s.seoDescription, locale),
      nav: s.nav.map((n) => ({ label: pickText(n.label, locale), url: n.url })).filter((n) => n.label && n.url),
      banners: s.banners.map((b) => ({
        image: refs.get(b.mediaId ?? 0) ?? null,
        title: pickText(b.title, locale),
        text: pickText(b.text, locale),
        url: b.url,
      })),
      certificates: s.certificates.flatMap((c) => {
        const image = refs.get(c.mediaId);
        return image ? [{ image, title: pickText(c.title, locale) }] : [];
      }),
    };
  }
}

@Controller('api/admin/auth')
export class AdminAuthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: Sessions,
    private readonly settings: SettingsService,
    private readonly limiter: RateLimiter,
  ) {}

  private async needsSetup(): Promise<boolean> {
    return !(await this.db.selectFrom('admins').select('id').limit(1).executeTakeFirst());
  }

  @Get('status')
  async status(@Req() req: Request) {
    return { needsSetup: await this.needsSetup(), admin: await this.sessions.admin(req) };
  }

  /** First-run wizard: works only while no admin exists. */
  @Post('setup')
  async setup(@Body(zod(SetupBody)) body: z.output<typeof SetupBody>, @Res({ passthrough: true }) res: Response) {
    const password_hash = await hashPassword(body.password);
    const id = await this.db.transaction().execute(async (trx) => {
      // The counter row serialises two people finishing the wizard at once.
      await trx.insertInto('counters').values({ name: 'setup', value: 1 }).onDuplicateKeyUpdate({ value: 1 }).execute();
      await trx.selectFrom('counters').selectAll().where('name', '=', 'setup').forUpdate().execute();
      if (await trx.selectFrom('admins').select('id').limit(1).forUpdate().executeTakeFirst()) {
        throw new ConflictException('Setup is already complete');
      }
      const r = await trx.insertInto('admins').values({ email: body.email, name: body.name, password_hash }).executeTakeFirstOrThrow();
      return Number(r.insertId);
    });
    await this.settings.update({
      siteName: body.siteName,
      currency: body.currency,
      defaultLocale: body.defaultLocale,
      timezone: body.timezone,
      notifyEmail: body.email,
    });
    await this.sessions.start(res, 'admin', id);
    return { ok: true };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body(zod(LoginBody)) body: z.output<typeof LoginBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = `admin-login:${req.ip}:${body.email}`;
    this.limiter.take(key, 10, 15);
    const admin = await this.db.selectFrom('admins').selectAll().where('email', '=', body.email).executeTakeFirst();
    if (!admin || !(await verifyPassword(body.password, admin.password_hash))) {
      throw new UnauthorizedException('Wrong email or password');
    }
    this.limiter.clear(key);
    await this.sessions.start(res, 'admin', admin.id);
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(req, res, 'admin');
    return { ok: true };
  }

  @Put('password')
  @UseGuards(AdminGuard)
  async password(
    @CurrentAdmin() me: Admin,
    @Body(zod(PasswordBody)) body: z.output<typeof PasswordBody>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const row = await this.db.selectFrom('admins').select('password_hash').where('id', '=', me.id).executeTakeFirstOrThrow();
    if (!(await verifyPassword(body.current, row.password_hash))) throw new BadRequestException('Current password is wrong');
    await this.db.updateTable('admins').set({ password_hash: await hashPassword(body.next) }).where('id', '=', me.id).execute();
    await this.sessions.endAll('admin', me.id);
    await this.sessions.start(res, 'admin', me.id);
    return { ok: true };
  }
}

@Controller('api/admin')
@UseGuards(AdminGuard)
export class AdminSettingsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly sessions: Sessions,
    private readonly mail: MailService,
  ) {}

  @Get('settings')
  async get() {
    return { settings: await this.settings.site(), mailProvider: this.mail.provider, catalogHound: !!process.env.CATALOGHOUND_URL };
  }

  @Put('settings')
  async put(@Body(zod(SettingsBody)) body: z.output<typeof SettingsBody>) {
    const next = { ...(await this.settings.site()), ...body };
    if (!next.locales.includes(next.defaultLocale)) throw new BadRequestException('The default language must be enabled');
    return this.settings.update(body);
  }

  @Post('settings/test-email')
  async testEmail(@CurrentAdmin() me: Admin) {
    await this.mail.sendNow(me.email, 'QuoteHound test email', '<p>Email delivery works. 邮件发送正常。</p>');
    return { ok: true };
  }

  @Get('emails')
  emails() {
    return this.db
      .selectFrom('emails')
      .select(['id', 'recipient', 'subject', 'status', 'attempts', 'error', 'created_at as createdAt'])
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
  }

  @Get('admins')
  admins() {
    return this.db.selectFrom('admins').select(['id', 'email', 'name', 'created_at as createdAt']).orderBy('id').execute();
  }

  @Post('admins')
  async addAdmin(@Body(zod(AdminBody)) body: z.output<typeof AdminBody>) {
    const r = await this.db
      .insertInto('admins')
      .values({ email: body.email, name: body.name, password_hash: await hashPassword(body.password) })
      .executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Delete('admins/:id')
  async removeAdmin(@CurrentAdmin() me: Admin, @Param('id', ParseIntPipe) id: number) {
    // You cannot remove yourself, so one admin always remains.
    if (id === me.id) throw new BadRequestException('You cannot delete your own account');
    await this.db.deleteFrom('admins').where('id', '=', id).execute();
    await this.sessions.endAll('admin', id);
    return { ok: true };
  }
}
