// Shared types and constants for QuoteHound apps.
// Money is always a decimal string (e.g. "12.5000"), never a float.
import type { Money, Totals } from './money';

export * from './money';

export const LOCALES = ['en', 'zh'] as const;
export type Locale = (typeof LOCALES)[number];
/** Text per locale. Base columns hold the fallback text. */
export type LocalizedText = Partial<Record<Locale, string>>;

/** Requested locale, else English, else whatever exists. */
export function pickText(text: LocalizedText | null | undefined, locale: Locale): string {
  if (!text) return '';
  return text[locale] || text.en || Object.values(text).find(Boolean) || '';
}

export const QUOTE_STATUSES = ['pending', 'quoted', 'accepted', 'declined', 'expired'] as const;
/** 待报价 / 已报价 / 已接受 / 已拒绝 / 已过期 */
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export type InvoiceType = 'proforma' | 'commercial';
export type InvoiceStatus = 'issued' | 'void';
/** Overdue is a flag next to the status: a partly paid term can be overdue too. */
export type PaymentStatus = 'unpaid' | 'partial' | 'paid';
export const PRICE_VISIBILITIES = ['public', 'login', 'inquiry'] as const;
export type PriceVisibility = (typeof PRICE_VISIBILITIES)[number];
export const PRODUCT_STATUSES = ['draft', 'published', 'hidden'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP'] as const;
export type Incoterm = (typeof INCOTERMS)[number];
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CNY', 'HKD', 'JPY', 'SGD', 'AUD', 'CAD', 'MYR'] as const;
/** `sample` orders skip the MOQ; their fee can be credited on a later bulk quotation. */
export type QuoteKind = 'bulk' | 'sample';

/** Click-to-chat link, or null when the number cannot be an international one. */
export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Price-list tier everyone gets, signed in or not. */
export const STANDARD_TIER = 'standard';

export interface Page<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface MediaRef {
  id: number;
  url: string;
  srcset: string;
  width: number | null;
  height: number | null;
  alt: string;
}

export interface PriceBreak {
  minQty: number;
  unitPrice: Money;
  taxInclusive: boolean;
}

export interface ProductSummary {
  id: number;
  slug: string;
  name: string;
  summary: string;
  sku: string | null;
  moq: number;
  unit: string;
  image: MediaRef | null;
  currency: string;
  priceVisibility: PriceVisibility;
  /** null when this visitor may not see prices, or none is set. */
  priceBreaks: PriceBreak[] | null;
}

export interface VariantView {
  id: number;
  sku: string | null;
  name: string;
  priceBreaks: PriceBreak[] | null;
}

export interface ProductDetail extends ProductSummary {
  descriptionHtml: string;
  seoTitle: string | null;
  seoDescription: string | null;
  category: { slug: string; name: string } | null;
  images: MediaRef[];
  /** null: no samples. price null: on request, or hidden from this visitor. */
  sample: { price: Money | null } | null;
  specs: Array<{ code: string; name: string; value: string }>;
  variants: VariantView[];
}

export interface CategoryNode {
  id: number;
  slug: string;
  name: string;
  children: CategoryNode[];
}

export interface Facet {
  code: string;
  name: string;
  values: Array<{ value: string; label: string; count: number }>;
}

export interface ProductListing extends Page<ProductSummary> {
  facets: Facet[];
}

export interface NavItem {
  label: LocalizedText;
  url: string;
}
export interface Banner {
  mediaId: number | null;
  title: LocalizedText;
  text: LocalizedText;
  url: string;
}
export interface Certificate {
  mediaId: number;
  title: LocalizedText;
}
export interface BankAccount {
  label: string;
  currency: string;
  beneficiary: string;
  bankName: string;
  accountNumber: string;
  swift: string;
  bankAddress: string;
}
export interface TaxPreset {
  label: string;
  rate: string;
}

export interface SiteSettings {
  siteName: string;
  companyName: string;
  companyAddress: string;
  contactEmail: string;
  contactPhone: string;
  /** International number for the WhatsApp buttons; empty hides them. */
  whatsapp: string;
  /** ChatHound address and website-chat channel key; both are needed to show the chat. */
  chatUrl: string;
  chatChannel: string;
  /** Key of the ChatHound customer attribute that receives inquiry numbers; empty sends none. */
  chatField: string;
  /** Merchant inbox for inquiry and payment notifications. */
  notifyEmail: string;
  logoMediaId: number | null;
  themeColor: string;
  locales: Locale[];
  defaultLocale: Locale;
  currency: string;
  timezone: string;
  /** Tax basis of product base prices. */
  pricesTaxInclusive: boolean;
  /** Prices marked "login" are shown only to customers the merchant approved. */
  loginPriceNeedsApproval: boolean;
  tagline: LocalizedText;
  seoDescription: LocalizedText;
  nav: NavItem[];
  banners: Banner[];
  certificates: Certificate[];
  bankAccounts: BankAccount[];
  taxPresets: TaxPreset[];
  tiers: string[];
  /** Days before a due date to send the payment reminder. */
  reminderDays: number;
  /** Remind the merchant of inquiries not quoted after this many days; 0 = never. */
  pendingReminderDays: number;
  /** Remind the merchant of quotations not answered after this many days; 0 = never. */
  quotedReminderDays: number;
  /** The same for quotations the customer has not even opened; 0 = treat them like the others. */
  unopenedReminderDays: number;
  /** Days before a quotation expires; 0 = never. */
  expiringReminderDays: number;
  /** Days after a sample arrived, or was shipped if no arrival date is known; 0 = never. */
  sampleReminderDays: number;
  /** Days without an inquiry or order after which a customer counts as dormant, and as lost. */
  dormantDays: number;
  lostDays: number;
  /** Remind the merchant of customers who have ordered before and are dormant now. */
  dormantReminder: boolean;
  /** Days before the expected next order; 0 = never. */
  reorderReminderDays: number;
  /** Also write to the customer when a quotation is about to expire. */
  expiryMailCustomer: boolean;
  /** Hour of the day, in the site's time zone, from which the daily follow-up mail is sent. */
  digestHour: number;
  /** Days to keep sent mails and handled email inquiries; 0 = forever. */
  mailRetentionDays: number;
  auditRetentionDays: number;
}

/** What the storefront may know about the site. */
export interface PublicSite {
  siteName: string;
  companyName: string;
  companyAddress: string;
  contactEmail: string;
  contactPhone: string;
  whatsapp: string;
  /** Whether this site can send email at all. */
  sendsMail: boolean;
  chat: { url: string; channel: string } | null;
  logo: MediaRef | null;
  themeColor: string;
  locales: Locale[];
  defaultLocale: Locale;
  currency: string;
  tagline: string;
  seoDescription: string;
  nav: Array<{ label: string; url: string }>;
  banners: Array<{ image: MediaRef | null; title: string; text: string; url: string }>;
  certificates: Array<{ image: MediaRef; title: string }>;
}

/** Passed to the ChatHound widget's `identify`; signed only for approved customers. */
export interface ChatIdentity {
  email?: string;
  name?: string;
  expires?: number;
  identifierHash?: string;
  customAttributes?: Record<string, string>;
}
/** What ChatHound's agents see of a quotation. Without `total` until it is sent. */
export interface ChatQuote {
  number: string;
  kind: QuoteKind;
  status: QuoteStatus;
  stage: OrderStage | null;
  currency: string;
  total: string | null;
  validUntil: string | null;
  createdAt: string;
  quotedAt: string | null;
  adminUrl: string;
}

export interface ChatCheck {
  storeName: string;
  /** null: no field configured. */
  fieldFound: boolean | null;
}

export interface CustomerProfile {
  id: number;
  email: string;
  contactName: string | null;
  companyName: string | null;
  country: string | null;
  phone: string | null;
  tier: string;
  approvalStatus: ApprovalStatus;
  emailVerified: boolean;
}

/** A registered customer as staff see them. */
export interface AdminCustomer extends CustomerProfile {
  taxExempt: boolean;
  applicationNote: string | null;
  merchantNote: string | null;
  quoteCount: number;
  createdAt: string;
}

/**
 * How active a customer is, by the days since the last inquiry or order. new: one inquiry so far; active: several.
 * Customers with a known rhythm are given 1.5 times its length before they count as dormant.
 */
export const CUSTOMER_STAGES = ['new', 'active', 'dormant', 'lost'] as const;
export type CustomerStage = (typeof CUSTOMER_STAGES)[number];
/** Why a customer is worth contacting. reorder: the next order is expected soon. */
export type ContactReason = 'reorder' | 'dormant';

export interface CustomerCare {
  /** null: never sent an inquiry. */
  stage: CustomerStage | null;
  /** Average days between orders; null with fewer than three order days, or less than two weeks apart. */
  cycleDays: number | null;
  nextOrderOn: string | null;
  reason: ContactReason | null;
  tags: string[];
  /** Asked not to receive mails that belong to no quotation. */
  unsubscribed: boolean;
}

/** A line of the customer list: accounts, and people who sent inquiries without one. */
export interface CustomerSummary extends CustomerCare {
  email: string;
  account: { id: number; tier: string; approvalStatus: ApprovalStatus; emailVerified: boolean } | null;
  contactName: string | null;
  companyName: string | null;
  country: string | null;
  phone: string | null;
  inquiries: number;
  orders: number;
  lastInquiryAt: string | null;
  lastOrderOn: string | null;
  createdAt: string;
}
export interface CustomerList extends Page<CustomerSummary> {
  /** Customers worth contacting, whatever the filters. */
  contact: number;
}

/** A customer, registered or not, identified by the email address. Names are those of the latest inquiry. */
export interface CustomerOverview extends CustomerCare {
  email: string;
  account: AdminCustomer | null;
  contactName: string | null;
  companyName: string | null;
  country: string | null;
  phone: string | null;
  inquiries: number;
  /** Waiting for us or for the customer. */
  open: number;
  accepted: number;
  /** Sent without signing in, so the customer does not see them in the account. */
  unlinked: number;
  lastInquiryAt: string | null;
  lastView: { quoteId: number; number: string; at: string } | null;
  /** Bulk inquiries of all time. */
  funnel: Funnel;
  lost: LostReasons;
  daysToPay: number | null;
}

export type TimelineFilter = 'quotes' | 'mail' | 'notes';

export interface TimelineEntry {
  /** `id` is unique within its source. */
  source: 'quote' | 'activity' | 'mail' | 'inbound' | 'chat';
  id: number;
  actor: 'customer' | 'merchant' | 'system';
  admin: string | null;
  type: string;
  note: string | null;
  data: Record<string, unknown> | null;
  quote: { id: number; number: string } | null;
  /** The signed-in staff member may delete this note. */
  deletable: boolean;
  at: string;
}

/** Outcome of a CSV import; without `applied` it is only a preview. */
export interface ImportResult {
  applied: boolean;
  created: number;
  updated: number;
  newCategories: string[];
  errors: Array<{ line: number; message: string }>;
  items: Array<{ line: number; sku: string; name: string; isNew: boolean; /** Its texts and variants come from CatalogHound and are not imported. */ mirrored: boolean; variants: number; changes: Change[] }>;
}

export interface QuoteLineView {
  id: number;
  productId: number | null;
  variantId: number | null;
  productName: string;
  variantName: string | null;
  sku: string | null;
  unit: string;
  qty: number;
  /** Price shown to the buyer when the inquiry was sent. */
  inquiryUnitPrice: Money | null;
  quotedUnitPrice: Money | null;
  discount: Money;
  taxRate: string;
  note: string | null;
  amount: Money | null;
}

export interface PaymentTermView {
  id: number;
  label: string;
  amount: Money;
  paid: Money;
  dueDate: string | null;
  status: PaymentStatus;
  overdue: boolean;
}

export interface BuyerInvoice {
  id: number;
  type: InvoiceType;
  number: string;
  currency: string;
  total: Money;
  issuedAt: string;
  terms: PaymentTermView[];
}

/** A quotation as its buyer sees it. Prices are null until it is quoted. */
export interface BuyerQuote {
  kind: QuoteKind;
  number: string;
  token: string;
  revision: number;
  status: QuoteStatus;
  createdAt: string;
  currency: string;
  incoterm: string | null;
  destination: string | null;
  deliveryRequest: string | null;
  note: string | null;
  sellerNote: string | null;
  validUntil: string | null;
  taxInclusive: boolean;
  lines: QuoteLineView[];
  totals: Omit<Totals, 'lines'> | null;
  invoices: BuyerInvoice[];
  /** What the buyer proposed instead of the current revision. */
  counter: CounterOffer | null;
  /** Only for an accepted quotation, once there is something to tell. */
  progress: OrderProgress | null;
}

/** Entered by staff; nothing is read from carriers. A missing stage = not started. */
export const ORDER_STAGES = ['production', 'shipped', 'completed'] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];
export interface OrderProgress {
  stage: OrderStage | null;
  /** Planned until the goods left, then the day they did. */
  shipOn: string | null;
  arriveOn: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  updatedAt: string | null;
}

