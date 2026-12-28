// Offline check of the site session routes against shipsite_sessions rows
// written by the platform auth module (id, token_hash, user_sub, user_email,
// expires_at). No network: node:sqlite in-memory DB, real crypto for the
// token hash.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handleApi } from "../backend/api.mjs";

function env() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE shipsite_sessions (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, user_sub TEXT, user_email TEXT, user_name TEXT, user_picture TEXT, account_id TEXT, expires_at TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT, name TEXT, stripe_customer_id TEXT, created_at TEXT);
    CREATE TABLE orders (id TEXT PRIMARY KEY, account_id TEXT, tier TEXT, amount_usd REAL, status TEXT, provider_ref TEXT, created_at TEXT, subscription_id TEXT, customer_id TEXT, payment_intent TEXT, invoice_id TEXT, period_end TEXT);
    CREATE TABLE shipsite_usage (account_id TEXT, period TEXT, name TEXT, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (account_id, period, name));
  `);
  return { DB: wrap(db), SHIPSITE_PROJECT_ID: "prj_test" };
}
function wrap(db) {
  const cache = new Map();
  return {
    prepare(q) {
      let st = cache.get(q);
      if (!st) { st = db.prepare(q.replace(/\?(\d+)/g, "?")); cache.set(q, st); }
      return {
        bind: (...b) => ({ first: () => st.get(...b) ?? null, all: () => ({ results: st.all(...b) }), run: () => st.run(...b) }),
        first: () => null, all: () => ({ results: st.all() }), run: (...b) => st.run(...b),
      };
    },
    exec: (s) => db.exec(s),
    batch: async (stmts) => stmts.map((s) => s.run()),
    _sql: db,
  };
}
const sha256 = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");

function me(token) {
  return new Request("https://preview.example.com/api/auth/me", { headers: { cookie: `shipsite_session=${token}` } });
}
function logout(token, navigate = false) {
  return new Request("https://preview.example.com/api/auth/logout", {
    method: "POST",
    headers: { cookie: `shipsite_session=${token}`, ...(navigate ? { "sec-fetch-mode": "navigate", accept: "text/html" } : {}) },
  });
}

test("platform session row: /api/auth/me answers the signed-in profile", async () => {
  const e = env();
  e.DB.prepare("INSERT INTO shipsite_sessions VALUES (?,?,?,?,?,?,?,?)").run("s1", await sha256("tok"), "sub_1", "ada@example.com", "Ada", "https://pic/ada.png", null, new Date(Date.now() + 60000).toISOString());
  const res = await handleApi(me("tok"), e);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, "ada@example.com");
  assert.equal(body.user.name, "Ada");
  assert.equal(body.plan, "free");
  assert.equal(body.subscription, false);
});

test("expired row answers 401 signedIn:false; wrong token too", async () => {
  const e = env();
  e.DB.prepare("INSERT INTO shipsite_sessions VALUES (?,?,?,?,?,?,?,?)").run("s2", await sha256("old"), "sub_2", "x@example.com", null, null, null, new Date(Date.now() - 1000).toISOString());
  const res = await handleApi(me("old"), e);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signedIn: false });
  const res2 = await handleApi(me("nope"), e);
  assert.equal(res2.status, 401);
});

test("logout deletes the row, clears both cookies, 303 for navigation and JSON for fetch", async () => {
  const e = env();
  e.DB.prepare("INSERT INTO shipsite_sessions VALUES (?,?,?,?,?,?,?,?)").run("s3", await sha256("tok3"), "sub_3", "y@example.com", null, null, null, new Date(Date.now() + 60000).toISOString());
  const nav = await handleApi(logout("tok3", true), e);
  assert.equal(nav.status, 303);
  assert.equal(nav.headers.get("location"), "/");
  const setCookies = nav.headers.getSetCookie().join(" | ");
  assert.match(setCookies, /shipsite_session=/);
  assert.match(setCookies, /Max-Age=0/);
  assert.match(setCookies, /shipsite_session_hint=/);
  assert.equal(e.DB._sql.prepare("SELECT COUNT(*) n FROM shipsite_sessions").get().n, 0);

  e.DB.prepare("INSERT INTO shipsite_sessions VALUES (?,?,?,?,?,?,?,?)").run("s4", await sha256("tok4"), "sub_4", "z@example.com", null, null, null, new Date(Date.now() + 60000).toISOString());
  const j = await handleApi(logout("tok4", false), e);
  assert.equal(j.status, 200);
  assert.deepEqual(await j.json(), { ok: true });
  assert.equal(e.DB._sql.prepare("SELECT COUNT(*) n FROM shipsite_sessions").get().n, 0);
});
