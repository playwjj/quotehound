import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import type { Selectable } from 'kysely';
import type { InboundEmail, InboundStatus, ImapState, Page } from '@quotehound/shared';
import { AiService, type ExtractedInquiry } from '../ai/ai.service';
import { escapeLike, parseJson, sha256, toJson } from '../common/util';
import { DB, type Db, type InboundEmailsTable } from '../db/database';
import { env } from '../env';
import { addEvent } from '../invoices/invoices.service';
import { MailService } from '../mail/mail.service';
import { layout } from '../mail/templates';
import { QuotesService, type ImportedLine } from '../quotes/quotes.service';
import { SettingsService } from '../settings/settings.service';

const PER_POLL = 50;
const MAX_SOURCE = 10 * 1024 * 1024;
const MAX_BODY = 100_000;
interface Cursor { uidValidity: string; lastUid: number }
export interface ReceivedMail { messageId: string; from: string; fromName: string | null; subject: string; body: string; attachments: string[]; receivedAt: Date }

/** Bounces, newsletters, lists and out-of-office notes are never inquiries. */
export function isAutomatic(m: ParsedMail): boolean {
  const h = (name: string) => String(m.headers.get(name) ?? '').toLowerCase();
  const auto = h('auto-submitted');
  return (
    (auto !== '' && auto !== 'no') || /bulk|list|junk/.test(h('precedence')) || m.headers.has('list') || m.headers.has('x-autoreply') ||
    /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)[@+]/i.test(m.from?.value[0]?.address ?? '')
  );
}

/**
 * Buyers' emails become inquiries. Mail arrives by polling a mailbox over IMAP
 * (IMAP_URL) or is pasted by staff. The mailbox is opened read-only. With an
 * AI key the mail is read into an inquiry at once; without one, staff convert
 * it with a click. Buyers get no automatic answer: a sender can be forged.
 */
@Injectable()
export class InboundService {
  private readonly log = new Logger('Inbound');

  constructor(
    @Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly ai: AiService,
    private readonly quotes: QuotesService, private readonly mail: MailService,
  ) {}

  get configured(): boolean {
    return !!process.env.IMAP_URL;
  }

  // ------------------------------------------------------------------ IMAP

  async poll(): Promise<number> {
    const state: ImapState = { checkedAt: new Date().toISOString(), error: null };
    try {
      return await this.fetchNew();
    } catch (e) {
      const err = e as Error & { responseText?: string; authenticationFailed?: boolean };
      state.error = (err.authenticationFailed ? 'The mailbox refused the user name or password' : err.responseText || err.message).slice(0, 300);
      throw new Error(state.error);
    } finally {
      await this.settings.write('imap_state', state);
    }
  }

  async state(): Promise<ImapState | null> {
    return this.configured ? ((await this.settings.read<ImapState>('imap_state')) ?? { checkedAt: null, error: null }) : null;
  }

  private async fetchNew(): Promise<number> {
    const url = new URL(process.env.IMAP_URL!);
    const secure = url.protocol === 'imaps:';
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    const user = decodeURIComponent(url.username);
    const client = new ImapFlow({
      host: url.hostname, port: Number(url.port || (secure ? 993 : 143)), secure, auth: { user, pass: decodeURIComponent(url.password) }, logger: false,
      // Never send the password in the clear to another machine.
      ...(secure || local ? {} : { doSTARTTLS: true }),
      connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000,
    });
    client.on('error', (e: Error) => this.log.warn(`IMAP: ${e.message}`));
    await client.connect();
    let imported = 0;
    try {
      const box = await client.mailboxOpen(decodeURIComponent(url.pathname.slice(1)) || 'INBOX', { readOnly: true });
      const uidValidity = String(box.uidValidity);
      const last = await this.settings.read<Cursor>('imap_cursor');
      if (!last) {
        // First contact: old mail stays where it is, import starts now.
        await this.settings.write('imap_cursor', { uidValidity, lastUid: box.uidNext - 1 } satisfies Cursor);
        return 0;
      }
      // A rebuilt mailbox numbers its mail anew; look back a week, known mail is skipped by its Message-ID.
      const cursor: Cursor = last.uidValidity === uidValidity ? last : { uidValidity, lastUid: 0 };
      const found = await client.search(cursor.lastUid ? { uid: `${cursor.lastUid + 1}:*` } : { since: new Date(Date.now() - 7 * 86_400_000) }, { uid: true });
      const uids = (found || []).filter((u) => u > cursor.lastUid).sort((a, b) => a - b).slice(0, PER_POLL);
      const own = await this.ownAddresses(user);
      for (const uid of uids) {
        const msg = await client.fetchOne(String(uid), { source: { start: 0, maxLength: MAX_SOURCE } }, { uid: true });
        if (msg && msg.source && (await this.take(msg.source, own))) imported++;
        cursor.lastUid = uid;
        await this.settings.write('imap_cursor', cursor);
      }
      if (!uids.length && cursor !== last) await this.settings.write('imap_cursor', { uidValidity, lastUid: box.uidNext - 1 });
    } finally {
      await client.logout().catch(() => client.close());
    }
    return imported;
  }

