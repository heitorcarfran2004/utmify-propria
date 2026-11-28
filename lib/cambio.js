'use strict';
// Cambio para contas de anuncio em outra moeda (ex.: USD): o gasto do Meta vira real antes de entrar no lucro,
// ROAS e CPA. Cotacao do dia pela AwesomeAPI (reserva: open.er-api), guardada por 30 minutos, mais o acrescimo
// configurado (IOF + spread do cartao). Com cotacao fixa nas configuracoes, usa a fixa.
// O orcamento das campanhas continua na moeda da conta, porque e nela que o Meta recebe a alteracao.

const cache = new Map(); // moeda -> { taxa, em }
const MEIA_HORA = 30 * 60 * 1000;

async function buscar(moeda) {
  const tenta = async (url, ler) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(String(r.status));
    const v = Number(ler(await r.json()));
    if (!(v > 0)) throw new Error('cotacao invalida');
    return v;
  };
  try {
    return await tenta(`https://economia.awesomeapi.com.br/json/last/${moeda}-BRL`, (j) => j[`${moeda}BRL`]?.bid);
  } catch {
    return await tenta(`https://open.er-api.com/v6/latest/${moeda}`, (j) => j.rates?.BRL);
  }
}

// Cotacao de mercado (sem acrescimo). Se as duas fontes falharem, usa a ultima que deu certo.
async function cotacao(moeda) {
  moeda = String(moeda || 'BRL').toUpperCase();
  if (moeda === 'BRL') return 1;
  const c = cache.get(moeda);
  if (c && Date.now() - c.em < MEIA_HORA) return c.taxa;
  try {
    const taxa = await buscar(moeda);
    cache.set(moeda, { taxa, em: Date.now() });
    return taxa;
  } catch {
    return c ? c.taxa : null;
  }
}

// Dolar: usa a cotacao guardada nas configuracoes (fx_cache_usd = "taxa|timestamp") enquanto ela tiver menos de
// 30 min; mais velha, usa ela mesmo e atualiza em segundo plano. So busca na internet esperando se nao houver nada.
async function dolar(settings, userId) {
  const mem = cache.get('USD');
  if (mem && Date.now() - mem.em < MEIA_HORA) return mem.taxa;
  const [t, em] = String(settings.fx_cache_usd || '').split('|').map(Number);
  const atualiza = () => cotacao('USD').then((taxa) => {
    if (taxa && userId) require('./db').setSetting(userId, 'fx_cache_usd', `${taxa}|${Date.now()}`).catch(() => {});
    return taxa;
  });
  if (t > 0) {
    cache.set('USD', { taxa: t, em: em || 0 });
    if (Date.now() - (em || 0) >= MEIA_HORA) atualiza().catch(() => {});
    return t;
  }
  return atualiza();
}

// Fator que converte 1 unidade da moeda da conta em reais, ja com o acrescimo.
// settings: fx_usd_fixed (cotacao fixa, vazio = automatico) e fx_markup_pct (acrescimo %).
async function fator(moeda, settings, userId) {
  moeda = String(moeda || 'BRL').toUpperCase();
  if (moeda === 'BRL') return 1;
  const fixa = Number(String(settings.fx_usd_fixed || '').replace(',', '.'));
  const base = moeda === 'USD' ? (fixa > 0 ? fixa : await dolar(settings, userId)) : await cotacao(moeda);
  if (!base) return 1;
  const extra = Number(String(settings.fx_markup_pct ?? '').replace(',', '.')) || 0;
  return base * (1 + extra / 100);
}

// cotacao de mercado, sem acrescimo (para mostrar o painel em outra moeda)
async function mercado(moeda, settings, userId) {
  moeda = String(moeda || 'BRL').toUpperCase();
  if (moeda === 'BRL') return 1;
  if (moeda === 'USD') return dolar(settings, userId);
  return cotacao(moeda);
}

module.exports = { cotacao, fator, mercado };
