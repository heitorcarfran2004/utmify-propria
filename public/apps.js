'use strict';
/* Aba Apps: uso das áreas de membros (aberturas, instalações, notificações), vendas feitas de dentro dos apps
   e o pós-funil (o que os clientes compram depois da 1ª compra). Dados em /api/apps e /api/apps/detalhe (lib/apps.js).
   Visão geral = um cartão enxuto por app (2 colunas); #/apps?app=<id> = página do app com tudo detalhado.
   Pós-funil separado em "outro produto" (compra de verdade de algo novo) e "recompra do mesmo produto de entrada".
   Usa os utilitarios do app.js (api, icon, esc, money, num, pct, hashParams). */

Object.assign(I, {
  celular: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>',
});

Object.assign(PAGES, {
  apps: { title: 'Apps', icon: 'celular', render: pageApps },
});

const appsKpi = (label, valor, hint, hl) => `<div class="card kpi${hl ? ' hl' : ''}"><div class="label">${label}</div><div class="value">${valor}</div><div class="hint">${hint || ''}</div></div>`;
const appsDado = (rot, val, sub) => `<div class="app-dado"><span class="muted">${rot}</span><b>${val}</b>${sub ? `<span class="muted sub">${sub}</span>` : ''}</div>`;
const appsFiltros = (dias, extra) => [7, 30, 90, 365].map((n) => `<button class="btn sm ${n === dias ? '' : 'ghost'}" data-dias="${n}">${n === 365 ? '1 ano' : n + ' dias'}</button>`).join('')
  + `<span class="muted" style="margin-left:auto;font-size:12px">${extra}</span>`;
// de onde veio a venda, em português (utm_source da venda)
const appsOrigem = (o) => ({ app: 'De dentro do app', FB: 'Anúncio do Facebook', fb: 'Anúncio do Facebook', facebook: 'Anúncio do Facebook', instagram: 'Instagram', organic: 'Orgânico', wiapy: 'Link direto da Wiapy' })[o] || (o ? o : 'Sem rastreio');
const appsSemDados = (a) => a.rastreio && !a.aberturas && !a.instalacoes_total && !a.push_ativos && !a.vendas_app_total;
const appsMes = (m) => { const [a, b] = String(m).split('-'); return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(b) - 1] + '/' + a; };

async function pageApps(c) {
  const hp = hashParams();
  const dias = Number(hp.get('dias')) || 30;
  if (hp.get('app')) return pageAppDetalhe(c, hp.get('app'), dias);
  const d = await api('/api/apps?dias=' + dias);
  if (d.indisponivel) { c.innerHTML = `<div class="card">A aba Apps só funciona no painel da nuvem (Supabase).</div>`; return; }
  const A = d.apps;
  const soma = (k) => A.reduce((s, a) => s + (a[k] || 0), 0);
  const clientes = soma('clientes'), fatTotal = soma('fat_total'), compraramOutro = soma('compraram_outro');
  c.innerHTML = `
  <div class="row" style="gap:6px;margin-bottom:14px;flex-wrap:wrap">${appsFiltros(dias, `Uso do app e vendas internas: últimos ${dias} dias · pós-funil e LTV: desde sempre`)}</div>
  <div class="grid kpis">
    ${appsKpi('Instalações', num(soma('instalacoes')), num(soma('instalacoes_total')) + ' desde o início')}
    ${appsKpi('Notificações ativas', num(soma('push_ativos')), num(soma('push_on')) + ' ativaram no período')}
    ${appsKpi('Vendas de dentro dos apps', money(soma('fat_app')), num(soma('vendas_app')) + ' vendas no período · ' + money(soma('fat_app_total')) + ' desde sempre', true)}
    ${appsKpi('Pós-funil no período', money(soma('outros_fat_periodo')), num(soma('outros_qtd_periodo')) + ' compras de OUTRO produto · fora daqui: ' + money(soma('mesmo_fat_periodo')) + ' de recompra do mesmo produto')}
  </div>
  <div class="grid kpis" style="margin-top:14px">
    ${appsKpi('LTV médio', money(clientes ? fatTotal / clientes : 0), num(clientes) + ' clientes nos apps acompanhados')}
    ${appsKpi('Pós-funil (desde sempre)', money(soma('outros_fat')), num(soma('outros_qtd')) + ' compras de outro produto, depois de 30 min')}
    ${appsKpi('Recompra do mesmo produto', money(soma('mesmo_fat')), num(soma('mesmo_qtd')) + ' vezes o cliente comprou o produto de entrada de novo')}
    ${appsKpi('Compraram outro produto', pct(clientes ? compraramOutro / clientes : 0), num(compraramOutro) + ' clientes · ' + num(soma('upsells')) + ' upsells no funil')}
  </div>
  ${appsComparar(A)}
  <div class="apps-grade">${appsOrdenar(A).map(cartaoApp).join('')}</div>`;
  c.querySelectorAll('[data-dias]').forEach((b) => b.onclick = () => { location.hash = '#/apps?dias=' + b.dataset.dias; });
  c.querySelectorAll('[data-ordem]').forEach((b) => b.onclick = () => { try { localStorage.setItem('apps-ordem', b.dataset.ordem); } catch (e) {} pageApps(c); });
  c.querySelectorAll('[data-app-linha]').forEach((tr) => tr.onclick = (e) => { if (e.target.closest('a')) return; location.hash = '#/apps?app=' + tr.dataset.appLinha + '&dias=' + dias; });
  c.querySelectorAll('[data-app]').forEach((b) => b.onclick = (e) => { if (e.target.closest('a')) return; location.hash = '#/apps?app=' + b.dataset.app + '&dias=' + dias; });
}

