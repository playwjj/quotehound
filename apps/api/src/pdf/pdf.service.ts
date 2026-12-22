import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import {
  formatAmount, formatMoney, pickText, toUnits, type AdminInvoice, type AdminQuote, type InvoiceSnapshot, type Locale,
} from '@quotehound/shared';
import type { BookletGroup } from '../catalog/catalog.service';
import { today } from '../common/util';
import { env } from '../env';
import { MediaService } from '../media/media.service';
import { SettingsService } from '../settings/settings.service';

const TEXT = {
  en: {
    quote: 'QUOTATION', proforma: 'PROFORMA INVOICE', commercial: 'COMMERCIAL INVOICE', void: 'VOID',
    number: 'No.', date: 'Date', validUntil: 'Valid until', quoteRef: 'Quotation', piRef: 'Proforma', terms: 'Trade terms',
    seller: 'Seller', buyer: 'Buyer', item: 'Description', qty: 'Qty', price: 'Unit price', discount: 'Discount', tax: 'Tax', amount: 'Amount',
    subtotal: 'Subtotal', orderDiscount: 'Order discount', freight: 'Freight', duty: 'Import duty (estimate)', credit: 'Sample fee credit', taxTotal: 'Tax', taxIncluded: 'Tax included in prices', total: 'TOTAL',
    payment: 'Payment schedule', due: 'due', bank: 'Bank details', beneficiary: 'Beneficiary', bankName: 'Bank', account: 'Account no.', swift: 'SWIFT/BIC', address: 'Bank address',
    notes: 'Notes', hs: 'HS code', origin: 'Origin', net: 'Net', gross: 'Gross', page: (a: number, b: number) => `Page ${a} of ${b}`,
    catalog: 'PRODUCT CATALOG', moq: 'MOQ', onRequest: 'Price on request', inclTax: 'incl. tax', exclTax: 'excl. tax', other: 'Other products',
  },
  zh: {
    quote: '报价单', proforma: '形式发票', commercial: '商业发票', void: '已作废',
    number: '编号', date: '日期', validUntil: '有效期至', quoteRef: '报价单', piRef: '形式发票', terms: '贸易术语',
    seller: '卖方', buyer: '买方', item: '品名', qty: '数量', price: '单价', discount: '折扣', tax: '税率', amount: '金额',
    subtotal: '小计', orderDiscount: '整单折扣', freight: '运费', duty: '进口关税（预估）', credit: '样品费抵扣', taxTotal: '税额', taxIncluded: '价内含税', total: '合计',
    payment: '付款计划', due: '到期日', bank: '收款账户', beneficiary: '收款人', bankName: '开户行', account: '账号', swift: 'SWIFT', address: '银行地址',
    notes: '备注', hs: 'HS 编码', origin: '原产地', net: '净重', gross: '毛重', page: (a: number, b: number) => `第 ${a} / ${b} 页`,
    catalog: '产品目录', moq: '起订量', onRequest: '询价', inclTax: '含税', exclTax: '不含税', other: '其他产品',
  },
} satisfies Record<Locale, Record<string, unknown>>;

/** [file, face inside a .ttc]. First that exists wins; PDF_FONT overrides. */
const FONTS: Array<[string, string?]> = [
  ['/usr/share/fonts/wqy-zenhei/wqy-zenhei.ttc', 'WenQuanYiZenHei'],
  ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'WenQuanYiZenHei'],
  ['/usr/share/fonts/noto/NotoSansCJK-Regular.ttc', 'NotoSansCJKsc-Regular'],
  ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 'NotoSansCJKsc-Regular'],
  ['/System/Library/Fonts/Supplemental/Arial Unicode.ttf'],
  ['C:\\Windows\\Fonts\\simhei.ttf'],
];

type Doc = Omit<InvoiceSnapshot, 'type'> & { type: InvoiceSnapshot['type'] | 'quote'; validUntil?: string | null; void?: boolean };

export async function sendPdf(res: Response, filename: string, pdf: Buffer): Promise<void> {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(pdf);
}

@Injectable()
export class PdfService {
  private readonly font = this.findFont();

  constructor(private readonly settings: SettingsService, private readonly media: MediaService) {}

  private findFont(): [string, string?] | null {
    const custom = process.env.PDF_FONT;
    if (custom) return [custom, process.env.PDF_FONT_FACE || undefined];
    const found = FONTS.find(([path]) => existsSync(path)) ?? null;
    if (!found) new Logger('Pdf').warn('No CJK font found: Chinese text in PDFs will not render. Set PDF_FONT to a .ttf/.otf/.ttc file.');
    return found;
  }

