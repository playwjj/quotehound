import type { Locale } from '@quotehound/shared';

/** Text that goes to buyers: it follows the buyer's language, not the language of the admin. */
export const BUYER: Record<Locale, { whatsapp: (number: string, url: string) => string; sampleFee: string; deposit: string; balance: string }> = {
  en: { whatsapp: (n, url) => `Hello, about your inquiry ${n}:\n${url}`, sampleFee: 'Sample fee', deposit: 'Deposit 30%', balance: 'Balance before shipment' },
  zh: { whatsapp: (n, url) => `您好，关于您的询价单 ${n}：\n${url}`, sampleFee: '样品费', deposit: '定金 30%', balance: '发货前付清尾款' },
};
