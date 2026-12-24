'use strict';
/*
 * gen-intervalos.js — grava intervalos/AAAA-MM.json e intervalos/indice.json, os dados de 5 minutos das paginas de intervalos do Relatorio de
 * Desempenho (lote intervalos-dados). Toda a regra esta na lib-intervalos.js; aqui so se le e se grava.
 *
 * Env: a credencial pela lib-conteiner (OIDC do job) · DIAS (reler os ultimos N dias dos medidores) · MESES (2026-08,2026-09: refazer estes) ·
 *      HOJE (AAAA-MM-DD, so para ensaio) · LOCAL_DIR (le de uma pasta, barra vira __) · LOCAL_OUT_DIR (grava numa pasta).
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { roda } = require('./lib-intervalos');
const BASE = process.env.BASE_DADOS || 'https://rbenergydata.blob.core.windows.net/dados/', LD = process.env.LOCAL_DIR, OUT = process.env.LOCAL_OUT_DIR, arq = (n) => n.replace(/\//g, '__');
const hoje = process.env.HOJE || new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);   // o dia de Brasilia
async function le(n) {
  if (!LD) return require('./lib-le-dados').json(BASE + n);
  const f = path.join(LD, arq(n)); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : null;
}
async function grava(n, o) {
  const s = JSON.stringify(o); if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, arq(n)), s); return s.length; }
  const b = zlib.gzipSync(s, { level: 9 }); await require('./lib-conteiner').conteiner('dados').getBlockBlobClient(n).upload(b, b.length, { blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8', blobContentEncoding: 'gzip', blobCacheControl: 'no-cache' } }); return b.length;
}
(async () => {
  const meses = (process.env.MESES || '').split(',').map((x) => x.trim()).filter(Boolean); if (meses.some((m) => !/^20\d\d-(0[1-9]|1[0-2])$/.test(m))) throw new Error('MESES: use AAAA-MM');
  const r = await roda({ le, hoje, dias: +process.env.DIAS || 0, meses, log: (x) => console.log('  ' + x) });
  r.avisos.forEach((a) => console.log('::warning::' + a));
  for (const [n, o] of r.saida) console.log('gravado ' + n + ' · ' + (await grava(n, o) / 1e3).toFixed(0) + ' KB');   // os meses primeiro, o indice por ultimo
  console.log('ok · ' + hoje + ' · ' + r.lidos + ' dia(s) de medidores lido(s) · ' + r.saida.length + ' arquivo(s)');
})().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
