'use strict';
// Aba Apps: uso das áreas de membros (instalações, notificações, aberturas) e as vendas que vêm depois da venda do funil.
// Os eventos chegam pela função "membros" do Supabase (tabelas tracker.app_eventos e tracker.app_push).
// Só existe no banco da nuvem (Postgres); no SQLite local a aba avisa que está indisponível.
// Valores em centavos (orders.amount é inteiro em centavos).
const { db, PG } = require('./db');

// apps acompanhados: id (o mesmo do config.js do app novo) e os produtos de entrada (front) na Wiapy (orders.product_id).
// Clientes do app = quem comprou um desses produtos. rastreio = data em que o app antigo passou a mandar eventos de uso (antes disso não há dados).
const APPS = [
  { id: 'vinho', nome: 'Vinho Caseiro', url: 'https://acesso-vinhocaseiro.vercel.app', checkouts: ['6b13236e4299319382457f6a'] },
  { id: 'cerveja', nome: 'Cerveja Caseira', url: 'https://acesso-cervejacaseira.vercel.app', checkouts: ['6b150b699b41e60ee46b9112'] },
  { id: 'pergolados', nome: 'Pergolados', url: 'https://acesso-arqvivapergolados.vercel.app', checkouts: ['6b0cbb287913384a3749d5f1', '6b13a27338c8935de4dbc6ec'] },
  { id: 'moveisalvenaria', nome: 'Móveis de Alvenaria', url: 'https://acesso-arqvivamoveisalvenaria.vercel.app', checkouts: ['6b18a26638c8935de4f9ee79'] },
  { id: 'paletes', nome: 'Móveis de Palete', url: 'https://acesso-arqvivapaletes.vercel.app', checkouts: ['6b124e1b42993193821a1f1c'] },
  { id: 'refri', nome: 'Refri de Kombucha', url: 'https://acesso-refrikombucha.vercel.app', checkouts: ['6b0df5ec2dd5c3d2179baa3c'] },
  { id: 'axe', nome: 'Pequenos do Axé', url: 'https://acesso-pequenosdoaxe.vercel.app', checkouts: ['6b09f5563abee4176bddf1f4', '6b09f55e1def0eef30566acc'] },
  { id: 'kpop', nome: 'K-pop e Dorama', url: 'https://espacocriativo-kpop.vercel.app', checkouts: ['6b09b756f3f790ea29d82ba3', '6b149159fb6a0fc44c7770f4', '6b0d1d3e2dd5c3d21773f385', '6b0d1d3fe49aece262753ca3'], rastreio: '06/12/2026' },
  { id: 'micanga', nome: 'Miçanga (Clube da Juh)', url: 'https://clubedajuh.vercel.app', checkouts: ['6aa05d632868307f2b37768c'], rastreio: '06/12/2026' },
  { id: 'guias', nome: 'Guias de Contas', url: 'https://guiasdecontas.vercel.app', checkouts: ['6aded3e92c5feb79f3bbdbed', '6af696052cbc3c95961987c9'], rastreio: '06/12/2026' },
];
const EMAILS_TESTE = "(SELECT substring(chave from 7) FROM app_config WHERE chave LIKE 'teste:%')";
// fora: app 'teste', aparelho 'teste...', contas de teste e QUALQUER evento de um aparelho que já entrou com conta de teste (os testes abrem o app antes de logar)
const FILTRO_TESTE = "app <> 'teste' AND COALESCE(disp, '') NOT LIKE 'teste%' AND COALESCE(email, '') NOT IN " + EMAILS_TESTE
  + " AND COALESCE(disp, '') NOT IN (SELECT DISTINCT disp FROM app_eventos WHERE disp IS NOT NULL AND email IN " + EMAILS_TESTE + ')';
const UPSELL_MIN = 30; // compra até 30 min depois da 1ª = upsell/bump do próprio funil; depois disso = pós-funil
const POS = `dt > interval '${UPSELL_MIN} minutes'`;

