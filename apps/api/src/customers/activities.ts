import { sql } from 'kysely';
import { currentAdmin } from '../auth/audit';
import { toJson } from '../common/util';
import type { Executor } from '../db/database';

/** Something about the customer that belongs to no quotation; those have `addEvent`. */
export async function addActivity(db: Executor, email: string, actor: 'customer' | 'merchant' | 'system', type: string, more: { note?: string; data?: Record<string, unknown> } = {}): Promise<number> {
  const by = actor === 'merchant' ? currentAdmin() : null;
  const r = await db
    .insertInto('customer_activities')
    .values({ email, actor, admin_id: by?.id ?? null, admin_name: by?.name ?? null, type, note: more.note ?? null, data: toJson(more.data) })
    .executeTakeFirstOrThrow();
  return Number(r.insertId);
}

/**
 * Moves inquiries sent as a guest into the account. Only call it when the address was just confirmed:
 * the customer can read these quotations from then on.
 */
export async function linkGuestInquiries(db: Executor, c: { id: number; email: string }): Promise<void> {
  const r = await db
    .updateTable('quote_requests')
    .set({ customer_id: c.id })
    .where('customer_id', 'is', null)
    .where('guest_email', '=', c.email)
    // The column's collation takes "é" for "e"; those are different mailboxes.
    .where(sql<boolean>`BINARY LOWER(guest_email) = BINARY ${c.email}`)
    .executeTakeFirst();
  const count = Number(r.numUpdatedRows);
  if (count) await addActivity(db, c.email, 'system', 'inquiries_linked', { data: { count } });
}
