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
CREATE TABLE IF NOT EXISTS offer_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', group_id INTEGER, pixel_id TEXT, checkout_url TEXT, page_url TEXT, notes TEXT,
  ext_ref TEXT, created_at TEXT NOT NULL, archived_at TEXT
);
CREATE TABLE IF NOT EXISTS offer_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, offer_id INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'main', name TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, product_ext TEXT, item_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_offer_items_offer ON offer_items(user_id, offer_id);
CREATE TABLE IF NOT EXISTS offer_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, offer_id INTEGER, group_id INTEGER,
  level TEXT NOT NULL, entity_id TEXT NOT NULL, entity_name TEXT, account_id TEXT
);
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0, scope TEXT, level TEXT NOT NULL DEFAULT 'campaign', conditions TEXT NOT NULL DEFAULT '[]',
  action TEXT NOT NULL, action_value REAL, period TEXT NOT NULL DEFAULT 'today', frequency TEXT NOT NULL DEFAULT '1h',
  last_run TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rule_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, rule_id INTEGER, ran_at TEXT NOT NULL,
  entity_id TEXT, entity_name TEXT, action TEXT, detail TEXT, ok INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS spend_snapshots (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, account_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL,
  spend INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, account_id, date, hour)
);
CREATE TABLE IF NOT EXISTS utmify_snapshots (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date_from TEXT NOT NULL, date_to TEXT NOT NULL, level TEXT NOT NULL,
  entity_id TEXT NOT NULL, entity_name TEXT, dashboard TEXT, spend INTEGER, revenue INTEGER, gross INTEGER, sales INTEGER, pending INTEGER,
  profit INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, date_from, date_to, level, entity_id)
);
-- Produtividade: tarefas do dia, agenda e cronometro de foco
CREATE TABLE IF NOT EXISTS prod_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
  title TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, done_at TEXT,
  item_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prod_tasks ON prod_tasks(user_id, date);
CREATE TABLE IF NOT EXISTS prod_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
  time TEXT, title TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prod_events ON prod_events(user_id, date);
