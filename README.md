<p align="center"><img src="docs/assets/logo.png" alt="QuoteHound logo" width="160"></p>

# QuoteHound

Self-hosted B2B platform for a single enterprise: product catalog, inquiry basket,
quotations, proforma invoices and payment tracking — **no online checkout, built
for wholesale operations management**.

[中文说明](README.zh-CN.md) · [Plan / 策划案](docs/plan.md) · [Architecture](docs/architecture.md)

> Status: everything under "Features" works. [CHANGELOG.md](CHANGELOG.md) says
> what is released and what is new on `main`.

## Screenshots

![Storefront](docs/assets/screenshots/en/storefront.png)

| ![Product page with quantity prices](docs/assets/screenshots/en/product.png)<br>Product page with quantity prices | ![The buyer's quotation: accept, propose changes or decline](docs/assets/screenshots/en/buyer-quote.png)<br>The buyer's quotation: accept, propose changes or decline |
|---|---|
| ![Pricing an inquiry in the admin](docs/assets/screenshots/en/admin-quote.png)<br>Pricing an inquiry in the admin | ![Proforma invoice with deposit and balance](docs/assets/screenshots/en/admin-invoice.png)<br>Proforma invoice with deposit and balance |
| ![All inquiries and quotations](docs/assets/screenshots/en/admin-quotes.png)<br>All inquiries and quotations | ![Dashboard](docs/assets/screenshots/en/admin-dashboard.png)<br>Dashboard |

The company, customers and figures shown are made up.

## Why

QuoteHound is **not a marketplace**. Platforms like Alibaba or Made-in-China are
multi-seller marketplaces that sell traffic and leads; the enterprise rents a
storefront and owns neither the customers nor the data.

QuoteHound is the opposite: a B2B platform an enterprise runs for itself, to manage
its own wholesale business end to end — its catalog, its customers and tiers, its
price lists, inquiries, quotations, invoices and payment status — on its own
server, with its own data. Think of it as a lightweight trade-operations system
with a public catalog front, not a shop in someone else's mall.

B2B sellers — factories, wholesalers, cross-border traders — don't need a shopping
cart. They need a fast product showcase site where buyers browse a catalog, collect
items into an inquiry basket, and request a quote. Pricing is tiered, negotiated,
and paid by bank transfer in stages (deposit + balance).

Today most of these sites are WordPress + page builder + form plugins: slow,
fragile, and with no real quotation workflow. QuoteHound is a single Docker image
that does the whole loop:

**Catalog → Inquiry → Quotation → Proforma Invoice → Deposit → Balance → Commercial Invoice**

## Features

### Storefront
- Product catalog: category tree, attribute and price filters, search, detail
  pages with spec tables, tier pricing or "request a quote" button
- Inquiry basket with MOQ validation, delivery terms and notes
- Sample requests; WhatsApp button (opens a chat, no API account needed)
- Live chat with [ChatHound](https://github.com/playwjj/chathound); agents see the
  customer's latest quotations with status and total, and the customer's history
  links to the conversations
- Content pages (company profile, certificates, factory photos, blog) for SEO
- Multi-language (zh/en first), URL-prefix locales, hreflang
- SEO: SSR, sitemap, Product/Organization schema, editable meta
- Mobile-first, image pipeline with automatic WebP and responsive sizes

### Customers
- Wholesale registration with email confirmation, merchant approval and customer tiers
- Tier pricing for approved customers; retail price or quote button before
- "My inquiries": quote status, accept, decline or counter-offer, payment status

### Merchant admin
- Product management, or one-way sync from [CatalogHound](https://github.com/playwjj/cataloghound)
- CSV import and export of products and price lists, checked and previewed first
- Price lists per customer tier, quantity tiers (price breaks) and % discounts
- Quotation workflow: line-by-line pricing, Incoterms (EXW/FOB/CIF/DDP),
  freight, currency, validity, tax fields (export zero-rated or domestic VAT,
  tax-inclusive/exclusive toggle)
- Proforma invoices with bank account details, payment schedules
  (deposit/balance), manual payment recording, overdue reminders
- Commercial invoices with HS codes and weights for customs
- Sample orders whose fee can be credited on the bulk order
- PDF catalog by category and price tier
- Counter-offers from the buyer, answered with a new version of the quotation
- See when and how often the buyer opened a quotation; copy one for a repeat order
- Order status for the buyer: production, shipping dates, carrier and tracking number
- CSV export of quotations, invoices, payments and customers; admin in Chinese and English
- Customer history: inquiries, quotations, payments, shipping, emails and staff notes
  in one timeline, for guests as well
- Follow-up list with reasons (not quoted, not opened, not answered, expiring, no
  feedback on a sample, overdue payment, your own dates) and one summary email a day
- Customer care: new, active, dormant and lost customers; a reminder when the next
  order is due, going by earlier ones; tags; emails to one customer at a time with
  the PDF catalog and an unsubscribe link (no mass mailing)
- Email inquiries from an IMAP mailbox or pasted text
- Dashboard: funnel from inquiry to full payment with the days each step takes,
  reasons for lost quotations, payments, customer ranking
- Roles (administrator, sales, finance) and an audit log; optional two-factor authentication;
  email alert when bank accounts change
- Optional AI with your own Anthropic key: read email inquiries, draft replies,
  suggest prices, translate products ([what is sent](docs/deployment.md))
- Lead management with source page / UTM tracking, email notifications

### Explicitly out of scope
- Online payment gateways (B2B pays by bank transfer; QuoteHound tracks status)
- Inventory deduction, shipping/logistics, credit approval (Net 30)
- Tax calculation and accounting/GL (tax is a field, not a computation)

## How it compares

| | Marketplace (Alibaba etc.) | WordPress + plugins | QuoteHound |
|---|---|---|---|
| Who owns customers & data | The platform | You | You |
| Quotation workflow | Platform messaging | Form plugins, manual | Built-in state machine |
| Tier / quantity pricing | Limited | Plugin-dependent | Built-in |
| PI / invoice / payment tracking | No | No | Built-in |
| Cost | Annual membership + ads | Hosting + plugin fees | Your server only |
| Page speed | Platform-controlled | Often slow | SSR, image pipeline |

## Tech stack

- **Node.js + TypeScript**, NestJS API, Kysely query builder
- **Vue 3** + Element Plus admin; SSR storefront
- **MariaDB** (MySQL-compatible)
- Single Docker image, pnpm monorepo
- Same stack as CatalogHound / ChatHound — the Hound family of self-hosted
  e-commerce tools

## Local development

Prerequisites: Node.js >= 20, pnpm 9 (`corepack enable`), Docker (for MariaDB)
or a local MariaDB/MySQL.

```bash
pnpm install
cp .env.example .env

# Start MariaDB only
docker compose up -d mariadb

# Create tables and seed demo products
pnpm db:migrate
pnpm db:seed

pnpm build:shared    # types and money rules used by all apps

# Run apps (separate terminals, or `pnpm dev` for all)
pnpm dev:api         # NestJS API      http://localhost:3001/healthz
pnpm dev:storefront  # Nuxt storefront http://localhost:3000
pnpm dev:admin       # Vue admin       http://localhost:5173
```

Open the admin first: it asks for the administrator account, site name and currency.

Build everything: `pnpm build`. Typecheck: `pnpm typecheck`. Tests: `pnpm test`
(needs a database account that may create databases; default
`mysql://root:change-me-too@127.0.0.1:3306`, override with `TEST_DATABASE_URL`).

Browser tests: `pnpm build && pnpm e2e`. They need Google Chrome and the same
database account; screenshots and logs go to `e2e/output/`.

## Deployment

Single Docker image (API + storefront SSR + admin static, small supervisor
script) plus MariaDB. Set `DB_PASSWORD`, `DB_ROOT_PASSWORD` and `APP_URL` in
`.env`, then:

```bash
docker compose up -d --build
```

Everything is on one port: storefront at `http://localhost:8080`, admin at
`/admin`. **Complete the setup page at `/admin` before exposing the site**: until
then, whoever opens it first creates the administrator. HTTPS, email, backups
and upgrades: [docs/deployment.md](docs/deployment.md).

Trade-off: one image is the simplest self-hosted story, at the cost of
scaling the three processes together. Split into per-app containers later if
a deployment outgrows it.

## Release

Releases are tag-driven, like the other Hound projects. Pushing a `v*` tag
builds and pushes the Docker image to
[passport888/quotehound](https://hub.docker.com/r/passport888/quotehound)
(version tag + `latest`) and creates a GitHub Release with that version's
section of `CHANGELOG.md`, which must exist. Images are built for amd64 and arm64.

```bash
git tag v1.1.0
git push origin v1.1.0
```

Required repository secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`.
CI (`.github/workflows/ci.yml`) runs install, typecheck, lint, builds, tests, a
migration/seed smoke test against MariaDB and the browser tests on every push/PR
to `main`.

## Roadmap

The original plan (v1, v1.x, v2) is implemented, except for the demo site. Added
since, in 0.4 to 1.0: email confirmation, two-factor authentication, CSV import
and export, backup scripts, counter-offers, quotation views, order status, an
English admin, customer history, a daily follow-up summary, a sales funnel, reminders of dormant
customers and repeat orders, and customer tags.

Not done, no date set:
- Public demo site
- Image storage on S3/R2 (images are stored on the local disk)

[docs/plan.md](docs/plan.md) (in Chinese) is kept as a record of the decisions;
[CHANGELOG.md](CHANGELOG.md) lists what each release contains.

## License

MIT © 2026 playwjj
