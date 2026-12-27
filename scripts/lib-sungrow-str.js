'use strict';
/*
 * lib-sungrow-str.js — as STRINGS e a CURVA de 5 min de cada inversor, lidas do logger Sungrow (13/10/2026, PROMOVER sg-logger-str).
 *
 * Pedido do humano (13/10/2026): a pagina PV · Sungrow so com o dado do logger. O logger registra a cada 5 min a corrente de cada
 * entrada do SG350HX ("Corrente na string N", N = 1..40 no cabecalho; o inversor tem 24 entradas, 2 por MPPT: strings 2k-1 e 2k
 * = MPPT k), a potencia CA e CC, a temperatura interna e o modo de potencia limitada.
 *
 * 🔴 A NUMERACAO E A MESMA DO SCADA, MEDIDA (13/10/2026): M5/TS3, 11 e 12/10, 22 inversores, 12.155 pares inversor-string-instante,
 *    a % de cada string contra a mediana das reais no MESMO instante de meia hora: |diferenca| mediana 1,67 pp (p90 5,35), a mesma
 *    em S1..S23 (1,5 a 1,9); deslocando 30 min, 5,3 a 5,7 pp. A diferenca que sobra e de amostragem (o SCADA e amostra instantanea).
 * 🔴 ESCALAS, medidas no mesmo arquivo: corrente da string em 0,01 A, corrente do MPPT em 0,1 A (string 13 + string 14 = MPPT7:
 *    4,41 + 3,99 = 8,4 A contra 86 = 8,6 A no mesmo instante); potencia em W; temperatura em 0,1 °C. 65535 = sem leitura (nulo).
 * 🔴 COLUNA PELO NOME: as 24 entradas do SG350HX e as grandezas da curva sao exigidas; faltando, estoura com o nome.
 *
 * Por inversor-dia sai:
 *   pk  = o instante de MAIOR potencia CA do dia e a corrente de cada entrada nele (A): a mesma observacao que a lib-strings usa
 *         no SCADA (entrada real, morta, fraca), agora a 5 min;
 *   r   = a MEDIANA do dia da razao de cada entrada contra a mediana das irmas (as entradas com mais de IRMA_A no instante), so nos
 *         instantes SEM potencia limitada e com essa mediana acima do PISO_A, em %; nr = quantos instantes. Com limitacao o
 *         rastreador sai do ponto de maxima potencia e a razao espalha (a mesma exclusao da tensao dos MPPT, lib-sungrow);
 *   g5  = a corrente de cada entrada a cada 5 min (0,1 A, inteiro), da MEIA HORA da primeira a meia hora da ultima amostra gerando
 *         (> 1 kW): desde strings-logger (19/10/2026) a grade comeca no :00/:30 anterior a primeira e termina no :25/:55 da ultima, para a
 *         meia hora da ponta (o amanhecer, a parada do fim do dia) ter as seis leituras (lib-pvstr-logger, tudo ou nada);
 *   cv  = a curva de 5 min na mesma grade: p e pdc (0,1 kW, inteiro), t (0,1 °C), lim (1 = potencia limitada) e iso (kΩ, a "Impedancia
 *         paralela em relacao a terra"; zero e sem leitura, nulo), e nom (kW, a maior "Potencia ativa nominal" do dia, em 0,1 kW no
 *         registro) — iso e nom desde strings-logger (19/10/2026), para a meia hora integralizada do lib-pvstr-logger.
 */
const STR = require('./lib-strings.js');
const STRL = STR;
const SD = require('./lib-sungrow-dia.js');   // sungrow-alarme-dia (18/12/2026): o sg_str_alarme e o sg_mppt de cada dia
const { PLACA } = require('./lib-placa.js');
const MOD_POR_STRING = 29;   // a placa do parque: strings de 29 modulos

const N_ENT = 24;            // entradas do SG350HX (12 MPPT x 2)
const PISO_A = 3;            // a mediana das irmas abaixo de 3 A e ruido de amanhecer (o mesmo piso da lib-strings no SCADA)
const P_GER_W = 1000;        // gerando: mais de 1 kW
const SENT = new Set([65535, 32767, 2147483647, 4294967295, -32768]);
const num = (s) => { const t = String(s == null ? '' : s).trim(); if (!t) return null; const n = Number(t);
  return Number.isFinite(n) && !SENT.has(n) ? n : null; };
const col = (cab, nome, k) => { let n = -1; for (let i = 0; i < cab.length; i += 1) if (cab[i] === nome && ++n === (k || 0)) return i; return -1; };
const exige = (cab, nome, k, onde) => { const i = col(cab, nome, k); if (i < 0) throw new Error(onde + ': coluna "' + nome + '" ausente'); return i; };
const min5 = (t) => Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16));
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

/* as colunas: as 24 entradas e a curva. Uma vez por CSV */
function colunas(cab, onde) {
  const s = []; for (let n = 1; n <= N_ENT; n += 1) s.push(exige(cab, 'Corrente na string ' + n, 0, onde));
  return { s, p: exige(cab, 'Potência ativa total', 0, onde), pdc: exige(cab, 'Potência CC total', 0, onde),
    t: exige(cab, 'Temperatura de ar interna', 0, onde), lim: exige(cab, 'Modo de potência limitada', 0, onde),
    iso: exige(cab, 'Impedância paralela em relação à terra', 0, onde), nom: exige(cab, 'Potência ativa nominal', 0, onde) };
}

/* 🔴 AS GRANDEZAS DE 5 MIN (sungrow-grandezas-5min, 27/12/2026). Pedido do humano: "quando eu clicar no inversor mostrar os dados do
   inversor, todos os dados das grandezas, tensao, corrente, potencia CC, lado VCA, resistencia de isolamento". [chave, coluna, divisor do
   registro para o inteiro publicado]. Coluna ausente NAO derruba a rodada (e detalhe de tela, nao produto): a grandeza sai nula.
   Int16: a releitura completa guarda 7 dias de 1.155 inversores na memoria. A energia do dia vai em kWh (0,1 kWh passaria de 32.767). */
