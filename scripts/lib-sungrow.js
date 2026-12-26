'use strict';
/*
 * lib-sungrow.js — le os CSV do logger Sungrow (zips do container `sungrow-raw`) e reduz cada aparelho a um resumo por dia.
 *
 * Quatro tipos de aparelho, reconhecidos pelo CABECALHO (o nome do arquivo so diz o numero de serie ou o endereco):
 *   inversor  SG350HX, 179 colunas: energia, potencias, temperatura, isolacao, estados, falhas, MPPT e strings
 *   pid       caixa PID (tipo 8510), 9 colunas: impedancia de isolamento CA, tensao e corrente de saida, temperatura,
 *             alarme, falha, estado. Duas por eletrocentro, no logger proprio da pasta `PID 100`
 *   estacao   o proprio logger, 81 colunas: potencia e setpoint do arranjo, inversores na rede, PT100
 *   io        modulo de E/S (tipo 8405): estados digitais. Lido e descartado neste lote
 *
 * 🔴 COLUNA PELO NOME, NUNCA PELA POSICAO. O cabecalho tem nomes repetidos ("Potência ativa total" aparece duas vezes no
 *    inversor, a segunda sempre zero), entao o nome vem com a OCORRENCIA. Mudar a ordem das colunas no logger nao muda o
 *    que se le; mudar o NOME estoura com o nome que faltou.
 * 🔴 ESCALAS, medidas em 03/10/2026 contra o export do SCADA no mesmo inversor e instante (14.256 pares, razao mediana
 *    1,0000): energia em 0,1 kWh; potencia em W; temperatura em 0,1 °C; eficiencia em 0,01 %; tensao do barramento e
 *    negativo-terra em 0,1 V; potencia nominal em 0,1 kW; isolacao em kΩ; setpoint do arranjo em 0,1 kW; taxa em ‰.
 * ⚠️ LEITURA-SENTINELA: 65535, 32767, 2147483647 e 4294967295 sao "sem leitura" no registro do logger, e viram nulo.
 */
const { energiaDoDia, passosDoDia } = require('./lib-contador-dia.js');

const SENT = new Set([65535, 32767, 2147483647, 4294967295, -32768]);
const num = (s) => { const t = String(s == null ? '' : s).trim(); if (!t) return null; const n = Number(t);
  return Number.isFinite(n) && !SENT.has(n) ? n : null; };
const med = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
const r = (x, k) => (x == null ? null : Math.round(x * 10 ** k) / 10 ** k);

function le(texto) {
  const L = String(texto).replace(/^\uFEFF/, '').split(/\r?\n/);
  const cab = L[0].split(',').map((x) => x.trim());
  const linhas = [];
  for (let i = 1; i < L.length; i += 1) {
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(L[i])) continue;
    const v = L[i].split(',');
    if (v[0].slice(0, 4) < '2020') continue;                 // os CSV vazios de jan-mar vem com carimbo de 1969
    linhas.push(v);
  }
  return { cab, linhas };
}

// indice da k-esima coluna com esse nome (k a partir de 0); -1 se nao existe
const col = (cab, nome, k) => { let n = -1; for (let i = 0; i < cab.length; i += 1) if (cab[i] === nome && ++n === (k || 0)) return i; return -1; };
const exige = (cab, nome, k, onde) => { const i = col(cab, nome, k); if (i < 0) throw new Error(onde + ': coluna "' + nome + '" ausente'); return i; };

function tipo(cab) {
  if (col(cab, 'Geração total') >= 0 && col(cab, 'Tensão MPPT1') >= 0) return 'inversor';
  if (col(cab, 'Impedância de isolamento AC(kΩ)') >= 0) return 'pid';
  if (col(cab, 'Utilização da CPU') >= 0) return 'estacao';
  if (col(cab, 'Status de DI 1') >= 0) return 'io';
  return null;
}

const porDia = (linhas) => { const m = new Map(); for (const v of linhas) { const d = v[0].slice(0, 10);
  (m.get(d) || m.set(d, []).get(d)).push(v); } for (const a of m.values()) a.sort((x, y) => (x[0] < y[0] ? -1 : 1)); return m; };
