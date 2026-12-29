'use strict';
/* Disparos: WhatsApp (API oficial da Meta) e E-mail.
   WhatsApp: compra aprovada -> modelo de isca -> o cliente responde -> vai o produto e o upsell (link rastreado).
   Dados e acoes em lib/disparos.js (rotas /api/wa/*). */

Object.assign(I, {
  envio: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  zap: '<path d="M21 11.5a8.4 8.4 0 01-12.6 7.3L3 21l2.2-5.4A8.4 8.4 0 1121 11.5z"/>',
  carta: '<rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/>',
});
Object.assign(PAGES, {
  whatsapp: { title: 'WhatsApp', icon: 'zap', render: pageWhatsapp },
  email: { title: 'E-mail', icon: 'carta', render: pageEmailDisparos, filters: true },
});

const WA_ETAPAS = { total: 'Compras', isca: 'Isca enviada', entregue: 'Entregue', lida: 'Lida', respondeu: 'Respondeu', entrega: 'Produto enviado', upsell: 'Upsell enviado', clique: 'Clicou no upsell', venda: 'Comprou o upsell' };
const WA_ETAPA_CONTATO = { novo: 'Na fila', isca: 'Aguardando resposta', respondeu: 'Respondeu', entregue: 'Produto enviado', upsell: 'Upsell enviado', venda: 'Comprou o upsell' };
const waQuando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const waCheck = (ok, txt, sub = '') => `<li class="${ok ? 'ok' : 'falta'}">${icon(ok ? 'ok' : 'xis')}<div><b>${txt}</b>${sub ? `<small>${sub}</small>` : ''}</div></li>`;
const waCopia = (rot, val) => `<div class="au-copy"><span>${esc(rot)}</span><code>${esc(val)}</code><button class="btn sm" data-copia="${esc(val)}">Copiar</button></div>`;

async function pageWhatsapp(c) {
  const d = await api('/api/wa');
  const k = d.conexao;
  c.innerHTML = `<div class="cf-head"><div><h2>Disparos no WhatsApp</h2><p>Comprou, recebe uma mensagem com botão. Tocou ou respondeu, chegam o link do produto e, em seguida, a oferta do upsell. A venda do upsell é contada aqui pelo telefone.</p></div>
    <div class="row"><button class="btn" id="waConexao">${icon('cog')} Conexão</button><button class="btn primary" id="waNovo">${icon('plus')} Novo fluxo</button></div></div>
    ${k.pronto && k.app_secret ? '' : `<div class="card section au-status"><ul class="au-checks">${waCheck(false, 'O WhatsApp ainda não está conectado', 'Abra "Conexão" para ver o que falta.')}</ul></div>`}
    <div class="section au-lista">${d.fluxos.map(waCard).join('') || '<div class="card empty"><h4>Nenhum fluxo ainda</h4>Crie um fluxo para cada produto no botão "Novo fluxo".</div>'}</div>
    <div class="card section"><h3>Últimos contatos</h3>${d.ultimos.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Quando</th><th>Cliente</th><th>Produto</th><th>Etapa</th></tr></thead><tbody>
      ${d.ultimos.map((u) => `<tr><td>${waQuando(u.created_at)}</td><td>${esc(u.nome || '—')}<br><small class="dim">${esc(u.telefone)}${u.teste ? ' · teste' : ''}</small></td><td>${esc(u.produto || '')}</td><td>${u.erro ? `<span class="badge refused" title="${esc(u.erro)}">Erro</span> <small class="dim">${esc(u.erro)}</small>` : `<span class="badge ${u.etapa === 'venda' ? 'approved' : ''}">${esc(WA_ETAPA_CONTATO[u.etapa] || u.etapa)}</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="dim">Ninguém ainda.</div>'}</div>`;
  $$('[data-copia]', c).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copia).then(() => toast('Copiado', 'ok'))));
  $('#waConexao', c).onclick = () => waConexao(k);
  $('#waNovo', c).onclick = () => waEditor(null, d);
  for (const f of d.fluxos) {
    const el = $(`[data-fluxo="${f.id}"]`, c);
    $('[data-liga]', el).onchange = async (e) => {
      e.target.disabled = true;
      try { await api(`/api/wa/fluxos/${f.id}/ligar`, { body: { ativo: e.target.checked } }); toast(e.target.checked ? 'Fluxo ligado' : 'Fluxo desligado', 'ok'); route(); } catch (err) { toast(err.message, 'err'); e.target.checked = !e.target.checked; e.target.disabled = false; }
    };
    $('[data-editar]', el).onclick = () => waEditor(f, d);
    $('[data-testar]', el).onclick = () => waTeste(f);
    const ap = $('[data-apagar]', el);
    if (ap) ap.onclick = async () => {
      if (!confirm(`Apagar o fluxo "${f.nome}"?`)) return;
      try { await api('/api/wa/fluxos/' + f.id, { method: 'DELETE' }); toast('Apagado', 'ok'); route(); } catch (err) { toast(err.message, 'err'); }
    };
  }
}