/** Holds every line; unchanged ones repeat the quoted values. Prices are per unit, in the quotation's currency and tax basis. */
export interface CounterOffer {
  at: string;
  note: string | null;
  lines: Array<{ lineId: number; qty: number; unitPrice: Money }>;
  /** Set when the seller keeps the quotation as it is. */
  answer: { at: string; note: string | null } | null;
}

export interface QuoteSummary {
  stage: OrderStage | null;
  id: number;
  kind: QuoteKind;
  number: string;
  token: string;
  status: QuoteStatus;
  createdAt: string;
  currency: string;
  total: Money | null;
  lineCount: number;
  validUntil: string | null;
  paymentStatus: PaymentStatus | null;
  overdue: boolean;
}

export interface AdminQuoteSummary extends QuoteSummary {
  email: string;
  company: string | null;
  country: string | null;
  followUpOn: string | null;
  countered: boolean;
  /** The planned shipping date has passed. */
  shipLate: boolean;
  /** Visits of the buyer since the current revision was sent. */
  viewCount: number;
  lastViewedAt: string | null;
  /** Why it needs attention, most urgent first; empty when it does not. */
  followUps: FollowUp[];
  lostReason: LostReason | null;
}

export type FollowUpReason = 'overdue' | 'counter' | 'pending' | 'date' | 'expiring' | 'ship_late' | 'unanswered' | 'unopened' | 'sample' | 'due';
export interface FollowUp {
  reason: FollowUpReason;
  /** A date, the merchant's note, or the payment. */
  detail: string | null;
}

