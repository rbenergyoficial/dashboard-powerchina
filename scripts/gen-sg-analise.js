'use strict';
/*
 * gen-sg-analise.js — grava os sg_an_*.json, o dado compacto da tela PV · Sungrow do SIGO (dados-sungrow-analitico, 16/12/2026).
 * As regras moram na lib-sg-analise.js; aqui só se lê, confere e grava. Roda no sungrow.yml, DEPOIS do gen-sungrow (sg_*) e do
 * gen-inv-logger (perdas_diario): não lê zip nem refaz medida.
 *
 * Grava: sg_an_base (a abertura), sg_an_extra, sg_an_mppt, sg_an_str_<U>_<TS>, sg_an_det_<U>_<TS>, sg_an_s5_<U>_<TS>, sg_an_pid_<U>.
 * 🔴 Tudo é montado ANTES de gravar: fonte ausente ou guarda reprovada = nada gravado. A base sobe por último.
 * Env: a credencial pela lib-conteiner · LOCAL_IN_DIR (lê os blobs de uma pasta) · LOCAL_OUT_DIR (grava numa pasta)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const LD = require('./lib-le-dados');
const L = require('./lib-sg-analise.js');

const BLOB = 'https://rbenergydata.blob.core.windows.net/dados/';
const parse = (b) => { if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b); return JSON.parse(b.toString('utf8').replace(/^\uFEFF/, '')); };
async function le(nome) {
  if (process.env.LOCAL_IN_DIR) { const f = path.join(process.env.LOCAL_IN_DIR, nome); return fs.existsSync(f) ? parse(fs.readFileSync(f)) : null; }
  const x = await LD.pede(BLOB + nome, { 'accept-encoding': 'gzip' });
  if (x.status === 404) return null;
  if (x.status !== 200) throw new Error(nome + ' -> HTTP ' + x.status);
  return parse(x.buf);
}
async function escreve(nome, gz) {
  if (process.env.LOCAL_OUT_DIR) { fs.writeFileSync(path.join(process.env.LOCAL_OUT_DIR, nome), gz); return; }
  const c = require('./lib-conteiner').conteiner('dados');   // a chave ou o OIDC do job
  await c.getBlockBlobClient(nome).upload(gz, gz.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
}

(async () => {
  const t0 = Date.now(), fila = [];
  const r = await L.monta(le, async (nome, o) => { const gz = zlib.gzipSync(Buffer.from(JSON.stringify(o))); fila.push([nome, gz]); return gz.length; });
  /* guardas: a janela, o parque inteiro e o último dia com energia */
  const mau = [], c = (i) => i * r.ND + r.ND - 1; let comE = 0; for (let i = 0; i < r.NI; i++) if (r.G.e[c(i)] !== 65535) comE++;
  if (r.ND < 2) mau.push('janela de ' + r.ND + ' dia');
  if (!process.env.LOCAL_IN_DIR && (r.NI !== 1155 || r.TS !== 56)) mau.push(r.NI + ' inversores e ' + r.TS + ' eletrocentros (a placa tem 1.155 e 56)');
  if (comE < r.NI * .5) mau.push('só ' + comE + ' de ' + r.NI + ' inversores com energia em ' + r.fim);
  if (fila[fila.length - 1][0] !== 'sg_an_base.json') mau.push('a base não é a última a subir');
  if (mau.length) throw new Error('GUARDA: ' + mau.join(' · ') + ' — nada gravado');
  const base = fila.pop(); for (let j = 0; j < fila.length; j += 8) await Promise.all(fila.slice(j, j + 8).map((x) => escreve(x[0], x[1])));
  await escreve(base[0], base[1]);
  const mb = (n) => (n / 1e6).toFixed(2) + ' MB', tot = fila.reduce((a, x) => a + x[1].length, base[1].length);
  console.log('sg_an: ' + r.de + ' a ' + r.fim + ' (' + r.ND + ' dias) · ' + r.NI + ' inversores · ' + r.eventos + ' eventos · ' + (fila.length + 1) + ' arquivos, ' + mb(tot)
    + ' (abertura ' + mb(base[1].length) + ') · ' + Math.round((Date.now() - t0) / 1000) + ' s');
})().catch((e) => { console.error('ERRO gen-sg-analise: ' + (e && e.stack || e)); process.exit(1); });
