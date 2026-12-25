'use strict';
/*
 * ensaio-estacao-meses.js — a meia hora da estacao cortada por mes e a rosa dos ventos (lib-estacao-meses.js, lote estacao-dados), sem rede.
 *
 * Duas estacoes montadas aqui, 30/12/2026 00:00 a 02/01/2027 24:00, registro de 10 min, com a virada do ano no meio:
 *   · um arquivo por mes, emendados sem furo; a meia hora das 00:00 do dia 1 cai no mes novo;
 *   · vento parado em 75 m/s, modulo a 98 °C e orvalho a 101 °C ficam vazios, e so eles (a leitura impossivel misturada a duas boas
 *     tambem esvazia a meia hora: a media nao pode levar o valor impossivel);
 *   · a rosa conta cada meia hora com velocidade e direcao uma vez, na faixa e no rumo certos (348,75 a 11,25° e norte; 2,0 m/s ja e
 *     da segunda faixa), e nunca o vento impossivel;
 *   · a guarda `confere` aprova o certo e acusa mes faltando, valor mudado, valor inventado e irradiancia esvaziada;
 * e cada defeito plantado na lib (uma copia mudada) tem de reprovar.
 *
 *    node scripts/ensaio-estacao-meses.js
 */
const fs = require('fs'), path = require('path');
const LIB = path.join(__dirname, 'lib-estacao-meses.js');
const S = require('./lib-estacao-30min');
const iso = (m) => new Date(m * 60000).toISOString().slice(0, 16);
const M0 = Date.parse('2026-12-30T00:00Z') / 60000, N = 4 * 144;

function mundo() {
  const P = new Map();
  for (const u of [1, 5]) {
    const m = new Map();
    for (let k = 0; k < N; k++) {
      const ini = M0 + k * 10, h = (ini % 1440) / 60, sol = h > 6 && h < 18 ? 900 * Math.sin(Math.PI * (h - 6) / 12) : 0;
      const o = Object.fromEntries(S.CHAVES.map((c) => [c, 1]));
      Object.assign(o, { gti: sol, dif: sol * 0.2, dni: sol * 0.7, alb_cima: sol * 0.9, alb_baixo: sol * 0.2, t_mod1: 40, t_mod2: 41, t_mod3: 42, t_mod4: 43, t_amb: 28,
        umid: 50, t_orvalho: 18, vento: u === 1 ? 2 : 5, vento_dir: u === 1 ? 350 : 90, chuva: 0.2, perda_suj1: 12, perda_suj2: -8, bateria: 13 });
      m.set(iso(ini + 10), o);
    }
    P.set(u, m);
  }
  const em = (u, t, q) => { const o = P.get(u).get(t); if (!o) throw new Error('ensaio: ' + t); Object.assign(o, q); };
  for (const t of ['10:10', '10:20', '10:30']) em(5, '2026-12-31T' + t, { vento: 75 });   // 10:00 inteira no teto
  em(5, '2027-01-01T12:10', { vento: 75 });                                                // 12:00 com um dos tres no teto
  em(1, '2027-01-02T08:20', { t_mod4: 98 });
  em(1, '2027-01-02T09:20', { t_orvalho: 101 });
  for (const m of P.values()) for (const o of m.values()) o._ws = o.vento;
  return P;
}

