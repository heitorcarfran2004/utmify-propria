'use strict';
// Regras automaticas de trafego (estilo CashFlow/UTMify): "se <condicoes> no <periodo>, entao <acao>".
// Cada regra roda na rotina (a cada 15 min), respeitando a frequencia dela. Toda regra nasce DESLIGADA;
// o botao "Simular" mostra o que ela faria agora, sem mexer em nada no Meta.
const { db } = require('./db');
const metrics = require('./metrics');
const meta = require('./meta');
const ofertas = require('./ofertas');

const METRICAS = {
  spend: { nome: 'Gasto', dinheiro: true },
  sales: { nome: 'Vendas' },
  cpa: { nome: 'CPA', dinheiro: true },
  roas: { nome: 'ROAS' },
  profit: { nome: 'Lucro', dinheiro: true },
  revenue: { nome: 'Faturamento', dinheiro: true },
  ctr: { nome: 'CTR (%)', pct: true },
  cpc: { nome: 'CPC', dinheiro: true },
  cpm: { nome: 'CPM', dinheiro: true },
  ic: { nome: 'Checkouts iniciados' },
  cpi: { nome: 'Custo por IC', dinheiro: true },
  link_clicks: { nome: 'Cliques no link' },
};
const ACOES = { pause: 'Pausar', activate: 'Ativar', budget_up: 'Aumentar orçamento', budget_down: 'Diminuir orçamento' };
const FREQ_MIN = { '15m': 15, '30m': 30, '1h': 60, '3h': 180, '6h': 360, '12h': 720, '1d': 1440 };
const PERIODOS = { today: 'Hoje', yesterday: 'Ontem', '3d': 'Últimos 3 dias', '7d': 'Últimos 7 dias' };

function intervalo(period, off = -3) {
  const t = new Date(Date.now() + off * 3600e3);
  const d = (n) => new Date(t.getTime() - n * 864e5).toISOString().slice(0, 10);
  if (period === 'yesterday') return [d(1), d(1)];
  if (period === '3d') return [d(2), d(0)];
  if (period === '7d') return [d(6), d(0)];
  return [d(0), d(0)];
}

function valida(b) {
  const conds = (Array.isArray(b.conditions) ? b.conditions : []).filter((c) => METRICAS[c.metric] && ['>', '>=', '<', '<=', '='].includes(c.op) && c.value !== '' && isFinite(Number(c.value)))
    .map((c) => ({ metric: c.metric, op: c.op, value: Number(c.value) }));
  if (!String(b.name || '').trim()) throw Object.assign(new Error('Dê um nome para a regra.'), { status: 400 });
  if (!conds.length) throw Object.assign(new Error('Adicione pelo menos uma condição.'), { status: 400 });
  if (!ACOES[b.action]) throw Object.assign(new Error('Escolha a ação.'), { status: 400 });
  const pct = Number(b.action_value);
  if (b.action.startsWith('budget') && !(pct > 0 && pct <= 100)) throw Object.assign(new Error('Informe o percentual do orçamento (1 a 100).'), { status: 400 });
  return {
    name: String(b.name).trim().slice(0, 120), enabled: b.enabled ? 1 : 0, scope: String(b.scope || 'all').slice(0, 40),
    level: ['campaign', 'adset', 'ad'].includes(b.level) ? b.level : 'campaign', conditions: JSON.stringify(conds), action: b.action,
    action_value: b.action.startsWith('budget') ? pct : null, period: PERIODOS[b.period] ? b.period : 'today', frequency: FREQ_MIN[b.frequency] ? b.frequency : '1h',
  };
}

async function listar(userId) {
  const [rules, runs] = await db.multi([
    ['SELECT * FROM rules WHERE user_id = ? ORDER BY id DESC', [userId]],
    ['SELECT * FROM rule_runs WHERE user_id = ? ORDER BY id DESC LIMIT 80', [userId]],
  ]);
  return { rules: rules.map((r) => ({ ...r, conditions: JSON.parse(r.conditions || '[]') })), runs, metricas: METRICAS, acoes: ACOES, periodos: PERIODOS, frequencias: Object.keys(FREQ_MIN) };
}

