'use strict';
/* Reset de campanhas (Gestao de Trafego > Reset)
   - Desativar: pausa todas as campanhas ligadas (status ACTIVE) das contas do dash (ou de todos os dashes).
   - Reativar: liga as campanhas que rodaram ontem (gasto > 0 ontem) e estao pausadas. Serve para quando a regra
     da UTMify nao religa uma oferta: da para ligar tudo de uma vez por aqui.
   Fala direto com o Meta pelo token do proprio painel (nao depende da UTMify).
   Os "dashes" sao como os dashboards da UTMify: um nome e as contas de anuncio de cada oferta (tabela reset_dashes). */
const { db } = require('./db');
const meta = require('./meta');

const agoraISO = () => new Date().toISOString();
const J = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });

async function fuso(userId) {
  const r = await db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'tz_offset'").get(userId).catch(() => null);
  const n = Number(r?.value);
  return Number.isFinite(n) ? n : -3;
}

// contas do usuario que o painel consegue mexer (tem perfil do Meta com token)
async function contas(userId) {
  const rows = await db.prepare(`SELECT a.id, a.name, a.currency, a.enabled, a.account_status, p.token FROM ad_accounts a
    JOIN meta_profiles p ON p.id = a.profile_id WHERE a.user_id = ? AND a.id NOT LIKE 'act_demo%'`).all(userId);
  return new Map(rows.map((r) => [r.id, r]));
}

// contas que ele tirou do Reset (nao roda mais nelas), mesmo estando ativas no painel
async function ocultas(userId) {
  const r = await db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'reset_ocultas'").get(userId).catch(() => null);
  return J(r?.value, []).map(meta.actId);
}

async function listaDashes(userId) {
  const rows = await db.prepare('SELECT id, nome, contas, ordem FROM reset_dashes WHERE user_id = ? ORDER BY ordem, id').all(userId);
  return rows.map((r) => ({ id: Number(r.id), nome: r.nome, contas: J(r.contas, []).map(meta.actId) }));
}

// campanhas de uma conta, ao vivo no Meta, com o gasto de ontem
async function lerConta(c) {
  const act = meta.actId(c.id);
  const [camps, ins] = await Promise.all([
    graphTudo(`${act}/campaigns`, c.token, { fields: 'id,name,status,effective_status,daily_budget,lifetime_budget', limit: 500 }),
    graphTudo(`${act}/insights`, c.token, { level: 'campaign', date_preset: 'yesterday', fields: 'campaign_id,spend', limit: 500 }),
  ]);
  const gasto = new Map(ins.map((i) => [i.campaign_id, Math.round(parseFloat(i.spend || 0) * 100)]));
  return camps.filter((x) => x.status === 'ACTIVE' || x.status === 'PAUSED').map((x) => ({
    id: x.id, nome: x.name, status: x.status, efetivo: x.effective_status,
    orcamento: x.daily_budget ? Number(x.daily_budget) : null, gasto_ontem: gasto.get(x.id) || 0,
  }));
}
async function graphTudo(path, token, params) {
  const out = [];
  let j = await meta.graph(path, token, params);
  out.push(...(j.data || []));
  for (let i = 0; j.paging?.next && i < 50; i++) { j = await meta.graph(j.paging.next, null); out.push(...(j.data || [])); }
  return out;
}

// Tela: dashes, e cada conta com as campanhas ao vivo
async function estado(userId) {
  const [cs, dashes, tz, fora] = await Promise.all([contas(userId), listaDashes(userId), fuso(userId), ocultas(userId)]);
  // contas que aparecem em algum dash + as ativas no painel (o "todas" usa a uniao)
  const usadas = new Set(dashes.flatMap((d) => d.contas));
  for (const [id, c] of cs) if (Number(c.enabled)) usadas.add(id);
  const ids = [...usadas].filter((id) => cs.has(id) && !fora.includes(id));
  // ultima vez que cada campanha foi vista ligada (o sync de 15 em 15 min marca)
  const vistas = new Map((await db.prepare("SELECT id, ativa_em FROM entities WHERE user_id = ? AND level = 'campaign' AND ativa_em IS NOT NULL").all(userId)).map((r) => [r.id, r.ativa_em]));
  // campanha que parou antes das 20h de ontem provavelmente foi pausada de proposito: sai desmarcada no reativar
  const hojeLocal = new Date(Date.now() + tz * 3600e3).toISOString().slice(0, 10);
  const corte = new Date(Date.parse(hojeLocal + 'T00:00:00Z') - 4 * 3600e3 - tz * 3600e3).toISOString();
  const lidas = await Promise.all(ids.map(async (id) => {
    const c = cs.get(id);
    try {
      const camps = (await lerConta(c)).map((x) => {
        const em = vistas.get(x.id) || null;
        return { ...x, ativa_em: em, sugerida: x.status === 'PAUSED' && x.gasto_ontem > 0 && !(em && em < corte) };
      });
      return { id, nome: c.name, moeda: c.currency || 'BRL', status_conta: Number(c.account_status), campanhas: camps };
    } catch (e) {
      return { id, nome: c.name, moeda: c.currency || 'BRL', status_conta: Number(c.account_status), erro: e.message, campanhas: [] };
    }
  }));
  const log = await db.prepare('SELECT id, acao, escopo, total, ok, erros, created_at FROM reset_log WHERE user_id = ? ORDER BY id DESC LIMIT 12').all(userId);
  return {
    agora: agoraISO(), corte,
    contas: lidas,
    fora: [...new Set(dashes.flatMap((d) => d.contas))].filter((id) => !cs.has(id)),
    todas_contas: [...cs.values()].map((c) => ({ id: c.id, nome: c.name, ativa: !!Number(c.enabled) })).sort((a, b) => a.nome.localeCompare(b.nome)),
    dashes, ocultas: fora,
    historico: log.map((l) => ({ ...l, erros: J(l.erros, []) })),
  };
}

