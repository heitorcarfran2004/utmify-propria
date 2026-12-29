'use strict';
// Entregador Digital: pagina publica onde o cliente digita o e-mail da compra e recebe o link de acesso do que comprou.
// Devolve so o nome do material e o link do app (o app confere o e-mail de novo). Nada de nome, telefone ou valor.
const { db } = require('./db');
const { APPS } = require('./apps');

// produtos de entrada que nao estao na lista de APPS (por pedaco do nome)
const POR_NOME = [
  { termo: 'moveis em gesso', nome: 'Móveis em Gesso', url: 'https://acesso-arqvivamoveisemgesso.vercel.app/' },
  { termo: 'piscina de alvenaria', nome: 'Piscina de Alvenaria', url: 'https://acesso-arqvivapiscinas.vercel.app/' },
];
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const J = (s) => { try { return JSON.parse(s) || []; } catch { return []; } };

// limite simples por IP (a pagina e publica)
const TENT = new Map();
function limite(ip) {
  const agora = Date.now();
  const l = (TENT.get(ip) || []).filter((t) => agora - t < 60000);
  l.push(agora); TENT.set(ip, l);
  if (TENT.size > 5000) TENT.clear();
  return l.length <= 8;
}

async function acessos(emailCru, ip) {
  const email = String(emailCru || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160) return { erro: 'Digite o e-mail que você usou na compra.' };
  if (!limite(ip || 'x')) return { erro: 'Muitas tentativas. Espere um minuto e tente de novo.' };
  const pedidos = await db.prepare("SELECT product_id, product_name FROM orders WHERE lower(customer_email) = ? AND status = 'approved' ORDER BY id DESC LIMIT 60").all(email);
  if (!pedidos.length) return { acessos: [], outros: 0 };
  const fluxos = await db.prepare("SELECT nome, produtos, link_entrega FROM wa_fluxos WHERE link_entrega IS NOT NULL AND link_entrega <> ''").all();
  const achados = new Map();
  let outros = 0;
  for (const p of pedidos) {
    const n = norm(p.product_name);
    const app = APPS.find((a) => a.checkouts.includes(String(p.product_id || '')));
    const fx = !app && fluxos.find((f) => J(f.produtos).some((t) => n.includes(norm(t))));
    const pn = !app && !fx && POR_NOME.find((x) => n.includes(x.termo));
    const item = app ? { nome: app.nome, url: app.url } : fx ? { nome: fx.nome, url: fx.link_entrega } : pn ? { nome: pn.nome, url: pn.url } : null;
    if (item) achados.set(item.url.replace(/\/+$/, ''), { nome: item.nome, url: item.url });
    else outros++;
  }
  return { acessos: [...achados.values()], outros };
}

module.exports = { acessos };