const GR = [['vab', 'Tensão da linha AB', 1], ['vbc', 'Tensão da linha BC', 1], ['vca', 'Tensão de linha CA', 1], ['ia', 'Corrente da fase A', 1], ['ib', 'Corrente da fase B', 1],
  ['ic', 'Corrente da fase C', 1], ['hz', '新协议电网频率', 0.01], ['q', 'Potência reativa total', 100], ['vb', 'Tensão do barramento', 1], ['vn', 'Tensão de pólo negativo / terra', 1],
  ['ed', 'Geração de energia ao longo do dia', 10], ['fp', 'Fator de potência total', 1], ...Array.from({ length: 12 }, (_, i) => ['v' + (i + 1), 'Tensão MPPT' + (i + 1), 1]),
  ...Array.from({ length: 12 }, (_, i) => ['i' + (i + 1), 'Corrente MPPT' + (i + 1), 1])];
const NULO16 = -32768;
const deInt16 = (a) => Array.from(a, (x) => (x === NULO16 ? null : x));
/* a serie de codigos so com as mudancas: [[indice, codigo], ...]; sem leitura = null */
const mudancas = (a) => a.reduce((o, x, i) => { if (!o.length || o[o.length - 1][1] !== x) o.push([i, x]); return o; }, []);
/* linhas = as do CSV (lib-sungrow.le), de um ou mais dias. Devolve um item por dia com amostra gerando:
   { d, pk: { h, s: [24 A|null] }, md_pk, r: [24 %|null], nr: [24], g5: { h0, s: [24][...] }, cv: { h0, p, pdc, t, lim, iso, nom } } */
function diaStrings(cab, linhas, onde) {
  const c = colunas(cab, onde);
  const cg = GR.map(([k, nome, div]) => [k, col(cab, nome, 0), div]).filter((x) => x[1] >= 0);
  const cSt = col(cab, 'Status do dispositivo', 0), cFa = col(cab, 'Código de falha', 0), cVd = col(cab, 'Geração total', 0), cHt = col(cab, 'Tempo de execução total conectado a rede', 0);
  const porDia = new Map();
  for (const v of linhas) { const d = v[0].slice(0, 10); (porDia.get(d) || porDia.set(d, []).get(d)).push(v); }
  const out = [];
  for (const [d, L0] of porDia) {
    /* 🔴 SO A GRADE DE 5 MIN (achado do revisor, 13/10/2026): o logger grava carimbo fora da grade (10:07:00, 10:05:30; o ensaio da
       disponibilidade forja os dois). Fora da grade nao entra no pico, na razao nem na curva; carimbo repetido vale o primeiro */
    const visto = new Set();
    const L = L0.filter((v) => { const t = v[0].trim(); if (Number(t.slice(14, 16)) % 5 || (t.length > 16 && t.slice(17, 19) !== '00')) return false;
      const h = t.slice(11, 16); if (visto.has(h)) return false; visto.add(h); return true; })
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const P = L.map((v) => num(v[c.p]));
    const ger = P.map((x, i) => (x != null && x > P_GER_W ? i : -1)).filter((i) => i >= 0);
    if (!ger.length) continue;
    // o pico: o PRIMEIRO instante de maior potencia CA do dia
    let ip = ger[0]; for (const i of ger) if (P[i] > P[ip]) ip = i;
    const cor = (v) => c.s.map((ci) => { const x = num(v[ci]); return x == null ? null : x / 100; });
    const sPk = cor(L[ip]).map(r2);
    const { md: mdPk } = STR.razoes(Object.fromEntries(sPk.map((x, k) => [k + 1, x])));
    // a razao de cada entrada contra as irmas, instante a instante, so com a mediana das irmas acima do piso
    const R = Array.from({ length: N_ENT }, () => []);
    /* a grade: da meia hora da primeira a meia hora da ultima amostra gerando (strings-logger). Sem isso a meia hora em que o inversor
       PAROU de vez (M9/TS1/INV16 em 15/10/2026, ilhamento as 14:50 gerando ~300 kW) ficava sem as leituras depois da parada e sumia
       da curva de 30 min; as leituras de fora da geracao (ate 1 kW, ou faltando) sao as do proprio registro */
    const g0 = min5(L[ger[0]][0]), g1 = min5(L[ger[ger.length - 1]][0]);
    const m0 = Math.floor(g0 / 30) * 30, m1 = Math.min(1435, Math.floor(g1 / 30) * 30 + 25), nG = Math.floor((m1 - m0) / 5) + 1;
    const g5 = Array.from({ length: N_ENT }, () => new Array(nG).fill(null));
    const cv = { h0: hhmm(m0), p: new Array(nG).fill(null), pdc: new Array(nG).fill(null), t: new Array(nG).fill(null), lim: new Array(nG).fill(null),
      iso: new Array(nG).fill(null), nom: null };
    const gr = {}; for (const [k] of cg) gr[k] = new Int16Array(nG).fill(NULO16);
    const st = new Array(nG).fill(null), fa = new Array(nG).fill(null);
    for (const v of L) {
      const m = min5(v[0]); if (m < m0 || m > m1) continue;
      const j = (m - m0) / 5;
      for (const [k, i, div] of cg) { const x = num(v[i]), y = x == null ? null : Math.round(x / div); if (y != null && y > NULO16 && y <= 32767) gr[k][j] = y; }
      // o codigo do estado e o que o registro traz, sem julgar (0xFFFE = leitura invalida, quem le decide)
      if (cSt >= 0) st[j] = num(v[cSt]); if (cFa >= 0) fa[j] = num(v[cFa]);
      const a = cor(v);
      const { md, r } = STR.razoes(Object.fromEntries(a.map((x, k) => [k + 1, x])));
      const livre = num(v[c.lim]) === 0;            // com potencia limitada o rastreador sai do ponto de maxima potencia: a razao espalha
      if (livre && md != null && md > PISO_A) for (const [n, x] of Object.entries(r)) R[n - 1].push(x);
      a.forEach((x, k) => { g5[k][j] = x == null ? null : Math.round(x * 10); });
      const p = num(v[c.p]), pd = num(v[c.pdc]), t = num(v[c.t]), l = num(v[c.lim]);
      cv.p[j] = p == null ? null : Math.round(p / 100); cv.pdc[j] = pd == null ? null : Math.round(pd / 100);
      cv.t[j] = t; cv.lim[j] = l == null ? null : (l !== 0 ? 1 : 0);
      const iso = num(v[c.iso]); cv.iso[j] = iso != null && iso > 0 ? iso : null;   // zero e "sem leitura" (a regra do sg_saude)
    }
    // a nominal do dia: a maior lida (0,1 kW no registro), em kW; e constante do equipamento
    { const ns = L.map((v) => num(v[c.nom])).filter((x) => x != null && x > 0); cv.nom = ns.length ? r1(Math.max(...ns) / 10) : null; }
    if (cSt >= 0) { cv.st = mudancas(st); cv.fa = mudancas(fa); }
    { const ult = (i) => { if (i < 0) return null; for (let n = L.length - 1; n >= 0; n -= 1) { const x = num(L[n][i]); if (x != null) return x; } return null; };
      const vd = ult(cVd); cv.gr = { g: gr, vida: vd == null ? null : Math.round(vd / 10), hrede: ult(cHt) }; }
    out.push({ d, pk: { h: L[ip][0].slice(11, 16), s: sPk }, md_pk: r2(mdPk),
      r: R.map((x) => (x.length ? r1(100 * STR.mediana(x)) : null)), nr: R.map((x) => x.length),
      g5: { h0: hhmm(m0), s: g5 }, cv });
  }
  return out;
}