/** A sample order of the same buyer whose fee may be credited. */
export interface SampleCredit {
  id: number;
  number: string;
  currency: string;
  /** Goods value without freight: the usual amount to credit. */
  goods: Money;
  total: Money;
  paymentStatus: PaymentStatus | null;
}

/** Staff roles. Sales: quotations, customers, invoices. Finance: invoices and payments. Admin: everything. */
export const ROLES = ['admin', 'sales', 'finance'] as const;
export type Role = (typeof ROLES)[number];

/** One changed value in the audit trail; empty string = was or became empty. */
export interface Change { item?: string; field: string; from: string; to: string }
export interface AuditEntry { id: number; admin: string; action: string; targetId: number | null; changes: Change[]; ip: string | null; createdAt: string }

/** What a product was quoted at before, net of line discounts. */
export interface PriceHistory {
  lineId: number;
  entries: Array<{ number: string; date: string; company: string | null; sameBuyer: boolean; accepted: boolean; qty: number; unitPrice: Money }>;
}
export interface AiPrice { lineId: number; unitPrice: Money; reason: string }

export const INBOUND_STATUSES = ['new', 'converted', 'linked', 'ignored'] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];
export interface InboundEmail {
  id: number;
  from: string;
  fromName: string | null;
  subject: string;
  body: string;
  /** File names only; the files stay in the mailbox. */
  attachments: string[];
  status: InboundStatus;
  quoteId: number | null;
  quoteNumber: string | null;
  /** 'not_inquiry' when AI did not see an inquiry in it, else why reading failed. */
  error: string | null;
  receivedAt: string;
}
export interface ImapState { checkedAt: string | null; error: string | null }

