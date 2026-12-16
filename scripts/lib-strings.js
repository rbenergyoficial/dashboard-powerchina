'use strict';
/*
 * lib-strings.js — quais entradas de corrente do inversor sao STRINGS DE VERDADE, qual e a mais fraca, e quando uma
 * string esta MORTA ou FRACA (30/09/2026, PROMOVER strings-lote1).
 *
 * 🔴 O DEFEITO QUE ISTO CORRIGE. A dispersao entre strings e entre MPPTs descartava so a corrente EXATAMENTE zero
 *    (`x > 0`). Errava nos dois sentidos:
 *    - ENTRADA VAZIA com corrente residual entrava na conta: o MPPT 12 do M2/TS2/INV10, sem string nenhuma, le
 *      0,27 A e virava o "MPPT mais fraco, 1,8 %" (05/09/2026); no INV11 ao lado le zero exato e saia. O painel
 *      desenhava um falso alarme que alternava de um dia para o outro;
 *    - STRING MORTA de verdade, com leitura zero exata, era DESCARTADA: justamente o defeito que o painel existe para
 *      mostrar ficava invisivel.
 *
 * 🔴 A REGRA DA ENTRADA REAL FOI MEDIDA, nao escolhida (export bruto de 23/07 a 29/09/2026, 65 dias, 1.145
 *    inversores, 27.480 entradas, no pico de cada inversor, contra a mediana das irmas com mais de 1 A):
 *    - a razao MEDIANA de cada entrada cai em duas faixas, abaixo de 5 % (2.295 entradas vazias ou residuais) e acima
 *      de 40 % (as strings), e NENHUMA entre 5 e 40 %; somando as de cima por usina, fecham com a placa (M2, M4 e M8
 *      exatas; M1 −5, M3 −3, M5 −4, M6 −1, M7 −2: strings sem corrente em todo o registro);
 *    - dia a dia, 2.289 das entradas vazias NUNCA passam de 40 %; duas passaram num dia so. Quatro do M1/TS4/INV08
 *      passam em 28 dias e zeram nos outros: sao strings reais intermitentes.
 *    Logo: ENTRADA REAL = pelo menos DIAS_REAL (3) dias validos com razao >= RAZAO_REAL (40 %), contados sobre o
 *    historico ACUMULADO (o bruto guarda ~30 dias; uma string que morreu ha 40 dias continua sendo string).
 *
 * MORTA = entrada real com <= MORTA_A (0,5 A) no pico com a mediana das irmas acima do piso de leitura (3 A): criterio
 *    fisico, corrente zero com as irmas gerando. Vale o ULTIMO dia valido.
 * FRACA = a MEDIANA, nos ultimos JANELA_FRACA (30) dias validos, da razao no pico abaixo de FRACA (50 %). Aprovado pelo
 *    humano em 30/09/2026, sem norma nem contrato: medido no parque e declarado como tal. Por que assim:
 *    - a razao de UM dia e ruidosa: nuvem sobre parte do arranjo derruba strings sadias a 35–40 % num dia (29/09), e as
 *      strings de rastreador com defeito rendem conforme a HORA do pico (M8/TS1/INV07 s13: 110 % com o pico as 15:00,
 *      16 % com o pico as 10:00). Um dia so faz a string entrar e sair da lista;
 *    - a mediana de 30 dias tem um VAO medido: 13 strings entre 38 e 46 %, NENHUMA entre 46 e 51 %, e dali para cima
 *      um continuo. 50 % cai no vao.
 *    ⚠️ A primeira proposta foi 40 %, e estava errada: as strings fracas ficam em 42–46 %, logo ACIMA dele (o degrau
 *       de 5–40 % e o que separa entrada vazia de string, a regra da entrada real, nao a de fraca).
 * SOMADA = o PAR do MPPT com a leitura somada numa entrada so (sg-str-somada, 18/11/2026). O SG350HX tem 12 MPPT, cada um com as
 *    strings 2k-1 e 2k. Regra de campo do humano (18/11/2026): quando uma string do par mede ~2x as irmas e a outra 0 A, as DUAS geram
 *    em campo; o inversor mede a soma numa entrada so (falha de medicao interna; o valor e fisicamente impossivel para uma string) e o
 *    caso pede inspecao do inversor em campo. Regra: no pico, uma do par com ate MORTA_A e a outra com SOMADA (1,6x) ou mais a mediana
 *    das IRMAS (as entradas com mais de IRMA_A no instante, a mesma da razao). Nao a das reais: com metade das strings do inversor
 *    mortas a mediana das reais cai a metade e uma string sadia ao lado de uma morta pareceria a soma (o ensaio forja esse dia).
 *    Medido no logger (diario de 22/05 a 17/11/2026, 56 eletrocentros, refeito pelo produto em 18/11): a regra acha os 44 pares ativos
 *    da varredura e nenhum outro; a entrada alta fica entre 1,78x e 2,18x a mediana das irmas (23 a 31,8 A com as irmas a ~13 A); as
 *    9 sem corrente de verdade continuam morta (a par delas tambem zerada, ou a ~100 %). O limiar e o lado de baixo do que se viu, com
 *    folga; nao e a corrente de curto-circuito do modulo (PENDENTE-HUMANO, datasheet do modulo). A zerada SAI de morta; as duas ficam
 *    fora da mais fraca, da mais forte e da contagem das sem corrente na dispersao. Nao confundir com a S9 do M1/TS2/INV06: sem corrente de verdade, a par a ~100 %.
 * A REFERENCIA DOS VIZINHOS (sungrow-somada-vizinhos, 16/12/2026). Quando a MAIORIA dos pares do inversor esta somada, a mediana das irmas
 *    dobra junto e a regra acima se cega: M4/TS5/INV17 em 14/12/2026, dez pares com 22 a 29 A numa entrada e zero na outra, as irmas a
 *    27,8 A e os 21 vizinhos do eletrocentro a 13,9 A; as dez zeradas sairam como sem corrente, com a energia do inversor a 96 % dos pares.
 *    Regra (refVizinhos): a referencia passa a ser a mediana dos outros inversores do eletrocentro no dia quando (1) a do proprio inversor
 *    e SOMADA (1,6x) ou mais a deles E (2) ao menos METADE dos pares com corrente tem uma zerada e a outra a 1,6x ou mais a deles. Nesse
 *    dia a zerada com a par viva e `somada` mesmo abaixo de 1,6x (o par sombreado soma menos: S21 a 1,59x em 14/12, S15 a 1,15x em 13/12):
 *    num inversor que ja mede assim, o zero nao prova string sem corrente. As duas zeradas do par continuam sem corrente.
 *    Medido em 292.173 inversor-dias (ate 14/12/2026): vale em 4. So a condicao (1) pegaria 164, 159 deles sem metade dos pares
 *    zerados (o pico do inversor num vao de nuvem dos vizinhos); so a (2) pegaria mais 22, com a mediana propria ainda certa (M5/TS3/INV19,
 *    7 de 11 pares) ou a par das zeradas sem a soma.
 */
