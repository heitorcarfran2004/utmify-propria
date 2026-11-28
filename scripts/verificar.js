'use strict';
// Confere se o projeto esta pronto para rodar: versao do Node, marca.json e arquivos.
// Uso: npm run verificar
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
let erros = 0;
const ok = (m) => console.log('  [ok]   ' + m);
const falha = (m) => { console.log('  [ERRO] ' + m); erros++; };

const [maj, min] = process.versions.node.split('.').map(Number);
if (maj > 22 || (maj === 22 && min >= 13)) ok(`Node.js ${process.versions.node}`);
else falha(`Node.js ${process.versions.node}: precisa ser 22.13 ou mais novo (https://nodejs.org)`);

let m = null;
try { m = JSON.parse(fs.readFileSync(path.join(raiz, 'marca.json'), 'utf8')); ok('marca.json valido'); }
catch (e) { falha('marca.json com erro: ' + e.message); }
if (m) {
  if (!m.nome || String(m.nome).length > 30) falha('marca.json: "nome" vazio ou com mais de 30 caracteres'); else ok(`Nome do painel: ${m.nome}`);
  for (const k of ['cor_principal', 'cor_secundaria']) if (m[k] && !/^#[0-9a-f]{6}$/i.test(m[k])) falha(`marca.json: "${k}" precisa ser uma cor no formato #RRGGBB`);
  if (m.id && !/^[a-z0-9-]+$/.test(m.id)) falha('marca.json: "id" so pode ter letras minusculas, numeros e hifen');
}

for (const f of ['server.js', 'lib/db.js', 'lib/meta.js', 'lib/metrics.js', 'lib/orders.js', 'lib/parsers.js', 'lib/demo.js', 'lib/marca.js', 'public/index.html', 'public/app.js', 'public/app.css', 'public/utms.js']) {
  if (!fs.existsSync(path.join(raiz, f))) falha('Arquivo faltando: ' + f);
}
if (!erros) {
  try { require('node:sqlite'); ok('SQLite embutido do Node disponivel'); } catch { falha('node:sqlite indisponivel: atualize o Node.js'); }
}
console.log(erros ? `\n  ${erros} problema(s) encontrado(s).\n` : '\n  Tudo certo. Rode INICIAR.bat (Windows) ou npm start.\n');
process.exit(erros ? 1 : 0);
