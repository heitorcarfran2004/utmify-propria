'use strict';
/* Disparos > E-mail: metricas do funil de e-mail que roda no OpenBot (envio pelo Resend).
   O Resend avisa cada evento (enviado, entregue, aberto, clicado, devolvido, spam) em POST /api/email/webhook/:chave.
   O tipo (recuperacao | upsell) e o produto vem das tags do envio. As vendas vem de dois lados:
   - pela UTM do link (utm_source=email, utm_medium=tipo): venda certa;
   - pelo e-mail do cliente: quem comprou em ate 7 dias depois de receber (pega tambem link sem UTM). */
const crypto = require('node:crypto');
const { db } = require('./db');
const metrics = require('./metrics');

const agora = () => new Date().toISOString();
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const segredo = () => process.env.TRACKER_DB_SECRET || process.env.CRON_SECRET || 'painel-local';
const hmac = (txt) => crypto.createHmac('sha256', segredo()).update(txt).digest('base64url');
const getS = async (uid, k) => (await db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(uid, k))?.value ?? null;
const setS = (uid, k, v) => db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(uid, k, v == null ? null : String(v));

// a chave do endereco identifica o dono do painel (e nao da para adivinhar)
const chaveDe = (uid) => `${uid}-${hmac('email-webhook.' + uid).slice(0, 24)}`;
function donoDaChave(chave) {
  const m = String(chave || '').match(/^(\d+)-([\w-]{24})$/);
  return m && chaveDe(m[1]) === chave ? Number(m[1]) : null;
}

// Assinatura do Resend (padrao Svix): HMAC-SHA256 de "id.timestamp.corpo" com o segredo whsec_...
function assinaturaOk(secret, headers, raw, body) {
  const id = headers['svix-id'], ts = headers['svix-timestamp'], sig = String(headers['svix-signature'] || '');
  if (!id || !ts || !sig) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const assinados = sig.split(' ').map((s) => s.split(',')[1]).filter(Boolean);
  for (const corpo of raw && raw.length ? [raw.toString('utf8')] : [JSON.stringify(body)]) {
    const esperado = crypto.createHmac('sha256', key).update(`${id}.${ts}.${corpo}`).digest('base64');
    if (assinados.some((a) => a.length === esperado.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(esperado)))) return true;
  }
  return false;
}

const TIPOS = { recuperacao: 'recuperacao', recuperação: 'recuperacao', recovery: 'recuperacao', upsell: 'upsell' };
const tipoDe = (v) => TIPOS[String(v || '').toLowerCase().trim()] || null;
const COLUNA = { 'email.sent': 'enviado_em', 'email.delivered': 'entregue_em', 'email.opened': 'aberto_em', 'email.clicked': 'clique_em', 'email.bounced': 'devolvido_em', 'email.complained': 'spam_em' };

