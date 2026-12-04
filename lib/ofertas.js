'use strict';
// Gestao de ofertas (no estilo da CashFlow): cada oferta tem itens (principal, order bumps, upsell, downsell)
// ligados aos produtos da plataforma de vendas, e e vinculada a contas ou campanhas do Meta.
// Ofertas do mesmo grupo formam uma "dupla" (vendidas pelas mesmas campanhas): o resultado e somado num card so.
//
// Unidade de analise ("unidade"): grupo (chave g<ID>) ou oferta sem grupo (chave o<ID>).
// Venda -> item: pelo id do produto (ou nome) do 1o produto do pedido; os demais produtos do pedido sao os bumps.
// Gasto -> unidade: linha de insight cuja campanha esta vinculada; senao, cuja conta esta vinculada.
const { db } = require('./db');
const metrics = require('./metrics');

const div = (a, b) => (b ? a / b : null);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const nowISO = () => new Date().toISOString();
const TIPOS = ['main', 'bump', 'upsell', 'downsell'];

// ---------- catalogo ----------
async function catalogo(userId) {
  const [groups, offers, items, links] = await db.multi([
    ['SELECT * FROM offer_groups WHERE user_id = ? ORDER BY name', [userId]],
    ['SELECT * FROM offers WHERE user_id = ? ORDER BY name', [userId]],
    ['SELECT * FROM offer_items WHERE user_id = ? ORDER BY offer_id, item_order, id', [userId]],
    ['SELECT * FROM offer_links WHERE user_id = ? ORDER BY id', [userId]],
  ]);
  return { groups, offers, items, links };
}

const unitKeyOf = (o) => (o.group_id ? 'g' + o.group_id : 'o' + o.id);

function indexar(cat) {
  const offerById = new Map(cat.offers.map((o) => [Number(o.id), o]));
  const groupById = new Map(cat.groups.map((g) => [Number(g.id), g]));
  const byExt = new Map(), byName = new Map(), itemsByOffer = new Map();
  for (const it of cat.items) {
    const o = offerById.get(Number(it.offer_id));
    if (!o || o.archived_at) continue;
    // product_ext pode ter varios IDs da plataforma separados por virgula ou | (na Wiapy: checkout, produto entregue e order bump)
    if (it.product_ext) for (const k of String(it.product_ext).split(/[s,|;]+/).filter(Boolean)) (byExt.get(k) || byExt.set(k, []).get(k)).push(it);
    const n = norm(it.name); if (n) (byName.get(n) || byName.set(n, []).get(n)).push(it);
    (itemsByOffer.get(Number(it.offer_id)) || itemsByOffer.set(Number(it.offer_id), []).get(Number(it.offer_id))).push(it);
  }
  // unidades (cards)
  const units = new Map();
  for (const o of cat.offers) {
    if (o.archived_at) continue;
    const key = unitKeyOf(o);
    let u = units.get(key);
    if (!u) {
      const g = o.group_id ? groupById.get(Number(o.group_id)) : null;
      u = { key, name: g ? g.name : o.name, group_id: o.group_id ? Number(o.group_id) : null, offers: [], campaigns: new Set(), accounts: new Set(), links: [] };
      units.set(key, u);
    }
    u.offers.push({ id: Number(o.id), name: o.name, status: o.status, pixel_id: o.pixel_id, checkout_url: o.checkout_url, page_url: o.page_url, items: itemsByOffer.get(Number(o.id)) || [] });
  }
  // vinculos -> quem "reclama" cada campanha/conta
  const campClaims = new Map(), accClaims = new Map();
  const claim = (map, id, key) => { const l = map.get(id) || map.set(id, []).get(id); if (!l.includes(key)) l.push(key); };
  for (const l of cat.links) {
    let key = null;
    if (l.group_id) key = 'g' + l.group_id;
    else if (l.offer_id) { const o = offerById.get(Number(l.offer_id)); if (o && !o.archived_at) key = unitKeyOf(o); }
    const u = key && units.get(key);
    if (!u) continue;
    u.links.push(l);
    if (l.level === 'campaign') { u.campaigns.add(String(l.entity_id)); claim(campClaims, String(l.entity_id), key); }
    else { u.accounts.add(String(l.entity_id)); claim(accClaims, String(l.entity_id), key); }
  }
  for (const u of units.values()) {
    u.dupla = u.offers.length > 1;
    // desativada = todas as ofertas da unidade desativadas (dados guardados, fora das analises)
    const sts = u.offers.map((o) => o.status);
    u.status = sts.includes('active') ? 'active' : sts.length && sts.every((s) => s === 'disabled') ? 'disabled' : 'paused';
    u.subtitle = u.dupla ? u.offers.map((o) => o.name).join(' + ') : '';
  }
  // campanha/conta reclamada por oferta ativa e por desativada: o gasto fica so com a ativa
  for (const map of [campClaims, accClaims]) for (const [id, keys] of map) {
    const vivas = keys.filter((k) => units.get(k)?.status !== 'disabled');
    if (vivas.length && vivas.length < keys.length) map.set(id, vivas);
  }
  return { offerById, groupById, byExt, byName, itemsByOffer, units, campClaims, accClaims };
}

// Produtos de um pedido: lista [{id, title}] (o 1o e o principal)
function produtosDoPedido(o) {
  if (o._prods) return o._prods;
  let prods = [];
  if (o.raw && o.raw.length < 200000 && o.raw.includes('"products"')) {
    try {
      const r = JSON.parse(o.raw);
      if (Array.isArray(r.products)) {
        prods = r.products.map((p) => ({ id: p.id || p._id || p.product_id, title: p.title || p.name }));
        // Wiapy: valor real de cada linha (checkout.amount = principal; checkout.orderbump[] = bumps, na mesma ordem)
        const ck = r.checkout || {};
        const obs = Array.isArray(ck.orderbump) ? ck.orderbump : [];
        if (Number(ck.amount) > 0 && obs.length === prods.length - 1 && obs.every((b) => Number(b.amount) > 0)) {
          prods[0].amount = Number(ck.amount);
          obs.forEach((b, i) => { prods[i + 1].amount = Number(b.amount); });
        }
      }
    } catch { /* raw nao e JSON */ }
  }
  if (!prods.length) prods = [{ id: o.product_id, title: o.product_name }];
  o._prods = prods;
  return prods;
}

function achaItem(idx, prod, preferir, offerId) {
  let cands = (prod.id && idx.byExt.get(String(prod.id))) || [];
  if (!cands.length && prod.title) cands = idx.byName.get(norm(prod.title)) || [];
  if (offerId != null) {
    // bump: primeiro na mesma oferta; depois em qualquer oferta da mesma dupla
    const mesma = cands.filter((i) => Number(i.offer_id) === offerId);
    const o = idx.offerById.get(offerId);
    cands = mesma.length ? mesma : (o?.group_id ? cands.filter((i) => Number(idx.offerById.get(Number(i.offer_id))?.group_id) === Number(o.group_id)) : []);
  }
  if (!cands.length) return null;
  // mesmo produto em oferta ativa e em oferta desativada: fica com a ativa
  const vivos = cands.filter((i) => idx.offerById.get(Number(i.offer_id))?.status !== 'disabled');
  if (vivos.length) cands = vivos;
  for (const t of preferir) { const c = cands.find((i) => i.type === t); if (c) return c; }
  return cands[0];
}

