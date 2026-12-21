// Backend-only integration tests: relay + direct webhook share one durable,
// idempotent fulfillment. Synthetic HMAC secrets and an in-memory SQLite D1
// stand-in; no network, no real Stripe, no credentials.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const project = "prj_b34ea8c6-357";
// The Worker's own request URL. The relay destination gate compares the
// signed body host against the configured production hostname *and* the
// request URL hostname, so the harness serves on the production hostname;
// a mismatched request host is exercised explicitly as its own case.
const host = "aistoryboardgenerator.net";
// Production is where the signature's destination gate wants to be: the
// configured production hostname and the request URL host agree there, and
// the price map is production's (the contract's live prices).
const NEXT_PUBLIC_SITE_URL = `https://${host}`;
const relaySecret = "relay-test-secret-0123456789abcdef0123456789abcdef";
const directSecret = "whsec_direct_test_secret_0123456789abcdef";
const nowSec = Math.floor(Date.now() / 1000);

const testsDir = dirname(fileURLToPath(import.meta.url));

const bundled = await build({
  stdin: {
    contents: "export {handleApi} from '../backend/api.mjs';export {createCheckoutSession} from '../backend/checkout.mjs';export {tierById,stripeIds} from '../backend/plans.mjs';export {default as CART} from '../backend/catalog.json';",
    resolveDir: testsDir, loader: "js",
  },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { handleApi, createCheckoutSession, tierById, stripeIds } = await import(
  "data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64")
);

function makeDb() {
  const sql = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) sql.exec(readFileSync("migrations/" + f, "utf8"));
  // D1 binds ?1..?N then trailing anonymous ? in order; expand to positional.
  const positional = (q, args) => {
    const nums = [...q.matchAll(/\?(\d+)/g)].map((m) => +m[1]);
    const N = nums.length ? Math.max(...nums) : 0;
    const vals = []; let ai = N;
    const plain = q.replace(/\?(\d+)|\?/g, (m, d) => { vals.push(d ? args[+d - 1] : args[ai++]); return "?"; });
    return { plain, vals };
  };
  const wrap = (q, args) => {
    const { plain, vals } = positional(q, args);
    const st = sql.prepare(plain);
    return {
      run: () => ({ success: true, meta: { changes: st.run(...vals).changes } }),
      first: async () => st.get(...vals) ?? null,
      all: async () => ({ results: st.all(...vals) }),
    };
  };
  return {
    prepare: (q) => ({ bind: (...a) => wrap(q, a) }),
    batch: async (stmts) => {
      sql.exec("BEGIN");
      try { const out = stmts.map((s) => s.run()); sql.exec("COMMIT"); return out; }
      catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
    _sql: sql,
  };
}

const count = (db, q) => db._sql.prepare(q).get().n;
const orderRow = (db, id) => db._sql.prepare("SELECT * FROM orders WHERE id=?").get(id);

async function fixture() {
  const db = makeDb();
  const env = {
    DB: db, SHIPSITE_PROJECT_ID: project, SHIPSITE_ENVIRONMENT: "production",
    PAYMENT_SECRET_KEY: "sk_live_fixture_0123456789abcdef", OWNER_RELAY_SECRET: relaySecret,
    PAYMENT_WEBHOOK_SECRET: directSecret,
    // The relay refuses a secret equal to either Stripe webhook secret; the
    // direct secret is wired here so the fixture's 503 case proves it.
    PAYMENT_LIVE_WEBHOOK_SECRET: directSecret,
    NEXT_PUBLIC_SITE_URL: "https://" + host,
    ANALYTICS_MODE: "session",
  };
  db._sql.prepare("INSERT INTO accounts (id,email,name,created_at,stripe_customer_id) VALUES ('acc1','buyer@example.com','Buyer',?,'cus_1')")
    .run(new Date().toISOString());
  const ids = stripeIds(env);
  const { orderId } = await createCheckoutSession(env, {
    account: { id: "acc1", email: "buyer@example.com", stripe_customer_id: "cus_1" },
    tier: tierById("creator"), priceId: ids.prices.creator, origin: "https://" + host,
    firstTime: true, introCoupon: ids.intro_coupon,
  }, { createSession: async () => ({ id: "cs_1", url: "https://checkout.stripe.test/pay/cs_1" }) });
  const metadata = {
    shipsite_project_id: project, shipsite_tier_id: "creator", shipsite_price_id: ids.prices.creator,
    order_id: orderId, account_id: "acc1",
  };
  const periodEnd = nowSec + 30 * 86400;
  const session = {
    id: "cs_1", object: "checkout.session", mode: "subscription", status: "complete",
    payment_status: "paid", livemode: true, amount_total: 100, currency: "usd",
    customer: "cus_1", customer_details: { email: "buyer@example.com" },
    subscription: "sub_1", payment_intent: "pi_1", invoice: "in_1", metadata,
  };
  const subscription = {
    id: "sub_1", object: "subscription", status: "active", customer: "cus_1",
    latest_invoice: "in_1", metadata,
    items: { data: [{ price: { id: ids.prices.creator, currency: "usd", unit_amount: 1200 }, current_period_end: periodEnd }] },
  };
  const charge = {
    id: "ch_1", object: "charge", amount: 100, currency: "usd", customer: "cus_1",
    payment_intent: "pi_1", refunded: false, amount_refunded: 0, refunds: { data: [] }, metadata: {},
  };
  globalThis.fetch = async (url) => {
    const p = new URL(url).pathname;
    if (p === "/v1/checkout/sessions/cs_1") return Response.json({ ...session, line_items: { data: [{ price: { id: metadata.shipsite_price_id, unit_amount: 100 } }] } });
    if (p === "/v1/subscriptions/sub_1") return Response.json(subscription);
    if (p === "/v1/charges/ch_1") return Response.json(charge);
    if (p === "/v1/payment_intents/pi_1") return Response.json({ id: "pi_1", latest_charge: "ch_1" });
    if (p === "/v1/invoices/in_1") return Response.json({ id: "in_1", payment_intent: "pi_1", subscription: "sub_1" });
    throw new Error("unexpected fetch " + p);
  };
  const sign = (secret, body, t = nowSec) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  // Signed relay bodies (signed with OWNER_RELAY_SECRET) carry the relay
  // destination: the exact configured project and the verified production
  // hostname of the request. Stripe events on this route carry neither — they
  // arrive on the relay as forwarding, so their destination is left to the
  // event's own metadata checks. A probe already carries both in its body; the
  // spread keeps a caller's explicit override (the wrong-host and
  // wrong-project cases below).
  // Signed relay bodies (signed with OWNER_RELAY_SECRET) carry the relay
  // destination: the exact configured project and the verified production
  // hostname of the request. Stripe events on this route carry neither — they
  // arrive on the relay as forwarding, so their destination is left to the
  // event's own metadata checks. A probe already carries both in its body; the
  // spread keeps a caller's explicit override (the wrong-host and
  // wrong-project cases below).
  const relayDestination = (body) => (typeof body.type === "string" && body.type.startsWith("shipsite.relay.")
    ? { project, host }
    : {});
  const post = (path, body, secret = relaySecret, t = nowSec, hostname = host, headers = {}) => {
    // Destination defaults first, then the caller's body: the wrong-host and
    // wrong-project cases must keep their explicit override.
    const payload = JSON.stringify({ ...relayDestination(body), ...body });
    return handleApi(new Request(`https://${hostname}${path}`, {
      method: "POST", headers: { "Stripe-Signature": sign(secret, payload, t), "Content-Type": "application/json", ...headers }, body: payload,
    }), env);
  };
  const ev = (id, type, object, created = nowSec) => ({ id, type, livemode: true, created, data: { object } });
  return { db, env, orderId, session, subscription, charge, metadata, periodEnd, post, ev, sign };
}

test("relay probe: signed exact probe is 204 with no writes; disabled/invalid/stale rejected before parse", async () => {
  const f = await fixture();
  const probe = { type: "shipsite.relay.probe", project, host };
  const payload = JSON.stringify(probe);
  const before = count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events");
  // a signed probe verified as the exact project on the production hostname
  // answers 204 and reports that verified host back in the header — never a
  // hostname taken from the (unverified) body. The request URL host must
  // equal that verified hostname, so the harness signs for it here.
  const ok = await f.post("/api/pay/relay", probe);
  assert.equal(ok.status, 204, `probe answered ${ok.status}: ${(await ok.text()).slice(0, 200)}`);
  assert.equal(ok.headers.get("X-Shipsite-Relay-Host"), host);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), before);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM orders WHERE status!='pending'"), 0);
  // disabled: missing, short, or equal to a Stripe webhook secret
  for (const secret of [undefined, "short", directSecret]) {
    const env = { ...f.env, OWNER_RELAY_SECRET: secret };
    const r = await handleApi(new Request(`https://${host}/api/pay/relay`, {
      method: "POST", headers: { "Stripe-Signature": f.sign(secret ?? relaySecret, payload), "Content-Type": "application/json" }, body: payload,
    }), env);
    assert.equal(r.status, 503);
  }
  assert.equal((await f.post("/api/pay/relay", probe, "wrong-secret-wrong-secret-wrong-secret-123")).status, 400);
  assert.equal((await f.post("/api/pay/relay", probe, relaySecret, nowSec - 400)).status, 400);
  // unknown extra fields in an otherwise valid signed probe are not a
  // destination mismatch: the signature and freshness checks are what gate
  // them, so the probe still answers 204 with no writes.
  assert.equal((await f.post("/api/pay/relay", { ...probe, extra: 1 })).status, 204);
  // Destination mismatches (wrong body host, wrong body project, request
  // host that is not the verified production hostname) are authenticated but
  // forbidden: 403 {error:"wrong_destination"}, with no writes at all.
  const orderCount = f.db._sql.prepare("SELECT COUNT(*) n FROM orders").get().n;
  const mismatch = [
    { ...probe, host: "evil.example" },
    { ...probe, project: "prj_other" },
    { ...probe, host: "evil.example", project: "prj_other" },
    { ...probe, host: "preview.example" },
    { ...probe, project: "prj_b34ea8c6-357", host: "evil.example" },
  ];
  for (const body of mismatch) {
    const res = await f.post("/api/pay/relay", body, relaySecret, nowSec, "preview.example");
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: "wrong_destination" });
  }
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), before);
  assert.equal(f.db._sql.prepare("SELECT COUNT(*) n FROM orders").get().n, orderCount);
  // a probe is never accepted on the direct Stripe route, nor with the Stripe secret on relay
  assert.equal((await f.post("/api/pay/webhook", probe, directSecret)).status, 400);
  assert.equal((await f.post("/api/pay/relay", probe, directSecret)).status, 503);
  // invalid JSON with a valid signature is rejected after verification, never parsed blindly
  const bad = new Request(`https://${host}/api/pay/relay`, {
    method: "POST", headers: { "Stripe-Signature": f.sign(relaySecret, "{oops"), "Content-Type": "application/json" }, body: "{oops",
  });
  assert.equal((await handleApi(bad, f.env)).status, 400);
});

