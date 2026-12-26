# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-26 · Show the MeasurementChoice consent control in the SiteFooter on every page, including the homepage "/", with no path-based exclusion. — owner's words: "In components/site/SiteChrome.tsx, render <MeasurementChoice/> in SiteFooter on ALL pages including the homepage ”/”: remove the {path !== ”/” && ...} condition so it is just {<MeasurementChoice/>} (or <MeasurementChoice/> directly)." — examples, not rules: remove the {path !== "/" && ...} condition; Do not change runtimePrivacy or any other file — why: The analytics=session privacy mode requires an opt-in control on the entry page and the homepage currently suppresses it. (from owner)
- 2026-12-21 · 修复直连收款接口误收网关探测，保留正常交易回执：direct webhook 对探测返回 400 不写入，正常交易与回执照旧。 — owner's words: "修复直连收款接口误收网关探测，保留正常交易回执。" — examples, not rules: direct /api/pay/webhook accepts a shipsite.relay.probe signed by direct secret w — why: 直连端点误将探测当作真实事件返回 204，测试 relay.test.mjs 第 200 行失败。 (from owner)
- 2026-12-20 · The signed POST /api/pay/relay handler on backend/api.mjs validates signed callback destinations (project and host) for shipsite.relay.probe only, preserving the existing signature and freshness checks, Stripe event hand — owner's words: "Fix the signed POST /api/pay/relay handler in backend/api.mjs on aistoryboardgenerator.net only for shipsite.relay.probe. Keep the existing signature and freshness checks using OWNER_RELAY_SECRET. ... Preserve all actual Stripe event handling, the direct /api/pay/webhook, secrets, bindings, catalog, checkout, sales state, UI and existing routes. No Stripe changes or transactions. ... Validate sign" — examples, not rules: shipsite.relay.probe; the direct /api/pay/webhook — why: The operator scoped the fix to this one host and explicitly protected all actual payment and entitlement paths from change. (from owner)
- 2026-12-17 · 为待验收预览改善定价卡片在平板及桌面端的排布、权益和按钮对齐，并收紧联系页介绍与表单之间的留白，合理控制表单宽度和字段间距；保留现有工具、登录、支付、定价、内容、数据和其他功能。 — owner's words: "请将已准备的样式改动生成待验收预览。分镜站仅改善定价卡片在平板及桌面端的排布、权益和按钮对齐，收紧联系页介绍与表单之间的留白，合理控制表单宽度和字段间距。保留工具、登录、支付、定价、内容、数据和其他功能。预览等待验收。" — examples, not rules: 平板及桌面端定价卡片; 联系页介绍与表单; 预览等待验收 — why: 这是一项针对该站当前样式改动的预览请求，并明确要求保留其他功能。 (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-17 · Retain Creator and Studio in both billing periods as comparison only; no account, purchase or cloud request in the anonymous workspace. — why: The first-release PRD and frozen Pricing copy explicitly separate the offers from access. (from run_3ad9ef65-556-design)

## Open issues
- 2026-12-17 · QA keeps finding: commerce:site-payment-redirect: the buyer stayed on the pricing page instead of reaching Stripe's hosted checkout (HTTP 200) — Trace the selected buy control, its sign-in return and the response that ke — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_314b5e36-126-infra-qa)

## Lessons
- 2026-12-21 · Live payments for this site run through the owner's shared Stripe relay only: the single live endpoint is the owner-payments relay, the site receives signed callbacks on /api/pay/relay verified with OWNER_RELAY_SECRET, a — why: Checked 2026-12-21: live status keysBound=true mode=live, the four live products/prices and the $11 first-month coupon exist, so nothing was created; PAYMENT_PROVIDER is absent on production but the handler never reads it, so it is not needed. (from run_fc946e82-e8c)
- 2026-12-17 · Checkout 500 had three stacked causes: migration 0004's order columns were unapplied on remote D1, api.mjs passed the stale null stripe_customer_id instead of the resolved customerId, and Stripe 400s on consent_collectio — why: B1 blocked QA; after applying migrations to preview+production and both code fixes, all four paid plans returned 303 to checkout.stripe.com with hosted pages 200 and linked pending orders on the dev Worker (test rows cleaned up). (from run_db054b02-b77)
- 2026-12-17 · The dev Worker ($SHIPSITE_DEV_WORKER) does not inherit the preview Worker's secrets: put PAYMENT_TEST_SECRET_KEY on it before testing checkout there, or /api/pay/status shows keysBound:false and checkout falls back to /p — why: B2's root cause was the empty backend/catalog.json product/price maps; after provisioning, the dev Worker still failed until its own test key was uploaded. Stripe products/prices for this project (prj_b34ea8c6-357) now exist in test and live mode and are recor (from run_ddbdd50a-905)
