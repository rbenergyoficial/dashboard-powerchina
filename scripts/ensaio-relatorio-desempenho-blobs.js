#!/usr/bin/env node
/* Ensaio do transporte do Relatorio de Desempenho: conteiner falso, sem rede e sem credencial. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');
const T = require('./relatorio-desempenho-blobs.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-')); let ruim = 0, n = 0;
const ok = (nome, v) => { n++; if (!v) ruim++; console.log('  [' + (v ? 'ok' : 'X') + '] ' + nome); };
const falha = async (f) => { try { await f(); return false; } catch (e) { return true; } };
const cont = (m) => ({ subiu: null, getBlobClient: (k) => ({ downloadToBuffer: async () => { if (!(k in m)) throw Object.assign(new Error('404'), { statusCode: 404 }); return m[k]; } }),
  getBlockBlobClient(k) { return { upload: async (b, t, o) => { this.subiu = { k, b, t, o }; } }; } });
(async () => {
  const todas = [...T.ENTRADAS, T.BASE], m = {}; todas.forEach((k, i) => { const b = Buffer.from(JSON.stringify({ i, t: 'ação' })); m[k] = i % 2 ? zlib.gzipSync(b) : b; });
  const log = console.log; const quieto = async (f) => { console.log = () => {}; try { return await f(); } finally { console.log = log; } };
  await quieto(() => T.baixa(dir, cont(m), todas));
  ok('baixa as sete entradas, com e sem gzip', todas.every((k, i) => { const j = JSON.parse(fs.readFileSync(path.join(dir, k), 'utf8')); return j.i === i && j.t === 'ação'; }));
  const s = { ...m }; delete s[T.BASE]; ok('sem a base congelada a rodada para', await quieto(() => falha(() => T.baixa(dir, cont(s), todas))));
  ok('entrada cortada no meio para a rodada', await quieto(() => falha(() => T.baixa(dir, cont({ ...m, 'pr.json': Buffer.from('{"a":') }), todas))));
  const D = { per: { a: 1 }, ids: ['a'], vivo: { ate: '2026-12-05' } }, p = path.join(dir, T.SAIDA), c = cont({});
  fs.writeFileSync(p, JSON.stringify(D)); await quieto(() => T.sobe(dir, c));
  ok('publica em gzip, com o nome e o tipo certos', c.subiu.k === 'relatorio_desempenho.json' && c.subiu.o.blobHTTPHeaders.blobContentEncoding === 'gzip' && JSON.parse(zlib.gunzipSync(c.subiu.b)).ids[0] === 'a' && c.subiu.t === c.subiu.b.length);
  fs.writeFileSync(p, JSON.stringify({ per: {}, ids: [] })); const v = cont({}); ok('produto vazio nao sobe', await quieto(() => falha(() => T.sobe(dir, v))) && !v.subiu);
  const env = { ...process.env, DADOS_SAS: 'sig=SEGREDO' }; delete env.AZURE_CLIENT_ID; delete env.AZURE_TENANT_ID;
  fs.writeFileSync(p, JSON.stringify(D)); const r = spawnSync(process.execPath, [path.join(__dirname, 'relatorio-desempenho-blobs.js'), 'sobe', dir], { env, encoding: 'utf8' });
  ok('com o SAS de leitura a subida recusa e o segredo nao aparece', r.status === 1 && /so se baixa/.test(r.stderr) && !/SEGREDO/.test(r.stdout + r.stderr));
  fs.rmSync(dir, { recursive: true, force: true }); console.log('ensaio do transporte: ' + n + ' casos, ' + ruim + ' falha(s)'); process.exitCode = ruim ? 1 : 0;
})();
