import { sql, type Kysely } from 'kysely';
import { seal } from '../../auth/secrets';

// 0.5.0: counter-offers, "seen by the buyer", copied quotations, encrypted two-step secrets.
export async function up(db: Kysely<unknown>): Promise<void> {
  // counter_offer: the buyer's answer to the current revision. Views count for that revision, too.
  await sql`
    ALTER TABLE quote_requests
      ADD COLUMN counter_offer JSON NULL,
      ADD COLUMN view_count INT UNSIGNED NOT NULL DEFAULT 0,
      ADD COLUMN first_viewed_at DATETIME NULL,
      ADD COLUMN last_viewed_at DATETIME NULL,
      ADD COLUMN copied_from_id BIGINT UNSIGNED NULL,
      ADD CONSTRAINT fk_quote_requests_copied FOREIGN KEY (copied_from_id) REFERENCES quote_requests(id) ON DELETE SET NULL`.execute(db);

  await sql`ALTER TABLE admins MODIFY COLUMN totp_secret VARCHAR(255) NULL`.execute(db);
  const { rows } = await sql<{ id: number; totp_secret: string }>`SELECT id, totp_secret FROM admins WHERE totp_secret IS NOT NULL AND totp_secret NOT LIKE 'v1.%'`.execute(db);
  for (const r of rows) await sql`UPDATE admins SET totp_secret = ${seal(r.totp_secret, `admin:${r.id}`)} WHERE id = ${r.id}`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('006_negotiation cannot be rolled back; restore a backup instead');
}
