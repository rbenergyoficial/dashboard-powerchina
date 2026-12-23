'use strict';
/*
 * ensaio-fprod.js — sem rede e sem storage (lote fprod-auto, 20/11/2026). Monta tabelas da funcao, o arquivo do ONS e o comparativo de
 * 30 min SINTETICOS, passa a lista pelo `fprod-funcoes.js lista` de verdade e EXECUTA o `gen-fprod.js` num processo a parte, so com
 * arquivos (LOCAL_*). Confere o que ele grava refazendo as contas por outro caminho (a formula fechada do sintetico, sem a lib).
 * Depois, cada plantio reescreve a lib ou o gerador numa copia e TEM de reprovar no caso nomeado.
 *
 * O sintetico: funcao = potencia x irradiancia / 1.250 em toda semi-hora de sol; irradiancia com valores terminados em ,25 e ,75
 * (a metade exata do arredondamento); medicao = funcao x 0,9 / 1,1 / 1,3 em rodizio; restricao das 11:00 as 12:30 nos dias pares;
 * uma semi-hora abaixo de 100 W/m2 e uma medida invalida; um dia com uma semi-hora de medicao faltando numa usina. Em dezembro o M9 nao
 * tem tabela e o ONS aplica outra funcao nele (0,8 da de novembro): a conta tem de sair pela estimada, nao pela tabela de outro mes.
 *
 * Nao depende de estado do mundo: o relogio e dado (AGORA) e nada e lido de fora.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const FONTES = ['lib-fprod.js', 'gen-fprod.js', 'fprod-funcoes.js', 'lib-ons-ref.js'];
const CAP = { M1: 49.11, M2: 24.555, M3: 49.11, M4: 49.11, M5: 49.11, M6: 49.11, M7: 14.733, M8: 49.11, M9: 9.822 };
const CEG = { M1: '038364-3', M2: '038365-1', M3: '038366-0', M4: '038367-8', M5: '038368-6', M6: '038369-4', M7: '038370-8', M8: '038371-6', M9: '038372-4' };
const US = Object.keys(CAP);
const HH = (i) => String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00');
const SOL = (i) => i >= 12 && i <= 35;                                   // 06:00 a 17:30
const irrDe = (i) => (!SOL(i) ? 0 : i === 12 ? 80 : 150.25 + 37.5 * (i - 13));   // 80 (abaixo de 100) e depois …,25 / …,75
const RAZ = [0.9, 1.1, 1.3];
const NOMES = { 10: 'Out', 11: 'Nov', 12: 'Dez' };
const dias = (mes, de, ate) => { const o = []; for (let d = de; d <= ate; d++) o.push(mes + '-' + String(d).padStart(2, '0')); return o; };
const par = (d) => +d.slice(8) % 2 === 0;
const restrita = (d, i) => par(d) && i >= 22 && i <= 25;
const invalida = (d, i) => d.slice(8) === '02' && i === 14;

/* a funcao do sintetico lida como o ONS a publica (grade de 10 W/m2, interpolada), escrita aqui sem a lib */
const grade = (u, g) => CAP[u] * g / 1250;
function fSint(u, irr) { const g = Math.floor(irr / 10) * 10; return grade(u, g) + (grade(u, g + 10) - grade(u, g)) * (irr - g) / 10; }
const irrPub = (i) => { const x = irrDe(i); return x === 0 || x === 80 ? x : (Math.round(x * 100) % 50 === 25 ? (Math.floor(x * 10) % 2 === 0 ? Math.floor(x * 10) / 10 : Math.ceil(x * 10) / 10) : x); };   // ,25 e ,75 para o digito par

