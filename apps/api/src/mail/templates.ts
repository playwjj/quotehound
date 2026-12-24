import type { Locale } from '@quotehound/shared';
import { escapeHtml } from '../common/util';

/** Plain, table-free layout: every value passes through escapeHtml here. */
export function layout(o: {
  siteName: string;
  heading: string;
  paragraphs: string[];
  /** Label, value and, if the value is a link, its address. */
  rows?: Array<[string, string, string?]>;
  button?: { label: string; url: string };
  footer?: { text: string; label: string; url: string };
}): string {
  const rows = (o.rows ?? [])
    .filter(([, v]) => v)
    .map(([k, v, url]) => `<tr><td style="padding:4px 16px 4px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:4px 0">${url ? `<a href="${escapeHtml(url)}" style="color:#0f4c81">${escapeHtml(v)}</a>` : escapeHtml(v)}</td></tr>`)
    .join('');
  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,PingFang SC,Microsoft YaHei,sans-serif;font-size:15px;line-height:1.6;color:#0f172a;max-width:560px">',
    `<h2 style="font-size:19px">${escapeHtml(o.heading)}</h2>`,
    ...o.paragraphs.filter(Boolean).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`),
    rows && `<table style="font-size:14px;border-collapse:collapse">${rows}</table>`,
    o.button &&
      `<p style="margin-top:20px"><a href="${escapeHtml(o.button.url)}" style="background:#0f4c81;color:#fff;padding:10px 18px;border-radius:4px;text-decoration:none">${escapeHtml(o.button.label)}</a></p>`,
    `<p style="color:#94a3b8;font-size:13px;margin-top:28px">${escapeHtml(o.siteName)}${o.footer ? `<br>${escapeHtml(o.footer.text)} <a href="${escapeHtml(o.footer.url)}" style="color:#94a3b8">${escapeHtml(o.footer.label)}</a>` : ''}</p></div>`,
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
    expiring: (n: string) => `Your quotation ${n} expires soon`,
    expiringBody: 'Our prices are valid until the date below. You can accept the quotation online, or reply to this email if you have questions or need more time.',
    kept: (n: string) => `About your proposal for quotation ${n}`,
    keptBody: 'Thank you for your proposal. We cannot change our quotation at this time; it remains open for you as it is.',
    stage: {
      production: (n: string) => `Your order ${n} is in production`,
      shipped: (n: string) => `Your order ${n} has been shipped`,
      completed: (n: string) => `Your order ${n} is complete`,
    },
    orderUpdate: (n: string) => `News about your order ${n}`,
    orderBody: 'You can see the current status of your order with the link below.',
    shipOn: 'Planned shipping date',
    shippedOn: 'Shipped on',
    arriveOn: 'Expected arrival',
    carrier: 'Carrier',
    tracking: 'Tracking number',
    viewOrder: 'View order',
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
    letter: {
      frame: (name: string, text: string) => `Hello${name && ` ${name}`},\n\n${text}\n\nBest regards`,
      reorder: 'Time for your next order?',
      reorderBody: 'Going by your earlier orders, you may need new stock soon. Tell us the items and quantities, and we will prepare a quotation.',
      dormant: 'Can we help with your next order?',
      dormantBody: 'It has been a while since your last inquiry. If you are planning a purchase, tell us the items and quantities, and we will prepare a quotation.',
      browse: 'See our products',
      why: 'You receive this email because you sent us an inquiry or registered on our site.',
      unsubscribe: 'Unsubscribe',
    },
  },
  zh: {
    received: (n: string) => `已收到您的询价单 ${n}`,
    receivedBody: '感谢您的询价。我们正在准备报价，完成后会邮件通知您。您可以通过下方链接随时查看进度，无需注册。',
    quoted: (n: string) => `您的报价单 ${n} 已就绪`,
    quotedBody: '请查看报价单，您可以在线接受或拒绝。',
    expiring: (n: string) => `您的报价单 ${n} 即将到期`,
    expiringBody: '报价的有效期至下方日期。您可以在线接受；如有疑问或需要更多时间，请直接回复本邮件。',
    kept: (n: string) => `关于您对报价单 ${n} 的还价`,
    keptBody: '感谢您的还价。目前我们无法调整报价，原报价仍然有效，欢迎您继续考虑。',
    stage: {
      production: (n: string) => `您的订单 ${n} 已开始生产`,
      shipped: (n: string) => `您的订单 ${n} 已发货`,
      completed: (n: string) => `您的订单 ${n} 已完成`,
    },
    orderUpdate: (n: string) => `您的订单 ${n} 有新进展`,
    orderBody: '您可以通过下方链接查看订单的最新状态。',
    shipOn: '计划发货日期',
    shippedOn: '发货日期',
    arriveOn: '预计到达',
    carrier: '承运商',
    tracking: '运单号',
    viewOrder: '查看订单',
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
    letter: {
      frame: (name: string, text: string) => `${name && `${name}，`}您好：\n\n${text}\n\n此致`,
      reorder: '是否需要补货？',
      reorderBody: '根据您以往的订单，近期可能需要补货。请告诉我们所需的产品和数量，我们会尽快为您报价。',
      dormant: '近期有采购计划吗？',
      dormantBody: '距离您上次询价已有一段时间。如有采购计划，请告诉我们所需的产品和数量，我们会尽快为您报价。',
      browse: '查看产品',
      why: '您收到本邮件，是因为您曾向我们询价或在本站注册。',
      unsubscribe: '退订',
    },
  },
} satisfies Record<Locale, Record<string, unknown>>;
