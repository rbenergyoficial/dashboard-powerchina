'use strict';
/*
 * ensaio-trafo.js — julga o gen-trafo.js com a serie de 5 min do historiador (lote trafo-ied), sem rede: um export
 * `Trafo_*.csv` de 30 min e planilhas da IED forjados, o gerador de verdade e plantios.
 *
 * FORJA (40 dias, 01/12/2025 a 09/01/2026; d = indice do dia):
 *   export de 30 min, os 40 dias: correntes, tensoes, potencias, FP e as tres temperaturas dos dois trafos; tap 8; a
 *     reativa (VolAmpr) ANTES da aparente (VolAmp) no cabecalho; temperaturas do 04T2 ZERO nos dias 0-9 (sem planilha)
 *   planilhas de 5 min dos dias 10-39 (carimbo 1 ms antes da marca; tudo variando, ruido tambem de noite; os dois trafos
 *     com correntes diferentes):
 *     201 e 202  04T1 230 kV, dias 10-24 e 25-39 · temperatura do oleo CONGELADA (o mesmo valor os 30 dias) · enrolamento
 *                vivo com um trecho constante de 2 x 150 passos ATRAVESSANDO as duas planilhas (dia 24 11:30 a dia 25 12:25)
 *                · PICO de +30 A as 12:05 do dia 20 · tap fracionario variando (interpolado)
 *     210        04T1 34,5 kV (X1 e X2)
 *     203        04T2 230 kV · oleo do CDC constante 288 passos no dia 14 (fica) e 1.000 passos a partir do dia 30 e 400 a
 *                partir do dia 35 (saem, 1.400 contados) · enrolamento constante 289 passos a partir do dia 15 (sai) · oleo
 *                constante em DOIS trechos de 200 passos separados por um BURACO de carimbo no dia 18 as 16:40 (ficam)
 *                · uma linha de rodape em texto e uma em branco
 *   variantes: tensao do 04T2 x1,01 · planilha do 04T2 com prefixo do 04T1 · corrente do 04T2 +0,1 A (perto da folga) ·
 *     mistura de trafos · planilha sem tag de trafo · sem planilha nenhuma · copia da 203 com id maior e oleo +5 ·
 *     planilha curta e divergente do 04T2 (menos de 100 instantes comuns)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const XLSX = require('xlsx');

let falhas = 0;
const ok = (c, msg) => { console.log((c ? '  ok   ' : '  FALHA ') + msg); if (!c) falhas += 1; };
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-trafo-'));
process.on('exit', () => fs.rmSync(raiz, { recursive: true, force: true }));
const IN = path.join(raiz, 'in'), OUT = path.join(raiz, 'out');

const N = 40, D0 = Date.UTC(2025, 11, 1);
const dia = (d) => new Date(D0 + d * 864e5).toISOString().slice(0, 10);
const msDe = (d, min) => D0 + d * 864e5 + min * 60e3 + 3 * 3600e3;          // epoch do instante em BRT
const PASSO = 300000, r2 = (x) => Math.round(x * 100) / 100;
const iso = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
// as grandezas, por trafo, dia e minuto do dia: tudo varia (ruido tambem a noite), e o 04T2 difere do 04T1
const base = (d, min) => { const h = min / 60, ruido = 0.3 * Math.sin(min * 0.7 + d);
  return (h < 6 || h > 18 ? 5 : 5 + 440 * Math.sin(Math.PI * (h - 6) / 12) ** 2) + ruido; };
const PICO = { d: 20, min: 725, extra: 30 };
const I = (t, d, min) => (t === '04T1' ? base(d, min) + (d === PICO.d && min === PICO.min ? PICO.extra : 0) : 0.97 * base(d, min) + 1.3);
const V = (d, min) => 238 + 0.6 * Math.sin(min / 37 + d);
const FP = (min) => 0.95 + 0.04 * Math.sin(min / 53);
const S = (t, d, min) => Math.sqrt(3) * V(d, min) * I(t, d, min) / 1000;
const P = (t, d, min) => FP(min) * S(t, d, min);
const Q = (t, d, min) => -Math.sqrt(Math.max(0, S(t, d, min) ** 2 - P(t, d, min) ** 2));
const TEMP = { t_oleo: (i, min) => 40 + 0.05 * i + 0.2 * Math.sin(min / 29), t_oleo_cdc: (i, min) => 38 + 0.04 * i + 0.2 * Math.sin(min / 23),
  t_enrol: (i, min) => 45 + 0.06 * i + 0.2 * Math.sin(min / 31) };
// o export do 04T2 tem a temperatura deslocada de +3 (para a precedencia se ver) e ZERO nos dias sem planilha
const tempExp = (t, k, d, min) => (t === '04T2' && (d < 10 || d === 20) ? 0 : TEMP[k](I(t, d, min), min) + (t === '04T2' ? 3 : 0));

// ---- o export ----
function exporta() {
  const U = { '04T1': 'UCT1', '04T2': 'UCT2' }, R = { '04T1': 'URT1', '04T2': 'URT2' }, cols = [];
  for (const t of ['04T1', '04T2']) {
    const g = 'MRT_' + t + '_IEC_61850.';
    for (const f of ['A', 'B', 'C']) cols.push([t, 'i', g + U[t] + '.' + U[t] + '_MON_CMMXU1_A_phs' + f]);
    for (const f of ['AB', 'BC', 'CA']) cols.push([t, 'v', g + U[t] + '.' + U[t] + '_MON_VMMXU1_PPV_phs' + f]);
    cols.push([t, 'q', g + U[t] + '.' + U[t] + '_MON_CVMMXN1_VolAmpr'], [t, 's', g + U[t] + '.' + U[t] + '_MON_CVMMXN1_VolAmp'],
      [t, 'p', g + U[t] + '.' + U[t] + '_MON_CVMMXN1_Watt'], [t, 'fp', g + U[t] + '.' + U[t] + '_MON_CVMMXN1_PwrFact']);
    for (const [k, a] of [['t_oleo', 'AnIn30'], ['t_oleo_cdc', 'AnIn31'], ['t_enrol', 'AnIn32'], ['tap', 'AnIn16']]) cols.push([t, k, g + R[t] + '.' + R[t] + '_ANN_MVGGIO12_' + a + '_InstMag_f']);
  }
  const L = ['Tempo;' + cols.map((c) => c[2]).join(';')];
  for (let d = 0; d < N; d += 1) for (let min = 0; min < 1440; min += 30) {
    const ds = dia(d);
    const val = (t, k) => ({ i: I(t, d, min), v: V(d, min), q: Q(t, d, min), s: S(t, d, min), p: P(t, d, min), fp: -FP(min), tap: 8 }[k]
      ?? tempExp(t, k, d, min));
    L.push(ds.slice(8, 10) + '/' + ds.slice(5, 7) + '/' + ds.slice(0, 4) + ' ' + String(min / 60 | 0).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0')
      + ';' + cols.map(([t, k]) => val(t, k).toFixed(2)).join(';'));             // 2 casas, como o export real
  }
  fs.writeFileSync(path.join(IN, '100_Trafo_20260110_030000.csv'), '﻿' + L.join('\n') + '\n');
}
// ---- uma planilha ----
function planilha(nome, cab, dias, linhaDe, rodape) {
  const aoa = [['DataHora', ...cab]];
  for (const d of dias) for (let min = 0; min < 1440; min += 5) {
    const v = linhaDe(d, min);
    if (v === null) continue;                                               // o buraco de carimbo
    aoa.push([(msDe(d, min) - 3 * 3600e3) / 86400000 + 25569 - 1 / 86400000, ...v]);   // 1 ms ANTES da marca
  }
  if (rodape) aoa.push(['Total', ...cab.map(() => '')], []);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['grafico']]), 'Gráfico');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Interpolação');
  fs.writeFileSync(path.join(IN, nome), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}
const cab230 = (u, r) => [...['A', 'B', 'C'].map((f) => u + '_MON_CMMXU1_A_phs' + f + '_INT ()'), ...['AB', 'BC', 'CA'].map((f) => u + '_MON_VMMXU1_PPV_phs' + f + '_INT ()'),
  r + '_ANN_MVGGIO12_AnIn16_InstMag_f_INT (', r + '_ANN_MVGGIO12_AnIn30_InstMag_f_INT (', r + '_ANN_MVGGIO12_AnIn31_InstMag_f_INT (', r + '_ANN_MVGGIO12_AnIn32_InstMag_f_INT (',
  u + '_MON_CVMMXN1_VolAmpr_INT ()', u + '_MON_CVMMXN1_VolAmp_INT ()', u + '_MON_CVMMXN1_Watt_INT ()', u + '_MON_CVMMXN1_PwrFact_INT ()'];
const passo = (d, min) => (d - 10) * 288 + min / 5;                         // indice do passo de 5 min desde o dia 10
const ENROL1 = [passo(24, 690), passo(25, 745)];                            // 04T1: 150 + 150 passos, atravessa as duas planilhas
const CDC2 = [[passo(14, 0), passo(14, 1435)], [passo(30, 0), passo(30, 0) + 999], [passo(35, 0), passo(35, 0) + 399]];
const ENROL2 = [passo(15, 0), passo(15, 0) + 288];                          // 289 passos
const OLEO2 = [[passo(18, 0), passo(18, 0) + 199], [passo(18, 0) + 201, passo(18, 0) + 400]];   // o 200 que falta e o buraco
const BURACO = passo(18, 0) + 200;
const dentro = (x, [a, b]) => x >= a && x <= b;
function linha230(t, opc) {
  return (d, min) => {
    const x = passo(d, min);
    if (t === '04T2' && x === BURACO) return null;
    const i = (I(t, d, min) + (opc.mais || 0)) * (opc.vezes || 1), v = V(d, min) * (opc.tensao || 1), s = Math.sqrt(3) * v * i / 1000, p = FP(min) * s;
    const temp = (k) => {
      if (t === '04T1' && k === 't_oleo') return 53.5703125;                                      // congelado o tempo todo
      if (t === '04T1' && k === 't_enrol' && dentro(x, ENROL1)) return 61.25;
      if (t === '04T2' && k === 't_oleo_cdc' && CDC2.some((r) => dentro(x, r))) return 47.5;
      if (t === '04T2' && k === 't_enrol' && dentro(x, ENROL2)) return 52.75;
      if (t === '04T2' && k === 't_oleo' && OLEO2.some((r) => dentro(x, r))) return 61;
      if (t === '04T2' && k === 't_oleo' && d === 21 && min === 725) return 3;                       // implausivel FORA da grade
      return TEMP[k](I(t, d, min), min) + (opc.oleo && k === 't_oleo' ? opc.oleo : 0);
    };
    const vv = opc.vcurta ? (d === 20 && min < 300 ? v * 1.05 : null) : v;                    // tensao so em 60 instantes
    return [i, i, i, vv, vv, vv, 8 + (min % 60) / 240, temp('t_oleo'), temp('t_oleo_cdc'), temp('t_enrol'), -Math.sqrt(Math.max(0, s * s - p * p)), s, p, -FP(min)];
  };
}
const DIAS_A = Array.from({ length: 15 }, (_, k) => 10 + k), DIAS_B = Array.from({ length: 15 }, (_, k) => 25 + k), DIAS_P = [...DIAS_A, ...DIAS_B];

function monta(variante) {
  for (const d of [IN, OUT]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); }
  exporta();
  if (variante === 'sem') return;
  planilha('201_11.12 A 25.12.xlsx', cab230('UCT1', 'URT1'), DIAS_A, linha230('04T1', {}));
  planilha('202_26.12 A 09.01.xlsx', cab230('UCT1', 'URT1'), DIAS_B, linha230('04T1', {}));
  planilha('210_11.12 A 09.01.xlsx', [...['A', 'B', 'C'].map((f) => 'UCT1_MON_CMMXU2_A_phs' + f + '_INT ()'), ...['A', 'B', 'C'].map((f) => 'UCT1_MON_CMMXU3_A_phs' + f + '_INT ()')],
    DIAS_P, (d, min) => { const i = I('04T1', d, min); return [3.4 * i, 3.4 * i, 3.4 * i, 1.7 * i, 1.7 * i, 1.7 * i]; });
  const opc2 = variante === 'tensao' ? { tensao: 1.01 } : variante === 'perto' ? { mais: 0.06 } : variante === 'arredonda' ? { mais: 0.004 }
    : variante === 'vcurta' ? { vcurta: true } : {};
  const pre2 = variante === 'trocado' ? ['UCT1', 'URT1'] : ['UCT2', 'URT2'];
  if (variante === 'curta') {
    // so 60 instantes do dia 20, com a corrente divergente: menos de 100 instantes comuns, a planilha nao entra
    planilha('203_21.12 A 21.12.xlsx', cab230('UCT2', 'URT2'), [20], (d, min) => (min < 300 ? linha230('04T2', { mais: 50 })(d, min) : null));
  } else planilha('203_11.12 A 09.01.xlsx', cab230(...pre2), DIAS_P, linha230('04T2', opc2), true);
  if (variante === 'copias') planilha('1000_11.12 A 09.01.xlsx', cab230('UCT2', 'URT2'), DIAS_P, linha230('04T2', { oleo: 5 }));
  if (variante === 'alheia') planilha('204_11.12 A 09.01.xlsx', ['M1_TS1_INV01_P'], [20], (d, min) => [100 + min]);
  if (variante === 'mistura') planilha('205_11.12 A 09.01.xlsx', ['UCT1_MON_CMMXU1_A_phsA_INT ()', 'UCT2_MON_CMMXU1_A_phsA_INT ()'], [20], (d, min) => [5 + min, 7 + min]);
}
// ---- o banco do supervisorio (lote trafo-db, 22/10/2026): zips MRT forjados, no formato da extracao ----
// dias 36-38 pela extracao aceita (corrente +0,7 A e temperatura +0,5 °C sobre a forja, para a precedencia se ver; o 04T1 com
// tap 7, o 04T2 SEM a coluna do tap); dia 39 pela extracao antiga (sem a marca da reta), que nao entra
const DBD = path.join(raiz, 'db');
const DIAS_DB = [36, 37, 38];
const Ib = (t, d, min) => I(t, d, min) + 0.7;
const TEMPb = (k, t, d, min) => TEMP[k](Ib(t, d, min), min) + 0.5;
const CRC32 = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = CRC32[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipa(arquivos) {
  const loc = [], cen = []; let off = 0;
  for (const [nome, txt] of Object.entries(arquivos)) {
    const dados = Buffer.from(txt, 'utf8'), comp = zlib.deflateRawSync(dados), n = Buffer.from(nome, 'utf8');
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc(dados), 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(dados.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc(dados), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, n, comp); cen.push(c, n); off += 30 + n.length + comp.length;
  }
  const C = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cen.length / 2, 8); e.writeUInt16LE(cen.length / 2, 10);
  e.writeUInt32LE(C.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, C, e]);
}
function tabelaDb(t, d, opc) {
  const u = t === '04T1' ? 'UCT1' : 'UCT2', r = t === '04T1' ? 'URT1' : 'URT2', g = 'IEC_61850.' + u + '.' + u + '_MON_', a = 'IEC_61850.' + r + '.' + r + '_ANN_MVGGIO12_';
  const cols = [...['A', 'B', 'C'].map((f) => [g + 'CMMXU1_A_phs' + f, 'i']), ...['AB', 'BC', 'CA'].map((f) => [g + 'VMMXU1_PPV_phs' + f, 'v']),
    [g + 'CVMMXN1_VolAmp', 's'], [g + 'CVMMXN1_Watt', 'p'], [g + 'CVMMXN1_VolAmpr', 'q'], [g + 'CVMMXN1_PwrFact', 'fp'],
    [a + 'AnIn30_InstMag_f', 't_oleo'], [a + 'AnIn31_InstMag_f', 't_oleo_cdc'], [a + 'AnIn32_InstMag_f', 't_enrol'], [g + 'CVMMXN2_Watt', 'p2']];
  if (t === '04T1') cols.push([a + 'AnIn16_InstMag_f', 'tap']);
  const L = ['inicio_5min;' + cols.map((c) => c[0]).join(';')];
  for (let min = 0; min < 1440; min += 5) {
    const i = Ib(t, d, min), v = V(d, min) * (opc.vezes || 1), s = Math.sqrt(3) * V(d, min) * i / 1000, p = FP(min) * s;
    const val = { i, v, s, p, q: -Math.sqrt(Math.max(0, s * s - p * p)), fp: -FP(min), p2: p / 2, tap: 7 };
    const ds = opc.outroDia && min === 1435 ? dia(d + 1) : dia(d);
    L.push(ds + ' ' + String(min / 60 | 0).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0') + ';'
      + cols.map(([, k]) => (val[k] != null ? val[k] : TEMPb(k, t, d, min))).join(';'));
  }
  return '﻿' + L.join('\r\n') + '\r\n';
}
function bancoForja(variante) {
  fs.rmSync(DBD, { recursive: true, force: true });
  for (const d of [...DIAS_DB, 39]) {
    const m = path.join(DBD, dia(d).slice(0, 7)); fs.mkdirSync(m, { recursive: true });
    const opc = { vezes: variante === 'banco_escala' ? 1000 : 1, outroDia: variante === 'banco_dia' && d === 37 };
    fs.writeFileSync(path.join(m, 'MRT_' + dia(d) + '.zip'), zipa({ 'MRT_04T1.csv': tabelaDb('04T1', d, opc), 'MRT_04T2.csv': tabelaDb('04T2', d, opc),
      'metodo.txt': d === 39 ? 'media_segurada_v1\n' : 'media_da_reta_entre_registros_v3\n' }));
  }
}
// SEM_DB=1 por padrao: sem a pasta do banco, o gerador iria ao cofre de verdade quando houver credencial no ambiente (o CI tem)
const roda = (gen, extra) => { try { return { ok: true, log: execFileSync('node', [gen], { env: Object.assign({}, process.env, { LOCAL_DIR: IN, LOCAL_OUT_DIR: OUT, SEM_DB: '1' }, extra || {}), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { ok: false, log: String(e.stdout || '') + String(e.stderr || '') }; } };
const COM_DB = { LOCAL_DB_DIR: DBD, SEM_DB: '' };
/* lote fonte-trafo-way2 (19/10/2026): o gen-trafo grava a COPIA DO SUPERVISORIO com nome proprio (`trafo_scada_<passo>.json`); os
   nomes `trafo_<passo>.json` sao do gen-trafo-way2 (lado de 230 kV pelo medidor). O ensaio le a copia pelo nome velho do passo */
