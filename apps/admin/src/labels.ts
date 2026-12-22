import { CURRENCIES, INCOTERMS } from '@quotehound/shared';
import { translate } from './errors';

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
  payment_recorded: '登记收款', payment_removed: '删除收款', due_reminder: '发送到期提醒', overdue_reminder: '发送逾期提醒', draft_saved: '修改报价草稿', email_received: '来信', message_sent: '发送邮件', countered: '还价', viewed: '首次查看报价', copied: '复制自',
};
export const ACTOR: Record<string, string> = { customer: '客户', merchant: '商家', system: '系统' };
export const currencies = [...CURRENCIES];
export const incoterms = [...INCOTERMS];
export const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
/** "2.5000" -> "2.5" for editing. */
export const trim = (v: string | null | undefined) => (v ? v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '');
export const ROLE: Record<string, string> = { admin: '管理员', sales: '业务员', finance: '财务' };
export const INBOUND: Record<string, [string, Tag]> = { new: ['待处理', 'warning'], converted: ['已转询价', 'success'], linked: ['已归入报价单', 'primary'], ignored: ['已忽略', 'info'] };
/** Field names in the audit trail. */
export const FIELD: Record<string, string> = {
  product_name: '品名', variant_name: '规格', sku: 'SKU', unit: '单位', qty: '数量', quoted_unit_price: '单价', tax_rate: '税率', line_discount_amount: '行折扣', note: '行备注',
  currency: '币种', incoterm: '贸易术语', destination: '目的地', tax_inclusive: '含税', freight_amount: '运费', duty_amount: '关税', discount_amount: '整单折扣', credit_amount: '样品费抵扣',
  valid_until: '有效期', seller_note: '给客户的备注', total_amount: '合计', name: '名称', base_price: '基准价', sample_price: '样品价', sample_available: '提供样品', moq: '起订量',
  price_visibility: '价格可见', visibility: '商品可见', status: '状态', description: '描述', translations: '中文内容', slug: '网址别名', discount_pct: '整表折扣 %', tiers: '阶梯价', tier: '等级',
  approval_status: '审核', tax_exempt: '免税', merchant_note: '内部备注', contact_name: '联系人', company_name: '公司', country: '国家/地区', phone: '电话', role: '角色', email: '邮箱', bankAccounts: '收款账户',
  ids: '商品编号', hs_code: 'HS 编码', origin_country: '原产地', net_weight_kg: '净重', gross_weight_kg: '毛重', category_id: '分类', sort_order: '排序', seo_title: 'SEO 标题', seo_description: 'SEO 描述',
  email_verified_at: '邮箱已验证', two_factor: '两步验证', import: '导入', mailRetentionDays: '邮件保留天数', auditRetentionDays: '操作记录保留天数',
};
const ACTION: Record<string, string> = {
  'POST auth/login': '登录', 'POST auth/two-factor': '开启两步验证', 'POST auth/two-factor/off': '关闭两步验证', 'DELETE admins/:id/two-factor': '关闭员工的两步验证', 'POST products/import': '导入商品', 'POST price-lists/:id/import': '导入价目表', 'PUT auth/password': '修改密码', 'PUT quotes/:id': '修改报价', 'PUT quotes/:id/internal-note': '修改内部备注', 'PUT quotes/:id/follow-up': '设置跟进', 'POST quotes/:id/mark': '代客户答复', 'POST quotes/:id/copy': '复制报价单',
  'POST quotes/:id/message': '给客户发邮件', 'POST quotes/:id/ai/reply': 'AI 起草回复', 'POST quotes/:id/ai/prices': 'AI 建议价格', 'POST ai/translate': 'AI 翻译', 'POST invoices/proforma': '开形式发票',
  'POST invoices/commercial': '开商业发票', 'POST invoices/:id/void': '作废发票', 'POST invoices/:id/payments': '登记收款', 'DELETE payments/:id': '删除收款', 'PUT settings': '修改设置', 'PATCH products': '批量修改商品',
  'PUT price-lists/:id/entries': '修改阶梯价', 'POST inbound/:id/convert': '邮件转询价单', 'POST inbound': '粘贴邮件询价', 'POST inbound/check': '收取邮件', 'POST settings/test-email': '发送测试邮件', 'POST cataloghound/sync': '同步 CatalogHound',
};
const OBJECT: Record<string, string> = { products: '商品', categories: '分类', attributes: '属性', 'price-lists': '价目表', customers: '客户', pages: '页面', posts: '新闻', media: '图片', attachments: '凭证', admins: '账号', inbound: '邮件询价' };
export const actionText = (action: string) => {
  const [method, path = ''] = action.split(' ');
  return ACTION[action] ?? `${{ POST: '新增', PUT: '修改', DELETE: '删除' }[method!] ?? method}${OBJECT[path.split('/')[0]!] ?? path}`;
};

/** Columns of the CSV files. */
const COLUMN: Record<string, string> = { ...FIELD, category: '分类', name_zh: '中文名称', description_zh: '中文描述', variant: '规格', variant_zh: '规格中文名', variant_sku: '规格 SKU', variant_price: '规格价格', min_qty: '起始数量', unit_price: '单价', discount_pct: '折扣' };
export function importError(message: string): string {
  const [, column, rest] = /^(\w+): (.*)$/s.exec(message) ?? [null, '', message];
  return `${column ? `${COLUMN[column] ?? column}：` : ''}${translate(rest!) ?? rest}`;
}
