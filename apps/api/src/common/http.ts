import {
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
  type PipeTransform,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CURRENCIES, INCOTERMS, LOCALES, isMoney, toUnits } from '@quotehound/shared';
import { isDuplicate, slugify } from './util';

/** @Body(zod(Schema)) validates and strips unknown fields. */
export function zod<S extends z.ZodType>(schema: S): PipeTransform<unknown, z.output<S>> {
  return {
    transform(value) {
      const r = schema.safeParse(value ?? {});
      if (r.success) return r.data;
      throw new BadRequestException({
        message: r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '),
        fields: r.error.issues.map((i) => i.path.join('.')),
      });
    },
  };
}

const trimmed = (max: number) => z.string().trim().max(max);
/** Optional text: "" and missing become null. */
const optionalText = (max: number) => trimmed(max).nullish().transform((v) => v || null);
const money = z
  .union([z.string(), z.number()])
  .transform(String)
  .refine((v) => isMoney(v) && toUnits(v) >= 0n, 'must be a non-negative amount with at most 4 decimals');
const optionalMoney = z.preprocess((v) => (v === '' || v === undefined ? null : v), money.nullable());
const percent = money.refine((v) => isMoney(v) && toUnits(v) <= 100_0000n && /^\d+(\.\d{1,3})?0?$/.test(v), 'must be a percentage between 0 and 100');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD').refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}, 'is not a calendar date');

/** Field types shared by the request schemas. */
export const f = {
  id: z.coerce.number().int().positive(),
  text: (max: number) => trimmed(max).min(1),
  optionalText,
  email: z.string().trim().toLowerCase().max(191).pipe(z.email()),
  password: z.string().min(10, 'must be at least 10 characters').max(200),
  money,
  optionalMoney,
  percent,
  optionalPercent: z.preprocess((v) => (v === '' || v === undefined ? null : v), percent.nullable()),
  date,
  optionalDate: z.preprocess((v) => v || null, date.nullable()),
  locale: z.enum(LOCALES),
  currency: z.enum(CURRENCIES),
  incoterm: z.preprocess((v) => v || null, z.enum(INCOTERMS).nullable()),
  slug: trimmed(120).transform(slugify),
  localized: (max: number) =>
    z.object({ en: z.string().max(max).optional(), zh: z.string().max(max).optional() }).default({}),
  page: z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(20),
    q: z.string().trim().max(100).optional(),
  }),
};

/** http(s), mailto, tel or a path on this site; never javascript: and friends. */
export const safeUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(v), 'must be a site path or an http(s) link');

/** Fixed-window counter per key; state is per process, which is all one container needs. */
@Injectable()
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  take(key: string, limit: number, windowMinutes: number): void {
    if (process.env.RATE_LIMIT === 'off') return;
    const now = Date.now();
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const hit = this.hits.get(key);
    if (!hit || hit.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMinutes * 60_000 });
      return;
    }
    if (++hit.count > limit) {
      throw new HttpException('Too many attempts, please try again later', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  clear(key: string): void {
    this.hits.delete(key);
  }
}

/** One error shape: { statusCode, message, code? }. Unexpected errors are logged, not leaked. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Api');

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) {
      res.destroy();
      return;
    }
    let e = error;
    if (e instanceof RangeError) e = new BadRequestException(e.message); // money rules
    else if (isDuplicate(e)) e = new ConflictException('A record with the same unique value already exists');
    if (e instanceof HttpException) {
      const body = e.getResponse();
      res.status(e.getStatus()).json({
        statusCode: e.getStatus(),
        ...(typeof body === 'string' ? { message: body } : body),
      });
      return;
    }
    const status = (e as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ statusCode: status, message: (e as Error).message });
      return;
    }
    this.log.error((e as Error)?.stack ?? String(e));
    res.status(500).json({ statusCode: 500, message: 'Internal server error' });
  }
}
