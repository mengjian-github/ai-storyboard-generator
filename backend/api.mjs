// The site's own API, served by worker.mjs. Selling is on: Google sign-in (the
// kit's shipsite_session contract) and Stripe checkout for the four paid tiers
// at exactly the prices /pricing/ states, with the $1 first-month Creator intro
// for first-time customers only. The local workspace stays free and anonymous.
import { PLANS, PUBLIC_SALES, tierById, stripeIds, stripeKey, isLiveKey } from "./plans.mjs";
import { stripe, periodEndOf } from "./stripe.mjs";
import { createCheckoutSession } from "./checkout.mjs";
import { processStripeEvent, PaymentError } from "./payments.mjs";
import { verifyRelay, productionHostname } from "./relay.mjs";

const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
});
const redirect = (location, status = 302, headers = {}) => new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store", ...headers } });
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const randomId = (n = 16) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (text) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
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
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(randomId(), name, path, JSON.stringify(props), new Date().toISOString()).run();
  } catch {}
}
async function recordEventOnce(env, dedupeId, name, props) {
  if (!env.DB) return;
  // Deterministic key makes retries atomic, including concurrent deliveries.
  await env.DB.prepare("INSERT OR IGNORE INTO shipsite_events (id,name,path,props,occurred_at) VALUES (?1,?2,?3,?4,?5)")
    .bind(dedupeId, name, "/api/pay/webhook", JSON.stringify(props), new Date().toISOString()).run();
}

// ---- accounts and sessions -------------------------------------------------
async function sessionFor(request, env) {
  if (!env.DB) return null;
  const token = cookies(request).shipsite_session;
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT s.id AS session_id, s.token_hash, s.user_sub, s.user_email, s.user_name, s.user_picture, s.account_id, s.expires_at, a.email, a.name AS account_name, a.stripe_customer_id FROM shipsite_sessions s LEFT JOIN accounts a ON a.id = s.account_id WHERE s.token_hash=?1 AND s.expires_at > ?2",
  ).bind(await sha256(token), now()).first();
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
  await env.DB.prepare("UPDATE shipsite_sessions SET account_id=?1 WHERE id=?2").bind(account.id, session.session_id).run();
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
async function upsertOrder(env, fields) {
  const existing = await env.DB.prepare("SELECT id FROM orders WHERE provider_ref=?1").bind(fields.providerRef).first();
  if (existing) {
    await env.DB.prepare(
      "UPDATE orders SET tier=?1, amount_usd=?2, status=?3, subscription_id=?4, customer_id=?5, payment_intent=?6, invoice_id=?7, period_end=?8 WHERE id=?9",
    ).bind(fields.tier, fields.amount, fields.status, fields.subscriptionId, fields.customerId, fields.paymentIntent, fields.invoiceId, fields.periodEnd, existing.id).run();
    return existing.id;
  }
  const id = randomId();
  await env.DB.prepare(
    "INSERT INTO orders (id, account_id, tier, amount_usd, status, provider_ref, created_at, subscription_id, customer_id, payment_intent, invoice_id, period_end) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
  ).bind(id, fields.accountId, fields.tier, fields.amount, fields.status, fields.providerRef, now(), fields.subscriptionId, fields.customerId, fields.paymentIntent, fields.invoiceId, fields.periodEnd).run();
  return id;
}
function fallbackPeriodEnd(tier) {
  const days = tier?.period === "year" ? 366 : 32;
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
}
async function grantCheckoutSession(env, cs) {
  const project = env.SHIPSITE_PROJECT_ID;
  const tierId = cs.metadata?.shipsite_tier_id;
  const tier = tierById(tierId);
  if (!tier || tier.id === "free") return;
  const accountId = cs.metadata?.account_id || cs.client_reference_id || null;
  const subscriptionId = typeof cs.subscription === "string" ? cs.subscription : cs.subscription?.id ?? null;
  let periodEnd = null;
  if (subscriptionId) {
    try { periodEnd = periodEndOf(await stripe(env, "GET", `/subscriptions/${subscriptionId}`)); } catch {}
  }
  await upsertOrder(env, {
    providerRef: subscriptionId ?? cs.id,
    accountId, tier: tierId, amount: (cs.amount_total ?? 0) / 100, status: "paid",
    subscriptionId, customerId: typeof cs.customer === "string" ? cs.customer : cs.customer?.id ?? null,
    paymentIntent: typeof cs.payment_intent === "string" ? cs.payment_intent : cs.payment_intent?.id ?? null,
    invoiceId: typeof cs.invoice === "string" ? cs.invoice : cs.invoice?.id ?? null,
    periodEnd: periodEnd ?? fallbackPeriodEnd(tier),
  });
  await recordEventOnce(env, `purchase:${subscriptionId ?? cs.id}`, "purchase", {
    tier: tierId, amount_usd: (cs.amount_total ?? 0) / 100, project,
  });
}

