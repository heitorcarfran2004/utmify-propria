#!/usr/bin/env node
'use strict';
/* Agente de acesso remoto do LowSpy Tracker (roda no PC, Windows, sem npm install).
   - Entra no painel com o token da API (variavel de usuario do Windows TRACKER_API_TOKEN).
   - A cada 1 a 4 s faz um "ping": avisa que esta vivo, entrega as conversas do Claude Code deste PC,
     o texto da conversa aberta no celular e o andamento das mensagens; recebe os comandos novos.
   - Mensagem do celular: roda o Claude da extensao do VS Code em modo sem tela (-p) na mesma conversa (--resume).
   - Tela ao vivo: so enquanto alguem esta olhando, manda ~1 print por segundo e executa clique, rolagem e teclado.
   - Audio do celular: transcreve aqui no PC com o Whisper (agente/transcrever.py) e manda o texto para o Claude.
   - Anexos do celular (fotos, prints, PDFs): salva em Downloads\\Anexos do celular e passa os caminhos para o Claude abrir.
   - Mantem o PC acordado (sem suspender por inatividade) enquanto estiver rodando, se o ajuste "Manter acordado" estiver ligado.
   Uso: node agente/acesso-remoto.cjs        (o agente/instalar.cjs poe para abrir sozinho com o Windows)
        node agente/acesso-remoto.cjs --sair (fecha o agente que estiver rodando) */
const os = require('os');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const VERSAO = '1.3';
const URL_BASE = (process.env.TRACKER_URL || 'https://lowspytracker.vercel.app').replace(/\/+$/, '');
const NOME = process.env.REMOTO_NOME || os.hostname();
const PORTA_TRAVA = Number(process.env.REMOTO_TRAVA) || 47231; // uma copia so por PC
const PASTA = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'lowspy-agente');
const LOG = path.join(PASTA, 'agente.log');
const PROJETOS = path.join(os.homedir(), '.claude', 'projects');
const PASTA_PADRAO = [path.join(os.homedir(), 'OneDrive', 'Desktop', 'Claude', 'Visual St - Claude'), os.homedir()].find((p) => fs.existsSync(p));
fs.mkdirSync(PASTA, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(...a) {
  const l = new Date().toISOString() + ' ' + a.join(' ') + '\n';
  try { if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2e6) fs.renameSync(LOG, LOG + '.1'); fs.appendFileSync(LOG, l); } catch { /* sem log */ }
  if (process.stdout.isTTY) process.stdout.write(l);
}
function tokenDoWindows() {
  if (process.env.TRACKER_API_TOKEN) return process.env.TRACKER_API_TOKEN.trim();
  try {
    const o = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'TRACKER_API_TOKEN'], { encoding: 'utf8', windowsHide: true });
    const m = o.match(/TRACKER_API_TOKEN\s+REG_\w+\s+(\S+)/);
    return m ? m[1] : null;
  } catch { return null; }
}

/* ---------- uma copia so ---------- */
function travar() {
  return new Promise((resolve) => {
    const srv = net.createServer((c) => c.on('data', (d) => { if (String(d).includes('sair')) { log('pedido para sair'); c.end('ok'); sair(); } }));
    srv.once('error', () => resolve(false));
    srv.listen(PORTA_TRAVA, '127.0.0.1', () => resolve(true));
  });
}
function pedirSaida() {
  return new Promise((resolve) => {
    const c = net.connect(PORTA_TRAVA, '127.0.0.1', () => c.write('sair\n'));
    c.on('data', () => { c.end(); resolve(true); });
    c.on('error', () => resolve(false));
  });
}

