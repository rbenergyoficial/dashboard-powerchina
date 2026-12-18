'use strict';
/*
 * lib-sungrow-dia.js — a situação das STRINGS e dos MPPT dia a dia (sungrow-alarme-dia, 18/12/2026).
 *
 * Pedido do humano (18/12/2026), sobre a tela Anterior da PV · Sungrow no SIGO: "veja porque os dados dos cards não se altera, alterando dia,
 * mes ou até mesmo ano"; depois da auditoria, "Montar a correção". Os cartões e as duas listas da aba Strings e MPPT leem o sg_str_alarme e o
 * sg_mppt, que são um RETRATO só do último dia. Aqui sai o mesmo retrato para CADA dia, como se aquele dia fosse o último:
 *   - strings: a mesma regra do sg_str_alarme (lib-strings.alarme sobre os dias até D; sem corrente e leitura somada no último dia válido até D,
 *     fraca pela mediana dos 30 últimos dias válidos até D), as entradas REAIS na data D (o 3º dia a 40 % já tinha passado), o último dia com
 *     corrente até D e o resumo por usina (strings com corrente contra a placa) na data D;
 *   - MPPT: o mesmo ranking do sg_mppt na janela dos 30 dias que terminam em D (mediana da razão, ao menos 5 dias, déficit em módulos). Para
 *     ficar leve, de cada dia vão só os MPPT que a tela usa: com um módulo a menos ou mais (mod >= 1), com uma string aberta (mod <= -1 e
 *     corrente abaixo de 70 %) e os 20 mais afastados de cada usina; e, por inversor, a menor razão dos seus MPPT (coluna "MPPT mais fraco").
 * Nenhuma regra nova: no último dia o resultado é o próprio retrato (o gerador confere e diz no log; o ensaio prova).
 *
 * Grava hist/sg_alarme_dia_<AAAA-MM-DD>.json, um arquivo por dia (~8 KB comprimido; a tela pede só o dia escolhido: por mês seriam até 250 KB,
 * medido com o dado de abr–dez/2026) e o índice hist/sg_alarme_dia_indice.json (os dias gravados e o esquema; a tela não lê). Dia já gravado
 * só é refeito se está nos últimos DIAS_REFAZ dias ou se o esquema mudou: o arquivo do MPPT por eletrocentro guarda um ano, e o dia velho não
 * deve ser refeito com a janela cortada.
 */
const STRL = require('./lib-strings.js');

const ESQUEMA = 1;
const DIAS_REFAZ = 40;
const DIA = 864e5;
const isoD = (ms) => new Date(ms).toISOString().slice(0, 10);
const desloca = (d, n) => isoD(Date.parse(d + 'T00:00:00Z') + n * DIA);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
const nomeArq = (d) => 'hist/sg_alarme_dia_' + d + '.json';
const INDICE = 'hist/sg_alarme_dia_indice.json';

/* lib-strings.alarme para CADA dia: out[i] = alarme(dias.slice(0, i + 1), piso), sem refazer a conta inteira a cada dia (o mesmo trecho
   final e a mesma mediana de 30 dias, guardados enquanto andam). O ensaio confere contra o alarme() em cada corte */