function csvFuncao(u, meses, fator) {
  const cols = [].concat(...meses.map((k) => Array.from({ length: 24 }, (_, j) => [NOMES[k], HH(12 + j)])));
  const L = [';' + cols.map((c) => c[0]).join(';'), 'Irrad;' + cols.map((c) => c[1]).join(';')];
  for (let g = 0; g <= 1200; g += 10) L.push(g + ';' + cols.map(() => String(grade(u, g) * (fator || 1))).join(';'));
  return '﻿' + L.join('\r\n') + '\r\n';
}
const M9DEZ = 0.8;
const fVale = (u, d, i) => fSint(u, irrPub(i)) * (u === 'M9' && d.slice(0, 7) === '2026-12' ? M9DEZ : 1);   // a funcao que o ONS aplica no dia
function linhasOns(ds, desvio) {
  const o = [];
  for (const d of ds) for (let i = 0; i < 48; i++) for (const u of US) {
    o.push({ nom_conjuntousina: 'Conj. Mauriti', id_ons: 'CEFMT' + u[1], din_instante: d + 'T' + HH(i) + ':00.000Z', val_irradianciaverificado: irrDe(i),
      flg_dadoirradianciainvalido: invalida(d, i) ? 1 : 0, val_geracaoreferencia: SOL(i) ? fVale(u, d, i) * (desvio || 1) : null, flg_geracaorestrita: restrita(d, i) ? 1 : 0 });
  }
  o.push({ nom_conjuntousina: 'Conj. Outro', id_ons: 'CEFMT1', din_instante: ds[0] + 'T12:00:00.000Z', val_irradianciaverificado: 999, flg_dadoirradianciainvalido: 0, val_geracaoreferencia: 1, flg_geracaorestrita: 0 });
  return o;
}
function cmp(ds, fator, furo) {
  const serie = [];
  for (const d of ds) for (let i = 0; i < 48; i++) {
    const x = { t: d + 'T' + HH(i) + ':00-03:00' };
    US.forEach((u, k) => { if (!(furo && furo.d === d && furo.i === i && furo.u === u)) x['w' + (k + 1)] = SOL(i) ? fVale(u, d, i) * RAZ[i % 3] * (fator || 1) / 2 : 0; });
    serie.push(x);
  }
  return { gerado: '2026-11-11T04:14:00.000Z', resolucao_min: 30, unidade: 'MWh por intervalo', rotulo_de_tempo: 'INICIO do intervalo', serie };
}
/* o esperado, pela formula do sintetico: so os dias dados, por usina */
function esperado(u, ds) {
  const rz = []; let restr = 0;
  for (const d of ds) for (let i = 13; i <= 35; i++) {
    if (invalida(d, i)) continue;
    const fv = fVale(u, d, i);
    if (restrita(d, i)) restr += fv / 2; else rz.push(RAZ[i % 3]);
  }
  rz.sort((a, b) => a - b);
  const k = rz.length % 2 ? rz[(rz.length - 1) / 2] : (rz[rz.length / 2 - 1] + rz[rz.length / 2]) / 2;
  return { livres: rz.length, k, acima: 100 * rz.filter((r) => r > 1).length / rz.length, efeito: restr * (k - 1), restr };
}
const perto = (pub, indep, casas) => typeof pub === 'number' && Math.abs(pub - indep) <= 0.5 * Math.pow(10, -casas) + 1e-9;   // a tolerancia sai das casas publicadas

