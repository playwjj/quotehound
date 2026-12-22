import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Selectable } from 'kysely';
import { Reflector } from '@nestjs/core';
import { STANDARD_TIER, type Role } from '@quotehound/shared';
import { newToken, sha256 } from '../common/util';
import { DB, type CustomersTable, type Db } from '../db/database';
import { env } from '../env';
import { READ_ONLY, ROLES } from './roles';

export type Customer = Selectable<CustomersTable>;
export interface Admin { id: number; email: string; name: string; role: Role; twoFactor: boolean }
type Kind = 'admin' | 'customer';

const COOKIE: Record<Kind, string> = { admin: 'qh_admin', customer: 'qh_customer' };
const DAYS: Record<Kind, number> = { admin: 1, customer: 30 };

export type AppRequest = Request & { admin?: Admin; customer?: Customer | null };

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null;
  }
  return null;
}

@Injectable()
export class Sessions {
  constructor(@Inject(DB) private readonly db: Db) {}

  async start(res: Response, kind: Kind, userId: number): Promise<void> {
    const token = newToken();
    const maxAge = DAYS[kind] * 86_400_000;
    await this.db
      .insertInto('sessions')
      .values({ token_hash: sha256(token), kind, user_id: userId, expires_at: new Date(Date.now() + maxAge) })
      .execute();
    res.cookie(COOKIE[kind], token, { ...this.cookieOptions(kind), maxAge });
  }

  private cookieOptions(kind: Kind) {
    // Lax for customers: links in emails must arrive signed in.
    return { httpOnly: true, secure: env.secureCookies, sameSite: kind === 'admin' ? 'strict' : 'lax', path: '/' } as const;
  }

  async end(req: Request, res: Response, kind: Kind): Promise<void> {
    const token = readCookie(req, COOKIE[kind]);
    if (token) await this.db.deleteFrom('sessions').where('token_hash', '=', sha256(token)).execute();
    res.clearCookie(COOKIE[kind], this.cookieOptions(kind));
  }

  /** Sign a user out everywhere (after a password change or reset). */
  async endAll(kind: Kind, userId: number): Promise<void> {
    await this.db.deleteFrom('sessions').where('kind', '=', kind).where('user_id', '=', userId).execute();
  }

  async purgeExpired(): Promise<void> {
    await this.db.deleteFrom('sessions').where('expires_at', '<', new Date()).execute();
    await this.db.deleteFrom('password_resets').where('expires_at', '<', new Date()).execute();
  }

  private async userId(req: Request, kind: Kind): Promise<number | null> {
    const token = readCookie(req, COOKIE[kind]);
    if (!token) return null;
    const row = await this.db
      .selectFrom('sessions')
      .select('user_id')
      .where('token_hash', '=', sha256(token))
      .where('kind', '=', kind)
      .where('expires_at', '>', new Date())
      .executeTakeFirst();
    return row?.user_id ?? null;
  }

  async admin(req: Request): Promise<Admin | null> {
    const id = await this.userId(req, 'admin');
    if (!id) return null;
    const a = await this.db.selectFrom('admins').select(['id', 'email', 'name', 'role', 'totp_secret']).where('id', '=', id).executeTakeFirst();
    return a ? { id: a.id, email: a.email, name: a.name, role: a.role, twoFactor: !!a.totp_secret } : null;
  }

  async customer(req: Request): Promise<Customer | null> {
    const id = await this.userId(req, 'customer');
    if (!id) return null;
    return (await this.db.selectFrom('customers').selectAll().where('id', '=', id).executeTakeFirst()) ?? null;
  }
}

/** Browsers send Origin on cross-site writes; the session cookie must not work there. */
function assertSameOrigin(req: Request): void {
  if (req.method === 'GET' || req.method === 'HEAD' || !req.headers.origin) return;
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new ForbiddenException('Cross-site request refused');
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: Sessions, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    assertSameOrigin(req);
    const admin = await this.sessions.admin(req);
    if (!admin) throw new UnauthorizedException('Please sign in');
    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    const open = req.method === 'GET' || this.reflector.get<boolean>(READ_ONLY, ctx.getHandler());
    if (admin.role !== 'admin' && !(allowed ? allowed.includes(admin.role) : open)) throw new ForbiddenException('Your role does not allow this');
    req.admin = admin;
    return true;
  }
}

/** Attaches the signed-in customer, if any; never blocks guests. */
@Injectable()
export class ViewerGuard implements CanActivate {
  constructor(private readonly sessions: Sessions) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    assertSameOrigin(req);
    req.customer = await this.sessions.customer(req);
    return true;
  }
}

@Injectable()
export class CustomerGuard extends ViewerGuard {
  override async canActivate(ctx: ExecutionContext): Promise<boolean> {
    await super.canActivate(ctx);
    if (!ctx.switchToHttp().getRequest<AppRequest>().customer) throw new UnauthorizedException('Please sign in');
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().admin);
export const Viewer = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().customer ?? null);

/** Tier prices need approval; everyone else gets the standard list. */
export function tierOf(customer: Pick<Customer, 'tier' | 'approval_status'> | null): string {
  return customer?.approval_status === 'approved' ? customer.tier : STANDARD_TIER;
}
