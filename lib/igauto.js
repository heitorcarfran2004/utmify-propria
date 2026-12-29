'use strict';
/* Automacoes do Instagram ("ManyChat proprio"), por perfil (ig_contas).
   Fluxo:
   1) Comentario com a palavra-chave num post da automacao (webhook "comments")
      -> resposta publica curta (sorteada) no comentario
      -> resposta privada (Private Replies, recipient {comment_id}) com um botao "postback" (1a DM).
         A Meta so deixa mandar UMA mensagem por comentario, ate 7 dias depois, e ela NAO abre a janela de 24 h.
   2) A pessoa toca no botao (webhook "messaging_postbacks"; ou "messages" com quick_reply) -> a janela de 24 h abre
      -> 2a DM com botao web_url para a pagina do produto. O link passa pelo /r/<codigo> do painel (conta o clique)
         e chega na pagina com utm_source=instagram&utm_medium=dm&utm_campaign=<slug>&utm_content=<media_id>&utm_term=<@perfil>.
   3) A pessoa escreve no direct -> a IA (lib/ia.js) responde curto, com o contexto do produto, ate ia_max mensagens.
      "Assumir conversa" pausa a IA naquele contato. Se alguem responder pelo app do Instagram, a conversa fica assumida sozinha.
   4) acomp_horas depois do link, se a pessoa nao respondeu, o cron (15 em 15 min) manda o acompanhamento,
      so se a janela de 24 h ainda estiver aberta (ultima interacao da pessoa ha menos de 24 h).
   Tabelas: ig_automacoes, ig_comentarios, ig_conversas, ig_mensagens, ig_eventos (lib/db.js e supabase/schema.sql). */
const crypto = require('node:crypto');
const { db, getSettings } = require('./db');
const meta = require('./meta');
const ia = require('./ia');

const APP_ID = process.env.META_APP_ID || '1473967230931728';
const CAMPOS_APP = 'comments,messages,messaging_postbacks';
const agora = () => new Date().toISOString();
const J = (s, d) => { try { return s ? (typeof s === 'string' ? JSON.parse(s) : s) : d; } catch { return d; } };
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const ERRO_PERMISSAO = new Set([10, 200, 190, 3, 230]);
const sorteia = (l) => l[Math.floor(Math.random() * l.length)];

// permissoes do token novo (Instagram com Login do Facebook)
const PERMS = [
  ['instagram_basic', 'ler o perfil e as postagens'],
  ['instagram_manage_comments', 'receber os comentários e responder em público'],
  ['instagram_manage_messages', 'mandar e receber as DMs'],
  ['pages_manage_metadata', 'inscrever a página no webhook'],
  ['pages_messaging', 'resposta privada ao comentário'],
  ['pages_show_list', 'achar a página ligada ao Instagram'],
  ['pages_read_engagement', 'ler a página'],
];

// ---------- transporte (trocado por mocks nos testes) ----------
async function postJson(path, token, body) {
  const url = new URL(`${meta.GRAPH}/${path.replace(/^\//, '')}`);
  url.searchParams.set('access_token', token);
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = new Error(j.error?.error_user_msg || j.error?.message || `Erro ${r.status} na API do Meta`);
    e.code = j.error?.code; e.subcode = j.error?.error_subcode;
    throw e;
  }
  return j;
}
const T = {
  get: (path, token, params) => meta.graph(path, token, params),
  post: postJson,
  form: (path, token, params) => meta.graph(path, token, params, 'POST'),
  ia: (op) => ia.responder(op),
  provedorIa: (modelo) => ia.provedor(modelo),
};
function __mock(m) { Object.assign(T, m); }

// ---------- segredos (todos na Vercel; nada no codigo) ----------
const segredo = () => process.env.TRACKER_DB_SECRET || process.env.CRON_SECRET || 'painel-local';
const hmac = (txt, key = segredo()) => crypto.createHmac('sha256', key).update(txt).digest('base64url');
const appSecret = () => process.env.META_APP_SECRET || '';
const verifyToken = () => process.env.IG_WEBHOOK_VERIFY_TOKEN || 'lowspy-' + hmac('ig-webhook-verify').slice(0, 24);

