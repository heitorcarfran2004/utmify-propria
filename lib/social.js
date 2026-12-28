'use strict';
/* Social Media (QG do Marketeiro): os Instagrams da casa.
   - ig_contas: os perfis (seguidores, foto, nicho, produtos que rodam neles).
   - ig_seguidores: um retrato por dia (total) e, quando o token tem insights, os seguidores novos do dia.
   - ig_midias: as ultimas postagens com curtidas, comentarios e (com insights) alcance, views, salvos e compartilhamentos.
   - ig_fila: o que o Marketeiro vai postar. status: ideia | aprovacao (esperando o Heitor aprovar) | reprovado | agendado | segurado | preparando | publicado | erro | perdido | cancelado.
   - ig_diario: o que o Marketeiro analisou e decidiu em cada rotina.
   A publicacao roda no cron de 15 em 15 min: 60 min antes do horario cria o "container" no Instagram (o video ja vai
   sendo processado) e no horario publica. O Marketeiro (PC) so prepara o conteudo e manda para a fila. */
const { db } = require('./db');
const meta = require('./meta');

const agora = () => new Date().toISOString();
const J = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const TIPOS = ['reel', 'carrossel', 'imagem'];
const STATUS = ['ideia', 'aprovacao', 'reprovado', 'agendado', 'segurado', 'preparando', 'publicado', 'erro', 'perdido', 'cancelado'];
const ERRO_PERMISSAO = new Set([10, 200, 190, 3]);

// ---------- tokens ----------
// ig_token (colado na tela Social Media ou mandado pelo script do Marketeiro) vem primeiro; depois os perfis do Meta do painel
async function tokens(userId) {
  const s = await db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'ig_token'").get(userId);
  const ps = await db.prepare('SELECT token FROM meta_profiles WHERE user_id = ? ORDER BY id').all(userId);
  return [...new Set([s?.value, ...ps.map((p) => p.token)].filter(Boolean))];
}
async function comToken(userId, fn) {
  let ult;
  for (const t of await tokens(userId)) {
    try { return await fn(t); } catch (e) { ult = e; if (!ERRO_PERMISSAO.has(e.code) && e.code !== 100) throw e; }
  }
  throw ult || erro('Nenhum token do Meta com acesso aos Instagrams. Cole um em Social Media > Token.');
}

async function salvarToken(userId, body) {
  const t = String(body.token || '').trim();
  if (!t) throw erro('Informe o token.');
  let perms;
  try { perms = (await meta.graph('me/permissions', t)).data.filter((p) => p.status === 'granted').map((p) => p.permission); } catch (e) { throw erro('Token inválido: ' + e.message); }
  await db.prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'ig_token', ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value").run(userId, t);
  await db.prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'ig_token_perms', ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value").run(userId, JSON.stringify(perms));
  const sync = await sincronizar(userId, { forcar: true }).catch((e) => ({ erro: e.message }));
  // automacoes do direct: esquece os tokens de pagina antigos e reinscreve as paginas no webhook
  const automacoes = await require('./igauto').aposTrocarToken(userId).catch((e) => ({ erro: e.message }));
  return { ok: true, perms, ...situacaoToken(perms), sync, automacoes };
}
const situacaoToken = (perms) => ({
  publicar: perms.includes('instagram_content_publish'),
  insights: perms.includes('instagram_manage_insights'),
});
async function permsSalvas(userId) {
  const r = await db.prepare("SELECT key, value FROM settings WHERE user_id = ? AND key IN ('ig_token', 'ig_token_perms')").all(userId);
  const m = Object.fromEntries(r.map((x) => [x.key, x.value]));
  const perms = J(m.ig_token_perms, []);
  return { tem: !!m.ig_token, perms, ...situacaoToken(perms) };
}