function alarmeSerie(dias, piso) {
  const { MORTA_A, FRACA, JANELA_FRACA, somadaEm, mediana } = STRL;
  const out = new Array(dias.length).fill(null);
  const v = [];
  dias.forEach((d, i) => { if (d.x != null && d.md > piso) v.push({ ...d, r: d.x / d.md, i }); });
  const r1 = (x) => Math.round(x * 1000) / 10;
  const som = v.map((d) => somadaEm(d.x, d.xp, d.mi)), mor = v.map((d) => d.x <= MORTA_A);
  /* a mediana da lib é a de cima (s[n >> 1]): ela fica abaixo de FRACA quando mais de n >> 1 dias da janela estão abaixo. A contagem decide;
     a mediana só é calculada no dia que sai fraca (o valor vai na linha) */
  const ab = [0]; v.forEach((d, j) => ab.push(ab[j] + (d.r < FRACA ? 1 : 0)));
  const baixa = v.map((_, j) => { const a = Math.max(0, j - JANELA_FRACA + 1); return ab[j + 1] - ab[a] > ((j - a + 1) >> 1); });
  const medJ = (j) => mediana(v.slice(Math.max(0, j - JANELA_FRACA + 1), j + 1).map((d) => d.r));
  let sS = 0, sM = 0, sF = 0;
  for (let j = 0; j < v.length; j += 1) {
    sS = j > 0 && som[j - 1] ? sS : j;
    sM = j > 0 && mor[j - 1] ? sM : j;
    sF = j > 0 && baixa[j - 1] ? sF : j;
    const u = v[j];
    let a = null;
    if (som[j]) {
      a = { classe: 'somada', pct: r1(u.r), pct_dia: r1(u.r), pct_alta: r1(u.xp / u.mi), dia: u.dia, desde: v[sS].dia, dias_fora: j - sS + 1,
        n_janela: 1, ...(sS === 0 ? { desde_o_inicio: 1 } : {}) };
    } else if (mor[j]) {
      a = { classe: 'morta', pct: r1(u.r), pct_dia: r1(u.r), dia: u.dia, desde: v[sM].dia, dias_fora: j - sM + 1, n_janela: 1,
        ...(sM === 0 ? { desde_o_inicio: 1 } : {}) };
    } else if (baixa[j]) {
      a = { classe: 'fraca', pct: r1(medJ(j)), pct_dia: r1(u.r), dia: u.dia, desde: v[sF].dia, dias_fora: j - sF + 1,
        n_janela: Math.min(JANELA_FRACA, j + 1), ...(sF === 0 ? { desde_o_inicio: 1 } : {}) };
    }
    const fim = j + 1 < v.length ? v[j + 1].i : dias.length;
    for (let i = u.i; i < fim; i += 1) out[i] = a;
  }
  return out;
}

/* o sg_str_alarme de cada dia D, de `de` até `ate`. Entradas iguais às do gerador (lib-sungrow-str, passo 3): sDia (o diário por
   eletrocentro), ENT (o estado fundido das entradas, com os DIAS_REAL primeiros dias a 40 %), REAIS (o índice dele), o piso e a placa
   por usina. Devolve Map(D -> { ate: D, resumo, serie }) com a serie na ordem do retrato */
