'use strict';
/*
 * lib-estacao-meses.js — a meia hora do datalogger das estacoes cortada em um arquivo por mes, mais a rosa dos ventos somada por mes
 * (25/12/2026, lote estacao-dados), para as paginas da estacao solarimetrica do Relatorio de Desempenho.
 *
 * A pagina le so os meses do periodo: `estacao_30min_AAAA_MM.json`. A rosa de qualquer periodo longo sai de `estacao_rosa.json`, um
 * arquivo so. A meia hora e a mesma da lib-estacao-30min (media dos tres registros de 10 min, tudo-ou-nada; soma na chuva, minimo na
 * bateria, media vetorial na direcao).
 *
 * 🔴 ANTES da media, o registro de 10 min passa pela faixa fisica da lib-estacao-tudo (a mesma do estacao_dia.json): a leitura
 *    impossivel vira nula e a meia hora dela fica vazia. O `estacao_tudo_30min.json` publica o valor cru, porque o leitor dele tem a
 *    faixa propria. Medido em 25/12/2026 no cru: 904 meias horas com o vento parado em 75 m/s (o teto do anemometro) numa estacao, que
 *    entravam na rosa como vento forte, e 1.207 de um sensor de modulo fora da faixa.
 */
const T = require('./lib-estacao-tudo');
const S = require('./lib-estacao-30min');

// o que a pagina usa, na chave da lib-estacao-30min
const CH = ['gti', 'dif', 'dni', 'alb_cima', 'alb_baixo', 't_mod1', 't_mod2', 't_mod3', 't_mod4', 't_amb', 'umid', 't_orvalho', 'vento', 'vento_dir',
  'chuva', 'perda_suj1', 'perda_suj2', 'bateria'];
const FAIXAS = [0, 2, 4, 6];   // m/s: o inicio de cada faixa da rosa
const RUMOS = 16;

const FX = Object.fromEntries(T.VARS.map(([, campo, f]) => [campo, f]));
const FAIXA = Object.fromEntries(S.CAMPOS.map(([k, campo]) => [k, FX[campo] || null]));   // na unidade do datalogger (antes da ESCALA)
CH.forEach((k) => { if (!FAIXA[k]) throw new Error('lib-estacao-meses: ' + k + ' sem faixa fisica'); });

const fora = (k, x) => x != null && (x < FAIXA[k][0] || x > FAIXA[k][1] || (k === 'vento' && x === T.TETO_VENTO));
/* os registros de 10 min de uma estacao, com a leitura impossivel nula (copia: o cru segue para o estacao_tudo_30min) */
function* limpa(regs) {
  for (const [t, o] of regs) {
    const v = {};
    for (const k of CH) v[k] = fora(k, o[k]) ? null : o[k];
    v._ws = v.vento;   // o peso da media vetorial da direcao e a propria velocidade
    yield [t, v];
  }
}

const mesDe = (t0, i) => new Date(t0 + i * 18e5).toISOString().slice(0, 7);

/* o produto colunar (lib-estacao-30min) -> { meses: [{ mes, inicio, n, estacoes }], rosa: { M1: { 'AAAA-MM': [64] } } } */
function corta(col) {
  const t0 = Date.parse(col.inicio + ':00Z'), us = Object.keys(col.estacoes), meses = [], rosa = {};
  let i = 0;
  while (i < col.n) {
    const mes = mesDe(t0, i), a = i;
    while (i < col.n && mesDe(t0, i) === mes) i++;
    const o = { mes, inicio: new Date(t0 + a * 18e5).toISOString().slice(0, 16), n: i - a, estacoes: {} };
    for (const u of us) {
      const y = o.estacoes[u] = {};
      for (const k of CH) y[k] = col.estacoes[u][k].slice(a, i);
      const r = (rosa[u] = rosa[u] || {})[mes] = new Array(FAIXAS.length * RUMOS).fill(0);
      y.vento.forEach((v, q) => {
        const d = y.vento_dir[q]; if (v == null || d == null) return;
        let f = 0; while (f + 1 < FAIXAS.length && v >= FAIXAS[f + 1]) f++;
        r[f * RUMOS + Math.round(d / (360 / RUMOS)) % RUMOS]++;
      });
    }
    meses.push(o);
  }
  return { meses, rosa };
}

/* registros crus de 10 min por estacao (Map usina -> iteravel de [instante, {chave: valor}]) -> { meses, rosa } */
function faz(porUsina) {
  const P = new Map();
  for (const [u, m] of porUsina) P.set(u, S.meias(limpa(m)));
  return corta(S.colunar(P));
}

/* 🔴 a guarda, contra a meia hora crua ja publicada: os meses emendados cobrem a grade inteira sem furo nem sobra, a irradiancia no
   plano falta em no maximo 1 % das meias horas, e em toda grandeza so pode faltar valor (a leitura impossivel), nunca mudar nem sobrar.
   Fora disso so a direcao do vento, que e refeita sem o peso da velocidade impossivel. Devolve as falhas. */
function confere(r, cru) {
  const e = [], us = Object.keys(cru.estacoes);
  const c0 = Date.parse(cru.inicio + ':00Z'), r0 = r.meses.length ? Date.parse(r.meses[0].inicio + ':00Z') : NaN;
  const pula = (r0 - c0) / 18e5;   // a grade limpa pode comecar depois, se a primeira meia hora crua era so leitura impossivel
  if (!(pula >= 0 && pula < 48)) return ['o primeiro mes comeca em ' + (r.meses[0] || {}).inicio + ', a grade em ' + cru.inicio];
  let i = pula, gti = 0, semGti = 0;
  for (const m of r.meses) {
    if (Date.parse(m.inicio + ':00Z') !== c0 + i * 18e5) { e.push(m.mes + ': comeca em ' + m.inicio + ', fora da grade'); break; }
    if (Object.keys(m.estacoes).join() !== us.join()) e.push(m.mes + ': estacoes ' + Object.keys(m.estacoes).join());
    for (const u of us) for (const k of CH) {
      const a = (m.estacoes[u] || {})[k] || [], b = cru.estacoes[u][k];
      if (a.length !== m.n) { e.push(m.mes + ' ' + u + ' ' + k + ': ' + a.length + ' valores de ' + m.n); continue; }
      if (k === 'gti') b.slice(i, i + m.n).forEach((x, q) => { if (x != null) { gti++; if (a[q] == null) semGti++; } });
      for (let q = 0; q < m.n; q++) if (a[q] !== b[i + q] && a[q] != null && k !== 'vento_dir') { e.push(m.mes + ' ' + u + ' ' + k + ' ' + q + ': ' + a[q] + ' x ' + b[i + q]); break; }
    }
    i += m.n;
  }
  if (semGti > 0.01 * gti) e.push('irradiancia no plano vazia em ' + semGti + ' de ' + gti + ' meias horas');
  if (cru.n - i >= 48 || i > cru.n) e.push('os meses somam ate ' + i + ' de ' + cru.n + ' meias horas');
  return e;
}

module.exports = { CH, FAIXAS, RUMOS, FAIXA, limpa, corta, faz, confere };