// Resolve um pedido: oferta, unidade e as linhas (principal + bumps) com a parte do valor de cada uma
function resolver(o, idx) {
  if (o._res !== undefined) return o._res;
  const prods = produtosDoPedido(o);
  let first = achaItem(idx, prods[0], ['main', 'upsell', 'downsell', 'bump']);
  if (!first && o.product_id) first = achaItem(idx, { id: o.product_id, title: o.product_name }, ['main', 'upsell', 'downsell', 'bump']);
  if (!first) { o._res = null; return null; }
  const offerId = Number(first.offer_id);
  const offer = idx.offerById.get(offerId);
  const lines = [{ item: first, name: first.name, type: first.type === 'bump' ? 'main' : first.type, key: 'i' + first.id, amount: prods[0].amount }];
  for (const p of prods.slice(1)) {
    const it = achaItem(idx, p, ['bump', 'upsell', 'main'], offerId);
    lines.push({ item: it, name: it ? it.name : (p.title || 'Order bump'), type: 'bump', key: it ? 'i' + it.id : 'p' + (p.id || norm(p.title)), amount: p.amount });
  }
  // divide o valor do pedido entre as linhas: pelo valor real de cada linha (quando a plataforma manda),
  // senao proporcional ao preco cadastrado de cada item
  const bumps = lines.slice(1);
  const real = lines.every((l) => l.amount > 0);
  const price = (l) => (real ? l.amount : Number(l.item?.price) || 0);
  const total = lines.reduce((t, l) => t + price(l), 0);
  if (real || (price(lines[0]) > 0 && bumps.every((l) => price(l) > 0))) {
    for (const l of lines) l.share = total ? price(l) / total : 1 / lines.length;
  } else {
    const amt = o.amount || 0;
    let usado = 0;
    for (const l of bumps) { l.share = amt ? Math.min(price(l), Math.max(0, amt - usado)) / amt : 0; usado += price(l); }
    lines[0].share = Math.max(0, 1 - bumps.reduce((t, l) => t + l.share, 0));
  }
  o._res = { offer, offerId, unitKey: offer ? unitKeyOf(offer) : null, lines, kind: lines[0].type };
  return o._res;
}

// ---------- metricas por unidade ----------
function blankUnit(base) {
  return {
    ...base, spend_raw: 0, spend: 0, impressions: 0, clicks: 0, link_clicks: 0, lpv: 0, ic: 0, fb_purchases: 0,
    sales: 0, orders_main: 0, pending: 0, pending_amount: 0, refused: 0, refunded: 0, refunded_amount: 0,
    gross: 0, net: 0, fees: 0, taxes: 0, costs: 0,
    main_net: 0, bump_net: 0, bump_count: 0, bump_orders: 0, upsell_net: 0, upsell_count: 0,
    tracked: 0, last_sale_at: null, items: {}, methods: {}, hourly: Array.from({ length: 24 }, () => ({ sales: 0, net: 0, spend: 0 })),
    campaign_ids: new Set(),
  };
}
function finishUnit(u) {
  u.profit = u.net - u.spend - u.taxes - u.costs;
  u.roas = div(u.net, u.spend);
  u.margin = div(u.profit, u.net);
  u.cpa = div(u.spend, u.sales);
  u.ticket = div(u.gross, u.sales);
  u.arpu = div(u.net, u.sales);
  u.connect = div(u.lpv, u.link_clicks);
  u.ic_rate = div(u.ic, u.lpv);
  u.checkout_conv = div(u.sales, u.ic);
  u.ctr = div(u.link_clicks, u.impressions);
  u.cpc = div(u.spend, u.link_clicks);
  u.cpm = div(u.spend * 1000, u.impressions);
  u.cpi = div(u.spend, u.ic);
  u.approval = div(u.sales, u.sales + u.pending + u.refused);
  u.bump_take = div(u.bump_orders, u.sales);
  u.upsell_take = div(u.upsell_count, u.sales);
  u.tracked_rate = div(u.tracked, u.sales);
  u.pending_rate = div(u.pending_amount, u.gross + u.pending_amount);
  for (const m of Object.values(u.methods)) m.rate = div(m.approved, m.total);
  const its = Object.values(u.items);
  for (const it of its) it.take = it.type === 'main' ? div(it.count, u.sales) : div(it.count, u.sales);
  u.items_list = its.sort((a, b) => (a.type === 'main' ? -1 : 0) - (b.type === 'main' ? -1 : 0) || b.count - a.count);
  u.campaign_ids = [...u.campaign_ids];
  delete u.items;
  return u;
}

// Carrega tudo de um periodo: pedidos e insights com unidade resolvida
async function analisar(userId, from, to, { account } = {}) {
  const [cat, base] = await Promise.all([catalogo(userId), metrics.carregar(userId, from, to, account || 'all', true)]);
  const idx = indexar(cat);
  const { c, ents, orders, ins } = base;
  const units = new Map();
  const unitOf = (key) => {
    if (units.has(key)) return units.get(key);
    const src = idx.units.get(key);
    const u = blankUnit(src ? { key, name: src.name, dupla: src.dupla, status: src.status, subtitle: src.subtitle, group_id: src.group_id, offers: src.offers.map((o) => ({ id: o.id, name: o.name, status: o.status })) }
      : { key: 'none', name: 'Vendas sem oferta cadastrada', dupla: false, status: 'none', subtitle: '', offers: [] });
    units.set(key, u);
    return u;
  };
  for (const k of idx.units.keys()) unitOf(k);

  // gasto
  const adTax = 1 + c.adTaxPct / 100;
  const insUnit = [];
  for (const r of ins) {
    let keys = idx.campClaims.get(String(r.campaign_id)) || idx.accClaims.get(String(r.account_id)) || ['none'];
    const part = 1 / keys.length;
    for (const k of keys) {
      const u = unitOf(k);
      u.spend_raw += r.spend * part; u.impressions += r.impressions * part; u.clicks += r.clicks * part; u.link_clicks += r.link_clicks * part;
      u.lpv += r.lpv * part; u.ic += r.ic * part; u.fb_purchases += r.fb_purchases * part;
      if (r.campaign_id) u.campaign_ids.add(String(r.campaign_id));
      insUnit.push({ r, k, part });
    }
  }
  for (const u of units.values()) {
    u.spend = Math.round(u.spend_raw * adTax); u.spend_raw = Math.round(u.spend_raw);
    for (const f of ['impressions', 'clicks', 'link_clicks', 'lpv', 'ic', 'fb_purchases']) u[f] = Math.round(u[f]);
  }

  // vendas
  for (const o of orders) {
    const res = resolver(o, idx);
    o.unit = res?.unitKey || 'none';
    const u = unitOf(o.unit);
    const isMain = !res || res.kind === 'main';
    const m = (u.methods[o.payment_method] ||= { total: 0, approved: 0, amount: 0 });
    m.total++;
    if (o.status === 'approved') {
      m.approved++; m.amount += o.net;
      u.gross += o.amount; u.net += o.net; u.fees += o.fee; u.taxes += o.tax; u.costs += o.cost;
      const lines = res ? res.lines : [{ name: o.product_name || 'Produto', type: 'main', key: 'n' + norm(o.product_name), share: 1 }];
      for (const l of lines) {
        const it = (u.items[l.key] ||= { key: l.key, name: l.name, type: res && !isMain ? res.kind : l.type, count: 0, net: 0 });
        it.count++; it.net += Math.round(o.net * l.share);
      }
      if (isMain) {
        u.sales++;
        u.main_net += Math.round(o.net * lines[0].share);
        const b = lines.slice(1);
        if (b.length) { u.bump_orders++; u.bump_count += b.length; u.bump_net += b.reduce((t, l) => t + Math.round(o.net * l.share), 0); }
        if (o.attr.campaign) u.tracked++;
      } else { u.upsell_count++; u.upsell_net += o.net; }
      const h = c.local(o.created_at).getUTCHours();
      u.hourly[h].sales += isMain ? 1 : 0; u.hourly[h].net += o.net;
      if (!u.last_sale_at || o.created_at > u.last_sale_at) u.last_sale_at = o.created_at;
    } else if (o.status === 'pending') { if (isMain) { u.pending++; u.pending_amount += o.amount; } }
    else if (o.status === 'refunded' || o.status === 'chargeback') { u.refunded++; u.refunded_amount += o.amount; }
    else if (o.status === 'refused') { if (isMain) u.refused++; }
  }
  return { c, ents, orders, ins, insUnit, idx, cat, units, expenses: base.expenses };
}

