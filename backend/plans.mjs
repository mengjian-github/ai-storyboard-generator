// The pricing contract's tiers. Free-first launch: public sales are paused,
// Creator and Studio are comparison only (owner decision 2026-12-17).
export const PUBLIC_SALES = false;
export const PLANS = [
  {
    id: "free",
    name: "Free",
    price_usd: 0,
    period: "forever",
    available: true,
    limits: { local_projects: true, exports: ["pdf", "png", "csv", "json"], illustrations: false },
  },
  {
    id: "creator",
    name: "Creator",
    available: false,
    comparison_only: true,
    limits: { illustrations: true },
  },
  {
    id: "studio",
    name: "Studio",
    available: false,
    comparison_only: true,
    limits: { illustrations: true, priority: true },
  },
];