// ---------- perfis ----------
// body.contas = [{ ig_id | username, nicho, produtos: [..], cor, ordem }]. Sem ig_id, acha pelo @ entre as paginas dos tokens.
async function salvarContas(userId, body) {
  const lista = Array.isArray(body.contas) ? body.contas.slice(0, 20) : null;
  if (!lista) throw erro('Mande a lista de contas.');
  let achadas = null;
  const st = [];
  for (const [i, c] of lista.entries()) {
    let igId = String(c.ig_id || '').replace(/\D/g, '');
    const user = String(c.username || '').replace(/^@/, '').trim().toLowerCase();
    if (!igId) {
      achadas = achadas || (await perfisVisiveis(userId));
      const a = achadas.find((x) => x.username.toLowerCase() === user);
      if (!a) throw erro(`Não achei o @${user} nas páginas que o token enxerga.`);
      igId = a.ig_id;
    }
    st.push([`INSERT INTO ig_contas (user_id, ig_id, username, nicho, produtos, cor, ordem, ativo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(user_id, ig_id) DO UPDATE SET nicho = excluded.nicho, produtos = excluded.produtos, cor = excluded.cor, ordem = excluded.ordem, ativo = 1,
      username = COALESCE(ig_contas.username, excluded.username)`,
    [userId, igId, user || null, String(c.nicho || '').slice(0, 80), JSON.stringify((c.produtos || []).map(String).slice(0, 30)), String(c.cor || '').slice(0, 20), Number(c.ordem ?? i), agora()]]);
  }
  await db.batch(st);
  const sync = await sincronizar(userId, { forcar: true }).catch((e) => ({ erro: e.message }));
  return { ok: true, contas: lista.length, sync };
}
async function perfisVisiveis(userId) {
  return comToken(userId, async (t) => {
    const out = [];
    let j = await meta.graph('me/accounts', t, { fields: 'name,instagram_business_account{id,username}', limit: 100 });
    for (let k = 0; k < 20; k++) {
      for (const p of j.data || []) if (p.instagram_business_account) out.push({ page_id: p.id, pagina: p.name, ig_id: p.instagram_business_account.id, username: p.instagram_business_account.username });
      if (!j.paging?.next) break;
      j = await meta.graph(j.paging.next, null);
    }
    return out;
  });
}

// ---------- sincronizacao (seguidores e postagens) ----------
const diaLocal = (iso, tz = -3) => new Date(Date.parse(iso) + tz * 3600e3).toISOString().slice(0, 10);

async function sincronizar(userId, { forcar = false, igId = null } = {}) {
  const contas = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ativo = 1').all(userId);
  const limite = new Date(Date.now() - 55 * 60e3).toISOString();
  const alvo = contas.filter((c) => (igId ? c.ig_id === igId : forcar || !c.sync_em || c.sync_em < limite));
  const out = [];
  for (const c of alvo) {
    try { out.push({ ig: c.username, ...(await comToken(userId, (t) => syncConta(userId, c, t))) }); } catch (e) {
      await db.prepare('UPDATE ig_contas SET erro = ?, sync_em = ? WHERE user_id = ? AND ig_id = ?').run(e.message.slice(0, 300), agora(), userId, c.ig_id);
      out.push({ ig: c.username, erro: e.message });
    }
  }
  return out;
}

