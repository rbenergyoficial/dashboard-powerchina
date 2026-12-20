'use strict';
/*
 * ensaio-comunicacao.js — ensaio do gen-comunicacao.js e da lib-comunicacao.js (lote infra-comunicacao, 20/12/2026). Sem rede.
 *   1. a conta sobre dados plantados: evento repetido nos dois meses conta uma vez; "a conferir" (sem retorno há mais de 24 h) conta a
 *      ocorrência mas não soma tempo nem estado; TCU sem retorno no detalhe do último mês está na lista e no fim do último dia; TCU que
 *      voltou não está; o nó da SE recebe a rede de proteção; o histórico mensal conta pelo mês do início;
 *   2. a guarda de fechamento reprova inventário vazio, esquema errado, janela curta, nenhum TCU, sem histórico;
 *   3. o gerador, em modo local, recusa quando falta o detalhe dos TCU do último mês, e grava quando está tudo lá;
 *   4. o PLANTIO: cada defeito plantado numa cópia da lib (tirar a guarda do evento repetido, somar o "a conferir", esquecer o TCU
 *      sem retorno) faz a mesma suíte reprovar. Suíte que não reprova o defeito não prova nada.
 * Com FONTE_REAL=<pasta> (alarmes_scada_*, alarmes_det_scada_*, comunicacao_inventario.json) roda também o gerador sobre o dado real.
 */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const LIB = path.join(__dirname, 'lib-comunicacao.js'), GEN = path.join(__dirname, 'gen-comunicacao.js');

/* ── dado plantado: nov e dez/2026, fim dos alarmes em 18/12 ── */
function planta() {
  const msg = ['FALHA DE COMUNICAÇÃO', 'GATEWAY 1 FALHA DE COMUNICAÇÃO', 'FALHA GOOSE', 'COMUNICAÇÃO LOGGER (rajada)'];
  const eq = { 'M5/TS2/NCU01': { u: 'M5', n: 'ncu' }, 'M8/TS1/NCU01': { u: 'M8', n: 'tcu' }, 'M3/TS1/IED7': { u: 'M3', n: 'ied' }, 'M3/LOGGER': { u: 'M3', n: 'logger' } };
  const nov = { gerado: '2026-12-19T08:20:00Z', janela: { de: '2026-11-01', ate: '2026-11-30' }, msg, eq,
    ev: [
      { id: 'a1', c: 'ncu', t: 'M5/TS2/NCU01', m: 1, i: '2026-11-30T23:00:00', f: '2026-12-01T01:00:00' },   // atravessa a virada: está nos dois meses
      { id: 'a2', c: 'falha_ied', t: 'M3/TS1/IED7', m: 2, i: '2026-11-25T10:00:00', f: '2026-11-25T10:30:00' },
    ],
    tcu_com: [['2026-11-25', 'M4/TS7/NCU01/TCU002', 3, 40]] };
  const dez = { gerado: '2026-12-19T08:20:00Z', janela: { de: '2026-12-01', ate: '2026-12-18' }, msg, eq,
    ev: [
      { id: 'a1', c: 'ncu', t: 'M5/TS2/NCU01', m: 1, i: '2026-11-30T23:00:00', f: '2026-12-01T01:00:00' },
      { id: 'b1', c: 'comunicacao', t: 'M3/LOGGER', m: 3, i: '2026-12-17T09:00:00', a_conferir: true },   // sem retorno há mais de 24 h
      { id: 'b2', c: 'ncu', t: 'M8/TS1/NCU01', m: 1, i: '2026-12-18T20:00:00' },                         // sem retorno, dentro de 24 h
    ],
    tcu_com: [['2026-12-10', 'M4/TS7/NCU01/TCU002', 2, 30], ['2026-12-18', 'M5/TS2/NCU01/TCU009', 1, 300]] };
  const t0 = (d) => (Date.parse(d + '-03:00') - Date.parse('2026-12-01T00:00:00-03:00')) / 1e3;
  const detNov = { janela: { de: '2026-11-01', ate: '2026-11-30' }, tcu_com: { 'M4/TS7/NCU01/TCU002': [[(Date.parse('2026-11-25T08:00:00-03:00') - Date.parse('2026-11-01T00:00:00-03:00')) / 1e3, 2400]] } };
  const detDez = { janela: { de: '2026-12-01', ate: '2026-12-18' }, tcu_com: {
    'M4/TS7/NCU01/TCU002': [[t0('2026-12-10T14:00:00'), 1800]],          // voltou
    'M5/TS2/NCU01/TCU009': [[t0('2026-12-18T19:00:00'), null]] } };      // sem retorno
  const inv = { fonte: 'plantado', ts: ['M4/TS7', 'M5/TS2', 'M8/TS1'], trk: { M4: 906, M5: 1221, M8: 1212 } };
  return { meses: { '2026-11': { j: nov, det: detNov }, '2026-12': { j: dez, det: detDez } }, hist: { '2026-11': nov, '2026-12': dez }, inv };
}

