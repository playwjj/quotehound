import { sql, type Kysely } from 'kysely';

// 0.4.0: confirmed customer addresses, two-step sign-in for staff.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE customers ADD COLUMN email_verified_at DATETIME NULL AFTER email`.execute(db);
  await sql`ALTER TABLE password_resets ADD COLUMN purpose ENUM('reset','verify') NOT NULL DEFAULT 'reset' AFTER customer_id`.execute(db);
  // The last accepted time step: a code works once.
  await sql`ALTER TABLE admins ADD COLUMN totp_secret VARCHAR(64) NULL, ADD COLUMN totp_step BIGINT UNSIGNED NULL`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('005_accounts cannot be rolled back; restore a backup instead');
}
