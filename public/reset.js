'use strict';
/* Reset de campanhas (Gestao de Trafego > Reset)
   Dois botoes: Desativar as campanhas do dia (pausa todas as ligadas) e Reativar as de ontem (liga as que gastaram ontem
   e estao pausadas). Valem para todos os dashes de uma vez ou para cada dash na sua gaveta. Antes de mexer, sempre abre a
   lista das campanhas para conferir. Le e mexe direto no Meta pelo token do painel (lib/reset.js). */

Object.assign(I, {
  power: '<path d="M18.36 6.64a9 9 0 11-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
});

Object.assign(PAGES, {
  reset: { title: 'Reset', icon: 'power', render: pageReset },
});

const RS = { dados: null, abertos: new Set() };
const RS_CONTA = { 1: '', 2: 'conta desativada', 3: 'pagamento pendente', 7: 'em análise', 9: 'em período de carência', 100: 'fechando', 101: 'fechada' };

const rsDinheiro = (c, moeda) => { try { return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: moeda || 'BRL' }); } catch { return (c / 100).toFixed(2); } };
const rsHora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const rsQuando = (iso) => {
  const d = new Date(iso), hoje = new Date();
  const ontem = new Date(hoje); ontem.setDate(hoje.getDate() - 1);
  const dia = d.toDateString() === hoje.toDateString() ? 'hoje' : d.toDateString() === ontem.toDateString() ? 'ontem' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `${dia} às ${rsHora(iso)}`;
};

async function pageReset(c) {
  c.innerHTML = '<div class="rs-carrega"><div class="spin"></div><span>Lendo as campanhas no Meta…</span></div>';
  RS.dados = await api('/api/reset');
  rsRender(c);
}

// contas (com campanhas) de um dash, ou de todos
function rsContas(dash) {
  const todas = RS.dados.contas;
  if (!dash) return todas;
  return dash.contas.map((id) => todas.find((x) => x.id === id)).filter(Boolean);
}
// campanhas que cada botao afeta: pausar = ligadas agora; ativar = pausadas que gastaram ontem
function rsAlvo(contas, acao) {
  return contas.map((ct) => ({ ...ct, campanhas: ct.campanhas.filter((x) => (acao === 'pausar' ? x.status === 'ACTIVE' : x.status === 'PAUSED' && x.gasto_ontem > 0)) }));
}
const rsConta = (lista) => lista.reduce((t, ct) => t + ct.campanhas.length, 0);