// ordem dos apps (guardada no navegador): clientes, instalações ou pós-funil (valor de outro produto, desde sempre)
const APPS_ORDENS = { clientes: ['Clientes', (a) => a.clientes], instalacoes: ['Instalações', (a) => a.instalacoes_total], pos: ['Pós-funil', (a) => a.outros_fat] };
function appsOrdemAtual() { let o = ''; try { o = localStorage.getItem('apps-ordem') || ''; } catch (e) {} return APPS_ORDENS[o] ? o : 'clientes'; }
function appsOrdenar(A) {
  const f = APPS_ORDENS[appsOrdemAtual()][1];
  return A.slice().sort((x, y) => f(y) - f(x) || y.clientes - x.clientes);
}
// tabela que compara os apps lado a lado; a coluna da ordem escolhida fica em destaque
function appsComparar(A) {
  const o = appsOrdemAtual(), L = appsOrdenar(A);
  const max = (k) => Math.max(1, ...A.map((a) => a[k] || 0));
  const barra = (v, k) => `<span class="app-barra"><i style="width:${Math.round(((v || 0) / max(k)) * 100)}%"></i></span>`;
  const th = (id, rot) => `<th class="${id === o ? 'on' : ''}">${rot}</th>`;
  const td = (id, txt, v, k) => `<td class="${id === o ? 'on' : ''}">${txt}${id === o ? barra(v, k) : ''}</td>`;
  return `<section class="card" style="margin-top:18px">
    <h3>Comparar apps <span class="sub">clique numa linha para abrir o app</span></h3>
    <div class="row" style="gap:6px;margin:0 0 10px;flex-wrap:wrap"><span class="muted" style="font-size:12px;align-self:center">Ordenar por</span>
      ${Object.entries(APPS_ORDENS).map(([id, [rot]]) => `<button class="btn sm ${id === o ? '' : 'ghost'}" data-ordem="${id}">${rot}</button>`).join('')}</div>
    <div class="table-wrap"><table class="apps-comp"><thead><tr><th class="l">#</th><th class="l">App</th>${th('clientes', 'Clientes')}<th>LTV</th>${th('instalacoes', 'Instalações')}<th>Notificação ativa</th>${th('pos', 'Pós-funil')}<th>Vendas no app</th></tr></thead><tbody>
    ${L.map((a, i) => `<tr data-app-linha="${esc(a.id)}" style="cursor:pointer"><td class="l muted">${i + 1}</td><td class="l"><b>${esc(a.nome)}</b></td>
      ${td('clientes', num(a.clientes), a.clientes, 'clientes')}<td>${money(a.ltv)}</td>
      ${td('instalacoes', num(a.instalacoes_total) + (a.clientes ? ` <span class="muted">${pct(a.instalacoes_total / a.clientes)}</span>` : ''), a.instalacoes_total, 'instalacoes_total')}
      <td>${num(a.push_ativos)}</td>
      ${td('pos', money(a.outros_fat) + ` <span class="muted">${num(a.outros_qtd)}</span>`, a.outros_fat, 'outros_fat')}
      <td>${money(a.fat_app_total)} <span class="muted">${num(a.vendas_app_total)}</span></td></tr>`).join('')}
    </tbody></table></div>
  </section>`;
}

function cartaoApp(a) {
  const uso = appsDado('Instalações', num(a.instalacoes_total), num(a.push_ativos) + ' com notificação ativa')
    + appsDado('Vendas de dentro do app', money(a.fat_app_total), num(a.vendas_app_total) + ' vendas · ' + money(a.fat_app) + ' no período');
  return `<section class="card app-cartao" data-app="${esc(a.id)}" role="button" tabindex="0">
    <h3>${icon('celular')} ${esc(a.nome)}<span class="sub">${appsSemDados(a) ? 'rastreio de uso desde ' + esc(a.rastreio.slice(0, 5)) : ''}</span></h3>
    <a class="muted app-url" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.url.replace('https://', ''))} ${icon('ext')}</a>
    <div class="app-dados">
      ${appsDado('Clientes', num(a.clientes), 'LTV ' + money(a.ltv))}
      ${appsDado('Pós-funil', money(a.outros_fat), num(a.outros_qtd) + ' compras de outro produto')}
      ${appsDado('Recompra', money(a.mesmo_fat), num(a.mesmo_qtd) + ' do mesmo produto')}
      ${uso}
    </div>
    <div class="app-ver">Ver detalhes ${icon('chev')}</div>
  </section>`;
}