const le = (n) => { const f = path.join(OUT, n.replace(/^trafo_/, 'trafo_scada_')); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')) : { serie: [] }; };
const arr = (x) => Number(x.toFixed(2));                                     // o valor como o export o publica
const ultimaLinha = (log) => log.split('\n').filter(Boolean).slice(-1)[0] || '';

function cenario(gen, quais) {
  const R = {}, faz = (v) => !quais || quais.includes(v);
  try {
    monta('normal');
    const r = roda(gen); R.roda = r.ok; if (!r.ok) R.erro = ultimaLinha(r.log);
    // a copia nunca grava por cima do que as telas leem: so `trafo_scada_*`, os quatro, e com a marca da copia
    const gravados = fs.existsSync(OUT) ? fs.readdirSync(OUT).sort() : [];
    R.okCopia = gravados.join(' ') === 'trafo_scada_30min.json trafo_scada_5min.json trafo_scada_60min.json trafo_scada_diario.json'
      && gravados.every((n) => !!JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(OUT, n))).toString('utf8')).copia_do_supervisorio);
    R.txtCopia = gravados.join(' ');
    const C5 = le('trafo_5min.json'), C30 = le('trafo_30min.json'), C60 = le('trafo_60min.json'), CD = le('trafo_diario.json');
    const em = (C, d, min) => C.serie.find((x) => x.ms === msDe(d, min)) || {};
    const p5 = em(C5, PICO.d, PICO.min), m30 = em(C30, PICO.d, 720);
    const ult = msDe(N - 1, 1435), corte = ult - 29 * 86400e3;
    R.okFusao5 = C5.serie.length === 29 * 288 + 1 && (C5.serie[0] || {}).ms === corte && C5.serie.every((x) => x.ms % PASSO === 0 && x.ms >= corte)
      && C5.janela_dias === 30 && p5['04T1_i1a'] === r2(I('04T1', PICO.d, PICO.min)) && p5['04T1_i2a'] === r2(3.4 * I('04T1', PICO.d, PICO.min))
      && p5['04T2_i1a'] === r2(I('04T2', PICO.d, PICO.min));
    const s1205 = S('04T1', PICO.d, PICO.min);
    R.ok5Campos = p5['04T1_fp'] === r2(FP(PICO.min)) && p5['04T1_carga_pct'] === r2(r2(s1205) / 230 * 100) && p5['04T1_s'] === r2(s1205);
    R.okCongelado = p5['04T1_t_oleo'] === undefined && m30['04T1_t_oleo'] === arr(TEMP.t_oleo(I('04T1', PICO.d, 720), 720))
      && (C5.congelados_5min || {})['04T1|t_oleo'] === 30 * 288;
    const v5 = (t, k, d, min) => em(C5, d, min)[t + '_' + k];
    R.okFronteira = v5('04T2', 't_oleo_cdc', 14, 725) === 47.5 && v5('04T2', 't_enrol', 15, 725) === undefined && v5('04T2', 't_oleo_cdc', 31, 725) === undefined
      && (C5.congelados_5min || {})['04T2|t_oleo_cdc'] === 1400 && (C5.congelados_5min || {})['04T2|t_enrol'] === 289
      && v5('04T2', 't_oleo', 18, 605) === 61 && v5('04T1', 't_enrol', 24, 1085) === undefined && v5('04T1', 't_enrol', 23, 1085) === r2(TEMP.t_enrol(I('04T1', 23, 1085), 1085));
    const IMP = C30.temperaturas_implausiveis || {};
    R.okPrecedencia = m30['04T2_t_oleo'] === r2(TEMP.t_oleo(I('04T2', PICO.d, 720), 720)) && p5['04T2_t_oleo'] === r2(TEMP.t_oleo(I('04T2', PICO.d, PICO.min), PICO.min))
      && IMP['04T2|t_oleo'] === 481 && IMP['04T2|t_oleo_cdc'] === 480 && IMP['04T2|t_enrol'] === 480 && Object.keys(IMP).length === 3;
    R.okTap = p5['04T1_tap'] === undefined && m30['04T1_tap'] === 8;
    R.ok30 = C30.serie.length === N * 48 && C30.serie.every((x) => x.ms % 1800000 === 0) && m30['04T1_i1a'] === r2(I('04T1', PICO.d, 720));
    const m60 = em(C60, PICO.d, 720);
    R.ok60 = C60.serie.length === N * 24 && m60['04T1_i1a'] === r2((I('04T1', PICO.d, 720) + I('04T1', PICO.d, 750)) / 2);
    const dd = CD.serie.find((x) => x.dia === dia(PICO.d)) || {};
    R.okDiario = dd.n === 288 && dd['04T1_s_max'] === r2(s1205);
    const e5 = em(C30, 5, 720);
    R.okVolAmp = e5['04T1_s'] === arr(S('04T1', 5, 720)) && e5['04T1_q'] === arr(Q('04T1', 5, 720)) && m30['04T1_s'] === r2(S('04T1', PICO.d, 720));
    R.okRecusa = /203_11\.12 A 09\.01\.xlsx: 04T2 · 230 kV · \d+ instante\(s\).* · 1 linha\(s\) sem carimbo/.test(r.log) && C5.serie.every((x) => Number.isFinite(x.ms));
    const H = C5.historiador_5min || {};
    R.okHistoriador = ['04T1', '04T2'].every((t) => !!H[t] && H[t].de === iso(msDe(10, 0)) && H[t].ate === iso(msDe(39, 1435)));
    R.txt = '5 min ' + C5.serie.length + ' (esperado ' + (29 * 288 + 1) + ') · 12:05 i1a ' + p5['04T1_i1a'] + ' fp ' + p5['04T1_fp'] + ' carga ' + p5['04T1_carga_pct']
      + ' · congelados ' + JSON.stringify(C5.congelados_5min || {}).slice(0, 160) + ' · implausiveis ' + JSON.stringify(IMP);
    const falha = (v, re) => { monta(v); const x = roda(gen); return x.ok === false && re.test(x.log); };
    const DIFERE = /a planilha do historiador difere do export/;
    if (faz('tensao')) R.okTensao = falha('tensao', /04T2 v1ab: a planilha do historiador difere do export/);
    if (faz('trocado')) R.okTrocado = falha('trocado', DIFERE);
    if (faz('perto')) R.okPerto = falha('perto', DIFERE);
    if (faz('arredonda')) { monta('arredonda'); const x = roda(gen); R.okArredonda = x.ok && /guarda 04T2 i1a: planilha x export/.test(x.log); }
    if (faz('vcurta')) { monta('vcurta'); const x = roda(gen); const S5 = le('trafo_5min.json');
      R.okVCurta = x.ok && /04T2 v1ab: so \d+ instante\(s\) comuns com o export — a planilha deste trafo NAO entra/.test(x.log)
        && /guarda 04T2 i1a: planilha x export em \d+ instantes comuns/.test(x.log) && em(S5, PICO.d, PICO.min)['04T2_i1a'] === undefined; }
    if (faz('mistura')) R.okMistura = falha('mistura', /prefixo de tag nao reconhecido ou de mais de um trafo/);
    if (faz('alheia')) { monta('alheia'); const x = roda(gen); R.okIgnora = x.ok && /204_11\.12 A 09\.01\.xlsx: nao e planilha do historiador/.test(x.log); }
    if (faz('sem')) { monta('sem'); const x = roda(gen); const S5 = le('trafo_5min.json');
      R.okSem = x.ok && S5.serie.length > 0 && S5.serie.every((l) => l.ms % 1800000 === 0) && !!S5.historiador_5min && S5.historiador_5min['04T1'] === null && S5.historiador_5min['04T2'] === null; }
    if (faz('copias')) { monta('copias'); const x = roda(gen); const S5 = le('trafo_5min.json');
      R.okCopias = x.ok && em(S5, PICO.d, PICO.min)['04T2_t_oleo'] === r2(TEMP.t_oleo(I('04T2', PICO.d, PICO.min), PICO.min) + 5); }
    if (faz('curta')) { monta('curta'); const x = roda(gen); const S5 = le('trafo_5min.json'), S30 = le('trafo_30min.json');
      R.txtCurta = (x.log.match(/.*04T2.*/g) || []).slice(0, 6).join(' | ') + ' · 5min ' + em(S5, 20, 5)['04T2_i1a'] + ' · 30min ' + em(S30, 20, 0)['04T2_i1a'] + ' esperado ' + arr(I('04T2', 20, 0));
      R.okCurta = x.ok && /04T2 i1a: so \d+ instante\(s\) comuns com o export — a planilha deste trafo NAO entra/.test(x.log)
        && em(S5, 20, 5)['04T2_i1a'] === undefined && em(S30, 20, 0)['04T2_i1a'] === arr(I('04T2', 20, 0)); }
    // ---- o banco do supervisorio (lote trafo-db) ----
    if (faz('banco')) {
      monta('normal'); bancoForja('banco'); const x = roda(gen, COM_DB);
      const B5 = le('trafo_5min.json'), B30 = le('trafo_30min.json'), B60 = le('trafo_60min.json');
      const b5 = (t, k, d, min) => em(B5, d, min)[t + '_' + k];
      const mediaIb = (t, d, ini, n) => r2(Array.from({ length: n }, (_, k) => Ib(t, d, ini + 5 * k)).reduce((s, v) => s + v, 0) / n);
      R.txtBanco = (x.ok ? '' : 'ERRO ' + ultimaLinha(x.log) + ' · ') + '5min 37 12:05 i1a ' + b5('04T1', 'i1a', 37, 725) + ' (banco ' + r2(Ib('04T1', 37, 725)) + ')'
        + ' · 30min 37 12:00 ' + em(B30, 37, 720)['04T1_i1a'] + ' (media ' + mediaIb('04T1', 37, 720, 6) + ')';
      R.okBanco5 = x.ok && b5('04T1', 'i1a', 37, 725) === r2(Ib('04T1', 37, 725)) && b5('04T2', 't_oleo', 37, 725) === r2(TEMPb('t_oleo', '04T2', 37, 725))
        && b5('04T1', 'i1a', 35, 725) === r2(I('04T1', 35, 725));
      R.okBanco30 = x.ok && em(B30, 37, 720)['04T1_i1a'] === mediaIb('04T1', 37, 720, 6) && em(B30, 35, 720)['04T1_i1a'] === arr(I('04T1', 35, 720));
      R.okBanco60 = x.ok && em(B60, 37, 720)['04T1_i1a'] === mediaIb('04T1', 37, 720, 12);
      R.okBancoTap = x.ok && em(B30, 37, 720)['04T1_tap'] === 7 && em(B30, 37, 720)['04T2_tap'] === 8 && b5('04T2', 'tap', 37, 725) === undefined;
      const BM = B5.banco_5min || {};
      R.okBancoMeta = x.ok && ['04T1', '04T2'].every((t) => BM[t] && BM[t].de === iso(msDe(36, 0)) && BM[t].ate === iso(msDe(38, 1435)))
        && /nos dias do banco do supervisório/.test(B30.passo || '');
      R.okBancoVelho = x.ok && /banco: 1 dia\(s\) ainda pela extracao antiga/.test(x.log) && b5('04T1', 'i1a', 39, 725) === r2(I('04T1', 39, 725));
      R.okBancoGuarda = x.ok && /guarda banco 04T1 v1ab: banco x anterior em \d+ instantes comuns/.test(x.log);
    }
    if (faz('banco_escala')) { monta('normal'); bancoForja('banco_escala'); const x = roda(gen, COM_DB); R.okBancoEscala = x.ok === false && /04T\d v1ab: o banco difere do que havia/.test(x.log); }
    if (faz('banco_dia')) { monta('normal'); bancoForja('banco_dia'); const x = roda(gen, COM_DB); R.okBancoDia = x.ok === false && /MRT_04T1\.csv: linha de \d{4}-\d{2}-\d{2} no zip de/.test(x.log); }
  } catch (e) { R.erro = String(e.message).split('\n')[0]; }
  return R;
}