  /** Our own notifications may land in the same mailbox. */
  private async ownAddresses(mailbox: string): Promise<Set<string>> {
    const site = await this.settings.site();
    const from = /<([^>]+)>/.exec(process.env.MAIL_FROM ?? '')?.[1] ?? process.env.MAIL_FROM ?? '';
    return new Set([mailbox, from, site.notifyEmail, site.contactEmail].filter(Boolean).map((a) => a.trim().toLowerCase()));
  }

  private async take(source: Buffer, own: Set<string>): Promise<boolean> {
    const m = await simpleParser(source);
    const from = m.from?.value[0]?.address?.toLowerCase();
    if (!from || from.length > 191 || own.has(from) || isAutomatic(m)) return false;
    const id = await this.receive({
      messageId: m.messageId ?? `sha256:${sha256(source.toString('latin1'))}`, from, fromName: m.from?.value[0]?.name || null, subject: m.subject ?? '', body: m.text ?? '',
      attachments: m.attachments.filter((a) => !a.related).map((a) => a.filename ?? a.contentType), receivedAt: m.date && m.date.getTime() < Date.now() ? m.date : new Date(),
    });
    if (id) await this.process(id);
    return !!id;
  }

  // ------------------------------------------------------------ processing

  /** Stores a mail once; returns null when it is already known. */
  async receive(m: ReceivedMail): Promise<number | null> {
    const r = await this.db
      .insertInto('inbound_emails')
      .ignore()
      .values({
        message_id: m.messageId.length > 255 ? `sha256:${sha256(m.messageId)}` : m.messageId, from_email: m.from, from_name: m.fromName?.slice(0, 255) ?? null,
        subject: m.subject.slice(0, 512), body: m.body.trim().slice(0, MAX_BODY), attachments: m.attachments.length ? toJson(m.attachments.slice(0, 50)) : null, received_at: m.receivedAt,
      })
      .executeTakeFirst();
    return r.numInsertedOrUpdatedRows ? Number(r.insertId) : null;
  }

  /** An answer about a known quotation is filed there; otherwise AI, when available, reads it. */
  private async process(id: number): Promise<void> {
    const m = await this.row(id);
    if (await this.link(m)) return;
    if (!this.ai.configured) return;
    try {
      const data = await this.extract(m);
      if (data.isInquiry) await this.create(m, data);
      else await this.db.updateTable('inbound_emails').set({ error: 'not_inquiry' }).where('id', '=', id).execute();
    } catch (e) {
      // The mail stays in the list, so the lead is not lost.
      await this.db.updateTable('inbound_emails').set({ error: (e as Error).message.slice(0, 512) }).where('id', '=', id).execute();
    }
  }

