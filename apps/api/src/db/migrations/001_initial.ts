import { sql, type Kysely } from 'kysely';

// Initial schema. Money = DECIMAL(14,4). No payment gateway, no inventory
// deduction, no tax calculation: tax is a field, payment is tracked status.

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE categories (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(191) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      parent_id BIGINT UNSIGNED NULL,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE products (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(191) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL,
      description TEXT NULL,
      category_id BIGINT UNSIGNED NULL,
      sku VARCHAR(128) NULL,
      moq INT NOT NULL DEFAULT 1,
      unit VARCHAR(32) NOT NULL DEFAULT 'pcs',
      price_visibility ENUM('public','login','inquiry') NOT NULL DEFAULT 'inquiry',
      status ENUM('draft','published','hidden') NOT NULL DEFAULT 'draft',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_products_status (status),
      CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE customers (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(191) NOT NULL UNIQUE,
      company_name VARCHAR(255) NULL,
      country VARCHAR(64) NULL,
      tier VARCHAR(64) NOT NULL DEFAULT 'standard',
      approval_status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      tax_exempt TINYINT(1) NOT NULL DEFAULT 0,
      password_hash VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE price_lists (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(128) NOT NULL,
      tier VARCHAR(64) NOT NULL,
      currency CHAR(3) NOT NULL DEFAULT 'USD',
      tax_inclusive TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_price_lists_tier_currency (tier, currency)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE price_tiers (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      price_list_id BIGINT UNSIGNED NOT NULL,
      product_id BIGINT UNSIGNED NOT NULL,
      min_qty INT NOT NULL DEFAULT 1,
      unit_price DECIMAL(14,4) NULL,
      discount_pct DECIMAL(6,3) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_price_tiers_product (product_id),
      CONSTRAINT fk_price_tiers_list FOREIGN KEY (price_list_id) REFERENCES price_lists(id) ON DELETE CASCADE,
      CONSTRAINT fk_price_tiers_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE quote_requests (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      customer_id BIGINT UNSIGNED NULL,
      guest_email VARCHAR(191) NULL,
      guest_company VARCHAR(255) NULL,
      guest_country VARCHAR(64) NULL,
      access_token VARCHAR(64) NOT NULL UNIQUE,
      status ENUM('pending','quoted','accepted','declined','expired') NOT NULL DEFAULT 'pending',
      currency CHAR(3) NOT NULL DEFAULT 'USD',
      incoterm VARCHAR(8) NULL,
      tax_inclusive TINYINT(1) NOT NULL DEFAULT 0,
      freight_amount DECIMAL(14,4) NULL,
      discount_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
      tax_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
      total_amount DECIMAL(14,4) NULL,
      valid_until DATE NULL,
      note TEXT NULL,
      source_page VARCHAR(512) NULL,
      utm JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_quote_requests_status (status),
      CONSTRAINT fk_quote_requests_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE quote_lines (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      quote_request_id BIGINT UNSIGNED NOT NULL,
      product_id BIGINT UNSIGNED NULL,
      product_name VARCHAR(255) NOT NULL,
      sku VARCHAR(128) NULL,
      qty INT NOT NULL,
      inquiry_unit_price DECIMAL(14,4) NULL,
      quoted_unit_price DECIMAL(14,4) NULL,
      tax_rate DECIMAL(6,3) NOT NULL DEFAULT 0,
      line_discount_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_quote_lines_quote FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE,
      CONSTRAINT fk_quote_lines_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE invoices (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      quote_request_id BIGINT UNSIGNED NOT NULL,
      type ENUM('proforma','commercial') NOT NULL,
      number VARCHAR(64) NOT NULL UNIQUE,
      currency CHAR(3) NOT NULL DEFAULT 'USD',
      total_amount DECIMAL(14,4) NOT NULL,
      tax_amount DECIMAL(14,4) NOT NULL DEFAULT 0,
      snapshot JSON NOT NULL,
      issued_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_invoices_quote FOREIGN KEY (quote_request_id) REFERENCES quote_requests(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE payment_terms (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      invoice_id BIGINT UNSIGNED NOT NULL,
      label VARCHAR(128) NOT NULL,
      amount DECIMAL(14,4) NOT NULL,
      due_date DATE NULL,
      status ENUM('unpaid','partial','paid','overdue') NOT NULL DEFAULT 'unpaid',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_payment_terms_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE payments (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      payment_term_id BIGINT UNSIGNED NOT NULL,
      amount DECIMAL(14,4) NOT NULL,
      currency CHAR(3) NOT NULL DEFAULT 'USD',
      paid_at DATE NOT NULL,
      reference VARCHAR(191) NULL,
      attachment_media_id BIGINT UNSIGNED NULL,
      note TEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_payments_term FOREIGN KEY (payment_term_id) REFERENCES payment_terms(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE pages (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(191) NOT NULL UNIQUE,
      title JSON NOT NULL,
      body JSON NULL,
      status ENUM('draft','published') NOT NULL DEFAULT 'draft',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE media (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      path VARCHAR(512) NOT NULL,
      mime VARCHAR(128) NOT NULL,
      size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
      width INT NULL,
      height INT NULL,
      alt VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);

  await sql`
    CREATE TABLE settings (
      \`key\` VARCHAR(128) PRIMARY KEY,
      value JSON NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'payments', 'payment_terms', 'invoices', 'quote_lines', 'quote_requests',
    'price_tiers', 'price_lists', 'customers', 'products', 'categories',
    'pages', 'media', 'settings',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.id(table)}`.execute(db);
  }
}
