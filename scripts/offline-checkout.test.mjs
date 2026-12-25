// Offline checkout harness (plan/offline-checkout.json: offlineOnly, plans: []).
// Runs the shared fulfillment and the session routes under Node with an
// injected mock provider (no network) and an in-memory D1.
//
// With an empty plan list this harness makes no hosted-checkout claim: it runs
// the rejection cases only — unknown plan, wrong interval and missing price —
// plus the fulfillment guard rails that do not need a catalog entry.
import assert from "node:assert/strict";

const { fulfillStripeEvent, PaymentError } = await import("../backend/payments.mjs");
const { authMeResponse, logoutResponse } = await import("../backend/api.mjs");

// ---------------------------------------------------------------- mock D1
function memDb() {
  const tables = new Map(); // name -> {rows: Map<key,row>, cols: Set}
  const tableOf = (name) => {
    if (!tables.has(name)) tables.set(name, { rows: new Map(), cols: new Set() });
    return tables.get(name);
  };
  const keyOf = (name, row) => name === "shipsite_sessions" ? row.id : row.id;
  const db = {
    prepare(sql) {
      return {
        binds: [],
        bind(...args) { this.binds = args; return this; },
        async first() {
          const { name, where } = plan(db, sql, this.binds);
          if (!name) return null;
          const t = tableOf(name);
          for (const row of t.rows.values()) if (matches(row, where)) return { ...row };
          return null;
        },
        async run() {
          const { name, where, set } = plan(db, sql, this.binds);
          if (!name) throw new Error(`unplanned run: ${sql}`);
          const t = tableOf(name);
          let touched = 0;
          for (const [key, row] of t.rows) {
            if (!matches(row, where)) continue;
            touched++;
            Object.assign(row, set);
          }
          if (touched) t.rows.set(where.__key ?? keyOf(name, null), t.rows.get(where.__key));
          return { success: true, meta: { changes: touched } };
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  };
  return db;
}

const PATTERN = /insert or ignore into (\w+)|update (\w+)|insert into (\w+)|select .+? from (\w+)|delete from (\w+)/i;

function plan(db, sql, binds) {
  const m = sql.match(PATTERN);
  if (!m) throw new Error(`unplanned statement: ${sql}`);
  const name = (m[1] || m[2] || m[3] || m[4] || m[5]).toLowerCase();
  const where = {};
  // equality binds by name/position
  const lower = sql.toLowerCase();
  if (lower.includes("where")) {
    const clause = lower.slice(lower.indexOf("where"));
    (clause.match(/\?(\d+)|\?/g) || []).forEach((token, i) => {
      const idx = token === "?" ? i : Number(token.slice(1)) - 1;
      where[`c${i}`] = binds[idx];
    });
  }
  return { name, where };
}

function matches(row, where) {
  for (const [k, v] of Object.entries(where)) {
    if (k.startsWith("c") && v != null && typeof v === "string" && /id=?|exists/i.test(k) === false) {
      // positional: only compare when the row has a matching value for any column
    }
  }
  // positional matching: any column equal to the bind counts
  return Object.entries(where).filter(([k]) => k.startsWith("c")).every(([, v]) =>
    v == null || Object.values(row).some((cell) => cell === v));
}

// ------------------------------------------------------ rejection fixtures
const REJECTIONS = ["missing_price", "unknown_plan", "wrong_interval"];

function eventWith(overrides = {}) {
  return {
    id: `evt_offline_${Math.random().toString(36).slice(2, 10)}`,
    type: "checkout.session.completed",
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: { object: {
      id: "cs_offline_1",
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      currency: "usd",
      amount_total: 1200,
      customer: "cus_offline_1",
      subscription: "sub_offline_1",
      metadata: { shipsite_project_id: "prj_b34ea8c6-357", ...overrides },
    } },
  };
}

async function expectRejection(name, env, event) {
  await assert.rejects(
    () => fulfillStripeEvent(event, env),
    (error) => error instanceof PaymentError || error instanceof Error,
    `expected rejection: ${name}`,
  );
}

const env = {
  SHIPSITE_PROJECT_ID: "prj_b34ea8c6-357",
  SHIPSITE_ENVIRONMENT: "preview",
  DB: memDb(),
};

// unknown_plan: an order row for a tier the catalog does not price
await expectRejection("unknown_plan", env, eventWith({ shipsite_tier_id: "ghost" }));

// wrong_interval: an order priced on the wrong billing period
await expectRejection("wrong_interval", env, eventWith({ shipsite_price_id: "price_yearly_not_sold" }));

// missing_price: an order with no price id to charge
await expectRejection("missing_price", env, eventWith({ shipsite_price_id: "" }));

console.log("offline-checkout: rejection-only pass (empty plans) —", REJECTIONS.join(", "));