const conta = (vals) => { const o = {}; for (const x of vals) if (x != null) o[x] = (o[x] || 0) + 1; return o; };
const hhmm = (v) => v[0].slice(11, 16);

/* ------------------------------------------------------------ inversor ---------------------------------------------- */
/* 🔴 A TENSAO DE CADA MPPT contra os IRMAOS do mesmo inversor, no mesmo instante (lote 5, 05/10/2026). O logger tem uma
   coluna "Tensão na corda N" por string, mas ela REPETE a tensao do MPPT (strings 1 e 2 = MPPT1, 3 e 4 = MPPT2...): a
   tensao medida e a do MPPT, 12 por inversor, duas strings em paralelo em cada. Medido em 90 dias de cinco eletrocentros
   (M5/TS1, M6/TS6, M7/TS1, M8/TS5, M9/TS1): so nos instantes SEM limitacao de potencia, com o inversor acima de 150 kW e
   o MPPT acima de 3 A, a razao fica entre 0,984 e 1,020 (p01 a p99) e muda 0,1 a 0,2 % de um dia para outro; um modulo a
   menos numa string de 29 e -3,4 % (M9/TS1: dois MPPT a 0,967 e 0,968 por 76 dias, com a corrente igual a dos irmaos).
   Com limitacao o rastreador sai do ponto de maxima potencia e a razao espalha (1.137 a 1.224 V num inversor limitado do
   M8/TS5 ao meio-dia de 29/09): esses instantes ficam fora. Escalas: tensao em 0,1 V, corrente do MPPT em 0,1 A */
const MPPT = { n: 12, p_min_w: 150000, i_min: 30, amostras: 6 };
// coluna de MPPT faltando ESTOURA com o nome, como as outras do inversor: cabecalho renomeado nao pode virar produto vazio
function mpptDoDia(cab, L, onde) {
  const cv = [], ci = [];
  for (let k = 1; k <= MPPT.n; k += 1) { cv.push(exige(cab, 'Tensão MPPT' + k, 0, onde)); ci.push(exige(cab, 'Corrente MPPT' + k, 0, onde)); }
  const cp = exige(cab, 'Potência ativa total', 0, onde), cl = exige(cab, 'Modo de potência limitada', 0, onde);
  const rs = [], is = [], vs = [];
  for (const v of L) {
    if ((num(v[cp]) || 0) <= MPPT.p_min_w || num(v[cl]) !== 0) continue;
    const V = cv.map((c, k) => { const x = num(v[c]), i = num(v[ci[k]]); return x != null && i != null && i > MPPT.i_min ? x : null; });
    const ok = V.filter((x) => x != null);
    if (ok.length < 2) continue;                              // sem irmao nao ha comparacao
    const mv = med(ok), mi = med(ci.map((c, k) => (V[k] == null ? null : num(v[c]))));
    rs.push(V.map((x) => (x == null ? null : x / mv))); is.push(ci.map((c, k) => (V[k] == null ? null : num(v[c]) / mi))); vs.push(mv / 10);
  }
  if (rs.length < MPPT.amostras) return null;
  // MPPT com poucas amostras julgadas no dia (vazio, ou acima de 3 A so em instantes soltos) fica nulo, nao vira razao
  const porM = (a, k) => { const z = a.map((x) => x[k]).filter((x) => x != null); return z.length >= MPPT.amostras ? med(z) : null; };
  return { n: rs.length, v: r(med(vs), 1), r: Array.from({ length: MPPT.n }, (_, k) => r(porM(rs, k), 4)), i: Array.from({ length: MPPT.n }, (_, k) => r(porM(is, k), 3)) };
}

