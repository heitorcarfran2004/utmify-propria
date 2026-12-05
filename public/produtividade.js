'use strict';
/* Produtividade: tarefas do dia, agenda (calendario + proximos compromissos) e cronometro de foco.
   Tudo fica no servidor (/api/prod), para o celular e o computador verem o mesmo dia e o mesmo cronometro.
   Usa os utilitarios do app.js (api, icon, esc, toast, state, hashParams, showTip/hideTip). */

Object.assign(I, {
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  reset: '<polyline points="1 4 1 10 7 10"/><path d="M3.5 15a9 9 0 102.1-9.4L1 10"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  left: '<polyline points="15 18 9 12 15 6"/>',
  right: '<polyline points="9 18 15 12 9 6"/>',
  fechar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
});

Object.assign(PAGES, {
  produtividade: { title: 'Produtividade', icon: 'target', render: pageProdutividade },
});

const PD = { data: null, skew: 0, mesVisto: null };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const pdDia = (d) => new Date(d + 'T12:00:00Z');
const pdSoma = (d, n) => new Date(pdDia(d).getTime() + n * 86400e3).toISOString().slice(0, 10);
const pdCurta = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const pdLonga = (d) => { const x = pdDia(d); return `${SEMANA[x.getUTCDay()]}, ${x.getUTCDate()} de ${MESES[x.getUTCMonth()]}`; };
const pdHMS = (s) => { s = Math.max(0, Math.floor(s)); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((v) => String(v).padStart(2, '0')).join(':'); };
const pdHM = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };
const pdFocoAgora = () => {
  const f = PD.data?.foco;
  if (!f) return 0;
  return Number(f.seconds || 0) + (f.running_since ? Math.max(0, (Date.now() - PD.skew - Date.parse(f.running_since)) / 1000) : 0);
};

async function pdCarrega(date) {
  const d = await api('/api/prod?date=' + encodeURIComponent(date || ''));
  PD.skew = Date.now() - Date.parse(d.agora);
  PD.data = d;
  if (!PD.mesVisto || PD.mesVisto.slice(0, 7) !== d.date.slice(0, 7)) PD.mesVisto = d.date.slice(0, 7) + '-01';
  return d;
}
const pdIrPara = (date) => { location.hash = '#/produtividade' + (date && date !== PD.data?.hoje ? '?d=' + date : ''); };

async function pageProdutividade(c) {
  const d = await pdCarrega(hashParams().get('d'));
  pdRender(c, d);
}