const listaUnidades = (units) => [...units.values()].map(finishUnit);
// unidade que entra nas analises (desativadas e "sem oferta" ficam fora das listas)
const viva = (u) => u.key !== 'none' && u.status !== 'disabled';

// ---------- gasto por hora (snapshots gravados a cada sync) ----------
async function gastoPorHora(userId, c, date, porConta, isToday) {
  // porConta: Map account_id -> gasto bruto do dia (moeda da conta). Devolve Map conta -> [24] acumulado (moeda da conta)
  const snaps = await db.prepare('SELECT account_id, hour, spend FROM spend_snapshots WHERE user_id = ? AND date = ? ORDER BY hour').all(userId, date);
  const byAcc = new Map();
  for (const s of snaps) (byAcc.get(s.account_id) || byAcc.set(s.account_id, []).get(s.account_id)).push(s);
  const horaAgora = isToday ? c.local(nowISO()).getUTCHours() : 23;
  const out = new Map();
  for (const [acc, total] of porConta) {
    const arr = new Array(24).fill(0);
    const list = byAcc.get(acc) || [];
    if (list.length) {
      let last = 0, j = 0;
      for (let h = 0; h < 24; h++) {
        while (j < list.length && Number(list[j].hour) <= h) { last = Math.max(last, Number(list[j].spend)); j++; }
        arr[h] = last;
      }
      const max = arr[23] || last;
      const f = max > 0 ? total / max : 1;
      for (let h = 0; h < 24; h++) arr[h] = h > horaAgora ? null : Math.round(arr[h] * f);
    } else {
      // sem foto por hora: distribui de forma linear das 6h ate a hora atual
      const ini = 6, fim = Math.max(ini + 1, horaAgora);
      for (let h = 0; h < 24; h++) arr[h] = h > horaAgora ? null : Math.round(total * Math.max(0, Math.min(1, (h - ini + 1) / (fim - ini + 1))));
    }
    out.set(acc, arr);
  }
  return out;
}

// gasto por hora (em centavos de real, com imposto do Meta), somando as linhas de insight escolhidas
async function curvaGasto(userId, A, from, to, filtro = () => true) {
  const { c } = A;
  if (from !== to) return null;
  const porConta = new Map(), daUnidade = new Map();
  for (const { r, k, part } of A.insUnit) {
    if (r.date !== from) continue;
    porConta.set(r.account_id, (porConta.get(r.account_id) || 0) + r.spend * part);
    if (filtro(k)) daUnidade.set(r.account_id, (daUnidade.get(r.account_id) || 0) + r.spend * part);
  }
  const today = c.local(nowISO()).toISOString().slice(0, 10);
  const curvas = await gastoPorHora(userId, c, from, porConta, from === today);
  const adTax = 1 + c.adTaxPct / 100;
  const tot = new Array(24).fill(0);
  let corte = 24;
  for (const [acc, arr] of curvas) {
    const total = porConta.get(acc) || 0;
    const parte = total ? (daUnidade.get(acc) || 0) / total : 0;
    // as linhas de insight ja estao em real (loadInsights converte), entao o fator de cambio ja foi aplicado
    arr.forEach((v, h) => { if (v == null) corte = Math.min(corte, h); else tot[h] += v * parte * adTax; });
  }
  return tot.map((v, h) => (h >= corte ? null : Math.round(v)));
}

// ---------- endpoints ----------
const pubUnit = (u) => {
  const { hourly, methods, items_list, campaign_ids, ...rest } = u;
  return { ...rest, items: items_list, campaigns_count: campaign_ids.length };
};

async function listaOfertas(userId, { from, to }) {
  const A = await analisar(userId, from, to);
  const list = listaUnidades(A.units);
  const ativos = list.filter(viva);
  return {
    units: list.map(pubUnit).sort((a, b) => b.profit - a.profit),
    resumo: {
      positivas: ativos.filter((u) => (u.spend || u.net) && u.profit > 0).length,
      negativas: ativos.filter((u) => (u.spend || u.net) && u.profit <= 0).length,
      paradas: ativos.filter((u) => !u.spend && !u.net).length,
    },
  };
}

