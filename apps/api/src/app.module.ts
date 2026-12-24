import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { AuditInterceptor } from './auth/audit';
import { AdminGuard, CustomerGuard, Sessions, ViewerGuard } from './auth/sessions';
import { AdminCatalogController } from './catalog/admin-catalog.controller';
import { CatalogController } from './catalog/catalog.controller';
import { CatalogService } from './catalog/catalog.service';
import { RateLimiter } from './common/http';
import { AdminContentController, ContentController } from './content/content.controllers';
import { AdminChatController, ChatController } from './chat/chat.controller';
import { ChatHoundController, ChatTokenGuard } from './chat/chathound.controller';
import { AccountController, AdminCustomersController, CustomerAuthController, UnsubscribeController } from './customers/customers.controllers';
import { ContactsService } from './customers/contacts.service';
import { CustomerHistoryService } from './customers/history.service';
import { createDb, DB, type Db } from './db/database';
import { ImportController } from './catalog/import.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { SalesService } from './dashboard/sales.service';
import { HealthController } from './health.controller';
import { InboundController } from './inbound/inbound.controller';
import { InboundService } from './inbound/inbound.service';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { JobsService } from './jobs/jobs.service';
import { MailService } from './mail/mail.service';
import { MediaController } from './media/media.controller';
import { MediaService } from './media/media.service';
import { PdfService } from './pdf/pdf.service';
import { PriceListsController } from './pricing/price-lists.controller';
import { PricingService } from './pricing/pricing.service';
import { ExportController } from './quotes/export.controller';
import { AdminQuotesController, BuyerQuotesController } from './quotes/quotes.controllers';
import { FollowUpsService } from './quotes/follow-ups.service';
import { QuotesService } from './quotes/quotes.service';
import { AdminAuthController, AdminSettingsController, SiteController } from './settings/settings.controllers';
import { SettingsService } from './settings/settings.service';
import { CatalogHoundController, CatalogHoundSync } from './sync/cataloghound.service';

@Module({
  controllers: [
    HealthController, SiteController, CatalogController, ContentController, BuyerQuotesController, CustomerAuthController, AccountController,
    AdminAuthController, AdminSettingsController, AdminCatalogController, PriceListsController, AdminQuotesController, InvoicesController,
    AdminCustomersController, UnsubscribeController, AdminContentController, MediaController, CatalogHoundController, AiController, InboundController, DashboardController,
    ChatController, AdminChatController, ChatHoundController, ImportController, ExportController,
  ],
  providers: [
    { provide: DB, useFactory: () => createDb() },
    AuditInterceptor, { provide: APP_INTERCEPTOR, useExisting: AuditInterceptor },
    Sessions, AdminGuard, ViewerGuard, CustomerGuard, ChatTokenGuard, RateLimiter, SettingsService, MediaService, MailService, PricingService, CatalogService,
    InvoicesService, QuotesService, PdfService, CatalogHoundSync, AiService, InboundService, JobsService, CustomerHistoryService, ContactsService, FollowUpsService, SalesService,
  ],
})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}
  onApplicationShutdown(): Promise<void> {
    return this.db.destroy();
  }
}
