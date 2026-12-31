/*
 * ensaio-circuito-mudo.js — circuito sem leitura não é circuito em zero, no rateio por usina (PROMOVER rateio-circuito-mudo).
 *
 * POR QUE EXISTE. Em 30/12/2026 a Way2 caiu com seis circuitos parados em 13:20 e o resto em 14:35. O mudo entrava como zero no
 * rateio do `rollupDia` e a energia dele ia para as outras usinas: M3 -9,5 % e M7 +8,1 % no relatório diário, com o total certo.
 * Nada quebrava: só a divisão mudava, em silêncio.
 *
 * O QUE PROVA, num dia SINTÉTICO em que a parte de cada circuito é conhecida (a resposta certa sai de conta própria, sem lacuna):
 *   dia inteiro lido      as nove usinas exatas e SEM a marca `ufv_estimado` (o histórico não muda de formato);
 *   seis mudos            13:20 a 14:35 (o caso real), até o fim do dia e uma lacuna no meio: cada usina a menos de 0,5 %;
 *   usina muda desde 00:00, sem hora de sol para comparar: dentro de TOL_SEM_REF (a conta está na constante);
 *   os lidos mudam de nível durante a lacuna (limitação no M9): os mudos não acompanham, porque o total deles é medido;
 *   circuito DESLIGADO (leitura zero): continua zero, sem marca;
 *   trafo sem leitura no mesmo registro: nada se estima;
 *   sempre                a soma das nove = a líquida do conjunto, e a marca só nas usinas com circuito mudo, com a contagem certa.
 *   plantios: cada um troca uma linha do arquivador e TEM de reprovar.
 * Sem rede e sem segredo.
 */
'use strict';
const fs = require('fs'), path = require('path'), Module = require('module');
const ARQ = path.join(__dirname, 'gen-way2-hist.js'), FONTE = fs.readFileSync(ARQ, 'utf8').replace(/\r\n/g, '\n');
// o mapa escrito AQUI de novo: referência independente do arquivador
const CIRC = { M1: [6198, 6199, 6200], M2: [6201, 6202], M3: [6203, 6204, 6205], M4: [6206, 6207, 6208], M5: [6209, 6210, 6211],
  M6: [6212, 6213, 6214], M7: [6215], M8: [6216, 6217, 6218], M9: [6219] };
const U9 = Object.keys(CIRC), TODOS = [].concat(...Object.values(CIRC)), DIA = '2026-01-01';
// líquida do ponto de conexão sobre a bruta: o MENOR valor diário medido em 15 a 29/12/2026 (0,9910 a 0,9950; mediana 0,9946, a do
// arquivador). Sem hora de sol antes do furo, a diferença entre as duas cai inteira na usina muda: na M7, 1 - 0,9910/0,9946 da
// bruta do conjunto sobre a bruta dela. TOL_SEM_REF é essa conta, com 10 % de folga.
const RAZAO = 0.9910, TOL_SEM_REF = (1 - 0.9910 / 0.9946) * 343.77 / 14.733 * 100 * 1.1;
const carimbo = (i) => new Date(Date.parse(DIA + 'T00:00:00Z') + (i + 1) * 3e5).toISOString().slice(0, 19);

// kW de cada circuito: sol das 06:00 às 18:00 com peso próprio (perto da potência instalada, sem ser igual); à noite, consumo
const INST = [16.370, 19.644, 13.096, 12.2775, 12.2775, 13.096, 19.644, 16.370, 13.096, 16.370, 19.644, 19.644, 9.822, 19.644, 19.644, 16.370, 13.096, 14.733, 13.096, 19.644, 16.370, 9.822];
const PESO = INST.map((w, k) => w * (0.97 + 0.06 * ((k * 7) % 11) / 10));
const base = (k, i) => { const m = (i + 1) * 5; return m > 360 && m < 1080 ? PESO[k] * 800 * Math.sin(Math.PI * (m - 360) / 720) : -2 * PESO[k]; };

/* o dia: `mudo(pid, i)` tira a leitura; `mexe(kw, pid, i)` muda o valor de verdade; `semTrafo(i)` tira o TR2; `fim` corta o dia */
function dia({ mudo = () => false, mexe = (v) => v, semTrafo = () => false, fim = 288 } = {}) {
  const real = TODOS.map((p, k) => Array.from({ length: fim }, (_, i) => mexe(base(k, i), p, i)));
  const liq = Array.from({ length: fim }, (_, i) => real.reduce((a, s) => a + s[i], 0) * RAZAO);
  const serie = (p, f) => ({ pontoId: p, nomeGrandeza: 'Demat', valores: Array.from({ length: fim }, (_, i) => ({ data: carimbo(i), valor: f(i) })) });
  const dados = TODOS.map((p, k) => serie(p, (i) => (mudo(p, i) ? null : real[k][i])));
  dados.push(serie(6196, (i) => liq[i] * 0.55), serie(6197, (i) => (semTrafo(i) ? null : liq[i] * 0.45)));
  dados.push(serie(6233, (i) => TODOS.reduce((a, p, k) => a + (mudo(p, i) ? 0 : real[k][i]), 0)));
  const certo = {}; for (const u of U9) certo[u] = CIRC[u].reduce((a, p) => a + real[TODOS.indexOf(p)].reduce((x, y) => x + y, 0), 0) * RAZAO / 12000;
  return { j: { dados }, certo };
}
const SEIS = [6198, 6204, 6205, 6206, 6209, 6217], entre = (ps, a, b) => (p, i) => ps.includes(p) && i >= a && i < b;
const CASOS = [
  ['dia inteiro lido', {}, 1e-3, {}],
  ['seis mudos, 13:20 a 14:35', { mudo: entre(SEIS, 160, 175), fim: 175 }, 0.5, { M1: 15, M3: 15, M4: 15, M5: 15, M8: 15 }],
  ['seis mudos, 13:20 ao fim', { mudo: entre(SEIS, 160, 288) }, 0.5, { M1: 128, M3: 128, M4: 128, M5: 128, M8: 128 }],
  ['lacuna no meio, M2 inteira', { mudo: entre(CIRC.M2, 110, 130) }, 0.5, { M2: 20 }],
  ['M7 muda desde 00:00', { mudo: entre([6215], 0, 288) }, TOL_SEM_REF, { M7: 288 }],
  ['M9 limitada a um quinto durante a lacuna', { mudo: entre(SEIS, 130, 170), mexe: (v, p, i) => ([6219, 6212, 6213, 6214].includes(p) && i >= 130 && i < 170 ? v / 5 : v) }, 0.5, { M1: 40, M3: 40, M4: 40, M5: 40, M8: 40 }],
  ['circuito desligado, leitura zero', { mexe: (v, p, i) => (p === 6210 && i >= 120 ? 0 : v) }, 1e-3, {}],
];