// ---- Stripe webhook signature ----------------------------------------------
async function stripeSignatureValid(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((piece) => {
    const at = piece.indexOf("=");
    return [piece.slice(0, at).trim(), piece.slice(at + 1).trim()];
  }));
  if (!parts.t || !parts.v1) return false;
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
      const back = keptPath(url.searchParams.get("returnTo") ?? url.searchParams.get("from") ?? "/", origin) ?? "/";
      const state = randomId();
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: `${origin}/api/auth/google/callback`,
        response_type: "code",
        scope: "openid email profile",
        state,
        prompt: "select_account",
      });
      return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302, {
        "Set-Cookie": cookie("shipsite_oauth", `${state}:${encodeURIComponent(back)}`, 600),
      });
    }
    if (path === "/api/auth/google/callback" && method === "GET") {
      const jar = cookies(request);
      const [state, back] = (jar.shipsite_oauth ?? "").split(":");
      const target = keptPath(decodeURIComponent(back ?? "/"), origin) ?? "/";
      const clear = cookie("shipsite_oauth", "", 0);
      if (!state || url.searchParams.get("state") !== state || url.searchParams.get("error")) {
        return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      }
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
      if (!tokenRes.ok || !tokens.access_token) return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
      const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      const profile = await profileRes.json().catch(() => ({}));
      if (!profileRes.ok || !profile.email) return redirect("/?signin=failed", 302, { "Set-Cookie": clear });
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
      const ent = await entitlement(env, session.account_id);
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
      const prior = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE account_id=?1").bind(account.id).first();
      const firstTime = !(prior?.n > 0);
      const params = {
        mode: "subscription",
        customer: customerId,
        line_items: [{ price: priceId, quantity: 1 }],
        client_reference_id: account.id,
        success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/pricing/?checkout=canceled`,
        metadata: { shipsite_project_id: project, shipsite_tier_id: planId, account_id: account.id },
        subscription_data: { metadata: { shipsite_project_id: project, shipsite_tier_id: planId, account_id: account.id } },
      };
      if (tier.intro_usd != null && firstTime && ids.intro_coupon) params.discounts = [{ coupon: ids.intro_coupon }];
      const checkout = await stripe(env, "POST", "/checkout/sessions", params);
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
        await grantCheckoutSession(env, cs);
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
    if (path === "/api/pay/portal" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) {
        if (isBrowser(request)) return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent("/api/pay/portal")}`);
        return json({ error: "login_required" }, 401);
      }
      const account = await ensureAccount(env, session);
      const orders = account ? await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE account_id=?1").bind(account.id).first() : null;
      if (!account?.stripe_customer_id || !(orders?.n > 0)) {
        return new Response(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No subscription on this account</title><meta name="robots" content="noindex"></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.6"><h1>No subscription on this account</h1><p>This account has no paid plan yet. If you paid with a different email address, sign out and sign in with that one, then open Manage subscription again.</p><p>Stripe also emails a receipt for every charge. For help finding a purchase, write to <a href="mailto:hello@aistoryboardgenerator.net">hello@aistoryboardgenerator.net</a>.</p><p><a href="/pricing/">Back to pricing</a></p></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
        );
      }
      const portal = await stripe(env, "POST", "/billing_portal/sessions", { customer: account.stripe_customer_id, return_url: `${origin}/pricing/` });
      return redirect(portal.url, 303);
    }
    if (path === "/api/pay/webhook" && method === "POST") {
      const payload = await request.text();
      if (!(await stripeSignatureValid(payload, request.headers.get("stripe-signature"), env.PAYMENT_WEBHOOK_SECRET))) {
        return json({ error: "invalid_signature" }, 400);
      }
      let event;
      try { event = JSON.parse(payload); } catch { return json({ error: "invalid_json" }, 400); }
      if (!event?.type || !event?.data?.object) return json({ error: "invalid_event" }, 400);
      if (env.DB) {
        const seen = await env.DB.prepare("SELECT id FROM processed_webhook_events WHERE id=?1").bind(event.id).first();
        if (seen) return json({ ok: true, duplicate: true });
      }
      const object = event.data.object;
      const metaProject = object.metadata?.shipsite_project_id;
      if (metaProject && metaProject !== project) return json({ ok: true, ignored: true });
      switch (event.type) {
        case "checkout.session.completed": {
          if (object.mode === "subscription" && (object.payment_status === "paid")) {
            await grantCheckoutSession(env, object);
          }
          break;
        }
        case "invoice.paid":
        case "invoice.payment_succeeded": {
          const subscriptionId = typeof object.subscription === "string" ? object.subscription : object.subscription?.id;
          if (!subscriptionId || object.billing_reason === "subscription_create") break;
          const order = env.DB ? await env.DB.prepare("SELECT * FROM orders WHERE subscription_id=?1").bind(subscriptionId).first() : null;
          if (!order) break;
          const periodEnd = object.lines?.data?.[0]?.period?.end ? new Date(object.lines.data[0].period.end * 1000).toISOString() : order.period_end;
          await env.DB.prepare("UPDATE orders SET status='paid', period_end=?1, invoice_id=?2 WHERE id=?3").bind(periodEnd, object.id, order.id).run();
          await recordEventOnce(env, `purchase:invoice:${object.id}`, "purchase", { tier: order.tier, amount_usd: (object.amount_paid ?? 0) / 100, project });
          break;
        }
        case "customer.subscription.updated": {
          const order = env.DB ? await env.DB.prepare("SELECT * FROM orders WHERE subscription_id=?1").bind(object.id).first() : null;
          if (!order) break;
          const tierId = object.metadata?.shipsite_tier_id || order.tier;
          const status = ["active", "trialing"].includes(object.status) ? "paid" : object.status;
          await env.DB.prepare("UPDATE orders SET tier=?1, status=?2, period_end=?3 WHERE id=?4")
            .bind(tierId, status, periodEndOf(object) ?? order.period_end, order.id).run();
          break;
        }
        case "customer.subscription.deleted": {
          if (env.DB) await env.DB.prepare("UPDATE orders SET status='canceled' WHERE subscription_id=?1").bind(object.id).run();
          break;
        }
        case "charge.refunded": {
          const order = env.DB ? await env.DB.prepare("SELECT * FROM orders WHERE payment_intent=?1").bind(object.id).first() : null;
          if (!order) break;
          if ((object.amount_refunded ?? 0) >= (object.amount ?? 0)) {
            await env.DB.prepare("UPDATE orders SET status='refunded' WHERE id=?1").bind(order.id).run();
          }
          await recordEventOnce(env, `refund:${object.id}:${object.amount_refunded}`, "refund", { tier: order.tier, amount_usd: (object.amount_refunded ?? 0) / 100, project });
          break;
        }
        default: break;
      }
      if (env.DB) {
        await env.DB.prepare("INSERT INTO processed_webhook_events (id, processed_at) VALUES (?1, ?2)").bind(event.id, now()).run();
      }
      return json({ ok: true });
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
      const route = ['/', '/script-to-storyboard/', '/storyboard-maker/', '/pricing/', '/contact/', '/privacy/', '/cookies/', '/terms/', '/refund/'].find(r => r === data.path);
      if (!route || !['page_view','task_start','task_complete','task_error','price_view','paywall_shown','cta_click','export','download','proof_view','review_prompt_shown','file_selected','example_ready','stylesheet_error','stylesheet_recovered'].includes(name)) return json({ error: 'unsupported_event' }, 400);
      const consented = env.ANALYTICS_MODE === "session" && typeof data.sid === "string" && /^[a-f0-9]{16}$/.test(data.sid);
      if (!consented || request.headers.get("DNT") === "1" || request.headers.get("Sec-GPC") === "1") return json({ ok: true });
      if (["purchase", "refund", "checkout_started", "first_paid_use"].includes(name)) return json({ error: "forbidden" }, 403);
      if (env.DB) {
        await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
          .bind(randomId(), name, route, JSON.stringify(props), new Date().toISOString(), consented ? data.sid : null).run();
      }
      return json({ ok: true });
    }
    if (path === "/api/illustrate" && method === "POST") {
      if (!env.LLM_API_KEY) return json({ error: "api_key_missing", message: "Cloud illustrations are not connected yet." }, 503);
      return json({ error: "illustrations_coming_soon" }, 503);
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const code = error?.code;
    if (code === "payment_keys_missing") return json({ error: "payment_keys_missing" }, 503);
    if (error?.status && error.status < 500) return json({ error: "provider_error", message: String(error.message).slice(0, 200) }, 502);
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
