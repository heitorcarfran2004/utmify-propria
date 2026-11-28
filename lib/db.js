'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'painel.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  api_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS meta_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token TEXT NOT NULL,
  fb_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_accounts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  profile_id INTEGER,
  name TEXT NOT NULL,
  currency TEXT,
  timezone TEXT,
  account_status INTEGER,
  enabled INTEGER NOT NULL DEFAULT 0,
  last_sync TEXT,
  last_error TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS entities (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  level TEXT NOT NULL,
  account_id TEXT,
  campaign_id TEXT,
  adset_id TEXT,
  name TEXT,
  status TEXT,
  effective_status TEXT,
  daily_budget INTEGER,
  lifetime_budget INTEGER,
  updated_at TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_entities_level ON entities(user_id, level);

CREATE TABLE IF NOT EXISTS insights (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  adset_id TEXT,
  campaign_id TEXT,
  account_id TEXT,
  spend INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  link_clicks INTEGER NOT NULL DEFAULT 0,
  lpv INTEGER NOT NULL DEFAULT 0,
  ic INTEGER NOT NULL DEFAULT 0,
  fb_purchases INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date, ad_id)
);
CREATE INDEX IF NOT EXISTS idx_insights_date ON insights(user_id, date);

CREATE TABLE IF NOT EXISTS integrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  last_event TEXT,
  events INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  integration_id INTEGER,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  status TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'other',
  amount INTEGER NOT NULL DEFAULT 0,
  gateway_fee INTEGER,
  product_id TEXT,
  product_name TEXT,
  customer_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  utm_medium TEXT,
  utm_content TEXT,
  utm_term TEXT,
  src TEXT,
  sck TEXT,
  campaign_id TEXT,
  adset_id TEXT,
  ad_id TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  refunded_at TEXT,
  updated_at TEXT,
  capi_status TEXT,
  raw TEXT,
  UNIQUE (user_id, platform, external_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(user_id, created_at);

CREATE TABLE IF NOT EXISTS products (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cost INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, name)
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL
);
`);

const DEFAULT_SETTINGS = {
  tax_pct: '0',            // imposto sobre faturamento bruto (%)
  ad_tax_pct: '0',         // imposto cobrado sobre o gasto em anuncios (%)
  tz_offset: '-3',         // fuso horario (Brasilia)
  public_url: '',          // URL publica usada nos links de webhook
  currency: 'BRL',
  capi_enabled: '0',
  pixel_id: '',
  capi_token: '',
  gateway_fees: '{}',      // { plataforma: { pct, fixed } } quando o webhook nao informa a taxa
};

function getSettings(userId) {
  const rows = db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId);
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function setSetting(userId, key, value) {
  db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value')
    .run(userId, key, value == null ? null : String(value));
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { db, getSettings, setSetting, tx, DEFAULT_SETTINGS };