// X-Hub-Signature-256 = sha256 HMAC do corpo cru com o App Secret.
// Se a plataforma ja entregou o corpo lido (sem os bytes crus), confere tambem o JSON no formato que a Meta manda (\uXXXX e \/).
const jsonMeta = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).replace(/\//g, '\\/');
function assinaturaOk(header, raw, body) {
  const sec = appSecret();
  if (!sec) return { ok: false, motivo: 'META_APP_SECRET não configurado' };
  const h = String(header || '');
  if (!h.startsWith('sha256=')) return { ok: false, motivo: 'sem X-Hub-Signature-256' };
  const alvo = Buffer.from(h.slice(7), 'hex');
  const temCru = raw != null && raw.length > 0;
  const cands = temCru ? [raw] : [JSON.stringify(body), jsonMeta(body)];
  for (const c of cands) {
    const d = crypto.createHmac('sha256', sec).update(c).digest();
    if (d.length === alvo.length && crypto.timingSafeEqual(d, alvo)) return { ok: true, via: temCru ? 'cru' : 'reserializado' };
  }
  return { ok: false, motivo: 'assinatura não confere' + (temCru ? '' : ' (corpo sem os bytes crus)') };
}

// ---------- utilidades ----------
const getS = async (uid, k) => (await db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(uid, k))?.value ?? null;
const setS = (uid, k, v) => db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(uid, k, v == null ? null : String(v));

async function tokensUsuario(uid) {
  const s = await getS(uid, 'ig_token');
  const ps = await db.prepare('SELECT token FROM meta_profiles WHERE user_id = ? ORDER BY id').all(uid);
  return [...new Set([s, ...ps.map((p) => p.token)].filter(Boolean))];
}

// pagina do Facebook ligada ao Instagram + token da pagina (guardado no banco, nunca no codigo)
async function pagina(uid, igId, forcar = false) {
  const k = 'igpg_' + igId;
  if (!forcar) { const o = J(await getS(uid, k), null); if (o?.token && o?.page_id) return o; }
  let ult;
  for (const t of await tokensUsuario(uid)) {
    try {
      let j = await T.get('me/accounts', t, { fields: 'id,name,access_token,instagram_business_account{id}', limit: 100 });
      for (let n = 0; n < 10; n++) {
        const p = (j.data || []).find((x) => x.instagram_business_account?.id === igId);
        if (p) {
          const o = { page_id: p.id, nome: p.name, token: p.access_token, em: agora() };
          await setS(uid, k, JSON.stringify(o));
          return o;
        }
        if (!j.paging?.next) break;
        j = await T.get(j.paging.next, null);
      }
    } catch (e) { ult = e; }
  }
  throw erro('Não achei a página do Facebook ligada a este Instagram com o token atual' + (ult ? ` (${ult.message})` : '') + '.');
}
async function comPagina(uid, igId, fn) {
  const pg = await pagina(uid, igId);
  try { return await fn(pg); } catch (e) {
    if (e.code !== 190) throw e;
    return fn(await pagina(uid, igId, true));
  }
}
async function esqueceTokens(uid) { await db.prepare("DELETE FROM settings WHERE user_id = ? AND key LIKE 'igpg_%'").run(uid); }

async function baseLinks(uid) {
  const s = await getSettings(uid);
  if (s.public_url) return s.public_url.replace(/\/+$/, '');
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return 'http://localhost:' + (process.env.PORT || 3000);
}

// ---------- palavra-chave ----------
// minusculas, sem acento, sem emoji/pontuacao, letras repetidas juntas (queroooo = quero)
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ').replace(/([a-z])\1+/g, '$1').replace(/\s+/g, ' ').trim();
const NEGA = new Set(['nao', 'n', 'nem', 'naum', 'nunca']);
function casaPalavra(texto, palavras) {
  const t = norm(texto);
  if (!t) return false;
  const tc = t.replace(/ /g, '');
  for (const p of palavras || []) {
    const k = norm(p);
    if (!k) continue;
    const kc = k.replace(/ /g, '');
    const s = ` ${t} `;
    const pos = s.indexOf(` ${k} `);
    if (pos >= 0) {
      const antes = s.slice(0, pos).trim().split(' ').pop();
      if (!NEGA.has(antes)) return true;
      continue;
    }
    if (tc === kc) return true;
    // "euquero", "queroo!!": sem espaco, desde que nao seja negacao ("naoquero")
    if (kc.length >= 5 && tc.length <= kc.length + 6 && tc.includes(kc) && !/^(nao|naum|nem|n)$/.test(tc.slice(0, tc.indexOf(kc)))) return true;
  }
  return false;
}

// ---------- automacoes ----------
const PADRAO = {
  palavras: ['EU QUERO', 'QUERO'],
  respostas: ['Te mandei no direct! 📩', 'Acabei de te mandar no direct 😉', 'Olha seu direct! 📩', 'Mandei aí no seu direct 👀', 'Já te mandei, confere o direct 📲', 'Enviado! Dá uma olhada no direct 📩'],
  dm1_texto: 'Oi! 😊 Que bom que você curtiu! Separei {produto} pra você. Toca no botão aqui embaixo que eu já te mando 👇',
  dm1_botao: 'Quero ver! 👇',
  dm2_texto: 'Aqui está! 👇 Na página você vê {produto} certinho. Qualquer dúvida é só me chamar aqui 😉',
  dm2_botao: 'Ver os projetos',
  acomp_texto: 'E aí, conseguiu ver? Ficou alguma dúvida? 😊',
  ia_modelo: ia.MODELO_PADRAO,
  ia_manual: ia.MANUAL_PADRAO,
  modelos: Object.entries(ia.MODELOS).map(([id, m]) => ({ id, rotulo: m.rotulo })),
};
const slugify = (s) => norm(s).replace(/ /g, '-').slice(0, 40) || 'automacao';

function limpaAuto(b) {
  const o = {};
  const txt = (k, max = 1000) => { if (k in b) o[k] = b[k] == null ? null : String(b[k]).slice(0, max); };
  ['nome', 'dm1_texto', 'dm2_texto', 'acomp_texto', 'url'].forEach((k) => txt(k, k === 'url' ? 600 : 900));
  txt('ia_contexto', 8000);
  txt('ia_manual', 12000);
  if ('ia_modelo' in b) { if (b.ia_modelo && !ia.MODELOS[b.ia_modelo]) throw erro('Modelo de IA desconhecido.'); o.ia_modelo = b.ia_modelo || null; }
  ['dm1_botao', 'dm2_botao'].forEach((k) => { if (k in b) o[k] = String(b[k] || '').trim().slice(0, 20) || null; });
  if ('slug' in b) o.slug = slugify(b.slug);
  if ('palavras' in b) o.palavras = JSON.stringify((Array.isArray(b.palavras) ? b.palavras : String(b.palavras || '').split(',')).map((x) => String(x).trim()).filter(Boolean).slice(0, 20));
  if ('respostas' in b) o.respostas = JSON.stringify((Array.isArray(b.respostas) ? b.respostas : String(b.respostas || '').split('\n')).map((x) => String(x).trim().slice(0, 300)).filter(Boolean).slice(0, 30));
  if ('posts_modo' in b) { if (!['todos', 'apos', 'escolhidos'].includes(b.posts_modo)) throw erro('posts_modo: todos, apos ou escolhidos.'); o.posts_modo = b.posts_modo; }
  if ('desde' in b) { const d = b.desde ? Date.parse(b.desde) : null; if (b.desde && !d) throw erro('Data inválida.'); o.desde = d ? new Date(d).toISOString() : null; }
  for (const k of ['so_reels', 'acomp_ativo', 'ia_ativa', 'link_direto']) if (k in b) o[k] = b[k] ? 1 : 0;
  if ('acomp_horas' in b) o.acomp_horas = Math.min(23, Math.max(0.25, Number(b.acomp_horas) || 2));
  if ('ia_max' in b) o.ia_max = Math.min(30, Math.max(0, Math.round(Number(b.ia_max) || 0)));
  if ('produtos' in b) {
    const ps = (Array.isArray(b.produtos) ? b.produtos : []).slice(0, 30).map((p, i) => ({
      id: slugify(p.id || p.nome || 'produto-' + (i + 1)), nome: String(p.nome || '').slice(0, 120), url: String(p.url || '').trim().slice(0, 600),
      termos: String(p.termos || '').slice(0, 400), contexto: String(p.contexto || '').slice(0, 4000), ...(p.padrao ? { padrao: true } : {}),
    })).filter((p) => p.nome && /^https?:\/\//.test(p.url));
    o.produtos = JSON.stringify(ps);
  }
  if ('por_post' in b) {
    const m = {};
    for (const [k, v] of Object.entries(b.por_post || {})) if (/^\d+$/.test(k) && v && v !== 'auto') m[k] = String(v).slice(0, 40);
    o.por_post = JSON.stringify(m);
  }
  if (o.url && !/^https?:\/\//.test(o.url)) throw erro('O link da página precisa começar com https://');
  return o;
}

async function criarAuto(uid, body) {
  const igId = String(body.ig_id || '');
  const c = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ig_id = ?').get(uid, igId);
  if (!c) throw erro('Perfil não encontrado.', 404);
  const o = limpaAuto({ ...PADRAO, nome: 'Comentou, recebeu', ...body });
  if (!o.url) throw erro('Falta o link da página (url).');
  o.slug = o.slug || slugify((c.username || '').split('.')[0] + '-' + (o.nome || 'dm'));
  const r = await db.prepare(`INSERT INTO ig_automacoes (user_id, ig_id, nome, slug, ativo, palavras, posts_modo, desde, so_reels, respostas, dm1_texto, dm1_botao, dm2_texto, dm2_botao,
    url, produtos, por_post, acomp_ativo, acomp_horas, acomp_texto, ia_ativa, ia_contexto, ia_max, ia_modelo, ia_manual, link_direto, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(uid, igId, o.nome, o.slug, o.palavras, o.posts_modo || 'apos', o.desde || null, o.so_reels ?? 1, o.respostas, o.dm1_texto, o.dm1_botao, o.dm2_texto, o.dm2_botao,
      o.url, o.produtos || '[]', o.por_post || '{}', o.acomp_ativo ?? 1, o.acomp_horas ?? 2, o.acomp_texto, o.ia_ativa ?? 1, o.ia_contexto || null, o.ia_max ?? 8, o.ia_modelo || ia.MODELO_PADRAO, o.ia_manual || null, o.link_direto ?? 0, agora(), agora());
  return { ok: true, id: r.lastInsertRowid };
}
async function editarAuto(uid, id, body) {
  const a = await db.prepare('SELECT id FROM ig_automacoes WHERE user_id = ? AND id = ?').get(uid, id);
  if (!a) throw erro('Automação não encontrada.', 404);
  if ('testadores' in body) {
    const l = (Array.isArray(body.testadores) ? body.testadores : String(body.testadores || '').split(/[\s,]+/)).map((x) => String(x).replace(/^@/, '').trim().toLowerCase()).filter(Boolean).slice(0, 20);
    await setS(uid, 'igteste_' + id, JSON.stringify(l));
  }
  const o = limpaAuto(body);
  o.updated_at = agora();
  const ks = Object.keys(o);
  await db.prepare(`UPDATE ig_automacoes SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE user_id = ? AND id = ?`).run(...ks.map((k) => o[k]), uid, id);
  return { ok: true };
}
// liga so com a conexao completa (token com as permissoes, App Secret, app e pagina inscritos no webhook)
async function ligarAuto(uid, id, on, base) {
  const a = await db.prepare('SELECT * FROM ig_automacoes WHERE user_id = ? AND id = ?').get(uid, id);
  if (!a) throw erro('Automação não encontrada.', 404);
  if (on) {
    const st = await status(uid, base, { igId: a.ig_id });
    const conta = st.contas.find((c) => c.ig_id === a.ig_id);
    if (!st.pronto || !conta?.pronto) throw erro('Ainda não dá para ligar: ' + [...st.faltando, ...(conta?.faltando || [])].join('; ') + '.');
  }
  const set = { ativo: on ? 1 : 0, updated_at: agora() };
  if (on && a.posts_modo === 'apos' && !a.desde) set.desde = agora();
  const ks = Object.keys(set);
  await db.prepare(`UPDATE ig_automacoes SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE user_id = ? AND id = ?`).run(...ks.map((k) => set[k]), uid, id);
  // ao ligar, atende quem ja comentou nos ultimos 7 dias
  const recuperados = on ? await recuperar(uid, id).catch((e) => ({ erro: e.message })) : null;
  return { ok: true, desde: set.desde || a.desde, recuperados };
}
async function apagarAuto(uid, id) {
  const r = await db.prepare('DELETE FROM ig_automacoes WHERE user_id = ? AND id = ? AND ativo = 0').run(uid, id);
  if (!r.changes) throw erro('Desligue a automação antes de apagar.');
  return { ok: true };
}

// ---------- post -> produto ----------
// produto com "padrao": true vale quando a legenda nao aponta nenhum (perfil que nao vende "projetos")
const produtoPadrao = (a) => J(a.produtos, []).find((p) => p.padrao) || { id: 'geral', nome: 'os projetos', url: a.url, contexto: '' };
// 28/12: a linha da oferta ("100 projetos de moveis de alvenaria...") manda; antes, "pergolado" e "pergola" contavam
// como 2 acertos no mesmo lugar e um "pergolado com vidro" na descricao ganhava da oferta de alvenaria.
function acertos(texto, termos) {
  const t = ` ${texto} `, posicoes = new Set();
  for (const termo of termos) { let i = t.indexOf(` ${termo}`); while (i >= 0) { posicoes.add(i); i = t.indexOf(` ${termo}`, i + 1); } }
  return { n: posicoes.size, pos: posicoes.size ? Math.min(...posicoes) : Infinity };
}
function detectarProduto(prods, legenda) {
  const linhas = String(legenda || '').split(/\n+/).map(norm).filter(Boolean);
  if (!linhas.length) return null;
  // 29/12: a linha do CTA ("comenta EU QUERO que eu te mando as guias de contas") tambem e oferta (perfis sem "projetos")
  const oferta = linhas.filter((l) => /\bprojetos?\b|\beu quero\b/.test(l)).join(' | ');
  const tudo = linhas.join(' | ');
  let melhor = null;
  for (const p of prods) {
    const termos = String(p.termos || '').split(',').map(norm).filter(Boolean);
    const o = acertos(oferta, termos), g = acertos(tudo, termos);
    if (!o.n && !g.n) continue;
    const c = { p, o: o.n, n: g.n, pos: o.n ? o.pos : 1e6 + g.pos };
    if (!melhor || c.o > melhor.o || (c.o === melhor.o && (c.n > melhor.n || (c.n === melhor.n && c.pos < melhor.pos)))) melhor = c;
  }
  return melhor?.p || null;
}
// null = a automacao nao vale neste post; { produto } = vale, com o produto deste post.
// por_post[media_id]: 'nao' (nunca neste post) | 'sim' (vale, produto pela legenda) | <id do produto>
function alvoDoPost(a, midia) {
  const por = J(a.por_post, {});
  const mid = midia?.id;
  const ov = mid ? por[mid] : null;
  if (ov === 'nao') return null;
  if (!ov) {
    if (a.posts_modo === 'escolhidos') return null;
    if (a.posts_modo === 'apos' && a.desde && midia?.publicado_em && tsMeta(midia.publicado_em) < Date.parse(a.desde)) return null;
    if (Number(a.so_reels) && midia?.tipo && !['reel', 'video'].includes(midia.tipo)) return null;
  }
  const prods = J(a.produtos, []);
  const p = (ov && ov !== 'sim' && prods.find((x) => x.id === ov)) || detectarProduto(prods, midia?.legenda) || produtoPadrao(a);
  return { produto: p };
}
async function infoMidia(uid, igId, mediaId, mv = {}) {
  if (!mediaId) return null;
  const m = await db.prepare('SELECT id, tipo, legenda, publicado_em FROM ig_midias WHERE user_id = ? AND id = ?').get(uid, mediaId);
  if (m && m.publicado_em) return m;
  try {
    const x = await comPagina(uid, igId, (pg) => T.get(mediaId, pg.token, { fields: 'id,caption,timestamp,media_type,media_product_type' }));
    return {
      id: mediaId, tipo: x.media_product_type === 'REELS' ? 'reel' : x.media_type === 'CAROUSEL_ALBUM' ? 'carrossel' : x.media_type === 'VIDEO' ? 'video' : 'imagem', legenda: x.caption || '',
      publicado_em: x.timestamp ? new Date(Date.parse(String(x.timestamp).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))).toISOString() : null,
    };
  } catch {
    return { id: mediaId, tipo: mv.media_product_type === 'REELS' ? 'reel' : null, legenda: '', publicado_em: null };
  }
}
const render = (t, ctx) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (ctx[k] != null ? ctx[k] : m));

// ---------- link rastreado ----------
const assinaLink = (cid, aid, mid) => hmac(`link.${cid}.${aid}.${mid}`).slice(0, 10);
async function linkRastreado(uid, cid, aid, mid) {
  const m = mid || '0';
  return `${await baseLinks(uid)}/r/${cid}-${aid}-${m}-${assinaLink(cid, aid, m)}`;
}
function comUtm(url, { slug, media, perfil }) {
  try {
    const u = new URL(url);
    u.searchParams.set('utm_source', 'instagram');
    u.searchParams.set('utm_medium', 'dm');
    u.searchParams.set('utm_campaign', slug);
    u.searchParams.set('utm_content', media || 'dm');
    if (perfil) u.searchParams.set('utm_term', perfil);
    return u.toString();
  } catch { return url; }
}
// GET /r/:codigo -> conta o clique e manda para a pagina com as UTMs
async function clique(codigo) {
  const m = String(codigo || '').match(/^(\d+)-(\d+)-(\w+)-([\w-]{10})$/);
  if (!m || assinaLink(m[1], m[2], m[3]) !== m[4]) return null;
  const [cid, aid, mid] = [Number(m[1]), Number(m[2]), m[3] === '0' ? null : m[3]];
  const c = await db.prepare('SELECT * FROM ig_conversas WHERE id = ?').get(cid);
  const a = await db.prepare('SELECT * FROM ig_automacoes WHERE id = ?').get(aid);
  if (!c || !a) return null;
  const conta = await db.prepare('SELECT username FROM ig_contas WHERE user_id = ? AND ig_id = ?').get(a.user_id, a.ig_id);
  // produto = o que foi para esta conversa no envio do link (evento "link"); senao, pela regra do post
  const ult = await db.prepare("SELECT detalhe FROM ig_eventos WHERE user_id = ? AND conversa_id = ? AND tipo = 'link' ORDER BY id DESC LIMIT 1").get(a.user_id, cid);
  const prods = J(a.produtos, []);
  let alvo = ult?.detalhe && prods.find((p) => p.id === ult.detalhe) ? { produto: prods.find((p) => p.id === ult.detalhe) } : null;
  if (!alvo) {
    const midia = mid ? await db.prepare('SELECT id, tipo, legenda, publicado_em FROM ig_midias WHERE user_id = ? AND id = ?').get(a.user_id, mid) : null;
    alvo = alvoDoPost({ ...a, posts_modo: 'todos', so_reels: 0 }, midia || { id: mid }) || { produto: produtoPadrao(a) };
  }
  await db.batch([
    ['UPDATE ig_conversas SET clique_em = COALESCE(clique_em, ?), cliques = cliques + 1, updated_at = ? WHERE id = ?', [agora(), agora(), cid]],
    ['INSERT INTO ig_eventos (user_id, automacao_id, conversa_id, media_id, tipo, detalhe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [a.user_id, aid, cid, mid, 'clique', alvo.produto.id, agora()]],
  ]);
  return comUtm(alvo.produto.url || a.url, { slug: a.slug, media: mid, perfil: conta?.username });
}

// ---------- registros ----------
const ev = (uid, aid, cid, mid, tipo, detalhe = null) => db.prepare('INSERT INTO ig_eventos (user_id, automacao_id, conversa_id, media_id, tipo, detalhe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run(uid, aid || null, cid || null, mid || null, tipo, detalhe == null ? null : String(detalhe).slice(0, 500), agora());
const guardaMsg = (uid, cid, direcao, tipo, texto, mid) => db.prepare('INSERT INTO ig_mensagens (user_id, conversa_id, direcao, tipo, texto, mid, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, mid) DO NOTHING')
  .run(uid, cid, direcao, tipo, texto == null ? null : String(texto).slice(0, 2000), mid || null, agora());
async function mexeConversa(id, set) {
  set.updated_at = agora();
  const ks = Object.keys(set);
  await db.prepare(`UPDATE ig_conversas SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...ks.map((k) => set[k]), id);
}
const contaPorIg = (igId) => db.prepare('SELECT * FROM ig_contas WHERE ig_id = ? AND ativo = 1 ORDER BY id LIMIT 1').get(String(igId || ''));
const autoPorId = (uid, id) => db.prepare('SELECT * FROM ig_automacoes WHERE user_id = ? AND id = ?').get(uid, id);

// manda uma DM; tenta os formatos na ordem e devolve o primeiro que a Meta aceitar
async function enviar(uid, igId, recipient, formatos) {
  let ult;
  for (const [nome, message] of formatos) {
    try {
      const r = await comPagina(uid, igId, (pg) => T.post(`${pg.page_id}/messages`, pg.token, { recipient, message }));
      return { ...r, formato: nome };
    } catch (e) {
      ult = e;
      // sem permissao, janela fechada (10), pessoa indisponivel (551), limite (613): outro formato nao resolve
      if (ERRO_PERMISSAO.has(e.code) || e.code === 551 || e.code === 613) break;
    }
  }
  throw ult;
}
const botaoLink = (texto, titulo, url) => ({ attachment: { type: 'template', payload: { template_type: 'button', text: texto.slice(0, 640), buttons: [{ type: 'web_url', url, title: String(titulo).slice(0, 20) }] } } });

// ---------- webhook ----------
async function receber(body) {
  const out = [];
  if (!body || !['instagram', 'page'].includes(body.object)) return [{ ignorado: 'objeto ' + (body?.object || '?') }];
  for (const e of body.entry || []) {
    const conta = await contaPorIg(e.id);
    if (conta) await setS(conta.user_id, 'igwh_' + conta.ig_id, agora()).catch(() => {});
    const changes = e.changes || (e.field ? [{ field: e.field, value: e.value }] : []);
    for (const ch of changes) {
      if (ch.field !== 'comments') continue;
      try { out.push(await comentario(conta, ch.value || {})); } catch (err) { console.error('ig comentario', err); out.push({ erro: err.message }); }
    }
    for (const m of e.messaging || []) {
      // chegou evento de mensagem/clique de alguem (nao o eco do proprio perfil): prova de que o direct esta liberado
      if (conta && !m.message?.is_echo) await setS(conta.user_id, 'igwhin_' + conta.ig_id, agora()).catch(() => {});
      try { out.push(await mensagem(conta, m)); } catch (err) { console.error('ig mensagem', err); out.push({ erro: err.message }); }
    }
  }
  return out;
}

// ---------- recuperador ----------
// Varre os comentarios dos posts dos ultimos 7 dias (a resposta privada so vale ate 7 dias depois do comentario)
// e atende os que tem a palavra-chave e ainda nao passaram por aqui. O ig_comentarios (unico por comment_id)
// impede dobrar com o webhook. Roda ao ligar a automacao, no botao do painel e no cron (rede de seguranca).
const SETE_DIAS = 7 * 86400e3 - 2 * 3600e3;
const tsMeta = (t) => (t ? Date.parse(String(t).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : NaN);
// simular: so lista o que faria (nao grava nem manda nada; vale com a automacao desligada). ignorarDesde: inclui os posts de antes do "desde"
async function recuperar(uid, aid, { max = 40, simular = false, ignorarDesde = false } = {}) {
  let a = await autoPorId(uid, aid);
  if (!a) throw erro('Automação não encontrada.', 404);
  if (!simular && !Number(a.ativo)) return { ignorado: 'automação desligada' };
  if (ignorarDesde) a = { ...a, desde: null };
  const teste = await testadores(uid, aid);
  const conta = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ig_id = ?').get(uid, a.ig_id);
  const out = { posts: 0, comentarios: 0, novos: 0, dms: 0, erros: 0, mais: false, detalhes: [] };
  const limite = Date.now() - SETE_DIAS;
  const ms = await comPagina(uid, a.ig_id, (pg) => T.get(`${a.ig_id}/media`, pg.token, { fields: 'id,caption,timestamp,media_type,media_product_type,comments_count', limit: 30 }));
  for (const x of ms.data || []) {
    if (tsMeta(x.timestamp) < limite) continue;
    const midia = { id: x.id, tipo: x.media_product_type === 'REELS' ? 'reel' : x.media_type === 'CAROUSEL_ALBUM' ? 'carrossel' : x.media_type === 'VIDEO' ? 'video' : 'imagem', legenda: x.caption || '', publicado_em: new Date(tsMeta(x.timestamp)).toISOString() };
    if (!alvoDoPost(a, midia) || !Number(x.comments_count ?? 1)) continue;
    out.posts++;
    let j = await comPagina(uid, a.ig_id, (pg) => T.get(`${x.id}/comments`, pg.token, { fields: 'id,text,timestamp,username,from', limit: 50 }));
    for (let pag = 0; pag < 10 && j; pag++) {
      const cs = (j.data || []).filter((cm) => tsMeta(cm.timestamp) >= limite);
      const ids = cs.map((cm) => String(cm.id));
      const vistos = ids.length ? new Set((await db.prepare(`SELECT comment_id FROM ig_comentarios WHERE user_id = ? AND comment_id IN (${ids.map(() => '?').join(',')})`).all(uid, ...ids)).map((r) => r.comment_id)) : new Set();
      for (const cm of cs) {
        out.comentarios++;
        if (vistos.has(String(cm.id))) continue;
        out.novos++;
        if (out.dms >= max) { out.mais = true; break; }
        const from = cm.from || (cm.username ? { username: cm.username } : {});
        if (simular) {
          const own = from.id === conta.ig_id || String(from.username || '').toLowerCase() === String(conta.username || '').toLowerCase();
          const casa = casaPalavra(cm.text, J(a.palavras, []));
          const foraTeste = teste.length && !teste.includes(String(from.username || '').toLowerCase());
          const acao = own ? 'proprio' : !casa ? 'sem_palavra' : foraTeste ? 'fora_do_teste' : 'dm';
          if (acao === 'dm') out.dms++;
          if (casa) out.detalhes.push({ post: x.id, produto: alvoDoPost(a, midia)?.produto?.id, usuario: from.username || null, tem_from_id: !!from.id, texto: String(cm.text || '').slice(0, 80), quando: cm.timestamp, acao });
          continue;
        }
        const r = await comentario(conta, { id: cm.id, from, media: { id: x.id }, text: cm.text || '' }, midia, 'recuperador').catch((e) => ({ acao: 'erro', detalhe: e.message }));
        if (r.acao === 'dm') out.dms++;
        if (r.acao === 'erro') out.erros++;
        if (r.acao === 'dm' || r.acao === 'erro') out.detalhes.push({ post: x.id, usuario: from.username || null, acao: r.acao, detalhe: r.detalhe || null });
      }
      if (out.mais || !j.paging?.next || cs.length < (j.data || []).length) break;
      j = await T.get(j.paging.next, null).catch(() => null);
    }
    if (out.mais) break;
  }
  if (simular) return { simulado: true, teste, ...out };
  await setS(uid, 'igrec_' + aid, JSON.stringify({ em: agora(), ...out, detalhes: undefined }));
  return out;
}
// no cron: rede de seguranca para comentario que o webhook nao entregou (poucas DMs por rodada)
async function recuperarTodas() {
  const autos = await db.prepare('SELECT user_id, id FROM ig_automacoes WHERE ativo = 1').all();
  const out = [];
  for (const a of autos) out.push({ automacao: a.id, ...(await recuperar(a.user_id, a.id, { max: 15 }).catch((e) => ({ erro: e.message }))) });
  return out;
}

// modo teste por automacao (settings igteste_<id>): lista de @ que podem receber; vazia = todo mundo
const testadores = async (uid, aid) => J(await getS(uid, 'igteste_' + aid), []).map((x) => String(x).replace(/^@/, '').toLowerCase()).filter(Boolean);

async function comentario(conta, v, midiaPre = null, origem = 'webhook') {
  if (!conta) return { ignorado: 'perfil fora do painel' };
  const uid = conta.user_id;
  const cid = String(v.id || v.comment_id || '');
  const from = v.from || {};
  const mediaId = String(v.media?.id || '');
  const texto = String(v.text || '');
  if (!cid) return { ignorado: 'sem id' };
  const ins = await db.prepare(`INSERT INTO ig_comentarios (user_id, ig_id, comment_id, from_id, username, media_id, texto, acao, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'novo', ?)
    ON CONFLICT(user_id, comment_id) DO NOTHING`).run(uid, conta.ig_id, cid, from.id || null, from.username || null, mediaId || null, texto.slice(0, 2000), agora());
  if (!ins.changes) return { ignorado: 'repetido (a Meta mandou de novo)' };
  const marca = async (acao, aid = null, detalhe = null) => {
    await db.prepare('UPDATE ig_comentarios SET acao = ?, automacao_id = ?, detalhe = ? WHERE user_id = ? AND comment_id = ?').run(acao, aid, detalhe == null ? null : String(detalhe).slice(0, 500), uid, cid);
    return { comentario: cid, acao, detalhe };
  };
  if ((from.id && from.id === conta.ig_id) || (from.username && String(from.username).toLowerCase() === String(conta.username || '').toLowerCase())) return marca('proprio');
  const autos = await db.prepare('SELECT * FROM ig_automacoes WHERE user_id = ? AND ig_id = ? AND ativo = 1 ORDER BY id').all(uid, conta.ig_id);
  if (!autos.length) return marca('sem_automacao');
  const comPalavra = autos.filter((a) => casaPalavra(texto, J(a.palavras, [])));
  if (!comPalavra.length) return marca('sem_palavra');
  const midia = midiaPre || (await infoMidia(uid, conta.ig_id, mediaId, v.media || {}));
  let a = null, alvo = null;
  for (const x of comPalavra) { alvo = alvoDoPost(x, midia); if (alvo) { a = x; break; } }
  if (!a) return marca('post_fora');
  // modo teste: so os @ da lista recebem; os outros voltam para a fila (o recuperador atende quando o teste acabar)
  const teste = await testadores(uid, a.id);
  if (teste.length && !teste.includes(String(from.username || '').toLowerCase())) {
    await db.prepare('DELETE FROM ig_comentarios WHERE user_id = ? AND comment_id = ?').run(uid, cid);
    return { comentario: cid, acao: 'fora_do_teste' };
  }
  // uma vez por pessoa por post
  const ja = from.id && (await db.prepare("SELECT 1 AS x FROM ig_comentarios WHERE user_id = ? AND ig_id = ? AND from_id = ? AND media_id = ? AND acao = 'dm' AND comment_id <> ?").get(uid, conta.ig_id, from.id, mediaId, cid));
  if (ja) return marca('repetido', a.id);

  const ctx = { produto: alvo.produto.nome, nome: from.username ? '@' + from.username : '', perfil: '@' + (conta.username || '') };
  // 1) resposta publica (sorteada)
  let pub = null;
  try {
    const r = await comPagina(uid, conta.ig_id, (pg) => T.form(`${cid}/replies`, pg.token, { message: render(sorteia(J(a.respostas, null) || PADRAO.respostas), ctx) }));
    pub = r.id ? 'ok' : 'ok?';
  } catch (e) { pub = 'erro: ' + e.message; }
  // 2) resposta privada (1a DM).
  //    link direto: ja vai com o botao do link rastreado (nao depende do clique no botao postback, que so chega com Acesso Avancado)
  //    normal: botao postback; se a Meta recusar o modelo, resposta rapida; por fim, texto
  const direto = !!Number(a.link_direto);
  let c = null, criada = false, t1, b1, formatos, preferido = null;
  if (direto) {
    // a conversa nasce antes do envio: o link leva o id dela
    const chave = String(from.id || 'cm_' + cid);
    c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND ig_id = ? AND (igsid = ? OR from_id = ?) ORDER BY id DESC LIMIT 1').get(uid, conta.ig_id, chave, chave);
    if (!c) {
      await db.prepare(`INSERT INTO ig_conversas (user_id, ig_id, igsid, from_id, username, automacao_id, media_id, comment_id, etapa, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dm1', ?, ?) ON CONFLICT(user_id, ig_id, igsid) DO NOTHING`).run(uid, conta.ig_id, chave, from.id || null, from.username || null, a.id, mediaId || null, cid, agora(), agora());
      c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND ig_id = ? AND igsid = ?').get(uid, conta.ig_id, chave);
      criada = true;
    }
    const url = await linkRastreado(uid, c.id, a.id, mediaId);
    t1 = render(a.dm2_texto || PADRAO.dm2_texto, ctx).slice(0, 640);
    b1 = String(a.dm2_botao || PADRAO.dm2_botao).slice(0, 20);
    formatos = [['link', botaoLink(t1, b1, url)], ['texto', { text: `${t1}\n\n${url}` }]];
  } else {
    const payload = `B1|${a.id}|${mediaId || 0}`;
    t1 = render(a.dm1_texto || PADRAO.dm1_texto, ctx).slice(0, 640);
    b1 = String(a.dm1_botao || PADRAO.dm1_botao).slice(0, 20);
    preferido = await getS(uid, 'igfmt_' + conta.ig_id);
    formatos = [
      ['botao', { attachment: { type: 'template', payload: { template_type: 'button', text: t1, buttons: [{ type: 'postback', title: b1, payload }] } } }],
      ['resposta_rapida', { text: t1, quick_replies: [{ content_type: 'text', title: b1, payload }] }],
      ['texto', { text: t1.replace(/toca no bot[aã]o[^.!]*[.!]?/i, '').trim() + '\n\nMe responde "QUERO" aqui que eu te mando o link 👇' }],
    ];
    if (preferido) formatos = [...formatos.filter((f) => f[0] === preferido), ...formatos.filter((f) => f[0] !== preferido)];
  }
  let r;
  try { r = await enviar(uid, conta.ig_id, { comment_id: cid }, formatos); } catch (e) {
    if (criada) await db.prepare('DELETE FROM ig_conversas WHERE id = ?').run(c.id);
    await ev(uid, a.id, null, mediaId, 'erro', 'DM do comentário: ' + e.message);
    return marca('erro', a.id, e.message);
  }
  if (!direto && r.formato !== preferido) await setS(uid, 'igfmt_' + conta.ig_id, r.formato);
  const igsid = String(r.recipient_id || from.id);
  if (direto) {
    const ag = agora();
    // sem acompanhamento aqui: a resposta privada nao abre a janela de 24 h (so abre quando a pessoa escreve)
    await mexeConversa(c.id, {
      from_id: from.id || c.from_id || null, username: from.username || c.username || null, automacao_id: a.id, media_id: mediaId || null, comment_id: cid,
      etapa: Number(c.assumida) ? c.etapa : 'link', dm1_em: ag, link_em: ag, acomp_para: null, acomp_em: null,
    });
    if (igsid && igsid !== c.igsid) await mexeConversa(c.id, { igsid }).catch(() => {});
  } else {
    await db.prepare(`INSERT INTO ig_conversas (user_id, ig_id, igsid, from_id, username, automacao_id, media_id, comment_id, etapa, dm1_em, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dm1', ?, ?, ?) ON CONFLICT(user_id, ig_id, igsid) DO UPDATE SET from_id = excluded.from_id, username = COALESCE(excluded.username, ig_conversas.username),
      automacao_id = excluded.automacao_id, media_id = excluded.media_id, comment_id = excluded.comment_id, etapa = 'dm1', dm1_em = excluded.dm1_em, updated_at = excluded.updated_at`)
      .run(uid, conta.ig_id, igsid, from.id || null, from.username || null, a.id, mediaId || null, cid, agora(), agora(), agora());
    c = await db.prepare('SELECT id FROM ig_conversas WHERE user_id = ? AND ig_id = ? AND igsid = ?').get(uid, conta.ig_id, igsid);
  }
  await guardaMsg(uid, c.id, 'in', 'comentario', texto, null);
  await guardaMsg(uid, c.id, 'out', 'dm1:' + r.formato, t1 + `  [${r.formato === 'texto' ? (direto ? 'link no texto' : 'sem botão') : b1}${direto ? ' → ' + alvo.produto.id : ''}]`, r.message_id);
  await ev(uid, a.id, c.id, mediaId, 'comentario', alvo.produto.id + (origem === 'recuperador' ? ' · recuperado' : ''));
  await ev(uid, a.id, c.id, mediaId, 'dm', r.formato);
  if (direto) await ev(uid, a.id, c.id, mediaId, 'link', alvo.produto.id);
  // ja conversava no direct antes do comentario? entao a conversa e do Heitor: so o link, sem IA nem acompanhamento
  if (await jaConversava(uid, conta.ig_id, igsid)) {
    await mexeConversa(c.id, { assumida: 1, etapa: 'existente' });
    await ev(uid, a.id, c.id, mediaId, 'humano', 'já conversava no direct');
  }
  return marca('dm', a.id, `${r.formato} · público: ${pub} · produto: ${alvo.produto.id}${origem === 'recuperador' ? ' · recuperado' : ''}`);
}

// Ha mensagem no direct com essa pessoa de antes da 1a DM da automacao? (le as ultimas mensagens da conversa pela Graph API)
async function jaConversava(uid, igId, igsid) {
  try {
    const j = await comPagina(uid, igId, (pg) => T.get(`${pg.page_id}/conversations`, pg.token, { platform: 'instagram', user_id: igsid, fields: 'messages.limit(10){created_time}' }));
    const ms = (j.data || []).flatMap((cv) => cv.messages?.data || []);
    const limite = Date.now() - 10 * 60e3;
    return ms.some((x) => tsMeta(x.created_time) < limite);
  } catch { return false; }
}
// mensagem que o sistema nao atende (nao e lead da automacao, ou a IA ja saiu): so conta, sem chamar a IA
const ignora = (uid, igId, motivo, c = null) => ev(uid, c?.automacao_id || null, c?.id || null, null, 'ignorada', JSON.stringify({ ig: igId, motivo })).then(() => ({ ignorado: motivo }));

// 2a DM: o link (abre a janela de 24 h quando vem do botao)
async function enviarLink(uid, conta, c, aid, mediaId, origem) {
  const a = await autoPorId(uid, aid);
  if (!a) return { ignorado: 'automação apagada' };
  const midia = mediaId ? await infoMidia(uid, conta.ig_id, mediaId) : null;
  const alvo = alvoDoPost({ ...a, posts_modo: 'todos', so_reels: 0 }, midia || { id: mediaId }) || { produto: produtoPadrao(a) };
  const url = await linkRastreado(uid, c.id, a.id, mediaId);
  const ctx = { produto: alvo.produto.nome, nome: c.username ? '@' + c.username : '', perfil: '@' + (conta.username || '') };
  const t2 = render(a.dm2_texto || PADRAO.dm2_texto, ctx);
  const r = await enviar(uid, conta.ig_id, { id: c.igsid }, [
    ['botao', botaoLink(t2, a.dm2_botao || PADRAO.dm2_botao, url)],
    ['texto', { text: `${t2}\n\n${url}` }],
  ]);
  const ag = agora();
  await mexeConversa(c.id, {
    etapa: Number(c.assumida) ? c.etapa : 'link', link_em: ag, automacao_id: a.id, media_id: mediaId || c.media_id || null,
    acomp_para: Number(a.acomp_ativo) ? new Date(Date.now() + Number(a.acomp_horas || 2) * 3600e3).toISOString() : null, acomp_em: null,
    ...(origem === 'botao' ? { botao_em: c.botao_em || ag } : {}),
  });
  await guardaMsg(uid, c.id, 'out', 'link', `${t2}  [${a.dm2_botao || PADRAO.dm2_botao} → ${alvo.produto.id}]`, r.message_id);
  if (origem === 'botao') await ev(uid, a.id, c.id, mediaId, 'botao');
  await ev(uid, a.id, c.id, mediaId, 'link', alvo.produto.id);
  return { link: c.id, produto: alvo.produto.id, formato: r.formato };
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ECO_ESPERA = { ms: 1500 };
async function mensagem(conta, m) {
  if (!conta) {
    conta = (await contaPorIg(m.recipient?.id)) || (await contaPorIg(m.sender?.id));
    if (!conta) return { ignorado: 'perfil fora do painel' };
  }
  const uid = conta.user_id;
  const eco = !!m.message?.is_echo;
  const contato = String((eco ? m.recipient?.id : m.sender?.id) || '');
  if (!contato || contato === conta.ig_id) return { ignorado: 'sem contato' };
  if (!m.message && !m.postback) return { ignorado: 'evento sem mensagem' };
  if (m.message?.is_deleted || m.message?.is_unsupported) return { ignorado: 'apagada/sem suporte' };
  const mid = m.message?.mid || m.postback?.mid || null;
  let c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND ig_id = ? AND (igsid = ? OR from_id = ?) ORDER BY id DESC LIMIT 1').get(uid, conta.ig_id, contato, contato);
  const texto = String(m.message?.text || m.postback?.title || '').slice(0, 2000);

  if (eco) {
    if (!c) return { ignorado: 'eco sem conversa' };
    // a mensagem que o proprio painel mandou volta como eco: ja esta guardada pelo mid
    const nossa = async () => mid && (await db.prepare('SELECT 1 AS x FROM ig_mensagens WHERE user_id = ? AND mid = ?').get(uid, mid));
    if (await nossa()) return { ignorado: 'eco do painel' };
    await espera(ECO_ESPERA.ms);
    if (await nossa()) return { ignorado: 'eco do painel' };
    const recente = await db.prepare("SELECT 1 AS x FROM ig_mensagens WHERE user_id = ? AND conversa_id = ? AND direcao = 'out' AND tipo <> 'humano' AND created_at >= ?").get(uid, c.id, new Date(Date.now() - 20e3).toISOString());
    if (recente) return { ignorado: 'eco provável do painel' };
    // alguem respondeu pelo app do Instagram: a IA para nessa conversa
    await guardaMsg(uid, c.id, 'out', 'humano', texto || '[mídia]', mid);
    if (!Number(c.assumida)) { await mexeConversa(c.id, { assumida: 1, etapa: 'humano', acomp_para: null }); await ev(uid, c.automacao_id, c.id, c.media_id, 'humano', 'respondeu pelo app'); }
    return { assumida: c.id };
  }

  const payload = String(m.postback?.payload || m.message?.quick_reply?.payload || '');
  const btn = payload.match(/^B1\|(\d+)\|(\w+)$/);
  if (!c) {
    // so atende quem entrou pela automacao de comentario; o resto do direct e do Heitor (nao chama a IA, nao gasta nada)
    if (!btn) return ignora(uid, conta.ig_id, 'não é lead da automação');
    await db.prepare(`INSERT INTO ig_conversas (user_id, ig_id, igsid, automacao_id, media_id, etapa, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'dm1', ?, ?)
      ON CONFLICT(user_id, ig_id, igsid) DO NOTHING`).run(uid, conta.ig_id, contato, Number(btn[1]), btn[2] === '0' ? null : btn[2], agora(), agora());
    c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND ig_id = ? AND igsid = ?').get(uid, conta.ig_id, contato);
  }
  const g = await guardaMsg(uid, c.id, 'in', btn ? 'botao' : 'texto', texto || (m.message?.attachments ? '[mídia]' : ''), mid);
  if (mid && !g.changes) return { ignorado: 'repetida (a Meta mandou de novo)' };
  const quando = m.timestamp ? new Date(Number(m.timestamp)).toISOString() : agora();
  const set = { ultima_interacao: quando > (c.ultima_interacao || '') ? quando : c.ultima_interacao };
  if (c.igsid !== contato) set.igsid = contato;
  await mexeConversa(c.id, set);
  c = { ...c, ...set };
  // evento atrasado (a Meta reenvia por ate 36 h): so guarda, nao responde
  if (Date.now() - Date.parse(quando) > 2 * 3600e3) return { guardado: c.id, motivo: 'mensagem antiga' };

  if (btn) return enviarLink(uid, conta, c, Number(btn[1]), btn[2] === '0' ? null : btn[2], 'botao');

  // respostas rapidas do acompanhamento
  if (payload === 'AC|ok' || payload === 'AC|duvida') {
    await mexeConversa(c.id, { respondeu_em: agora(), acomp_para: null, etapa: 'conversa' });
    await ev(uid, c.automacao_id, c.id, c.media_id, 'resposta', payload === 'AC|ok' ? 'acomp: já vi' : 'acomp: dúvida');
    if (Number(c.assumida)) return { assumida: c.id };
    return responderFixo(uid, conta, c, payload === 'AC|ok' ? 'Que bom! 😊 Qualquer coisa é só me chamar aqui.' : 'Claro! Me conta qual é a sua dúvida que eu te ajudo 😊');
  }

  await mexeConversa(c.id, { respondeu_em: agora(), acomp_para: null, ...(['link', 'acomp', 'dm1'].includes(c.etapa) ? { etapa: 'conversa' } : {}) });
  await ev(uid, c.automacao_id, c.id, c.media_id, 'resposta');
  if (Number(c.assumida)) return ignora(uid, conta.ig_id, c.etapa === 'existente' ? 'já conversava no direct (você responde)' : 'conversa com você', c);
  if (Number(c.precisa_humano)) return ignora(uid, conta.ig_id, 'passada para você', c);
  // a IA so atende nas 24 h depois de a pessoa entrar pela automacao
  const entrada = Date.parse(c.botao_em || c.dm1_em || c.created_at);
  if (Date.now() - entrada > 24 * 3600e3) return ignora(uid, conta.ig_id, 'mais de 24 h depois do comentário', c);
  const a = c.automacao_id ? await autoPorId(uid, c.automacao_id) : null;
  if (!a || !Number(a.ativo)) return { ignorado: 'automação desligada' };
  // escreveu a palavra-chave no direct e ainda nao tinha o link: manda o link
  if (!c.link_em && casaPalavra(texto, J(a.palavras, []))) return enviarLink(uid, conta, c, a.id, c.media_id, 'palavra');
  if (!texto) return { ignorado: 'mídia sem texto' };
  if (/^\s*(parar|pare|sair|stop|apagar meus dados)\s*$/i.test(texto)) {
    await mexeConversa(c.id, { assumida: 1, precisa_humano: 1, etapa: 'humano' });
    await ev(uid, a.id, c.id, c.media_id, 'humano', 'pediu para parar');
    return responderFixo(uid, conta, c, 'Tudo bem! Não te mando mais mensagens automáticas. Se precisar, é só chamar 🙂');
  }
  if (!Number(a.ia_ativa)) return { ignorado: 'IA desligada' };
  return responderIA(uid, conta, c, a);
}

async function responderFixo(uid, conta, c, texto) {
  const r = await enviar(uid, conta.ig_id, { id: c.igsid }, [['texto', { text: texto }]]);
  await guardaMsg(uid, c.id, 'out', 'fixo', texto, r.message_id);
  return { fixo: c.id };
}

async function contextoIA(uid, conta, c, a) {
  const midia = c.media_id ? await infoMidia(uid, conta.ig_id, c.media_id) : null;
  const alvo = alvoDoPost({ ...a, posts_modo: 'todos', so_reels: 0 }, midia || { id: c.media_id }) || { produto: produtoPadrao(a) };
  const hist = await db.prepare('SELECT direcao, tipo, texto FROM ig_mensagens WHERE user_id = ? AND conversa_id = ? ORDER BY id DESC LIMIT 16').all(uid, c.id);
  return { produto: alvo.produto, historico: hist.reverse().filter((h) => h.tipo !== 'comentario').map((h) => ({ direcao: h.direcao, texto: String(h.texto || '').replace(/\s+\[[^\]]*\]$/, '') })) };
}

async function responderIA(uid, conta, c, a) {
  if (Number(c.ia_msgs || 0) >= Number(a.ia_max ?? 8)) {
    if (!Number(c.precisa_humano)) { await mexeConversa(c.id, { precisa_humano: 1, acomp_para: null }); await ev(uid, a.id, c.id, c.media_id, 'humano', 'limite da IA'); }
    return { ignorado: 'limite de mensagens da IA' };
  }
  if (!T.provedorIa(a.ia_modelo)) return { ignorado: 'sem chave de IA' };
  // ja disse nao 3 vezes: a IA para (o prompt ja para de insistir depois da 2a)
  const recusas = Number((await db.prepare("SELECT COUNT(*) AS n FROM ig_eventos WHERE user_id = ? AND conversa_id = ? AND tipo = 'recusa'").get(uid, c.id))?.n || 0);
  if (recusas >= 3) return { ignorado: 'a pessoa recusou 3 vezes' };
  const { produto, historico } = await contextoIA(uid, conta, c, a);
  let o;
  try { o = await T.ia(opIA(conta, a, produto, historico, { recusas, temLink: !!c.link_em })); } catch (e) {
    await ev(uid, a.id, c.id, c.media_id, 'erro', e.message);
    return { erro: e.message };
  }
  if (!o) return { ignorado: 'nada para responder' };
  const gasto = JSON.stringify({ m: o.modelo, u: o.uso, c: o.custo_usd, link: !!o.mandar_link });
  if (o.recusou) await ev(uid, a.id, c.id, c.media_id, 'recusa');
  if (!o.texto || o.chamar_humano) await ev(uid, a.id, c.id, c.media_id, 'ia_uso', gasto);
  if (o.chamar_humano && !Number(c.precisa_humano)) { await mexeConversa(c.id, { precisa_humano: 1, acomp_para: null }); await ev(uid, a.id, c.id, c.media_id, 'humano', 'IA pediu'); }
  if (!o.texto) return { humano: c.id };
  const url = o.mandar_link ? await linkRastreado(uid, c.id, a.id, c.media_id) : null;
  const r = await enviar(uid, conta.ig_id, { id: c.igsid }, url
    ? [['botao', botaoLink(o.texto, a.dm2_botao || PADRAO.dm2_botao, url)], ['texto', { text: `${o.texto}\n\n${url}` }]]
    : [['texto', { text: o.texto }]]);
  await mexeConversa(c.id, { ia_msgs: Number(c.ia_msgs || 0) + 1 });
  await guardaMsg(uid, c.id, 'out', url ? 'ia+link' : 'ia', o.texto + (url ? `  [${a.dm2_botao || PADRAO.dm2_botao}]` : ''), r.message_id);
  await ev(uid, a.id, c.id, c.media_id, 'ia', gasto);
  if (url && !c.link_em) { await mexeConversa(c.id, { link_em: agora() }); await ev(uid, a.id, c.id, c.media_id, 'link', produto.id); }
  return { ia: c.id, link: !!url };
}

// ---------- acompanhamento (cron) ----------
async function acompanhar() {
  const rs = await db.prepare('SELECT * FROM ig_conversas WHERE acomp_para IS NOT NULL AND acomp_para <= ? AND acomp_em IS NULL AND assumida = 0 AND precisa_humano = 0 ORDER BY acomp_para LIMIT 60').all(agora());
  const out = [];
  for (const c of rs) {
    const a = await autoPorId(c.user_id, c.automacao_id);
    const conta = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ig_id = ?').get(c.user_id, c.ig_id);
    const fecha = (motivo) => mexeConversa(c.id, { acomp_para: null, ...(motivo ? { erro: motivo } : {}) });
    if (!a || !conta || !Number(a.ativo) || !Number(a.acomp_ativo)) { await fecha(); continue; }
    if (c.respondeu_em && c.link_em && c.respondeu_em > c.link_em) { await fecha(); continue; }
    // so dentro da janela de 24 h desde a ultima interacao da pessoa (margem de 20 min)
    if (!c.ultima_interacao || Date.now() - Date.parse(c.ultima_interacao) > (24 * 60 - 20) * 60e3) {
      await fecha('acompanhamento não enviado: janela de 24 h fechada');
      await ev(c.user_id, a.id, c.id, c.media_id, 'acomp_perdido');
      out.push({ conversa: c.id, perdido: true });
      continue;
    }
    const texto = render(a.acomp_texto || PADRAO.acomp_texto, { nome: c.username ? '@' + c.username : '', perfil: '@' + (conta.username || '') });
    try {
      const r = await enviar(c.user_id, c.ig_id, { id: c.igsid }, [
        ['resposta_rapida', { text: texto, quick_replies: [{ content_type: 'text', title: 'Tenho uma dúvida', payload: 'AC|duvida' }, { content_type: 'text', title: 'Já vi, obrigado(a)', payload: 'AC|ok' }] }],
        ['texto', { text: texto }],
      ]);
      await mexeConversa(c.id, { acomp_em: agora(), acomp_para: null, etapa: 'acomp' });
      await guardaMsg(c.user_id, c.id, 'out', 'acomp', texto, r.message_id);
      await ev(c.user_id, a.id, c.id, c.media_id, 'acomp');
      out.push({ conversa: c.id, ok: true });
    } catch (e) {
      await fecha('acompanhamento: ' + e.message);
      await ev(c.user_id, a.id, c.id, c.media_id, 'erro', 'acompanhamento: ' + e.message);
      out.push({ conversa: c.id, erro: e.message });
    }
  }
  return out;
}
async function rotina() { return { acompanhamento: await acompanhar(), recuperador: await recuperarTodas().catch((e) => ({ erro: e.message })) }; }

// ---------- conexao (status e inscricao no webhook) ----------
const webhookUrl = (base) => `${base}/api/ig/webhook`;
async function status(uid, base, { igId = null } = {}) {
  const perms = J(await getS(uid, 'ig_token_perms'), []);
  const temToken = !!(await getS(uid, 'ig_token'));
  const faltamPerms = PERMS.filter(([p]) => !perms.includes(p)).map(([p, d]) => ({ perm: p, para: d }));
  const prov = T.provedorIa(ia.MODELO_PADRAO);
  const out = {
    app_id: APP_ID, webhook_url: webhookUrl(base), verify_token: verifyToken(),
    privacidade_url: `${base}/privacidade`, termos_url: `${base}/termos`, exclusao_url: `${base}/exclusao-dados`,
    token: temToken, perms, faltam_perms: faltamPerms, app_secret: !!appSecret(), ia: prov ? `${prov.nome} (${prov.modelo})` : null,
    app_inscrito: null, app_campos: [], faltando: [], contas: [],
  };
  if (!temToken) out.faltando.push('colar o token novo (botão "Trocar token" em Social Media)');
  else if (faltamPerms.length) out.faltando.push('token sem ' + faltamPerms.map((x) => x.perm).join(', '));
  if (!out.app_secret) out.faltando.push('App Secret na Vercel (META_APP_SECRET)');
  if (out.app_secret) {
    try {
      const j = await T.get(`${APP_ID}/subscriptions`, `${APP_ID}|${appSecret()}`);
      const s = (j.data || []).find((x) => x.object === 'instagram');
      out.app_campos = (s?.fields || []).map((f) => f.name || f);
      out.app_callback = s?.callback_url || null;
      out.app_inscrito = !!(s && s.active !== false && CAMPOS_APP.split(',').every((f) => out.app_campos.includes(f)) && s.callback_url === out.webhook_url);
    } catch (e) { out.app_inscrito = false; out.app_erro = e.message; }
    if (!out.app_inscrito) out.faltando.push('app inscrito no webhook do Instagram (botão "Inscrever webhook")');
  }
  const contas = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ativo = 1 ORDER BY ordem, id').all(uid);
  const comAuto = new Set((await db.prepare('SELECT DISTINCT ig_id FROM ig_automacoes WHERE user_id = ?').all(uid)).map((r) => r.ig_id));
  for (const c of contas.filter((x) => (igId ? x.ig_id === igId : comAuto.has(x.ig_id)))) {
    const k = { ig_id: c.ig_id, username: c.username, pagina: null, pagina_inscrita: null, ultimo_webhook: await getS(uid, 'igwh_' + c.ig_id), faltando: [] };
    if (temToken) {
      try {
        const pg = await pagina(uid, c.ig_id);
        k.pagina = pg.nome; k.page_id = pg.page_id;
        const j = await comPagina(uid, c.ig_id, (p) => T.get(`${p.page_id}/subscribed_apps`, p.token));
        const s = (j.data || []).find((x) => String(x.id) === APP_ID);
        k.pagina_campos = s?.subscribed_fields || [];
        k.pagina_inscrita = !!s;
      } catch (e) { k.erro = e.message; k.pagina_inscrita = false; }
      if (!k.pagina) k.faltando.push(`achar a página do @${c.username} com o token`);
      else if (!k.pagina_inscrita) k.faltando.push(`página ${k.pagina} inscrita no app (botão "Inscrever webhook")`);
    }
    k.pronto = !k.faltando.length;
    out.contas.push(k);
  }
  out.pronto = !out.faltando.length;
  return out;
}

async function inscrever(uid, base, { igId = null } = {}) {
  const res = { app: null, paginas: [] };
  if (!appSecret()) res.app = { erro: 'Falta o META_APP_SECRET na Vercel.' };
  else {
    try {
      await T.form(`${APP_ID}/subscriptions`, `${APP_ID}|${appSecret()}`, { object: 'instagram', callback_url: webhookUrl(base), fields: CAMPOS_APP, verify_token: verifyToken(), include_values: 'true' });
      res.app = { ok: true };
    } catch (e) { res.app = { erro: e.message }; }
  }
  const alvo = igId ? [igId] : (await db.prepare('SELECT DISTINCT ig_id FROM ig_automacoes WHERE user_id = ?').all(uid)).map((r) => r.ig_id);
  for (const ig of alvo) {
    try {
      await comPagina(uid, ig, async (pg) => {
        try { await T.form(`${pg.page_id}/subscribed_apps`, pg.token, { subscribed_fields: 'messages,messaging_postbacks,feed' }); } catch (e) {
          if (e.code === 190) throw e;
          await T.form(`${pg.page_id}/subscribed_apps`, pg.token, { subscribed_fields: 'messages' });
        }
      });
      res.paginas.push({ ig_id: ig, ok: true });
    } catch (e) { res.paginas.push({ ig_id: ig, erro: e.message }); }
  }
  return res;
}
// chamado quando o token e trocado em Social Media: esquece os tokens de pagina antigos e reinscreve
async function aposTrocarToken(uid, base) {
  await esqueceTokens(uid);
  const temAuto = await db.prepare('SELECT 1 AS x FROM ig_automacoes WHERE user_id = ? LIMIT 1').get(uid);
  if (!temAuto) return null;
  return inscrever(uid, base || (await baseLinks(uid))).catch((e) => ({ erro: e.message }));
}

// ---------- telas ----------
const ALERTA_HORAS = 2;
const ETAPAS = ['comentario', 'dm', 'botao', 'link', 'clique', 'resposta', 'venda'];
async function painel(uid, dias = 30) {
  dias = Math.min(365, Math.max(1, Number(dias) || 30));
  const desde = new Date(Date.now() - dias * 86400e3).toISOString();
  const [contas, autos, evs, pend] = await Promise.all([
    db.prepare('SELECT ig_id, username, foto, cor, nome FROM ig_contas WHERE user_id = ? AND ativo = 1 ORDER BY ordem, id').all(uid),
    db.prepare('SELECT * FROM ig_automacoes WHERE user_id = ? ORDER BY id').all(uid),
    db.prepare(`SELECT automacao_id, tipo, COUNT(DISTINCT CASE WHEN conversa_id IS NULL THEN 'e' || id ELSE 'c' || conversa_id END) AS n FROM ig_eventos
      WHERE user_id = ? AND created_at >= ? GROUP BY automacao_id, tipo`).all(uid, desde),
    db.prepare('SELECT automacao_id, COUNT(*) AS n FROM ig_conversas WHERE user_id = ? AND (precisa_humano = 1 OR assumida = 1) AND updated_at >= ? GROUP BY automacao_id').all(uid, desde),
  ]);
  const vendas = autos.length ? await db.prepare(`SELECT LOWER(utm_campaign) AS camp, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS fat FROM orders WHERE user_id = ? AND status = 'approved'
    AND LOWER(utm_source) = 'instagram' AND LOWER(utm_medium) = 'dm' AND created_at >= ? GROUP BY LOWER(utm_campaign)`).all(uid, desde) : [];
  const recs = autos.length ? await db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'igrec_%'").all(uid) : [];
  const testes = autos.length ? await db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'igteste_%'").all(uid) : [];
  const igns = await db.prepare("SELECT detalhe FROM ig_eventos WHERE user_id = ? AND tipo = 'ignorada' AND created_at >= ?").all(uid, desde);
  // DMs mandadas ha mais de 2 h (ultimos 7 dias) sem NENHUMA mensagem/clique de ninguem chegando depois: o direct nao esta liberado (Acesso Avancado)
  const chegadas = autos.length ? await db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key LIKE 'igwhin_%'").all(uid) : [];
  const dmsVelhas = autos.length ? await db.prepare("SELECT automacao_id, MIN(created_at) AS primeiro, COUNT(*) AS n FROM ig_eventos WHERE user_id = ? AND tipo = 'dm' AND created_at >= ? AND created_at <= ? GROUP BY automacao_id")
    .all(uid, new Date(Date.now() - 7 * 86400e3).toISOString(), new Date(Date.now() - ALERTA_HORAS * 3600e3).toISOString()) : [];
  const alertaMsgs = (igId) => {
    const ids = new Set(autos.filter((a) => a.ig_id === igId).map((a) => Number(a.id)));
    const ds = dmsVelhas.filter((d) => ids.has(Number(d.automacao_id)));
    const n = ds.reduce((t, d) => t + Number(d.n || 0), 0);
    if (!n) return null;
    const primeiro = ds.map((d) => d.primeiro).sort()[0];
    const ultimo = chegadas.find((r) => r.key === 'igwhin_' + igId)?.value || null;
    return ultimo && ultimo >= primeiro ? null : { dms: n, desde: primeiro, ultima_mensagem: ultimo };
  };
  const ignoradas = (igId) => {
    const out = { total: 0, motivos: {} };
    for (const e of igns) { const d = J(e.detalhe, {}); if (d.ig !== igId) continue; out.total++; out.motivos[d.motivo] = (out.motivos[d.motivo] || 0) + 1; }
    return out;
  };
  const usos = autos.length ? await db.prepare("SELECT automacao_id, conversa_id, detalhe FROM ig_eventos WHERE user_id = ? AND tipo IN ('ia', 'ia_uso') AND created_at >= ?").all(uid, desde) : [];
  const gastoIA = (aid) => {
    const g = { respostas: 0, conversas: new Set(), in: 0, out: 0, cache_lida: 0, cache_criada: 0, usd: 0 };
    for (const e of usos.filter((x) => Number(x.automacao_id) === Number(aid))) {
      const d = J(e.detalhe, null);
      if (!d?.u) continue;
      g.respostas++; g.conversas.add(e.conversa_id);
      for (const k of ['in', 'out', 'cache_lida', 'cache_criada']) g[k] += Number(d.u[k] || 0);
      g.usd += Number(d.c || 0);
    }
    const nc = g.conversas.size;
    return { ...g, conversas: nc, usd_conversa: nc ? g.usd / nc : 0, usd_mes: (g.usd / dias) * 30 };
  };
  const nEv = (aid, tipo) => Number(evs.find((e) => Number(e.automacao_id) === Number(aid) && e.tipo === tipo)?.n || 0);
  return {
    dias, ia: !!T.provedorIa(), padrao: PADRAO,
    contas: contas.map((c) => ({
      ...c, ignoradas: ignoradas(c.ig_id), alerta_mensagens: alertaMsgs(c.ig_id),
      automacoes: autos.filter((a) => a.ig_id === c.ig_id).map((a) => {
        const v = vendas.find((x) => x.camp === a.slug.toLowerCase());
        const funil = Object.fromEntries(ETAPAS.map((k) => [k, k === 'venda' ? Number(v?.n || 0) : nEv(a.id, k)]));
        return {
          ...a, palavras: J(a.palavras, []), respostas: J(a.respostas, []), produtos: J(a.produtos, []), por_post: J(a.por_post, {}),
          ativo: !!Number(a.ativo), so_reels: !!Number(a.so_reels), link_direto: !!Number(a.link_direto), acomp_ativo: !!Number(a.acomp_ativo), ia_ativa: !!Number(a.ia_ativa),
          acomp_horas: Number(a.acomp_horas), ia_max: Number(a.ia_max), funil, faturamento: Number(v?.fat || 0),
          testadores: J(testes.find((r) => r.key === 'igteste_' + a.id)?.value, []),
          ia_gasto: gastoIA(a.id), ia_modelo: a.ia_modelo || ia.MODELO_PADRAO,
          acomp: nEv(a.id, 'acomp'), ia_msgs: nEv(a.id, 'ia'), erros: nEv(a.id, 'erro'), recuperador: J(recs.find((r) => r.key === 'igrec_' + a.id)?.value, null),
          atencao: Number(pend.find((x) => Number(x.automacao_id) === Number(a.id))?.n || 0),
        };
      }),
    })),
  };
}

async function conversas(uid, aid, { filtro = 'todas' } = {}) {
  const where = ['user_id = ?'];
  const p = [uid];
  if (aid) { where.push('automacao_id = ?'); p.push(aid); }
  if (filtro === 'atencao') where.push('(precisa_humano = 1 OR assumida = 1)');
  const rs = await db.prepare(`SELECT * FROM ig_conversas WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 150`).all(...p);
  const ids = rs.map((r) => Number(r.id)).filter(Number.isFinite);
  const ult = ids.length ? await db.prepare(`SELECT conversa_id, direcao, tipo, texto, created_at FROM ig_mensagens WHERE user_id = ? AND conversa_id IN (${ids.join(',')}) ORDER BY id DESC LIMIT 900`).all(uid) : [];
  const erros = aid ? await db.prepare("SELECT detalhe, created_at FROM ig_eventos WHERE user_id = ? AND automacao_id = ? AND tipo = 'erro' ORDER BY id DESC LIMIT 5").all(uid, aid) : [];
  return {
    erros,
    conversas: rs.map((c) => {
      const ms = ult.filter((m) => Number(m.conversa_id) === Number(c.id));
      const janela = c.ultima_interacao ? Date.now() - Date.parse(c.ultima_interacao) < 24 * 3600e3 : false;
      return { ...c, assumida: !!Number(c.assumida), precisa_humano: !!Number(c.precisa_humano), cliques: Number(c.cliques || 0), ia_msgs: Number(c.ia_msgs || 0), janela_aberta: janela, mensagens: ms.length, ultima: ms[0] || null };
    }),
  };
}
async function conversa(uid, id) {
  const c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND id = ?').get(uid, id);
  if (!c) throw erro('Conversa não encontrada.', 404);
  const ms = await db.prepare('SELECT direcao, tipo, texto, created_at FROM ig_mensagens WHERE user_id = ? AND conversa_id = ? ORDER BY id').all(uid, id);
  return { conversa: { ...c, assumida: !!Number(c.assumida), precisa_humano: !!Number(c.precisa_humano) }, mensagens: ms };
}
async function assumir(uid, id, on) {
  const c = await db.prepare('SELECT * FROM ig_conversas WHERE user_id = ? AND id = ?').get(uid, id);
  if (!c) throw erro('Conversa não encontrada.', 404);
  await mexeConversa(c.id, on ? { assumida: 1, etapa: 'humano', acomp_para: null } : { assumida: 0, precisa_humano: 0, ia_msgs: 0, etapa: c.link_em ? 'conversa' : (c.etapa === 'humano' ? 'dm1' : c.etapa) });
  return { ok: true };
}

const opIA = (conta, a, produto, historico, extra = {}) => ({
  perfil: conta.username, modelo: a.ia_modelo || null, produto, produtos: J(a.produtos, []), contexto: a.ia_contexto, manual: a.ia_manual || null, historico, ...extra,
});
// testes no painel (nao mandam nada para o Instagram)
async function testar(uid, body) {
  const a = await autoPorId(uid, Number(body.automacao_id));
  if (!a) throw erro('Automação não encontrada.', 404);
  const out = {};
  if (body.texto != null) out.palavra = { normalizado: norm(body.texto), casa: casaPalavra(body.texto, J(a.palavras, [])) };
  const conta = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ig_id = ?').get(uid, a.ig_id);
  if (body.media_id) {
    const midia = await infoMidia(uid, conta.ig_id, String(body.media_id));
    const alvo = alvoDoPost(a, midia);
    out.post = alvo ? { vale: true, produto: alvo.produto.nome, url: comUtm(alvo.produto.url || a.url, { slug: a.slug, media: body.media_id, perfil: conta.username }) } : { vale: false };
  }
  if (body.pergunta) {
    if (!T.provedorIa(a.ia_modelo)) out.ia = { erro: 'Sem chave de IA (ANTHROPIC_API_KEY ou OPENAI_API_KEY na Vercel).' };
    else {
      const produto = J(a.produtos, []).find((p) => p.id === body.produto) || produtoPadrao(a);
      // historico opcional (conversa simulada): [{ direcao: 'in'|'out', texto }]
      const antes = Array.isArray(body.historico) ? body.historico.slice(-10).map((h) => ({ direcao: h.direcao === 'out' ? 'out' : 'in', texto: String(h.texto || '').slice(0, 1000) })) : [{ direcao: 'out', texto: render(a.dm2_texto || PADRAO.dm2_texto, { produto: produto.nome }) }];
      try {
        out.ia = await T.ia(opIA(conta, { ...a, ...(body.ia_modelo && ia.MODELOS[body.ia_modelo] ? { ia_modelo: body.ia_modelo } : {}) }, produto, [...antes, { direcao: 'in', texto: String(body.pergunta).slice(0, 1000) }], { recusas: Number(body.recusas || 0), temLink: true }));
      } catch (e) { out.ia = { erro: e.message }; }
    }
  }
  return out;
}
// ultimos posts do perfil (para escolher o produto de cada Reel)
async function postsDoPerfil(uid, igId, aid) {
  const ms = await db.prepare('SELECT id, tipo, legenda, thumb, link, publicado_em FROM ig_midias WHERE user_id = ? AND ig_id = ? ORDER BY publicado_em DESC LIMIT 30').all(uid, igId);
  const a = aid ? await autoPorId(uid, aid) : null;
  return ms.map((m) => {
    const alvo = a ? alvoDoPost(a, m) : null;
    return { ...m, legenda: String(m.legenda || '').slice(0, 160), vale: !!alvo, produto: alvo?.produto?.id || null, produto_nome: alvo?.produto?.nome || null };
  });
}

// pedido de exclusao de dados da Meta (signed_request): responde o codigo de confirmacao
function exclusao(signed, base) {
  const [sig, payload] = String(signed || '').split('.');
  let dados = null;
  if (sig && payload && appSecret()) {
    const esperado = crypto.createHmac('sha256', appSecret()).update(payload).digest('base64url');
    if (esperado === sig) dados = J(Buffer.from(payload, 'base64url').toString('utf8'), null);
  }
  const code = 'del-' + hmac('exclusao.' + (dados?.user_id || Date.now())).slice(0, 12);
  return { url: `${base}/exclusao-dados?codigo=${code}`, confirmation_code: code };
}

module.exports = {
  receber, assinaturaOk, verifyToken, clique, acompanhar, rotina, status, inscrever, aposTrocarToken,
  painel, conversas, conversa, assumir, testar, recuperar, recuperarTodas, postsDoPerfil, criarAuto, editarAuto, ligarAuto, apagarAuto, exclusao,
  norm, casaPalavra, detectarProduto, alvoDoPost, comUtm, PADRAO, PERMS, ECO_ESPERA, __mock,
};
