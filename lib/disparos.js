'use strict';
/* Disparos > WhatsApp (API oficial da Meta, Cloud API).
   Compra aprovada -> modelo de "isca" (o unico envio fora da janela de 24 h) -> o cliente responde/toca no botao
   -> abre a janela: vai o link do produto e, em seguida, o upsell com link rastreado (/w/:codigo).
   A venda do upsell e reconhecida pelo telefone do pedido. Token e IDs ficam em settings (colados no painel). */
const crypto = require('node:crypto');
const { db } = require('./db');
const meta = require('./meta');

const agora = () => new Date().toISOString();
const J = (s, d) => { try { return s ? (typeof s === 'string' ? JSON.parse(s) : s) : d; } catch { return d; } };
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const render = (t, ctx) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (ctx[k] != null ? ctx[k] : m));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const segredo = () => process.env.TRACKER_DB_SECRET || process.env.CRON_SECRET || 'painel-local';
const hmac = (txt, key = segredo()) => crypto.createHmac('sha256', key).update(txt).digest('base64url');
const appSecret = () => process.env.WA_APP_SECRET || process.env.META_APP_SECRET || '';
const verifyToken = () => process.env.WA_WEBHOOK_VERIFY_TOKEN || 'lowspy-' + hmac('wa-webhook-verify').slice(0, 24);

const getS = async (uid, k) => (await db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(uid, k))?.value ?? null;
const setS = (uid, k, v) => db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(uid, k, v == null ? null : String(v));

// ---------- telefone ----------
// So digitos, com o 55 na frente. A "chave" ignora o 9 do celular: a Meta as vezes devolve o numero sem ele.
function tel(v) {
  let d = String(v || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d.length >= 12 && d.length <= 15 ? d : null;
}
const chave = (t) => (t && t.startsWith('55') && (t.length === 12 || t.length === 13) ? t.slice(0, 4) + t.slice(-8) : t);

// ---------- assinatura do webhook (X-Hub-Signature-256 com o App Secret) ----------
const jsonMeta = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).replace(/\//g, '\\/');
function assinaturaOk(header, raw, body) {
  const sec = appSecret();
  if (!sec) return { ok: false, motivo: 'META_APP_SECRET não configurado' };
  const h = String(header || '');
  if (!h.startsWith('sha256=')) return { ok: false, motivo: 'sem X-Hub-Signature-256' };
  const alvo = Buffer.from(h.slice(7), 'hex');
  const temCru = raw != null && raw.length > 0;
  for (const c of temCru ? [raw] : [JSON.stringify(body), jsonMeta(body)]) {
    const d = crypto.createHmac('sha256', sec).update(c).digest();
    if (d.length === alvo.length && crypto.timingSafeEqual(d, alvo)) return { ok: true };
  }
  return { ok: false, motivo: 'assinatura não confere' };
}

// ---------- envio ----------
async function config(uid) {
  const [token, phone, waba] = await Promise.all([getS(uid, 'wa_token'), getS(uid, 'wa_phone_id'), getS(uid, 'wa_waba_id')]);
  return { token, phone, waba, pronto: !!(token && phone) };
}
const T = {
  async enviar(cfg, payload) {
    const r = await fetch(`${meta.GRAPH}/${cfg.phone}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }), signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error?.error_user_msg || j.error?.message || `Erro ${r.status} na API do WhatsApp`);
    return j.messages?.[0]?.id || null;
  },
  get: (path, token, params) => meta.graph(path, token, params),
  form: (path, token, params) => meta.graph(path, token, params, 'POST'),
};
function __mock(m) { Object.assign(T, m); }

// texto livre (so dentro da janela de 24 h): com link vira botao; sem link, texto simples
const msgLivre = (to, texto, botao, url, imagem) => (url
  ? { to, type: 'interactive', interactive: { type: 'cta_url', ...(imagem ? { header: { type: 'image', image: { link: imagem } } } : {}), body: { text: String(texto).slice(0, 1024) }, action: { name: 'cta_url', parameters: { display_text: String(botao || 'Acessar').slice(0, 20), url } } } }
  : { to, type: 'text', text: { body: String(texto).slice(0, 4096) } });

const ctxDe = (c, f) => ({ nome: (c.nome || '').trim().split(/\s+/)[0] || 'tudo bem', produto: c.produto || f.nome, link: f.link_entrega || '' });

async function mexe(id, set) {
  const cols = Object.keys(set);
  await db.prepare(`UPDATE wa_contatos SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map((k) => set[k]), agora(), id);
}

// modelo de isca: o corpo do modelo tem uma variavel, {{1}} = primeiro nome
async function enviarIsca(uid, f, c) {
  const cfg = await config(uid);
  if (!cfg.pronto) return mexe(c.id, { erro: 'WhatsApp não configurado' });
  try {
    const wamid = await T.enviar(cfg, { to: c.telefone, type: 'template', template: { name: f.modelo, language: { code: f.idioma || 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: ctxDe(c, f).nome }] }] } });
    await mexe(c.id, { etapa: 'isca', isca_em: agora(), wamid, erro: null });
  } catch (e) { await mexe(c.id, { erro: e.message.slice(0, 300) }); }
}

