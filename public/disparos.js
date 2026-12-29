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
  email: { title: 'E-mail', icon: 'carta', render: pageEmailDisparos },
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
    <div class="card section au-status ${k.pronto && k.app_secret && k.ultimo_webhook ? 'pronto' : ''}">
      <h3>${icon('zap')} Conexão com a Meta</h3>
      <ul class="au-checks">
        ${waCheck(k.pronto, 'Token e número do WhatsApp salvos', k.pronto ? `Número ${esc(k.phone_id)} · token ${esc(k.token)}` : 'Clique em "Conexão" e cole o token, o ID do número e o ID da conta do WhatsApp.')}
        ${waCheck(k.app_secret, 'Chave secreta do app na Vercel', k.app_secret ? 'Confere a assinatura de cada evento da Meta.' : 'Variável <code>META_APP_SECRET</code> (ou <code>WA_APP_SECRET</code>, se o app do WhatsApp for outro).')}
        ${waCheck(!!k.ultimo_webhook, 'Webhook recebendo', k.ultimo_webhook ? 'Último evento: ' + waQuando(k.ultimo_webhook) : 'Nenhum evento chegou ainda. Cadastre no app da Meta os dois dados abaixo e assine o campo <code>messages</code>.')}
      </ul>
      <div class="au-copias section">${waCopia('URL de callback', k.webhook_url)}${waCopia('Token de verificação', k.verify_token)}</div>
    </div>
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
  modal('Conexão do WhatsApp', `
    <div class="field"><label>Token de acesso (usuário do sistema, sem validade)</label><input class="input" id="waTok" value="${esc(k.token)}" placeholder="EAAG…"><small>Permissões: whatsapp_business_messaging e whatsapp_business_management. Fica só no banco do painel.</small></div>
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
}

async function waEditor(f, d) {
  const novo = !f;
  const P = d.padrao;
  const v = f || { nome: '', produtos: [], modelo: '', idioma: P.idioma, msg_entrega: P.msg_entrega, botao_entrega: P.botao_entrega, link_entrega: '', msg_upsell: P.msg_upsell, botao_upsell: P.botao_upsell, upsell_url: '', upsell_produtos: [] };
  const bg = modal(novo ? 'Novo fluxo' : 'Editar fluxo', `
    <div class="field"><label>Nome do fluxo</label><input class="input" id="wfNome" value="${esc(v.nome)}" placeholder="Ex.: Pergolados"></div>
    <div class="field"><label>Produtos que disparam (um por linha, pode ser um pedaço do nome)</label><textarea class="input" id="wfProd" rows="2">${esc(v.produtos.join('\n'))}</textarea>
      <small>Vendidos nos últimos 60 dias (toque para adicionar): ${d.produtos.slice(0, 25).map((p) => `<a href="#" data-add="wfProd" data-v="${esc(p)}">${esc(p)}</a>`).join(' · ') || 'nenhum'}</small></div>
    <div class="row"><div class="field" style="flex:2"><label>Modelo de isca (aprovado na Meta)</label><select class="input" id="wfModelo" data-nativo><option value="${esc(v.modelo || '')}">${esc(v.modelo || 'carregando…')}</option></select></div>
      <div class="field" style="flex:1"><label>Idioma</label><input class="input" id="wfIdioma" value="${esc(v.idioma || 'pt_BR')}"></div></div>
    <small class="dim">O modelo tem uma variável no corpo, {{1}} = primeiro nome do cliente, e um botão de resposta rápida.</small>
    <div class="field section"><label>Mensagem de entrega (depois que o cliente responde) · use {nome} e {produto}</label><textarea class="input" id="wfEnt" rows="3">${esc(v.msg_entrega || '')}</textarea>
      <div class="row"><input class="input" id="wfEntB" maxlength="20" value="${esc(v.botao_entrega || '')}" style="max-width:200px" placeholder="texto do botão"><input class="input" id="wfEntL" value="${esc(v.link_entrega || '')}" placeholder="https:// link do produto (área de membros)"></div></div>
    <div class="field"><label>Mensagem do upsell (vai logo depois da entrega) · vazio = sem upsell</label><textarea class="input" id="wfUp" rows="3">${esc(v.msg_upsell || '')}</textarea>
      <div class="row"><input class="input" id="wfUpB" maxlength="20" value="${esc(v.botao_upsell || '')}" style="max-width:200px" placeholder="texto do botão"><input class="input" id="wfUpL" value="${esc(v.upsell_url || '')}" placeholder="https:// página ou checkout do upsell"></div></div>
    <div class="field"><label>Produto do upsell (como aparece na venda, um por linha)</label><textarea class="input" id="wfUpP" rows="2">${esc(v.upsell_produtos.join('\n'))}</textarea><small>Quando esse cliente comprar um desses em até 7 dias, a venda conta para o fluxo.</small></div>
  `, {
    wide: true, okText: novo ? 'Criar (desligado)' : 'Salvar',
    onOk: async (m) => {
      const body = { nome: $('#wfNome', m).value, produtos: $('#wfProd', m).value, modelo: $('#wfModelo', m).value, idioma: $('#wfIdioma', m).value, msg_entrega: $('#wfEnt', m).value, botao_entrega: $('#wfEntB', m).value, link_entrega: $('#wfEntL', m).value, msg_upsell: $('#wfUp', m).value, botao_upsell: $('#wfUpB', m).value, upsell_url: $('#wfUpL', m).value, upsell_produtos: $('#wfUpP', m).value };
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

async function pageEmailDisparos(c) {
  c.innerHTML = `<div class="cf-head"><div><h2>Disparos por e-mail</h2><p>O funil de e-mail (recuperação e upsell) roda hoje no OpenBot. As métricas dele entram aqui quando for conectado.</p></div></div>
    <div class="card section empty">${icon('carta')}<h4>Ainda não conectado</h4>Falta ligar o funil de e-mail do OpenBot a este painel.</div>`;
}
