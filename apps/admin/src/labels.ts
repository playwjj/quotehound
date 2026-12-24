import { CURRENCIES, INCOTERMS, type CustomerCare } from '@quotehound/shared';
import { translate } from './errors';
import { colon, dateLocale, lang, tr } from './i18n';

type Tag = 'primary' | 'success' | 'info' | 'warning' | 'danger';
export const QUOTE: Record<string, [string, Tag]> = {
  pending: [tr('待报价'), 'warning'], quoted: [tr('已报价'), 'primary'], accepted: [tr('已接受'), 'success'], declined: [tr('已拒绝'), 'info'], expired: [tr('已过期'), 'info'],
};
export const STAGE: Record<string, [string, Tag]> = { production: [tr('生产中'), 'warning'], shipped: [tr('已发货'), 'primary'], completed: [tr('已完成'), 'success'] };
export const PAYMENT: Record<string, [string, Tag]> = { unpaid: [tr('未付'), 'info'], partial: [tr('部分付款'), 'warning'], paid: [tr('已付清'), 'success'] };
export const PRODUCT: Record<string, [string, Tag]> = { draft: [tr('草稿'), 'info'], published: [tr('已发布'), 'success'], hidden: [tr('已隐藏'), 'warning'] };
export const APPROVAL: Record<string, [string, Tag]> = { pending: [tr('待审核'), 'warning'], approved: [tr('已通过'), 'success'], rejected: [tr('已拒绝@approval'), 'info'] };
export const PRICE_VISIBILITY: Record<string, string> = { public: tr('公开价'), login: tr('登录可见'), inquiry: tr('询价') };
export const INVOICE: Record<string, string> = { proforma: tr('形式发票'), commercial: tr('商业发票') };
export const EVENT: Record<string, string> = {
  submitted: tr('提交询价@event'), quoted: tr('发送报价@event'), accepted: tr('接受报价@event'), declined: tr('拒绝@event'), expired: tr('报价过期@event'), invoice_issued: tr('开具发票@event'), invoice_voided: tr('作废发票@event'),
  payment_recorded: tr('登记收款@event'), payment_removed: tr('删除收款@event'), due_reminder: tr('发送到期提醒@event'), overdue_reminder: tr('发送逾期提醒@event'), draft_saved: tr('修改报价草稿@event'), email_received: tr('来信@event'), message_sent: tr('发送邮件@event'), countered: tr('还价@event'), viewed: tr('首次查看报价@event'), expiry_reminder: tr('发送报价到期提醒@event'), lost_reason: tr('修改流失原因@event'), copied: tr('复制自@event'), counter_declined: tr('维持原价@event'), progress: tr('更新订单进度@event'),
};
/** How active a customer is. */
export const CUSTOMER_STAGE: Record<string, [string, Tag]> = { new: [tr('新客户'), 'primary'], active: [tr('活跃'), 'success'], dormant: [tr('沉睡'), 'warning'], lost: [tr('流失@customer'), 'info'] };
/** Why a customer is worth contacting. */
export const contactReason = (c: CustomerCare): string =>
  c.reason === 'reorder' ? tr('预计 {0} 前后再次下单（平均每 {1} 天一次）', c.nextOrderOn, c.cycleDays) : c.reason === 'dormant' ? tr('下过单，但很久没有询价') : '';
