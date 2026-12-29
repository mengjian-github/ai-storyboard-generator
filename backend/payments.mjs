import { isLiveKey, stripeKey, tierById, stripeIds } from "./plans.mjs";
import { periodEndOf, stripe } from "./stripe.mjs";

export class PaymentError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const EVENT_GUARD = "/*EVENT_GUARD*/";

const now = () => new Date().toISOString();
const idOf = (value) => typeof value === "string" ? value : value?.id ?? null;
const cents = (value) => Number.isInteger(value) ? value / 100 : 0;
const eventEffect = (event) => `event:${event.id}`;

function requireProject(metadata, env) {
  const project = env.SHIPSITE_PROJECT_ID;
  if (!project || metadata?.shipsite_project_id !== project) {
    throw new PaymentError("wrong_project");
  }
  return project;
}

function requireMode(event, env) {
  const key = stripeKey(env);
  if (!key) throw new PaymentError("stripe_not_connected", 503);
  if (event.livemode !== isLiveKey(key) || (event.data.object.livemode != null && event.data.object.livemode !== event.livemode)) throw new PaymentError("wrong_mode");
}

async function orderById(env, id) {
  if (!id) return null;
  return env.DB.prepare(
    "SELECT o.*, a.email AS account_email, a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.id=?1",
  ).bind(id).first();
}

async function orderForSession(env, session) {
  const byOrder = await orderById(env, session.metadata?.order_id);
  if (byOrder) return byOrder;
  // Compatibility for orders created before order_id was added to checkout.
  if (session.metadata?.order_id) throw new PaymentError("order_not_found");
  return env.DB.prepare(
    "SELECT o.*, a.email AS account_email, a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.provider_session=?1 OR o.provider_ref=?1",
  ).bind(session.id).first();
}

async function orderForSubscription(env, subscription) {
  const byOrder = await orderById(env, subscription.metadata?.order_id);
  if (byOrder) return byOrder;
  if (subscription.metadata?.order_id) throw new PaymentError("order_not_found");
  return env.DB.prepare(
    "SELECT o.*, a.email AS account_email, a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.subscription_id=?1",
  ).bind(subscription.id).first();
}

function verifyOrderProject(order, project) {
  if (!order) throw new PaymentError("order_not_found");
  // Null project ids occur only on legacy local orders. Provider ids below bind
  // those rows before this first verified event stamps the current project.
  if (order.project_id && order.project_id !== project) throw new PaymentError("wrong_project");
}

function verifyBuyer(order, object, customer = idOf(object.customer)) {
  if (order.account_id && object.metadata?.account_id && object.metadata.account_id !== order.account_id) {
    throw new PaymentError("buyer_mismatch");
  }
  const expectedCustomer = order.customer_id || order.account_customer_id;
  if (expectedCustomer && expectedCustomer !== customer) throw new PaymentError("buyer_mismatch");
  const email = String(object.customer_details?.email ?? object.customer_email ?? "").toLowerCase();
  const expectedEmail = String(order.buyer_email || order.account_email || "").toLowerCase();
  if (email && expectedEmail && email !== expectedEmail) throw new PaymentError("buyer_mismatch");
}

function verifySession(order, session, project) {
  verifyOrderProject(order, project);
  if (session.mode !== "subscription") throw new PaymentError("wrong_checkout_mode");
  if (session.payment_status !== "paid" || (session.status && session.status !== "complete")) throw new PaymentError("checkout_not_complete");
  if (session.metadata?.shipsite_tier_id !== order.tier) throw new PaymentError("tier_mismatch");
  if (session.metadata?.account_id && session.metadata.account_id !== order.account_id) throw new PaymentError("buyer_mismatch");
  const sessionPrice = session.metadata?.shipsite_price_id ?? session.line_items?.data?.[0]?.price?.id;
  if (order.price_id && sessionPrice !== order.price_id) throw new PaymentError("price_mismatch");
  if (String(session.currency ?? "").toLowerCase() !== "usd") throw new PaymentError("currency_mismatch");
  if (!Number.isInteger(session.amount_total) || session.amount_total !== Math.round(Number(order.amount_usd) * 100)) {
    throw new PaymentError("amount_mismatch");
  }
  if (order.provider_session && order.provider_session !== session.id) throw new PaymentError("provider_mismatch");
  if (!order.provider_session && order.provider_ref?.startsWith("cs_") && order.provider_ref !== session.id) {
    throw new PaymentError("provider_mismatch");
  }
  const subscription = idOf(session.subscription);
  if (order.subscription_id && subscription && order.subscription_id !== subscription) throw new PaymentError("provider_mismatch");
  const paymentIntent = idOf(session.payment_intent);
  if (order.payment_intent && paymentIntent && order.payment_intent !== paymentIntent) throw new PaymentError("provider_mismatch");
  verifyBuyer(order, session);
}

