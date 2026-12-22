// Ensaio da copia propria do executivo no way2-recent (lote custo-saida-pipeline, 15/12/2026). Sem rede.
// 🔴 O que esta sendo provado:
//   A. a lib: `copiaSeEtag(nome, etag)` devolve a copia SO com a etag dela (aspas e W/ nao contam), so para nome do padrao, so com as duas
//      variaveis, e nunca uma copia truncada. Roda em processo filho: o padrao e lido quando a lib carrega.
//   B. o gerador (gen-dia-corrente): para o executivo e o hora_ufv, a copia pela etag do getProperties antes do download, o download como
//      antes quando nao ha copia, o lembra dos bytes lidos e dos que subiram (com a etag DO UPLOAD), e o If-Match da gravacao com a etag lida.
//   C. o workflow: o passo do dia em curso, o resumo do assistente e o ensaio da manchete com o padrao E o diretorio; o restore antes e o
//      save no fim, pela chave das marcas.
// PLANTIOS (cada um TEM de reprovar): a copia de qualquer etag; o lembra do upload com a etag velha; a gravacao sem o If-Match; o ensaio
// da manchete sem o diretorio; o padrao do dia em curso sem o hora_ufv.
// O mecanismo do 304 (pede com If-None-Match pela copia) e o da lib-le-dados, provado no ensaio-saidas-proprias.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LIB = path.join(__dirname, 'lib-le-dados.js');
const G0 = fs.readFileSync(path.join(__dirname, 'gen-dia-corrente.js'), 'utf8');
const Y0 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'way2-recent.yml'), 'utf8').replace(/\r\n/g, '\n');

/* ── A. a lib, em processo filho (o padrao e lido no require) ── */
const FILHO = `
const LD = require(process.env.LIB_ALVO), fs = require('fs'), path = require('path'), f = [];
const exige = (c, m) => { if (!c) f.push(m); };
const buf = Buffer.from('{"executivo":1}'.repeat(50));
LD.lembra('executivo.json', '"0x8DE1"', buf, new Date());
const a = LD.copiaSeEtag('executivo.json', '"0x8DE1"');
exige(a && Buffer.compare(a, buf) === 0, 'A1: a copia volta com a mesma etag, byte a byte');
exige(LD.copiaSeEtag('executivo.json', '0x8DE1') && LD.copiaSeEtag('executivo.json', 'W/"0x8DE1"'), 'A2: aspas e W/ da etag nao contam');
exige(LD.copiaSeEtag('executivo.json', '"0x8DE2"') === null, 'A3: outra etag (o executivo regravado por outro) nao usa a copia');
exige(LD.copiaSeEtag('executivo.json', '') === null && LD.copiaSeEtag('executivo.json', undefined) === null, 'A4: sem etag nao usa a copia');
LD.lembra('pr.json', '"0x8DE3"', buf, new Date());
exige(LD.copiaSeEtag('pr.json', '"0x8DE3"') === null, 'A5: nome fora do padrao: nem lembra nem copia');
const dir = path.join(process.env.CACHE_BLOB_DIR, 'proprios', encodeURIComponent('executivo.json'));
fs.writeFileSync(dir, buf.slice(0, 10));
exige(LD.copiaSeEtag('executivo.json', '"0x8DE1"') === null, 'A6: copia truncada (tamanho diferente da marca) nao vale');
exige(LD._est.copia === 3, 'A7: o resumo conta as tres leituras pela copia (' + LD._est.copia + ')');
console.log(JSON.stringify(f));
`;
function suiteLib(libArq) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-recent-proprios-'));
  const env = Object.assign({}, process.env, { LIB_ALVO: libArq, CACHE_BLOB_DIR: dir, LE_DADOS_PROPRIOS: '^(executivo|hora_ufv)\\.json$' });
  delete env.DADOS_STORAGE; delete env.AZURE_CLIENT_ID;
  const r = spawnSync(process.execPath, ['-e', FILHO], { env, encoding: 'utf8' });
  const linha = String(r.stdout || '').trim().split('\n').filter((l) => l.startsWith('[')).pop();
  const f = linha ? JSON.parse(linha) : ['A: o filho nao terminou: ' + String(r.stderr || '').split('\n')[0]];
  // sem as variaveis, nada muda: a copia nunca e usada
  const env2 = Object.assign({}, env); delete env2.CACHE_BLOB_DIR; delete env2.LE_DADOS_PROPRIOS;
  const r2 = spawnSync(process.execPath, ['-e', `const LD = require(process.env.LIB_ALVO); LD.lembra('executivo.json', '"x"', Buffer.from('a'));
    console.log(LD.copiaSeEtag('executivo.json', '"x"') === null ? 'nulo' : 'copia')`], { env: env2, encoding: 'utf8' });
  if (String(r2.stdout).trim() !== 'nulo') f.push('A8: sem CACHE_BLOB_DIR e LE_DADOS_PROPRIOS a copia nao existe (' + String(r2.stdout || r2.stderr).trim().slice(0, 80) + ')');
  return f;
}

