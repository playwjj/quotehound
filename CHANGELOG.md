# Changelog

All notable changes to QuoteHound will be documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/);
versioning follows SemVer once releases start.

## [Unreleased]

## [0.1.0] - 2026-12-22

### Added
- Catalog: categories, attributes with filters, variants, search, image pipeline
  (WebP, responsive sizes), price visibility per product.
- Inquiry basket, guest inquiries, quotation workflow with revisions, expiry and
  acceptance by private link; English and Chinese PDFs.
- Proforma invoices with payment schedule and bank details, payment records with
  slips, due and overdue reminders; commercial invoices with customs data.
- Customer accounts with approval, tier price lists, quantity breaks, reorder.
- Pages, news, certificates, banners; zh/en storefront with hreflang, sitemap
  and structured data.
- Admin with first-run setup; email through Resend or SMTP with an outbox.
- One-way CatalogHound product sync.
- API and pricing tests; CI runs them.

### Changed
- The Docker image serves storefront, admin and API on one port (8080).
  `NUXT_PUBLIC_API_BASE` and `VITE_API_BASE` are gone; set `APP_URL` instead.

### Planning
- Project plan (`docs/plan.md`): single-enterprise B2B operations platform —
  catalog, guest inquiry, quotations with Incoterms and tax fields,
  proforma/commercial invoices, payment schedules and tracking.
- Architecture draft (`docs/architecture.md`): Node.js + TypeScript, NestJS,
  Kysely, Vue 3, MariaDB, single Docker image.
- Bilingual README, FAQ, contributing guide.
