import { sql, type Kysely } from 'kysely';

// 0.6.0: progress of accepted orders, and an answer to a counter-offer that keeps the quotation.
export async function up(db: Kysely<unknown>): Promise<void> {
  // stage NULL = not started. ship_on is the planned date until the goods left.
  await sql`
    ALTER TABLE quote_requests
      ADD COLUMN stage ENUM('production','shipped','completed') NULL,
      ADD COLUMN ship_on DATE NULL,
      ADD COLUMN arrive_on DATE NULL,
      ADD COLUMN carrier VARCHAR(128) NULL,
      ADD COLUMN tracking_number VARCHAR(128) NULL,
      ADD COLUMN tracking_url VARCHAR(500) NULL,
      ADD COLUMN progress_at DATETIME NULL,
      ADD COLUMN reminded_ship_on DATE NULL,
      ADD COLUMN counter_answer TEXT NULL,
      ADD COLUMN counter_answered_at DATETIME NULL`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('007_orders cannot be rolled back; restore a backup instead');
}