/** Why a quotation did not become an order. */
export const LOST_REASONS = ['price', 'lead_time', 'competitor', 'no_reply', 'other'] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** Steps of the same inquiries. `deposit`: the first payment term is paid; `paid`: all are. */
export interface Funnel {
  inquiries: number;
  quoted: number;
  accepted: number;
  deposit: number;
  paid: number;
  /** Average days from the step before; null when no case is known. */
  days: Record<'quoted' | 'accepted' | 'deposit' | 'paid', number | null>;
}
export interface LostReasons { total: number; unmarked: number; reasons: Array<{ reason: LostReason; count: number }> }

export const CUSTOMER_SORTS = ['amount', 'inquiries', 'rate', 'speed'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];
export interface CustomerSales {
  email: string;
  company: string | null;
  inquiries: number;
  quoted: number;
  accepted: number;
  amounts: Array<{ currency: string; amount: Money }>;
  /** Average days from the order to the last payment, over orders paid in full. */
  daysToPay: number | null;
}
export interface CustomerRanking extends Page<CustomerSales> {
  /** The one `amount` ranks by, and all there are orders in. */
  currency: string;
  currencies: string[];
}
export interface Dashboard {
  from: string;
  to: string;
  current: Funnel;
  previous: Funnel;
  samples: number;
  trend: Array<{ from: string; to: string; inquiries: number; accepted: number }>;
  money: Array<{ currency: string; invoiced: Money; paid: Money; overdue: Money }>;
  lost: LostReasons;
}