const RAZAO_REAL = 0.40;
const DIAS_REAL = 3;
const MORTA_A = 0.5;
const FRACA = 0.50;
const JANELA_FRACA = 30;
const IRMA_A = 1;      // irma = entrada com mais de 1 A no instante (a mediana nao se contamina com as vazias)
const SOMADA = 1.6;   // a entrada alta do par somado: 1,6x a mediana das IRMAS ou mais (sg-str-somada)

/* a par da string n no MPPT (strings 2k-1 e 2k = MPPT k) */
const parDe = (n) => (n % 2 ? n + 1 : n - 1);
/* leitura somada num instante: a string com ate MORTA_A e a par dela com SOMADA x a mediana das IRMAS ou mais (x e xp em A; mi a
   mediana das entradas com mais de IRMA_A no instante, a `md` do razoes) */
const somadaEm = (x, xp, mi) => x != null && xp != null && mi != null && mi > 0 && x <= MORTA_A && xp >= SOMADA * mi;
/* o mesmo, no inversor-dia com a referencia dos vizinhos (viz): basta a par viva */
const somadaNoDia = (x, xp, mi, viz) => somadaEm(x, xp, mi) || (!!viz && x != null && xp != null && x <= MORTA_A && xp > IRMA_A);

const mediana = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

/* razao de cada entrada contra a mediana das irmas, num instante. `c` = { n: corrente | null } */
function razoes(c) {
  const irm = Object.values(c).filter((x) => x != null && x > IRMA_A);
  const md = mediana(irm);
  const r = {};
  if (md) for (const [n, x] of Object.entries(c)) if (x != null) r[n] = x / md;
  return { md, r };
}

/* a referencia dos vizinhos de um inversor-dia, em A, ou null (a propria vale). l e L: linhas { inv, h: 'HH:MM' do pico, md, pk: [24] } do
   mesmo eletrocentro e dia. Vizinho: mediana propria acima do piso; os de pico a ate VIZ_MIN minutos (a mesma irradiancia) se forem ao
   menos VIZ_N, senao todos; menos de VIZ_N, null */
