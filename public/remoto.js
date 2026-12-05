'use strict';
/* Acesso Remoto (QG): conversas do Claude Code do PC e Tela ao vivo, pelo celular.
   O PC roda o agente (agente/acesso-remoto.cjs); esta pagina fala so com o painel (/api/remoto),
   que guarda os comandos para o agente buscar. Usa os utilitarios do app.js (api, icon, esc, toast, modal, state). */

Object.assign(I, {
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  chat: '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  kbd: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><line x1="12" y1="7" x2="12" y2="11"/>',
  up: '<polyline points="18 15 12 9 6 15"/>',
  dn: '<polyline points="6 9 12 15 18 9"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  tool: '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>',
  swipe: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><path d="M8 11h6M11 8v6"/>',
  clip: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/>',
  arq: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  xis: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 01-14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/>',
  alerta: '<path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  ext: '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
});

Object.assign(PAGES, {
  remoto: { title: 'Acesso Remoto', icon: 'monitor', render: pageRemoto },
});

const RM = { d: null, sid: '', view: 'conversas', filtro: 'todas', busca: '', dados: null, skew: 0, chaveChat: '', chaveLista: '', telaAt: '', modo: 'esq', zoom: 1, ultimoXY: null, gen: 0, novaPendente: null, grav: null, descartados: new Set(), anexos: [], dita: null };
const SENSIVEL = /\b(compr|pag[aou]|pagamento|public|apag|delet|exclu|remov|sub(ir|a|indo)\b|ativ|transfer|saque|sacar|reembols|deploy|push)/i;

const rmAgo = (iso) => {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((Date.now() - RM.skew - Date.parse(iso)) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} d`;
};
const rmIniciais = (t) => (String(t || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase();
const rmStatus = { disponivel: ['Disponível', 'ok'], trabalhando: ['Trabalhando', 'run'], enviando: ['Enviando', 'run'] };

// markdown bem simples para as respostas do Claude (o texto ja chega escapado)
function rmMd(t) {
  const blocos = String(t || '').split(/```/);
  return blocos.map((b, i) => {
    if (i % 2) return `<pre>${esc(b.replace(/^\w*\n/, ''))}</pre>`;
    return esc(b)
      .replace(/^#{1,4} (.+)$/gm, '<b>$1</b>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\n/g, '<br>');
  }).join('');
}

async function rmCarrega() {
  const p = new URLSearchParams();
  if (RM.d) p.set('d', RM.d);
  if (RM.sid) p.set('sid', RM.sid);
  const d = await api('/api/remoto?' + p);
  RM.skew = Date.now() - Date.parse(d.agora);
  RM.dados = d;
  if (d.aparelho) RM.d = d.aparelho.id;
  // conversa nova criada pelo celular: assim que o Claude der o id, abre ela
  if (RM.novaPendente) {
    const e = (d.envios || []).find((x) => x.id === RM.novaPendente);
    if (e?.resultado?.sid) { RM.sid = e.resultado.sid; RM.novaPendente = null; rmUrl(); }
  }
  return d;
}
function rmUrl() {
  const p = new URLSearchParams();
  if (RM.view === 'tela') p.set('v', 'tela');
  if (RM.sid && RM.view !== 'tela') p.set('c', RM.sid);
  history.replaceState(null, '', '#/remoto' + (p.toString() ? '?' + p : ''));
}

async function pageRemoto(c) {
  const hp = new URLSearchParams(location.hash.split('?')[1] || '');
  RM.view = hp.get('v') === 'tela' ? 'tela' : 'conversas';
  RM.sid = hp.get('c') || RM.sid || '';
  RM.chaveChat = ''; RM.chaveLista = ''; RM.telaAt = '';
  const gen = ++RM.gen;
  const d = await rmCarrega();
  if (!d.aparelhos.length) { c.innerHTML = rmSemAgente(); return; }
  c.innerHTML = `<div class="rm">
    <div class="card rm-topo" id="rmTopo"></div>
    <div class="rm-abas">
      <div class="seg" id="rmAbas"><button data-v="conversas">${icon('chat')} Conversas</button><button data-v="tela">${icon('monitor')} Tela ao vivo</button></div>
      <span class="dim rm-dica" id="rmDica"></span>
    </div>
    <div id="rmCorpo"></div>
  </div>`;
  $$('#rmAbas button').forEach((b) => (b.onclick = () => { RM.view = b.dataset.v; rmUrl(); rmTopo(); rmMontaCorpo(); }));
  rmTopo();
  rmMontaCorpo();
  clearInterval(state.timer);
  state.timer = setInterval(async () => {
    if (gen !== RM.gen || !$('#rmCorpo')) return clearInterval(state.timer);
    try { await rmCarrega(); rmTopo(); if (RM.view === 'conversas') { rmLista(); rmChat(); } } catch { /* proxima */ }
  }, 2000);
}