/* ── o cenario em disco ── */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-fprod-'));
const P = (...a) => path.join(TMP, ...a);
const grava = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o)); };
const OUT = dias('2026-10', 1, 31), NOV10 = dias('2026-11', 1, 10), NOV30 = dias('2026-11', 1, 30), DEZ2 = dias('2026-12', 1, 2);
const FURO = { d: '2026-11-05', i: 20, u: 'M4' };
US.forEach((u) => grava(P('funcoes', CEG[u] + '_MAURITI ' + u[1] + '_20260930_20261001_Funcao.csv'), csvFuncao(u, u === 'M9' ? [10] : [10, 11, 12])));
grava(P('funcoes', CEG.M9 + '_MAURITI 9_20261029_20261101_Funcao.csv'), csvFuncao('M9', [11]));
grava(P('funcoes', '047041-4_BASDB1_20261029_20261101_Funcao.csv'), csvFuncao('M1', [11]));   // usina de outro conjunto na mesma pasta: a lista a ignora
fs.cpSync(P('funcoes'), P('funcoes_adulterada'), { recursive: true });
{ const p = P('funcoes_adulterada', CEG.M3 + '_MAURITI 3_20260930_20261001_Funcao.csv'); grava(p, fs.readFileSync(p, 'utf8').replace(/;0;/, ';0.5;')); }
grava(P('ons_nov11', '2026_10.json'), linhasOns(OUT)); grava(P('ons_nov11', '2026_11.json'), linhasOns(NOV10));
grava(P('ons_dez', '2026_11.json'), linhasOns(NOV30)); grava(P('ons_dez', '2026_12.json'), linhasOns(DEZ2));   // de proposito SEM outubro
grava(P('ons_desvio', '2026_11.json'), linhasOns(NOV30, 1.02)); grava(P('ons_desvio', '2026_12.json'), linhasOns(DEZ2, 1.02));   // a estimada deixou de ser a funcao
fs.cpSync(P('funcoes'), P('funcoes_dez'), { recursive: true });
grava(P('funcoes_dez', CEG.M9 + '_MAURITI 9_20261130_20261201_Funcao.csv'), csvFuncao('M9', [12], M9DEZ));
grava(P('d1', 'cmp_30min.json'), cmp(OUT.concat(NOV10), 1, FURO));