test("checkout fulfills once across relay and direct; replay and cross-path business dedupe", async () => {
  const f = await fixture();
  const r1 = await f.post("/api/pay/relay", f.ev("evt_1", "checkout.session.completed", f.session));
  assert.equal(r1.status, 200, `relay checkout answered ${r1.status}: ${(await r1.clone().text()).slice(0, 200)}`);
  assert.deepEqual(await r1.json(), { ok: true, received: true, duplicate: false });
  let o = orderRow(f.db, f.orderId);
  assert.equal(o.status, "paid");
  assert.equal(o.subscription_id, "sub_1");
  assert.ok(o.period_end);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'"), 1);
  // exact replay
  const r2 = await f.post("/api/pay/relay", f.ev("evt_1", "checkout.session.completed", f.session));
  assert.deepEqual(await r2.json(), { ok: true, received: true, duplicate: true });
  // same business effect, new event id, other path: no second purchase
  const r3 = await f.post("/api/pay/webhook", f.ev("evt_2", "checkout.session.completed", f.session), directSecret);
  assert.equal(r3.status, 200);
  assert.deepEqual(await r3.json(), { ok: true, duplicate: false });
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'"), 1);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), 2);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM payment_effects WHERE id LIKE 'order:%:activation'"), 1);
  assert.equal(orderRow(f.db, f.orderId).status, "paid");
});

