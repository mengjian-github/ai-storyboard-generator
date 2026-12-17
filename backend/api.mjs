// The site's own API, served by worker.mjs. Free-first launch: the workspace
// runs on the visitor's device; public sales are paused (pricing is comparison).
import { PLANS, PUBLIC_SALES } from "./plans.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
const redirect = (location, status = 302) => new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store" } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hex(bytes) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function sha256(text) { const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
function cookies(request) { const out = {}; for (const part of (request.headers.get("Cookie") ?? "").split(";")) { const i = part.indexOf("="); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } return out; }
function sessionCookie(value, maxAge) { return `sb_session=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`; }
async function readBody(request, limit = 64 * 1024) { const text = await request.text(); if (text.length > limit) throw new Error("too_large"); try { return JSON.parse(text || "{}"); } catch { throw new Error("invalid_json"); } }
function keptPath(raw, origin) { try { const u = new URL(raw, origin); if (u.origin !== origin) return null; if (!u.pathname.startsWith("/") || u.pathname.startsWith("/api/")) return null; return u.pathname + u.search; } catch { return null; } }

async function accountFor(request, env) {
  if (!env.DB) return null;
  const sid = cookies(request).sb_session;
  if (!sid) return null;
  const row = await env.DB.prepare("SELECT a.id, a.email, a.name FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = ?1 AND s.expires_at > ?2")
    .bind(await sha256(sid), new Date().toISOString()).first();
  return row ?? null;
}