function diaInversor(cab, linhas, onde) {
  const c = {
    vida: exige(cab, 'Geração total', 0, onde), diaria: exige(cab, 'Geração de energia ao longo do dia', 0, onde),
    p: exige(cab, 'Potência ativa total', 0, onde), pdc: exige(cab, 'Potência CC total', 0, onde),
    t: exige(cab, 'Temperatura de ar interna', 0, onde), iso: exige(cab, 'Impedância paralela em relação à terra', 0, onde),
    ef: exige(cab, 'Eficiência do inversor', 0, onde), lim: exige(cab, 'Modo de potência limitada', 0, onde),
    st: exige(cab, 'Status de operação do inversor', 0, onde), falha: exige(cab, 'Código de falha', 0, onde),
    pidSt: exige(cab, 'Estado de trabalho PID', 0, onde), pidF: exige(cab, 'Código de falha PID', 0, onde),
    vbus: exige(cab, 'Tensão do barramento', 0, onde), vneg: exige(cab, 'Tensão de pólo negativo / terra', 0, onde),
    hop: exige(cab, 'Tempo de operação diário', 0, onde), nom: exige(cab, 'Potência ativa nominal', 0, onde),
  };
  const out = [];
  for (const [d, L] of porDia(linhas)) {
    const g = (i, k) => L.map((v) => { const x = num(v[i]); return x == null ? null : x * k; });
    const inst = L.map((v) => v[0]);
    const P = g(c.p, 0.001), PDC = g(c.pdc, 0.001);
    const ger = P.map((x) => x != null && x > 1);              // gerando: mais de 1 kW
    const so = (a) => a.filter((x, i) => ger[i]);
    const iGer = ger.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
    const e = energiaDoDia(g(c.vida, 0.1), inst, g(c.diaria, 0.1));
    const ef = g(c.ef, 0.01).filter((x, i) => P[i] != null && P[i] > 50);
    const vida = g(c.vida, 0.1).filter((x) => x != null);
    out.push({
      d, n: L.length,
      t0: hhmm(L[0]), t1: hhmm(L[L.length - 1]),               // primeira e ultima amostra: provam (ou nao) o dia inteiro
      e: r(e, 2),                                               // kWh, a subida do contador de vida (lib-contador-dia)
      vida: vida.length ? r(vida[vida.length - 1], 1) : null,   // contador de vida no fim do dia: identifica o inversor
      p_max: r(Math.max(...P.filter((x) => x != null), 0), 2),
      pdc_max: r(Math.max(...PDC.filter((x) => x != null), 0), 2),
      // a energia CC do dia (sg-frota-dia, 14/10/2026): a potencia CC de 5 min x 5/60 h, kWh; so e comparavel a CA no dia inteiro
      ecc: r(PDC.reduce((t, x) => (x != null && x > 0 ? t + x * 5 / 60 : t), 0), 2),
      // e a CA integrada DA MESMA FORMA (potencia CA de 5 min x 5/60 h): a razao CA/CC so faz sentido com os dois lados pelo mesmo metodo
      eca: r(P.reduce((t, x) => (x != null && x > 0 ? t + x * 5 / 60 : t), 0), 2),
      t_max: r(Math.max(...g(c.t, 0.1).filter((x) => x != null), -99), 1),
      t_med: r(med(so(g(c.t, 0.1))), 1),
      iso_min: r(Math.min(...so(g(c.iso, 1)).filter((x) => x != null && x > 0), 1e9), 0),
      ef_med: r(med(ef), 2),
      vbus_max: r(Math.max(...g(c.vbus, 0.1).filter((x) => x != null), 0), 1),
      vneg_min: r(Math.min(...g(c.vneg, 0.1).filter((x) => x != null), 0), 1),
      h_op: Math.max(...g(c.hop, 1).filter((x) => x != null), 0),
      ini: iGer.length ? hhmm(L[iGer[0]]) : null, fim: iGer.length ? hhmm(L[iGer[iGer.length - 1]]) : null,
      lim_pct: iGer.length ? r(100 * iGer.filter((i) => num(L[i][c.lim]) !== 0 && num(L[i][c.lim]) != null).length / iGer.length, 1) : null,
      nom: r(med(g(c.nom, 0.1)), 1),
      st: conta(L.map((v) => num(v[c.st]))),
      falha: conta(L.map((v) => num(v[c.falha])).filter((x) => x)),
      pid_st: conta(L.map((v) => num(v[c.pidSt]))),
      pid_falha: conta(L.map((v) => num(v[c.pidF])).filter((x) => x)),
    });
    const o = out[out.length - 1];
    if (o.iso_min === 1e9) o.iso_min = null;
    if (o.t_max === -99) o.t_max = null;
    // a potencia de 5 min (kW, uma casa), so para provar a qual TS o logger pertence; o gerador a separa do resumo
    o._p = {}; L.forEach((v, i) => { if (P[i] != null) o._p[hhmm(v)] = Math.round(P[i] * 10) / 10; });
    // a tensao dos MPPT do dia (campo de trabalho: o gerador o separa do resumo, como a potencia)
    o._mppt = mpptDoDia(cab, L, onde);
  }
  return out;
}

