/**
 * ensaio-pr.js - prova a conta do PR (lib-pr.js) em casos forjados e confere o pr.json contra outras rotas.
 *
 *   node scripts/ensaio-pr.js              regra (casos forjados) + produto publicado
 *   PR_ARQ=<pr.json local> node ...        confere um arquivo local em vez do blob
 *   PR_HORA_ARQ=<pr_hora.json local>       idem para a meia hora
 *
 * REGRA (sem rede):
 *   - o instante de 5 min rotulado 01:00 cai na hora 00 (o medidor rotula pelo FIM)
 *   - so a parte POSITIVA de TR1+TR2 entra (a madrugada consome e nao desconta)
 *   - hora com 11 instantes nao entra
 *   - PR = E / (425,677 x H); o corrigido soma a impedida, so em mes apurado e fora dos dias excluidos
 *   - dia com menos de 22 horas validas nao tem PR
 * PRODUTO (rede, blobs publicos):
 *   - o mes soma energia e irradiacao (nunca a media dos PR diarios)
 *   - nos meses apurados e com TODOS os dias corrigidos, a impedida somada e a do executivo (outra rota)
 *   - a energia injetada do dia fica ACIMA da liquida do medidor e a diferenca e pequena (consumo)
 * MEIA HORA (pr_hora.json, 24/09/2026; irradiancia do datalogger desde 19/10/2026, lote fonte-pr-logger):
 *   - REGRA: o instante rotulado 10:30 cai na meia hora 10:00; a irradiacao da meia hora e a MEDIA [T, T+30) do datalogger,
 *     direta (sem trapezio); abaixo de 100 W/m2 nao ha PR; acima de 110 % a meia hora sai vazia e contada; o corrigido so no dia
 *     que tem corrigido
 *   - PRODUTO: a soma das meias horas fecha com o dia; cada PR sai da energia e da irradiacao publicadas ao lado; e
 *     MANHA e TARDE ficam simetricas nas meias horas sem limitacao - e isso que a janela errada quebra (87 x 54 %)
 * FONTE DA IRRADIACAO (lote fonte-pr-logger, 19/10/2026):
 *   - REGRA: `confereFonte` aceita so `fonte_estacao: 'datalogger'` (SCADA e marca ausente param o gerador); o dia sem 22 horas
 *     com energia E irradiacao nao tem PR. PLANTIOS compilados da fonte da lib (e provados plantados): o trapezio de volta na meia
 *     hora, o confereFonte que aceita qualquer fonte, e o piso de horas rebaixado (o dia incompleto contado) - cada um reprova.
 *   - PRODUTO: a irradiacao de cada meia hora do pr_hora e a `gti_w_Complexo` do irr_plano_30min no MESMO instante (a media, sem
 *     trapezio; plantio do trapezio reprova); toda linha marcada traz `irr_fonte` = datalogger (a linha sem marca e a da migracao,
 *     contada e declarada); dia com menos de 22 horas validas sem PR.
 */
'use strict';
const zlib = require('zlib');
const L = require('./lib-pr.js');
const falhas = [];
const exige = (ok, msg) => { if (!ok) falhas.push(msg); };
const perto = (a, b, tol) => Math.abs(a - b) <= tol;