/* 🔴 AS ENTRADAS PUBLICADAS NO 5 MIN (sg-str-historico, 18/11/2026). Antes: so as REAIS ou com corrente no dia. A entrada que NUNCA teve
   corrente nao virava real (a regra pede 3 dias a 40 %) e sumia da tela: M1/TS2/INV06 S9 le 0 A no CSV do logger em todos os dias desde
   03/04/2026 (S1..S8 e S10..S22 com ~13 A no pico) e a tela mostrava S1-S8 e S10-S22. Agora entra tambem a entrada DENTRO da faixa das
   reais (numero abaixo da maior real) sem corrente no dia: vai em `vz`, com a leitura do registro (zero), e nao entra na mediana das
   irmas (nao e real). Medido em 18/11/2026 sobre o sg_str_entradas: 20 inversores com buraco na numeracao, 28 entradas. As entradas
   acima da maior real (23, 24 sem uso) continuam fora. */
function entradasPublicadas(g5s, R) {
  const max = R && R.size ? Math.max(...R) : 0, s = {}, vz = [];
  g5s.forEach((a, i) => { const n = i + 1, com = a.some((x) => x != null && x > 0);
    if ((R && R.has(n)) || com) s[n] = a; else if (n < max) { s[n] = a; vz.push(n); } });
  return { s, vz };
}

/* ------------------------------------------------------------------ os produtos (o gerador chama) ------------------- */
/* Pedido do humano (13/10/2026): a pagina PV · Sungrow so com o dado do logger. Por eletrocentro (k = <usina>_<TS>):
   - sg_str_dia_<k>.json  (publico, DIAS_STR dias, acumulado como o sg_mppt_<k>): por inversor-dia o PICO (instante de maior potencia
     CA, a corrente de cada uma das 24 entradas em A), a mediana das irmas no pico, e a razao MEDIANA do dia de cada entrada (%);
   - sg_str_<k>.json      (publico, DIAS_5MIN dias): a corrente de cada entrada REAL (ou com corrente no dia) a cada 5 min, 0,1 A;
   - sg_curva_<k>.json    (publico, DIAS_5MIN dias): a curva de 5 min de cada inversor (CA, CC, temperatura, limitacao, codigo do estado);
   - hist/sg_gr_<k>_<dia>.json (interno, um por dia, sem janela): as demais grandezas de 5 min de cada inversor (sungrow-grandezas-5min);
   - sg_str_entradas.json (interno): quais entradas sao strings de verdade (lib-strings, a regra medida no SCADA em 30/09/2026,
     agora sobre o pico de 5 min do logger), acumulado;
   - sg_str_alarme.json   (publico): as strings sem corrente e as fracas (lib-strings.alarme), o par do MPPT com a leitura somada
     (classe `somada`, sg-str-somada 18/11/2026) e as strings com corrente por usina contra a placa.
   Devolve { disp: Map(u/ts/inv|d -> dispersao do dia no pico) } para a saude por inversor-dia.
   🔴 A TROCA VALE PARA TODA LINHA (a mesma regra do sg_mppt_<k>): a linha so fica se o numero de serie ocupa a posicao no dia */
