import { Kysely, MysqlDialect, type ColumnType, type Generated, type Transaction } from 'kysely';
import { createPool } from 'mysql2';
import type { LostReason } from '@quotehound/shared';

// Money columns are DECIMAL in MariaDB; mysql2 returns them as strings,
// which matches the shared `Money` type. Never parse money into floats.
// JSON columns are read through parseJson() and written with JSON.stringify().

type Json = string | null;
type Created = Generated<Date>;
type Flag = ColumnType<number, number | undefined, number>;
/** DECIMAL NOT NULL DEFAULT 0 */
type Decimal0 = ColumnType<string, string | undefined, string>;
/** Nullable column that starts empty. */
type Later<T> = ColumnType<T | null, T | null | undefined, T | null>;

export interface AdminsTable { id: Generated<number>; email: string; name: string; role: Generated<'admin' | 'sales' | 'finance'>; password_hash: string; totp_secret: Later<string>; totp_step: Later<number>; created_at: Created }
export interface AuditLogTable { id: Generated<number>; admin_id: number | null; admin_name: string; action: string; target_id: number | null; changes: Json; ip: string | null; created_at: Created }
export interface SessionsTable { token_hash: string; kind: 'admin' | 'customer'; user_id: number; expires_at: Date; created_at: Created }
export interface PasswordResetsTable { token_hash: string; customer_id: number; purpose: Generated<'reset' | 'verify'>; expires_at: Date }
export interface SettingsTable { key: string; value: string; updated_at: Created }
export interface CountersTable { name: string; value: number }

export interface CustomersTable {
  id: Generated<number>;
  email: string;
  email_verified_at: Later<Date>;
  contact_name: string | null;
  company_name: string | null;
  country: string | null;
  phone: string | null;
  tier: Generated<string>;
  approval_status: Generated<'pending' | 'approved' | 'rejected'>;
  tax_exempt: Flag;
  password_hash: string | null;
  locale: string;
  application_note: string | null;
  merchant_note: string | null;
  created_at: Created;
  updated_at: Created;
}

export interface CategoriesTable {
  id: Generated<number>;
  slug: string;
  name: string;
  parent_id: number | null;
  sort_order: number;
  translations: Json;
  external_id: string | null;
  created_at: Created;
  updated_at: Created;
}

export interface ProductsTable {
  id: Generated<number>;
  slug: string;
  name: string;
  description: string | null;
  category_id: number | null;
  sku: string | null;
  moq: number;
  unit: string;
  base_price: string | null;
  price_visibility: 'public' | 'login' | 'inquiry';
  visibility: Generated<'public' | 'login'>;
  sample_available: Flag;
  sample_price: Later<string>;
  status: 'draft' | 'published' | 'hidden';
  translations: Json;
  seo_title: string | null;
  seo_description: string | null;
  hs_code: string | null;
  origin_country: string | null;
  net_weight_kg: string | null;
  gross_weight_kg: string | null;
  sort_order: Generated<number>;
  external_id: string | null;
  external_version: number | null;
  created_at: Created;
  updated_at: Created;
}

export interface ProductVariantsTable {
  id: Generated<number>;
  product_id: number;
  sku: string | null;
  name: string;
  translations: Json;
  base_price: string | null;
  sort_order: number;
  external_id: string | null;
}

export interface AttributesTable { id: Generated<number>; code: string; name: string; translations: Json; filterable: Flag; sort_order: number }
export interface ProductAttributesTable { id: Generated<number>; product_id: number; attribute_id: number; value: string; translations: Json }

export interface MediaTable {
  id: Generated<number>;
  kind: 'image' | 'file';
  path: string;
  filename: string | null;
  mime: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  widths: Json;
  alt: string | null;
  external_id: string | null;
  created_at: Created;
}
export interface ProductMediaTable { product_id: number; media_id: number; sort_order: number }

