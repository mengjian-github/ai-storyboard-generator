-- Extends the existing orders entitlement source of truth. No relay configuration
-- or credentials are stored here; the receiver remains dormant without its secret.
ALTER TABLE orders ADD COLUMN project_id TEXT;
ALTER TABLE orders ADD COLUMN price_id TEXT;
ALTER TABLE orders ADD COLUMN buyer_email TEXT;
ALTER TABLE orders ADD COLUMN provider_session TEXT;
ALTER TABLE orders ADD COLUMN provider_event_created INTEGER;

-- Event claims make each delivery atomic. Business claims are shared by the
-- direct webhook and relay, so different event ids cannot repeat a purchase or
-- refund effect. Both are committed with the entitlement update itself.
CREATE TABLE payment_effects (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  order_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX payment_effects_event ON payment_effects(event_id);
CREATE INDEX payment_effects_order ON payment_effects(order_id);
CREATE INDEX orders_provider_session ON orders(provider_session);