/* ── B e C. o gerador e o workflow, pelo texto ── */
function passos(y) { return y.split(/\n      - /).slice(1).map((c) => ({ nome: (/^name: (.*)/.exec(c) || [])[1] || '', corpo: c })); }
function confere(G, Y) {
  const f = [];
  const exige = (c, m) => { if (!c) f.push(m); };
  // B. o gerador
  exige(/const copiaE = CONTAINER === 'dados' \? LD\.copiaSeEtag\(BLOB, etag\) : null;\n\s+const buf = copiaE \|\| await bc\.downloadToBuffer\(\);/.test(G),
    'B1: o executivo pela copia da etag do getProperties, senao o download de antes');
  exige(/if \(!copiaE && CONTAINER === 'dados'\) LD\.lembra\(BLOB, etag, buf, props\.lastModified\);/.test(G), 'B2: o executivo baixado vira copia');
  exige(/const up = await bc\.upload\(saida, saida\.length, \{\n\s+conditions: \{ ifMatch: etag \},/.test(G), 'B3: a gravacao do executivo com o If-Match da etag lida');
  exige(/if \(CONTAINER === 'dados' && up && up\.etag\) LD\.lembra\(BLOB, up\.etag, saida, up\.lastModified\);/.test(G), 'B4: o executivo gravado vira copia com a etag do upload');
  exige(/const copiaH = CONTAINER === 'dados' \? LD\.copiaSeEtag\(BLOB_H, ph\.etag\) : null;\n\s+const bufH = copiaH \|\| await bh\.downloadToBuffer\(\);/.test(G),
    'B5: o hora_ufv pela copia da etag do getProperties, senao o download de antes');
  exige(/if \(!copiaH && CONTAINER === 'dados'\) LD\.lembra\(BLOB_H, ph\.etag, bufH, ph\.lastModified\);/.test(G), 'B6: o hora_ufv baixado vira copia');
  exige(/const upH = await bh\.upload\(saiH, saiH\.length, \{\n\s+conditions: \{ ifMatch: ph\.etag \},/.test(G), 'B7: a gravacao do hora_ufv com o If-Match da etag lida');
  exige(/if \(CONTAINER === 'dados' && upH && upH\.etag\) LD\.lembra\(BLOB_H, upH\.etag, saiH, upH\.lastModified\);/.test(G), 'B8: o hora_ufv gravado vira copia com a etag do upload');
  exige((G.match(/downloadToBuffer\(\)/g) || []).length === 2, 'B9: nenhum outro download direto no gerador');
  // C. o workflow
  const ps = passos(Y), i = (re) => ps.findIndex((p) => re.test(p.nome));
  const iR = i(/^Restaurar a copia do historico do medidor/), iD = i(/^Dia em curso no executivo\.json/), iA = i(/^Resumo do assistente de voz/),
    iM = i(/^Ensaio · a manchete nao conta o dia duas vezes \(produto\)/), iS = i(/^Guardar a copia do historico do medidor/), iE = i(/^Ensaio · copia propria do executivo/);
  const dir = (k) => /\n\s+CACHE_BLOB_DIR: \$\{\{ github\.workspace \}\}\/\.cache-blob\n/.test(((ps[k] || {}).corpo || '') + '\n');
  const padrao = (k) => { const m = /\n\s+LE_DADOS_PROPRIOS: '([^']+)'/.exec((ps[k] || {}).corpo || ''); return m ? new RegExp(m[1]) : null; };
  exige(iE >= 0 && iE < iD && /run: node scripts\/ensaio-recent-proprios\.js\n/.test(ps[iE].corpo + '\n') && !/\n\s+if:/.test(ps[iD].corpo.split('run:')[0]),
    'C1: este ensaio roda antes do dia em curso, e o dia em curso depende dele (o success() padrao)');
  exige(iR >= 0 && iR < iD, 'C2: o restore da copia vem antes do dia em curso');
  for (const [k, rot, nomes] of [[iD, 'dia em curso', ['executivo.json', 'hora_ufv.json']], [iA, 'resumo do assistente', ['executivo.json']], [iM, 'ensaio da manchete', ['executivo.json']]]) {
    const re = padrao(k);
    exige(k >= 0 && dir(k) && re && nomes.every((n) => re.test(n)) && !re.test('hist/way2_2026-12-15.json') && !re.test('executivo_x.json'),
      'C3: o passo ' + rot + ' tem o diretorio e o padrao com ' + nomes.join(' e ') + ' (e sem o historico nem nome parecido)');
  }
  exige(iD < iA && iD < iM, 'C4: o resumo e o ensaio da manchete vem depois do dia em curso (leem a copia que ele lembrou)');
  exige(iS === ps.length - 1 && /key: hist-publico-way2-recent-\$\{\{ hashFiles\('\.cache-blob\/publico\/\*\.meta', '\.cache-blob\/proprios\/\*\.meta'\) \}\}/.test((ps[iS] || {}).corpo || ''),
    'C5: o save e o ultimo passo, pela chave das marcas (publico e proprios)');
  return f;
}

console.log('ensaio da copia propria do executivo no way2-recent');
let mau = 0;
const fA = suiteLib(LIB);
console.log((fA.length ? '  [X] ' : '  ok  ') + 'A. a lib (copiaSeEtag)' + (fA.length ? ': ' + fA.join(' | ') : ': 8 conferencias'));
mau += fA.length;
const fBC = confere(G0, Y0);
console.log((fBC.length ? '  [X] ' : '  ok  ') + 'B e C. o gerador e o workflow' + (fBC.length ? ': ' + fBC.join(' | ') : ': 17 conferencias'));
mau += fBC.length;

const L0 = fs.readFileSync(LIB, 'utf8');
const PLANTIOS = [
  ['a copia de qualquer etag', 'lib', '  if (!cp || etagNu(cp.etag) !== etagNu(etag)) return null;', '  if (!cp) return null;'],
  ['o lembra do upload com a etag velha', 'g', 'LD.lembra(BLOB, up.etag, saida, up.lastModified)', 'LD.lembra(BLOB, etag, saida, up.lastModified)'],
  ['a gravacao sem o If-Match', 'g', 'const up = await bc.upload(saida, saida.length, {\n      conditions: { ifMatch: etag },', 'const up = await bc.upload(saida, saida.length, {'],
  ['o ensaio da manchete sem o diretorio', 'y', "          CACHE_BLOB_DIR: ${{ github.workspace }}/.cache-blob\n          LE_DADOS_PROPRIOS: '^executivo\\.json$'", "          LE_DADOS_PROPRIOS: '^executivo\\.json$'"],
  ['o padrao do dia em curso sem o hora_ufv', 'y', "LE_DADOS_PROPRIOS: '^(executivo|hora_ufv)\\.json$'", "LE_DADOS_PROPRIOS: '^(executivo)\\.json$'"],
];
let furou = 0;
for (const [nome, onde, de, para] of PLANTIOS) {
  const fonte = onde === 'lib' ? L0 : onde === 'g' ? G0 : Y0;
  if (fonte.split(de).length !== 2) { console.log('  [X] plantio "' + nome + '": o trecho nao esta uma vez so na fonte'); furou++; continue; }
  let f;
  if (onde === 'lib') {
    const arq = path.join(__dirname, '.plantio-le-dados-' + process.pid + '.js');
    fs.writeFileSync(arq, L0.replace(de, para));
    try { f = suiteLib(arq); } finally { fs.unlinkSync(arq); }
  } else f = confere(onde === 'g' ? G0.replace(de, para) : G0, onde === 'y' ? Y0.replace(de, para) : Y0);
  console.log((f.length ? '  ok  ' : '  [X] ') + 'plantio "' + nome + '" ' + (f.length ? 'reprova em ' + f[0].split(':')[0] : 'PASSOU — o ensaio nao o ve'));
  if (!f.length) furou++;
}
console.log(mau || furou ? `REPROVADO: ${mau} falha(s), ${furou} plantio(s) nao pego(s)` : 'APROVADO');
process.exit(mau || furou ? 1 : 0);
