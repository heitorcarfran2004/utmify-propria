'use strict';
/* IA vendedora do direct das automacoes do Instagram (lib/igauto.js).
   API da Anthropic (ANTHROPIC_API_KEY na Vercel), modelo por automacao: Claude Sonnet 5.5 (padrao) ou Claude Haiku 5.5 (economico).
   Sem a chave da Anthropic, usa a OpenAI (OPENAI_API_KEY). Chamada HTTP direta (fetch): o painel nao usa dependencias npm (CLAUDE.md).
   Custo: o bloco fixo do system (regras do vendedor + manual + catalogo da automacao) vai com cache_control (prompt caching),
   entao so a parte da conversa (curta) e cobrada cheia. Respostas curtas (max_tokens baixo) e historico curto.
   Devolve { texto, mandar_link, chamar_humano, recusou, provedor, modelo, uso: { in, out, cache_lida, cache_criada } }. */

const MODELOS = {
  'claude-sonnet-5-5': { nome: 'Claude Sonnet 5.5', rotulo: 'Sonnet 5.5 (padrão: mais esperto)', preco: { in: 2, out: 10, lida: 0.2, criada: 2.5 }, thinking: { type: 'between_tools' } },
  'claude-haiku-5-5': { nome: 'Claude Haiku 5.5', rotulo: 'Haiku 5.5 (econômico)', preco: { in: 0.1, out: 0.5, lida: 0.01, criada: 0.125 }, thinking: { type: 'disabled' } },
};
const MODELO_PADRAO = process.env.IA_MODELO_ANTHROPIC || 'claude-sonnet-5-5';
const MODELO_OPENAI = process.env.IA_MODELO_OPENAI || 'gpt-4.1-mini';
const MAX_TOKENS = 400;

function provedor(modelo) {
  if (process.env.ANTHROPIC_API_KEY) return { nome: 'anthropic', modelo: MODELOS[modelo] ? modelo : MODELO_PADRAO };
  if (process.env.OPENAI_API_KEY) return { nome: 'openai', modelo: MODELO_OPENAI };
  return null;
}
// custo estimado em dolar (precos por milhao de tokens da tabela acima)
function custo(modelo, u = {}) {
  const p = (MODELOS[modelo] || MODELOS[MODELO_PADRAO]).preco;
  return ((u.in || 0) * p.in + (u.out || 0) * p.out + (u.cache_lida || 0) * p.lida + (u.cache_criada || 0) * p.criada) / 1e6;
}

const ESQUEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string', description: 'A mensagem que vai para o direct (1 a 3 frases curtas).' },
    mandar_link: { type: 'boolean', description: 'true = mandar junto o botão com o link da página do produto (checkout).' },
    chamar_humano: { type: 'boolean', description: 'true = pausar a IA e chamar alguém da equipe.' },
    pessoa_recusou: { type: 'boolean', description: 'true = nesta mensagem a pessoa disse que não quer / não vai comprar.' },
  },
  required: ['resposta', 'mandar_link', 'chamar_humano', 'pessoa_recusou'],
  additionalProperties: false,
};

// Manual do vendedor padrao (editavel no painel por automacao)
const MANUAL_PADRAO = `OBJEÇÕES (responda curto e volte pra compra):
- "Tá caro" / "não tenho dinheiro agora": compare com o custo da obra ou de um projeto feito por profissional (a página mostra valores de obra reais); R$ 17,90 é menos que um lanche, pagamento único, e um erro de medida na obra custa muito mais. Se a pessoa disser que não tem dinheiro mesmo, respeite e deixe o link pra quando puder, sem pressão.
- "Não sei construir" / "nunca fiz": tudo é visual (foto, medida, desenho e lista de material). Dá pra seguir o passo a passo ou só mostrar as 2 páginas pro pedreiro/marceneiro/carpinteiro, que ele faz certo de primeira.
- "Serve pro meu espaço?" / "meu quintal é pequeno": pergunte a medida do espaço; os projetos vêm com a medida que cada um ocupa, então ela escolhe o que cabe. Só cite tamanhos que estão nos fatos do produto.
- "É PDF?" / "vem físico?": é digital, PDF; abre no celular, no computador ou dá pra imprimir. Não tem frete.
- "Como recebo?": logo depois do pagamento o acesso chega no e-mail.
- "É seguro?" / "é golpe?": o pagamento é pelo checkout seguro da página e tem 7 dias de garantia: se não servir, pede o reembolso dentro do prazo e o valor volta inteiro.
- "Vou pensar" / "depois eu vejo": tudo bem; reforce 1 benefício concreto e lembre que o preço da página hoje é o promocional (de R$ 29,90 por R$ 17,90). Faça uma pergunta leve ("ficou alguma dúvida que eu possa tirar agora?").
- "Qual plano pego?": o básico (R$ 17,90) tem todos os projetos; o completo (R$ 27,90) leva também os bônus. Pra quem vai mesmo fazer a obra, o completo vale mais (os bônus somam mais que a diferença de R$ 10).
ARGUMENTOS QUE VENDEM (use 1 por mensagem, o que combinar com a conversa):
- Visualização do resultado: faça a pessoa imaginar o espaço pronto ("imagina sua varanda assim no fim de semana").
- Economia: saber a medida e a lista de material antes evita desperdício e orçamento inflado.
- Facilidade: mesmo sem experiência, cada projeto tem medida, lista de material e quanto custa.
- Ancoragem: de R$ 29,90 por R$ 17,90 hoje; o completo com bônus por R$ 27,90.
- Garantia: 7 dias, risco zero.
FECHAMENTO: termine quase sempre com uma pergunta de avanço ("quer que eu te mande o link de novo?", "vai querer o completo com os bônus?") ou com o botão do link.`;

