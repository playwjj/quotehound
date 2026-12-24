import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { DB, type Db, type Executor } from '../db/database';

const MAX_ATTEMPTS = 6;

export interface Mail {
  to: string;
  replyTo?: string | null;
  subject: string;
  html: string;
  /** Set on mails to the buyer about a quotation; the customer's history lists them. */
  quoteId?: number;
  /** For mails nobody asked for: mail programs show their own unsubscribe button (RFC 8058). */
  unsubscribeUrl?: string | null;
  attachment?: { name: string; content: Buffer } | null;
}

/**
 * Outbox: mails are written in the same transaction as the change they report
 * and delivered by a background tick, so a mail outage never loses an inquiry.
 * Provider: RESEND_API_KEY or SMTP_URL, sender MAIL_FROM.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  private smtp: Transporter | null = null;
  private busy = false;

  constructor(@Inject(DB) private readonly db: Db) {}

  get provider(): 'resend' | 'smtp' | null {
    if (!process.env.MAIL_FROM) return null;
    return process.env.RESEND_API_KEY ? 'resend' : process.env.SMTP_URL ? 'smtp' : null;
  }

  async queue(executor: Executor, mail: Mail): Promise<void> {
    if (!mail.to) return;
    await executor
      .insertInto('emails')
      .values({
        recipient: mail.to,
        reply_to: mail.replyTo || null,
        subject: mail.subject.replace(/[\r\n]+/g, ' ').slice(0, 255),
        html: mail.html,
        // Without a provider the row documents what would have been sent.
        status: this.provider ? 'queued' : 'skipped',
        error: null,
        quote_request_id: mail.quoteId ?? null,
        unsubscribe_url: mail.unsubscribeUrl ?? null,
        attachment_name: mail.attachment?.name ?? null,
        // Without a provider it would stay for good.
        attachment: this.provider ? (mail.attachment?.content ?? null) : null,
        next_attempt_at: new Date(),
        sent_at: null,
      })
      .execute();
  }

  async sendNow(to: string, subject: string, html: string): Promise<void> {
    if (!this.provider) throw new BadRequestException('Email is not configured: set MAIL_FROM and RESEND_API_KEY or SMTP_URL');
    try {
      await this.deliver({ to, subject, html });
    } catch (e) {
      throw new BadRequestException(`Delivery failed: ${(e as Error).message}`);
    }
  }

  private async deliver(mail: Mail): Promise<void> {
    const from = process.env.MAIL_FROM!;
    const headers = mail.unsubscribeUrl ? { 'List-Unsubscribe': `<${mail.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined;
    const file = mail.attachment;
    if (this.provider === 'resend') {
      const res = await fetch(process.env.RESEND_API_URL ?? 'https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, html: mail.html, reply_to: mail.replyTo ?? undefined, headers, attachments: file ? [{ filename: file.name, content: file.content.toString('base64') }] : undefined }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return;
    }
    this.smtp ??= createTransport(process.env.SMTP_URL!, { connectionTimeout: 20_000, socketTimeout: 20_000 } as never);
    await this.smtp.sendMail({ from, to: mail.to, replyTo: mail.replyTo ?? undefined, subject: mail.subject, html: mail.html, headers, attachments: file ? [{ filename: file.name, content: file.content }] : undefined });
  }

  /** Send what is due; failures back off 1, 4, 16… minutes. */
  async flush(): Promise<void> {
    if (this.busy || !this.provider) return;
    this.busy = true;
    try {
      const due = await this.db
        .selectFrom('emails')
        .selectAll()
        .where('status', '=', 'queued')
        .where('next_attempt_at', '<=', new Date())
        .orderBy('id')
        .limit(20)
        .execute();
      for (const m of due) {
        const attempts = m.attempts + 1;
        try {
          await this.deliver({ to: m.recipient, replyTo: m.reply_to, subject: m.subject, html: m.html, unsubscribeUrl: m.unsubscribe_url, attachment: m.attachment ? { name: m.attachment_name ?? 'attachment', content: m.attachment } : null });
          await this.db.updateTable('emails').set({ status: 'sent', attempts, error: null, sent_at: new Date(), attachment: null }).where('id', '=', m.id).execute();
        } catch (e) {
          const error = (e as Error).message.slice(0, 512);
          this.log.warn(`Email ${m.id} failed (attempt ${attempts}): ${error}`);
          await this.db
            .updateTable('emails')
            .set({
              status: attempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
              attempts,
              error,
              next_attempt_at: new Date(Date.now() + 4 ** (attempts - 1) * 60_000),
            })
            .where('id', '=', m.id)
            .execute();
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
