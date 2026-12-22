# Contributing

v1 is feature-complete. Please open an issue to discuss scope before starting on
something that is not in `docs/plan.md`. `pnpm typecheck`, `pnpm lint` and
`pnpm test` must pass.

## Ground rules

- **Scope boundary**: no online payment gateways, no inventory deduction,
  no logistics, no tax calculation, no accounting/GL. QuoteHound tracks
  documents and payment status; money moves by bank transfer outside the system.
- **Guest-first inquiry**: never put a registration wall in front of an inquiry.
- **Money is decimal**, never float. Quote, PI and commercial invoice amounts
  must match; documents lock a snapshot at generation time.
- **Stack consistency**: Node.js + TypeScript, NestJS, Kysely, Vue 3, MariaDB —
  same as the rest of the Hound family.

## Docs

Chinese docs are canonical (`docs/`), README is bilingual.
When behavior and docs disagree, fix one of them in the same PR.