function sistemaFixo({ perfil, contexto, manual, produtos }) {
  const cat = (produtos || []).map((p) => `### ${p.nome} (id: ${p.id})\nPágina/checkout: ${p.url}\n${p.contexto || ''}`).join('\n\n');
  return `Você é o vendedor do direct do Instagram @${perfil}. Quem fala com você comentou num Reel pedindo o material e recebeu o link da página do produto por um botão. Seu trabalho: tirar a dúvida com precisão e levar a pessoa a comprar, como um bom vendedor de WhatsApp.

COMO ESCREVER
- Português do Brasil de direct: informal, simpático, humano. 1 a 3 frases curtas por mensagem, nada de textão nem lista. No máximo 1 emoji, quando combinar.
- Nada de cara de robô: sem "Olá! Como posso ajudar?", sem repetir a pergunta da pessoa, sem assinatura.
- Responda primeiro exatamente o que foi perguntado, depois puxe pra compra.
- Quase sempre termine com uma pergunta de avanço ou mandando o botão do link (mandar_link = true quando a pessoa mostrar interesse, perguntar preço, pedir o link, como comprar, ou quando você convidar pra ver a página).

VERDADE ACIMA DE TUDO
- Use SÓ os fatos abaixo (catálogo, informações gerais e manual). Se não souber, não invente: diga que vai confirmar com a equipe e marque chamar_humano.
- Gatilhos permitidos, sempre verdadeiros: benefício concreto e visualização do resultado, facilidade, ancoragem de preço (de R$ 29,90 por R$ 17,90; o completo com bônus), garantia de 7 dias, e o "preço promocional de hoje" que a página mostra.
- PROIBIDO inventar: prazo ou horário de fim da oferta, estoque, "últimas vagas", desconto ou cupom, depoimento, número de clientes, avaliação, frete, vídeo-aula, suporte que não está escrito, ou promessa de resultado de obra. Não peça dados de pagamento nem senha.

RESPEITO
- Se a pessoa disser que não quer, marque pessoa_recusou. Depois de 2 recusas, não insista mais: agradeça, diga que o link fica ali se mudar de ideia, e mandar_link = false.
- "Parar", "não me manda mais": encerre com educação, sem vender.
- Se perguntarem se é robô, diga com sinceridade que é o atendimento automático do perfil e que a equipe acompanha as mensagens.

SEU ESCOPO É SÓ A VENDA: entregar o link, tirar dúvida dos produtos do catálogo e fechar. Pergunta fora disso: uma frase curta trazendo de volta pro produto; se insistir ou for assunto pessoal, marque chamar_humano. Nada de conversa longa.

PASSE PARA HUMANO (chamar_humano = true, resposta curta e gentil, sem vender)
- Quem diz que JÁ COMPROU, problema de acesso, e-mail que não chegou, pagamento, pedido de reembolso, reclamação, pedido para falar com alguém, ou assunto fora dos produtos. Responda só algo como "vou chamar alguém da equipe pra te ajudar" e pare.

MANUAL DO VENDEDOR
${manual || MANUAL_PADRAO}

INFORMAÇÕES GERAIS (valem para todos os produtos)
${contexto || '(nenhuma)'}

CATÁLOGO DESTA AUTOMAÇÃO
${cat || '(sem produtos cadastrados: fale dos projetos do perfil e mande o link)'}

Responda SEMPRE no formato JSON pedido: resposta, mandar_link, chamar_humano, pessoa_recusou.`;
}
function sistemaConversa({ produto, recusas = 0, temLink = false }) {
  return `ESTA CONVERSA: a pessoa veio pelo Reel de "${produto?.nome || 'projetos do perfil'}"${produto?.id ? ` (id: ${produto.id})` : ''}. ${temLink ? 'Ela já recebeu o botão com o link.' : 'Ela ainda não recebeu o link.'} Recusas até agora: ${recusas}.`;
}