function suite(L, log) {
  const mau = [], ok = (c, m) => { if (!c) mau.push(m); if (log) console.log((c ? '  ok  ' : '  [X] ') + m); };
  const S = (v) => v.reduce((a, b) => a + b, 0);
  let o;
  try { o = L.monta(planta()); } catch (e) { ok(false, 'a conta rodou sobre o dado plantado: ' + e.message); return mau; }
  const dia = (d) => o.dias.indexOf(d), ud = o.dias.length - 1;
  ok(o.esquema === 2 && o.dias.length === 30 && o.ate === '2026-12-18' && o.dias[ud] === '2026-12-18', 'esquema 2, 30 dias terminando no fim dos alarmes (18/12)');
  ok(S(o.oc.M5.ncu) === 1, 'o evento que atravessa a virada (nos dois meses) conta UMA ocorrência (' + S(o.oc.M5.ncu) + ')');
  ok(o.min.M5.ncu[dia('2026-11-30')] === 60 && o.min.M5.ncu[dia('2026-12-01')] === 60, 'o tempo dele se divide pelos dois dias: 60 + 60 min');
  ok(o.oc.M3.logger[dia('2026-12-17')] === 1, '"a conferir" conta a ocorrência');
  ok(S(o.min.M3.logger) === 0 && S(o.fim.M3.logger) === 0, '"a conferir" não soma tempo nem entra no estado do fim do dia');
  ok(o.abertos.some((a) => a.t === 'M3/LOGGER' && a.conf === 1), '"a conferir" vai à lista com a marca conf');
  ok(o.fim.M8.ncu[ud] === 1 && o.abertos.some((a) => a.t === 'M8/TS1/NCU01' && a.conf === 0), 'sem retorno dentro de 24 h: sem comunicar no fim do último dia e na lista');
  ok(o.fim.M5.tcu[ud] === 1 && o.abertos.some((a) => a.t === 'M5/TS2/NCU01/TCU009' && a.g === 'tcu'), 'TCU sem retorno no detalhe: no fim do último dia e na lista');
  ok(!o.abertos.some((a) => a.t === 'M4/TS7/NCU01/TCU002') && S(o.fim.M4.tcu) === 0, 'TCU que voltou: fora da lista e fora do fim do dia');
  ok(o.oc.M4.tcu[dia('2026-11-25')] === 3 && o.oc.M4.tcu[dia('2026-12-10')] === 2, 'as ocorrências de TCU vêm do resumo diário (3 e 2)');
  ok(o.nos.SE && S(o.nos.SE.oc.se) === 1 && !o.nos['M3/TS1'] && S(o.oc.M3.se) === 1, 'a rede de proteção cai no nó SE, mesmo com a tag de um eletrocentro (e conta na usina dela)');
  ok(o.mes && o.mes.meses.join() === '2026-11,2026-12' && o.mes.oc.M5.ncu[0] === 1 && o.mes.oc.M5.ncu[1] === 0, 'o histórico mensal conta pelo mês do início, uma vez');
  ok(o.eq.M8.ncu[ud] === 1, 'o equipamento sem retorno conta entre os que falharam no dia');
  ok(o.mais[7].some((x) => x.t === 'M5/TS2/NCU01/TCU009'), 'os que mais falham (7 dias) trazem o TCU do último dia');
  /* a guarda de fechamento */
  const G = require(GEN), base = () => JSON.parse(JSON.stringify(o));
  ok(!G.problemas(o).length, 'a guarda aceita a saída boa' + (G.problemas(o).length ? ': ' + G.problemas(o).join('; ') : ''));
  const reprova = (nome, f) => { const x = base(); f(x); ok(G.problemas(x).length > 0, 'a guarda reprova: ' + nome); };
  reprova('inventário vazio', (x) => { x.inv = { ts: [], trk: {} }; });
  reprova('esquema errado', (x) => { x.esquema = 1; });
  reprova('janela curta', (x) => { x.dias = x.dias.slice(1); });
  reprova('nenhum TCU', (x) => { for (const u of Object.keys(x.oc)) x.oc[u].tcu = x.oc[u].tcu.map(() => 0); });
  reprova('sem histórico mensal', (x) => { x.mes = null; });
  reprova('ocorrência negativa', (x) => { x.oc.M1.ncu[0] = -1; });
  /* o nome do blob */
  ok(JSON.stringify(L.mesDoNome('hist/alarmes_det_scada_2026_12.json')) === '{"mes":"2026-12","det":true}' && L.mesDoNome('hist/alarmes_scada_2026_11.json').det === false
    && L.mesDoNome('hist/alarmes_indice.json') === null && L.mesDoNome('hist/alarmes_logger_2026_11.json') === null, 'o nome do blob separa mês, detalhe e o que não é dele');
  return mau;
}