function rmSemAgente() {
  return `<div class="card empty rm-vazio">${icon('monitor')}<h4>Nenhum PC conectado ainda</h4>
    <p>O acesso remoto precisa do agente rodando no seu computador. Na pasta do painel, rode uma vez:</p>
    <pre>node agente/instalar.cjs</pre>
    <p class="dim">Ele usa o token da API (Configurações) e abre sozinho quando o Windows liga. Depois, esta página mostra as conversas do Claude e a tela do PC.</p></div>`;
}

function rmTopo() {
  const d = RM.dados, a = d.aparelho;
  if (!a || !$('#rmTopo')) return;
  const mons = a.info?.monitores || [];
  $('#rmTopo').innerHTML = `
    <div class="rm-pc">
      <span class="rm-dot ${a.online ? 'on' : ''}"></span>
      <div><b>${esc(a.nome)}</b><span class="dim">${a.online ? 'Online' : 'Offline'} · visto ${rmAgo(a.visto)}${a.info?.claude === false ? ' · Claude não encontrado' : ''}</span></div>
      ${d.aparelhos.length > 1 ? `<select class="input sm" id="rmAparelho">${d.aparelhos.map((x) => `<option value="${x.id}" ${x.id === a.id ? 'selected' : ''}>${esc(x.nome)}${x.online ? '' : ' (offline)'}</option>`).join('')}</select>` : ''}
    </div>
    <div class="rm-ajustes">
      <label class="rm-aj" title="Enquanto o agente roda, o PC não suspende sozinho por inatividade. A tela pode apagar normalmente."><label class="switch"><input type="checkbox" id="rmAcordado" ${a.acordado ? 'checked' : ''}><span></span></label> Manter acordado</label>
      ${RM.view === 'tela' && mons.length > 1 ? `<select class="input sm" id="rmMonitor" title="Tela que aparece na Tela ao vivo">${mons.map((m, i) => `<option value="${i}" ${a.monitor === i ? 'selected' : ''}>Tela ${i + 1}${m.principal ? ' (principal)' : ''} · ${m.w}×${m.h}</option>`).join('')}</select>` : ''}
      ${RM.view === 'tela' ? '' : '<!--'}<select class="input sm" id="rmQual" title="Qualidade da imagem"><option value="40" ${a.qualidade <= 45 ? 'selected' : ''}>Imagem leve</option><option value="55" ${a.qualidade > 45 && a.qualidade < 70 ? 'selected' : ''}>Imagem normal</option><option value="75" ${a.qualidade >= 70 ? 'selected' : ''}>Imagem nítida</option></select>${RM.view === 'tela' ? '' : '-->'}
    </div>`;
  if (!a.online) $('#rmDica').textContent = 'O PC não responde: pode estar suspenso, desligado ou sem internet.';
  else $('#rmDica').textContent = '';
  $('#rmAparelho') && ($('#rmAparelho').onchange = async (e) => { RM.d = Number(e.target.value); RM.sid = ''; await rmCarrega(); rmTopo(); rmMontaCorpo(); });
  const aj = async (body) => { try { await api('/api/remoto/ajustes', { body: { d: a.id, ...body } }); toast('Ajuste enviado ao PC.', 'ok'); } catch (e) { toast(e.message, 'err'); } };
  $('#rmAcordado').onchange = (e) => aj({ acordado: e.target.checked });
  $('#rmMonitor') && ($('#rmMonitor').onchange = (e) => aj({ monitor: Number(e.target.value) }));
  $('#rmQual') && ($('#rmQual').onchange = (e) => aj({ qualidade: Number(e.target.value) }));
  $$('#rmAbas button').forEach((b) => b.classList.toggle('on', b.dataset.v === RM.view));
}

function rmMontaCorpo() {
  $$('#rmAbas button').forEach((b) => b.classList.toggle('on', b.dataset.v === RM.view));
  RM.chaveChat = ''; RM.chaveLista = '';
  if (RM.view === 'tela') return rmTela();
  $('#rmCorpo').innerHTML = `<div class="rm-conv ${RM.sid ? 'com-chat' : ''}" id="rmConv">
    <aside class="card rm-lista">
      <button class="btn rm-red" id="rmNova">${icon('plus')} Nova conversa no PC</button>
      <div class="rm-busca">${icon('search')}<input class="input" id="rmBusca" placeholder="Pesquisar conversas" value="${esc(RM.busca)}"></div>
      <div class="seg rm-filtros" id="rmFiltros"><button data-f="todas">Todas</button><button data-f="trabalhando">Trabalhando</button><button data-f="disponivel">Disponíveis</button></div>
      <div class="rm-itens" id="rmItens"></div>
    </aside>
    <section class="card rm-chat" id="rmChat"></section>
  </div>`;
  $('#rmBusca').oninput = (e) => { RM.busca = e.target.value; RM.chaveLista = ''; rmLista(); };
  $$('#rmFiltros button').forEach((b) => (b.onclick = () => { RM.filtro = b.dataset.f; RM.chaveLista = ''; rmLista(); }));
  $('#rmNova').onclick = rmNovaConversa;
  rmLista();
  rmChat();
}

