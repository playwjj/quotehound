# Changelog

All notable changes to QuoteHound will be documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/);
versioning follows SemVer once releases start.

## [Unreleased]

## [1.1.0] - 2026-12-24

### Added
- ChatHound agents see the latest quotations of a customer with a verified address:
  number, status, total and validity, read-only. Totals that were not sent yet are
  not shown to them. Needs ChatHound 2.3 and `CHATHOUND_TOKEN` on this side.
- The history of a customer shows support conversations in ChatHound as an entry with
  a link. What was said stays in ChatHound.

### Changed
- The database cannot be moved back to 1.0; make a backup before updating.

## [1.0.0] - 2026-12-24

### Added
- Customers are new, active, dormant (90 days without an inquiry or order) or lost
  (180 days); both numbers can be changed. Customers who order at long intervals are
  given 1.5 times their usual interval first.
- The next order of a customer is estimated from at least three earlier ones. The
  list "To contact" and the daily summary email name customers who are due, and
  former customers who went quiet, until somebody contacts them.
- Tags for customers. The customer list filters by tag and activity and can be
  exported as CSV.
- Emails to a single customer without a quotation, starting from a draft in their
  language, with the PDF catalog if wanted. They carry an unsubscribe link; mails
  about quotations, orders and invoices are not affected by it.

### Changed
- The customer list shows registered customers and guests together.
- API: `/api/admin/customers/guests` is replaced by
  `/api/admin/customers/all?kind=guests`.
- The database cannot be moved back to 0.9; make a backup before updating.

## [0.9.0] - 2026-12-24

### Added
- Dashboard: funnel from inquiry to quotation, order, deposit and full payment,
  with the share that gets to each step and the average days it takes. The page of
  a customer shows the same for that customer.
- Reasons for lost quotations: price, lead time, another supplier, no reply, other.
  Customers may choose one when they decline, staff can set it for declined and
  expired quotations. The dashboard shows how often each occurs; the CSV export has
  a column for it.
- The customer ranking lists all customers and sorts by value won, inquiries, win
  rate or payment speed.

### Changed
- In the ranking, inquiries of a registered customer count for the account, even if
  they name another email address.
- API: `customers` moved from `/api/admin/dashboard` to
  `/api/admin/dashboard/customers`.
- The database cannot be moved back to 0.8; make a backup before updating.

## [0.8.0] - 2026-12-24

### Added
- More reasons to follow up: the customer has not opened the quotation, the
  quotation is about to expire, no feedback after a sample arrived. The days are
  set under Settings > Prices & reminders.
- The follow-up list names the reason for each quotation.
- Optionally, customers get an email before their quotation expires, once per
  version. Off by default.

### Changed
- Staff get at most one follow-up email a day, at an hour you choose (9:00 by
  default), and only when there is something new. It includes payments due soon and
  overdue, which used to be one email each. Payment reminders to customers are
  unchanged.
- The database cannot be moved back to 0.7; make a backup before updating.

## [0.7.0] - 2026-12-24

### Added
- Customer history: a page per customer with inquiries, quotations, invoices,
  payments, shipping, emails and staff notes in one timeline. Guests have one, too;
  they are listed under Customers > Guest.
- Notes about a customer, with the name of the author. Authors can delete their own,
  administrators any; the audit log keeps the text.
- The list of quotations shows when the customer last opened one.

### Changed
- Inquiries sent without signing in are added to the account when its email address
  is verified. The update does the same for addresses that are already verified.
  The database cannot be moved back to 0.6; make a backup before updating.
- A click on a customer opens the new page; reviewing and editing moved there.

### Security
- An inquiry imported from email is no longer added to an account that merely
  registered with the same address: the address must be verified or the customer
  approved.

## [0.6.3] - 2026-12-23

### Fixed
- English admin: "Record payment" and "Delete" are no longer cut off in the
  tables of invoices and quotations.
- Admin layout: the links at the bottom of the sidebar no longer wrap unevenly,
  and form fields stay in line when a label takes two lines.

## [0.6.2] - 2026-12-23

### Added
- The QuoteHound logo in the sidebar, on the sign-in page and as the browser icon
  of the admin. The storefront keeps showing your own logo.

## [0.6.1] - 2026-12-22

### Fixed
- The order status email links the tracking number to the tracking page.
- English admin: actions in the audit log read as sentences ("Created product"),
  the bank account number is no longer labelled "Account", and rejected customers
  are "Rejected" instead of "Declined".
- Confirmation dialogs name the action on the button ("Delete", "Void") instead
  of "OK".