function rsRender(c) {
  const d = RS.dados;
  const tudo = rsContas(null);
  const nLig = rsConta(rsAlvo(tudo, 'pausar')), nOnt = rsConta(rsAlvo(tudo, 'ativar'));
  // conta que aparece em mais de um dash (o reset mexe na conta inteira)
  const donos = new Map();
  for (const ds of d.dashes) for (const id of ds.contas) donos.set(id, [...(donos.get(id) || []), ds.nome]);

  const gaveta = (ds) => {
    const cts = rsContas(ds);
    const lig = rsConta(rsAlvo(cts, 'pausar')), ont = rsConta(rsAlvo(cts, 'ativar'));
    const fora = ds.contas.filter((id) => d.fora.includes(id)).length;
    return `<details class="rs-gav" data-gav="${ds.id}" ${RS.abertos.has(ds.id) ? 'open' : ''}>
      <summary>
        ${icon('chev', 'class="rs-chev"')}
        <div class="rs-gav-tit"><b>${esc(ds.nome)}</b><span class="dim">${cts.map((x) => esc(x.nome)).join(' · ') || 'sem contas no painel'}${fora ? ` · ${fora} conta fora do painel` : ''}</span></div>
        <div class="rs-pills">
          <span class="rs-pill ${lig ? 'lig' : ''}">${lig} ligada${lig === 1 ? '' : 's'}</span>
          <span class="rs-pill ${ont ? 'ont' : ''}">${ont} de ontem pausada${ont === 1 ? '' : 's'}</span>
        </div>
        <div class="rs-gav-bt">
          <button class="btn sm rs-off" data-acao="pausar" data-dash="${ds.id}" ${lig ? '' : 'disabled'}>${icon('power')} Desativar</button>
          <button class="btn sm rs-on" data-acao="ativar" data-dash="${ds.id}" ${ont ? '' : 'disabled'}>${icon('play')} Reativar</button>
        </div>
      </summary>
      <div class="rs-corpo">
        ${cts.length ? cts.map((ct) => `
          <div class="rs-conta">
            <div class="rs-conta-h"><b>${esc(ct.nome)}</b>${RS_CONTA[ct.status_conta] ? `<span class="rs-aviso">${RS_CONTA[ct.status_conta]}</span>` : ''}${(donos.get(ct.id) || []).length > 1 ? `<span class="dim">também em ${esc(donos.get(ct.id).filter((n) => n !== ds.nome).join(', '))}</span>` : ''}</div>
            ${ct.erro ? `<div class="rs-erro">${esc(ct.erro)}</div>` : ''}
            ${ct.campanhas.length ? `<div class="rs-tab">${ct.campanhas.slice().sort((a, b) => (a.status === b.status ? b.gasto_ontem - a.gasto_ontem : a.status === 'ACTIVE' ? -1 : 1)).map((x) => `
              <div class="rs-lin"><span class="rs-dot ${x.status === 'ACTIVE' ? 'on' : ''}" title="${x.status === 'ACTIVE' ? 'Ligada' : 'Pausada'}"></span><span class="rs-nome">${esc(x.nome)}</span><span class="dim rs-gasto">${x.gasto_ontem ? 'ontem ' + rsDinheiro(x.gasto_ontem, ct.moeda) : 'não rodou ontem'}</span></div>`).join('')}</div>` : (ct.erro ? '' : '<div class="dim rs-vazio">Nenhuma campanha ligada ou pausada.</div>')}
          </div>`).join('') : '<div class="dim rs-vazio">Esse dash não tem contas conectadas ao painel. Toque em "Editar dashes".</div>'}
      </div>
    </details>`;
  };

  c.innerHTML = `
  <div class="rs">
    <div class="card rs-topo">
      <div class="rs-topo-tx">
        <h2>Reset de campanhas</h2>
        <p class="dim">Desliga as campanhas do dia e religa as que rodaram ontem, direto no Meta (não depende da UTMify). Antes de mexer, abre a lista para você conferir.</p>
      </div>
      <div class="rs-grandes">
        <button class="rs-grande off" data-acao="pausar" data-dash="" ${nLig ? '' : 'disabled'}>${icon('power')}<span><b>Desativar campanhas do dia</b><small>${nLig} ligada${nLig === 1 ? '' : 's'} agora em todos os dashes</small></span></button>
        <button class="rs-grande on" data-acao="ativar" data-dash="" ${nOnt ? '' : 'disabled'}>${icon('play')}<span><b>Reativar campanhas de ontem</b><small>${nOnt} pausada${nOnt === 1 ? '' : 's'} que rodaram ontem</small></span></button>
      </div>
      <div class="rs-rodape dim">Lido do Meta às ${rsHora(d.agora)} · <button class="rs-link" id="rsRecarrega">${icon('refresh')} Ler de novo</button></div>
    </div>
    <div class="rs-sec">
      <h3>Por dash</h3>
      <div class="row" style="gap:8px"><button class="btn sm ghost" id="rsAbreTudo">${RS.abertos.size ? 'Fechar todas' : 'Abrir todas'}</button><button class="btn sm" id="rsEditar">${icon('pen')} Editar dashes</button></div>
    </div>
    <div class="rs-gavs">${d.dashes.length ? d.dashes.map(gaveta).join('') : '<div class="card dim">Nenhum dash ainda. Toque em "Editar dashes" para criar (nome e contas de anúncio de cada oferta).</div>'}</div>
    <div class="card rs-hist">
      <h3>Histórico</h3>
      ${d.historico.length ? d.historico.map((h) => `<div class="rs-hlin"><span class="rs-pill ${h.acao === 'pausar' ? 'lig' : 'ont'}">${h.acao === 'pausar' ? 'Desativou' : 'Reativou'}</span><span>${esc(h.escopo || '')}</span><span>${h.ok} de ${h.total}${h.erros.length ? ` · <span class="neg">${h.erros.length} com erro</span>` : ''}</span><span class="dim">${rsQuando(h.created_at)}</span></div>`).join('') : '<p class="dim" style="margin:0">Nada ainda.</p>'}
    </div>
  </div>`;

  $$('.rs-gav', c).forEach((g) => g.addEventListener('toggle', () => { const id = Number(g.dataset.gav); if (g.open) RS.abertos.add(id); else RS.abertos.delete(id); $('#rsAbreTudo').textContent = RS.abertos.size ? 'Fechar todas' : 'Abrir todas'; }));
  $$('[data-acao]', c).forEach((b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); rsConfirma(b.dataset.acao, b.dataset.dash ? d.dashes.find((x) => String(x.id) === b.dataset.dash) : null); }));
  $('#rsRecarrega').onclick = () => route();
  $('#rsEditar').onclick = rsEditar;
  $('#rsAbreTudo').onclick = () => { const abrir = !RS.abertos.size; $$('.rs-gav', c).forEach((g) => { g.open = abrir; }); };
}