/* ---------- Claude Code ---------- */
function acharClaude() {
  if (process.env.CLAUDE_EXE && fs.existsSync(process.env.CLAUDE_EXE)) return process.env.CLAUDE_EXE;
  const ext = path.join(os.homedir(), '.vscode', 'extensions');
  try {
    const vs = fs.readdirSync(ext).filter((n) => /^anthropic\.claude-code-/.test(n))
      .map((n) => ({ n, v: (n.match(/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number) }))
      .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
    for (const { n } of vs) {
      const exe = path.join(ext, n, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
      if (fs.existsSync(exe)) return exe;
    }
  } catch { /* sem extensao */ }
  return null;
}

function lerPedaco(arq, bytes, doFim) {
  const fd = fs.openSync(arq, 'r');
  try {
    const st = fs.fstatSync(fd);
    const n = Math.min(bytes, st.size);
    const b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, doFim ? st.size - n : 0);
    let t = b.toString('utf8');
    if (doFim && n < st.size) t = t.slice(t.indexOf('\n') + 1);
    if (!doFim && n < st.size) t = t.slice(0, t.lastIndexOf('\n'));
    return t;
  } finally { fs.closeSync(fd); }
}
const linhasJSON = (t) => t.split('\n').map((l) => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);

const cacheMeta = new Map(); // arquivo -> { chave, meta }
function metaConversa(arq, st) {
  const chave = st.mtimeMs + ':' + st.size;
  const c = cacheMeta.get(arq);
  if (c && c.chave === chave) return c.meta;
  const fim = linhasJSON(lerPedaco(arq, 600000, true));
  const m = { titulo: '', ultimo: '', cwd: '' };
  for (let i = fim.length - 1; i >= 0; i--) {
    const o = fim[i];
    if (!m.titulo && o.type === 'custom-title' && o.customTitle) m.titulo = o.customTitle;
    if (!m.aiTitulo && o.type === 'ai-title' && o.aiTitle) m.aiTitulo = o.aiTitle;
    if (!m.ultimo && o.type === 'last-prompt' && o.lastPrompt) m.ultimo = o.lastPrompt;
    if (!m.cwd && o.cwd) m.cwd = o.cwd;
  }
  if (!m.cwd || (!m.titulo && !m.aiTitulo && !m.ultimo)) {
    for (const o of linhasJSON(lerPedaco(arq, 300000, false))) {
      if (!m.cwd && o.cwd) m.cwd = o.cwd;
      if (!m.ultimo && o.type === 'user' && !o.isMeta) { const t = textoDoUsuario(o.message?.content); if (t) m.ultimo = t; }
    }
  }
  m.titulo = m.titulo || m.aiTitulo || (m.ultimo ? m.ultimo.slice(0, 70) : 'Conversa sem título');
  delete m.aiTitulo;
  cacheMeta.set(arq, { chave, meta: m });
  return m;
}

const jobs = new Map(); // id do comando -> { proc, sid, linhas, final, inicio }
const sidArquivo = new Map();
function listarConversas() {
  const lista = [];
  const limite = Date.now() - 21 * 86400e3;
  let pastas = [];
  try { pastas = fs.readdirSync(PROJETOS); } catch { return []; }
  for (const p of pastas) {
    const dir = path.join(PROJETOS, p);
    let arqs = [];
    try { arqs = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')); } catch { continue; }
    for (const n of arqs) {
      const arq = path.join(dir, n);
      let st; try { st = fs.statSync(arq); } catch { continue; }
      if (st.mtimeMs < limite || st.size < 200) continue;
      lista.push({ arq, st, sid: n.slice(0, -6) });
    }
  }
  lista.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
  const out = [];
  for (const { arq, st, sid } of lista.slice(0, 60)) {
    let m; try { m = metaConversa(arq, st); } catch { continue; }
    if (/\\AppData\\Local\\Temp\\/i.test(m.cwd)) continue; // testes do proprio Claude
    sidArquivo.set(sid, arq);
    const rodando = [...jobs.values()].some((j) => j.sid === sid && !j.final);
    out.push({
      sid, titulo: m.titulo.slice(0, 120), ultimo: m.ultimo.slice(0, 160), cwd: m.cwd, projeto: path.basename(m.cwd || '') || '?',
      mtime: new Date(st.mtimeMs).toISOString(),
      status: rodando ? 'enviando' : Date.now() - st.mtimeMs < 45000 ? 'trabalhando' : 'disponivel',
    });
  }
  return out.slice(0, 50);
}

function textoDoUsuario(c) {
  let t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
  t = t.replace(/<(system-reminder|ide_selection|ide_opened_file|command-[\w-]+|local-command-[\w-]+|user-prompt-submit-hook)[^>]*>[\s\S]*?<\/\1>/g, '').trim();
  return t;
}
function resumoFerramenta(nome, inp = {}) {
  const v = inp.description || inp.command || inp.file_path || inp.pattern || inp.url || inp.query || inp.prompt || inp.skill || '';
  return (nome + (v ? ': ' + String(v).replace(/\s+/g, ' ') : '')).slice(0, 160);
}
function transcricao(sid) {
  const arq = sidArquivo.get(sid);
  if (!arq) return null;
  const st = fs.statSync(arq);
  const linhas = linhasJSON(lerPedaco(arq, 4e6, true));
  const msgs = [];
  for (const o of linhas) {
    if (o.isSidechain || o.isMeta) continue;
    if (o.type === 'user') {
      // so o que a pessoa digitou: avisos do sistema (tarefa terminou, mensagem de outra sessao...) ficam de fora
      const origem = typeof o.origin === 'string' ? o.origin : o.origin?.kind;
      if (origem && origem !== 'human') continue;
      const t = textoDoUsuario(o.message?.content);
      if (t && !t.startsWith('[Request interrupted') && !/^<[a-z][\w-]*>/.test(t)) msgs.push({ q: 'eu', t: t.slice(0, 6000), em: o.timestamp });
    } else if (o.type === 'assistant') {
      for (const x of o.message?.content || []) {
        if (x.type === 'text' && x.text?.trim()) {
          const ult = msgs[msgs.length - 1];
          if (ult && ult.q === 'claude' && ult.id === o.message.id) ult.t = (ult.t + '\n\n' + x.text).slice(0, 8000);
          else msgs.push({ q: 'claude', t: x.text.slice(0, 8000), em: o.timestamp, id: o.message.id });
        } else if (x.type === 'tool_use') msgs.push({ q: 'ferramenta', t: resumoFerramenta(x.name, x.input), em: o.timestamp });
      }
    }
  }
  // junta ferramentas seguidas numa linha so
  const out = [];
  for (const m of msgs) {
    const ult = out[out.length - 1];
    if (m.q === 'ferramenta' && ult && ult.q === 'ferramenta') { ult.n = (ult.n || 1) + 1; ult.t = m.t; continue; }
    out.push({ q: m.q, t: m.t, em: m.em });
  }
  return { sid, chave: st.mtimeMs + ':' + st.size, msgs: out.slice(-70), mtime: new Date(st.mtimeMs).toISOString() };
}

const resultados = []; // fila para o proximo ping
function resultado(id, status, res) {
  const i = resultados.findIndex((r) => r.id === id);
  if (i >= 0) resultados.splice(i, 1);
  resultados.push({ id, status, resultado: res });
}

// mesmas palavras que pedem confirmacao no celular (compra, pagamento, publicar, apagar, subir...)
const SENSIVEL = /\b(compr|pag[aou]|pagamento|public|apag|delet|exclu|remov|sub(ir|a|indo)\b|ativ|transfer|saque|sacar|reembols|deploy|push)/i;

// anexos: cada mensagem ganha uma pasta em Downloads\Anexos do celular (o Claude abre pelo caminho)
const PASTA_ANEXOS = path.join(os.homedir(), 'Downloads', 'Anexos do celular');
function salvarAnexos(id, anexos) {
  const n = new Date();
  const p2 = (x) => String(x).padStart(2, '0');
  const dir = path.join(PASTA_ANEXOS, `${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())} ${p2(n.getHours())}h${p2(n.getMinutes())} (${id})`);
  fs.mkdirSync(dir, { recursive: true });
  const usados = new Set();
  return anexos.map((x) => {
    let nome = path.basename(String(x.nome || 'arquivo')).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_') || 'arquivo';
    const ext = path.extname(nome), base = nome.slice(0, nome.length - ext.length);
    for (let i = 2; usados.has(nome.toLowerCase()); i++) nome = `${base} (${i})${ext}`;
    usados.add(nome.toLowerCase());
    const f = path.join(dir, nome);
    fs.writeFileSync(f, Buffer.from(String(x.dados || ''), 'base64'));
    return f;
  });
}
const nomesAnexos = (anexos) => (anexos || []).map((x) => ({ nome: x.nome, tipo: x.tipo, tam: x.tam }));
function comAnexos(texto, caminhos) {
  if (!caminhos.length) return texto;
  return (texto || 'Veja os anexos.') + '\n\n[Anexos que mandei pelo celular, já salvos neste PC (abra com a ferramenta Read):\n' + caminhos.map((c) => '- ' + c).join('\n') + '\n]';
}

async function enviarAudio(cmd) {
  const d = cmd.dados;
  const sid = d.sid || null;
  if (sid && [...jobs.values()].some((j) => j.sid === sid && !j.final)) return resultado(cmd.id, 'erro', { erro: 'Já tem uma mensagem rodando nessa conversa. Espere terminar ou pare ela.' });
  const inicio = new Date().toISOString();
  resultado(cmd.id, 'rodando', { fase: 'transcrevendo', sid, inicio });
  const ext = /mp4|m4a|aac/.test(d.mime || '') ? '.m4a' : /ogg/.test(d.mime || '') ? '.ogg' : '.webm';
  const tmp = path.join(PASTA, 'audio-' + cmd.id + ext);
  let texto = '';
  try {
    fs.writeFileSync(tmp, Buffer.from(String(d.audio || ''), 'base64'));
    log('audio', cmd.id, Math.round(fs.statSync(tmp).size / 1024) + ' KB');
    const t0 = Date.now();
    texto = String(await transcrever(tmp) || '').trim();
    log('transcrito', cmd.id, 'em', Math.round((Date.now() - t0) / 1000) + ' s');
  } catch (e) {
    return resultado(cmd.id, 'erro', { erro: 'Não consegui transcrever o áudio: ' + e.message, sid });
  } finally { fs.rm(tmp, { force: true }, () => {}); }
  const pedido = { sid, cwd: d.cwd || null, texto, voz: true, dur: d.dur || null };
  if (!texto) return resultado(cmd.id, 'erro', { erro: 'Não entendi nada no áudio. Tente de novo, mais perto do microfone.', sid, pedido });
  // fala em coisa sensivel: nao roda, o celular confirma e manda de novo como texto
  if (SENSIVEL.test(texto)) {
    if (d.anexos && d.anexos.length) { try { pedido.caminhos = salvarAnexos(cmd.id, d.anexos); pedido.anexos = nomesAnexos(d.anexos); } catch (e) { log('anexos', e.message); } }
    return resultado(cmd.id, 'ok', { confirmar: true, transcricao: texto, palavra: texto.match(SENSIVEL)[0], sid, pedido });
  }
  enviar({ id: cmd.id, dados: { sid, cwd: d.cwd, texto, anexos: d.anexos }, pedido });
}

function enviar(cmd) {
  if (cmd.dados.sid && !cmd.vez && !cmd.dados.audio) {
    if ([...jobs.values()].some((j) => j.sid === cmd.dados.sid && !j.final)) return resultado(cmd.id, 'erro', { erro: 'Já tem uma mensagem rodando nessa conversa. Espere terminar ou pare ela.' });
    return void esperarVez(cmd, cmd.dados.sid).then((ok) => { if (ok) { cmd.vez = true; enviar(cmd); } }).catch((e) => resultado(cmd.id, 'erro', { erro: e.message }));
  }
  if (cmd.dados.audio) return void enviarAudio(cmd).catch((e) => resultado(cmd.id, 'erro', { erro: e.message }));
  const { sid, texto } = cmd.dados;
  const exe = acharClaude();
  if (!exe) return resultado(cmd.id, 'erro', { erro: 'Não achei o Claude Code da extensão do VS Code neste PC.' });
  if (sid && [...jobs.values()].some((j) => j.sid === sid && !j.final)) return resultado(cmd.id, 'erro', { erro: 'Já tem uma mensagem rodando nessa conversa. Espere terminar ou pare ela.' });
  let caminhos = Array.isArray(cmd.dados.caminhos) ? cmd.dados.caminhos.filter((c) => typeof c === 'string' && fs.existsSync(c)) : [];
  const anexos = Array.isArray(cmd.dados.anexos) ? cmd.dados.anexos : [];
  if (anexos.length) {
    try { caminhos = caminhos.concat(salvarAnexos(cmd.id, anexos)); } catch (e) { return resultado(cmd.id, 'erro', { erro: 'Não consegui salvar os anexos no PC: ' + e.message, sid }); }
    log('anexos', cmd.id, anexos.length);
  }
  if (anexos.length || caminhos.length) cmd.pedido = { ...(cmd.pedido || { sid, cwd: cmd.dados.cwd || null, texto: texto || '' }), anexos: nomesAnexos(anexos.length ? anexos : cmd.dados.anexos), caminhos };
  const prompt = comAnexos(texto, caminhos);
  let cwd = cmd.dados.cwd;
  if (sid && sidArquivo.has(sid)) { try { cwd = metaConversa(sidArquivo.get(sid), fs.statSync(sidArquivo.get(sid))).cwd || cwd; } catch { /* segue */ } }
  if (!cwd || !fs.existsSync(cwd)) cwd = PASTA_PADRAO;
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto'];
  if (sid) args.push('--resume', sid);
  const env = { ...process.env };
  delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
  env.LOWSPY_REMOTO = '1'; // o hook remoto-celular.cjs ignora as mensagens do proprio celular
  const proc = spawn(exe, args, { cwd, env, windowsHide: true });
  const job = { proc, sid: sid || null, nova: !sid, linhas: [], final: null, inicio: Date.now(), cwd };
  jobs.set(cmd.id, job);
  log('enviar', cmd.id, sid || '(nova)', cwd);
  const progresso = () => resultado(cmd.id, job.final ? (job.final.ok ? 'ok' : 'erro') : 'rodando', { sid: job.sid, cwd, linhas: job.linhas.slice(-40), final: job.final, inicio: new Date(job.inicio).toISOString(), ...(cmd.pedido ? { pedido: cmd.pedido, transcricao: texto } : {}) });
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      let o; try { o = JSON.parse(l); } catch { continue; }
      if (o.type === 'system' && o.subtype === 'init' && o.session_id) job.sid = o.session_id;
      else if (o.type === 'assistant') {
        for (const x of o.message?.content || []) {
          if (x.type === 'text' && x.text?.trim()) job.linhas.push({ q: 'claude', t: x.text.slice(0, 6000) });
          else if (x.type === 'tool_use') job.linhas.push({ q: 'ferramenta', t: resumoFerramenta(x.name, x.input) });
        }
      } else if (o.type === 'result') {
        job.final = { ok: !o.is_error, texto: String(o.result || '').slice(0, 8000), custo: o.total_cost_usd, ms: o.duration_ms };
        if (o.session_id) job.sid = o.session_id;
      }
      progresso();
    }
  });
  let erroTxt = '';
  proc.stderr.on('data', (d) => { erroTxt = (erroTxt + d).slice(-3000); });
  proc.on('error', (e) => { job.final = { ok: false, texto: 'Não consegui abrir o Claude: ' + e.message }; progresso(); });
  proc.on('close', (code) => {
    if (!job.final) job.final = { ok: code === 0, texto: code === 0 ? '' : (job.parado ? 'Parado pelo celular.' : 'O Claude fechou com erro. ' + erroTxt.trim().slice(-600)) };
    log('fim', cmd.id, 'codigo', code);
    if (job.sid) marcarPendente(job);
    progresso();
    ultimaLista = 0; // atualiza a lista de conversas
    setTimeout(() => jobs.delete(cmd.id), 10 * 60e3);
  });
  proc.stdin.end(prompt);
  progresso();
}