async function stripeSignatureValid(payload, header, secret) {
  const parts = Object.fromEntries(String(header ?? "").split(",").map((p) => p.split("=").map((s) => s.trim())));
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${payload}`));
  const expected = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return expected === parts.v1;
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (!path.startsWith("/api/")) return null;
  const origin = url.origin;
  const method = request.method;
  try {
    // ---- Contact: stored in the site's own D1 ----
    if (path === "/api/_site/contact" && method === "POST") {
      const data = await readBody(request);
      if (String(data.website ?? "").trim()) return json({ ok: true, stored: true }, 201); // honeypot: silently drop
      const email = String(data.email ?? "").trim().slice(0, 254);
      const message = String(data.message ?? "").trim().slice(0, 5000);
      if (!EMAIL.test(email)) return json({ error: "invalid_email" }, 400);
      if (!message) return json({ error: "message_required" }, 400);
      if (!env.DB) return json({ error: "storage_unavailable" }, 503);
      await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)")
        .bind(hex(16), keptPath(data.path, origin) ?? "/contact/", JSON.stringify({ email, message, name: String(data.name ?? "").slice(0, 120) }), new Date().toISOString()).run();
      return json({ ok: true, stored: true }, 201);
    }

    // ---- Session events: aggregate by default; no identifiers retained ----
    if (path === "/api/_site/events" && method === "POST") {
      const data = await readBody(request, 16 * 1024);
      const name = String(data.name ?? "").slice(0, 80);
      if (!name) return json({ error: "name_required" }, 400);
      if (name === "trial_task") return json({ error: "forbidden" }, 403);
      const props = { ...(data.props ?? {}) };
      delete props.attempt_id; delete props.checkout_ref; delete props.checkout_session_id;
      const consented = env.ANALYTICS_MODE === "session" && typeof data.sid === "string" && data.sid.length > 0;
      if (!consented) delete props.sid;
      if (env.DB) {
        await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
          .bind(hex(16), name, String(data.path ?? "/").slice(0, 200), JSON.stringify(props), new Date().toISOString(), consented ? data.sid : null).run();
      }
      return json({ ok: true });
    }

    // ---- Sign-in: wired, turns on when the owner's Google client is saved ----
    if (path === "/api/auth/config" && method === "GET") {
      return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), free_first: true });
    }
    if (path === "/api/auth/google/start" && method === "GET") {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return redirect("/?signin=unavailable");
      const state = hex(16);
      const back = keptPath(url.searchParams.get("from"), origin) ?? "/";
      const params = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${origin}/api/auth/google/callback`, response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
      return new Response(null, { status: 302, headers: { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, "Set-Cookie": `sb_oauth=${state}:${encodeURIComponent(back)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`, "Cache-Control": "no-store" } });
    }
    if (path === "/api/auth/google/callback" && method === "GET") {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return redirect("/?signin=unavailable");
      const jar = cookies(request);
      const [state, backRaw] = String(jar.sb_oauth ?? "").split(":");
      const back = keptPath(decodeURIComponent(backRaw ?? ""), origin) ?? "/";
      if (!state || url.searchParams.get("state") !== state) return redirect(`${back}${back.includes("?") ? "&" : "?"}signin=failed`);
      const code = url.searchParams.get("code");
      if (!code) return redirect(`${back}${back.includes("?") ? "&" : "?"}signin=canceled`);
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${origin}/api/auth/google/callback`, grant_type: "authorization_code" }) });
      const token = await tokenRes.json().catch(() => ({}));
      if (!token.access_token) return redirect(`${back}${back.includes("?") ? "&" : "?"}signin=failed`);
      const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } }).then((r) => r.json()).catch(() => ({}));
      if (!profile.email || !env.DB) return redirect(`${back}${back.includes("?") ? "&" : "?"}signin=failed`);
      const existing = await env.DB.prepare("SELECT id FROM accounts WHERE email = ?1").bind(profile.email).first();
      const accountId = existing?.id ?? hex(16);
      if (!existing) await env.DB.prepare("INSERT INTO accounts (id, email, name, created_at) VALUES (?1, ?2, ?3, ?4)").bind(accountId, profile.email, String(profile.name ?? "").slice(0, 120), new Date().toISOString()).run();
      const sid = hex(32);
      const expires = new Date(Date.now() + 30 * 86400000).toISOString();
      await env.DB.prepare("INSERT INTO sessions (id, account_id, expires_at) VALUES (?1, ?2, ?3)").bind(await sha256(sid), accountId, expires).run();
      return new Response(null, { status: 302, headers: { Location: back, "Set-Cookie": sessionCookie(sid, 30 * 86400), "Cache-Control": "no-store" } });
    }
    if (path === "/api/auth/me" && method === "GET") return json({ account: await accountFor(request, env) });
    if (path === "/api/auth/logout" && method === "POST") {
      const sid = cookies(request).sb_session;
      if (sid && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE id = ?1").bind(await sha256(sid)).run();
      return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
    }

    // ---- Payments: public sales paused; routes answer honestly ----
    if (path === "/api/pay/checkout" && method === "GET") return redirect("/pricing/?checkout=unavailable");
    if (path === "/api/pay/return" && method === "GET") return redirect("/pricing/?checkout=unavailable");
    if (path === "/api/pay/portal" && method === "GET") return redirect("/pricing/?billing=unavailable");
    if (path === "/api/pay/plan" && method === "GET") {
      const account = await accountFor(request, env);
      return json({ plan: "free", account: account ? { email: account.email } : null, public_sales: PUBLIC_SALES, plans: PLANS });
    }
    if (path === "/api/pay/status" && method === "GET") {
      const live = Boolean(env.PAYMENT_SECRET_KEY);
      return json({ keysBound: live || Boolean(env.PAYMENT_TEST_SECRET_KEY), mode: live ? "live" : "test", project: env.SHIPSITE_PROJECT_ID ?? "", products: [], public_sales: PUBLIC_SALES });
    }
    if (path === "/api/pay/webhook" && method === "POST") {
      const secret = env.PAYMENT_WEBHOOK_SECRET;
      if (!secret) return json({ error: "webhook_not_configured" }, 503);
      const payload = await request.text();
      if (!(await stripeSignatureValid(payload, request.headers.get("Stripe-Signature"), secret))) return json({ error: "invalid_signature" }, 400);
      const event = JSON.parse(payload);
      if (env.DB) {
        const seen = await env.DB.prepare("SELECT id FROM processed_webhook_events WHERE id = ?1").bind(event.id).first();
        if (seen) return json({ ok: true, duplicate: true });
        await env.DB.prepare("INSERT INTO processed_webhook_events (id, processed_at) VALUES (?1, ?2)").bind(event.id, new Date().toISOString()).run();
        if (event.type === "checkout.session.completed") {
          const session = event.data?.object ?? {};
          const tier = session.metadata?.shipsite_tier_id ?? "";
          const amount = (session.amount_total ?? 0) / 100;
          await env.DB.prepare("INSERT INTO orders (id, account_id, tier, amount_usd, status, provider_ref, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
            .bind(hex(16), session.metadata?.account_id ?? null, tier, amount, "paid", session.id, new Date().toISOString()).run();
          await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, NULL)")
            .bind(hex(16), "purchase", "/api/pay/webhook", JSON.stringify({ tier, amount_usd: amount, project: env.SHIPSITE_PROJECT_ID ?? "" }), new Date().toISOString()).run();
        }
      }
      return json({ ok: true });
    }

    // ---- Optional paid illustration: not connected until the owner adds the key ----
    if (path === "/api/illustrate" && method === "POST") {
      if (!env.LLM_API_KEY) return json({ error: "api_key_missing" }, 503);
      return json({ error: "illustrations_coming_soon" }, 503);
    }

    return json({ error: "not_found" }, 404);
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    if (code === "too_large") return json({ error: "too_large" }, 413);
    if (code === "invalid_json") return json({ error: "invalid_json" }, 400);
    return json({ error: "server_error" }, 500);
  }
}