function alarmesPorDia({ sDia, ENT, REAIS, piso, nEnt, placaDe, usinas }) {
  const virou = new Map();
  for (const e of ENT) if (e.g === 's' && (e.ok || []).length >= STRL.DIAS_REAL) virou.set(e.ufv + '|' + e.ts + '|' + e.inv + '|' + Number(e.n), e.ok[STRL.DIAS_REAL - 1]);
  let de = '', ate = '';
  for (const L of Object.values(sDia)) for (const l of L) { if (!de || l.d < de) de = l.d; if (l.d > ate) ate = l.d; }
  const DIAS = []; for (let d = de; d && d <= ate; d = desloca(d, 1)) DIAS.push(d);
  const pos = new Map(DIAS.map((d, i) => [d, i]));
  const SER = DIAS.map(() => []);
  for (const [k, L] of Object.entries(sDia)) {
    const [u, ts] = k.split('_');
    const porInv = {};
    for (const l of L) (porInv[l.inv] || (porInv[l.inv] = [])).push(l);
    for (const [inv, ls0] of Object.entries(porInv)) {
      const R = REAIS.get(u + '|' + ts + '|' + inv + '|s'); if (!R) continue;
      const ls = ls0.slice().sort((a, b) => (a.d < b.d ? -1 : 1)), chave = u + '|' + ts + '|' + inv + '|';
      // a regra do fundeEntradas para o "último com corrente": razão >= RAZAO_REAL contra a mediana das irmãs, com essa mediana acima do piso
      const rz = ls.map((l) => { const { md, r } = STRL.razoes(Object.fromEntries(l.pk.map((x, i) => [i + 1, x]))); return md && md > piso ? r : null; });
      const iDia = new Map(ls.map((l, i) => [l.d, i]));
      /* 🔴 as ERAS do inversor: o conjunto das reais muda no dia em que uma string vira real, e com ele a mediana das reais (o denominador de
         toda a série) e os candidatos. Cada era usa o conjunto que valia nela; o dia D pega a conta da era que o contém (medido no ensaio: com
         o conjunto de hoje, o dia anterior à virada sai com outra mediana) */
      const eras = [...new Set([...R.reais].map((n) => virou.get(chave + n)).filter(Boolean))].sort();
      eras.forEach((e0, ne) => {
        const xa = pos.get(e0), xb = ne + 1 < eras.length ? pos.get(eras[ne + 1]) - 1 : DIAS.length - 1;
        const reais = [...R.reais].filter((n) => virou.get(chave + n) <= e0);
        let iFim = ls.length - 1; while (iFim > 0 && ls[iFim].d > DIAS[xb]) iFim -= 1;
        const lsE = ls.slice(0, iFim + 1);
        const mds = lsE.map((l) => STRL.mediana(reais.map((n) => l.pk[n - 1]).filter((x) => x != null)));
        const cand = new Set(reais); for (const n of reais) { const p = STRL.parDe(n); if (p >= 1 && p <= nEnt) cand.add(p); }
        for (const n of [...cand].sort((a, b) => a - b)) {
          const p = STRL.parDe(n), real = reais.includes(n);
          const S = alarmeSerie(lsE.map((l, i) => ({ dia: l.d, x: l.pk[n - 1], md: mds[i], xp: l.pk[p - 1], mi: l.md })), piso);
          let ult = null;
          for (let i = 0; i < lsE.length; i += 1) {
            if (rz[i] && rz[i][n] != null && rz[i][n] >= STRL.RAZAO_REAL) ult = ls[i].d;
            const al = S[i]; if (!al || (!real && al.classe !== 'somada')) continue;
            const ii = iDia.get(al.dia), x0 = Math.max(xa, pos.get(ls[i].d)), x1 = Math.min(xb, i + 1 < ls.length ? pos.get(ls[i + 1].d) - 1 : DIAS.length - 1);
            for (let x = x0; x <= x1; x += 1) {
              const A = { ufv: u, ts, inv, str: n, ...al, a: r2(ls[ii].pk[n - 1]), med_a: r2(mds[ii]), ultimo_com_corrente: real ? ult : null };
              if (al.classe === 'somada') { A.mppt = Math.ceil(n / 2); A.str_alta = p; A.a_alta = r2(ls[ii].pk[p - 1]); A.irmas_a = r2(ls[ii].md); if (!real) A.fora_da_apuracao = 1; }
              SER[x].push(A);
            }
          }
        }
      });
    }
  }
  // as entradas reais de cada usina, pela data em que viraram reais (o resumo do dia conta as que já tinham virado)
  const vU = {}; for (const [kk, d] of virou) { const u = kk.split('|')[0]; (vU[u] || (vU[u] = [])).push(d); }
  for (const u of Object.keys(vU)) vU[u].sort();
  const ORD = { morta: 0, somada: 1, fraca: 2 };
  const out = new Map();
  DIAS.forEach((D, x) => {
    const serie = SER[x].sort((a, b) => (a.classe !== b.classe ? ORD[a.classe] - ORD[b.classe] : a.pct - b.pct || (a.ufv + a.ts + a.inv < b.ufv + b.ts + b.inv ? -1 : 1) || a.str - b.str));
    const resumo = usinas.map((u) => {
      let n = 0; for (const d of vU[u] || []) { if (d > D) break; n += 1; }
      const som = serie.filter((a) => a.ufv === u && a.classe === 'somada');
      n += som.filter((a) => a.fora_da_apuracao).length;
      const placa = placaDe(u);
      return { ufv: u, strings_com_corrente: n, placa, sem_corrente_no_registro: placa - n, mppt_somada: som.length };
    });
    out.set(D, { ate: D, resumo, serie });
  });
  return out;
}