/* ---------- continuidade com o VS Code ----------
   O VS Code guarda a conversa aberta na memoria e nao rele o arquivo. Entao, quando o celular escreve numa conversa
   que esta aberta no PC, a proxima mensagem digitada no PC sairia do ponto antigo, sem saber do que rolou no celular.
   Para fechar esse buraco, o agente deixa um aviso em pendentes/<sid>.json e o hook scripts/hooks/remoto-celular.cjs
   entrega ao Claude do PC, na proxima mensagem, tudo o que foi falado pelo celular. */
const PASTA_PENDENTES = path.join(PASTA, 'pendentes');
function ultimoUuid(arq) {
  const l = linhasJSON(lerPedaco(arq, 400000, true));
  for (let i = l.length - 1; i >= 0; i--) if (l[i].uuid && (l[i].type === 'user' || l[i].type === 'assistant') && !l[i].isSidechain) return l[i].uuid;
  return null;
}
function arquivoDaConversa(sid) {
  if (sidArquivo.has(sid)) return sidArquivo.get(sid);
  try { for (const p of fs.readdirSync(PROJETOS)) { const a = path.join(PROJETOS, p, sid + '.jsonl'); if (fs.existsSync(a)) { sidArquivo.set(sid, a); return a; } } } catch { /* sem pasta */ }
  return null;
}
function marcarPendente(job) {
  try {
    const arq = arquivoDaConversa(job.sid);
    if (!arq) return;
    // conversa criada pelo celular: o VS Code esconde do historico o que nasce no modo sem tela; troca a etiqueta para aparecer
    if (job.nova) {
      const t = fs.readFileSync(arq, 'utf8');
      if (t.includes('"entrypoint":"sdk-cli"')) fs.writeFileSync(arq, t.split('"entrypoint":"sdk-cli"').join('"entrypoint":"cli"'));
    }
    fs.mkdirSync(PASTA_PENDENTES, { recursive: true });
    const f = path.join(PASTA_PENDENTES, job.sid + '.json');
    let desde = new Date(job.inicio).toISOString();
    try { desde = JSON.parse(fs.readFileSync(f, 'utf8')).desde || desde; } catch { /* primeiro aviso */ }
    fs.writeFileSync(f, JSON.stringify({ sid: job.sid, desde, ultimoUuid: ultimoUuid(arq), em: new Date().toISOString() }));
  } catch (e) { log('pendente', e.message); }
}
// espera o Claude do PC terminar a vez dele antes de escrever na mesma conversa (senao viram duas linhas paralelas)
async function esperarVez(cmd, sid) {
  const arq = arquivoDaConversa(sid);
  if (!arq) return true;
  const ocupado = () => { try { return Date.now() - fs.statSync(arq).mtimeMs < 20000; } catch { return false; } };
  if (!ocupado()) return true;
  const job = { proc: null, sid, linhas: [], final: null, inicio: Date.now(), esperando: true };
  jobs.set(cmd.id, job);
  log('esperando a vez', cmd.id, sid);
  resultado(cmd.id, 'rodando', { fase: 'esperando', sid, linhas: [{ q: 'ferramenta', t: 'Esperando o Claude do PC terminar a vez dele nessa conversa' }], inicio: new Date().toISOString() });
  const limite = Date.now() + 20 * 60e3;
  while (ocupado() && Date.now() < limite && !job.parado) await sleep(3000);
  jobs.delete(cmd.id);
  if (job.parado) { resultado(cmd.id, 'erro', { erro: 'Parado pelo celular.', sid }); return false; }
  return true;
}

