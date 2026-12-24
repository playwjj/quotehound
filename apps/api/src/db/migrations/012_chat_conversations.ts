import { sql, type Kysely } from 'kysely';

// 1.1.0: that a customer talked to support in ChatHound, and where to read it. Never what was said.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE chat_conversations (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      external_id VARCHAR(64) NOT NULL,
      number INT UNSIGNED NOT NULL,
      channel VARCHAR(16) NOT NULL,
      email VARCHAR(191) NOT NULL,
      url VARCHAR(512) NOT NULL,
      started_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chat_conversations_external (external_id),
      KEY idx_chat_conversations_email (email, started_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('012_chat_conversations cannot be rolled back; restore a backup instead');
}