async function receber(chave, headers, raw, body) {
  const uid = donoDaChave(chave);
  if (!uid) throw erro('Endereço inválido.', 404);
  const secret = await getS(uid, 'email_whsec');
  if (secret && !assinaturaOk(secret, headers, raw, body)) {
    await setS(uid, 'email_ultimo_erro', agora() + '|assinatura não confere (confira a chave de assinatura)');
    return { ok: false, ignorado: 'assinatura' };
  }
  const col = COLUNA[body?.type];
  const d = body?.data || {};
  if (!col || !d.email_id) return { ok: true, ignorado: 'evento sem uso' };
  // tags: o Resend manda { nome: valor } (ou uma lista de { name, value })
  const tags = Array.isArray(d.tags) ? Object.fromEntries(d.tags.map((t) => [t.name, t.value])) : (d.tags || {});
  let tipo = tipoDe(tags.tipo || tags.type), produto = tags.produto || tags.product || null;
  if (d.click?.link) {
    try { const u = new URL(d.click.link); tipo = tipo || tipoDe(u.searchParams.get('utm_medium')); produto = produto || u.searchParams.get('utm_campaign'); } catch {}
  }
  const para = String((Array.isArray(d.to) ? d.to[0] : d.to) || '').toLowerCase().trim();
  const em = body.created_at && !isNaN(Date.parse(body.created_at)) ? new Date(body.created_at).toISOString() : agora();
  const abriu = col === 'clique_em' ? em : null; // quem clicou, abriu (mesmo sem o pixel de abertura)
  await db.prepare(`INSERT INTO email_envios (user_id, email_id, para, assunto, tipo, produto, ${col}, cliques, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, email_id) DO UPDATE SET ${col} = COALESCE(email_envios.${col}, excluded.${col}), cliques = email_envios.cliques + excluded.cliques,
    tipo = COALESCE(email_envios.tipo, excluded.tipo), produto = COALESCE(email_envios.produto, excluded.produto)`)
    .run(uid, String(d.email_id), para, String(d.subject || '').slice(0, 300), tipo, produto ? String(produto).slice(0, 80) : null, em, col === 'clique_em' ? 1 : 0, em);
  if (abriu) await db.prepare('UPDATE email_envios SET aberto_em = COALESCE(aberto_em, ?) WHERE user_id = ? AND email_id = ?').run(abriu, uid, String(d.email_id));
  await setS(uid, 'email_ultimo_evento', agora());
  return { ok: true };
}

async function salvarConfig(uid, body) {
  const s = String(body.whsec || '').trim();
  if (s.startsWith('••••')) return { ok: true };
  if (s && !/^whsec_[A-Za-z0-9+/=]{10,}$/.test(s)) throw erro('A chave de assinatura do Resend começa com whsec_');
  await setS(uid, 'email_whsec', s);
  await setS(uid, 'email_ultimo_erro', '');
  return { ok: true };
}

const JANELA = 7 * 86400e3;
const mascara = (e) => String(e || '').replace(/^(.{2})[^@]*(@.*)$/, '$1•••$2');