test("ownership checks reject wrong project, mode, order, buyer, amount, price, customer before any write", async () => {
  const f = await fixture();
  const bad = [
    { ...f.session, metadata: { ...f.metadata, shipsite_project_id: "prj_other" } },
    { ...f.session, livemode: false },
    { ...f.session, metadata: { ...f.metadata, order_id: "ord_missing" } },
    { ...f.session, customer_details: { email: "thief@example.com" } },
    { ...f.session, amount_total: 999 },
    { ...f.session, metadata: { ...f.metadata, shipsite_price_id: "price_other" } },
    { ...f.session, customer: "cus_other" },
    { ...f.session, mode: "payment" },
  ];
  for (const [i, object] of bad.entries()) {
    const ev = { ...f.ev(`evt_bad_${i}`, "checkout.session.completed", object), livemode: object.livemode };
    const r = await f.post("/api/pay/relay", ev);
    assert.ok(r.status >= 400 && r.status < 500, `case ${i} status ${r.status}`);
  }
  assert.equal(orderRow(f.db, f.orderId).status, "pending");
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), 0);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'"), 0);
  // event livemode mismatch is rejected even when the object looks live
  const r = await f.post("/api/pay/relay", { ...f.ev("evt_mode", "checkout.session.completed", f.session), livemode: false });
  assert.equal(r.status, 400);
});

