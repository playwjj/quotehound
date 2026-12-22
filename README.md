# QuoteHound

Self-hosted B2B platform for a single enterprise: product catalog, inquiry basket,
quotations, proforma invoices and payment tracking — **no online checkout, built
for wholesale operations management**.

[中文说明](README.zh-CN.md) · [Plan / 策划案](docs/plan.md) · [Architecture](docs/architecture.md)

> Status: planning / pre-alpha. The plan and architecture docs are in place;
> implementation has not started yet.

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

## Features (planned)

### Storefront
- Product catalog: category tree, attribute filters, search, detail pages with
  spec tables, tier pricing or "request a quote" button
- Inquiry basket with MOQ validation, delivery terms and notes
- Content pages (company profile, certificates, factory photos, blog) for SEO
- Multi-language (zh/en first), URL-prefix locales, hreflang
- SEO: SSR, sitemap, Product/Organization schema, editable meta
- Mobile-first, image pipeline with automatic WebP and responsive sizes

### Customers
- Wholesale registration with merchant approval and customer tiers
- Tier pricing visible after login; retail price or quote button before
- "My inquiries": quote status, accept/decline, payment status

### Merchant admin
- Product management, or sync from [CatalogHound](https://github.com/playwjj/cataloghound)
- Price lists per customer tier, quantity tiers (price breaks) and % discounts
- Quotation workflow: line-by-line pricing, Incoterms (EXW/FOB/CIF/DDP),
  freight, currency, validity, tax fields (export zero-rated or domestic VAT,
  tax-inclusive/exclusive toggle)
- Proforma invoices with bank account details, payment schedules
  (deposit/balance), manual payment recording, overdue reminders
- Commercial invoices with HS codes and weights for customs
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

## Roadmap

See [docs/plan.md](docs/plan.md) for the full plan and milestones
(6-week path to v1: catalog → inquiry/quotation → customer tiers →
i18n/SEO → CatalogHound sync → Docker release).

## License

MIT © 2026 playwjj
