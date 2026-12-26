// The site's own API, served by worker.mjs. Selling is on: Google sign-in (the
// kit's shipsite_session contract) and Stripe checkout for the four paid tiers
// at exactly the prices /pricing/ states, with the $1 first-month Creator intro
// for first-time customers only. The local workspace stays free and anonymous.
import { PLANS, PUBLIC_SALES, tierById, stripeIds, stripeKey, isLiveKey } from "./plans.mjs";
import { stripe } from "./stripe.mjs";
import { createCheckoutSession } from "./checkout.mjs";
import { fulfillStripeEvent, PaymentError } from "./payments.mjs";
import { verifyRelay, productionHostname, PRODUCTION_HOSTNAME } from "./relay.mjs";

// The exact project this site's payments and relay belong to.
const PRODUCTION_PROJECT = "prj_b34ea8c6-357";

const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
});
const redirect = (location, status = 302, headers = {}) => new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store", ...headers } });
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const randomId = (n = 16) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (text) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
const sameText = (a, b) => {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
};
const now = () => new Date().toISOString();
const MONTH = 30 * 24 * 3600;

function cookies(request) {
  const out = {};
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}
function cookie(name, value, maxAge, httpOnly = true) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure${httpOnly ? "; HttpOnly" : ""}`;
}
// Same-origin paths only; the checkout and portal may be the sign-in return target.
function keptPath(raw, origin) {
  try {
    const target = new URL(raw, origin);
    if (target.origin !== origin || !target.pathname.startsWith("/")) return null;
    if (target.pathname.startsWith("/api/")) {
      if (target.pathname === "/api/pay/checkout") {
        const plan = target.searchParams.get("plan") ?? "";
        return plan !== "free" && tierById(plan) ? `/api/pay/checkout?plan=${plan}` : null;
      }
      if (target.pathname === "/api/pay/portal") return "/api/pay/portal";
      return null;
    }
    return target.pathname + target.search;
  } catch { return null; }
}
// ---- one Google sign-in attempt -------------------------------------------
// The start route gives the browser a signed, host-only, HttpOnly proof that
// carries the attempt's state, a digest of its nonce, the time it was issued
// and where to return. It is signed with the site's own client secret, so the
// callback can trust what it holds, refuse it once it is older than ten
// minutes, and match the ID token's nonce to the request this same browser
// started.
const OAUTH_TTL_MS = 600 * 1000;
async function oauthProof(env, state, nonceHash, issued, backEnc) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.GOOGLE_CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${state}.${issued}.${nonceHash}.${backEnc}`));
  return `${state}.${issued}.${nonceHash}.${backEnc}.${hex(new Uint8Array(signed))}`;
}
async function oauthAttempt(request, env) {
  if (!env.GOOGLE_CLIENT_SECRET) return null;
  const parts = (cookies(request).shipsite_oauth ?? "").split(".");
  const signature = parts.pop() ?? "";
  const [state, issued, nonceHash, ...rest] = parts;
  const backEnc = rest.join(".");
  if (!state || !nonceHash || !/^\d+$/.test(issued ?? "")) return null;
  const age = Date.now() - Number(issued);
  if (age < -5000 || age > OAUTH_TTL_MS) return null;
  const expected = await oauthProof(env, state, nonceHash, issued, backEnc);
  if (!sameText(signature, expected.slice(expected.lastIndexOf(".") + 1))) return null;
  try { return { state, nonceHash, back: decodeURIComponent(backEnc) }; } catch { return null; }
}
function idTokenClaims(token) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  try {
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)), (c) => c.charCodeAt(0))));
  } catch { return null; }
}
// The checks Google asks for on an ID token that came straight from the token
// endpoint over HTTPS with the client secret (signature validation is optional
// on that channel): issuer, audience, expiry, and the nonce this attempt sent.
// https://developers.google.com/identity/openid-connect/openid-connect#validatinganidtoken
async function idTokenValid(claims, env, nonceHash) {
  return Boolean(claims && typeof claims === "object")
    && (claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com")
    && claims.aud === env.GOOGLE_CLIENT_ID
    && typeof claims.exp === "number" && claims.exp * 1000 > Date.now()
    && typeof claims.nonce === "string" && sameText(await sha256(claims.nonce), nonceHash)
    && typeof claims.sub === "string" && claims.sub.length > 0;
}
const isBrowser = (request) => {
  const mode = request.headers.get("sec-fetch-mode");
  if (mode === "navigate") return true;
  if (mode && mode !== "no-cors") return false;
  return (request.headers.get("accept") ?? "").includes("text/html");
};
// Crawlers and scripted callers never create a checkout session.
const CRAWLER = /bot\b|bots\b|crawl|spider|slurp|curl\/|wget|python-requests|python-urllib|scrapy|httpclient|go-http-client|java\/|libwww|axios|node-fetch|undici|postman|insomnia|facebookexternalhit|bytespider|lighthouse|pingdom|gtmetrix/i;

async function recordEvent(env, name, props, path = "/api/") {
  if (!env.DB) return;
  try {
    // Server-written events name the version from the environment only (owner-accounts.md, Events): a browser
    // claim never reaches this writer, and with no configured version the field is omitted rather than guessed.
    const version = typeof env.SHIPSITE_EVENT_VERSION === "string" && /^ver_[a-zA-Z0-9_.-]{1,124}$/.test(env.SHIPSITE_EVENT_VERSION) ? env.SHIPSITE_EVENT_VERSION : "";
    const body = version ? { ...props, site_version_id: version } : props;
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(randomId(), name, path, JSON.stringify(body), new Date().toISOString()).run();
  } catch {}
}

// ---- accounts and sessions -------------------------------------------------
async function sessionFor(request, env) {
  if (!env.DB) return null;
  const token = cookies(request).shipsite_session;
  if (!token) return null;
  // Both the platform auth module (id, token_hash, user_sub, user_email,
  // expires_at) and this site's callback (plus user_name, user_picture,
  // account_id) write shipsite_sessions rows; read the columns the table has,
  // so a session written by either stays valid.
  let columns = null;
  try {
    const info = await env.DB.prepare("PRAGMA table_info(shipsite_sessions)").all();
    columns = new Set((info.results ?? []).map((column) => column.name));
  } catch { columns = null; }
  const has = (name) => !columns || columns.has(name);
  const selects = ["s.id AS session_id", "s.token_hash", "s.user_sub", "s.user_email", "s.expires_at"];
  selects.push(has("user_name") ? "s.user_name" : "NULL AS user_name");
  selects.push(has("user_picture") ? "s.user_picture" : "NULL AS user_picture");
  selects.push(has("account_id") ? "s.account_id" : "NULL AS account_id");
  let sql;
  if (has("account_id")) {
    sql = `SELECT ${selects.join(", ")}, a.email, a.name AS account_name, a.stripe_customer_id FROM shipsite_sessions s LEFT JOIN accounts a ON a.id = s.account_id WHERE s.token_hash=?1 AND s.expires_at > ?2`;
  } else {
    sql = `SELECT ${selects.join(", ")}, s.user_email AS email, NULL AS account_name, NULL AS stripe_customer_id FROM shipsite_sessions s WHERE s.token_hash=?1 AND s.expires_at > ?2`;
  }
  const row = await env.DB.prepare(sql).bind(await sha256(token), now()).first();
  return row ?? null;
}
// QA-injected sessions may have no account row yet; create it on first use.
async function ensureAccount(env, session) {
  if (session.account_id) {
    const account = await env.DB.prepare("SELECT * FROM accounts WHERE id=?1").bind(session.account_id).first();
    if (account) return account;
  }
  const email = String(session.user_email ?? session.email ?? "").toLowerCase();
  if (!email) return null;
  let account = await env.DB.prepare("SELECT * FROM accounts WHERE email=?1").bind(email).first();
  if (!account) {
    const id = randomId();
    await env.DB.prepare("INSERT INTO accounts (id, email, name, created_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(id, email, session.user_name ?? session.account_name ?? null, now()).run();
    account = { id, email, name: session.user_name ?? null, stripe_customer_id: null };
  }
  try {
    await env.DB.prepare("UPDATE shipsite_sessions SET account_id=?1 WHERE id=?2").bind(account.id, session.session_id).run();
  } catch { /* a platform-only sessions table has no account_id column. */ }
  session.account_id = account.id;
  return account;
}
async function entitlement(env, accountId) {
  if (!env.DB || !accountId) return { plan: "free", paid: false, order: null };
  const rows = await env.DB.prepare(
    "SELECT * FROM orders WHERE account_id=?1 AND status IN ('paid','active') ORDER BY created_at DESC LIMIT 8",
  ).bind(accountId).all();
  for (const order of rows.results ?? []) {
    if (!order.period_end || order.period_end > now()) return { plan: order.tier, paid: true, order };
  }
  return { plan: "free", paid: false, order: null };
}
async function usageFor(env, accountId) {
  const used = { images_per_month: 0 };
  if (!env.DB || !accountId) return used;
  const period = now().slice(0, 7);
  const rows = await env.DB.prepare("SELECT name, count FROM shipsite_usage WHERE account_id=?1 AND period=?2").bind(accountId, period).all();
  for (const row of rows.results ?? []) used[row.name] = row.count;
  return used;
}

// ---- Stripe webhook signature ----------------------------------------------
async function stripeSignatureValid(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((piece) => {
    const at = piece.indexOf("=");
    return [piece.slice(0, at).trim(), piece.slice(at + 1).trim()];
  }));
  if (!/^\d+$/.test(parts.t) || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${payload}`));
  const expected = hex(new Uint8Array(signed));
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(parts.v1);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const origin = url.origin;
  const project = env.SHIPSITE_PROJECT_ID;

  try {
    // ---- sign-in -----------------------------------------------------------
    if (path === "/api/auth/config" && method === "GET") {
      return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), free_first: false });
    }
    if (path === "/api/auth/google/start" && method === "GET") {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return redirect("/?signin=unavailable");
      // The client is registered for the domain without "www.": a visitor who
      // starts on www continues on the domain that receives the callback, so
      // the proof cookie and the callback stay on one host.
      if (url.hostname.startsWith("www.")) {
        const canonical = new URL(url);
        canonical.hostname = url.hostname.slice(4);
        return redirect(canonical.href, 302);
      }
      const back = keptPath(url.searchParams.get("returnTo") ?? url.searchParams.get("from") ?? "/", origin) ?? "/";
      const state = randomId();
      const nonce = randomId();
      const issued = String(Date.now());
      const backEnc = encodeURIComponent(back);
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: `${origin}/api/auth/google/callback`,
        response_type: "code",
        scope: "openid email profile",
        nonce,
        state,
        prompt: "select_account",
      });
      return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302, {
        "Set-Cookie": cookie("shipsite_oauth", await oauthProof(env, state, await sha256(nonce), issued, backEnc), 600),
      });
    }
    if (path === "/api/auth/google/callback" && method === "GET") {
      const clear = cookie("shipsite_oauth", "", 0);
      const attempt = await oauthAttempt(request, env);
      if (!attempt || !sameText(url.searchParams.get("state") ?? "", attempt.state) || url.searchParams.get("error")) {
        return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      }
      const target = keptPath(attempt.back, origin) ?? "/";
      const code = url.searchParams.get("code");
      if (!code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${origin}/api/auth/google/callback`, grant_type: "authorization_code",
        }),
      });
      const tokens = await tokenRes.json().catch(() => ({}));
      const claims = idTokenClaims(tokens.id_token);
      if (!tokenRes.ok || !tokens.access_token || !(await idTokenValid(claims, env, attempt.nonceHash))) return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      const profile = await profileRes.json().catch(() => ({}));
      // The profile the access token describes must be the account the ID token names.
      if (!profileRes.ok || !profile.email || profile.sub !== claims.sub) return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      if (!env.DB) return redirect("/?signin=unavailable", 302, { "Set-Cookie": clear });
      const email = String(profile.email).toLowerCase();
      let account = await env.DB.prepare("SELECT * FROM accounts WHERE email=?1").bind(email).first();
      if (!account) {
        const id = randomId();
        await env.DB.prepare("INSERT INTO accounts (id, email, name, created_at) VALUES (?1, ?2, ?3, ?4)")
          .bind(id, email, profile.name ?? null, now()).run();
        account = { id };
      } else if (profile.name && profile.name !== account.name) {
        await env.DB.prepare("UPDATE accounts SET name=?1 WHERE id=?2").bind(profile.name, account.id).run();
      }
      const token = randomId(32);
      await env.DB.prepare(
        "INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, user_picture, account_id, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      ).bind(randomId(), await sha256(token), profile.sub ?? null, email, profile.name ?? null, profile.picture ?? null, account.id, new Date(Date.now() + MONTH * 1000).toISOString()).run();
      const headers = new Headers({ Location: target, "Cache-Control": "no-store" });
      headers.append("Set-Cookie", clear);
      headers.append("Set-Cookie", cookie("shipsite_session", token, MONTH));
      headers.append("Set-Cookie", cookie("shipsite_session_hint", "1", MONTH, false));
      return new Response(null, { status: 302, headers });
    }
    if (path === "/api/auth/me" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) return json({ signedIn: false }, 401);
      // A platform-written session row carries no account_id; resolve the
      // account by its email so the plan and entitlement still apply.
      const account = await ensureAccount(env, session);
      const ent = await entitlement(env, account?.id ?? session.account_id);
      return json({
        signedIn: true,
        user: { email: session.user_email ?? session.email, name: session.user_name ?? session.account_name ?? null, picture: session.user_picture ?? null },
        plan: ent.plan,
        subscription: ent.paid,
        account: { email: session.user_email ?? session.email },
      });
    }
    if (path === "/api/auth/logout" && (method === "POST" || method === "GET")) {
      const token = cookies(request).shipsite_session;
      if (env.DB && token) {
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash=?1").bind(await sha256(token)).run();
      }
      const headers = new Headers({ "Cache-Control": "no-store" });
      headers.append("Set-Cookie", cookie("shipsite_session", "", 0));
      headers.append("Set-Cookie", cookie("shipsite_session_hint", "", 0, false));
      if (method === "GET" || request.headers.get("sec-fetch-mode") === "navigate") {
        headers.set("Location", "/");
        return new Response(null, { status: 303, headers });
      }
      headers.set("Content-Type", "application/json; charset=utf-8");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    // ---- payments ----------------------------------------------------------
    if (path === "/api/pay/status" && method === "GET") {
      const key = stripeKey(env);
      const ids = stripeIds(env);
      return json({
        keysBound: Boolean(key),
        mode: isLiveKey(key) ? "live" : "test",
        project,
        products: ids.products,
        public_sales: PUBLIC_SALES,
      });
    }
    if (path === "/api/pay/checkout" && method === "GET") {
      if (CRAWLER.test(request.headers.get("user-agent") ?? "")) return json({ error: "forbidden" }, 403);
      const planId = url.searchParams.get("plan") ?? "";
      const tier = tierById(planId);
      if (!tier || tier.id === "free") return redirect("/pricing/");
      const ids = stripeIds(env);
      const priceId = ids.prices[planId];
      if (!stripeKey(env) || !priceId) return redirect("/pricing/?checkout=unavailable");
      const session = await sessionFor(request, env);
      if (!session) {
        const back = `/api/pay/checkout?plan=${planId}`;
        if (isBrowser(request)) return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent(back)}`);
        return json({ error: "login_required" }, 401);
      }
      const account = await ensureAccount(env, session);
      if (!account) return json({ error: "login_required" }, 401);
      let customerId = account.stripe_customer_id ?? null;
      if (customerId) {
        try { await stripe(env, "GET", `/customers/${customerId}`); } catch { customerId = null; }
      }
      if (!customerId) {
        const customer = await stripe(env, "POST", "/customers", {
          email: account.email, name: account.name ?? undefined,
          metadata: { shipsite_project_id: project, account_id: account.id },
        });
        customerId = customer.id;
        await env.DB.prepare("UPDATE accounts SET stripe_customer_id=?1 WHERE id=?2").bind(customerId, account.id).run();
      }
      // The $1 first month is for first-time customers only: an account that
      // has ever held an order (even refunded or canceled) never gets it again.
      const prior = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE account_id=?1 AND status!='pending'").bind(account.id).first();
      const firstTime = !(prior?.n > 0);
      const { session: checkout } = await createCheckoutSession(env, {
        account: { ...account, stripe_customer_id: customerId }, tier, priceId, origin, firstTime, introCoupon: ids.intro_coupon,
      });
      await recordEvent(env, "checkout_started", { tier: planId, amount_usd: tier.usd, project }, "/pricing/");
      return redirect(checkout.url, 303);
    }
    if (path === "/api/pay/return" && method === "GET") {
      const sessionId = url.searchParams.get("session_id");
      if (!sessionId || !stripeKey(env)) return redirect("/pricing/?checkout=failed");
      let cs;
      try { cs = await stripe(env, "GET", `/checkout/sessions/${sessionId}`); } catch { return redirect("/pricing/?checkout=failed"); }
      if (cs.metadata?.shipsite_project_id !== project) return redirect("/pricing/?checkout=failed");
      if (cs.payment_status === "paid") {
        await fulfillStripeEvent({ id: `return:${cs.id}`, type: "checkout.session.completed",
          livemode: cs.livemode, data: { object: cs } });
        return redirect("/pricing/?checkout=success");
      }
      return redirect("/pricing/?checkout=failed");
    }
    if (path === "/api/pay/plan" && method === "GET") {
      const sessionId = url.searchParams.get("session_id");
      if (sessionId) {
        try {
          const cs = await stripe(env, "GET", `/checkout/sessions/${sessionId}`);
          return json({ status: cs.payment_status, plan: cs.metadata?.shipsite_tier_id ?? "free", paid: cs.payment_status === "paid" });
        } catch { return json({ error: "session_not_found" }, 404); }
      }
      const session = await sessionFor(request, env);
      const ent = await entitlement(env, session?.account_id);
      const tier = tierById(ent.plan) ?? tierById("free");
      return json({
        illustrationReady: Boolean(env.REPLICATE_API_TOKEN),
        paid: ent.paid,
        plan: ent.plan,
        limits: tier.limits,
        used: await usageFor(env, session?.account_id),
        plans: PLANS,
        offers: [{ plan: "creator", ends_at: null, active: true, intro_usd: 1 }],
        public_sales: PUBLIC_SALES,
        account: session ? { email: session.user_email ?? session.email } : null,
      });
    }
    if (path === "/api/pay/restore" && (method === "GET" || method === "POST")) {
      // Guest sales: a signed-in account claims the entitlement a guest order
      // recorded under the same verified email. Nothing is granted from a
      // return URL — the session must already be verified, and the paid email
      // is matched server-side against this account's own email.
      const session = await sessionFor(request, env);
      if (!session) {
        if (method === "GET" && isBrowser(request)) return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent("/api/pay/restore")}`);
        return json({ error: "login_required" }, 401);
      }
      const account = await ensureAccount(env, session);
      if (!account) return json({ error: "login_required" }, 401);
      const email = String(account.email ?? "").toLowerCase();
      const paid = email
        ? await env.DB.prepare("SELECT * FROM orders WHERE status IN ('paid','active') AND (account_id=?1 OR (account_id IS NULL AND buyer_email=?2)) ORDER BY created_at DESC LIMIT 8").bind(account.id, email).all()
        : await env.DB.prepare("SELECT * FROM orders WHERE status IN ('paid','active') AND account_id=?1 ORDER BY created_at DESC LIMIT 8").bind(account.id).all();
      let restored = null;
      for (const order of paid.results ?? []) {
        if (order.period_end && order.period_end <= now()) continue;
        // Bind the guest order to this account so the entitlement follows the
        // verified identity on any other device; an order already owned by
        // another account is never taken over.
        if (order.account_id !== account.id) {
          await env.DB.prepare("UPDATE orders SET account_id=?1 WHERE id=?2 AND account_id IS NULL").bind(account.id, order.id).run();
        }
        restored = { plan: order.tier, order_id: order.id, period_end: order.period_end ?? null };
        break;
      }
      if (method === "GET" && isBrowser(request)) return redirect(restored ? "/pricing/?restored=1" : "/pricing/?restored=0");
      return json({ restored: Boolean(restored), plan: restored?.plan ?? null });
    }
    if (path === "/api/pay/portal" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) {
        if (isBrowser(request)) return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent("/api/pay/portal")}`);
        return json({ error: "login_required" }, 401);
      }
      const account = await ensureAccount(env, session);
      const orders = account ? await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE account_id=?1 AND status!='pending'").bind(account.id).first() : null;
      if (!account?.stripe_customer_id || !(orders?.n > 0)) {
        return new Response(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No subscription on this account</title><meta name="robots" content="noindex"></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.6"><h1>No subscription on this account</h1><p>This account has no paid plan yet. If you paid with a different email address, sign out and sign in with that one, then open Manage subscription again.</p><p>Stripe also emails a receipt for every charge. For help finding a purchase, write to <a href="mailto:hello@aistoryboardgenerator.net">hello@aistoryboardgenerator.net</a>.</p><p><a href="/pricing/">Back to pricing</a></p></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
        );
      }
      const portal = await stripe(env, "POST", "/billing_portal/sessions", { customer: account.stripe_customer_id, return_url: `${origin}/pricing/` });
      return redirect(portal.url, 303);
    }
    if (path === "/api/pay/relay" || path === "/api/pay/webhook") {
      if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const relay = path === "/api/pay/relay";
      // The verified destination hostname, set only after the signed body
      // names this exact configured project and this host. The 204 answer
      // reports it; nothing unverified is ever echoed.
      let relayVerifiedHost = "";
      const payload = await request.text();
      const signature = request.headers.get("Stripe-Signature");
      // Verified signature: a probe may only reach us with the exact signature
      // checked here, so nothing in the signed body is echoed back to a caller
      // whose signature did not verify.
      let verified = { ok: false, error: "invalid_signature", status: 400 };
      if (relay) {
        // The relay credential is checked first — signature and freshness are
        // unchanged — and only then does the destination matter: a forged or
        // stale signature never sees a project or host verdict.
        // The relay credential is never the provider's: a request signed with
        // one of this site's Stripe webhook secrets is refused on this route
        // (503, the same answer as a disabled relay) and never reaches the
        // destination checks or the probe answer.
        for (const providerSecret of [env.PAYMENT_WEBHOOK_SECRET, env.PAYMENT_LIVE_WEBHOOK_SECRET, env.PAYMENT_TEST_WEBHOOK_SECRET]) {
          if (providerSecret && await stripeSignatureValid(payload, signature, providerSecret)) {
            return json({ error: "relay_disabled" }, 503);
          }
        }
        verified = await verifyRelay(payload, signature, env);
        if (!verified.ok) return json({ error: verified.error }, verified.status);
        // Authenticated: the signed body must name this configured project and
        // the verified production hostname, and that host must be the request
        // URL's host — otherwise 403. Nothing is written or echoed on a match
        // failure.
        let signedBody = null;
        try { signedBody = JSON.parse(payload); } catch { signedBody = null; }
        const verifiedHost = productionHostname(env) || PRODUCTION_HOSTNAME;
        // Destination check: only for this site's own relay probe messages.
        // Forwarded provider events keep their legacy handling below.
        if (typeof signedBody?.type === "string" && signedBody.type.startsWith("shipsite.relay.")) {
          const bodyProject = typeof signedBody?.project === "string" ? signedBody.project : "";
          const bodyHost = typeof signedBody?.host === "string" ? signedBody.host : "";
          if (project !== PRODUCTION_PROJECT || bodyProject !== project ||
              bodyHost !== verifiedHost || bodyHost !== url.hostname) {
            // The request's own host is part of the destination: a signed
            // probe addressed anywhere but this site's production hostname is
            // refused before the body's claims are believed.
            return json({ error: "wrong_destination" }, 403);
          }
          relayVerifiedHost = verifiedHost;
        }
      } else if (!(await stripeSignatureValid(payload, signature, env.PAYMENT_WEBHOOK_SECRET))) {
        return json({ error: "invalid_signature" }, 400);
      }
      let event;
      try { event = JSON.parse(payload); } catch { return json({ error: "invalid_json" }, 400); }
      // A probe answers only for the authenticated relay whose signed body
      // named this exact configured project and the verified production
      // hostname — the checks above. The header carries that verified
      // hostname, never a value from the (unverified) body or request.
      if (event?.type === "shipsite.relay.probe") {
        // Only the authenticated relay whose signed body named this exact
        // project and this verified host answers a probe. The direct webhook
        // is not the relay's destination: a probe sent there is refused with
        // 400 before anything is written and without a relay receipt.
        if (!relay || !relayVerifiedHost) return json({ error: "relay_probe_not_accepted" }, 400);
        return new Response(null, { status: 204, headers: { "X-Shipsite-Relay-Host": relayVerifiedHost } });
      }
      // An already verified Stripe event: fulfillStripeEvent never re-checks a
      // signature or the relay secret here, and it commits the grant before it
      // answers, so the direct webhook and the signed relay share one path.
      try {
      const { received, replay, deduped, ignored } = await fulfillStripeEvent(event, env, { relay });
      return json({
        ok: true,
        ...(relay && received === true && !ignored ? { received: true } : {}),
        duplicate: replay === true,
      });
      } catch (error) {
        if (error instanceof PaymentError) return json({ error: error.message }, error.status);
        throw error;
      }
    }

    // ---- existing site routes ----------------------------------------------
    if (path === "/api/_site/contact" && method === "POST") {
      const data = await readBody(request);
      if (String(data.website ?? "").trim()) return json({ ok: true, stored: true }, 201); // honeypot: silently drop
      const email = String(data.email ?? "").trim().slice(0, 254);
      const message = String(data.message ?? "").trim().slice(0, 5000);
      if (!EMAIL.test(email)) return json({ error: "invalid_email" }, 400);
      if (!message) return json({ error: "message_required" }, 400);
      if (!env.DB) return json({ error: "storage_unavailable" }, 503);
      await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)")
        .bind(randomId(), keptPath(data.path, origin) ?? "/contact/", JSON.stringify({ email, message, name: String(data.name ?? "").slice(0, 120) }), new Date().toISOString()).run();
      return json({ ok: true, stored: true }, 201);
    }

    // ---- Session events: require the opt-in session id and respect browser privacy signals ----
    if (path === "/api/_site/events" && method === "POST") {
      const data = await readBody(request, 16 * 1024);
      const name = String(data.name ?? "").slice(0, 80);
      if (!name) return json({ error: "name_required" }, 400);
      if (name === "trial_task") return json({ error: "forbidden" }, 403);
      const props = {};
      for (const key of ['where','reason','moment','tier','plan','format','offer_id','tool']) {
        const value = data.props?.[key];
        if (['workspace','quality','pricing','pricing_page','creator','studio','pdf','png','csv','json','storyboard-maker','script-to-storyboard','ai-storyboard-generator'].includes(value)) props[key] = value;
      }
      // page_view's first-page flag: how the owner's visit count is measured (owner-accounts.md, Events).
      if (data.props?.entrance === true) props.entrance = true;
      // A browser's version claim is never stored. The written version comes only from this
      // Worker's validated SHIPSITE_EVENT_VERSION (owner-accounts.md, Events), applied after
      // the INSERT below; with no configured version the field is omitted rather than guessed.
      const route = ['/', '/script-to-storyboard/', '/storyboard-maker/', '/pricing/', '/contact/', '/privacy/', '/cookies/', '/terms/', '/refund/'].find(r => r === data.path);
      // purchase, refund, checkout_started, checkout_completed, checkout_error, checkout_expired,
      // payment_failed and first_paid_use are written only by this Worker (webhooks and the checkout
      // funnel): the browser route refuses them with a 400 and stores nothing (owner-accounts.md, Events).
      if (["purchase", "refund", "checkout_started", "checkout_completed", "checkout_error", "checkout_expired", "payment_failed", "first_paid_use"].includes(name)) return json({ error: "server_written_event" }, 400);
      if (!route || !['page_view','task_start','task_complete','task_error','price_view','paywall_shown','paywall_closed','cta_click','export','download','proof_view','review_prompt_shown','file_selected','example_ready','stylesheet_error','stylesheet_recovered','project_reopen','sample_share_created','sample_share_available','sample_share_opened'].includes(name)) return json({ error: 'unsupported_event' }, 400);
      // Consent: the kit only mints a 16-hex sid after the visitor allows analytics, so a valid sid is
      // the server-side proof of opt-in — never inferred from use or sign-in. "aggregate" mode counts
      // without a sid; this site's config is "session", which a missing var must never silence.
      const sessionMode = env.ANALYTICS_MODE !== "aggregate";
      const sid = typeof data.sid === "string" && /^[a-f0-9]{16}$/.test(data.sid) ? data.sid : "";
      const dnt = request.headers.get("DNT") === "1" || request.headers.get("Sec-GPC") === "1";
      if (dnt || (sessionMode && !sid)) return json({ ok: true, stored: false });
      // QA's own harness marks its rows (owner-accounts.md, Events): probe rows stay for QA to read.
      if (request.headers.get("x-shipsite-probe") === "1" || request.headers.get("x-shipsite-qa-visit") || data.props?.probe === 1 || data.props?.probe === true) props.probe = 1;
      let eventId = "";
      if (env.DB) {
        eventId = randomId();
        await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
          .bind(eventId, name, route, JSON.stringify(props), new Date().toISOString(), sid || null).run();
        // Stamp the worker's validated version onto the row. The kit entrance flag already
        // sits in props (kept in the platform's validated shape above), beside this version.
        const eventVersion = typeof env.SHIPSITE_EVENT_VERSION === "string" && /^ver_[a-zA-Z0-9_.-]{1,124}$/.test(env.SHIPSITE_EVENT_VERSION.trim()) ? env.SHIPSITE_EVENT_VERSION.trim() : "";
        if (eventVersion) {
          try {
            await env.DB.prepare("UPDATE shipsite_events SET props = json_set(props, '$.site_version_id', ?) WHERE id = ?")
              .bind(eventVersion, eventId).run();
          } catch { /* event is already recorded; the version is best-effort */ }
        }
      }
      return json({ ok: true });
    }
    if (path === "/api/illustrate" && method === "POST") {
      if (!env.REPLICATE_API_TOKEN) return json({ error: "api_key_missing", message: "Cloud illustrations are not connected yet." }, 503);
      if (request.headers.get('Origin') !== origin || !request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'invalid_request' }, 403);
      const body = await request.json().catch(() => null);
      if (body?.consent !== true || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 1000) return json({ error: 'prompt_and_consent_required' }, 400);
      const account = (await sessionFor(request, env))?.account_id;
      const ent = await entitlement(env, account);
      const cap = tierById(ent.plan)?.limits?.images_per_month;
      if (!ent.paid || !ent.order?.period_end || !Number.isInteger(cap) || cap <= 0) return json({ error: 'subscription_required' }, 403);
      const month = now().slice(0, 7);
      const slot = await env.DB.prepare(`INSERT INTO shipsite_usage(account_id,period,name,count) VALUES (?1,?2,'images_per_month',1)
        ON CONFLICT(account_id,period,name) DO UPDATE SET count=count+1 WHERE count < ?3 RETURNING count`).bind(account, month, cap).first();
      if (!slot) return json({ error: 'monthly_limit' }, 429);
      try {
        const signal = AbortSignal.timeout(55000);
        const prediction = await fetch('https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions', {
          method: 'POST', signal, redirect: 'manual',
          headers: { Authorization: `Bearer ${env.REPLICATE_API_TOKEN}`, 'Content-Type': 'application/json', Prefer: 'wait=45', 'Cancel-After': '45s' },
          body: JSON.stringify({ input: { prompt: body.prompt, num_outputs: 1, output_format: 'jpg', aspect_ratio: '16:9' } })
        });
        if (!prediction.ok) throw new Error();
        const result = await prediction.json();
        const image = new URL(result.output?.[0]);
        if (result.status !== 'succeeded' || image.protocol !== 'https:' || !/(^|\.)replicate\.delivery$/.test(image.hostname)) throw new Error();
        const file = await fetch(image, { signal, redirect: 'manual' });
        if (!file.ok || !file.headers.get('Content-Type')?.startsWith('image/jpeg')) throw new Error();
        const bytes = await file.arrayBuffer();
        if (!bytes.byteLength) throw new Error();
        return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
      } catch {
        await env.DB.prepare(`UPDATE shipsite_usage SET count=count-1 WHERE account_id=?1 AND period=?2 AND name='images_per_month' AND count>0`).bind(account, month).run();
        return json({ error: 'illustration_failed' }, 502);
      }
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const code = error?.code;
    if (code === "payment_keys_missing") return json({ error: "payment_keys_missing" }, 503);
    if (code === "checkout_invalid") return json({ error: String(error.message).slice(0, 200) }, 400);
    if (error?.status && error.status < 500) return json({ error: "provider_error", message: String(error.message).slice(0, 200) }, 502);
    if (error?.status && error.status >= 500) return json({ error: error.message }, error.status);
    return json({ error: "server_error" }, 500);
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function readBody(request, limit = 64 * 1024) { const text = await request.text(); if (text.length > limit) throw new Error("too_large"); try { return JSON.parse(text || "{}"); } catch { throw new Error("invalid_json"); } }

async function accountFor(request, env) {
  if (!env.DB) return null;
  const sid = cookies(request).sb_session;
  if (!sid) return null;
  const row = await env.DB.prepare("SELECT a.id, a.email, a.name FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?1 AND s.expires_at > ?2")
    .bind(await sha256(sid), new Date().toISOString()).first();
  return row ?? null;
}
