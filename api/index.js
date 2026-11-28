'use strict';
// Entrada da Vercel: todas as rotas (painel, API, webhooks e cron) passam pelo mesmo handle do server.js.
// O banco na Vercel e o Supabase (variaveis TRACKER_SUPABASE_URL, TRACKER_SUPABASE_KEY e TRACKER_DB_SECRET).
const { handle } = require('../server.js');
module.exports = (req, res) => handle(req, res);