// ---------- compra aprovada ----------
const casa = (nome, termos) => { const n = norm(nome); return (termos || []).some((t) => norm(t) && n.includes(norm(t))); };

async function aoAprovar(uid, order) {
  const t = tel(order.customer_phone);
  if (!t) return { ignorado: 'sem telefone' };
  const k = chave(t);
  const fluxos = await db.prepare('SELECT * FROM wa_fluxos WHERE user_id = ?').all(uid);
  if (!fluxos.length) return { ignorado: 'sem fluxo' };

  // 1) e a compra do upsell de alguem que recebeu a oferta nos ultimos 7 dias?
  const desde = new Date(Date.now() - 7 * 86400e3).toISOString();
  const abertos = await db.prepare('SELECT * FROM wa_contatos WHERE user_id = ? AND chave = ? AND upsell_em IS NOT NULL AND venda_em IS NULL AND upsell_em >= ? ORDER BY id DESC').all(uid, k, desde);
  for (const c of abertos) {
    const f = fluxos.find((x) => x.id === c.fluxo_id);
    if (f && casa(order.product_name, J(f.upsell_produtos, []))) {
      await mexe(c.id, { venda_em: agora(), venda_valor: order.amount || 0, etapa: 'venda' });
      return { venda: c.id };
    }
  }

  // 2) e a compra de um produto com fluxo ligado?
  const f = fluxos.find((x) => x.ativo && x.modelo && casa(order.product_name, J(x.produtos, [])));
  if (!f) return { ignorado: 'produto sem fluxo' };
  if (await db.prepare('SELECT 1 AS x FROM wa_contatos WHERE user_id = ? AND chave = ? AND parou = 1 LIMIT 1').get(uid, k)) return { ignorado: 'pediu para parar' };
  // order bump e pedido repetido: uma isca por pessoa por fluxo a cada 24 h
  const dia = new Date(Date.now() - 86400e3).toISOString();
  if (await db.prepare('SELECT 1 AS x FROM wa_contatos WHERE user_id = ? AND fluxo_id = ? AND chave = ? AND teste = 0 AND created_at >= ? LIMIT 1').get(uid, f.id, k, dia)) return { ignorado: 'já recebeu' };
  const c = await novoContato(uid, f, { telefone: t, nome: order.customer_name, produto: order.product_name, order_id: order.id });
  await enviarIsca(uid, f, c);
  return { isca: c.id };
}

