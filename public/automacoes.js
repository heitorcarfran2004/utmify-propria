'use strict';
/* Automacoes do direct (Social Media > Automacoes): o "ManyChat proprio".
   Comentou a palavra-chave no Reel -> resposta publica + DM com botao -> 2a DM com o link (UTM) -> IA responde as duvidas.
   Tela: status da conexao com a Meta (o que falta + passo a passo), automacoes por perfil com o funil,
   editor, conversas (com "assumir") e teste. Dados e acoes em lib/igauto.js (rotas /api/ig/*). */

Object.assign(I, {
  robo: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3" r="1"/><circle cx="8.5" cy="14" r="1.3" fill="currentColor"/><circle cx="15.5" cy="14" r="1.3" fill="currentColor"/>',
  copia: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
  ok: '<polyline points="20 6 9 17 4 12"/>',
});
Object.assign(PAGES, { automacoes: { title: 'Automações', icon: 'robo', render: pageAutomacoes } });

const AU_ETAPAS = [['comentario', 'Comentaram'], ['dm', 'Receberam a DM'], ['botao', 'Tocaram no botão'], ['link', 'Receberam o link'], ['clique', 'Clicaram'], ['resposta', 'Responderam'], ['venda', 'Vendas']];
const AU_ETAPA_CONV = { dm1: 'DM enviada', link: 'Link enviado', acomp: 'Acompanhamento', conversa: 'Conversando', humano: 'Com você', existente: 'Já conversava (você)' };
const AU_MODO = { apos: 'Reels novos (a partir de quando ligar)', todos: 'Todos os posts', escolhidos: 'Só os posts escolhidos' };
const auQuando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const auCopia = (rot, val) => `<div class="au-copy"><span>${esc(rot)}</span><code>${esc(val)}</code><button class="btn sm" data-copia="${esc(val)}">${icon('copia')} Copiar</button></div>`;
const auCheck = (ok, txt, sub = '') => `<li class="${ok ? 'ok' : 'falta'}">${icon(ok ? 'ok' : 'xis')}<div><b>${txt}</b>${sub ? `<small>${sub}</small>` : ''}</div></li>`;

async function pageAutomacoes(c) {
  const [d, st] = await Promise.all([api('/api/ig/auto'), api('/api/ig/status').catch((e) => ({ erro: e.message, faltando: [e.message], contas: [] }))]);
  const autos = d.contas.flatMap((k) => k.automacoes.map((a) => ({ ...a, conta: k })));
  c.innerHTML = `<div class="cf-head"><div><h2>Automações do direct</h2><p>Quem comenta a palavra-chave no Reel ganha uma resposta no comentário e uma DM com botão. Tocou no botão, recebe o link da página (com UTM, a venda cai aqui). Se responder, a IA tira a dúvida e puxa para o link. Sem resposta, vai um acompanhamento dentro das 24 h.</p></div>
    <div class="row"><button class="btn" id="auConexao" title="${esc(auStatusOk(st) ? 'Conexão com a Meta: tudo certo' : 'Conexão com a Meta: ' + auFalta(st))}">${icon('cog')} Conexão${auStatusOk(st) ? '' : '<span class="au-ponto"></span>'}</button><button class="btn primary" id="auNova">${icon('plus')} Nova automação</button></div></div>
    <div class="section au-lista">${autos.map(auCard).join('') || `<div class="card empty"><h4>Nenhuma automação ainda</h4>Crie a primeira no botão "Nova automação".</div>`}</div>`;
  // 29/12 (Heitor): a conexao com a Meta fica num modal (botao Conexao), nao aberta na tela
  $('#auConexao', c).onclick = () => {
    const bg = modal('Conexão com a Meta', auStatus(st), { hideOk: true, wide: true });
    $('.lt-modal', bg).style.maxWidth = '860px';
    $$('[data-copia]', bg).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copia).then(() => toast('Copiado', 'ok'))));
    $('#auInscrever', bg)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const r = await api('/api/ig/inscrever', { body: {} });
        const erros = [r.app?.erro && 'App: ' + r.app.erro, ...r.paginas.filter((p) => p.erro).map((p) => 'Página: ' + p.erro)].filter(Boolean);
        toast(erros.length ? erros.join(' · ') : 'Webhook inscrito', erros.length ? 'err' : 'ok');
        bg.remove(); route();
      } catch (err) { toast(err.message, 'err'); e.target.disabled = false; }
    });
  };
  $('#auNova', c).onclick = () => auEditor(null, d);
  for (const a of autos) {
    const el = $(`[data-auto="${a.id}"]`, c);
    $('[data-liga]', el).onchange = async (e) => {
      e.target.disabled = true;
      try { const r = await api(`/api/ig/auto/${a.id}/ligar`, { body: { ativo: e.target.checked } }); const rc = r.recuperados; toast(e.target.checked ? `Automação ligada${rc && !rc.erro ? ` · ${rc.dms} DM(s) para quem já tinha comentado` : rc?.erro ? ' · varredura: ' + rc.erro : ''}` : 'Automação desligada', 'ok'); route(); } catch (err) { toast(err.message, 'err'); e.target.checked = !e.target.checked; e.target.disabled = false; }
    };
    $('[data-editar]', el).onclick = () => auEditor(a, d);
    $('[data-conversas]', el).onclick = () => auConversas(a);
    $('[data-testar]', el).onclick = () => auTeste(a);
    const rec = $('[data-recuperar]', el);
    if (rec) rec.onclick = async () => {
      rec.disabled = true;
      try {
        const r = await api(`/api/ig/auto/${a.id}/recuperar`, { body: {} });
        toast(r.ignorado || `${r.posts} post(s) · ${r.novos} comentário(s) novo(s) · ${r.dms} DM(s)${r.erros ? ` · ${r.erros} erro(s)` : ''}${r.mais ? ' · tem mais, clique de novo' : ''}`, r.erros ? 'err' : 'ok');
        route();
      } catch (err) { toast(err.message, 'err'); rec.disabled = false; }
    };
    const ap = $('[data-apagar]', el);
    if (ap) ap.onclick = async () => {
      if (!confirm(`Apagar a automação "${a.nome}"? As conversas e números ficam guardados.`)) return;
      try { await api('/api/ig/auto/' + a.id, { method: 'DELETE' }); toast('Apagada', 'ok'); route(); } catch (err) { toast(err.message, 'err'); }
    };
  }
}