/* ── REGRA ─────────────────────────────────────────────────────────────────────────────────────── */
(function regra() {
  exige(L.chaveHoraDoFim('2026-08-10T01:00:00') === '2026-08-10T00', 'rotulo 01:00 deveria cair na hora 00');
  exige(L.chaveHoraDoFim('2026-08-10T00:05:00') === '2026-08-10T00', 'rotulo 00:05 deveria cair na hora 00');
  exige(L.chaveHoraDoFim('2026-08-11T00:00:00') === '2026-08-10T23', 'rotulo 24:00 deveria cair na hora 23 do dia anterior');

  const dia = '2026-08-10';
  const slots = [];
  for (let m = 5; m <= 24 * 60; m += 5) { const t = new Date(Date.parse(dia + 'T00:00:00Z') + m * 60000).toISOString().slice(0, 19); slots.push(t); }
  const pot = t => { const h = +t.slice(11, 13) + (+t.slice(14, 16)) / 60; return h > 6 && h <= 18 ? 100000 : -250; };   /* kW por trafo */
  const mk = (pid, faltando) => ({ pontoId: pid, nomeGrandeza: 'Demat', valores: slots.map(t => ({ data: t, valor: faltando && t === dia + 'T12:05:00' ? null : pot(t) })) });
  const hist = { dados: [mk(6196), mk(6197, true)] };
  const eH = L.energiaHoras(hist);
  exige(!eH.has(dia + 'T12'), 'hora com 11 instantes deveria ficar de fora');
  const h10 = eH.get(dia + 'T10');
  exige(h10 && perto(h10.inj_mwh, 200, 1e-9), 'hora 10: 2 x 100 MW por 1 h = 200 MWh (veio ' + (h10 && h10.inj_mwh) + ')');
  const h02 = eH.get(dia + 'T02');
  exige(h02 && h02.inj_mwh === 0, 'madrugada consome e a injetada deve ser ZERO (veio ' + (h02 && h02.inj_mwh) + ')');

  const gH = new Map(); for (let h = 0; h < 24; h++) gH.set(dia + 'T' + String(h).padStart(2, '0'), h >= 6 && h < 18 ? 0.8 : 0);
  const consolidado = [];
  for (let h = 0; h < 24; h++) for (const mm of ['00', '30']) consolidado.push({ ts: dia + ' ' + String(h).padStart(2, '0') + ':' + mm + ':00', lim: h === 10 ? '150' : '', ger: h === 10 ? '150' : '0', gref: h === 10 ? '250' : '0' });
  const op = L.operadorHoras(consolidado);
  exige(perto(op.impedida.get(dia + 'T10'), 100, 1e-9), 'impedida na hora 10: (250-150) x 0,5 x 2 = 100 MWh');

  const ap = new Set(['2026-08']);
  const d = L.prDia(dia, eH, gH, op, ap);
  exige(d.horas_validas === 23, 'horas validas deveriam ser 23 (a hora 12 ficou de fora)');
  let E = 0, H = 0; for (let h = 0; h < 24; h++) { if (h === 12) continue; const k = dia + 'T' + String(h).padStart(2, '0'); E += (eH.get(k) || { inj_mwh: 0 }).inj_mwh; H += gH.get(k); }
  exige(perto(d.pr_pct, Math.round(10000 * E / (L.P_CC_MWP * H)) / 100, 0.011), 'PR recalculado ' + (100 * E / (L.P_CC_MWP * H)).toFixed(2) + ' contra ' + d.pr_pct);
  exige(perto(d.pr_corrigido_pct, Math.round(10000 * (E + 100) / (L.P_CC_MWP * H)) / 100, 0.011), 'PR corrigido deveria somar os 100 MWh impedidos');

  const semAp = L.prDia(dia, eH, gH, op, new Set());
  exige(semAp.pr_corrigido_pct == null && semAp.pr_pct != null, 'mes nao apurado: PR sim, corrigido nao');
  const excl = L.prDia('2026-03-03', new Map([...eH].map(([k, v]) => ['2026-03-03' + k.slice(10), v])), new Map([...gH].map(([k, v]) => ['2026-03-03' + k.slice(10), v])), L.operadorHoras(consolidado.map(x => Object.assign({}, x, { ts: '2026-03-03' + x.ts.slice(10) }))), new Set(['2026-03']));
  exige(excl.pr_corrigido_pct == null, 'dia excluido pelo executivo nao pode ter corrigido');
  const curto = L.prDia(dia, new Map([...eH].slice(0, 10)), gH, op, ap);
  exige(curto.pr_pct == null, 'dia com menos de 22 horas nao pode ter PR');

  /* -- a meia hora -- */
  exige(L.chaveMeiaDoFim('2026-08-10T10:05:00') === '2026-08-10T10:00', 'rotulo 10:05 deveria cair na meia hora 10:00');
  exige(L.chaveMeiaDoFim('2026-08-10T10:30:00') === '2026-08-10T10:00', 'rotulo 10:30 deveria cair na meia hora 10:00 (o medidor rotula pelo fim)');
  exige(L.chaveMeiaDoFim('2026-08-10T10:35:00') === '2026-08-10T10:30', 'rotulo 10:35 deveria cair na meia hora 10:30');
  const eM = L.energiaMeias(hist);
  exige(!eM.has(dia + 'T12:00'), 'meia hora com 5 instantes deveria ficar de fora');
  exige(eM.get(dia + 'T10:00') && perto(eM.get(dia + 'T10:00').inj_mwh, 100, 1e-9), 'meia hora 10:00: 2 x 100 MW por 0,5 h = 100 MWh');
  /* a media de cada meia hora [T, T+30): 0 ate 05:30, 800 de 06:00 a 17:30, 60 as 18:00 (abaixo do piso), 0 depois */
  const sM = new Map();
  for (let i = 0; i < 49; i++) { const ms = Date.parse(dia + 'T00:00:00Z') + i * 18e5, k = new Date(ms).toISOString().slice(0, 16), hh = i / 2;
    sM.set(k, hh >= 6 && hh < 18 ? 800 : hh === 18 ? 60 : 0); }
  const impM = L.impedidaMeias(consolidado);
  exige(perto(impM.get(dia + 'T10:00'), 50, 1e-9) && perto(impM.get(dia + 'T10:30'), 50, 1e-9), 'impedida por meia hora: (250-150) x 0,5 = 50 MWh em cada');
  const m = L.prMeias(dia, eM, sM, impM, d);
  exige(m.irr[11] === 0, 'meia hora 05:30: a media dela e 0 W/m2 (veio ' + m.irr[11] + ') - o trapezio com a de 06:00 daria 400');
  exige(m.irr[20] === 800 && perto(m.pr[20], 100 * 100 / (L.P_CC_MWP * 0.4), 0.051), 'meia hora 10:00: PR = 100 / (425,677 x 0,4) (veio ' + m.pr[20] + ')');
  exige(m.prc != null && perto(m.prc[20], 100 * 150 / (L.P_CC_MWP * 0.4), 0.051), 'corrigido das 10:00 soma os 50 MWh impedidos (veio ' + (m.prc && m.prc[20]) + ')');
  exige(m.irr[35] === 800, '17:30: a media dela e 800 W/m2 (veio ' + m.irr[35] + ') - o trapezio com a de 18:00 daria 430');
  exige(m.irr[36] === 60 && m.pr[36] === null, '18:00 com 60 W/m2 (abaixo de 100) nao pode ter PR');
  exige(m.irr[47] === 0, '23:30: a ultima meia hora do dia tem a propria media (o trapezio pedia a 00:00 do dia seguinte)');
  const semC = L.prMeias(dia, eM, sM, impM, semAp);
  exige(semC.prc === null && semC.imp === null && semC.pr[20] != null, 'dia sem corrigido: a meia hora nao reabre a pergunta');
  const muito = new Map(eM); muito.set(dia + 'T08:00', { inj_mwh: 500, n: 6 });
  const mt = L.prMeias(dia, muito, sM, impM, d);
  exige(mt.pr[16] === null && mt.acima_teto >= 1, 'PR acima de 110 % sai vazio e contado');

  /* O DIA REVISTO PELO OPERADOR (PROMOVER ref-parcela-corte): `revistoConjunto` refaz o dia cuja impedida do operador mudou
     depois de publicado, e so ele. Forjado: 01/10 com impedida 50 MWh as 10 h (lim > 0), irradiancia das 06 as 18 h. */
  { const d1 = '2026-10-01', ap = new Set(['2026-10']), gHr = new Map();
    for (let h = 0; h < 24; h++) gHr.set(d1 + 'T' + String(h).padStart(2, '0'), h >= 6 && h < 18 ? 0.8 : 0);
    const cons = [];
    for (let h = 0; h < 24; h++) for (const mm of ['00', '30'])
      cons.push({ ts: d1 + ' ' + String(h).padStart(2, '0') + ':' + mm + ':00', lim: h === 10 ? '150' : '', ger: h === 10 ? '150' : '0', gref: h === 10 ? '250' : '0' });
    const opR = L.operadorHoras(cons), imp = L.opImpedidaDia(d1, opR);
    exige(perto(imp, 100, 1e-9), 'opImpedidaDia: (250-150) x 0,5 x 2 = 100 MWh (veio ' + imp + ')');
    exige(!L.revistoConjunto(d1, { impedida_mwh: 100, op_impedida_mwh: 100 }, opR, gHr, ap), 'dia com a impressao igual ao operador foi refeito');
    // as BORDAS da folga, nos dois caminhos (revisor-ensaio, RE-027): uma folga afrouxada para 1 ou 5 MWh deixaria sem refazer
    // as revisoes de 0,5 a 4 MWh que o operador fez em setembro. Logo abaixo e logo acima da folga da lib.
    const F = L.FOLGA_REVISTO, dentro = F * 0.8, fora = F * 1.2;
    // presa nos dois lados: abaixo de meio milesimo a impressao a 3 casas refaria o mesmo dia em toda rodada (RE-034)
    exige(F > 0.0005 && F < 0.01, 'a folga do revisto deixou de ser a do arredondamento a 3 casas (' + F + ')');
    exige(!L.revistoConjunto(d1, { impedida_mwh: 1, op_impedida_mwh: 100 - dentro }, opR, gHr, ap), 'impressao: diferenca dentro da folga refez');
    exige(L.revistoConjunto(d1, { impedida_mwh: 1, op_impedida_mwh: 100 - fora }, opR, gHr, ap), 'impressao: diferenca logo acima da folga nao refez');
    exige(!L.revistoConjunto(d1, { impedida_mwh: 100 - dentro }, opR, gHr, ap), 'dia antigo: diferenca dentro da folga refez');
    exige(L.revistoConjunto(d1, { impedida_mwh: 100 - fora }, opR, gHr, ap), 'dia antigo: diferenca logo acima da folga nao refez');
    exige(L.revistoConjunto(d1, { impedida_mwh: 99.5 }, opR, gHr, ap), 'dia antigo: a revisao de 0,5 MWh (a menor de setembro) nao refez');
    exige(L.revistoConjunto(d1, { impedida_mwh: 0, op_impedida_mwh: 0 }, opR, gHr, ap), 'dia com a impressao velha (o operador revisou) nao foi refeito');
    // a impressao MANDA sobre a regra antiga: impedida publicada 0 porque a hora das 10 ficou sem energia (fora das validas),
    // e o operador igual ao da impressao — refazer esse dia seria refaze-lo em TODA rodada, e baixar o historico de novo
    exige(!L.revistoConjunto(d1, { impedida_mwh: 0, op_impedida_mwh: 100 }, opR, gHr, ap), 'dia com a impressao igual e hora sem energia foi refeito (refaria sempre)');
    exige(!L.revistoConjunto(d1, { impedida_mwh: 100 }, opR, gHr, ap), 'dia antigo que bate com o operador foi refeito');
    exige(L.revistoConjunto(d1, { impedida_mwh: 0 }, opR, gHr, ap), 'dia antigo publicado com a revisao de um quinto (impedida 0) nao foi refeito');
    exige(!L.revistoConjunto(d1, { impedida_mwh: 0 }, opR, gHr, new Set()), 'dia de mes nao apurado foi refeito');
    exige(!L.revistoConjunto(d1, { impedida_mwh: null }, opR, gHr, ap), 'dia sem impedida publicada foi refeito');
    const semSol = new Map(gHr); semSol.delete(d1 + 'T10');   // a hora da impedida sem irradiacao: ela nao pode ter entrado no dia
    exige(!L.revistoConjunto(d1, { impedida_mwh: 0 }, opR, semSol, ap), 'dia antigo: a impedida de hora sem irradiacao entrou na conta');
  }
})();

