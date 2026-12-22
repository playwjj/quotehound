import { sql, type Kysely } from 'kysely';

// v2: staff roles, audit log, inquiries imported from email.
export async function up(db: Kysely<unknown>): Promise<void> {
  // Everyone who had an account before roles existed could do everything.
  await sql`ALTER TABLE admins ADD COLUMN role ENUM('admin','sales','finance') NOT NULL DEFAULT 'admin' AFTER name`.execute(db);
  // The name is copied: history must stay readable after an account is deleted.
  await sql`
    ALTER TABLE quote_events
      ADD COLUMN admin_id BIGINT UNSIGNED NULL AFTER actor,
      ADD COLUMN admin_name VARCHAR(128) NULL AFTER admin_id`.execute(db);
  await sql`
    CREATE TABLE audit_log (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      admin_id BIGINT UNSIGNED NULL,
      admin_name VARCHAR(128) NOT NULL,
      action VARCHAR(128) NOT NULL,
      target_id BIGINT UNSIGNED NULL,
      changes JSON NULL,
      ip VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_audit_admin (admin_id, id),
      KEY idx_audit_action (action, target_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
  await sql`
    CREATE TABLE inbound_emails (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      message_id VARCHAR(255) NOT NULL,
      from_email VARCHAR(191) NOT NULL,
      from_name VARCHAR(255) NULL,
      subject VARCHAR(512) NOT NULL,
      body MEDIUMTEXT NOT NULL,
      attachments JSON NULL,
      status ENUM('new','converted','linked','ignored') NOT NULL DEFAULT 'new',
      quote_request_id BIGINT UNSIGNED NULL,
      error VARCHAR(512) NULL,
      received_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_inbound_message (message_id),
      KEY idx_inbound_status (status, id),
      CONSTRAINT fk_inbound_quote FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('004_v2 cannot be rolled back; restore a backup instead');
}
