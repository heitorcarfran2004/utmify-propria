'use strict';
/* IA que responde o direct das automacoes do Instagram (lib/igauto.js).
   Usa a API da Anthropic (ANTHROPIC_API_KEY, modelo rapido Claude Haiku 5.5) ou, sem ela, a da OpenAI (OPENAI_API_KEY).
   Chamada HTTP direta (fetch): o painel nao usa dependencias npm (regra do CLAUDE.md).
   Devolve { texto, mandar_link, chamar_humano }. */

const MODELO_ANTHROPIC = process.env.IA_MODELO_ANTHROPIC || 'claude-haiku-5-5';
const MODELO_OPENAI = process.env.IA_MODELO_OPENAI || 'gpt-4.1-mini';

function provedor() {
  if (process.env.ANTHROPIC_API_KEY) return { nome: 'anthropic', modelo: MODELO_ANTHROPIC };
  if (process.env.OPENAI_API_KEY) return { nome: 'openai', modelo: MODELO_OPENAI };
  return null;
}

const ESQUEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string', description: 'A mensagem que vai para o direct.' },
    mandar_link: { type: 'boolean', description: 'true = mandar junto o botão com o link da página do produto.' },
    chamar_humano: { type: 'boolean', description: 'true = a pessoa precisa de alguém da equipe (reclamação, problema com compra, pedido fora do produto).' },
  },
  required: ['resposta', 'mandar_link', 'chamar_humano'],
  additionalProperties: false,
};

function sistema({ perfil, produto, contexto }) {
  return [
    `Você responde o direct do Instagram @${perfil}. A pessoa comentou num Reel pedindo o material e já recebeu o link da página do produto por um botão.`,
    'Escreva como gente de verdade no direct: português do Brasil, informal, simpático, frases curtas. No máximo 2 frases curtas (até uns 250 caracteres). Um emoji no máximo, e só se combinar.',
    'Responda exatamente o que a pessoa perguntou, usando SÓ as informações abaixo. Se a resposta não estiver aqui, não invente: diga que vai confirmar com a equipe e marque chamar_humano.',
    'Nunca prometa o que o produto não tem (nada de "vem pronto", "entregamos em casa", "tem vídeo" se não estiver escrito). Não dê desconto que não está escrito. Não peça dados pessoais nem pagamento pelo direct.',
    'Sempre que fizer sentido, puxe para a página (o botão), com naturalidade, sem forçar. Marque mandar_link quando a pessoa quiser comprar, pedir o link de novo, perguntar preço ou "como faço pra pegar".',
    'Se perguntarem se é robô, diga com sinceridade que é o atendimento automático do perfil e que alguém da equipe também acompanha as mensagens.',
    'Se for reclamação, problema com compra/acesso, assunto que não tem nada a ver com o produto, ou a pessoa pedir para falar com alguém: responda curto e gentil e marque chamar_humano.',
    '',
    `PRODUTO: ${produto?.nome || 'os projetos do perfil'}`,
    produto?.url ? `PÁGINA: ${produto.url}` : '',
    produto?.contexto ? `SOBRE O PRODUTO:\n${produto.contexto}` : '',
    contexto ? `INFORMAÇÕES GERAIS (valem para todos os produtos do perfil):\n${contexto}` : '',
  ].filter(Boolean).join('\n');
}

// historico: [{ direcao: 'in'|'out', texto }] (mais antigo primeiro)
function mensagens(historico) {
  const out = [];
  for (const m of historico.slice(-14)) {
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
  return { resposta: s, mandar_link: false, chamar_humano: false };
}

async function anthropic(sys, msgs, comFormato = true) {
  const corpo = {
    model: MODELO_ANTHROPIC,
    max_tokens: 1500,
    system: sys + (comFormato ? '' : '\n\nResponda SOMENTE com um JSON: {"resposta": "...", "mandar_link": true|false, "chamar_humano": true|false}'),
    messages: msgs,
    output_config: { effort: 'low', ...(comFormato ? { format: { type: 'json_schema', schema: ESQUEMA } } : {}) },
  };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // formato estruturado recusado: tenta de novo pedindo o JSON no texto
    if (comFormato && r.status === 400) return anthropic(sys, msgs, false);
    throw new Error('IA (Anthropic): ' + (j.error?.message || r.status));
  }
  if (j.stop_reason === 'refusal') return { resposta: '', mandar_link: false, chamar_humano: true };
  const texto = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return lerJson(texto);
}

async function openai(sys, msgs) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: MODELO_OPENAI,
      messages: [{ role: 'system', content: sys }, ...msgs],
      response_format: { type: 'json_schema', json_schema: { name: 'resposta_dm', strict: true, schema: ESQUEMA } },
      max_tokens: 400,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('IA (OpenAI): ' + (j.error?.message || r.status));
  return lerJson(j.choices?.[0]?.message?.content);
}

// { perfil, produto: { nome, url, contexto }, contexto, historico }
async function responder(op) {
  const p = provedor();
  if (!p) throw new Error('Sem chave de IA (ANTHROPIC_API_KEY ou OPENAI_API_KEY na Vercel).');
  const msgs = mensagens(op.historico || []);
  if (!msgs) return null;
  const sys = sistema(op);
  const o = p.nome === 'anthropic' ? await anthropic(sys, msgs) : await openai(sys, msgs);
  const texto = String(o.resposta || '').trim().slice(0, 900);
  return { texto, mandar_link: !!o.mandar_link, chamar_humano: !!o.chamar_humano || !texto, provedor: p.nome };
}

module.exports = { responder, provedor, _sistema: sistema, _mensagens: mensagens };
