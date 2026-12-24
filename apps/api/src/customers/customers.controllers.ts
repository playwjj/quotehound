import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Req, Res,
  UnauthorizedException, UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AdminCustomer, CustomerList, CustomerOverview, CustomerProfile, Locale } from '@quotehound/shared';
import { hashPassword, verifyPassword } from '../auth/password';
import { AdminGuard, CustomerGuard, Sessions, Viewer, ViewerGuard, type Customer } from '../auth/sessions';
import { diff, noteChanges } from '../auth/audit';
import { Roles } from '../auth/roles';
import { f, RateLimiter, zod } from '../common/http';
import { asLocale, escapeLike, isDuplicate, newToken, sha256 } from '../common/util';
import { DB, type Db, type Executor } from '../db/database';
import { env } from '../env';
import { MailService } from '../mail/mail.service';
import { buyerText, layout } from '../mail/templates';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';
import { addActivity, linkGuestInquiries } from './activities';
import { contactFilters, ContactsService, LetterBody, TagsBody } from './contacts.service';
import { CustomerHistoryService } from './history.service';

const Profile = z.object({ contactName: f.optionalText(128), companyName: f.optionalText(255), country: f.optionalText(64), phone: f.optionalText(64) });
const RegisterBody = Profile.extend({ email: f.email, password: f.password, locale: f.locale.default('en'), applicationNote: f.optionalText(2000) });
const LoginBody = z.object({ email: f.email, password: z.string().max(200) });
const ForgotBody = z.object({ email: f.email, locale: f.locale.default('en') });
const ResetBody = z.object({ token: z.string().max(100), password: f.password });
const VerifyBody = z.object({ token: z.string().max(100) });
const ResendBody = z.object({ locale: f.locale.default('en') });
const PasswordBody = z.object({ current: z.string().max(200), next: f.password });
const AdminBody = Profile.extend({
  tier: f.text(64),
  approvalStatus: z.enum(['pending', 'approved', 'rejected']),
  taxExempt: z.boolean(),
  merchantNote: f.optionalText(5000),
  /** True when staff confirmed the address another way, e.g. by phone. It is never taken back here. */
  emailVerified: z.boolean().optional(),
});
const ListQuery = f.page.extend({ approval: z.enum(['pending', 'approved', 'rejected']).optional() });

const ContactsQuery = f.page.extend(contactFilters);

const EmailQuery = z.object({ email: f.email });
const TimelineQuery = f.page.extend({ email: f.email, filter: z.enum(['quotes', 'mail', 'notes']).optional() });
const NoteBody = z.object({ email: f.email, note: f.text(5000) });

const profile = (c: Customer): CustomerProfile => ({
  id: c.id, email: c.email, contactName: c.contact_name, companyName: c.company_name, country: c.country, phone: c.phone, tier: c.tier, approvalStatus: c.approval_status, emailVerified: !!c.email_verified_at,
});
const adminView = (c: Customer): Omit<AdminCustomer, 'quoteCount'> => ({
  ...profile(c), taxExempt: !!c.tax_exempt, applicationNote: c.application_note, merchantNote: c.merchant_note, createdAt: c.created_at.toISOString(),
});
const columns = (p: z.output<typeof Profile>) => ({ contact_name: p.contactName, company_name: p.companyName, country: p.country, phone: p.phone });