/* o sg_mppt de cada dia D (a janela dos `janela` dias que terminam em D), reduzido ao que a tela usa. Entradas iguais às do gerador:
   mSeries (Map/objeto k -> linhas { d, inv, r: [12], i: [12] }), o número de MPPT, os módulos por string e o mínimo de dias.
   Devolve { inv: [chaves], dias: Map(D -> { de, ate: D, serie, mi }) }; mi alinhado com inv (a menor razão dos MPPT do inversor) */
function mpptPorDia({ mSeries, nMppt, modString, diasMin, janela }) {
  let de = '', ate = '';
  for (const L of Object.values(mSeries)) for (const l of L) { if (!de || l.d < de) de = l.d; if (l.d > ate) ate = l.d; }
  const DIAS = []; for (let d = de; d && d <= ate; d = desloca(d, 1)) DIAS.push(d);
  const pos = new Map(DIAS.map((d, i) => [d, i]));
  const INV = [], grupos = [];
  for (const [k, serie] of Object.entries(mSeries)) {
    const [u, ts] = k.split('_'), porInv = {};
    for (const l of serie) (porInv[l.inv] || (porInv[l.inv] = [])).push(l);
    for (const [inv, L] of Object.entries(porInv)) { INV.push(u + '/' + ts + '/' + inv); grupos.push({ u, ts, inv, L: L.slice().sort((a, b) => (a.d < b.d ? -1 : 1)).map((l) => ({ x: pos.get(l.d), l })) }); }
  }
  const ordem = INV.map((k, j) => [k, j]).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
  const invOrd = ordem.map((o) => o[0]), jDe = new Map(ordem.map((o, n) => [o[1], n]));
  const RK = DIAS.map(() => []), MI = DIAS.map(() => new Array(invOrd.length).fill(null));
  /* a mediana de cima (a mesma do gerador: v[n >> 1], sem os nulos) sobre vetores numéricos: NaN = sem leitura */
  const bR = new Float64Array(janela), bI = new Float64Array(janela);
  grupos.forEach((g, gj) => {
    const n = g.L.length, RR = [], II = [];
    for (let m = 0; m < nMppt; m += 1) {
      RR.push(Float64Array.from(g.L, (o) => (o.l.r && o.l.r[m] != null ? o.l.r[m] : NaN)));
      II.push(Float64Array.from(g.L, (o) => (o.l.i && o.l.i[m] != null ? o.l.i[m] : NaN)));
    }
    let lo = 0, hi = 0, pl = -1, ph = -1, ant = null;
    for (let x = 0; x < DIAS.length; x += 1) {
      while (hi < n && g.L[hi].x <= x) hi += 1;
      while (lo < hi && g.L[lo].x <= x - janela) lo += 1;
      if (hi === lo) continue;
      if (lo === pl && hi === ph) { ant.linhas.forEach((o) => RK[x].push(o)); MI[x][jDe.get(gj)] = ant.mi; continue; }   // a mesma janela do dia anterior
      let mn = null; const linhas = [];
      for (let m = 0; m < nMppt; m += 1) {
        let k = 0, q = 0;
        for (let t = lo; t < hi; t += 1) { const v = RR[m][t], w = II[m][t]; if (v === v) bR[k++] = v; if (w === w) bI[q++] = w; }
        if (k < diasMin) continue;
        const rm = bR.subarray(0, k).sort()[k >> 1], im = q ? bI.subarray(0, q).sort()[q >> 1] : null;
        linhas.push({ ufv: g.u, ts: g.ts, inv: g.inv, mppt: m + 1, r: rm, i: im, dias: k, mod: Math.round((1 - rm) * modString * 100) / 100 });
        if (mn == null || rm < mn) mn = rm;
      }
      ant = { linhas, mi: r4(mn) }; pl = lo; ph = hi;
      linhas.forEach((o) => RK[x].push(o)); MI[x][jDe.get(gj)] = ant.mi;
    }
  });
  const chaveInv = (o) => o.ufv + '/' + o.ts + '/' + o.inv;
  const dias = new Map();
  DIAS.forEach((D, x) => {
    const rank = RK[x].sort((a, b) => a.r - b.r || (chaveInv(a) < chaveInv(b) ? -1 : chaveInv(a) > chaveInv(b) ? 1 : 0) || a.mppt - b.mppt);
    const fica = new Set();
    rank.forEach((o, n) => { if (o.mod >= 1 || (o.mod <= -1 && o.i < 0.7)) fica.add(n); });
    const porU = {}; rank.forEach((o, n) => (porU[o.ufv] || (porU[o.ufv] = [])).push(n));
    for (const L of Object.values(porU)) L.slice().sort((a, b) => Math.abs(rank[b].mod) - Math.abs(rank[a].mod) || a - b).slice(0, 20).forEach((n) => fica.add(n));
    const serie = rank.filter((o, n) => fica.has(n)).map((o) => ({ ...o, r: r4(o.r), i: r4(o.i) }));
    dias.set(D, { de: desloca(D, -(janela - 1)), ate: D, serie, mi: MI[x] });
  });
  return { inv: invOrd, dias };
}