function rmLista() {
  const el = $('#rmItens');
  if (!el) return;
  const a = RM.dados.aparelho;
  let cs = a.conversas || [];
  if (RM.filtro !== 'todas') cs = cs.filter((x) => (RM.filtro === 'disponivel' ? x.status === 'disponivel' : x.status !== 'disponivel'));
  const q = normNome(RM.busca);
  if (q) cs = cs.filter((x) => normNome(x.titulo + ' ' + x.projeto + ' ' + x.ultimo).includes(q));
  $$('#rmFiltros button').forEach((b) => b.classList.toggle('on', b.dataset.f === RM.filtro));
  const chave = JSON.stringify([cs, RM.sid, Math.floor(Date.now() / 30000)]);
  if (chave === RM.chaveLista) return;
  RM.chaveLista = chave;
  el.innerHTML = cs.length ? cs.map((x) => {
    const [st, cls] = rmStatus[x.status] || rmStatus.disponivel;
    return `<button class="rm-item ${x.sid === RM.sid ? 'on' : ''}" data-sid="${esc(x.sid)}">
      <span class="rm-ini">${esc(rmIniciais(x.titulo))}</span>
      <span class="rm-item-txt"><b>${esc(x.titulo)}</b><span class="dim">${esc(x.projeto)}</span></span>
      <span class="rm-item-dir"><span class="dim">${rmAgo(x.mtime)}</span><span class="rm-st ${cls}">${st}</span></span>
    </button>`;
  }).join('') : `<div class="pd-vazio">${a.conversas_em ? 'Nenhuma conversa encontrada.' : 'Esperando o PC mandar a lista…'}</div>`;
  $$('.rm-item', el).forEach((b) => (b.onclick = () => { RM.sid = b.dataset.sid; RM.chaveChat = ''; RM.chaveLista = ''; rmUrl(); $('#rmConv').classList.add('com-chat'); rmLista(); rmChat(); rmCarrega().then(() => { rmChat(); }).catch(() => {}); }));
}

function rmConversaAtual() { return (RM.dados.aparelho.conversas || []).find((x) => x.sid === RM.sid) || null; }