const VIZ_N = 3, VIZ_MIN = 30;
function refVizinhos(l, L, piso) {
  if (!(l.md > piso)) return null;
  const pares = [];
  for (let k = 0; k + 1 < l.pk.length; k += 2) { const a = l.pk[k], b = l.pk[k + 1]; if (a != null && b != null && Math.max(a, b) > IRMA_A) pares.push([Math.min(a, b), Math.max(a, b)]); }
  if (pares.filter((p) => p[0] <= MORTA_A).length * 2 < pares.length) return null;
  const min = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const V = L.filter((v) => v.inv !== l.inv && v.md > piso), perto = V.filter((v) => Math.abs(min(v.h) - min(l.h)) <= VIZ_MIN);
  const W = perto.length >= VIZ_N ? perto : V;
  if (W.length < VIZ_N) return null;
  const ref = mediana(W.map((v) => v.md));
  if (l.md < SOMADA * ref || pares.filter((p) => somadaEm(p[0], p[1], ref)).length * 2 < pares.length) return null;
  return ref;
}

/* funde o estado acumulado com as observacoes da rodada.
   estado: [{ ufv, ts, inv, g, n, ok: [ate DIAS_REAL dias], ultimo_ok }] — so entradas que ja passaram de 40 % um dia.
   obs: [{ ufv, ts, inv, g, dia, c }] — corrente no PICO de cada inversor-dia. Dia VALIDO: mediana das irmas > piso.
   Idempotente: rodar duas vezes sobre os mesmos dias da o mesmo estado (os dias sao um CONJUNTO, nunca uma soma). */
function fundeEntradas(estado, obs, piso) {
  const m = new Map();
  const k = (o, n) => o.ufv + '|' + o.ts + '|' + o.inv + '|' + o.g + '|' + n;
  for (const e of estado || []) m.set(k(e, e.n), { ...e, ok: (e.ok || []).slice() });
  for (const o of obs) {
    const { md, r } = razoes(o.c);
    if (!md || md <= piso) continue;
    for (const [n, x] of Object.entries(r)) {
      if (x < RAZAO_REAL) continue;
      const kk = k(o, n);
      const e = m.get(kk) || { ufv: o.ufv, ts: o.ts, inv: o.inv, g: o.g, n: Number(n), ok: [], ultimo_ok: null };
      if (!e.ok.includes(o.dia)) { e.ok.push(o.dia); e.ok.sort(); if (e.ok.length > DIAS_REAL) e.ok = e.ok.slice(0, DIAS_REAL); }
      if (!e.ultimo_ok || o.dia > e.ultimo_ok) e.ultimo_ok = o.dia;
      m.set(kk, e);
    }
  }
  return [...m.values()].sort((a, b) => (k(a, a.n) < k(b, b.n) ? -1 : 1));
}

/* Map(ufv|ts|inv|g -> { reais: Set(n), ultimo_ok: {n: dia} }) a partir do estado fundido */
function indiceReais(estado) {
  const I = new Map();
  for (const e of estado) {
    if ((e.ok || []).length < DIAS_REAL) continue;
    const kk = e.ufv + '|' + e.ts + '|' + e.inv + '|' + e.g;
    if (!I.has(kk)) I.set(kk, { reais: new Set(), ultimo_ok: {} });
    I.get(kk).reais.add(Number(e.n));
    I.get(kk).ultimo_ok[e.n] = e.ultimo_ok;
  }
  return I;
}

/* dispersao SO entre as entradas reais, com o zero DENTRO (string morta e 0 %, nao ausencia).
   Devolve { n, med, min_pct, max_pct, min_n, mortas, somadas } ou null (menos de 3 lidas, ou mediana <= piso).
   `mortas` so e contada com a mediana acima de `pisoClasse` (o piso de leitura). Com `pares` (as entradas sao as 24 STRINGS do SG350HX,
   2k-1 e 2k no MPPT k; nunca para os MPPT) e a mediana acima do piso de classe, o par do MPPT com a leitura somada (somadaEm, nos dois
   sentidos; a par pode nao ser real) sai da mais fraca, da mais forte e das mortas, e conta em `somadas` (pares). A mediana fica com as
   duas: a soma do par e a corrente do MPPT. `viz`: a referencia dos vizinhos do inversor-dia, quando ela vale (refVizinhos). */