### Changed
- English admin: one word per thing throughout (customer, edit, storefront,
  two-factor authentication, verified, version, staff account), dates in US
  style, and about 60 clearer labels. Error texts of the API follow; clients that
  compare them literally need to adjust ("Quote not found" is now "Quotation not
  found").

## [0.6.0] - 2026-12-22

### Added
- Order status for accepted quotations: in production, shipped, completed, with
  shipping and arrival dates, carrier and tracking number, entered by staff. The
  buyer sees it on the quotation page and, if you choose, gets an email. Orders
  past their planned shipping date are listed under "follow up".
- "Keep the price" answers a counter-offer without a new version: the buyer gets
  an email with your message and can still accept.
- CSV export of quotations, invoices and payments for a date range.
- The admin is available in English. It follows the language of the browser;
  switch under your name or on the sign-in page.

### Changed
- On phones the lines of a quotation are shown as cards, without scrolling
  sideways.
- Browsers that are not set to Chinese now open the admin in English.

## [0.5.0] - 2026-12-22

### Added
- Buyers can answer a quotation with a counter-offer: other prices or
  quantities, a message, or both. The quotation stays as it is until staff send
  a new version; one click fills that version with the buyer's figures. Open
  counter-offers are listed under "follow up".
- The admin shows how often and when the buyer opened the current version of a
  quotation. Reloads within 30 minutes, signed-in staff and most mail scanners do
  not count. Visits before this release were not recorded.
- Copy an earlier quotation into a new draft for repeat orders.

### Changed
- Error messages in the admin are in Chinese.

### Security
- The keys for two-step sign-in are encrypted in the database, with
  `SECRET_KEY` or else a random key in `secret.key` in the data folder.
  Existing ones are converted during the upgrade. Restore the database and the
  data folder together, or those accounts have to be reset.

## [0.4.0] - 2026-12-22

### Added
- New customers get a link to confirm their email address. The customer list
  marks unconfirmed addresses; staff can confirm one by hand.
- Two-step sign-in for staff with an authenticator app (My account). An
  administrator can switch it off for a colleague who lost their phone;
  `reset-password` on the server also switches it off.
- All administrators get an email when the bank accounts change.
- CSV import and export of products (with variants, categories, attributes) and
  of price lists. The file is checked first; one bad line and nothing is written.
- `scripts/backup.sh` for nightly backups and `scripts/check-backup.sh` to prove
  that a backup can be restored.
- Optional retention periods for sent emails, handled email inquiries and the
  audit log (Settings, Site). By default everything is kept.
- Browser tests in the repository (`pnpm e2e`), also run in CI.

### Changed
- ChatHound identity verification now needs an approved account **and** a
  confirmed address. Customers approved before this release count as unconfirmed
  until they use the link in their account or staff confirm the address.
- The first products of a list load their images right away.

## [0.3.0] - 2026-12-22

### Added
- ChatHound live chat on the storefront (Settings, Live chat). Agents see the
  numbers and status of the customer's inquiries; approved customers can be
  verified with `CHATHOUND_IDENTITY_SECRET`. Signing out clears the chat from
  the browser.

## [0.2.0] - 2026-12-22

### Added
- Sample orders: sample price per product, sample requests on the storefront,
  and a one-time credit of the sample fee on the bulk order.
- WhatsApp buttons on product and quotation pages, and a prepared WhatsApp
  message to the buyer in the admin.
- PDF catalog with cover, by category and price tier.
- Follow-ups: reminders for unanswered inquiries and quotations, and a next
  follow-up date per quotation.
- Dashboard: inquiries, quotation and win rates, payments per currency, top
  customers.
- Staff roles (administrator, sales, finance) and an audit log; quotation
  history shows who changed which value.
- Email inquiries: read a mailbox over IMAP (`IMAP_URL`) or paste an email.
- Optional AI help with your own Anthropic key (`ANTHROPIC_API_KEY`): reads
  email inquiries, drafts replies, suggests prices, translates products.
- Price history per quotation line; emails to the buyer from the quotation.
- Docker images for ARM (`linux/arm64`).

### Changed
- "Visible after login" prices now need an approved account. Turn this off in
  Settings, Prices and reminders, to show them to every signed-in customer.
- Existing admin accounts become administrators.
- GitHub releases carry the text of this file.

### Fixed
- The inquiry API also accepts `contactName` and `companyName`; before, it
  ignored them without an error.
- Saving a quotation keeps a line's SKU, option and note when they are not sent.
- Deposits get a due date by default; the form says that a payment without one
  gets no reminders.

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
