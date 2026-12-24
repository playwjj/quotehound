import { sql, type Kysely } from 'kysely';

// 0.8.0: which reasons to follow up staff were already told about, one row each, instead of a column per rule.
export async function up(db: Kysely<unknown>): Promise<void> {
  // occasion: tells a new cause from the one already reported, e.g. the revision or the date. See FollowUpsService.
  await sql`
    CREATE TABLE follow_up_notices (
      quote_request_id BIGINT UNSIGNED NOT NULL,
      reason VARCHAR(32) NOT NULL,
      occasion VARCHAR(64) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (quote_request_id, reason, occasion),
      CONSTRAINT fk_follow_up_notices_quote FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.execute(db);

  // Nothing that was reported before is reported again.
  const quoted = sql`CONCAT(revision, IF(counter_answered_at IS NULL, '', 'a'))`;
  await sql`
    INSERT INTO follow_up_notices (quote_request_id, reason, occasion)
    SELECT id, 'pending', '' FROM quote_requests WHERE reminded_pending_at IS NOT NULL
    UNION ALL SELECT id, 'unopened', ${quoted} FROM quote_requests WHERE reminded_quoted_at IS NOT NULL
    UNION ALL SELECT id, 'unanswered', ${quoted} FROM quote_requests WHERE reminded_quoted_at IS NOT NULL
    UNION ALL SELECT id, 'counter', CONCAT(revision, ':', COALESCE(JSON_VALUE(counter_offer, '$.at'), '')) FROM quote_requests WHERE reminded_quoted_at IS NOT NULL AND counter_offer IS NOT NULL
    UNION ALL SELECT id, 'date', follow_up_on FROM quote_requests WHERE reminded_follow_up_on = follow_up_on
    UNION ALL SELECT id, 'ship_late', CONCAT(revision, ':', ship_on) FROM quote_requests WHERE reminded_ship_on = ship_on
    UNION ALL SELECT i.quote_request_id, 'overdue', t.id FROM payment_terms t JOIN invoices i ON i.id = t.invoice_id WHERE t.reminded_overdue_at IS NOT NULL
    UNION ALL SELECT i.quote_request_id, 'due', t.id FROM payment_terms t JOIN invoices i ON i.id = t.invoice_id WHERE t.reminded_due_at IS NOT NULL`.execute(db);
  await sql`
    ALTER TABLE quote_requests
      DROP COLUMN reminded_pending_at, DROP COLUMN reminded_quoted_at, DROP COLUMN reminded_follow_up_on, DROP COLUMN reminded_ship_on`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('009_follow_ups cannot be rolled back; restore a backup instead');
}
