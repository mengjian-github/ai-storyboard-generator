# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-17 · Retain Creator and Studio in both billing periods as comparison only; no account, purchase or cloud request in the anonymous workspace. — why: The first-release PRD and frozen Pricing copy explicitly separate the offers from access. (from run_3ad9ef65-556-design)

## Open issues
_(none yet)_

## Lessons
- 2026-12-17 · The dev Worker ($SHIPSITE_DEV_WORKER) does not inherit the preview Worker's secrets: put PAYMENT_TEST_SECRET_KEY on it before testing checkout there, or /api/pay/status shows keysBound:false and checkout falls back to /p — why: B2's root cause was the empty backend/catalog.json product/price maps; after provisioning, the dev Worker still failed until its own test key was uploaded. Stripe products/prices for this project (prj_b34ea8c6-357) now exist in test and live mode and are recor (from run_ddbdd50a-905)