function pdRender(c, d) {
  const feitas = d.tarefas.filter((t) => +t.done).length;
  const minPlan = d.tarefas.reduce((s, t) => s + Number(t.minutes || 0), 0);
  const ehHoje = d.date === d.hoje;
  c.innerHTML = `
  <div class="pd">
    <div class="pd-top">
      <p class="pd-frase">“a procrastinação é o que mais te distancia do seu objetivo final.”</p>
      <div class="pd-datas">
        <button class="btn ghost sm" data-ir="${pdSoma(d.date, -1)}" title="Dia anterior">${icon('left')}</button>
        <b>${ehHoje ? 'Hoje · ' + pdLonga(d.date) : pdLonga(d.date).replace(/^./, (l) => l.toUpperCase())}</b>
        <button class="btn ghost sm" data-ir="${pdSoma(d.date, 1)}" title="Próximo dia">${icon('right')}</button>
        ${ehHoje ? '' : `<button class="btn sm" data-ir="${d.hoje}">Hoje</button>`}
      </div>
    </div>

    <div class="pd-grid">
      <section class="card pd-card">
        <h3>${icon('list')} Tarefas do dia <span class="sub">${feitas} de ${d.tarefas.length} feitas${minPlan ? ' · ' + pdHM(minPlan * 60) + ' planejados' : ''}</span></h3>
        ${d.atrasadas.length ? `<div class="pd-aviso"><span>${d.atrasadas.length} ${d.atrasadas.length === 1 ? 'tarefa ficou' : 'tarefas ficaram'} para trás em dias anteriores</span><button class="btn sm pd-red" id="pdTraz">Trazer para hoje</button></div>` : ''}
        <form class="pd-add" id="pdAddTask" autocomplete="off">
          <input class="input" id="pdTaskTitle" maxlength="200" placeholder="O que você precisa fazer${ehHoje ? ' hoje' : ''}?">
          <input class="input pd-min" id="pdTaskMin" type="number" min="0" max="1440" step="5" placeholder="min" title="Minutos previstos">
          <button class="btn pd-red pd-plus" title="Adicionar tarefa">${icon('plus')}</button>
        </form>
        <div class="pd-tarefas">
          ${d.tarefas.length ? d.tarefas.map(pdTarefa).join('') : '<div class="pd-vazio">Nenhuma tarefa. Escreva a primeira acima e aperte Enter.</div>'}
        </div>
      </section>

      <section class="card pd-card">
        <h3>${icon('cal')} Agenda</h3>
        <div class="pd-agenda">
          <div class="pd-cal" id="pdCal">${pdCalendario(d)}</div>
          <div class="pd-prox">
            <div class="pd-rot">Compromissos de ${ehHoje ? 'hoje' : pdCurta(d.date)}</div>
            ${pdEventos(d.eventos.filter((e) => e.date === d.date), false) || '<div class="pd-vazio sm">Nada marcado neste dia.</div>'}
            <div class="pd-rot">Próximos</div>
            ${pdEventos(d.proximos.filter((e) => e.date !== d.date || !ehHoje).slice(0, 6), true) || '<div class="pd-vazio sm">Nenhum compromisso pela frente.</div>'}
          </div>
        </div>
        <form class="pd-add pd-add-ev" id="pdAddEv" autocomplete="off">
          <input class="input" id="pdEvTitle" maxlength="200" placeholder="Novo compromisso">
          <input class="input" id="pdEvDate" type="date" value="${d.date}">
          <input class="input" id="pdEvTime" type="time">
          <button class="btn pd-red pd-plus" title="Marcar compromisso">${icon('plus')}</button>
        </form>
      </section>
    </div>

    <section class="card pd-card pd-foco">
      <div class="pd-foco-main">
        <div class="pd-rot">Cronômetro de foco${ehHoje ? '' : ' · ' + pdCurta(d.date)}</div>
        <input class="input pd-label" id="pdLabel" maxlength="200" placeholder="No que você vai focar agora?" value="${esc(d.foco.label)}">
        <div class="pd-relogio ${d.foco.running_since ? 'on' : ''}" id="pdRelogio">${pdHMS(pdFocoAgora())}</div>
        <div class="pd-btns">
          ${d.foco.running_since
    ? `<button class="btn pd-red" data-foco="pausar">${icon('pause')} Pausar</button>`
    : `<button class="btn pd-red" data-foco="iniciar">${icon('play')} ${d.foco.seconds ? 'Continuar' : 'Iniciar'}</button>`}
          <button class="btn" data-foco="zerar" ${d.foco.seconds || d.foco.running_since ? '' : 'disabled'}>${icon('reset')} Zerar</button>
        </div>
      </div>
      <div class="pd-semana">
        <div class="pd-rot">Foco nos últimos 7 dias</div>
        <div class="pd-barras" id="pdBarras">${pdBarras(d)}</div>
        <div class="pd-resumo">
          <div><b id="pdFocoHoje">${pdHM(pdFocoAgora())}</b><span>de foco ${ehHoje ? 'hoje' : 'no dia'}</span></div>
          <div><b>${pdHM(d.dias.reduce((s, x) => s + x.foco, 0))}</b><span>na semana</span></div>
          <div><b>${d.dias.reduce((s, x) => s + x.feitas, 0)}/${d.dias.reduce((s, x) => s + x.tarefas, 0)}</b><span>tarefas feitas na semana</span></div>
        </div>
      </div>
    </section>
  </div>`;

  pdLiga(c, d);
  // relogio ao vivo (o route() limpa state.timer ao trocar de pagina)
  clearInterval(state.timer);
  if (d.foco.running_since) {
    state.timer = setInterval(() => {
      const el = $('#pdRelogio');
      if (!el) return clearInterval(state.timer);
      const s = pdFocoAgora();
      el.textContent = pdHMS(s);
      const h = $('#pdFocoHoje'); if (h) h.textContent = pdHM(s);
    }, 1000);
  }
}

