import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { STANDARD_TIER, type SiteSettings } from '@quotehound/shared';
import { parseJson } from '../common/util';
import { DB, type Db } from '../db/database';

/** Address of the ChatHound server, kept without a trailing slash; empty = no chat. */
export const chatUrl = z.string().trim().max(300).refine((v) => {
  if (!v) return true;
  const u = URL.canParse(v) ? new URL(v) : null;
  return !!u && /^https?:$/.test(u.protocol) && u.pathname === '/' && !u.search && !u.hash && !u.username;
}, 'must be the address only, e.g. https://help.example.com').transform((v) => v && new URL(v).origin);
export const chatChannel = z.string().trim().max(100).regex(/^[\w-]*$/, 'is the wg_… key of the channel');
export const chatField = z.string().trim().max(64).regex(/^[\w-]*$/, 'is the key of a ChatHound attribute');

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'QuoteHound',
  companyName: '',
  companyAddress: '',
  contactEmail: '',
  contactPhone: '',
  whatsapp: '',
  chatUrl: '',
  chatChannel: '',
  chatField: '',
  notifyEmail: '',
  logoMediaId: null,
  themeColor: '#0f4c81',
  locales: ['en', 'zh'],
  defaultLocale: 'en',
  currency: 'USD',
  timezone: 'UTC',
  pricesTaxInclusive: false,
  loginPriceNeedsApproval: true,
  tagline: {},
  seoDescription: {},
  nav: [],
  banners: [],
  certificates: [],
  bankAccounts: [],
  taxPresets: [{ label: '出口零税率 / Export 0%', rate: '0' }, { label: '增值税 / VAT 13%', rate: '13' }],
  tiers: [STANDARD_TIER, 'silver', 'gold'],
  reminderDays: 3,
  pendingReminderDays: 1,
  quotedReminderDays: 3,
  unopenedReminderDays: 2,
  expiringReminderDays: 3,
  sampleReminderDays: 7,
  dormantDays: 90,
  lostDays: 180,
  dormantReminder: true,
  reorderReminderDays: 7,
  expiryMailCustomer: false,
  digestHour: 9,
  mailRetentionDays: 0,
  auditRetentionDays: 0,
};

@Injectable()
export class SettingsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async read<T>(key: string): Promise<T | null> {
    const row = await this.db.selectFrom('settings').select('value').where('key', '=', key).executeTakeFirst();
    return row ? parseJson<T | null>(row.value, null) : null;
  }

  async write(key: string, value: unknown): Promise<void> {
    const json = JSON.stringify(value);
    await this.db.insertInto('settings').values({ key, value: json }).onDuplicateKeyUpdate({ value: json }).execute();
  }

  async site(): Promise<SiteSettings> {
    return { ...DEFAULT_SETTINGS, ...(await this.read<Partial<SiteSettings>>('site')) };
  }

  async update(patch: Partial<SiteSettings>): Promise<SiteSettings> {
    const next = { ...(await this.site()), ...patch };
    await this.write('site', next);
    return next;
  }

  /** Deletes logs older than the merchant chose to keep; mails still waiting stay. */
  async purgeLogs(now = Date.now()): Promise<void> {
    const { mailRetentionDays, auditRetentionDays } = await this.site();
    const before = (days: number) => new Date(now - days * 86_400_000);
    if (mailRetentionDays > 0) {
      await this.db.deleteFrom('emails').where('status', '!=', 'queued').where('created_at', '<', before(mailRetentionDays)).execute();
      await this.db.deleteFrom('inbound_emails').where('status', '!=', 'new').where('created_at', '<', before(mailRetentionDays)).execute();
    }
    if (auditRetentionDays > 0) await this.db.deleteFrom('audit_log').where('created_at', '<', before(auditRetentionDays)).execute();
  }
}