/* grava um arquivo por dia: { dia, inv, str, mppt } (str = o sg_str_alarme do dia, mppt = o sg_mppt reduzido do dia). Refaz os últimos
   DIAS_REFAZ dias, o dia que o índice não tem e todos quando o esquema do índice é outro; devolve os dias gravados */
async function grava({ strDia, mpptDia, escreve, leAnterior, pesos, agora }) {
  const todos = [...new Set([...strDia.keys(), ...(mpptDia ? mpptDia.dias.keys() : [])])].sort();
  if (!todos.length) return [];
  const corte = desloca(todos[todos.length - 1], -(DIAS_REFAZ - 1));
  const ant = await leAnterior(INDICE), tem = new Set(ant && ant.esquema === ESQUEMA ? ant.dias || [] : []);
  const gravados = [];
  for (const d of todos) {
    if (d < corte && tem.has(d)) continue;
    await escreve(nomeArq(d), { gerado_em: agora, esquema: ESQUEMA, dia: d,
      regra: 'o dia D como se fosse o último: str = o sg_str_alarme de D (sem corrente e leitura somada no último dia válido até D, fraca pela'
        + ' mediana dos 30 últimos dias válidos até D, entradas reais na data D); mppt = o sg_mppt na janela dos 30 dias que terminam em D, só os'
        + ' MPPT com mod >= 1, com uma string aberta (mod <= -1 e corrente abaixo de 70 %) e os 20 mais afastados de cada usina; mppt.mi = a menor'
        + ' razão dos MPPT de cada inversor, na ordem de inv',
      inv: mpptDia ? mpptDia.inv : [], str: strDia.get(d) || null, mppt: mpptDia && mpptDia.dias.get(d) || null });
    gravados.push(d); tem.add(d);
  }
  if (gravados.length) pesos[INDICE] = await escreve(INDICE, { gerado_em: agora, esquema: ESQUEMA, de: todos[0], ate: todos[todos.length - 1], dias: [...tem].sort() });
  return gravados;
}

module.exports = { ESQUEMA, DIAS_REFAZ, INDICE, nomeArq, alarmeSerie, alarmesPorDia, mpptPorDia, grava };