// Confere a lista antes de mexer: tudo marcado (no reativar, desmarca a que parou cedo ontem, provavelmente pausada de proposito)
function rsConfirma(acao, dash) {
  const alvo = rsAlvo(rsContas(dash), acao).filter((ct) => ct.campanhas.length);
  const total = rsConta(alvo);
  if (!total) return toast(acao === 'pausar' ? 'Nenhuma campanha ligada.' : 'Nenhuma campanha de ontem pausada.', 'err');
  const escopo = dash ? dash.nome : 'Todos os dashes';
  const verbo = acao === 'pausar' ? 'Desativar' : 'Reativar';
  const marcada = (x) => acao === 'pausar' || x.sugerida;
  const bg = modal(`${verbo} campanhas · ${escopo}`, `
    <p class="rs-conf-tx">${acao === 'pausar'
      ? 'Estas campanhas estão <b>ligadas agora</b> e vão ser <b>pausadas</b> no Meta:'
      : 'Estas campanhas <b>rodaram ontem</b> e estão pausadas. As marcadas vão ser <b>ligadas</b> no Meta:'}</p>
    <div class="row rs-conf-bt"><button class="btn sm ghost" data-todas>Marcar todas</button><button class="btn sm ghost" data-nenhuma>Desmarcar todas</button></div>
    <div class="rs-conf-lista">${alvo.map((ct) => `
      <div class="rs-conf-conta"><b>${esc(ct.nome)}</b>${RS_CONTA[ct.status_conta] ? ` <span class="rs-aviso">${RS_CONTA[ct.status_conta]}</span>` : ''}</div>
      ${ct.campanhas.map((x) => `<label class="rs-conf-lin"><input type="checkbox" data-conta="${esc(ct.id)}" value="${esc(x.id)}" ${marcada(x) ? 'checked' : ''}><span class="rs-nome">${esc(x.nome)}</span><span class="dim">${acao === 'ativar' ? rsDinheiro(x.gasto_ontem, ct.moeda) + ' ontem' + (!x.sugerida && x.ativa_em ? ` · parou ${rsQuando(x.ativa_em)}` : '') : x.orcamento ? rsDinheiro(x.orcamento, ct.moeda) + '/dia' : ''}</span></label>`).join('')}`).join('')}
    </div>
    ${acao === 'ativar' && alvo.some((ct) => ct.campanhas.some((x) => !x.sugerida)) ? '<p class="dim rs-conf-nota">As desmarcadas pararam antes das 20h de ontem: parece que foram pausadas de propósito. Marque se quiser ligar também.</p>' : ''}`, {
    okText: verbo, wide: true,
    onOk: async (m) => {
      const contas = {};
      let n = 0;
      $$('input[type=checkbox]:checked', m).forEach((i) => { (contas[i.dataset.conta] = contas[i.dataset.conta] || []).push(i.value); n++; });
      if (!n) throw new Error('Marque pelo menos uma campanha.');
      const ok = $('[data-ok]', m);
      ok.innerHTML = `<span class="spin sm"></span> ${acao === 'pausar' ? 'Desativando' : 'Reativando'} ${n}…`;
      let r;
      try { r = await api('/api/reset/executar', { body: { acao, escopo, contas } }); } catch (e) { ok.textContent = `${verbo} ${n}`; throw e; }
      if (r.erros.length) {
        // agrupa por conta; o erro de conta travada (pagamento pendente, restrita) vira uma frase clara
        const nomes = new Map(alvo.flatMap((ct) => ct.campanhas).map((x) => [x.id, x.nome]));
        const grupos = new Map();
        for (const e of r.erros) {
          const msg = /status da conta|account status|not eligible|qualificado para opera/i.test(e.erro)
            ? 'A conta está com pagamento pendente ou restrita, e o Meta não deixa editar nada nela. Enquanto estiver assim, ela também não veicula.' : e.erro;
          const k = e.conta + '|' + msg;
          if (!grupos.has(k)) grupos.set(k, { conta: e.conta, msg, camps: [] });
          grupos.get(k).camps.push(nomes.get(e.id) || e.id);
        }
        modal(`${r.ok} de ${r.total} ${acao === 'pausar' ? 'desativadas' : 'reativadas'}`, `<p>Estas não foram:</p><div class="rs-conf-lista">${[...grupos.values()].map((g) => `
          <div class="rs-err"><div><b>${esc(g.conta)}</b> <span class="dim">· ${g.camps.length} campanha${g.camps.length === 1 ? '' : 's'}</span></div>
          <div class="neg">${esc(g.msg)}</div><div class="dim rs-err-c">${g.camps.map(esc).join('<br>')}</div></div>`).join('')}</div>`, { hideOk: true, wide: true });
      } else toast(`${r.ok} campanha${r.ok === 1 ? '' : 's'} ${acao === 'pausar' ? 'desativada' : 'reativada'}${r.ok === 1 ? '' : 's'}.`, 'ok');
      route();
    },
  });
  const atualiza = () => { const n = $$('input[type=checkbox]:checked', bg).length; $('[data-ok]', bg).textContent = `${verbo} ${n}`; };
  $$('input[type=checkbox]', bg).forEach((i) => (i.onchange = atualiza));
  $('[data-todas]', bg).onclick = () => { $$('input[type=checkbox]', bg).forEach((i) => { i.checked = true; }); atualiza(); };
  $('[data-nenhuma]', bg).onclick = () => { $$('input[type=checkbox]', bg).forEach((i) => { i.checked = false; }); atualiza(); };
  atualiza();
}