async function produtos({ strRodada, g5Rodada, ident, mEtcs, vale, leAnterior, escreve, pesos, agora, dias5, diasStr, mpptDia }) {
  const DIAS_5MIN = dias5, DIAS_STR = diasStr;
  const novoD = {}, novoG = {};
  const poe = (o, k, l) => (o[k] || (o[k] = [])).push(l);
  for (const [sn, dias] of Object.entries(strRodada)) { const a = ident[sn]; if (!a) continue;
    const [u, ts, inv] = a.pos.split('/'), k = u + '_' + ts;
    for (const [d, x] of Object.entries(dias)) poe(novoD, k, { d, ms: Date.parse(d + 'T03:00:00Z'), inv, sn, na: x.nAm, h: x.h, md: x.md, pk: x.pk, r: x.r, nr: x.nr }); }
  for (const [sn, dias] of Object.entries(g5Rodada)) { const a = ident[sn]; if (!a) continue;
    const [u, ts, inv] = a.pos.split('/'), k = u + '_' + ts;
    for (const [d, x] of Object.entries(dias)) poe(novoG, k, { d, inv, sn, g5: x.g5, cv: x.cv }); }
  const corteDe = (ult, n) => (ult ? new Date(Date.parse(ult + 'T00:00:00Z') - (n - 1) * 864e5).toISOString().slice(0, 10) : '');
  /* 1 · o arquivo DIARIO, acumulado */
  const sDia = {};
  let nD = 0;
  for (const k of mEtcs) {
    const [u, tsx] = k.split('_');
    const novo = (novoD[k] || []).filter((l) => vale(l, u, tsx));
    const ant = await leAnterior('sg_str_dia_' + k + '.json');
    const antV = ((ant && ant.serie) || []).filter((l) => vale(l, u, tsx));
    const tirados = ((ant && ant.serie) || []).length - antV.length;
    const tudo = new Map(antV.map((l) => [l.d + '|' + l.inv, l]));
    // 🔴 ENTRE RODADAS TAMBEM fica o de mais amostras (achado do revisor, 13/10/2026): um zip parcial do mesmo dia reenviado depois
    //    nao rebaixa o dia inteiro ja publicado. Linha antiga sem `na` perde para a nova
    let trocou = 0;
    for (const l of novo) { const a = tudo.get(l.d + '|' + l.inv); if (a && a.sn === l.sn && a.na != null && a.na > l.na) continue; tudo.set(l.d + '|' + l.inv, l); trocou += 1; }
    const ks = [...tudo.keys()].sort();
    const corte = corteDe(ks.length ? ks[ks.length - 1].slice(0, 10) : '', DIAS_STR);
    sDia[k] = ks.filter((c) => c.slice(0, 10) >= corte).map((c) => tudo.get(c));
    /* a mediana do proprio inversor dobrada pela leitura somada na maioria dos pares: a referencia dos vizinhos vai em `mv`, so nessa linha
       (lib-strings.refVizinhos). Refeita em toda a janela a cada rodada: vale tambem para os dias ja publicados */
    let refeitas = 0; const porDia = {}; for (const l of sDia[k]) poe(porDia, l.d, l);
    for (const l of sDia[k]) { const mv = STRL.refVizinhos(l, porDia[l.d], PISO_A); if ((l.mv == null ? null : l.mv) !== mv) { refeitas += 1; if (mv == null) delete l.mv; else l.mv = mv; } }
    if (!trocou && ant && !tirados && !refeitas) continue;
    pesos['sg_str_dia_' + k + '.json'] = await escreve('sg_str_dia_' + k + '.json', { gerado_em: agora, usina: u, ts: tsx, esquema: 1, janela_dias: DIAS_STR,
      unidade: 'h hora do pico (maior potencia CA do dia); pk corrente de cada entrada 1..24 no pico, A; md mediana das entradas com mais de 1 A no pico, A;'
        + ' mv, so no dia em que a maioria dos pares le a soma numa entrada e md dobra: a mediana dos outros inversores do eletrocentro, A, a referencia no lugar de md;'
        + ' r razao mediana do dia de cada entrada contra a mediana das irmas (entradas com mais de 1 A), so instantes sem potencia limitada e com essa'
        + ' mediana acima de 3 A, %; nr instantes julgados; na amostras com potencia lida no dia (no mesmo dia, fica a linha de mais amostras); sn numero de serie; ms epoch do dia (BRT)', serie: sDia[k] });
    nD += 1;
  }
  /* 2 · as entradas REAIS (lib-strings, acumulado) e a dispersao do dia no pico */
  const obs = [];
  for (const [k, L] of Object.entries(sDia)) { const [u, ts] = k.split('_');
    for (const l of L) obs.push({ ufv: u, ts, inv: l.inv, g: 's', dia: l.d, c: Object.fromEntries(l.pk.map((x, i) => [i + 1, x])) }); }
  const entAnt = await leAnterior('sg_str_entradas.json');
  const ENT = STRL.fundeEntradas((entAnt && entAnt.entradas) || [], obs, PISO_A);
  const REAIS = STRL.indiceReais(ENT);
  const reaisDe = (u, ts, inv) => (REAIS.get(u + '|' + ts + '|' + inv + '|s') || {}).reais;
  const disp = new Map();
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10), r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
  for (const [k, L] of Object.entries(sDia)) { const [u, ts] = k.split('_');
    for (const l of L) { const c = Object.fromEntries(l.pk.map((x, i) => [i + 1, x]));
      const ds = STRL.dispersao(c, reaisDe(u, ts, l.inv), 0.2, PISO_A, true, l.mv);   // true: as 24 strings, com o par somado fora (sg-str-somada)
      if (ds) disp.set(u + '/' + ts + '/' + l.inv + '|' + l.d, ds); } }
  /* 3 · os ALARMES: por string real, sobre os dias do arquivo diario (morta no ultimo dia valido; fraca pela mediana dos ultimos
     30 dias validos), com o pico de cada inversor-dia, como no SCADA.
     🔴 sg-str-somada (18/11/2026): a corrente da PAR do MPPT vai junto (xp). Quando a string zerada tem a par com a soma das duas
     (lib-strings.somadaEm), a classe e `somada`, nao `morta`: em campo as duas geram, o inversor mede a soma numa entrada so. Um
     registro por par: `str` = a zerada, `str_alta` = a par com a soma, `mppt`, `a_alta` (A) e `pct_alta` (% da mediana). A zerada que
     nunca chegou a ser real (a soma desde o primeiro dia) tambem entra, so como `somada` (`fora_da_apuracao`), e conta no resumo como
     string com corrente. Varredura de 17/11/2026: das 53 sem corrente, 44 eram a zerada de um par somado */
  const ALARMES = [];
  let ate = '';
  for (const [k, L] of Object.entries(sDia)) { const [u, ts] = k.split('_');
    const porInv = {}; for (const l of L) { poe(porInv, l.inv, l); if (l.d > ate) ate = l.d; }
    for (const [inv, ls] of Object.entries(porInv)) {
      const R = REAIS.get(u + '|' + ts + '|' + inv + '|s'); if (!R) continue;
      ls.sort((a, b) => (a.d < b.d ? -1 : 1));
      const mds = ls.map((l) => l.mv || STRL.mediana([...R.reais].map((n) => l.pk[n - 1]).filter((x) => x != null)));
      const cand = new Set(R.reais); for (const n of R.reais) { const p = STRL.parDe(n); if (p >= 1 && p <= N_ENT) cand.add(p); }
      for (const n of [...cand].sort((a, b) => a - b)) {
        const p = STRL.parDe(n), real = R.reais.has(n);
        const al = STRL.alarme(ls.map((l, i) => ({ dia: l.d, x: l.pk[n - 1], md: mds[i], xp: l.pk[p - 1], mi: l.mv || l.md, viz: l.mv })), PISO_A);
        if (!al || (!real && al.classe !== 'somada')) continue;
        const i = ls.findIndex((l) => l.d === al.dia);
        const A = { ufv: u, ts, inv, str: n, ...al, a: r2(ls[i].pk[n - 1]), med_a: r2(mds[i]), ultimo_com_corrente: R.ultimo_ok[n] || null };
        if (al.classe === 'somada') { A.mppt = Math.ceil(n / 2); A.str_alta = p; A.a_alta = r2(ls[i].pk[p - 1]); A.irmas_a = r2(ls[i].mv || ls[i].md); if (ls[i].mv) A.ref_vizinhos = 1; if (!real) A.fora_da_apuracao = 1; }
        ALARMES.push(A);
      }
    }
  }
  const ORD = { morta: 0, somada: 1, fraca: 2 };
  ALARMES.sort((a, b) => (a.classe !== b.classe ? ORD[a.classe] - ORD[b.classe] : a.pct - b.pct || (a.ufv + a.ts + a.inv < b.ufv + b.ts + b.inv ? -1 : 1) || a.str - b.str));
  // a zerada de um par somado que nunca foi real gera em campo: conta como string com corrente (sg-str-somada)
  const resumo = Object.keys(PLACA).sort().map((u) => { let n = 0;
    for (const [kk, v] of REAIS) if (kk.startsWith(u + '|') && kk.endsWith('|s')) n += v.reais.size;
    const som = ALARMES.filter((a) => a.ufv === u && a.classe === 'somada');
    n += som.filter((a) => a.fora_da_apuracao).length;
    const placa = Math.round(PLACA[u].modulos / MOD_POR_STRING);
    return { ufv: u, strings_com_corrente: n, placa, sem_corrente_no_registro: placa - n, mppt_somada: som.length }; });
  pesos['sg_str_entradas.json'] = await escreve('sg_str_entradas.json', { gerado_em: agora, esquema: 1, entradas: ENT });
  pesos['sg_str_alarme.json'] = await escreve('sg_str_alarme.json', { gerado_em: agora, esquema: 1, fonte: 'logger Sungrow, 5 min', ate,
    regra: { morta: 'string real com ate ' + STRL.MORTA_A + ' A no pico do inversor no ULTIMO dia valido, com a mediana das strings reais acima de ' + PISO_A + ' A, fora a leitura somada',
      somada: 'par do MPPT (strings 2k-1 e 2k) no pico do ULTIMO dia valido: uma com ate ' + STRL.MORTA_A + ' A e a outra com ' + String(STRL.SOMADA).replace('.', ',')
        + ' vezes a mediana das irmas (as entradas com mais de ' + STRL.IRMA_A + ' A) ou mais. O inversor mede a soma das duas numa entrada so; em campo as duas geram. Inspecionar o inversor em campo. Com a maioria dos pares do inversor assim, a referencia e a mediana dos'
        + ' outros inversores do eletrocentro (ref_vizinhos), e toda zerada com a par viva conta como leitura somada',
      fraca: 'mediana, nos ultimos ' + STRL.JANELA_FRACA + ' dias validos, da corrente da string no pico abaixo de ' + Math.round(STRL.FRACA * 100) + ' % da mediana das reais',
      real: 'entrada com ao menos ' + STRL.DIAS_REAL + ' dias validos a ' + Math.round(STRL.RAZAO_REAL * 100) + ' % ou mais da mediana no pico (historico acumulado)',
      pico: 'o instante de maior potencia CA do inversor no dia, no registro de 5 min' },
    resumo, serie: ALARMES });
  /* 3b · sungrow-alarme-dia (18/12/2026): o mesmo retrato para cada dia (lib-sungrow-dia), com o do MPPT que o gerador calculou (mpptDia).
     O último dia tem de ser o retrato acima: se não for, o log diz (a tela usa o retrato no último dia; o ensaio prova a igualdade) */
  if (mpptDia !== undefined) {
    const strDia = SD.alarmesPorDia({ sDia, ENT, REAIS, piso: PISO_A, nEnt: N_ENT, placaDe: (u) => resumo.find((x) => x.ufv === u).placa, usinas: resumo.map((x) => x.ufv) });
    const igual = JSON.stringify(strDia.get(ate)) === JSON.stringify({ ate, resumo, serie: ALARMES });
    const dias = await SD.grava({ strDia, mpptDia, escreve, leAnterior, pesos, agora });
    console.log('  situação por dia (hist/sg_alarme_dia_*): ' + strDia.size + ' dia(s), ' + dias.length + ' gravado(s)' + (dias.length ? ' de ' + dias[0] + ' a ' + dias[dias.length - 1] : '')
      + (igual ? ' · o último dia é o retrato' : ' · ⚠️ o último dia (' + ate + ') NÃO é o retrato do sg_str_alarme'));
  }
  /* 4 · os de 5 MIN: so os ultimos DIAS_5MIN dias. Strings: so as entradas reais ou com corrente no dia (a vazia nao pesa) */
  let nG = 0;
  const LIMA = new Map();   // sg-lim-dia: dia -> { ets: Set, g: Map(minuto -> gerando), l: Map(minuto -> limitados) }
  const somaLim = (k, linhas) => { for (const l of linhas) { if (!Array.isArray(l.lim) || !Array.isArray(l.p) || typeof l.h0 !== 'string') continue;
    const a = LIMA.get(l.d) || (LIMA.set(l.d, { ets: new Set(), g: new Map(), l: new Map() }), LIMA.get(l.d)); a.ets.add(k);
    const m0 = Number(l.h0.slice(0, 2)) * 60 + Number(l.h0.slice(3, 5));
    l.p.forEach((p, i) => { if (p == null || p * 100 <= P_GER_W || l.lim[i] == null) return; const m = m0 + 5 * i;
      a.g.set(m, (a.g.get(m) || 0) + 1); if (l.lim[i] === 1) a.l.set(m, (a.l.get(m) || 0) + 1); }); } };
  for (const k of mEtcs) {
    const [u, tsx] = k.split('_');
    const novo = (novoG[k] || []).filter((l) => vale(l, u, tsx));
    const antS = await leAnterior('sg_str_' + k + '.json'), antC = await leAnterior('sg_curva_' + k + '.json');
    const vS = ((antS && antS.serie) || []).filter((l) => vale(l, u, tsx)), vC = ((antC && antC.serie) || []).filter((l) => vale(l, u, tsx));
    const tiradosG = ((antS && antS.serie) || []).length - vS.length + ((antC && antC.serie) || []).length - vC.length;
    if (!novo.length && antS && antC && !tiradosG) { somaLim(k, vC); continue; }
    const tS = new Map(vS.map((l) => [l.d + '|' + l.inv, l]));
    const tC = new Map(vC.map((l) => [l.d + '|' + l.inv, l]));
    const grDia = {};   // dia -> linhas novas das grandezas (sungrow-grandezas-5min)
    const lidas = (l) => (l && l.p ? l.p.filter((x) => x != null).length : -1);
    for (const l of novo) {
      const aC = tC.get(l.d + '|' + l.inv); if (aC && aC.sn === l.sn && lidas(aC) > lidas(l.cv)) continue;   // a de mais amostras, tambem entre rodadas
      const R = reaisDe(u, tsx, l.inv) || new Set();
      const { s, vz } = entradasPublicadas(l.g5.s, R);
      tS.set(l.d + '|' + l.inv, { d: l.d, inv: l.inv, sn: l.sn, h0: l.g5.h0, reais: [...R].sort((a, b) => a - b), vz, s });
      tC.set(l.d + '|' + l.inv, { d: l.d, inv: l.inv, sn: l.sn, h0: l.cv.h0, p: l.cv.p, pdc: l.cv.pdc, t: l.cv.t, st: l.cv.st, fa: l.cv.fa, lim: l.cv.lim, iso: l.cv.iso, nom: l.cv.nom });
      if (l.cv.gr) poe(grDia, l.d, { inv: l.inv, sn: l.sn, h0: l.cv.h0, vida: l.cv.gr.vida, hrede: l.cv.gr.hrede,
        ...Object.fromEntries(Object.entries(l.cv.gr.g).map(([g, a]) => [g, deInt16(a)])) });
    }
    const dias = [...new Set([...tS.keys(), ...tC.keys()].map((c) => c.slice(0, 10)))].sort().slice(-DIAS_5MIN);
    const fica = (m) => [...m.keys()].filter((c) => dias.includes(c.slice(0, 10))).sort().map((c) => m.get(c));
    pesos['sg_str_' + k + '.json'] = await escreve('sg_str_' + k + '.json', { gerado_em: agora, usina: u, ts: tsx, esquema: 1, janela_dias: DIAS_5MIN,
      unidade: 's corrente de cada entrada a cada 5 min a partir de h0, 0,1 A (inteiro); as entradas reais, as com corrente no dia e as sem'
        + ' corrente dentro da faixa das reais (vz); reais as entradas que sao string (lib-strings); sn numero de serie', serie: fica(tS) });
    pesos['sg_curva_' + k + '.json'] = await escreve('sg_curva_' + k + '.json', { gerado_em: agora, usina: u, ts: tsx, esquema: 1, janela_dias: DIAS_5MIN,
      unidade: 'a cada 5 min a partir de h0: p potencia CA e pdc potencia CC, 0,1 kW (inteiro); t temperatura interna, 0,1 °C; lim 1 = potencia'
        + ' limitada; iso isolamento do arranjo, kOhm (nulo sem leitura); nom potencia nominal do dia, kW (iso e nom desde 20/10/2026: as linhas'
        + ' anteriores nao os tem); st e fa codigo do estado e de falha do inversor, so as mudancas [indice, codigo] (desde 27/12/2026);'
        + ' sn numero de serie', serie: fica(tC) });
    /* as grandezas, UM ARQUIVO POR DIA (o clique baixa ~140 KB, nao 1 MB) e sem janela: o dia fica. O dia ja gravado e fundido por
       inversor; a linha que chegou aqui ja passou pela regra do de mais amostras (a curva acima) */
    for (const d of Object.keys(grDia).sort()) { const nomeG = 'hist/sg_gr_' + k + '_' + d + '.json', antG = await leAnterior(nomeG);
      const tG = new Map(((antG && antG.serie) || []).filter((l) => vale({ ...l, d }, u, tsx)).map((l) => [l.inv, l])); for (const l of grDia[d]) tG.set(l.inv, l);
      pesos[nomeG] = await escreve(nomeG, { gerado_em: agora, usina: u, ts: tsx, d, esquema: 1,
        unidade: 'a cada 5 min a partir de h0, inteiros: vab vbc vca tensao de linha, 0,1 V; ia ib ic corrente de fase, 0,1 A; hz frequencia, 0,01 Hz; q potencia'
          + ' reativa, 0,1 kvar; vb barramento CC e vn polo negativo a terra, 0,1 V; ed energia do dia, kWh; fp fator de potencia, 0,001; v1..v12 tensao'
          + ' (a das duas strings dele, 0,1 V) e i1..i12 corrente (0,1 A) de cada MPPT; vida kWh e hrede h, contadores no fim do dia; sn numero de serie', serie: [...tG.keys()].sort().map((i) => tG.get(i)) }); }
    somaLim(k, fica(tC));
    nG += 1;
  }
  /* 5 · sg-lim-dia (09/11/2026): o COMPLEXO
     a cada 5 min, quantos inversores gerando (mais de 1 kW) e quantos deles com potencia limitada. O 5 min por inversor so vive 7 dias:
     este arquivo guarda DIAS_LIM dias. Um dia so e regravado com cobertura igual ou maior (eletrocentros com leitura): a ponta da janela
     de 7 dias, com eletrocentros ja cortados, nao rebaixa o dia publicado */
  const DIAS_LIM = 400;
  const antL = await leAnterior('sg_lim_dia.json');
  const LD = Object.assign({}, (antL && antL.dias) || {});
  let mudouL = !antL;
  for (const [d, a] of LIMA) {
    const ms = [...a.g.keys()].sort((x, y) => x - y); if (!ms.length) continue;
    const m0 = ms[0], n = (ms[ms.length - 1] - m0) / 5 + 1;
    const g = new Array(n).fill(0), l = new Array(n).fill(0);
    for (const m of ms) { g[(m - m0) / 5] = a.g.get(m); l[(m - m0) / 5] = a.l.get(m) || 0; }
    const novoDia = { h0: String(Math.floor(m0 / 60)).padStart(2, '0') + ':' + String(m0 % 60).padStart(2, '0'), ets: a.ets.size, g, l };
    const velho = LD[d];
    if (velho && velho.ets > novoDia.ets) continue;
    if (velho && JSON.stringify(velho) === JSON.stringify(novoDia)) continue;
    LD[d] = novoDia; mudouL = true;
  }
  const dsL = Object.keys(LD).sort(), corteL = corteDe(dsL.length ? dsL[dsL.length - 1] : '', DIAS_LIM);
  for (const d of dsL) if (d < corteL) { delete LD[d]; mudouL = true; }
  if (mudouL) pesos['sg_lim_dia.json'] = await escreve('sg_lim_dia.json', { gerado_em: agora, esquema: 1, janela_dias: DIAS_LIM, fonte: 'logger Sungrow, 5 min',
    unidade: 'por dia, a cada 5 min a partir de h0 (BRT): g inversores do Complexo gerando (mais de 1 kW) e l quantos deles com potencia limitada'
      + ' ("Modo de potencia limitada" diferente de zero); ets eletrocentros com leitura no dia', dias: LD });
  console.log('  strings do logger: ' + nD + ' diario(s) e ' + nG + ' de 5 min gravado(s) · entradas reais por usina contra a placa: '
    + resumo.map((x) => x.ufv + ' ' + x.strings_com_corrente + '/' + x.placa).join(', ') + ' · alarmes: '
    + ALARMES.filter((a) => a.classe === 'morta').length + ' sem corrente, ' + ALARMES.filter((a) => a.classe === 'somada').length + ' MPPT com a leitura somada, '
    + ALARMES.filter((a) => a.classe === 'fraca').length + ' fracas (ate ' + ate + ')');
  return { disp, reaisDe };
}