@Controller('api/auth')
@UseGuards(ViewerGuard)
export class CustomerAuthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: Sessions,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get('me')
  me(@Viewer() viewer: Customer | null) {
    return { customer: viewer && profile(viewer) };
  }

  /** Registering applies for wholesale prices; inquiries never need it. */
  @Post('register')
  async register(@Body(zod(RegisterBody)) b: z.output<typeof RegisterBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.limiter.take(`register:${req.ip}`, 10, 60);
    const site = await this.settings.site();
    const password_hash = await hashPassword(b.password);
    let id: number;
    try {
      id = await this.db.transaction().execute(async (trx) => {
        const r = await trx
          .insertInto('customers')
          .values({ email: b.email, ...columns(b), password_hash, locale: b.locale, application_note: b.applicationNote, merchant_note: null })
          .executeTakeFirstOrThrow();
        await addActivity(trx, b.email, 'customer', 'registered');
        const heading = `新客户待审核 / New customer to review: ${b.companyName ?? b.email}`;
        await this.mail.queue(trx, {
          to: site.notifyEmail,
          replyTo: b.email,
          subject: heading,
          html: layout({
            siteName: site.siteName, heading, paragraphs: [b.applicationNote ?? ''],
            rows: [['Email', b.email], ['Company', b.companyName ?? ''], ['Country', b.country ?? '']],
            button: { label: '去审核 / Review', url: `${env.appUrl}/admin/customers` },
          }),
        });
        await this.sendVerification(trx, { id: Number(r.insertId), email: b.email }, b.locale, site.siteName);
        return Number(r.insertId);
      });
    } catch (e) {
      if (isDuplicate(e)) throw new ConflictException({ message: 'This email is already registered', code: 'email_taken' });
      throw e;
    }
    await this.sessions.start(res, 'customer', id);
    return { ok: true };
  }

  private async sendVerification(db: Executor, c: { id: number; email: string }, locale: Locale, siteName: string): Promise<void> {
    const token = newToken();
    const t = buyerText[locale];
    await db.insertInto('password_resets').values({ token_hash: sha256(token), customer_id: c.id, purpose: 'verify', expires_at: new Date(Date.now() + 3 * 86_400_000) }).execute();
    await this.mail.queue(db, {
      to: c.email,
      subject: `${t.verify} — ${siteName}`,
      html: layout({ siteName, heading: t.verify, paragraphs: [t.verifyBody], button: { label: t.verifyButton, url: `${env.appUrl}/${locale}/account/verify?token=${token}` } }),
    });
  }

  @Post('verify/resend')
  @HttpCode(200)
  async resendVerification(@Viewer() me: Customer | null, @Body(zod(ResendBody)) b: z.output<typeof ResendBody>) {
    if (!me) throw new UnauthorizedException('Please sign in');
    if (me.email_verified_at) return { ok: true };
    if (!this.mail.provider) throw new BadRequestException({ message: 'This site cannot send email; please contact us', code: 'mail_off' });
    this.limiter.take(`verify:${me.id}`, 3, 60);
    await this.sendVerification(this.db, me, b.locale, (await this.settings.site()).siteName);
    return { ok: true };
  }

  /** The customer opened a link we sent to the address. Does nothing the second time. */
  private async confirmed(trx: Executor, id: number): Promise<void> {
    const c = await trx.selectFrom('customers').select(['id', 'email', 'email_verified_at']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!c || c.email_verified_at) return;
    await trx.updateTable('customers').set({ email_verified_at: new Date() }).where('id', '=', id).execute();
    await addActivity(trx, c.email, 'customer', 'email_verified');
    await linkGuestInquiries(trx, c);
  }

  /** Called by a button, not by opening the link: mail scanners open links on their own. */
  @Post('verify')
  @HttpCode(200)
  async verify(@Body(zod(VerifyBody)) b: z.output<typeof VerifyBody>) {
    const row = await this.db.selectFrom('password_resets').selectAll().where('token_hash', '=', sha256(b.token)).where('purpose', '=', 'verify').where('expires_at', '>', new Date()).executeTakeFirst();
    if (!row) throw new BadRequestException({ message: 'This link has expired; request a new one', code: 'reset_expired' });
    await this.db.transaction().execute(async (trx) => {
      await this.confirmed(trx, row.customer_id);
      await trx.deleteFrom('password_resets').where('customer_id', '=', row.customer_id).where('purpose', '=', 'verify').execute();
    });
    return { ok: true };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body(zod(LoginBody)) b: z.output<typeof LoginBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = `login:${req.ip}:${b.email}`;
    this.limiter.take(key, 10, 15);
    const c = await this.db.selectFrom('customers').select(['id', 'password_hash']).where('email', '=', b.email).executeTakeFirst();
    if (!c?.password_hash || !(await verifyPassword(b.password, c.password_hash))) {
      throw new UnauthorizedException({ message: 'Wrong email or password', code: 'bad_login' });
    }
    this.limiter.clear(key);
    await this.sessions.start(res, 'customer', c.id);
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(req, res, 'customer');
    return { ok: true };
  }

  /** Always answers the same, so it does not reveal who has an account. */
  @Post('forgot')
  @HttpCode(200)
  async forgot(@Body(zod(ForgotBody)) b: z.output<typeof ForgotBody>, @Req() req: Request) {
    this.limiter.take(`forgot:${req.ip}`, 5, 60);
    this.limiter.take(`forgot:${b.email}`, 5, 60);
    const c = await this.db.selectFrom('customers').select('id').where('email', '=', b.email).executeTakeFirst();
    if (c) {
      const token = newToken();
      const site = await this.settings.site();
      const t = buyerText[b.locale];
      await this.db.insertInto('password_resets').values({ token_hash: sha256(token), customer_id: c.id, expires_at: new Date(Date.now() + 3_600_000) }).execute();
      await this.mail.queue(this.db, {
        to: b.email,
        subject: `${t.reset} — ${site.siteName}`,
        html: layout({ siteName: site.siteName, heading: t.reset, paragraphs: [t.resetBody], button: { label: t.resetButton, url: `${env.appUrl}/${b.locale}/account/reset?token=${token}` } }),
      });
    }
    return { ok: true };
  }

  @Post('reset')
  @HttpCode(200)
  async reset(@Body(zod(ResetBody)) b: z.output<typeof ResetBody>, @Res({ passthrough: true }) res: Response) {
    const password_hash = await hashPassword(b.password);
    const row = await this.db.selectFrom('password_resets').selectAll().where('token_hash', '=', sha256(b.token)).where('purpose', '=', 'reset').where('expires_at', '>', new Date()).executeTakeFirst();
    if (!row) throw new BadRequestException({ message: 'This link has expired; request a new one', code: 'reset_expired' });
    // The link went to the address, so this proves who owns it as well.
    await this.db.transaction().execute(async (trx) => {
      await this.confirmed(trx, row.customer_id);
      await trx.updateTable('customers').set({ password_hash }).where('id', '=', row.customer_id).execute();
      await trx.deleteFrom('password_resets').where('customer_id', '=', row.customer_id).execute();
    });
    await this.sessions.endAll('customer', row.customer_id);
    await this.sessions.start(res, 'customer', row.customer_id);
    return { ok: true };
  }
}

