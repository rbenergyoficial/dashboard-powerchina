/*
 * ensaio-sungrow-grandezas.js — as grandezas de 5 min de cada inversor (lib-sungrow-str.js, sungrow-grandezas-5min, 27/12/2026), sem rede.
 * 1 · diaStrings sobre CSV forjado: cada grandeza na escala publicada, o sinal da reativa e do polo negativo, a sentinela e a celula vazia nulas, a energia
 *     em kWh (que em 0,1 kWh nao caberia em 16 bits), o estado e a falha so com as mudancas, os contadores no fim do dia, a coluna ausente sem derrubar.
 * 2 · produtos: hist/sg_gr_<k>_<dia>.json, um por dia, fundido por inversor entre rodadas; o zip parcial nao rebaixa; o retirado na troca nao entra; o
 *     sg_curva leva st e fa e nada mais muda nele.
 * 3 · plantios na lib: cada um tem de reprovar com a falha declarada.
 */
'use strict';
const fs = require('fs'), path = require('path'), LIB = path.join(__dirname, 'lib-sungrow-str.js');
const V = { 'Horário': 0, 'Potência ativa nominal': 3200, 'Modo de potência limitada': 0, 'Temperatura de ar interna': 550, 'Potência CC total': 304500, 'Potência ativa total': 300000, 'Impedância paralela em relação à terra': 180,
  'Tensão da linha AB': 8303, 'Tensão da linha BC': 8176, 'Tensão de linha CA': 8346, 'Corrente da fase A': 2105, 'Corrente da fase B': 2111, 'Corrente da fase C': 2115, '新协议电网频率': 60.040001, 'Potência reativa total': -31174,
  'Fator de potência total': 994, 'Tensão do barramento': 13088, 'Tensão de pólo negativo / terra': -6588, 'Geração de energia ao longo do dia': 0, 'Geração total': 10013393, 'Tempo de execução total conectado a rede': 9110, 'Status do dispositivo': 0, 'Código de falha': 0 };
for (let n = 1; n <= 24; n += 1) V['Corrente na string ' + n] = 1200;
for (let n = 1; n <= 12; n += 1) { V['Tensão MPPT' + n] = 11900 + n; V['Corrente MPPT' + n] = 240 + n; }
const CAB = Object.keys(V), hm = (k) => String(Math.floor(k / 12)).padStart(2, '0') + ':' + String((k % 12) * 5).padStart(2, '0');
/* 06:00 (72) a 17:55 (215) gerando; mud(k) = as colunas que mudam no indice k */
const dia = (d, mud, ate) => { const L = []; for (let k = 0; k < 288; k += 1) { if (ate && k > ate) break; const g = k >= 72 && k < 216, x = { ...V, 'Geração de energia ao longo do dia': Math.max(0, Math.min(144, k - 72)) * 278, 'Geração total': 10013393 + k, 'Tempo de execução total conectado a rede': 9110 + Math.floor(k / 12) };
  if (!g) { x['Potência ativa total'] = 0; x['Potência CC total'] = 0; } Object.assign(x, mud ? mud(k) : {}); x['Horário'] = d + ' ' + hm(k) + ':00'; L.push(CAB.map((c) => String(x[c]))); } return L; };
