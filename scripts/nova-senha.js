'use strict';
// Troca a senha de um usuario direto no banco (para quando esquecer a senha).
// Uso:  npm run senha -- email@exemplo.com NovaSenha123
// Na VPS: cd /opt/<id> && sudo -u <id> DATA_DIR=/opt/<id>/data node scripts/nova-senha.js email NovaSenha
const crypto = require('node:crypto');
const { db } = require('../lib/db');

(async () => {
const [email, senha] = process.argv.slice(2);
if (!email || !senha || senha.length < 6) {
  console.log('\n  Uso: npm run senha -- email@exemplo.com NovaSenha (minimo 6 caracteres)\n');
  const users = await db.prepare('SELECT email FROM users').all();
  if (users.length) console.log('  Usuarios cadastrados: ' + users.map((u) => u.email).join(', ') + '\n');
  process.exit(1);
}
const u = await db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase().trim());
if (!u) { console.log(`\n  Nenhum usuario com o e-mail ${email}\n`); process.exit(1); }
const salt = crypto.randomBytes(16).toString('hex');
await db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(`${salt}:${crypto.scryptSync(senha, salt, 64).toString('hex')}`, u.id);
await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
console.log(`\n  Senha de ${email} alterada.\n`);
})();