function waCard(f) {
  const base = f.funil.total || 0;
  const linhas = Object.entries(WA_ETAPAS).map(([e, rot]) => {
    const n = f.funil[e] || 0;
    return `<div class="au-et"><span>${rot}</span><div class="au-barra"><i style="width:${base ? Math.round((n / base) * 100) : 0}%"></i></div><b>${num(n)}</b><em>${base ? Math.round((n / base) * 100) + '%' : ''}</em></div>`;
  }).join('');
  return `<div class="card au-card" data-fluxo="${f.id}" style="--c:#22c55e">
    <div class="au-top"><label class="switch"><input type="checkbox" data-liga ${f.ativo ? 'checked' : ''}><span></span></label><div><b>${esc(f.nome)}</b><div class="au-sub">${f.produtos.map(esc).join(' · ')}</div></div></div>
    <div class="au-sub">Últimos 30 dias ${f.receita ? `· <b>${money(f.receita)}</b> em upsell` : ''}${f.erros ? ` · <span class="sm-down">${f.erros} erro(s)</span>` : ''}${f.modelo ? ` · modelo <code>${esc(f.modelo)}</code>` : ' · <b class="sm-down">sem modelo de isca</b>'}</div>
    <div class="au-funil">${linhas}</div>
    <div class="row"><button class="btn sm" data-editar>${icon('lapis')} Editar</button><button class="btn sm" data-testar>${icon('play')} Testar</button>${f.ativo ? '' : `<button class="btn sm ghost danger" data-apagar>${icon('xis')} Apagar</button>`}</div>
  </div>`;
}

function waConexao(k) {
  const bg = modal('Conexão do WhatsApp', `
    <ul class="au-checks">
      ${waCheck(k.pronto, 'Token e número do WhatsApp salvos', k.pronto ? `Número ${esc(k.phone_id)} · token ${esc(k.token)}` : 'Cole abaixo o token, o ID do número e o ID da conta do WhatsApp.')}
      ${waCheck(k.app_secret, 'Chave secreta do app na Vercel', k.app_secret ? 'Confere a assinatura de cada evento da Meta.' : 'Variável <code>META_APP_SECRET</code> (ou <code>WA_APP_SECRET</code>, se o app do WhatsApp for outro).')}
      ${waCheck(!!k.ultimo_webhook, 'Webhook recebendo', k.ultimo_webhook ? 'Último evento: ' + waQuando(k.ultimo_webhook) : 'Nenhum evento chegou ainda. O primeiro aparece quando alguém responder ou uma mensagem for entregue.')}
    </ul>
    <div class="au-copias section">${waCopia('URL de callback', k.webhook_url)}${waCopia('Token de verificação', k.verify_token)}</div>
    <div class="field section"><label>Token de acesso (usuário do sistema, sem validade)</label><input class="input" id="waTok" value="${esc(k.token)}" placeholder="EAAG…"><small>Permissões: whatsapp_business_messaging e whatsapp_business_management. Fica só no banco do painel.</small></div>
    <div class="field"><label>Identificação do número de telefone (Phone Number ID)</label><input class="input" id="waPhone" value="${esc(k.phone_id)}" inputmode="numeric"></div>
    <div class="field"><label>Identificação da conta do WhatsApp Business (WABA ID)</label><input class="input" id="waWaba" value="${esc(k.waba_id)}" inputmode="numeric"></div>
  `, {
    okText: 'Salvar e conferir',
    onOk: async (m) => {
      const r = await api('/api/wa/config', { body: { token: $('#waTok', m).value, phone_id: $('#waPhone', m).value, waba_id: $('#waWaba', m).value } });
      if (r.erros.length) toast(r.erros.join(' · '), 'err');
      else toast(r.numero ? `Conectado: ${r.numero.verified_name || ''} ${r.numero.display_phone_number || ''} · qualidade ${r.numero.quality_rating || '—'}` : 'Salvo', 'ok');
      route();
    },
  });
  $$('[data-copia]', bg).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copia).then(() => toast('Copiado', 'ok'))));
}

