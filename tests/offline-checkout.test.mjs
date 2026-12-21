// Offline checkout harness per .shipsite/plan/offline-checkout.json: the
// approved pricing contract's catalog, a mock provider that captures the
// session request without any network, and rejection cases. Nothing here
// calls the hosted provider; no hosted checkout is claimed to have passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const testsDir = dirname(fileURLToPath(import.meta.url));

const bundled = await build({
  stdin: {
    contents:
      "export {createCheckoutSession} from '../backend/checkout.mjs';export {tierById,stripeIds} from '../backend/plans.mjs';export {default as cat} from '../backend/catalog.json';",
    resolveDir: testsDir,
    loader: "js",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { createCheckoutSession, tierById, stripeIds, cat } = await import(
  "data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64")
);

// In-memory SQLite with the site's migrations — a local D1 stand-in. Every
// statement executed is recorded so tests can prove zero order/entitlement
// writes on rejections.
function makeDb(statements) {
  const sql = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) sql.exec(readFileSync("migrations/" + f, "utf8"));
  const positional = (q, args) => {
    const nums = [...q.matchAll(/\?(\d+)/g)].map((m) => +m[1]);
    const N = nums.length ? Math.max(...nums) : 0;
    const vals = [];
    let ai = N;
    const plain = q.replace(/\?(\d+)|\?/g, (m, d) => { vals.push(d ? args[+d - 1] : args[ai++]); return "?"; });
    return { plain, vals };
  };
  const wrap = (q, args) => {
    const { plain, vals } = positional(q, args);
    statements.push(plain);
    const st = sql.prepare(plain);
    return {
      run: () => ({ success: true, meta: { changes: st.run(...vals).changes } }),
      first: async () => st.get(...vals) ?? null,
      all: async () => ({ results: st.all(...vals) }),
    };
  };
  return {
    prepare: (q) => ({ bind: (...a) => wrap(q, a) }),
    _sql: sql,
  };
}

const makeEnv = () => {
  const statements = [];
  return {
    env: {
      DB: makeDb(statements),
      SHIPSITE_PROJECT_ID: "prj_b34ea8c6-357",
      SHIPSITE_ENVIRONMENT: "preview",
      PAYMENT_TEST_SECRET_KEY: "sk_test_offline_harness_0123456789abcdef",
    },
    statements,
  };
};

const account = { id: "acc_offline", email: "buyer@example.com", stripe_customer_id: "cus_offline" };
const origin = "https://aistoryboardgenerator.net";

// Mock provider: captures the exact request, never touches the network.
function capture() {
  const calls = [];
  return {
    calls,
    createSession: async (params) => {
      calls.push(params);
      return { id: "cs_offline_" + calls.length, url: `https://checkout.stripe.test/pay/cs_offline_${calls.length}` };
    },
  };
}

const realFetch = globalThis.fetch;

test("exact mapping: each paid tier charges its catalog price for its period", async () => {
  const want = {
    creator: { period: "month", usd: 12, previewPrice: "price_1UnZeWGILeKe9Uoa36nJNWyF", price: "price_1UnZeaGILeKe9UoaQjTKXUsg" },
    "creator-annual": { period: "year", usd: 120, previewPrice: "price_1UnZeXGILeKe9UoarpiO8A87", price: "price_1UnZebGILeKe9UoapbFCkcNF" },
    studio: { period: "month", usd: 29, previewPrice: "price_1UnZeYGILeKe9UoaDYBfIvdr", price: "price_1UnZecGILeKe9UoazFGj5e55" },
    "studio-annual": { period: "year", usd: 290, previewPrice: "price_1UnZeZGILeKe9Uoa6flAEgY4", price: "price_1UnZecGILeKe9UoaRVKBO12j" },
  };
  for (const [tierId, w] of Object.entries(want)) {
    const { env } = makeEnv();
    const ids = stripeIds(env); // environment's price map (preview in this harness)
    const tier = tierById(tierId);
    const mock = capture();
    const { orderId, session } = await createCheckoutSession(
      env,
      { account, tier, priceId: ids.prices[tierId], origin, firstTime: false, introCoupon: ids.intro_coupon },
      { createSession: mock.createSession }
    );
    assert.equal(mock.calls.length, 1, `${tierId}: exactly one provider request`);
    const p = mock.calls[0];
    // Exact mapping: the environment's catalog price for that tier and
    // period (this harness runs preview), no discount, amount recorded on
    // the order equals the tier's price.
    const expectedPrice = env.SHIPSITE_ENVIRONMENT === "production" ? w.price : w.previewPrice;
    assert.equal(p.line_items[0].price, expectedPrice, `${tierId}: price id`);
    assert.equal(p.mode, "subscription");
    assert.equal(p.metadata.shipsite_tier_id, tierId);
    assert.equal(p.metadata.shipsite_project_id, "prj_b34ea8c6-357");
    assert.equal(p.metadata.order_id, orderId);
    assert.equal(p.discounts, undefined, `${tierId}: no intro discount for a returning buyer`);
    assert.ok(session.url.startsWith("https://checkout.stripe.test/"));
    const row = env.DB._sql.prepare("SELECT * FROM orders WHERE id=?").get(orderId);
    assert.equal(row.amount_usd, w.usd, `${tierId}: order amount is the catalog amount`);
    assert.equal(row.tier, tierId);
    assert.equal(row.price_id, expectedPrice);
    assert.equal(row.status, "pending");
    // Catalog contract: period and amount match the pricing contract.
    assert.equal(tier.period, w.period, `${tierId}: period`);
    assert.equal(tier.usd, w.usd, `${tierId}: catalog amount`);
    assert.match(String(ids.prices[tierId]), /^price_/, `${tierId}: configured price id`);
    assert.equal(
      ids.prices[tierId],
      cat.environments[env.SHIPSITE_ENVIRONMENT]?.prices?.[tierId],
      `${tierId}: price id for ${env.SHIPSITE_ENVIRONMENT} mode`
    );
  }
});

test("rejections: unknown plan, wrong period, missing price", async () => {
  const { env, statements } = makeEnv();
  const ids = stripeIds(env);
  const mock = capture();

  // Unknown plan: no catalog tier of that name is a configured plan.
  await assert.rejects(
    () => createCheckoutSession(env, { account, tier: tierById("no-such-plan"), priceId: undefined, origin }, { createSession: mock.createSession }),
    /price|Price/
  );
  // Wrong period: a monthly tier charged with the annual plan's price id.
  await assert.rejects(
    () => createCheckoutSession(env, { account, tier: tierById("creator"), priceId: ids.prices["creator-annual"], origin }, { createSession: mock.createSession }),
    /interval/
  );
  // Missing price: no price id configured for the tier.
  await assert.rejects(
    () => createCheckoutSession(env, { account, tier: tierById("studio"), priceId: undefined, origin }, { createSession: mock.createSession }),
    /price/
  );
  assert.equal(mock.calls.length, 0, "the provider was never called for a rejected request");
  assert.equal(statements.length, 0, "no database statement ran for a rejected request");
});

test("offline-only: no hosted checkout claim, no network", async () => {
  const { env, statements } = makeEnv();
  const ids = stripeIds(env);
  const mock = capture();
  const creator = tierById("creator");
  await createCheckoutSession(
    env, { account, tier: creator, priceId: ids.prices.creator, origin, firstTime: true, introCoupon: ids.intro_coupon },
    { createSession: mock.createSession }
  );
  // First-time buyer on the plan that states an intro price: the checkout
  // requests the first-period discount and records the intro amount.
  assert.deepEqual(mock.calls[0].discounts, [{ coupon: ids.intro_coupon }]);
  assert.equal(mock.calls[0].line_items[0].price, ids.prices.creator);
  const row = env.DB._sql.prepare("SELECT * FROM orders WHERE account_id=?").get(account.id);
  assert.equal(row.amount_usd, creator.intro_usd, "first period records the intro amount");
  assert.equal(statements.filter((q) => q.includes("INSERT INTO orders")).length, 1);
  // The harness must never have reached the network: any fetch here fails.
  globalThis.fetch = async () => {
    throw new Error("offline harness: network call attempted");
  };
  try {
    const before = mock.calls.length;
    const { env: env2 } = makeEnv();
    await createCheckoutSession(
      env2,
      { account, tier: tierById("creator"), priceId: ids.prices.creator, origin, firstTime: false, introCoupon: ids.intro_coupon },
      { createSession: mock.createSession }
    );
    assert.equal(mock.calls.length, before + 1, "still served by the mock provider only");
  } finally {
    globalThis.fetch = realFetch;
  }
});
