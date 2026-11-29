#!/usr/bin/env node
/* ensaio-manutencao-blobs.js · o transporte da folha da programação de manutenção (scripts/manutencao-blobs.js), SEM rede e SEM credencial:
 * os dois contêineres são falsos (na memória). Não prova o OIDC, a permissão de leitura no armazenamento do Gestão nem a gravação no `dados`.
 * Parte A: a base passa. Parte B: cada defeito plantado numa cópia do script TEM de reprovar (plantio que passa = ensaio reprovado).
 * Os nomes de pessoa daqui são fictícios ("Alfa E."). */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const ALVO = path.join(__dirname, 'manutencao-blobs.js');

function falso(blobs, erro) {   // blobs: Map nome -> Buffer; erro: { nome: statusCode } para simular falha que não é ausência
  const subidas = [];
  const cai = (nome) => { if (erro && erro[nome]) throw Object.assign(new Error('falso ' + erro[nome]), { statusCode: erro[nome], code: 'AuthorizationFailure' });
    if (!blobs.has(nome)) throw Object.assign(new Error('falso 404'), { statusCode: 404, code: 'BlobNotFound' }); return blobs.get(nome); };
  return { blobs, subidas,
    getBlobClient: (nome) => ({ downloadToBuffer: async () => cai(nome) }),
    getBlockBlobClient: (nome) => ({ uploadFile: async (arq, o) => { blobs.set(nome, fs.readFileSync(arq)); subidas.push({ nome, tipo: o && o.blobHTTPHeaders && o.blobHTTPHeaders.blobContentType }); } }) };
}
const RETRATO = JSON.stringify({ versao: 1, ms: 1, nomes_omitidos: 0, linhas: [{ atividade: 'ZZ-1', escopo: 'E', inicio: '2026-11-30', programa: 'confirmado', equipe_nomes: ['Alfa E.', 'Beta E.'], empresa_nome: 'Empresa de Ensaio' }] });
const CAI = JSON.stringify({ gerado: 'x', atividades: [], ocorrencias: [] });
const dados = (extra) => new Map([['acervo/cai.json', zlib.gzipSync(Buffer.from(CAI))], ['manutencao/ensaio/cai_fixo.json', Buffer.from(CAI)]].concat(extra || []));
const resumo = (seg, chave, lido) => ({ versao: 1, semana: [seg, 'x'], chave, lido: lido !== false, retrato: { motivo: lido === false ? 'velho' : 'ok' },
  arquivos: { 'Folha_p1.png': { bytes: 3 }, 'Folha.pdf': { bytes: 3 } } });
function saida(raiz, seg, r, extra) {
  const d = path.join(raiz, 'saida', seg); fs.mkdirSync(d, { recursive: true });
  ['Folha_p1.png', 'Folha.pdf', 'conferencia.txt'].forEach((n) => fs.writeFileSync(path.join(d, n), 'abc'));
  (extra || []).forEach((n) => fs.writeFileSync(path.join(d, n), 'abc'));
  if (r) fs.writeFileSync(path.join(d, 'resumo.json'), JSON.stringify(r));
}