// coorte do app: c = clientes (1ª compra do front), d = todas as compras aprovadas desses clientes.
// mesmo = recompra: a pessoa já tinha comprado ESTE mesmo produto antes (o K-pop tem 4 produtos de entrada; comprar o 2º é produto novo).
function coorte(a, userId) {
  const ids = a.checkouts.map(() => '?').join(', ');
  return {
    sql: `WITH c AS (
        SELECT lower(customer_email) AS e, MIN(created_at::timestamptz) AS t0 FROM orders
        WHERE user_id = ? AND status = 'approved' AND customer_email IS NOT NULL AND product_id IN (${ids}) GROUP BY 1),
      d AS (
        SELECT c.e, o.amount, o.product_name, o.utm_source, o.created_at, o.created_at::timestamptz - c.t0 AS dt,
          (ROW_NUMBER() OVER (PARTITION BY c.e, o.product_id ORDER BY o.created_at, o.id) > 1) AS mesmo
        FROM orders o JOIN c ON lower(o.customer_email) = c.e WHERE o.user_id = ? AND o.status = 'approved')`,
    params: [userId, ...a.checkouts, userId],
  };
}

function resumoSql(a, userId, desde) {
  const k = coorte(a, userId);
  return [`${k.sql}
      SELECT (SELECT COUNT(*) FROM c) AS clientes,
        COALESCE(SUM(amount), 0) AS fat_total,
        COALESCE(SUM(amount) FILTER (WHERE dt >= interval '0' AND NOT ${POS}), 0) AS fat_funil,
        COUNT(*) FILTER (WHERE dt > interval '0' AND NOT ${POS}) AS upsells,
        COUNT(*) FILTER (WHERE ${POS}) AS pos_qtd,
        COALESCE(SUM(amount) FILTER (WHERE ${POS}), 0) AS pos_fat,
        COUNT(*) FILTER (WHERE ${POS} AND NOT mesmo) AS outros_qtd,
        COALESCE(SUM(amount) FILTER (WHERE ${POS} AND NOT mesmo), 0) AS outros_fat,
        COUNT(*) FILTER (WHERE ${POS} AND mesmo) AS mesmo_qtd,
        COALESCE(SUM(amount) FILTER (WHERE ${POS} AND mesmo), 0) AS mesmo_fat,
        COUNT(DISTINCT e) FILTER (WHERE ${POS}) AS recompradores,
        COUNT(DISTINCT e) FILTER (WHERE ${POS} AND NOT mesmo) AS compraram_outro,
        COUNT(*) FILTER (WHERE ${POS} AND utm_source = 'app') AS pos_app,
        COALESCE(SUM(amount) FILTER (WHERE ${POS} AND NOT mesmo AND created_at >= ?), 0) AS outros_fat_periodo,
        COUNT(*) FILTER (WHERE ${POS} AND NOT mesmo AND created_at >= ?) AS outros_qtd_periodo,
        COALESCE(SUM(amount) FILTER (WHERE ${POS} AND mesmo AND created_at >= ?), 0) AS mesmo_fat_periodo
      FROM d`, [...k.params, desde, desde, desde]];
}

const n = (v) => Number(v || 0);
function montarResumo(co) {
  const clientes = n(co.clientes);
  return {
    clientes, fat_total: n(co.fat_total), fat_funil: n(co.fat_funil), upsells: n(co.upsells),
    pos_qtd: n(co.pos_qtd), pos_fat: n(co.pos_fat), outros_qtd: n(co.outros_qtd), outros_fat: n(co.outros_fat),
    mesmo_qtd: n(co.mesmo_qtd), mesmo_fat: n(co.mesmo_fat), recompradores: n(co.recompradores), compraram_outro: n(co.compraram_outro),
    pos_app: n(co.pos_app), outros_fat_periodo: n(co.outros_fat_periodo), outros_qtd_periodo: n(co.outros_qtd_periodo), mesmo_fat_periodo: n(co.mesmo_fat_periodo),
    ltv: clientes ? Math.round(n(co.fat_total) / clientes) : 0,
  };
}

