#!/usr/bin/env node
'use strict';
/* Instala o agente de acesso remoto para abrir sozinho com o Windows (sem janela) e ja o liga agora.
   node agente/instalar.cjs            instala e liga
   node agente/instalar.cjs --remover  fecha o agente e tira do inicio do Windows
   Precisa da variavel de usuario TRACKER_API_TOKEN (o token da API em Configuracoes do painel). */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const startup = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const vbs = path.join(startup, 'LowSpy Acesso Remoto.vbs');
const agente = path.join(__dirname, 'acesso-remoto.cjs');

function fechar() {
  try { execFileSync(process.execPath, [agente, '--sair'], { stdio: 'inherit', windowsHide: true }); } catch { /* nada rodando */ }
}

if (process.platform !== 'win32') { console.error('O agente foi feito para Windows.'); process.exit(1); }
if (process.argv.includes('--remover')) {
  fechar();
  if (fs.existsSync(vbs)) fs.unlinkSync(vbs);
  console.log('Agente removido do início do Windows.');
  process.exit(0);
}

let temToken = !!process.env.TRACKER_API_TOKEN;
if (!temToken) { try { temToken = /TRACKER_API_TOKEN/.test(execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'TRACKER_API_TOKEN'], { encoding: 'utf8' })); } catch { /* sem */ } }
if (!temToken) {
  console.error('Falta a variável de usuário TRACKER_API_TOKEN. Copie o token da API em Configurações do painel e rode:\n  setx TRACKER_API_TOKEN "SEU_TOKEN"');
  process.exit(1);
}

const q = (s) => '""' + s + '""';
fs.mkdirSync(startup, { recursive: true });
fs.writeFileSync(vbs, [
  "' LowSpy Tracker: agente de acesso remoto (abre escondido quando o Windows liga)",
  'Set s = CreateObject("WScript.Shell")',
  `s.Run "${q(process.execPath)} ${q(agente)}", 0, False`,
  '',
].join('\r\n'));
console.log('Instalado no início do Windows:', vbs);

fechar(); // se ja tinha um rodando (versao antiga), fecha antes
spawn('wscript.exe', [vbs], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
console.log('Agente ligado. Log em:', path.join(process.env.LOCALAPPDATA || '', 'lowspy-agente', 'agente.log'));