function pdTarefa(t) {
  const feita = +t.done;
  return `<div class="pd-tarefa ${feita ? 'feita' : ''}" data-id="${t.id}">
    <button class="pd-check" data-acao="feita" title="${feita ? 'Desmarcar' : 'Marcar como feita'}">${feita ? icon('check') : ''}</button>
    <span class="pd-titulo">${esc(t.title)}</span>
    ${+t.minutes ? `<span class="pd-tempo">${pdHM(t.minutes * 60)}</span>` : ''}
    ${feita ? '' : `<button class="btn ghost sm" data-acao="focar" title="Focar nesta tarefa agora">${icon('play')}</button>`}
    <button class="btn ghost sm" data-acao="editar" title="Editar">${icon('pen')}</button>
    <button class="btn ghost sm" data-acao="amanha" title="Passar para amanhã">${icon('right')}</button>
    <button class="btn ghost sm pd-del" data-acao="apagar" title="Apagar">${icon('trash')}</button>
  </div>`;
}

// troca a linha da tarefa por campos de texto e minutos; Enter salva, Esc cancela
function pdEditaTarefa(linha, t, tenta, volta) {
  if (!linha || linha.classList.contains('editando')) return;
  linha.classList.add('editando');
  linha.innerHTML = `<input class="input sm pd-ed-tit" maxlength="200" value="${esc(t.title)}">
    <input class="input sm pd-ed-min" type="number" min="0" max="1440" placeholder="min" value="${+t.minutes || ''}">
    <button class="btn sm pd-red" data-ed="ok" title="Salvar">${icon('check')}</button>
    <button class="btn ghost sm" data-ed="cancela" title="Cancelar">${icon('fechar')}</button>`;
  const tit = $('.pd-ed-tit', linha), min = $('.pd-ed-min', linha);
  const salva = () => {
    const title = tit.value.trim();
    if (!title) return tit.focus();
    tenta(() => api('/api/prod/tarefas/' + t.id, { method: 'PUT', body: { title, minutes: min.value || 0 } }))();
  };
  $('[data-ed=ok]', linha).onclick = salva;
  $('[data-ed=cancela]', linha).onclick = volta;
  [tit, min].forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); salva(); }
    if (e.key === 'Escape') volta();
  }));
  tit.focus(); tit.select();
}

function pdEventos(lista, comData) {
  return lista.map((e) => `<div class="pd-ev" data-ev="${e.id}">
    <span class="pd-ev-hora">${comData ? pdCurta(e.date) + (e.time ? ' ' + e.time : '') : e.time || 'dia todo'}</span>
    <span class="pd-ev-tit">${esc(e.title)}</span>
    <button class="btn ghost sm pd-del" data-apaga-ev="${e.id}" title="Apagar">${icon('trash')}</button>
  </div>`).join('');
}

function pdCalendario(d) {
  const ini = PD.mesVisto;
  const x = pdDia(ini);
  const ano = x.getUTCFullYear(), mes = x.getUTCMonth();
  const diasMes = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const vazio = x.getUTCDay();
  const comEvento = new Set(d.eventos.map((e) => e.date));
  const mesDosEventos = d.date.slice(0, 7) === ini.slice(0, 7);
  let cel = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((l) => `<span class="pd-cal-sem">${l}</span>`).join('');
  for (let i = 0; i < vazio; i++) cel += '<span></span>';
  for (let n = 1; n <= diasMes; n++) {
    const dia = `${ini.slice(0, 8)}${String(n).padStart(2, '0')}`;
    const cls = [dia === d.date ? 'sel' : '', dia === d.hoje ? 'hoje' : '', mesDosEventos && comEvento.has(dia) ? 'ev' : ''].join(' ');
    cel += `<button class="pd-cal-dia ${cls}" data-ir="${dia}">${n}</button>`;
  }
  const mesAnt = new Date(Date.UTC(ano, mes - 1, 1)).toISOString().slice(0, 10);
  const mesSeg = new Date(Date.UTC(ano, mes + 1, 1)).toISOString().slice(0, 10);
  return `<div class="pd-cal-top"><button class="btn ghost sm" data-mes="${mesAnt}">${icon('left')}</button><b>${MESES[mes]} ${ano}</b><button class="btn ghost sm" data-mes="${mesSeg}">${icon('right')}</button></div>
    <div class="pd-cal-grade">${cel}</div>`;
}