  async quote(q: AdminQuote, locale: Locale): Promise<Buffer> {
    const site = await this.settings.site();
    const quoted = [...q.events].reverse().find((e) => e.type === 'quoted');
    return this.render(
      {
        type: 'quote', number: q.revision > 1 ? `${q.number} (rev. ${q.revision})` : q.number, date: (quoted?.createdAt ?? q.createdAt).slice(0, 10), locale,
        quoteNumber: q.number, proformaNumber: null, validUntil: q.validUntil,
        seller: { name: site.companyName || site.siteName, address: site.companyAddress, email: site.contactEmail, phone: site.contactPhone },
        buyer: { name: q.buyer.name ?? '', company: q.buyer.company ?? '', country: q.buyer.country ?? '', email: q.buyer.email, phone: q.buyer.phone ?? '' },
        currency: q.currency, taxInclusive: q.taxInclusive, incoterm: q.incoterm, destination: q.destination,
        lines: q.lines.map((l) => ({
          productName: l.productName, variantName: l.variantName, sku: l.sku, unit: l.unit, qty: l.qty, unitPrice: l.quotedUnitPrice ?? '0', discount: l.discount,
          taxRate: l.taxRate, amount: l.amount ?? '0', customs: null,
        })),
        totals: q.totals!, terms: [], bankAccounts: [], note: q.sellerNote,
      },
      locale,
    );
  }

  invoice(i: AdminInvoice, locale: Locale): Promise<Buffer> {
    return this.render({ ...i.snapshot, void: i.status === 'void' }, locale);
  }