console.log('gen-trafo com a planilha de 5 min do historiador');
const GEN = path.join(__dirname, 'gen-trafo.js');
const R = cenario(GEN);
if (R.erro) ok(false, 'o gerador estourou: ' + R.erro);
ok(R.roda, 'a rodada normal termina sem erro');
ok(R.okCopia, 'grava so a copia do supervisorio (trafo_scada_5min/30min/60min/diario, com a marca), nunca trafo_<passo>.json: ' + R.txtCopia);
ok(R.okFusao5, 'serie de 5 min: os 30 dias do corte, todos na grade (carimbo 1 ms antes arredondado), o pico de 5 min, os dois trafos e os lados de 34,5 kV: ' + R.txt);
ok(R.ok5Campos, 'no 5 min o FP vai em modulo e a carga e % de 230 MVA');
ok(R.okCongelado, 'temperatura congelada na planilha sai como sem dado (o export de 30 min fica), e e contada');
ok(R.okFronteira, 'congelado: 288 passos ficam, 289 saem, 1.000 saem; buraco de carimbo parte o trecho; trecho entre duas planilhas sai; contagem soma os trechos');
ok(R.okPrecedencia, 'a planilha viva vence o export; os zeros do export so ficam (e so sao contados) onde nao ha planilha, 480 por canal; o implausivel da planilha fora da grade conta (481 no oleo)');
ok(R.okTap, 'o tap interpolado da planilha nao entra; o do export fica');
ok(R.ok30, 'o 30 min continua sendo a amostra no instante da grade, sem o pico de 5 min');
ok(R.ok60, 'o 60 min e a media das amostras de :00 e :30, sem os instantes de 5 min');
ok(R.okDiario, 'o pico do dia sai dos 5 min (288 instantes)');
ok(R.okVolAmp, 'potencia aparente e a VolAmp, nunca a VolAmpr que vem antes, na planilha e no export (dia sem planilha)');
ok(R.okRecusa, 'linha de rodape sem carimbo numerico e recusada e contada');
ok(R.okHistoriador, 'o meta diz de quando a quando o historiador cobre cada trafo');
ok(R.okTensao, 'tensao da planilha fora de escala estoura na guarda da tensao');
ok(R.okTrocado, 'planilha do 04T2 com o prefixo do 04T1 estoura na guarda de concordancia');
ok(R.okPerto, 'corrente 0,06 A acima do export (logo acima da folga de 0,05) estoura');
ok(R.okArredonda, 'diferenca dentro do arredondamento das 2 casas do export (0,004) entra');
ok(R.okVCurta, 'corrente conferida mas tensao com menos de 100 instantes comuns: a planilha nao entra');
ok(R.okMistura, 'planilha com tags dos dois trafos estoura com a mensagem da mistura');
ok(R.okIgnora, 'planilha com o nome do periodo mas sem tag de trafo e ignorada com aviso');
ok(R.okSem, 'sem planilha nenhuma: o 5 min sai so com a grade de 30 min e o meta diz que nao ha historiador');
ok(R.okCopias, 'duas copias da mesma planilha: vence a de id maior (a mais nova), nao a ordem alfabetica');
ok(R.okCurta, 'planilha com menos de 100 instantes comuns com o export nao entra, e o log diz' + (R.okCurta ? '' : ': ' + R.txtCurta));
ok(R.okBanco5, 'banco: vence o export e a planilha no 5 min (corrente e temperatura); dia sem banco fica com a planilha' + (R.okBanco5 ? '' : ': ' + R.txtBanco));
ok(R.okBanco30, 'banco: o 30 min e a MEDIA dos seis de 5 min do balde; dia sem banco segue a amostra da grade' + (R.okBanco30 ? '' : ': ' + R.txtBanco));
ok(R.okBanco60, 'banco: o 60 min e a media dos doze de 5 min');
ok(R.okBancoTap, 'banco: o tap do 04T1 vem do banco (7); o 04T2 sem a coluna fica com o do export (8), e o 5 min nao inventa');
ok(R.okBancoMeta, 'banco: o meta diz de quando a quando o banco cobre cada trafo, e o passo explica a media');
ok(R.okBancoVelho, 'banco: o zip da extracao antiga (sem a marca da reta) nao entra, e o log diz');
ok(R.okBancoGuarda, 'banco: a guarda de escala confere contra o que havia nos instantes comuns');
ok(R.okBancoEscala, 'banco com a tensao em outra escala (x1000) derruba o job na guarda');
ok(R.okBancoDia, 'banco com linha de outro dia derruba o job');

