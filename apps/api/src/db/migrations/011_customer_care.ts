import { sql, type Kysely } from 'kysely';

// 1.0.0: tags, one-to-one mails to customers with a way out, and which customers staff were told to contact.
// All by email address, like the history: guests are customers too.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE customer_tags (
      email VARCHAR(191) NOT NULL,
      tag VARCHAR(40) NOT NULL,
      PRIMARY KEY (email, tag),
      KEY idx_customer_tags_tag (tag)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
  await sql`
    CREATE TABLE customer_notices (
      email VARCHAR(191) NOT NULL,
      reason VARCHAR(32) NOT NULL,
      occasion VARCHAR(64) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (email, reason, occasion)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
  // The token is in the unsubscribe link. Random, so the link gives nothing away and works after a restore.
  await sql`
    CREATE TABLE mail_preferences (
      email VARCHAR(191) NOT NULL PRIMARY KEY,
      token VARCHAR(64) NOT NULL,
      unsubscribed_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mail_preferences_token (token)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
  await sql`
    ALTER TABLE emails
      ADD COLUMN unsubscribe_url VARCHAR(512) NULL,
      ADD COLUMN attachment_name VARCHAR(255) NULL,
      ADD COLUMN attachment MEDIUMBLOB NULL,
      ADD INDEX idx_emails_recipient (recipient)`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('011_customer_care cannot be rolled back; restore a backup instead');
}
