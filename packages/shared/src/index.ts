// Shared types and constants for QuoteHound apps.
// Money is always a decimal string (e.g. "12.5000"), never a float.

export type Money = string;

export type QuoteStatus =
  | 'pending'    // 待报价
  | 'quoted'     // 已报价
  | 'accepted'   // 已接受
  | 'declined'   // 已拒绝
  | 'expired';   // 已过期

export type InvoiceType = 'proforma' | 'commercial';

export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'overdue';

export type PriceVisibility = 'public' | 'login' | 'inquiry';

export type Incoterm = 'EXW' | 'FOB' | 'CIF' | 'DDP' | 'DAP' | 'FCA';

export interface Product {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  categoryId: number | null;
  sku: string | null;
  moq: number;
  unit: string;
  priceVisibility: PriceVisibility;
  status: 'draft' | 'published' | 'hidden';
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: number;
  slug: string;
  name: string;
  parentId: number | null;
  sortOrder: number;
}

export const QUOTE_STATUSES: QuoteStatus[] = [
  'pending', 'quoted', 'accepted', 'declined', 'expired',
];
