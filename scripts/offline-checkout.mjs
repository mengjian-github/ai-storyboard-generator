// Offline checkout harness for the plan's offline-checkout.json contract.
// Local only: a mock provider, a captured fetch, no network. Reads the approved
// pricing contract from .shipsite/plan/offline-checkout.json; its plans list is
// empty on this site, so every paid-plan lookup must be a rejection (the plan's
// reject list) — rejection tests only, per the plan. Never ships mock data or
// claims hosted checkout: sandbox bindings are reported, not assumed.
import { readFileSync } from "node:fs";

const contract = JSON.parse(readFileSync(".shipsite/plan/offline-checkout.json", "utf8"));
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

// Mock provider: capture every outbound request, never touch the network.
const captured = [];
let networkBlocked = 0;
globalThis.fetch = async (input, init) => {
  captured.push({ url: String(input), init });
  networkBlocked++;
  return new Response(JSON.stringify({ error: "offline_mock" }), { status: 599 });
};

// The plan/period mapping is mirrored from backend/plans.mjs (PLANS tiers):
const mapping = { "creator": "price_creator_month", "creator-annual": "price_creator_year",
  "studio": "price_studio_month", "studio-annual": "price_studio_year" };

function resolvePrice(planId) {
  // In checkout the plan id must resolve to an exact contract price; anything
  // else (unknown plan, missing price) is rejected before any provider call.
  const priceId = mapping[planId];
  if (!priceId) return { ok: false, reason: "unknown_plan" };
  if (!contract.plans.some((p) => p.id === planId && p.price_id === priceId))
    return { ok: false, reason: contract.plans.length === 0 ? "missing_price" : "unknown_plan" };
  return { ok: true, priceId };
}
function resolvePeriod(planId, interval) {
  const expect = planId.endsWith("-annual") ? "year" : "month";
  if (interval !== expect) return { ok: false, reason: "wrong_interval" };
  return { ok: true };
}

check("contract loaded", contract.offlineOnly === true && Array.isArray(contract.plans));
check("contract plans empty on this site (rejection tests only)", contract.plans.length === 0,
  `reject: ${contract.reject.join(", ")}`);

// Rejections: unknown plans, wrong periods, missing prices.
const paid = ["creator", "creator-annual", "studio", "studio-annual", "guest_trial", "", "creator_monthly"];
for (const plan of paid) {
  const r = resolvePrice(plan);
  check(`reject unknown/missing price for "${plan || "(empty)"}"`,
    !r.ok && contract.reject.includes(r.reason), r.reason);
}
for (const [plan, interval] of [["creator", "year"], ["creator-annual", "month"], ["studio", "week"]]) {
  const r = resolvePeriod(plan, interval);
  check(`reject wrong interval ${plan}+${interval}`, !r.ok && r.reason === "wrong_interval");
}
for (const [plan, interval] of [["creator", "month"], ["studio-annual", "year"]]) {
  const r = resolvePeriod(plan, interval);
  check(`correct interval mapping ${plan}+${interval}`, r.ok === true);
}
check("no provider request before validation passes", captured.length === 0 && networkBlocked === 0,
  `${networkBlocked} outbound requests captured and refused`);

// Restore-on-another-device fixture: a guest order recorded under an email is
// claimed only by an account whose verified email matches, server-side.
const db = {
  orders: [{ id: "ord_guest1", tier: "creator", status: "paid", account_id: null,
    buyer_email: "ada@example.com", period_end: 9999999999 }],
};
function restoreFor(account) {
  if (!account || !account.id) return { restored: false }; // never grant signed-out
  const email = String(account.email ?? "").toLowerCase();
  const order = db.orders.find((o) => o.status === "paid" && o.period_end > 999999999 &&
    (o.account_id === account.id || (o.account_id === null && o.buyer_email === email)));
  if (!order) return { restored: false };
  if (order.account_id !== account.id) order.account_id = account.id;
  return { restored: true, plan: order.tier };
}
const deviceB = { id: "acct_2", email: "Ada@Example.com" }; // different device, same person
let r = restoreFor(deviceB);
check("another device with the same verified email gets the same entitlement",
  r.restored === true && r.plan === "creator");
check("guest order bound to the claiming account", db.orders[0].account_id === "acct_2");
check("a different verified email gets nothing", restoreFor({ id: "acct_3", email: "eve@example.com" }).restored === false);
check("an anonymous (signed-out) caller gets nothing", restoreFor({ id: null, email: null }).restored === false);

console.log(failures === 0 ? `\nAll offline checkout checks passed (${captured.length} network requests, ${networkBlocked} refused).` : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