/* ── A FONTE DA IRRADIACAO E OS PLANTIOS NA LIB (lote fonte-pr-logger, 19/10/2026) ─────────────────────────────────────
   Os casos rodam contra a lib de verdade (tem de passar) e contra mutantes COMPILADOS da fonte dela (cada um tem de reprovar
   por pelo menos um caso; e o mutante tem de ser diferente da fonte: o plantio provado plantado). */
function compilaLib(troca) {
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'lib-pr.js'), 'utf8').replace(/\r\n/g, '\n');
  let mut = src;
  if (troca) { mut = src.split(troca[0]).join(troca[1]); if (mut === src) throw new Error('plantio nao plantado: "' + troca[0].slice(0, 60) + '" nao esta na lib-pr'); }
  const m = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', mut)(m, m.exports, (q) => require(q.startsWith('.') ? path.join(__dirname, q) : q), __dirname);
  return m.exports;
}
function casosFonte(Lx) {
  const f = [];
  const x = (c, msg) => { if (!c) f.push(msg); };
  const lanca = (fn) => { try { fn(); return false; } catch (e) { return true; } };
  x(!lanca(() => Lx.confereFonte({ fonte_estacao: 'datalogger' }, 'irr')), 'confereFonte recusou o datalogger');
  x(lanca(() => Lx.confereFonte({ fonte_estacao: 'SCADA' }, 'irr')), 'confereFonte aceitou o SCADA de volta como fonte da tela');
  x(lanca(() => Lx.confereFonte({ fonte: 'SCADA · export IIRR' }, 'irr')), 'confereFonte aceitou o blob sem a marca da fonte');
  x(Lx.IRR_FONTE === 'datalogger', 'a marca da fonte deixou de ser o datalogger');
  // a meia hora e a MEDIA direta: degrau de 0 para 800 entre 05:30 e 06:00 nao aparece em 05:30
  const dia = '2026-10-16', sM = new Map(), eM = new Map();
  for (let i = 0; i < 48; i++) { const k = dia + 'T' + String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00');
    sM.set(k, i >= 12 && i < 36 ? 800 : 0); eM.set(k, { inj_mwh: i >= 12 && i < 36 ? 120 : 0, n: 6 }); }
  const mm = Lx.prMeias(dia, eM, sM, new Map(), null);
  x(mm.irr[11] === 0 && mm.irr[12] === 800 && mm.irr[35] === 800 && mm.irr[36] === 0, 'meia hora: a media do intervalo nao saiu direta ('
    + [mm.irr[11], mm.irr[12], mm.irr[35], mm.irr[36]].join(', ') + ')');
  // o dia com 3 horas sem a irradiancia do conjunto (estacao incompleta): 21 de 24 horas, sem PR
  const eH = new Map(), gH = new Map();
  for (let h = 0; h < 24; h++) { const k = dia + 'T' + String(h).padStart(2, '0'); eH.set(k, { inj_mwh: h >= 6 && h < 18 ? 240 : 0, n: 12 });
    if (h < 9 || h > 11) gH.set(k, h >= 6 && h < 18 ? 0.8 : 0); }
  const di = Lx.prDia(dia, eH, gH, { impedida: new Map(), linhasDia: new Map() }, new Set());
  x(di.horas_validas === 21 && di.pr_pct === null && /incompleto/.test(di.nota || ''), 'dia com a estacao incompleta (21 h) foi contado: ' + JSON.stringify(di));
  const du = Lx.prDiaUfv(dia, eH, gH, 50, null);
  x(du.pr_pct === null && /incompleto/.test(du.nota || ''), 'dia da usina com a estacao incompleta (21 h) foi contado');
  return f;
}
(function fonte() {
  const real = casosFonte(L);
  real.forEach((m) => exige(false, 'fonte/lib: ' + m));
  const PLANTIOS = [
    ['trapezio de volta na meia hora (aplicado a media)', ['const w = s0 != null ? s0 : null', "const s1 = sM.get(new Date(Date.parse(k + ':00Z') + 18e5).toISOString().slice(0, 16)); const w = s0 != null && s1 != null ? (s0 + s1) / 2 : null"]],
    ['confereFonte que aceita qualquer fonte (SCADA de volta)', ["if (f !== IRR_FONTE) throw new Error(", "if (false) throw new Error("]],
    ['piso de horas rebaixado (dia incompleto contado)', ['const PISO_HORAS = 22;', 'const PISO_HORAS = 20;']],
  ];
  for (const [nome, troca] of PLANTIOS) {
    let f;
    try { f = casosFonte(compilaLib(troca)); } catch (e) { exige(false, 'plantio "' + nome + '": ' + e.message); continue; }
    exige(f.length > 0, 'plantio "' + nome + '" nao reprovou nenhum caso');
    console.log('   plantio (' + nome + '): ' + f.length + ' caso(s) reprovado(s)');
  }
})();

