'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, getSettings, setSetting, DEFAULT_SETTINGS } = require('./lib/db');
const meta = require('./lib/meta');
const { PLATFORMS, normalizeOrder } = require('./lib/parsers');
const { upsertOrder, sendPurchaseToCapi } = require('./lib/orders');
const metrics = require('./lib/metrics');
const ofertas = require('./lib/ofertas');
const prod = require('./lib/produtividade');
const appsMembros = require('./lib/apps');
const remoto = require('./lib/remoto');
const reset = require('./lib/reset');
const social = require('./lib/social');
const igauto = require('./lib/igauto');
const disparos = require('./lib/disparos');
const entregador = require('./lib/entregador');
const emails = require('./lib/emails');
const regras = require('./lib/regras');
const demo = require('./lib/demo');
const marca = require('./lib/marca');

const PORT = Number(process.env.PORT) || Number(marca.porta) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

// ---------- utilidades ----------
const randomToken = (n = 24) => crypto.randomBytes(n).toString('hex');
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  const test = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}
function send(res, code, data, headers = {}) {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': typeof data === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...headers });
  res.end(body);
}
class HttpError extends Error { constructor(code, msg) { super(msg); this.status = code; } }
function readBody(req) {
  // Na Vercel o corpo pode ja vir lido em req.body
  let b;
  try { b = req.body; } catch { b = undefined; }
  if (b !== undefined && b !== null) {
    if (Buffer.isBuffer(b) || typeof b === 'string') {
      const raw = b.toString('utf8');
      if (!raw) return Promise.resolve({});
      try { return Promise.resolve(JSON.parse(raw)); } catch { try { return Promise.resolve(formToObject(raw)); } catch { return Promise.resolve({ raw }); } }
    }
    if (typeof b === 'object') return Promise.resolve(b);
  }
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 5e6) { reject(new HttpError(413, 'Payload muito grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const type = req.headers['content-type'] || '';
      if (!raw) return resolve({});
      try {
        if (type.includes('application/x-www-form-urlencoded')) return resolve(formToObject(raw));
        return resolve(JSON.parse(raw));
      } catch {
        try { return resolve(formToObject(raw)); } catch { return resolve({ raw }); }
      }
    });
    req.on('error', reject);
  });
}
// Corpo cru (bytes exatos), para conferir a assinatura do webhook da Meta. Se a plataforma ja leu o corpo, devolve null
function readRaw(req) {
  return new Promise((resolve) => {
    if (req.readableEnded || req.complete === true && !req.readable) return resolve(null);
    const chunks = []; let size = 0;
    const t = setTimeout(() => resolve(chunks.length ? Buffer.concat(chunks) : null), 3000);
    req.on('data', (c) => { size += c.length; if (size <= 5e6) chunks.push(c); });
    req.on('end', () => { clearTimeout(t); resolve(Buffer.concat(chunks)); });
    req.on('error', () => { clearTimeout(t); resolve(null); });
  });
}
// a[b][c]=1 -> { a: { b: { c: '1' } } }
function formToObject(raw) {
  const out = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    const keys = k.split(/[[\]]+/).filter(Boolean);
    let o = out;
    keys.forEach((key, i) => { if (i === keys.length - 1) o[key] = v; else o = o[key] = (typeof o[key] === 'object' ? o[key] : {}); });
  }
  return out;
}
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
async function currentUser(req) {
  const t = cookies(req).sid;
  if (!t) return null;
  const s = await db.prepare('SELECT u.id, u.name, u.email, u.api_token, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(t);
  if (!s || s.expires < Date.now()) return null;
  return s;
}
async function baseUrl(req, userId) {
  const s = userId ? await getSettings(userId) : {};
  if (s.public_url) return s.public_url.replace(/\/+$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
async function localToday(userId) {
  const off = Number((await getSettings(userId)).tz_offset) || -3;
  return new Date(Date.now() + off * 3600e3).toISOString().slice(0, 10);
}
async function period(q, userId) {
  const today = await localToday(userId);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(q.get('from') || '') ? q.get('from') : today;
  const to = re.test(q.get('to') || '') ? q.get('to') : from;
  return from <= to ? { from, to } : { from: to, to: from };
}

// ---------- rotas ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  // token: true = aceita tambem o cabecalho x-api-token (scripts, como o do Cadastrador)
  // raw: true = o handler le o corpo cru (webhook da Meta, que vem assinado)
  routes.push({ method, re, keys, handler, auth: opts.auth !== false, token: !!opts.token, raw: !!opts.raw });
};

// Autenticacao
route('POST', '/api/auth/register', async (req, res, { body }) => {
  const { name, email, password } = body;
  if (!name || !email || !password || password.length < 6) throw new HttpError(400, 'Preencha nome, e-mail e uma senha com pelo menos 6 caracteres.');
  if (!marca.cadastro_aberto && (await db.prepare('SELECT 1 FROM users LIMIT 1').get())) throw new HttpError(403, 'O cadastro está fechado neste painel. Para liberar, mude cadastro_aberto para true no marca.json.');
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email.toLowerCase())) throw new HttpError(400, 'Já existe uma conta com este e-mail.');
  const r = await db.prepare('INSERT INTO users (name, email, pass_hash, api_token, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(name.trim(), email.toLowerCase().trim(), hashPassword(password), randomToken(20), new Date().toISOString());
  return login(res, Number(r.lastInsertRowid));
}, { auth: false });

route('POST', '/api/auth/login', async (req, res, { body }) => {
  const u = await db.prepare('SELECT * FROM users WHERE email = ?').get(String(body.email || '').toLowerCase().trim());
  if (!u || !checkPassword(String(body.password || ''), u.pass_hash)) throw new HttpError(401, 'E-mail ou senha incorretos.');
  return login(res, u.id);
}, { auth: false });

async function login(res, userId) {
  const token = randomToken(32);
  const days = 365; // login dura 1 ano (web app no celular fica sempre logado)
  await db.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)').run(token, userId, Date.now() + days * 86400e3);
  send(res, 200, { ok: true }, { 'Set-Cookie': `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${days * 86400}` });
}