test("subscription.created before and after checkout; stale snapshots never overwrite; delete cancels", async () => {
  const f = await fixture();
  const early = { ...f.subscription, status: "incomplete", items: { data: [{ ...f.subscription.items.data[0], current_period_end: f.periodEnd - 86400 }] } };
  const r1 = await f.post("/api/pay/relay", f.ev("evt_sub_early", "customer.subscription.created", early, nowSec - 10));
  assert.equal(r1.status, 200);
  let o = orderRow(f.db, f.orderId);
  assert.equal(o.subscription_id, "sub_1");
  assert.notEqual(o.status, "paid"); // an incomplete subscription is not a purchase
  const r2 = await f.post("/api/pay/webhook", f.ev("evt_co", "checkout.session.completed", f.session, nowSec), directSecret);
  assert.equal(r2.status, 200);
  assert.equal(orderRow(f.db, f.orderId).status, "paid");
  // subscription.created arriving after checkout keeps paid and extends the period
  const r3 = await f.post("/api/pay/relay", f.ev("evt_sub_late", "customer.subscription.created", f.subscription, nowSec + 10));
  assert.equal(r3.status, 200);
  o = orderRow(f.db, f.orderId);
  assert.equal(o.status, "paid");
  const lateEnd = o.period_end;
  // stale update (older provider snapshot) must not roll the period back
  const stale = { ...f.subscription, items: { data: [{ ...f.subscription.items.data[0], current_period_end: f.periodEnd - 90 * 86400 }] } };
  await f.post("/api/pay/relay", f.ev("evt_sub_stale", "customer.subscription.updated", stale, nowSec - 100));
  assert.equal(orderRow(f.db, f.orderId).period_end, lateEnd);
  // renewal update extends
  const renewed = { ...f.subscription, items: { data: [{ ...f.subscription.items.data[0], current_period_end: f.periodEnd + 30 * 86400 }] } };
  await f.post("/api/pay/relay", f.ev("evt_sub_renew", "customer.subscription.updated", renewed, nowSec + 20));
  assert.ok(orderRow(f.db, f.orderId).period_end > lateEnd);
  // delete cancels
  await f.post("/api/pay/relay", f.ev("evt_sub_del", "customer.subscription.deleted", { ...f.subscription, status: "canceled" }, nowSec + 30));
  assert.equal(orderRow(f.db, f.orderId).status, "canceled");
});

