'use strict';
// Gera os icones PNG do web app (tela inicial do celular) a partir da cor do marca.json, sem dependencias.
// Uso: node scripts/gerar-icones.js   -> public/icon-192.png, public/icon-512.png, public/apple-touch-icon.png, public/icon-maskable-512.png
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const marca = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'marca.json'), 'utf8'));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const COR = hex(marca.cor_principal || '#e5252a');

// CRC32 para os blocos do PNG
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// desenho em coordenadas 0..1: fundo arredondado na cor da marca + linha de tendencia branca (o mesmo do favicon)
const LINHA = [[0.25, 0.66], [0.41, 0.47], [0.53, 0.59], [0.75, 0.31]];
function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function desenha(size, { raio = 0.22, sangria = false, escala = 1 } = {}) {
  const out = Buffer.alloc(size * size * 4);
  const SS = 4; // supersampling para borda lisa
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let fundo = 0, branco = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
      // dentro do quadrado arredondado?
      let dentro = true;
      if (!sangria) {
        const cx = Math.min(Math.max(u, raio), 1 - raio), cy = Math.min(Math.max(v, raio), 1 - raio);
        dentro = Math.hypot(u - cx, v - cy) <= raio;
      }
      if (!dentro) continue;
      fundo++;
      // linha (reduzida em volta do centro quando escala < 1, para a area segura do icone "maskable")
      const lu = 0.5 + (u - 0.5) / escala, lv = 0.5 + (v - 0.5) / escala;
      let d = Infinity;
      for (let i = 0; i < LINHA.length - 1; i++) d = Math.min(d, distSeg(lu, lv, LINHA[i], LINHA[i + 1]));
      if (d <= 0.045) branco++;
    }
    const n = SS * SS, a = fundo / n, b = fundo ? branco / fundo : 0, o = (y * size + x) * 4;
    for (let k = 0; k < 3; k++) out[o + k] = Math.round(COR[k] * (1 - b) + 255 * b);
    out[o + 3] = Math.round(a * 255);
  }
  return png(size, size, out);
}

const dir = path.join(__dirname, '..', 'public');
fs.writeFileSync(path.join(dir, 'icon-192.png'), desenha(192));
fs.writeFileSync(path.join(dir, 'icon-512.png'), desenha(512));
fs.writeFileSync(path.join(dir, 'apple-touch-icon.png'), desenha(180, { sangria: true }));
fs.writeFileSync(path.join(dir, 'icon-maskable-512.png'), desenha(512, { sangria: true, escala: 0.8 }));
console.log('Ícones gerados em public/ (192, 512, apple-touch 180 e maskable 512).');
