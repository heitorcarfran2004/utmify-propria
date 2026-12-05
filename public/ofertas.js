'use strict';
/* Telas no estilo da CashFlow: Dashboard Geral, Ao Vivo, Gestao de Ofertas (cards, detalhe, empilhamento),
   Gestao de Trafego (campanhas por oferta, vincular, relatorio), Trackeamento, Criativos, Regras, Funil,
   Saude da oferta e Comparar UTMify. Usa os utilitarios do app.js (api, money, icon, modal, etc.). */

Object.assign(I, {
  box: '<path d="M21 16V8a2 2 0 00-1-1.7l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.7l7 4a2 2 0 002 0l7-4a2 2 0 001-1.7z"/><polyline points="3.3 7 12 12 20.7 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
  live: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 010 8.5M7.8 16.2a6 6 0 010-8.5M19.1 4.9a10 10 0 010 14.2M4.9 19.1a10 10 0 010-14.2"/>',
  rule: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  funnel: '<polygon points="22 3 2 3 10 12.5 10 19 14 21 14 12.5 22 3"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  scan: '<circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/>',
  compare: '<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  crown: '<path d="M2 18h20l-2-11-5 4-3-6-3 6-5-4z"/>',
  bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  sound: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14"/>',
  edit: '<path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4z"/>',
  gauge: '<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1117.4 0"/>',
  split: '<path d="M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 00-1.2-2.8L3 3M21 3l-7.8 7.8"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
  whats: '<path d="M21 11.5a8.4 8.4 0 01-12.6 7.3L3 21l2.2-5.3A8.4 8.4 0 1121 11.5z"/>',
});

Object.assign(PAGES, {
  aovivo: { title: 'Ao Vivo', icon: 'live', render: pageAoVivo },
  dashboard: { title: 'Dashboard', icon: 'dash', render: pageGeral, filters: 'periodo' },
  ofertas: { title: 'Gestão de Ofertas', nav: 'Ofertas', icon: 'box', render: pageOfertas, filters: 'periodo' },
  oferta: { title: 'Gestão da Oferta', icon: 'box', render: pageOferta, filters: 'periodo', hidden: true },
  saude: { title: 'Saúde da Oferta', icon: 'heart', render: pageSaude, filters: 'periodo' },
  funil: { title: 'Funil', icon: 'funnel', render: pageFunil, filters: 'periodo' },
  trafego: { title: 'Campanhas', icon: 'ads', render: pageTrafego, filters: 'periodo' },
  campanhas: { title: 'Gerenciador', icon: 'gauge', render: pageCampaigns, filters: false },
  trackeamento: { title: 'Trackeamento', icon: 'scan', render: pageTrack, filters: 'periodo' },
  criativos: { title: 'Criativos', icon: 'image', render: pageCriativos, filters: 'periodo' },
  regras: { title: 'Regras', icon: 'rule', render: pageRegras },
  resumo: { title: 'Resumo da Oferta', icon: 'trend', render: pageDashboard, filters: true },
  utmify: { title: 'Comparar UTMify', icon: 'compare', render: pageUtmify, filters: 'periodo' },
});
// a ordem do objeto define o "primeiro" do menu; a pagina inicial e o Dashboard
const hashParams = () => new URLSearchParams((location.hash.split('?')[1]) || '');
const qsP = (extra = {}) => { const [from, to] = computeRange(); return new URLSearchParams({ from, to, ...extra }).toString(); };
const unitSel = () => store.get('unit', 'all');
const sinal = (v) => (v == null ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const ROXO = '#a855f7';
const ring = (frac, color = 'var(--sky)') => {
  const r = 9, C = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac || 0));
  return `<svg class="ring" viewBox="0 0 22 22"><circle cx="11" cy="11" r="${r}" fill="none" stroke="var(--line2)" stroke-width="2.5"/><circle cx="11" cy="11" r="${r}" fill="none" stroke="${color}" stroke-width="2.5" stroke-dasharray="${C * f} ${C}" transform="rotate(-90 11 11)" stroke-linecap="round"/></svg>`;
};
const statusPill = (s) => (s === 'active' ? '<span class="pill on">Ativa</span>' : s === 'paused' ? '<span class="pill off">Em pausa</span>' : s === 'disabled' ? '<span class="pill gray">Desativada</span>' : '<span class="pill gray">—</span>');
const horaDe = (iso) => localTime(iso).split(' ')[1];
const unidadeOpts = (lista, atual, todas = 'Todas as Ofertas') => `<option value="all">${todas}</option>` + lista.map((u) => `<option value="${esc(u.key)}" ${u.key === atual ? 'selected' : ''}>${esc(u.name)}</option>`).join('');
const fone = (t) => { const d = String(t || '').replace(/\D/g, ''); return d ? (d.length <= 11 ? '55' + d : d) : ''; };

/* ======================= DASHBOARD GERAL ======================= */
async function pageGeral(c) {
  const unit = unitSel();
  const d = await api('/api/geral?' + qsP({ unit }));
  const k = d.cards;
  const [from, to] = computeRange();
  c.innerHTML = `
  <div class="card">
    <div class="cf-head"><div><h2>Dashboard Geral</h2><p>Visão consolidada da operação: receita, investimento, lucro e as ofertas que puxam o resultado.</p></div>
      <div class="row"><button class="btn ${state.recarregando ? 'girando' : ''}" id="gRef" ${state.recarregando ? 'disabled' : ''}>${icon('refresh')} Atualizar</button><a class="btn" href="/api/orders.csv?${qs()}">${icon('down')} Exportar</a></div></div>
    <div class="cf-bar"><select class="input" id="gUnit">${unidadeOpts(d.unidades, unit)}</select><span class="dim">${esc(rangeLabel())}</span></div>
  </div>
  <div class="card section" style="padding:16px">
    <div class="k4">
      <div class="kbig"><div class="lb"><span class="ic c-sky">${icon('money')}</span>Faturamento líquido</div><div class="vl c-sky">${money(k.net)}</div><div class="sm">Bruto ${money(k.gross)} · taxas ${money(k.fees)}</div></div>
      <div class="kbig"><div class="lb"><span class="ic c-orange">${icon('target')}</span>Investimento total</div><div class="vl c-orange">${money(k.spend)}</div><div class="sm">${k.meta_tax ? 'Inclui ' + money(k.meta_tax) + ' de imposto do Meta' : 'Gasto nas contas vinculadas'}</div></div>
      <div class="kbig lucro ${k.profit < 0 ? 'neg-b' : ''}"><div class="lb"><span class="ic ${k.profit < 0 ? 'neg' : 'pos'}">${icon('trend')}</span>Lucro operacional</div><div class="vl ${sinal(k.profit)}">${money(k.profit)}</div><div class="sm">Margem ${pct(k.margin)}${k.expenses ? ` · lucro real ${money(k.profit_real)}` : ''}</div></div>
      <div class="kbig"><div class="lb"><span class="ic pos">${icon('dash')}</span>ROAS médio</div><div class="vl ${k.roas == null ? '' : k.roas >= 1 ? 'pos' : 'neg'}">${k.roas == null ? '—' : ratio(k.roas) + 'x'}</div><div class="sm">Faturamento líquido ÷ investimento</div></div>
    </div>
    <div class="strip">
      <div><div class="t">Nº de vendas</div><div class="v">${num(k.sales)}</div></div>
      <div><div class="t">Vendas pendentes</div><div class="v">${money(k.pending_amount)} <small>(${pct(k.pending_rate)})</small></div></div>
      <div><div class="t">Reembolso</div><div class="v">${money(k.refunded_amount)} <small>(${pct(k.refund_rate)})</small></div></div>
      <div><div class="t">Imp. Meta</div><div class="v">${money(k.meta_tax)}</div></div>
      <div><div class="t">Imposto total</div><div class="v">${money(k.tax_total)}</div></div>
      <div><div class="t">Receita de bumps</div><div class="v">${money(k.bump_net)} <small>(${pct(k.bump_take, 0)})</small></div></div>
    </div>
  </div>
  <div class="card section">
    <h3>${icon('dash')} Distribuição de lucro nas ofertas</h3>
    <div class="dist">${distCol('p', 'Ofertas positivas', d.distribuicao.positivas)}${distCol('n', 'Ofertas negativas', d.distribuicao.negativas)}</div>
    ${d.distribuicao.sem_oferta ? `<p class="dim" style="font-size:12px;margin:10px 0 0">Fora das ofertas: ${money(d.distribuicao.sem_oferta.net)} de faturamento e ${money(d.distribuicao.sem_oferta.spend)} de gasto sem oferta vinculada. <a href="#/ofertas">Cadastrar/vincular</a></p>` : ''}
  </div>
  <div class="card section">
    <div class="evo">
      <div style="min-width:0">
        <h3>Evolução da operação <span class="sub">${d.evolucao.tipo === 'hora' ? 'por hora (acumulado)' : 'por dia (acumulado)'}</span></h3>
        <div class="legend" style="margin:-6px 0 8px"><span><i style="background:var(--sky)"></i>Faturamento líquido</span><span><i style="background:var(--green)"></i>Lucro operacional</span><span><i style="background:var(--orange)"></i>Investimento total</span></div>
        <div class="chart" id="evoChart" style="height:290px"></div>
        ${d.evolucao.tipo === 'hora' ? '<p class="dim" style="font-size:12px;margin:8px 0 0">Investimento por hora medido a cada sincronização com o Meta (a cada 15 min).</p>' : ''}
      </div>
      <div><h3><span class="livedot"></span> Últimas vendas <a class="sub" href="#/aovivo">Ao vivo ↗</a></h3><div class="feed-mini">${d.ultimas.map(saleMini).join('') || '<div class="dim">Sem vendas no período.</div>'}</div></div>
    </div>
  </div>
  <div class="card section">
    <h3>${icon('crown')} Top 3 ofertas em destaque <a class="sub" href="#/ofertas">Todas as ofertas</a></h3>
    <div class="top3">${d.top3.map((u, i) => topCard(u, i)).join('') || '<div class="dim">Nenhuma oferta com lucro no período.</div>'}</div>
  </div>`;
  $('#gUnit', c).onchange = (e) => { store.set('unit', e.target.value); route(); };
  $('#gRef', c).onclick = (e) => recarregaComEfeito(e.currentTarget);
  $$('[data-go]', c).forEach((el) => el.onclick = () => { location.hash = el.dataset.go; });
  const pts = d.evolucao.pontos.filter((p) => p.net != null);
  const temGasto = pts.some((p) => p.spend != null);
  const dados = pts.map((p) => ({ ...p, spend: p.spend ?? 0, profit: p.profit ?? p.net }));
  if (dados.length) lineChart($('#evoChart', c), dados, [
    { key: 'net', label: 'Faturamento líquido', color: '#22d3ee', area: true },
    { key: 'profit', label: 'Lucro operacional', color: '#22c55e' },
    ...(temGasto ? [{ key: 'spend', label: 'Investimento', color: '#f59e0b' }] : []),
  ], { label: (x) => x.label });
  else $('#evoChart', c).innerHTML = '<div class="empty">Sem dados no período.</div>';
  if (to >= ymd(todayLocal())) state.timer = setInterval(() => { if (currentPage() === 'dashboard' && !document.hidden) route(); }, 60000);
}
function distCol(t, titulo, lista) {
  const tot = lista.reduce((s, u) => s + u.profit, 0);
  return `<div class="col ${t}"><div class="hd"><span>${t === 'p' ? '↗' : '↘'} ${titulo}</span><small>${lista.length} oferta${lista.length === 1 ? '' : 's'}</small></div>
    ${lista.map((u) => `<div class="it" data-go="#/resumo?u=${esc(u.key)}" title="Ver o resumo desta oferta"><i class="dot" style="background:${t === 'p' ? 'var(--green)' : 'var(--blue)'}"></i><div class="nm"><b>${esc(u.name)}</b>${statusPill(u.status)} ${u.dupla ? '<span class="pill dupla">Dupla</span>' : ''}</div><b class="${sinal(u.profit)}">${money(u.profit)}</b></div>`).join('')}
    <div class="ft"><span>Total no ${t === 'p' ? 'positivo' : 'negativo'}</span><span class="${sinal(tot)}">${money(tot)}</span></div></div>`;
}
const STATUS_IC = { approved: '💰', pending: '⏳', refunded: '↩️', chargeback: '⚠️', refused: '✖️' };
function saleMini(v) {
  return `<div class="sale ${v.status}"><div class="sic">${STATUS_IC[v.status] || '•'}</div><div class="si"><span class="badge ${v.status}" style="font-size:10px;padding:1px 6px">${STATUS[v.status] || v.status}</span><b>${esc(v.produto)}${v.bumps.length ? ` <span class="dim">+${v.bumps.length} bump</span>` : ''}</b><small>${horaDe(v.created_at)} · ${esc(v.oferta || 'sem oferta')}</small></div><div class="sv ${v.status === 'approved' ? 'pos' : v.status === 'pending' ? 'warn' : ''}">${money(v.status === 'approved' ? v.net : v.amount)}</div></div>`;
}
function topCard(u, i) {
  const rk = ['Oferta em destaque', '2ª melhor', '3ª melhor'][i];
  return `<div class="tcard r${i + 1}"><div class="rk">${i === 0 ? '👑 ' : ''}${rk}</div><h4 title="${esc(u.name)}">${esc(u.name)}</h4>
    <div class="mgrid"><div class="mbox"><div class="t">Lucro</div><div class="v pos">${money(u.profit)}</div></div><div class="mbox"><div class="t">Receita</div><div class="v c-sky">${money(u.net)}</div></div>
    <div class="mbox"><div class="t">ROAS</div><div class="v">${u.roas == null ? '—' : ratio(u.roas) + 'x'}</div></div><div class="mbox"><div class="t">Margem</div><div class="v pos">${pct(u.margin)}</div></div></div>
    <div class="mgrid" style="margin-top:10px"><a class="btn green sm" href="#/oferta?u=${esc(u.key)}">${icon('rule')} Gestão</a><a class="btn outline sm" href="#/trafego?u=${esc(u.key)}">${icon('gauge')} Tráfego</a></div></div>`;
}