async function geral(userId, { from, to, unit }) {
  const A = await analisar(userId, from, to);
  const all = listaUnidades(A.units);
  const sel = unit && unit !== 'all' ? all.filter((u) => u.key === unit) : all;
  const sum = (f) => sel.reduce((t, u) => t + (u[f] || 0), 0);
  const k = {
    gross: sum('gross'), net: sum('net'), spend: sum('spend'), spend_raw: sum('spend_raw'), taxes: sum('taxes'), costs: sum('costs'), fees: sum('fees'),
    sales: sum('sales'), pending_amount: sum('pending_amount'), pending: sum('pending'), refunded_amount: sum('refunded_amount'), refunded: sum('refunded'),
    bump_net: sum('bump_net'), upsell_net: sum('upsell_net'), bump_orders: sum('bump_orders'), upsell_count: sum('upsell_count'),
    expenses: unit && unit !== 'all' ? 0 : A.expenses,
  };
  k.meta_tax = k.spend - k.spend_raw;
  k.profit = k.net - k.spend - k.taxes - k.costs;
  k.profit_real = k.profit - k.expenses;
  k.roas = div(k.net, k.spend);
  k.margin = div(k.profit, k.net);
  k.pending_rate = div(k.pending_amount, k.gross + k.pending_amount);
  k.refund_rate = div(k.refunded_amount, k.gross + k.refunded_amount);
  k.tax_total = k.taxes + k.meta_tax;
  k.bump_take = div(k.bump_orders, k.sales);

  const chave = (o) => !unit || unit === 'all' || o.unit === unit;
  // evolucao: por hora (1 dia) ou por dia, acumulado
  let evolucao;
  if (from === to) {
    const net = new Array(24).fill(0), luc = new Array(24).fill(0);
    for (const o of A.orders) if (o.status === 'approved' && chave(o)) { const h = A.c.local(o.created_at).getUTCHours(); net[h] += o.net; luc[h] += o.net - o.tax - o.cost; }
    const gasto = await curvaGasto(userId, A, from, to, (key) => !unit || unit === 'all' || key === unit);
    let an = 0, al = 0;
    const today = A.c.local(nowISO()).toISOString().slice(0, 10);
    const horaAgora = from === today ? A.c.local(nowISO()).getUTCHours() : 23;
    evolucao = { tipo: 'hora', pontos: net.map((v, h) => {
      an += v; al += luc[h];
      if (h > horaAgora) return { label: String(h).padStart(2, '0') + ':00', net: null, spend: null, profit: null };
      const g = gasto ? gasto[h] ?? null : null;
      return { label: String(h).padStart(2, '0') + ':00', net: an, spend: g, profit: g == null ? null : al - g };
    }) };
  } else {
    const dias = new Map();
    for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 864e5)) dias.set(d.toISOString().slice(0, 10), { net: 0, spend: 0, luc: 0 });
    for (const o of A.orders) if (o.status === 'approved' && chave(o)) { const dd = dias.get(A.c.local(o.created_at).toISOString().slice(0, 10)); if (dd) { dd.net += o.net; dd.luc += o.net - o.tax - o.cost; } }
    const adTax = 1 + A.c.adTaxPct / 100;
    for (const { r, k: key, part } of A.insUnit) if (!unit || unit === 'all' || key === unit) { const dd = dias.get(r.date); if (dd) dd.spend += r.spend * part * adTax; }
    let an = 0, ag = 0, al = 0;
    evolucao = { tipo: 'dia', pontos: [...dias.entries()].map(([d, v]) => { an += v.net; ag += v.spend; al += v.luc - v.spend; return { label: d.slice(8, 10) + '/' + d.slice(5, 7), net: an, spend: Math.round(ag), profit: Math.round(al) }; }) };
  }

  const ultimas = A.orders.filter(chave).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 6).map((o) => vendaPub(o, A));
  const comMov = all.filter((u) => viva(u) && (u.spend || u.net));
  return {
    cards: k,
    distribuicao: {
      positivas: comMov.filter((u) => u.profit > 0).sort((a, b) => b.profit - a.profit).map(({ key, name, status, profit, dupla }) => ({ key, name, status, profit, dupla })),
      negativas: comMov.filter((u) => u.profit <= 0).sort((a, b) => a.profit - b.profit).map(({ key, name, status, profit, dupla }) => ({ key, name, status, profit, dupla })),
      sem_oferta: (() => { const n = all.find((u) => u.key === 'none'); return n && (n.net || n.spend) ? { net: n.net, spend: n.spend, sales: n.sales } : null; })(),
    },
    evolucao,
    ultimas,
    top3: comMov.filter((u) => u.profit > 0).sort((a, b) => b.profit - a.profit).slice(0, 3).map(pubUnit),
    unidades: all.filter(viva).map((u) => ({ key: u.key, name: u.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function vendaPub(o, A) {
  const res = o._res;
  const u = A.idx.units.get(o.unit);
  const linhas = res ? res.lines.map((l) => l.name) : [o.product_name];
  return {
    id: o.id, created_at: o.created_at, status: o.status, amount: o.amount, net: o.net, method: o.payment_method, platform: o.platform,
    produto: linhas[0], bumps: linhas.slice(1), oferta: u ? u.name : null, unit: o.unit, kind: res?.kind || 'main',
    campanha: (o.utm_campaign || '').split('|')[0] || null, anuncio: (o.utm_content || '').split('|')[0] || null,
  };
}

// Tela "Campanhas" (gestao de trafego) de uma unidade
async function trafego(userId, { from, to, unit }, A0) {
  const A = A0 || await analisar(userId, from, to);
  const all = listaUnidades(A.units);
  const u = all.find((x) => x.key === unit) || all.filter(viva).sort((a, b) => b.profit - a.profit)[0];
  const chips = all.filter((x) => viva(x) || x.key === u?.key).map((x) => ({ key: x.key, name: x.name, dupla: x.dupla, profit: x.profit, roas: x.roas, mov: !!(x.spend || x.net) }));
  if (!u) return { chips, unit: null };
  const ords = A.orders.filter((o) => o.unit === u.key);

  // campanhas da unidade (gasto vinculado + vendas atribuidas pela UTM)
  const camps = new Map();
  const adTax = 1 + A.c.adTaxPct / 100;
  const camp = (id) => {
    if (!camps.has(id)) { const e = A.ents.byId.get(id); camps.set(id, { id, name: e?.name || id, status: e?.status, effective_status: e?.effective_status, daily_budget: e?.daily_budget, account_id: e?.account_id, currency: A.c.moedaDe[e?.account_id] || 'BRL', fx: A.c.fx(e?.account_id), spend: 0, impressions: 0, link_clicks: 0, lpv: 0, ic: 0, sales: 0, net: 0, pending: 0, v_play: 0, v_3s: 0, v_75: 0, v_thru: 0 }); }
    return camps.get(id);
  };
  for (const { r, k, part } of A.insUnit) if (k === u.key && r.campaign_id) { const x = camp(String(r.campaign_id)); x.spend += r.spend * part * adTax; x.impressions += r.impressions * part; x.link_clicks += r.link_clicks * part; x.lpv += r.lpv * part; x.ic += r.ic * part; }
  for (const o of ords) if (o.attr.campaign && (o._res?.kind || 'main') === 'main') {
    const x = camp(String(o.attr.campaign));
    if (o.status === 'approved') { x.sales++; x.net += o.net; } else if (o.status === 'pending') x.pending++;
  }
  const campanhas = [...camps.values()].map((x) => {
    x.spend = Math.round(x.spend); x.impressions = Math.round(x.impressions); x.link_clicks = Math.round(x.link_clicks); x.lpv = Math.round(x.lpv); x.ic = Math.round(x.ic);
    x.profit = x.net - x.spend; x.roas = div(x.net, x.spend); x.cpa = div(x.spend, x.sales); x.ctr = div(x.link_clicks, x.impressions); x.connect = div(x.lpv, x.link_clicks); x.cpc = div(x.spend, x.link_clicks);
    return x;
  }).sort((a, b) => b.spend - a.spend);

  // fontes, posicionamentos, pendentes
  const fontes = { 'Meta Ads': 0, 'Sem rastreio': 0, 'Outra origem rastreada': 0 };
  const posic = new Map();
  for (const o of ords) {
    if (o.status !== 'approved' || (o._res?.kind || 'main') !== 'main') continue;
    if (o.attr.campaign || /^(fb|facebook|ig|instagram|meta)/i.test(o.utm_source || '')) fontes['Meta Ads']++;
    else if (o.utm_source || o.src || o.sck) fontes['Outra origem rastreada']++;
    else fontes['Sem rastreio']++;
    if (o.utm_term) posic.set(o.utm_term.replace(/_/g, ' '), (posic.get(o.utm_term.replace(/_/g, ' ')) || 0) + 1);
  }
  const pendentes = ords.filter((o) => o.status === 'pending').sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 30)
    .map((o) => ({ id: o.id, created_at: o.created_at, amount: o.amount, method: o.payment_method, nome: o.customer_name, email: o.customer_email, telefone: o.customer_phone, produto: o._res?.lines[0]?.name || o.product_name }));

  // relatorio diario
  const dias = new Map();
  for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 864e5)) dias.set(d.toISOString().slice(0, 10), { date: d.toISOString().slice(0, 10), spend: 0, net: 0, sales: 0, pending: 0, bumps: 0, link_clicks: 0, lpv: 0, ic: 0 });
  for (const { r, k, part } of A.insUnit) if (k === u.key) { const d = dias.get(r.date); if (d) { d.spend += r.spend * part * adTax; d.link_clicks += r.link_clicks * part; d.lpv += r.lpv * part; d.ic += r.ic * part; } }
  for (const o of ords) {
    const d = dias.get(A.c.local(o.created_at).toISOString().slice(0, 10)); if (!d) continue;
    if (o.status === 'approved') { d.net += o.net - o.tax - o.cost; if ((o._res?.kind || 'main') === 'main') { d.sales++; d.bumps += Math.max(0, (o._res?.lines.length || 1) - 1); } }
    else if (o.status === 'pending') d.pending++;
  }
  const relatorio = [...dias.values()].map((d) => ({ ...d, spend: Math.round(d.spend), link_clicks: Math.round(d.link_clicks), lpv: Math.round(d.lpv), ic: Math.round(d.ic), profit: Math.round(d.net - d.spend), roas: div(d.net, d.spend), cpa: div(d.spend, d.sales) })).reverse();

  // vendas x investimento por hora (nao acumulado)
  let horas = null;
  if (from === to) {
    const gasto = await curvaGasto(userId, A, from, to, (k) => k === u.key);
    horas = u.hourly.map((h, i) => ({ hour: i, sales: h.sales, net: h.net, spend: gasto && gasto[i] != null ? gasto[i] - (i ? gasto[i - 1] || 0 : 0) : null }));
  }
  const src = A.idx.units.get(u.key);
  const pub = pubUnit({ ...u, items_list: u.items_list, campaign_ids: u.campaign_ids });
  return {
    chips, unit: pub, methods: u.methods, campanhas, fontes, posicionamentos: [...posic.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    pendentes, relatorio, horas,
    links: src ? src.links.map((l) => ({ id: l.id, level: l.level, entity_id: l.entity_id, entity_name: l.entity_name, account_id: l.account_id })) : [],
    offers: src ? src.offers.map((o) => ({ id: o.id, name: o.name, pixel_id: o.pixel_id, checkout_url: o.checkout_url, page_url: o.page_url })) : [],
  };
}

// Feed ao vivo (hoje)
async function aoVivo(userId, { unit }) {
  const c = await metrics.ctx(userId, '2000-01-01', '2000-01-01');
  const hoje = c.local(nowISO()).toISOString().slice(0, 10);
  const A = await analisar(userId, hoje, hoje);
  const ords = A.orders.filter((o) => !unit || unit === 'all' || o.unit === unit);
  const k = { aprovadas: 0, pendentes: 0, receita_aprovada: 0, receita_pendente: 0, eventos: ords.length };
  const horas = Array.from({ length: 24 }, () => 0);
  for (const o of ords) {
    horas[A.c.local(o.created_at).getUTCHours()]++;
    if (o.status === 'approved') { k.aprovadas++; k.receita_aprovada += o.net; }
    else if (o.status === 'pending') { k.pendentes++; k.receita_pendente += o.amount; }
  }
  const feed = ords.sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 60).map((o) => vendaPub(o, A));
  return { hoje, cards: k, horas, hora_atual: A.c.local(nowISO()).getUTCHours(), feed, unidades: [...A.idx.units.values()].filter(viva).map((u) => ({ key: u.key, name: u.name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

// Funil geral e por oferta
async function funil(userId, { from, to }) {
  const A = await analisar(userId, from, to);
  const all = listaUnidades(A.units).filter((u) => viva(u) && (u.spend || u.net || u.pending));
  const sum = (f) => all.reduce((t, u) => t + (u[f] || 0), 0);
  const geralF = { impressions: sum('impressions'), link_clicks: sum('link_clicks'), lpv: sum('lpv'), ic: sum('ic'), iniciadas: sum('sales') + sum('pending') + sum('refused'), sales: sum('sales'), bump_orders: sum('bump_orders'), upsell_count: sum('upsell_count') };
  return {
    geral: geralF,
    ofertas: all.sort((a, b) => b.net - a.net).map((u) => ({
      key: u.key, name: u.name, dupla: u.dupla, impressions: u.impressions, link_clicks: u.link_clicks, lpv: u.lpv, ic: u.ic,
      iniciadas: u.sales + u.pending + u.refused, sales: u.sales, pending: u.pending, connect: u.connect, ic_rate: u.ic_rate, checkout_conv: u.checkout_conv,
      approval: u.approval, ctr: u.ctr, bump_take: u.bump_take, bump_net: u.bump_net, upsell_take: u.upsell_take, upsell_net: u.upsell_net, net: u.net,
      itens: u.items_list.filter((i) => i.type !== 'main').map((i) => ({ name: i.name, type: i.type, count: i.count, net: i.net, take: i.take })).sort((a, b) => b.count - a.count),
      methods: u.methods,
    })),
  };
}

// ---------- Saude da oferta: checklist com semaforo (ok / warn / bad) em 5 grupos ----------
const P = (v, d = 0) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d).replace('.', ',') + '%');
const R = (c) => 'R$ ' + ((c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const faixa = (v, ok, warn, menorMelhor) => (v == null ? 'bad' : menorMelhor ? (v <= ok ? 'ok' : v <= warn ? 'warn' : 'bad') : (v >= ok ? 'ok' : v >= warn ? 'warn' : 'bad'));
// incluiHoje: "ultima venda" so faz sentido quando o periodo chega ate hoje
function checar(u, src, incluiHoje = true, agora = Date.now()) {
  const checks = [];
  const add = (grupo, nome, status, valor, meta, texto, acao) => checks.push({ grupo, nome, status, valor, meta, texto, acao: status === 'ok' ? null : acao });
  const itens = src.offers.flatMap((o) => o.items);
  const comPixel = src.offers.filter((o) => o.pixel_id).length;
  add('Cadastro', 'Pixel cadastrado', comPixel === src.offers.length ? 'ok' : comPixel ? 'warn' : 'bad', `${comPixel} de ${src.offers.length}`, 'todas', comPixel ? 'Pixel informado na oferta.' : 'Nenhuma oferta tem pixel.', 'Cadastre o ID do pixel em Gestão da Oferta → Cadastro.');
  add('Cadastro', 'Campanhas vinculadas', src.links.length ? 'ok' : 'bad', String(src.links.length), '1 ou mais', src.links.length ? `${src.links.length} vínculo(s) com contas/campanhas do Meta.` : 'Sem vínculo: o gasto desta oferta não entra na conta.', 'Vincule as campanhas em Campanhas → Vincular campanhas.');
  const semId = itens.filter((i) => !i.product_ext).length;
  add('Cadastro', 'Produtos ligados à plataforma', semId ? 'warn' : 'ok', semId ? `${semId} sem ID` : 'todos', 'ID em todos', semId ? `${semId} item(ns) sem o ID do produto: a venda casa só pelo nome.` : 'Todos os itens têm o ID do produto da plataforma.', 'Preencha o ID do produto da Wiapy em cada item.');
  const bumps = itens.filter((i) => i.type === 'bump').length, temUp = itens.some((i) => i.type === 'upsell');
  add('Cadastro', 'Order bump cadastrado', bumps ? 'ok' : 'warn', String(bumps), '1 ou mais', bumps ? `${bumps} bump(s)${temUp ? ' e upsell' : ''} no checkout.` : 'Nenhum bump cadastrado.', 'Cadastre ao menos 1 order bump: é receita extra sem gastar mais com anúncio.');
  if (!(u.spend || u.net)) {
    add('Resultado', 'Movimento', 'warn', 'parada', 'gasto ou venda', 'Sem gasto e sem venda no período.', 'Se a oferta parou de vez, desative em Gestão da Oferta.');
    return checks;
  }
  if (u.sales >= 5) add('Rastreio', 'Vendas rastreadas', faixa(u.tracked_rate, 0.8, 0.5), P(u.tracked_rate), '80%+', `${u.tracked} de ${u.sales} vendas chegaram com a campanha na UTM.`, 'Confira os parâmetros de URL dos anúncios e o script da página (Trackeamento).');
  if (u.link_clicks >= 50) add('Rastreio', 'Connect rate', faixa(u.connect, 0.6, 0.4), P(u.connect), '60%+', `${u.lpv} visualizações de página para ${u.link_clicks} cliques.`, 'Página lenta ou pixel sem PageView: teste a velocidade e o pixel da página.');
  if (u.impressions >= 3000) add('Funil', 'CTR do link', faixa(u.ctr, 0.012, 0.007), P(u.ctr, 2), '1,2%+', `${u.link_clicks} cliques em ${u.impressions.toLocaleString('pt-BR')} impressões · CPC ${R(u.cpc)}.`, 'Criativos com pouco clique: teste ganchos novos.');
  if (u.lpv >= 30) add('Funil', 'Página → checkout', faixa(u.ic_rate, 0.12, 0.06), P(u.ic_rate), '12%+', `${u.ic} checkouts de ${u.lpv} visitas.`, 'A página não está convencendo: revise headline, preço e provas.');
  if (u.ic >= 10) add('Funil', 'Checkout → venda', faixa(u.checkout_conv, 0.35, 0.2), P(u.checkout_conv), '35%+', `${u.sales} vendas de ${u.ic} checkouts.`, 'O checkout está perdendo gente: confira preço final, bumps e Pix.');
  const pix = u.methods?.pix;
  if (pix && pix.total >= 10) add('Venda', 'Aprovação do Pix', faixa(pix.rate, 0.75, 0.6), P(pix.rate), '75%+', `${pix.approved} de ${pix.total} Pix gerados foram pagos.`, 'Muito Pix sem pagar: ative a recuperação de Pix (WhatsApp/e-mail).');
  const card = u.methods?.credit_card;
  if (card && card.total >= 10) add('Venda', 'Aprovação do cartão', faixa(card.rate, 0.7, 0.5), P(card.rate), '70%+', `${card.approved} de ${card.total} cartões aprovados.`, 'Muitas recusas no cartão: veja o antifraude e as parcelas do checkout.');
  if (u.sales >= 5) add('Venda', 'Order bump (take rate)', faixa(u.bump_take, 0.25, 0.12), P(u.bump_take), '25%+', `${u.bump_orders} de ${u.sales} pedidos levaram bump · ${R(u.bump_net)}.`, 'Bump pouco atrativo: teste outro produto ou preço menor.');
  if (temUp && u.sales >= 10) add('Venda', 'Upsell', faixa(u.upsell_take, 0.08, 0.04), P(u.upsell_take), '8%+', `${u.upsell_count} upsell(s) · ${R(u.upsell_net)}.`, 'Upsell convertendo pouco: revise a oferta da página de upsell.');
  const reemb = div(u.refunded, u.sales + u.refunded);
  if (u.sales >= 10) add('Venda', 'Reembolso', faixa(reemb, 0.03, 0.07, true), P(reemb, 1), 'até 3%', `${u.refunded} reembolso(s) no período.`, 'Veja se a entrega chega e se a promessa da página bate com o produto.');
  add('Resultado', 'Lucro', u.profit > 0 ? 'ok' : 'bad', R(u.profit), 'positivo', `Faturou ${R(u.net)} e gastou ${R(u.spend)} (margem ${P(u.margin)}).`, 'Corte ou reduza as campanhas no vermelho (lista abaixo).');
  if (u.spend > 0) add('Resultado', 'ROAS', faixa(u.roas, 1.5, 1.1), u.roas == null ? '—' : u.roas.toFixed(2).replace('.', ','), '1,5+', `CPA ${R(u.cpa)} para ticket de ${R(u.ticket)}.`, 'ROAS apertado: escale só as campanhas acima de 1,5.');
  if (u.spend > 0 && incluiHoje) {
    const horas = u.last_sale_at ? (agora - Date.parse(u.last_sale_at)) / 36e5 : null;
    add('Resultado', 'Última venda', horas != null && horas <= 4 ? 'ok' : horas != null && horas <= 12 ? 'warn' : 'bad', horas == null ? 'nenhuma' : horas < 1 ? Math.round(horas * 60) + ' min' : horas.toFixed(1).replace('.', ',') + ' h', 'até 4 h', horas == null ? 'Nenhuma venda no período com gasto rodando.' : 'Tempo desde a última venda aprovada.', 'Gasto rodando sem vender: confira se a página e o checkout estão no ar.');
  }
  return checks;
}
const notaDe = (checks) => Math.round((checks.reduce((t, ch) => t + (ch.status === 'ok' ? 1 : ch.status === 'warn' ? 0.5 : 0), 0) / Math.max(1, checks.length)) * 100);

async function saude(userId, { from, to }) {
  const A = await analisar(userId, from, to);
  const all = listaUnidades(A.units).filter(viva);
  const hoje = to >= A.c.local(nowISO()).toISOString().slice(0, 10);
  const out = all.map((u) => {
    const checks = checar(u, A.idx.units.get(u.key), hoje);
    return { key: u.key, name: u.name, dupla: u.dupla, status: u.status, nota: notaDe(checks), parada: !(u.spend || u.net), checks, profit: u.profit, roas: u.roas, net: u.net, spend: u.spend, sales: u.sales };
  });
  // piores primeiro; as paradas (sem gasto e sem venda) vao para o fim
  return { ofertas: out.sort((a, b) => (a.parada - b.parada) || a.nota - b.nota) };
}

// Saude de UMA oferta: checklist detalhado, tendencia diaria, campanhas e pagamentos
async function saudeOferta(userId, { from, to, unit }) {
  const A = await analisar(userId, from, to);
  const src = A.idx.units.get(unit);
  if (!src) return { unit: null };
  const t = await trafego(userId, { from, to, unit }, A);
  const u = { ...t.unit, methods: t.methods };
  const checks = checar(u, src, to >= A.c.local(nowISO()).toISOString().slice(0, 10));
  // tendencia: o periodo escolhido, ou os ultimos 14 dias quando o periodo e curto
  const dias = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  let rel = t.relatorio;
  if (dias < 7) {
    const f14 = new Date(Date.parse(to + 'T00:00:00Z') - 13 * 864e5).toISOString().slice(0, 10);
    rel = (await trafego(userId, { from: f14, to, unit })).relatorio;
  }
  const ticket = u.sales ? u.net / u.sales : 2500;
  const campanhas = t.campanhas.map((x) => {
    let saude = 'neutro', motivo = 'Pouco gasto para avaliar.';
    if (!x.sales && x.spend >= ticket * 1.5) { saude = 'bad'; motivo = `Gastou ${R(x.spend)} sem venda.`; }
    else if (x.sales && x.roas >= 1.5) { saude = 'ok'; motivo = 'ROAS acima de 1,5: pode escalar.'; }
    else if (x.sales && x.roas >= 1) { saude = 'warn'; motivo = 'Empatando: segure o orçamento.'; }
    else if (x.sales) { saude = 'bad'; motivo = 'ROAS abaixo de 1: está dando prejuízo.'; }
    else if (x.spend >= ticket * 0.5) { saude = 'warn'; motivo = 'Ainda sem venda.'; }
    return { ...x, saude, motivo };
  });
  return {
    unit: u, nota: notaDe(checks), checks, campanhas, metodos: t.methods, links: src.links.length,
    serie: { dias: rel.length, curto: dias < 7, pontos: rel.slice().reverse() },
    offers: src.offers.map((o) => ({ id: o.id, name: o.name, status: o.status, pixel_id: o.pixel_id, page_url: o.page_url, checkout_url: o.checkout_url, itens: o.items.length, sem_id: o.items.filter((i) => !i.product_ext).length })),
  };
}

// Resumo da Oferta: o mesmo resumo do Meta, mas so com as vendas e o gasto de uma oferta
async function resumoOferta(userId, { from, to, account, unit }) {
  const A = await analisar(userId, from, to, { account });
  const unidades = [...A.units.values()].filter(viva).map((u) => ({ key: u.key, name: u.name, net: u.net })).sort((a, b) => a.name.localeCompare(b.name));
  // unit=all: todas as ofertas vivas somadas (sem as desativadas e sem as vendas "sem oferta")
  const todas = unit === 'all' && unidades.length > 0;
  let key = todas ? 'all' : unit && A.units.has(unit) ? unit : null;
  if (!key) key = unidades.slice().sort((a, b) => b.net - a.net)[0]?.key || null;
  const dentro = todas ? new Set(unidades.map((u) => u.key)) : new Set([key]);
  const orders = A.orders.filter((o) => dentro.has(o.unit));
  const ins = A.insUnit.filter((x) => dentro.has(x.k)).map(({ r, part }) => ({ ...r, spend: r.spend * part, impressions: r.impressions * part, clicks: r.clicks * part, link_clicks: r.link_clicks * part, lpv: r.lpv * part, ic: r.ic * part, fb_purchases: r.fb_purchases * part }));
  const d = await metrics.dashboard(userId, { from, to, account }, { c: A.c, orders, ins, expenses: 0 });
  for (const f of ['spend_raw', 'impressions', 'clicks', 'link_clicks', 'lpv', 'ic', 'fb_purchases']) d.cards[f] = Math.round(d.cards[f]);
  for (const f of ['impressions', 'link_clicks', 'lpv', 'ic']) d.funnel[f] = Math.round(d.funnel[f]);
  for (const x of d.daily) { x.spend = Math.round(x.spend); x.profit = Math.round(x.profit); }
  const src = todas ? null : A.idx.units.get(key);
  return { ...d, unit: key, unit_name: todas ? 'Todas as ofertas' : src?.name || null, unit_status: src?.status || null, unidades: unidades.map(({ key: k, name }) => ({ key: k, name })) };
}

// Criativos: anuncios agrupados por oferta + nome do anuncio
async function criativos(userId, { from, to, unit }) {
  const A = await analisar(userId, from, to);
  const adTax = 1 + A.c.adTaxPct / 100;
  const rows = new Map();
  const nome = (id) => A.ents.byId.get(String(id))?.name || String(id);
  const row = (k, adId) => {
    const nm = nome(adId);
    const key = k + '|' + nm.trim().toLowerCase();
    if (!rows.has(key)) { const u = A.units.get(k); rows.set(key, { key, unit: k, oferta: u?.name || '—', name: nm, ads: new Set(), active: false, spend: 0, impressions: 0, link_clicks: 0, lpv: 0, ic: 0, sales: 0, net: 0, pending: 0 }); }
    const r = rows.get(key); r.ads.add(String(adId));
    if (A.ents.byId.get(String(adId))?.effective_status === 'ACTIVE') r.active = true;
    return r;
  };
  const desat = (k) => A.idx.units.get(k)?.status === 'disabled';
  for (const { r, k, part } of A.insUnit) {
    if ((unit && unit !== 'all' && k !== unit) || desat(k)) continue;
    const x = row(k, r.ad_id);
    x.spend += r.spend * part * adTax; x.impressions += r.impressions * part; x.link_clicks += r.link_clicks * part; x.lpv += r.lpv * part; x.ic += r.ic * part;
    x.v_play += (r.v_play || 0) * part; x.v_3s += (r.v_3s || 0) * part; x.v_75 += (r.v_75 || 0) * part; x.v_thru += (r.v_thru || 0) * part;
  }
  for (const o of A.orders) {
    if (!o.attr.ad || (unit && unit !== 'all' && o.unit !== unit) || desat(o.unit)) continue;
    if ((o._res?.kind || 'main') !== 'main') continue;
    const x = row(o.unit, o.attr.ad);
    if (o.status === 'approved') { x.sales++; x.net += o.net; } else if (o.status === 'pending') x.pending++;
  }
  const list = [...rows.values()].map((x) => {
    x.spend = Math.round(x.spend); x.impressions = Math.round(x.impressions); x.link_clicks = Math.round(x.link_clicks); x.lpv = Math.round(x.lpv); x.ic = Math.round(x.ic);
    x.ads = x.ads.size; x.profit = x.net - x.spend; x.roas = div(x.net, x.spend); x.cpa = div(x.spend, x.sales); x.ctr = div(x.link_clicks, x.impressions); x.cpc = div(x.spend, x.link_clicks); x.connect = div(x.lpv, x.link_clicks); x.cpm = div(x.spend * 1000, x.impressions);
    // hook = assistiu 3 s / impressoes (o gancho segurou); retencao = assistiu 75% / assistiu 3 s (quem passou do gancho ficou no corpo)
    for (const f of ['v_play', 'v_3s', 'v_75', 'v_thru']) x[f] = Math.round(x[f]);
    x.hook = x.v_3s ? div(x.v_3s, x.impressions) : null; x.retencao = x.v_3s ? div(x.v_75, x.v_3s) : null; x.hold = x.v_75 ? div(x.v_75, x.impressions) : null;
    const ticket = x.sales ? x.net / x.sales : 2500;
    x.selo = x.sales >= 3 && x.roas >= 2 ? 'vencedor' : x.sales >= 1 && x.roas >= 1.3 ? 'bom' : !x.sales && x.spend >= ticket * 1.5 ? 'fraco' : x.roas != null && x.roas < 1 && x.spend >= ticket ? 'atencao' : 'teste';
    return x;
  }).filter((x) => x.spend || x.sales).sort((a, b) => b.spend - a.spend);
  return { criativos: list, unidades: [...A.idx.units.values()].filter(viva).map((u) => ({ key: u.key, name: u.name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

// Trackeamento: pixel, URLs e qualidade do rastreio de cada oferta (ultimos 7 dias)
async function trackeamento(userId, { from, to, publicUrl }) {
  const A = await analisar(userId, from, to);
  const all = listaUnidades(A.units).filter(viva);
  return {
    script: `<script src="${(publicUrl || '').replace(/\/$/, '')}/utms.js" async></script>`,
    params: 'utm_source=FB&utm_campaign={{campaign.name}}|{{campaign.id}}&utm_medium={{adset.name}}|{{adset.id}}&utm_content={{ad.name}}|{{ad.id}}&utm_term={{placement}}',
    ofertas: all.map((u) => {
      const src = A.idx.units.get(u.key);
      return {
        key: u.key, name: u.name, dupla: u.dupla,
        offers: src.offers.map((o) => ({ id: o.id, name: o.name, pixel_id: o.pixel_id, checkout_url: o.checkout_url, page_url: o.page_url })),
        links: src.links.length, sales: u.sales, tracked: u.tracked, tracked_rate: u.tracked_rate, connect: u.connect, link_clicks: u.link_clicks, lpv: u.lpv, ic: u.ic,
        fb_purchases: u.fb_purchases, last_sale_at: u.last_sale_at,
      };
    }).sort((a, b) => b.sales - a.sales),
  };
}

// ---------- CRUD ----------
function limpa(v, max = 300) { return v == null || v === '' ? null : String(v).trim().slice(0, max); }

async function salvarOferta(userId, body, id) {
  const name = limpa(body.name, 160);
  if (!name) throw Object.assign(new Error('Dê um nome para a oferta.'), { status: 400 });
  const status = ['active', 'paused', 'disabled'].includes(body.status) ? body.status : 'active';
  let groupId = body.group_id ? Number(body.group_id) : null;
  if (!groupId && limpa(body.new_group, 120)) {
    const r = await db.prepare('INSERT INTO offer_groups (user_id, name, created_at) VALUES (?, ?, ?)').run(userId, limpa(body.new_group, 120), nowISO());
    groupId = r.lastInsertRowid;
  }
  const campos = [name, status, groupId, limpa(body.pixel_id, 60), limpa(body.checkout_url, 1000), limpa(body.page_url, 500), limpa(body.notes, 2000)];
  if (id) {
    const ok = await db.prepare('SELECT id FROM offers WHERE user_id = ? AND id = ?').get(userId, id);
    if (!ok) throw Object.assign(new Error('Oferta não encontrada.'), { status: 404 });
    await db.prepare('UPDATE offers SET name = ?, status = ?, group_id = ?, pixel_id = ?, checkout_url = ?, page_url = ?, notes = ? WHERE user_id = ? AND id = ?').run(...campos, userId, id);
  } else {
    const r = await db.prepare('INSERT INTO offers (name, status, group_id, pixel_id, checkout_url, page_url, notes, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...campos, userId, nowISO());
    id = r.lastInsertRowid;
  }
  const st = [];
  if (Array.isArray(body.items)) {
    st.push(['DELETE FROM offer_items WHERE user_id = ? AND offer_id = ?', [userId, id]]);
    body.items.slice(0, 40).forEach((it, i) => {
      const nm = limpa(it.name, 200); if (!nm) return;
      st.push(['INSERT INTO offer_items (user_id, offer_id, type, name, price, product_ext, item_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [userId, id, TIPOS.includes(it.type) ? it.type : 'main', nm, Math.max(0, Math.round(Number(it.price) || 0)), limpa(it.product_ext, 200), i]]);
    });
  }
  if (Array.isArray(body.links)) {
    // vinculos da oferta (ou do grupo, quando a oferta esta num grupo)
    if (groupId) st.push(['DELETE FROM offer_links WHERE user_id = ? AND (group_id = ? OR offer_id = ?)', [userId, groupId, id]]);
    else st.push(['DELETE FROM offer_links WHERE user_id = ? AND offer_id = ?', [userId, id]]);
    for (const l of body.links.slice(0, 300)) {
      if (!l.entity_id || !['campaign', 'account'].includes(l.level)) continue;
      st.push(['INSERT INTO offer_links (user_id, offer_id, group_id, level, entity_id, entity_name, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [userId, groupId ? null : id, groupId || null, l.level, String(l.entity_id), limpa(l.entity_name, 200), limpa(l.account_id, 60)]]);
    }
  }
  if (st.length) await db.batch(st);
  return { id };
}

// vinculos de uma unidade inteira (tela Vincular Campanhas)
async function salvarVinculos(userId, unitKey, links) {
  const m = /^([go])(\d+)$/.exec(String(unitKey || ''));
  if (!m) throw Object.assign(new Error('Oferta inválida.'), { status: 400 });
  const id = Number(m[2]);
  const st = [];
  if (m[1] === 'g') st.push(['DELETE FROM offer_links WHERE user_id = ? AND (group_id = ? OR offer_id IN (SELECT id FROM offers WHERE user_id = ? AND group_id = ?))', [userId, id, userId, id]]);
  else st.push(['DELETE FROM offer_links WHERE user_id = ? AND offer_id = ?', [userId, id]]);
  for (const l of (links || []).slice(0, 300)) {
    if (!l.entity_id || !['campaign', 'account'].includes(l.level)) continue;
    st.push(['INSERT INTO offer_links (user_id, offer_id, group_id, level, entity_id, entity_name, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, m[1] === 'o' ? id : null, m[1] === 'g' ? id : null, l.level, String(l.entity_id), limpa(l.entity_name, 200), limpa(l.account_id, 60)]]);
  }
  await db.batch(st);
  return { ok: true, links: st.length - 1 };
}

async function arquivarOferta(userId, id, arquivar = true) {
  await db.prepare('UPDATE offers SET archived_at = ? WHERE user_id = ? AND id = ?').run(arquivar ? nowISO() : null, userId, id);
}
async function separarOferta(userId, id) {
  await db.prepare('UPDATE offers SET group_id = NULL WHERE user_id = ? AND id = ?').run(userId, id);
}
async function setStatusOferta(userId, unitKey, status) {
  const m = /^([go])(\d+)$/.exec(String(unitKey || ''));
  if (!m || !['active', 'paused', 'disabled'].includes(status)) throw Object.assign(new Error('Pedido inválido.'), { status: 400 });
  if (m[1] === 'g') await db.prepare('UPDATE offers SET status = ? WHERE user_id = ? AND group_id = ?').run(status, userId, Number(m[2]));
  else await db.prepare('UPDATE offers SET status = ? WHERE user_id = ? AND id = ?').run(status, userId, Number(m[2]));
}

// Produtos vistos nos pedidos (para escolher o ID ao cadastrar um item)
async function produtosVistos(userId) {
  const rows = await db.prepare('SELECT raw, product_id, product_name FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 3000').all(userId);
  const vistos = new Map();
  for (const o of rows) for (const p of produtosDoPedido(o)) {
    if (!p.id) continue;
    const v = vistos.get(String(p.id)) || { id: String(p.id), title: p.title, count: 0 };
    v.count++; vistos.set(String(p.id), v);
  }
  return [...vistos.values()].sort((a, b) => b.count - a.count);
}

// Contas e campanhas para vincular
async function alvosMeta(userId) {
  const [contas, camps] = await db.multi([
    ['SELECT id, name, enabled, currency, account_status FROM ad_accounts WHERE user_id = ? ORDER BY name', [userId]],
    ["SELECT id, name, account_id, effective_status FROM entities WHERE user_id = ? AND level = 'campaign' ORDER BY name", [userId]],
  ]);
  return { contas, campanhas: camps };
}

module.exports = {
  catalogo, indexar, resolver, analisar, listaUnidades, listaOfertas, geral, trafego, aoVivo, funil, saude, saudeOferta, resumoOferta, criativos, trackeamento,
  salvarOferta, salvarVinculos, arquivarOferta, separarOferta, setStatusOferta, produtosVistos, alvosMeta, norm,
};