/* ------------------------------------------------------------ PID -------------------------------------------------- */
const PID_COLS = { iso: 'Impedância de isolamento AC(kΩ)', v: 'Tensão de saída de potência(V)', i: 'Corrente de saída de potência(mA)',
  t: 'Temperatura interna da máquina(℃)', al: 'Estado de alarme', fa: 'Status de falha', st: 'Status' };
function seriePid(cab, linhas, onde) {
  const c = {}; for (const [k, n] of Object.entries(PID_COLS)) c[k] = exige(cab, n, 0, onde);
  return linhas.map((v) => ({ t: v[0].slice(0, 16), iso: num(v[c.iso]), v: num(v[c.v]), i: num(v[c.i]), temp: num(v[c.t]),
    al: num(v[c.al]), fa: num(v[c.fa]), st: num(v[c.st]) }));
}
function diaPid(serie) {
  const m = new Map(); for (const x of serie) { const d = x.t.slice(0, 10); (m.get(d) || m.set(d, []).get(d)).push(x); }
  const out = [];
  for (const [d, L] of m) {
    const vv = (k) => L.map((x) => x[k]).filter((x) => x != null);
    const iso = vv('iso').filter((x) => x > 0);
    /* 🔴 SEM "MINUTOS COM TENSAO" (esquema 2, 03/10/2026). A primeira versao contava toda amostra com v > 0, e a caixa
       parada le 1 a 2 V: o M1/TS5/6 somou 66.035 minutos em 90 dias com maximo de 2 V. A recuperacao de PID poe 500 Vdc
       entre string e terra (manual do usuario do SG350HX, cap. 2, p. 13-14, "por padrao"); um limiar entre os dois seria
       escolhido, nao lido. Fica a tensao MAXIMA do dia, que e medida */
    out.push({ d, n: L.length, iso_min: iso.length ? Math.min(...iso) : null, iso_med: med(iso),
      v_max: Math.max(...vv('v'), 0), i_max: Math.max(...vv('i'), 0), t_max: Math.max(...vv('temp'), -99),
      alarme: conta(L.map((x) => x.al).filter((x) => x)), falha: conta(L.map((x) => x.fa).filter((x) => x)),
      st: conta(L.map((x) => x.st)) });
    if (out[out.length - 1].t_max === -99) out[out.length - 1].t_max = null;
  }
  return out;
}

/* ------------------------------------------------------------ codigos de falha ------------------------------------- */
/* 🔴 O DICIONARIO E A TABELA DO FABRICANTE, nao uma leitura nossa: manual do usuario do SG350HX, secao 8.1 ("Codigo de
   falha / Nome da falha / Medidas corretivas"), p. 105 a 113. Duas classificacoes saem do proprio texto do manual:
   - tipo: 'alarme' quando o nome comeca com "Alarme" (o inversor pode continuar operando); senao 'falha' (o inversor
     para e desconecta o rele CA, tabela 7-2);
   - origem: 'rede' nos codigos cuja medida corretiva comeca por "o inversor e reconectado a rede depois que ela retorna
     ao estado normal" (sobre e subtensao, sobre e subfrequencia, ilhamento, rede anormal, desequilibrio); senao
     'equipamento'.
   As chaves (`fam`) sao neutras; o nome de tela sai da consulta do painel. Codigo fora da tabela: 'fora_manual'.
   ⚠️ O MANUAL SE SOBREPOE EM UM CODIGO: o 208 esta escrito por extenso em "Conexao reversa" (28, 29, 208, 212, 448-479) e
   cai dentro da faixa 200-211 de "Falha do sistema". Vale a citacao por extenso, que vem primeiro nesta lista.
   Nas familias por string, o manual da a string de cada codigo (532 = string 1) */
