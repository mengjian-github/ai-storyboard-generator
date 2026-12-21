import { stripe } from "./stripe.mjs";
import { stripeIds } from "./plans.mjs";

/**
 * Create the immutable local order and carry its id through the Checkout Session
 * and Subscription. The caller keeps its existing customer and intro-offer rules.
 *
 * The plan's own catalog price is the only price this function will charge:
 * unknown plans, wrong periods and missing prices are rejected here, before
 * any order row exists and before any provider request (the offline harness
 * asserts zero writes and zero network on every rejection).
 */
export async function createCheckoutSession(
  env,
  { account, tier, priceId, origin, firstTime, introCoupon },
  { createSession = (params) => stripe(env, "POST", "/checkout/sessions", params) } = {},
) {
  const invalid = (message) => Object.assign(new Error(message), { status: 400, code: "checkout_invalid" });
  if (!tier || typeof tier !== "object" || !tier.id || tier.id === "free") {
    throw invalid("unknown plan: no price for it");
  }
  if (!priceId || typeof priceId !== "string" || !priceId.trim()) {
    throw invalid("missing price for plan");
  }
  const catalogPrice = stripeIds(env)?.prices?.[tier.id];
  if (!catalogPrice) {
    throw invalid("missing price for plan");
  }
  if (priceId !== catalogPrice) {
    throw invalid("wrong period: price interval does not match the plan period");
  }
  if (!env.SHIPSITE_PROJECT_ID) throw Object.assign(new Error("project_not_configured"), { status: 503 });
  const orderId = `ord_${crypto.randomUUID()}`;
  const intro = firstTime && introCoupon && tier.intro_usd != null;
  const amountUsd = intro ? tier.intro_usd : tier.usd;
  const metadata = {
    shipsite_project_id: env.SHIPSITE_PROJECT_ID,
    shipsite_tier_id: tier.id,
    shipsite_price_id: priceId,
    order_id: orderId,
    account_id: account.id,
  };
  const createdAt = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO orders
    (id,account_id,tier,amount_usd,status,provider_ref,created_at,project_id,price_id,buyer_email,customer_id)
    VALUES (?1,?2,?3,?4,'pending',NULL,?5,?6,?7,?8,?9)`)
    .bind(orderId, account.id, tier.id, amountUsd, createdAt, env.SHIPSITE_PROJECT_ID, priceId,
      String(account.email).toLowerCase(), account.stripe_customer_id ?? null).run();

  const params = {
    mode: "subscription",
    customer: account.stripe_customer_id,
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: account.id,
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=canceled`,
    consent_collection: { promotions: "auto" },
    // The recovery link is only useful shortly after the attempt: expire the
    // session two hours after creation (Stripe allows 30 minutes to 24 hours).
    expires_at: Math.floor(Date.now() / 1000) + 2 * 60 * 60,
    after_expiration: { recovery: { enabled: true } },
    metadata,
    subscription_data: { metadata },
  };
  if (intro) params.discounts = [{ coupon: introCoupon }];

  let session;
  try {
    try {
      session = await createSession(params);
    } catch (error) {
      // Stripe rejects this optional opt-in until the merchant configures
      // promotions. Retry only that validation failure, without requesting consent.
      if (error.status !== 400 || !/consent_collection[.\[]promotions/.test(error.message)) throw error;
      const { consent_collection, ...checkoutOnly } = params;
      session = await createSession(checkoutOnly);
    }
    if (!session?.id || !session.url) throw new Error("invalid_checkout_response");
    await env.DB.prepare("UPDATE orders SET provider_session=?1,provider_ref=?1 WHERE id=?2 AND status='pending'")
      .bind(session.id, orderId).run();
  } catch (error) {
    // A provider failure must not consume the buyer's first-time offer. If the
    // provider did create a session, its signed webhook can still be retried only
    // when this local order exists, so provider errors are deliberately rethrown.
    if (!session?.id) await env.DB.prepare("DELETE FROM orders WHERE id=?1 AND status='pending'").bind(orderId).run();
    throw error;
  }
  return { orderId, session };
}