const auStatusOk = (st) => !st.erro && st.pronto && st.contas.every((k) => k.pronto);
const auFalta = (st) => (st.erro ? st.erro : 'falta ' + [...st.faltando, ...st.contas.flatMap((k) => k.faltando)].join('; '));
function auStatus(st) {
  if (st.erro) return `<div class="card section au-status"><h3>${icon('xis')} Conexão com a Meta</h3><div class="dim">${esc(st.erro)}</div></div>`;
  const perms = st.faltam_perms || [];
  const itens = [
    auCheck(st.token && !perms.length, 'Token com as permissões do direct', !st.token ? 'Cole o token novo em Social Media → Trocar token.' : perms.length ? 'Faltam: ' + perms.map((p) => `<code>${esc(p.perm)}</code> (${esc(p.para)})`).join(', ') : 'instagram_manage_comments, instagram_manage_messages, pages_messaging, pages_manage_metadata…'),
    auCheck(st.app_secret, 'App Secret na Vercel', st.app_secret ? 'Confere a assinatura de cada evento da Meta.' : 'Variável <code>META_APP_SECRET</code> no projeto lowspytracker (Meta → app → Configurações do app → Básico → Chave secreta).'),
    auCheck(!!st.app_inscrito, 'App inscrito no webhook do Instagram', st.app_inscrito ? 'Campos: ' + esc(st.app_campos.join(', ')) : st.app_erro ? esc(st.app_erro) : 'Clique em "Inscrever webhook" (precisa do App Secret).'),
    ...st.contas.map((k) => auCheck(k.pronto, `@${esc(k.username || '')}: página ${k.pagina ? esc(k.pagina) : ''} inscrita no app`, k.erro ? esc(k.erro) : k.pagina_inscrita ? `Campos: ${esc((k.pagina_campos || []).join(', '))}. Último evento recebido: ${k.ultimo_webhook ? auQuando(k.ultimo_webhook) : 'nenhum ainda'}` : 'Clique em "Inscrever webhook".')),
    auCheck(!!st.ia, 'Chave da IA (respostas no direct)', st.ia ? esc(st.ia) : 'Opcional para ligar: sem ela, a pessoa recebe o link, mas as perguntas ficam para você responder. Variável <code>ANTHROPIC_API_KEY</code> (ou <code>OPENAI_API_KEY</code>) na Vercel.'),
  ];
  return `<div class="card section au-status ${st.pronto && st.contas.every((k) => k.pronto) ? 'pronto' : ''}">
    <h3>${icon(st.pronto ? 'ok' : 'robo')} Conexão com a Meta <span class="sub">${st.pronto && st.contas.every((k) => k.pronto) ? 'tudo certo' : 'falta: ' + esc([...st.faltando, ...st.contas.flatMap((k) => k.faltando)].join('; '))}</span></h3>
    <ul class="au-checks">${itens.join('')}</ul>
    <div class="row section"><button class="btn" id="auInscrever">${icon('sync')} Inscrever webhook</button></div>
    <details class="section au-guia" ${st.pronto ? '' : 'open'}><summary>Passo a passo no painel da Meta (app ${esc(st.app_id)})</summary>
      <ol>
        <li><b>Chave secreta:</b> developers.facebook.com → seu app → Configurações do app → Básico → "Chave secreta do app" → Mostrar. Cole na Vercel como <code>META_APP_SECRET</code> (Production) e faça um novo deploy.</li>
        <li><b>URLs do app</b> (mesma tela Básico): Política de Privacidade, Termos de Serviço e "Exclusão de dados do usuário" (URL de instruções). Use os endereços abaixo. Categoria: Negócios.</li>
        <li><b>Produto "Instagram"</b> (Instagram API com login do Facebook) e <b>"Webhooks"</b> adicionados. Em Webhooks → objeto Instagram, a URL de retorno e o token de verificação abaixo (o botão "Inscrever webhook" faz isso por você) e os campos <code>comments</code>, <code>messages</code>, <code>messaging_postbacks</code>.</li>
        <li><b>Token novo</b> com <code>instagram_basic</code>, <code>instagram_manage_comments</code>, <code>instagram_manage_messages</code>, <code>pages_manage_metadata</code>, <code>pages_messaging</code>, <code>pages_show_list</code>, <code>pages_read_engagement</code> (de preferência de longa duração ou de Usuário do sistema). Cole em Social Media → Trocar token.</li>
        <li><b>Modo Ao vivo:</b> alterne o app para "Ao vivo" no topo do painel. Em desenvolvimento a Meta só entrega eventos de quem tem função no app. Para atender qualquer pessoa, as permissões acima precisam de <b>Acesso Avançado</b> (Análise do App).</li>
        <li><b>No Instagram (celular):</b> Configurações → Mensagens e respostas ao story → Controles de mensagens → Ferramentas conectadas → ative "Permitir acesso às mensagens".</li>
        <li>Volte aqui, clique em <b>Inscrever webhook</b>, teste com um comentário de outra conta e ligue a automação.</li>
      </ol>
    </details>
    <div class="section au-copias">
      ${auCopia('URL de retorno (webhook)', st.webhook_url)}
      ${auCopia('Token de verificação', st.verify_token)}
      ${auCopia('Política de Privacidade', st.privacidade_url)}
      ${auCopia('Termos de Serviço', st.termos_url)}
      ${auCopia('Exclusão de dados', st.exclusao_url)}
    </div>
  </div>`;
}

