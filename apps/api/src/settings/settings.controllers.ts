import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe,
  Post, Put, Query, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LOCALES, ROLES, STANDARD_TIER, pickText, whatsappUrl, type AuditEntry, type Change, type Page, type PublicSite, type SiteSettings } from '@quotehound/shared';
import { hashPassword, verifyPassword } from '../auth/password';
import { AdminGuard, CurrentAdmin, Sessions, type Admin } from '../auth/sessions';
import { seal, unseal } from '../auth/secrets';
import { matchStep, newSecret, otpauthUrl } from '../auth/totp';
import { layout } from '../mail/templates';
import { env } from '../env';
import { AuditInterceptor, diff, noteChanges } from '../auth/audit';
import { ReadOnly, Roles } from '../auth/roles';
import { f, RateLimiter, safeUrl, zod } from '../common/http';
import { asLocale, escapeLike, parseJson } from '../common/util';
import { DB, type Db, type Executor } from '../db/database';
import { MailService } from '../mail/mail.service';
import { MediaService } from '../media/media.service';
import { chatToken } from '../chat/chathound.controller';
import { chatChannel, chatField, chatUrl, SettingsService } from './settings.service';

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'is not a known timezone');

/** Days to keep a log; 0 = forever. Short values would lose what staff still need. */
const retention = z.number().int().max(3650).refine((n) => n === 0 || n >= 30, 'must be 0 or at least 30 days');

