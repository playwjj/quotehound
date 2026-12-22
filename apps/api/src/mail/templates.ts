import type { Locale } from '@quotehound/shared';
import { escapeHtml } from '../common/util';

/** Plain, table-free layout: every value passes through escapeHtml here. */
export function layout(o: {
  siteName: string;
  heading: string;
  paragraphs: string[];
  rows?: Array<[string, string]>;
  button?: { label: string; url: string };
}): string {
  const rows = (o.rows ?? [])
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:4px 0">${escapeHtml(v)}</td></tr>`)
    .join('');
  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,PingFang SC,Microsoft YaHei,sans-serif;font-size:15px;line-height:1.6;color:#0f172a;max-width:560px">',
    `<h2 style="font-size:19px">${escapeHtml(o.heading)}</h2>`,
    ...o.paragraphs.filter(Boolean).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`),
    rows && `<table style="font-size:14px;border-collapse:collapse">${rows}</table>`,
    o.button &&
      `<p style="margin-top:20px"><a href="${escapeHtml(o.button.url)}" style="background:#0f4c81;color:#fff;padding:10px 18px;border-radius:4px;text-decoration:none">${escapeHtml(o.button.label)}</a></p>`,
    `<p style="color:#94a3b8;font-size:13px;margin-top:28px">${escapeHtml(o.siteName)}</p></div>`,
  ]
    .filter(Boolean)
    .join('\n');
}

export const buyerText = {
  en: {
    received: (n: string) => `We received your inquiry ${n}`,
    receivedBody: 'Thank you. We are preparing your quotation and will email you when it is ready. You can follow it with the link below; no account is needed.',
    quoted: (n: string) => `Your quotation ${n} is ready`,
    quotedBody: 'Please review the quotation. You can accept or decline it online.',
    view: 'View quotation',
    total: 'Total',
    validUntil: 'Valid until',
    proforma: (n: string) => `Proforma invoice ${n}`,
    proformaBody: 'Your proforma invoice with bank details is ready. Please quote its number with your bank transfer.',
    commercial: (n: string) => `Commercial invoice ${n}`,
    commercialBody: 'The commercial invoice for your order is ready.',
    viewInvoice: 'View invoice',
    payment: (n: string) => `Payment received for ${n}`,
    paymentBody: 'We have recorded your payment. Thank you.',
    amount: 'Amount',
    due: (n: string) => `Payment for ${n} is due soon`,
    overdue: (n: string) => `Payment for ${n} is overdue`,
    dueBody: 'This is a reminder about the payment below. If you have already sent it, please disregard this message.',
    term: 'Payment',
    dueDate: 'Due date',
    outstanding: 'Outstanding',
    approved: 'Your wholesale account is approved',
    approvedBody: 'Sign in to see your prices.',
    signIn: 'Sign in',
    reset: 'Reset your password',
    resetBody: 'Use the button below within one hour to choose a new password. If you did not ask for this, ignore this email.',
    resetButton: 'Choose a new password',
    verify: 'Confirm your email address',
    verifyBody: 'Someone, hopefully you, applied for a wholesale account with this address. Confirm it to finish. If it was not you, do not confirm and ignore this email.',
    verifyButton: 'Confirm address',
  },
  zh: {
    received: (n: string) => `已收到您的询价单 ${n}`,
    receivedBody: '感谢您的询价。我们正在准备报价，完成后会邮件通知您。您可以通过下方链接随时查看进度，无需注册。',
    quoted: (n: string) => `您的报价单 ${n} 已就绪`,
    quotedBody: '请查看报价单，您可以在线接受或拒绝。',
    view: '查看报价单',
    total: '合计',
    validUntil: '有效期至',
    proforma: (n: string) => `形式发票 ${n}`,
    proformaBody: '您的形式发票（含收款账户）已开具，汇款时请备注发票号。',
    commercial: (n: string) => `商业发票 ${n}`,
    commercialBody: '您订单的商业发票已开具。',
    viewInvoice: '查看发票',
    payment: (n: string) => `已收到 ${n} 的付款`,
    paymentBody: '我们已登记您的付款，谢谢。',
    amount: '金额',
    due: (n: string) => `${n} 的付款即将到期`,
    overdue: (n: string) => `${n} 的付款已逾期`,
    dueBody: '特此提醒您以下款项。如已付款，请忽略本邮件。',
    term: '款项',
    dueDate: '到期日',
    outstanding: '未付金额',
    approved: '您的批发账号已通过审核',
    approvedBody: '登录后即可查看您的专属价格。',
    signIn: '登录',
    reset: '重置密码',
    resetBody: '请在一小时内点击下方按钮设置新密码。如非本人操作，请忽略本邮件。',
    resetButton: '设置新密码',
    verify: '确认您的邮箱',
    verifyBody: '有人用此邮箱申请了批发账号。如果是您本人，请点击下方按钮确认；如非本人操作，请不要确认，忽略本邮件即可。',
    verifyButton: '确认邮箱',
  },
} satisfies Record<Locale, Record<string, unknown>>;
