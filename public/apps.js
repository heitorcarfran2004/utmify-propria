'use strict';
/* Aba Apps: uso das áreas de membros (aberturas, instalações, notificações), vendas feitas de dentro dos apps
   e o pós-funil (o que os clientes compram depois da 1ª compra). Dados em /api/apps (lib/apps.js).
   Usa os utilitarios do app.js (api, icon, esc, money, num, pct, hashParams). */

Object.assign(I, {
  celular: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>',
});

Object.assign(PAGES, {
  apps: { title: 'Apps', icon: 'celular', render: pageApps },
});

async function pageApps(c) {
  const dias = Number(hashParams().get('dias')) || 30;
  const d = await api('/api/apps?dias=' + dias);
  const filtros = [7, 30, 90, 365].map((n) => `<button class="btn sm ${n === dias ? '' : 'ghost'}" data-dias="${n}">${n === 365 ? '1 ano' : n + ' dias'}</button>`).join('');
  if (d.indisponivel) { c.innerHTML = `<div class="card">A aba Apps só funciona no painel da nuvem (Supabase).</div>`; return; }
  const A = d.apps;
  const soma = (k) => A.reduce((s, a) => s + (a[k] || 0), 0);
  const kpi = (label, valor, hint, hl) => `<div class="card kpi${hl ? ' hl' : ''}"><div class="label">${label}</div><div class="value">${valor}</div><div class="hint">${hint || ''}</div></div>`;
  const clientes = soma('clientes'), fatTotal = soma('fat_total'), recompr = soma('recompradores');
  c.innerHTML = `
  <div class="row" style="gap:6px;margin-bottom:14px;flex-wrap:wrap">${filtros}<span class="muted" style="margin-left:auto;font-size:12px">Uso do app e vendas internas: últimos ${dias} dias · pós-funil e LTV: desde sempre</span></div>
  <div class="grid kpis">
    ${kpi('Instalações', num(soma('instalacoes')), num(soma('instalacoes_total')) + ' desde o início')}
    ${kpi('Notificações ativas', num(soma('push_ativos')), num(soma('push_on')) + ' ativaram no período')}
    ${kpi('Vendas de dentro dos apps', money(soma('fat_app')), num(soma('vendas_app')) + ' vendas · ' + num(soma('cliques_comprar')) + ' cliques em comprar', true)}
    ${kpi('Pós-funil no período', money(soma('pos_fat_periodo')), num(soma('pos_qtd_periodo')) + ' compras depois da 1ª')}
  </div>
  <div class="grid kpis" style="margin-top:14px">
    ${kpi('LTV médio', money(clientes ? fatTotal / clientes : 0), num(clientes) + ' clientes nos apps acompanhados')}
    ${kpi('Pós-funil (desde sempre)', money(soma('pos_fat')), num(soma('pos_qtd')) + ' compras depois da 1ª')}
    ${kpi('Recompra', pct(clientes ? recompr / clientes : 0), num(recompr) + ' clientes voltaram a comprar')}
    ${kpi('Upsell no funil', num(soma('upsells')), 'compras até 30 min depois da 1ª')}
  </div>
  <div style="display:flex;flex-direction:column;gap:14px;margin-top:18px">${A.map(cartaoApp).join('')}</div>`;
  c.querySelectorAll('[data-dias]').forEach((b) => b.onclick = () => { location.hash = '#/apps?dias=' + b.dataset.dias; });
}

function cartaoApp(a) {
  const linha = (rot, val, sub) => `<div style="display:flex;flex-direction:column;gap:2px;min-width:120px"><span class="muted" style="font-size:12px">${rot}</span><b style="font-size:18px">${val}</b>${sub ? `<span class="muted" style="font-size:11.5px">${sub}</span>` : ''}</div>`;
  const uso = a.eventos ? `
      <div style="display:flex;flex-wrap:wrap;gap:18px 26px;margin-bottom:14px">
        ${linha('Aparelhos que abriram', num(a.aparelhos), num(a.aberturas) + ' aberturas · ' + num(a.aberturas_app) + ' pelo ícone')}
        ${linha('Instalações', num(a.instalacoes), num(a.instalacoes_total) + ' desde o início')}
        ${linha('Notificações ativas', num(a.push_ativos), num(a.push_on) + ' ativaram no período')}
        ${linha('Entraram com e-mail', num(a.logins), a.logins_falhos ? num(a.logins_falhos) + ' e-mails sem compra' : '')}
        ${linha('Viram produto bloqueado', num(a.viu_bloqueado), num(a.cliques_comprar) + ' clicaram em comprar')}
        ${linha('Vendas de dentro do app', money(a.fat_app), num(a.vendas_app) + ' vendas' + (a.cliques_comprar ? ' · conv. ' + pct(a.vendas_app / a.cliques_comprar) : ''))}
        ${linha('Pedidos de suporte', num(a.suporte))}
      </div>` : `<p class="muted" style="margin:0 0 12px;font-size:13px">App antigo: ainda sem o rastreio de uso (instalação, notificação, cliques). Abaixo, só as vendas.</p>`;
  const itens = a.itens.length ? `
      <div class="table-wrap" style="margin-bottom:14px"><table><thead><tr><th class="l">Produto no app</th><th>Viram bloqueado</th><th>Cliques em comprar</th><th>Vendas</th><th>Faturamento</th></tr></thead><tbody>
        ${a.itens.map((x) => `<tr><td class="l">${esc(x.item)}</td><td>${num(x.viu)}</td><td>${num(x.cliques)}</td><td>${num(x.vendas)}</td><td>${money(x.fat)}</td></tr>`).join('')}
      </tbody></table></div>` : '';
  const recentes = a.recentes.length ? `
      <div class="table-wrap"><table><thead><tr><th class="l">Compra depois da 1ª</th><th>Quando</th><th>Dias depois</th><th>Origem</th><th>Valor</th></tr></thead><tbody>
        ${a.recentes.map((x) => `<tr><td class="l">${esc(x.produto || '')}</td><td>${esc(new Date(x.data).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</td><td>${String(x.dias).replace('.', ',')}</td><td>${esc(x.origem === 'app' ? 'de dentro do app' : x.origem || 'sem UTM')}</td><td>${money(x.valor)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted" style="margin:0;font-size:13px">Nenhuma compra depois da primeira, ainda.</p>';
  return `<section class="card">
    <h3>${icon('celular')} ${esc(a.nome)} <a class="muted" style="font-weight:400;font-size:12px" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.url.replace('https://', ''))} ${icon('ext')}</a>
      <span class="sub">${num(a.clientes)} clientes · LTV ${money(a.ltv)}</span></h3>
    ${uso}
    <div style="display:flex;flex-wrap:wrap;gap:18px 26px;margin-bottom:14px">
      ${linha('Faturamento dos clientes', money(a.fat_total), 'tudo o que esses clientes já pagaram')}
      ${linha('No funil (até 30 min)', money(a.fat_funil), num(a.upsells) + ' upsells/compras extras')}
      ${linha('Pós-funil', money(a.pos_fat), num(a.pos_qtd) + ' compras · ' + num(a.recompradores) + ' clientes')}
      ${linha('Recompra', pct(a.clientes ? a.recompradores / a.clientes : 0), a.pos_app ? num(a.pos_app) + ' pelo app' : '')}
    </div>
    ${itens}${recentes}
  </section>`;
}
