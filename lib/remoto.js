'use strict';
// Acesso remoto: o celular fala com o PC passando pelo painel.
// No PC roda o agente (agente/acesso-remoto.cjs), que entra com o x-api-token do usuario e, a cada 1 a 4 s,
// manda um "ping": avisa que esta vivo, entrega a lista de conversas do Claude, o texto da conversa aberta e
// o resultado dos comandos; na resposta recebe os comandos novos (mensagem para o Claude, clique, teclado...).
// O print da tela vai por outra rota (agenteTela) so enquanto alguem esta olhando a Tela ao vivo.
const { db } = require('./db');

const agoraISO = () => new Date().toISOString();
const daqui = (ms) => new Date(Date.now() + ms).toISOString();
const J = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const limpa = (s, n) => String(s == null ? '' : s).trim().slice(0, n);
const ONLINE_MS = 20000;
const COMANDOS = new Set(['enviar', 'parar', 'clique', 'rolar', 'digitar', 'tecla']);

const publico = (d) => ({
  id: Number(d.id), nome: d.name, visto: d.last_seen, online: Date.now() - Date.parse(d.last_seen || 0) < ONLINE_MS,
  info: J(d.info, {}), acordado: !!Number(d.awake), monitor: Number(d.monitor || 0), qualidade: Number(d.quality || 55),
});

async function aparelhoDoUsuario(userId, id) {
  const d = await db.prepare('SELECT * FROM remote_devices WHERE id = ? AND user_id = ?').get(Number(id), userId);
  if (!d) throw erro('Aparelho não encontrado.', 404);
  return d;
}

// Tela do celular: aparelhos, conversas, conversa aberta e envios recentes.
// Chamar isto ja avisa o agente de que a pagina esta aberta (ele passa a responder rapido).
async function estado(userId, q) {
  const devs = await db.prepare('SELECT * FROM remote_devices WHERE user_id = ? ORDER BY last_seen DESC').all(userId);
  if (!devs.length) return { agora: agoraISO(), aparelhos: [] };
  const dev = devs.find((d) => Number(d.id) === Number(q.get('d'))) || devs[0];
  const sid = limpa(q.get('sid'), 80);
  const [, envios] = await db.multi([
    ['UPDATE remote_devices SET open_sid = ?, open_until = ? WHERE id = ?', [sid, daqui(25000), dev.id]],
    ["SELECT id, kind, payload, status, result, created_at, updated_at FROM remote_cmds WHERE device_id = ? AND kind = 'enviar' AND created_at > ? ORDER BY id DESC LIMIT 15",
      [dev.id, new Date(Date.now() - 12 * 3600e3).toISOString()]],
  ]);
  return {
    agora: agoraISO(),
    aparelhos: devs.map(publico),
    aparelho: { ...publico(dev), conversas: J(dev.sessions, []), conversas_em: dev.sessions_at },
    conversa: sid && dev.transcript_sid === sid ? J(dev.transcript, null) : null,
    envios: (envios || []).map((c) => ({ id: Number(c.id), status: c.status, criado: c.created_at, atualizado: c.updated_at, pedido: semAudio(J(c.payload, {})), resultado: J(c.result, null) })),
  };
}

// o audio e os anexos ficam so ate o PC pegar; o celular nunca recebe os arquivos de volta (so nome e tamanho)
function semAudio(p) {
  if (!p || (!p.audio && !(Array.isArray(p.anexos) && p.anexos.some((x) => x && x.dados)))) return p;
  const { audio, ...resto } = p;
  if (audio) resto.voz = true;
  if (Array.isArray(resto.anexos)) resto.anexos = resto.anexos.map((x) => ({ nome: x.nome, tipo: x.tipo, tam: x.tam }));
  return resto;
}

// anexos do celular (fotos, prints, PDFs...): ate 10, uns 2,7 MB no total (o limite do corpo da Vercel e 4,5 MB)
const LIMITE_B64 = 3.7e6;
function limpaAnexos(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista) || lista.length > 10) throw erro('No máximo 10 anexos por mensagem.');
  return lista.map((x) => {
    const dados = String(x && x.dados || '');
    if (!dados || !/^[A-Za-z0-9+/=]+$/.test(dados)) throw erro('Anexo inválido.');
    const nome = limpa(String(x.nome || 'arquivo').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, ''), 120) || 'arquivo';
    return { nome, tipo: limpa(x.tipo, 100), tam: Math.round(dados.length * 0.75), dados };
  });
}
const tamB64 = (p) => String(p.audio || '').length + (p.anexos || []).reduce((s, x) => s + x.dados.length, 0);