function consultasUso(userId, desde, app) {
  const so = app ? ' AND app = ?' : '';
  const p = app ? [app] : [];
  return [
    [`SELECT app,
        COUNT(*) FILTER (WHERE tipo = 'abriu') AS aberturas,
        COUNT(*) FILTER (WHERE tipo = 'abriu' AND standalone) AS aberturas_app,
        COUNT(DISTINCT disp) FILTER (WHERE tipo = 'abriu') AS aparelhos,
        COUNT(DISTINCT disp) FILTER (WHERE tipo = 'instalou') AS instalacoes,
        COUNT(DISTINCT COALESCE(email, disp)) FILTER (WHERE tipo = 'login') AS logins,
        COUNT(*) FILTER (WHERE tipo = 'login_falhou') AS logins_falhos,
        COUNT(*) FILTER (WHERE tipo = 'push_on') AS push_on,
        COUNT(*) FILTER (WHERE tipo = 'push_negou') AS push_negou,
        COUNT(*) FILTER (WHERE tipo = 'viu_item') AS viu_item,
        COUNT(*) FILTER (WHERE tipo = 'leu') AS leu,
        COUNT(*) FILTER (WHERE tipo = 'viu_bloqueado') AS viu_bloqueado,
        COUNT(*) FILTER (WHERE tipo = 'clicou_comprar') AS cliques_comprar,
        COUNT(*) FILTER (WHERE tipo = 'suporte') AS suporte
      FROM app_eventos WHERE criado_em >= ?::timestamptz AND ${FILTRO_TESTE}${so} GROUP BY app`, [desde, ...p]],
    [`SELECT app, COUNT(DISTINCT disp) AS instalacoes FROM app_eventos WHERE tipo = 'instalou' AND ${FILTRO_TESTE}${so} GROUP BY app`, p],
    [`SELECT app, COUNT(*) AS ativos FROM app_push WHERE ativo AND ${FILTRO_TESTE}${so} GROUP BY app`, p],
    [`SELECT utm_medium AS app, utm_campaign AS item, COUNT(*) AS qtd, SUM(amount) AS fat FROM orders
      WHERE user_id = ? AND status = 'approved' AND utm_source = 'app' AND created_at >= ?${app ? ' AND utm_medium = ?' : ''} GROUP BY 1, 2`, [userId, desde, ...p]],
    [`SELECT utm_medium AS app, COUNT(*) AS qtd, SUM(amount) AS fat FROM orders
      WHERE user_id = ? AND status = 'approved' AND utm_source = 'app'${app ? ' AND utm_medium = ?' : ''} GROUP BY 1`, [userId, ...p]],
    [`SELECT item, COUNT(*) FILTER (WHERE tipo = 'viu_bloqueado') AS viu, COUNT(*) FILTER (WHERE tipo = 'clicou_comprar') AS cliques, app
      FROM app_eventos WHERE criado_em >= ?::timestamptz AND tipo IN ('viu_bloqueado', 'clicou_comprar') AND ${FILTRO_TESTE}${so} GROUP BY app, item`, [desde, ...p]],
  ];
}

function montarUso(a, r) {
  const [ev, inst, push, vendasApp, vendasAppSempre, itens] = r;
  const por = (lista) => lista.find((x) => x.app === a.id) || {};
  const e = por(ev);
  const va = vendasApp.filter((v) => v.app === a.id);
  return {
    aberturas: n(e.aberturas), aberturas_app: n(e.aberturas_app), aparelhos: n(e.aparelhos), logins: n(e.logins), logins_falhos: n(e.logins_falhos),
    instalacoes: n(e.instalacoes), instalacoes_total: n(por(inst).instalacoes), push_ativos: n(por(push).ativos), push_on: n(e.push_on), push_negou: n(e.push_negou),
    viu_item: n(e.viu_item), leu: n(e.leu), viu_bloqueado: n(e.viu_bloqueado), cliques_comprar: n(e.cliques_comprar), suporte: n(e.suporte),
    vendas_app: va.reduce((s, v) => s + n(v.qtd), 0), fat_app: va.reduce((s, v) => s + n(v.fat), 0),
    vendas_app_total: n(por(vendasAppSempre).qtd), fat_app_total: n(por(vendasAppSempre).fat),
    itens: itens.filter((x) => x.app === a.id).map((x) => {
      const v = va.find((y) => y.item === x.item);
      return { item: x.item, viu: n(x.viu), cliques: n(x.cliques), vendas: n(v?.qtd), fat: n(v?.fat) };
    }).concat(va.filter((v) => !itens.some((x) => x.app === a.id && x.item === v.item)).map((v) => ({ item: v.item, viu: 0, cliques: 0, vendas: n(v.qtd), fat: n(v.fat) })))
      .sort((x, y) => y.viu - x.viu || y.vendas - x.vendas),
  };
}

const desdeDe = (dias) => new Date(Date.now() - dias * 86400e3).toISOString();
const diasOk = (dias) => Math.max(1, Math.min(365, Math.round(Number(dias) || 30)));

async function painel(userId, dias) {
  dias = diasOk(dias);
  if (!PG) return { indisponivel: true, dias, apps: [] };
  const desde = desdeDe(dias);
  const consultas = consultasUso(userId, desde);
  for (const a of APPS) consultas.push(resumoSql(a, userId, desde));
  const r = await db.multi(consultas);
  const apps = APPS.map((a, i) => ({
    id: a.id, nome: a.nome, url: a.url, eventos: true, rastreio: a.rastreio || null,
    ...montarUso(a, r), ...montarResumo(r[6 + i][0] || {}),
  }));
  return { dias, apps };
}