async function waEditor(f, d) {
  const novo = !f;
  const P = d.padrao;
  const v = f || { nome: '', produtos: [], modelo: '', idioma: P.idioma, msg_entrega: P.msg_entrega, botao_entrega: P.botao_entrega, link_entrega: '', msg_upsell: P.msg_upsell, botao_upsell: P.botao_upsell, upsell_url: '', upsell_produtos: [], upsell_imagem: '', upsell_espera: 5 };
  const bg = modal(novo ? 'Novo fluxo' : 'Editar fluxo', `
    <div class="field"><label>Nome do fluxo</label><input class="input" id="wfNome" value="${esc(v.nome)}" placeholder="Ex.: Pergolados"></div>
    <div class="field"><label>Produtos que disparam (um por linha, pode ser um pedaço do nome)</label><textarea class="input" id="wfProd" rows="2">${esc(v.produtos.join('\n'))}</textarea>
      <small>Vendidos nos últimos 60 dias (toque para adicionar): ${d.produtos.slice(0, 25).map((p) => `<a href="#" data-add="wfProd" data-v="${esc(p)}">${esc(p)}</a>`).join(' · ') || 'nenhum'}</small></div>
    <div class="row"><div class="field" style="flex:2"><label>Modelo de isca (aprovado na Meta)</label><select class="input" id="wfModelo" data-nativo><option value="${esc(v.modelo || '')}">${esc(v.modelo || 'carregando…')}</option></select></div>
      <div class="field" style="flex:1"><label>Idioma</label><input class="input" id="wfIdioma" value="${esc(v.idioma || 'pt_BR')}"></div></div>
    <small class="dim">O modelo tem uma variável no corpo, {{1}} = primeiro nome do cliente, e um botão de resposta rápida.</small>
    <div class="field section"><label>Mensagem de entrega (depois que o cliente responde) · use {nome} e {produto}</label><textarea class="input" id="wfEnt" rows="3">${esc(v.msg_entrega || '')}</textarea>
      <div class="row"><input class="input" id="wfEntB" maxlength="20" value="${esc(v.botao_entrega || '')}" style="max-width:200px" placeholder="texto do botão"><input class="input" id="wfEntL" value="${esc(v.link_entrega || '')}" placeholder="https:// link do produto (área de membros)"></div></div>
    <div class="row"><div class="field" style="max-width:220px"><label>Upsell sai quantos minutos depois</label><input class="input" id="wfUpE" type="number" min="0" max="600" value="${esc(String(v.upsell_espera ?? 5))}"><small>0 = logo em seguida.</small></div>
      <div class="field" style="flex:1"><label>Imagem do upsell (link https de um JPG ou PNG) · opcional</label><input class="input" id="wfUpI" value="${esc(v.upsell_imagem || '')}" placeholder="https://…/imagem.jpg"></div></div>
    <div class="field"><label>Mensagem do upsell · vazio = sem upsell</label><textarea class="input" id="wfUp" rows="3">${esc(v.msg_upsell || '')}</textarea>
      <div class="row"><input class="input" id="wfUpB" maxlength="20" value="${esc(v.botao_upsell || '')}" style="max-width:200px" placeholder="texto do botão"><input class="input" id="wfUpL" value="${esc(v.upsell_url || '')}" placeholder="https:// página ou checkout do upsell"></div></div>
    <div class="field"><label>Produto do upsell (como aparece na venda, um por linha)</label><textarea class="input" id="wfUpP" rows="2">${esc(v.upsell_produtos.join('\n'))}</textarea><small>Quando esse cliente comprar um desses em até 7 dias, a venda conta para o fluxo.</small></div>
  `, {
    wide: true, okText: novo ? 'Criar (desligado)' : 'Salvar',
    onOk: async (m) => {
      const body = { nome: $('#wfNome', m).value, produtos: $('#wfProd', m).value, modelo: $('#wfModelo', m).value, idioma: $('#wfIdioma', m).value, msg_entrega: $('#wfEnt', m).value, botao_entrega: $('#wfEntB', m).value, link_entrega: $('#wfEntL', m).value, msg_upsell: $('#wfUp', m).value, botao_upsell: $('#wfUpB', m).value, upsell_url: $('#wfUpL', m).value, upsell_produtos: $('#wfUpP', m).value, upsell_imagem: $('#wfUpI', m).value, upsell_espera: $('#wfUpE', m).value };
      await api(novo ? '/api/wa/fluxos' : '/api/wa/fluxos/' + f.id, { method: novo ? 'POST' : 'PUT', body });
      toast('Salvo', 'ok'); route();
    },
  });
  $$('[data-add]', bg).forEach((a) => (a.onclick = (e) => { e.preventDefault(); const t = $('#' + a.dataset.add, bg); if (!t.value.split('\n').includes(a.dataset.v)) t.value = (t.value.trim() ? t.value.trim() + '\n' : '') + a.dataset.v; }));
  // modelos aprovados direto da Meta
  const sel = $('#wfModelo', bg);
  try {
    const cx = await api('/api/wa/conexao');
    const ms = cx.modelos || [];
    sel.innerHTML = `<option value="">${ms.length ? 'escolha…' : 'nenhum modelo na conta (crie no Gerenciador do WhatsApp)'}</option>` + ms.map((t) => `<option value="${esc(t.name)}" data-l="${esc(t.language)}" ${t.name === v.modelo ? 'selected' : ''} ${t.status === 'APPROVED' ? '' : 'disabled'}>${esc(t.name)} · ${esc(t.category || '')} · ${esc(t.status)}</option>`).join('');
    sel.onchange = () => { const l = sel.selectedOptions[0]?.dataset.l; if (l) $('#wfIdioma', bg).value = l; };
  } catch (e) { sel.innerHTML = `<option value="${esc(v.modelo || '')}">${esc(v.modelo || 'conecte o WhatsApp primeiro')}</option>`; }
}