function dispersao(c, reais, piso, pisoClasse, pares, viz) {
  if (!reais || !reais.size) return null;
  const v = [];
  for (const n of reais) { const x = c[n]; if (x != null) v.push([n, x]); }
  if (v.length < 3) return null;
  const md = viz || mediana(v.map((p) => p[1]));   // com onze pares somados a mediana das reais e zero: vale a dos vizinhos
  if (!(md > piso)) return null;
  const classe = md > (pisoClasse == null ? piso : pisoClasse);
  const fora = new Set(), mi = viz || razoes(c).md;
  if (classe && pares) for (const [n] of v) { const p = parDe(Number(n)); if (somadaNoDia(c[n], c[p], mi, viz) || somadaNoDia(c[p], c[n], mi, viz)) fora.add(Number(n)); }
  const w = v.filter((p) => !fora.has(Number(p[0])));
  // todos os pares somados: a soma do par dividida pelas duas (nenhuma entrada mede a propria string)
  const u = w.length ? w : viz ? v.map(([n, x]) => [n, (x + (c[parDe(Number(n))] || 0)) / 2]) : v;
  let min = u[0];
  for (const p of u) if (p[1] < min[1] || (p[1] === min[1] && p[0] < min[0])) min = p;
  const mx = Math.max(...u.map((p) => p[1]));
  let mortas = 0;
  if (classe) for (const [, x] of w) if (x <= MORTA_A) mortas++;
  const r2 = (x) => Math.round(x * 100) / 100;
  return { n: v.length, med: r2(md), min_pct: r2((min[1] / md) * 100), max_pct: r2((mx / md) * 100),
    min_n: Number(min[0]), mortas, somadas: new Set([...fora].map((n) => Math.ceil(n / 2))).size };
}

/* o ALARME de uma string real, a partir dos dias em ordem: dias = [{ dia, x, md, xp, mi, viz }] (corrente da string, mediana das
   reais, corrente da PAR do MPPT e mediana das IRMAS, no pico; viz = a referencia dos vizinhos, quando vale, e entao mi = viz; xp, mi e viz opcionais). So contam dias VALIDOS (md > piso e x lido).
   Devolve null (normal) ou { classe, pct, pct_dia, dia, desde, dias_fora, n_janela }:
   - somada: o ultimo dia valido com a leitura somada no MPPT (somadaEm: x <= MORTA_A e xp >= SOMADA x mi); `desde` = inicio do
     trecho final somado; `pct_alta` = a entrada alta em % da mediana das irmas (sg-str-somada). Vem ANTES da morta: e a zerada que
     sai dela;
   - morta: o ultimo dia valido com x <= MORTA_A; `desde` = inicio do trecho final morto;
   - fraca: a mediana dos ultimos JANELA_FRACA dias validos abaixo de FRACA; `desde` = primeiro dia do trecho final em
     que essa mediana (calculada dia a dia, sobre a janela que termina nele) ficou abaixo de FRACA. */
function alarme(dias, piso) {
  const v = dias.filter((d) => d.x != null && d.md > piso).map((d) => ({ ...d, r: d.x / d.md }));
  if (!v.length) return null;
  const u = v[v.length - 1];
  const r1 = (x) => Math.round(x * 1000) / 10;
  if (somadaNoDia(u.x, u.xp, u.mi, u.viz)) {
    let j = v.length - 1;
    while (j > 0 && somadaNoDia(v[j - 1].x, v[j - 1].xp, v[j - 1].mi, v[j - 1].viz)) j -= 1;
    return { classe: 'somada', pct: r1(u.r), pct_dia: r1(u.r), pct_alta: r1(u.xp / u.mi), dia: u.dia, desde: v[j].dia, dias_fora: v.length - j,
      n_janela: 1, ...(j === 0 ? { desde_o_inicio: 1 } : {}) };
  }
  if (u.x <= MORTA_A) {
    let j = v.length - 1;
    while (j > 0 && v[j - 1].x <= MORTA_A) j -= 1;
    return { classe: 'morta', pct: r1(u.r), pct_dia: r1(u.r), dia: u.dia, desde: v[j].dia, dias_fora: v.length - j, n_janela: 1,
      ...(j === 0 ? { desde_o_inicio: 1 } : {}) };
  }
  const medJ = (i) => mediana(v.slice(Math.max(0, i - JANELA_FRACA + 1), i + 1).map((d) => d.r));
  const m = medJ(v.length - 1);
  if (!(m < FRACA)) return null;
  let j = v.length - 1;
  while (j > 0 && medJ(j - 1) < FRACA) j -= 1;
  // `desde_o_inicio`: o trecho comeca no primeiro dia lido — a string ja estava assim ANTES da janela, e `desde` e so
  // o limite do que se leu (a tela diz "pelo menos desde")
  return { classe: 'fraca', pct: r1(m), pct_dia: r1(u.r), dia: u.dia, desde: v[j].dia, dias_fora: v.length - j,
    n_janela: Math.min(JANELA_FRACA, v.length), ...(j === 0 ? { desde_o_inicio: 1 } : {}) };
}

module.exports = { RAZAO_REAL, DIAS_REAL, MORTA_A, FRACA, JANELA_FRACA, IRMA_A, SOMADA, parDe, somadaEm, somadaNoDia, refVizinhos, mediana, razoes, fundeEntradas,
  indiceReais, dispersao, alarme };