async function salvar(userId, body, id) {
  const v = valida(body);
  if (id) {
    const r = await db.prepare('UPDATE rules SET name = ?, enabled = ?, scope = ?, level = ?, conditions = ?, action = ?, action_value = ?, period = ?, frequency = ? WHERE user_id = ? AND id = ?')
      .run(v.name, v.enabled, v.scope, v.level, v.conditions, v.action, v.action_value, v.period, v.frequency, userId, id);
    if (!r.changes) throw Object.assign(new Error('Regra não encontrada.'), { status: 404 });
    return { id };
  }
  const r = await db.prepare('INSERT INTO rules (user_id, name, enabled, scope, level, conditions, action, action_value, period, frequency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, v.name, v.enabled, v.scope, v.level, v.conditions, v.action, v.action_value, v.period, v.frequency, new Date().toISOString());
  return { id: r.lastInsertRowid };
}

async function remover(userId, id) { await db.prepare('DELETE FROM rules WHERE user_id = ? AND id = ?').run(userId, id); }
async function ligar(userId, id, on) { await db.prepare('UPDATE rules SET enabled = ? WHERE user_id = ? AND id = ?').run(on ? 1 : 0, userId, id); }

const cmp = (a, op, b) => (op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : op === '<=' ? a <= b : Math.abs(a - b) < 1e-9);

// Quais campanhas/conjuntos/anuncios batem a regra agora
async function avaliar(userId, rule) {
  const s = await db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'tz_offset'").get(userId);
  const [from, to] = intervalo(rule.period, Number(s?.value) || -3);
  const data = await metrics.campaigns(userId, { from, to, account: 'all', level: rule.level });
  let rows = data.rows;
  if (rule.scope && rule.scope !== 'all') {
    const idx = ofertas.indexar(await ofertas.catalogo(userId));
    const u = idx.units.get(rule.scope);
    rows = u ? rows.filter((r) => u.campaigns.has(String(r.campaign_id || r.id)) || u.accounts.has(String(r.account_id))) : [];
  }
  const conds = typeof rule.conditions === 'string' ? JSON.parse(rule.conditions) : rule.conditions;
  const quer = rule.action === 'activate' ? 'PAUSED' : 'ACTIVE';
  return rows.filter((r) => {
    if (rule.action === 'activate' ? r.status !== 'PAUSED' : r.effective_status !== 'ACTIVE') return false;
    if (rule.action.startsWith('budget') && !r.daily_budget) return false;
    return conds.every((c) => {
      const m = METRICAS[c.metric];
      let v = r[c.metric];
      if (v == null) v = c.metric === 'cpa' || c.metric === 'cpi' ? Infinity : 0; // sem venda: CPA "infinito"
      let alvo = Number(c.value);
      if (m.dinheiro) alvo = Math.round(alvo * 100);
      if (m.pct) alvo = alvo / 100;
      return cmp(v, c.op, alvo);
    });
  }).map((r) => ({ id: r.id, name: r.name, status: r.effective_status, spend: r.spend, sales: r.sales, cpa: r.cpa, roas: r.roas, profit: r.profit, daily_budget: r.daily_budget, currency: r.currency, quer }));
}

async function executar(userId, rule, dry = false) {
  const alvos = await avaliar(userId, rule);
  const feitos = [];
  for (const a of alvos) {
    let detail = '', ok = 1;
    try {
      if (rule.action === 'pause') { if (!dry) await meta.setStatus(userId, a.id, 'PAUSED'); detail = 'Pausado'; }
      else if (rule.action === 'activate') { if (!dry) await meta.setStatus(userId, a.id, 'ACTIVE'); detail = 'Ativado'; }
      else {
        const f = 1 + (rule.action === 'budget_up' ? 1 : -1) * Number(rule.action_value) / 100;
        const novo = Math.max(100, Math.round(a.daily_budget * f));
        if (!dry) await meta.setBudget(userId, a.id, novo);
        detail = `Orçamento ${(a.daily_budget / 100).toFixed(2)} → ${(novo / 100).toFixed(2)} ${a.currency || ''}`;
      }
    } catch (e) { ok = 0; detail = 'Erro: ' + e.message; }
    feitos.push({ ...a, detail, ok });
  }
  if (!dry) {
    const now = new Date().toISOString();
    const st = [['UPDATE rules SET last_run = ? WHERE user_id = ? AND id = ?', [now, userId, rule.id]]];
    for (const f of feitos) st.push(['INSERT INTO rule_runs (user_id, rule_id, ran_at, entity_id, entity_name, action, detail, ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [userId, rule.id, now, f.id, f.name, rule.action, f.detail, f.ok]]);
    await db.batch(st);
  }
  return feitos;
}

async function simular(userId, id) {
  const rule = await db.prepare('SELECT * FROM rules WHERE user_id = ? AND id = ?').get(userId, id);
  if (!rule) throw Object.assign(new Error('Regra não encontrada.'), { status: 404 });
  return { alvos: await executar(userId, rule, true) };
}

// Chamado pela rotina: roda as regras ligadas cuja frequencia venceu
async function rodarTodas() {
  const rules = await db.prepare('SELECT * FROM rules WHERE enabled = 1').all();
  const out = [];
  for (const r of rules) {
    const min = FREQ_MIN[r.frequency] || 60;
    if (r.last_run && Date.now() - Date.parse(r.last_run) < (min - 2) * 60e3) continue;
    try { out.push({ rule: r.id, feitos: (await executar(r.user_id, r)).length }); } catch (e) { out.push({ rule: r.id, error: e.message }); }
  }
  return out;
}

module.exports = { listar, salvar, remover, ligar, simular, rodarTodas, METRICAS, ACOES };
