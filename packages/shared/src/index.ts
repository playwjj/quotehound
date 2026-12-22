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
}

/** What the storefront may know about the site. */
export interface PublicSite {
  siteName: string;
  companyName: string;
  companyAddress: string;
  contactEmail: string;
  contactPhone: string;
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

export interface CustomerProfile {
  id: number;
  email: string;
  contactName: string | null;
  companyName: string | null;
  country: string | null;
  phone: string | null;
  tier: string;
  approvalStatus: ApprovalStatus;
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
}

export interface QuoteSummary {
  id: number;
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
}

export interface QuoteEventView {
  id: number;
  actor: 'customer' | 'merchant' | 'system';
  type: string;
  data: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminQuote extends BuyerQuote {
  id: number;
  buyer: {
    customerId: number | null;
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
