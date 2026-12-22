import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { LOCALES, pickText, type Locale, type LocalizedText } from '@quotehound/shared';
import type { Executor } from '../db/database';

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export const toJson = (value: unknown): string | null =>
  value === null || value === undefined ? null : JSON.stringify(value);

export const newToken = (): string => randomBytes(32).toString('base64url');
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export function asLocale(value: unknown, fallback: Locale = 'en'): Locale {
  return LOCALES.includes(value as Locale) ? (value as Locale) : fallback;
}

/** Localized JSON column -> text. */
export const localText = (json: unknown, locale: Locale): string =>
  pickText(parseJson<LocalizedText>(json, {}), locale);

/** Per-locale overrides of a row's base columns, e.g. {"zh":{"name":"…"}}. */
export type Translations = Partial<Record<Locale, Record<string, string | null | undefined>>>;

export function translated<T extends string | null>(base: T, translations: unknown, locale: Locale, field: string): T | string {
  return parseJson<Translations>(translations, {})[locale]?.[field] || base;
}

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export const escapeLike = (s: string): string => s.replace(/[%_\\]/g, '\\$&');

/** Today's date in the merchant's timezone, as YYYY-MM-DD. */
export function today(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Next document number, e.g. PI-2026-0001. Call inside the document's transaction. */
export async function nextNumber(trx: Executor, prefix: string, year: string): Promise<string> {
  const name = `${prefix}-${year}`;
  await sql`INSERT INTO counters (name, value) VALUES (${name}, 1) ON DUPLICATE KEY UPDATE value = value + 1`.execute(trx);
  const row = await trx.selectFrom('counters').select('value').where('name', '=', name).executeTakeFirstOrThrow();
  return `${name}-${String(row.value).padStart(4, '0')}`;
}

export const isDuplicate = (e: unknown): boolean => (e as { code?: string })?.code === 'ER_DUP_ENTRY';