async function syncConta(userId, c, t) {
  const ig = c.ig_id;
  const info = await meta.graph(ig, t, { fields: 'username,name,profile_picture_url,followers_count,follows_count,media_count' });
  const hoje = diaLocal(agora());
  const st = [
    [`UPDATE ig_contas SET username = ?, nome = ?, foto = ?, seguidores = ?, seguindo = ?, posts = ?, sync_em = ?, erro = NULL WHERE user_id = ? AND ig_id = ?`,
      [info.username, info.name || null, info.profile_picture_url || null, info.followers_count || 0, info.follows_count || 0, info.media_count || 0, agora(), userId, ig]],
    ['INSERT INTO ig_seguidores (user_id, ig_id, date, total) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, ig_id, date) DO UPDATE SET total = excluded.total',
      [userId, ig, hoje, info.followers_count || 0]],
  ];
  // seguidores novos por dia (pede instagram_manage_insights; o Meta so da os ultimos 30 dias)
  let insights = true;
  try {
    const ate = Math.floor(Date.now() / 1000), de = ate - 29 * 86400;
    const r = await meta.graph(`${ig}/insights`, t, { metric: 'follower_count', period: 'day', since: de, until: ate });
    for (const v of r.data?.[0]?.values || []) {
      st.push(['INSERT INTO ig_seguidores (user_id, ig_id, date, novos) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, ig_id, date) DO UPDATE SET novos = excluded.novos',
        [userId, ig, diaLocal(new Date(Date.parse(String(v.end_time).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) - 86400e3).toISOString()), Number(v.value) || 0]]);
    }
  } catch (e) { if (ERRO_PERMISSAO.has(e.code) || e.code === 100) insights = false; }

  // ultimas postagens
  const m = await meta.graph(`${ig}/media`, t, { fields: 'id,media_type,media_product_type,caption,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count', limit: 30 });
  const midias = m.data || [];
  const recentes = midias.filter((x) => Date.parse(x.timestamp) > Date.now() - 45 * 86400e3);
  const met = new Map();
  if (insights) {
    for (let i = 0; i < recentes.length; i += 8) {
      await Promise.all(recentes.slice(i, i + 8).map(async (x) => {
        for (const metric of ['reach,saved,shares,views,total_interactions', 'reach,saved,shares']) {
          try {
            const r = await meta.graph(`${x.id}/insights`, t, { metric });
            met.set(x.id, Object.fromEntries((r.data || []).map((d) => [d.name, Number(d.values?.[0]?.value ?? d.total_value?.value ?? 0)])));
            return;
          } catch (e) { if (ERRO_PERMISSAO.has(e.code)) { insights = false; return; } }
        }
      }));
      if (!insights) break;
    }
  }
  for (const x of midias) {
    const k = met.get(x.id) || {};
    const tipo = x.media_product_type === 'REELS' ? 'reel' : x.media_type === 'CAROUSEL_ALBUM' ? 'carrossel' : x.media_type === 'VIDEO' ? 'video' : 'imagem';
    st.push([`INSERT INTO ig_midias (user_id, ig_id, id, tipo, legenda, link, thumb, publicado_em, likes, comentarios, alcance, views, salvos, compart, atualizado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET legenda = excluded.legenda, thumb = excluded.thumb,
      likes = excluded.likes, comentarios = excluded.comentarios, alcance = COALESCE(excluded.alcance, ig_midias.alcance), views = COALESCE(excluded.views, ig_midias.views),
      salvos = COALESCE(excluded.salvos, ig_midias.salvos), compart = COALESCE(excluded.compart, ig_midias.compart), atualizado_em = excluded.atualizado_em`,
    [userId, ig, x.id, tipo, (x.caption || '').slice(0, 2200), x.permalink || null, x.thumbnail_url || x.media_url || null, x.timestamp,
      x.like_count ?? 0, x.comments_count ?? 0, k.reach ?? null, k.views ?? null, k.saved ?? null, k.shares ?? null, agora()]]);
  }
  st.push(['UPDATE ig_contas SET insights = ? WHERE user_id = ? AND ig_id = ?', [insights ? 1 : 0, userId, ig]]);
  await db.batch(st);
  return { seguidores: info.followers_count, midias: midias.length, insights };
}

