CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, account_id TEXT, expires_at TEXT);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, account_id TEXT, tier TEXT, amount_usd REAL, status TEXT, provider_ref TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS processed_webhook_events (id TEXT PRIMARY KEY, processed_at TEXT);
CREATE TABLE IF NOT EXISTS contact_submissions (id TEXT PRIMARY KEY, email TEXT, message TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS email_signups (id TEXT PRIMARY KEY, email TEXT, consent INTEGER, created_at TEXT);
CREATE TABLE IF NOT EXISTS usage_daily (day TEXT, key TEXT, count INTEGER, PRIMARY KEY (day, key));
