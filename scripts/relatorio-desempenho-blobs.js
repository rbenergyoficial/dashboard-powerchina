#!/usr/bin/env node
/* relatorio-desempenho-blobs.js · o transporte da pagina Relatorio de Desempenho, pelo conteiner `dados`.
 *   node scripts/relatorio-desempenho-blobs.js baixa <pasta>   as entradas do dia e a base congelada dos meses com documento emitido
 *   node scripts/relatorio-desempenho-blobs.js sobe  <pasta>   <pasta>/relatorio_desempenho.json (em gzip, como a API do portal le)
 *   com `pr` no fim, os dois valem para a secao PR: as seis entradas dela e <pasta>/relatorio_desempenho_pr.json
 * Credencial: a do pipeline (lib-conteiner). Na maquina, so para LER, o SAS de leitura em DADOS_SAS (nunca impresso); `sobe` recusa.
 * Entrada ausente = erro: sem todas elas a rodada nao publica e o produto anterior continua valendo. */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ENTRADAS = ['executivo.json', 'pr.json', 'pr_ufv.json', 'sg_disp_dia.json', 'must_diario.json', 'inversores.json',
  'perdas_diario.json', 'trafo_diario.json', 'trafo_5min.json', 'ons_restricao_all.json'];   // as quatro ultimas: abas do mes em curso
const BASE = 'relatorio_desempenho_base.json', SAIDA = 'relatorio_desempenho.json';
const ENTRADAS_PR = ['pr.json', 'pr_ufv.json', 'pr_hora.json', 'perdas_diario.json', 'hora_ufv.json', 'irr_60min.json'], SAIDA_PR = 'relatorio_desempenho_pr.json';   // a secao PR
const solta = (b) => (b.length > 1 && b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);

function abre(modo) {
  const oidc = process.env.AZURE_CLIENT_ID && process.env.AZURE_TENANT_ID;
  if (!oidc && process.env.DADOS_SAS) {
    if (modo !== 'ler') throw new Error('com o SAS de leitura so se baixa; subir e do pipeline');
    const { ContainerClient } = require('@azure/storage-blob');
    return new ContainerClient('https://rbenergydata.blob.core.windows.net/dados?' + String(process.env.DADOS_SAS).replace(/^\?/, ''));
  }
  return require('./lib-conteiner').conteiner('dados');
}
async function baixa(pasta, c, nomes) {
  fs.mkdirSync(pasta, { recursive: true });
  for (const n of nomes) {
    const b = solta(await c.getBlobClient(n).downloadToBuffer());
    JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
    fs.writeFileSync(path.join(pasta, n), b);
    console.log('baixado ' + n + ' · ' + b.length + ' bytes');
  }
}
async function envia(c, nome, b) {
  const z = zlib.gzipSync(b);
  await c.getBlockBlobClient(nome).upload(z, z.length, { blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8', blobContentEncoding: 'gzip', blobCacheControl: 'no-cache' } });
  return z.length;
}
async function sobePR(pasta, c) {
  const b = fs.readFileSync(path.join(pasta, SAIDA_PR)), d = JSON.parse(b.toString('utf8'));
  if (d.esquema !== 1 || !d.dias || !d.e || !d.e.Complexo || !d.e.Complexo.inj.some((x) => x != null)) throw new Error('secao PR sem dias: nada foi publicado');
  console.log('publicado ' + SAIDA_PR + ' · ' + b.length + ' bytes (' + await envia(c, SAIDA_PR, b) + ' em gzip) · cobre ate ' + d.dias[1]);
}
async function sobe(pasta, c) {
  const b = fs.readFileSync(path.join(pasta, SAIDA)), d = JSON.parse(b.toString('utf8'));
  if (!d.per || !d.ids || !d.ids.length || !d.vivo) throw new Error('produto sem periodos: nada foi publicado');
  console.log('publicado ' + SAIDA + ' · ' + b.length + ' bytes (' + await envia(c, SAIDA, b) + ' em gzip) · cobre ate ' + d.vivo.ate);
}
module.exports = { baixa, sobe, sobePR, ENTRADAS, ENTRADAS_PR, BASE, SAIDA, SAIDA_PR };
if (require.main === module) (async () => {
  const [, , acao, pasta, so] = process.argv;
  if (!pasta || !['baixa', 'sobe'].includes(acao)) throw new Error('uso: baixa|sobe <pasta> [pr]');
  if (acao === 'baixa') await baixa(pasta, abre('ler'), so === 'pr' ? ENTRADAS_PR : so === 'sem-base' ? ENTRADAS : [...ENTRADAS, BASE]); else await (so === 'pr' ? sobePR : sobe)(pasta, abre('gravar'));
})().catch((e) => { console.error('::error::' + String(e.code || '') + ' ' + String(e.message || e).split('\n')[0].replace(/\?[^\s]*/g, '')); process.exitCode = 1; });