/* o gerador chama, para cada CSV de inversor lido: guarda o pico e a razao de todo dia (strRodada[sn]) e o 5 min so dos ultimos `dias5`
   dias do numero de serie (g5Rodada[sn], cortado DURANTE a leitura: guardar o 5 min de seis meses e cortar depois estoura a memoria).
   No mesmo dia vindo de dois zips, fica o de mais amostras com potencia lida */
function acumula(strRodada, g5Rodada, sn, itens, dias5) {
  const sr = strRodada[sn] || (strRodada[sn] = {}), gr = g5Rodada[sn] || (g5Rodada[sn] = {});
  for (const x of itens) {
    const nAm = x.cv.p.filter((v) => v != null).length;
    if (sr[x.d] && sr[x.d].nAm >= nAm) continue;
    sr[x.d] = { nAm, h: x.pk.h, md: x.md_pk, pk: x.pk.s, r: x.r, nr: Math.max(...x.nr) };
    gr[x.d] = { g5: x.g5, cv: x.cv };
  }
  const ds = Object.keys(gr).sort(); for (const d of ds.slice(0, Math.max(0, ds.length - dias5))) delete gr[d];
}

/* ------------------------------------------------------------------ o ARQUIVO MENSAL das strings ----------------------- */
/* 🔴 sg-str-historico (18/11/2026), pedido do humano: "eu quero poder consultar todo o historico no SIGO TAMBEM, nao quero limitacao".
   A aba Analise por string so tinha o sg_str_<k> (7 dias): o 5 min de cada string sai da rodada cortado em DIAS_5MIN DURANTE a leitura
   (acumula), para caber na memoria. O arquivo mensal guarda TODO dia lido, sem janela, um blob por inversor e mes:
     hist/sg_str_<usina>_<TS>_<INV>_<AAAA>_<MM>.json  { serie: [{ d, inv, sn, na, h0, reais, vz, s }] }   (a linha do sg_str_<k> + na)
   e o indice hist/sg_str_meses.json (os meses que existem, para a pagina nao pedir mes que nao ha).
   Memoria: o dia de cada numero de serie vai para o DISCO durante a leitura (um .json.gz por numero de serie e dia, so o de mais amostras,
   a mesma regra do acumula); no fim, agrupado por posicao (a do numero de serie no dia, pela `vale`, a mesma regra do sg_str_<k>) e mes,
   cada grupo funde com o blob publicado: no mesmo dia, o MESMO numero de serie com mais amostras publicadas fica (zip parcial reenviado
   nao rebaixa); outro numero de serie (troca) ou mais amostras, troca. A releitura completa (REFAZER) refaz todos os meses desde o
   primeiro zip do sungrow-raw (03/04/2026); a rodada do dia so toca o(s) mes(es) dos dias novos. */