  private async link(m: Selectable<InboundEmailsTable>): Promise<boolean> {
    const number = /\bQ-\d{4}-\d{4,}\b/.exec(m.subject)?.[0];
    if (!number) return false;
    const q = await this.db.selectFrom('quote_requests').select(['id', 'number', 'guest_email', 'guest_company']).where('number', '=', number).executeTakeFirst();
    if (!q || q.guest_email !== m.from_email) return false;
    const site = await this.settings.site();
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('inbound_emails').set({ status: 'linked', quote_request_id: q.id }).where('id', '=', m.id).execute();
      await addEvent(trx, q.id, 'customer', 'email_received', { subject: m.subject, inboundId: m.id });
      const heading = `客户来信 / Customer replied: ${q.number}`;
      await this.mail.queue(trx, {
        to: site.notifyEmail, replyTo: m.from_email, subject: heading,
        html: layout({ siteName: site.siteName, heading, paragraphs: [m.body.slice(0, 2000)], rows: [['Customer', q.guest_company ?? m.from_email]], button: { label: '打开 / Open', url: `${env.appUrl}/admin/quotes/${q.id}` } }),
      });
    });
    return true;
  }

  private async extract(m: Selectable<InboundEmailsTable>): Promise<ExtractedInquiry> {
    const products = await this.db.selectFrom('products').select(['sku', 'name']).where('status', '=', 'published').where('sku', 'is not', null).orderBy('id', 'desc').limit(500).execute();
    return this.ai.extractInquiry({ fromName: m.from_name, subject: m.subject, body: m.body }, products);
  }

  /** Without AI: products whose SKU the mail mentions; staff fill in the rest from the text. */
  private async guess(m: Selectable<InboundEmailsTable>): Promise<ExtractedInquiry> {
    const text = `${m.subject}\n${m.body}`.toLowerCase();
    const products = await this.db.selectFrom('products').select(['sku', 'name']).where('status', '=', 'published').where('sku', 'is not', null).execute();
    const word = (sku: string) => {
      const i = text.indexOf(sku);
      return i >= 0 && !/[a-z0-9]/.test(text[i - 1] ?? '') && !/[a-z0-9]/.test(text[i + sku.length] ?? '');
    };
    return {
      isInquiry: true, kind: 'bulk', language: /[\u4e00-\u9fff]/.test(text) ? 'zh' : 'en', name: m.from_name, company: null, country: null, phone: null,
      deliveryRequest: null, incoterm: null, destination: null,
      items: products.filter((p) => p.sku!.length >= 3 && word(p.sku!.toLowerCase())).slice(0, 50).map((p) => ({ description: p.name, sku: p.sku, qty: null, unit: null })),
    };
  }

  private async create(m: Selectable<InboundEmailsTable>, x: ExtractedInquiry): Promise<number> {
    const skus = [...new Set(x.items.map((i) => i.sku).filter((s): s is string => !!s))];
    const products = skus.length ? await this.db.selectFrom('products').selectAll().where('sku', 'in', skus).execute() : [];
    const lines: ImportedLine[] = x.items.slice(0, 100).map((i) => {
      const p = products.find((y) => y.sku?.toLowerCase() === i.sku?.toLowerCase());
      const qty = i.qty && i.qty >= 1 && i.qty <= 100_000_000 ? Math.round(i.qty) : 1;
      return { product: p ?? null, name: i.description.slice(0, 255) || '—', unit: (p?.unit ?? i.unit ?? 'pcs').slice(0, 32) || 'pcs', qty, qtyKnown: !!i.qty };
    });
    if (!lines.length) lines.push({ product: null, name: (m.subject || '—').slice(0, 255), unit: 'pcs', qty: 1, qtyKnown: false });
    return this.quotes.createFromEmail(m.id, {
      kind: x.kind, email: m.from_email, name: x.name ?? m.from_name, company: x.company, country: x.country, phone: x.phone, deliveryRequest: x.deliveryRequest,
      incoterm: x.incoterm, destination: x.destination, locale: x.language, note: [m.subject, m.body].filter(Boolean).join('\n\n').slice(0, 20_000), lines,
    });
  }

  // ----------------------------------------------------------------- staff

  private async row(id: number) {
    const m = await this.db.selectFrom('inbound_emails').selectAll().where('id', '=', id).executeTakeFirst();
    if (!m) throw new NotFoundException('Email not found');
    return m;
  }

  /** Pasted by staff from another mailbox or chat. */
  async paste(m: Omit<ReceivedMail, 'messageId' | 'attachments' | 'receivedAt'>): Promise<number> {
    const id = await this.receive({ ...m, messageId: `pasted:${sha256(JSON.stringify([m.from, m.subject, m.body]))}`, attachments: [], receivedAt: new Date() });
    if (!id) throw new ConflictException('This email was already imported');
    return this.convert(id);
  }

  async convert(id: number): Promise<number> {
    const m = await this.row(id);
    if (m.status === 'converted') throw new ConflictException('This email already became an inquiry');
    let data: ExtractedInquiry;
    try {
      data = this.ai.configured ? await this.extract(m) : await this.guess(m);
    } catch (e) {
      this.log.warn(`Reading email ${id} without AI: ${(e as Error).message}`);
      data = await this.guess(m);
    }
    return this.create(m, data);
  }

  async setIgnored(id: number, ignored: boolean): Promise<void> {
    const m = await this.row(id);
    if (m.status !== 'new' && m.status !== 'ignored') throw new BadRequestException('This email belongs to a quotation');
    await this.db.updateTable('inbound_emails').set({ status: ignored ? 'ignored' : 'new' }).where('id', '=', id).where('status', 'in', ['new', 'ignored']).execute();
  }

  async list(q: { page: number; pageSize: number; q?: string; status?: InboundStatus }): Promise<Page<InboundEmail>> {
    let query = this.db.selectFrom('inbound_emails as m').leftJoin('quote_requests as q', 'q.id', 'm.quote_request_id');
    if (q.status) query = query.where('m.status', '=', q.status);
    if (q.q) {
      const like = `%${escapeLike(q.q)}%`;
      query = query.where((eb) => eb.or([eb('m.from_email', 'like', like), eb('m.from_name', 'like', like), eb('m.subject', 'like', like)]));
    }
    const [rows, count] = await Promise.all([
      query.selectAll('m').select('q.number as quote_number').orderBy('m.id', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id, from: r.from_email, fromName: r.from_name, subject: r.subject, body: r.body, attachments: parseJson<string[]>(r.attachments, []), status: r.status,
        quoteId: r.quote_request_id, quoteNumber: r.quote_number, error: r.error, receivedAt: r.received_at.toISOString(),
      })),
      page: q.page, pageSize: q.pageSize, total: Number(count.n),
    };
  }

  async waiting(): Promise<number> {
    const r = await this.db.selectFrom('inbound_emails').select((eb) => eb.fn.countAll<number>().as('n')).where('status', '=', 'new').executeTakeFirstOrThrow();
    return Number(r.n);
  }
}