console.log('\nplantios (cada um roda o normal e as variantes que importam; o plantado tem de rodar e reprovar so na regra)');
const LIB = path.join(__dirname, 'lib-trafo-ied.js');
const srcG = fs.readFileSync(GEN, 'utf8'), srcL = fs.readFileSync(LIB, 'utf8');
function aplica(trocas) {
  let G = srcG, L = srcL;
  for (const [a, de, para] of trocas) {
    const src = a === 'lib' ? L : G;
    if (src.split(de).length !== 2) return null;
    if (a === 'lib') L = L.split(de).join(para); else G = G.split(de).join(para);
  }
  const g = path.join(__dirname, '_plantio_gen_trafo.js'), l = path.join(__dirname, '_plantio_lib_trafo.js');
  fs.writeFileSync(l, L); fs.writeFileSync(g, G.split("require('./lib-trafo-ied.js')").join("require('./_plantio_lib_trafo.js')"));
  return { g, l };
}
function planta(nome, trocas, chave, quais) {
  const f = aplica(trocas);
  if (!f) { ok(false, 'plantio ' + nome + ': trecho nao casou'); return; }
  let r2_; try { r2_ = cenario(f.g, quais || ['normal']); } finally { fs.unlinkSync(f.g); fs.unlinkSync(f.l); }
  const rodou = r2_.roda && !r2_.erro;
  ok(rodou && r2_[chave] === false, 'plantio "' + nome + '" reprova em ' + chave + (rodou ? '' : ' (o plantado nem rodou: ' + (r2_.erro || '?') + ')'));
}
function plantaErro(nome, trocas, re) {
  const f = aplica(trocas);
  if (!f) { ok(false, 'plantio ' + nome + ': trecho nao casou'); return; }
  let r2_; try { r2_ = cenario(f.g, ['normal']); } finally { fs.unlinkSync(f.g); fs.unlinkSync(f.l); }
  ok(r2_.roda === false && re.test(r2_.erro || ''), 'plantio "' + nome + '" derruba o job na guarda: ' + String(r2_.erro || '').slice(0, 100));
}
planta('congelado nunca sai', [['lib', 'if (fim - ini > CONGELADO_PASSOS) {', 'if (false) {']], 'okCongelado');
planta('24 h exatas tratadas como congelado', [['lib', 'if (fim - ini > CONGELADO_PASSOS) {', 'if (fim - ini >= CONGELADO_PASSOS) {']], 'okFronteira');
planta('limiar de congelado em 1.000 passos', [['lib', 'const CONGELADO_PASSOS = 288;', 'const CONGELADO_PASSOS = 1000;']], 'okFronteira');
planta('buraco de carimbo nao parte o trecho', [['lib', ' && ms[j] - ms[j - 1] === PASSO', '']], 'okFronteira');
planta('contagem so do primeiro trecho', [['lib', 'tirados[k] = (tirados[k] || 0) + (fim - ini);', 'tirados[k] = tirados[k] || (fim - ini);']], 'okFronteira');
planta('congelado por planilha, antes da fusao', [
  ['gen', '    for (const l of r.linhas) { const o = ied[r.trafo].get(l.ms) || ied[r.trafo].set(l.ms, {}).get(l.ms); Object.assign(o, l.v); }',
    "    { const m1 = new Map(r.linhas.map((l) => [l.ms, Object.assign({}, l.v)])); const t1 = IED.tiraCongelados(m1, Object.keys(IED.GRANDEZAS_IED)); for (const [k, n] of Object.entries(t1)) congeladosPre[r.trafo + '|' + k] = (congeladosPre[r.trafo + '|' + k] || 0) + n; for (const [ms, v] of m1) { const o = ied[r.trafo].get(ms) || ied[r.trafo].set(ms, {}).get(ms); Object.assign(o, v); } }"],
  ['gen', "  const ied = { '04T1': new Map(), '04T2': new Map() };", "  const ied = { '04T1': new Map(), '04T2': new Map() }; const congeladosPre = {};"],
  ['gen', "    const tir = IED.tiraCongelados(ied[t], Object.keys(IED.GRANDEZAS_IED));\n    for (const [k, n] of Object.entries(tir)) congelados[t + '|' + k] = n;",
    "    for (const [k, n] of Object.entries(congeladosPre)) if (k.startsWith(t)) congelados[k] = n;"]], 'okFronteira');