/* o gerador em modo local, sobre uma pasta (dado plantado ou real) */
function roda(dir, saida) {
  const r = cp.spawnSync(process.execPath, [GEN], { env: Object.assign({}, process.env, { LOCAL_HIST_DIR: dir, LOCAL_OUT: saida }), encoding: 'utf8' });
  return { cod: r.status, txt: (r.stdout || '') + (r.stderr || '') };
}
function pasta(p) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-com-'));
  for (const [m, x] of Object.entries(p.meses)) {
    fs.writeFileSync(path.join(d, 'alarmes_scada_' + m.replace('-', '_') + '.json'), JSON.stringify(x.j));
    if (x.det) fs.writeFileSync(path.join(d, 'alarmes_det_scada_' + m.replace('-', '_') + '.json'), JSON.stringify(x.det));
  }
  fs.writeFileSync(path.join(d, 'comunicacao_inventario.json'), JSON.stringify(p.inv));
  return d;
}

const mau = [], ok = (c, m) => { if (!c) mau.push(m); console.log((c ? '  ok  ' : '  [X] ') + m); };
console.log('1 · a conta e a guarda, sobre o dado plantado');
mau.push(...suite(require(LIB), true));

console.log('\n2 · o gerador em modo local');
{ const d = pasta(planta()), s = path.join(d, 'saida.json'), r = roda(d, s);
  ok(r.cod === 0 && fs.existsSync(s) && JSON.parse(fs.readFileSync(s, 'utf8')).esquema === 2, 'com tudo lá, grava (' + r.txt.trim().slice(0, 90) + ')');
  fs.unlinkSync(s); fs.unlinkSync(path.join(d, 'alarmes_det_scada_2026_12.json'));
  const r2 = roda(d, s);
  ok(r2.cod === 1 && !fs.existsSync(s) && /falta o detalhe dos TCU de 2026-12/.test(r2.txt), 'sem o detalhe do último mês, recusa e não grava');
  fs.rmSync(d, { recursive: true, force: true }); }
if (process.env.FONTE_REAL) {
  const s = path.join(os.tmpdir(), 'ens-com-real.json'), r = roda(process.env.FONTE_REAL, s);
  ok(r.cod === 0, 'sobre o dado real (' + process.env.FONTE_REAL + '): ' + r.txt.trim().slice(0, 200));
}

console.log('\n3 · o plantio: cada defeito numa cópia da lib faz a suíte reprovar');
const src = fs.readFileSync(LIB, 'utf8');
const PLANTIOS = [
  ['tirar a guarda do evento repetido', 'if (vistos.has(e.id)) continue; vistos.add(e.id);', 'vistos.add(e.id);'],
  ['somar o tempo do "a conferir"', "if (e.a_conferir) continue;                          // sem retorno", "if (false) continue;                          // sem retorno"],
  ['esquecer o TCU sem retorno', "const a = t0 + x[0] * 1e3, b = x[1] == null ? (ultimo ? Infinity : fimMes + 1) : a + x[1] * 1e3;", "const a = t0 + x[0] * 1e3, b = x[1] == null ? a : a + x[1] * 1e3;"],
  ['a SE como usina comum', "if (g === 'se') return 'SE';", ''],
];
for (const [nome, de, para] of PLANTIOS) {
  if (src.split(de).length !== 2) { ok(false, 'plantio "' + nome + '": o trecho não aparece 1 vez na lib'); continue; }
  const tmp = path.join(__dirname, '_plantio_comunicacao.js');
  fs.writeFileSync(tmp, src.replace(de, para));
  let n;
  try { delete require.cache[require.resolve(tmp)]; n = suite(require(tmp), false).length; } catch (e) { n = 'quebrou: ' + e.message; } finally { fs.unlinkSync(tmp); }
  ok(typeof n === 'string' || n > 0, 'plantio "' + nome + '" reprova (' + n + ' problema(s))');
}

console.log(mau.length ? '\n[X] ' + mau.length + ' problema(s)' : '\nOK · ensaio-comunicacao');
process.exit(mau.length ? 1 : 0);