/* ======================= GESTAO DE OFERTAS (cards) ======================= */
const ofState = { status: store.get('of_status', 'all'), q: '', sort: store.get('of_sort', 'profit'), view: store.get('of_view', 'cards') };
async function pageOfertas(c) {
  const d = await api('/api/ofertas?' + qsP());
  const lista = d.units.filter((u) => u.key !== 'none');
  const tot = d.resumo.positivas + d.resumo.negativas;
  const cont = { all: lista.filter((u) => u.status !== 'disabled').length, active: lista.filter((u) => u.status === 'active').length, paused: lista.filter((u) => u.status === 'paused').length, disabled: lista.filter((u) => u.status === 'disabled').length };
  c.innerHTML = `
  <div class="cf-head"><div><h2>Gestão de Ofertas</h2><p>Cada oferta é uma unidade de negócio. Acompanhe o resultado de cada uma e do portfólio.</p></div>
    <button class="btn primary" id="novaOf">${icon('plus')} Nova oferta</button></div>
  <div class="statgrid section">
    <div class="statbox p"><div class="t"><span class="livedot"></span> OFERTAS POSITIVAS</div><div class="big"><div><b>${d.resumo.positivas}</b><span>de ${tot}</span></div><div class="pc">${pct(tot ? d.resumo.positivas / tot : null)}</div></div><div class="prog"><i style="width:${tot ? (d.resumo.positivas / tot) * 100 : 0}%;background:var(--green)"></i></div></div>
    <div class="statbox n"><div class="t"><span class="livedot red"></span> OFERTAS NEGATIVAS</div><div class="big"><div><b>${d.resumo.negativas}</b><span>de ${tot}</span></div><div class="pc">${pct(tot ? d.resumo.negativas / tot : null)}</div></div><div class="prog"><i style="width:${tot ? (d.resumo.negativas / tot) * 100 : 0}%;background:var(--blue)"></i></div></div>
  </div>
  <p class="dim" style="font-size:13px">● ${d.resumo.paradas} ofertas sem movimentação no período: sem faturamento e sem gasto com anúncio, não entram na conta.${cont.disabled ? ` ● ${cont.disabled} desativada(s): dados guardados, fora das análises.` : ''}</p>
  <div class="row" style="margin:6px 0 12px">${[['all', 'Todas'], ['active', 'Ativa'], ['paused', 'Em pausa'], ['disabled', 'Desativadas']].map(([k, l]) => `<button class="btn sm ${ofState.status === k ? 'primary' : ''}" data-st="${k}">${l} <span class="dim" style="${ofState.status === k ? 'color:#fff' : ''}">${cont[k]}</span></button>`).join('')}</div>
  <div class="card" style="padding:12px"><div class="row">
    <input class="input" id="ofq" placeholder="Buscar oferta pelo nome..." style="max-width:360px" value="${esc(ofState.q)}">
    <select class="input" id="ofsort" style="width:auto">${[['profit', 'Maior lucro'], ['net', 'Maior faturamento'], ['spend', 'Maior gasto'], ['roas', 'Maior ROAS'], ['name', 'Nome']].map(([k, l]) => `<option value="${k}" ${ofState.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="grow"></div>
    <div class="seg"><button data-view="cards" class="${ofState.view === 'cards' ? 'on' : ''}">Cards</button><button data-view="lista" class="${ofState.view === 'lista' ? 'on' : ''}">Lista</button></div>
  </div></div>
  <div class="section" id="ofList"></div>`;
  const desenha = () => {
    let l = lista.filter((u) => (ofState.status === 'all' ? u.status !== 'disabled' : u.status === ofState.status));
    const q = ofState.q.trim().toLowerCase();
    if (q) l = l.filter((u) => (u.name + ' ' + u.subtitle).toLowerCase().includes(q));
    const s = ofState.sort;
    l.sort((a, b) => (s === 'name' ? a.name.localeCompare(b.name) : ((b[s] ?? -1e15) - (a[s] ?? -1e15))));
    $('#ofList', c).innerHTML = !l.length ? `<div class="card empty">${icon('box')}<h4>Nenhuma oferta</h4><p>Cadastre a primeira em “Nova oferta”.</p></div>`
      : ofState.view === 'cards' ? `<div class="ofgrid">${l.map(ofCard).join('')}</div>`
        : `<div class="table-wrap"><table><thead><tr><th class="l nosort">Oferta</th><th class="nosort">Status</th><th class="nosort">Lucro</th><th class="nosort">Faturamento</th><th class="nosort">Gasto</th><th class="nosort">ROAS</th><th class="nosort">Margem</th><th class="nosort">Vendas</th><th class="nosort">CPA</th><th class="nosort">Bump</th><th class="nosort"></th></tr></thead><tbody>
          ${l.map((u) => `<tr><td class="l"><b>${esc(u.name)}</b> ${u.dupla ? '<span class="pill dupla">Dupla</span>' : ''}</td><td>${statusPill(u.status)}</td><td class="${sinal(u.profit)}">${money(u.profit)}</td><td>${money(u.net)}</td><td>${money(u.spend)}</td><td>${u.roas == null ? '—' : ratio(u.roas) + 'x'}</td><td>${pct(u.margin, 0)}</td><td>${num(u.sales)}</td><td>${money(u.cpa)}</td><td>${pct(u.bump_take, 0)}</td><td><a class="btn sm" href="#/oferta?u=${u.key}">Gestão</a> <a class="btn sm" href="#/trafego?u=${u.key}">Tráfego</a></td></tr>`).join('')}</tbody></table></div>`;
    $$('[data-tog]', c).forEach((b) => b.onclick = async () => {
      try { await api(`/api/unidades/${b.dataset.tog}/status`, { body: { status: b.dataset.to } }); toast(b.dataset.to === 'active' ? 'Oferta ativada' : b.dataset.to === 'disabled' ? 'Oferta desativada' : 'Oferta em pausa', 'ok'); route(); } catch (e) { toast(e.message, 'err'); }
    });
  };
  desenha();
  $$('[data-st]', c).forEach((b) => b.onclick = () => { ofState.status = b.dataset.st; store.set('of_status', ofState.status); pageOfertas(c); });
  $$('[data-view]', c).forEach((b) => b.onclick = () => { ofState.view = b.dataset.view; store.set('of_view', ofState.view); pageOfertas(c); });
  $('#ofsort', c).onchange = (e) => { ofState.sort = e.target.value; store.set('of_sort', ofState.sort); desenha(); };
  $('#ofq', c).oninput = debounce((e) => { ofState.q = e.target.value; desenha(); }, 200);
  $('#novaOf', c).onclick = () => { location.hash = '#/oferta?novo=1'; };
}
function ofCard(u) {
  const mov = u.spend || u.net;
  return `<div class="ocard ${mov ? (u.profit > 0 ? 'pos' : 'negb') : ''}">
    <div class="row" style="gap:6px"><button class="pill ${u.status === 'active' ? 'on' : u.status === 'disabled' ? 'gray' : 'off'}" data-tog="${u.key}" data-to="${u.status === 'active' ? 'paused' : 'active'}" title="Clique para ${u.status === 'active' ? 'pausar' : u.status === 'disabled' ? 'reativar' : 'ativar'}">${u.status === 'active' ? 'Ativa' : u.status === 'disabled' ? 'Desativada' : 'Em pausa'} ▾</button>${u.dupla ? '<span class="pill dupla">👥 Dupla oferta</span>' : ''}${!u.campaigns_count && !u.spend ? '<span class="pill warn">Sem vínculo</span>' : ''}</div>
    <h4>${esc(u.name)}</h4>${u.subtitle ? `<div class="subt">${esc(u.subtitle)}</div>` : ''}
    <div class="lucro"><div class="t">LUCRO</div><div class="v ${mov ? sinal(u.profit) : 'dim'}">${mov ? money(u.profit) : '—'}</div></div>
    <div class="mgrid"><div class="mbox"><div class="t">Faturamento</div><div class="v c-sky">${money(u.net)}</div></div><div class="mbox"><div class="t">Gasto c/ anúncio</div><div class="v c-orange">${money(u.spend)}</div></div>
    <div class="mbox"><div class="t">ROAS</div><div class="v">${u.roas == null ? '—' : ratio(u.roas) + 'x'}</div></div><div class="mbox"><div class="t">Margem</div><div class="v ${sinal(u.margin)}">${pct(u.margin, 0)}</div></div></div>
    ${u.sales ? `<div class="dim" style="font-size:12px">${num(u.sales)} vendas · CPA ${money(u.cpa)} · bump ${pct(u.bump_take, 0)}${u.upsell_count ? ` · upsell ${pct(u.upsell_take, 0)}` : ''}</div>` : ''}
    <div class="acts"><a class="btn green sm" href="#/oferta?u=${u.key}">${icon('rule')} Gestão ${u.dupla ? 'da Dupla' : 'da Oferta'}</a><a class="btn outline sm" href="#/trafego?u=${u.key}">${icon('gauge')} Tráfego</a><a class="btn outline sm" href="#/saude?u=${u.key}">${icon('heart')} Saúde</a></div>
  </div>`;
}

/* ======================= OFERTA: detalhe, empilhamento e cadastro ======================= */
let catCache = null;
async function catalogo(force) { if (!catCache || force) catCache = await api('/api/ofertas/catalogo'); return catCache; }
const TIPO_NOME = { main: 'Principal', bump: 'Order bump', upsell: 'Upsell', downsell: 'Downsell' };

async function pageOferta(c) {
  const p = hashParams();
  const cat = await catalogo(true);
  if (p.get('novo')) return formOferta(c, null, cat);
  const key = p.get('u') || '';
  const m = /^([go])(\d+)$/.exec(key);
  if (!m) { location.hash = '#/ofertas'; return; }
  const offers = m[1] === 'g' ? cat.offers.filter((o) => Number(o.group_id) === Number(m[2]) && !o.archived_at) : cat.offers.filter((o) => Number(o.id) === Number(m[2]));
  if (!offers.length) { c.innerHTML = '<div class="card empty"><h4>Oferta não encontrada</h4><a href="#/ofertas">Voltar</a></div>'; return; }
  const t = await api('/api/trafego?' + qsP({ unit: key }));
  const u = t.unit;
  const grupo = m[1] === 'g' ? cat.groups.find((g) => Number(g.id) === Number(m[2])) : null;
  const sel = Number(p.get('of')) || Number(offers[0].id);
  c.innerHTML = `
  <div class="row" style="margin-bottom:10px"><a href="#/ofertas" class="btn sm ghost">← Ofertas</a></div>
  <div class="card"><div class="cf-head"><div><div class="row" style="gap:6px">${statusPill(u.status)}${u.dupla ? '<span class="pill dupla">👥 Dupla oferta</span>' : ''}</div><h2 style="margin-top:8px">${esc(u.name)}</h2>${u.dupla ? `<p>${esc(u.subtitle)}</p>` : ''}</div>
    <div class="row"><a class="btn" href="#/saude?u=${key}">${icon('heart')} Saúde</a><a class="btn" href="#/trafego?u=${key}">${icon('gauge')} Tráfego</a><a class="btn" href="#/criativos" id="toCriat">${icon('image')} Criativos</a><button class="btn ${u.status === 'disabled' ? 'green' : 'danger'}" id="desat">${icon('archive')} ${u.status === 'disabled' ? 'Reativar' : 'Desativar'}</button></div></div>
    <div class="k4 section">
      <div class="kbig lucro ${u.profit < 0 ? 'neg-b' : ''}" style="min-height:0"><div class="lb">Lucro</div><div class="vl ${sinal(u.profit)}">${money(u.profit)}</div><div class="sm">Margem ${pct(u.margin)}</div></div>
      <div class="kbig" style="min-height:0"><div class="lb">Faturamento líquido</div><div class="vl c-sky">${money(u.net)}</div><div class="sm">${num(u.sales)} vendas · ticket ${money(u.ticket)}</div></div>
      <div class="kbig" style="min-height:0"><div class="lb">Gasto com anúncios</div><div class="vl c-orange">${money(u.spend)}</div><div class="sm">CPA ${money(u.cpa)}</div></div>
      <div class="kbig" style="min-height:0"><div class="lb">ROAS</div><div class="vl">${u.roas == null ? '—' : ratio(u.roas) + 'x'}</div><div class="sm">ARPU ${money(u.arpu)}</div></div>
    </div>
  </div>
  <div class="grid two section">
    <div class="card"><h3>${icon('box')} Empilhamento da oferta <span class="sub">${esc(rangeLabel())}</span></h3>${empilhamento(u)}</div>
    <div class="card"><h3>${icon('funnel')} Funil desta oferta</h3>${funilMini(u)}
      <h3 style="margin-top:18px">${icon('link')} Vínculos com o Meta <a class="sub" href="#/trafego?u=${key}&aba=vincular">Vincular campanhas</a></h3>
      ${t.links.length ? `<div class="dim" style="font-size:13px;display:grid;gap:4px">${t.links.slice(0, 12).map((l) => `<div>${l.level === 'account' ? '🏦 Conta inteira' : '📣 Campanha'}: <b style="color:var(--text)">${esc(l.entity_name || l.entity_id)}</b></div>`).join('')}${t.links.length > 12 ? `<div>+${t.links.length - 12}…</div>` : ''}</div>` : '<div class="alert warn">Nenhuma conta ou campanha vinculada: o gasto desta oferta não entra no lucro.</div>'}
    </div>
  </div>
  <div class="card section"><h3>${icon('edit')} Cadastro ${u.dupla ? 'das ofertas da dupla' : 'da oferta'}</h3>
    ${offers.length > 1 ? `<div class="tabs">${offers.map((o) => `<button data-of="${o.id}" class="${Number(o.id) === sel ? 'on' : ''}">${esc(o.name)}</button>`).join('')}</div>` : ''}
    <div id="ofForm"></div>
  </div>`;
  $$('[data-of]', c).forEach((b) => b.onclick = () => { location.hash = `#/oferta?u=${key}&of=${b.dataset.of}`; });
  $('#toCriat', c).onclick = (e) => { e.preventDefault(); store.set('unit_criat', key); location.hash = '#/criativos'; };
  $('#desat', c).onclick = () => {
    const vai = u.status === 'disabled' ? 'active' : 'disabled';
    modal(vai === 'disabled' ? 'Desativar oferta' : 'Reativar oferta', vai === 'disabled' ? `<p>Desativar <b>${esc(u.name)}</b>${u.dupla ? ' (a dupla inteira)' : ''}? As vendas e o gasto continuam guardados, mas ela sai do Dashboard, do Funil, da Saúde, dos Criativos e das listas. Dá para reativar quando quiser.</p>` : `<p>Reativar <b>${esc(u.name)}</b>? Ela volta para as análises.</p>`,
      { okText: vai === 'disabled' ? 'Desativar' : 'Reativar', onOk: async () => { await api(`/api/unidades/${key}/status`, { body: { status: vai } }); catCache = null; toast(vai === 'disabled' ? 'Oferta desativada' : 'Oferta reativada', 'ok'); route(); } });
  };
  formOferta($('#ofForm', c), cat.offers.find((o) => Number(o.id) === sel), cat, grupo);
}

function empilhamento(u) {
  const its = u.items || [];
  if (!u.sales && !its.length) return '<div class="dim">Sem vendas no período.</div>';
  const main = its.filter((i) => i.type === 'main');
  const extras = its.filter((i) => i.type !== 'main');
  const maxTake = Math.max(0.0001, ...extras.map((i) => i.take || 0));
  const melhor = extras.filter((i) => i.type === 'bump').sort((a, b) => b.count - a.count)[0];
  return `<div class="mgrid" style="grid-template-columns:repeat(4,1fr);margin-bottom:12px">
      <div class="mbox"><div class="t">Vendas principais</div><div class="v">${num(u.sales)}</div></div>
      <div class="mbox"><div class="t">Take rate bump</div><div class="v">${pct(u.bump_take, 0)}</div></div>
      <div class="mbox"><div class="t">Receita bumps</div><div class="v pos">${money(u.bump_net)}</div></div>
      <div class="mbox"><div class="t">Upsell</div><div class="v">${pct(u.upsell_take, 0)} <small class="dim">${money(u.upsell_net)}</small></div></div></div>
    ${main.map((i) => `<div class="stack-item"><span class="pill gray">Principal</span><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name)}</b><span>${num(i.count)}</span><span></span><b>${money(i.net)}</b></div>`).join('')}
    ${extras.map((i) => `<div class="stack-item ${melhor && i.key === melhor.key ? 'best' : ''}"><span class="pill ${i.type === 'bump' ? 'dupla' : 'gold'}">${TIPO_NOME[i.type] || i.type}</span><div style="min-width:0"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name)}${melhor && i.key === melhor.key ? ' 🏆' : ''}</div><div class="bar"><i style="width:${((i.take || 0) / maxTake) * 100}%"></i></div></div><span>${num(i.count)}</span><b>${pct(i.take, 1)}</b><b class="pos">${money(i.net)}</b></div>`).join('') || '<div class="dim" style="padding-top:8px">Nenhum bump ou upsell vendido no período.</div>'}
    <p class="dim" style="font-size:12px;margin:10px 0 0">Take rate = quantas vendas principais levaram aquele item junto. Receita de cada item pelo valor real dele no pedido (ou pelo preço cadastrado, se a plataforma não mandar).</p>`;
}
function funilMini(u) {
  const passos = [['Cliques', u.link_clicks], ['Vis. de página', u.lpv], ['Checkouts', u.ic], ['Vendas inic.', u.sales + u.pending + (u.refused || 0)], ['Aprovadas', u.sales]];
  const max = Math.max(1, ...passos.map((p) => p[1] || 0));
  return `<div class="funnel">${passos.map(([l, v], i) => `<div class="step"><span class="muted">${l}</span><div class="bar"><i style="width:${Math.max(2, ((v || 0) / max) * 100)}%">${num(v)}</i></div><span class="rate">${i ? pct(passos[i - 1][1] ? v / passos[i - 1][1] : null) : ''}</span></div>`).join('')}</div>
    <div class="dim" style="font-size:12px;margin-top:8px">Connect rate ${pct(u.connect)} · página→checkout ${pct(u.ic_rate)} · checkout→venda ${pct(u.checkout_conv)} · aprovação ${pct(u.approval)}</div>`;
}