async function suite(arquivo) {
  delete require.cache[require.resolve(arquivo)];
  const B = require(arquivo), falhas = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnblobs-'));
  const ok = (nome, cond) => { if (!cond) falhas.push(nome); return cond; };
  const log = console.log, ditos = []; console.log = (...a) => ditos.push(a.join(' '));
  const tenta = async (f) => { try { return { r: await f() }; } catch (e) { return { e }; } };
  try {
    /* 1 · baixa */
    let p = path.join(tmp, 'a'), G = falso(new Map([['programacao_retrato.json', Buffer.from(RETRATO)]])), D = falso(dados());
    B._usaConteiner(D); B._usaGestao(G); await B.baixa(p);
    ok('baixa: o cronograma (descomprimido), o recorte do ensaio e o retrato, byte a byte', fs.readFileSync(path.join(p, 'cai.json'), 'utf8') === CAI && fs.readFileSync(path.join(p, 'cai_fixo.json'), 'utf8') === CAI
      && fs.readFileSync(path.join(p, 'retrato.json'), 'utf8') === RETRATO && !fs.existsSync(path.join(p, 'retrato.erro')));
    ok('baixa: nada do retrato é impresso (nem nome, nem empresa, nem atividade)', ditos.length > 0 && !ditos.some((l) => /Alfa|Beta|Empresa de Ensaio|ZZ-1|equipe_nomes/.test(l)));
    p = path.join(tmp, 'b'); B._usaGestao(falso(new Map())); await B.baixa(p);
    ok('retrato ausente (404 BlobNotFound): sem retrato.json e sem marca de erro (a folha sairá "não lida")', !fs.existsSync(path.join(p, 'retrato.json')) && !fs.existsSync(path.join(p, 'retrato.erro')) && fs.existsSync(path.join(p, 'cai.json')));
    p = path.join(tmp, 'c'); B._usaGestao(falso(new Map([['programacao_retrato.json', Buffer.from(RETRATO)]]), { 'programacao_retrato.json': 403 })); await B.baixa(p);
    const comErro = !fs.existsSync(path.join(p, 'retrato.json')) && fs.existsSync(path.join(p, 'retrato.erro'));
    saida(p, '2026-11-30', resumo('2026-11-30', 'k1', false)); D = falso(dados()); B._usaConteiner(D);
    const s403 = await B.sobe(p);
    ok('retrato com 403: marca de erro, NADA sobe e o veredito é vermelho', comErro && s403.subidos === 0 && D.subidas.length === 0 && /não pôde ser lido/.test(B.veredito(p) || ''));
    B._usaConteiner(falso(new Map([['manutencao/ensaio/cai_fixo.json', Buffer.from(CAI)]]))); B._usaGestao(falso(new Map()));
    ok('cronograma ausente: erro (não há folha sem cronograma)', !!(await tenta(() => B.baixa(path.join(tmp, 'd')))).e);
    /* 2 · sobe */
    p = path.join(tmp, 'e'); saida(p, '2026-11-30', resumo('2026-11-30', 'k1'), ['zz_depois_do_resumo.txt']); saida(p, '2026-11-23', null);   /* um arquivo que ordena DEPOIS de resumo.json: a ordem tem de vir do script, não do alfabeto */
    D = falso(dados()); B._usaConteiner(D);
    const s1 = await B.sobe(p), nomes = D.subidas.map((x) => x.nome);
    ok('sobe: só a semana que tem resumo (5 arquivos em manutencao/2026-11-30/), o resumo POR ÚLTIMO, cada um com o seu tipo', s1.subidos === 5 && nomes.length === 5 && nomes.every((n) => n.startsWith('manutencao/2026-11-30/'))
      && nomes[4] === 'manutencao/2026-11-30/resumo.json' && D.subidas.find((x) => /\.png$/.test(x.nome)).tipo === 'image/png' && D.subidas.find((x) => /\.pdf$/.test(x.nome)).tipo === 'application/pdf'
      && !nomes.some((n) => n.includes('2026-11-23')));
    ok('veredito com a Programação lida: verde', B.veredito(p) === null);
    const s2 = await B.sobe(p);
    ok('sobe de novo a mesma folha (mesma chave, mesma leitura): nada sobe', s2.subidos === 0 && s2.iguais === 1 && D.subidas.length === 5);
    saida(p, '2026-11-30', resumo('2026-11-30', 'k2'));
    ok('a chave mudou: sobe de novo', (await B.sobe(p)).subidos === 5 && D.subidas.length === 10 && D.subidas[9].nome === 'manutencao/2026-11-30/resumo.json');
    saida(p, '2026-11-30', resumo('2026-11-30', 'k2', false));
    ok('a leitura mudou (não lida): sobe, e o veredito é vermelho', (await B.sobe(p)).subidos === 5 && /não lida/.test(B.veredito(p) || ''));
    p = path.join(tmp, 'f'); saida(p, '2026-11-30', resumo('2026-11-30', 'k1'), ['nome com espaço.png']); D = falso(dados()); B._usaConteiner(D);
    ok('arquivo com nome fora do padrão na pasta: erro, nada sobe', !!(await tenta(() => B.sobe(p))).e && D.subidas.length === 0);
    p = path.join(tmp, 'g'); saida(p, '2026-11-30', Object.assign(resumo('2026-11-30', 'k1'), { arquivos: { 'Falta.pdf': { bytes: 1 } } })); D = falso(dados()); B._usaConteiner(D);
    ok('resumo que cita arquivo que não está na pasta: erro, nada sobe', !!(await tenta(() => B.sobe(p))).e && D.subidas.length === 0);
    p = path.join(tmp, 'h'); saida(p, '2026-11-30', resumo('2026-11-23', 'k1')); D = falso(dados()); B._usaConteiner(D);
    ok('resumo de outra semana na pasta: erro, nada sobe', !!(await tenta(() => B.sobe(p))).e && D.subidas.length === 0);
    p = path.join(tmp, 'i'); saida(p, '2026-11-30', resumo('2026-11-30', 'k1')); D = falso(dados(), { 'manutencao/2026-11-30/resumo.json': 403 }); B._usaConteiner(D);
    ok('resumo do contêiner ilegível por outro motivo que não ausência (403): erro, nada sobe', !!(await tenta(() => B.sobe(p))).e && D.subidas.length === 0);
  } finally { console.log = log; fs.rmSync(tmp, { recursive: true, force: true }); }
  return falhas;
}

