'use strict';
// Produtividade: tarefas do dia, agenda (compromissos) e cronometro de foco.
// Tudo fica no banco (nao no navegador), para o celular e o computador verem o mesmo dia e o mesmo cronometro.
const { db } = require('./db');

const nowISO = () => new Date().toISOString();
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const dataOk = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : hojeBR());
const horaOk = (h) => (/^\d{2}:\d{2}$/.test(String(h || '')) ? String(h) : '');
const limpa = (s, n) => String(s == null ? '' : s).trim().slice(0, n);
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const diasAntes = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 86400e3).toISOString().slice(0, 10);
// segundos de foco de uma linha, contando o trecho que ainda esta rodando
const segundosDe = (f, agora = Date.now()) => (f ? Number(f.seconds || 0) + (f.running_since ? Math.max(0, Math.floor((agora - Date.parse(f.running_since)) / 1000)) : 0) : 0);

async function estado(userId, dataPedida) {
  const date = dataOk(dataPedida);
  const hoje = hojeBR();
  const mes = date.slice(0, 7);
  const ini7 = diasAntes(date, 6);
  const [tarefas, atrasadas, eventosMes, proximos, focos, semana] = await db.multi([
    ['SELECT * FROM prod_tasks WHERE user_id = ? AND date = ? ORDER BY done, item_order, id', [userId, date]],
    ['SELECT * FROM prod_tasks WHERE user_id = ? AND done = 0 AND date < ? ORDER BY date, id', [userId, hoje]],
    ['SELECT * FROM prod_events WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date, time, id', [userId, mes + '-01', mes + '-31']],
    ['SELECT * FROM prod_events WHERE user_id = ? AND date >= ? ORDER BY date, time, id LIMIT 8', [userId, hoje]],
    ['SELECT * FROM prod_focus WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date', [userId, ini7, date]],
    ['SELECT date, COUNT(*) AS total, SUM(done) AS feitas FROM prod_tasks WHERE user_id = ? AND date >= ? AND date <= ? GROUP BY date', [userId, ini7, date]],
  ]);
  const agora = Date.now();
  const foco = focos.find((f) => f.date === date) || null;
  const dias = [];
  for (let i = 6; i >= 0; i--) {
    const d = diasAntes(date, i);
    const f = focos.find((x) => x.date === d);
    const t = semana.find((x) => x.date === d);
    dias.push({ date: d, foco: segundosDe(f, agora), tarefas: Number(t?.total || 0), feitas: Number(t?.feitas || 0) });
  }
  return {
    date, hoje, agora: new Date(agora).toISOString(),
    tarefas, atrasadas: date === hoje ? atrasadas : [],
    eventos: eventosMes, proximos,
    foco: { seconds: Number(foco?.seconds || 0), running_since: foco?.running_since || null, label: foco?.label || '', total: segundosDe(foco, agora) },
    dias,
  };
}

async function novaTarefa(userId, body) {
  const title = limpa(body.title, 200);
  if (!title) throw erro('Escreva a tarefa.');
  const date = dataOk(body.date);
  const ult = await db.prepare('SELECT MAX(item_order) AS m FROM prod_tasks WHERE user_id = ? AND date = ?').get(userId, date);
  const r = await db.prepare('INSERT INTO prod_tasks (user_id, date, title, minutes, done, item_order, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
    .run(userId, date, title, Math.max(0, Math.min(1440, Math.round(Number(body.minutes) || 0))), Number(ult?.m || 0) + 1, nowISO());
  return { id: r.lastInsertRowid };
}

async function editaTarefa(userId, id, body) {
  const t = await db.prepare('SELECT * FROM prod_tasks WHERE user_id = ? AND id = ?').get(userId, id);
  if (!t) throw erro('Tarefa não encontrada.', 404);
  const done = body.done == null ? Number(t.done) : body.done ? 1 : 0;
  await db.prepare('UPDATE prod_tasks SET title = ?, minutes = ?, date = ?, done = ?, done_at = ? WHERE user_id = ? AND id = ?').run(
    body.title != null ? limpa(body.title, 200) || t.title : t.title,
    body.minutes != null ? Math.max(0, Math.min(1440, Math.round(Number(body.minutes) || 0))) : t.minutes,
    body.date != null ? dataOk(body.date) : t.date,
    done, done ? t.done_at || nowISO() : null, userId, id);
  return { ok: true };
}

async function apagaTarefa(userId, id) {
  await db.prepare('DELETE FROM prod_tasks WHERE user_id = ? AND id = ?').run(userId, id);
  return { ok: true };
}

// atrasadas (de dias anteriores, nao feitas) passam para hoje
async function trazAtrasadas(userId) {
  const r = await db.prepare('UPDATE prod_tasks SET date = ? WHERE user_id = ? AND done = 0 AND date < ?').run(hojeBR(), userId, hojeBR());
  return { movidas: r.changes };
}

async function novoEvento(userId, body) {
  const title = limpa(body.title, 200);
  if (!title) throw erro('Escreva o compromisso.');
  const r = await db.prepare('INSERT INTO prod_events (user_id, date, time, title, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, dataOk(body.date), horaOk(body.time), title, nowISO());
  return { id: r.lastInsertRowid };
}

async function apagaEvento(userId, id) {
  await db.prepare('DELETE FROM prod_events WHERE user_id = ? AND id = ?').run(userId, id);
  return { ok: true };
}

// cronometro de foco do dia: iniciar, pausar, zerar
async function foco(userId, body) {
  const date = dataOk(body.date);
  const acao = String(body.acao || '');
  const f = await db.prepare('SELECT * FROM prod_focus WHERE user_id = ? AND date = ?').get(userId, date);
  let seconds = Number(f?.seconds || 0), running = f?.running_since || null, label = f?.label || '';
  if (acao === 'iniciar') { if (!running) running = nowISO(); if (body.label != null) label = limpa(body.label, 200); }
  else if (acao === 'pausar') { seconds = segundosDe({ seconds, running_since: running }); running = null; }
  else if (acao === 'zerar') { seconds = 0; running = null; label = ''; }
  else throw erro('Ação inválida.');
  await db.prepare(`INSERT INTO prod_focus (user_id, date, seconds, running_since, label) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET seconds = excluded.seconds, running_since = excluded.running_since, label = excluded.label`).run(userId, date, seconds, running, label);
  return { ok: true };
}

module.exports = { estado, novaTarefa, editaTarefa, apagaTarefa, trazAtrasadas, novoEvento, apagaEvento, foco };