export interface PriceListsTable {
  id: Generated<number>;
  name: string;
  tier: string;
  currency: string;
  tax_inclusive: Flag;
  discount_pct: string | null;
  created_at: Created;
  updated_at: Created;
}
export interface PriceTiersTable {
  id: Generated<number>;
  price_list_id: number;
  product_id: number;
  variant_id: number | null;
  min_qty: number;
  unit_price: string | null;
  discount_pct: string | null;
  created_at: Created;
  updated_at: Created;
}

export interface QuoteRequestsTable {
  id: Generated<number>;
  number: string;
  revision: Generated<number>;
  kind: Generated<'bulk' | 'sample'>;
  customer_id: number | null;
  guest_email: string | null;
  guest_name: string | null;
  guest_company: string | null;
  guest_country: string | null;
  guest_phone: string | null;
  access_token: string;
  status: Generated<'pending' | 'quoted' | 'accepted' | 'declined' | 'expired'>;
  currency: string;
  incoterm: string | null;
  destination: string | null;
  delivery_request: string | null;
  tax_inclusive: Flag;
  freight_amount: string | null;
  duty_amount: string | null;
  subtotal_amount: string | null;
  discount_amount: Decimal0;
  tax_amount: Decimal0;
  total_amount: string | null;
  valid_until: string | null;
  note: string | null;
  seller_note: string | null;
  internal_note: string | null;
  source_page: string | null;
  referrer: string | null;
  utm: Json;
  locale: string;
  sample_quote_id: Later<number>;
  credit_amount: Decimal0;
  quoted_at: Later<Date>;
  follow_up_on: Later<string>;
  follow_up_note: Later<string>;
  counter_offer: Later<string>;
  lost_reason: Later<LostReason>;
  view_count: Generated<number>;
  first_viewed_at: Later<Date>;
  last_viewed_at: Later<Date>;
  copied_from_id: Later<number>;
  stage: Later<'production' | 'shipped' | 'completed'>;
  ship_on: Later<string>;
  arrive_on: Later<string>;
  carrier: Later<string>;
  tracking_number: Later<string>;
  tracking_url: Later<string>;
  progress_at: Later<Date>;
  counter_answer: Later<string>;
  counter_answered_at: Later<Date>;
  created_at: Created;
  updated_at: Created;
}

export interface QuoteLinesTable {
  id: Generated<number>;
  quote_request_id: number;
  product_id: number | null;
  variant_id: number | null;
  product_name: string;
  variant_name: string | null;
  sku: string | null;
  qty: number;
  unit: string;
  inquiry_unit_price: string | null;
  quoted_unit_price: string | null;
  tax_rate: Decimal0;
  line_discount_amount: Decimal0;
  note: string | null;
  amount: string | null;
  sort_order: number;
  created_at: Created;
  updated_at: Created;
}

export interface QuoteEventsTable {
  id: Generated<number>;
  quote_request_id: number;
  actor: 'customer' | 'merchant' | 'system';
  admin_id: Later<number>;
  admin_name: Later<string>;
  type: string;
  data: Json;
  created_at: Created;
}

export interface InvoicesTable {
  id: Generated<number>;
  quote_request_id: number;
  type: 'proforma' | 'commercial';
  status: Generated<'issued' | 'void'>;
  number: string;
  currency: string;
  total_amount: string;
  tax_amount: string;
  snapshot: string;
  void_reason: string | null;
  issued_at: Created;
  created_at: Created;
  updated_at: Created;
}
export interface PaymentTermsTable {
  id: Generated<number>;
  invoice_id: number;
  label: string;
  amount: string;
  due_date: string | null;
  status: Generated<'unpaid' | 'partial' | 'paid'>;
  sort_order: number;
  reminded_due_at: Date | null;
  reminded_overdue_at: Date | null;
  created_at: Created;
  updated_at: Created;
}
export interface PaymentsTable {
  id: Generated<number>;
  payment_term_id: number;
  amount: string;
  currency: string;
  applied_amount: string;
  paid_at: string;
  reference: string | null;
  attachment_media_id: number | null;
  note: string | null;
  created_at: Created;
}