/* ── PRODUTO ───────────────────────────────────────────────────────────────────────────────────── */
/* Fase 2: o transporte e o da lib-le-dados (credencial para `dados`). So o 404 do proprio blob vira 'HTTP 404' (o "ainda nao
   publicado"); o que a lib estoura (o 404 de conteiner sumido, 403, 409, 5xx, rede) sai sem casar com /HTTP 404/ */
function puxa(url) {
  const LD = require('./lib-le-dados');
  return LD.pede(url, { 'Accept-Encoding': 'gzip' })
    .catch((e) => { throw new Error('lib-le-dados: ' + String(e && e.message).replace(/^HTTP 404/, '404')); })
    .then((res) => {
      if (res.status !== 200) throw new Error('HTTP ' + res.status + ' ' + url);
      /* arquivos antigos do medidor vem com BOM (o gen-pr ja o tira): o dia com leitura travada de 13/08/2026 (M9, achado com o
         datalogger) e um deles, e o ensaio estourava "Unexpected token" no lugar de julgar o dia */
      let b = res.buf; if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b); return JSON.parse(b.toString('utf8').replace(/^﻿/, ''));
    });
}

(async () => {
  const BASE = 'https://rbenergydata.blob.core.windows.net/dados/';
  let pr;
  if (process.env.PR_ARQ) pr = JSON.parse(zlib.gunzipSync(require('fs').readFileSync(process.env.PR_ARQ)).toString('utf8'));
  else { try { pr = await puxa(BASE + 'pr.json'); } catch (e) { if (/HTTP 404/.test(e.message)) { console.log('pr.json ainda nao publicado: so a regra foi julgada'); return fim(); } throw e; } }
  const [gem, daily] = await Promise.all([puxa(BASE + 'corte_gemeo.json'), puxa(BASE + 'way2_daily.json')]);

  const recalc = L.prMeses(pr.dias);
  exige(JSON.stringify(recalc) === JSON.stringify(pr.meses), 'os meses publicados nao saem dos dias publicados');

  /* PROMOVER irr-travada: os dias com leitura de irradiancia TRAVADA retirada (declarados em `irr_ufv.leituras_travadas`).
     1 · o PR publicado de cada um e o RECALCULADO com a irradiacao publicada — o gen-pr refaz esses dias mesmo fora dos
         ultimos 5; sem esta conferencia, a volta atras disso passaria calada (23/09/2026 ficaria nos 79,92 %);
     2 · a impedida do dia soma so as horas com irradiacao valida (as mesmas de E e H), e a do executivo, todas: a
         conferencia do mes DESCONTA do executivo a impedida das horas que perderam a irradiacao, e o mes segue julgado. */
  let iu = null;
  try { iu = await puxa(BASE + 'irr_ufv.json'); } catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
  const porDiaPr = new Map(pr.dias.map(d => [d.dia, d]));
  const travDias = [...new Set(((iu && iu.leituras_travadas) || []).map(t => t.dia))].filter(d => porDiaPr.has(d)).sort();
  const descontoMes = new Map();
  let travConf = 0;
  if (travDias.length) {
    const [irr60, ons0] = await Promise.all([puxa(BASE + 'irr_60min.json'), puxa(BASE + 'ons_restricao_all.json')]);
    const gH = L.irradiacaoHoras(irr60.serie), op = L.operadorHoras(ons0.consolidado);
    const apur = new Set((gem.serie || []).filter(x => x.base === 'apurado').map(x => x.mes));
    for (const dia of travDias) {
      let hist = null;
      try { hist = await puxa(BASE + 'hist/way2_' + dia + '.json'); } catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
      if (!hist) continue;
      const eH = L.energiaHoras(hist), ref = L.prDia(dia, eH, gH, op, apur), pub = porDiaPr.get(dia);
      travConf++;
      exige(pub.pr_pct === ref.pr_pct && pub.horas_validas === ref.horas_validas, dia + ': PR publicado ' + pub.pr_pct + ' (' + pub.horas_validas
        + ' h) contra ' + ref.pr_pct + ' (' + ref.horas_validas + ' h) recalculado com a irradiacao publicada — o dia com leitura travada nao foi refeito');
      let c = 0;
      for (let h = 0; h < 24; h++) { const k = dia + 'T' + String(h).padStart(2, '0'); if (eH.get(k) && !gH.has(k)) c += op.impedida.get(k) || 0; }
      descontoMes.set(dia.slice(0, 7), (descontoMes.get(dia.slice(0, 7)) || 0) + c);
    }
  }
  let comparados = 0;
  /* PROMOVER corte-geracao-zerada: o gemeo copia o apurado do benchmark uma vez por dia, e o PR troca a geracao zerada pelo medidor na hora.
     Ate o gemeo alcancar, a diferenca do mes e EXATAMENTE o excesso que a lista do executivo explica: aviso. Outra diferenca reprova. */
  const GC = require('./lib-ger-conjunto.js');
  let exeG = null; try { exeG = await puxa(BASE + 'executivo.json'); } catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
  const excesso = GC.excessoPorMes(exeG && exeG.ger_conjunto_pelo_medidor);
  for (const m of pr.meses) {
    const g = (gem.serie || []).find(x => x.mes === m.mes);
    if (!g || g.base !== 'apurado' || m.dias_corrigido !== m.dias_no_mes || g.corte_ons_gwh == null) continue;
    comparados++;
    const desc = descontoMes.get(m.mes) || 0;
    if (excesso[m.mes] > 0 && !perto(m.impedida_mwh / 1000, g.corte_ons_gwh - desc / 1000, 0.02)
      && perto(m.impedida_mwh / 1000, g.corte_ons_gwh - (desc + excesso[m.mes]) / 1000, 0.02)) {
      console.log('⚠️ ' + m.mes + ': o gemeo ainda traz o corte sem a geracao pelo medidor (' + (excesso[m.mes] / 1000).toFixed(3) + ' GWh a mais); a proxima rodada dele alcanca');
      continue;
    }
    exige(perto(m.impedida_mwh / 1000, g.corte_ons_gwh - desc / 1000, 0.02), m.mes + ': impedida ' + (m.impedida_mwh / 1000).toFixed(2) + ' GWh contra '
      + g.corte_ons_gwh + ' do executivo' + (desc ? ' menos ' + (desc / 1000).toFixed(3) + ' GWh das horas sem irradiacao por leitura travada' : ''));
  }
  exige(comparados >= 1, 'nenhum mes completo para comparar a impedida - a conferencia nao julgou nada');

  const liq = new Map((daily.dias || []).map(d => [d.dia, d.ene_liq_mwh]));
  let dcomp = 0;
  for (const d of pr.dias) {
    if (d.pr_pct == null || d.horas_validas < 24 || !liq.has(d.dia)) continue;
    dcomp++;
    const l = liq.get(d.dia);
    exige(d.inj_mwh >= l - 0.5, d.dia + ': injetada ' + d.inj_mwh + ' abaixo da liquida ' + l);
    exige(d.inj_mwh - l <= Math.max(25, 0.03 * l), d.dia + ': injetada ' + d.inj_mwh + ' longe demais da liquida ' + l + ' (o consumo e ~12 MWh/dia)');
  }
  exige(dcomp >= 30, 'so ' + dcomp + ' dias comparados com a liquida');
  console.log('produto: ' + pr.dias.length + ' dias, ' + pr.meses.length + ' meses · impedida conferida em ' + comparados + ' meses'
    + ' · ' + travConf + ' dia(s) com leitura travada recalculado(s)' + (descontoMes.size ? ' (desconto em ' + [...descontoMes.keys()].join(', ') + ')' : '') + ' · injetada x liquida em ' + dcomp + ' dias');

  /* -- a meia hora publicada -- */
  let ph = null;
  if (process.env.PR_HORA_ARQ) ph = JSON.parse(zlib.gunzipSync(require('fs').readFileSync(process.env.PR_HORA_ARQ)).toString('utf8'));
  else { try { ph = await puxa(BASE + 'pr_hora.json'); } catch (e) { if (!/HTTP 404/.test(e.message)) throw e; } }
  if (!ph) { console.log('pr_hora.json ainda nao publicado: a meia hora so foi julgada na regra'); return fim(); }
  /* lote fonte-pr-logger: a meia hora do pr_hora e a `gti_w_Complexo` do irr_plano_30min no MESMO instante (a media do datalogger,
     sem trapezio). So nos dias marcados com `irr_fonte` (a linha sem marca e a da migracao, contada). Plantio: o trapezio aplicado a
     essas medias tem de reprovar pela mesma conta. */
  {
    let p30 = null; try { p30 = await puxa(BASE + 'irr_plano_30min.json'); } catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
    if (p30) {
      exige(p30.fonte_estacao === L.IRR_FONTE, 'irr_plano_30min com a estacao de fonte "' + p30.fonte_estacao + '"');
      const G = new Map((p30.serie || []).map((x) => [String(x.t).slice(0, 16), x.gti_w_Complexo]));
      const ch = (dia, i) => dia + 'T' + String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00');
      const confere = (irrDe) => { let n = 0, d = 0; const ex = [];
        for (const m of ph.dias) { if (m.irr_fonte !== L.IRR_FONTE) continue;
          for (let i = 0; i < 48; i++) { const g = G.get(ch(m.dia, i)); if (g == null || m.irr[i] == null) continue; n++;
            const v = irrDe(m, i, g); if (v == null || Math.abs(m.irr[i] - Math.round(v * 10) / 10) > 0.051) { d++; if (ex.length < 3) ex.push(m.dia + ' ' + i + ': ' + m.irr[i] + ' x ' + v); } } }
        return { n, d, ex }; };
      const r = confere((m, i, g) => g);
      exige(r.n >= 200, 'so ' + r.n + ' meias horas do pr_hora com a irradiancia do datalogger conferida');
      exige(r.d === 0, r.d + ' meia(s) hora(s) do pr_hora fora da media do datalogger no mesmo instante (' + r.ex.join('; ') + ')');
      const t = confere((m, i, g) => { const g1 = G.get(new Date(Date.parse(ch(m.dia, i) + ':00Z') + 18e5).toISOString().slice(0, 16)); return g1 == null ? null : (g + g1) / 2; });
      exige(t.d > 0.2 * t.n, 'plantio (trapezio aplicado a media): so ' + t.d + ' de ' + t.n + ' meias horas diferentes - a conferencia nao pega o trapezio');
      const semMarca = ph.dias.filter((m) => m.irr_fonte !== L.IRR_FONTE).length, semMarcaD = pr.dias.filter((d) => d.irr_fonte !== L.IRR_FONTE).length;
      console.log('fonte: ' + r.n + ' meias horas = media do datalogger no instante · plantio do trapezio: ' + t.d + ' de ' + t.n + ' diferentes'
        + ' · linhas sem a marca (migracao em curso): ' + semMarcaD + ' dia(s) no pr, ' + semMarca + ' no pr_hora');
      for (const d of pr.dias.concat(ph.dias)) if (d.irr_fonte != null) exige(d.irr_fonte === L.IRR_FONTE, d.dia + ': irr_fonte ' + d.irr_fonte);
    } else console.log('irr_plano_30min ainda nao publicado: a fonte da meia hora nao foi julgada no produto');
    for (const d of pr.dias) exige(d.horas_validas >= L.PISO_HORAS || d.pr_pct == null, d.dia + ': PR com ' + d.horas_validas + ' horas validas (dia incompleto contado)');
  }
  const ons = await puxa(BASE + 'ons_restricao_all.json');
  const lim = new Set((ons.consolidado || []).filter(x => parseFloat(String(x.lim || '').replace(',', '.')) > 0).map(x => String(x.ts).slice(0, 16).replace(' ', 'T')));
  const porDia = new Map(pr.dias.map(d => [d.dia, d]));
  let fech = 0, conf = 0; const lado = { manha: [0, 0], tarde: [0, 0] };
  for (const m of ph.dias) {
    exige(m.inj.length === 48 && m.irr.length === 48 && m.pr.length === 48, m.dia + ': vetor sem 48 meias horas');
    const d = porDia.get(m.dia);
    exige(!!m.prc === !!(d && d.pr_corrigido_pct != null), m.dia + ': corrigido na meia hora sem corrigido no dia (ou o contrario)');
    if (d && d.horas_validas === 24 && !m.inj.some(x => x == null) && !m.irr.some(x => x == null)) {
      fech++;
      const E = m.inj.reduce((a, x) => a + x, 0), Hm = m.irr.reduce((a, x) => a + x, 0) / 2000;
      exige(perto(E, d.inj_mwh, 0.001 * d.inj_mwh + 0.03), m.dia + ': energia das meias horas ' + E.toFixed(3) + ' contra ' + d.inj_mwh + ' do dia');
      exige(perto(Hm, d.h_kwh_m2, 0.001 * d.h_kwh_m2 + 0.003), m.dia + ': irradiacao das meias horas ' + Hm.toFixed(4) + ' contra ' + d.h_kwh_m2 + ' do dia');
    }
    for (let i = 0; i < 48; i++) {
      const w = m.irr[i], e = m.inj[i];
      if (m.pr[i] == null) continue;
      conf++;
      exige(w >= ph.criterios.piso_irr_w_m2, m.dia + ' ' + i + ': PR abaixo do piso de irradiancia');
      /* o publicado vem arredondado: a tolerancia sai das casas (inj 3, irr 1, pr 1) */
      const p = 100 * e / (ph.p_cc_mwp * w / 2000), tol = 0.051 + p * (0.0005 / Math.max(e, 0.001) + 0.05 / w);
      exige(perto(m.pr[i], p, tol), m.dia + ' ' + i + ': PR ' + m.pr[i] + ' nao sai de ' + e + ' MWh e ' + w + ' W/m2 (' + p.toFixed(2) + ')');
      const k = m.dia + 'T' + String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00');
      const lad = i >= 13 && i <= 17 ? 'manha' : i >= 30 && i <= 34 ? 'tarde' : null;   /* 06:30-08:30 e 15:00-17:00 */
      if (lad && !lim.has(k)) { lado[lad][0] += e; lado[lad][1] += ph.p_cc_mwp * w / 2000; }
    }
  }
  /* 5 e o piso contra a VACUIDADE: a primeira rodada preenche so os 60 dias mais recentes, e 07-23/08 nao tem estacao */
  exige(fech >= 5, 'so ' + fech + ' dias fechados com o dia - a conferencia nao julgou o bastante');
  const prL = k => 100 * lado[k][0] / lado[k][1];
  exige(lado.manha[1] > 0 && lado.tarde[1] > 0 && Math.abs(prL('manha') - prL('tarde')) < 8,
    'manha ' + prL('manha').toFixed(1) + ' % contra tarde ' + prL('tarde').toFixed(1) + ' % nas meias horas livres - a janela da irradiancia desalinhou');
  console.log('meia hora: ' + ph.dias.length + ' dias · ' + fech + ' fechados com o dia · ' + conf + ' PR refeitos · manha ' + prL('manha').toFixed(1) + ' % x tarde ' + prL('tarde').toFixed(1) + ' %');
  fim();
})().catch(e => { console.error('REPROVADO: ' + e.message); process.exit(1); });

function fim() {
  if (falhas.length) { falhas.forEach(f => console.error('REPROVADO: ' + f)); process.exit(1); }
  console.log('ensaio-pr: passou');
}
