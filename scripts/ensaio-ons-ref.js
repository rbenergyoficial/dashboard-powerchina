'use strict';
/*
 * ensaio-ons-ref.js — a usina que o ONS deixa de fora da referencia do conjunto e a coluna que ele renomeou em 23/12/2026
 * (lib-ons-ref.js; PROMOVER ons-ref-usinas-de-fora). Tudo forjado, sem rede: nada depende do que o operador publicou hoje.
 *
 * Prova que: (1) a coluna da referencia por usina e achada com o nome novo ou o antigo, e a falta das duas estoura; (2) o patamar com
 * usina de fora volta a somar TODAS as usinas; (3) nada muda quando nenhuma ficou de fora, quando a linha do conjunto nao fecha com a
 * soma das consideradas, noutro subsistema e na usina que ja vale zero; (4) o arquivo sem a coluna da marca estoura, nunca vira
 * "nenhuma de fora"; (5) os geradores usam a lib ANTES da conta do corte; (6) cada defeito plantado reprova.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const LIB = path.join(__dirname, 'lib-ons-ref.js');
const TXT = fs.readFileSync(LIB, 'utf8').replace(/\r\n/g, '\n');
const carrega = (t) => { const m = { exports: {} }; new Function('module', 'exports', 'require', t)(m, m.exports, require); return m.exports; };

const T1 = Date.UTC(2026, 6, 10, 12, 0), T2 = Date.UTC(2026, 6, 10, 12, 30);
// [subsistema, usina, conjunto, instante, referencia, marca]
const LINHAS = [
  ['NE', 'U1', 'CJU_A', T1, 40, 1], ['NE', 'U2', 'CJU_A', T1, 20, 0], ['NE', 'U3', 'CJU_A', T1, 30, 1],   // U2 de fora
  ['NE', 'U1', 'CJU_A', T2, 41, 1], ['NE', 'U2', 'CJU_A', T2, 21, 1], ['NE', 'U3', 'CJU_A', T2, 31, 1],   // nenhuma de fora
  ['NE', 'U4', 'CJU_B', T1, 50, 1], ['NE', 'U5', 'CJU_B', T1, 0, 0],                                      // de fora valendo zero
  ['NE', 'U6', null, T1, 15, 0],                                                                          // usina sem conjunto
  ['SE', 'U7', 'CJU_C', T1, 60, 0],
];
const colunas = (L = LINHAS) => ({ id_subsistema: L.map((x) => x[0]), id_ons: L.map((x) => x[1]), id_ons_conjuntousina: L.map((x) => x[2]),
  din_instante: L.map((x) => new Date(x[3])), ref: L.map((x) => x[4]), flag: L.map((x) => x[5]) });

/* cada caso devolve sem erro na lib certa; o plantio tem de derrubar pelo menos um */
const CASOS = {
  'a coluna com o nome novo, com o antigo, e nenhuma das duas': (R) => {
    assert.strictEqual(R.colunaRef(['a', 'val_geracaoreferencia']), 'val_geracaoreferencia');
    assert.strictEqual(R.colunaRef(['a', 'val_geracaoestimada']), 'val_geracaoestimada');
    assert.throws(() => R.colunaRef(['a', 'val_geracao_ref']), /sem a coluna da geracao de referencia/);
    assert.strictEqual(R.refDaLinha({ id: 1, val_geracaoreferencia: 7 }), 7);
    assert.strictEqual(R.refDaLinha({ id: 1, val_geracaoestimada: null }), null, 'valor vazio nao e coluna ausente');
    assert.throws(() => R.refDaLinha({ id: 1 }), /sem a coluna/);
  },
  'a usina de fora volta para a referencia do conjunto': (R) => {
    const F = R.soOsDeFora(colunas(), 'NE');
    assert.deepStrictEqual([...F.keys()].sort(), ['CJU_A|2026-07-10 12:00', 'U6|2026-07-10 12:00']);
    assert.strictEqual(R.repoe(F, 'CJU_A', '2026-07-10 12:00:00', '70.0'), 90, 'o conjunto veio com 40 + 30 e tem de voltar a 90');
    assert.strictEqual(R.repoe(F, 'CJU_A', '2026-07-10 12:00:00', '70,05'), 90, 'virgula decimal e arredondamento do operador');
  },
  'nada muda sem usina de fora, com outra safra ou noutro conjunto': (R) => {
    const F = R.soOsDeFora(colunas(), 'NE');
    assert.strictEqual(R.repoe(F, 'CJU_A', '2026-07-10 12:30:00', '93'), null, 'nenhuma de fora');
    assert.strictEqual(R.repoe(F, 'CJU_A', '2026-07-10 12:00:00', '90'), null, 'o operador ja somou todas: nao soma duas vezes');
    assert.strictEqual(R.repoe(F, 'CJU_A', '2026-07-10 12:00:00', '66'), null, 'arquivos em safras diferentes');
    assert.strictEqual(R.repoe(F, 'CJU_B', '2026-07-10 12:00:00', '50'), null, 'a de fora vale zero');
    assert.strictEqual(R.repoe(F, 'CJU_C', '2026-07-10 12:00:00', '0'), null, 'outro subsistema');
  },
  'arquivo sem o subsistema ou com coluna cortada estoura': (R) => {
    assert.throws(() => R.soOsDeFora(colunas(), 'N'), /sem linha do subsistema/);
    const c = colunas(); c.flag = c.flag.slice(1);
    assert.throws(() => R.soOsDeFora(c, 'NE'), /tamanho diferente/);
  },
};
const falhas = (R) => Object.entries(CASOS).filter(([, f]) => { try { f(R); return false; } catch (e) { return true; } }).map(([n]) => n);

