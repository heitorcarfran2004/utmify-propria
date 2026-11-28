'use strict';
// Banco do painel, com duas rodas:
// - Local (padrao): SQLite embutido do Node, em data/painel.db.
// - Nuvem (Vercel): Postgres do Supabase, pela funcao public.tracker_sql (ver supabase/schema.sql).
//   Liga quando existem as variaveis TRACKER_SUPABASE_URL, TRACKER_SUPABASE_KEY e TRACKER_DB_SECRET.
// As duas rodas tem a mesma interface, sempre assincrona:
//   await db.prepare(sql).get(...p) | .all(...p) | .run(...p)  -> run devolve { changes, lastInsertRowid }
//   await db.batch([[sql, params], ...])   -> varias escritas de uma vez (uma transacao por lote)
// O SQL e escrito no dialeto comum (placeholders "?", ON CONFLICT ... DO UPDATE, excluded.*).

const PG = !!(process.env.TRACKER_SUPABASE_URL && process.env.TRACKER_SUPABASE_KEY && process.env.TRACKER_DB_SECRET);

const SCHEMA_SQLITE = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL, api_token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, value TEXT, PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS meta_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, token TEXT NOT NULL, fb_user_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ad_accounts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, profile_id INTEGER, name TEXT NOT NULL,
  currency TEXT, timezone TEXT, account_status INTEGER, enabled INTEGER NOT NULL DEFAULT 0, last_sync TEXT, last_error TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS entities (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, level TEXT NOT NULL, account_id TEXT,
  campaign_id TEXT, adset_id TEXT, name TEXT, status TEXT, effective_status TEXT, daily_budget INTEGER, lifetime_budget INTEGER,
  updated_at TEXT, PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_entities_level ON entities(user_id, level);
CREATE TABLE IF NOT EXISTS insights (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, ad_id TEXT NOT NULL, adset_id TEXT,
  campaign_id TEXT, account_id TEXT, spend INTEGER NOT NULL DEFAULT 0, impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0, link_clicks INTEGER NOT NULL DEFAULT 0, lpv INTEGER NOT NULL DEFAULT 0,
  ic INTEGER NOT NULL DEFAULT 0, fb_purchases INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, date, ad_id)
);
CREATE INDEX IF NOT EXISTS idx_insights_date ON insights(user_id, date);
CREATE TABLE IF NOT EXISTS integrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, platform TEXT NOT NULL,
  name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, last_event TEXT, events INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, integration_id INTEGER,
  platform TEXT NOT NULL, external_id TEXT NOT NULL, status TEXT NOT NULL, payment_method TEXT NOT NULL DEFAULT 'other',
  amount INTEGER NOT NULL DEFAULT 0, gateway_fee INTEGER, product_id TEXT, product_name TEXT, customer_name TEXT,
  customer_email TEXT, customer_phone TEXT, utm_source TEXT, utm_campaign TEXT, utm_medium TEXT, utm_content TEXT, utm_term TEXT,
  src TEXT, sck TEXT, campaign_id TEXT, adset_id TEXT, ad_id TEXT, created_at TEXT NOT NULL, approved_at TEXT, refunded_at TEXT,
  updated_at TEXT, capi_status TEXT, raw TEXT, UNIQUE (user_id, platform, external_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(user_id, created_at);
CREATE TABLE IF NOT EXISTS products (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, name)
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
  description TEXT NOT NULL, amount INTEGER NOT NULL
);
`;

// Tabelas com id gerado: o INSERT nelas devolve o id (RETURNING id no Postgres)
const ID_TABLES = new Set(['users', 'meta_profiles', 'integrations', 'orders', 'expenses']);

let db;

if (!PG) {
  // ---------- SQLite local ----------
  const path = require('node:path');
  const fs = require('node:fs');
  const { DatabaseSync } = require('node:sqlite');
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const lite = new DatabaseSync(path.join(DATA_DIR, 'painel.db'));
  lite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;' + SCHEMA_SQLITE);
  const norm = (r) => ({ changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) });
  db = {
    mode: 'sqlite',
    prepare(sql) {
      const st = lite.prepare(sql);
      return {
        get: async (...p) => st.get(...p),
        all: async (...p) => st.all(...p),
        run: async (...p) => norm(st.run(...p)),
      };
    },
    // varias leituras de uma vez: devolve uma lista de linhas por consulta
    async multi(list) { return list.map(([sql, params = []]) => lite.prepare(sql).all(...params)); },
    async batch(stmts) {
      lite.exec('BEGIN');
      try {
        for (const [sql, params = []] of stmts) lite.prepare(sql).run(...params);
        lite.exec('COMMIT');
      } catch (e) { lite.exec('ROLLBACK'); throw e; }
    },
  };
} else {
  // ---------- Postgres do Supabase (via RPC) ----------
  const URL_RPC = process.env.TRACKER_SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/rpc/tracker_sql';
  const KEY = process.env.TRACKER_SUPABASE_KEY;
  const SECRET = process.env.TRACKER_DB_SECRET;

  // Valor JS -> literal SQL. Strings entre aspas simples com as aspas dobradas
  // (standard_conforming_strings = on no Supabase, entao a barra invertida e um caractere comum).
  const lit = (v) => {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
    return "'" + String(v).replace(/\u0000/g, '').replace(/'/g, "''") + "'";
  };
  // Troca cada ? (fora de string) pelo literal correspondente
  function inline(sql, params) {
    // LIKE do SQLite ignora maiusculas; no Postgres isso e ILIKE (troca so no SQL, nunca nos valores)
    sql = sql.replace(/\sLIKE\s/g, ' ILIKE ');
    let i = 0, out = '', q = false;
    for (let k = 0; k < sql.length; k++) {
      const ch = sql[k];
      if (ch === "'") { q = !q; out += ch; continue; }
      if (ch === '?' && !q) {
        if (i >= params.length) throw new Error('Faltou parametro no SQL: ' + sql.slice(0, 80));
        out += lit(params[i++]);
        continue;
      }
      out += ch;
    }
    if (i !== params.length) throw new Error('Sobrou parametro no SQL: ' + sql.slice(0, 80));
    return out;
  }
  function withReturning(sql) {
    const m = sql.match(/^\s*INSERT\s+INTO\s+(\w+)/i);
    if (m && ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(sql)) return sql + ' RETURNING id';
    return sql;
  }
  async function rpc(qs) {
    const r = await fetch(URL_RPC, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: SECRET, qs }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error('Banco: ' + (j?.message || r.status));
    return j;
  }
  db = {
    mode: 'postgres',
    prepare(sql) {
      return {
        get: async (...p) => (await rpc([inline(sql, p)]))[0][0],
        all: async (...p) => (await rpc([inline(sql, p)]))[0],
        run: async (...p) => {
          const res = (await rpc([inline(withReturning(sql), p)]))[0];
          if (Array.isArray(res)) return { changes: res.length, lastInsertRowid: res[0] ? Number(res[0].id) : 0 };
          return { changes: Number(res?.changes || 0), lastInsertRowid: 0 };
        },
      };
    },
    // varias leituras numa chamada so (uma ida ao banco)
    async multi(list) { return rpc(list.map(([sql, params = []]) => inline(sql, params))); },
    // ate 150 escritas por chamada (cada chamada e uma transacao no banco)
    async batch(stmts) {
      for (let i = 0; i < stmts.length; i += 150) {
        await rpc(stmts.slice(i, i + 150).map(([sql, params = []]) => inline(sql, params)));
      }
    },
  };
}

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
  fx_usd_fixed: '',        // cotacao fixa do dolar (vazio = cotacao do dia)
  fx_markup_pct: '3.5',    // acrescimo sobre a cotacao (IOF + spread do cartao)
  fx_cache_usd: '',        // ultima cotacao buscada: "taxa|timestamp" (evita buscar na internet a cada funcao nova na Vercel)
};

async function getSettings(userId) {
  const rows = await db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId);
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

async function setSetting(userId, key, value) {
  await db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value')
    .run(userId, key, value == null ? null : String(value));
}

module.exports = { db, getSettings, setSetting, DEFAULT_SETTINGS, PG };
