'use strict';
// Le o arquivo marca.json (nome, cores e textos do painel).
// Para personalizar o painel, edite somente o marca.json na raiz do projeto.
const fs = require('node:fs');
const path = require('node:path');

const PADRAO = {
  nome: 'MeuTrack',
  id: 'meutrack',
  slogan: 'rastreamento de anúncios',
  titulo_login: 'Saiba exatamente quais anúncios dão lucro.',
  texto_login: 'Rastreamento avançado de Facebook Ads: conecte suas contas de anúncio e suas plataformas de venda e veja o resultado real de cada criativo.',
  cor_principal: '#2f6bff',
  cor_secundaria: '#7c3aed',
  cadastro_aberto: false,
  porta: 3000,
};

const HEX = /^#[0-9a-f]{6}$/i;

function carregar() {
  let lido = {};
  try {
    lido = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'marca.json'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('  Aviso: marca.json invalido, usando o padrao.', e.message);
  }
  const m = { ...PADRAO, ...lido };
  if (!HEX.test(m.cor_principal)) m.cor_principal = PADRAO.cor_principal;
  if (!HEX.test(m.cor_secundaria)) m.cor_secundaria = PADRAO.cor_secundaria;
  m.id = String(m.id || m.nome).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'painel';
  m.cadastro_aberto = m.cadastro_aberto === true;
  return m;
}

// Versao mais clara da cor (usada em textos/links sobre fundo escuro)
function clarear(hex, f = 0.25) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * f));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

const marca = carregar();
marca.cor_clara = clarear(marca.cor_principal);

module.exports = marca;