function pdBarras(d) {
  const max = Math.max(3600, ...d.dias.map((x) => x.foco));
  return d.dias.map((x) => {
    const h = Math.round((x.foco / max) * 100);
    const dow = SEMANA[pdDia(x.date).getUTCDay()].slice(0, 3);
    return `<div class="pd-barra ${x.date === d.date ? 'sel' : ''}" data-ir="${x.date}" data-tip="${esc(`${pdCurta(x.date)}: ${pdHM(x.foco)} de foco · ${x.feitas}/${x.tarefas} tarefas`)}">
      <div class="pd-barra-col"><div style="height:${x.foco ? Math.max(4, h) : 0}%"></div></div>
      <span>${dow}</span></div>`;
  }).join('');
}

function pdLiga(c, d) {
  const recarrega = async (focar) => {
    const nd = await pdCarrega(d.date);
    pdRender(c, nd);
    if (focar) $(focar)?.focus();
  };
  const tenta = (fn, focar) => async (...a) => { try { await fn(...a); await recarrega(focar); } catch (e) { toast(e.message, 'err'); } };

  c.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => pdIrPara(b.dataset.ir)));
  c.querySelectorAll('[data-mes]').forEach((b) => b.addEventListener('click', () => { PD.mesVisto = b.dataset.mes; $('#pdCal').innerHTML = pdCalendario(d); pdLiga($('#pdCal'), d); }));
  if (c !== $('#pdCal')) {
    c.querySelectorAll('[data-tip]').forEach((b) => { b.addEventListener('mousemove', (e) => showTip(e, esc(b.dataset.tip))); b.addEventListener('mouseleave', hideTip); });
  } else return;

  $('#pdAddTask').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#pdTaskTitle').value.trim();
    if (!title) return $('#pdTaskTitle').focus();
    tenta(() => api('/api/prod/tarefas', { body: { title, minutes: $('#pdTaskMin').value, date: d.date } }), '#pdTaskTitle')();
  });
  $('#pdTraz')?.addEventListener('click', tenta(() => api('/api/prod/atrasadas', { method: 'POST', body: {} })));

  c.querySelectorAll('.pd-tarefa [data-acao]').forEach((b) => b.addEventListener('click', () => {
    const id = b.closest('.pd-tarefa').dataset.id;
    const t = d.tarefas.find((x) => String(x.id) === id);
    const acao = b.dataset.acao;
    if (acao === 'feita') tenta(() => api('/api/prod/tarefas/' + id, { method: 'PUT', body: { done: !+t.done } }))();
    if (acao === 'apagar') tenta(() => api('/api/prod/tarefas/' + id, { method: 'DELETE' }))();
    if (acao === 'amanha') {
      const dia = pdSoma(d.date, 1);
      tenta(async () => { await api('/api/prod/tarefas/' + id, { method: 'PUT', body: { date: dia } }); toast('Tarefa passada para ' + pdCurta(dia) + '.'); })();
    }
    if (acao === 'editar') pdEditaTarefa(b.closest('.pd-tarefa'), t, tenta, () => pdRender(c, d));
    if (acao === 'focar') tenta(async () => {
      if (d.foco.running_since) await api('/api/prod/foco', { body: { date: d.date, acao: 'pausar' } });
      await api('/api/prod/foco', { body: { date: d.date, acao: 'iniciar', label: t.title } });
    })();
  }));

  $('#pdAddEv').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#pdEvTitle').value.trim();
    if (!title) return $('#pdEvTitle').focus();
    tenta(() => api('/api/prod/agenda', { body: { title, date: $('#pdEvDate').value, time: $('#pdEvTime').value } }), '#pdEvTitle')();
  });
  c.querySelectorAll('[data-apaga-ev]').forEach((b) => b.addEventListener('click', tenta(() => api('/api/prod/agenda/' + b.dataset.apagaEv, { method: 'DELETE' }))));

  c.querySelectorAll('[data-foco]').forEach((b) => b.addEventListener('click', tenta(() => api('/api/prod/foco', { body: { date: d.date, acao: b.dataset.foco, label: $('#pdLabel').value } }))));
  // trocar o rotulo com o cronometro parado so guarda no proximo Iniciar; rodando, guarda ao sair do campo
  $('#pdLabel').addEventListener('change', () => {
    if (d.foco.running_since) api('/api/prod/foco', { body: { date: d.date, acao: 'iniciar', label: $('#pdLabel').value } }).catch((e) => toast(e.message, 'err'));
  });
}
