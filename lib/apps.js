'use strict';
// Aba Apps: uso das áreas de membros (instalações, notificações, aberturas) e as vendas que vêm depois da venda do funil.
// Os eventos chegam pela função "membros" do Supabase (tabelas tracker.app_eventos e tracker.app_push).
// Só existe no banco da nuvem (Postgres); no SQLite local a aba avisa que está indisponível.
const { db, PG } = require('./db');

// apps acompanhados: id (o mesmo do config.js do app novo) e os checkouts do produto de entrada (front) na Wiapy.
// Clientes do app = quem comprou um desses checkouts. eventos: false = app antigo, sem o rastreio de uso (só o pós-funil).
const APPS = [
  { id: 'vinho', nome: 'Vinho Caseiro', url: 'https://acesso-vinhocaseiro.vercel.app', checkouts: ['6b13236e4299319382457f6a'] },
  { id: 'cerveja', nome: 'Cerveja Caseira', url: 'https://acesso-cervejacaseira.vercel.app', checkouts: ['6b150b699b41e60ee46b9112'] },
  { id: 'pergolados', nome: 'Pergolados', url: 'https://acesso-arqvivapergolados.vercel.app', checkouts: ['6b0cbb287913384a3749d5f1', '6b13a27338c8935de4dbc6ec'] },
  { id: 'axe', nome: 'Pequenos do Axé', url: 'https://acesso-pequenosdoaxe.vercel.app', checkouts: ['6b09f5563abee4176bddf1f4', '6b09f55e1def0eef30566acc'] },
  { id: 'kpop', nome: 'K-pop e Dorama', url: 'https://espacocriativo-kpop.vercel.app', checkouts: ['6b09b756f3f790ea29d82ba3', '6b149159fb6a0fc44c7770f4', '6b0d1d3e2dd5c3d21773f385', '6b0d1d3fe49aece262753ca3'], eventos: false },
  { id: 'micanga', nome: 'Miçanga (Clube da Juh)', url: 'https://clubedajuh.vercel.app', checkouts: ['6aa05d632868307f2b37768c'], eventos: false },
  { id: 'guias', nome: 'Guias de Contas', url: 'https://guiasdecontas.vercel.app', checkouts: ['6aded3e92c5feb79f3bbdbed', '6af696052cbc3c95961987c9'], eventos: false },
];
const FILTRO_TESTE = "app <> 'teste' AND COALESCE(disp, '') NOT LIKE 'teste%' AND COALESCE(email, '') NOT IN (SELECT substring(chave from 7) FROM app_config WHERE chave LIKE 'teste:%')";
const UPSELL_MIN = 30; // compra até 30 min depois da 1ª = upsell/bump do próprio funil; depois disso = pós-funil