test("invoice renewal records revenue once per invoice across both event names; first invoice ignored", async () => {
  const f = await fixture();
  await f.post("/api/pay/relay", f.ev("evt_co", "checkout.session.completed", f.session));
  const purchases = () => count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'");
  assert.equal(purchases(), 1);
  const invoice = {
    id: "in_2", object: "invoice", subscription: "sub_1", billing_reason: "subscription_cycle",
    customer: "cus_1", currency: "usd", amount_paid: 1200,
    lines: { data: [{ period: { end: f.periodEnd + 30 * 86400 }, pricing: { price_details: { price: f.metadata.shipsite_price_id } } }] },
  };
  const r = await f.post("/api/pay/relay", f.ev("evt_inv", "invoice.paid", invoice, nowSec + 40));
  assert.equal(r.status, 200);
  assert.equal(purchases(), 2);
  const o = orderRow(f.db, f.orderId);
  assert.equal(o.status, "paid");
  assert.equal(o.invoice_id, "in_2");
  const revenue = f.db._sql.prepare("SELECT props FROM shipsite_events WHERE name='purchase' ORDER BY occurred_at DESC,rowid DESC LIMIT 1").get();
  assert.equal(JSON.parse(revenue.props).amount_usd, 12);
  // the twin event for the same invoice adds no second purchase
  await f.post("/api/pay/webhook", f.ev("evt_inv2", "invoice.payment_succeeded", invoice, nowSec + 41), directSecret);
  assert.equal(purchases(), 2);
  // the creation invoice is checkout's purchase, never renewal revenue
  const first = await f.post("/api/pay/relay", f.ev("evt_inv0", "invoice.paid", { ...invoice, id: "in_1", billing_reason: "subscription_create" }, nowSec + 42));
  assert.deepEqual(await first.json(), { ok: true, duplicate: false });
  assert.equal(purchases(), 2);
  // underpaid renewal is rejected
  const under = await f.post("/api/pay/relay", f.ev("evt_inv3", "invoice.paid", { ...invoice, id: "in_3", amount_paid: 1 }, nowSec + 43));
  assert.equal(under.status, 400);
});