function parar(cmd) {
  const alvo = jobs.get(Number(cmd.dados.id));
  if (alvo && !alvo.final) {
    alvo.parado = true;
    if (alvo.proc) try { execFileSync('taskkill', ['/PID', String(alvo.proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { try { alvo.proc.kill(); } catch { /* ja fechou */ } }
  }
  resultado(cmd.id, 'ok', { ok: true });
}

/* ---------- transcricao (ajudante Python com Whisper) ---------- */
// Fica aberto enquanto o celular esta com uma conversa aberta (o modelo ja carregado = resposta mais rapida)
// e fecha sozinho depois de 10 min sem uso, para devolver a memoria.
let whisper = null; // { proc, pronto: Promise, fila: [] }
let whisperUso = 0;
function acharPython() {
  const cands = [process.env.REMOTO_WHISPER_PY, path.join(process.env.APPDATA || '', 'uv', 'tools', 'openai-whisper', 'Scripts', 'python.exe')];
  return cands.find((p) => p && fs.existsSync(p)) || null;
}
function pastaFfmpeg() {
  try { execFileSync('where', ['ffmpeg'], { stdio: 'ignore', windowsHide: true }); return null; } catch { /* nao esta no PATH */ }
  const base = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const p of fs.readdirSync(base).filter((n) => /ffmpeg/i.test(n))) {
      for (const v of fs.readdirSync(path.join(base, p))) { const b = path.join(base, p, v, 'bin'); if (fs.existsSync(path.join(b, 'ffmpeg.exe'))) return b; }
    }
  } catch { /* sem winget */ }
  return null;
}
function abrirWhisper() {
  if (whisper) return whisper;
  const py = acharPython();
  if (!py) throw new Error('não achei o Whisper neste PC (uv tool install openai-whisper)');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  const ff = pastaFfmpeg();
  if (ff) env.PATH = ff + ';' + (env.PATH || '');
  const proc = spawn(py, [path.join(__dirname, 'transcrever.py')], { env, windowsHide: true });
  const w = { proc, fila: [] };
  let avisaPronto;
  w.pronto = new Promise((ok, err) => { avisaPronto = { ok, err }; });
  w.pronto.catch(() => {});
  let buf = '', primeira = true;
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let o; try { o = JSON.parse(l); } catch { continue; }
      if (primeira) { primeira = false; if (o.ok) { log('whisper pronto (' + o.modelo + ')'); avisaPronto.ok(); } else { log('whisper:', o.erro); avisaPronto.err(new Error(o.erro)); } continue; }
      const f = w.fila.shift();
      if (f) (o.ok ? f.ok(o.texto) : f.err(new Error(o.erro || 'falhou')));
    }
  });
  proc.stderr.on('data', () => {}); // avisos do torch
  proc.on('close', () => {
    if (whisper === w) whisper = null;
    avisaPronto.err(new Error('o Whisper fechou'));
    while (w.fila.length) w.fila.shift().err(new Error('o Whisper fechou'));
  });
  proc.on('error', (e) => log('whisper:', e.message));
  whisper = w;
  whisperUso = Date.now();
  log('abrindo o whisper');
  return w;
}
async function transcrever(arquivo) {
  const w = abrirWhisper();
  whisperUso = Date.now();
  await w.pronto;
  return new Promise((ok, err) => {
    const t = setTimeout(() => err(new Error('demorou demais')), 5 * 60e3);
    w.fila.push({ ok: (v) => { clearTimeout(t); whisperUso = Date.now(); ok(v); }, err: (e) => { clearTimeout(t); err(e); } });
    w.proc.stdin.write(JSON.stringify({ arquivo }) + '\n');
  });
}
setInterval(() => {
  if (whisper && !whisper.fila.length && Date.now() - whisperUso > 10 * 60e3) { log('fechando o whisper (sem uso)'); try { whisper.proc.kill(); } catch { /* ok */ } whisper = null; }
}, 60e3).unref();