function verifySubscription(order, subscription, project) {
  verifyOrderProject(order, project);
  if (subscription.metadata?.shipsite_tier_id !== order.tier) throw new PaymentError("tier_mismatch");
  if (order.subscription_id && order.subscription_id !== subscription.id) throw new PaymentError("provider_mismatch");
  const item = subscription.items?.data?.[0];
  if (order.price_id && item?.price?.id !== order.price_id) throw new PaymentError("price_mismatch");
  if (item && String(item.price?.currency ?? "").toLowerCase() !== "usd") throw new PaymentError("currency_mismatch");
  const tier = tierById(order.tier);
  if (item && tier && item.price?.unit_amount !== tier.usd * 100) throw new PaymentError("price_mismatch");
  verifyBuyer(order, subscription);
}

function eventStatement(sql, binds, event) {
  if (!sql.includes(EVENT_GUARD)) throw new Error("event guard required");
  return envStatement(sql.replace(EVENT_GUARD, "EXISTS (SELECT 1 FROM payment_effects pe WHERE pe.id=? AND pe.event_id=?)"), [...binds, eventEffect(event), event.id]);
}

function envStatement(sql, binds) {
  return { sql, binds };
}

// Server event writers take the version from the validated environment only
// (owner-accounts.md, Events): a browser's claim is never trusted, and with no
// configured version the field is omitted rather than guessed.
function withEventVersion(env, props) {
  const v = typeof env?.SHIPSITE_EVENT_VERSION === "string" ? env.SHIPSITE_EVENT_VERSION.trim() : "";
  if (!/^ver_[a-zA-Z0-9_.-]{1,124}$/.test(v)) return props;
  return { ...props, site_version_id: v };
}

async function commitEvent(env, event, { orderId = null, updates = [], effects = [] } = {}) {
  // Business-effect dedupe across both entry points: if this event's named
  // business effect was already granted by another event (the twin delivery or
  // the other path), the writes below stay harmless and we report deduped.
  let deduped = false;
  for (const effect of effects) {
    if (!effect.name) continue;
    if (await env.DB.prepare("SELECT 1 AS x FROM payment_effects WHERE id=?1").bind(effect.id).first()) deduped = true;
  }
  const statements = [envStatement(
    "INSERT INTO payment_effects (id,event_id,order_id,created_at) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO NOTHING",
    [eventEffect(event), event.id, orderId, now()],
  )];
  for (const effect of effects) {
    statements.push(envStatement(
      "INSERT INTO payment_effects (id,event_id,order_id,created_at) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO NOTHING",
      [effect.id, event.id, orderId, now()],
    ));
  }
  for (const update of updates) statements.push(eventStatement(update.sql, update.binds, event));
  for (const effect of effects) {
    if (!effect.name) continue;
    statements.push(envStatement(
      `INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid)
       SELECT ?1,?2,'/api/pay/webhook',?3,?4,NULL
       WHERE EXISTS (SELECT 1 FROM payment_effects pe WHERE pe.id=?5 AND pe.event_id=?6)
       ON CONFLICT(id) DO NOTHING`,
      [`${effect.name}:${effect.id}`, effect.name, JSON.stringify(withEventVersion(env, effect.props)), now(), effect.id, event.id],
    ));
  }
  statements.push(envStatement(
    "INSERT INTO processed_webhook_events (id,processed_at) VALUES (?1,?2)",
    [event.id, now()],
  ));
  try {
    const results = await env.DB.batch(statements.map(({ sql, binds }) => env.DB.prepare(sql).bind(...binds)));
    if (results.some(result => !result.success)) throw new Error("batch failed");
  } catch (error) {
    // A concurrent delivery can win the unique processed-event insert. D1
    // rolls back our entire batch, so only acknowledge a committed winner.
    if (await env.DB.prepare("SELECT id FROM processed_webhook_events WHERE id=?1").bind(event.id).first()) return { deduped: true };
    throw new PaymentError("durable_write_failed", 500);
  }
  return { deduped };
}