const FAIXAS = [
  ['sobretensao_rede', 'falha', 'rede', [[2, 3], [14, 15]]],
  ['subtensao_rede', 'falha', 'rede', [[4, 5]]],
  ['sobrefrequencia_rede', 'falha', 'rede', [[8, 8]]],
  ['subfrequencia_rede', 'falha', 'rede', [[9, 9]]],
  ['ilhamento', 'falha', 'rede', [[10, 10]]],
  ['fuga_corrente', 'falha', 'equipamento', [[12, 12]]],
  ['rede_anormal', 'falha', 'rede', [[13, 13]]],
  ['desequilibrio_rede', 'falha', 'rede', [[17, 17]]],
  ['conexao_reversa', 'falha', 'equipamento', [[28, 29], [208, 208], [212, 212], [448, 479]]],
  ['reversa_fv', 'alarme', 'equipamento', [[532, 547], [564, 579]], (c) => (c <= 547 ? c - 531 : c - 547)],
  ['entrada_anormal', 'alarme', 'equipamento', [[548, 563], [580, 595]], (c) => (c <= 563 ? c - 547 : c - 563)],
  ['temperatura_alta', 'falha', 'equipamento', [[37, 37]]],
  ['temperatura_baixa', 'falha', 'equipamento', [[43, 43]]],
  ['isolacao_baixa', 'falha', 'equipamento', [[39, 39]]],
  ['cabo_aterramento', 'falha', 'equipamento', [[106, 106]]],
  ['arco_eletrico', 'falha', 'equipamento', [[88, 88]]],
  ['medidor_reverso', 'alarme', 'equipamento', [[84, 84]]],
  ['medidor_comunicacao', 'alarme', 'equipamento', [[514, 514]]],
  ['conflito_rede', 'falha', 'equipamento', [[323, 323]]],
  ['comunicacao_paralela', 'alarme', 'equipamento', [[75, 75]]],
  ['falha_sistema', 'falha', 'equipamento', [[7, 7], [11, 11], [16, 16], [19, 25], [30, 34], [36, 36], [38, 38], [40, 42], [44, 50],
    [52, 58], [60, 69], [85, 85], [87, 87], [92, 93], [100, 105], [107, 114], [116, 124], [200, 211], [248, 255], [300, 322],
    [324, 328], [401, 412], [600, 603], [605, 605], [608, 608], [612, 612], [616, 616], [620, 620], [622, 624], [800, 800],
    [802, 802], [804, 804], [807, 807], [1096, 1122]]],
  ['alarme_sistema', 'alarme', 'equipamento', [[59, 59], [70, 74], [76, 83], [89, 89], [216, 218], [220, 232], [432, 434],
    [500, 513], [515, 518], [635, 638], [900, 901], [910, 911], [996, 996]]],
  ['mppt_reversa', 'falha', 'equipamento', [[264, 283]]],
  ['boost_sobretensao_alarme', 'alarme', 'equipamento', [[332, 363]]],
  ['boost_sobretensao', 'falha', 'equipamento', [[364, 395]]],
  ['corrente_reversa', 'falha', 'equipamento', [[1548, 1579]]],
  ['aterramento_fv', 'falha', 'equipamento', [[1632, 1655]]],
  ['hardware_sistema', 'falha', 'equipamento', [[1616, 1616]]],
];
function familia(cod) {
  const c = Number(cod);
  for (const [fam, tipo, origem, fx, str] of FAIXAS) {
    if (fx.some(([a, b]) => c >= a && c <= b)) return { fam, tipo, origem, ...(str ? { string: str(c) } : {}) };
  }
  return { fam: 'fora_manual', tipo: null, origem: null };
}

