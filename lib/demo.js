'use strict';
// Gera dados de demonstracao realistas (conta, campanhas, metricas e vendas dos ultimos 30 dias).
const { db, getSettings } = require('./db');

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const FIRST = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elaine', 'Felipe', 'Gabriela', 'Henrique', 'Isabela', 'João', 'Larissa', 'Marcos', 'Natália', 'Otávio', 'Paula', 'Rafael', 'Sabrina', 'Thiago', 'Vanessa', 'Wesley'];
const LAST = ['Silva', 'Souza', 'Oliveira', 'Santos', 'Pereira', 'Lima', 'Costa', 'Ferreira', 'Almeida', 'Ribeiro', 'Carvalho', 'Gomes'];

async function clearDemo(userId) {
  await db.batch([
    ["DELETE FROM insights WHERE user_id = ? AND account_id LIKE 'act_demo%'", [userId]],
    ["DELETE FROM entities WHERE user_id = ? AND account_id LIKE 'act_demo%'", [userId]],
    ["DELETE FROM ad_accounts WHERE user_id = ? AND id LIKE 'act_demo%'", [userId]],
    ["DELETE FROM orders WHERE user_id = ? AND external_id LIKE 'demo_%'", [userId]],
  ]);
}

async function loadDemo(userId) {
  await clearDemo(userId);
  const r = rng(42 + userId);
  const off = Number((await getSettings(userId)).tz_offset) || -3;
  const pickOne = (arr) => arr[Math.floor(r() * arr.length)];
  let idSeq = 120210000000000;
  const nid = () => String(idSeq += Math.floor(r() * 9000) + 1000);

  const products = [
    { name: 'Método Seca Rápido 30D', price: 9700, w: 0.62 },
    { name: 'Order Bump - Cardápio Low Carb', price: 2700, w: 0.25 },
    { name: 'Upsell - Acompanhamento VIP', price: 14700, w: 0.13 },
  ];
  const accounts = [
    { id: 'act_demo1', name: 'CA 01 - Seca Rápido' },
    { id: 'act_demo2', name: 'CA 02 - Escala' },
  ];
  const plan = [
    { acc: 0, name: '[ABO] Seca Rápido - Público Aberto', quality: 2.4, budget: 15000 },
    { acc: 0, name: '[CBO] Seca Rápido - Interesses Fitness', quality: 1.7, budget: 30000 },
    { acc: 0, name: '[TESTE] Criativos Novos - Vídeo UGC', quality: 0.8, budget: 8000 },
    { acc: 1, name: '[ESCALA] Seca Rápido - LAL Compradores 1%', quality: 2.9, budget: 60000 },
    { acc: 1, name: '[REMKT] Visitantes 7D', quality: 3.6, budget: 5000 },
  ];
  const audiences = ['Aberto 25-45', 'Mulheres 30-55', 'LAL 1% Compradores', 'Interesse Emagrecimento', 'Advantage+'];
  const creatives = ['Vídeo Depoimento 01', 'Vídeo UGC Antes e Depois', 'Imagem Estática Oferta', 'Carrossel Receitas', 'Vídeo Hook Pergunta'];

  const now = new Date().toISOString();
  const st = [];
  const ent = (`INSERT INTO entities (user_id, id, level, account_id, campaign_id, adset_id, name, status, effective_status, daily_budget, lifetime_budget, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`);
  const ins = `INSERT INTO insights (user_id, date, ad_id, adset_id, campaign_id, account_id, spend, impressions, clicks, link_clicks, lpv, ic, fb_purchases)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date, ad_id) DO UPDATE SET spend = excluded.spend, impressions = excluded.impressions, clicks = excluded.clicks,
      link_clicks = excluded.link_clicks, lpv = excluded.lpv, ic = excluded.ic, fb_purchases = excluded.fb_purchases`;
  const ord = (`INSERT INTO orders (user_id, platform, external_id, status, payment_method, amount, gateway_fee, product_id, product_name,
    customer_name, customer_email, customer_phone, utm_source, utm_campaign, utm_medium, utm_content, utm_term, campaign_id, adset_id, ad_id,
    created_at, approved_at, refunded_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  let orderSeq = 1;
  const nowLocal = new Date(Date.now() + off * 3600e3);
  const todayStr = nowLocal.toISOString().slice(0, 10);
  const hourNow = nowLocal.getUTCHours();

  {
    for (const a of accounts) {
      st.push([`INSERT INTO ad_accounts (user_id, id, profile_id, name, currency, timezone, account_status, enabled, last_sync) VALUES (?, ?, NULL, ?, 'BRL', 'America/Sao_Paulo', 1, 1, ?)`,
        [userId, a.id, a.name, now]]);
    }
    for (const p of plan) {
      const acc = accounts[p.acc].id;
      const campId = nid();
      const isCbo = p.name.includes('CBO') || p.name.includes('ESCALA');
      const campActive = p.quality >= 1 || r() > 0.5;
      st.push([ent, [userId, campId, 'campaign', acc, campId, null, p.name, campActive ? 'ACTIVE' : 'PAUSED', campActive ? 'ACTIVE' : 'PAUSED', isCbo ? p.budget : null, now]]);
      const nSets = 2 + Math.floor(r() * 2);
      for (let s = 0; s < nSets; s++) {
        const setId = nid();
        const setName = `${String(s + 1).padStart(2, '0')} - ${pickOne(audiences)}`;
        const setActive = campActive && r() > 0.15;
        st.push([ent, [userId, setId, 'adset', acc, campId, setId, setName, setActive ? 'ACTIVE' : 'PAUSED', setActive ? 'ACTIVE' : 'PAUSED', isCbo ? null : Math.round(p.budget / nSets / 100) * 100, now]]);
        const nAds = 2 + Math.floor(r() * 2);
        for (let d = 0; d < nAds; d++) {
          const adId = nid();
          const adName = `AD${String(d + 1).padStart(2, '0')} - ${pickOne(creatives)}`;
          const adActive = setActive && r() > 0.1;
          st.push([ent, [userId, adId, 'ad', acc, campId, setId, adName, adActive ? 'ACTIVE' : 'PAUSED', adActive ? 'ACTIVE' : 'PAUSED', null, now]]);
          const adQuality = p.quality * (0.5 + r());
          const dailyBase = p.budget / nSets / nAds;

          for (let day = 29; day >= 0; day--) {
            const date = new Date(Date.parse(todayStr) - day * 86400e3).toISOString().slice(0, 10);
            const dayFrac = day === 0 ? Math.max(0.05, hourNow / 24) : 1;
            const spend = Math.round(dailyBase * (0.6 + r() * 0.8) * dayFrac);
            const cpm = 1800 + r() * 2500;
            const impressions = Math.round((spend / cpm) * 1000);
            const ctr = 0.008 + r() * 0.017;
            const link_clicks = Math.round(impressions * ctr);
            const clicks = Math.round(link_clicks * (1.2 + r() * 0.5));
            const lpv = Math.round(link_clicks * (0.65 + r() * 0.2));
            const ic = Math.round(lpv * (0.08 + r() * 0.1));
            // vendas esperadas proporcionais ao gasto e a "qualidade" do anuncio
            const expectedRevenue = spend * adQuality * (0.6 + r() * 0.8);
            let revenue = 0, sales = 0;
            while (revenue < expectedRevenue && sales < ic + 3) {
              const roll = r();
              const prod = roll < products[0].w ? products[0] : roll < products[0].w + products[1].w ? products[1] : products[2];
              // evita "arredondar para cima": a ultima venda so entra proporcionalmente ao que falta
              const remaining = expectedRevenue - revenue;
              if (prod.price > remaining && r() > remaining / prod.price) break;
              const statusRoll = r();
              const method = r() < 0.68 ? 'pix' : r() < 0.85 ? 'credit_card' : 'boleto';
              let status = 'approved';
              if (method === 'pix' && statusRoll < 0.22) status = 'pending';
              else if (method === 'boleto' && statusRoll < 0.55) status = 'pending';
              else if (method === 'credit_card' && statusRoll < 0.12) status = 'refused';
              else if (statusRoll > 0.965) status = 'refunded';
              else if (statusRoll > 0.958) status = 'chargeback';
              const maxHour = day === 0 ? Math.max(0, hourNow) : 23;
              const hour = Math.min(maxHour, Math.floor(Math.pow(r(), 0.8) * 16) + 7);
              const created = new Date(Date.parse(date + 'T00:00:00Z') + (hour * 3600 + Math.floor(r() * 3600)) * 1000 - off * 3600e3);
              const createdISO = created.toISOString();
              const fee = Math.round(prod.price * 0.0899 + 249);
              const f = pickOne(FIRST), l = pickOne(LAST);
              st.push([ord, [userId, 'kiwify', `demo_${orderSeq++}`, status, method, prod.price, fee, null, prod.name,
                `${f} ${l}`, `${f.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}.${l.toLowerCase()}${Math.floor(r() * 99)}@gmail.com`, `119${Math.floor(10000000 + r() * 89999999)}`,
                'FB', `${p.name}|${campId}`, `${setName}|${setId}`, `${adName}|${adId}`, pickOne(['Facebook_Mobile_Feed', 'Instagram_Stories', 'Instagram_Reels', 'Instagram_Feed']),
                campId, setId, adId, createdISO, status === 'approved' || status === 'refunded' || status === 'chargeback' ? createdISO : null,
                status === 'refunded' || status === 'chargeback' ? createdISO : null, createdISO]]);
              if (status === 'approved') { revenue += prod.price - fee; sales++; }
            }
            st.push([ins, [userId, date, adId, setId, campId, acc, spend, impressions, clicks, link_clicks, lpv, Math.max(ic, sales), Math.round(sales * (0.7 + r() * 0.3))]]);
          }
        }
      }
    }
    // algumas vendas organicas / sem rastreamento
    for (let i = 0; i < 25; i++) {
      const day = Math.floor(r() * 30);
      const created = new Date(Date.parse(todayStr) - day * 86400e3 + Math.floor(r() * 12 + 8) * 3600e3 - off * 3600e3);
      if (created > new Date()) continue;
      const f = pickOne(FIRST), l = pickOne(LAST);
      st.push([ord, [userId, 'kiwify', `demo_${orderSeq++}`, 'approved', 'pix', 9700, 1121, null, products[0].name, `${f} ${l}`, null, null,
        r() > 0.5 ? 'instagram_bio' : null, null, null, null, null, null, null, null, created.toISOString(), created.toISOString(), null, created.toISOString()]]);
    }
    st.push(["INSERT INTO products (user_id, name, cost) VALUES (?, ?, 0) ON CONFLICT DO NOTHING", [userId, products[0].name]]);
  }
  await db.batch(st);
  return { orders: orderSeq - 1 };
}

module.exports = { loadDemo, clearDemo };