async function painel(userId, dias) {
  dias = Math.max(1, Math.min(365, Math.round(Number(dias) || 30)));
  if (!PG) return { indisponivel: true, dias, apps: [] };
  const desde = new Date(Date.now() - dias * 86400e3).toISOString();
  const consultas = [
    [`SELECT app,
        COUNT(*) FILTER (WHERE tipo = 'abriu') AS aberturas,
        COUNT(*) FILTER (WHERE tipo = 'abriu' AND standalone) AS aberturas_app,
        COUNT(DISTINCT disp) FILTER (WHERE tipo = 'abriu') AS aparelhos,
        COUNT(DISTINCT disp) FILTER (WHERE tipo = 'instalou') AS instalacoes,
        COUNT(DISTINCT COALESCE(email, disp)) FILTER (WHERE tipo = 'login') AS logins,
        COUNT(*) FILTER (WHERE tipo = 'login_falhou') AS logins_falhos,
        COUNT(*) FILTER (WHERE tipo = 'push_on') AS push_on,
        COUNT(*) FILTER (WHERE tipo = 'viu_bloqueado') AS viu_bloqueado,
        COUNT(*) FILTER (WHERE tipo = 'clicou_comprar') AS cliques_comprar,
        COUNT(*) FILTER (WHERE tipo = 'suporte') AS suporte
      FROM app_eventos WHERE criado_em >= ?::timestamptz AND ${FILTRO_TESTE} GROUP BY app`, [desde]],
    [`SELECT app, COUNT(DISTINCT disp) AS instalacoes FROM app_eventos WHERE tipo = 'instalou' AND ${FILTRO_TESTE} GROUP BY app`, []],
    [`SELECT app, COUNT(*) AS ativos FROM app_push WHERE ativo AND ${FILTRO_TESTE} GROUP BY app`, []],
    [`SELECT utm_medium AS app, utm_campaign AS item, COUNT(*) AS qtd, SUM(amount) AS fat FROM orders
      WHERE user_id = ? AND status = 'approved' AND utm_source = 'app' AND created_at >= ? GROUP BY 1, 2`, [userId, desde]],
    [`SELECT item, COUNT(*) FILTER (WHERE tipo = 'viu_bloqueado') AS viu, COUNT(*) FILTER (WHERE tipo = 'clicou_comprar') AS cliques, app
      FROM app_eventos WHERE criado_em >= ?::timestamptz AND tipo IN ('viu_bloqueado', 'clicou_comprar') AND ${FILTRO_TESTE} GROUP BY app, item`, [desde]],
  ];
  for (const a of APPS) {
    const cond = 'product_id IN (' + a.checkouts.map(() => '?').join(', ') + ')';
    const params = a.checkouts;
    const coorte = `WITH c AS (
        SELECT lower(customer_email) AS e, MIN(created_at::timestamptz) AS t0 FROM orders
        WHERE user_id = ? AND status = 'approved' AND customer_email IS NOT NULL AND (${cond}) GROUP BY 1),
      d AS (
        SELECT c.e, o.amount, o.product_name, o.utm_source, o.created_at, o.created_at::timestamptz - c.t0 AS dt
        FROM orders o JOIN c ON lower(o.customer_email) = c.e WHERE o.user_id = ? AND o.status = 'approved')`;
    consultas.push([`${coorte}
      SELECT (SELECT COUNT(*) FROM c) AS clientes,
        COALESCE(SUM(amount), 0) AS fat_total,
        COALESCE(SUM(amount) FILTER (WHERE dt >= interval '0' AND dt <= interval '${UPSELL_MIN} minutes'), 0) AS fat_funil,
        COUNT(*) FILTER (WHERE dt > interval '0' AND dt <= interval '${UPSELL_MIN} minutes') AS upsells,
        COUNT(*) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes') AS pos_qtd,
        COALESCE(SUM(amount) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes'), 0) AS pos_fat,
        COUNT(DISTINCT e) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes') AS recompradores,
        COUNT(*) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes' AND utm_source = 'app') AS pos_app,
        COALESCE(SUM(amount) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes' AND created_at >= ?), 0) AS pos_fat_periodo,
        COUNT(*) FILTER (WHERE dt > interval '${UPSELL_MIN} minutes' AND created_at >= ?) AS pos_qtd_periodo
      FROM d`, [userId, ...params, userId, desde, desde]]);
    consultas.push([`${coorte}
      SELECT created_at, product_name, amount, utm_source, EXTRACT(EPOCH FROM dt) / 86400 AS dias_depois
      FROM d WHERE dt > interval '${UPSELL_MIN} minutes' ORDER BY created_at DESC LIMIT 12`, [userId, ...params, userId]]);
  }
  const r = await db.multi(consultas);
  const [ev, inst, push, vendasApp, itens] = r;
  const por = (lista, app) => lista.find((x) => x.app === app) || {};
  const n = (v) => Number(v || 0);
  const apps = APPS.map((a, i) => {
    const e = por(ev, a.id), co = r[5 + i * 2][0] || {}, recentes = r[6 + i * 2] || [];
    const va = vendasApp.filter((v) => v.app === a.id);
    const clientes = n(co.clientes);
    return {
      id: a.id, nome: a.nome, url: a.url, eventos: a.eventos !== false,
      aberturas: n(e.aberturas), aberturas_app: n(e.aberturas_app), aparelhos: n(e.aparelhos), logins: n(e.logins), logins_falhos: n(e.logins_falhos),
      instalacoes: n(e.instalacoes), instalacoes_total: n(por(inst, a.id).instalacoes), push_ativos: n(por(push, a.id).ativos), push_on: n(e.push_on),
      viu_bloqueado: n(e.viu_bloqueado), cliques_comprar: n(e.cliques_comprar), suporte: n(e.suporte),
      vendas_app: va.reduce((s, v) => s + n(v.qtd), 0), fat_app: va.reduce((s, v) => s + n(v.fat), 0),
      itens: itens.filter((x) => x.app === a.id).map((x) => {
        const v = va.find((y) => y.item === x.item);
        return { item: x.item, viu: n(x.viu), cliques: n(x.cliques), vendas: n(v?.qtd), fat: n(v?.fat) };
      }).sort((x, y) => y.viu - x.viu),
      clientes, fat_total: n(co.fat_total), fat_funil: n(co.fat_funil), upsells: n(co.upsells),
      pos_qtd: n(co.pos_qtd), pos_fat: n(co.pos_fat), recompradores: n(co.recompradores), pos_app: n(co.pos_app),
      pos_fat_periodo: n(co.pos_fat_periodo), pos_qtd_periodo: n(co.pos_qtd_periodo),
      ltv: clientes ? Math.round(n(co.fat_total) / clientes) : 0,
      recentes: recentes.map((x) => ({ data: x.created_at, produto: x.product_name, valor: n(x.amount), origem: x.utm_source || '', dias: Math.round(n(x.dias_depois) * 10) / 10 })),
    };
  });
  return { dias, apps };
}

module.exports = { painel, APPS };
