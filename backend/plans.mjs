// The pricing contract's tiers, now on sale (owner connected Stripe and Google
// sign-in). Prices, intro offer and allowances are exactly what /pricing/ states;
// the Stripe product/price ids per environment live in catalog.json.
import catalog from "./catalog.json";

export const PUBLIC_SALES = true;
export const CATALOG = catalog;
export const PLANS = catalog.tiers.map((tier) => ({ ...tier, available: true }));
export const tierById = (id) => catalog.tiers.find((tier) => tier.id === id) ?? null;

// Keys and price ids are chosen by the environment the Worker runs in, never by
// which keys happen to be present: production always charges live.
export const stripeEnv = (env) => (env.SHIPSITE_ENVIRONMENT === "production" ? "production" : "preview");
export const stripeKey = (env) => (stripeEnv(env) === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY);
export const stripeIds = (env) => catalog.environments[stripeEnv(env)];
export const isLiveKey = (key) => /^(sk|rk)_live_/.test(String(key ?? ""));