function waTeste(f) {
  modal('Testar o fluxo', `<p class="dim">Vai a isca para o número abaixo. Responda no WhatsApp e confira se chegam o produto e o upsell. Não conta nos números.</p>
    <div class="field"><label>Seu WhatsApp (DDD + número)</label><input class="input" id="wtTel" inputmode="tel" value="${esc(store.get('wa_teste_tel', ''))}" placeholder="17 99999-9999"></div>
    <div class="field"><label>Nome</label><input class="input" id="wtNome" value="Heitor"></div>`, {
    okText: 'Enviar isca',
    onOk: async (m) => {
      const telefone = $('#wtTel', m).value;
      await api('/api/wa/teste', { body: { fluxo_id: f.id, telefone, nome: $('#wtNome', m).value } });
      store.set('wa_teste_tel', telefone);
      toast('Isca enviada. Responda no WhatsApp.', 'ok'); route();
    },
  });
}

const EM_TIPO = { recuperacao: 'Recuperação', upsell: 'Upsell', outros: 'Sem tipo' };
const EM_ETAPA = { enviado: 'Enviado', entregue: 'Entregue', abriu: 'Abriu', clicou: 'Clicou', devolvido: 'Devolvido', spam: 'Marcou spam' };
const emTaxa = (a, b) => (b ? pct(a / b) : '—');

function emBloco(nome, t, cor) {
  return `<div class="card section au-card" style="--c:${cor}">
    <div class="au-top"><b>${nome}</b><span class="au-sub">${num(t.pessoas)} pessoa(s) · ${num(t.entregues)} entregue(s) (${emTaxa(t.entregues, t.enviados)})${t.devolvidos ? ` · <span class="sm-down">${num(t.devolvidos)} devolvido(s)</span>` : ''}${t.spam ? ` · <span class="sm-down">${num(t.spam)} spam</span>` : ''}</span></div>
    <div class="grid kpis">
      ${kpi('E-mails enviados', num(t.enviados), { hint: `${num(t.pessoas)} pessoa(s)` })}
      ${kpi('Conversão', t.conversao == null ? '—' : pct(t.conversao), { hint: `${num(t.compradores)} de ${num(t.pessoas)} compraram pelo e-mail` })}
      ${kpi('Vendas pelo e-mail', num(t.vendas), { hint: t.recebeu ? `fora da conta: ${num(t.recebeu)} de quem recebeu e comprou por outro caminho` : 'clicou no e-mail ou chegou pelo link' })}
      ${kpi('Faturamento', money(t.receita), { hint: `${t.receita_por_email == null ? '—' : money(t.receita_por_email)} por e-mail enviado${t.receita_recebeu ? ` · ${money(t.receita_recebeu)} por outro caminho (fora)` : ''}` })}
      ${kpi('Abertura', emTaxa(t.abertos, t.entregues || t.enviados), { hint: `${num(t.abertos)} aberto(s)` })}
      ${kpi('Clique', emTaxa(t.clicados, t.entregues || t.enviados), { hint: `${num(t.clicados)} clicado(s)` })}
      ${kpi('Clique entre quem abriu', emTaxa(t.clicados, t.abertos))}
      ${kpi('Venda entre quem clicou', emTaxa(t.compradores, t.clicados), { hint: 'compradores ÷ e-mails clicados' })}
    </div></div>`;
}
const emTabela = (titulo, rot, linhas) => `<div class="card section"><h3>${titulo}</h3>${linhas.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${rot}</th><th>Tipo</th><th>Enviados</th><th>Abertura</th><th>Clique</th><th>Vendas</th><th>Conversão</th><th>Faturamento</th></tr></thead><tbody>
  ${linhas.map((l) => `<tr><td>${esc(l.nome)}</td><td>${esc(EM_TIPO[l.tipo] || l.tipo)}</td><td>${num(l.enviados)}</td><td>${emTaxa(l.abertos, l.entregues || l.enviados)}</td><td>${emTaxa(l.clicados, l.entregues || l.enviados)}</td><td>${num(l.vendas)}</td><td>${l.conversao == null ? '—' : pct(l.conversao)}</td><td>${money(l.receita)}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="dim">Sem envios no período.</div>'}</div>`;

