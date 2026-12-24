import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Sessions } from '../auth/sessions';
import { InboundService } from '../inbound/inbound.service';
import { InvoicesService } from '../invoices/invoices.service';
import { MailService } from '../mail/mail.service';
import { FollowUpsService } from '../quotes/follow-ups.service';
import { QuotesService } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';
import { CatalogHoundSync } from '../sync/cataloghound.service';

const MINUTE = 60_000;

/** In-process timers; every task re-checks the database, so a restart loses nothing. */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Jobs');
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly mail: MailService,
    private readonly quotes: QuotesService,
    private readonly followUps: FollowUpsService,
    private readonly invoices: InvoicesService,
    private readonly sessions: Sessions,
    private readonly sync: CatalogHoundSync,
    private readonly inbound: InboundService,
    private readonly settings: SettingsService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.JOBS === 'off') return;
    this.every('mail', 10_000, () => this.mail.flush());
    this.every('expiry', 10 * MINUTE, () => this.quotes.expireDue());
    this.every('reminders', 30 * MINUTE, () => this.invoices.sendReminders());
    this.every('followups', 10 * MINUTE, async () => {
      await this.quotes.expireDue();
      await this.followUps.runDaily();
    });
    this.every('sessions', 360 * MINUTE, () => this.sessions.purgeExpired());
    this.every('retention', 360 * MINUTE, () => this.settings.purgeLogs());
    if (this.inbound.configured) this.every('inbound', Math.max(1, Number(process.env.IMAP_POLL_MINUTES) || 5) * MINUTE, () => this.inbound.poll());
    const minutes = Number(process.env.CATALOGHOUND_SYNC_MINUTES ?? 0);
    if (this.sync.configured && minutes > 0) this.every('cataloghound', Math.max(5, minutes) * MINUTE, () => this.sync.run());
  }

  private every(name: string, ms: number, task: () => Promise<unknown>): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await task();
      } catch (e) {
        this.log.error(`${name}: ${(e as Error).message}`);
      } finally {
        busy = false;
      }
    };
    this.timers.push(setInterval(tick, ms), setTimeout(tick, 3000));
  }

  onApplicationShutdown(): void {
    this.timers.forEach((t) => clearTimeout(t));
  }
}