planta('o export vence a planilha', [['gen', 'reg[t] = Object.assign(reg[t] || {}, o); fundidos += 1;', 'reg[t] = Object.assign({}, o, reg[t] || {}); fundidos += 1;']], 'okPrecedencia');
plantaErro('carimbo truncado', [['lib', 'Math.round(((x - 25569) * 86400000 + 3 * 3600e3) / PASSO) * PASSO', 'Math.floor(((x - 25569) * 86400000 + 3 * 3600e3) / PASSO) * PASSO']], /a planilha do historiador difere do export/);
planta('VolAmp sem fronteira (planilha e export)', [['lib', "const casa = (tag, pedaco) => new RegExp(pedaco + '(?![A-Za-z0-9])').test(tag);", 'const casa = (tag, pedaco) => tag.includes(pedaco);']], 'okVolAmp');
planta('VolAmp sem fronteira so no export', [['gen', '        if (IED.casa(c, pedaco)) {', '        if (c.includes(pedaco)) {']], 'okVolAmp');
planta('30 min com os instantes de 5 min', [['gen', 'const serie30 = serie.filter((r) => r.ms % 1800000 === 0 || r.db);', 'const serie30 = serie;']], 'ok30');
planta('60 min com os instantes de 5 min', [['gen', '    for (const r of serie30) {', '    for (const r of (min === 60 ? serie : serie30)) {']], 'ok60');
planta('diario so com a grade de 30 min', [['gen', '  for (const r of serie) {\n    const d = diaDe(r.ms);', '  for (const r of serie30) {\n    const d = diaDe(r.ms);']], 'okDiario');
planta('guarda so da corrente', [['gen', "for (const k of ['i1a', 'v1ab', 'p'])", "for (const k of ['i1a'])"]], 'okTensao', ['normal', 'tensao']);
planta('folga da guarda 20x maior', [['gen', 'const TOL_CONCORDA = 0.05;', 'const TOL_CONCORDA = 1;']], 'okPerto', ['normal', 'perto']);
planta('folga da guarda 1,8x maior', [['gen', 'const TOL_CONCORDA = 0.05;', 'const TOL_CONCORDA = 0.09;']], 'okPerto', ['normal', 'perto']);
// folga abaixo do arredondamento das 2 casas do export: ate a forja normal (|dif| ~0,002) derruba o job — o vermelho em producao
plantaErro('folga abaixo do arredondamento do export', [['gen', 'const TOL_CONCORDA = 0.05;', 'const TOL_CONCORDA = 0.001;']], /a planilha do historiador difere do export/);
planta('so a corrente curta barra a planilha', [['gen', 'semConferir = true; continue; }', "if (k === 'i1a') semConferir = true; continue; }"]], 'okVCurta', ['normal', 'vcurta']);
planta('implausivel contado no export cru, antes da fusao', [
  ['gen', '          if (v != null) o[chave] = v;', "          if (v != null && TEMPS.includes(chave) && v < IMPLAUSIVEL) ruins[t + '|' + chave] = (ruins[t + '|' + chave] || 0) + 1;\n          if (v != null) o[chave] = v;"],
  ['gen', '  for (const r of serie) for (const t of TRAFOS) for (const k of TEMPS) {', '  for (const r of []) for (const t of TRAFOS) for (const k of TEMPS) {']], 'okPrecedencia');
