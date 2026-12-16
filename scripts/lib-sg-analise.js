'use strict';
/*
 * lib-sg-analise.js — o dado da tela PV · Sungrow analítica em colunas compactas (dados-sungrow-analitico, 16/12/2026).
 *
 * Por que existe: a tela cruza 1.155 inversores × todos os dias do logger (disponibilidade, energia, conversão, temperatura, isolamento,
 * limitação, strings, MPPT, códigos, eletrocentro a cada 5 min e caixas PID). Somando os sg_* que ela teria de abrir no navegador, são
 * mais de 700 MB de JSON. Aqui cada grandeza vira UMA coluna de inteiros (inversor × dia), comprimida: ~4 MB na abertura, o resto sob
 * demanda, por eletrocentro.
 *
 * Nenhuma conta nova sobre a medida: a lib só reorganiza o que o gen-sungrow e o gen-inv-logger já publicaram. As duas contas que faz
 * estão ditas aqui: conversão do dia = energia CA ÷ energia CC, só no dia inteiro e com mais de 50 kWh; string "viva" = corrente no pico
 * acima de 10 % da mediana das irmãs, e o par do MPPT com uma entrada em zero e a outra em 1,6 vez a mediana ou mais conta como LEITURA
 * SOMADA (as duas vivas), nunca como string sem corrente. No dia em que a maioria dos pares do inversor está assim, a mediana das irmãs
 * dobra junto: a fonte traz em `mv` a dos vizinhos, que vale no lugar dela.
 *
 * Posição de uma célula: c = inversor × ND + dia. Sem leitura = 65535 (2 bytes) ou 255 (1 byte). Dia fora da janela NÃO entra (cel = -1):
 * as fontes não fecham no mesmo dia (a disponibilidade espera a irradiância), e um dia a mais cairia no inversor seguinte.
 *
 * monta(le, grava, opcoes): le(nome) -> Promise do objeto (null = não existe); grava(nome, objeto) -> Promise.
 */