function ensaio(libPath) {
  delete require.cache[require.resolve(libPath)];
  const L = require(libPath), f = [], ok = (c, m) => { if (!c) f.push(m); };
  try {
    const P = mundo(), Q = new Map(); for (const [u, m] of P) Q.set(u, S.meias(m));
    const cru = S.colunar(Q), r = L.faz(P), [a, b] = r.meses;
    ok(r.meses.length === 2 && a.mes === '2026-12' && b.mes === '2027-01', 'um arquivo por mes: ' + r.meses.map((x) => x.mes));
    ok(a.n === 96 && b.n === 96 && a.inicio === '2026-12-30T00:00' && b.inicio === '2027-01-01T00:00', 'a virada do ano: ' + [a.n, b && b.n, b && b.inicio]);
    const nulos = []; for (const m of r.meses) for (const u in m.estacoes) for (const k of L.CH) m.estacoes[u][k].forEach((x, q) => { if (x == null) nulos.push(m.mes + ' ' + u + ' ' + k + ' ' + q); });
    ok(nulos.sort().join() === ['2026-12 M5 vento 68', '2027-01 M5 vento 24', '2027-01 M1 t_mod4 64', '2027-01 M1 t_orvalho 66'].sort().join(), 'so a leitura impossivel fica vazia: ' + nulos.slice(0, 8));
    ok(a.estacoes.M1.gti[24] === cru.estacoes.M1.gti[24] && a.estacoes.M1.gti[24] > 800, 'a irradiancia do meio-dia: ' + a.estacoes.M1.gti[24]);
    ok(Math.abs(a.estacoes.M1.perda_suj1[0] - 1.2) < 1e-9 && Math.abs(a.estacoes.M1.chuva[0] - 0.6) < 1e-9, 'a escala da sujeira e a soma da chuva: ' + [a.estacoes.M1.perda_suj1[0], a.estacoes.M1.chuva[0]]);
    const R = r.rosa, so = (v, i, n) => v.length === 64 && v.every((x, q) => x === (q === i ? n : 0));
    ok(so(R.M1['2026-12'], 16, 96) && so(R.M1['2027-01'], 16, 96), 'a rosa: 2,0 m/s de 350° e norte na segunda faixa');
    ok(so(R.M5['2026-12'], 36, 95) && so(R.M5['2027-01'], 36, 95), 'a rosa: 5 m/s de 90° e leste na terceira faixa, sem o vento no teto');
    ok(L.confere(r, cru).length === 0, 'a guarda aprova o certo: ' + L.confere(r, cru).slice(0, 2));
    const muda = (fn) => { const c = JSON.parse(JSON.stringify(r)); fn(c); return L.confere(c, cru).length > 0; };
    ok(muda((c) => c.meses.pop()), 'a guarda acusa o mes que falta');
    ok(muda((c) => { c.meses[0].estacoes.M1.t_amb[5] = 29; }), 'a guarda acusa o valor mudado');
    ok(muda((c) => { c.meses[1].estacoes.M5.umid.pop(); }), 'a guarda acusa a coluna curta');
    ok(muda((c) => { c.meses[1].inicio = '2027-01-01T00:30'; }), 'a guarda acusa o mes fora da grade');
    ok(muda((c) => { for (let q = 0; q < 9; q++) c.meses[1].estacoes.M5.gti[q + 20] = null; }), 'a guarda acusa a irradiancia esvaziada');
    ok(muda((c) => { delete c.meses[1].estacoes.M5; }), 'a guarda acusa a estacao que falta');
  } catch (e) { f.push('estourou: ' + e.message); }
  return f;
}

const f0 = ensaio(LIB);
if (f0.length) { console.error('REPROVADO\n  ' + f0.join('\n  ')); process.exit(1); }
const src = fs.readFileSync(LIB, 'utf8');
const PLANTIOS = [
  ['a faixa fisica nao e aplicada', 'v[k] = fora(k, o[k]) ? null : o[k]', 'v[k] = o[k]', /so a leitura impossivel/],
  ['o teto do anemometro passa', "x > FAIXA[k][1] || (k === 'vento' && x === T.TETO_VENTO)", "(k !== 'vento' && x > FAIXA[k][1])", /so a leitura impossivel/],
  ['o mes pela hora de Londres', 'new Date(t0 + i * 18e5).toISOString().slice(0, 7)', 'new Date(t0 + i * 18e5 + 3 * 36e5).toISOString().slice(0, 7)', /virada do ano/],
  ['a faixa da rosa sem o limite', 'v >= FAIXAS[f + 1]', 'v > FAIXAS[f + 1]', /segunda faixa/],
  ['o rumo arredondado para baixo', 'Math.round(d / (360 / RUMOS))', 'Math.floor(d / (360 / RUMOS))', /norte/],
  ['a guarda sem o fim da grade', 'cru.n - i >= 48', 'cru.n - i >= 1e9', /mes que falta/],
  ['a guarda aceita valor mudado', 'a[q] !== b[i + q] && a[q] != null', 'false', /valor mudado/],
  ['a guarda aceita irradiancia vazia', 'semGti > 0.01 * gti', 'semGti > gti', /esvaziada/],
];
let ruim = 0;
PLANTIOS.forEach(([nome, de, para, re], i) => {
  if (src.split(de).length !== 2) { console.error('PLANTIO SEM ALVO: ' + nome); ruim++; return; }
  const p = path.join(__dirname, '_plantio_meses_' + process.pid + '_' + i + '.js');
  fs.writeFileSync(p, src.replace(de, () => para));
  let f; try { f = ensaio(p); } finally { fs.unlinkSync(p); }
  if (!f.some((x) => re.test(x))) { console.error('PLANTIO NAO REPROVADO: ' + nome + ' · ' + f.join(' | ')); ruim++; }
});
if (ruim) process.exit(1);
console.log('ensaio-estacao-meses: aprovado · 13 conferencias · ' + PLANTIOS.length + ' defeitos plantados, todos reprovados');