const arr4 = (x) => Math.round(x * 1e4) / 1e4;
let DEZ_CTL = null;   // o blob de dezembro do controle, o "no ar" do cenario 3c
function julga(dir, base) {
  const R = {}, L = require(path.join(dir, 'lib-fprod.js'));
  const lista = P('lista_' + path.basename(dir) + '.json');
  const roda = (env, script, args) => spawnSync(process.execPath, [path.join(dir, script || 'gen-fprod.js')].concat(args || []), { encoding: 'utf8',
    env: Object.assign({}, process.env, { DADOS_STORAGE: '', DADOS_SAS: '', FPROD_LISTA: lista, LOCAL_FUNCOES: P('funcoes') }, env) });
  const gera = (nome, env) => {
    const sai = P('sai_' + path.basename(dir) + '_' + nome); fs.rmSync(sai, { recursive: true, force: true }); fs.mkdirSync(sai, { recursive: true });
    const r = roda(Object.assign({ LOCAL_OUT_DIR: sai }, env)), f = path.join(sai, 'fprod.json'), b = fs.existsSync(f) ? fs.readFileSync(f) : null;
    return { status: r.status, log: r.stdout + r.stderr, gz: !!b && b[0] === 0x1f && b[1] === 0x8b, j: b ? JSON.parse(zlib.gunzipSync(b).toString('utf8')) : null };
  };
  /* 0 · a ferramenta da lista: 10 tabelas das usinas do conjunto, a de fora ignorada, os meses pela vigencia */
  const rl = roda({}, 'fprod-funcoes.js', ['lista', P('funcoes')]);
  const J = fs.existsSync(lista) ? JSON.parse(fs.readFileSync(lista, 'utf8')) : { tabelas: [] };
  const m9 = J.tabelas.filter((t) => t.usina === 'M9').map((t) => t.meses.join());
  R.okLista = rl.status === 0 && J.tabelas.length === 10 && m9.join('|') === '2026-10|2026-11' && J.tabelas.find((t) => t.usina === 'M1').meses.join() === '2026-10,2026-11,2026-12';

  /* 1 · os numeros como o Python os faz (valores de referencia calculados no Python 3.14 em 20/11/2026) */
  const AR = [[523.25, 1, 523.2], [523.75, 1, 523.8], [0.03125, 4, 0.0312], [2.675, 2, 2.67], [1.005, 2, 1.0], [-523.25, 1, -523.2], [100.05, 1, 100.0], [0.125, 2, 0.12],
    [0.375, 2, 0.38], [7.44, 2, 7.44], [1.23456789, 4, 1.2346], [0.5, 1, 0.5], [2.5, 1, 2.5], [1234.5678, 3, 1234.568], [0.28125, 4, 0.2812], [99.95, 1, 100.0]];
  R.okArred = AR.every(([x, n, e]) => L.arred(x, n) === e);
  R.okSoma = L.soma(Array(10).fill(0.1)) === 1.0 && L.soma([1e16, 1.0, -1e16]) === 1.0 && L.soma([0.1, 0.2, 0.3, -0.6]) === 2.7755575615628914e-17;
  const Fm = L.leFuncao(csvFuncao('M1', [10]))[10];
  R.okInterp = Math.abs(L.fOns(Fm, '12:00', 525) - CAP.M1 * 525 / 1250) < 1e-9 && L.fOns(Fm, '12:00', 1300) === L.fOns(Fm, '12:00', 1200) && L.fOns(Fm, '03:00', 500) === null && L.fOns(Fm, '12:00', null) === null;
  /* o parquet do ONS entrega o instante como data marcada UTC: a hora que vale e a escrita, nao a convertida */
  const O1 = L.leOns([{ nom_conjuntousina: 'Conj. Mauriti', id_ons: 'CEFMT1', din_instante: new Date('2026-10-01T06:30:00.000Z'), val_irradianciaverificado: 200, flg_dadoirradianciainvalido: 0, val_geracaoestimada: null, flg_geracaorestrita: 1 }]);
  R.okUtc = O1.size === 1 && O1.has('M1|2026-10-01 06:30') && O1.get('M1|2026-10-01 06:30').restrita === '1' && O1.get('M1|2026-10-01 06:30').ge === null;
  let recusa = false; try { L.leOns([{ nom_conjuntousina: 'Conj. Mauriti', id_ons: 'CEFMT1', din_instante: '2026-10-01 06:30:00', val_irradianciaverificado: 200, flg_dadoirradianciainvalido: 0, val_geracaoreferencia: 1, flg_geracaorestrita: 'talvez' }]); } catch (e) { recusa = true; }
  R.okMarca = recusa;

  /* 2 · primeira rodada, em 11/11: outubro inteiro, novembro ate o dia 10 com o dia 05 incompleto numa usina */
  const A = gera('s1', { AGORA: '2026-11-11T18:00:00Z', LOCAL_DIR: P('d1'), LOCAL_ONS: P('ons_nov11') }), a = A.j;
  const bo = a && a.meses['2026-10'], bn = a && a.meses['2026-11'], nov9 = NOV10.filter((d) => d !== FURO.d);
  R.okPrimeira = A.status === 0 && A.gz && !!a && a.versao === 2 && Object.keys(a.meses).join() === '2026-10,2026-11' && /primeira rodada/.test(A.log);
  R.okDiaCompleto = !!bo && !!bn && bo.dias === 31 && bo.parcial === false && bo.dias_fora.length === 0 && bn.de === '2026-11-01' && bn.ate === '2026-11-10' && bn.dias === 9 && bn.parcial === true && bn.dias_fora.join() === FURO.d;
  const casos = [['2026-10', 'M1', OUT], ['2026-10', 'M9', OUT], ['2026-11', 'M9', nov9], ['2026-11', 'M4', nov9]];
  const X = (m, u) => (a && a.meses[m] ? a.meses[m].usinas[u] : {}), E = (c) => esperado(c[1], c[2]);
  R.okLivres = !!a && casos.every((c) => X(c[0], c[1]).livres === E(c).livres && (X(c[0], c[1]).dispersao || []).length === E(c).livres);
  R.okMediana = !!a && casos.every((c) => perto(X(c[0], c[1]).razao_mediana, E(c).k, 4)) && X('2026-10', 'M1').razao_mediana === 1.1;
  R.okAcima = !!a && casos.every((c) => perto(X(c[0], c[1]).acima_pct, E(c).acima, 1));
  R.okEfeito = !!a && casos.every((c) => perto(X(c[0], c[1]).efeito_mwh, E(c).efeito, 2) && perto(X(c[0], c[1]).ref_restritas_mwh, E(c).restr, 2)) && X('2026-10', 'M1').efeito_mwh > 1;
  const disp = X('2026-10', 'M1').dispersao || [];
  R.okIrrMin = disp.length > 0 && disp.every((p) => p[0] >= 100) && !disp.some((p) => p[3].slice(11) === '06:00');
  R.okInvalida = disp.length > 0 && !disp.some((p) => p[3] === '2026-10-02 07:00') && disp.some((p) => p[3] === '2026-10-03 07:00');
  R.okArredIrr = disp.length > 0 && disp[0][0] === 150.2 && disp[0][3] === '2026-10-01 06:30' && disp[1][0] === 187.8;
  R.okMedicaoX2 = disp.length > 0 && perto(disp[0][1], fSint('M1', 150.2) * RAZ[13 % 3], 3) && perto(disp[0][2], fSint('M1', 150.2), 3);
  R.okPublicacoes = !!a && JSON.stringify(a.publicacoes) === JSON.stringify({ _demais: [{ publicada: '2026-09-30', de: '2026-10-01', ate: '2026-12-31' }],
    M9: [{ publicada: '2026-09-30', de: '2026-10-01', ate: '2026-10-31' }, { publicada: '2026-10-29', de: '2026-11-01', ate: '2026-11-30' }] });
  R.okTabela = !!bo && Object.keys(bo.funcoes.M1).length === 24 && bo.funcoes.M1['12:00'].length === 121 && bo.funcoes.M1['12:00'][100] === grade('M1', 1000) && X('2026-10', 'M1').por_mw_1000 === 0.8 && X('2026-10', 'M1').funcao_max_pct_cap === 96;

  /* o blob "no ar" dos cenarios seguintes e sempre o do CONTROLE (o plantio nao escolhe o seu passado) */
  const ant = base || a;
  if (ant) {
    const g = JSON.parse(JSON.stringify(ant)); g.meses['2026-10'].sentinela = 'gravado em novembro';
    grava(P('d_dez', 'fprod.json'), g); grava(P('d_dez', 'cmp_30min.json'), cmp(NOV30.concat(DEZ2), 1));
    grava(P('d_curto', 'fprod.json'), ant); grava(P('d_curto', 'cmp_30min.json'), cmp(OUT.concat(dias('2026-11', 1, 4)), 1));
    grava(P('d_v1', 'fprod.json'), { versao: 1, mes: '2026-10', usinas: {} }); grava(P('d_v1', 'cmp_30min.json'), cmp(OUT.concat(NOV10), 1, FURO));
    grava(P('d_3x', 'cmp_30min.json'), cmp(OUT.concat(NOV10), 3));
  }
  /* 3 · em 03/12: outubro sai da janela e fica como esta gravado (a fonte nem e pedida); novembro fecha; dezembro entra, com o M9 pela
     estimada do ONS (nao ha tabela dele) e a pendencia dita */
  const B = gera('s2', { AGORA: '2026-12-03T18:00:00Z', LOCAL_DIR: P('d_dez'), LOCAL_ONS: P('ons_dez') }), b = B.j;
  if (!DEZ_CTL) DEZ_CTL = b;
  grava(P('d_fev', 'fprod.json'), DEZ_CTL || {}); grava(P('d_fev', 'cmp_30min.json'), cmp(NOV30.concat(DEZ2), 1));
  R.okMantido = B.status === 0 && !!b && JSON.stringify(b.meses['2026-10']) === JSON.stringify(JSON.parse(fs.readFileSync(P('d_dez', 'fprod.json'), 'utf8')).meses['2026-10']) && b.retidos.length === 0;
  R.okFechaMes = !!b && !!b.meses['2026-11'] && b.meses['2026-11'].dias === 30 && b.meses['2026-11'].parcial === false && b.meses['2026-11'].ate === '2026-11-30';
  const bd = b && b.meses['2026-12'], d9 = bd ? bd.usinas.M9 : {}, e9 = esperado('M9', DEZ2);
  R.okSemTabela = !!bd && bd.dias === 2 && bd.parcial === true && bd.sem_tabela.join() === 'M9' && d9.livres === e9.livres && perto(d9.razao_mediana, e9.k, 4) && perto(d9.efeito_mwh, e9.efeito, 2) && d9.efeito_mwh > 0.1;
  R.okSemCurva = !!bd && !('M9' in bd.funcoes) && d9.funcao_max_pct_cap === null && d9.por_mw_1000 === null && d9.ref_sobre_funcao === null && bd.funcoes.M1['12:00'].length === 121 && bd.usinas.M1.por_mw_1000 === 0.8 && b.meses['2026-11'].sem_tabela.length === 0;
  R.okPendente = B.status === 0 && !!b && JSON.stringify(b.pendente_tabela) === JSON.stringify([{ mes: '2026-12', usinas: ['M9'] }]) && /PENDENTE-HUMANO .*2026-12 \(M9\)/.test(B.log);
  /* 3b · a estimada do ONS deixa de ser a funcao nas usinas com tabela: novembro (so tabela) sai, dezembro fica fora e a rodada diz */
  const H = gera('s2b', { AGORA: '2026-12-03T18:00:00Z', LOCAL_DIR: P('d_dez'), LOCAL_ONS: P('ons_desvio') }), h = H.j;
  R.okPremissa = H.status === 0 && !!h && !('2026-12' in h.meses) && h.meses['2026-11'].dias === 30 && /::warning::2026-12: FORA, sem a tabela de M9/.test(H.log);
  /* 3c · em fevereiro a tabela do M9 de dezembro chega: dezembro, ja fora da janela, e refeito com ela; outubro continua como gravado */
  const lista0 = fs.existsSync(lista) ? fs.readFileSync(lista) : null;
  const rn = roda({}, 'fprod-funcoes.js', ['lista', P('funcoes_dez')]);
  const K = gera('s2c', { AGORA: '2027-02-03T18:00:00Z', LOCAL_DIR: P('d_fev'), LOCAL_ONS: P('ons_dez'), LOCAL_FUNCOES: P('funcoes_dez') }), kd = K.j && K.j.meses['2026-12'];
  R.okChegou = rn.status === 0 && K.status === 0 && !!kd && kd.sem_tabela.length === 0 && kd.usinas.M9.por_mw_1000 === arr4(0.8 * M9DEZ) && perto(kd.usinas.M9.razao_mediana, e9.k, 4) && K.j.meses['2026-10'].sentinela === 'gravado em novembro';
  if (lista0) fs.writeFileSync(lista, lista0);
  /* 4 · as fontes encolhem (a medicao so traz 4 dias de novembro e o blob tem 9): fica o gravado, e a rodada diz */
  const C = gera('s3', { AGORA: '2026-11-11T18:00:00Z', LOCAL_DIR: P('d_curto'), LOCAL_ONS: P('ons_nov11') }), c = C.j;
  R.okRetido = C.status === 0 && !!c && !!ant && JSON.stringify(c.meses['2026-11']) === JSON.stringify(ant.meses['2026-11']) && JSON.stringify(c.retidos) === JSON.stringify([{ mes: '2026-11', dias_gravados: 9, dias_agora: 4 }]) && /::warning::2026-11: RETIDO/.test(C.log);
  /* 5 · o que tem de parar SEM gravar */
  const D = gera('s4', { AGORA: '2026-11-11T18:00:00Z', LOCAL_DIR: P('d1'), LOCAL_ONS: P('ons_nov11'), LOCAL_FUNCOES: P('funcoes_adulterada') });
  R.okSha = D.status !== 0 && D.j === null && /nao e o da lista/.test(D.log);
  const F = gera('s5', { AGORA: '2026-11-11T18:00:00Z', LOCAL_DIR: P('d_3x'), LOCAL_ONS: P('ons_nov11') });
  R.okFecha = F.status !== 0 && F.j === null && /RECUSADO/.test(F.log);
  const G = gera('s6', { AGORA: '2026-11-11T18:00:00Z', LOCAL_DIR: P('d_v1'), LOCAL_ONS: P('ons_nov11') });
  R.okVersao = G.status !== 0 && G.j === null && /versao 2/.test(G.log);
  return { R, a };
}