// ---------- fila ----------
function limpaItem(b, parcial = false) {
  const o = {};
  if (!parcial || 'tipo' in b) { if (!TIPOS.includes(b.tipo)) throw erro('tipo: reel, carrossel ou imagem.'); o.tipo = b.tipo; }
  if ('agendado_para' in b) {
    if (b.agendado_para == null || b.agendado_para === '') o.agendado_para = null;
    else { const d = Date.parse(b.agendado_para); if (!d) throw erro('agendado_para inválido.'); o.agendado_para = new Date(d).toISOString(); }
  }
  for (const k of ['titulo', 'legenda', 'notas', 'capa']) if (k in b) o[k] = b[k] == null ? null : String(b[k]).slice(0, k === 'legenda' ? 2200 : 4000);
  if ('midias' in b) {
    const ms = (Array.isArray(b.midias) ? b.midias : []).slice(0, 10).map((m) => (typeof m === 'string' ? { url: m } : m)).filter((m) => /^https:\/\//.test(m?.url || ''));
    o.midias = JSON.stringify(ms.map((m) => ({ url: m.url, tipo: m.tipo === 'video' || /\.(mp4|mov)(\?|$)/i.test(m.url) ? 'video' : 'imagem' })));
  }
  if ('referencia' in b) o.referencia = b.referencia ? JSON.stringify(b.referencia).slice(0, 4000) : null;
  if ('status' in b) { if (!STATUS.includes(b.status)) throw erro('status inválido.'); o.status = b.status; }
  return o;
}
async function contaDe(userId, chave) {
  const k = String(chave || '').replace(/^@/, '').toLowerCase();
  const c = await db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND (ig_id = ? OR LOWER(username) = ?)').get(userId, k, k);
  if (!c) throw erro('Perfil não encontrado: ' + chave, 404);
  return c;
}
async function novoItem(userId, body) {
  const c = await contaDe(userId, body.perfil || body.ig_id);
  const o = limpaItem({ status: 'agendado', ...body });
  const ms = J(o.midias, []);
  if (o.status === 'agendado' || o.status === 'aprovacao') {
    if (!o.agendado_para) throw erro('Falta o horário (agendado_para).');
    if (!ms.length) throw erro('Falta a mídia (link público).');
    if (o.tipo === 'reel' && !ms.some((m) => m.tipo === 'video')) throw erro('Reel precisa de um vídeo.');
    if (o.tipo === 'carrossel' && ms.length < 2) throw erro('Carrossel precisa de 2 a 10 mídias.');
  }
  const r = await db.prepare(`INSERT INTO ig_fila (user_id, ig_id, tipo, status, agendado_para, titulo, legenda, midias, capa, referencia, notas, tentativas, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(userId, c.ig_id, o.tipo, o.status, o.agendado_para || null, o.titulo || null, o.legenda || null,
    o.midias || '[]', o.capa || null, o.referencia || null, o.notas || null, agora(), agora());
  return { ok: true, id: r.lastInsertRowid };
}
// acao: aprovar | reprovar (motivo) | segurar | liberar | agora | cancelar | editar (com os campos)
async function mexeItem(userId, id, body) {
  const it = await db.prepare('SELECT * FROM ig_fila WHERE user_id = ? AND id = ?').get(userId, id);
  if (!it) throw erro('Post não encontrado.', 404);
  const a = body.acao || 'editar';
  const set = {};
  if (a === 'aprovar') {
    if (!['aprovacao', 'reprovado', 'segurado'].includes(it.status)) throw erro('Esse post não está esperando aprovação.');
    Object.assign(set, { status: 'agendado', erro: null, tentativas: 0, container_id: null, filhos: null });
    if (!it.agendado_para || Date.parse(it.agendado_para) < Date.now()) set.agendado_para = agora();
  } else if (a === 'reprovar') {
    if (!['aprovacao', 'agendado', 'segurado', 'preparando'].includes(it.status)) throw erro('Esse post não pode ser reprovado.');
    set.status = 'reprovado'; set.container_id = null; set.filhos = null;
    const motivo = String(body.motivo || '').trim().slice(0, 1000);
    if (motivo) set.notas = ((it.notas ? it.notas + '\n' : '') + 'REPROVADO: ' + motivo).slice(0, 4000);
  } else if (a === 'segurar') { if (!['agendado', 'preparando'].includes(it.status)) throw erro('Só dá para segurar um post agendado.'); set.status = 'segurado'; }
  else if (a === 'liberar') { if (it.status !== 'segurado') throw erro('O post não está segurado.'); set.status = 'agendado'; set.container_id = null; set.filhos = null; }
  else if (a === 'agora') { if (!['agendado', 'segurado', 'perdido', 'erro'].includes(it.status)) throw erro('Esse post não pode ser publicado agora.'); Object.assign(set, { status: 'agendado', agendado_para: agora(), erro: null, tentativas: 0, container_id: null, filhos: null }); }
  else if (a === 'cancelar') { if (it.status === 'publicado') throw erro('Já foi publicado.'); set.status = 'cancelado'; }
  else if (a === 'editar') {
    if (it.status === 'publicado') throw erro('Já foi publicado.');
    Object.assign(set, limpaItem(body, true));
    if (it.status === 'preparando' && ('legenda' in set || 'midias' in set)) { set.status = 'agendado'; set.container_id = null; set.filhos = null; }
  } else throw erro('Ação inválida.');
  set.updated_at = agora();
  const ks = Object.keys(set);
  await db.prepare(`UPDATE ig_fila SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE user_id = ? AND id = ?`).run(...ks.map((k) => set[k]), userId, id);
  return { ok: true };
}

async function diario(userId, body) {
  const texto = String(body.texto || '').trim();
  if (!texto) throw erro('Escreva o texto.');
  const ig = body.perfil ? (await contaDe(userId, body.perfil)).ig_id : null;
  await db.prepare('INSERT INTO ig_diario (user_id, ig_id, texto, created_at) VALUES (?, ?, ?, ?)').run(userId, ig, texto.slice(0, 6000), agora());
  return { ok: true };
}

// ---------- publicacao (cron) ----------
async function statusContainer(id, t) {
  return (await meta.graph(id, t, { fields: 'status_code,status' }));
}
async function publicarFila(userId) {
  const lim = new Date(Date.now() + 60 * 60e3).toISOString();
  const itens = await db.prepare("SELECT * FROM ig_fila WHERE user_id = ? AND status IN ('agendado', 'preparando') AND agendado_para IS NOT NULL AND agendado_para <= ? ORDER BY agendado_para").all(userId, lim);
  if (!itens.length) return [];
  const ts = await tokens(userId);
  const t = ts[0];
  const out = [];
  for (const it of itens) {
    const set = {};
    try {
      if (!t) throw Object.assign(new Error('Sem token'), { code: 190 });
      const atraso = Date.now() - Date.parse(it.agendado_para);
      if ((it.status === 'agendado' && atraso > 3 * 3600e3) || atraso > 8 * 3600e3) { set.status = 'perdido'; set.erro = 'Passou do horário sem publicar. Use "Postar agora" se ainda fizer sentido.'; }
      else {
        const ig = it.ig_id, ms = J(it.midias, []);
        let filhos = J(it.filhos, []), cont = it.container_id;
        // 1) cria os containers (o video ja vai processando antes do horario)
        if (!cont && it.tipo === 'carrossel') {
          if (!filhos.length) {
            for (const m of ms) {
              const p = m.tipo === 'video' ? { media_type: 'VIDEO', video_url: m.url, is_carousel_item: 'true' } : { image_url: m.url, is_carousel_item: 'true' };
              filhos.push((await meta.graph(`${ig}/media`, t, p, 'POST')).id);
            }
            set.filhos = JSON.stringify(filhos);
          }
          const sts = await Promise.all(filhos.map((f) => statusContainer(f, t)));
          const ruim = sts.find((s) => s.status_code === 'ERROR');
          if (ruim) throw new Error('Mídia do carrossel recusada: ' + (ruim.status || 'erro'));
          if (sts.every((s) => s.status_code === 'FINISHED')) {
            cont = (await meta.graph(`${ig}/media`, t, { media_type: 'CAROUSEL', children: filhos.join(','), caption: it.legenda || '' }, 'POST')).id;
            set.container_id = cont;
          }
        } else if (!cont) {
          const v = ms.find((m) => m.tipo === 'video') || ms[0];
          const p = it.tipo === 'reel' ? { media_type: 'REELS', video_url: v.url, caption: it.legenda || '', share_to_feed: 'true' } : { image_url: v.url, caption: it.legenda || '' };
          if (it.tipo === 'reel' && it.capa) p.cover_url = it.capa;
          cont = (await meta.graph(`${ig}/media`, t, p, 'POST')).id;
          set.container_id = cont;
        }
        set.status = 'preparando';
        // 2) no horario, publica se o container terminou de processar
        if (cont && atraso >= 0) {
          const s = await statusContainer(cont, t);
          if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('O Instagram recusou a mídia: ' + (s.status || s.status_code));
          if (s.status_code === 'FINISHED') {
            const pub = await meta.graph(`${ig}/media_publish`, t, { creation_id: cont }, 'POST');
            const info = await meta.graph(pub.id, t, { fields: 'permalink' }).catch(() => ({}));
            Object.assign(set, { status: 'publicado', media_id: pub.id, link: info.permalink || null, publicado_em: agora(), erro: null });
          }
        }
      }
    } catch (e) {
      if (ERRO_PERMISSAO.has(e.code)) { set.status = it.status; set.erro = 'O token não tem permissão para publicar (instagram_content_publish). O post espera o token novo.'; }
      else {
        set.tentativas = Number(it.tentativas || 0) + 1;
        set.erro = String(e.message).slice(0, 400);
        if (set.tentativas >= 3) set.status = 'erro';
      }
    }
    set.updated_at = agora();
    const ks = Object.keys(set);
    await db.prepare(`UPDATE ig_fila SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE user_id = ? AND id = ?`).run(...ks.map((k) => set[k]), userId, it.id);
    out.push({ id: it.id, status: set.status, erro: set.erro });
  }
  return out;
}

// cron: publica o que esta na hora e atualiza os perfis (cada um no maximo 1x por hora)
async function rotina() {
  const users = await db.prepare('SELECT DISTINCT user_id FROM ig_contas WHERE ativo = 1').all();
  const out = [];
  for (const u of users) {
    out.push({
      publicar: await publicarFila(u.user_id).catch((e) => ({ erro: e.message })),
      sync: await sincronizar(u.user_id).catch((e) => ({ erro: e.message })),
    });
  }
  return out;
}

// ---------- telas ----------
const mediaEng = (ms, seg) => {
  if (!ms.length || !seg) return null;
  return ms.reduce((t, m) => t + Number(m.likes || 0) + Number(m.comentarios || 0) + Number(m.salvos || 0) + Number(m.compart || 0), 0) / ms.length / seg;
};
function ganho(serie, dias) {
  // com insights: soma dos novos; sem: diferenca entre o total de hoje e o de N dias atras (o mais antigo que houver)
  const fim = serie[serie.length - 1];
  if (!fim) return null;
  const desde = new Date(Date.parse(fim.date) - (dias - 1) * 86400e3).toISOString().slice(0, 10);
  const janela = serie.filter((s) => s.date >= desde);
  if (janela.some((s) => s.novos != null)) return janela.reduce((t, s) => t + Number(s.novos || 0), 0);
  const base = janela.find((s) => s.total != null);
  return base && fim.total != null && base !== fim ? Number(fim.total) - Number(base.total) : null;
}

// ---------- vendas pela bio ----------
// O link da bio (funis/links-bio) manda utm_source=instagram&utm_medium=bio&utm_campaign=<@ do perfil>&utm_content=<produto>.
// A venda aprovada que chega com essas UTMs e do perfil que esta em utm_campaign.
async function vendasBio(userId, dias = 30) {
  const desde = new Date(Date.now() - dias * 86400e3).toISOString();
  // venda pelo direct (automacoes): utm_medium=dm, utm_campaign=<automacao>, utm_term=<@ do perfil>
  const rs = await db.prepare("SELECT utm_campaign, utm_content, utm_medium, utm_term, product_name, amount, created_at FROM orders WHERE user_id = ? AND status = 'approved' AND LOWER(utm_source) = 'instagram' AND created_at >= ? ORDER BY created_at DESC").all(userId, desde);
  return rs.map((r) => {
    const dm = String(r.utm_medium || '').toLowerCase() === 'dm';
    return { perfil: String((dm ? r.utm_term : r.utm_campaign) || '').replace(/^@/, '').toLowerCase(), item: dm ? 'direct' : r.utm_content || '', produto: r.product_name || '', valor: Number(r.amount || 0), data: r.created_at };
  });
}
function somaBio(vs, dias) {
  const desde = new Date(Date.now() - dias * 86400e3).toISOString();
  const j = vs.filter((v) => v.data >= desde);
  return { qtd: j.length, fat: j.reduce((t, v) => t + v.valor, 0) };
}

async function painel(userId) {
  const desde = new Date(Date.now() - 40 * 86400e3).toISOString().slice(0, 10);
  const [contas, serie, midias, fila, diarioUlt, tok, bio] = await Promise.all([
    db.prepare('SELECT * FROM ig_contas WHERE user_id = ? AND ativo = 1 ORDER BY ordem, id').all(userId),
    db.prepare('SELECT ig_id, date, total, novos FROM ig_seguidores WHERE user_id = ? AND date >= ? ORDER BY date').all(userId, desde),
    db.prepare('SELECT ig_id, id, tipo, thumb, link, publicado_em, likes, comentarios, views, alcance, salvos, compart FROM ig_midias WHERE user_id = ? ORDER BY publicado_em DESC').all(userId),
    db.prepare("SELECT id, ig_id, tipo, status, agendado_para, titulo, midias, capa, erro FROM ig_fila WHERE user_id = ? AND status IN ('ideia', 'aprovacao', 'agendado', 'segurado', 'preparando', 'erro', 'perdido') ORDER BY agendado_para").all(userId),
    db.prepare('SELECT ig_id, texto, created_at FROM ig_diario WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId),
    permsSalvas(userId),
    vendasBio(userId, 30),
  ]);
  return {
    token: tok, diario: diarioUlt || null, agora: agora(),
    vendas_bio_7d: somaBio(bio, 7), vendas_bio_30d: somaBio(bio, 30),
    contas: contas.map((c) => {
      const s = serie.filter((x) => x.ig_id === c.ig_id);
      const ms = midias.filter((m) => m.ig_id === c.ig_id);
      const f = fila.filter((x) => x.ig_id === c.ig_id);
      const vb = bio.filter((v) => v.perfil === String(c.username || '').toLowerCase());
      const prox = f.filter((x) => ['aprovacao', 'agendado', 'preparando', 'segurado'].includes(x.status));
      return {
        ig_id: c.ig_id, username: c.username, nome: c.nome, nicho: c.nicho, foto: c.foto, cor: c.cor, produtos: J(c.produtos, []),
        seguidores: Number(c.seguidores || 0), posts: Number(c.posts || 0), insights: !!Number(c.insights), sync_em: c.sync_em, erro: c.erro,
        ganho_7d: ganho(s, 7), ganho_30d: ganho(s, 30), serie: s.slice(-30).map((x) => ({ d: x.date, t: x.total == null ? null : Number(x.total), n: x.novos == null ? null : Number(x.novos) })),
        engajamento: mediaEng(ms.slice(0, 9), Number(c.seguidores || 0)),
        vendas_bio_7d: somaBio(vb, 7), vendas_bio_30d: somaBio(vb, 30),
        ultimos: ms.slice(0, 6).map((m) => ({ thumb: m.thumb, tipo: m.tipo, likes: Number(m.likes || 0), views: m.views == null ? null : Number(m.views), link: m.link })),
        proximos: prox.slice(0, 4).map((x) => ({ id: x.id, tipo: x.tipo, status: x.status, quando: x.agendado_para, titulo: x.titulo, thumb: x.capa || (J(x.midias, []).find((m) => m.tipo === 'imagem') || {}).url || null })),
        ideias: f.filter((x) => x.status === 'ideia').length,
        aprovar: f.filter((x) => x.status === 'aprovacao').length,
        problemas: f.filter((x) => ['erro', 'perdido'].includes(x.status) || (x.erro && x.status !== 'ideia')).length,
      };
    }),
  };
}

async function relatorio(userId, chave) {
  const c = await contaDe(userId, chave);
  const desde = new Date(Date.now() - 60 * 86400e3).toISOString().slice(0, 10);
  const [serie, midias, fila, diarios, tok, bioTodas] = await Promise.all([
    db.prepare('SELECT date, total, novos FROM ig_seguidores WHERE user_id = ? AND ig_id = ? AND date >= ? ORDER BY date').all(userId, c.ig_id, desde),
    db.prepare('SELECT * FROM ig_midias WHERE user_id = ? AND ig_id = ? ORDER BY publicado_em DESC LIMIT 24').all(userId, c.ig_id),
    db.prepare("SELECT * FROM ig_fila WHERE user_id = ? AND ig_id = ? AND (status <> 'cancelado' OR updated_at >= ?) ORDER BY COALESCE(agendado_para, created_at) DESC LIMIT 60").all(userId, c.ig_id, new Date(Date.now() - 7 * 86400e3).toISOString()),
    db.prepare('SELECT texto, created_at FROM ig_diario WHERE user_id = ? AND (ig_id = ? OR ig_id IS NULL) ORDER BY id DESC LIMIT 10').all(userId, c.ig_id),
    permsSalvas(userId),
    vendasBio(userId, 30),
  ]);
  const vb = bioTodas.filter((v) => v.perfil === String(c.username || '').toLowerCase());
  const porItem = new Map();
  for (const v of vb) { const k = v.item || v.produto; const o = porItem.get(k) || { item: k, produto: v.produto, qtd: 0, fat: 0 }; o.qtd++; o.fat += v.valor; porItem.set(k, o); }
  const s = serie.map((x) => ({ date: x.date, total: x.total == null ? null : Number(x.total), novos: x.novos == null ? null : Number(x.novos) }));
  const ms = midias.map((m) => ({ ...m, likes: Number(m.likes || 0), comentarios: Number(m.comentarios || 0), views: m.views == null ? null : Number(m.views), alcance: m.alcance == null ? null : Number(m.alcance), salvos: m.salvos == null ? null : Number(m.salvos), compart: m.compart == null ? null : Number(m.compart) }));
  // de qual item da fila veio cada postagem (para mostrar o viral que foi modelado)
  const porMidia = new Map(fila.filter((f) => f.media_id).map((f) => [f.media_id, f]));
  for (const m of ms) { const f = porMidia.get(m.id); if (f) m.referencia = J(f.referencia, null); }
  return {
    token: tok, agora: agora(),
    conta: { ...c, produtos: J(c.produtos, []), seguidores: Number(c.seguidores || 0), posts: Number(c.posts || 0), insights: !!Number(c.insights) },
    serie: s, ganho_7d: ganho(s, 7), ganho_30d: ganho(s, 30), engajamento: mediaEng(ms.slice(0, 9), Number(c.seguidores || 0)),
    vendas_bio_7d: somaBio(vb, 7), vendas_bio_30d: somaBio(vb, 30),
    vendas_bio_itens: [...porItem.values()].sort((a, b) => b.fat - a.fat),
    vendas_bio: vb.slice(0, 30).map((v) => ({ data: v.data, produto: v.produto, item: v.item, valor: v.valor })),
    midias: ms,
    fila: fila.map((f) => ({ ...f, midias: J(f.midias, []), filhos: undefined, referencia: J(f.referencia, null) })),
    diario: diarios,
  };
}

module.exports = { painel, relatorio, salvarContas, salvarToken, novoItem, mexeItem, diario, sincronizar, rotina, perfisVisiveis, contaDe };