function auFunil(f, direto) {
  // link direto: a 1a DM ja leva o link, entao nao tem a etapa "tocaram no botao"
  const ets = direto ? AU_ETAPAS.filter(([k]) => k !== 'botao') : AU_ETAPAS;
  const max = Math.max(1, ...ets.map(([k]) => f[k] || 0));
  return `<div class="au-funil">${ets.map(([k, nome], i) => {
    const v = f[k] || 0;
    const ant = i ? f[ets[i - 1][0]] || 0 : null;
    const pct = ant ? Math.round((v / ant) * 100) + '%' : '';
    return `<div class="au-et"><span>${nome}</span><div class="au-barra"><i style="width:${Math.max(2, (v / max) * 100)}%"></i></div><b>${num(v)}</b><em>${i && k !== 'resposta' ? pct : ''}</em></div>`;
  }).join('')}</div>`;
}

function auCard(a) {
  const k = a.conta;
  return `<div class="card au-card" data-auto="${a.id}" style="--c:${smCor(k)}">
    <div class="au-top">${smAvatar(k, 40)}
      <div style="flex:1;min-width:0"><b>${esc(a.nome)}</b><div class="dim">@${esc(k.username || '')} · ${AU_MODO[a.posts_modo] || a.posts_modo}${a.desde && a.posts_modo === 'apos' ? ' desde ' + auQuando(a.desde) : ''}</div></div>
      <label class="switch" title="${a.ativo ? 'Ligada' : 'Desligada'}"><input type="checkbox" data-liga ${a.ativo ? 'checked' : ''}><span></span></label>
    </div>
    <div class="row au-chips">${a.palavras.map((p) => `<span class="sm-chip">${esc(p)}</span>`).join('')}<span class="dim">· ${a.link_direto ? '<b>link direto na 1ª DM</b> · ' : ''}${a.produtos.length} produto(s) · IA ${a.ia_ativa ? 'ligada' : 'desligada'} · acompanhamento ${a.acomp_ativo ? `em ${String(a.acomp_horas).replace('.', ',')} h` : 'desligado'}</span></div>
    ${k.alerta_mensagens ? `<details class="au-alerta"><summary>${icon('xis')} Mensagens e cliques do direct não estão chegando (Acesso Avançado pendente)</summary><div>${num(k.alerta_mensagens.dms)} DM(s) enviada(s) desde ${auQuando(k.alerta_mensagens.desde)} e nenhuma mensagem nem clique de botão chegou da Meta depois disso${k.alerta_mensagens.ultima_mensagem ? ` (a última foi ${auQuando(k.alerta_mensagens.ultima_mensagem)})` : ''}. Os comentários chegam, mas sem o Acesso Avançado de <code>instagram_manage_messages</code> a Meta só entrega o direct de quem tem função no app. Enquanto isso, use o <b>link direto</b> (a 1ª DM já vai com o botão do link) e peça o Acesso Avançado na Análise do App.</div></details>` : ''}
    ${a.testadores?.length ? `<div class="au-sub"><b class="sm-down">Modo teste:</b> só ${a.testadores.map((x) => '@' + esc(x)).join(', ')} recebem</div>` : ''}
    <div class="au-sub">Últimos 30 dias ${a.faturamento ? `· <b>${money(a.faturamento)}</b> em vendas pelo direct` : ''}${a.atencao ? ` · <b class="sm-down">${a.atencao} conversa(s) pedem você</b>` : ''}${a.erros ? ` · <span class="sm-down">${a.erros} erro(s)</span>` : ''}</div>
    ${auFunil(a.funil, a.link_direto)}
    ${a.ia_gasto?.respostas ? `<div class="au-sub">IA (${esc(a.ia_modelo)}): ${num(a.ia_gasto.respostas)} resposta(s) em ${num(a.ia_gasto.conversas)} conversa(s) · ${num(a.ia_gasto.in + a.ia_gasto.cache_lida + a.ia_gasto.cache_criada)} tokens lidos (${num(a.ia_gasto.cache_lida)} do cache) e ${num(a.ia_gasto.out)} escritos · custo estimado US$ ${a.ia_gasto.usd.toFixed(4)} (US$ ${a.ia_gasto.usd_conversa.toFixed(4)} por conversa, ~US$ ${a.ia_gasto.usd_mes.toFixed(2)}/mês neste ritmo)</div>` : ''}
    ${k.ignoradas?.total ? `<div class="au-sub" title="${esc(Object.entries(k.ignoradas.motivos).map(([m, n]) => `${n} · ${m}`).join('\n'))}">${num(k.ignoradas.total)} mensagem(ns) do direct ignorada(s) pelo robô (não eram leads do comentário, já estavam com você ou passaram das 24 h): nenhuma chamou a IA, custo zero.</div>` : ''}
    ${a.recuperador ? `<div class="au-sub">Última varredura dos comentários: ${auQuando(a.recuperador.em)} · ${num(a.recuperador.posts || 0)} post(s), ${num(a.recuperador.novos || 0)} comentário(s) novo(s), ${num(a.recuperador.dms || 0)} DM(s)${a.recuperador.erros ? `, <span class="sm-down">${a.recuperador.erros} erro(s)</span>` : ''}</div>` : ''}
    <div class="row"><button class="btn sm" data-editar>${icon('lapis')} Editar</button><button class="btn sm" data-conversas>${icon('chat')} Conversas</button><button class="btn sm" data-testar>${icon('play')} Testar</button>${a.ativo ? `<button class="btn sm" data-recuperar title="Varre os comentários dos últimos 7 dias e atende quem comentou a palavra e ainda não recebeu">${icon('sync')} Processar comentários pendentes</button>` : ''}${a.ativo ? '' : `<button class="btn sm ghost danger" data-apagar>${icon('xis')} Apagar</button>`}</div>
  </div>`;
}