/** Entries of a customer's history that belong to no quotation. */
export const ACTIVITY: Record<string, string> = {
  note: tr('添加跟进记录@event'), registered: tr('注册账号@event'), email_verified: tr('验证邮箱@event'), approval: tr('审核客户@event'), tier: tr('修改客户等级@event'), inquiries_linked: tr('将游客询价归入账号@event'), inbound: tr('来信，尚未处理@event'), message_sent: tr('发送邮件@event'), unsubscribed: tr('退订跟进邮件@event'), subscribed: tr('重新接收跟进邮件@event'),
};
/** Outgoing mail. */
export const MAIL: Record<string, [string, Tag]> = { queued: [tr('等待发送'), 'info'], sent: [tr('已发送'), 'success'], failed: [tr('发送失败'), 'danger'], skipped: [tr('未配置邮件，未发送'), 'warning'] };
/** Why a quotation is on the follow-up list. */
export const FOLLOW_UP: Record<string, string> = {
  overdue: tr('付款逾期'), counter: tr('客户还价，待回复'), pending: tr('尚未报价'), date: tr('跟进日期已到'), expiring: tr('报价即将到期'), ship_late: tr('已过发货日期'), unanswered: tr('客户尚未回复'), unopened: tr('客户未打开报价'), sample: tr('样品寄出后无反馈'),
};
/** Why a quotation was lost. */
export const LOST: Record<string, string> = { price: tr('价格@lost'), lead_time: tr('交期'), competitor: tr('选择了其他供应商'), no_reply: tr('无回复'), other: tr('其他@lost') };
export const ACTOR: Record<string, string> = { customer: tr('客户@one'), merchant: tr('商家'), system: tr('系统') };
export const currencies = [...CURRENCIES];
export const incoterms = [...INCOTERMS];
export const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const relative = new Intl.RelativeTimeFormat(dateLocale);
/** "2 hours ago" */
export function ago(iso: string): string {
  const minutes = (Date.now() - new Date(iso).getTime()) / 60_000;
  if (minutes < 1) return tr('刚刚');
  if (minutes < 60) return relative.format(-Math.floor(minutes), 'minute');
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
  return relative.format(-Math.floor(minutes / 1440), 'day');
}
/** "2.5000" -> "2.5" for editing. */
export const trim = (v: string | null | undefined) => (v ? v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : '');
export const ROLE: Record<string, string> = { admin: tr('管理员'), sales: tr('业务员'), finance: tr('财务') };
export const INBOUND: Record<string, [string, Tag]> = { new: [tr('待处理'), 'warning'], converted: [tr('已转询价'), 'success'], linked: [tr('已归入报价单'), 'primary'], ignored: [tr('已忽略'), 'info'] };
/** Field names in the audit trail. */
export const FIELD: Record<string, string> = {
  product_name: tr('品名'), variant_name: tr('规格'), sku: 'SKU', unit: tr('单位'), qty: tr('数量'), quoted_unit_price: tr('单价'), tax_rate: tr('税率'), line_discount_amount: tr('行折扣'), note: tr('行备注'),
  currency: tr('币种'), incoterm: tr('贸易术语'), destination: tr('目的地'), tax_inclusive: tr('含税'), freight_amount: tr('运费'), duty_amount: tr('关税'), discount_amount: tr('整单折扣'), credit_amount: tr('样品费抵扣'),
  valid_until: tr('有效期'), seller_note: tr('给客户的备注'), total_amount: tr('合计'), name: tr('名称'), base_price: tr('基准价'), sample_price: tr('样品价'), sample_available: tr('提供样品'), moq: tr('起订量'),
  price_visibility: tr('价格可见'), visibility: tr('商品可见'), status: tr('状态'), description: tr('描述'), translations: tr('中文内容'), slug: tr('网址别名'), discount_pct: tr('整表折扣 %'), tiers: tr('阶梯价'), tier: tr('等级'),
  approval_status: tr('审核'), tax_exempt: tr('免税'), merchant_note: tr('内部备注'), contact_name: tr('联系人'), company_name: tr('公司'), country: tr('国家/地区'), phone: tr('电话'), role: tr('角色'), email: tr('邮箱'), bankAccounts: tr('收款账户'),
  ids: tr('商品编号'), hs_code: tr('HS 编码'), origin_country: tr('原产地'), net_weight_kg: tr('净重'), gross_weight_kg: tr('毛重'), category_id: tr('分类'), sort_order: tr('排序'), seo_title: tr('SEO 标题'), seo_description: tr('SEO 描述'),
  email_verified_at: tr('邮箱已验证'), two_factor: tr('两步验证'), import: tr('导入'), mailRetentionDays: tr('邮件保留天数'), auditRetentionDays: tr('操作记录保留天数'), stage: tr('订单进度'), ship_on: tr('发货日期'), arrive_on: tr('预计到达'), carrier: tr('承运商'), tracking_number: tr('运单号'), tracking_url: tr('查询链接'), customer_note: tr('跟进记录'), lost_reason: tr('流失原因'), tags: tr('标签'),
};
const ACTION: Record<string, string> = {
  'POST auth/login': tr('登录@action'), 'POST auth/two-factor': tr('开启两步验证@action'), 'POST auth/two-factor/off': tr('关闭两步验证@action'), 'DELETE admins/:id/two-factor': tr('关闭员工的两步验证@action'), 'POST products/import': tr('导入商品@action'), 'POST price-lists/:id/import': tr('导入价目表@action'), 'PUT auth/password': tr('修改密码@action'), 'PUT quotes/:id': tr('修改报价@action'), 'PUT quotes/:id/internal-note': tr('修改内部备注@action'), 'PUT quotes/:id/follow-up': tr('设置跟进@action'), 'POST quotes/:id/mark': tr('代客户答复@action'), 'POST quotes/:id/copy': tr('复制报价单@action'), 'POST quotes/:id/counter/decline': tr('维持原价@action'), 'PUT quotes/:id/progress': tr('更新订单进度@action'),
  'POST quotes/:id/message': tr('给客户发邮件@action'), 'POST quotes/:id/ai/reply': tr('AI 起草回复@action'), 'POST quotes/:id/ai/prices': tr('AI 建议价格@action'), 'POST ai/translate': tr('AI 翻译@action'), 'POST invoices/proforma': tr('开形式发票@action'),
  'POST invoices/commercial': tr('开商业发票@action'), 'POST invoices/:id/void': tr('作废发票@action'), 'POST invoices/:id/payments': tr('登记收款@action'), 'DELETE payments/:id': tr('删除收款@action'), 'PUT settings': tr('修改设置@action'), 'PATCH products': tr('批量修改商品@action'),
  'PUT quotes/:id/lost-reason': tr('修改流失原因@action'),
  'PUT customers/tags': tr('修改客户标签@action'), 'POST customers/message': tr('给客户发邮件@action'),
  'POST customers/notes': tr('添加跟进记录@action'), 'DELETE customers/notes/:id': tr('删除跟进记录@action'),
  'PUT price-lists/:id/entries': tr('修改阶梯价@action'), 'POST inbound/:id/convert': tr('邮件转询价单@action'), 'POST inbound': tr('粘贴邮件询价@action'), 'POST inbound/check': tr('收取邮件@action'), 'POST settings/test-email': tr('发送测试邮件@action'), 'POST cataloghound/sync': tr('同步 CatalogHound@action'),
};
const OBJECT: Record<string, string> = { products: tr('商品@object'), categories: tr('分类@object'), attributes: tr('属性@object'), 'price-lists': tr('价目表@object'), customers: tr('客户@object'), pages: tr('页面@object'), posts: tr('新闻@object'), media: tr('图片@object'), attachments: tr('凭证@object'), admins: tr('账号@object'), inbound: tr('邮件询价@object') };
export const actionText = (action: string) => {
  const [method, path = ''] = action.split(' ');
  return ACTION[action] ?? `${{ POST: tr('新增@action'), PUT: tr('修改@action'), DELETE: tr('删除@action') }[method!] ?? method}${lang === 'en' ? ' ' : ''}${OBJECT[path.split('/')[0]!] ?? path}`;
};

/** Columns of the CSV files. */
const COLUMN: Record<string, string> = { ...FIELD, category: tr('分类'), name_zh: tr('中文名称'), description_zh: tr('中文描述'), variant: tr('规格'), variant_zh: tr('规格中文名'), variant_sku: tr('规格 SKU'), variant_price: tr('规格价格'), min_qty: tr('起始数量'), unit_price: tr('单价'), discount_pct: tr('折扣') };
export function importError(message: string): string {
  if (lang === 'en') return message;
  const [, column, rest] = /^(\w+): (.*)$/s.exec(message) ?? [null, '', message];
  return `${column ? `${COLUMN[column] ?? column}${colon}` : ''}${translate(rest!) ?? rest}`;
}