async function comando(userId, body) {
  const dev = await aparelhoDoUsuario(userId, body.d);
  const kind = String(body.tipo || '');
  if (!COMANDOS.has(kind)) throw erro('Comando inválido.');
  const p = body.dados && typeof body.dados === 'object' ? body.dados : {};
  if (kind === 'enviar' && p.audio) {
    // mensagem de voz: o PC transcreve com o Whisper e manda o texto para o Claude
    const audio = String(p.audio);
    if (audio.length > 3.5e6 || !/^[A-Za-z0-9+/=]+$/.test(audio)) throw erro('Áudio inválido ou grande demais (máximo uns 10 minutos).');
    const anexos = limpaAnexos(p.anexos);
    for (const k of Object.keys(p)) if (!['audio', 'mime', 'dur', 'sid', 'cwd'].includes(k)) delete p[k];
    p.audio = audio;
    if (anexos.length) p.anexos = anexos;
    p.mime = limpa(p.mime, 60);
    p.dur = Math.max(0, Math.min(3600, Math.round(Number(p.dur) || 0)));
    p.sid = limpa(p.sid, 80) || null;
    p.cwd = limpa(p.cwd, 400) || null;
  } else if (kind === 'enviar') {
    const anexos = limpaAnexos(p.anexos);
    // caminhos: anexos que ja estao salvos no PC (audio com fala sensivel, confirmado depois no celular)
    const caminhos = Array.isArray(p.caminhos) ? p.caminhos.slice(0, 10).map((c) => limpa(c, 400)).filter(Boolean) : [];
    const texto = limpa(p.texto, 20000);
    if (!texto && !anexos.length) throw erro('Escreva a mensagem.');
    const sid = limpa(p.sid, 80) || null, cwd = limpa(p.cwd, 400) || null;
    for (const k of Object.keys(p)) delete p[k];
    Object.assign(p, { texto, sid, cwd });
    if (anexos.length) p.anexos = anexos;
    if (caminhos.length) p.caminhos = caminhos;
  }
  if (kind === 'enviar' && tamB64(p) > LIMITE_B64) throw erro('Os anexos passam do limite (uns 2,7 MB por mensagem). Mande menos arquivos por vez.');
  if (kind === 'digitar') p.texto = String(p.texto || '').slice(0, 2000);
  const r = await db.prepare('INSERT INTO remote_cmds (user_id, device_id, kind, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, dev.id, kind, JSON.stringify(p), 'novo', agoraISO(), agoraISO());
  return { id: r.lastInsertRowid };
}

// Ajustes do aparelho: manter acordado, monitor e qualidade da imagem
async function ajustes(userId, body) {
  const dev = await aparelhoDoUsuario(userId, body.d);
  const awake = body.acordado == null ? Number(dev.awake) : body.acordado ? 1 : 0;
  const monitor = body.monitor == null ? Number(dev.monitor || 0) : Math.max(0, Math.min(8, Number(body.monitor) || 0));
  const quality = body.qualidade == null ? Number(dev.quality || 55) : Math.max(25, Math.min(90, Number(body.qualidade) || 55));
  await db.prepare('UPDATE remote_devices SET awake = ?, monitor = ?, quality = ? WHERE id = ?').run(awake, monitor, quality, dev.id);
  return { ok: true };
}

async function removeAparelho(userId, id) {
  const dev = await aparelhoDoUsuario(userId, id);
  await db.batch([
    ['DELETE FROM remote_cmds WHERE device_id = ?', [dev.id]],
    ['DELETE FROM remote_screens WHERE device_id = ?', [dev.id]],
    ['DELETE FROM remote_devices WHERE id = ?', [dev.id]],
  ]);
  return { ok: true };
}

// Print mais recente. Pedir o print ja diz ao agente que alguem esta olhando (ele manda ~1 por segundo).
async function tela(userId, q) {
  const dev = await aparelhoDoUsuario(userId, q.get('d'));
  const [, linhas] = await db.multi([
    ['UPDATE remote_devices SET watch_until = ?, open_until = ? WHERE id = ?', [daqui(12000), daqui(25000), dev.id]],
    ['SELECT at, w, h, img FROM remote_screens WHERE device_id = ?', [dev.id]],
  ]);
  const s = linhas?.[0];
  if (!s) return { vazio: true };
  if (q.get('at') && q.get('at') === s.at) return { igual: true, at: s.at };
  return { at: s.at, w: Number(s.w), h: Number(s.h), img: s.img };
}

/* ---------- lado do agente (x-api-token) ---------- */
async function aparelhoDoAgente(userId, nome) {
  nome = limpa(nome, 80);
  if (!nome) throw erro('Falta o nome do aparelho.');
  let d = await db.prepare('SELECT * FROM remote_devices WHERE user_id = ? AND name = ?').get(userId, nome);
  if (!d) {
    await db.prepare('INSERT INTO remote_devices (user_id, name, awake, monitor, quality, created_at, last_seen) VALUES (?, ?, 1, 0, 55, ?, ?)').run(userId, nome, agoraISO(), agoraISO());
    d = await db.prepare('SELECT * FROM remote_devices WHERE user_id = ? AND name = ?').get(userId, nome);
  }
  return d;
}

async function ping(userId, body) {
  const d = await aparelhoDoAgente(userId, body.nome);
  const agora = agoraISO();
  const ops = [['UPDATE remote_devices SET last_seen = ?, info = ? WHERE id = ?', [agora, JSON.stringify(body.info || {}).slice(0, 4000), d.id]]];
  if (Array.isArray(body.conversas)) ops.push(['UPDATE remote_devices SET sessions = ?, sessions_at = ? WHERE id = ?', [JSON.stringify(body.conversas.slice(0, 80)), agora, d.id]]);
  if (body.conversa && body.conversa.sid) ops.push(['UPDATE remote_devices SET transcript = ?, transcript_sid = ? WHERE id = ?', [JSON.stringify(body.conversa), String(body.conversa.sid), d.id]]);
  for (const r of Array.isArray(body.resultados) ? body.resultados.slice(0, 50) : []) {
    ops.push(['UPDATE remote_cmds SET status = ?, result = ?, updated_at = ? WHERE id = ? AND device_id = ?',
      [['rodando', 'ok', 'erro'].includes(r.status) ? r.status : 'erro', JSON.stringify(r.resultado ?? null).slice(0, 400000), agora, Number(r.id), d.id]]);
    // audio ja transcrito: troca o audio guardado pelo texto (libera espaco)
    const pd = r.resultado && r.resultado.pedido;
    if (pd && typeof pd === 'object' && typeof pd.texto === 'string') {
      ops.push(["UPDATE remote_cmds SET payload = ? WHERE id = ? AND device_id = ? AND kind = 'enviar'",
        [JSON.stringify({
          sid: pd.sid ? String(pd.sid).slice(0, 80) : null, cwd: pd.cwd ? String(pd.cwd).slice(0, 400) : null, texto: pd.texto.slice(0, 20000),
          voz: !!pd.voz, dur: Number(pd.dur) || null,
          anexos: Array.isArray(pd.anexos) ? pd.anexos.slice(0, 10).map((x) => ({ nome: String(x.nome || '').slice(0, 120), tipo: String(x.tipo || '').slice(0, 100), tam: Number(x.tam) || 0 })) : undefined,
          caminhos: Array.isArray(pd.caminhos) ? pd.caminhos.slice(0, 10).map((c) => String(c).slice(0, 400)) : undefined,
        }), Number(r.id), d.id]]);
    }
  }
  // comandos novos: ja saem marcados como "rodando" (o agente devolve o resultado no proximo ping)
  ops.push(["UPDATE remote_cmds SET status = 'rodando', updated_at = ? WHERE device_id = ? AND status = 'novo' RETURNING id, kind, payload", [agora, d.id]]);
  const res = await db.multi(ops);
  const novos = res[res.length - 1] || [];
  const ate = (x) => x && Date.parse(x) > Date.now();
  return {
    id: Number(d.id),
    comandos: novos.map((c) => ({ id: Number(c.id), tipo: c.kind, dados: J(c.payload, {}) })).sort((a, b) => a.id - b.id),
    conversa: ate(d.open_until) && d.open_sid ? d.open_sid : null,
    tela: ate(d.watch_until),
    ativo: ate(d.open_until) || ate(d.watch_until),
    acordado: !!Number(d.awake), monitor: Number(d.monitor || 0), qualidade: Number(d.quality || 55),
  };
}

async function agenteTela(userId, body) {
  const d = await aparelhoDoAgente(userId, body.nome);
  const img = String(body.img || '');
  if (!img || img.length > 3e6) throw erro('Imagem inválida.');
  const at = agoraISO();
  await db.prepare('INSERT INTO remote_screens (device_id, img, w, h, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET img = excluded.img, w = excluded.w, h = excluded.h, at = excluded.at')
    .run(d.id, img, Number(body.w) || 0, Number(body.h) || 0, at);
  return { ok: true, at };
}

// limpeza (rotina de 15 min): comandos com mais de 3 dias
async function limpa3dias() {
  await db.prepare('DELETE FROM remote_cmds WHERE created_at < ?').run(new Date(Date.now() - 3 * 86400e3).toISOString());
}

module.exports = { estado, comando, ajustes, removeAparelho, tela, ping, agenteTela, limpa3dias };