function rmChat() {
  const el = $('#rmChat');
  if (!el) return;
  const d = RM.dados;
  if (!RM.sid && !RM.novaPendente) {
    if (RM.chaveChat !== 'vazio') { RM.chaveChat = 'vazio'; el.innerHTML = `<div class="rm-chat-vazio">${icon('chat')}<p>Escolha uma conversa à esquerda</p></div>`; }
    return;
  }
  const conv = rmConversaAtual();
  const tr = d.conversa;
  const meus = (d.envios || []).filter((e) => (RM.sid && (e.pedido.sid === RM.sid || e.resultado?.sid === RM.sid)) || e.id === RM.novaPendente);
  // envio que ainda nao apareceu no texto da conversa (rodando, ou terminou depois da ultima leitura)
  const pendentes = meus.filter((e) => !RM.descartados.has(e.id)).filter((e) => e.resultado?.confirmar || e.status === 'rodando' || e.status === 'novo' || (tr && e.atualizado > tr.mtime) || (!tr && e.status !== 'ok') || (e.status === 'erro' && Date.now() - Date.parse(e.atualizado) < 10 * 60e3)).reverse();
  const chave = JSON.stringify([RM.sid, tr?.chave, pendentes.map((e) => [e.id, e.status, e.resultado?.linhas?.length, !!e.resultado?.final, e.resultado?.fase, e.pedido.texto]), conv?.status, d.aparelho.online, !!RM.grav, RM.anexos.map((x) => x.id).join()]);
  if (chave === RM.chaveChat) return;
  const msgsEl = $('.rm-msgs', el);
  const noFim = !msgsEl || msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 80;
  const rascunho = $('#rmTexto')?.value || '';
  const foco = document.activeElement?.id === 'rmTexto';
  RM.chaveChat = chave;
  const [st, cls] = rmStatus[conv?.status] || ['', ''];
  const linha = (m) => m.q === 'ferramenta'
    ? `<div class="rm-ferr">${icon('tool')} ${esc(m.t)}${m.n > 1 ? ` <span class="dim">+${m.n - 1}</span>` : ''}</div>`
    : `<div class="rm-msg ${m.q === 'eu' ? 'eu' : 'cl'}"><div class="rm-bolha">${m.q === 'eu' ? esc(m.t).replace(/\n/g, '<br>') : rmMd(m.t)}</div>${m.em ? `<span class="rm-hora">${new Date(m.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>` : ''}</div>`;
  const blocoEnvio = (e) => {
    const r = e.resultado || {};
    const rodando = e.status === 'rodando' || e.status === 'novo';
    const txt = e.pedido.texto || r.transcricao || '';
    const bolha = !e.pedido.voz && !txt ? '' : e.pedido.voz
      ? `<div class="rm-bolha rm-voz"><span class="rm-voz-cab">${icon('mic')} Áudio${e.pedido.dur ? ' · ' + rmDur(e.pedido.dur) : ''}</span>${txt ? `<span class="rm-voz-txt">${esc(txt).replace(/\n/g, '<br>')}</span>` : ''}</div>`
      : `<div class="rm-bolha">${esc(txt).replace(/\n/g, '<br>')}</div>`;
    const nomes = (e.pedido.anexos && e.pedido.anexos.length ? e.pedido.anexos.map((x) => x.nome) : (e.pedido.caminhos || []).map((c) => c.split(/[\\/]/).pop()));
    const clips = nomes.length ? `<div class="rm-anx-env">${nomes.map((n) => `<span>${icon('clip')} ${esc(n)}</span>`).join('')}</div>` : '';
    return `<div class="rm-msg eu">${bolha}${clips}<span class="rm-hora">do celular · ${rmAgo(e.criado)}</span></div>
      ${(r.linhas || []).map(linha).join('')}
      ${rodando ? `<div class="rm-rodando"><div class="spin sm"></div> ${e.status === 'novo' ? 'Esperando o PC pegar a mensagem…' : r.fase === 'transcrevendo' ? 'Transcrevendo o áudio no PC…' : 'O Claude está trabalhando no PC…'} <button class="btn ghost sm" data-parar="${e.id}">${icon('stop')} Parar</button></div>` : ''}
      ${r.confirmar ? `<div class="rm-confirma"><span>${icon('alerta')} O áudio fala em <b>${esc(r.palavra || '')}…</b> (compra, pagamento, publicação, apagar ou subir algo). Mandar para o Claude?</span><div class="rm-confirma-bt"><button class="btn ghost sm" data-conf-nao="${e.id}">Descartar</button><button class="btn rm-red sm" data-conf-sim="${e.id}">Enviar</button></div></div>` : ''}
      ${r.final && !r.final.ok ? `<div class="rm-erro">${esc(r.final.texto || 'Deu erro.')}</div>` : ''}
      ${e.status === 'erro' && r.erro ? `<div class="rm-erro">${esc(r.erro)}</div>` : ''}`;
  };
  const ocupado = meus.some((e) => e.status === 'rodando' || e.status === 'novo');
  el.innerHTML = `
    <div class="rm-chat-topo">
      <button class="btn ghost sm rm-voltar" id="rmVoltar">${icon('left')}</button>
      <div class="rm-chat-tit"><b>${esc(conv?.titulo || (RM.novaPendente ? 'Nova conversa' : 'Conversa'))}</b><span class="dim">${esc(conv?.projeto || '')}${conv ? ' · ' + rmAgo(conv.mtime) : ''}</span></div>
      ${st ? `<span class="rm-st ${cls}">${st}</span>` : ''}
    </div>
    <div class="rm-msgs" id="rmMsgs">
      ${tr ? (tr.msgs.length ? tr.msgs.map(linha).join('') : '<div class="pd-vazio">Conversa vazia.</div>') : RM.novaPendente ? '' : `<div class="rm-carregando"><div class="spin"></div><span>${d.aparelho.online ? 'Buscando a conversa no PC…' : 'O PC está offline.'}</span></div>`}
      ${pendentes.map(blocoEnvio).join('')}
    </div>
    ${RM.anexos.length ? `<div class="rm-anx">${RM.anexos.map((x) => `<div class="rm-anx-it" title="${esc(x.nome)}">${x.url ? `<img src="${x.url}" alt="">` : `<span class="rm-anx-ico">${icon('arq')}</span>`}<span class="rm-anx-nome">${esc(x.nome)}<small>${rmTam(x.tam)}</small></span><button type="button" class="rm-anx-x" data-tira="${x.id}" title="Tirar">${icon('xis')}</button></div>`).join('')}</div>` : ''}
    <form class="rm-envio ${RM.grav ? 'gravando' : ''} ${RM_DITADO ? 'pode-ditar' : ''} ${RM.dita ? 'ditando' : ''}" id="rmEnvio">
      ${RM.grav
        ? `<button type="button" class="btn ghost" id="rmGravX" title="Descartar o áudio">${icon('trash')}</button>
           <div class="rm-grav"><span class="rm-grav-pt"></span><b id="rmGravT">${rmDur((Date.now() - RM.grav.inicio) / 1000)}</b><span class="dim">Gravando…</span></div>`
        : `<button type="button" class="btn ghost rm-clip" id="rmClip" ${ocupado ? 'disabled' : ''} title="Anexar foto ou arquivo">${icon('clip')}</button>
           <input type="file" id="rmArq" multiple hidden>
           <textarea class="input" id="rmTexto" rows="1" placeholder="${RM.dita ? 'Pode falar…' : ocupado ? 'Espere o Claude terminar…' : RM_DITADO ? 'Escreva ou toque no microfone e fale…' : 'Mensagem ou áudio para o Claude…'}"></textarea>
           <button type="button" class="btn ghost rm-mic" id="rmMic" ${ocupado && !RM_DITADO ? 'disabled' : ''} title="${RM_DITADO ? (RM.dita ? 'Parar o ditado' : 'Falar (o texto aparece enquanto você fala)') : 'Gravar áudio'}">${icon('mic')}</button>`}
      <button class="btn rm-red" id="rmEnviar" ${ocupado && !RM.grav ? 'disabled' : ''} title="Enviar">${icon('send')}</button>
    </form>`;
  const ta = $('#rmTexto');
  if (ta) {
    ta.value = rascunho;
    // com texto mostra o enviar; vazio mostra o microfone (igual ao WhatsApp)
    const ajusta = () => { ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; $('#rmEnvio').classList.toggle('com-texto', !!ta.value.trim() || RM.anexos.length > 0); };
    ta.oninput = ajusta; ajusta();
    if (foco) ta.focus();
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); $('#rmEnvio').requestSubmit(); } };
    // com ditado do navegador: o microfone escreve na caixa enquanto voce fala; sem ele: grava audio e o PC transcreve
    $('#rmMic').onclick = () => { if (RM_DITADO) rmDitado(); else if (!ocupado) rmGravar(conv); };
    $('#rmClip').onclick = () => $('#rmArq').click();
    $('#rmArq').onchange = (e) => { rmAnexa([...e.target.files]); e.target.value = ''; };
    // print colado (Ctrl+V) no computador tambem vira anexo
    ta.onpaste = (e) => { const fs2 = [...(e.clipboardData?.files || [])]; if (fs2.length) { e.preventDefault(); rmAnexa(fs2); } };
  } else {
    $('#rmGravX').onclick = () => rmGravParar(false);
  }
  $('#rmEnvio').onsubmit = (e) => { e.preventDefault(); if (RM.grav) rmGravParar(true); else if (!ocupado) { rmDitadoPara(); rmEnviar(ta.value, conv); } };
  $$('[data-tira]', el).forEach((b) => (b.onclick = () => { const i = RM.anexos.findIndex((x) => x.id === Number(b.dataset.tira)); if (i >= 0) { if (RM.anexos[i].url) URL.revokeObjectURL(RM.anexos[i].url); RM.anexos.splice(i, 1); } RM.chaveChat = ''; rmChat(); }));
  $$('[data-conf-nao]', el).forEach((b) => (b.onclick = () => { RM.descartados.add(Number(b.dataset.confNao)); RM.chaveChat = ''; rmChat(); }));
  $$('[data-conf-sim]', el).forEach((b) => (b.onclick = async () => {
    const e = (d.envios || []).find((x) => x.id === Number(b.dataset.confSim));
    if (!e) return;
    RM.descartados.add(e.id);
    await rmEnviar(e.pedido.texto || e.resultado?.transcricao, conv, null, true, e.resultado?.pedido?.caminhos || e.pedido.caminhos);
  }));
  $('#rmVoltar').onclick = () => { RM.sid = ''; RM.novaPendente = null; rmUrl(); $('#rmConv').classList.remove('com-chat'); RM.chaveLista = ''; rmLista(); rmChat(); };
  $$('[data-parar]', el).forEach((b) => (b.onclick = async () => { b.disabled = true; try { await api('/api/remoto/comando', { body: { d: RM.d, tipo: 'parar', dados: { id: Number(b.dataset.parar) } } }); toast('Pedido para parar enviado.', 'ok'); } catch (er) { toast(er.message, 'err'); } }));
  const m = $('#rmMsgs');
  if (noFim) m.scrollTop = m.scrollHeight;
  else if (msgsEl) m.scrollTop = msgsEl.scrollTop;
}

