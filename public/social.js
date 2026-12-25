'use strict';
/* Social Media (QG do Marketeiro): os 4 Instagrams da casa.
   Tela inicial: um card por perfil (seguidores, ganho, ultimas postagens, proximo post).
   Clique no card: relatorio do perfil (#/social?ig=<id>) com seguidores, desempenho das ultimas postagens,
   proximos posts com previa nativa (video do Reel, carrossel deslizando) e o diario do Marketeiro.
   Dados e acoes em lib/social.js. */

Object.assign(I, {
  insta: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  heartz: '<path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z"/>',
  chat: '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  save: '<path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  pausa: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  lapis: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
  xis: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  lamp: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 00-4 12.7V17h8v-2.3A7 7 0 0012 2z"/>',
  sync: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0114.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0020.5 15"/>',
});

Object.assign(PAGES, {
  social: { title: 'Instagrams', icon: 'insta', render: pageSocial },
});

const SM_STATUS = {
  ideia: ['Ideia', 'sm-st-ideia'], aprovacao: ['Aguardando sua aprovação', 'sm-st-aprov'], reprovado: ['Reprovado', 'sm-st-erro'], agendado: ['Agendado', 'sm-st-ag'], segurado: ['Segurado', 'sm-st-seg'], preparando: ['Processando', 'sm-st-prep'],
  publicado: ['Publicado', 'sm-st-pub'], erro: ['Erro', 'sm-st-erro'], perdido: ['Passou do horário', 'sm-st-erro'], cancelado: ['Cancelado', 'sm-st-canc'],
};
const SM_TIPO = { reel: 'Reel', carrossel: 'Carrossel', imagem: 'Imagem', video: 'Vídeo' };
const smCor = (c) => c.cor || 'var(--blue)';
const smK = (n) => (n == null ? '—' : n >= 1e6 ? (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : n >= 1e4 ? (n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : num(n));
const smSinal = (n) => (n == null ? '<span class="dim">—</span>' : `<b class="${n > 0 ? 'sm-up' : n < 0 ? 'sm-down' : ''}">${n > 0 ? '+' : ''}${num(n)}</b>`);
const smPct = (x) => (x == null ? '—' : (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%');
function smQuando(iso) {
  if (!iso) return 'sem horário';
  const d = new Date(iso), hoje = new Date();
  const dia = (x) => x.toDateString();
  const am = new Date(hoje); am.setDate(hoje.getDate() + 1);
  const on = new Date(hoje); on.setDate(hoje.getDate() - 1);
  const h = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const nome = dia(d) === dia(hoje) ? 'Hoje' : dia(d) === dia(am) ? 'Amanhã' : dia(d) === dia(on) ? 'Ontem' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return `${nome} · ${h}`;
}
const smAvatar = (c, tam = 52) => c.foto
  ? `<img class="sm-av" style="width:${tam}px;height:${tam}px;--c:${smCor(c)}" src="${esc(c.foto)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'sm-av sm-av-l',textContent:'${esc((c.username || '?')[0].toUpperCase())}'}))">`
  : `<div class="sm-av sm-av-l" style="width:${tam}px;height:${tam}px;--c:${smCor(c)}">${esc((c.username || '?')[0].toUpperCase())}</div>`;

// mini grafico de seguidores (total; sem total, os novos do dia)
function smSpark(serie, cor, w = 240, h = 44) {
  const pts = serie.map((s) => (s.t != null ? s.t : null));
  const usa = pts.filter((x) => x != null).length >= 2 ? pts : serie.map((s) => s.n);
  const vals = usa.map((x, i) => [i, x]).filter((p) => p[1] != null);
  if (vals.length < 2) return `<div class="sm-spark-vazio">o gráfico aparece com 2 dias de dados</div>`;
  const mn = Math.min(...vals.map((p) => p[1])), mx = Math.max(...vals.map((p) => p[1]));
  const X = (i) => (i / (usa.length - 1)) * w, Y = (v) => h - 4 - ((v - mn) / (mx - mn || 1)) * (h - 8);
  const d = vals.map((p, k) => `${k ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  return `<svg class="sm-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${cor}" stop-opacity=".35"/><stop offset="1" stop-color="${cor}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d} L${X(vals[vals.length - 1][0])} ${h} L${X(vals[0][0])} ${h} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${cor}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

function smAvisoToken(t) {
  if (t.publicar && t.insights) return '';
  const falta = [!t.publicar && '<b>instagram_content_publish</b> (para o cron publicar os posts)', !t.insights && '<b>instagram_manage_insights</b> (alcance, views e seguidores novos por dia)'].filter(Boolean);
  return `<div class="sm-aviso">${icon('lamp')}<div><b>${t.tem ? 'O token do Instagram ainda não tem tudo.' : 'Falta o token do Instagram.'}</b> Gere um token no Graph API Explorer (app Gestor Claude) com as permissões de hoje mais ${falta.join(' e ')}, estenda para 60 dias e cole aqui.
    <div class="row" style="margin-top:10px"><button class="btn primary sm" data-smtoken>${icon('lapis')} Colar token</button><span class="dim" style="font-size:12px">${t.tem ? 'Permissões atuais: ' + esc(t.perms.filter((p) => /instagram|pages/.test(p)).join(', ')) : 'Enquanto isso, os números vêm do token do Meta do painel (só seguidores, curtidas e comentários).'}</span></div></div></div>`;
}
function smLigaToken(c) {
  $$('[data-smtoken]', c).forEach((b) => b.onclick = () => modal('Token do Instagram', `<p class="dim" style="margin-top:0">Cole o token gerado no Graph API Explorer. Ele fica só no banco do painel.</p><textarea class="input" id="smTok" rows="4" placeholder="EAAG..." style="width:100%;font-family:monospace;font-size:12px"></textarea>`, {
    okText: 'Salvar token',
    onOk: async (bg) => {
      const r = await api('/api/social/token', { body: { token: $('#smTok', bg).value } });
      toast(r.publicar ? 'Token salvo: já pode publicar.' : 'Token salvo, mas ainda sem permissão de publicar.', r.publicar ? 'ok' : 'err');
      route();
    },
  }));
}

async function pageSocial(c) {
  const ig = hashParams().get('ig');
  if (ig) return pageSocialConta(c, ig);
  const d = await api('/api/social');
  $('#pageTitle').textContent = 'Instagrams';
  const total = d.contas.reduce((t, x) => t + x.seguidores, 0);
  const g7 = d.contas.some((x) => x.ganho_7d != null) ? d.contas.reduce((t, x) => t + (x.ganho_7d || 0), 0) : null;
  const prox = d.contas.flatMap((x) => x.proximos.map((p) => ({ ...p, conta: x }))).sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
  c.innerHTML = `<div class="cf-head"><div><h2>Social Media</h2><p>Os Instagrams que o Marketeiro toca: todo dia ele modela um viral do nicho e posta um <b>Reel às 11h</b> e um <b>carrossel às 19h</b> em cada perfil. Clique num perfil para ver o relatório completo.</p></div>
    <div class="row"><button class="btn" data-smtoken>${icon('lapis')} Trocar token</button><button class="btn" id="smSync">${icon('sync')} Atualizar agora</button></div></div>
  ${smAvisoToken(d.token)}
  ${smBannerAprov(d.contas)}
  <div class="sm-resumo section">
    <div><span>Seguidores somados</span><b>${smK(total)}</b></div>
    <div><span>Novos nos últimos 7 dias</span>${smSinal(g7)}</div>
    <div><span>Vendas pelo Instagram (7 dias)</span><b>${num(d.vendas_bio_7d.qtd)} <small class="sm-fat">${money(d.vendas_bio_7d.fat)}</small></b><em>30 dias: ${num(d.vendas_bio_30d.qtd)} · ${money(d.vendas_bio_30d.fat)}</em></div>
    <div><span>Posts na fila</span><b>${num(prox.length)}</b></div>
    <div><span>Próximo post</span><b class="ell">${prox[0] ? `${SM_TIPO[prox[0].tipo]} · @${esc(prox[0].conta.username || '')}` : '—'}</b><em>${prox[0] ? smQuando(prox[0].quando) : ''}</em></div>
  </div>
  <div class="sm-cards section">${d.contas.map(smCard).join('') || `<div class="card empty"><h4>Nenhum perfil ligado</h4>O Marketeiro liga os perfis com <code>node scripts/marketeiro/marketeiro.cjs perfis</code>.</div>`}</div>
  ${d.diario ? `<div class="card section sm-diario-ult"><h3>${icon('lamp')} Última anotação do Marketeiro <span class="sub">${smQuando(d.diario.created_at)}</span></h3><div class="sm-texto">${esc(d.diario.texto)}</div></div>` : ''}`;
  smLigaToken(c);
  $('#smSync', c).onclick = async (e) => {
    e.target.disabled = true;
    try { await api('/api/social/sync', { body: {} }); toast('Perfis atualizados', 'ok'); route(); } catch (err) { toast(err.message, 'err'); e.target.disabled = false; }
  };
}

function smBannerAprov(contas) {
  const cs = contas.filter((x) => x.aprovar);
  const n = cs.reduce((t, x) => t + x.aprovar, 0);
  if (!n) return '';
  return `<div class="card section sm-aprov-banner"><div><b>${n} post${n > 1 ? 's' : ''} esperando a sua aprovação</b><span>Só vai para o Instagram o que você aprovar. Abra o perfil, veja a prévia e clique em <b>Aprovar</b> ou <b>Reprovar</b>.</span></div>
    <div class="row">${cs.map((x) => `<a class="btn sm primary" href="#/social?ig=${esc(x.ig_id)}">@${esc(x.username || x.ig_id)} · ${x.aprovar}</a>`).join('')}</div></div>`;
}

function smCard(x) {
  const p = x.proximos[0];
  return `<a class="card sm-card" href="#/social?ig=${esc(x.ig_id)}" style="--c:${smCor(x)}">
    <div class="sm-card-top">${smAvatar(x)}<div style="min-width:0;flex:1"><b class="ell">@${esc(x.username || x.ig_id)}</b><span class="dim ell">${esc(x.nicho || x.nome || '')}</span></div>
      ${x.aprovar ? `<span class="pill sm-pill-aprov" title="Posts esperando a sua aprovação">${x.aprovar} p/ aprovar</span>` : ''}
      ${x.problemas ? `<span class="pill warn" title="Posts com erro ou que passaram do horário">${x.problemas} alerta</span>` : ''}</div>
    <div class="sm-card-num"><div><b>${smK(x.seguidores)}</b><span>seguidores</span></div><div>${smSinal(x.ganho_7d)}<span>7 dias</span></div><div>${smSinal(x.ganho_30d)}<span>30 dias</span></div></div>
    <div class="sm-card-bio"><span>Vendas pela bio · 7 dias</span><b>${num(x.vendas_bio_7d.qtd)}</b><em>${money(x.vendas_bio_7d.fat)}</em><span class="dim">30 dias: ${num(x.vendas_bio_30d.qtd)}</span></div>
    ${smSpark(x.serie, smCor(x))}
    <div class="sm-card-grid">${x.ultimos.length ? x.ultimos.map((m) => `<div class="sm-mini" style="background-image:url('${esc(m.thumb || '')}')">${m.tipo === 'reel' || m.tipo === 'video' ? `<i>${icon('play')}</i>` : ''}<span>${m.views != null ? icon('eye') + smK(m.views) : icon('heartz') + smK(m.likes)}</span></div>`).join('') : '<div class="sm-vazio">Ainda sem postagens orgânicas</div>'}</div>
    <div class="sm-card-prox">${p ? `<span class="sm-st ${SM_STATUS[p.status][1]}">${SM_STATUS[p.status][0]}</span><b class="ell">${SM_TIPO[p.tipo]}${p.titulo ? ': ' + esc(p.titulo) : ''}</b><em>${smQuando(p.quando)}</em>` : `<span class="dim">Nada agendado${x.ideias ? ` · ${x.ideias} ideia(s) na fila` : ''}</span>`}</div>
    <div class="sm-card-pe"><span>${x.engajamento != null ? 'Engajamento ' + smPct(x.engajamento) : ''}</span><span>Ver relatório →</span></div>
  </a>`;
}

/* ---------- relatorio do perfil ---------- */
async function pageSocialConta(c, ig) {
  const d = await api('/api/social/conta?ig=' + encodeURIComponent(ig));
  const k = d.conta;
  $('#pageTitle').textContent = '@' + (k.username || 'Instagram');
  const cor = smCor(k);
  const fila = d.fila.filter((f) => ['aprovacao', 'agendado', 'preparando', 'segurado', 'erro', 'perdido'].includes(f.status)).sort((a, b) => String(a.agendado_para).localeCompare(String(b.agendado_para)));
  const ideias = d.fila.filter((f) => f.status === 'ideia');
  const feitos = d.fila.filter((f) => f.status === 'publicado').slice(0, 6);
  const ms = d.midias;
  const viewsReels = ms.filter((m) => m.views != null && (m.tipo === 'reel' || m.tipo === 'video'));
  const mediaViews = viewsReels.length ? Math.round(viewsReels.reduce((t, m) => t + m.views, 0) / viewsReels.length) : null;
  const score = (m) => (m.views ?? 0) + (m.likes + m.comentarios * 3 + (m.salvos || 0) * 4 + (m.compart || 0) * 5) * 10;
  const melhor = ms.length ? ms.reduce((a, b) => (score(b) > score(a) ? b : a)) : null;
  c.innerHTML = `<a class="sm-voltar" href="#/social">← Instagrams</a>
  <div class="card sm-perfil" style="--c:${cor}">
    ${smAvatar(k, 76)}
    <div style="flex:1;min-width:0"><h2>@${esc(k.username || '')}</h2><div class="dim">${esc(k.nome || '')}${k.nicho ? ' · ' + esc(k.nicho) : ''}</div>
      <div class="row sm-prods">${k.produtos.map((p) => `<span class="sm-chip">${esc(p)}</span>`).join('')}</div></div>
    <div class="row"><a class="btn sm" href="https://instagram.com/${esc(k.username || '')}" target="_blank" rel="noopener">${icon('insta')} Abrir no Instagram</a><button class="btn sm" id="smSync1">${icon('sync')} Atualizar</button></div>
  </div>
  ${smAvisoToken(d.token)}
  <div class="grid kpis sm-kpis5 section">
    <div class="card kpi"><div class="label">Seguidores</div><div class="value">${num(k.seguidores)}</div><div class="hint">seguindo ${num(k.seguindo)} · ${num(k.posts)} posts</div></div>
    <div class="card kpi"><div class="label">Novos em 7 dias</div><div class="value">${smSinal(d.ganho_7d)}</div><div class="hint">30 dias: ${d.ganho_30d == null ? '—' : (d.ganho_30d > 0 ? '+' : '') + num(d.ganho_30d)}</div></div>
    <div class="card kpi"><div class="label">Views médias dos Reels</div><div class="value">${smK(mediaViews)}</div><div class="hint">${k.insights ? `nos últimos ${viewsReels.length} vídeos` : 'pede o token com insights'}</div></div>
    <div class="card kpi"><div class="label">Engajamento</div><div class="value">${smPct(d.engajamento)}</div><div class="hint">interações ÷ seguidores, média dos últimos 9 posts</div></div>
    <div class="card kpi"><div class="label">Vendas pela bio em 7 dias</div><div class="value">${num(d.vendas_bio_7d.qtd)}</div><div class="hint">${money(d.vendas_bio_7d.fat)} · 30 dias: ${num(d.vendas_bio_30d.qtd)} (${money(d.vendas_bio_30d.fat)})</div></div>
  </div>
  <div class="card section"><h3>Vendas pela bio <span class="sub">últimos 30 dias · quem clicou no link da bio e comprou</span></h3>
    ${d.vendas_bio.length ? `<div class="row sm-prods" style="margin-bottom:12px">${d.vendas_bio_itens.map((i) => `<span class="sm-chip">${esc(i.produto || i.item)} · ${num(i.qtd)} · ${money(i.fat)}</span>`).join('')}</div>
    <div class="table-wrap"><table><thead><tr><th>Quando</th><th>Produto</th><th>Link da bio</th><th style="text-align:right">Valor</th></tr></thead><tbody>${d.vendas_bio.map((v) => `<tr><td>${smQuando(v.data)}</td><td>${esc(v.produto)}</td><td class="dim">${esc(v.item)}</td><td style="text-align:right">${money(v.valor)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="dim">Nenhuma venda pelo link da bio nos últimos 30 dias.</div>'}</div>
  <div class="card section"><h3>Seguidores <span class="sub">${d.serie.length ? 'desde ' + new Date(d.serie[0].date + 'T12:00').toLocaleDateString('pt-BR') : ''}</span></h3>${smGrafico(d.serie, cor)}</div>

  ${fila.some((f) => f.status === 'aprovacao') ? `<div class="card section sm-aprov-banner"><div><b>${fila.filter((f) => f.status === 'aprovacao').length} post(s) esperando a sua aprovação</b><span>Veja a prévia abaixo. <b>Aprovar</b> = sai no horário marcado (ou na hora, se o horário já passou). <b>Reprovar</b> = não sai, e o Marketeiro lê o motivo para acertar nos próximos.</span></div></div>` : ''}
  <div class="sm-sec section"><h3>${icon('send')} Próximos posts <span class="sub">${fila.length ? fila.length + ' na fila · Reel às 11h, carrossel às 19h' : ''}</span></h3>
    ${fila.length ? `<div class="sm-fila">${fila.map((f) => smPost(f, k)).join('')}</div>` : '<div class="card empty">Nada agendado. O Marketeiro prepara os posts do dia seguinte na rotina diária.</div>'}</div>

  ${ideias.length ? `<div class="sm-sec section"><h3>${icon('lamp')} Ideias que o Marketeiro está pensando <span class="sub">${ideias.length}</span></h3><div class="sm-ideias">${ideias.map(smIdeia).join('')}</div></div>` : ''}

  <div class="sm-sec section"><h3>${icon('dash')} Como foram as últimas postagens <span class="sub">${ms.length ? ms.length + ' posts' : ''}</span></h3>
    ${ms.length ? `<div class="sm-posts">${ms.map((m) => smFeito(m, m === melhor && ms.length > 2)).join('')}</div>` : '<div class="card empty">Este perfil ainda não tem postagens orgânicas.</div>'}</div>

  ${feitos.length ? `<div class="sm-sec section"><h3>${icon('insta')} Publicados pelo Marketeiro</h3><div class="sm-ideias">${feitos.map((f) => `<a class="card sm-ideia" href="${esc(f.link || '#')}" target="_blank" rel="noopener"><b>${SM_TIPO[f.tipo]}${f.titulo ? ': ' + esc(f.titulo) : ''}</b><span class="dim">${smQuando(f.publicado_em)}</span>${smRef(f.referencia)}</a>`).join('')}</div></div>` : ''}

  <div class="sm-sec section"><h3>${icon('lamp')} Diário do Marketeiro</h3>
    ${d.diario.length ? d.diario.map((x) => `<div class="card sm-diario"><span class="dim">${smQuando(x.created_at)}</span><div class="sm-texto">${esc(x.texto)}</div></div>`).join('') : '<div class="card empty">Sem anotações ainda.</div>'}</div>`;
  smLigaToken(c);
  $('#smSync1', c).onclick = async (e) => {
    e.target.disabled = true;
    try { await api('/api/social/sync', { body: { ig_id: k.ig_id } }); toast('Perfil atualizado', 'ok'); route(); } catch (err) { toast(err.message, 'err'); e.target.disabled = false; }
  };
  smLigaFila(c, d.fila);
}

function smGrafico(serie, cor) {
  const temNovos = serie.some((s) => s.novos != null);
  const s = serie.slice(-30);
  if (s.length < 2) return '<div class="sm-spark-vazio" style="height:120px">O gráfico começa a aparecer a partir do 2º dia de acompanhamento.</div>';
  if (!temNovos) return `<div style="height:140px">${smSpark(s.map((x) => ({ t: x.total })), cor, 600, 140)}</div><div class="dim" style="font-size:12px">Total de seguidores por dia.</div>`;
  const mx = Math.max(1, ...s.map((x) => x.novos || 0));
  return `<div class="sm-barras">${s.map((x) => `<div title="${new Date(x.date + 'T12:00').toLocaleDateString('pt-BR')}: +${num(x.novos || 0)}${x.total != null ? ' · total ' + num(x.total) : ''}"><i style="height:${Math.max(2, ((x.novos || 0) / mx) * 100)}%;background:${cor}"></i></div>`).join('')}</div><div class="dim" style="font-size:12px">Seguidores novos por dia (últimos ${s.length} dias).</div>`;
}

const smRef = (r) => {
  if (!r) return '';
  const dados = [r.autor && '@' + String(r.autor).replace(/^@/, ''), r.views && smK(Number(r.views)) + ' views', r.rede].filter(Boolean).join(' · ');
  // sem <a>: o card em volta muitas vezes já é um link, e link dentro de link quebra o layout (o navegador fecha o card no meio)
  return `<div class="sm-ref">${icon('link')}<div><b>Modelado de</b> ${r.url ? `<span class="sm-ref-link" role="link" tabindex="0" data-href="${esc(r.url)}">${esc(dados || 'ver o viral')}</span>` : esc(dados)}${r.por_que ? `<div class="dim sm-ref-pq">${esc(r.por_que)}</div>` : ''}</div></div>`;
};
document.addEventListener('click', (e) => {
  const l = e.target.closest && e.target.closest('.sm-ref-link');
  if (!l) return;
  e.preventDefault(); e.stopPropagation();
  window.open(l.dataset.href, '_blank', 'noopener');
}, true);

// previa nativa: Reel = video vertical; carrossel = slides deslizando com bolinhas
function smPreview(f, k) {
  const ms = f.midias || [];
  if (!ms.length) return '<div class="sm-tela sm-tela-vazia">sem mídia</div>';
  if (f.tipo === 'reel') {
    const v = ms.find((m) => m.tipo === 'video') || ms[0];
    return `<div class="sm-tela sm-tela-reel"><video src="${esc(v.url)}" ${f.capa ? `poster="${esc(f.capa)}"` : ''} preload="metadata" playsinline controls loop></video><span class="sm-tag">${icon('play')} Reel</span></div>`;
  }
  return `<div class="sm-tela sm-tela-car"><div class="sm-slides" data-slides>${ms.map((m) => (m.tipo === 'video' ? `<video src="${esc(m.url)}" playsinline controls preload="metadata"></video>` : `<img src="${esc(m.url)}" loading="lazy" alt="">`)).join('')}</div>
    ${ms.length > 1 ? `<button type="button" class="sm-nav sm-nav-prev" data-nav="-1" aria-label="Slide anterior" hidden>‹</button><button type="button" class="sm-nav sm-nav-next" data-nav="1" aria-label="Próximo slide">›</button><div class="sm-dots">${ms.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div><span class="sm-tag">1/${ms.length}</span>` : ''}</div>`;
}
function smPost(f, k) {
  const [rot, cls] = SM_STATUS[f.status] || [f.status, ''];
  const acoes = [];
  if (f.status === 'aprovacao') acoes.push(`<button class="btn sm primary" data-ac="aprovar" data-id="${f.id}">${icon('check')} Aprovar</button>`, `<button class="btn sm danger" data-ac="reprovar" data-id="${f.id}">${icon('xis')} Reprovar</button>`);
  if (['agendado', 'preparando'].includes(f.status)) acoes.push(`<button class="btn sm" data-ac="segurar" data-id="${f.id}">${icon('pausa')} Segurar</button>`);
  if (f.status === 'segurado') acoes.push(`<button class="btn sm" data-ac="liberar" data-id="${f.id}">${icon('play')} Liberar</button>`);
  if (['agendado', 'segurado', 'perdido', 'erro'].includes(f.status)) acoes.push(`<button class="btn sm" data-ac="agora" data-id="${f.id}">${icon('send')} Postar agora</button>`);
  acoes.push(`<button class="btn sm" data-ac="editar" data-id="${f.id}">${icon('lapis')} Legenda</button>`);
  if (f.status !== 'aprovacao') acoes.push(`<button class="btn sm danger" data-ac="cancelar" data-id="${f.id}" title="Cancelar">${icon('xis')}</button>`);
  return `<div class="card sm-post" data-post="${f.id}">
    <div class="sm-post-cab">${smAvatar(k, 28)}<b>@${esc(k.username || '')}</b><span class="sm-st ${cls}">${rot}</span></div>
    ${smPreview(f, k)}
    <div class="sm-post-info">
      <div class="row" style="justify-content:space-between"><b>${SM_TIPO[f.tipo]}${f.titulo ? ': ' + esc(f.titulo) : ''}</b><span class="sm-hora">${smQuando(f.agendado_para)}</span></div>
      ${f.erro ? `<div class="sm-erro">${esc(f.erro)}</div>` : ''}
      ${f.legenda ? `<details class="sm-leg"><summary>${esc(f.legenda.split('\n')[0].slice(0, 110))}${f.legenda.length > 110 || f.legenda.includes('\n') ? '…' : ''}</summary><div class="sm-texto">${esc(f.legenda)}</div></details>` : '<div class="dim">sem legenda</div>'}
      ${smRef(f.referencia)}
      ${f.notas ? `<div class="sm-notas">${esc(f.notas)}</div>` : ''}
      <div class="row sm-acoes">${acoes.join('')}</div>
    </div></div>`;
}
const smIdeia = (f) => `<div class="card sm-ideia"><div class="row" style="justify-content:space-between"><b>${SM_TIPO[f.tipo]}${f.titulo ? ': ' + esc(f.titulo) : ''}</b>${f.agendado_para ? `<span class="sm-hora">${smQuando(f.agendado_para)}</span>` : ''}</div>${f.notas ? `<div class="sm-texto dim">${esc(f.notas)}</div>` : ''}${smRef(f.referencia)}</div>`;

function smFeito(m, top) {
  const dados = [
    m.views != null && [icon('eye'), smK(m.views), 'views'], [icon('heartz'), smK(m.likes), 'curtidas'], [icon('chat'), smK(m.comentarios), 'comentários'],
    m.salvos != null && [icon('save'), smK(m.salvos), 'salvos'], m.compart != null && [icon('send'), smK(m.compart), 'envios'], m.alcance != null && [icon('dash'), smK(m.alcance), 'alcance'],
  ].filter(Boolean);
  return `<a class="card sm-feito ${top ? 'top' : ''}" href="${esc(m.link || '#')}" target="_blank" rel="noopener">
    <div class="sm-feito-img" style="background-image:url('${esc(m.thumb || '')}')">${m.tipo === 'reel' || m.tipo === 'video' ? `<i>${icon('play')}</i>` : ''}<span class="sm-tag">${SM_TIPO[m.tipo] || m.tipo}</span>${top ? '<span class="sm-top">Melhor post</span>' : ''}</div>
    <div class="sm-feito-info"><span class="dim">${smQuando(m.publicado_em)}</span>
      <div class="sm-mets">${dados.map(([ic, v, t]) => `<span title="${t}">${ic}${v}</span>`).join('')}</div>
      ${m.legenda ? `<div class="sm-leg-mini">${esc(m.legenda.slice(0, 90))}</div>` : ''}${smRef(m.referencia)}</div></a>`;
}

function smLigaFila(c, fila) {
  // bolinhas do carrossel acompanham o deslize
  $$('[data-slides]', c).forEach((el) => el.addEventListener('scroll', debounce(() => {
    const i = Math.round(el.scrollLeft / el.clientWidth);
    const tela = el.parentElement;
    $$('.sm-dots i', tela).forEach((d, k) => d.classList.toggle('on', k === i));
    const tag = $('.sm-tag', tela); if (tag) tag.textContent = `${i + 1}/${el.children.length}`;
    const pv = $('.sm-nav-prev', tela), nx = $('.sm-nav-next', tela);
    if (pv) pv.hidden = i <= 0; if (nx) nx.hidden = i >= el.children.length - 1;
  }, 60)));
  // setinhas (mouse): passam um slide por vez
  $$('[data-nav]', c).forEach((b) => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const el = $('[data-slides]', b.parentElement);
    el.scrollBy({ left: Number(b.dataset.nav) * el.clientWidth, behavior: 'smooth' });
  });
  $$('[data-ac]', c).forEach((b) => b.onclick = async () => {
    const id = Number(b.dataset.id), ac = b.dataset.ac;
    const f = fila.find((x) => x.id === id);
    if (ac === 'editar') {
      return modal('Legenda do post', `<textarea class="input" id="smLeg" rows="12" style="width:100%">${esc(f.legenda || '')}</textarea>
        <label class="dim" style="display:block;margin-top:10px">Horário</label><input class="input" type="datetime-local" id="smHora" value="${f.agendado_para ? new Date(new Date(f.agendado_para).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : ''}">`, {
        wide: true, okText: 'Salvar',
        onOk: async (bg) => {
          const h = $('#smHora', bg).value;
          await api('/api/social/fila/' + id, { method: 'PUT', body: { acao: 'editar', legenda: $('#smLeg', bg).value, ...(h ? { agendado_para: new Date(h).toISOString() } : {}) } });
          toast('Post atualizado', 'ok'); route();
        },
      });
    }
    if (ac === 'reprovar') {
      return modal('Reprovar este post', `<p class="dim">O post não vai para o Instagram. Se quiser, diga o motivo: o Marketeiro lê antes de preparar os próximos.</p>
        <textarea class="input" id="smMotivo" rows="5" style="width:100%" placeholder="Ex.: capa fraca, texto grande demais, não combina com o perfil..."></textarea>`, {
        okText: 'Reprovar',
        onOk: async (bg) => { await api('/api/social/fila/' + id, { method: 'PUT', body: { acao: 'reprovar', motivo: $('#smMotivo', bg).value } }); toast('Post reprovado', 'ok'); route(); },
      });
    }
    const pergunta = { cancelar: 'Cancelar este post? Ele sai da fila.', agora: 'Publicar este post agora? O cron publica na próxima rodada (até 15 min; vídeo pode levar mais).' }[ac];
    if (pergunta && !confirm(pergunta)) return;
    b.disabled = true;
    try { await api('/api/social/fila/' + id, { method: 'PUT', body: { acao: ac } }); toast({ aprovar: f && f.agendado_para && Date.parse(f.agendado_para) > Date.now() ? 'Aprovado: sai no horário marcado.' : 'Aprovado: sai na próxima rodada do cron.', segurar: 'Post segurado: não sai até você liberar.', liberar: 'Post liberado.', agora: 'Vai sair na próxima rodada do cron.', cancelar: 'Post cancelado.' }[ac], 'ok'); route(); } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  });
}
