const encoder = new TextEncoder();

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function equal(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

export function relayEnabled(env) {
  const secret = env.OWNER_RELAY_SECRET;
  return typeof secret === "string" && secret.trim().length >= 32 && secret !== env.PAYMENT_WEBHOOK_SECRET &&
    secret !== env.PAYMENT_TEST_WEBHOOK_SECRET && secret !== env.PAYMENT_LIVE_WEBHOOK_SECRET;
}

/** Verify only the owner relay credential. The Stripe webhook secret is never a fallback. */
export async function verifyRelay(raw, header, env, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!relayEnabled(env)) return { ok: false, status: 503, error: "relay_disabled" };
  const parts = String(header || "").split(",").map((part) => part.trim().split("=", 2));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!timestamp || !/^\d+$/.test(timestamp) || !signatures.length) {
    return { ok: false, status: 400, error: "invalid_signature" };
  }
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(nowSeconds - seconds) > 300) {
    return { ok: false, status: 400, error: "stale_signature" };
  }
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.OWNER_RELAY_SECRET), {
    name: "HMAC", hash: "SHA-256",
  }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${raw}`)));
  if (!signatures.some((signature) => /^[a-f0-9]{64}$/i.test(signature) && equal(expected, signature.toLowerCase()))) {
    return { ok: false, status: 400, error: "invalid_signature" };
  }
  return { ok: true };
}

export function productionHostname(env) {
  try {
    return new URL(env.NEXT_PUBLIC_SITE_URL).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** The site's own production hostname, wherever the Worker's URL points. */
export const PRODUCTION_HOSTNAME = "aistoryboardgenerator.net";
