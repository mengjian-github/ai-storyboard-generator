-- Selling enabled (owner connected Google sign-in and Stripe, 2026-12-17).
-- Kit session contract: shipsite_session cookie carries the token, only its hash is stored.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE,
  user_sub TEXT,
  user_email TEXT,
  user_name TEXT,
  user_picture TEXT,
  account_id TEXT,
  expires_at TEXT
);
ALTER TABLE accounts ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE orders ADD COLUMN subscription_id TEXT;
ALTER TABLE orders ADD COLUMN customer_id TEXT;
ALTER TABLE orders ADD COLUMN payment_intent TEXT;
ALTER TABLE orders ADD COLUMN invoice_id TEXT;
ALTER TABLE orders ADD COLUMN period_end TEXT;
CREATE INDEX IF NOT EXISTS orders_account ON orders (account_id, status);
CREATE INDEX IF NOT EXISTS orders_subscription ON orders (subscription_id);
CREATE INDEX IF NOT EXISTS orders_payment_intent ON orders (payment_intent);
-- Metered allowance usage per account per calendar month.
CREATE TABLE IF NOT EXISTS shipsite_usage (
  account_id TEXT,
  period TEXT,
  name TEXT,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, period, name)
);