function rmConfirma(titulo, html, okTxt) {
  return new Promise((ok) => {
    let feito = false;
    const bg = modal(titulo, html, { okText: okTxt, onOk: () => { feito = true; ok(true); } });
    new MutationObserver((_, o) => { if (!bg.isConnected) { o.disconnect(); if (!feito) ok(false); } }).observe(document.body, { childList: true });
  });
}

async function rmEnviar(texto, conv, cwd, jaConfirmado, caminhos) {
  texto = String(texto || '').trim();
  const anexos = cwd || caminhos ? [] : RM.anexos; // "Nova conversa" (com pasta) e a confirmacao do audio nao levam os anexos da caixa
  if (!texto && !anexos.length) return;
  if (!jaConfirmado && SENSIVEL.test(texto) && !(await rmConfirma('Confirmar ação sensível', `<p>A mensagem fala em <b>${esc(texto.match(SENSIVEL)[0])}…</b> (compra, pagamento, publicação, apagar ou subir algo). Enviar mesmo assim?</p><blockquote class="rm-cit">${esc(texto.slice(0, 400))}</blockquote>`, 'Enviar'))) return;
  if (conv?.status === 'trabalhando' && !(await rmConfirma('Essa conversa está trabalhando no PC', '<p>O Claude está mexendo nessa conversa no computador agora. Se mandar, a mensagem roda em paralelo, numa cópia sem tela. Mandar mesmo assim?</p>', 'Mandar'))) return;
  const btn = $('#rmEnviar');
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/remoto/comando', { body: { d: RM.d, tipo: 'enviar', dados: { sid: conv ? RM.sid : null, cwd: cwd || conv?.cwd || null, texto, anexos: anexos.map(({ nome, tipo, dados }) => ({ nome, tipo, dados })), caminhos: caminhos || undefined } } });
    if (!conv) { RM.sid = ''; RM.novaPendente = r.id; }
    if ($('#rmTexto')) $('#rmTexto').value = '';
    if (anexos.length) rmLimpaAnexos();
    RM.chaveChat = '';
    await rmCarrega();
    rmChat();
  } catch (e) { toast(e.message, 'err'); if (btn) btn.disabled = false; }
}