async function processCheckout(env, event, session) {
  const project = requireProject(session.metadata, env);
  const order = await orderForSession(env, session);
  verifySession(order, session, project);
  const subscription = idOf(session.subscription);
  const paymentIntent = idOf(session.payment_intent);
  const customer = idOf(session.customer);
  const email = String(session.customer_details?.email ?? session.customer_email ?? order.buyer_email ?? order.account_email ?? "").toLowerCase() || null;
  const fallbackEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const businessId = `order:${order.id}:activation`;
  return await commitEvent(env, event, {
    orderId: order.id,
    updates: [{
      sql: `UPDATE orders SET status=CASE WHEN provider_event_created IS NULL OR (status='incomplete' AND provider_event_created<=?12) THEN 'paid' ELSE status END,tier=?1,amount_usd=?2,customer_id=COALESCE(?3,customer_id),
        subscription_id=COALESCE(?4,subscription_id),payment_intent=COALESCE(?5,payment_intent),
        provider_session=COALESCE(provider_session,?6),provider_ref=COALESCE(?4,provider_ref),
        buyer_email=COALESCE(?7,buyer_email),project_id=?8,price_id=COALESCE(price_id,?9),
        period_end=COALESCE(period_end,?10)
        WHERE id=?11 AND status NOT IN ('refunded','canceled') AND ${EVENT_GUARD}`,
      binds: [order.tier, cents(session.amount_total), customer, subscription, paymentIntent, session.id, email, project, session.metadata?.shipsite_price_id ?? null, fallbackEnd, order.id, Number(event.created) || 0],
    }],
    effects: [{ id: businessId, name: "purchase", props: { tier: order.tier, amount_usd: cents(session.amount_total), project } }],
  });
}

async function processSubscription(env, event, subscription) {
  const project = requireProject(subscription.metadata, env);
  const order = await orderForSubscription(env, subscription);
  verifySubscription(order, subscription, project);
  const periodEnd = periodEndOf(subscription) ?? order.period_end;
  const active = ["active", "trialing"].includes(subscription.status);
  const deleted = event.type === "customer.subscription.deleted" || subscription.status === "canceled";
  // A subscription snapshot is not a payment: an active or trialing status
  // alone never turns an order into 'paid'. Only a verified paid checkout
  // session (processCheckout) or a verified paid invoice (processRenewal)
  // grants, each checked against project, mode, buyer, order, price, period,
  // currency and amount. A snapshot here records the subscription's own state
  // (null keeps the order's existing status) and a real cancellation.
  const status = deleted ? "canceled" : active ? null : subscription.status;
  const businessId = `subscription:${subscription.id}:${status ?? "snapshot"}:${periodEnd}`;
  return await commitEvent(env, event, {
    orderId: order.id,
    updates: [{
      sql: `UPDATE orders SET status=CASE WHEN ?1 IS NULL THEN status ELSE ?1 END,tier=?2,customer_id=COALESCE(?3,customer_id),subscription_id=?4,
        invoice_id=COALESCE(?5,invoice_id),period_end=?6,project_id=?7,provider_event_created=?8
        WHERE id=?9 AND status NOT IN ('refunded','canceled') AND (provider_event_created IS NULL OR provider_event_created<=?8) AND ${EVENT_GUARD}`,
      binds: [status, order.tier, idOf(subscription.customer), subscription.id, idOf(subscription.latest_invoice), periodEnd, project, Number(event.created) || 0, order.id],
    }],
    effects: [{ id: businessId, name: null }],
  });
}