test("full refund marks refunded and records once; refund.updated replay adds nothing", async () => {
  const f = await fixture();
  await f.post("/api/pay/relay", f.ev("evt_co", "checkout.session.completed", f.session));
  const refunded = { ...f.charge, refunded: true, amount_refunded: 100, refunds: { data: [{ id: "re_1", amount: 100, status: "succeeded" }] } };
  const r = await f.post("/api/pay/relay", f.ev("evt_ref", "charge.refunded", refunded, nowSec + 50));
  assert.equal(r.status, 200);
  assert.equal(orderRow(f.db, f.orderId).status, "refunded");
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='refund'"), 1);
  await f.post("/api/pay/webhook", f.ev("evt_ref2", "refund.updated", { id: "re_1", charge: "ch_1", amount: 100, status: "succeeded" }, nowSec + 51), directSecret);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='refund'"), 1);
  // a charge that matches neither the order's intent nor its invoice is rejected
  const foreign = { ...f.charge, id: "ch_x", payment_intent: "pi_other", customer: "cus_1" };
  const bad = await f.post("/api/pay/relay", f.ev("evt_ref3", "charge.refunded", { ...foreign, refunded: true, amount_refunded: 100 }, nowSec + 52));
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: "order_not_found" });

  // Explicit metadata, provider mode, original charge value and buyer must all
  // agree with the stored order; none of these conflicts may write a refund.
  const processed = count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events");
  const conflicts = [
    { object: { ...refunded, metadata: { shipsite_project_id: "prj_other" } }, error: "wrong_project" },
    { object: { ...refunded, metadata: { shipsite_project_id: project, shipsite_tier_id: "studio" } }, error: "tier_mismatch" },
    { object: { ...refunded, amount: 999 }, error: "amount_mismatch" },
    { object: { ...refunded, currency: "eur" }, error: "currency_mismatch" },
    { object: refunded, livemode: false, error: "wrong_mode" },
    { object: { ...refunded, customer: "cus_other" }, error: "buyer_mismatch" },
  ];
  for (const [index, conflict] of conflicts.entries()) {
    const event = f.ev(`evt_ref_conflict_${index}`, "charge.refunded", conflict.object, nowSec + 53 + index);
    if (conflict.livemode !== undefined) event.livemode = conflict.livemode;
    const response = await f.post("/api/pay/relay", event);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: conflict.error });
  }
  assert.equal(orderRow(f.db, f.orderId).status, "refunded");
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='refund'"), 1);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), processed);
});

test("failed durable write rolls back wholly and a retry succeeds", async () => {
  const f = await fixture();
  const realBatch = f.db.batch;
  f.db.batch = async () => { throw new Error("simulated disk failure"); };
  const r = await f.post("/api/pay/relay", f.ev("evt_fail", "checkout.session.completed", f.session));
  assert.equal(r.status, 500, `relay checkout answered ${r.status}: ${(await r.clone().text()).slice(0, 200)}`);
  assert.equal(orderRow(f.db, f.orderId).status, "pending");
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM processed_webhook_events"), 0);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM payment_effects"), 0);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'"), 0);
  f.db.batch = realBatch;
  const retry = await f.post("/api/pay/relay", f.ev("evt_fail", "checkout.session.completed", f.session));
  assert.equal(retry.status, 200);
  assert.equal(orderRow(f.db, f.orderId).status, "paid");
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='purchase'"), 1);
  // a mid-batch statement failure also rolls back every earlier statement
  const f2 = await fixture();
  const realPrepare = f2.db.prepare;
  f2.db.prepare = (q) => q.includes("INSERT INTO shipsite_events")
    ? { bind: () => ({ run: () => { throw new Error("simulated analytics failure"); } }) }
    : realPrepare(q);
  const r2 = await f2.post("/api/pay/webhook", f2.ev("evt_fail2", "checkout.session.completed", f2.session), directSecret);
  assert.equal(r2.status, 500);
  assert.equal(orderRow(f2.db, f2.orderId).status, "pending");
  assert.equal(count(f2.db, "SELECT COUNT(*) n FROM processed_webhook_events"), 0);
  assert.equal(count(f2.db, "SELECT COUNT(*) n FROM payment_effects"), 0);
});

test("visits step: consented page_view is recorded once per request; DNT never records", async () => {
  const f = await fixture();
  const send = (headers = {}) => handleApi(new Request(`https://${host}/api/_site/events`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ name: "page_view", path: "/", sid: "0123456789abcdef", props: { page: "/" } }),
  }), f.env);
  const r = await send();
  assert.equal(r.status, 200);
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='page_view'"), 1);
  await send({ DNT: "1" });
  assert.equal(count(f.db, "SELECT COUNT(*) n FROM shipsite_events WHERE name='page_view'"), 1);
});