const zlib = require('zlib');
const DIA = 864e5, X16 = 65535, X8 = 255;
const USINAS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'];
const DIAS_MAX = 400;          // a janela da tela: os últimos 400 dias
const DIAS_5MIN = 7;           // a curva e a corrente de cada string a cada 5 min (o mês inteiro fica no hist/sg_str_*)
const z64 = (b) => zlib.gzipSync(b, { level: 9 }).toString('base64');
const zb = (a) => z64(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
const zj = (o) => z64(Buffer.from(JSON.stringify(o)));
const cl = (v, a, b) => Math.max(a, Math.min(b, Math.round(v)));
const hm = (s) => (s ? +s.slice(0, 2) * 12 + Math.floor(+s.slice(3, 5) / 5) : X8);
const codStr = (c) => { c = +c; return c >= 532 && c <= 547 ? c - 531 : c >= 564 && c <= 579 ? c - 547 : 0; };   // conexão reversa da string 1 a 32

/* a razão do dia também saiu contra a mediana dobrada? Só se, nela, metade dos pares com corrente tem uma entrada em zero; a soma que
   aparece só na hora do pico (M1/TS7/INV02 em 19/07/2026) deixa a razão do dia certa */
function dobrado(r) {
  let n = 0, z = 0; for (let m = 0; r && m < 12; m++) { const a = r[2 * m], b = r[2 * m + 1]; if (a == null || b == null || Math.max(a, b) < 10) continue; n++; if (Math.min(a, b) < 10) z++; }
  return n > 0 && z * 2 >= n;
}

async function monta(le, grava, opc) {
  opc = opc || {};
  const exige = async (n) => { const j = await le(n); if (!j) throw new Error(n + ' ausente: nada gravado'); return j; };
  const q = await exige('sg_disp_inv_dia.json');
  if (!q.inv || !Array.isArray(q.dias) || !q.dias.length) throw new Error('sg_disp_inv_dia.json vazio: nada gravado');
  const K = Object.keys(q.inv).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const fim = q.dias[q.dias.length - 1], t1 = Date.parse(fim);
  const t0 = Math.max(Date.parse(q.dias[0]), t1 - ((opc.dias || DIAS_MAX) - 1) * DIA), de = new Date(t0).toISOString().slice(0, 10);
  const ND = (t1 - t0) / DIA + 1, NI = K.length, N = NI * ND;
  const kI = {}; K.forEach((k, i) => { kI[k] = i; });
  const dI = (d) => (Date.parse(d) - t0) / DIA;
  const cel = (i, d) => { if (i == null) return -1; const j = dI(d); return j >= 0 && j < ND ? i * ND + j : -1; };
  const C = (T, v) => { const a = new T(N); if (v != null) a.fill(v); return a; };
  const TS = [...new Set(K.map((k) => k.split('/').slice(0, 2).join('/')))];
  const G = { e: C(Uint16Array, X16), tm: C(Uint16Array, X16), ef: C(Uint16Array, X16), iso: C(Uint16Array, X16), lim: C(Uint8Array, X8), dp: C(Uint16Array, X16),
    hop: C(Uint16Array, X16), ini: C(Uint8Array, X8), pm: C(Uint16Array, X16), par: C(Uint8Array), nv: C(Uint8Array, X8), rev: C(Uint8Array), som: C(Uint8Array), fra: C(Uint8Array), md: C(Uint16Array, X16) };
  K.forEach((k, i) => q.inv[k].d.forEach((v, j) => { const c = cel(i, q.dias[j]); if (v != null && c >= 0) G.dp[c] = Math.round(v * 100); }));

  // ── por usina: saúde, resumo do inversor-dia ──
  const FAM = [], EV = [], revPos = {}, REVC = [], SER = {}, COD = {}, fimH = C(Uint8Array, X8);
  for (const u of USINAS) {
    for (const r of (await exige('sg_saude_' + u + '.json')).serie) {
      const i = kI[u + '/' + r.ts + '/' + r.inv], c = cel(i, r.d); if (c < 0) continue;
      if (r.e != null) G.e[c] = cl(r.e * 10, 0, 65000);
      if (r.tm != null) G.tm[c] = cl(r.tm * 10, 0, 65000);
      if (r.iso != null) G.iso[c] = cl(r.iso, 0, 65000);
      if (r.lim != null) G.lim[c] = cl(r.lim * 2, 0, 250);
      if (r.ini) G.ini[c] = hm(r.ini);
      if (r.fim) fimH[c] = hm(r.fim);
      G.par[c] = r.p ? 1 : 0;
      for (const f in r.ev || {}) { let g = FAM.indexOf(f); if (g < 0) g = FAM.push(f) - 1; EV.push([c, g, r.ev[f]]); }
      const f = Object.entries(r.f || {}); if (f.length) COD[c] = f.map((x) => [+x[0], x[1]]);
      const S = f.filter((x) => codStr(x[0]));
      if (S.length) { G.rev[c] = S.length; const m = r.d.slice(0, 7) + u, P = revPos[m] = revPos[m] || Array(24).fill(0);
        S.forEach((x) => { const s = codStr(x[0]); if (s <= 24) P[s - 1]++; if (r.d === fim) REVC.push([i, s, x[1]]); }); }
    }
    for (const r of (await exige('sg_inv_dia_' + u + '.json')).serie) {
      const i = kI[r.chave], c = cel(i, r.d); if (c < 0) continue;
      if (r.h_op != null) G.hop[c] = cl(r.h_op, 0, 65000);
      if (!r.parcial && r.ecc > 50 && r.eca > 0) G.ef[c] = cl(r.eca / r.ecc * 1e4, 0, 65000);
      if (r.p_max != null) G.pm[c] = cl(r.p_max * 10, 0, 65000);
      if (r.sn) (SER[i] = SER[i] || []).push([dI(r.d), r.sn]);
    }
  }
  // a série que muda na posição: o logger confirma a troca registrada (inversor, dia, série que saiu, série que entrou)
  const TRL = []; for (const i in SER) { const a = SER[i].sort((x, y) => x[0] - y[0]); for (let j = 1; j < a.length; j++) if (a[j][1] !== a[j - 1][1]) TRL.push([+i, a[j][0], a[j - 1][1], a[j][1]]); }

  // ── por eletrocentro: strings, MPPT, curva, eletrocentro de 5 min ──
  const SOMC = [], FRAC = [], R = new Uint8Array(N * 12).fill(X8), A = new Uint8Array(N * 12).fill(X8);
  const mn = C(Uint8Array, X8), mk = C(Uint8Array), fr = C(Uint8Array, X8), fk = C(Uint8Array);
  const pesos = {}; const g = async (n, o) => { pesos[n] = await grava(n, Object.assign({ gerado_em: opc.agora || new Date().toISOString(), esquema: 1, de, ate: fim }, o)); };
  for (const t of TS) {
    const [u, s] = t.split('/'), a = u + '_' + s, inv = K.filter((k) => k.startsWith(t + '/')), n = inv.length, gI = {};
    inv.forEach((k, x) => { gI[k.split('/')[2]] = x; });
    const P = new Uint8Array(n * ND * 24).fill(X8), M = new Uint16Array(n * ND).fill(X16);
    for (const r of (await exige('sg_str_dia_' + a + '.json')).serie) {
      const x0 = gI[r.inv], i = kI[t + '/' + r.inv], c = cel(i, r.d); if (c < 0) continue;
      const d = dI(r.d), md = r.mv || r.md, z = .1 * md; M[x0 * ND + d] = cl(md * 100, 0, 65000); G.md[c] = M[x0 * ND + d];
      for (let x = 0; x < 24; x++) if (r.pk[x] != null && md > 0) P[(x0 * ND + d) * 24 + x] = cl(r.pk[x] / md * 100, 0, 250);
      if (!(md > 3)) continue;
      const fr1 = r.mv && dobrado(r.r) ? r.md / r.mv : 1, som1 = r.mv ? 1 : 1.6 * md;   // mv: a maioria dos pares do inversor somada; a zerada com a par viva (mais de 1 A) é somada
      let viv = 0, som = 0, fra = 0, m1 = 999, w1 = 0;
      for (let m = 0; m < 12; m++) {
        const v1 = r.pk[2 * m] || 0, v2 = r.pk[2 * m + 1] || 0;
        if ((v1 <= z && v2 > z && v2 >= som1) || (v2 <= z && v1 > z && v1 >= som1)) { viv += 2; som++; if (r.d === fim) SOMC.push([i, m + 1]); }
        else [v1, v2].forEach((v, y) => { if (v > z) viv++; if (v > z && v < .5 * md) { fra++; if (r.d === fim) FRAC.push([i, 2 * m + y + 1, Math.round(v / md * 100)]); } });
      }
      G.nv[c] = viv; G.som[c] = som; G.fra[c] = fra;
      for (let x = 0; x < 24; x++) if (r.pk[x] > z && r.r && r.r[x] != null && r.r[x] * fr1 < m1) { m1 = r.r[x] * fr1; w1 = x + 1; }
      if (w1) { fr[c] = cl(m1, 0, 250); fk[c] = w1; }
    }
    for (const r of (await exige('sg_mppt_' + a + '.json')).serie) {
      const c = cel(kI[t + '/' + r.inv], r.d); if (c < 0 || r.n < 3) continue; let m = 9, w = 0;
      for (let x = 0; x < 12; x++) { if (r.r[x] != null) { R[c * 12 + x] = cl((r.r[x] - .75) * 500, 0, 250); if (r.r[x] < m) { m = r.r[x]; w = x + 1; } } if (r.i[x] != null) A[c * 12 + x] = cl(r.i[x] * 100, 0, 250); }
      if (w) { mn[c] = cl((m - .75) * 500, 0, 250); mk[c] = w; }
    }
    const curva = (await exige('sg_curva_' + a + '.json')).serie.filter((r) => gI[r.inv] != null && dI(r.d) < ND && dI(r.d) >= ND - DIAS_5MIN);
    await g('sg_an_str_' + a + '.json', { inv, p: zb(P), m: zb(M), c: zj(curva.map((r) => [gI[r.inv], r.d, r.h0, r.p, r.t, r.lim])) });
    const E = new Uint16Array(ND * 288).fill(X16), Q = new Uint8Array(ND * 288).fill(X8), B = new Uint16Array(ND * 288).fill(X16);
    /* só a grade de 5 minutos: o coletor às vezes grava uma leitura solta entre dois passos (05/12/2026 01:51, 3.431 kW de madrugada) */
    const c5 = (r) => { const d = dI(r.t.slice(0, 10)); return d >= 0 && d < ND && +r.t.slice(14, 16) % 5 === 0 ? d * 288 + hm(r.t.slice(11, 16)) : -1; };
    for (const r of (await exige('sg_etc_' + a + '.json')).serie) { const c = c5(r); if (c < 0) continue; if (r.p != null) E[c] = cl(r.p, 0, 65000); if (r.rede != null) Q[c] = r.rede; }
    for (const r of (await exige('sg_pt_' + a + '.json')).serie) { const c = c5(r), b = Math.max(r.pt1 ?? -9, r.pt2 ?? -9); if (c >= 0 && b > -9) B[c] = cl(b * 10, 0, 65000); }
    const co = []; inv.forEach((k, x) => { for (let d = 0; d < ND; d++) { const y = COD[kI[k] * ND + d]; if (y) co.push([x, d, y]); } });
    await g('sg_an_det_' + a + '.json', { nom: n * 320, p: zb(E), n: zb(Q), b: zb(B), cod: zj(co) });
    const S5 = (await exige('sg_str_' + a + '.json')).serie.filter((r) => gI[r.inv] != null && dI(r.d) < ND && dI(r.d) >= ND - DIAS_5MIN).map((r) => [gI[r.inv], r.d, r.h0, r.reais, r.s]);
    await g('sg_an_s5_' + a + '.json', { c: zj(curva.map((r) => [gI[r.inv], r.d, r.h0, r.pdc, r.iso || null])), s: zj(S5) });
  }
  await g('sg_an_mppt.json', { r: zb(R), i: zb(A) });

  // ── usina por dia: contador, medidor, estação ──
  const nulo = () => Array(ND).fill(null), US = {};
  USINAS.forEach((u) => { US[u] = {}; ['c', 'm', 'l', 'poa', 'ta', 'tx', 'ur', 'ch', 'tmod', 'ws'].forEach((x) => { US[u][x] = nulo(); }); });
  for (const r of (await exige('perdas_diario.json')).serie) { const d = dI(r.dia); if (!(d >= 0 && d < ND)) continue;
    USINAS.forEach((u) => { US[u].c[d] = r[u + '_e_conta'] ?? null; US[u].m[d] = r[u + '_e_med'] ?? null; US[u].l[d] = r[u + '_e_liq'] ?? null; }); }
  for (const r of (await exige('estacao_dia.json')).serie) { const d = dI(r.d), o = US[r.u]; if (!o || !(d >= 0 && d < ND)) continue;
    o.poa[d] = r.poa ?? null; o.ta[d] = r.ta ?? null; o.tx[d] = r.ta_max ?? null; o.ur[d] = r.ur ?? null; o.ch[d] = r.chuva ?? null; o.tmod[d] = r.tm_sol ?? null; o.ws[d] = r.ws ?? null; }
  const TD = {}, TX = {}; TS.forEach((t) => { TD[t] = { b: nulo(), f: nulo() }; TX[t] = { ng: Array(ND).fill(0), nf: Array(ND).fill(0), h: nulo() }; });
  for (const r of (await exige('sg_ts_dia.json')).serie) { const t = r.ufv + '/' + r.ts, d = dI(r.d); if (!TD[t] || !(d >= 0 && d < ND)) continue;
    const b = Math.max(r.pt1_max ?? -1, r.pt2_max ?? -1); TD[t].b[d] = b < 0 ? null : b; TD[t].f[d] = r.inv_h_fora ?? null;
    TX[t].ng[d] = r.n_ger5 || 0; TX[t].nf[d] = r.n_fora || 0; TX[t].h[d] = (r.pt1_max ?? -1) > (r.pt2_max ?? -1) ? r.pt1_h : r.pt2_h; }

  // ── caixas PID ──
  const PID = {}, PX = {};
  for (const r of (await exige('sg_pid_dia.json')).serie) { const d = dI(r.d); if (!(d >= 0 && d < ND)) continue; const k = r.ufv + '/' + r.ts + '/' + r.pid;
    const o = PID[k] || (PID[k] = { t: nulo(), v: nulo(), al: Array(ND).fill(0), fa: Array(ND).fill(0) });
    o.t[d] = r.t_max ?? null; o.v[d] = r.v_max ?? null; o.al[d] = Object.keys(r.alarme || {}).length ? 1 : 0; o.fa[d] = Object.keys(r.falha || {}).length ? 1 : 0;
    const x = PX[k] || (PX[k] = { al: {}, fa: {}, iso: [999, 0], i: 0 });
    if (r.iso_min != null) { x.iso[0] = Math.min(x.iso[0], r.iso_min); x.iso[1] = Math.max(x.iso[1], r.iso_med ?? r.iso_min); } x.i = Math.max(x.i, r.i_max || 0);
    for (const c in r.alarme || {}) (x.al[d] = x.al[d] || []).push(+c); for (const c in r.falha || {}) (x.fa[d] = x.fa[d] || []).push(+c); }
  for (const u of USINAS) { const j = await le('sg_pid_5min_' + u + '.json'); if (!j) continue; const o = {}; let ini = null;
    for (const r of j.serie) { const d = dI(r.t.slice(0, 10)); if (!(d >= 0 && d < ND)) continue; if (ini == null || d < ini) ini = d; (o[r.chave] = o[r.chave] || []).push([d, hm(r.t.slice(11, 16)), r.temp, r.v, r.i]); }
    if (ini == null) continue; const n = ND - ini, X = {};
    for (const k in o) { const T = [0, 1, 2].map(() => new Uint8Array(n * 288).fill(X8)); o[k].forEach((r) => { const c = (r[0] - ini) * 288 + r[1]; T.forEach((y, w) => { if (r[w + 2] != null) y[c] = cl(r[w + 2], 0, 250); }); }); X[k] = T.map(zb); }
    await g('sg_an_pid_' + u + '.json', { ini, x: X }); }
  await g('sg_an_extra.json', { mn: zb(mn), mk: zb(mk), fr: zb(fr), fk: zb(fk), fim: zb(fimH), td: zj(TX), px: zj(PX) });

  // ── a abertura: por último, para a tela nunca abrir um dia que os outros arquivos ainda não têm ──
  EV.sort((a, b) => a[0] - b[0]); let ac = 0; const ev = []; EV.forEach((x) => { ev.push(x[0] - ac, x[1], x[2]); ac = x[0]; });
  const bin = {}; for (const k in G) bin[k] = [G[k].BYTES_PER_ELEMENT, zb(G[k])];
  await g('sg_an_base.json', { bin, base: zj({ d0: de, fim, ND, K, TS, FAM, US, TD, PID, revPos, REVC, SOMC, FRAC, TRL, ev }) });
  return { de, fim, ND, NI, TS: TS.length, G, pesos, cel, K, kI, eventos: EV.length };
}
module.exports = { monta, DIAS_MAX, DIAS_5MIN, USINAS, hm, codStr };