/* ------------------------------------------------------------ estacao ---------------------------------------------- */
function diaEstacao(cab, linhas, onde) {
  const o = (nome, k) => col(cab, nome, k || 0);
  const c = { p: o('Potência ativa total'), sp: o('Valor de potência FV ativa definida'), taxa: o('Taxa de potência ativa'),
    rede: o('Número de dispositivos conectados à rede'), qtd: o('Quantidade de inversores'), pt1: o('Valor da amostra PT 1'),
    pt2: o('Valor da amostra PT 2'), nom: o('Máx. potência ativa nominal total') };
  if (c.pt1 < 0) throw new Error(onde + ': estacao sem PT100');
  const out = [];
  for (const [d, L] of porDia(linhas)) {
    const g = (i, k) => (i < 0 ? [] : L.map((v) => { const x = num(v[i]); return x == null ? null : x * k; }).filter((x) => x != null));
    const P = g(c.p, 0.001);
    /* 🔴 A ENERGIA DO LOGGER NAO SERVE para dizer a qual TS ele pertence: o contador dele e a soma dos inversores ON-LINE
       (cai a noite quando eles desligam, e fica zerado de madrugada), e os TS de uma usina geram quase igual (M1: TS5 e
       TS6 a 0,4 %). Quem prova e a POTENCIA de 5 min: o logger registra a soma dos inversores que le, no mesmo carimbo */
    const pp = {}; L.forEach((v) => { const x = num(v[c.p]); if (x != null) pp[hhmm(v)] = Math.round(x / 100) / 10; });
    /* 🔴 AS DUAS TEMPERATURAS PT100 do eletrocentro ("Valor da amostra PT 1/2"), °C: a temperatura do BARRAMENTO DO LADO DE
       BAIXA TENSAO do eletrocentro (informado pela operacao em 04/10/2026; o registro do fabricante nao diz o ponto).
       Medido (27 a 30/09, 24 eletrocentros): 31 °C de madrugada, sobem com a corrente e chegam ao pico ~1h30 depois do
       pico de potencia. Nao e o oleo do transformador: os 95/100 °C do manual do eletrocentro nao valem para eles. As
       tres colunas de temperatura de ENROLAMENTO do mesmo registro
       ficam em 0 em todos (sem medicao). 32767 = sensor ausente (M1/TS3, M5/TS8, M8/TS7, M9/TS2 no PT 2): nulo.
       🔴 ZERO E "SEM LEITURA", nunca temperatura (M8/TS5, M8/TS6 e M1/TS8 gravam 0,0 em instantes soltos; o
       barramento em Mauriti nao chega a 0 °C) — mesma regra da isolacao */
    const pt = (i, v) => { const x = i < 0 ? null : num(v[i]); return x != null && x > 0 ? x : null; };
    const p1 = L.map((v) => pt(c.pt1, v)), p2 = L.map((v) => pt(c.pt2, v));
    const pico = (a) => { let m = null, h = null; a.forEach((x, i) => { if (x != null && (m == null || x > m)) { m = x; h = hhmm(L[i]); } }); return [m == null ? null : r(m, 1), h]; };
    const vale = (a) => { const v = a.filter((x) => x != null); return v.length ? r(Math.min(...v), 1) : null; };
    const [m1, h1] = pico(p1), [m2, h2] = pico(p2);
    const pt5 = {}; L.forEach((v, i) => { if (p1[i] != null || p2[i] != null) pt5[hhmm(v)] = [p1[i] == null ? null : r(p1[i], 1), p2[i] == null ? null : r(p2[i], 1), pp[hhmm(v)] == null ? null : pp[hhmm(v)]]; });
    /* 🔴 O ELETROCENTRO DE 5 MIN: potencia, CAPACIDADE EM OPERACAO, inversores na rede e quantidade de inversores.
       "Máx. potência ativa nominal total" (kW) e a soma do nominal dos inversores LIGADOS, nao a placa: medido em 180 dias
       dos 24 loggers (04/10/2026), 7744 = 22 x 352 com todos, 7392 com um fora, 0 de noite; no M5/TS8, 3520 = 11 x 320
       (o teto do TS). ⚠️ O "Valor de potência FV ativa definida" (sp_min) NAO e o despacho: e o mesmo numero nos 180 dias
       de cada logger (77440 = 7744 kW no M5 e no M8; 36259, 15940 no M6). O setpoint de despacho e por inversor e so
       existe no export do SCADA (gen-ts-setpoint.js). A noite (tudo zero) fica fora: so pesa */
    const et5 = {}; L.forEach((v) => { const a = [pp[hhmm(v)] == null ? null : pp[hhmm(v)], num(v[c.nom]), num(v[c.rede]), num(v[c.qtd])];
      if (a.slice(0, 3).some((x) => x != null && x > 0)) et5[hhmm(v)] = a; });   // a quantidade nunca e zero: fica fora do teste
    /* horas-inversor FORA DA REDE durante a geracao (potencia do eletrocentro > 1 kW): (quantidade - na rede) x 5 min. A
       noite todos saem da rede, e nao e falta. Amostra sem leitura da quantidade ou da rede NAO entra (nem como zero); dia
       sem nenhuma amostra julgada sai NULO, nunca "zero horas fora". Rede acima da quantidade conta zero, nao abate */
    const fora = L.filter((v) => (num(v[c.p]) || 0) > 1000).map((v) => { const q = num(v[c.qtd]), n = num(v[c.rede]);
      return q == null || n == null ? null : Math.max(0, q - n); });
    const julgadas = fora.filter((x) => x != null);
    out.push({ d, n: L.length, _p: pp, _pt: pt5, _etc: et5, p_max: r(Math.max(...P, 0), 1), qtd: Math.max(...g(c.qtd, 1), 0),
      rede_min: g(c.rede, 1).length ? Math.min(...L.filter((v, i) => (num(v[c.p]) || 0) > 1000).map((v) => num(v[c.rede])).filter((x) => x != null), 999) : null,
      sp_min: g(c.sp, 0.1).length ? r(Math.min(...g(c.sp, 0.1)), 1) : null, taxa_min: g(c.taxa, 0.1).length ? r(Math.min(...g(c.taxa, 0.1)), 1) : null,
      pt1_max: m1, pt2_max: m2, pt1_h: h1, pt2_h: h2, pt1_min: vale(p1), pt2_min: vale(p2),
      n_pt1: p1.filter((x) => x != null).length, n_pt2: p2.filter((x) => x != null).length,
      nom: r(med(g(c.nom, 1)), 1), inv_h_fora: julgadas.length ? r(julgadas.reduce((s, x) => s + x, 0) / 12, 2) : null,
      // a COBERTURA das horas fora: amostras gerando, e quantas delas tinham a quantidade e a rede legiveis
      n_ger5: fora.length, n_fora: julgadas.length });
    const x = out[out.length - 1];
    if (x.rede_min === 999) x.rede_min = null;
  }
  return out;
}