/* ---------- tela (ajudante PowerShell) ---------- */
let ajudante = null;
const fila = [];
function abrirAjudante() {
  const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'tela.ps1')], { windowsHide: true });
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      const f = fila.shift();
      if (!f) continue;
      try { f.ok(JSON.parse(l)); } catch (e) { f.err(e); }
    }
  });
  p.stderr.on('data', (d) => log('tela.ps1:', String(d).trim().slice(0, 300)));
  p.on('close', () => { log('ajudante de tela fechou'); if (ajudante === p) ajudante = null; while (fila.length) fila.shift().err(new Error('ajudante fechou')); estadoAcordado = null; });
  return p;
}
function tela(cmd) {
  if (!ajudante) ajudante = abrirAjudante();
  return new Promise((ok, err) => {
    const t = setTimeout(() => err(new Error('ajudante demorou')), 20000);
    fila.push({ ok: (v) => { clearTimeout(t); ok(v); }, err: (e) => { clearTimeout(t); err(e); } });
    ajudante.stdin.write(JSON.stringify(cmd) + '\n');
  });
}

let ajustes = { monitor: 0, qualidade: 55, acordado: true };
let estadoAcordado = null;
async function aplicarAcordado() {
  if (estadoAcordado === ajustes.acordado) return;
  const r = await tela({ c: 'acordado', on: !!ajustes.acordado }).catch((e) => ({ ok: false, erro: e.message }));
  if (r.ok) { estadoAcordado = ajustes.acordado; log('manter acordado:', ajustes.acordado ? 'ligado' : 'desligado'); }
}

