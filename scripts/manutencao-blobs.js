#!/usr/bin/env node
/* manutencao-blobs.js · o transporte da folha da programação de manutenção no pipeline (lote cronograma-wecom).
 *   node scripts/manutencao-blobs.js baixa <pasta>     o cronograma (dados/acervo/cai.json) → <pasta>/cai.json; o recorte congelado do
 *                                                      ensaio (dados/manutencao/ensaio/cai_fixo.json) → <pasta>/cai_fixo.json; e o retrato
 *                                                      da Programação, que o SIGO Gestão publica em siddgestaodocs/indicadores/
 *                                                      programacao_retrato.json (leitura pelo OIDC, lib-conteiner.conteinerEm; a identidade
 *                                                      do pipeline tem Reader só nesse contêiner) → <pasta>/retrato.json
 *   node scripts/manutencao-blobs.js sobe <pasta>      <pasta>/saida/<segunda>/* → dados/manutencao/<segunda>/*: as imagens, os PDF e a
 *                                                      conferência primeiro; o resumo.json POR ÚLTIMO (quem lê o resumo acha os arquivos).
 *                                                      Só sobe a semana que tem resumo.json (folha que não conferiu não gera resumo) e
 *                                                      cuja chave ou leitura MUDOU em relação ao resumo que já está no contêiner.
 *   node scripts/manutencao-blobs.js veredito <pasta>  sai 1 se a Programação não foi lida (a folha saiu "não lida": o envio não acontece)
 * 🔴 O retrato leva o nome abreviado da dupla de cada serviço. Este script NUNCA imprime o conteúdo dele: só bytes, contagem e a idade.
 *    Nada daqui vira artefato do Actions.
 * Só o 404 BlobNotFound é ausência. Retrato ausente = Programação não lida (a folha diz "não lida"). Qualquer outra falha na leitura do
 * retrato (403, token, rede) deixa a marca <pasta>/retrato.erro: a folha sai "não lida", NADA sobe (o que está no contêiner fica) e o
 * veredito sai vermelho. Cronograma ou recorte ausente = erro (sai 1). */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const CAI = 'acervo/cai.json', FIXO = 'manutencao/ensaio/cai_fixo.json';