async function lookup(retrieve, path) {
  try {
    return await retrieve(path);
  } catch {
    throw new PaymentError("provider_lookup_failed", 502);
  }
}

async function verifiedCharge(env, charge, retrieve) {
  const metadata = charge.metadata ?? {};
  let order = await orderById(env, metadata.order_id);
  if (!order && metadata.order_id) throw new PaymentError("order_not_found");
  if (!order && charge.payment_intent) {
    order = await env.DB.prepare("SELECT o.*,a.email AS account_email,a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.payment_intent=?1").bind(idOf(charge.payment_intent)).first();
  }
  if (!order) order = await env.DB.prepare("SELECT o.*,a.email AS account_email,a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.payment_intent=?1 OR o.provider_ref=?1").bind(charge.id).first();
  if (!order) throw new PaymentError("order_not_found");
  const explicitProject = Object.hasOwn(metadata, "shipsite_project_id")
    ? requireProject(metadata, env)
    : null;

  let invoice = null;
  const invoiceId = idOf(charge.invoice);
  if (invoiceId && order.subscription_id) invoice = await lookup(retrieve, `/invoices/${invoiceId}`);
  const intentMatches = order.payment_intent && (idOf(charge.payment_intent) === order.payment_intent || charge.id === order.payment_intent);
  const invoiceMatches = invoice && order.subscription_id && idOf(invoice.subscription) === order.subscription_id;
  // Refund metadata is never ownership proof. A charge must match the order's
  // original PaymentIntent (or legacy charge id), or its invoice subscription.
  if (!intentMatches && !invoiceMatches) throw new PaymentError("refund_ownership_unverified");
  verifyBuyer(order, charge);
  const project = explicitProject ?? requireProject({ ...metadata, shipsite_project_id: order.project_id }, env);
  verifyOrderProject(order, project);
  if (metadata.shipsite_tier_id && metadata.shipsite_tier_id !== order.tier) throw new PaymentError("tier_mismatch");
  if (charge.currency != null && String(charge.currency).toLowerCase() !== "usd") throw new PaymentError("currency_mismatch");
  if (Number.isInteger(charge.amount) && charge.amount !== Math.round(Number(order.amount_usd) * 100)) throw new PaymentError("amount_mismatch");
  return { order, project };
}

// Renewal revenue: the first invoice (subscription_create) is checkout's own
// purchase; later invoices extend the paid period and record revenue once per
// invoice id, whichever of invoice.paid / invoice.payment_succeeded arrives.
async function processRenewal(env, event, invoice) {
  const subscriptionId = idOf(invoice.subscription);
  if (!subscriptionId || invoice.billing_reason === "subscription_create") return { ignored: true };
  const order = await env.DB.prepare(
    "SELECT o.*, a.email AS account_email, a.stripe_customer_id AS account_customer_id FROM orders o LEFT JOIN accounts a ON a.id=o.account_id WHERE o.subscription_id=?1",
  ).bind(subscriptionId).first();
  if (!order) return { ignored: true };
  const project = env.SHIPSITE_PROJECT_ID;
  verifyOrderProject(order, project);
  const customer = idOf(invoice.customer);
  const expectedCustomer = order.customer_id || order.account_customer_id;
  if (expectedCustomer && customer && expectedCustomer !== customer) throw new PaymentError("buyer_mismatch");
  if (String(invoice.currency ?? "").toLowerCase() !== "usd") throw new PaymentError("currency_mismatch");
  const amount = invoice.amount_paid;
  const tier = tierById(order.tier);
  if (!Number.isInteger(amount) || amount <= 0 || (tier && amount < tier.usd * 100)) throw new PaymentError("amount_mismatch");
  const line = invoice.lines?.data?.[0];
  const priceId = line?.pricing?.price_details?.price ?? line?.price?.id ?? null;
  if (order.price_id && priceId && priceId !== order.price_id) throw new PaymentError("price_mismatch");
  const periodEnd = line?.period?.end ? new Date(line.period.end * 1000).toISOString() : order.period_end;
  const businessId = `invoice:${invoice.id}`;
  const outcome = await commitEvent(env, event, {
    orderId: order.id,
    updates: [{
      sql: `UPDATE orders SET status='paid',invoice_id=?1,period_end=COALESCE(?2,period_end),project_id=?3,provider_event_created=?4
        WHERE id=?5 AND status NOT IN ('refunded','canceled') AND (provider_event_created IS NULL OR provider_event_created<=?4) AND ${EVENT_GUARD}`,
      binds: [invoice.id, periodEnd, project, Number(event.created) || 0, order.id],
    }],
    effects: [{ id: businessId, name: "purchase", props: { tier: order.tier, amount_usd: cents(amount), project } }],
  });
  return { ignored: false, deduped: outcome?.deduped === true };
}