function copia(nome, trocas) {
  const dir = P('codigo_' + nome); fs.mkdirSync(dir, { recursive: true });
  for (const f of FONTES) {
    let t = fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
    for (const [arq, de, para] of trocas || []) {
      if (arq !== f) continue;
      if (t.split(de).length !== 2) throw new Error('plantio "' + nome + '": o trecho nao casou exatamente 1 vez em ' + f + ': ' + de.slice(0, 60));
      const novo = t.replace(de, () => para);
      if (novo === t) throw new Error('plantio "' + nome + '" nao mudou o codigo');
      t = novo;
    }
    fs.writeFileSync(path.join(dir, f), t);
  }
  return dir;
}

const CONTROLES = 29;   // quantos casos o controle julga: menos que isto e suite que parou no meio
const PLANTIOS = [
  ['metade exata para cima (toFixed)', [['lib-fprod.js', "if (n > 0 && /^50*$/.test(exato.slice(p))) {", 'if (false) {']], 'okArred'],
  ['a irradiancia arredondada para cima muda o ponto', [['lib-fprod.js', "irr: irr === null ? null : arred(irr, 1)", 'irr: irr === null ? null : Number(irr.toFixed(1))']], 'okArredIrr'],
  ['restricao ignorada: tudo vira semi-hora livre', [['lib-fprod.js', "if (x.restrita === '0' && w > 0.5 && fv > 0.5) {", 'if (w > 0.5 && fv > 0.5) {']], 'okLivres'],
  ['sem o piso de 100 W/m2', [['lib-fprod.js', 'x.irr < 100 ||', 'x.irr < 0 ||']], 'okIrrMin'],
  ['medida invalida entra', [['lib-fprod.js', "|| x.inv !== '0') continue;", ') continue;']], 'okInvalida'],
  ['dia incompleto entra', [['lib-fprod.js', 'UU.every((u) => HORAS.every((h) =>', 'UU.some((u) => HORAS.some((h) =>']], 'okDiaCompleto'],
  ['instante do ONS convertido para a hora local', [['lib-fprod.js', "return d.toISOString().slice(0, 16).replace('T', ' ');", "return new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ');"]], 'okUtc'],
  ['marca de restricao desconhecida vira "sem restricao"', [['lib-fprod.js', "throw new Error(campo + ' com valor desconhecido: ' + JSON.stringify(v));", "return '0';"]], 'okMarca'],
  ['media no lugar da mediana', [['lib-fprod.js', 'const k = mediana(rz), tab', 'const k = rz.length ? soma(rz) / rz.length : null, tab']], 'okMediana'],
  ['medicao em MWh por intervalo usada como MW', [['lib-fprod.js', "W.set('M' + n + '|' + ts, v * 2);", "W.set('M' + n + '|' + ts, v);"]], 'okMedicaoX2'],
  ['efeito sem a referencia das restritas', [['lib-fprod.js', "} else if (x.restrita === '1') restr += fv / 2;", "} else if (x.restrita === '1') restr += 0;"]], 'okEfeito'],
  ['usina sem tabela ganha a tabela de outro mes', [['lib-fprod.js', 'const tb = T[u] && T[u][mes],', 'const tb = T[u][mes] || T[u][Object.keys(T[u]).sort().pop()],'],
    ['lib-fprod.js', "if (f || x.funcao_max_pct_cap !== null || x.por_mw_1000 !== null) erro(", 'if (false) erro(']], 'okSemTabela'],
  ['a curva de outro mes na usina sem tabela', [['lib-fprod.js', 'if (sem.indexOf(u) < 0) funcoes[u] = tabela(T[u][m].F);', 'funcoes[u] = tabela((T[u][m] || T[u][Object.keys(T[u]).sort().pop()]).F);'],
    ['lib-fprod.js', "if (f || x.funcao_max_pct_cap !== null || x.por_mw_1000 !== null) erro(", 'if (false) erro(']], 'okSemCurva'],
  ['a falta da tabela calada', [['lib-fprod.js', 'if (falta[m].length) pendente.push(', 'if (false) pendente.push(']], 'okPendente'],
  ['a estimada usada sem conferir a igualdade', [['lib-fprod.js', '      if (!pr.vale) {', '      if (false) {']], 'okPremissa'],
  ['a tabela que chega nao refaz o mes', [['lib-fprod.js', ' || !ja[m] || chegou(m));', ' || !ja[m]);']], 'okChegou'],
  ['fontes que encolhem regravam por cima', [['lib-fprod.js', 'if (ja[m] && dias.length < ja[m].dias) {', 'if (false) {']], 'okRetido'],
  ['mes fora da janela e refeito sem a fonte', [['lib-fprod.js', 'const refaz = cobertos.filter((m) => m === corrente || m === mesAnterior(corrente) || !ja[m] || chegou(m));', 'const refaz = cobertos.slice();']], 'okMantido'],
  ['tabela com outro conteudo aceita', [['lib-fprod.js', 'if (sha256(b) !== t.sha256) throw', 'if (false) throw']], 'okSha'],
  ['guarda de fechamento calada', [['lib-fprod.js', '  confere(saida);\n  return { saida, relato, plano: P };', '  return { saida, relato, plano: P };']], 'okFecha'],
  ['blob de outra versao regravado por cima', [['lib-fprod.js', 'if (E.anterior && (E.anterior.versao !== 2 || !E.anterior.meses)) throw', 'if (false) throw']], 'okVersao'],
  ['a lista pega usina de outro conjunto', [['fprod-funcoes.js', 'const usinaDoCeg = (c) => L.UU.find((u) => L.CEG[u] === c) || null;', "const usinaDoCeg = (c) => L.UU.find((u) => L.CEG[u] === c) || 'M1';"]], 'okLista'],
  ['o gerador grava antes de a regra fechar', [['gen-fprod.js', "  const { saida, relato } = L.compoe({ lista, textos, ons, cmp: JSON.parse(cmpB.toString('utf8')), anterior, agoraMs });\n  const bytes = await escreve(saida);",
    "  await escreve({ versao: 2, meses: {} });\n  const { saida, relato } = L.compoe({ lista, textos, ons, cmp: JSON.parse(cmpB.toString('utf8')), anterior, agoraMs });\n  const bytes = await escreve(saida);"]], 'okFecha'],
];