function formOferta(el, o, cat, grupo) {
  const novo = !o;
  o = o || { name: '', status: 'active', group_id: null, pixel_id: '', checkout_url: '', page_url: '', notes: '' };
  let items = novo ? [{ type: 'main', name: '', price: 0, product_ext: '' }] : cat.items.filter((i) => Number(i.offer_id) === Number(o.id)).map((i) => ({ ...i }));
  const prodOpts = cat.produtos.map((p) => `<option value="${esc(p.id)}">${esc(p.title || '')} (${p.count} pedidos)</option>`).join('');
  const linhaItem = (it, i) => `<tr data-i="${i}">
    <td style="width:130px"><select class="input" data-f="type">${Object.entries(TIPO_NOME).map(([k, l]) => `<option value="${k}" ${it.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><input class="input" data-f="name" value="${esc(it.name)}" placeholder="Nome do produto"></td>
    <td style="width:110px"><input class="input" data-f="price" type="number" step="0.01" min="0" value="${((Number(it.price) || 0) / 100).toFixed(2)}" title="Preço (R$)"></td>
    <td style="width:230px"><input class="input" data-f="product_ext" list="prodList" value="${esc(it.product_ext || '')}" placeholder="ID do produto na plataforma"></td>
    <td style="width:40px"><button class="btn sm ghost" data-rm="${i}" title="Remover">${icon('trash')}</button></td></tr>`;
  el.innerHTML = `
    ${novo ? '<div class="cf-head" style="margin-bottom:14px"><div><h2>Nova oferta</h2><p>Cadastre o produto principal, os order bumps e o upsell. O ID do produto liga as vendas da plataforma a cada item.</p></div></div>' : ''}
    <div class="grid two"><div class="field"><label>Nome da oferta</label><input class="input" id="fName" value="${esc(o.name)}"></div>
      <div class="grid two" style="gap:10px"><div class="field"><label>Status</label><select class="input" id="fStatus"><option value="active" ${o.status === 'active' ? 'selected' : ''}>Ativa</option><option value="paused" ${o.status === 'paused' ? 'selected' : ''}>Em pausa</option><option value="disabled" ${o.status === 'disabled' ? 'selected' : ''}>Desativada</option></select></div>
      <div class="field"><label>Grupo (dupla)</label><select class="input" id="fGroup"><option value="">Sem grupo</option>${cat.groups.map((g) => `<option value="${g.id}" ${Number(o.group_id) === Number(g.id) ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}<option value="__novo">+ Novo grupo…</option></select></div></div></div>
    <div class="grid three" style="gap:12px"><div class="field"><label>ID do Pixel</label><input class="input" id="fPixel" value="${esc(o.pixel_id || '')}"></div>
      <div class="field"><label>URL da página de vendas</label><input class="input" id="fPage" value="${esc(o.page_url || '')}" placeholder="https://"></div>
      <div class="field"><label>URL(s) do checkout</label><input class="input" id="fCk" value="${esc(o.checkout_url || '')}" placeholder="https://pay... (separe por |)"></div></div>
    <label class="muted" style="font-size:13px;font-weight:500">Itens da oferta</label>
    <table class="items-edit"><tbody id="itRows">${items.map(linhaItem).join('')}</tbody></table>
    <datalist id="prodList">${prodOpts}</datalist>
    <div class="row" style="margin-top:8px"><button class="btn sm" id="addIt">${icon('plus')} Adicionar item</button><span class="dim" style="font-size:12px">Dica: o 1º produto do pedido é o principal; os outros entram como order bump. O upsell é um pedido separado.</span></div>
    <div class="row" style="margin-top:18px"><button class="btn primary" id="salvaOf">${novo ? 'Criar oferta' : 'Salvar alterações'}</button>
      ${!novo && o.group_id ? `<button class="btn" id="separa">${icon('split')} Separar da dupla</button>` : ''}
      ${!novo ? `<button class="btn danger" id="arquiva">${icon('archive')} Arquivar</button>` : ''}</div>`;
  const lerItens = () => $$('#itRows tr', el).map((tr) => ({ type: $('[data-f=type]', tr).value, name: $('[data-f=name]', tr).value, price: Math.round(Number($('[data-f=price]', tr).value || 0) * 100), product_ext: $('[data-f=product_ext]', tr).value.trim() }));
  const redesenha = () => { $('#itRows', el).innerHTML = items.map(linhaItem).join(''); liga(); };
  const liga = () => {
    $$('[data-rm]', el).forEach((b) => b.onclick = () => { items = lerItens(); items.splice(Number(b.dataset.rm), 1); redesenha(); });
    $$('[data-f=product_ext]', el).forEach((inp) => inp.onchange = () => { const pr = cat.produtos.find((p) => p.id === inp.value.trim()); const nm = $('[data-f=name]', inp.closest('tr')); if (pr && !nm.value) nm.value = pr.title || ''; });
  };
  liga();
  $('#addIt', el).onclick = () => { items = lerItens(); items.push({ type: items.length ? 'bump' : 'main', name: '', price: 0, product_ext: '' }); redesenha(); };
  $('#fGroup', el).onchange = (e) => { if (e.target.value === '__novo') { const nm = window.prompt ? null : null; modal('Novo grupo (dupla)', '<div class="field"><label>Nome do grupo</label><input class="input" id="ngName"></div><p class="dim" style="font-size:12px">Ofertas do mesmo grupo são vendidas pelas mesmas campanhas e aparecem somadas num card só.</p>', { onOk: (m) => { const v = $('#ngName', m).value.trim(); if (!v) return false; const opt = document.createElement('option'); opt.value = '__n:' + v; opt.textContent = v + ' (novo)'; opt.selected = true; e.target.insertBefore(opt, e.target.lastElementChild); } }); } };
  $('#salvaOf', el).onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    const g = $('#fGroup', el).value;
    const body = { name: $('#fName', el).value, status: $('#fStatus', el).value, group_id: g && !g.startsWith('__') ? Number(g) : null, new_group: g.startsWith('__n:') ? g.slice(4) : null,
      pixel_id: $('#fPixel', el).value, page_url: $('#fPage', el).value, checkout_url: $('#fCk', el).value, items: lerItens() };
    try {
      const r = await api(novo ? '/api/ofertas' : '/api/ofertas/' + o.id, { method: novo ? 'POST' : 'PUT', body });
      toast(novo ? 'Oferta criada!' : 'Oferta salva!', 'ok');
      catCache = null;
      if (novo) location.hash = '#/oferta?u=' + (body.group_id ? 'g' + body.group_id : 'o' + r.id); else route();
    } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  };
  $('#separa', el)?.addEventListener('click', async () => { await api(`/api/ofertas/${o.id}/separar`, { method: 'POST', body: {} }); toast('Oferta separada da dupla', 'ok'); location.hash = '#/oferta?u=o' + o.id; });
  $('#arquiva', el)?.addEventListener('click', () => modal('Arquivar oferta', `<p>Arquivar <b>${esc(o.name)}</b>? Ela sai das listas e as vendas dela passam para “sem oferta”. Dá para desfazer depois.</p>`, { okText: 'Arquivar', onOk: async () => { await api(`/api/ofertas/${o.id}/arquivar`, { method: 'POST', body: { arquivar: true } }); toast('Oferta arquivada', 'ok'); location.hash = '#/ofertas'; } }));
}

/* ======================= GESTAO DE TRAFEGO: CAMPANHAS POR OFERTA ======================= */
async function pageTrafego(c) {
  const p = hashParams();
  const unit = p.get('u') || store.get('tr_unit', '');
  const aba = p.get('aba') || store.get('tr_aba', 'resumo');
  const d = await api('/api/trafego?' + qsP({ unit }));
  if (!d.unit) { c.innerHTML = `<div class="card empty">${icon('box')}<h4>Nenhuma oferta cadastrada</h4><p><a href="#/oferta?novo=1">Cadastre uma oferta</a> e vincule as campanhas.</p></div>`; return; }
  const u = d.unit;
  store.set('tr_unit', u.key);
  const chips = d.chips.filter((x) => x.mov || x.key === u.key).sort((a, b) => b.profit - a.profit);
  c.innerHTML = `
  <div class="card"><div class="cf-head"><div class="row" style="gap:10px"><span class="ic" style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--blue) 15%,transparent);color:var(--blue)">${icon('trend')}</span><h2 style="font-size:20px">Campanhas</h2></div>
    <div class="row"><a class="btn sm primary" href="#/oferta?u=${u.key}">${icon('rule')} Gestão de oferta</a><a class="btn sm" href="#/criativos" id="trCri">${icon('image')} Gestão de criativos</a></div></div>
    <div class="cf-bar"><span class="dim" style="font-size:12px;letter-spacing:1px">OFERTA</span> <span class="livedot red"></span> <b>${esc(u.name)}</b> ${u.dupla ? '<span class="pill dupla">Dupla</span>' : ''}</div></div>
  <div class="card section"><h3>Ofertas em movimento <span class="sub">${chips.length} ofertas</span></h3>
    <div class="chipgrid">${chips.map((x) => `<div class="chip ${x.key === u.key ? 'on' : ''}" data-u="${x.key}"><div class="cn">${x.dupla ? '<span class="pill gray">dupla</span>' : ''}<span>${esc(x.name)}</span></div><div class="cv"><span class="${sinal(x.profit)}">${money(x.profit)}</span><small>ROAS <b style="color:var(--text)">${x.roas == null ? '—' : ratio(x.roas) + 'x'}</b></small></div></div>`).join('')}</div></div>
  <div class="card section" style="padding:6px 14px"><div class="tabs" style="margin:0;border:0">${[['resumo', 'Resumo'], ['meta', 'Meta'], ['vincular', 'Vincular campanhas'], ['relatorio', 'Relatório']].map(([k, l]) => `<button data-aba="${k}" class="${aba === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  <div class="section" id="trBody"></div>`;
  $$('[data-u]', c).forEach((el) => el.onclick = () => { location.hash = '#/trafego?u=' + el.dataset.u; });
  $$('[data-aba]', c).forEach((b) => b.onclick = () => { store.set('tr_aba', b.dataset.aba); location.hash = `#/trafego?u=${u.key}&aba=${b.dataset.aba}`; });
  $('#trCri', c).onclick = (e) => { e.preventDefault(); store.set('unit_criat', u.key); location.hash = '#/criativos'; };
  const body = $('#trBody', c);
  if (aba === 'meta') return trMeta(body, d);
  if (aba === 'vincular') return trVincular(body, d);
  if (aba === 'relatorio') return trRelatorio(body, d);
  return trResumo(body, d);
}

function trResumo(el, d) {
  const u = d.unit;
  const [from, to] = computeRange();
  const alerta = u.link_clicks >= 60 && (u.connect == null || u.connect < 0.4)
    ? `<div class="alert red" style="margin-bottom:14px"><b>Connect rate baixo: a página pode estar com o script errado.</b><br>O Meta mostra ${num(u.lpv)} visualizações de página de ${num(u.link_clicks)} cliques no link (connect rate ${pct(u.connect)}). As causas mais comuns são a página lenta, o redirecionamento ou o pixel/UTM de outra oferta. Confira em <a href="#/trackeamento">Trackeamento</a>.</div>` : '';
  const iniciadas = u.sales + u.pending + (u.refused || 0);
  const passos = [['Cliques', u.link_clicks], ['Vis. Página', u.lpv], ['ICs', u.ic], ['Vendas Inic.', iniciadas], ['Vendas Apr.', u.sales]];
  const max = Math.max(1, ...passos.map((x) => x[1] || 0));
  const met = d.methods || {};
  const totMet = Object.values(met).reduce((t, m) => t + m.approved, 0);
  const fontes = Object.entries(d.fontes).filter(([, v]) => v);
  const totF = fontes.reduce((t, [, v]) => t + v, 0);
  const totP = d.posicionamentos.reduce((t, x) => t + x.count, 0);
  el.innerHTML = `${alerta}
  <div class="grid" style="grid-template-columns:1.5fr 1fr;gap:14px">
    <div class="card"><h3>Funil de conversão (Meta Ads)</h3>
      <div class="cfunnel">${passos.map(([, v], i) => `<div class="fs"><div class="fb" style="height:${Math.max(6, ((v || 0) / max) * 100)}%">${i === 0 ? '100%' : pct(passos[0][1] ? v / passos[0][1] : null)}</div></div>`).join('')}</div>
      <div class="flab" style="margin-top:8px">${passos.map(([l, v]) => `<div>${l}<b>${num(v)}</b></div>`).join('')}</div>
      <div class="dim" style="font-size:12px;margin-top:10px">Connect rate ${pct(u.connect)} · página → checkout ${pct(u.ic_rate)} · checkout → venda ${pct(u.checkout_conv)} · CTR ${pct(u.ctr, 2)} · CPC ${money(u.cpc)}</div></div>
    <div class="mcards">
      <div class="mc"><div class="t">Faturamento líquido</div><div class="v c-sky">${money(u.net)}</div></div>
      <div class="mc"><div class="t">Vendas pendentes</div><div class="v warn">${money(u.pending_amount)}</div></div>
      <div class="mc"><div class="t">Gastos com anúncios</div><div class="v c-orange">${money(u.spend)}</div></div>
      <div class="mc"><div class="t">ARPU</div><div class="v">${money(u.arpu)}</div></div>
      <div class="mc"><div class="t pos">Lucro</div><div class="v ${sinal(u.profit)}">${money(u.profit)}</div></div>
      <div class="mc"><div class="t">Vendas reembolsadas</div><div class="v">${money(u.refunded_amount)}</div></div>
      <div class="mc"><div class="t pos">ROAS</div><div class="v">${u.roas == null ? '—' : ratio(u.roas)}</div></div>
      <div class="mc"><div class="t pos">Margem</div><div class="v ${sinal(u.margin)}">${pct(u.margin)}</div></div>
      <div class="mc"><div class="t">CPA</div><div class="v">${money(u.cpa)}</div></div>
      <div class="mc"><div class="t">Receita de bumps</div><div class="v pos">${money(u.bump_net)}</div></div>
    </div>
  </div>
  <div class="grid section" style="grid-template-columns:1fr 1.6fr;gap:14px">
    <div class="card"><h3>Vendas por produto</h3>
      ${(u.items || []).map((i) => `<div class="prow ${i.type !== 'main' ? 'sub' : ''}"><span class="pn" title="${esc(i.name)}">${esc(i.name)}</span><span class="pc">${num(i.count)}</span>${ring(i.take)}<span class="pc">${pct(i.take)}</span></div>`).join('') || '<div class="dim">Sem vendas.</div>'}
      <p class="dim" style="font-size:12px;margin:12px 0 0">% do principal: participação nas vendas principais. % do bump: quantos pedidos levaram o bump junto.</p></div>
    <div class="card"><h3>${from === to ? 'Vendas × investimento por horário' : 'Vendas × investimento por dia'}</h3><div class="chart" id="vxi" style="height:250px"></div>
      <div class="legend" style="justify-content:center;margin-top:6px"><span><i style="background:var(--green)"></i>Faturamento</span><span><i style="background:var(--orange)"></i>Investido</span></div></div>
  </div>
  <div class="grid three section">
    <div class="card"><h3>Pagamentos e aprovação</h3>
      ${Object.entries(met).map(([k, m]) => `<div class="prow" style="grid-template-columns:1fr 70px 26px 50px"><span class="pn">${METHOD_INFO[k]?.name || k}</span><span class="pc">${m.approved} de ${m.total}</span>${ring(m.rate)}<span class="pc">${pct(m.rate, 0)}</span></div>`).join('') || '<div class="dim">Sem pedidos.</div>'}
      ${totMet ? `<div class="alert" style="margin-top:12px;background:rgba(34,197,94,.08);border-color:rgba(34,197,94,.3);color:#86efac">Aprovação geral: ${pct(u.approval)} · ${u.sales} aprovações em ${u.sales + u.pending + (u.refused || 0)} tentativas</div>` : ''}</div>
    <div class="card"><h3>Vendas por fonte</h3>${fontes.map(([n, v]) => `<div class="prow"><span class="pn">${n}</span><span class="pc">${v}</span>${ring(v / totF)}<span class="pc">${pct(v / totF)}</span></div>`).join('') || '<div class="dim">Sem vendas.</div>'}</div>
    <div class="card"><h3>Vendas por posicionamento</h3>${d.posicionamentos.slice(0, 8).map((x) => `<div class="prow"><span class="pn">${esc(x.name)}</span><span class="pc">${x.count}</span>${ring(x.count / totP)}<span class="pc">${pct(x.count / totP)}</span></div>`).join('') || '<div class="dim">Sem utm_term nas vendas.</div>'}</div>
  </div>
  <div class="card section"><h3>${icon('wallet')} Pagamentos em aberto <span class="sub">${d.pendentes.length} em aberto · ${money(d.pendentes.reduce((t, x) => t + x.amount, 0))}</span></h3>
    ${d.pendentes.length ? `<div class="grid two">${d.pendentes.map((x) => `<div class="sale pending"><div class="si"><b>${esc(x.nome || 'Cliente')}</b><small>${localTime(x.created_at)} · ${esc(x.produto || '')} · ${METHOD_INFO[x.method]?.name || x.method}</small>
      <div class="row" style="margin-top:6px;gap:6px">${fone(x.telefone) ? `<a class="btn sm green" target="_blank" rel="noopener" href="https://wa.me/${fone(x.telefone)}">${icon('whats')} WhatsApp</a>` : ''}${x.email ? `<button class="btn sm" data-copy="${esc(x.email)}">${icon('copy')} Copiar e-mail</button>` : ''}</div></div><div class="sv warn">${money(x.amount)}</div></div>`).join('')}</div>` : '<div class="dim">Nenhum pagamento em aberto. 🎉</div>'}</div>`;
  // vendas x investimento
  const g = $('#vxi', el);
  const dados = from === to && d.horas ? d.horas.map((h) => ({ l: String(h.hour).padStart(2, '0') + 'h', a: h.net, b: h.spend || 0 }))
    : d.relatorio.slice().reverse().map((r) => ({ l: brDate(r.date).slice(0, 5), a: r.net + r.spend, b: r.spend }));
  barrasDuplas(g, dados);
}
// barras para cima (faturamento) e para baixo (investido)
function barrasDuplas(el, data) {
  const draw = () => {
    const W = el.clientWidth || 600, H = el.clientHeight || 240, pad = { l: 56, r: 8, t: 10, b: 24 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const maxA = niceMax(Math.max(1, ...data.map((x) => x.a))), maxB = niceMax(Math.max(1, ...data.map((x) => x.b)));
    const tot = maxA + maxB, y0 = pad.t + ih * (maxA / tot);
    const bw = iw / data.length;
    let g = `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y0}" y2="${y0}" stroke="var(--line2)"/>`;
    g += `<text x="${pad.l - 6}" y="${pad.t + 8}" text-anchor="end">${moneyShort(maxA)}</text><text x="${pad.l - 6}" y="${y0 + 4}" text-anchor="end">0</text><text x="${pad.l - 6}" y="${H - pad.b}" text-anchor="end">${moneyShort(maxB)}</text>`;
    data.forEach((x, i) => {
      const ha = (x.a / tot) * ih, hb = (x.b / tot) * ih, xx = pad.l + i * bw + bw * 0.18, w = bw * 0.64;
      if (x.a) g += `<rect x="${xx}" y="${y0 - ha}" width="${w}" height="${ha}" rx="2" fill="#22c55e"/>`;
      if (x.b) g += `<rect x="${xx}" y="${y0 + 1}" width="${w}" height="${hb}" rx="2" fill="#f59e0b"/>`;
      g += `<rect data-i="${i}" x="${pad.l + i * bw}" y="${pad.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
      if (data.length <= 14 || i % 2 === 0) g += `<text x="${pad.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(x.l)}</text>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`;
    $$('rect[data-i]', el).forEach((r) => { const x = data[r.dataset.i]; r.onmousemove = (e) => showTip(e, `<b>${esc(x.l)}</b><div><span>Faturamento</span><span>${money(x.a)}</span></div><div><span>Investido</span><span>${money(x.b)}</span></div>`); r.onmouseleave = hideTip; });
  };
  draw(); state.charts.push(draw);
}

function trMeta(el, d) {
  const rows = d.campanhas;
  el.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th class="l nosort"></th><th class="l nosort">Campanha</th><th class="nosort">Orçamento</th><th class="nosort">Gastos</th><th class="nosort">Vendas</th><th class="nosort">Pend.</th><th class="nosort">CPA</th><th class="nosort">Faturamento</th><th class="nosort">Lucro</th><th class="nosort">ROAS</th><th class="nosort" title="Assistiu 3 segundos ÷ impressões: quanto o gancho segura">Hook</th><th class="nosort" title="Assistiu 75% ÷ assistiu 3 segundos: quem passou do gancho e ficou no corpo">Retenção</th><th class="nosort">CTR</th><th class="nosort">CPC</th><th class="nosort">Connect</th><th class="nosort">IC</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td class="l"><label class="switch"><input type="checkbox" data-toggle="${esc(r.id)}" ${r.status === 'ACTIVE' ? 'checked' : ''}><span></span></label></td>
      <td class="l"><div class="name-cell"><div class="nm"><b>${esc(r.name)}</b><small>${esc(r.effective_status || '')}</small></div></div></td>
      <td>${r.daily_budget ? `<span class="budget" data-budget="${esc(r.id)}" data-value="${r.daily_budget}" data-moeda="${esc(r.currency)}" data-name="${esc(r.name)}">${moneyConta(r.daily_budget, r.currency, r.fx)}<span class="dim">/dia</span>${icon('pen', 'class="budget-pen"')}</span>` : '<span class="dim">ABO</span>'}</td>
      <td>${money(r.spend)}</td><td>${num(r.sales)}</td><td>${num(r.pending)}</td><td>${money(r.cpa)}</td><td>${money(r.net)}</td><td class="${sinal(r.profit)}">${money(r.profit)}</td><td class="${r.roas == null ? '' : r.roas >= 1 ? 'pos' : 'neg'}">${ratio(r.roas)}</td><td>${pct(r.ctr, 2)}</td><td>${money(r.cpc)}</td><td>${pct(r.connect, 0)}</td><td>${num(r.ic)}</td></tr>`).join('')}
    </tbody></table></div><p class="dim" style="font-size:12px">Vendas atribuídas pela UTM do anúncio. O gasto vem das campanhas/contas vinculadas a esta oferta. Para mais níveis (conjuntos e anúncios) use o <a href="#/campanhas">Gerenciador</a>.</p>`
    : `<div class="card empty">${icon('ads')}<h4>Sem campanhas com dados</h4><p>Vincule campanhas ou contas na aba “Vincular campanhas” e sincronize o Meta.</p></div>`;
  $$('input[data-toggle]', el).forEach((t) => t.onchange = async () => {
    const status = t.checked ? 'ACTIVE' : 'PAUSED'; t.disabled = true;
    try { await api(`/api/meta/entity/${t.dataset.toggle}/status`, { body: { status } }); toast(status === 'ACTIVE' ? 'Campanha ativada no Meta' : 'Campanha pausada no Meta', 'ok'); } catch (e) { t.checked = !t.checked; toast(e.message, 'err'); }
    t.disabled = false;
  });
  $$('[data-budget]', el).forEach((b) => b.onclick = () => {
    const cur = Number(b.dataset.value) / 100;
    modal('Alterar orçamento diário', `<p class="muted" style="margin-top:0">${esc(b.dataset.name)}</p><div class="field"><label>Novo orçamento diário (${esc(b.dataset.moeda)})</label><input class="input" id="nb" type="number" min="1" step="0.01" value="${cur.toFixed(2)}"></div><div class="row">${[-20, -10, 10, 20, 50].map((p) => `<button class="btn sm" data-bump="${p}">${p > 0 ? '+' : ''}${p}%</button>`).join('')}</div>`, {
      onOk: async (m) => { await api(`/api/meta/entity/${b.dataset.budget}/budget`, { body: { daily_budget: Math.round(Number($('#nb', m).value) * 100) } }); toast('Orçamento atualizado!', 'ok'); route(); },
    });
    $$('[data-bump]').forEach((x) => x.onclick = () => { $('#nb').value = (cur * (1 + Number(x.dataset.bump) / 100)).toFixed(2); });
  });
}

async function trVincular(el, d) {
  const cat = await catalogo(true);
  const sel = new Map(d.links.map((l) => [l.level + ':' + l.entity_id, l]));
  const contas = cat.contas;
  const camps = cat.campanhas;
  let q = '', soAtivas = store.get('vinc_ativas', true);
  const desenha = () => {
    const ql = q.toLowerCase();
    const peso = (a) => (sel.has('account:' + a.id) || camps.some((cp) => cp.account_id === a.id && sel.has('campaign:' + cp.id)) ? 0 : a.enabled ? 1 : 2);
    const lista = contas.filter((a) => !ql || a.name.toLowerCase().includes(ql) || camps.some((cp) => cp.account_id === a.id && cp.name.toLowerCase().includes(ql))).sort((a, b) => peso(a) - peso(b) || a.name.localeCompare(b.name));
    $('#vList', el).innerHTML = lista.map((a) => {
      const cs = camps.filter((cp) => cp.account_id === a.id && (!soAtivas || cp.effective_status === 'ACTIVE' || sel.has('campaign:' + cp.id)) && (!ql || a.name.toLowerCase().includes(ql) || cp.name.toLowerCase().includes(ql)));
      const temSel = sel.has('account:' + a.id) || cs.some((cp) => sel.has('campaign:' + cp.id));
      return `<div class="vinc-acc"><div class="h"><input type="checkbox" class="check" data-acc="${esc(a.id)}" ${sel.has('account:' + a.id) ? 'checked' : ''} title="Conta inteira"><b>${esc(a.name)}</b><span class="dim" style="font-size:12px">${esc(a.id)} · ${a.enabled ? 'sincronizando' : '<span class="warn">não sincronizada</span>'}</span>${temSel ? '<span class="pill on" style="margin-left:auto">vinculada</span>' : ''}</div>
        ${cs.length ? `<details class="camps-box" ${temSel || ql ? "open" : ""}><summary class="dim" style="font-size:12px;cursor:pointer;padding:4px 0 0 30px">${cs.length} campanha(s)</summary><div class="camps">${cs.map((cp) => `<label><input type="checkbox" class="check" data-camp="${esc(cp.id)}" data-acc-of="${esc(a.id)}" data-nm="${esc(cp.name)}" ${sel.has('campaign:' + cp.id) ? 'checked' : ''}> ${esc(cp.name)} <span class="dim" style="font-size:11px">${cp.effective_status === 'ACTIVE' ? '● ativa' : cp.effective_status || ''}</span></label>`).join('')}</div></details>` : ''}</div>`;
    }).join('') || '<div class="dim">Nenhuma conta encontrada.</div>';
    $$('[data-acc]', el).forEach((ch) => ch.onchange = () => { const a = contas.find((x) => x.id === ch.dataset.acc); if (ch.checked) sel.set('account:' + a.id, { level: 'account', entity_id: a.id, entity_name: a.name, account_id: a.id }); else sel.delete('account:' + a.id); conta(); });
    $$('[data-camp]', el).forEach((ch) => ch.onchange = () => { if (ch.checked) sel.set('campaign:' + ch.dataset.camp, { level: 'campaign', entity_id: ch.dataset.camp, entity_name: ch.dataset.nm, account_id: ch.dataset.accOf }); else sel.delete('campaign:' + ch.dataset.camp); conta(); });
  };
  const conta = () => { $('#vCount', el).textContent = `${sel.size} vínculo(s)`; };
  el.innerHTML = `<div class="card"><h3>Vincular campanhas à oferta “${esc(d.unit.name)}”</h3>
    <p class="muted" style="margin-top:-6px">Marque a conta inteira (todo o gasto da conta vai para esta oferta) ou só as campanhas desta oferta. Campanha vinculada tem prioridade sobre conta inteira.</p>
    <div class="row" style="margin-bottom:12px"><input class="input" id="vq" placeholder="Buscar conta ou campanha..." style="max-width:320px"><label class="row" style="gap:6px;font-size:13px"><input type="checkbox" class="check" id="vAt" ${soAtivas ? 'checked' : ''}> Só campanhas ativas</label><div class="grow"></div><span class="dim" id="vCount"></span><button class="btn primary" id="vSave">Salvar vínculos</button></div>
    <div id="vList"></div>
    <p class="dim" style="font-size:12px">Só aparecem as campanhas das contas que estão sincronizando (Integrações → Meta Ads). Contas novas: ative lá e clique em sincronizar.</p></div>`;
  $('#vq', el).oninput = debounce((e) => { q = e.target.value; desenha(); }, 200);
  $('#vAt', el).onchange = (e) => { soAtivas = e.target.checked; store.set('vinc_ativas', soAtivas); desenha(); };
  $('#vSave', el).onclick = async () => {
    try { await api(`/api/unidades/${d.unit.key}/vinculos`, { method: 'PUT', body: { links: [...sel.values()] } }); toast('Vínculos salvos!', 'ok'); catCache = null; } catch (e) { toast(e.message, 'err'); }
  };
  desenha(); conta();
}

function trRelatorio(el, d) {
  const r = d.relatorio;
  const tot = r.reduce((t, x) => { for (const k of ['spend', 'net', 'sales', 'pending', 'bumps', 'link_clicks', 'lpv', 'ic', 'profit']) t[k] = (t[k] || 0) + x[k]; return t; }, {});
  el.innerHTML = `<div class="table-wrap"><table><thead><tr><th class="l nosort">Dia</th><th class="nosort">Gasto</th><th class="nosort">Faturamento</th><th class="nosort">Lucro</th><th class="nosort">ROAS</th><th class="nosort">Vendas</th><th class="nosort">CPA</th><th class="nosort">Pendentes</th><th class="nosort">Bumps</th><th class="nosort">Cliques</th><th class="nosort">Vis. pág.</th><th class="nosort">IC</th></tr></thead><tbody>
    ${r.map((x) => `<tr><td class="l">${brDate(x.date)}</td><td>${money(x.spend)}</td><td>${money(x.net)}</td><td class="${sinal(x.profit)}">${money(x.profit)}</td><td>${ratio(x.roas)}</td><td>${num(x.sales)}</td><td>${money(x.cpa)}</td><td>${num(x.pending)}</td><td>${num(x.bumps)}</td><td>${num(x.link_clicks)}</td><td>${num(x.lpv)}</td><td>${num(x.ic)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td class="l">Total</td><td>${money(tot.spend)}</td><td>${money(tot.net)}</td><td class="${sinal(tot.profit)}">${money(tot.profit)}</td><td>${ratio(tot.spend ? tot.net / tot.spend : null)}</td><td>${num(tot.sales)}</td><td>${money(tot.sales ? tot.spend / tot.sales : null)}</td><td>${num(tot.pending)}</td><td>${num(tot.bumps)}</td><td>${num(tot.link_clicks)}</td><td>${num(tot.lpv)}</td><td>${num(tot.ic)}</td></tr></tfoot></table></div>
    <p class="dim" style="font-size:12px">Faturamento do dia já desconta imposto e custo de produto. Escolha um período maior no topo para ver mais dias.</p>`;
}

/* ======================= AO VIVO ======================= */
let vivoUltimo = null;
async function pageAoVivo(c) {
  clearInterval(state.timer);
  const unit = store.get('unit_vivo', 'all');
  const som = store.get('som', true);
  const d = await api('/api/aovivo?' + new URLSearchParams({ unit }));
  const k = d.cards;
  c.innerHTML = `
  <div class="cf-head"><div class="row" style="gap:12px"><span style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--blue) 15%,transparent);color:var(--blue)">${icon('live')}</span><div><h2>Feed de Vendas <span class="livedot red"></span> <span style="color:var(--blue);font-size:14px">AO VIVO</span></h2><p>Acompanhe cada venda em tempo real.</p></div></div>
    <div class="row"><label class="row" style="gap:6px" title="Som a cada venda aprovada">${icon('sound', 'width="18"')}<label class="switch"><input type="checkbox" id="som" ${som ? 'checked' : ''}><span></span></label></label><span class="pill gray">${num(k.eventos)} eventos</span></div></div>
  <div class="row section"><select class="input" id="vUnit" style="max-width:320px">${unidadeOpts(d.unidades, unit)}</select></div>
  <div class="grid kpis section">
    ${kpi('Vendas aprovadas', `<span class="pos">${num(k.aprovadas)}</span>`, { ico: 'bolt', color: 'var(--green)' })}
    ${kpi('Vendas pendentes', `<span class="warn">${num(k.pendentes)}</span>`, { ico: 'clock', color: 'var(--yellow)' })}
    ${kpi('Receita aprovada', `<span class="pos">${money(k.receita_aprovada)}</span>`, { ico: 'money', color: 'var(--green)' })}
    ${kpi('Receita pendente', money(k.receita_pendente), { ico: 'money', color: 'var(--muted)' })}
  </div>
  <div class="card section"><h3>${icon('dash')} Ritmo de vendas hoje <span class="sub">Total: ${num(d.horas.reduce((a, b) => a + b, 0))} pedidos hoje</span></h3><div class="chart" id="ritmo" style="height:240px"></div></div>
  <div class="card section"><h3>${icon('bolt')} Últimas vendas ${k.aprovadas >= 100 ? '<span class="pill gold">🔥 On fire</span>' : ''}</h3><div class="feed">${d.feed.map((v) => `<div class="sale ${v.status} ${vivoUltimo && v.created_at > vivoUltimo ? 'novo' : ''}"><div class="sic">${STATUS_IC[v.status] || '•'}</div><div class="si"><b>${v.status === 'approved' ? 'Nova venda' : STATUS[v.status] || v.status} <span class="pill gray">${esc(v.platform)}</span></b><small>${esc(v.produto)}${v.bumps.length ? ' + ' + v.bumps.map(esc).join(' + ') : ''} · ${esc(v.oferta || 'sem oferta')} · ${horaDe(v.created_at)}${v.campanha ? ' · ' + esc(v.campanha) : ''}</small></div><div class="sv ${v.status === 'approved' ? 'pos' : v.status === 'pending' ? 'warn' : ''}">${v.status === 'approved' ? '+' : ''}${money(v.status === 'approved' ? v.net : v.amount)}<div class="dim" style="font-size:11px;font-weight:400;text-align:right">${METHOD_INFO[v.method]?.name || v.method}</div></div></div>`).join('') || '<div class="empty">Nenhuma venda hoje ainda.</div>'}</div></div>`;
  barChart($('#ritmo', c), d.horas.map((n, h) => ({ n, h })), { value: (x) => x.n, label: (x) => String(x.h).padStart(2, '0') + 'h', color: 'var(--sky)', tipHtml: (x) => `<b>${String(x.h).padStart(2, '0')}:00</b><div><span>Pedidos</span><span>${x.n}</span></div>` });
  const rr = $$('#ritmo rect[data-i]', c).filter((r) => r.getAttribute('fill') !== 'transparent');
  if (rr[d.hora_atual]) rr[d.hora_atual].setAttribute('fill', 'var(--blue)');
  const novaAprov = d.feed.find((v) => v.status === 'approved');
  if (vivoUltimo && novaAprov && novaAprov.created_at > vivoUltimo && som) plim();
  vivoUltimo = d.feed[0]?.created_at || vivoUltimo;
  $('#vUnit', c).onchange = (e) => { store.set('unit_vivo', e.target.value); route(); };
  $('#som', c).onchange = (e) => { store.set('som', e.target.checked); if (e.target.checked) plim(); };
  state.timer = setInterval(() => { if (currentPage() === 'aovivo' && !document.hidden) pageAoVivo(c).catch(() => {}); }, 15000);
}
function plim() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [880, 1320].forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.12); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.35); o.start(ctx.currentTime + i * 0.12); o.stop(ctx.currentTime + i * 0.12 + 0.4); });
  } catch { /* sem audio */ }
}

/* ======================= FUNIL ======================= */
async function pageFunil(c) {
  const d = await api('/api/funil?' + qsP());
  const g = d.geral;
  const passos = [['Impressões', g.impressions], ['Cliques no link', g.link_clicks], ['Vis. de página', g.lpv], ['Checkouts iniciados', g.ic], ['Vendas iniciadas', g.iniciadas], ['Vendas aprovadas', g.sales]];
  c.innerHTML = `
  <div class="cf-head"><div><h2>Funil</h2><p>Do clique à venda, geral e por oferta, com a saída de cada order bump e upsell.</p></div></div>
  <div class="grid section" style="grid-template-columns:1.4fr 1fr;gap:14px">
    <div class="card"><h3>Funil geral</h3><div class="funnel">${passos.map(([l, v], i) => { const w = passos[0][1] ? Math.max(2, (Math.log10((v || 0) + 1) / Math.log10(passos[0][1] + 1)) * 100) : 0; return `<div class="step"><span class="muted">${l}</span><div class="bar"><i style="width:${w}%">${num(v)}</i></div><span class="rate">${i ? pct(passos[i - 1][1] ? v / passos[i - 1][1] : null) : ''}</span></div>`; }).join('')}</div></div>
    <div class="mcards">
      <div class="mc"><div class="t">Connect rate</div><div class="v">${pct(g.link_clicks ? g.lpv / g.link_clicks : null)}</div></div>
      <div class="mc"><div class="t">Página → checkout</div><div class="v">${pct(g.lpv ? g.ic / g.lpv : null)}</div></div>
      <div class="mc"><div class="t">Checkout → venda</div><div class="v">${pct(g.ic ? g.sales / g.ic : null)}</div></div>
      <div class="mc"><div class="t">Aprovação</div><div class="v">${pct(g.iniciadas ? g.sales / g.iniciadas : null)}</div></div>
      <div class="mc"><div class="t">Pedidos com bump</div><div class="v pos">${pct(g.sales ? g.bump_orders / g.sales : null)}</div></div>
      <div class="mc"><div class="t">Upsell</div><div class="v">${pct(g.sales ? g.upsell_count / g.sales : null)}</div></div>
    </div>
  </div>
  <div class="table-wrap section" style="max-height:none"><table><thead><tr><th class="l nosort">Oferta</th><th class="nosort">Cliques</th><th class="nosort">Vis. pág.</th><th class="nosort">Connect</th><th class="nosort">IC</th><th class="nosort">Pág→IC</th><th class="nosort">Iniciadas</th><th class="nosort">Aprovadas</th><th class="nosort">IC→Venda</th><th class="nosort">Aprovação</th><th class="nosort">Bump</th><th class="nosort">Upsell</th><th class="l nosort">Melhor bump</th></tr></thead><tbody>
    ${d.ofertas.map((o, i) => { const mb = o.itens.find((x) => x.type === 'bump'); return `<tr style="cursor:pointer" data-exp="${i}"><td class="l"><b>${esc(o.name)}</b> ${o.dupla ? '<span class="pill dupla">Dupla</span>' : ''}</td><td>${num(o.link_clicks)}</td><td>${num(o.lpv)}</td><td class="${o.connect != null && o.connect < 0.5 ? 'neg' : ''}">${pct(o.connect, 0)}</td><td>${num(o.ic)}</td><td>${pct(o.ic_rate, 0)}</td><td>${num(o.iniciadas)}</td><td>${num(o.sales)}</td><td>${pct(o.checkout_conv, 0)}</td><td>${pct(o.approval, 0)}</td><td class="pos">${pct(o.bump_take, 0)}</td><td>${pct(o.upsell_take, 0)}</td><td class="l">${mb ? `${esc(mb.name)} <span class="dim">(${pct(mb.take, 0)})</span>` : '—'}</td></tr>
      <tr data-det="${i}" hidden><td colspan="13" class="l" style="background:var(--bg2)">${o.itens.length ? o.itens.map((x) => `<div class="stack-item"><span class="pill ${x.type === 'bump' ? 'dupla' : 'gold'}">${TIPO_NOME[x.type]}</span><span>${esc(x.name)}</span><span>${num(x.count)}</span><b>${pct(x.take, 1)}</b><b class="pos">${money(x.net)}</b></div>`).join('') : '<span class="dim">Sem bumps/upsell vendidos.</span>'}</td></tr>`; }).join('')}
  </tbody></table></div><p class="dim" style="font-size:12px">Clique numa oferta para ver a saída de cada bump e upsell.</p>`;
  $$('[data-exp]', c).forEach((tr) => tr.onclick = () => { const det = $(`[data-det="${tr.dataset.exp}"]`, c); det.hidden = !det.hidden; });
}

/* ======================= SAUDE DA OFERTA ======================= */
const corNota = (n) => (n >= 75 ? 'var(--green)' : n >= 50 ? 'var(--orange)' : 'var(--blue)');
const veredito = (n) => (n >= 75 ? 'Saudável' : n >= 50 ? 'Precisa de atenção' : 'Crítica');
const GRUPOS_S = [['Cadastro', 'edit'], ['Rastreio', 'scan'], ['Funil', 'funnel'], ['Venda', 'money'], ['Resultado', 'trend']];
const porGrupo = (checks) => GRUPOS_S.map(([g, ic]) => {
  const l = checks.filter((c) => c.grupo === g);
  const pts = l.reduce((t, c) => t + (c.status === 'ok' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  return { g, ic, l, nota: l.length ? Math.round((pts / l.length) * 100) : null, bad: l.filter((c) => c.status === 'bad').length, warn: l.filter((c) => c.status === 'warn').length };
});
const prioridades = (checks) => [...checks.filter((c) => c.status === 'bad'), ...checks.filter((c) => c.status === 'warn')];
const notaBig = (n, size = 54, parada = false) => `<div class="nota" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 3.2)}px;border-color:${parada ? 'var(--line2)' : corNota(n)};color:${parada ? 'var(--muted)' : corNota(n)}">${parada ? '—' : n}</div>`;
const STATUS_META = { ACTIVE: 'Ativa', PAUSED: 'Pausada', CAMPAIGN_PAUSED: 'Pausada', ADSET_PAUSED: 'Conjunto pausado', DELETED: 'Excluída', ARCHIVED: 'Arquivada', IN_PROCESS: 'Em análise', WITH_ISSUES: 'Com problema', DISAPPROVED: 'Reprovada' };

async function pageSaude(c) {
  const key = hashParams().get('u');
  if (key) return pageSaudeOferta(c, key);
  const d = await api('/api/saude?' + qsP());
  const rodando = d.ofertas.filter((o) => !o.parada);
  const media = rodando.length ? Math.round(rodando.reduce((t, o) => t + o.nota, 0) / rodando.length) : null;
  const cont = { bad: rodando.filter((o) => o.nota < 50).length, warn: rodando.filter((o) => o.nota >= 50 && o.nota < 75).length, ok: rodando.filter((o) => o.nota >= 75).length };
  c.innerHTML = `<div class="cf-head"><div><h2>Saúde da Oferta</h2><p>Nota de 0 a 100 por oferta, em 5 frentes: cadastro, rastreio, funil, venda e resultado. Clique numa oferta para ver o diagnóstico completo.</p></div></div>
  <div class="statgrid section" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
    <div class="statbox"><div class="t">NOTA MÉDIA</div><div class="big"><div><b style="color:${media == null ? 'inherit' : corNota(media)}">${media ?? '—'}</b><span>de 100${d.ofertas.length > rodando.length ? ` · ${d.ofertas.length - rodando.length} parada(s) fora da média` : ''}</span></div></div></div>
    <div class="statbox n"><div class="t"><span class="livedot red"></span> CRÍTICAS</div><div class="big"><div><b>${cont.bad}</b><span>nota abaixo de 50</span></div></div></div>
    <div class="statbox"><div class="t" style="color:var(--orange)">● ATENÇÃO</div><div class="big"><div><b>${cont.warn}</b><span>nota 50 a 74</span></div></div></div>
    <div class="statbox p"><div class="t"><span class="livedot"></span> SAUDÁVEIS</div><div class="big"><div><b>${cont.ok}</b><span>nota 75+</span></div></div></div>
  </div>
  <div class="saude-grid section">${d.ofertas.map((o) => {
    const gs = porGrupo(o.checks), top = prioridades(o.checks)[0];
    return `<a class="card scard" href="#/saude?u=${esc(o.key)}">
      <div class="row" style="flex-wrap:nowrap;gap:12px">${notaBig(o.nota, 54, o.parada)}<div style="min-width:0;flex:1"><b class="ell">${esc(o.name)}</b>
        <div class="row" style="gap:6px;margin-top:4px">${statusPill(o.status)}${o.dupla ? '<span class="pill dupla">Dupla</span>' : ''}<span class="dim" style="font-size:12px">${o.parada ? 'Sem movimento no período' : veredito(o.nota)}</span></div></div></div>
      <div class="sgrp-mini">${gs.map((g) => `<span title="${g.g}: ${g.nota == null ? 'sem dados' : g.nota}"><i style="background:${g.nota == null ? 'var(--line2)' : corNota(g.nota)}"></i>${g.g}</span>`).join('')}</div>
      <div class="mgrid" style="grid-template-columns:repeat(3,1fr);margin:10px 0">
        <div class="mbox"><div class="t">Lucro</div><div class="v ${sinal(o.profit)}">${o.spend || o.net ? money(o.profit) : '—'}</div></div>
        <div class="mbox"><div class="t">ROAS</div><div class="v">${o.roas == null ? '—' : ratio(o.roas) + 'x'}</div></div>
        <div class="mbox"><div class="t">Vendas</div><div class="v">${num(o.sales)}</div></div></div>
      ${top ? `<div class="sprio ${top.status}"><b>${esc(top.nome)}: ${esc(top.valor)}</b><span>${esc(top.acao || top.texto)}</span></div>` : '<div class="sprio ok"><b>Tudo em ordem</b><span>Nenhum ponto de atenção no período.</span></div>'}
      <div class="dim" style="font-size:12px;margin-top:10px">Ver diagnóstico completo →</div></a>`;
  }).join('') || '<div class="card empty">Nenhuma oferta ativa cadastrada.</div>'}</div>`;
}

async function pageSaudeOferta(c, key) {
  const [d, lista] = await Promise.all([api('/api/saude/oferta?' + qsP({ unit: key })), api('/api/saude?' + qsP()).catch(() => ({ ofertas: [] }))]);
  if (!d.unit) { c.innerHTML = '<div class="card empty"><h4>Oferta não encontrada</h4><a href="#/saude">Voltar</a></div>'; return; }
  const u = d.unit, gs = porGrupo(d.checks), prio = prioridades(d.checks);
  const ticketMeta = u.ticket || 0;
  const passos = [
    ['Impressões', u.impressions, null, null], ['Cliques no link', u.link_clicks, u.ctr, ['CTR', 0.012, 0.007]],
    ['Visualizações de página', u.lpv, u.connect, ['Connect', 0.6, 0.4]], ['Checkouts iniciados', u.ic, u.ic_rate, ['Página→checkout', 0.12, 0.06]],
    ['Vendas aprovadas', u.sales, u.checkout_conv, ['Checkout→venda', 0.35, 0.2]],
  ];
  const fmax = Math.max(1, ...passos.slice(1).map((p) => p[1] || 0));
  const metNome = { pix: 'Pix', credit_card: 'Cartão', boleto: 'Boleto' };
  c.innerHTML = `
  <div class="row" style="margin-bottom:10px"><a href="#/saude" class="btn sm ghost">← Todas as ofertas</a><div class="grow"></div>
    <select class="input" id="sOutra" style="width:auto;max-width:280px">${lista.ofertas.map((o) => `<option value="${esc(o.key)}" ${o.key === key ? 'selected' : ''}>${esc(o.name)} · ${o.nota}</option>`).join('')}${lista.ofertas.some((o) => o.key === key) ? '' : `<option selected>${esc(u.name)}</option>`}</select></div>
  <div class="card shero">
    <div class="row" style="flex-wrap:nowrap;gap:18px;align-items:flex-start">${notaBig(d.nota, 92)}
      <div style="min-width:0;flex:1"><div class="row" style="gap:6px">${statusPill(u.status)}${u.dupla ? '<span class="pill dupla">👥 Dupla oferta</span>' : ''}<span class="pill" style="color:${corNota(d.nota)};border-color:${corNota(d.nota)}">${veredito(d.nota)}</span></div>
        <h2 style="margin:8px 0 4px">${esc(u.name)}</h2>${u.dupla ? `<p class="dim" style="margin:0 0 6px">${esc(u.subtitle)}</p>` : ''}
        <div class="dim" style="font-size:13px">${esc(rangeLabel())} · ${d.checks.length} verificações · ${d.checks.filter((x) => x.status === 'ok').length} ok, ${d.checks.filter((x) => x.status === 'warn').length} atenção, ${d.checks.filter((x) => x.status === 'bad').length} críticas</div></div>
      <div class="row hide-sm"><a class="btn" href="#/oferta?u=${esc(key)}">${icon('box')} Gestão</a><a class="btn" href="#/trafego?u=${esc(key)}">${icon('gauge')} Campanhas</a><a class="btn" href="#/resumo?u=${esc(key)}">${icon('trend')} Resumo</a></div></div>
    ${prio.length ? `<div class="sfix"><div class="t">O QUE RESOLVER PRIMEIRO</div>${prio.slice(0, 3).map((p, i) => `<div class="sfix-it ${p.status}"><span class="n">${i + 1}</span><div><b>${esc(p.nome)} <small>${esc(p.valor)} · meta ${esc(p.meta)}</small></b><span>${esc(p.acao)}</span></div></div>`).join('')}</div>` : '<div class="sfix"><div class="sfix-it ok"><span class="n">✓</span><div><b>Nenhum ponto de atenção</b><span>Siga escalando as campanhas com ROAS acima de 1,5.</span></div></div></div>'}
  </div>
  <div class="sgrp section">${gs.map((g) => `<div class="card"><div class="lb">${icon(g.ic)} ${g.g}</div><div class="vl" style="color:${g.nota == null ? 'var(--dim)' : corNota(g.nota)}">${g.nota ?? '—'}</div><div class="dim" style="font-size:12px">${g.l.length ? `${g.l.length - g.bad - g.warn} ok${g.warn ? ` · ${g.warn} atenção` : ''}${g.bad ? ` · ${g.bad} crítica${g.bad > 1 ? 's' : ''}` : ''}` : 'sem dados no período'}</div></div>`).join('')}</div>
  <div class="k4 section">
    <div class="kbig lucro ${u.profit < 0 ? 'neg-b' : ''}" style="min-height:0"><div class="lb">Lucro</div><div class="vl ${sinal(u.profit)}">${money(u.profit)}</div><div class="sm">Margem ${pct(u.margin)}</div></div>
    <div class="kbig" style="min-height:0"><div class="lb">Faturamento líquido</div><div class="vl c-sky">${money(u.net)}</div><div class="sm">${num(u.sales)} vendas · ticket ${money(u.ticket)}</div></div>
    <div class="kbig" style="min-height:0"><div class="lb">Gasto com anúncios</div><div class="vl c-orange">${money(u.spend)}</div><div class="sm">CPA ${money(u.cpa)}</div></div>
    <div class="kbig" style="min-height:0"><div class="lb">ROAS</div><div class="vl ${u.roas == null ? '' : u.roas >= 1 ? 'pos' : 'neg'}">${u.roas == null ? '—' : ratio(u.roas) + 'x'}</div><div class="sm">Bump ${pct(u.bump_take, 0)} · upsell ${pct(u.upsell_take, 0)}</div></div>
  </div>
  <div class="card section"><h3>${icon('trend')} Tendência ${d.serie.curto ? '<span class="sub">últimos 14 dias</span>' : `<span class="sub">${esc(rangeLabel())}</span>`}</h3>
    <div id="sTend" class="chart" style="height:220px"></div>
    <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th class="l nosort">Dia</th><th class="nosort">Lucro</th><th class="nosort">Faturamento</th><th class="nosort">Gasto</th><th class="nosort">Vendas</th><th class="nosort">ROAS</th><th class="nosort">CPA</th><th class="nosort">Connect</th></tr></thead><tbody>
    ${d.serie.pontos.slice().reverse().map((p) => `<tr><td class="l">${brDate(p.date).slice(0, 5)}</td><td class="${sinal(p.profit)}">${money(p.profit)}</td><td>${money(p.net)}</td><td>${money(p.spend)}</td><td>${num(p.sales)}</td><td class="${p.roas == null ? '' : p.roas >= 1 ? 'pos' : 'neg'}">${p.roas == null ? '—' : ratio(p.roas) + 'x'}</td><td>${money(p.cpa)}</td><td>${pct(p.link_clicks ? p.lpv / p.link_clicks : null, 0)}</td></tr>`).join('')}</tbody></table></div></div>
  <div class="grid two section">
    <div class="card"><h3>${icon('heart')} Checklist completo</h3>
      ${gs.filter((g) => g.l.length).map((g) => `<div class="chk-g">${g.g}</div>${g.l.map((ch) => `<div class="chk"><i class="${ch.status}"></i><div style="flex:1;min-width:0"><b>${esc(ch.nome)}</b><small>${esc(ch.texto)}</small>${ch.acao ? `<small class="acao">→ ${esc(ch.acao)}</small>` : ''}</div><div class="chk-v"><b>${esc(ch.valor)}</b><small>meta ${esc(ch.meta)}</small></div></div>`).join('')}`).join('')}</div>
    <div style="display:grid;gap:16px;align-content:start;min-width:0">
      <div class="card"><h3>${icon('funnel')} Funil com metas</h3>
        <div class="sfunil">${passos.map(([l, v, taxa, meta]) => {
          const st = meta && taxa != null ? (taxa >= meta[1] ? 'ok' : taxa >= meta[2] ? 'warn' : 'bad') : '';
          return `<div class="sf-row"><div class="sf-l"><span>${l}</span><b>${num(v)}</b></div>${meta ? `<div class="bar"><i style="width:${Math.max(2, ((v || 0) / fmax) * 100)}%"></i></div><div class="sf-t ${st}">${meta[0]} <b>${pct(taxa, meta[1] < 0.05 ? 2 : 0)}</b> <small>meta ${pct(meta[1], meta[1] < 0.05 ? 1 : 0)}</small></div>` : ''}</div>`;
        }).join('')}</div></div>
      <div class="card"><h3>${icon('money')} Pagamentos</h3>
        ${Object.entries(d.metodos || {}).length ? Object.entries(d.metodos).sort((a, b) => b[1].total - a[1].total).map(([m, x]) => `<div class="sf-row"><div class="sf-l"><span>${esc(metNome[m] || m)}</span><b>${num(x.approved)} de ${num(x.total)}</b></div><div class="bar"><i style="width:${(x.rate || 0) * 100}%;background:${x.rate >= 0.7 ? 'var(--green)' : x.rate >= 0.5 ? 'var(--orange)' : 'var(--blue)'}"></i></div><div class="sf-t">Aprovação <b>${pct(x.rate, 0)}</b> <small>${money(x.amount)}</small></div></div>`).join('') : '<div class="dim">Sem pedidos no período.</div>'}</div>
    </div>
  </div>
  <div class="card section"><h3>${icon('ads')} Saúde das campanhas <a class="sub" href="#/trafego?u=${esc(key)}">abrir Campanhas</a></h3>
    ${d.campanhas.length ? `<div class="table-wrap"><table><thead><tr><th class="nosort"></th><th class="l nosort">Campanha</th><th class="nosort">Gasto</th><th class="nosort">Vendas</th><th class="nosort">CPA</th><th class="nosort">ROAS</th><th class="nosort">Connect</th><th class="l nosort">Diagnóstico</th></tr></thead><tbody>
      ${d.campanhas.map((x) => `<tr><td><i class="sdot ${x.saude}"></i></td><td class="l"><b>${esc(x.name)}</b><div class="dim" style="font-size:11px">${esc(STATUS_META[x.effective_status] || (x.effective_status || '—').toLowerCase().replace(/_/g, ' '))}</div></td><td>${money(x.spend)}</td><td>${num(x.sales)}</td><td>${money(x.cpa)}</td><td class="${x.roas == null ? '' : x.roas >= 1 ? 'pos' : 'neg'}">${x.roas == null ? '—' : ratio(x.roas) + 'x'}</td><td>${pct(x.connect, 0)}</td><td class="l" style="white-space:normal;min-width:180px">${esc(x.motivo)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="dim">Nenhuma campanha com gasto no período.</div>'}</div>
  <div class="grid two section">
    <div class="card"><h3>${icon('box')} Empilhamento</h3>${empilhamento(u)}</div>
    <div class="card"><h3>${icon('edit')} Cadastro ${u.dupla ? 'das ofertas' : 'da oferta'} <a class="sub" href="#/oferta?u=${esc(key)}">editar</a></h3>
      ${d.offers.map((o) => `<div class="scad"><b>${esc(o.name)}</b> ${statusPill(o.status)}
        <div class="scad-l"><span class="${o.pixel_id ? 'ok' : 'bad'}">Pixel ${o.pixel_id ? esc(o.pixel_id) : 'faltando'}</span><span class="${o.page_url ? 'ok' : 'warn'}">Página ${o.page_url ? 'ok' : 'sem URL'}</span><span class="${o.checkout_url ? 'ok' : 'warn'}">Checkout ${o.checkout_url ? 'ok' : 'sem URL'}</span><span class="${o.sem_id ? 'warn' : 'ok'}">${o.itens} itens${o.sem_id ? ` · ${o.sem_id} sem ID` : ''}</span></div></div>`).join('')}
      <div class="dim" style="font-size:12px;margin-top:8px">${d.links} vínculo(s) com contas/campanhas do Meta.</div></div>
  </div>`;
  $('#sOutra', c).onchange = (e) => { location.hash = '#/saude?u=' + e.target.value; };
  barrasLucro($('#sTend', c), d.serie.pontos);
}

// barras de lucro por dia (verde acima de zero, vermelho abaixo)
function barrasLucro(el, pts) {
  const draw = () => {
    const W = el.clientWidth || 600, H = el.clientHeight || 220, pad = { l: 60, r: 8, t: 10, b: 24 };
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const mx = niceMax(Math.max(1, ...pts.map((p) => p.profit))), mn = Math.min(0, ...pts.map((p) => p.profit));
    const lo = mn < 0 ? -niceMax(-mn) : 0, span = mx - lo || 1;
    const y = (v) => pad.t + ((mx - v) / span) * ih, bw = iw / Math.max(1, pts.length);
    let g = '';
    for (const v of [mx, mx / 2, 0, lo / 2, lo]) if (v >= lo && v <= mx && !(v === 0 && false)) g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line${v === 0 ? '2' : ''})" ${v === 0 ? '' : 'stroke-dasharray="3 4"'}/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${moneyShort(v)}</text>`;
    pts.forEach((p, i) => {
      const x = pad.l + i * bw + bw * 0.2, w = bw * 0.6, y0 = y(0), y1 = y(p.profit);
      g += `<rect x="${x}" y="${Math.min(y0, y1)}" width="${w}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="3" fill="${p.profit >= 0 ? 'var(--green)' : 'var(--blue)'}"/>`;
      g += `<rect data-i="${i}" x="${pad.l + i * bw}" y="${pad.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
      if (pts.length <= 16 || i % 2 === 0) g += `<text x="${pad.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(brDate(p.date).slice(0, 5))}</text>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`;
    $$('rect[data-i]', el).forEach((r) => { const p = pts[r.dataset.i]; r.onmousemove = (e) => showTip(e, `<b>${esc(brDate(p.date))}</b><div><span>Lucro</span><span>${money(p.profit)}</span></div><div><span>Faturamento</span><span>${money(p.net)}</span></div><div><span>Gasto</span><span>${money(p.spend)}</span></div><div><span>Vendas</span><span>${num(p.sales)}</span></div><div><span>ROAS</span><span>${p.roas == null ? '—' : ratio(p.roas) + 'x'}</span></div>`); r.onmouseleave = hideTip; });
  };
  draw(); state.charts.push(draw);
}

/* ======================= TRACKEAMENTO ======================= */
async function pageTrack(c) {
  const d = await api('/api/trackeamento?' + qsP());
  c.innerHTML = `<div class="cf-head"><div><h2>Trackeamento</h2><p>Pixel, página, checkout e qualidade do rastreio de cada oferta.</p></div></div>
  <div class="grid two section">
    <div class="card"><h3>1. Script da página de vendas</h3><p class="muted" style="margin-top:-6px;font-size:13px">Cole no &lt;head&gt; de todas as páginas de vendas. Ele repassa as UTMs do anúncio para o checkout.</p><div class="copy-row"><div class="code">${esc(d.script)}</div><button class="btn" data-copy="${esc(d.script)}">${icon('copy')}</button></div></div>
    <div class="card"><h3>2. Parâmetros de URL dos anúncios</h3><p class="muted" style="margin-top:-6px;font-size:13px">Cole no campo “Parâmetros de URL” de todos os anúncios (mesmo formato da UTMify).</p><div class="copy-row"><div class="code">${esc(d.params)}</div><button class="btn" data-copy="${esc(d.params)}">${icon('copy')}</button></div></div>
  </div>
  <div class="table-wrap section" style="max-height:none"><table><thead><tr><th class="l nosort">Oferta</th><th class="l nosort">Pixel</th><th class="l nosort">Página</th><th class="l nosort">Checkout</th><th class="nosort">Vínculos</th><th class="nosort">Vendas</th><th class="nosort">Rastreadas</th><th class="nosort">Connect</th><th class="nosort">Compras no pixel</th><th class="nosort">Última venda</th><th class="nosort"></th></tr></thead><tbody>
    ${d.ofertas.map((o) => { const px = [...new Set(o.offers.map((x) => x.pixel_id).filter(Boolean))]; const pg = o.offers.map((x) => x.page_url).filter(Boolean)[0]; const ck = o.offers.map((x) => x.checkout_url).filter(Boolean)[0]; return `<tr>
      <td class="l"><b>${esc(o.name)}</b> ${o.dupla ? '<span class="pill dupla">Dupla</span>' : ''}</td>
      <td class="l">${px.length ? esc(px.join(', ')) : '<span class="pill warn">Sem pixel</span>'}</td>
      <td class="l" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${pg ? `<a href="${esc(pg)}" target="_blank" rel="noopener">${esc(pg.replace(/^https?:\/\//, ''))}</a>` : '<span class="dim">—</span>'}</td>
      <td class="l" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${ck ? esc(ck.split('|')[0].replace(/^https?:\/\//, '')) : '<span class="dim">—</span>'}</td>
      <td>${o.links ? o.links : '<span class="neg">0</span>'}</td><td>${num(o.sales)}</td>
      <td class="${o.tracked_rate == null ? '' : o.tracked_rate >= 0.8 ? 'pos' : o.tracked_rate >= 0.5 ? 'warn' : 'neg'}">${pct(o.tracked_rate, 0)}</td>
      <td class="${o.connect == null ? '' : o.connect >= 0.6 ? 'pos' : o.connect >= 0.4 ? 'warn' : 'neg'}">${pct(o.connect, 0)}</td><td>${num(o.fb_purchases)}</td>
      <td>${o.last_sale_at ? localTime(o.last_sale_at) : '—'}</td><td><a class="btn sm" href="#/oferta?u=${o.key}">${icon('edit')}</a></td></tr>`; }).join('')}
  </tbody></table></div>
  <p class="dim" style="font-size:12px">Rastreadas = vendas que chegaram com o ID da campanha na UTM. Connect = visualizações de página ÷ cliques no link. Abaixo de 60% costuma ser página lenta ou script errado.</p>`;
}

/* ======================= CRIATIVOS ======================= */
const criState = { sort: 'spend', selo: 'all', q: '' };
const corHook = (v) => (v == null ? '' : v >= 0.3 ? 'pos' : v < 0.2 ? 'neg' : '');
const corRet = (v) => (v == null ? '' : v >= 0.15 ? 'pos' : v < 0.08 ? 'neg' : '');
async function pageCriativos(c) {
  const unit = store.get('unit_criat', 'all');
  const d = await api('/api/criativos?' + qsP({ unit }));
  let l = d.criativos;
  if (criState.selo !== 'all') l = l.filter((x) => x.selo === criState.selo);
  if (criState.q) l = l.filter((x) => (x.name + x.oferta).toLowerCase().includes(criState.q.toLowerCase()));
  l = [...l].sort((a, b) => (b[criState.sort] ?? -1e15) - (a[criState.sort] ?? -1e15));
  const conta = (s) => d.criativos.filter((x) => x.selo === s).length;
  c.innerHTML = `<div class="cf-head"><div><h2>Criativos</h2><p>Cada criativo (nome do anúncio) por oferta: quem vende, quem queima e quem ainda está em teste.</p></div></div>
  <div class="card section" style="padding:12px"><div class="row">
    <select class="input" id="cUnit" style="max-width:280px">${unidadeOpts(d.unidades, unit)}</select>
    <input class="input" id="cq" placeholder="Buscar criativo..." style="max-width:220px" value="${esc(criState.q)}">
    <div class="seg">${[['all', 'Todos'], ['vencedor', `Vencedores ${conta('vencedor')}`], ['bom', `Bons ${conta('bom')}`], ['atencao', `Atenção ${conta('atencao')}`], ['fraco', `Fracos ${conta('fraco')}`], ['teste', 'Em teste']].map(([k, n]) => `<button data-selo="${k}" class="${criState.selo === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="grow"></div><select class="input" id="cSort" style="width:auto">${[['spend', 'Maior gasto'], ['sales', 'Mais vendas'], ['profit', 'Maior lucro'], ['roas', 'Maior ROAS'], ['hook', 'Maior hook'], ['retencao', 'Maior retenção'], ['ctr', 'Maior CTR']].map(([k, n]) => `<option value="${k}" ${criState.sort === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
  </div></div>
  <div class="table-wrap section"><table><thead><tr><th class="l nosort">Criativo</th><th class="l nosort">Oferta</th><th class="nosort">Selo</th><th class="nosort">Gasto</th><th class="nosort">Vendas</th><th class="nosort">CPA</th><th class="nosort">Faturamento</th><th class="nosort">Lucro</th><th class="nosort">ROAS</th><th class="nosort">CTR</th><th class="nosort">CPC</th><th class="nosort">CPM</th><th class="nosort">Connect</th><th class="nosort">IC</th><th class="nosort">Anúncios</th></tr></thead><tbody>
    ${l.map((x) => `<tr><td class="l"><b>${esc(x.name)}</b> ${x.active ? '<span class="livedot" title="ativo"></span>' : ''}</td><td class="l" style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(x.oferta)}</td><td><span class="selo ${x.selo}">${{ vencedor: 'Vencedor', bom: 'Bom', fraco: 'Fraco', atencao: 'Atenção', teste: 'Teste' }[x.selo]}</span></td><td>${money(x.spend)}</td><td>${num(x.sales)}</td><td>${money(x.cpa)}</td><td>${money(x.net)}</td><td class="${sinal(x.profit)}">${money(x.profit)}</td><td>${ratio(x.roas)}</td><td class="${corHook(x.hook)}">${x.hook == null ? '—' : pct(x.hook, 1)}</td><td class="${corRet(x.retencao)}">${x.retencao == null ? '—' : pct(x.retencao, 1)}</td><td>${pct(x.ctr, 2)}</td><td>${money(x.cpc)}</td><td>${money(x.cpm)}</td><td>${pct(x.connect, 0)}</td><td>${num(x.ic)}</td><td>${x.ads}</td></tr>`).join('') || '<tr><td colspan="17" class="empty">Sem criativos com gasto no período.</td></tr>'}
  </tbody></table></div>
  <p class="dim" style="font-size:12px">Vencedor: 3+ vendas e ROAS ≥ 2 · Bom: vendeu com ROAS ≥ 1,3 · Fraco: gastou 1,5× o ticket sem vender · Atenção: ROAS abaixo de 1. Vendas atribuídas pelo ID do anúncio na UTM.</p>`;
  $('#cUnit', c).onchange = (e) => { store.set('unit_criat', e.target.value); route(); };
  $('#cSort', c).onchange = (e) => { criState.sort = e.target.value; pageCriativos(c); };
  $('#cq', c).oninput = debounce((e) => { criState.q = e.target.value; pageCriativos(c).then(() => { const s = $('#cq', c); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); }, 300);
  $$('[data-selo]', c).forEach((b) => b.onclick = () => { criState.selo = b.dataset.selo; pageCriativos(c); });
}

/* ======================= REGRAS ======================= */
async function pageRegras(c) {
  const [d, cat] = await Promise.all([api('/api/regras'), api('/api/ofertas?' + qsP())]);
  const unidades = cat.units.filter((u) => u.key !== 'none');
  const nomeU = (k) => (k === 'all' || !k ? 'Todas as campanhas' : unidades.find((u) => u.key === k)?.name || k);
  const condTxt = (r) => r.conditions.map((x) => `${d.metricas[x.metric]?.nome || x.metric} ${x.op} ${d.metricas[x.metric]?.dinheiro ? 'R$ ' : ''}${x.value}`).join(' e ');
  const acaoTxt = (r) => d.acoes[r.action] + (r.action_value ? ` ${r.action_value}%` : '');
  c.innerHTML = `<div class="cf-head"><div><h2>Regras</h2><p>Automatize o tráfego: pausar, ativar e mudar orçamento quando as condições baterem. Toda regra nasce desligada; use “Simular” antes de ligar.</p></div><button class="btn primary" id="novaR">${icon('plus')} Nova regra</button></div>
  <div class="grid section" style="gap:10px">${d.rules.map((r) => `<div class="card" style="padding:14px 16px"><div class="row" style="flex-wrap:nowrap">
    <label class="switch" title="Ligar/desligar"><input type="checkbox" data-on="${r.id}" ${r.enabled ? 'checked' : ''}><span></span></label>
    <div style="flex:1;min-width:0"><b>${esc(r.name)}</b><div class="dim" style="font-size:12px">Se <b style="color:var(--text)">${esc(condTxt(r))}</b> (${d.periodos[r.period]}) em ${{ campaign: 'campanhas', adset: 'conjuntos', ad: 'anúncios' }[r.level]} de <b style="color:var(--text)">${esc(nomeU(r.scope))}</b> → <b style="color:var(--blue)">${esc(acaoTxt(r))}</b> · checa a cada ${r.frequency}${r.last_run ? ' · rodou ' + localTime(r.last_run) : ''}</div></div>
    <button class="btn sm" data-sim="${r.id}">${icon('scan')} Simular</button><button class="btn sm" data-ed="${r.id}">${icon('edit')}</button><button class="btn sm danger" data-del="${r.id}">${icon('trash')}</button></div></div>`).join('') || `<div class="card empty">${icon('rule')}<h4>Nenhuma regra ainda</h4><p>Exemplo: “Gasto ≥ R$ 30 e Vendas = 0 hoje → Pausar campanha”.</p></div>`}</div>
  <div class="card section"><h3>${icon('clock')} Execuções</h3>${d.runs.length ? `<div class="table-wrap" style="max-height:360px"><table><thead><tr><th class="l nosort">Quando</th><th class="l nosort">Regra</th><th class="l nosort">Item</th><th class="l nosort">Resultado</th></tr></thead><tbody>${d.runs.map((x) => `<tr><td class="l">${localTime(x.ran_at)}</td><td class="l">${esc(d.rules.find((r) => r.id === x.rule_id)?.name || '#' + x.rule_id)}</td><td class="l">${esc(x.entity_name || x.entity_id)}</td><td class="l ${x.ok ? '' : 'neg'}">${esc(x.detail)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="dim">Nenhuma execução ainda.</div>'}</div>`;
  $('#novaR', c).onclick = () => formRegra(d, unidades);
  $$('[data-ed]', c).forEach((b) => b.onclick = () => formRegra(d, unidades, d.rules.find((r) => r.id === Number(b.dataset.ed))));
  $$('[data-on]', c).forEach((t) => t.onchange = async () => { try { await api(`/api/regras/${t.dataset.on}/ligar`, { body: { on: t.checked } }); toast(t.checked ? 'Regra ligada: ela age sozinha no Meta a partir de agora.' : 'Regra desligada', 'ok'); } catch (e) { t.checked = !t.checked; toast(e.message, 'err'); } });
  $$('[data-del]', c).forEach((b) => b.onclick = () => modal('Excluir regra', '<p>Excluir esta regra?</p>', { okText: 'Excluir', onOk: async () => { await api('/api/regras/' + b.dataset.del, { method: 'DELETE' }); route(); } }));
  $$('[data-sim]', c).forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await api(`/api/regras/${b.dataset.sim}/simular`, { method: 'POST', body: {} });
      modal('Simulação: o que a regra faria agora', r.alvos.length ? `<div class="table-wrap" style="max-height:50vh"><table><thead><tr><th class="l nosort">Item</th><th class="nosort">Gasto</th><th class="nosort">Vendas</th><th class="nosort">CPA</th><th class="nosort">ROAS</th><th class="l nosort">Ação</th></tr></thead><tbody>${r.alvos.map((x) => `<tr><td class="l">${esc(x.name)}</td><td>${money(x.spend)}</td><td>${num(x.sales)}</td><td>${money(x.cpa)}</td><td>${ratio(x.roas)}</td><td class="l">${esc(x.detail)}</td></tr>`).join('')}</tbody></table></div><p class="dim" style="font-size:12px">Nada foi alterado no Meta.</p>` : '<p>Nenhum item bate as condições agora. Nada seria alterado.</p>', { hideOk: true, wide: true });
    } catch (e) { toast(e.message, 'err'); }
    b.disabled = false;
  });
}
function formRegra(d, unidades, r) {
  r = r || { name: '', enabled: 0, scope: 'all', level: 'campaign', conditions: [{ metric: 'spend', op: '>=', value: 30 }, { metric: 'sales', op: '=', value: 0 }], action: 'pause', action_value: 20, period: 'today', frequency: '1h' };
  const condRow = (x) => `<div class="cond-row"><select class="input" data-cm>${Object.entries(d.metricas).map(([k, m]) => `<option value="${k}" ${x.metric === k ? 'selected' : ''}>${m.nome}</option>`).join('')}</select><select class="input" data-co>${['>', '>=', '<', '<=', '='].map((o) => `<option ${x.op === o ? 'selected' : ''}>${o}</option>`).join('')}</select><input class="input" data-cv type="number" step="0.01" value="${x.value}"><button class="btn sm ghost" data-crm>${icon('trash')}</button></div>`;
  const m = modal(r.id ? 'Editar regra' : 'Nova regra', `
    <div class="field"><label>Nome</label><input class="input" id="rN" value="${esc(r.name)}" placeholder="Ex.: Pausar campanha sem venda"></div>
    <div class="grid two" style="gap:10px"><div class="field"><label>Aplicar em</label><select class="input" id="rS"><option value="all">Todas as campanhas</option>${unidades.map((u) => `<option value="${u.key}" ${r.scope === u.key ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Nível</label><select class="input" id="rL">${[['campaign', 'Campanhas'], ['adset', 'Conjuntos'], ['ad', 'Anúncios']].map(([k, l]) => `<option value="${k}" ${r.level === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <label class="muted" style="font-size:13px">Se (todas as condições)</label><div id="rC" style="margin-top:6px">${r.conditions.map(condRow).join('')}</div><button class="btn sm" id="rAdd">${icon('plus')} Condição</button>
    <div class="grid two" style="gap:10px;margin-top:12px"><div class="field"><label>Período analisado</label><select class="input" id="rP">${Object.entries(d.periodos).map(([k, l]) => `<option value="${k}" ${r.period === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Checar a cada</label><select class="input" id="rF">${d.frequencias.map((f) => `<option ${r.frequency === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div></div>
    <div class="grid two" style="gap:10px"><div class="field"><label>Então</label><select class="input" id="rA">${Object.entries(d.acoes).map(([k, l]) => `<option value="${k}" ${r.action === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field" id="rVw"><label>Percentual (%)</label><input class="input" id="rV" type="number" min="1" max="100" value="${r.action_value || 20}"></div></div>
    <label class="row" style="gap:8px;font-size:13px"><input type="checkbox" class="check" id="rE" ${r.enabled ? 'checked' : ''}> Ligada (age sozinha no Meta)</label>
    <p class="dim" style="font-size:12px">Valores em R$ para gasto, CPA, lucro, CPC e CPM; CTR em %. Sem venda, o CPA conta como infinito (entra em “CPA &gt; X”).</p>`, {
    wide: true,
    onOk: async (mm) => {
      const body = { name: $('#rN', mm).value, scope: $('#rS', mm).value, level: $('#rL', mm).value, period: $('#rP', mm).value, frequency: $('#rF', mm).value, action: $('#rA', mm).value, action_value: Number($('#rV', mm).value), enabled: $('#rE', mm).checked,
        conditions: $$('.cond-row', mm).map((row) => ({ metric: $('[data-cm]', row).value, op: $('[data-co]', row).value, value: $('[data-cv]', row).value })) };
      await api(r.id ? '/api/regras/' + r.id : '/api/regras', { method: r.id ? 'PUT' : 'POST', body });
      toast('Regra salva!', 'ok'); route();
    },
  });
  const liga = () => $$('[data-crm]', m).forEach((b) => b.onclick = () => { b.closest('.cond-row').remove(); });
  liga();
  $('#rAdd', m).onclick = () => { $('#rC', m).insertAdjacentHTML('beforeend', condRow({ metric: 'cpa', op: '>', value: 20 })); liga(); };
  const vis = () => { $('#rVw', m).style.visibility = $('#rA', m).value.startsWith('budget') ? 'visible' : 'hidden'; };
  $('#rA', m).onchange = vis; vis();
}

/* ======================= COMPARAR UTMIFY ======================= */
async function pageUtmify(c) {
  const d = await api('/api/utmify/compare?' + qsP());
  const ut = new Map(d.utmify.filter((x) => x.level === 'account').map((x) => [String(x.entity_id).replace(/^act_/, ''), x]));
  const ids = new Set([...d.nosso.map((x) => String(x.id).replace(/^act_/, '')), ...ut.keys()]);
  const linhas = [...ids].map((id) => ({ id, n: d.nosso.find((x) => String(x.id).replace(/^act_/, '') === id), u: ut.get(id) })).filter((x) => (x.n && (x.n.spend || x.n.sales)) || (x.u && (x.u.spend || x.u.sales)))
    .sort((a, b) => ((b.n?.spend || 0) + (b.u?.spend || 0)) - ((a.n?.spend || 0) + (a.u?.spend || 0)));
  const tU = linhas.reduce((t, x) => { if (x.u) { t.spend += x.u.spend || 0; t.revenue += x.u.revenue || 0; t.sales += x.u.sales || 0; t.profit += x.u.profit || 0; } return t; }, { spend: 0, revenue: 0, sales: 0, profit: 0 });
  const dif = (a, b, f = money) => (a == null || b == null ? '<span class="dim">—</span>' : `<span class="${Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.03) ? 'pos' : 'warn'}">${a - b > 0 ? '+' : ''}${f(a - b)}</span>`);
  const upd = d.utmify[0]?.updated_at;
  c.innerHTML = `<div class="cf-head"><div><h2>Comparar UTMify</h2><p>O mesmo período lado a lado: gasto, faturamento e vendas por conta de anúncio, no nosso painel e na UTMify.</p></div></div>
  ${d.utmify.length ? `<div class="alert section">Números da UTMify importados ${upd ? 'em ' + localTime(upd) : ''}. Diferença verde = até 3%.</div>`
    : `<div class="alert warn section">Ainda não há números da UTMify para <b>${esc(rangeLabel())}</b>. ${d.disponiveis.length ? 'Períodos já importados: ' + d.disponiveis.map((x) => `<a href="#" data-per="${x.date_from}|${x.date_to}">${brDate(x.date_from)}${x.date_from !== x.date_to ? ' a ' + brDate(x.date_to) : ''}</a>`).join(', ') + '.' : ''} A importação é feita pelo Claude (conector da UTMify) ou por POST em <code>/api/utmify/import</code> com o token da API do painel.</div>`}
  <div class="grid kpis section">
    ${kpi('Gasto', money(d.total.spend), { hint: `UTMify: ${d.utmify.length ? money(tU.spend) : '—'}` })}
    ${kpi('Faturamento líquido', money(d.total.revenue), { hint: `UTMify: ${d.utmify.length ? money(tU.revenue) : '—'}` })}
    ${kpi('Vendas atribuídas', num(d.total.sales), { hint: `UTMify: ${d.utmify.length ? num(tU.sales) : '—'} · sem atribuição aqui: ${num(d.unattributed.sales)}` })}
    ${kpi('Lucro', money(d.total.profit), { vclass: sinal(d.total.profit), hint: `UTMify: ${d.utmify.length ? money(tU.profit) : '—'}` })}
  </div>
  <div class="table-wrap section" style="max-height:none"><table><thead><tr><th class="l nosort">Conta</th><th class="nosort">Gasto (nosso)</th><th class="nosort">Gasto (UTMify)</th><th class="nosort">Dif.</th><th class="nosort">Fat. (nosso)</th><th class="nosort">Fat. (UTMify)</th><th class="nosort">Dif.</th><th class="nosort">Vendas (nosso)</th><th class="nosort">Vendas (UTMify)</th><th class="nosort">Dif.</th></tr></thead><tbody>
    ${linhas.map((x) => `<tr><td class="l"><b>${esc(x.n?.name || x.u?.entity_name || x.id)}</b>${x.u?.dashboard ? `<br><small class="dim">${esc(x.u.dashboard)}</small>` : ''}${!x.n ? '<br><small class="warn">conta não sincronizada aqui</small>' : ''}</td>
      <td>${money(x.n?.spend)}</td><td>${money(x.u?.spend)}</td><td>${dif(x.n?.spend, x.u?.spend)}</td><td>${money(x.n?.revenue)}</td><td>${money(x.u?.revenue)}</td><td>${dif(x.n?.revenue, x.u?.revenue)}</td><td>${num(x.n?.sales)}</td><td>${num(x.u?.sales)}</td><td>${dif(x.n?.sales, x.u?.sales, num)}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">Sem dados no período.</td></tr>'}
  </tbody></table></div>
  <p class="dim" style="font-size:12px">Diferenças normais: horário do fechamento do gasto, cotação do dólar, taxas configuradas diferentes e vendas que só uma das ferramentas recebeu.</p>`;
  $$('[data-per]', c).forEach((a) => a.onclick = (e) => { e.preventDefault(); const [f, t] = a.dataset.per.split('|'); state.from = f; state.to = t; store.set('from', f); store.set('to', t); setPreset('custom'); });
}
