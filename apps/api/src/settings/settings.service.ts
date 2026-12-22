import { Inject, Injectable } from '@nestjs/common';
import { STANDARD_TIER, type SiteSettings } from '@quotehound/shared';
import { parseJson } from '../common/util';
import { DB, type Db } from '../db/database';

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'QuoteHound',
  companyName: '',
  companyAddress: '',
  contactEmail: '',
  contactPhone: '',
  whatsapp: '',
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
}