const MUD = (k) => (k === 100 ? { 'Status do dispositivo': 33280 } : k >= 120 && k < 126 ? { 'Status do dispositivo': 21760, 'Código de falha': 39 } : k === 130 ? { 'Tensão da linha AB': 65535, 'Tensão MPPT3': '' } : {});
async function ensaio(lib, mudo) {
  const F = [], ok = (c, m) => { if (!c) F.push(m); if (!mudo) console.log((c ? '  ok   ' : '  FALHA ') + m); };
  delete require.cache[require.resolve(lib)]; const SS = require(lib);
  const x = SS.diaStrings(CAB, dia('2026-09-29', MUD), 'a.csv')[0], G = x.cv.gr.g, j = 144 - 72, e = (o) => JSON.stringify(o);
  ok(e(['vab', 'vbc', 'vca', 'ia', 'ib', 'ic', 'hz', 'q', 'vb', 'vn', 'fp', 'v1', 'v12', 'i1', 'i12'].map((g) => G[g][j])) === e([8303, 8176, 8346, 2105, 2111, 2115, 6004, -312, 13088, -6588, 994, 11901, 11912, 241, 252]), 'as grandezas as 12:00 na escala publicada, com o sinal');
  ok(G.ed[j] === 2002 && G.ed[143] === 3975, 'a energia do dia em kWh, sem estourar os 16 bits: ' + G.ed[143]);
  ok(G.vab[130 - 72] === -32768 && G.v3[130 - 72] === -32768 && G.vab[131 - 72] === 8303, 'a sentinela e a celula vazia sao nulas so no instante delas');
  ok(e(x.cv.st) === e([[0, 0], [28, 33280], [29, 0], [48, 21760], [54, 0]]) && e(x.cv.fa) === e([[0, 0], [48, 39], [54, 0]]), 'o estado e a falha so com as mudancas: ' + e(x.cv.st));
  ok(x.cv.gr.vida === 1001368 && x.cv.gr.hrede === 9133, 'os contadores da ultima leitura do dia (kWh e h): ' + x.cv.gr.vida + ', ' + x.cv.gr.hrede);
  ok(Object.values(G).every((a) => a.length === x.cv.p.length), 'toda grandeza na grade da curva');
  { let y = null; const cab = CAB.map((c) => (c === 'Tensão do barramento' || c === 'Status do dispositivo' ? 'outra ' + c : c)); try { y = SS.diaStrings(cab, dia('2026-09-29', MUD), 'b.csv')[0]; } catch (z) { /* a falha abaixo diz */ }
    ok(y && !('vb' in y.cv.gr.g) && y.cv.st === undefined && y.cv.gr.g.vab[j] === 8303, 'coluna de grandeza ausente nao derruba a rodada e so ela falta'); }
  const store = new Map(), le = async (n) => (store.has(n) ? JSON.parse(store.get(n)) : null), esc = async (n, o) => { store.set(n, JSON.stringify(o)); return 1; };
  const ident = { A1: { pos: 'M8/TS1/INV01' }, A2: { pos: 'M8/TS1/INV02' }, B2: { pos: 'M8/TS1/INV02' } }, vale = (l) => (l.sn === 'A1' ? l.inv === 'INV01' : l.inv === 'INV02' && (l.sn === 'A2') === (l.d < '2026-09-30'));
  const roda = async (its) => { const sr = {}, g5 = {}, pesos = {}; for (const [sn, d, mud, ate] of its) SS.acumula(sr, g5, sn, SS.diaStrings(CAB, dia(d, mud, ate), 'x.csv'), 7);
    const cl = console.log; console.log = () => {}; try { await SS.produtos({ strRodada: sr, g5Rodada: g5, ident, mEtcs: ['M8_TS1'], vale, leAnterior: le, escreve: esc, pesos, agora: 'x', dias5: 7, diasStr: 180 }); } finally { console.log = cl; } return pesos; };
  const N = (d) => 'hist/sg_gr_M8_TS1_' + d + '.json', S = (d) => (store.has(N(d)) ? JSON.parse(store.get(N(d))).serie : []);
  let P = await roda([['A1', '2026-09-29', MUD], ['A2', '2026-09-29'], ['A1', '2026-09-30'], ['A2', '2026-09-30'], ['B2', '2026-09-30', () => ({ 'Tensão da linha AB': 8000 })]]);
  ok(P[N('2026-09-29')] && P[N('2026-09-30')] && S('2026-09-29').length === 2 && S('2026-09-30').length === 2, 'um arquivo por dia, uma linha por inversor');
  ok((S('2026-09-30').find((l) => l.inv === 'INV02') || {}).sn === 'B2', 'na troca, so o inversor que ocupa a posicao');
  const l0 = S('2026-09-29').find((l) => l.inv === 'INV01') || { vab: [] }; ok(l0.vab[58] === null && l0.vab[72] === 8303 && l0.vida === 1001368, 'no arquivo a sentinela e nula');
  const c = JSON.parse(store.get('sg_curva_M8_TS1.json')).serie.find((l) => l.d === '2026-09-29' && l.inv === 'INV01');
  ok(e(Object.keys(c)) === e(['d', 'inv', 'sn', 'h0', 'p', 'pdc', 't', 'st', 'fa', 'lim', 'iso', 'nom']), 'a curva so ganha st e fa: ' + Object.keys(c).join());
  P = await roda([['A1', '2026-09-29', () => ({ 'Tensão da linha AB': 7000 }), 150]]);
  ok(S('2026-09-29').length === 2 && (S('2026-09-29').find((l) => l.inv === 'INV01') || { vab: [] }).vab[72] === 8303, 'o zip parcial reenviado nao rebaixa o dia');
  P = await roda([['A1', '2026-10-01']]); ok(P[N('2026-10-01')] && !P[N('2026-09-29')] && S('2026-10-01').length === 1 && S('2026-09-29').length === 2, 'o dia novo grava so o arquivo dele e os antigos ficam');
  store.set(N('2026-10-01'), JSON.stringify({ serie: [{ inv: 'INV02', sn: 'B2', h0: '06:00', vab: [1] }] })); await roda([['A1', '2026-10-01']]);
  ok(S('2026-10-01').map((l) => l.inv).join() === 'INV01,INV02', 'e o inversor que chega depois se junta aos do dia');
  return F;
}
(async () => {
  console.log('1 e 2 · a lib'); const F = await ensaio(LIB, false); console.log('3 · plantios');
  const src = fs.readFileSync(LIB, 'utf8'), tmp = path.join(__dirname, '_plantio_grandezas.js');
  const planta = async (nome, de, para, espera) => { if (src.split(de).length !== 2) { F.push('plantio ' + nome + ': trecho nao casou'); console.log('  FALHA plantio ' + nome + ': trecho nao casou'); return; }
    fs.writeFileSync(tmp, src.replace(de, () => para)); let r; try { r = await ensaio(tmp, true); } catch (x) { r = ['estourou: ' + x.message]; } const b = r.some((m) => espera.test(m)); if (!b) F.push('plantio ' + nome); console.log((b ? '  ok   ' : '  FALHA ') + 'plantio "' + nome + '" reprova em: ' + (r.find((m) => espera.test(m)) || r[0] || 'nada').slice(0, 90)); };
  try {
    await planta('escala da reativa', "['q', 'Potência reativa total', 100]", "['q', 'Potência reativa total', 10]", /^as grandezas as 12:00/);
    await planta('energia em 0,1 kWh', "'Geração de energia ao longo do dia', 10]", "'Geração de energia ao longo do dia', 1]", /^a energia do dia em kWh/);
    await planta('colunas trocadas', "['vab', 'Tensão da linha AB', 1]", "['vab', 'Tensão da linha BC', 1]", /^as grandezas as 12:00/);
    await planta('coluna exigida', '.filter((x) => x[1] >= 0);', '.map((x) => { if (x[1] < 0) throw new Error(x[0]); return x; });', /^coluna de grandeza ausente/);
    await planta('estado em toda leitura', 'if (!o.length || o[o.length - 1][1] !== x) o.push([i, x]);', 'o.push([i, x]);', /^o estado e a falha/);
    await planta('sem fundir com o dia gravado', "const tG = new Map(((antG && antG.serie) || [])", 'const tG = new Map(([])', /^e o inversor que chega depois/);
    await planta('sentinela publicada', '(x === NULO16 ? null : x)', 'x', /^no arquivo a sentinela/);
  } finally { try { fs.unlinkSync(tmp); } catch (x) { /* ja saiu */ } }
  if (F.length) { console.error('ensaio-sungrow-grandezas: ' + F.length + ' falha(s)\n  ' + F.join('\n  ')); process.exit(1); } console.log('ensaio-sungrow-grandezas: APROVADO');
})();