async function painel(uid, base, { from, to }) {
  const c = await metrics.ctx(uid, from, to);
  const fimVendas = new Date(Date.parse(c.endISO) + JANELA).toISOString();
  const [envios, pedidos, whsec, ultimo, ultErro] = await Promise.all([
    db.prepare('SELECT email_id, para, assunto, tipo, produto, enviado_em, entregue_em, aberto_em, clique_em, devolvido_em, spam_em, created_at FROM email_envios WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at').all(uid, c.startISO, c.endISO),
    db.prepare("SELECT id, customer_email, amount, product_name, utm_source, utm_medium, utm_campaign, created_at, approved_at FROM orders WHERE user_id = ? AND status = 'approved' AND created_at >= ? AND created_at < ?").all(uid, c.startISO, fimVendas),
    getS(uid, 'email_whsec'), getS(uid, 'email_ultimo_evento'), getS(uid, 'email_ultimo_erro'),
  ]);

  const novo = () => ({ enviados: 0, pessoas: new Set(), entregues: 0, abertos: 0, clicados: 0, devolvidos: 0, spam: 0, vendas_utm: 0, receita_utm: 0, vendas: 0, receita: 0, compradores: new Set(), recebeu: 0, receita_recebeu: 0 });
  const tipos = { recuperacao: novo(), upsell: novo(), outros: novo() };
  const grupo = (mapa, k) => (mapa[k] ||= novo());
  const porProduto = {}, porAssunto = {};
  const porPessoa = new Map(); // e-mail do cliente -> envios (em ordem de data)
  for (const e of envios) {
    const t = e.tipo || 'outros';
    e._alvos = [tipos[t] || tipos.outros, grupo(porProduto, `${t}|${e.produto || '—'}`), grupo(porAssunto, `${t}|${e.assunto || '—'}`)];
    for (const g of e._alvos) {
      g.enviados++; if (e.para) g.pessoas.add(e.para);
      if (e.entregue_em) g.entregues++; if (e.aberto_em) g.abertos++; if (e.clique_em) g.clicados++;
      if (e.devolvido_em) g.devolvidos++; if (e.spam_em) g.spam++;
    }
    if (e.para) (porPessoa.get(e.para) || porPessoa.set(e.para, []).get(e.para)).push(e);
  }
  for (const o of pedidos) {
    const quando = Date.parse(o.approved_at || o.created_at);
    // VENDA DO E-MAIL (a que conta): chegou com a UTM do e-mail, ou a pessoa clicou no e-mail antes de comprar.
    // Quem so recebeu e comprou por outro caminho (anuncio, pre-sell, app) fica em "recebeu", fora das vendas.
    const viaUtm = String(o.utm_source || '').toLowerCase() === 'email';
    const email = String(o.customer_email || '').toLowerCase().trim();
    const lista = porPessoa.get(email) || [];
    let ult = null, clicado = null;
    for (const e of lista) {
      const env = Date.parse(e.enviado_em || e.created_at);
      if (!(env <= quando && quando - env <= JANELA)) continue;
      ult = e;
      if (e.clique_em && Date.parse(e.clique_em) <= quando) clicado = e;
    }
    const certa = viaUtm || !!clicado;
    if (viaUtm) { const g = tipos[tipoDe(o.utm_medium) || 'outros']; g.vendas_utm++; g.receita_utm += o.amount || 0; }
    const origem = clicado || ult;
    if (origem) {
      for (const g of origem._alvos) {
        if (certa) { g.vendas++; g.receita += o.amount || 0; g.compradores.add(origem.para); }
        else { g.recebeu++; g.receita_recebeu += o.amount || 0; }
      }
    } else if (viaUtm && o.created_at < c.endISO) {
      // comprou pelo link com outro e-mail: conta no tipo, sem produto/assunto
      const g = tipos[tipoDe(o.utm_medium) || 'outros']; g.vendas++; g.receita += o.amount || 0; g.compradores.add(email || 'pedido-' + o.id);
    }
  }
  const fecha = (g) => {
    const pessoas = g.pessoas.size;
    return { enviados: g.enviados, pessoas, entregues: g.entregues, abertos: g.abertos, clicados: g.clicados, devolvidos: g.devolvidos, spam: g.spam,
      vendas_utm: g.vendas_utm, receita_utm: g.receita_utm, vendas: g.vendas, receita: g.receita, compradores: g.compradores.size, recebeu: g.recebeu, receita_recebeu: g.receita_recebeu,
      conversao: pessoas ? g.compradores.size / pessoas : null, receita_por_email: g.enviados ? Math.round(g.receita / g.enviados) : null };
  };
  const lista = (mapa) => Object.entries(mapa).map(([k, g]) => { const [tipo, ...r] = k.split('|'); return { tipo, nome: r.join('|'), ...fecha(g) }; }).sort((a, b) => b.enviados - a.enviados).slice(0, 40);
  const [quandoErro, textoErro] = String(ultErro || '').split('|');
  return {
    from, to, tipos: Object.fromEntries(Object.entries(tipos).map(([k, g]) => [k, fecha(g)])),
    produtos: lista(porProduto), assuntos: lista(porAssunto),
    ultimos: envios.slice(-30).reverse().map((e) => ({ para: mascara(e.para), assunto: e.assunto, tipo: e.tipo || 'outros', produto: e.produto, quando: e.created_at, etapa: e.spam_em ? 'spam' : e.devolvido_em ? 'devolvido' : e.clique_em ? 'clicou' : e.aberto_em ? 'abriu' : e.entregue_em ? 'entregue' : 'enviado' })),
    conexao: { webhook_url: `${base}/api/email/webhook/${chaveDe(uid)}`, whsec: whsec ? '••••' + whsec.slice(-4) : '', ultimo_evento: ultimo, erro: textoErro ? { quando: quandoErro, texto: textoErro } : null },
  };
}

module.exports = { receber, painel, salvarConfig, chaveDe, assinaturaOk };