let falhas = 0;
try {
  const ctl = julga(copia('controle'));
  const nomes = Object.keys(ctl.R);
  console.log('controle · ' + nomes.length + ' casos');
  for (const n of nomes) { console.log((ctl.R[n] ? '  ok    ' : '  FALHA ') + n); if (!ctl.R[n]) falhas++; }
  if (nomes.length !== CONTROLES) { console.log('  FALHA a suite julgou ' + nomes.length + ' casos e devia julgar ' + CONTROLES); falhas++; }
  if (!falhas) {
    console.log('plantios · cada um tem de reprovar no caso nomeado');
    for (const [nome, trocas, caso] of PLANTIOS) {
      let r; try { r = julga(copia('p' + PLANTIOS.findIndex((p) => p[0] === nome), trocas), ctl.a).R; } catch (e) { r = null; console.log('  FALHA ' + nome + ': o plantio derrubou o ensaio em vez de reprovar (' + e.message + ')'); falhas++; continue; }
      if (!(caso in r)) { console.log('  FALHA ' + nome + ': o caso ' + caso + ' nao existe'); falhas++; continue; }
      const outros = Object.keys(r).filter((k) => !r[k] && k !== caso);
      console.log((r[caso] === false ? '  ok    ' : '  FALHA ') + nome + ' -> ' + (r[caso] === false ? 'reprova em ' + caso : 'PASSOU em ' + caso) + (outros.length ? ' (e em ' + outros.join(', ') + ')' : ''));
      if (r[caso] !== false) falhas++;
    }
  }
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(falhas ? '\nREPROVADO: ' + falhas + ' falha(s)' : '\nAPROVADO: ' + CONTROLES + ' casos e ' + PLANTIOS.length + ' plantios');
process.exit(falhas ? 1 : 0);
