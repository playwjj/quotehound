import { sql, type Kysely } from 'kysely';

// 0.9.0: why a quotation was declined or ran out; NULL = nobody said yet.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE quote_requests ADD COLUMN lost_reason VARCHAR(32) NULL`.execute(db);
  await sql`ALTER TABLE quote_events ADD INDEX idx_quote_events_type (quote_request_id, type, created_at)`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('010_lost_reason cannot be rolled back; restore a backup instead');
}