function julga(rollupDia) {
  const f = [];
  for (const [nome, o, tolPct, marca] of CASOS) {
    const { j, certo } = dia(o), x = rollupDia(j, DIA);
    for (const u of U9) { const e = Math.abs(x.ufv_liq_mwh[u] - certo[u]), lim = Math.abs(certo[u]) * tolPct / 100 + 2e-3;
      if (!(e <= lim)) f.push(nome + ' · ' + u + ': ' + x.ufv_liq_mwh[u] + ', certo ' + certo[u].toFixed(3)); }
    const s = U9.reduce((a, u) => a + x.ufv_liq_mwh[u], 0); if (!(Math.abs(s - x.ene_liq_mwh) <= 6e-3)) f.push(nome + ': as nove somam ' + s.toFixed(3) + ', o conjunto ' + x.ene_liq_mwh);
    const m = x.ufv_estimado, esp = Object.keys(marca).length ? marca : undefined, ord = (y) => y && JSON.stringify(Object.entries(y).sort());
    if (ord(m) !== ord(esp)) f.push(nome + ': marca ' + JSON.stringify(m) + ', esperada ' + JSON.stringify(esp));
  }
  // trafo sem leitura junto com o circuito mudo: a líquida do registro está pela metade, e dela não se tira a energia do mudo
  const t = rollupDia(dia({ mudo: entre([6204], 140, 150), semTrafo: (i) => i >= 140 && i < 150 }).j, DIA);
  if (t.ufv_estimado) f.push('trafo sem leitura: estimou assim mesmo ' + JSON.stringify(t.ufv_estimado));
  return f;
}
function compila(de, para) {
  if (FONTE.split(de).length !== 2) throw new Error('plantio não aplicável (' + FONTE.split(de).length + ' partes): ' + de);
  const m = new Module(ARQ, module); m.filename = ARQ; m.paths = module.paths; m._compile(FONTE.replace(de, () => para), ARQ); return m.exports.rollupDia;
}

const f = julga(require(ARQ).rollupDia);
const PLANTIOS = [
  ['o defeito de 30/12: mudo vale zero', 'for (const pid of mudos) val[pid] = falta * peso(pid) / dosMudos;', ''],
  ['o total dos mudos sem descontar os lidos', 'liqTot / razao - lidos)', 'liqTot / razao)'],
  ['proporção com os lidos no lugar do total medido', 'liqTot > SOL_KW ? Math.max(0, liqTot / razao - lidos)', 'false ? 0'],
  ['sem a razão entre a líquida e a bruta', 'liqTot / razao - lidos', 'liqTot - lidos'],
  ['partes iguais entre os mudos', 'val[pid] = falta * peso(pid) / dosMudos', 'val[pid] = falta / mudos.length'],
  ['zero lido tratado como mudo', 'if (t in smap[pid]) val[pid]', 'if (smap[pid][t]) val[pid]'],
  ['estima com um trafo sem leitura', 'const comTrafos = t in smap[6196] && t in smap[6197];', 'const comTrafos = true;'],
  ['sem a saída para o mudo desde a madrugada', 'else if (comTrafos && mudos.length', 'else if (comTrafos && ref.length && mudos.length'],
  ['usina estimada sem a marca', '...(Object.keys(ufv_estimado).length ? { ufv_estimado } : {}),', ''],
];
for (const [nome, de, para] of PLANTIOS) {
  let r; try { r = julga(compila(de, para)); } catch (e) { if (/plantio não aplicável/.test(e.message)) { f.push(nome + ': ' + e.message); continue; } r = ['estourou: ' + e.message]; }
  console.log('   plantio (' + nome + '): ' + (r.length ? 'reprova · ' + r[0].slice(0, 110) : 'NÃO reprova')); if (!r.length) f.push('plantio "' + nome + '" não reprova');
}
if (f.length) { f.slice(0, 30).forEach((x) => console.error('REPROVADO: ' + x)); process.exit(1); }
console.log('ensaio-circuito-mudo: TUDO PASSOU · ' + CASOS.length + ' dias forjados + o trafo sem leitura · ' + PLANTIOS.length + ' plantios reprovam');
