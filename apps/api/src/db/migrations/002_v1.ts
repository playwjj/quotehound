import { sql, type Kysely } from 'kysely';

// Everything v1 needs on top of the initial schema: accounts and sessions,
// variants, attributes, translations, quote revisions, invoice void, mail outbox.

const TABLE = sql.raw('ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE admins (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(191) NOT NULL UNIQUE,
      name VARCHAR(128) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ${TABLE}`.execute(db);

  // Only SHA-256 hashes of session and reset tokens are stored.
  await sql`
    CREATE TABLE sessions (
      token_hash CHAR(64) PRIMARY KEY,
      kind ENUM('admin','customer') NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      expires_at DATETIME NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sessions_user (kind, user_id),
      INDEX idx_sessions_expires (expires_at)
    ) ${TABLE}`.execute(db);

  await sql`
    CREATE TABLE password_resets (
      token_hash CHAR(64) PRIMARY KEY,
      customer_id BIGINT UNSIGNED NOT NULL,
      expires_at DATETIME NOT NULL,
      CONSTRAINT fk_password_resets_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    ) ${TABLE}`.execute(db);

  await sql`
    ALTER TABLE customers
      ADD COLUMN contact_name VARCHAR(128) NULL AFTER email,
      ADD COLUMN phone VARCHAR(64) NULL AFTER country,
      ADD COLUMN locale VARCHAR(8) NOT NULL DEFAULT 'en',
      ADD COLUMN application_note TEXT NULL,
      ADD COLUMN merchant_note TEXT NULL`.execute(db);

  await sql`
    ALTER TABLE categories
      ADD COLUMN translations JSON NULL,
      ADD COLUMN external_id VARCHAR(64) NULL UNIQUE`.execute(db);

  await sql`
    ALTER TABLE products
      ADD COLUMN base_price DECIMAL(14,4) NULL AFTER unit,
      ADD COLUMN visibility ENUM('public','login') NOT NULL DEFAULT 'public' AFTER price_visibility,
      ADD COLUMN translations JSON NULL,
      ADD COLUMN seo_title VARCHAR(255) NULL,
      ADD COLUMN seo_description VARCHAR(512) NULL,
      ADD COLUMN hs_code VARCHAR(32) NULL,
      ADD COLUMN origin_country VARCHAR(64) NULL,
      ADD COLUMN net_weight_kg DECIMAL(12,4) NULL,
      ADD COLUMN gross_weight_kg DECIMAL(12,4) NULL,
      ADD COLUMN sort_order INT NOT NULL DEFAULT 0,
      ADD COLUMN external_id VARCHAR(64) NULL UNIQUE,
      ADD COLUMN external_version INT NULL`.execute(db);

  await sql`
    CREATE TABLE product_variants (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      product_id BIGINT UNSIGNED NOT NULL,
      sku VARCHAR(128) NULL,
      name VARCHAR(255) NOT NULL,
      translations JSON NULL,
      base_price DECIMAL(14,4) NULL,
      sort_order INT NOT NULL DEFAULT 0,
      external_id VARCHAR(64) NULL UNIQUE,
      CONSTRAINT fk_variants_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    ) ${TABLE}`.execute(db);

  await sql`
    CREATE TABLE attributes (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(128) NOT NULL,
      translations JSON NULL,
      filterable TINYINT(1) NOT NULL DEFAULT 1,
      sort_order INT NOT NULL DEFAULT 0
    ) ${TABLE}`.execute(db);

  // Several rows per attribute = several values (e.g. two materials).
  await sql`
    CREATE TABLE product_attributes (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      product_id BIGINT UNSIGNED NOT NULL,
      attribute_id BIGINT UNSIGNED NOT NULL,
      value VARCHAR(255) NOT NULL,
      translations JSON NULL,
      INDEX idx_product_attributes_value (attribute_id, value),
      CONSTRAINT fk_pa_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      CONSTRAINT fk_pa_attribute FOREIGN KEY (attribute_id) REFERENCES attributes(id) ON DELETE CASCADE
    ) ${TABLE}`.execute(db);

  // path = storage directory (images) or file (private attachments).
  await sql`
    ALTER TABLE media
      ADD COLUMN kind ENUM('image','file') NOT NULL DEFAULT 'image' AFTER id,
      ADD COLUMN filename VARCHAR(255) NULL AFTER path,
      ADD COLUMN widths JSON NULL AFTER height,
      ADD COLUMN external_id VARCHAR(64) NULL UNIQUE`.execute(db);

  await sql`
    CREATE TABLE product_media (
      product_id BIGINT UNSIGNED NOT NULL,
      media_id BIGINT UNSIGNED NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      PRIMARY KEY (product_id, media_id),
      CONSTRAINT fk_pm_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      CONSTRAINT fk_pm_media FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE CASCADE
    ) ${TABLE}`.execute(db);

  await sql`ALTER TABLE price_lists ADD COLUMN discount_pct DECIMAL(6,3) NULL AFTER tax_inclusive`.execute(db);
  await sql`
    ALTER TABLE price_tiers
      ADD COLUMN variant_id BIGINT UNSIGNED NULL AFTER product_id,
      ADD CONSTRAINT fk_price_tiers_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE CASCADE`.execute(db);

  // `revision` counts quotations sent; a buyer accepts one specific revision.
  await sql`
    ALTER TABLE quote_requests
      ADD COLUMN number VARCHAR(32) NOT NULL UNIQUE AFTER id,
      ADD COLUMN revision INT NOT NULL DEFAULT 0 AFTER number,
      ADD COLUMN guest_name VARCHAR(128) NULL AFTER guest_email,
      ADD COLUMN guest_phone VARCHAR(64) NULL AFTER guest_country,
      ADD COLUMN locale VARCHAR(8) NOT NULL DEFAULT 'en',
      ADD COLUMN destination VARCHAR(255) NULL AFTER incoterm,
      ADD COLUMN delivery_request VARCHAR(255) NULL AFTER destination,
      ADD COLUMN duty_amount DECIMAL(14,4) NULL AFTER freight_amount,
      ADD COLUMN subtotal_amount DECIMAL(14,4) NULL AFTER duty_amount,
      ADD COLUMN seller_note TEXT NULL AFTER note,
      ADD COLUMN internal_note TEXT NULL AFTER seller_note,
      ADD COLUMN referrer VARCHAR(512) NULL AFTER source_page,
      ADD INDEX idx_quote_requests_created (created_at)`.execute(db);

  await sql`
    ALTER TABLE quote_lines
      ADD COLUMN variant_id BIGINT UNSIGNED NULL AFTER product_id,
      ADD COLUMN variant_name VARCHAR(255) NULL AFTER product_name,
      ADD COLUMN unit VARCHAR(32) NOT NULL DEFAULT 'pcs' AFTER qty,
      ADD COLUMN note VARCHAR(512) NULL,
      ADD COLUMN amount DECIMAL(14,4) NULL,
      ADD COLUMN sort_order INT NOT NULL DEFAULT 0,
      ADD CONSTRAINT fk_quote_lines_variant FOREIGN KEY (variant_id) REFERENCES product_variants(id) ON DELETE SET NULL`.execute(db);

  await sql`
    CREATE TABLE quote_events (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      quote_request_id BIGINT UNSIGNED NOT NULL,
      actor ENUM('customer','merchant','system') NOT NULL,
      type VARCHAR(64) NOT NULL,
      data JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_quote_events_quote FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE
    ) ${TABLE}`.execute(db);

  await sql`
    ALTER TABLE invoices
      ADD COLUMN status ENUM('issued','void') NOT NULL DEFAULT 'issued' AFTER type,
      ADD COLUMN void_reason VARCHAR(512) NULL`.execute(db);

  await sql`
    ALTER TABLE payment_terms
      MODIFY COLUMN status ENUM('unpaid','partial','paid') NOT NULL DEFAULT 'unpaid',
      ADD COLUMN sort_order INT NOT NULL DEFAULT 0,
      ADD COLUMN reminded_due_at DATETIME NULL,
      ADD COLUMN reminded_overdue_at DATETIME NULL,
      ADD INDEX idx_payment_terms_due (status, due_date)`.execute(db);

  // amount/currency = what arrived; applied_amount = what it settles in the invoice currency.
  await sql`ALTER TABLE payments ADD COLUMN applied_amount DECIMAL(14,4) NOT NULL AFTER currency`.execute(db);

  await sql`ALTER TABLE pages ADD COLUMN seo_description JSON NULL AFTER body`.execute(db);
  await sql`
    CREATE TABLE posts (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(191) NOT NULL UNIQUE,
      title JSON NOT NULL,
      excerpt JSON NULL,
      body JSON NULL,
      cover_media_id BIGINT UNSIGNED NULL,
      status ENUM('draft','published') NOT NULL DEFAULT 'draft',
      published_at DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_posts_cover FOREIGN KEY (cover_media_id) REFERENCES media(id) ON DELETE SET NULL
    ) ${TABLE}`.execute(db);

  await sql`
    CREATE TABLE counters (
      name VARCHAR(64) PRIMARY KEY,
      value INT UNSIGNED NOT NULL
    ) ${TABLE}`.execute(db);

  await sql`
    CREATE TABLE emails (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      recipient VARCHAR(191) NOT NULL,
      reply_to VARCHAR(191) NULL,
      subject VARCHAR(255) NOT NULL,
      html MEDIUMTEXT NOT NULL,
      status ENUM('queued','sent','failed','skipped') NOT NULL DEFAULT 'queued',
      attempts INT NOT NULL DEFAULT 0,
      error VARCHAR(512) NULL,
      next_attempt_at DATETIME NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      sent_at DATETIME NULL,
      INDEX idx_emails_queue (status, next_attempt_at)
    ) ${TABLE}`.execute(db);
}

export async function down(): Promise<void> {
  throw new Error('002_v1 cannot be rolled back; restore a backup instead');
}
