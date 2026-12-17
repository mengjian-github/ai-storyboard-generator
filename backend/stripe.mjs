// Minimal Stripe REST client (form-encoded, the API's own wire format).
import { stripeKey } from "./plans.mjs";

const API = "https://api.stripe.com/v1";

function form(params, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") form(value, name, out);
    else out.append(name, String(value));
  }
  return out;
}

export async function stripe(env, method, path, params) {
  const key = stripeKey(env);
  if (!key) { const err = new Error("payment_keys_missing"); err.code = "payment_keys_missing"; throw err; }
  const query = method === "GET" && params ? `?${form(params)}` : "";
  const res = await fetch(`${API}${path}${query}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method !== "GET" && params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method !== "GET" && params ? form(params) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `stripe_${res.status}`);
    err.code = data?.error?.code ?? `stripe_${res.status}`;
    err.status = res.status;
    throw err;
  }
  return data;
}

// Stripe moved current_period_end onto subscription items in newer API versions.
export function periodEndOf(subscription) {
  const unix = subscription?.current_period_end ?? subscription?.items?.data?.[0]?.current_period_end ?? null;
  return unix ? new Date(unix * 1000).toISOString() : null;
}