async function detalhe(userId, appId, dias) {
  dias = diasOk(dias);
  const a = APPS.find((x) => x.id === appId);
  if (!a) return { erro: 'app desconhecido' };
  if (!PG) return { indisponivel: true, dias };
  const desde = desdeDe(dias);
  const k = coorte(a, userId);
  const tz = "AT TIME ZONE 'America/Sao_Paulo'";
  const consultas = consultasUso(userId, desde, a.id).concat([
    resumoSql(a, userId, desde),
    // compras do próprio funil (até 30 min depois da 1ª), por produto
    [`${k.sql} SELECT product_name, COUNT(*) AS qtd, SUM(amount) AS fat FROM d WHERE dt > interval '0' AND NOT ${POS} GROUP BY 1 ORDER BY 3 DESC`, k.params],
    // pós-funil por produto
    [`${k.sql} SELECT product_name, bool_or(mesmo) AS mesmo, COUNT(*) AS qtd, COUNT(DISTINCT e) AS clientes, SUM(amount) AS fat FROM d WHERE ${POS} GROUP BY 1 ORDER BY 5 DESC`, k.params],
    // pós-funil por mês
    [`${k.sql} SELECT to_char(created_at::timestamptz ${tz}, 'YYYY-MM') AS mes, COUNT(*) FILTER (WHERE NOT mesmo) AS outros_qtd, COALESCE(SUM(amount) FILTER (WHERE NOT mesmo), 0) AS outros_fat,
        COUNT(*) FILTER (WHERE mesmo) AS mesmo_qtd, COALESCE(SUM(amount) FILTER (WHERE mesmo), 0) AS mesmo_fat FROM d WHERE ${POS} GROUP BY 1 ORDER BY 1 DESC`, k.params],
    // clientes novos por mês (1ª compra)
    [`${k.sql} SELECT to_char(t0 ${tz}, 'YYYY-MM') AS mes, COUNT(*) AS clientes FROM c GROUP BY 1 ORDER BY 1 DESC`, k.params],
    // vendas feitas de dentro do app (checkout com utm_source=app&utm_medium=<app>)
    [`SELECT created_at, product_name, utm_campaign, utm_content, amount FROM orders WHERE user_id = ? AND status = 'approved' AND utm_source = 'app' AND utm_medium = ? ORDER BY created_at DESC LIMIT 100`, [userId, a.id]],
    // compras depois da 1ª (mais recentes)
    [`${k.sql} SELECT created_at, product_name, amount, utm_source, mesmo, EXTRACT(EPOCH FROM dt) / 86400 AS dias_depois FROM d WHERE ${POS} ORDER BY created_at DESC LIMIT 60`, k.params],
  ]);
  const r = await db.multi(consultas);
  const [funil, posProd, posMes, entradas, doApp, recentes] = r.slice(7);
  return {
    dias,
    app: { id: a.id, nome: a.nome, url: a.url, eventos: true, rastreio: a.rastreio || null, ...montarUso(a, r), ...montarResumo(r[6][0] || {}) },
    funil: funil.map((x) => ({ produto: x.product_name, qtd: n(x.qtd), fat: n(x.fat) })),
    pos_produtos: posProd.map((x) => ({ produto: x.product_name, mesmo: !!x.mesmo, qtd: n(x.qtd), clientes: n(x.clientes), fat: n(x.fat) })),
    pos_meses: posMes.map((x) => ({ mes: x.mes, outros_qtd: n(x.outros_qtd), outros_fat: n(x.outros_fat), mesmo_qtd: n(x.mesmo_qtd), mesmo_fat: n(x.mesmo_fat) })),
    entradas: entradas.map((x) => ({ mes: x.mes, clientes: n(x.clientes) })),
    do_app: doApp.map((x) => ({ data: x.created_at, produto: x.product_name, item: x.utm_campaign || '', desconto: /desconto/.test(x.utm_content || ''), valor: n(x.amount) })),
    recentes: recentes.map((x) => ({ data: x.created_at, produto: x.product_name, valor: n(x.amount), origem: x.utm_source || '', mesmo: !!x.mesmo, dias: Math.round(n(x.dias_depois) * 10) / 10 })),
  };
}

module.exports = { painel, detalhe, APPS };