async function processRefund(env, event, object, retrieve) {
  const isCharge = event.type === "charge.refunded";
  const charge = isCharge ? object : await lookup(retrieve, `/charges/${idOf(object.charge)}`);
  if (!charge?.id) throw new PaymentError("charge_not_found");
  const { order, project } = await verifiedCharge(env, charge, retrieve);
  const refunds = isCharge
    ? (charge.refunds?.data?.length ? charge.refunds.data.filter((refund) => refund.status === "succeeded") : [{ id: charge.id, amount: charge.amount_refunded, status: "succeeded" }])
    : [object];
  const updates = [];
  const effects = [];
  for (const refund of refunds) {
    if (!refund.id || (refund.status && refund.status !== "succeeded")) continue;
    const amount = Number(refund.amount ?? charge.amount_refunded ?? 0);
    const fullyRefunded = Boolean(charge.refunded) || Number(charge.amount_refunded ?? amount) >= Number(charge.amount ?? amount);
    if (fullyRefunded) {
      updates.push({
        sql: `UPDATE orders SET status='refunded',project_id=?1 WHERE id=?2 AND ${EVENT_GUARD}`,
        binds: [project, order.id],
      });
    }
    effects.push({ id: `refund:${refund.id}`, name: "refund", props: { tier: order.tier, amount_usd: cents(amount), project } });
  }
  return await commitEvent(env, event, { orderId: order.id, updates, effects });
}

export async function processStripeEvent(env, event, options = {}) {
  if (!env.DB) throw new PaymentError("storage_unavailable", 503);
  if (!event?.id || !event?.type || !event?.data?.object) throw new PaymentError("invalid_event");
  requireMode(event, env);
  const seen = await env.DB.prepare("SELECT id FROM processed_webhook_events WHERE id=?1").bind(event.id).first();
  if (seen) return { received: true, replay: true };
  let out;
  const retrieve = options.retrieve ?? ((path) => stripe(env, "GET", path));
  const object = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
      out = await processCheckout(env, event, object);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      out = await processSubscription(env, event, object);
      break;
    case "invoice.paid":
    case "invoice.payment_succeeded": {
      out = await processRenewal(env, event, object);
      if (out?.ignored) return { received: true, ignored: true };
      break;
    }
    case "charge.refunded":
    case "refund.created":
    case "refund.updated":
      out = await processRefund(env, event, object, retrieve);
      break;
    default:
      return { received: true, ignored: true };
  }
  return { received: true, replay: false, deduped: out?.deduped === true };
}

// Shared fulfillment for both entry points: /api/pay/webhook (verified with
// STRIPE_WEBHOOK_SECRET in backend/api.mjs) and the signed /api/pay/relay
// (verified by lib/shipsite-relay.mjs with OWNER_RELAY_SECRET). `event` is an
// ALREADY VERIFIED Stripe event; no signature or relay-secret check happens
// here. Dedupe is shared: processed_webhook_events (by event id) and
// payment_effects (by order/business effect id) cover both handlers, so a
// retry through either path grants once. Returns { received: true } only
// after the DB writes commit; throws or returns false on failure.
export async function fulfillStripeEvent(event, env) {
  const outcome = await processStripeEvent(env, event);
  if (!outcome?.received) return false;
  return {
    received: true,
    replay: outcome.replay === true,
    deduped: outcome.deduped === true,
    ignored: outcome.ignored === true,
  };
}
