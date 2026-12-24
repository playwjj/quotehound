import { sql, type Kysely } from 'kysely';

// 0.7.0: history per customer. Quotations keep their own events; this table holds what belongs to no quotation.
export async function up(db: Kysely<unknown>): Promise<void> {
  // By email address, so a guest has a history too and keeps it after registering.
  await sql`
    CREATE TABLE customer_activities (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(191) NOT NULL,
      actor ENUM('customer','merchant','system') NOT NULL,
      admin_id BIGINT UNSIGNED NULL,
      admin_name VARCHAR(128) NULL,
      type VARCHAR(64) NOT NULL,
      note TEXT NULL,
      data JSON NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_customer_activities_email (email, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
  await sql`INSERT INTO customer_activities (email, actor, type, created_at) SELECT email, 'customer', 'registered', created_at FROM customers`.execute(db);

  await sql`ALTER TABLE quote_requests ADD INDEX idx_quote_requests_email (guest_email)`.execute(db);
  await sql`ALTER TABLE inbound_emails ADD INDEX idx_inbound_from (from_email)`.execute(db);

  // Set on mails to the buyer about a quotation. Earlier ones are recognised by the buyer's link in them.
  await sql`ALTER TABLE emails ADD COLUMN quote_request_id BIGINT UNSIGNED NULL, ADD INDEX idx_emails_quote (quote_request_id)`.execute(db);
  await sql`
    UPDATE emails e JOIN quote_requests q ON q.guest_email = e.recipient AND INSTR(e.html, q.access_token) > 0
    SET e.quote_request_id = q.id`.execute(db);

  // Inquiries sent as a guest, for customers whose address is already confirmed.
  await sql`
    UPDATE quote_requests q JOIN customers c ON c.email = q.guest_email AND BINARY c.email = BINARY LOWER(q.guest_email)
    SET q.customer_id = c.id
    WHERE q.customer_id IS NULL AND c.email_verified_at IS NOT NULL`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('008_customer_history cannot be rolled back; restore a backup instead');
}