// ---------- editor ----------
const auProdHtml = (p = {}) => `<div class="au-prod">
  <div class="row"><input class="input" data-p="nome" placeholder="Nome (ex.: 50 Projetos de Pergolado)" value="${esc(p.nome || '')}" style="flex:2"><input class="input" data-p="id" placeholder="id" value="${esc(p.id || '')}" style="flex:1"><button class="btn sm ghost" data-tira title="Tirar">${icon('xis')}</button></div>
  <input class="input" data-p="url" placeholder="https://página-do-produto" value="${esc(p.url || '')}">
  <input class="input" data-p="termos" placeholder="Palavras da legenda que indicam este produto (vírgula): pergolado, pergola" value="${esc(p.termos || '')}">
  <textarea class="input" data-p="contexto" rows="3" placeholder="Para a IA: o que vem no produto, preço, bônus…">${esc(p.contexto || '')}</textarea></div>`;

async function auEditor(a, d) {
  const novo = !a;
  const P = d.padrao;
  const v = a || { nome: 'Comentou, recebeu', palavras: P.palavras, respostas: P.respostas, dm1_texto: P.dm1_texto, dm1_botao: P.dm1_botao, dm2_texto: P.dm2_texto, dm2_botao: P.dm2_botao, acomp_texto: P.acomp_texto, link_direto: true, posts_modo: 'apos', so_reels: true, acomp_ativo: true, acomp_horas: 2, ia_ativa: true, ia_max: 6, ia_modelo: P.ia_modelo, ia_manual: P.ia_manual, produtos: [], por_post: {}, url: '' };
  const contas = d.contas;
  const bg = modal(novo ? 'Nova automação' : 'Editar automação', `
    ${novo ? `<div class="field"><label>Perfil</label><select class="input" id="auIg">${contas.map((k) => `<option value="${esc(k.ig_id)}">@${esc(k.username || '')}</option>`).join('')}</select></div>` : ''}
    <div class="row"><div class="field" style="flex:2"><label>Nome</label><input class="input" id="auNome" value="${esc(v.nome)}"></div><div class="field" style="flex:1"><label>Código na UTM</label><input class="input" id="auSlug" value="${esc(v.slug || '')}" placeholder="automático"></div></div>
    ${novo ? '' : `<div class="field"><label>Modo teste: só estes @ recebem (vazio = todo mundo)</label><input class="input" id="auTeste" value="${esc((v.testadores || []).map((x) => '@' + x).join(', '))}" placeholder="@seu.perfil.pessoal"><small>Com a lista preenchida, os outros comentários ficam na fila e são atendidos quando você esvaziar a lista (até 7 dias depois do comentário).</small></div>`}
    <div class="field"><label>Palavras-chave (vírgula)</label><input class="input" id="auPal" value="${esc(v.palavras.join(', '))}"><small>Sem diferença de maiúscula, acento ou emoji: "eu quero", "EU QUEROOO", "Quero!" valem. "não quero" não vale.</small></div>
    <div class="row"><div class="field" style="flex:2"><label>Em quais posts</label><select class="input" id="auModo">${Object.entries(AU_MODO).map(([k, t]) => `<option value="${k}" ${v.posts_modo === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field" style="flex:1"><label>&nbsp;</label><label class="row" style="gap:8px"><input type="checkbox" id="auReels" ${v.so_reels ? 'checked' : ''}> só Reels</label></div></div>
    <div class="field"><label>Respostas públicas no comentário (uma por linha, sorteia)</label><textarea class="input" id="auResp" rows="4">${esc(v.respostas.join('\n'))}</textarea></div>
    <div class="field"><label class="row" style="gap:8px"><input type="checkbox" id="auDireto" ${v.link_direto ? 'checked' : ''}> <b>Link direto:</b> a 1ª DM já vai com o botão do link (texto e botão da 2ª DM)</label><small>Ligado, a pessoa recebe o link na resposta privada, sem precisar tocar em "Quero ver". Use enquanto o app não tem Acesso Avançado (sem ele, o toque no botão e as respostas no direct não chegam). Desligado: 1ª DM com botão, e o link vai quando a pessoa toca (isso abre a janela de 24 h para o acompanhamento).</small></div>
    <div class="field"><label>1ª DM (resposta privada ao comentário) · use {produto} · <span class="dim">não usada no link direto</span></label><textarea class="input" id="auDm1" rows="3">${esc(v.dm1_texto || '')}</textarea>
      <div class="row"><input class="input" id="auB1" maxlength="20" value="${esc(v.dm1_botao || '')}" style="max-width:220px"><small>texto do botão (até 20 letras). O toque abre a janela de 24 h.</small></div></div>
    <div class="field"><label>2ª DM (com o link) · use {produto} · <span class="dim">no link direto, é a 1ª DM</span></label><textarea class="input" id="auDm2" rows="3">${esc(v.dm2_texto || '')}</textarea>
      <div class="row"><input class="input" id="auB2" maxlength="20" value="${esc(v.dm2_botao || '')}" style="max-width:220px"><small>texto do botão do link</small></div></div>
    <div class="field"><label>Link padrão (quando o post não bate com nenhum produto)</label><input class="input" id="auUrl" value="${esc(v.url || '')}" placeholder="https://"></div>
    <div class="field"><label>Produtos (o produto de cada Reel sai pela legenda ou pela escolha abaixo)</label><div id="auProds">${v.produtos.map(auProdHtml).join('')}</div><button class="btn sm" id="auMaisProd">${icon('plus')} Produto</button></div>
    ${novo ? '' : `<div class="field"><label>Produto por post</label><div id="auPosts" class="au-posts"><div class="dim">carregando os posts…</div></div></div>`}
    <div class="row"><label class="row" style="gap:8px"><input type="checkbox" id="auAc" ${v.acomp_ativo ? 'checked' : ''}> Acompanhamento</label><input class="input" id="auAcH" type="number" step="0.5" min="0.25" max="23" value="${v.acomp_horas}" style="max-width:90px"><small class="dim">horas depois do link, se a pessoa não respondeu (só dentro das 24 h)</small></div>
    <div class="field section"><textarea class="input" id="auAcT" rows="2">${esc(v.acomp_texto || '')}</textarea></div>
    <div class="row"><label class="row" style="gap:8px"><input type="checkbox" id="auIa" ${v.ia_ativa ? 'checked' : ''}> IA responde no direct</label><input class="input" id="auIaMax" type="number" min="0" max="30" value="${v.ia_max}" style="max-width:80px"><small class="dim">respostas no máximo por conversa (depois chama você)</small></div>
    <div class="field section"><label>Modelo da IA</label><select class="input" id="auIaMod" data-nativo>${(P.modelos || []).map((m) => `<option value="${esc(m.id)}" ${(v.ia_modelo || P.ia_modelo) === m.id ? 'selected' : ''}>${esc(m.rotulo)}</option>`).join('')}</select></div>
    <div class="field"><label>Informações gerais para a IA (preço, garantia, entrega, o que não prometer)</label><textarea class="input" id="auIaCtx" rows="5">${esc(v.ia_contexto || '')}</textarea></div>
    <div class="field"><label>Manual do vendedor (objeções, argumentos, fechamento)</label><textarea class="input" id="auIaMan" rows="9">${esc(v.ia_manual || P.ia_manual || '')}</textarea><small>A IA só usa fatos daqui, das informações gerais e do texto de cada produto. Gatilhos só verdadeiros: nada de prazo, estoque, desconto ou depoimento inventado.</small></div>
  `, {
    wide: true, okText: novo ? 'Criar (desligada)' : 'Salvar',
    onOk: async (m) => {
      const prods = $$('.au-prod', m).map((el) => Object.fromEntries($$('[data-p]', el).map((i) => [i.dataset.p, i.value.trim()]))).filter((p) => p.nome || p.url);
      for (const p of prods) if (!p.nome || !/^https?:\/\//.test(p.url)) throw new Error('Cada produto precisa de nome e de link https://');
      const por = {};
      $$('[data-post]', m).forEach((s) => { if (s.value !== 'auto') por[s.dataset.post] = s.value; });
      const body = {
        nome: $('#auNome', m).value, palavras: $('#auPal', m).value, posts_modo: $('#auModo', m).value, so_reels: $('#auReels', m).checked,
        respostas: $('#auResp', m).value, dm1_texto: $('#auDm1', m).value, dm1_botao: $('#auB1', m).value, dm2_texto: $('#auDm2', m).value, dm2_botao: $('#auB2', m).value, link_direto: $('#auDireto', m).checked,
        url: $('#auUrl', m).value.trim(), produtos: prods, acomp_ativo: $('#auAc', m).checked, acomp_horas: $('#auAcH', m).value, acomp_texto: $('#auAcT', m).value,
        ia_ativa: $('#auIa', m).checked, ia_max: $('#auIaMax', m).value, ia_contexto: $('#auIaCtx', m).value, ia_modelo: $('#auIaMod', m).value, ia_manual: $('#auIaMan', m).value,
      };
      if ($('#auSlug', m).value.trim()) body.slug = $('#auSlug', m).value.trim();
      if (!novo) { body.por_post = por; body.testadores = $('#auTeste', m).value; }
      if (novo) { body.ig_id = $('#auIg', m).value; await api('/api/ig/auto', { body }); } else await api('/api/ig/auto/' + a.id, { method: 'PUT', body });
      toast(novo ? 'Automação criada (desligada)' : 'Salvo', 'ok');
      route();
    },
  });
  const ligaTira = () => $$('[data-tira]', bg).forEach((b) => (b.onclick = () => b.closest('.au-prod').remove()));
  ligaTira();
  $('#auMaisProd', bg).onclick = () => { $('#auProds', bg).insertAdjacentHTML('beforeend', auProdHtml()); ligaTira(); };
  if (!novo) {
    try {
      const { posts } = await api(`/api/ig/auto/${a.id}/posts`);
      const opts = (sel) => [['auto', 'Automático (legenda / regra)'], ['nao', 'Não usar neste post'], ['sim', 'Usar (produto pela legenda)'], ...a.produtos.map((p) => [p.id, '→ ' + p.nome])]
        .map(([k, t]) => `<option value="${esc(k)}" ${sel === k ? 'selected' : ''}>${esc(t)}</option>`).join('');
      $('#auPosts', bg).innerHTML = posts.map((p) => `<div class="au-post">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" referrerpolicy="no-referrer">` : '<div class="au-thumb"></div>'}
        <div style="flex:1;min-width:0"><div class="ell">${esc(SM_TIPO[p.tipo] || p.tipo || '')} · ${auQuando(p.publicado_em)} · ${esc(p.legenda || '(sem legenda)')}</div>
        <small class="${p.vale ? '' : 'dim'}">${p.vale ? 'vale → ' + esc(p.produto_nome || '') : 'fora da regra'}</small></div>
        <select class="input" data-post="${esc(p.id)}" data-nativo style="max-width:220px">${opts(a.por_post[p.id] || 'auto')}</select></div>`).join('') || '<div class="dim">Sem posts sincronizados ainda.</div>';
    } catch (e) { $('#auPosts', bg).innerHTML = `<div class="dim">${esc(e.message)}</div>`; }
  }
}

// ---------- conversas ----------
async function auConversas(a, filtro = 'todas') {
  const d = await api(`/api/ig/auto/${a.id}/conversas?filtro=${filtro}`);
  const bg = modal(`Conversas · ${a.nome}`, `
    <div class="row"><button class="btn sm ${filtro === 'todas' ? 'primary' : ''}" data-f="todas">Todas</button><button class="btn sm ${filtro === 'atencao' ? 'primary' : ''}" data-f="atencao">Pedem você / assumidas</button></div>
    ${d.erros.length ? `<div class="section au-erros">${d.erros.map((e) => `<div><span class="sm-down">erro</span> ${auQuando(e.created_at)} · ${esc(e.detalhe || '')}</div>`).join('')}</div>` : ''}
    <div class="section au-convs">${d.conversas.map((c) => `<div class="au-conv" data-conv="${c.id}">
      <div style="flex:1;min-width:0"><b>@${esc(c.username || c.igsid)}</b> <span class="badge">${AU_ETAPA_CONV[c.etapa] || esc(c.etapa || '')}</span>${c.precisa_humano ? ' <span class="badge pending">pede você</span>' : ''}${c.assumida ? ' <span class="badge">assumida</span>' : ''}${c.cliques ? ` <span class="badge approved">${c.cliques} clique(s)</span>` : ''}
        <div class="dim ell">${c.ultima ? (c.ultima.direcao === 'in' ? '← ' : '→ ') + esc(c.ultima.texto || '') : ''}</div></div>
      <div class="dim" style="text-align:right;font-size:12px">${auQuando(c.updated_at)}<br>${c.janela_aberta ? 'janela aberta' : 'janela fechada'}</div></div>`).join('') || '<div class="dim">Nenhuma conversa ainda.</div>'}</div>`, { wide: true, hideOk: true });
  $$('[data-f]', bg).forEach((b) => (b.onclick = () => { bg.remove(); auConversas(a, b.dataset.f); }));
  $$('[data-conv]', bg).forEach((el) => (el.onclick = () => auThread(Number(el.dataset.conv), () => { bg.remove(); auConversas(a, filtro); })));
}
async function auThread(id, depois) {
  const d = await api('/api/ig/conversa/' + id);
  const c = d.conversa;
  const bg = modal(`@${c.username || c.igsid}`, `
    <div class="au-thread">${d.mensagens.map((m) => `<div class="au-msg ${m.direcao}"><small>${esc(m.tipo)} · ${auQuando(m.created_at)}</small>${esc(m.texto || '')}</div>`).join('')}</div>
    <p class="dim section">${c.assumida ? 'Você assumiu esta conversa: a IA e o acompanhamento estão parados. Responda pelo app do Instagram.' : 'A IA responde esta conversa. Ao assumir, ela para e você responde pelo app do Instagram (responder pelo app também assume sozinho).'}</p>`,
  { okText: c.assumida ? 'Devolver para a IA' : 'Assumir conversa', onOk: async () => { await api(`/api/ig/conversa/${id}/assumir`, { body: { assumir: !c.assumida } }); toast(c.assumida ? 'Devolvida para a IA' : 'Conversa assumida', 'ok'); depois?.(); } });
  const t = $('.au-thread', bg); t.scrollTop = t.scrollHeight;
}

// ---------- teste (nada vai para o Instagram) ----------
function auTeste(a) {
  const bg = modal('Testar (não manda nada)', `
    <div class="field"><label>Comentário</label><div class="row"><input class="input" id="tCom" value="EU QUEROOO 😍" style="flex:1"><button class="btn" id="tComB">Testar</button></div><small id="tComR"></small></div>
    <div class="field"><label>ID de um post (vê se vale e qual produto vai)</label><div class="row"><input class="input" id="tPost" placeholder="1789…" style="flex:1"><button class="btn" id="tPostB">Testar</button></div><small id="tPostR"></small></div>
    <div class="field"><label>Pergunta no direct (resposta da IA)</label><select class="input" id="tProd" data-nativo><option value="">Link padrão</option>${a.produtos.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select>
      <div class="row section"><input class="input" id="tPerg" value="Quanto custa? Vem em PDF?" style="flex:1"><button class="btn" id="tPergB">Perguntar</button></div><div id="tPergR" class="au-msg out" style="display:none"></div></div>`, { hideOk: true, wide: true });
  const vai = async (b, corpo, fn) => { b.disabled = true; try { fn(await api('/api/ig/teste', { body: { automacao_id: a.id, ...corpo } })); } catch (e) { toast(e.message, 'err'); } finally { b.disabled = false; } };
  $('#tComB', bg).onclick = (e) => vai(e.target, { texto: $('#tCom', bg).value }, (r) => ($('#tComR', bg).innerHTML = r.palavra.casa ? `<b class="sm-up">dispara</b> (lido como "${esc(r.palavra.normalizado)}")` : `<b class="sm-down">não dispara</b> (lido como "${esc(r.palavra.normalizado)}")`));
  $('#tPostB', bg).onclick = (e) => vai(e.target, { media_id: $('#tPost', bg).value.trim() }, (r) => ($('#tPostR', bg).innerHTML = r.post.vale ? `<b class="sm-up">vale</b> → ${esc(r.post.produto)} · <span class="ell">${esc(r.post.url)}</span>` : '<b class="sm-down">fora da regra deste post</b>'));
  $('#tPergB', bg).onclick = (e) => vai(e.target, { pergunta: $('#tPerg', bg).value, produto: $('#tProd', bg).value }, (r) => {
    const el = $('#tPergR', bg); el.style.display = 'block';
    el.innerHTML = r.ia?.erro ? esc(r.ia.erro) : r.ia ? `${esc(r.ia.texto || '(sem texto)')}<small>${r.ia.mandar_link ? 'manda o botão do link' : 'sem link'}${r.ia.chamar_humano ? ' · chama você' : ''}${r.ia.recusou ? ' · contou como recusa' : ''} · ${esc(r.ia.modelo || r.ia.provedor || '')}${r.ia.custo_usd != null ? ` · US$ ${r.ia.custo_usd.toFixed(5)} (${num(r.ia.uso?.cache_lida || 0)} tokens do cache)` : ''}</small>` : 'Sem resposta.';
  });
}