async function pageAppDetalhe(c, id, dias) {
  const d = await api('/api/apps/detalhe?app=' + encodeURIComponent(id) + '&dias=' + dias);
  if (d.indisponivel) { c.innerHTML = `<div class="card">A aba Apps só funciona no painel da nuvem (Supabase).</div>`; return; }
  if (d.erro) { c.innerHTML = `<div class="card">${esc(d.erro)} · <a href="#/apps">voltar</a></div>`; return; }
  const a = d.app;
  $('#pageTitle').textContent = 'Apps · ' + a.nome;
  const tabela = (cab, linhas, vazio) => linhas.length
    ? `<div class="table-wrap"><table><thead><tr>${cab.map((h, i) => `<th${i ? '' : ' class="l"'}>${h}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>`
    : `<p class="muted" style="margin:0;font-size:13px">${vazio}</p>`;
  const tipo = (mesmo) => mesmo ? '<span class="tag">recompra</span>' : '<span class="tag ok">outro produto</span>';

  const aviso = appsSemDados(a) ? `<p class="muted" style="margin:0 0 12px;font-size:13px">App antigo: o rastreio de uso (instalação, notificação, cliques e vendas de dentro do app) foi ligado em ${esc(a.rastreio)}. Os números aparecem a partir daí.</p>` : '';
  const uso = `
  <section class="card">
    <h3>${icon('celular')} Uso do app <span class="sub">últimos ${dias} dias</span></h3>${aviso}
    <div class="app-dados largo">
      ${appsDado('Aparelhos que abriram', num(a.aparelhos), num(a.aberturas) + ' aberturas · ' + num(a.aberturas_app) + ' pelo ícone')}
      ${appsDado('Instalações', num(a.instalacoes), num(a.instalacoes_total) + ' desde o início')}
      ${appsDado('Entraram com e-mail', num(a.logins), a.logins_falhos ? num(a.logins_falhos) + ' e-mails sem compra' : '')}
      ${appsDado('Notificações ativas', num(a.push_ativos), num(a.push_on) + ' ativaram · ' + num(a.push_negou) + ' negaram no período')}
      ${appsDado('Abriram um produto', num(a.viu_item), num(a.leu) + ' leituras')}
      ${appsDado('Pedidos de suporte', num(a.suporte))}
    </div>
    <h4 class="app-h4">Venda de dentro do app</h4>
    <div class="app-funil">
      ${appsDado('Viram produto bloqueado', num(a.viu_bloqueado))}
      <span class="seta">→</span>
      ${appsDado('Clicaram em comprar', num(a.cliques_comprar), a.viu_bloqueado ? pct(a.cliques_comprar / a.viu_bloqueado) + ' de quem viu' : '')}
      <span class="seta">→</span>
      ${appsDado('Compraram', num(a.vendas_app), (a.cliques_comprar ? pct(a.vendas_app / a.cliques_comprar) + ' dos cliques · ' : '') + money(a.fat_app))}
    </div>
    ${tabela(['Produto no app', 'Viram bloqueado', 'Cliques em comprar', 'Vendas', 'Faturamento'],
      a.itens.map((x) => `<tr><td class="l">${esc(x.item)}</td><td>${num(x.viu)}</td><td>${num(x.cliques)}</td><td>${num(x.vendas)}</td><td>${money(x.fat)}</td></tr>`),
      'Ninguém abriu um produto bloqueado no período.')}
  </section>
  <section class="card"><h3>Vendas feitas de dentro do app <span class="sub">${num(a.vendas_app_total)} vendas · ${money(a.fat_app_total)} desde sempre</span></h3>
    ${tabela(['Produto', 'Quando', 'Preço', 'Valor'],
      d.do_app.map((x) => `<tr><td class="l">${esc(x.produto || x.item)}</td><td>${esc(new Date(x.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</td><td>${x.desconto ? '<span class="tag ok">com 20% OFF</span>' : 'cheio'}</td><td>${money(x.valor)}</td></tr>`),
      'Nenhuma venda feita de dentro do app ainda. Só conta aqui a compra que sai do botão de comprar do app (o link leva utm_source=app).')}</section>`;

  c.innerHTML = `
  <div class="row" style="gap:6px;margin-bottom:14px;flex-wrap:wrap">
    <a class="btn sm ghost" href="#/apps?dias=${dias}">← Todos os apps</a>
    <a class="btn sm ghost" href="${esc(a.url)}" target="_blank" rel="noopener">Abrir o app ${icon('ext')}</a>
    ${appsFiltros(dias, `Uso e vendas no app: últimos ${dias} dias · o resto: desde sempre`)}
  </div>
  <div class="grid kpis">
    ${appsKpi('Clientes', num(a.clientes), 'compraram o produto de entrada')}
    ${appsKpi('LTV médio', money(a.ltv), money(a.fat_total) + ' no total', true)}
    ${appsKpi('Pós-funil', money(a.outros_fat), num(a.outros_qtd) + ' compras de outro produto · ' + num(a.compraram_outro) + ' clientes')}
    ${appsKpi('Recompra do mesmo produto', money(a.mesmo_fat), num(a.mesmo_qtd) + ' compras')}
  </div>
  <div class="grid kpis" style="margin-top:14px">
    ${appsKpi('No funil (até 30 min)', money(a.fat_funil), num(a.upsells) + ' upsells/compras extras + a 1ª compra')}
    ${appsKpi('Compraram outro produto', pct(a.clientes ? a.compraram_outro / a.clientes : 0), num(a.compraram_outro) + ' de ' + num(a.clientes) + ' clientes')}
    ${appsKpi('Voltaram a comprar', pct(a.clientes ? a.recompradores / a.clientes : 0), num(a.recompradores) + ' clientes (qualquer produto)')}
    ${appsKpi('Pós-funil no período', money(a.outros_fat_periodo), num(a.outros_qtd_periodo) + ' compras de outro produto em ' + dias + ' dias')}
  </div>
  <div style="display:flex;flex-direction:column;gap:14px;margin-top:18px">
    ${uso}
    <div class="apps-grade" style="margin-top:0">
      <section class="card"><h3>Pós-funil por produto <span class="sub">depois de 30 min da 1ª compra</span></h3>
        ${tabela(['Produto', 'Tipo', 'Compras', 'Clientes', 'Valor'],
          d.pos_produtos.map((x) => `<tr><td class="l">${esc(x.produto || '')}</td><td>${tipo(x.mesmo)}</td><td>${num(x.qtd)}</td><td>${num(x.clientes)}</td><td>${money(x.fat)}</td></tr>`),
          'Nenhuma compra depois da primeira, ainda.')}</section>
      <section class="card"><h3>No funil <span class="sub">até 30 min depois da 1ª compra</span></h3>
        ${tabela(['Produto', 'Compras', 'Valor'],
          d.funil.map((x) => `<tr><td class="l">${esc(x.produto || '')}</td><td>${num(x.qtd)}</td><td>${money(x.fat)}</td></tr>`),
          'Nenhum upsell separado (os order bumps entram no valor da 1ª compra).')}</section>
      <section class="card"><h3>Pós-funil por mês</h3>
        ${tabela(['Mês', 'Outro produto', 'Valor', 'Recompras', 'Valor'],
          d.pos_meses.map((x) => `<tr><td class="l">${appsMes(x.mes)}</td><td>${num(x.outros_qtd)}</td><td>${money(x.outros_fat)}</td><td>${num(x.mesmo_qtd)}</td><td>${money(x.mesmo_fat)}</td></tr>`),
          'Nada ainda.')}</section>
      <section class="card"><h3>Clientes novos por mês</h3>
        ${tabela(['Mês', 'Clientes'], d.entradas.map((x) => `<tr><td class="l">${appsMes(x.mes)}</td><td>${num(x.clientes)}</td></tr>`), 'Nenhuma venda do produto de entrada ainda.')}</section>
    </div>
    <section class="card"><h3>Compras depois da 1ª <span class="sub">recompra = o cliente comprou de novo um produto que já tinha · ${d.recentes.length >= 60 ? 'as 60 mais recentes' : num(d.recentes.length) + ' compras'}</span></h3>
      ${tabela(['Produto', 'Tipo', 'Quando', 'Dias depois', 'Veio de', 'Valor'],
        d.recentes.map((x) => `<tr><td class="l">${esc(x.produto || '')}</td><td>${tipo(x.mesmo)}</td><td>${esc(new Date(x.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</td><td>${String(x.dias).replace('.', ',')}</td><td>${esc(appsOrigem(x.origem))}</td><td>${money(x.valor)}</td></tr>`),
        'Nenhuma compra depois da primeira, ainda.')}</section>
  </div>`;
  c.querySelectorAll('[data-dias]').forEach((b) => b.onclick = () => { location.hash = '#/apps?app=' + encodeURIComponent(id) + '&dias=' + b.dataset.dias; });
}