export interface QuoteEventView {
  id: number;
  actor: 'customer' | 'merchant' | 'system';
  /** Staff member, for merchant events since 0.2. */
  admin: string | null;
  type: string;
  data: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminQuote extends BuyerQuote {
  id: number;
  buyer: {
    customerId: number | null;
    /** Address of the account; the inquiry may name another one. */
    account: string | null;
    tier: string;
    taxExempt: boolean;
    email: string;
    name: string | null;
    company: string | null;
    country: string | null;
    phone: string | null;
  };
  locale: Locale;
  internalNote: string | null;
  followUpOn: string | null;
  followUpNote: string | null;
  /** Sample order credited on this quotation. */
  sampleQuote: { id: number; number: string } | null;
  copiedFrom: { id: number; number: string } | null;
  lostReason: LostReason | null;
  /** Visits of the buyer since the current revision was sent. */
  views: { count: number; firstAt: string | null; lastAt: string | null };
  sourcePage: string | null;
  referrer: string | null;
  utm: Record<string, string> | null;
  buyerUrl: string;
  events: QuoteEventView[];
  adminInvoices: AdminInvoiceSummary[];
}

export interface AdminInvoiceSummary {
  id: number;
  quoteId: number;
  type: InvoiceType;
  status: InvoiceStatus;
  number: string;
  company: string | null;
  email: string;
  currency: string;
  total: Money;
  paid: Money;
  paymentStatus: PaymentStatus | null;
  overdue: boolean;
  issuedAt: string;
}

export interface PaymentView {
  id: number;
  termId: number;
  amount: Money;
  currency: string;
  /** Portion booked against the term, in the invoice currency. */
  appliedAmount: Money;
  paidAt: string;
  reference: string | null;
  note: string | null;
  attachmentId: number | null;
}

export interface CustomsLine {
  hsCode: string;
  origin: string;
  netWeightKg: string;
  grossWeightKg: string;
}

/** Frozen when the document is issued; PDFs are rendered from this alone. */
export interface InvoiceSnapshot {
  number: string;
  type: InvoiceType;
  date: string;
  locale: Locale;
  quoteNumber: string;
  proformaNumber: string | null;
  seller: { name: string; address: string; email: string; phone: string };
  buyer: { name: string; company: string; country: string; email: string; phone: string };
  currency: string;
  taxInclusive: boolean;
  incoterm: string | null;
  destination: string | null;
  lines: Array<{
    productName: string;
    variantName: string | null;
    sku: string | null;
    unit: string;
    qty: number;
    unitPrice: Money;
    discount: Money;
    taxRate: string;
    amount: Money;
    customs: CustomsLine | null;
  }>;
  totals: Omit<Totals, 'lines'>;
  terms: Array<{ label: string; amount: Money; dueDate: string | null }>;
  bankAccounts: BankAccount[];
  note: string | null;
}

export interface AdminInvoice extends AdminInvoiceSummary {
  voidReason: string | null;
  snapshot: InvoiceSnapshot;
  terms: PaymentTermView[];
  payments: PaymentView[];
}

export interface ContentPage {
  slug: string;
  title: string;
  html: string;
  seoDescription: string | null;
  updatedAt: string;
}

export interface PostSummary {
  slug: string;
  title: string;
  excerpt: string;
  cover: MediaRef | null;
  publishedAt: string | null;
}

export interface Post extends PostSummary {
  html: string;
}