@Controller('api/account')
@UseGuards(CustomerGuard)
export class AccountController {
  constructor(@Inject(DB) private readonly db: Db, private readonly quotes: QuotesService, private readonly sessions: Sessions) {}

  @Get('quotes')
  list(@Viewer() me: Customer, @Query(zod(f.page)) q: z.output<typeof f.page>) {
    return this.quotes.forCustomer(me.id, q.page, q.pageSize);
  }

  /** Items of an earlier inquiry that are still sold, for ordering again. */
  @Get('quotes/:token/items')
  items(@Viewer() me: Customer, @Param('token') token: string) {
    return this.db
      .selectFrom('quote_lines as l')
      .innerJoin('quote_requests as q', 'q.id', 'l.quote_request_id')
      .innerJoin('products as p', 'p.id', 'l.product_id')
      .select(['p.slug', 'l.variant_id as variantId', 'l.qty'])
      .where('q.access_token', '=', token)
      .where('q.customer_id', '=', me.id)
      .where('p.status', '=', 'published')
      .orderBy('l.sort_order')
      .execute();
  }

  @Put('profile')
  async update(@Viewer() me: Customer, @Body(zod(Profile)) b: z.output<typeof Profile>) {
    await this.db.updateTable('customers').set(columns(b)).where('id', '=', me.id).execute();
    return { ok: true };
  }

  @Put('password')
  async password(@Viewer() me: Customer, @Body(zod(PasswordBody)) b: z.output<typeof PasswordBody>, @Res({ passthrough: true }) res: Response) {
    if (!me.password_hash || !(await verifyPassword(b.current, me.password_hash))) {
      throw new BadRequestException({ message: 'Current password is wrong', code: 'bad_password' });
    }
    await this.db.updateTable('customers').set({ password_hash: await hashPassword(b.next) }).where('id', '=', me.id).execute();
    await this.sessions.endAll('customer', me.id);
    await this.sessions.start(res, 'customer', me.id);
    return { ok: true };
  }
}

/** Reached from mails. Opening the link changes nothing, because mail scanners open links on their own. */
@Controller('api/unsubscribe/:token')
export class UnsubscribeController {
  constructor(private readonly contacts: ContactsService, private readonly settings: SettingsService, private readonly limiter: RateLimiter) {}

  /** Mail programs that know no one-click button open the address of the header instead. */
  @Get()
  async page(@Param('token') token: string, @Res() res: Response) {
    res.redirect(302, `${env.appUrl}/${(await this.settings.site()).defaultLocale}/unsubscribe?token=${encodeURIComponent(token)}`);
  }

  @Post()
  @HttpCode(200)
  async unsubscribe(@Param('token') token: string, @Req() req: Request) {
    this.limiter.take(`unsubscribe:${req.ip}`, 60, 60);
    await this.contacts.subscribe(token, false);
    return { ok: true };
  }

  @Post('undo')
  @HttpCode(200)
  async undo(@Param('token') token: string, @Req() req: Request) {
    this.limiter.take(`unsubscribe:${req.ip}`, 60, 60);
    await this.contacts.subscribe(token, true);
    return { ok: true };
  }
}