// Editar dashes: nome e contas de cada um (como os dashboards da UTMify)
function rsEditar() {
  const d = RS.dados;
  const todas = d.todas_contas;
  let lista = d.dashes.map((x) => ({ nome: x.nome, contas: [...x.contas] }));
  const ocultas = new Set(d.ocultas || []);
  const bg = modal('Editar dashes', '<div id="rsEdLista"></div><button class="btn sm ghost" id="rsEdNovo" style="margin-top:10px">' + icon('plus') + ' Novo dash</button>' +
    `<details class="rs-ed" style="margin-top:14px"><summary><b>Fora do Reset</b><span class="dim" id="rsEdForaN">${ocultas.size} conta${ocultas.size === 1 ? '' : 's'}</span></summary>
      <p class="dim" style="margin:0 12px 8px;font-size:12.5px">Contas que você não usa mais: os botões nunca mexem nelas, nem no geral. O rastreio delas continua.</p>
      <div class="rs-ed-contas">${todas.filter((x) => x.ativa || ocultas.has(x.id)).map((x) => `<label><input type="checkbox" data-fora value="${esc(x.id)}" ${ocultas.has(x.id) ? 'checked' : ''}> ${esc(x.nome)}</label>`).join('')}</div></details>`, {
    okText: 'Salvar', wide: true,
    onOk: async () => {
      await api('/api/reset/dashes', { method: 'PUT', body: { dashes: lista, ocultas: [...ocultas] } });
      toast('Dashes salvos.', 'ok');
      route();
    },
  });
  const desenha = () => {
    $('#rsEdLista', bg).innerHTML = lista.map((ds, i) => `
      <details class="rs-ed" ${ds.novo ? 'open' : ''}>
        <summary><input class="input sm" data-nome="${i}" value="${esc(ds.nome)}" placeholder="Nome do dash"><span class="dim">${ds.contas.length} conta${ds.contas.length === 1 ? '' : 's'}</span><button class="btn sm ghost" data-tira="${i}" title="Tirar">${icon('trash')}</button></summary>
        <div class="rs-ed-contas">${[...todas.filter((x) => x.ativa || ds.contas.includes(x.id)), ...ds.contas.filter((id) => !todas.some((x) => x.id === id)).map((id) => ({ id, nome: id.replace('act_', '') + ' (fora do painel)' }))]
          .map((x) => `<label><input type="checkbox" data-d="${i}" value="${esc(x.id)}" ${ds.contas.includes(x.id) ? 'checked' : ''}> ${esc(x.nome)}</label>`).join('')}</div>
      </details>`).join('');
    $$('[data-nome]', bg).forEach((inp) => { inp.onclick = (e) => e.preventDefault(); inp.onkeydown = (e) => { if (e.key === ' ') e.stopPropagation(); }; inp.oninput = () => { lista[Number(inp.dataset.nome)].nome = inp.value; }; });
    $$('[data-tira]', bg).forEach((b) => (b.onclick = (e) => { e.preventDefault(); lista.splice(Number(b.dataset.tira), 1); desenha(); }));
    $$('input[data-d]', bg).forEach((cb) => (cb.onchange = () => {
      const ds = lista[Number(cb.dataset.d)];
      ds.contas = cb.checked ? [...new Set([...ds.contas, cb.value])] : ds.contas.filter((x) => x !== cb.value);
      cb.closest('details').querySelector('summary .dim').textContent = `${ds.contas.length} conta${ds.contas.length === 1 ? '' : 's'}`;
    }));
  };
  $$('input[data-fora]', bg).forEach((cb) => (cb.onchange = () => { if (cb.checked) ocultas.add(cb.value); else ocultas.delete(cb.value); $('#rsEdForaN', bg).textContent = `${ocultas.size} conta${ocultas.size === 1 ? '' : 's'}`; }));
  $('#rsEdNovo', bg).onclick = () => { lista.push({ nome: '', contas: [], novo: true }); desenha(); $$('[data-nome]', bg).pop()?.focus(); };
  desenha();
}