// Pausa ou liga as campanhas escolhidas: lotes de 50 pela API de lote do Meta, conta por conta
async function executar(userId, body) {
  const acao = body.acao === 'ativar' ? 'ativar' : body.acao === 'pausar' ? 'pausar' : null;
  if (!acao) throw erro('Ação inválida.');
  const status = acao === 'ativar' ? 'ACTIVE' : 'PAUSED';
  const porConta = body.contas && typeof body.contas === 'object' ? body.contas : {};
  const cs = await contas(userId);
  const tarefas = [];
  let total = 0;
  for (const [conta, lista] of Object.entries(porConta)) {
    const c = cs.get(meta.actId(conta));
    if (!c) throw erro('Conta de anúncio fora do painel: ' + conta);
    const ids = [...new Set((Array.isArray(lista) ? lista : []).map(String).filter((x) => /^\d{5,30}$/.test(x)))];
    total += ids.length;
    if (ids.length) tarefas.push({ c, ids });
  }
  if (!total) throw erro('Nenhuma campanha escolhida.');
  if (total > 2000) throw erro('Campanhas demais de uma vez.');
  const okIds = [], erros = [];
  await Promise.all(tarefas.map(async ({ c, ids }) => {
    for (let i = 0; i < ids.length; i += 50) {
      const parte = ids.slice(i, i + 50);
      try {
        const r = await lote(c.token, parte.map((id) => ({ method: 'POST', relative_url: id, body: 'status=' + status })));
        r.forEach((x, k) => {
          const corpo = J(x && x.body, {});
          if (x && x.code === 200 && !corpo.error) okIds.push(parte[k]);
          else erros.push({ id: parte[k], conta: c.name, erro: corpo.error?.error_user_msg || corpo.error?.message || 'falhou' });
        });
      } catch (e) { for (const id of parte) erros.push({ id, conta: c.name, erro: e.message }); }
    }
  }));
  // o painel ja fica com o status novo (o sync confirma depois)
  const agora = agoraISO();
  const st = okIds.map((id) => ['UPDATE entities SET status = ?, effective_status = ?' + (acao === 'pausar' ? ', ativa_em = ?' : '') + ' WHERE user_id = ? AND id = ?',
    acao === 'pausar' ? [status, status, agora, userId, id] : [status, status, userId, id]]);
  st.push(['INSERT INTO reset_log (user_id, acao, escopo, total, ok, erros, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId, acao, String(body.escopo || 'Todos').slice(0, 80), total, okIds.length, JSON.stringify(erros.slice(0, 100)), agora]]);
  await db.batch(st);
  return { acao, total, ok: okIds.length, erros };
}

async function lote(token, batch) {
  const r = await fetch(meta.GRAPH, { method: 'POST', body: new URLSearchParams({ access_token: token, batch: JSON.stringify(batch), include_headers: 'false' }) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(j)) throw new Error(j?.error?.message || 'Erro ' + r.status + ' na API do Meta');
  return j;
}

// Dashes: troca a lista inteira (nome + contas de cada um)
async function salvarDashes(userId, body) {
  const lista = Array.isArray(body.dashes) ? body.dashes : null;
  if (!lista || lista.length > 60) throw erro('Lista de dashes inválida.');
  const cs = await contas(userId);
  const limpa = lista.map((d, i) => ({
    nome: String(d.nome || '').trim().slice(0, 60),
    contas: [...new Set((Array.isArray(d.contas) ? d.contas : []).map((x) => meta.actId(String(x).replace(/\D/g, ''))))].filter((x) => x !== 'act_').slice(0, 40),
    ordem: i,
  })).filter((d) => d.nome);
  for (const d of limpa) d.contas = d.contas.filter((x) => cs.has(x) || /^act_\d{5,30}$/.test(x));
  const st = [];
  if (Array.isArray(body.ocultas)) {
    const oc = [...new Set(body.ocultas.map((x) => meta.actId(String(x).replace(/\D/g, ''))))].filter((x) => /^act_\d{5,30}$/.test(x)).slice(0, 200);
    st.push(["INSERT INTO settings (user_id, key, value) VALUES (?, 'reset_ocultas', ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value", [userId, JSON.stringify(oc)]]);
  }
  await db.batch([
    ...st,
    ['DELETE FROM reset_dashes WHERE user_id = ?', [userId]],
    ...limpa.map((d) => ['INSERT INTO reset_dashes (user_id, nome, contas, ordem, created_at) VALUES (?, ?, ?, ?, ?)', [userId, d.nome, JSON.stringify(d.contas), d.ordem, agoraISO()]]),
  ]);
  return { ok: true, dashes: limpa.length };
}

module.exports = { estado, executar, salvarDashes };