CREATE TABLE IF NOT EXISTS prod_focus (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0,
  running_since TEXT, label TEXT, PRIMARY KEY (user_id, date)
);
-- Acesso remoto: aparelhos (PCs com o agente), comandos vindos do celular e o ultimo print da tela
CREATE TABLE IF NOT EXISTS remote_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  info TEXT, sessions TEXT, sessions_at TEXT, transcript TEXT, transcript_sid TEXT, open_sid TEXT, open_until TEXT, watch_until TEXT,
  awake INTEGER NOT NULL DEFAULT 1, monitor INTEGER NOT NULL DEFAULT 0, quality INTEGER NOT NULL DEFAULT 55,
  last_seen TEXT, created_at TEXT NOT NULL, UNIQUE (user_id, name)
);
CREATE TABLE IF NOT EXISTS remote_cmds (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, device_id INTEGER NOT NULL,
  kind TEXT NOT NULL, payload TEXT, status TEXT NOT NULL DEFAULT 'novo', result TEXT, created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_remote_cmds ON remote_cmds(device_id, status);
CREATE TABLE IF NOT EXISTS remote_screens (
  device_id INTEGER PRIMARY KEY, img TEXT, w INTEGER, h INTEGER, at TEXT
);
-- Reset de campanhas: dashes (nome + contas de anuncio, como os dashboards da UTMify) e o historico do que foi pausado/ligado
CREATE TABLE IF NOT EXISTS reset_dashes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, nome TEXT NOT NULL,
  contas TEXT, ordem INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reset_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, acao TEXT NOT NULL,
  escopo TEXT, total INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 0, erros TEXT, created_at TEXT NOT NULL
);
-- Social Media (Marketeiro): perfis do Instagram, retrato diario de seguidores, postagens, fila de posts e diario
CREATE TABLE IF NOT EXISTS ig_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, username TEXT, nome TEXT,
  nicho TEXT, produtos TEXT, cor TEXT, foto TEXT, seguidores INTEGER NOT NULL DEFAULT 0, seguindo INTEGER NOT NULL DEFAULT 0, posts INTEGER NOT NULL DEFAULT 0,
  insights INTEGER NOT NULL DEFAULT 0, ordem INTEGER NOT NULL DEFAULT 0, ativo INTEGER NOT NULL DEFAULT 1, sync_em TEXT, erro TEXT, created_at TEXT NOT NULL,
  UNIQUE (user_id, ig_id)
);
CREATE TABLE IF NOT EXISTS ig_seguidores (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, date TEXT NOT NULL, total INTEGER, novos INTEGER,
  PRIMARY KEY (user_id, ig_id, date)
);
CREATE TABLE IF NOT EXISTS ig_midias (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, id TEXT NOT NULL, tipo TEXT, legenda TEXT, link TEXT, thumb TEXT,
  publicado_em TEXT, likes INTEGER NOT NULL DEFAULT 0, comentarios INTEGER NOT NULL DEFAULT 0, alcance INTEGER, views INTEGER, salvos INTEGER, compart INTEGER,
  atualizado_em TEXT, PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_ig_midias ON ig_midias(user_id, ig_id, publicado_em);
CREATE TABLE IF NOT EXISTS ig_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, tipo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'agendado', agendado_para TEXT, titulo TEXT, legenda TEXT, midias TEXT, capa TEXT, referencia TEXT, notas TEXT,
  container_id TEXT, filhos TEXT, media_id TEXT, link TEXT, erro TEXT, tentativas INTEGER NOT NULL DEFAULT 0, publicado_em TEXT,
  created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ig_fila ON ig_fila(user_id, status, agendado_para);
CREATE TABLE IF NOT EXISTS ig_diario (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT, texto TEXT NOT NULL, created_at TEXT NOT NULL
);
-- Automacoes do Instagram (o "ManyChat proprio"): comentario com palavra-chave -> resposta publica + DM com botao -> link -> IA e acompanhamento
CREATE TABLE IF NOT EXISTS ig_automacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, nome TEXT NOT NULL,
  slug TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 0, palavras TEXT, posts_modo TEXT NOT NULL DEFAULT 'apos', desde TEXT,
  so_reels INTEGER NOT NULL DEFAULT 1, respostas TEXT, dm1_texto TEXT, dm1_botao TEXT, dm2_texto TEXT, dm2_botao TEXT, url TEXT, produtos TEXT,
  por_post TEXT, acomp_ativo INTEGER NOT NULL DEFAULT 1, acomp_horas REAL NOT NULL DEFAULT 2, acomp_texto TEXT, ia_ativa INTEGER NOT NULL DEFAULT 1,
  ia_contexto TEXT, ia_max INTEGER NOT NULL DEFAULT 6, created_at TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS ig_comentarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, comment_id TEXT NOT NULL,
  from_id TEXT, username TEXT, media_id TEXT, texto TEXT, acao TEXT, automacao_id INTEGER, detalhe TEXT, created_at TEXT NOT NULL,
  UNIQUE (user_id, comment_id)
);
CREATE INDEX IF NOT EXISTS idx_ig_comentarios ON ig_comentarios(user_id, ig_id, from_id, media_id);
CREATE TABLE IF NOT EXISTS ig_conversas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ig_id TEXT NOT NULL, igsid TEXT NOT NULL,
  from_id TEXT, username TEXT, automacao_id INTEGER, media_id TEXT, comment_id TEXT, etapa TEXT, ultima_interacao TEXT, dm1_em TEXT, botao_em TEXT,
  link_em TEXT, clique_em TEXT, cliques INTEGER NOT NULL DEFAULT 0, respondeu_em TEXT, acomp_para TEXT, acomp_em TEXT, ia_msgs INTEGER NOT NULL DEFAULT 0,
  assumida INTEGER NOT NULL DEFAULT 0, precisa_humano INTEGER NOT NULL DEFAULT 0, erro TEXT, created_at TEXT NOT NULL, updated_at TEXT,
  UNIQUE (user_id, ig_id, igsid)
);
CREATE INDEX IF NOT EXISTS idx_ig_conversas_acomp ON ig_conversas(acomp_para);
CREATE TABLE IF NOT EXISTS ig_mensagens (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, conversa_id INTEGER NOT NULL,
  direcao TEXT NOT NULL, tipo TEXT, texto TEXT, mid TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ig_mensagens ON ig_mensagens(user_id, conversa_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ig_mensagens_mid ON ig_mensagens(user_id, mid);
CREATE TABLE IF NOT EXISTS ig_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, automacao_id INTEGER, conversa_id INTEGER,
  media_id TEXT, tipo TEXT NOT NULL, detalhe TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ig_eventos ON ig_eventos(user_id, automacao_id, tipo);
-- Disparos > WhatsApp (API oficial): fluxo por produto e um contato por compra
CREATE TABLE IF NOT EXISTS wa_fluxos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, nome TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 0,
  produtos TEXT, modelo TEXT, idioma TEXT, msg_entrega TEXT, link_entrega TEXT, botao_entrega TEXT, msg_upsell TEXT, upsell_url TEXT, botao_upsell TEXT,
  upsell_produtos TEXT, upsell_imagem TEXT, upsell_espera INTEGER NOT NULL DEFAULT 5, created_at TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS wa_contatos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, fluxo_id INTEGER NOT NULL, order_id INTEGER,
  telefone TEXT NOT NULL, chave TEXT NOT NULL, nome TEXT, produto TEXT, etapa TEXT, wamid TEXT, isca_em TEXT, entregue_em TEXT, lida_em TEXT, respondeu_em TEXT,
  entrega_em TEXT, upsell_em TEXT, clique_em TEXT, cliques INTEGER NOT NULL DEFAULT 0, venda_em TEXT, venda_valor INTEGER, parou INTEGER NOT NULL DEFAULT 0,
  erro TEXT, teste INTEGER NOT NULL DEFAULT 0, upsell_apos TEXT, created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wa_contatos_chave ON wa_contatos(user_id, chave);
CREATE INDEX IF NOT EXISTS idx_wa_contatos_wamid ON wa_contatos(user_id, wamid);
-- Disparos > E-mail: um registro por e-mail enviado pelo Resend (eventos do webhook)
CREATE TABLE IF NOT EXISTS email_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, email_id TEXT NOT NULL, para TEXT, assunto TEXT,
  tipo TEXT, produto TEXT, enviado_em TEXT, entregue_em TEXT, aberto_em TEXT, clique_em TEXT, cliques INTEGER NOT NULL DEFAULT 0, devolvido_em TEXT, spam_em TEXT,
  created_at TEXT NOT NULL, UNIQUE (user_id, email_id)
);
CREATE INDEX IF NOT EXISTS idx_email_envios ON email_envios(user_id, created_at);
`;

// Colunas acrescentadas depois da criacao (no Supabase: supabase/schema.sql faz o mesmo com add column if not exists)
const COLUNAS_NOVAS = [
  ['insights', 'v_play INTEGER NOT NULL DEFAULT 0'], ['insights', 'v_3s INTEGER NOT NULL DEFAULT 0'],
  ['insights', 'v_75 INTEGER NOT NULL DEFAULT 0'], ['insights', 'v_thru INTEGER NOT NULL DEFAULT 0'],
  ['entities', 'ativa_em TEXT'], // ultima vez que o sync viu a campanha ligada (Reset > Reativar)
  ['ig_automacoes', 'ia_modelo TEXT'], ['ig_automacoes', 'ia_manual TEXT'], ['ig_automacoes', 'link_direto INTEGER NOT NULL DEFAULT 0'], // IA vendedora: modelo e manual do vendedor por automacao
  // funil depois do upsell 1: textos e links em wa_fluxos.depois (JSON); proximo passo e horario de cada contato
  ['wa_fluxos', 'depois TEXT'], ['wa_contatos', 'venda2_valor INTEGER'], ...['prox', 'prox_em', 'janela_em', 'lembrete_em', 'ver_em', 'downsell_em', 'down_clique_em', 'up2_em', 'up2_clique_em', 'venda2_em'].map((c) => ['wa_contatos', c + ' TEXT']),
  ['wa_fluxos', 'upsell_imagem TEXT'], ['wa_fluxos', 'upsell_espera INTEGER NOT NULL DEFAULT 5'], ['wa_contatos', 'upsell_apos TEXT'], // upsell com imagem, minutos depois da entrega
];

// Tabelas com id gerado: o INSERT nelas devolve o id (RETURNING id no Postgres)
const ID_TABLES = new Set(['users', 'meta_profiles', 'integrations', 'orders', 'expenses', 'offer_groups', 'offers', 'offer_items', 'offer_links', 'rules', 'rule_runs', 'prod_tasks', 'prod_events', 'remote_devices', 'remote_cmds', 'reset_dashes', 'reset_log', 'ig_contas', 'ig_fila', 'ig_diario',
  'ig_automacoes', 'ig_comentarios', 'ig_conversas', 'ig_mensagens', 'ig_eventos', 'wa_fluxos', 'wa_contatos', 'email_envios']);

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
  // colunas acrescentadas depois (so ADD COLUMN; se ja existir, segue)
  for (const [t, c] of COLUNAS_NOVAS) { try { lite.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); } catch {} }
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