const PLANTIOS = [
  ['o resumo sobe primeiro (quem lê o resumo não acha os arquivos)', "nomes: nomes.filter((n) => n !== 'resumo.json').concat(['resumo.json'])", 'nomes'],
  ['a semana sem resumo sobe (folha que não conferiu)', "    if (!nomes.includes('resumo.json')) return null;", "    if (!nomes.includes('resumo.json')) return { seg: d.name, dir, resumo: { versao: 1, chave: 'x', lido: true, semana: [d.name] }, nomes };"],
  ['com erro de leitura do retrato a folha "não lida" sobe por cima da que está no contêiner', "  if (fs.existsSync(path.join(pasta, 'retrato.erro'))) { console.log('retrato com erro de leitura: nada sobe (o que está no contêiner fica)'); return { subidos: 0, iguais: 0 }; }", ''],
  ['a folha igual sobe de novo a cada rodada', 'if (la && la.versao === s.resumo.versao && la.chave === s.resumo.chave && la.lido === s.resumo.lido) {', 'if (false) {'],
  ['403 no retrato tratado como ausência (sem marca de erro)', "    else { fs.writeFileSync(path.join(pasta, 'retrato.erro'), motivo(e));", '    else {'],
  ['o conteúdo do retrato é impresso no log', "    console.log('baixado', GESTAO.conteiner + '/' + GESTAO.blob, puro.length, 'bytes');", "    console.log('baixado', GESTAO.conteiner + '/' + GESTAO.blob, puro.length, 'bytes', puro.toString('utf8'));"],
  ['a mudança de leitura (lida → não lida) não sobe', ' && la.lido === s.resumo.lido) {', ') {'],
  ['403 ao ler o resumo do contêiner tratado como ausência', "catch (e) { if (!ausente(e)) throw new Error('resumo do contêiner ilegível (manutencao/' + s.seg + '/resumo.json: ' + motivo(e) + ')'); }", 'catch (e) { }'],
  ['nome fora do padrão sobe', "nomes.forEach((n) => { if (!NOME.test(n)) throw new Error('nome fora do padrão em ' + d.name + ': ' + n.slice(0, 60)); });", ''],
];

(async () => {
  let nPl = 0; const ruins = [];
  const f = await suite(ALVO);
  console.log(f.length ? 'A · REPROVADO: ' + f.join(' | ') : 'A · a base passa (14 verificações)');
  if (f.length) ruins.push('base');
  const txt = fs.readFileSync(ALVO, 'utf8'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mnblobs-plantio-'));
  try {
    for (const [nome, de, para] of PLANTIOS) {
      if (txt.split(de).length !== 2) { ruins.push('plantio inválido: ' + nome); console.log('  PLANTIO INVÁLIDO (âncora não casou 1 vez) · ' + nome); continue; }
      const arq = path.join(dir, 'p' + (nPl + ruins.length) + '.js'); fs.writeFileSync(arq, txt.replace(de, () => para));
      let fx; try { fx = await suite(arq); } catch (e) { fx = ['exceção: ' + String(e.message).slice(0, 80)]; }
      if (fx.length) { nPl += 1; console.log('  ok   plantio reprovado · ' + nome + ' · ' + fx[0].slice(0, 100)); } else { ruins.push('plantio ' + nome); console.log('  FALHOU plantio NÃO reprovado · ' + nome); }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(ruins.length ? '\nREPROVADO · ' + ruins.join('; ') : '\nAPROVADO · 14 ok · ' + nPl + ' plantios reprovados');
  process.exit(ruins.length ? 1 : 0);
})().catch((e) => { console.error('ERRO NO ENSAIO: ' + (e && e.stack || e)); process.exit(2); });