planta('implausivel contado so na grade de 30 min', [['gen', '  for (const r of serie) for (const t of TRAFOS) for (const k of TEMPS) {',
  '  for (const r of serie.filter((x) => x.ms % 1800000 === 0)) for (const t of TRAFOS) for (const k of TEMPS) {']], 'okPrecedencia');
planta('mistura de trafos aceita', [['lib', '  if (trafos.size !== 1) {', '  if (false) {']], 'okMistura', ['normal', 'mistura']);
planta('tap interpolado entra', [['lib', "  t_oleo: 'AnIn30_InstMag_f',", "  tap: 'AnIn16_InstMag_f', t_oleo: 'AnIn30_InstMag_f',"]], 'okTap');
planta('FP sem modulo no 5 min', [['gen', "          o[t + '_' + chave] = r2(chave === 'fp' ? Math.abs(v) : v);", "          o[t + '_' + chave] = r2(v);"]], 'ok5Campos');
planta('carga fora do 5 min', [['gen', "        if (o[t + '_s'] != null) o[t + '_carga_pct'] = r2((o[t + '_s'] / NOMINAL) * 100);\n      }\n      return o;\n    });\n    const bytes = await grava('trafo_5min.json'",
  "      }\n      return o;\n    });\n    const bytes = await grava('trafo_5min.json'"]], 'ok5Campos');