@Controller('api/admin/customers')
@UseGuards(AdminGuard)
export class AdminCustomersController {
  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly mail: MailService, private readonly history: CustomerHistoryService, private readonly contacts: ContactsService) {}

  /** Everybody has an email address, guests have nothing else: it identifies the customer here. */
  @Get('overview')
  async overview(@Query(zod(EmailQuery)) { email }: z.output<typeof EmailQuery>): Promise<CustomerOverview> {
    const [o, c] = await Promise.all([this.history.overview(email), this.db.selectFrom('customers').selectAll().where('email', '=', email).executeTakeFirst()]);
    if (!o) throw new NotFoundException('Customer not found');
    return { ...o, account: c ? { ...adminView(c), quoteCount: o.inquiries } : null };
  }

  @Get('timeline')
  timeline(@Query(zod(TimelineQuery)) q: z.output<typeof TimelineQuery>) {
    return this.history.timeline(q.email, q.filter, q.page, q.pageSize);
  }

  /** Everybody, with and without an account. */
  @Get('all')
  async all(@Query(zod(ContactsQuery)) q: z.output<typeof ContactsQuery>): Promise<CustomerList> {
    const { list, contact } = await this.contacts.find(q);
    const data = list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map(({ notice: _n, locale: _l, ...c }) => c);
    return { data, page: q.page, pageSize: q.pageSize, total: list.length, contact };
  }

  @Get('tags')
  tags() {
    return this.contacts.tags();
  }

  @Put('tags')
  @Roles('sales')
  async setTags(@Body(zod(TagsBody)) b: z.output<typeof TagsBody>) {
    await this.history.setTags(b.email, b.tags);
    return { ok: true };
  }

  @Get('draft')
  draft(@Query(zod(EmailQuery)) { email }: z.output<typeof EmailQuery>) {
    return this.contacts.draft(email);
  }

  @Post('message')
  @HttpCode(200)
  @Roles('sales')
  async message(@Body(zod(LetterBody)) b: z.output<typeof LetterBody>) {
    await this.contacts.write(b);
    return { ok: true };
  }

  @Post('notes')
  @Roles('sales', 'finance')
  async addNote(@Body(zod(NoteBody)) b: z.output<typeof NoteBody>) {
    return { id: await this.history.addNote(b.email, b.note) };
  }

  @Delete('notes/:id')
  @Roles('sales', 'finance')
  async deleteNote(@Param('id', ParseIntPipe) id: number) {
    await this.history.deleteNote(id);
    return { ok: true };
  }

  @Get()
  async list(@Query(zod(ListQuery)) q: z.output<typeof ListQuery>) {
    let query = this.db.selectFrom('customers as c');
    if (q.approval) query = query.where('c.approval_status', '=', q.approval);
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      query = query.where((eb) => eb.or([eb('c.email', 'like', like), eb('c.company_name', 'like', like), eb('c.contact_name', 'like', like)]));
    }
    const [rows, count] = await Promise.all([
      query
        .selectAll('c')
        .select((eb) => eb.selectFrom('quote_requests as q').select(eb.fn.countAll<number>().as('n')).whereRef('q.customer_id', '=', 'c.id').as('quote_count'))
        .orderBy('c.id', 'desc')
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map((c): AdminCustomer => ({ ...adminView(c), quoteCount: Number(c.quote_count) })),
      page: q.page,
      pageSize: q.pageSize,
      total: Number(count.n),
    };
  }

  @Put(':id')
  @Roles('sales')
  async update(@Param('id', ParseIntPipe) id: number, @Body(zod(AdminBody)) b: z.output<typeof AdminBody>) {
    const site = await this.settings.site();
    if (!site.tiers.includes(b.tier)) throw new BadRequestException('Unknown tier');
    await this.db.transaction().execute(async (trx) => {
      const c = await trx.selectFrom('customers').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
      if (!c) throw new NotFoundException('Customer not found');
      const values = { ...columns(b), tier: b.tier, approval_status: b.approvalStatus, tax_exempt: b.taxExempt ? 1 : 0, merchant_note: b.merchantNote };
      const verified = b.emailVerified && !c.email_verified_at ? { email_verified_at: new Date() } : {};
      noteChanges(diff(c, { ...values, ...verified }));
      await trx
        .updateTable('customers')
        .set({ ...values, ...verified })
        .where('id', '=', id)
        .execute();
      if (verified.email_verified_at) {
        await addActivity(trx, c.email, 'merchant', 'email_verified');
        await linkGuestInquiries(trx, c);
      }
      if (b.approvalStatus !== c.approval_status) await addActivity(trx, c.email, 'merchant', 'approval', { data: { to: b.approvalStatus } });
      if (b.tier !== c.tier) await addActivity(trx, c.email, 'merchant', 'tier', { data: { from: c.tier, to: b.tier } });
      if (b.approvalStatus === 'approved' && c.approval_status !== 'approved') {
        const locale = asLocale(c.locale);
        const t = buyerText[locale];
        await this.mail.queue(trx, {
          to: c.email,
          replyTo: site.contactEmail || site.notifyEmail,
          subject: `${t.approved} — ${site.siteName}`,
          html: layout({ siteName: site.siteName, heading: t.approved, paragraphs: [t.approvedBody], button: { label: t.signIn, url: `${env.appUrl}/${locale}/account/login` } }),
        });
      }
    });
    return { ok: true };
  }
}