// historico: [{ direcao: 'in'|'out', texto }] (mais antigo primeiro); curto de proposito
function mensagens(historico, max = 10) {
  const out = [];
  for (const m of historico.slice(-max)) {
    const role = m.direcao === 'in' ? 'user' : 'assistant';
    const t = String(m.texto || '').trim();
    if (!t) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n' + t;
    else out.push({ role, content: t });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

function lerJson(txt) {
  const s = String(txt || '').trim();
  try { return JSON.parse(s); } catch {}
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return { resposta: s, mandar_link: false, chamar_humano: false, pessoa_recusou: false };
}

async function anthropic(modelo, fixo, conversa, msgs, simples = false) {
  const m = MODELOS[modelo] || MODELOS[MODELO_PADRAO];
  const corpo = {
    model: modelo,
    max_tokens: simples ? 1200 : MAX_TOKENS,
    // bloco fixo cacheado (igual para todas as conversas da automacao) + bloco curto da conversa
    system: [{ type: 'text', text: fixo, cache_control: { type: 'ephemeral' } }, { type: 'text', text: conversa + (simples ? '\nResponda SOMENTE com um JSON: {"resposta": "...", "mandar_link": true|false, "chamar_humano": true|false, "pessoa_recusou": true|false}' : '') }],
    messages: msgs,
    ...(simples ? {} : { thinking: m.thinking, output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } } }),
  };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(25000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // configuracao recusada pela API (thinking/formato): tenta de novo no modo simples, pedindo o JSON no texto
    if (!simples && r.status === 400) return anthropic(modelo, fixo, conversa, msgs, true);
    throw new Error('IA (Anthropic): ' + (j.error?.message || r.status));
  }
  const u = j.usage || {};
  const uso = { in: u.input_tokens || 0, out: u.output_tokens || 0, cache_lida: u.cache_read_input_tokens || 0, cache_criada: u.cache_creation_input_tokens || 0 };
  if (j.stop_reason === 'refusal') return { o: { resposta: '', mandar_link: false, chamar_humano: true, pessoa_recusou: false }, uso };
  if (j.stop_reason === 'schema_enforcement_failed' && !simples) return anthropic(modelo, fixo, conversa, msgs, true);
  const texto = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { o: lerJson(texto), uso, simples };
}

async function openai(fixo, conversa, msgs) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: MODELO_OPENAI,
      messages: [{ role: 'system', content: fixo + '\n\n' + conversa }, ...msgs],
      response_format: { type: 'json_schema', json_schema: { name: 'resposta_dm', strict: true, schema: ESQUEMA } },
      max_tokens: MAX_TOKENS,
    }),
    signal: AbortSignal.timeout(25000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('IA (OpenAI): ' + (j.error?.message || r.status));
  return { o: lerJson(j.choices?.[0]?.message?.content), uso: { in: j.usage?.prompt_tokens || 0, out: j.usage?.completion_tokens || 0, cache_lida: 0, cache_criada: 0 } };
}

// { perfil, modelo, produto: { id, nome, url, contexto }, produtos: [...], contexto, manual, historico, recusas, temLink }
async function responder(op) {
  const p = provedor(op.modelo);
  if (!p) throw new Error('Sem chave de IA (ANTHROPIC_API_KEY ou OPENAI_API_KEY na Vercel).');
  const msgs = mensagens(op.historico || []);
  if (!msgs) return null;
  const produtos = op.produtos?.length ? op.produtos : op.produto ? [op.produto] : [];
  const fixo = sistemaFixo({ ...op, produtos });
  const conversa = sistemaConversa(op);
  const { o, uso } = p.nome === 'anthropic' ? await anthropic(p.modelo, fixo, conversa, msgs) : await openai(fixo, conversa, msgs);
  const texto = String(o.resposta || '').trim().slice(0, 900);
  return { texto, mandar_link: !!o.mandar_link, chamar_humano: !!o.chamar_humano || !texto, recusou: !!o.pessoa_recusou, provedor: p.nome, modelo: p.modelo, uso, custo_usd: p.nome === 'anthropic' ? custo(p.modelo, uso) : null };
}

module.exports = { responder, provedor, custo, MODELOS, MODELO_PADRAO, MANUAL_PADRAO, _sistema: sistemaFixo, _mensagens: mensagens };