// Web app (tela inicial do celular): manifesto com o nome e a cor do marca.json
route('GET', '/manifest.webmanifest', async (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify({
    name: marca.nome, short_name: marca.nome_curto || marca.nome.split(' ').slice(0, 2).join(' '), description: marca.slogan || '',
    id: '/', start_url: '/#/aovivo', scope: '/', display: 'standalone', orientation: 'portrait', lang: 'pt-BR',
    background_color: '#141414', theme_color: '#141414',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }));
}, { auth: false });

route('POST', '/api/auth/logout', async (req, res) => {
  await db.prepare('DELETE FROM sessions WHERE token = ?').run(cookies(req).sid || '');
  send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
}, { auth: false });

route('GET', '/api/auth/me', async (req, res, { user }) => {
  const hasUsers = !!(await db.prepare('SELECT 1 FROM users LIMIT 1').get());
  const cadastro = !hasUsers || marca.cadastro_aberto;
  if (!user) return send(res, 200, { user: null, hasUsers, cadastro });
  send(res, 200, { user: { id: user.id, name: user.name, email: user.email }, hasUsers, cadastro });
}, { auth: false });

route('POST', '/api/user/password', async (req, res, { user, body }) => {
  const u = await db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(user.id);
  if (!checkPassword(String(body.current || ''), u.pass_hash)) throw new HttpError(400, 'Senha atual incorreta.');
  if (!body.password || body.password.length < 6) throw new HttpError(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
  await db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(body.password), user.id);
  send(res, 200, { ok: true });
});

route('PUT', '/api/user', async (req, res, { user, body }) => {
  if (body.name) await db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(body.name).trim(), user.id);
  send(res, 200, { ok: true });
});

route('POST', '/api/user/api-token', async (req, res, { user }) => {
  const t = randomToken(20);
  await db.prepare('UPDATE users SET api_token = ? WHERE id = ?').run(t, user.id);
  send(res, 200, { api_token: t });
});

// Configuracoes
route('GET', '/api/settings', async (req, res, { user }) => {
  const s = await getSettings(user.id);
  send(res, 200, { ...s, capi_token: s.capi_token ? '••••' + s.capi_token.slice(-4) : '', api_token: user.api_token, base_url: await baseUrl(req, user.id), platforms: PLATFORMS });
});
route('PUT', '/api/settings', async (req, res, { user, body }) => {
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (!(k in body)) continue;
    if (k === 'capi_token' && String(body[k]).startsWith('••••')) continue;
    const v = k === 'gateway_fees' && typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k];
    await setSetting(user.id, k, v);
  }
  send(res, 200, { ok: true });
});

// Cambio usado nas contas em outra moeda
route('GET', '/api/fx', async (req, res, { user }) => {
  const set = await getSettings(user.id);
  const cambio = require('./lib/cambio');
  const [usd, eur, usado] = await Promise.all([cambio.mercado('USD', set, user.id), cambio.mercado('EUR', set, user.id), cambio.fator('USD', set, user.id)]);
  send(res, 200, { usd_mercado: usd, eur_mercado: eur, usd_usado: usado, fx_usd_fixed: set.fx_usd_fixed, fx_markup_pct: set.fx_markup_pct });
});

// Dashboard e campanhas
route('GET', '/api/dashboard', async (req, res, { user, query }) => {
  send(res, 200, await metrics.dashboard(user.id, { ...(await period(query, user.id)), account: query.get('account') || 'all' }));
});
// Resumo da Oferta: o resumo acima filtrado por uma oferta (unit = g<ID> ou o<ID>; vazio = a que mais faturou)
route('GET', '/api/resumo-oferta', async (req, res, { user, query }) => {
  send(res, 200, await ofertas.resumoOferta(user.id, { ...(await period(query, user.id)), account: query.get('account') || 'all', unit: query.get('unit') }));
});
route('GET', '/api/campaigns', async (req, res, { user, query }) => {
  const level = ['account', 'campaign', 'adset', 'ad'].includes(query.get('level')) ? query.get('level') : 'campaign';
  const parents = (query.get('parents') || '').split(',').filter(Boolean);
  send(res, 200, await metrics.campaigns(user.id, { ...(await period(query, user.id)), account: query.get('account') || 'all', level, parents }));
});

