import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, Logger, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { concatMap, Observable } from 'rxjs';
import type { Change } from '@quotehound/shared';
import { toJson } from '../common/util';
import { DB, type Db } from '../db/database';
import { READ_ONLY } from './roles';
import type { Admin, AppRequest } from './sessions';

interface Context { admin: Admin | null; changes: Change[] }
const store = new AsyncLocalStorage<Context>();

/** Staff member behind the current request; null for buyers and background jobs. */
export const currentAdmin = (): Admin | null => store.getStore()?.admin ?? null;

/** Adds before/after values to the audit entry of the current request. */
export function noteChanges(changes: Change[]): void {
  store.getStore()?.changes.push(...changes);
}

const text = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '';
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // DECIMAL columns come back padded: "2.5000" and "2.5" are the same value.
  const plain = /^-?\d+\.\d+$/.test(s) ? s.replace(/\.?0+$/, '') : s;
  return plain.length > 300 ? `${plain.slice(0, 300)}…` : plain;
};
const same = (a: unknown, b: unknown) => (typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a ?? null) === JSON.stringify(b ?? null) : text(a) === text(b));

/** Fields of `after` that differ from `before`. `item` names the row, e.g. a product on a quotation. */
export function diff(before: object, after: object, item?: string): Change[] {
  return Object.entries(after).flatMap(([field, to]) => {
    const from = (before as Record<string, unknown>)[field];
    return to === undefined || same(from, to) ? [] : [{ ...(item ? { item } : {}), field, from: text(from), to: text(to) }];
  });
}

/** Records every successful write in the admin API, with who did it. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly log = new Logger('Audit');
  constructor(@Inject(DB) private readonly db: Db, private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const admin = req.admin;
    if (!admin) return next.handle();
    const context: Context = { admin, changes: [] };
    const run = new Observable((sub) => store.run(context, () => next.handle().subscribe(sub)));
    if (req.method === 'GET' || this.reflector.get(READ_ONLY, ctx.getHandler())) return run;
    return run.pipe(
      concatMap(async (result) => {
        const id = Number(req.params.id ?? (result as { id?: number } | null)?.id);
        await this.write(admin, `${req.method} ${String(req.route?.path ?? req.path).replace('/api/admin/', '')}`, Number.isInteger(id) ? id : null, context.changes, req.ip);
        return result;
      }),
    );
  }

  async write(admin: Pick<Admin, 'id' | 'name'>, action: string, targetId: number | null, changes: Change[], ip?: string): Promise<void> {
    try {
      await this.db
        .insertInto('audit_log')
        .values({ admin_id: admin.id, admin_name: admin.name, action: action.slice(0, 128), target_id: targetId, changes: changes.length ? toJson(changes) : null, ip: ip?.replace(/^::ffff:/, '') ?? null })
        .execute();
    } catch (e) {
      // The change itself is committed; failing the request now would only mislead.
      this.log.error(`Could not record "${action}" by ${admin.name}: ${(e as Error).message}`);
    }
  }
}