const GESTAO = { conta: process.env.GESTAO_CONTA_URL || 'https://siddgestaodocs.blob.core.windows.net', conteiner: 'indicadores', blob: 'programacao_retrato.json' };
const SEG = /^\d{4}-\d\d-\d\d$/, NOME = /^[A-Za-z0-9_.-]{1,120}\.(png|pdf|txt|json)$/;
const TIPO = { '.json': 'application/json', '.png': 'image/png', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8' };

let CONT = null, GCONT = null;   // o ensaio injeta contêineres falsos
const abre = () => CONT || require('./lib-conteiner').conteiner('dados');
const abreGestao = () => GCONT || require('./lib-conteiner').conteinerEm(GESTAO.conta, GESTAO.conteiner);
const ausente = (e) => !!e && e.statusCode === 404 && (e.code === 'BlobNotFound' || (e.details && e.details.errorCode === 'BlobNotFound'));
const descomprime = (b) => (b.length > 1 && b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);
const motivo = (e) => String(e.code || (e.details && e.details.errorCode) || e.statusCode || e.message).slice(0, 80);

async function baixa(pasta) {
  fs.mkdirSync(pasta, { recursive: true });
  ['retrato.json', 'retrato.erro'].forEach((f) => fs.rmSync(path.join(pasta, f), { force: true }));
  const c = abre();
  for (const [nome, dest] of [[CAI, 'cai.json'], [FIXO, 'cai_fixo.json']]) {
    let puro;
    try { puro = descomprime(await c.getBlobClient(nome).downloadToBuffer()); JSON.parse(puro.toString('utf8').replace(/^﻿/, '')); }
    catch (e) { throw new Error('entrada da folha ausente ou ilegível: ' + nome + ' (' + motivo(e) + ')'); }
    fs.writeFileSync(path.join(pasta, dest), puro);
    console.log('baixado', nome, puro.length, 'bytes');
  }
  /* o retrato: o conteúdo não é conferido nem impresso aqui (quem decide se serve é o gerador/retrato_le.js) */
  try {
    const puro = descomprime(await abreGestao().getBlobClient(GESTAO.blob).downloadToBuffer());
    fs.writeFileSync(path.join(pasta, 'retrato.json'), puro);
    console.log('baixado', GESTAO.conteiner + '/' + GESTAO.blob, puro.length, 'bytes');
  } catch (e) {
    if (ausente(e)) console.log('::warning::retrato da Programação ausente (' + GESTAO.conteiner + '/' + GESTAO.blob + '): a folha sai "não lida" e o envio não acontece');
    else { fs.writeFileSync(path.join(pasta, 'retrato.erro'), motivo(e)); console.log('::error::retrato da Programação não lido (' + motivo(e) + '): a folha sai "não lida", nada sobe e a rodada sai vermelha'); }
  }
}

/* as semanas prontas para subir: pasta AAAA-MM-DD com resumo.json; devolve [{ seg, nomes (o resumo por último), resumo }] */
function prontas(raiz) {
  if (!fs.existsSync(raiz)) return [];
  return fs.readdirSync(raiz, { withFileTypes: true }).filter((d) => d.isDirectory() && SEG.test(d.name)).map((d) => {
    const dir = path.join(raiz, d.name), nomes = fs.readdirSync(dir).sort();
    if (!nomes.includes('resumo.json')) return null;
    nomes.forEach((n) => { if (!NOME.test(n)) throw new Error('nome fora do padrão em ' + d.name + ': ' + n.slice(0, 60)); });
    const resumo = JSON.parse(fs.readFileSync(path.join(dir, 'resumo.json'), 'utf8'));
    if (!Array.isArray(resumo.semana) || resumo.semana[0] !== d.name) throw new Error('resumo de outra semana na pasta ' + d.name);
    const lista = Object.keys(resumo.arquivos || {});
    lista.forEach((n) => { if (!nomes.includes(n)) throw new Error('o resumo de ' + d.name + ' cita um arquivo que não está na pasta'); });
    return { seg: d.name, dir, resumo, nomes: nomes.filter((n) => n !== 'resumo.json').concat(['resumo.json']) };
  }).filter(Boolean);
}

async function sobe(pasta) {
  if (fs.existsSync(path.join(pasta, 'retrato.erro'))) { console.log('retrato com erro de leitura: nada sobe (o que está no contêiner fica)'); return { subidos: 0, iguais: 0 }; }
  const c = abre(); let subidos = 0, iguais = 0;
  for (const s of prontas(path.join(pasta, 'saida'))) {
    /* a mesma folha de antes (mesma chave, mesma leitura) não sobe de novo: o que está lá já é o que o envio leu */
    let la = null;
    try { la = JSON.parse(descomprime(await c.getBlobClient('manutencao/' + s.seg + '/resumo.json').downloadToBuffer()).toString('utf8')); }
    catch (e) { if (!ausente(e)) throw new Error('resumo do contêiner ilegível (manutencao/' + s.seg + '/resumo.json: ' + motivo(e) + ')'); }
    if (la && la.versao === s.resumo.versao && la.chave === s.resumo.chave && la.lido === s.resumo.lido) { iguais += 1; console.log('semana', s.seg, 'sem mudança (chave ' + s.resumo.chave + '): não sobe'); continue; }
    for (const n of s.nomes) {
      await c.getBlockBlobClient('manutencao/' + s.seg + '/' + n).uploadFile(path.join(s.dir, n), { blobHTTPHeaders: { blobContentType: TIPO[path.extname(n)] || 'application/octet-stream', blobCacheControl: 'no-store' } });
      subidos += 1;
    }
    console.log('semana', s.seg, 'subida:', s.nomes.length, 'arquivo(s), o resumo por último · chave', s.resumo.chave, '· lido', s.resumo.lido);
  }
  if (!subidos && !iguais) console.log('nada a subir');
  return { subidos, iguais };
}

function veredito(pasta) {
  if (fs.existsSync(path.join(pasta, 'retrato.erro'))) return 'o retrato da Programação não pôde ser lido (' + fs.readFileSync(path.join(pasta, 'retrato.erro'), 'utf8').slice(0, 80) + ')';
  const nao = prontas(path.join(pasta, 'saida')).filter((s) => s.resumo.lido !== true);
  return nao.length ? 'Programação não lida (' + ((nao[0].resumo.retrato && nao[0].resumo.retrato.motivo) || 'sem motivo') + '): a folha saiu "não lida" e o envio não acontece' : null;
}

if (require.main === module) {
  const [, , cmd, pasta] = process.argv;
  const roda = cmd === 'baixa' && pasta ? baixa(pasta) : cmd === 'sobe' && pasta ? sobe(pasta)
    : cmd === 'veredito' && pasta ? Promise.resolve().then(() => { const v = veredito(pasta); if (v) throw new Error(v); console.log('Programação lida'); })
      : Promise.reject(new Error('uso: baixa <pasta> | sobe <pasta> | veredito <pasta>'));
  roda.catch((e) => { console.error('::error::' + e.message); process.exit(1); });
}

module.exports = { baixa, sobe, veredito, prontas, ausente, descomprime, CAI, FIXO, GESTAO, _usaConteiner: (c) => { CONT = c; }, _usaGestao: (c) => { GCONT = c; } };
