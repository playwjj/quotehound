import { sql, type Kysely } from 'kysely';

// v1.x: sample orders with credit on the bulk order, and merchant follow-ups.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE products
      ADD COLUMN sample_available TINYINT(1) NOT NULL DEFAULT 0 AFTER visibility,
      ADD COLUMN sample_price DECIMAL(14,4) NULL AFTER sample_available`.execute(db);

  // sample_quote_id: the sample order whose fee this quotation credits.
  await sql`
    ALTER TABLE quote_requests
      ADD COLUMN kind ENUM('bulk','sample') NOT NULL DEFAULT 'bulk' AFTER revision,
      ADD COLUMN sample_quote_id BIGINT UNSIGNED NULL,
      ADD COLUMN credit_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
      ADD COLUMN quoted_at DATETIME NULL,
      ADD COLUMN follow_up_on DATE NULL,
      ADD COLUMN follow_up_note VARCHAR(512) NULL,
      ADD COLUMN reminded_pending_at DATETIME NULL,
      ADD COLUMN reminded_quoted_at DATETIME NULL,
      ADD COLUMN reminded_follow_up_on DATE NULL,
      ADD CONSTRAINT fk_quote_requests_sample FOREIGN KEY (sample_quote_id) REFERENCES quote_requests(id) ON DELETE SET NULL`.execute(db);
  await sql`
    UPDATE quote_requests q
    SET quoted_at = (SELECT MAX(e.created_at) FROM quote_events e WHERE e.quote_request_id = q.id AND e.type = 'quoted')`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('003_v1x cannot be rolled back; restore a backup instead');
}