const zlibA = require('zlib'), fsA = require('fs'), pathA = require('path'), osA = require('os');
const nomeSn = (sn) => String(sn).replace(/[^A-Za-z0-9_-]/g, '_');
function abreGuarda(dir) {
  const d = dir || fsA.mkdtempSync(pathA.join(osA.tmpdir(), 'sg-str-arq-'));
  fsA.mkdirSync(d, { recursive: true });
  return { dir: d, idx: new Map() };
}
/* itens = a saida do diaStrings de UM numero de serie (o mesmo que vai ao acumula) */
function guarda(G, sn, itens) {
  if (!G) return;
  for (const x of itens) {
    const nAm = x.cv.p.filter((v) => v != null).length, k = sn + '|' + x.d, a = G.idx.get(k);
    if (a != null && a >= nAm) continue;
    G.idx.set(k, nAm);
    fsA.writeFileSync(pathA.join(G.dir, nomeSn(sn) + '_' + x.d + '.json.gz'), zlibA.gzipSync(JSON.stringify({ h0: x.g5.h0, s: x.g5.s })));
  }
}
const nomeMes = (u, ts, inv, mes) => 'hist/sg_str_' + u + '_' + ts + '_' + inv + '_' + mes.replace('-', '_') + '.json';
async function arquivo({ G, ident, vale, reaisDe, leAnterior, escreve, pesos, agora, conc }) {
  const R0 = { grupos: 0, gravados: 0, linhas: 0, meses: [] };
  if (!G || !G.idx.size) return R0;
  const grupos = new Map();
  for (const [k, na] of G.idx) {
    const i = k.lastIndexOf('|'), sn = k.slice(0, i), d = k.slice(i + 1), a = ident[sn]; if (!a) continue;
    const [u, ts, inv] = a.pos.split('/');
    if (!vale({ d, sn, inv }, u, ts)) continue;
    const g = u + '|' + ts + '|' + inv + '|' + d.slice(0, 7);
    (grupos.get(g) || grupos.set(g, []).get(g)).push({ sn, d, na });
  }
  const mesesNovos = new Set();
  let dMin = '', dMax = '';
  const um = async (g, lista) => {
    const [u, ts, inv, mes] = g.split('|'), nome = nomeMes(u, ts, inv, mes);
    const ant = await leAnterior(nome);
    const tudo = new Map(((ant && ant.serie) || []).map((l) => [l.d, l]));
    const R = reaisDe(u, ts, inv) || new Set(), reais = [...R].sort((p, q) => p - q);
    const daRodada = new Map();
    let mudou = !ant;
    lista.sort((p, q) => (p.d < q.d ? -1 : p.d > q.d ? 1 : q.na - p.na));
    for (const e of lista) {
      const r = daRodada.get(e.d); if (r != null && r >= e.na) continue;          // dois numeros de serie na posicao no mesmo dia: o de mais amostras
      const a = tudo.get(e.d);
      if (r == null && a && a.sn === e.sn && a.na != null && a.na > e.na) continue;   // zip parcial reenviado nao rebaixa o dia publicado
      const x = JSON.parse(zlibA.gunzipSync(fsA.readFileSync(pathA.join(G.dir, nomeSn(e.sn) + '_' + e.d + '.json.gz'))).toString('utf8'));
      const { s, vz } = entradasPublicadas(x.s, R);
      const l = { d: e.d, inv, sn: e.sn, na: e.na, h0: x.h0, reais, vz, s };
      daRodada.set(e.d, e.na);
      if (a && JSON.stringify(a) === JSON.stringify(l)) continue;
      tudo.set(e.d, l); mudou = true;
    }
    R0.grupos += 1;
    if (!mudou) return;
    const serie = [...tudo.keys()].sort().map((d) => tudo.get(d));
    if (serie.length) { if (!dMin || serie[0].d < dMin) dMin = serie[0].d; if (serie[serie.length - 1].d > dMax) dMax = serie[serie.length - 1].d; }
    pesos[nome] = await escreve(nome, { gerado_em: agora, usina: u, ts, inv, mes, esquema: 1,
      unidade: 's corrente de cada entrada a cada 5 min a partir de h0, 0,1 A (inteiro); as entradas reais, as com corrente no dia e as sem corrente'
        + ' dentro da faixa das reais (vz, nao entram na mediana das irmas); reais as entradas que sao string (lib-strings); na amostras com'
        + ' potencia lida no dia; sn numero de serie. Um arquivo por inversor e mes, sem janela', serie });
    R0.gravados += 1; R0.linhas += serie.length; mesesNovos.add(mes);
  };
  const filas = [...grupos.entries()].sort((p, q) => (p[0] < q[0] ? -1 : 1));
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, conc || 8) }, async () => { while (i < filas.length) { const [g, l] = filas[i++]; await um(g, l); } }));
  // o indice dos meses: o publicado mais os desta rodada (so cresce)
  const antM = await leAnterior('hist/sg_str_meses.json');
  const meses = [...new Set([...((antM && antM.meses) || []), ...mesesNovos])].sort();
  const de = [antM && antM.de, dMin].filter(Boolean).sort()[0] || null, ate = [antM && antM.ate, dMax].filter(Boolean).sort().pop() || null;
  if (!antM || meses.length !== antM.meses.length || de !== antM.de || ate !== antM.ate) {
    pesos['hist/sg_str_meses.json'] = await escreve('hist/sg_str_meses.json', { gerado_em: agora, esquema: 1, meses, de, ate,
      unidade: 'os meses (AAAA-MM) com o arquivo mensal das strings hist/sg_str_<usina>_<TS>_<INV>_<AAAA>_<MM>.json; de e ate o primeiro e o'
        + ' ultimo dia guardados' });
  }
  R0.meses = meses; R0.de = de; R0.ate = ate;
  return R0;
}

module.exports = { N_ENT, PISO_A, P_GER_W, colunas, diaStrings, acumula, produtos, entradasPublicadas, abreGuarda, guarda, arquivo, nomeMes };
