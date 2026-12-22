import { CURRENCIES, INCOTERMS } from '@quotehound/shared';

type Tag = 'primary' | 'success' | 'info' | 'warning' | 'danger';
export const QUOTE: Record<string, [string, Tag]> = {
  pending: ['待报价', 'warning'], quoted: ['已报价', 'primary'], accepted: ['已接受', 'success'], declined: ['已拒绝', 'info'], expired: ['已过期', 'info'],
};
export const PAYMENT: Record<string, [string, Tag]> = { unpaid: ['未付', 'info'], partial: ['部分付款', 'warning'], paid: ['已付清', 'success'] };
export const PRODUCT: Record<string, [string, Tag]> = { draft: ['草稿', 'info'], published: ['已发布', 'success'], hidden: ['已隐藏', 'warning'] };
export const APPROVAL: Record<string, [string, Tag]> = { pending: ['待审核', 'warning'], approved: ['已通过', 'success'], rejected: ['已拒绝', 'info'] };
export const PRICE_VISIBILITY: Record<string, string> = { public: '公开价', login: '登录可见', inquiry: '询价' };
export const INVOICE: Record<string, string> = { proforma: '形式发票', commercial: '商业发票' };
export const EVENT: Record<string, string> = {
  submitted: '提交询价', quoted: '发送报价', accepted: '接受报价', declined: '拒绝', expired: '报价过期', invoice_issued: '开具发票', invoice_voided: '作废发票',
  payment_recorded: '登记收款', payment_removed: '删除收款', due_reminder: '发送到期提醒', overdue_reminder: '发送逾期提醒',
};
export const ACTOR: Record<string, string> = { customer: '客户', merchant: '商家', system: '系统' };
export const currencies = [...CURRENCIES];
export const incoterms = [...INCOTERMS];
export const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
/** "2.5000" -> "2.5" for editing. */
export const trim = (v: string | null | undefined) => (v ? v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '');