  /** A4 document with our font; `finish` numbers the pages and returns the file. */
  private open(title: string, author: string) {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 48, right: 48 }, bufferPages: true, info: { Title: title, Author: author } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });
    if (this.font) doc.registerFont('body', this.font[0], this.font[1]);
    doc.font(this.font ? 'body' : 'Helvetica');
    const finish = (locale: Locale, firstPage = 0): Promise<Buffer> => {
      const { count } = doc.bufferedPageRange();
      for (let i = firstPage; i < count; i++) {
        doc.switchToPage(i);
        doc.page.margins.bottom = 0; // writing in the margin must not open a new page
        doc.fontSize(8).fillColor('#64748b')
          .text(`${title}  ·  ${TEXT[locale].page(i + 1, count)}`, 48, doc.page.height - 40, { width: doc.page.width - 96, align: 'center', lineBreak: false });
      }
      doc.end();
      return done;
    };
    return { doc, finish };
  }

  /** Product catalog for fairs and email: cover, then products by category. */
  async catalog(groups: BookletGroup[], locale: Locale): Promise<Buffer> {
    const t = TEXT[locale];
    const site = await this.settings.site();
    const name = site.companyName || site.siteName;
    const { doc, finish } = this.open(`${name} · ${t.catalog}`, name);
    const left = 48;
    const width = doc.page.width - 96;
    const logo = await this.media.png(site.logoMediaId, 300);

    doc.rect(0, 0, doc.page.width, 12).fill(site.themeColor);
    if (logo) doc.image(logo, left, 200, { fit: [260, 90] });
    doc.fontSize(30).fillColor('#0f172a').text(name, left, 320, { width });
    doc.fontSize(16).fillColor(site.themeColor).text(t.catalog, { width });
    const tagline = pickText(site.tagline, locale);
    if (tagline) doc.moveDown(0.6).fontSize(11).fillColor('#64748b').text(tagline, { width });
    const contact = [today(site.timezone), site.companyAddress, site.contactPhone, site.contactEmail, env.appUrl].filter(Boolean).join('\n');
    doc.fontSize(10).fillColor('#0f172a').text(contact, left, 640, { width, height: 120, lineGap: 3, ellipsis: true });

    const box = 124;
    const x = left + box + 18;
    const w = width - box - 18;
    for (const group of groups) {
      doc.addPage();
      doc.fontSize(17).fillColor(site.themeColor).text(group.title ?? t.other, left, 48, { width });
      doc.y += 10;
      for (const p of group.items) {
        const price = p.prices === null ? '' : !p.prices.length ? t.onRequest : p.prices
          .map((b) => `≥ ${b.minQty}: ${formatMoney(b.unitPrice, site.currency)}`).join('    ') + ` (${p.prices[0]!.taxInclusive ? t.inclTax : t.exclTax})`;
        const parts: Array<[string, number, string]> = [
          [p.name, 12.5, '#0f172a'], [[p.sku, `${t.moq} ${p.moq} ${p.unit}`].filter(Boolean).join('  ·  '), 8.5, '#64748b'],
          [p.summary, 9, '#334155'], [p.specs.join('\n'), 8.5, '#334155'], [price, 10, site.themeColor],
        ];
        const shown = parts.filter(([text]) => text);
        const height = Math.max(box, shown.reduce((h, [text, size]) => h + doc.fontSize(size).heightOfString(text, { width: w }) + 4, 0));
        if (doc.y + height > doc.page.height - 64) {
          doc.addPage();
          doc.y = 48;
        }
        const top = doc.y;
        const image = p.imageId ? await this.media.jpeg(p.imageId, 420) : null;
        if (image) doc.image(image, left, top, { fit: [box, box], align: 'center', valign: 'center' });
        else doc.rect(left, top, box, box).fill('#f1f5f9');
        doc.y = top;
        for (const [text, size, color] of shown) {
          doc.fontSize(size).fillColor(color).text(text, x, doc.y, { width: w });
          doc.y += 4;
        }
        doc.y = top + height + 9;
        doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.6).strokeColor('#e2e8f0').stroke();
        doc.y += 9;
      }
    }
    return finish(locale, 1);
  }

  private async render(d: Doc, locale: Locale): Promise<Buffer> {
    const t = TEXT[locale];
    const site = await this.settings.site();
    const logo = await this.media.png(site.logoMediaId, 120);
    const { doc, finish } = this.open(d.number, d.seller.name);

    const left = 48;
    const right = doc.page.width - 48;
    const width = right - left;
    const bottom = () => doc.page.height - 64;
    const ink = '#0f172a';
    const muted = '#64748b';
    const rule = (y: number, color = '#cbd5e1') => doc.moveTo(left, y).lineTo(right, y).lineWidth(0.6).strokeColor(color).stroke();
    const ensure = (height: number) => {
      if (doc.y + height > bottom()) doc.addPage();
    };

    // Header: logo or name on the left, document title on the right.
    if (logo) doc.image(logo, left, 46, { fit: [170, 40] });
    else doc.fontSize(14).fillColor(ink).text(d.seller.name, left, 52, { width: width / 2 - 10 });
    doc.fontSize(18).fillColor(site.themeColor).text(t[d.type], left + width / 2, 48, { width: width / 2, align: 'right' });
    if (d.void) doc.fontSize(12).fillColor('#dc2626').text(t.void, { width: width / 2, align: 'right' });
    doc.y = Math.max(doc.y, 92);

    const meta: Array<[string, string | null | undefined]> = [
      [t.number, d.number], [t.date, d.date], [t.validUntil, d.validUntil],
      [t.quoteRef, d.type === 'quote' ? null : d.quoteNumber], [t.piRef, d.proformaNumber],
      [t.terms, [d.incoterm, d.destination].filter(Boolean).join(' ')],
    ];
    doc.fontSize(9).fillColor(muted).text(meta.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('     '), left, doc.y, { width });
    doc.moveDown(0.6);
    rule(doc.y);
    doc.moveDown(0.8);

    // Parties side by side.
    const top = doc.y;
    const party = (title: string, rows: string[], x: number) => {
      doc.fontSize(8).fillColor(muted).text(title, x, top, { width: width / 2 - 16 });
      doc.fontSize(9.5).fillColor(ink).text(rows.filter(Boolean).join('\n'), x, doc.y + 2, { width: width / 2 - 16 });
      return doc.y;
    };
    const y1 = party(t.seller, [d.seller.name, d.seller.address, d.seller.phone, d.seller.email], left);
    const y2 = party(t.buyer, [d.buyer.company, d.buyer.name, d.buyer.country, d.buyer.phone, d.buyer.email], left + width / 2 + 8);
    doc.y = Math.max(y1, y2) + 16;

    // Lines. Discount and tax columns appear only when used.
    const hasDiscount = d.lines.some((l) => toUnits(l.discount) > 0n);
    const hasTax = d.lines.some((l) => toUnits(l.taxRate) > 0n);
    const cols = [
      { label: '#', w: 22, align: 'left' as const },
      { label: t.item, w: 0, align: 'left' as const },
      { label: t.qty, w: 68, align: 'right' as const },
      { label: `${t.price} (${d.currency})`, w: 82, align: 'right' as const },
      ...(hasDiscount ? [{ label: t.discount, w: 58, align: 'right' as const }] : []),
      ...(hasTax ? [{ label: t.tax, w: 44, align: 'right' as const }] : []),
      { label: `${t.amount} (${d.currency})`, w: 88, align: 'right' as const },
    ];
    cols[1]!.w = width - cols.reduce((s, c) => s + c.w, 0);
    const cells = (values: string[], y: number, size: number, color: string) => {
      let x = left;
      let end = y;
      doc.fontSize(size).fillColor(color);
      cols.forEach((c, i) => {
        doc.text(values[i]!, x + (i ? 4 : 0), y, { width: c.w - (i ? 4 : 0), align: c.align });
        end = Math.max(end, doc.y);
        x += c.w;
      });
      return end;
    };
    const head = () => {
      doc.y = cells(cols.map((c) => c.label), doc.y, 8, muted) + 4;
      rule(doc.y);
      doc.y += 6;
    };
    head();
    d.lines.forEach((l, i) => {
      const sub = [
        l.sku, l.variantName,
        l.customs?.hsCode && `${t.hs} ${l.customs.hsCode}`, l.customs?.origin && `${t.origin} ${l.customs.origin}`,
        l.customs?.netWeightKg && `${t.net} ${l.customs.netWeightKg} kg`, l.customs?.grossWeightKg && `${t.gross} ${l.customs.grossWeightKg} kg`,
      ].filter(Boolean).join(' · ');
      const name = sub ? `${l.productName}\n${sub}` : l.productName;
      doc.fontSize(9);
      const height = doc.heightOfString(name, { width: cols[1]!.w - 4 });
      if (doc.y + height > bottom()) {
        doc.addPage();
        head();
      }
      const rate = l.taxRate.replace(/\.?0+$/, '') || '0';
      const end = cells(
        [
          String(i + 1), name, `${l.qty} ${l.unit}`, formatAmount(l.unitPrice, d.currency),
          ...(hasDiscount ? [toUnits(l.discount) > 0n ? `-${formatAmount(l.discount, d.currency)}` : ''] : []),
          ...(hasTax ? [`${rate}%`] : []),
          formatAmount(l.amount, d.currency),
        ],
        doc.y, 9, ink,
      );
      doc.y = end + 5;
      rule(doc.y, '#e2e8f0');
      doc.y += 6;
    });

    // Totals.
    const positive = (v: string) => toUnits(v) > 0n;
    const sums: Array<[string, string]> = [
      [t.subtotal, formatAmount(d.totals.subtotal, d.currency)],
      ...(positive(d.totals.discount) ? [[t.orderDiscount, `-${formatAmount(d.totals.discount, d.currency)}`] as [string, string]] : []),
      ...(positive(d.totals.tax) ? [[d.taxInclusive ? t.taxIncluded : t.taxTotal, formatAmount(d.totals.tax, d.currency)] as [string, string]] : []),
      ...(positive(d.totals.freight) ? [[t.freight, formatAmount(d.totals.freight, d.currency)] as [string, string]] : []),
      ...(positive(d.totals.duty) ? [[t.duty, formatAmount(d.totals.duty, d.currency)] as [string, string]] : []),
      ...(d.totals.credit ? [[t.credit, `-${formatAmount(d.totals.credit, d.currency)}`] as [string, string]] : []),
    ];
    ensure(sums.length * 15 + 40);
    const pair = (label: string, value: string, size: number, color: string) => {
      const y = doc.y;
      doc.fontSize(size).fillColor(color === ink ? ink : muted).text(label, right - 270, y, { width: 160, align: 'right' });
      const end = doc.y;
      doc.fillColor(ink).text(value, right - 105, y, { width: 105, align: 'right' });
      doc.y = Math.max(end, doc.y) + 3;
    };
    sums.forEach(([k, v]) => pair(k, v, 9, muted));
    doc.y += 2;
    pair(t.total, formatMoney(d.totals.total, d.currency), 11, ink);
    doc.moveDown(1);

    const section = (title: string, body: string) => {
      doc.fontSize(9);
      ensure(Math.min(doc.heightOfString(body, { width }) + 24, 300));
      doc.fontSize(8).fillColor(muted).text(title, left, doc.y, { width });
      doc.fontSize(9.5).fillColor(ink).text(body, left, doc.y + 2, { width, lineGap: 2 });
      doc.moveDown(0.9);
    };
    if (d.terms.length) section(t.payment, d.terms.map((p) => `${p.label}: ${formatMoney(p.amount, d.currency)}${p.dueDate ? ` (${t.due} ${p.dueDate})` : ''}`).join('\n'));
    for (const b of d.bankAccounts) {
      section(
        `${t.bank} (${b.currency})`,
        ([[t.beneficiary, b.beneficiary], [t.bankName, b.bankName], [t.account, b.accountNumber], [t.swift, b.swift], [t.address, b.bankAddress]] as const)
          .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'),
      );
    }
    if (d.note) section(t.notes, d.note);

    return finish(locale);
  }
}