const SettingsBody = z
  .object({
    siteName: f.text(100),
    companyName: z.string().trim().max(255),
    companyAddress: z.string().trim().max(500),
    contactEmail: z.union([z.literal(''), f.email]),
    contactPhone: z.string().trim().max(64),
    whatsapp: z.string().trim().max(32).refine((v) => !v || whatsappUrl(v, ''), 'needs the country code, e.g. +86 138 0000 0000'),
    chatUrl,
    chatChannel,
    chatField,
    notifyEmail: z.union([z.literal(''), f.email]),
    logoMediaId: f.id.nullable(),
    themeColor: z.string().regex(/^#[0-9a-f]{6}$/i, 'must look like #0f4c81'),
    locales: z.array(f.locale).min(1).transform((l) => LOCALES.filter((x) => l.includes(x))),
    defaultLocale: f.locale,
    currency: f.currency,
    timezone,
    pricesTaxInclusive: z.boolean(),
    loginPriceNeedsApproval: z.boolean(),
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
    pendingReminderDays: z.number().int().min(0).max(60),
    quotedReminderDays: z.number().int().min(0).max(60),
    unopenedReminderDays: z.number().int().min(0).max(60),
    expiringReminderDays: z.number().int().min(0).max(60),
    sampleReminderDays: z.number().int().min(0).max(180),
    dormantDays: z.number().int().min(14).max(1000),
    lostDays: z.number().int().min(15).max(2000),
    dormantReminder: z.boolean(),
    reorderReminderDays: z.number().int().min(0).max(60),
    expiryMailCustomer: z.boolean(),
    digestHour: z.number().int().min(0).max(23),
    mailRetentionDays: retention,
    auditRetentionDays: retention,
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
const code = z.string().trim().max(10);
const LoginBody = z.object({ email: f.email, password: z.string().max(200), code: code.optional() });
const EnableBody = z.object({ secret: z.string().regex(/^[A-Z2-7]{32}$/), code, password: z.string().max(200) });
const DisableBody = z.object({ code, password: z.string().max(200) });
const AdminBody = z.object({ email: f.email, name: f.text(128), password: f.password, role: z.enum(ROLES) });
const RoleBody = z.object({ role: z.enum(ROLES) });
const PasswordBody = z.object({ current: z.string().max(200), next: f.password });

const AuditQuery = f.page.extend({ adminId: f.id.optional() });

@Controller('api/site')
export class SiteController {
  constructor(private readonly settings: SettingsService, private readonly media: MediaService, private readonly mail: MailService) {}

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
      whatsapp: s.whatsapp,
      sendsMail: !!this.mail.provider,
      chat: s.chatUrl && s.chatChannel ? { url: s.chatUrl, channel: s.chatChannel } : null,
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
    private readonly audit: AuditInterceptor,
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
    if (admin.totp_secret) {
      if (!body.code) throw new UnauthorizedException({ message: 'Enter the code from your authenticator app', code: 'two_factor' });
      await this.useCode(admin, body.code);
    }
    this.limiter.clear(key);
    await this.sessions.start(res, 'admin', admin.id);
    await this.audit.write(admin, 'POST auth/login', admin.id, [], req.ip);
    return { ok: true };
  }

  /** Accepts a code once; guesses are limited per account, whatever address they come from. */
  private async useCode(admin: { id: number; totp_secret: string | null; totp_step: number | null }, given: string): Promise<void> {
    const key = `two-factor:${admin.id}`;
    this.limiter.take(key, 10, 15);
    const secret = admin.totp_secret && unseal(admin.totp_secret, `admin:${admin.id}`);
    if (admin.totp_secret && !secret) throw new ConflictException({ message: 'The key for two-factor authentication is missing; reset this account on the server', code: 'two_factor_key' });
    const step = secret ? matchStep(secret, given, admin.totp_step) : null;
    const spent = step && (await this.db.updateTable('admins').set({ totp_step: step }).where('id', '=', admin.id)
      .where((eb) => eb.or([eb('totp_step', 'is', null), eb('totp_step', '<', step)])).executeTakeFirst());
    if (!spent || !spent.numUpdatedRows) throw new BadRequestException({ message: 'The code is wrong or was already used', code: 'two_factor_wrong' });
    this.limiter.clear(key);
  }

  private async confirmPassword(id: number, password: string) {
    this.limiter.take(`admin-confirm:${id}`, 10, 15);
    const row = await this.db.selectFrom('admins').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    if (!(await verifyPassword(password, row.password_hash))) throw new BadRequestException('Current password is wrong');
    this.limiter.clear(`admin-confirm:${id}`);
    return row;
  }

  /** A fresh secret; nothing changes until a code made from it is confirmed. */
  @Post('two-factor/new')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @ReadOnly()
  async newTwoFactor(@CurrentAdmin() me: Admin) {
    const secret = newSecret();
    return { secret, url: otpauthUrl(secret, (await this.settings.site()).siteName, me.email) };
  }

  @Post('two-factor')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Roles('sales', 'finance')
  async enableTwoFactor(@CurrentAdmin() me: Admin, @Body(zod(EnableBody)) b: z.output<typeof EnableBody>, @Res({ passthrough: true }) res: Response) {
    const row = await this.confirmPassword(me.id, b.password);
    if (row.totp_secret) throw new ConflictException('Two-factor authentication is already on');
    const step = matchStep(b.secret, b.code, null);
    if (!step) throw new BadRequestException({ message: 'The code is wrong; check that the phone shows the right time', code: 'two_factor_wrong' });
    await this.db.updateTable('admins').set({ totp_secret: seal(b.secret, `admin:${me.id}`), totp_step: step }).where('id', '=', me.id).execute();
    await this.sessions.endAll('admin', me.id);
    await this.sessions.start(res, 'admin', me.id);
    return { ok: true };
  }

  @Post('two-factor/off')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Roles('sales', 'finance')
  async disableTwoFactor(@CurrentAdmin() me: Admin, @Body(zod(DisableBody)) b: z.output<typeof DisableBody>) {
    await this.useCode(await this.confirmPassword(me.id, b.password), b.code);
    await this.db.updateTable('admins').set({ totp_secret: null, totp_step: null }).where('id', '=', me.id).execute();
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
  @Roles('sales', 'finance')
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
    return { settings: await this.settings.site(), mailProvider: this.mail.provider, catalogHound: !!process.env.CATALOGHOUND_URL, ai: !!process.env.ANTHROPIC_API_KEY, imap: !!process.env.IMAP_URL, chatIdentity: !!process.env.CHATHOUND_IDENTITY_SECRET, chatQuotes: !!chatToken() };
  }

  @Put('settings')
  async put(@CurrentAdmin() me: Admin, @Body(zod(SettingsBody)) body: z.output<typeof SettingsBody>, @Req() req: Request) {
    const before = await this.settings.site();
    const next = { ...before, ...body };
    if (!next.locales.includes(next.defaultLocale)) throw new BadRequestException('The default language must be enabled');
    const changes = diff(before, body);
    noteChanges(changes);
    const saved = await this.settings.update(body);
    if (changes.some((c) => c.field === 'bankAccounts')) await this.warnAboutBankAccounts(me, saved, req.ip);
    return saved;
  }

  /** Buyers pay into these accounts: a change nobody expected has to be noticed the same day. */
  private async warnAboutBankAccounts(me: Admin, site: SiteSettings, ip: string | undefined): Promise<void> {
    const admins = await this.db.selectFrom('admins').select('email').where('role', '=', 'admin').execute();
    const heading = '收款账户已修改 / Bank accounts changed';
    const html = layout({
      siteName: site.siteName, heading,
      paragraphs: [
        `${me.name} (${me.email}) 修改了收款账户，IP ${ip?.replace(/^::ffff:/, '') ?? '?'}。如果不是您或同事操作，请立即检查账户、修改密码。`,
        `${me.name} changed the bank accounts printed on invoices. If this was unexpected, check them and change your passwords now.`,
      ],
      rows: site.bankAccounts.map((b) => [`${b.label} (${b.currency})`, `${b.beneficiary}, ${b.bankName}, …${b.accountNumber.slice(-4)}`]),
      button: { label: '检查收款账户 / Review', url: `${env.appUrl}/admin/settings?tab=bank` },
    });
    for (const a of admins) await this.mail.queue(this.db, { to: a.email, subject: `${heading} — ${site.siteName}`, html });
  }

  @Post('settings/test-email')
  async testEmail(@CurrentAdmin() me: Admin) {
    await this.mail.sendNow(me.email, 'QuoteHound test email', '<p>Email delivery works. 邮件发送正常。</p>');
    return { ok: true };
  }

  @Get('emails')
  @Roles()
  emails() {
    return this.db
      .selectFrom('emails')
      .select(['id', 'recipient', 'subject', 'status', 'attempts', 'error', 'created_at as createdAt'])
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
  }

  @Get('audit')
  @Roles()
  async auditLog(@Query(zod(AuditQuery)) q: z.output<typeof AuditQuery>): Promise<Page<AuditEntry>> {
    let query = this.db.selectFrom('audit_log');
    if (q.adminId) query = query.where('admin_id', '=', q.adminId);
    if (q.q) query = query.where('action', 'like', `%${escapeLike(q.q)}%`);
    const [rows, count] = await Promise.all([
      query.selectAll().orderBy('id', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id, admin: r.admin_name, action: r.action, targetId: r.target_id, changes: parseJson<Change[]>(r.changes, []), ip: r.ip, createdAt: r.created_at.toISOString(),
      })),
      page: q.page, pageSize: q.pageSize, total: Number(count.n),
    };
  }

  @Get('admins')
  @Roles()
  admins() {
    return this.db.selectFrom('admins').select(['id', 'email', 'name', 'role', 'created_at as createdAt']).select((eb) => eb('totp_secret', 'is not', null).as('two_factor')).orderBy('id').execute()
      .then((rows) => rows.map(({ two_factor, ...r }) => ({ ...r, twoFactor: !!two_factor })));
  }

  @Post('admins')
  async addAdmin(@Body(zod(AdminBody)) body: z.output<typeof AdminBody>) {
    const r = await this.db
      .insertInto('admins')
      .values({ email: body.email, name: body.name, role: body.role, password_hash: await hashPassword(body.password) })
      .executeTakeFirstOrThrow();
    noteChanges(diff({}, { email: body.email, role: body.role }));
    return { id: Number(r.insertId) };
  }

  @Put('admins/:id')
  async setRole(@CurrentAdmin() me: Admin, @Param('id', ParseIntPipe) id: number, @Body(zod(RoleBody)) body: z.output<typeof RoleBody>) {
    if (id === me.id) throw new BadRequestException('You cannot change your own role');
    await this.changeStaff(id, me, (trx) => trx.updateTable('admins').set({ role: body.role }).where('id', '=', id).execute(), { role: body.role });
    return { ok: true };
  }

  /** For a colleague who lost their phone. */
  @Delete('admins/:id/two-factor')
  async resetTwoFactor(@CurrentAdmin() me: Admin, @Param('id', ParseIntPipe) id: number) {
    if (id === me.id) throw new BadRequestException('Turn it off under "My account"');
    const target = await this.db.selectFrom('admins').select('email').where('id', '=', id).executeTakeFirst();
    if (!target) throw new NotFoundException('Account not found');
    noteChanges([{ item: target.email, field: 'two_factor', from: 'on', to: 'off' }]);
    await this.db.updateTable('admins').set({ totp_secret: null, totp_step: null }).where('id', '=', id).execute();
    return { ok: true };
  }

  /** Locks all accounts, so two administrators cannot remove each other at once. */
  private async changeStaff(id: number, me: Admin, change: (trx: Executor) => Promise<unknown>, after: { role: string }): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const all = await trx.selectFrom('admins').select(['id', 'email', 'role']).orderBy('id').forUpdate().execute();
      const target = all.find((a) => a.id === id);
      if (!target) throw new NotFoundException('Account not found');
      if (all.find((a) => a.id === me.id)?.role !== 'admin') throw new ForbiddenException('Your role does not allow this');
      await change(trx);
      noteChanges(diff(target, after, target.email));
    });
  }

  @Delete('admins/:id')
  async removeAdmin(@CurrentAdmin() me: Admin, @Param('id', ParseIntPipe) id: number) {
    // You cannot remove yourself, so one admin always remains.
    if (id === me.id) throw new BadRequestException('You cannot delete your own account');
    await this.changeStaff(id, me, (trx) => trx.deleteFrom('admins').where('id', '=', id).execute(), { role: '' });
    await this.sessions.endAll('admin', id);
    return { ok: true };
  }
}
