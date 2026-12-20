'use strict';
/*
 * gen-comunicacao.js — dados/comunicacao.json: o estado de comunicação dos equipamentos da usina, lido pela página /comunicacao/ do SIGO
 * (lote infra-comunicacao, fase 0, 20/12/2026). A conta inteira mora na lib-comunicacao.js; aqui só se lê e se grava. Nenhuma coleta nova:
 * lê só o que o gen-alarmes-scada.js já publica no mesmo contêiner `dados`, e roda no fim do alarmes-scada.yml, depois dele.
 *
 *   hist/alarmes_scada_AAAA_MM.json      todos os meses (a contagem mensal desde o começo) e os dois últimos (a janela de 30 dias)
 *   hist/alarmes_det_scada_AAAA_MM.json  os dois últimos meses: cada entrada de TCU sem comunicação, de quando a quando
 *   comunicacao_inventario.json          o cadastro (eletrocentros, rastreadores, posição no mapa), o mesmo do mapa_ativos.json do portal;
 *                                        fica no `dados` (privado), não no repositório (público)
 * Falha de leitura derruba a rodada: um mês faltando em silêncio mudaria os números sem nada ficar vermelho.
 * 💰 O mês fechado não muda: com CACHE_BLOB_DIR (actions/cache) só o blob de etag novo vem pela rede (lib-cache-blob.js).
 *
 * Env: a credencial pela lib-conteiner (o OIDC do job) · OUT_CONTAINER=dados · OUT_BLOB=comunicacao.json · INV_BLOB=comunicacao_inventario.json
 *      · CACHE_BLOB_DIR (opcional). Modo local: LOCAL_HIST_DIR (pasta com os alarmes_scada_*, alarmes_det_scada_* e o inventário) · LOCAL_OUT.
 */
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const C = require('./lib-comunicacao.js');
const OUT_CONTAINER = process.env.OUT_CONTAINER || 'dados';
const OUT_BLOB = process.env.OUT_BLOB || 'comunicacao.json';
const INV_BLOB = process.env.INV_BLOB || 'comunicacao_inventario.json';

const bruto = (b) => JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'));
const conteiner = (nome) => require('./lib-conteiner').conteiner(nome);

async function le() {
  const scada = {}, det = {};
  let inv = null;
  const guarda = (n, j) => { const m = C.mesDoNome(n); if (m) (m.det ? det : scada)[m.mes] = j; };
  if (process.env.LOCAL_HIST_DIR) {
    const dir = process.env.LOCAL_HIST_DIR;
    for (const n of fs.readdirSync(dir).sort()) if (C.mesDoNome(n)) guarda(n, bruto(fs.readFileSync(path.join(dir, n))));
    inv = bruto(fs.readFileSync(path.join(dir, INV_BLOB)));
    return { scada, det, inv };
  }
  const cont = conteiner(OUT_CONTAINER), cache = require('./lib-cache-blob').abre('dados-hist-alarmes');
  for (const pref of ['hist/alarmes_scada_', 'hist/alarmes_det_scada_']) {
    for await (const b of cont.listBlobsFlat({ prefix: pref })) if (C.mesDoNome(b.name)) guarda(b.name, bruto(await cache.baixa(cont, b)));
  }
  cache.poda(); cache.resumo();
  inv = bruto(await cont.getBlobClient(INV_BLOB).downloadToBuffer());
  return { scada, det, inv };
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

/* guarda de fechamento: devolve o que impede gravar (vazio = pode gravar). Exportada para o ensaio plantar o defeito. */
function problemas(out) {
  const p = [], S = (v) => v.reduce((a, b) => a + b, 0);
  if (out.esquema !== 2) p.push('esquema ' + out.esquema);
  if (!out.inv || !out.inv.ts || !out.inv.ts.length || !out.inv.trk) p.push('inventário sem eletrocentros ou rastreadores');
  if (!Array.isArray(out.dias) || out.dias.length !== C.ND) p.push('janela com ' + (out.dias || []).length + ' dias');
  const tcu = S(C.USINAS.map((u) => S(out.oc[u].tcu)));
  if (!tcu) p.push('nenhuma ocorrência de TCU em ' + C.ND + ' dias');
  const ult = out.dias && out.dias[out.dias.length - 1];
  if (ult !== out.ate) p.push('o último dia da janela (' + ult + ') não é o fim dos alarmes (' + out.ate + ')');
  if (!out.mes || !out.mes.meses || !out.mes.meses.length) p.push('sem a contagem mensal');
  for (const [k, v] of Object.entries(out.oc)) for (const [g, s] of Object.entries(v)) if (s.some((x) => !(x >= 0))) { p.push('ocorrência negativa ou ilegível em ' + k + '/' + g); break; }
  return p;
}

async function main() {
  const { scada, det, inv } = await le();
  const dois = Object.keys(scada).sort().slice(-2);
  const falta = dois.filter((m) => !det[m]);
  if (falta.length) throw new Error('comunicacao.json NÃO gravado: falta o detalhe dos TCU de ' + falta.join(', '));
  const meses = Object.fromEntries(dois.map((m) => [m, { j: scada[m], det: det[m] }]));
  const out = C.monta({ meses, hist: scada, inv });
  const prob = problemas(out);
  if (prob.length) throw new Error('comunicacao.json NÃO gravado: ' + prob.join('; '));
  const t = await grava(out);
  const S = (v) => v.reduce((a, b) => a + b, 0), ud = C.ND - 1;
  console.log('comunicacao.json OK · ' + out.dias[0] + ' a ' + out.ate + ' · ' + out.mes.meses.length + ' meses no histórico · sem comunicar no fim do último dia: '
    + C.GRUPOS.map((g) => g + ' ' + S(Object.keys(out.fim).map((u) => out.fim[u][g][ud]))).join(' ') + ' · lista ' + out.abertos.length
    + ' · ' + (t.cru / 1024).toFixed(0) + ' KB crus, ' + (t.rede / 1024).toFixed(1) + ' KB na rede');
}

module.exports = { le, problemas };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