/* ---------- ditado ao vivo ----------
   Usa o reconhecimento de voz do proprio navegador (Chrome no Android e no PC, Edge, Safari): as palavras aparecem
   na caixa enquanto voce fala, de graca e sem passar pelo PC. Cada frase e uma "sessao" curta que reinicia sozinha
   (o modo continuo do Chrome no Android repete palavras). Onde nao existe, o microfone volta a gravar audio (Whisper no PC). */
const RM_DITADO = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const rmJunta = (a, b) => (!a ? b : !b ? a : /\s$/.test(a) || /^[\s.,!?;:]/.test(b) ? a + b : a + ' ' + b);
function rmDitadoPinta() {
  const f = $('#rmEnvio');
  if (f) f.classList.toggle('ditando', !!RM.dita);
  const ta = $('#rmTexto');
  if (ta) ta.placeholder = RM.dita ? 'Pode falar…' : 'Escreva ou toque no microfone e fale…';
}
function rmDitado() {
  if (RM.dita) return rmDitadoPara();
  const ta = $('#rmTexto');
  if (!ta) return;
  const r = new RM_DITADO();
  r.lang = 'pt-BR';
  r.continuous = false;
  r.interimResults = true;
  r.maxAlternatives = 1;
  const s = { rec: r, base: ta.value, fim: '', ultimo: Date.now(), sid: RM.sid };
  RM.dita = s;
  const escreve = (txt) => {
    const t = $('#rmTexto');
    if (!t) return;
    t.value = txt;
    t.dispatchEvent(new Event('input'));
    t.scrollTop = t.scrollHeight;
  };
  r.onresult = (e) => {
    let fim = '', meio = '';
    for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (fim += e.results[i][0].transcript) : (meio += e.results[i][0].transcript));
    s.fim = fim.trim();
    s.ultimo = Date.now();
    escreve(rmJunta(s.base, rmJunta(s.fim, meio.trim())));
  };
  r.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Sem acesso ao microfone. Libere o microfone para o site nas configurações do navegador.', 'err');
    else if (e.error === 'network') toast('O ditado precisa de internet.', 'err');
    else toast('O ditado parou: ' + e.error, 'err');
    rmDitadoPara();
  };
  r.onend = () => {
    // fecha a frase e, se ainda estiver ditando, abre a proxima
    s.base = rmJunta(s.base, s.fim); s.fim = '';
    if (RM.dita !== s) return;
    escreve(s.base);
    const t = $('#rmTexto');
    if (!t || RM.sid !== s.sid || Date.now() - s.ultimo > 40000) return rmDitadoPara(); // saiu da conversa ou 40 s em silencio
    try { r.start(); } catch { rmDitadoPara(); }
  };
  try { r.start(); } catch (e) { RM.dita = null; return toast('Não consegui ligar o ditado: ' + e.message, 'err'); }
  if (navigator.vibrate) navigator.vibrate(20);
  rmDitadoPinta();
  ta.focus();
}
function rmDitadoPara() {
  const s = RM.dita;
  if (!s) return;
  RM.dita = null;
  try { s.rec.stop(); } catch { /* ja parou */ }
  rmDitadoPinta();
}

/* ---------- mensagem de voz ----------
   Grava no celular (MediaRecorder), manda para o painel e o PC transcreve com o Whisper antes de passar para o Claude. */
const rmDur = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
async function rmGravar(conv) {
  if (RM.grav) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Este navegador não grava áudio.', 'err');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch {
    return toast('Sem acesso ao microfone. Libere o microfone para o site nas configurações do navegador.', 'err');
  }
  const tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
  let rec;
  try { rec = new MediaRecorder(stream, tipo ? { mimeType: tipo, audioBitsPerSecond: 32000 } : undefined); } catch { rec = new MediaRecorder(stream); }
  const g = { rec, stream, partes: [], inicio: Date.now(), sid: RM.sid, conv, mime: rec.mimeType || tipo };
  rec.ondataavailable = (e) => { if (e.data && e.data.size) g.partes.push(e.data); };
  rec.start(1000);
  RM.grav = g;
  g.timer = setInterval(() => {
    // saiu da conversa (ou da pagina): descarta e desliga o microfone
    if (!$('#rmEnvio') || RM.sid !== g.sid) return rmGravParar(false);
    const s = (Date.now() - g.inicio) / 1000;
    const t = $('#rmGravT');
    if (t) t.textContent = rmDur(s);
    if (s >= 600) { toast('Limite de 10 minutos: enviando.', 'ok'); rmGravParar(true); }
  }, 250);
  if (navigator.vibrate) navigator.vibrate(30);
  RM.chaveChat = '';
  rmChat();
}
function rmGravParar(enviar) {
  const g = RM.grav;
  if (!g) return;
  RM.grav = null;
  clearInterval(g.timer);
  const dur = (Date.now() - g.inicio) / 1000;
  g.rec.onstop = () => {
    g.stream.getTracks().forEach((t) => t.stop());
    if (!enviar) return;
    if (dur < 1) return toast('Áudio curto demais.', 'err');
    rmEnviarAudio(new Blob(g.partes, { type: g.mime || 'audio/webm' }), dur, g);
  };
  try { g.rec.stop(); } catch { g.stream.getTracks().forEach((t) => t.stop()); }
  RM.chaveChat = '';
  if ($('#rmChat')) rmChat();
}
async function rmEnviarAudio(blob, dur, g) {
  const conv = g.conv;
  if (conv?.status === 'trabalhando' && !(await rmConfirma('Essa conversa está trabalhando no PC', '<p>O Claude está mexendo nessa conversa no computador agora. Se mandar, a mensagem roda em paralelo, numa cópia sem tela. Mandar mesmo assim?</p>', 'Mandar'))) return;
  try {
    const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = () => err(new Error('Não consegui ler o áudio.')); fr.readAsDataURL(blob); });
    const r = await api('/api/remoto/comando', { body: { d: RM.d, tipo: 'enviar', dados: { sid: g.sid || null, cwd: conv?.cwd || null, audio: b64, mime: g.mime, dur: Math.round(dur), anexos: RM.anexos.map(({ nome, tipo, dados }) => ({ nome, tipo, dados })) } } });
    if (!g.sid) RM.novaPendente = r.id;
    rmLimpaAnexos();
    RM.chaveChat = '';
    await rmCarrega();
    rmChat();
  } catch (e) { toast(e.message, 'err'); }
}