planta('5 min sem o corte de 30 dias', [['gen', 'const linhas = serie.filter((r) => r.ms >= corte).map((r) => {', 'const linhas = serie.filter(() => true).map((r) => {']], 'okFusao5');
// carimbo em texto aceito vira instante sem data: o job cai (Invalid time value) em vez de publicar
plantaErro('carimbo em texto aceito', [['lib', "if (!r || typeof r[0] !== 'number' || !isFinite(r[0]))", 'if (!r || r[0] == null)']], /Invalid time value|NaN/);
planta('copias em ordem alfabetica', [['gen', 'arqs.ied.sort((x, y) => idDe(x.nome) - idDe(y.nome) || (x.nome < y.nome ? -1 : 1));', 'arqs.ied.sort((x, y) => (x.nome < y.nome ? -1 : 1));']], 'okCopias', ['normal', 'copias']);
planta('copia grava no nome das telas', [['gen', "const nomeDaCopia = (nome) => nome.replace(/^trafo_/, 'trafo_scada_');", 'const nomeDaCopia = (nome) => nome;']], 'okCopia');
planta('planilha curta entra sem conferir', [['gen', '    if (semConferir) { ied[t] = new Map(); continue; }', '    if (false) { ied[t] = new Map(); continue; }']], 'okCurta', ['normal', 'curta']);
// lote trafo-db (22/10/2026): cada regra do banco com o seu plantio
planta('o banco nao entra', [['gen', '    if (!r.aceito) { bancoVelho.push(z.dia); continue; }', '    { bancoVelho.push(z.dia); continue; }']], 'okBanco5', ['normal', 'banco']);
planta('30 min so na grade (amostra) no dia do banco', [['gen', 'const serie30 = serie.filter((r) => r.ms % 1800000 === 0 || r.db);', 'const serie30 = serie.filter((r) => r.ms % 1800000 === 0);']], 'okBanco30', ['normal', 'banco']);
planta('extracao antiga entra', [['gen', 'const out = { aceito: DB.METODOS_ACEITOS.includes(metodo), metodo, linhas: {} };', 'const out = { aceito: true, metodo, linhas: {} };']], 'okBancoVelho', ['normal', 'banco']);
planta('guarda de escala do banco calada', [['gen', '      if (!(m < tol)) throw new Error(\'trafo \' + t + \' \' + k + \': o banco difere', '      if (false) throw new Error(\'trafo \' + t + \' \' + k + \': o banco difere']], 'okBancoEscala', ['normal', 'banco_escala']);
planta('linha de outro dia aceita no banco', [['gen', '      if (diaDe(ms) !== dia) throw new Error(', '      if (false) throw new Error(']], 'okBancoDia', ['normal', 'banco_dia']);

