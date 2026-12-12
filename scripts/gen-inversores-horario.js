'use strict';
/*
 * gen-inversores-horario.js — dados/inversores_horario.json: o "Horário das falhas" da tela Inversores do SIGO Dados
 * (lote inversores-horario, 12/12/2026). A conta inteira mora na lib-inversores-horario.js; aqui só se lê e se grava.
 *
 * Lê todos os meses publicados de hist/alarmes_scada_AAAA_MM.json (supervisório, desde jan/2025) e hist/alarmes_logger_AAAA_MM.json
 * (logger Sungrow, desde abr/2026), no mesmo contêiner `dados`. Falha de leitura derruba a rodada: um mês faltando em silêncio
 * mudaria os números da auditoria sem nada ficar vermelho.
 * 💰 O mês fechado não muda: com CACHE_BLOB_DIR (actions/cache) só o blob de etag novo vem pela rede (lib-cache-blob.js).
 *
 * Env: a credencial pela lib-conteiner (o OIDC do job) · OUT_CONTAINER=dados · OUT_BLOB=inversores_horario.json · CACHE_BLOB_DIR (opcional).
 * Modo local: LOCAL_HIST_DIR (pasta com os alarmes_*_AAAA_MM.json) · LOCAL_OUT (arquivo de saída) · AGORA (hora local, AAAA-MM-DDTHH:MM:SS).
 */
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const H = require('./lib-inversores-horario.js');
const OUT_CONTAINER = process.env.OUT_CONTAINER || 'dados';
const OUT_BLOB = process.env.OUT_BLOB || 'inversores_horario.json';

const bruto = (b) => JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'));
const conteiner = (nome) => require('./lib-conteiner').conteiner(nome);

async function leMeses() {
  const scada = {}, logger = {};
  const guarda = (n, j) => { const m = H.mesDoNome(n); if (m) (m.fonte === 'scada' ? scada : logger)[m.mes] = j; };
  if (process.env.LOCAL_HIST_DIR) {
    const dir = process.env.LOCAL_HIST_DIR;
    for (const n of fs.readdirSync(dir).sort()) if (H.mesDoNome(n)) guarda(n, bruto(fs.readFileSync(path.join(dir, n))));
    return { scada, logger };
  }
  const cont = conteiner(OUT_CONTAINER), cache = require('./lib-cache-blob').abre('dados-hist-alarmes');
  for (const pref of ['hist/alarmes_scada_', 'hist/alarmes_logger_']) {
    for await (const b of cont.listBlobsFlat({ prefix: pref })) if (H.mesDoNome(b.name)) guarda(b.name, bruto(await cache.baixa(cont, b)));
  }
  cache.poda(); cache.resumo();
  return { scada, logger };
}

async function grava(obj) {
  const json = JSON.stringify(obj);
  if (process.env.LOCAL_OUT) { fs.writeFileSync(process.env.LOCAL_OUT, json); return { cru: json.length, rede: json.length }; }
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'));
  // sem createIfNotExists: o `dados` existe, e criar contêiner não é papel do gerador
  await conteiner(OUT_CONTAINER).getBlockBlobClient(OUT_BLOB).upload(gz, gz.length, {
    blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
  return { cru: json.length, rede: gz.length };
}

async function main() {
  const { scada, logger } = await leMeses();
  const agora = process.env.AGORA || new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19);   // hora local (BRT), como os blobs
  const out = H.monta({ scada, logger, agora, gerado: new Date().toISOString() });
  // guarda de fechamento: aborta sem gravar se a conta saiu vazia ou sem uma das fontes
  const prob = [];
  if (!out.linhas.length) prob.push('nenhuma linha');
  if (!out.totais.s) prob.push('nenhuma falha do supervisório');
  if (!out.totais.e && !out.totais.r) prob.push('nenhuma falha do logger');
  if (!out.cobertura.s || !out.cobertura.e) prob.push('cobertura sem uma das fontes');
  if (out.descartados) prob.push(out.descartados + ' evento(s) com usina, dia ou hora ilegível');
  if (prob.length) throw new Error('inversores_horario.json NÃO gravado: ' + prob.join('; '));
  const t = await grava(out);
  console.log('inversores_horario.json OK · supervisório ' + out.totais.s + ' (' + out.reemitidos + ' reemitidos fora) · logger equipamento ' + out.totais.e
    + ' · rede ' + out.totais.r + ' · ' + out.linhas.length + ' linhas · ' + out.cobertura.s[0] + ' a ' + out.ate
    + ' · ' + Object.keys(scada).length + '+' + Object.keys(logger).length + ' meses · ' + (t.cru / 1024).toFixed(0) + ' KB crus, ' + (t.rede / 1024).toFixed(1) + ' KB na rede');
}

module.exports = { leMeses };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