/* a janela de geracao do PARQUE em cada dia: a mediana da primeira e da ultima amostra gerando dos inversores que geraram (a de baixo na
   partida, a de cima na parada: com numero par, a que exige menos). Mediana, e nao os extremos: em 20 e 21/12/2026 onze inversores do
   M8/TS2 com amostra gerando as 23:55 e as 00:00 esticavam a janela da usina e reprovavam 309 inversores-dia bons */
function janelaDoParque(linhas) {
  const por = new Map();
  for (const x of linhas) if (x.ini && x.fim) { const o = por.get(x.d) || por.set(x.d, { i: [], f: [] }).get(x.d); o.i.push(x.ini); o.f.push(x.fim); }
  return new Map([...por].map(([d, o]) => { o.i.sort(); o.f.sort(); const n = o.i.length;
    return [d, { ini: o.i[(n - 1) >> 1], fim: o.f[n >> 1] }]; }));
}
/* o logger viu a janela inteira: tem amostra antes da partida e depois da parada */
const viuJanela = (x, j) => !!j && x.t0 < j.ini && x.t1 > j.fim;
/* o dia inteiro: viu a janela `j` do inversor E a do parque `p`. A do parque pega a leitura que volta sem geracao; a do inversor, a que comeca
   ja gerando antes da mediana. Dia em que ninguem no parque gerou nao tem `p` */
const diaInteiro = (x, j, p) => viuJanela(x, j) && (!p || viuJanela(x, p));

module.exports = { janelaDoParque, viuJanela, diaInteiro, le, tipo, col, num, diaInversor, mpptDoDia, MPPT, seriePid, diaPid, diaEstacao, PID_COLS, energiaDoDia, passosDoDia, FAIXAS, familia };