// Meta Ads
route('GET', '/api/meta/profiles', async (req, res, { user }) => {
  const profiles = await db.prepare('SELECT id, name, fb_user_id, created_at FROM meta_profiles WHERE user_id = ?').all(user.id);
  send(res, 200, { profiles });
}, { token: true });
route('POST', '/api/meta/profiles', async (req, res, { user, body }) => {
  const token = String(body.token || '').trim();
  if (!token) throw new HttpError(400, 'Informe o token de acesso.');
  let info;
  try { info = await meta.fetchProfile(token); } catch (e) { throw new HttpError(400, `Token inválido: ${e.message}`); }
  const existing = await db.prepare('SELECT id FROM meta_profiles WHERE user_id = ? AND fb_user_id = ?').get(user.id, info.me.id);
  let id;
  if (existing) { await db.prepare('UPDATE meta_profiles SET token = ?, name = ? WHERE id = ?').run(token, info.me.name, existing.id); id = existing.id; }
  else id = Number((await db.prepare('INSERT INTO meta_profiles (user_id, name, token, fb_user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(user.id, info.me.name, token, info.me.id, new Date().toISOString())).lastInsertRowid);
  await meta.saveAccounts(user.id, id, info.accounts);
  send(res, 200, { ok: true, profile: { id, name: info.me.name }, accounts: info.accounts.length });
}, { token: true });
route('DELETE', '/api/meta/profiles/:id', async (req, res, { user, params }) => {
  await db.prepare('UPDATE ad_accounts SET enabled = 0, profile_id = NULL WHERE user_id = ? AND profile_id = ?').run(user.id, params.id);
  await db.prepare('DELETE FROM meta_profiles WHERE user_id = ? AND id = ?').run(user.id, params.id);
  send(res, 200, { ok: true });
});
route('GET', '/api/meta/accounts', async (req, res, { user }) => {
  const accounts = await db.prepare(`SELECT a.id, a.name, a.currency, a.timezone, a.account_status, a.enabled, a.last_sync, a.last_error, a.profile_id, p.name AS profile_name
    FROM ad_accounts a LEFT JOIN meta_profiles p ON p.id = a.profile_id WHERE a.user_id = ? ORDER BY a.enabled DESC, a.name`).all(user.id);
  send(res, 200, { accounts });
}, { token: true });
route('PUT', '/api/meta/accounts/:id', async (req, res, { user, params, body }) => {
  await db.prepare('UPDATE ad_accounts SET enabled = ? WHERE user_id = ? AND id = ?').run(body.enabled ? 1 : 0, user.id, decodeURIComponent(params.id));
  send(res, 200, { ok: true });
}, { token: true });
route('POST', '/api/meta/sync', async (req, res, { user, body }) => {
  const days = Math.min(90, Math.max(1, Number(body.days) || 7));
  send(res, 200, await meta.syncUser(user.id, days));
}, { token: true });
route('POST', '/api/meta/entity/:id/status', async (req, res, { user, params, body }) => {
  try { await meta.setStatus(user.id, params.id, body.status); } catch (e) { throw new HttpError(400, e.message); }
  send(res, 200, { ok: true });
});
route('POST', '/api/meta/entity/:id/budget', async (req, res, { user, params, body }) => {
  try { await meta.setBudget(user.id, params.id, Number(body.daily_budget)); } catch (e) { throw new HttpError(400, e.message); }
  send(res, 200, { ok: true });
});

// Vendas
async function ordersQuery(user, query) {
  const { from, to } = await period(query, user.id);
  const c = await metrics.ctx(user.id, from, to);
  const where = ['user_id = ?', 'created_at >= ?', 'created_at < ?'];
  const params = [user.id, c.startISO, c.endISO];
  const status = query.get('status');
  if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
  const method = query.get('method');
  if (method && method !== 'all') { where.push('payment_method = ?'); params.push(method); }
  const q = (query.get('q') || '').trim();
  if (q) {
    where.push('(external_id LIKE ? OR customer_name LIKE ? OR customer_email LIKE ? OR product_name LIKE ? OR utm_campaign LIKE ? OR utm_content LIKE ?)');
    params.push(...Array(6).fill(`%${q}%`));
  }
  return { c, sql: `FROM orders WHERE ${where.join(' AND ')}`, params };
}
route('GET', '/api/orders', async (req, res, { user, query }) => {
  const { c, sql, params } = await ordersQuery(user, query);
  const page = Math.max(1, Number(query.get('page')) || 1);
  const per = 50;
  const total = Number((await db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...params)).n);
  const rows = await db.prepare(`SELECT id, platform, external_id, status, payment_method, amount, gateway_fee, product_name, customer_name, customer_email, customer_phone,
    utm_source, utm_campaign, utm_medium, utm_content, utm_term, src, sck, campaign_id, adset_id, ad_id, created_at, approved_at, capi_status ${sql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, per, (page - 1) * per);
  for (const r of rows) { r.fee = metrics.feeOf(c, r); r.net = r.amount - r.fee; }
  send(res, 200, { rows, total, page, pages: Math.max(1, Math.ceil(total / per)) });
});
route('GET', '/api/orders.csv', async (req, res, { user, query }) => {
  const { c, sql, params } = await ordersQuery(user, query);
  const rows = await db.prepare(`SELECT * ${sql} ORDER BY created_at DESC`).all(...params);
  const cols = ['created_at', 'platform', 'external_id', 'status', 'payment_method', 'amount', 'fee', 'net', 'product_name', 'customer_name', 'customer_email', 'customer_phone', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.join(';')];
  for (const r of rows) {
    r.fee = metrics.feeOf(c, r); r.net = r.amount - r.fee;
    lines.push(cols.map((k) => (['amount', 'fee', 'net'].includes(k) ? (r[k] / 100).toFixed(2).replace('.', ',') : esc(k === 'created_at' ? c.local(r[k]).toISOString().slice(0, 19).replace('T', ' ') : r[k]))).join(';'));
  }
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="vendas.csv"' });
  res.end('﻿' + lines.join('\n'));
});

// Integracoes (webhooks)
route('GET', '/api/integrations', async (req, res, { user }) => {
  const base = await baseUrl(req, user.id);
  const rows = (await db.prepare('SELECT * FROM integrations WHERE user_id = ? ORDER BY id DESC').all(user.id))
    .map((r) => ({ ...r, url: `${base}/webhook/${r.token}`, platform_name: PLATFORMS[r.platform] || r.platform }));
  send(res, 200, { integrations: rows, platforms: PLATFORMS });
}, { token: true });
route('POST', '/api/integrations', async (req, res, { user, body }) => {
  if (!PLATFORMS[body.platform]) throw new HttpError(400, 'Plataforma inválida.');
  await db.prepare('INSERT INTO integrations (user_id, platform, name, token, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(user.id, body.platform, String(body.name || PLATFORMS[body.platform]).trim(), randomToken(16), new Date().toISOString());
  send(res, 200, { ok: true });
}, { token: true });
route('DELETE', '/api/integrations/:id', async (req, res, { user, params }) => {
  await db.prepare('DELETE FROM integrations WHERE user_id = ? AND id = ?').run(user.id, params.id);
  send(res, 200, { ok: true });
});

// Produtos (custos) e despesas
route('GET', '/api/products', async (req, res, { user }) => {
  const rows = await db.prepare(`SELECT o.product_name AS name, COUNT(*) AS sales, COALESCE(MAX(p.cost), 0) AS cost FROM orders o
    LEFT JOIN products p ON p.user_id = o.user_id AND p.name = o.product_name WHERE o.user_id = ? AND o.status = 'approved' GROUP BY o.product_name
    UNION SELECT name, 0, cost FROM products WHERE user_id = ? AND name NOT IN (SELECT product_name FROM orders WHERE user_id = ? AND status = 'approved' AND product_name IS NOT NULL)
    ORDER BY sales DESC`).all(user.id, user.id, user.id);
  send(res, 200, { products: rows });
});
route('PUT', '/api/products', async (req, res, { user, body }) => {
  const sql = 'INSERT INTO products (user_id, name, cost) VALUES (?, ?, ?) ON CONFLICT(user_id, name) DO UPDATE SET cost = excluded.cost';
  await db.batch((body.products || []).filter((p) => p.name).map((p) => [sql, [user.id, String(p.name), Math.max(0, Math.round(Number(p.cost) || 0))]]));
  send(res, 200, { ok: true });
});
route('GET', '/api/expenses', async (req, res, { user }) => {
  send(res, 200, { expenses: await db.prepare('SELECT * FROM expenses WHERE user_id = ? ORDER BY date DESC LIMIT 500').all(user.id) });
});
route('POST', '/api/expenses', async (req, res, { user, body }) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') || !body.description || !(Number(body.amount) > 0)) throw new HttpError(400, 'Preencha data, descrição e valor.');
  await db.prepare('INSERT INTO expenses (user_id, date, description, amount) VALUES (?, ?, ?, ?)').run(user.id, body.date, String(body.description), Math.round(Number(body.amount)));
  send(res, 200, { ok: true });
});
route('DELETE', '/api/expenses/:id', async (req, res, { user, params }) => {
  await db.prepare('DELETE FROM expenses WHERE user_id = ? AND id = ?').run(user.id, params.id);
  send(res, 200, { ok: true });
});

// ---------- Produtividade: tarefas do dia, agenda e cronometro de foco ----------
route('GET', '/api/apps', async (req, res, { user, query }) => send(res, 200, await appsMembros.painel(user.id, query.get('dias'))));
route('GET', '/api/apps/detalhe', async (req, res, { user, query }) => send(res, 200, await appsMembros.detalhe(user.id, query.get('app'), query.get('dias'))));
route('GET', '/api/prod', async (req, res, { user, query }) => send(res, 200, await prod.estado(user.id, query.get('date'))));
route('POST', '/api/prod/tarefas', async (req, res, { user, body }) => send(res, 200, await prod.novaTarefa(user.id, body)));
route('PUT', '/api/prod/tarefas/:id', async (req, res, { user, params, body }) => send(res, 200, await prod.editaTarefa(user.id, Number(params.id), body)));
route('DELETE', '/api/prod/tarefas/:id', async (req, res, { user, params }) => send(res, 200, await prod.apagaTarefa(user.id, Number(params.id))));
route('POST', '/api/prod/atrasadas', async (req, res, { user }) => send(res, 200, await prod.trazAtrasadas(user.id)));
route('POST', '/api/prod/agenda', async (req, res, { user, body }) => send(res, 200, await prod.novoEvento(user.id, body)));
route('DELETE', '/api/prod/agenda/:id', async (req, res, { user, params }) => send(res, 200, await prod.apagaEvento(user.id, Number(params.id))));
route('POST', '/api/prod/foco', async (req, res, { user, body }) => send(res, 200, await prod.foco(user.id, body)));

// Reset de campanhas (Gestao de Trafego): desativa as do dia e religa as de ontem, por dash ou todas
route('GET', '/api/reset', async (req, res, { user }) => send(res, 200, await reset.estado(user.id)));
route('POST', '/api/reset/executar', async (req, res, { user, body }) => send(res, 200, await reset.executar(user.id, body)));
route('PUT', '/api/reset/dashes', async (req, res, { user, body }) => send(res, 200, await reset.salvarDashes(user.id, body)));

// Social Media (Marketeiro): os Instagrams da casa. O Marketeiro (PC, x-api-token) manda perfis, posts e diario; o cron publica
route('GET', '/api/social', async (req, res, { user }) => send(res, 200, await social.painel(user.id)), { token: true });
route('GET', '/api/social/conta', async (req, res, { user, query }) => send(res, 200, await social.relatorio(user.id, query.get('ig'))), { token: true });
route('GET', '/api/social/visiveis', async (req, res, { user }) => send(res, 200, { perfis: await social.perfisVisiveis(user.id) }), { token: true });
route('POST', '/api/social/contas', async (req, res, { user, body }) => send(res, 200, await social.salvarContas(user.id, body)), { token: true });
route('POST', '/api/social/token', async (req, res, { user, body }) => send(res, 200, await social.salvarToken(user.id, body)), { token: true });
route('POST', '/api/social/sync', async (req, res, { user, body }) => send(res, 200, { sync: await social.sincronizar(user.id, { forcar: true, igId: body.ig_id || null }) }), { token: true });
route('POST', '/api/social/fila', async (req, res, { user, body }) => send(res, 200, await social.novoItem(user.id, body)), { token: true });
route('PUT', '/api/social/fila/:id', async (req, res, { user, params, body }) => send(res, 200, await social.mexeItem(user.id, Number(params.id), body)), { token: true });
route('POST', '/api/social/diario', async (req, res, { user, body }) => send(res, 200, await social.diario(user.id, body)), { token: true });

// Acesso remoto: o celular (sessao) manda comandos; o agente do PC (x-api-token) busca e responde
route('GET', '/api/remoto', async (req, res, { user, query }) => send(res, 200, await remoto.estado(user.id, query)));
route('POST', '/api/remoto/comando', async (req, res, { user, body }) => send(res, 200, await remoto.comando(user.id, body)));
route('POST', '/api/remoto/ajustes', async (req, res, { user, body }) => send(res, 200, await remoto.ajustes(user.id, body)));
route('DELETE', '/api/remoto/aparelhos/:id', async (req, res, { user, params }) => send(res, 200, await remoto.removeAparelho(user.id, params.id)));
route('GET', '/api/remoto/tela', async (req, res, { user, query }) => send(res, 200, await remoto.tela(user.id, query), { 'Cache-Control': 'no-store' }));
route('POST', '/api/remoto/agente/ping', async (req, res, { user, body }) => send(res, 200, await remoto.ping(user.id, body)), { token: true });
route('POST', '/api/remoto/agente/tela', async (req, res, { user, body }) => send(res, 200, await remoto.agenteTela(user.id, body)), { token: true });

// ---------- Gestao de ofertas, trafego, ao vivo, funil, saude, criativos, regras ----------
const unitQ = (q) => (/^(all|[go]\d+|none)$/.test(q.get('unit') || '') ? q.get('unit') : 'all');
route('GET', '/api/ofertas', async (req, res, { user, query }) => {
  send(res, 200, await ofertas.listaOfertas(user.id, await period(query, user.id)));
});
route('GET', '/api/ofertas/catalogo', async (req, res, { user }) => {
  const [cat, produtos, alvos] = await Promise.all([ofertas.catalogo(user.id), ofertas.produtosVistos(user.id), ofertas.alvosMeta(user.id)]);
  send(res, 200, { ...cat, produtos, ...alvos });
}, { token: true });
route('POST', '/api/ofertas', async (req, res, { user, body }) => send(res, 200, await ofertas.salvarOferta(user.id, body)), { token: true });
route('PUT', '/api/ofertas/:id', async (req, res, { user, params, body }) => send(res, 200, await ofertas.salvarOferta(user.id, body, Number(params.id))), { token: true });
route('POST', '/api/ofertas/:id/arquivar', async (req, res, { user, params, body }) => { await ofertas.arquivarOferta(user.id, Number(params.id), body.arquivar !== false); send(res, 200, { ok: true }); });
route('POST', '/api/ofertas/:id/separar', async (req, res, { user, params }) => { await ofertas.separarOferta(user.id, Number(params.id)); send(res, 200, { ok: true }); });
route('POST', '/api/unidades/:key/status', async (req, res, { user, params, body }) => { await ofertas.setStatusOferta(user.id, params.key, body.status); send(res, 200, { ok: true }); }, { token: true });
route('PUT', '/api/unidades/:key/vinculos', async (req, res, { user, params, body }) => send(res, 200, await ofertas.salvarVinculos(user.id, params.key, body.links)), { token: true });
route('GET', '/api/geral', async (req, res, { user, query }) => send(res, 200, await ofertas.geral(user.id, { ...(await period(query, user.id)), unit: unitQ(query) })));
route('GET', '/api/trafego', async (req, res, { user, query }) => send(res, 200, await ofertas.trafego(user.id, { ...(await period(query, user.id)), unit: query.get('unit') })));
route('GET', '/api/aovivo', async (req, res, { user, query }) => send(res, 200, await ofertas.aoVivo(user.id, { unit: unitQ(query) })));
route('GET', '/api/funil', async (req, res, { user, query }) => send(res, 200, await ofertas.funil(user.id, await period(query, user.id))));
route('GET', '/api/saude', async (req, res, { user, query }) => send(res, 200, await ofertas.saude(user.id, await period(query, user.id))));
route('GET', '/api/saude/oferta', async (req, res, { user, query }) => send(res, 200, await ofertas.saudeOferta(user.id, { ...(await period(query, user.id)), unit: query.get('unit') })));
route('GET', '/api/criativos', async (req, res, { user, query }) => send(res, 200, await ofertas.criativos(user.id, { ...(await period(query, user.id)), unit: unitQ(query) })));
route('GET', '/api/trackeamento', async (req, res, { user, query }) => send(res, 200, await ofertas.trackeamento(user.id, { ...(await period(query, user.id)), publicUrl: await baseUrl(req, user.id) })));
route('GET', '/api/regras', async (req, res, { user }) => send(res, 200, await regras.listar(user.id)));
route('POST', '/api/regras', async (req, res, { user, body }) => send(res, 200, await regras.salvar(user.id, body)));
route('PUT', '/api/regras/:id', async (req, res, { user, params, body }) => send(res, 200, await regras.salvar(user.id, body, Number(params.id))));
route('DELETE', '/api/regras/:id', async (req, res, { user, params }) => { await regras.remover(user.id, Number(params.id)); send(res, 200, { ok: true }); });
route('POST', '/api/regras/:id/ligar', async (req, res, { user, params, body }) => { await regras.ligar(user.id, Number(params.id), !!body.on); send(res, 200, { ok: true }); });
route('POST', '/api/regras/:id/simular', async (req, res, { user, params }) => send(res, 200, await regras.simular(user.id, Number(params.id))));

// Comparar com a UTMify: os numeros da UTMify chegam por importacao (POST com o token da API do painel)
async function userPorToken(req) {
  const t = String(req.headers['x-api-token'] || '');
  if (!t) return null;
  return db.prepare('SELECT id, name, email FROM users WHERE api_token = ?').get(t);
}
route('POST', '/api/utmify/import', async (req, res, { user, body }) => {
  const u = user || (await userPorToken(req));
  if (!u) throw new HttpError(401, 'Token inválido.');
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(body.date_from || '') || !re.test(body.date_to || '')) throw new HttpError(400, 'Informe date_from e date_to.');
  const now = new Date().toISOString();
  const sql = `INSERT INTO utmify_snapshots (user_id, date_from, date_to, level, entity_id, entity_name, dashboard, spend, revenue, gross, sales, pending, profit, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, date_from, date_to, level, entity_id) DO UPDATE SET entity_name = excluded.entity_name,
    dashboard = excluded.dashboard, spend = excluded.spend, revenue = excluded.revenue, gross = excluded.gross, sales = excluded.sales, pending = excluded.pending,
    profit = excluded.profit, updated_at = excluded.updated_at`;
  const n = (v) => (v == null || !isFinite(Number(v)) ? null : Math.round(Number(v)));
  const rows = (body.rows || []).slice(0, 2000).filter((r) => r.entity_id);
  await db.batch(rows.map((r) => [sql, [u.id, body.date_from, body.date_to, ['account', 'campaign', 'total'].includes(r.level) ? r.level : 'account', String(r.entity_id), r.entity_name || null, r.dashboard || null, n(r.spend), n(r.revenue), n(r.gross), n(r.sales), n(r.pending), n(r.profit), now]]));
  send(res, 200, { ok: true, rows: rows.length });
}, { auth: false });
route('GET', '/api/utmify/compare', async (req, res, { user, query }) => {
  const { from, to } = await period(query, user.id);
  const snaps = await db.prepare('SELECT * FROM utmify_snapshots WHERE user_id = ? AND date_from = ? AND date_to = ?').all(user.id, from, to);
  const nosso = await metrics.campaigns(user.id, { from, to, account: 'all', level: 'account' });
  const disponiveis = await db.prepare('SELECT date_from, date_to, MAX(updated_at) AS updated_at, COUNT(*) AS n FROM utmify_snapshots WHERE user_id = ? GROUP BY date_from, date_to ORDER BY date_to DESC, date_from DESC LIMIT 20').all(user.id);
  send(res, 200, { from, to, utmify: snaps, nosso: nosso.rows.map(({ id, name, spend, revenue, sales, pending, profit }) => ({ id, name, spend, revenue, sales, pending, profit })), total: nosso.total, unattributed: nosso.unattributed, disponiveis });
});

// Dados de demonstracao
route('POST', '/api/demo/load', async (req, res, { user }) => send(res, 200, await demo.loadDemo(user.id)));
route('POST', '/api/demo/clear', async (req, res, { user }) => { await demo.clearDemo(user.id); send(res, 200, { ok: true }); });

// Paginas publicas pedidas pela Meta para o app do Instagram (Marketeiro): privacidade, termos e exclusao de dados
for (const [rota, arq] of [['/privacidade', 'privacidade'], ['/termos', 'termos'], ['/exclusao-dados', 'exclusao-dados'], ['/exclusao-de-dados', 'exclusao-dados']]) {
  route('GET', rota, async (req, res) => {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'public, max-age=300' });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, 'legal', arq + '.html')));
  }, { auth: false });
}

// Entregador Digital: pagina publica do WhatsApp (o cliente digita o e-mail da compra e recebe o link de acesso)
route('GET', '/entregador', async (req, res) => {
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'public, max-age=300' });
  res.end(fs.readFileSync(path.join(PUBLIC_DIR, 'legal', 'entregador.html')));
}, { auth: false });
route('POST', '/api/entregador', async (req, res, { body }) => send(res, 200, await entregador.acessos(body.email, String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim())), { auth: false });

// Automacoes do Instagram ("ManyChat proprio"): comentou a palavra -> resposta publica + DM com botao -> link com UTM -> IA
// Webhook da Meta (Instagram com Login do Facebook): GET = verificacao; POST = eventos assinados com o App Secret
route('GET', '/api/ig/webhook', async (req, res, { query }) => {
  if (query.get('hub.mode') === 'subscribe' && query.get('hub.verify_token') === igauto.verifyToken()) return send(res, 200, String(query.get('hub.challenge') || ''));
  send(res, 403, 'verify_token não confere');
}, { auth: false });
route('POST', '/api/ig/webhook', async (req, res) => {
  const raw = await readRaw(req);
  let body = {};
  try { body = raw && raw.length ? JSON.parse(raw.toString('utf8')) : await readBody(req); } catch { body = {}; }
  const sig = igauto.assinaturaOk(req.headers['x-hub-signature-256'], raw, body);
  if (!sig.ok) {
    console.error('ig webhook recusado:', sig.motivo);
    return send(res, 200, { ok: false, ignorado: sig.motivo });
  }
  // responde 200 sempre (a Meta reenvia por ate 36 h se der erro); repetidos sao ignorados pelo id
  const out = await igauto.receber(body).catch((e) => { console.error('ig webhook', e); return [{ erro: e.message }]; });
  send(res, 200, { ok: true, out });
}, { auth: false, raw: true });
// pedido de exclusao de dados da Meta (signed_request)
route('POST', '/api/ig/exclusao', async (req, res, { body }) => send(res, 200, igauto.exclusao(body.signed_request, await baseUrl(req))), { auth: false });
// link da 2a DM: conta o clique e manda para a pagina com as UTMs
route('GET', '/r/:codigo', async (req, res, { params }) => {
  const url = await igauto.clique(params.codigo).catch(() => null);
  if (!url) return send(res, 404, 'Link inválido');
  res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
  res.end();
}, { auth: false });
route('GET', '/api/ig/auto', async (req, res, { user, query }) => send(res, 200, await igauto.painel(user.id, query.get('dias'))), { token: true });
route('GET', '/api/ig/status', async (req, res, { user, query }) => send(res, 200, await igauto.status(user.id, await baseUrl(req, user.id), { igId: query.get('ig') || null })), { token: true });
route('POST', '/api/ig/inscrever', async (req, res, { user, body }) => send(res, 200, await igauto.inscrever(user.id, await baseUrl(req, user.id), { igId: body.ig_id || null })), { token: true });
route('POST', '/api/ig/auto', async (req, res, { user, body }) => send(res, 200, await igauto.criarAuto(user.id, body)), { token: true });
route('PUT', '/api/ig/auto/:id', async (req, res, { user, params, body }) => send(res, 200, await igauto.editarAuto(user.id, Number(params.id), body)), { token: true });
route('POST', '/api/ig/auto/:id/ligar', async (req, res, { user, params, body }) => send(res, 200, await igauto.ligarAuto(user.id, Number(params.id), body.ativo !== false, await baseUrl(req, user.id))), { token: true });
route('POST', '/api/ig/auto/:id/recuperar', async (req, res, { user, params, body }) => send(res, 200, await igauto.recuperar(user.id, Number(params.id), { simular: !!body.simular, ignorarDesde: !!body.ignorar_desde })), { token: true });
route('DELETE', '/api/ig/auto/:id', async (req, res, { user, params }) => send(res, 200, await igauto.apagarAuto(user.id, Number(params.id))), { token: true });
route('GET', '/api/ig/auto/:id/conversas', async (req, res, { user, params, query }) => send(res, 200, await igauto.conversas(user.id, Number(params.id), { filtro: query.get('filtro') || 'todas' })), { token: true });
route('GET', '/api/ig/auto/:id/posts', async (req, res, { user, params, query }) => {
  const a = await db.prepare('SELECT ig_id FROM ig_automacoes WHERE user_id = ? AND id = ?').get(user.id, Number(params.id));
  if (!a) throw new HttpError(404, 'Automação não encontrada.');
  send(res, 200, { posts: await igauto.postsDoPerfil(user.id, a.ig_id, Number(params.id)) });
}, { token: true });
route('GET', '/api/ig/conversa/:id', async (req, res, { user, params }) => send(res, 200, await igauto.conversa(user.id, Number(params.id))), { token: true });
route('POST', '/api/ig/conversa/:id/assumir', async (req, res, { user, params, body }) => send(res, 200, await igauto.assumir(user.id, Number(params.id), body.assumir !== false)), { token: true });
route('POST', '/api/ig/teste', async (req, res, { user, body }) => send(res, 200, await igauto.testar(user.id, body)), { token: true });

// Disparos > WhatsApp (API oficial): compra aprovada -> isca -> respondeu -> produto + upsell
route('GET', '/api/wa/webhook', async (req, res, { query }) => {
  if (query.get('hub.mode') === 'subscribe' && query.get('hub.verify_token') === disparos.verifyToken()) return send(res, 200, String(query.get('hub.challenge') || ''));
  send(res, 403, 'verify_token não confere');
}, { auth: false });
route('POST', '/api/wa/webhook', async (req, res) => {
  const raw = await readRaw(req);
  let body = {};
  try { body = raw && raw.length ? JSON.parse(raw.toString('utf8')) : await readBody(req); } catch { body = {}; }
  const sig = disparos.assinaturaOk(req.headers['x-hub-signature-256'], raw, body);
  if (!sig.ok) { console.error('wa webhook recusado:', sig.motivo); return send(res, 200, { ok: false, ignorado: sig.motivo }); }
  const out = await disparos.receber(body).catch((e) => { console.error('wa webhook', e); return [{ erro: e.message }]; });
  send(res, 200, { ok: true, out });
}, { auth: false, raw: true });
route('GET', '/w/:codigo', async (req, res, { params }) => {
  const url = await disparos.clique(params.codigo).catch(() => null);
  if (!url) return send(res, 404, 'Link inválido');
  res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
  res.end();
}, { auth: false });
route('GET', '/api/wa', async (req, res, { user, query }) => send(res, 200, await disparos.painel(user.id, await baseUrl(req, user.id), query.get('dias'))), { token: true });
route('GET', '/api/wa/conexao', async (req, res, { user }) => send(res, 200, await disparos.conexao(user.id)), { token: true });
route('POST', '/api/wa/config', async (req, res, { user, body }) => send(res, 200, await disparos.salvarConfig(user.id, body)));
route('POST', '/api/wa/fluxos', async (req, res, { user, body }) => send(res, 200, await disparos.salvarFluxo(user.id, body)), { token: true });
route('PUT', '/api/wa/fluxos/:id', async (req, res, { user, params, body }) => send(res, 200, await disparos.salvarFluxo(user.id, body, Number(params.id))), { token: true });
route('POST', '/api/wa/fluxos/:id/ligar', async (req, res, { user, params, body }) => send(res, 200, await disparos.ligarFluxo(user.id, Number(params.id), body.ativo !== false)), { token: true });
route('DELETE', '/api/wa/fluxos/:id', async (req, res, { user, params }) => send(res, 200, await disparos.apagarFluxo(user.id, Number(params.id))), { token: true });
route('POST', '/api/wa/fila', async (req, res, { body }) => send(res, 200, await disparos.filaPorToken(body.token)), { auth: false });
route('POST', '/api/wa/teste', async (req, res, { user, body }) => send(res, 200, await disparos.testar(user.id, body)), { token: true });

// Disparos > E-mail: eventos do Resend (funil de e-mail do OpenBot) e as metricas
route('POST', '/api/email/webhook/:chave', async (req, res, { params }) => {
  const raw = await readRaw(req);
  let body = {};
  try { body = raw && raw.length ? JSON.parse(raw.toString('utf8')) : await readBody(req); } catch { body = {}; }
  send(res, 200, await emails.receber(params.chave, req.headers, raw, body));
}, { auth: false, raw: true });
route('GET', '/api/email', async (req, res, { user, query }) => send(res, 200, await emails.painel(user.id, await baseUrl(req, user.id), await period(query, user.id))), { token: true });
route('POST', '/api/email/config', async (req, res, { user, body }) => send(res, 200, await emails.salvarConfig(user.id, body)));

// Webhook das plataformas: POST /webhook/:token
route('POST', '/webhook/:token', async (req, res, { params, body }) => {
  const integ = await db.prepare('SELECT * FROM integrations WHERE token = ?').get(params.token);
  if (!integ) throw new HttpError(404, 'Integração não encontrada.');
  const o = normalizeOrder(integ.platform, body);
  if (!o.external_id) {
    // eventos de teste/ping das plataformas
    await db.prepare('UPDATE integrations SET last_event = ?, events = events + 1 WHERE id = ?').run(new Date().toISOString(), integ.id);
    return send(res, 200, { ok: true, ignored: 'sem id de pedido' });
  }
  const { order, becameApproved } = await upsertOrder(integ.user_id, integ.platform, o, integ.id, body);
  await db.prepare('UPDATE integrations SET last_event = ?, events = events + 1 WHERE id = ?').run(new Date().toISOString(), integ.id);
  if (becameApproved) await sendPurchaseToCapi(integ.user_id, order).catch(() => {});
  if (becameApproved) await disparos.aoAprovar(integ.user_id, order).catch((e) => console.error('disparos', e.message));
  send(res, 200, { ok: true, order_id: order.id, status: order.status });
}, { auth: false });
route('GET', '/webhook/:token', async (req, res, { params }) => {
  const integ = await db.prepare('SELECT id FROM integrations WHERE token = ?').get(params.token);
  send(res, integ ? 200 : 404, { ok: !!integ });
}, { auth: false });

// API publica de pedidos: POST /api/v1/orders  (header x-api-token)
route('POST', '/api/v1/orders', async (req, res, { body }) => {
  const token = req.headers['x-api-token'];
  const u = token && await db.prepare('SELECT id FROM users WHERE api_token = ?').get(String(token));
  if (!u) throw new HttpError(401, 'x-api-token inválido.');
  const o = normalizeOrder('api', body);
  const platform = String(body.platform || 'api').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'api';
  const { order, becameApproved } = await upsertOrder(u.id, platform, o, null, body);
  if (becameApproved) await sendPurchaseToCapi(u.id, order).catch(() => {});
  if (becameApproved) await disparos.aoAprovar(u.id, order).catch((e) => console.error('disparos', e.message));
  send(res, 200, { ok: true, order_id: order.id, status: order.status });
}, { auth: false });

// Cron (Vercel / Supabase): GET /api/cron/sync com o header Authorization: Bearer CRON_SECRET
route('GET', '/api/cron/sync', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!secret || got.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret))) throw new HttpError(401, 'Não autorizado.');
  send(res, 200, { ok: true, results: await rotina() });
}, { auth: false });

// ---------- servidor ----------
// index.html com o nome e as cores do marca.json
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function indexHtml() {
  const favicon = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='${marca.cor_principal}'/><path d='M8 21l5-6 4 4 7-9' stroke='white' stroke-width='3' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>`)}`;
  const publico = { nome: marca.nome, slogan: marca.slogan, titulo_login: marca.titulo_login, texto_login: marca.texto_login, cor: marca.cor_principal, cor2: marca.cor_secundaria, id: marca.id };
  return fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
    .replaceAll('{{NOME}}', escHtml(marca.nome))
    .replaceAll('{{FAVICON}}', favicon)
    .replaceAll('{{CORES}}', `:root{--blue:${marca.cor_principal};--blue2:${marca.cor_clara};--brand2:${marca.cor_secundaria}}`)
    .replaceAll('{{MARCA_JSON}}', JSON.stringify(publico).replace(/</g, '\\u003c'));
}

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Proibido');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  const ext = path.extname(file);
  if (file === path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return res.end(indexHtml());
  }
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
  if (pathname === '/utms.js') Object.assign(headers, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' });
  else headers['Cache-Control'] = 'no-cache';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-api-token', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' });
    return res.end();
  }
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) {
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    return send(res, 404, { error: 'Rota não encontrada' });
  }
  try {
    const m = url.pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
    let user = await currentUser(req);
    if (!user && r.token) user = await userPorToken(req);
    if (r.auth && !user) throw new HttpError(401, 'Faça login para continuar.');
    const body = r.raw ? {} : ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    await r.handler(req, res, { user, params, body, query: url.searchParams });
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Erro interno' });
  }
}

// Sincroniza o Meta de todos os usuarios e limpa sessoes vencidas
async function rotina() {
  const users = await db.prepare("SELECT DISTINCT user_id FROM ad_accounts WHERE enabled = 1 AND id NOT LIKE 'act_demo%'").all();
  const out = [];
  // Instagram primeiro: post com horario marcado nao pode esperar o sync do Meta
  out.push({ social: await social.rotina().catch((e) => ({ error: e.message })) });
  out.push({ igauto: await igauto.rotina().catch((e) => ({ error: e.message })) });
  out.push({ wa: await disparos.filaUpsell().catch((e) => ({ error: e.message })) });
  out.push({ wa_depois: await disparos.filaDepois().catch((e) => ({ error: e.message })) });
  for (const u of users) out.push(await meta.syncUser(u.user_id, 2).catch((e) => ({ error: e.message })));
  out.push({ regras: await regras.rodarTodas().catch((e) => ({ error: e.message })) });
  await db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  await remoto.limpa3dias().catch(() => {});
  return out;
}

// A Vercel usa o server.js direto como funcao (exporta o handle como padrao)
module.exports = handle;
module.exports.handle = handle;

// Rodando direto (npm start / INICIAR.bat): servidor proprio e rotina a cada 15 minutos.
// Na Vercel, o api/index.js usa o handle e a rotina vem do cron (GET /api/cron/sync).
if (require.main === module) {
  const server = http.createServer(handle);
  setInterval(() => rotina().catch((e) => console.error('rotina', e.message)), 15 * 60 * 1000);
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`
  A porta ${PORT} ja esta em uso. O ${marca.nome} provavelmente ja esta aberto em outra janela: acesse http://localhost:${PORT}
`);
    else console.error(e);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`
  ${marca.nome} rodando em http://localhost:${PORT} (banco: ${db.mode})
`);
  });
}