async function novoContato(uid, f, { telefone, nome, produto, order_id = null, teste = 0 }) {
  const r = await db.prepare('INSERT INTO wa_contatos (user_id, fluxo_id, order_id, telefone, chave, nome, produto, etapa, teste, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(uid, f.id, order_id, telefone, chave(telefone), nome || null, produto || f.nome, 'novo', teste, agora(), agora());
  return db.prepare('SELECT * FROM wa_contatos WHERE id = ?').get(Number(r.lastInsertRowid));
}

// ---------- webhook da Meta ----------
const PARAR = new Set(['parar', 'pare', 'sair', 'stop', 'cancelar', 'descadastrar']);

async function receber(body) {
  const out = [];
  for (const e of body?.entry || []) for (const ch of e.changes || []) {
    const v = ch.value || {};
    const phoneId = v.metadata?.phone_number_id;
    if (!phoneId) continue;
    const dono = await db.prepare("SELECT user_id FROM settings WHERE key = 'wa_phone_id' AND value = ?").get(String(phoneId));
    if (!dono) { out.push({ ignorado: 'número desconhecido' }); continue; }
    const uid = dono.user_id;
    await setS(uid, 'wa_ultimo_webhook', agora());
    for (const s of v.statuses || []) out.push(await status(uid, s).catch((x) => ({ erro: x.message })));
    for (const m of v.messages || []) out.push(await mensagem(uid, m).catch((x) => ({ erro: x.message })));
  }
  return out;
}

async function status(uid, s) {
  const c = await db.prepare('SELECT * FROM wa_contatos WHERE user_id = ? AND wamid = ?').get(uid, String(s.id || ''));
  if (!c) return { ignorado: 'status de outra mensagem' };
  const em = s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : agora();
  if (s.status === 'delivered' && !c.entregue_em) await mexe(c.id, { entregue_em: em });
  else if (s.status === 'read') await mexe(c.id, { lida_em: c.lida_em || em, entregue_em: c.entregue_em || em });
  else if (s.status === 'failed') await mexe(c.id, { erro: String(s.errors?.[0]?.error_data?.details || s.errors?.[0]?.title || 'falhou').slice(0, 300) });
  return { status: s.status };
}

async function mensagem(uid, m) {
  const k = chave(tel(m.from));
  if (!k) return { ignorado: 'sem remetente' };
  const texto = norm(m.text?.body || m.button?.text || m.interactive?.button_reply?.title || '');
  if (PARAR.has(texto)) {
    await db.prepare('UPDATE wa_contatos SET parou = 1, updated_at = ? WHERE user_id = ? AND chave = ?').run(agora(), uid, k);
    return { parou: true };
  }
  const c = await db.prepare("SELECT * FROM wa_contatos WHERE user_id = ? AND chave = ? AND etapa = 'isca' AND parou = 0 ORDER BY id DESC LIMIT 1").get(uid, k);
  if (!c) return { ignorado: 'ninguém esperando resposta' };
  // a Meta pode reenviar o mesmo evento: so o primeiro passa daqui
  const r = await db.prepare("UPDATE wa_contatos SET etapa = 'respondeu', respondeu_em = ?, updated_at = ? WHERE id = ? AND etapa = 'isca'").run(agora(), agora(), c.id);
  if (!r.changes) return { ignorado: 'repetido' };
  return entregar(uid, c, m.from);
}

async function baseLinks(uid) {
  const u = await getS(uid, 'public_url');
  if (u) return u.replace(/\/+$/, '');
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return 'http://localhost:' + (process.env.PORT || 3000);
}
const assinaLink = (cid) => hmac(`wa.${cid}`).slice(0, 10);

// janela aberta: manda o produto e, em seguida, o upsell
async function entregar(uid, c, para) {
  const f = await db.prepare('SELECT * FROM wa_fluxos WHERE id = ?').get(c.fluxo_id);
  const cfg = await config(uid);
  if (!f || !cfg.pronto) return { erro: 'fluxo ou configuração sumiu' };
  const to = para || c.telefone;
  const ctx = ctxDe(c, f);
  try {
    await T.enviar(cfg, msgLivre(to, render(f.msg_entrega, ctx), f.botao_entrega, f.link_entrega));
    await mexe(c.id, { etapa: 'entregue', entrega_em: agora(), erro: null });
    if (f.msg_upsell && f.upsell_url) {
      const min = Math.max(0, Number(f.upsell_espera ?? 5) || 0);
      // com espera, o upsell fica marcado e sai pela fila (cron de 1 em 1 minuto); sem espera, vai em seguida
      if (min > 0) await mexe(c.id, { upsell_apos: new Date(Date.now() + min * 60000).toISOString() });
      else { await espera(T.pausa ?? 2500); await mandarUpsell(uid, f, cfg, c, to); }
    }
    return { entregue: c.id };
  } catch (e) { await mexe(c.id, { erro: e.message.slice(0, 300) }); return { erro: e.message }; }
}

async function mandarUpsell(uid, f, cfg, c, to) {
  await T.enviar(cfg, msgLivre(to, render(f.msg_upsell, ctxDe(c, f)), f.botao_upsell || 'Quero ver', `${await baseLinks(uid)}/w/${c.id}-${assinaLink(c.id)}`, f.upsell_imagem || ''));
  await mexe(c.id, { etapa: 'upsell', upsell_em: agora(), erro: null });
}

// fila do upsell: quem ja recebeu o produto e chegou a hora. uid = null roda para todas as contas (cron).
async function filaUpsell(uid = null, ate = agora()) {
  const lista = await db.prepare(`SELECT * FROM wa_contatos WHERE upsell_apos IS NOT NULL AND upsell_apos <= ? AND upsell_em IS NULL AND parou = 0 ${uid ? 'AND user_id = ?' : ''} ORDER BY upsell_apos LIMIT 40`).all(...(uid ? [ate, uid] : [ate]));
  const out = { enviados: 0, erros: 0 };
  for (const c of lista) {
    // so um processo pega cada contato
    const r = await db.prepare('UPDATE wa_contatos SET upsell_apos = NULL, updated_at = ? WHERE id = ? AND upsell_apos IS NOT NULL AND upsell_em IS NULL').run(agora(), c.id);
    if (!r.changes) continue;
    try {
      // a janela de conversa fecha 24 h depois da resposta do cliente
      if (c.respondeu_em && Date.now() - Date.parse(c.respondeu_em) > 23.5 * 3600e3) throw new Error('janela de 24 h fechada antes do upsell');
      const f = await db.prepare('SELECT * FROM wa_fluxos WHERE id = ?').get(c.fluxo_id);
      const cfg = await config(c.user_id);
      if (!f || !cfg.pronto || !f.msg_upsell || !f.upsell_url) throw new Error('fluxo sem upsell ou WhatsApp desconectado');
      await mandarUpsell(c.user_id, f, cfg, c, c.telefone);
      out.enviados++;
    } catch (e) { out.erros++; await mexe(c.id, { erro: e.message.slice(0, 300) }); }
  }
  return out;
}
// chamada pelo cron do banco (1 em 1 minuto): o token fica na tabela settings (wa_fila_token)
async function filaPorToken(token) {
  const t = String(token || '');
  if (t.length < 20) throw erro('Não autorizado.', 401);
  const dono = await db.prepare("SELECT user_id FROM settings WHERE key = 'wa_fila_token' AND value = ?").get(t);
  if (!dono) throw erro('Não autorizado.', 401);
  return filaUpsell(dono.user_id);
}

// GET /w/:codigo -> conta o clique e manda para a pagina do upsell com as UTMs
async function clique(codigo) {
  const m = String(codigo || '').match(/^(\d+)-([\w-]{10})$/);
  if (!m || assinaLink(m[1]) !== m[2]) return null;
  const c = await db.prepare('SELECT * FROM wa_contatos WHERE id = ?').get(Number(m[1]));
  const f = c && await db.prepare('SELECT * FROM wa_fluxos WHERE id = ?').get(c.fluxo_id);
  if (!f?.upsell_url) return null;
  await db.prepare('UPDATE wa_contatos SET clique_em = COALESCE(clique_em, ?), cliques = cliques + 1, updated_at = ? WHERE id = ?').run(agora(), agora(), c.id);
  try {
    const u = new URL(f.upsell_url);
    u.searchParams.set('utm_source', 'whatsapp');
    u.searchParams.set('utm_medium', 'disparo');
    u.searchParams.set('utm_campaign', norm(f.nome).replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'upsell');
    return u.toString();
  } catch { return f.upsell_url; }
}

// ---------- painel ----------
const PADRAO = {
  idioma: 'pt_BR',
  msg_entrega: 'Prontinho, {nome}! 🎉\n\nAqui está o seu acesso ao {produto}. É só tocar no botão abaixo.',
  botao_entrega: 'Acessar agora',
  msg_upsell: '{nome}, quem leva o {produto} costuma aproveitar isso aqui junto. Separei uma condição especial para você, só por este link:',
  botao_upsell: 'Quero ver',
};
const linhas = (v) => (Array.isArray(v) ? v : String(v || '').split(/\n|,/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 30);

function limpaFluxo(b) {
  const f = {
    nome: String(b.nome || '').trim().slice(0, 80), produtos: JSON.stringify(linhas(b.produtos)), modelo: String(b.modelo || '').trim().slice(0, 100),
    idioma: String(b.idioma || 'pt_BR').trim().slice(0, 10), msg_entrega: String(b.msg_entrega || '').trim(), link_entrega: String(b.link_entrega || '').trim(),
    botao_entrega: String(b.botao_entrega || '').trim().slice(0, 20), msg_upsell: String(b.msg_upsell || '').trim(), upsell_url: String(b.upsell_url || '').trim(),
    botao_upsell: String(b.botao_upsell || '').trim().slice(0, 20), upsell_produtos: JSON.stringify(linhas(b.upsell_produtos)),
    upsell_imagem: String(b.upsell_imagem || '').trim(), upsell_espera: Math.min(600, Math.max(0, Math.round(Number(b.upsell_espera ?? 5)) || 0)),
  };
  if (!f.nome) throw erro('Dê um nome ao fluxo.');
  if (!J(f.produtos, []).length) throw erro('Informe pelo menos um produto que dispara o fluxo.');
  if (!f.msg_entrega) throw erro('Escreva a mensagem de entrega.');
  for (const k of ['link_entrega', 'upsell_url', 'upsell_imagem']) if (f[k] && !/^https:\/\//.test(f[k])) throw erro('Os links precisam começar com https://');
  if (f.upsell_url && !J(f.upsell_produtos, []).length) throw erro('Informe o nome do produto do upsell (para contar a venda).');
  return f;
}
async function salvarFluxo(uid, body, id = null) {
  const f = limpaFluxo(body);
  const cols = Object.keys(f);
  if (id) {
    const r = await db.prepare(`UPDATE wa_fluxos SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE user_id = ? AND id = ?`).run(...cols.map((k) => f[k]), agora(), uid, id);
    if (!r.changes) throw erro('Fluxo não encontrado.', 404);
    return { ok: true, id };
  }
  const r = await db.prepare(`INSERT INTO wa_fluxos (user_id, ativo, ${cols.join(', ')}, created_at, updated_at) VALUES (?, 0, ${cols.map(() => '?').join(', ')}, ?, ?)`).run(uid, ...cols.map((k) => f[k]), agora(), agora());
  return { ok: true, id: Number(r.lastInsertRowid) };
}
async function ligarFluxo(uid, id, on) {
  const f = await db.prepare('SELECT * FROM wa_fluxos WHERE user_id = ? AND id = ?').get(uid, id);
  if (!f) throw erro('Fluxo não encontrado.', 404);
  if (on && !f.modelo) throw erro('Escolha o modelo de isca aprovado antes de ligar.');
  if (on && !(await config(uid)).pronto) throw erro('Conecte o WhatsApp antes de ligar.');
  await db.prepare('UPDATE wa_fluxos SET ativo = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, agora(), id);
  return { ok: true };
}
async function apagarFluxo(uid, id) {
  await db.prepare('DELETE FROM wa_fluxos WHERE user_id = ? AND id = ? AND ativo = 0').run(uid, id);
  return { ok: true };
}

async function salvarConfig(uid, body) {
  const token = String(body.token || '').trim();
  if (token && !token.startsWith('••••')) await setS(uid, 'wa_token', token);
  for (const [k, campo] of [['wa_phone_id', 'phone_id'], ['wa_waba_id', 'waba_id']]) {
    if (campo in body) {
      const v = String(body[campo] || '').trim();
      if (v && !/^\d{6,25}$/.test(v)) throw erro('Os IDs são só números (copie do painel da Meta).');
      await setS(uid, k, v);
    }
  }
  return conexao(uid, true);
}

// confere o numero na Meta, lista os modelos e inscreve o app na conta do WhatsApp (para o webhook chegar)
async function conexao(uid, inscrever = false) {
  const cfg = await config(uid);
  const out = { token: cfg.token ? '••••' + cfg.token.slice(-4) : '', phone_id: cfg.phone || '', waba_id: cfg.waba || '', app_secret: !!appSecret(), numero: null, modelos: [], erros: [] };
  if (!cfg.pronto) return out;
  try { out.numero = await T.get(cfg.phone, cfg.token, { fields: 'display_phone_number,verified_name,quality_rating,name_status,code_verification_status' }); } catch (e) { out.erros.push('Número: ' + e.message); }
  if (cfg.waba) {
    try { out.modelos = ((await T.get(`${cfg.waba}/message_templates`, cfg.token, { fields: 'name,status,category,language,components', limit: 100 })).data || []); } catch (e) { out.erros.push('Modelos: ' + e.message); }
    if (inscrever) { try { await T.form(`${cfg.waba}/subscribed_apps`, cfg.token, {}); out.inscrito = true; } catch (e) { out.erros.push('Inscrição do webhook: ' + e.message); } }
  }
  return out;
}

const ETAPAS = ['total', 'isca', 'entregue', 'lida', 'respondeu', 'entrega', 'upsell', 'clique', 'venda'];
async function painel(uid, base, dias = 30) {
  dias = Math.min(365, Math.max(1, Number(dias) || 30));
  const desde = new Date(Date.now() - dias * 86400e3).toISOString();
  const [fluxos, nums, ultimos, prods, cfg, ultimoWebhook] = await Promise.all([
    db.prepare('SELECT * FROM wa_fluxos WHERE user_id = ? ORDER BY id').all(uid),
    db.prepare(`SELECT fluxo_id, COUNT(*) AS total, COUNT(isca_em) AS isca, COUNT(entregue_em) AS entregue, COUNT(lida_em) AS lida, COUNT(respondeu_em) AS respondeu,
      COUNT(entrega_em) AS entrega, COUNT(upsell_em) AS upsell, COUNT(clique_em) AS clique, COUNT(venda_em) AS venda, COALESCE(SUM(venda_valor), 0) AS receita, COUNT(erro) AS erros
      FROM wa_contatos WHERE user_id = ? AND teste = 0 AND created_at >= ? GROUP BY fluxo_id`).all(uid, desde),
    db.prepare('SELECT id, fluxo_id, nome, telefone, produto, etapa, erro, teste, venda_valor, created_at FROM wa_contatos WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(uid),
    db.prepare("SELECT product_name AS nome, COUNT(*) AS n FROM orders WHERE user_id = ? AND status = 'approved' AND created_at >= ? GROUP BY product_name ORDER BY n DESC LIMIT 60").all(uid, new Date(Date.now() - 60 * 86400e3).toISOString()),
    config(uid), getS(uid, 'wa_ultimo_webhook'),
  ]);
  return {
    dias, padrao: PADRAO, etapas: ETAPAS, produtos: prods.map((p) => p.nome).filter(Boolean),
    conexao: { token: cfg.token ? '••••' + cfg.token.slice(-4) : '', phone_id: cfg.phone || '', waba_id: cfg.waba || '', pronto: cfg.pronto, app_secret: !!appSecret(), ultimo_webhook: ultimoWebhook, webhook_url: `${base}/api/wa/webhook`, verify_token: verifyToken() },
    fluxos: fluxos.map((f) => {
      const n = nums.find((x) => Number(x.fluxo_id) === Number(f.id)) || {};
      return { ...f, ativo: !!f.ativo, produtos: J(f.produtos, []), upsell_produtos: J(f.upsell_produtos, []), funil: Object.fromEntries(ETAPAS.map((e) => [e, Number(n[e] || 0)])), receita: Number(n.receita || 0), erros: Number(n.erros || 0) };
    }),
    // telefone mascarado na tela
    ultimos: ultimos.map((c) => ({ ...c, telefone: String(c.telefone || '').replace(/^(\d{4})\d+(\d{4})$/, '$1•••••$2') })),
  };
}

// teste de ponta a ponta: manda a isca para o seu numero; respondeu, chegam o produto e o upsell
async function testar(uid, body) {
  const f = await db.prepare('SELECT * FROM wa_fluxos WHERE user_id = ? AND id = ?').get(uid, Number(body.fluxo_id));
  if (!f) throw erro('Fluxo não encontrado.', 404);
  if (!f.modelo) throw erro('Escolha o modelo de isca no fluxo antes de testar.');
  const t = tel(body.telefone);
  if (!t) throw erro('Telefone inválido. Use DDD + número.');
  const c = await novoContato(uid, f, { telefone: t, nome: body.nome || 'Teste', produto: J(f.produtos, [])[0], teste: 1 });
  await enviarIsca(uid, f, c);
  const d = await db.prepare('SELECT etapa, erro FROM wa_contatos WHERE id = ?').get(c.id);
  if (d.erro) throw erro('A Meta recusou: ' + d.erro);
  return { ok: true };
}

module.exports = { aoAprovar, receber, clique, painel, conexao, salvarConfig, salvarFluxo, ligarFluxo, apagarFluxo, testar, assinaturaOk, verifyToken, tel, chave, filaUpsell, filaPorToken, __mock };