/* ---------- anexos ----------
   Fotos, prints, PDFs etc. vao junto com a mensagem; o PC salva em Downloads\Anexos do celular e o Claude abre pelo caminho.
   Foto grande e reduzida aqui (lado maior 2000 px, JPEG) para caber no limite de uns 2,7 MB por mensagem. */
const RM_LIMITE = 2.7e6;
const rmTam = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
const rmLeB64 = (blob) => new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = () => err(new Error('Não consegui ler o arquivo.')); fr.readAsDataURL(blob); });
async function rmReduzFoto(f) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) || f.size < 700e3) return f;
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 2000 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const b = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
    if (!b || b.size >= f.size) return f;
    return new File([b], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return f; }
}
async function rmAnexa(files) {
  for (let f of files) {
    if (RM.anexos.length >= 10) { toast('No máximo 10 anexos por mensagem.', 'err'); break; }
    f = await rmReduzFoto(f);
    const total = RM.anexos.reduce((s, x) => s + x.tam, 0);
    if (total + f.size > RM_LIMITE) { toast(`"${f.name}" não cabe: o limite é uns 2,7 MB por mensagem.`, 'err'); continue; }
    try {
      const dados = await rmLeB64(f);
      const nome = f.name || ('print-' + new Date().toISOString().slice(11, 19).replace(/:/g, '') + '.png');
      RM.anexos.push({ id: Date.now() + Math.random(), nome, tipo: f.type || '', tam: f.size, dados, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : '' });
    } catch (e) { toast(e.message, 'err'); }
  }
  RM.chaveChat = '';
  rmChat();
  $('#rmTexto')?.focus();
}
function rmLimpaAnexos() { RM.anexos.forEach((x) => x.url && URL.revokeObjectURL(x.url)); RM.anexos = []; }