// lote trafo-pilha (01/12/2026): Math.max(...serie) estourou a pilha com ~123 mil instantes (Node 20 do job) e o trafo parou em 20/11.
// Regra: antes do bloco diario (baldes de um dia, <= 288 valores) nenhum maximo/minimo por espalhamento; o laco aguenta 500 mil.
const semEspalhar = (src) => !/Math\.(max|min)\(\.\.\./.test(src.split('const diario = ')[0]);
ok(semEspalhar(srcG), 'serie inteira sem Math.max/min(...) (pilha)');
ok(!semEspalhar(srcG.split('const mx = maxA(ss);').join('const mx = Math.max(...ss);')), 'plantio: Math.max(...ss) de volta reprova');
{ const grande = Array.from({ length: 500000 }, (_, i) => (i * 7919) % 100003);
  const m = /const maxA = [^\n]+\nconst minA = [^\n]+/.exec(srcG);
  const f = m ? new Function(m[0] + '\nreturn [maxA, minA];')() : null;
  ok(!!f && f[0](grande) === 100002 && f[1](grande) === 0, 'maxA/minA com 500 mil valores'); }

console.log(falhas ? '\n' + falhas + ' FALHA(S)' : '\nensaio-trafo: tudo ok');
process.exit(falhas ? 1 : 0);