export interface PagesTable {
  id: Generated<number>;
  slug: string;
  title: string;
  body: Json;
  seo_description: Json;
  status: 'draft' | 'published';
  created_at: Created;
  updated_at: Created;
}
export interface PostsTable {
  id: Generated<number>;
  slug: string;
  title: string;
  excerpt: Json;
  body: Json;
  cover_media_id: number | null;
  status: 'draft' | 'published';
  published_at: Date | null;
  created_at: Created;
  updated_at: Created;
}

export interface EmailsTable {
  id: Generated<number>;
  recipient: string;
  reply_to: string | null;
  subject: string;
  html: string;
  status: Generated<'queued' | 'sent' | 'failed' | 'skipped'>;
  attempts: Generated<number>;
  error: string | null;
  next_attempt_at: Date;
  /** The quotation a mail to the buyer is about. */
  quote_request_id: Later<number>;
  /** Only on mails staff wrote to a customer without a quotation. */
  unsubscribe_url: Later<string>;
  attachment_name: Later<string>;
  /** Emptied once the mail is sent. */
  attachment: Later<Buffer>;
  created_at: Created;
  sent_at: Date | null;
}

export interface FollowUpNoticesTable { quote_request_id: number; reason: string; occasion: string; created_at: Created }

export interface CustomerTagsTable { email: string; tag: string }
export interface CustomerNoticesTable { email: string; reason: string; occasion: string; created_at: Created }
export interface MailPreferencesTable { email: string; token: string; unsubscribed_at: Later<Date>; created_at: Created }

export interface ChatConversationsTable { id: Generated<number>; external_id: string; number: number; channel: 'email' | 'widget'; email: string; url: string; started_at: Date; created_at: Created }

export interface CustomerActivitiesTable {
  id: Generated<number>;
  email: string;
  actor: 'customer' | 'merchant' | 'system';
  admin_id: number | null;
  admin_name: string | null;
  type: string;
  note: string | null;
  data: Json;
  created_at: Created;
}

export interface InboundEmailsTable {
  id: Generated<number>;
  message_id: string;
  from_email: string;
  from_name: string | null;
  subject: string;
  body: string;
  attachments: Json;
  status: Generated<'new' | 'converted' | 'linked' | 'ignored'>;
  quote_request_id: Later<number>;
  error: Later<string>;
  received_at: Date;
  created_at: Created;
}

export interface Database {
  admins: AdminsTable;
  audit_log: AuditLogTable;
  inbound_emails: InboundEmailsTable;
  sessions: SessionsTable;
  password_resets: PasswordResetsTable;
  settings: SettingsTable;
  counters: CountersTable;
  customers: CustomersTable;
  customer_activities: CustomerActivitiesTable;
  customer_tags: CustomerTagsTable;
  customer_notices: CustomerNoticesTable;
  mail_preferences: MailPreferencesTable;
  chat_conversations: ChatConversationsTable;
  follow_up_notices: FollowUpNoticesTable;
  categories: CategoriesTable;
  products: ProductsTable;
  product_variants: ProductVariantsTable;
  attributes: AttributesTable;
  product_attributes: ProductAttributesTable;
  media: MediaTable;
  product_media: ProductMediaTable;
  price_lists: PriceListsTable;
  price_tiers: PriceTiersTable;
  quote_requests: QuoteRequestsTable;
  quote_lines: QuoteLinesTable;
  quote_events: QuoteEventsTable;
  invoices: InvoicesTable;
  payment_terms: PaymentTermsTable;
  payments: PaymentsTable;
  pages: PagesTable;
  posts: PostsTable;
  emails: EmailsTable;
}

export type Db = Kysely<Database>;
/** Database or open transaction. */
export type Executor = Db | Transaction<Database>;

export function createDb(url = process.env.DATABASE_URL): Db {
  if (!url) throw new Error('DATABASE_URL is not set');
  const u = new URL(url);
  const pool = createPool({
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit: 10,
    charset: 'utf8mb4',
    // Instants are UTC; DATE columns (due dates, validity) stay plain YYYY-MM-DD.
    timezone: 'Z',
    dateStrings: ['DATE'],
  });
  pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
  return new Kysely<Database>({ dialect: new MysqlDialect({ pool: pool as never }) });
}

export const DB = Symbol('DB');