async function pageEmailDisparos(c) {
  const d = await api('/api/email?' + qs());
  const k = d.conexao;
  const total = d.tipos.recuperacao.enviados + d.tipos.upsell.enviados + d.tipos.outros.enviados;
  c.innerHTML = `<div class="cf-head"><div><h2>Disparos por e-mail</h2><p>Funil de e-mail do OpenBot (envio pelo Resend). Só conta como venda do e-mail quem clicou no e-mail antes de comprar ou chegou com o link do e-mail. Quem recebeu e comprou por outro caminho (anúncio, pré-venda, app) fica de fora.</p></div>
    <div class="row"><button class="btn" id="emConexao">${icon('cog')} Conexão</button></div></div>
    ${k.erro ? `<div class="card section au-status"><ul class="au-checks">${waCheck(false, 'Evento do Resend recusado em ' + waQuando(k.erro.quando), esc(k.erro.texto) + ' · veja em Conexão')}</ul></div>` : ''}
    ${emBloco('Recuperação', d.tipos.recuperacao, '#f59e0b')}
    ${emBloco('Upsell', d.tipos.upsell, '#22c55e')}
    ${d.tipos.outros.enviados ? emBloco('Sem tipo (e-mails sem a etiqueta "tipo")', d.tipos.outros, '#8a97b8') : ''}
    ${emTabela('Por produto', 'Produto', d.produtos)}
    ${emTabela('Por e-mail (assunto)', 'Assunto', d.assuntos)}
    <div class="card section"><h3>Últimos envios</h3>${d.ultimos.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Quando</th><th>Para</th><th>Assunto</th><th>Tipo</th><th>Situação</th></tr></thead><tbody>
      ${d.ultimos.map((u) => `<tr><td>${waQuando(u.quando)}</td><td>${esc(u.para)}</td><td>${esc(u.assunto || '')}</td><td>${esc(EM_TIPO[u.tipo] || u.tipo)}${u.produto ? ` · ${esc(u.produto)}` : ''}</td><td><span class="badge ${u.etapa === 'clicou' ? 'approved' : u.etapa === 'devolvido' || u.etapa === 'spam' ? 'refused' : ''}">${EM_ETAPA[u.etapa]}</span></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="dim">${total ? '' : 'Nenhum e-mail registrado neste período.'}</div>`}</div>`;
  $$('[data-copia]', c).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copia).then(() => toast('Copiado', 'ok'))));
  $('#emConexao', c).onclick = () => modal('Conexão do e-mail (Resend)', `
    <ul class="au-checks">${waCheck(!!k.ultimo_evento && !k.erro, k.erro ? 'Evento recusado em ' + waQuando(k.erro.quando) : k.ultimo_evento ? 'Eventos chegando' : 'Nenhum evento ainda', k.erro ? esc(k.erro.texto) : k.ultimo_evento ? 'Último: ' + waQuando(k.ultimo_evento) : 'O primeiro aparece quando o próximo e-mail for enviado.')}${waCheck(!!k.whsec, 'Chave de assinatura salva', k.whsec ? esc(k.whsec) : 'Cole a Signing Secret do Resend abaixo.')}</ul>
    <div class="section">${waCopia('Endereço do webhook', k.webhook_url)}</div>
    <p class="dim">No Resend: Webhooks → Add Webhook → cole o endereço e marque os eventos sent, delivered, opened, clicked, bounced e complained. Depois copie a "Signing Secret" e cole aqui.</p>
    <div class="field"><label>Chave de assinatura (Signing Secret)</label><input class="input" id="emSec" value="${esc(k.whsec)}" placeholder="whsec_…"><small>Com ela, o painel só aceita evento que veio mesmo do Resend.</small></div>`, {
    onOk: async (m) => { await api('/api/email/config', { body: { whsec: $('#emSec', m).value } }); toast('Salvo', 'ok'); route(); },
  }).querySelectorAll('[data-copia]').forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copia).then(() => toast('Copiado', 'ok'))));
}