async function comandoDeTela(cmd) {
  const d = cmd.dados || {};
  const base = { monitor: ajustes.monitor };
  let r;
  if (cmd.tipo === 'clique') r = await tela({ c: 'clique', x: +d.x, y: +d.y, botao: d.botao === 'dir' ? 'dir' : 'esq', duplo: !!d.duplo, ...base });
  else if (cmd.tipo === 'rolar') r = await tela({ c: 'rolar', delta: Math.max(-15, Math.min(15, +d.delta || 0)), x: d.x == null ? null : +d.x, y: d.y == null ? null : +d.y, ...base });
  else if (cmd.tipo === 'digitar') r = await tela({ c: 'digitar', texto: String(d.texto || '') });
  else if (cmd.tipo === 'tecla') r = await tela({ c: 'tecla', tecla: String(d.tecla || '') });
  resultado(cmd.id, r && r.ok ? 'ok' : 'erro', r && r.ok ? { ok: true } : { erro: r?.erro || 'falhou' });
  printJa = true;
}

/* ---------- conversa com o painel ---------- */
const TOKEN = tokenDoWindows();
async function postar(rota, corpo) {
  const r = await fetch(URL_BASE + rota, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-token': TOKEN }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(25000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

let ultimaLista = 0, listaEnviada = '', listaEnviadaEm = 0, conversaEnviada = '';
let telaAte = 0, printJa = false, ativoAte = 0;
let monitores = [];
async function ping() {
  const corpo = { nome: NOME, info: { versao: VERSAO, so: `${os.type()} ${os.release()}`, monitores, claude: !!acharClaude(), pasta: PASTA_PADRAO } };
  if (Date.now() - ultimaLista > (Date.now() < ativoAte ? 4000 : 20000)) {
    ultimaLista = Date.now();
    const lista = listarConversas();
    const j = JSON.stringify(lista);
    if (j !== listaEnviada || Date.now() - listaEnviadaEm > 120000) { corpo.conversas = lista; corpo._lista = j; }
  }
  if (ping.sidAberto) {
    try {
      const t = transcricao(ping.sidAberto);
      if (t && t.sid + t.chave !== conversaEnviada) { corpo.conversa = t; corpo._conv = t.sid + t.chave; }
    } catch (e) { log('transcricao', e.message); }
  }
  const envio = resultados.splice(0, resultados.length);
  corpo.resultados = envio;
  const { _lista, _conv, ...limpo } = corpo;
  let r;
  try { r = await postar('/api/remoto/agente/ping', limpo); } catch (e) { resultados.unshift(...envio.filter((x) => !resultados.some((y) => y.id === x.id))); throw e; }
  if (_lista) { listaEnviada = _lista; listaEnviadaEm = Date.now(); }
  if (_conv) conversaEnviada = _conv;
  if (r.conversa !== ping.sidAberto) { ping.sidAberto = r.conversa; conversaEnviada = ''; }
  if (r.tela) telaAte = Date.now() + 6000;
  if (r.ativo) ativoAte = Date.now() + 8000;
  if (r.conversa) { if (whisper) whisperUso = Date.now(); else if (acharPython()) { try { abrirWhisper(); } catch (e) { log('whisper:', e.message); } } }
  ajustes = { monitor: r.monitor || 0, qualidade: r.qualidade || 55, acordado: r.acordado !== false };
  aplicarAcordado().catch(() => {});
  for (const c of r.comandos || []) {
    try {
      if (c.tipo === 'enviar') enviar(c);
      else if (c.tipo === 'parar') parar(c);
      else comandoDeTela(c).catch((e) => resultado(c.id, 'erro', { erro: e.message }));
    } catch (e) { resultado(c.id, 'erro', { erro: e.message }); }
  }
  return r;
}

async function lacoPing() {
  let falhas = 0;
  for (;;) {
    const t0 = Date.now();
    try { await ping(); if (falhas) log('voltou a falar com o painel'); falhas = 0; } catch (e) { falhas++; if (falhas < 4 || falhas % 20 === 0) log('ping falhou:', e.message); }
    const rodando = [...jobs.values()].some((j) => !j.final);
    let espera = Date.now() < ativoAte ? 700 : rodando || resultados.length ? 1500 : 4000;
    if (falhas) espera = Math.min(30000, 2000 * falhas);
    await sleep(Math.max(100, espera - (Date.now() - t0)));
  }
}

async function lacoTela() {
  let ultimo = '';
  for (;;) {
    if (Date.now() < telaAte) {
      const t0 = Date.now();
      try {
        const r = await tela({ c: 'print', monitor: ajustes.monitor, largura: 1280, qualidade: ajustes.qualidade });
        if (r.ok) {
          const h = crypto.createHash('md5').update(r.img).digest('hex');
          if (h !== ultimo || printJa) { await postar('/api/remoto/agente/tela', { nome: NOME, img: r.img, w: r.w, h: r.h }); ultimo = h; }
        } else log('print falhou:', r.erro);
      } catch (e) { log('tela:', e.message); await sleep(2000); }
      printJa = false;
      while (!printJa && Date.now() - t0 < 900) await sleep(60);
    } else await sleep(300);
  }
}

function sair() { try { if (ajudante) ajudante.kill(); } catch { /* ok */ } try { if (whisper) whisper.proc.kill(); } catch { /* ok */ } process.exit(0); }

(async () => {
  if (process.argv.includes('--sair')) { console.log((await pedirSaida()) ? 'Agente fechado.' : 'Nenhum agente rodando.'); return; }
  if (!TOKEN) { log('Sem TRACKER_API_TOKEN (variável de usuário do Windows). Pegue o token em Configurações do painel.'); process.exit(1); }
  if (!(await travar())) { log('Já tem um agente rodando neste PC.'); process.exit(0); }
  log(`agente ${VERSAO} ligado como "${NOME}" -> ${URL_BASE} (Claude: ${acharClaude() || 'não achado'})`);
  try { const m = await tela({ c: 'monitores' }); if (m.ok) monitores = (m.monitores || []).map((x, i) => ({ i, principal: x.principal, w: x.w, h: x.h })); } catch (e) { log('monitores:', e.message); }
  process.on('SIGINT', sair); process.on('SIGTERM', sair);
  lacoTela();
  await lacoPing();
})();