/* plantio = troca de texto na lib, com contagem exata: troca que nao pega e ensaio que nao planta nada */
const PLANTIOS = [
  ['so o nome antigo da coluna', "  if (nomes.includes(COL_NOVA)) return COL_NOVA;\n", ''],
  ['a coluna ausente vira a nova, calada', "  throw new Error('arquivo por usina do ONS sem a coluna da geracao de referencia (' + COL_NOVA + ' ou ' + COL_ANTIGA + ')');", '  return COL_NOVA;'],
  ['a soma so das consideradas', '  return s.todas;', '  return s.consideradas;'],
  ['a reposicao sem conferir o fechamento', ' || Math.abs(num(gref) - s.consideradas) > FECHA_MW', ''],
  ['a marca lida ao contrario', 'Number(C.flag[i]) === 1', 'Number(C.flag[i]) !== 1'],
  ['sem o filtro do subsistema', '    if (C.id_subsistema[i] !== sub) continue;\n', ''],
  ['a usina sem conjunto some', 'C.id_ons_conjuntousina[i] || C.id_ons[i]', 'C.id_ons_conjuntousina[i]'],
  ['a coluna cortada passa', 'if (!v || v.length !== n)', 'if (false)'],
];

/* a fiacao: quem le o arquivo do operador passa pela lib, e o benchmark repoe ANTES da conta e para quando a leitura falha */
const FIACAO = [
  ['gen-benchmark-ons.js', 'RO.foraDaReferencia(', null],
  ['gen-benchmark-ons.js', 'RO.repoe(FORA,', 'const perda = Math.max(0, (gref - ger) * H);'],
  ['gen-benchmark-ons.js', 'NOSSO.get(', 'const perda = Math.max(0, (gref - ger) * H);'],
  ['gen-benchmark-ons.js', 'if (e.fatal) throw e;', 'faltou.push('],
  ['gen-irradiancia-ons.js', 'RO.colunaRef(await RO.colunasDoParquet(buf))', 'const linhas = await parquetReadObjects('],
  ['gen-fprod.js', 'COLUNAS.concat(RO.colunaRef(await RO.colunasDoParquet(buf)))', null],
  ['lib-fprod.js', 'refDaLinha(l)', null],
];
function fiada(txt, uso, antes) { const i = txt.indexOf(uso); return i >= 0 && (!antes || (txt.indexOf(antes) >= 0 && i < txt.indexOf(antes))); }

const erros = [];
const R0 = require(LIB);
for (const [n, f] of Object.entries(CASOS)) { try { f(R0); console.log('ok · ' + n); } catch (e) { erros.push(n + ': ' + e.message); } }
for (const [n, de, para] of PLANTIOS) {
  if (TXT.split(de).length !== 2) { erros.push('plantio "' + n + '" nao plantou (o trecho aparece ' + (TXT.split(de).length - 1) + ' vez(es))'); continue; }
  const f = falhas(carrega(TXT.replace(de, () => para)));
  if (f.length) console.log('plantio · ' + n + ': reprovou (' + f.join('; ') + ')'); else erros.push('plantio "' + n + '" PASSOU');
}
for (const [arq, uso, antes] of FIACAO) {
  const txt = fs.readFileSync(path.join(__dirname, arq), 'utf8');
  if (!fiada(txt, uso, antes)) erros.push('fiacao: ' + arq + ' sem "' + uso + '"' + (antes ? ' antes de "' + antes + '"' : ''));
  else if (fiada(txt.split(uso).join(''), uso, antes)) erros.push('fiacao: a guarda de ' + arq + ' nao acusa a falta');
  else console.log('fiacao · ' + arq + ' · ' + uso + ': ok, e a falta e acusada');
}
for (const arq of ['gen-irradiancia-ons.js', 'gen-fprod.js', 'lib-fprod.js']) {
  if (/l\.val_geracaoestimada|'val_geracaoestimada'/.test(fs.readFileSync(path.join(__dirname, arq), 'utf8'))) erros.push(arq + ' ainda pede a coluna pelo nome antigo');
}

if (erros.length) { erros.forEach((e) => console.error('🔴 ' + e)); process.exit(1); }
console.log('\nensaio-ons-ref: ' + Object.keys(CASOS).length + ' casos, ' + PLANTIOS.length + ' plantios e ' + FIACAO.length + ' fiacoes · TUDO PASSOU');