function rmNovaConversa() {
  const cs = RM.dados.aparelho.conversas || [];
  const pastas = [...new Map(cs.filter((x) => x.cwd).map((x) => [x.cwd, x.projeto])).entries()];
  const padrao = RM.dados.aparelho.info?.pasta;
  if (padrao && !pastas.some(([p]) => p === padrao)) pastas.unshift([padrao, padrao.split(/[\\/]/).pop()]);
  modal('Nova conversa no PC', `
    <div class="field"><label>Pasta do projeto</label>
    <select class="input" id="rmPasta">${pastas.map(([p, n]) => `<option value="${esc(p)}" ${p === padrao ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="field"><label>O que o Claude deve fazer</label>
    <textarea class="input" id="rmNovaTxt" rows="5" placeholder="Ex.: confere as vendas de hoje e me fala qual oferta está pior"></textarea></div>
    <p class="dim" style="font-size:12px;margin:0">Roda no PC no modo automático, sem tela. A conversa aparece na lista e você acompanha por aqui.</p>`, {
    okText: 'Começar',
    onOk: async (bg) => {
      const t = $('#rmNovaTxt', bg).value.trim();
      if (!t) throw new Error('Escreva o pedido.');
      RM.sid = '';
      $('#rmConv')?.classList.add('com-chat');
      await rmEnviar(t, null, $('#rmPasta', bg).value);
    },
  });
}

/* ---------- Tela ao vivo ---------- */
function rmTela() {
  const gen = RM.gen;
  $('#rmCorpo').innerHTML = `<div class="card rm-tela" id="rmTelaCard">
    <div class="rm-tela-barra">
      <div class="seg" id="rmModo"><button data-m="esq">${icon('mouse')} Clique</button><button data-m="duplo">Duplo</button><button data-m="dir">Direito</button></div>
      <div class="row rm-gap">
        <button class="btn sm" data-rolar="-5" title="Rolar para cima">${icon('up')}</button>
        <button class="btn sm" data-rolar="5" title="Rolar para baixo">${icon('dn')}</button>
        <div class="seg" id="rmZoom"><button data-z="1">1×</button><button data-z="1.6">1,6×</button><button data-z="2.4">2,4×</button></div>
        <button class="btn sm" id="rmCheia" title="Tela cheia">${icon('expand')}</button>
      </div>
      <span class="dim rm-tela-info" id="rmTelaInfo">conectando…</span>
    </div>
    <div class="rm-tela-area" id="rmArea"><img id="rmImg" alt="Tela do PC" draggable="false"><div class="rm-tela-espera" id="rmEspera"><div class="spin"></div><span>Pedindo a tela ao PC…</span></div></div>
    <div class="rm-teclado">
      <form class="rm-digitar" id="rmDigitar"><input class="input" id="rmDigTxt" placeholder="Digitar no PC (vai onde o cursor estiver)" autocomplete="off"><button class="btn sm rm-red">${icon('kbd')} Digitar</button></form>
      <div class="rm-teclas">${[['enter', 'Enter'], ['apagar', '⌫'], ['esc', 'Esc'], ['tab', 'Tab'], ['ctrl+c', 'Ctrl+C'], ['ctrl+v', 'Ctrl+V'], ['ctrl+a', 'Ctrl+A'], ['ctrl+z', 'Ctrl+Z'], ['alt+tab', 'Alt+Tab'], ['ctrl+w', 'Fechar aba'], ['f5', 'F5'], ['win', 'Win'], ['cima', '↑'], ['baixo', '↓'], ['esquerda', '←'], ['direita', '→']].map(([k, n]) => `<button class="btn sm" data-tecla="${k}">${n}</button>`).join('')}</div>
    </div>
  </div>`;
  const img = $('#rmImg');
  const marca = () => { $$('#rmModo button').forEach((b) => b.classList.toggle('on', b.dataset.m === RM.modo)); $$('#rmZoom button').forEach((b) => b.classList.toggle('on', Number(b.dataset.z) === RM.zoom)); img.style.width = RM.zoom * 100 + '%'; };
  marca();
  $$('#rmModo button').forEach((b) => (b.onclick = () => { RM.modo = b.dataset.m; marca(); }));
  $$('#rmZoom button').forEach((b) => (b.onclick = () => { RM.zoom = Number(b.dataset.z); marca(); }));
  const cmd = (tipo, dados) => api('/api/remoto/comando', { body: { d: RM.d, tipo, dados } }).catch((e) => toast(e.message, 'err'));
  img.onclick = (e) => {
    const r = img.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return;
    RM.ultimoXY = { x, y };
    const p = document.createElement('span');
    p.className = 'rm-toque';
    p.style.left = e.clientX - $('#rmArea').getBoundingClientRect().left + $('#rmArea').scrollLeft + 'px';
    p.style.top = e.clientY - $('#rmArea').getBoundingClientRect().top + $('#rmArea').scrollTop + 'px';
    $('#rmArea').appendChild(p);
    setTimeout(() => p.remove(), 700);
    cmd('clique', { x, y, botao: RM.modo === 'dir' ? 'dir' : 'esq', duplo: RM.modo === 'duplo' });
  };
  $$('[data-rolar]').forEach((b) => (b.onclick = () => cmd('rolar', { delta: -Number(b.dataset.rolar), ...(RM.ultimoXY || {}) })));
  $$('[data-tecla]').forEach((b) => (b.onclick = () => cmd('tecla', { tecla: b.dataset.tecla })));
  $('#rmDigitar').onsubmit = (e) => { e.preventDefault(); const v = $('#rmDigTxt').value; if (!v) return; cmd('digitar', { texto: v }); $('#rmDigTxt').value = ''; };
  $('#rmCheia').onclick = () => { const el = $('#rmTelaCard'); (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())?.catch?.(() => toast('Tela cheia não disponível aqui.', 'err')); };
  // busca os prints enquanto esta aba estiver aberta
  (async () => {
    let erros = 0;
    while (gen === RM.gen && RM.view === 'tela' && $('#rmImg')) {
      const t0 = Date.now();
      try {
        const r = await api(`/api/remoto/tela?d=${RM.d}&at=${encodeURIComponent(RM.telaAt)}`);
        erros = 0;
        if (r.img) { img.src = 'data:image/jpeg;base64,' + r.img; RM.telaAt = r.at; $('#rmEspera')?.remove(); }
        const a = RM.dados.aparelho;
        $('#rmTelaInfo').textContent = !a.online ? 'PC offline' : RM.telaAt ? `ao vivo · mudou ${rmAgo(RM.telaAt)}` : 'esperando o primeiro print…';
      } catch (e) { erros++; $('#rmTelaInfo').textContent = 'sem conexão: ' + e.message; }
      await new Promise((ok) => setTimeout(ok, Math.max(150, (erros ? 3000 : 800) - (Date.now() - t0))));
    }
  })();
}
