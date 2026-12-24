'use strict';
/*
 * lib-intervalos.js — os dados de 5 minutos das paginas de intervalos do Relatorio de Desempenho, um arquivo por mes (lote intervalos-dados).
 *
 * intervalos/AAAA-MM.json: por usina, a potencia de 5 min (rateio da medicao do ponto de conexao pela medicao bruta de cada usina), a
 *   irradiancia de 10 min no plano dos modulos, a referencia, o limite e o corte de 30 min do ONS, e a potencia pedida nas ordens.
 * intervalos/indice.json: os meses, os inicios de cada serie e o corte publicado que cada mes usou.
 *
 * Series em Int16 little-endian, base64. Potencia: 2 kW por unidade, -32768 = sem leitura. Irradiancia: 0,1 W/m2. Ordem: 0,1 MW.
 * Referencia e limite: 0,02 MW. Corte: 1 kWh por usina e 0,01 MWh no conjunto. Demais: -1 = sem dado.
 *
 * INCREMENTAL. O mes gravado e o ponto de partida: so o dia que ainda nao foi lido depois de fechar, o de hoje e o que ficou com falha (ate
 * 10 dias) voltam a ser lidos. O corte, a referencia e as ordens do mes corrente e do anterior sao refeitos a cada rodada; mes mais antigo
 * so quando o corte publicado dele muda. Sem o indice o gerador PARA: a carga inicial e feita uma vez, com o historico inteiro.
 */
const DIA = 864e5, U = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'], NUL = -32768, RELER = 10, MAX_ANTIGOS = 3;
// os medidores brutos de cada usina e os dois do ponto de conexao (os mesmos do gen-executivo); o rotulo do medidor e o FIM do intervalo
const C = { M1: [6198, 6199, 6200], M2: [6201, 6202], M3: [6203, 6204, 6205], M4: [6206, 6207, 6208], M5: [6209, 6210, 6211], M6: [6212, 6213, 6214], M7: [6215], M8: [6216, 6217, 6218], M9: [6219] };
const TODOS = Object.values(C).flat(), CONEXAO = [6196, 6197];
const EXCLUIDOS = new Set(['2026-03-03', '2026-03-11']);   // os dias que o gen-executivo tira do corte
const iso = (ms) => new Date(ms).toISOString().slice(0, 10), num = (v) => (v == null || v === '' ? NaN : +v);
const vaz = (a) => a.every((v) => v === a[0] && v < 0), b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const dec = (s, n, v) => { const o = new Int16Array(n).fill(v); if (s) { const b = Buffer.from(s, 'base64'); for (let i = 0; i < Math.min(n, b.length >> 1); i++) o[i] = b.readInt16LE(i * 2); } return o; };
const diasNoMes = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
const mesAntes = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);

/* o mes na memoria: as series com o tamanho de hoje, preenchidas com o que ja estava gravado */
function abre(mes, velho, ini, hoje) {
  const d0 = (Date.parse(mes + '-01') - Date.parse(ini)) / DIA, nd = Math.min(diasNoMes(mes), (Date.parse(hoje) - Date.parse(mes + '-01')) / DIA + 1);
  if (velho && velho.d0 !== d0) throw new Error(mes + ': o arquivo gravado começa em outro dia');
  if (velho && velho.nd > nd) throw new Error(mes + ': o arquivo gravado tem mais dias que o calendário');
  const v = velho || {}, z = new Array(9).fill(0).map(() => new Uint8Array(nd * 288));
  for (const [u, a, b] of v.z || []) for (let i = a; i < b; i++) z[u][i - d0 * 288] = 1;
  return { mes, d0, nd, z, P: U.map((_, u) => dec((v.p || [])[u], nd * 288, NUL)), G: U.map((_, u) => dec((v.g || [])[u], nd * 144, -1)),
    dl: Array.from({ length: nd }, (_, i) => ((v.dl || [])[i] == null ? -1 : v.dl[i])), est: v.est || '', trv: v.trv || [], par0: v.par || [] };
}
const validos = (A, d) => { let n = 0; for (let i = d * 288; i < d * 288 + 288; i++) if (A[i] !== NUL) n++; return n; };

/* os dias do mes que precisam ser lidos nesta rodada */
function aLer(M, hojeN, forcar) {
  const L = [];
  for (let d = 0; d < M.nd; d++) {
    const n = M.d0 + d, lido = M.dl[d];
    if (forcar || n === hojeN || lido <= n || (lido < hojeN && hojeN - n <= RELER && validos(M.P[0], d) < 288)) L.push(d);
  }
  return L;
}

/* um dia dos medidores → potencia por usina. A usina leva da medicao do ponto de conexao a parte dela na medicao bruta */
function potenciaDoDia(arq, dia, must) {
  const g = { Demat: {}, Demre: {} }, P = U.map(() => new Int16Array(288).fill(NUL)), z = U.map(() => new Uint8Array(288)), ST = must.reduce((a, b) => a + b, 0);
  for (const q of (arq && arq.dados) || []) if (g[q.nomeGrandeza] && (TODOS.includes(q.pontoId) || CONEXAO.includes(q.pontoId))) g[q.nomeGrandeza][q.pontoId] = new Map(q.valores.filter((x) => x.valor != null).map((x) => [String(x.data).slice(0, 19), x.valor]));
  const le = (o, p, k) => (o[p] ? o[p].get(k) : undefined);
  for (let s = 0; s < 288; s++) {
    let k = new Date(Date.parse(dia + 'T00:00:00Z') + (s + 1) * 3e5).toISOString().slice(0, 19);
    if (s === 287 && le(g.Demat, 6196, k) == null) k = dia + 'T24:00:00';
    const a = le(g.Demat, 6196, k), b = le(g.Demat, 6197, k); if (a == null || b == null) continue;
    if (TODOS.some((p) => le(g.Demat, p, k) == null)) continue;
    const xs = U.map((u) => C[u].reduce((q, p) => q + le(g.Demat, p, k), 0)), tot = xs.reduce((q, x) => q + x, 0);
    U.forEach((u, i) => { z[i][s] = C[u].every((p) => le(g.Demat, p, k) === 0 && le(g.Demre, p, k) === 0) ? 1 : 0; });
    if (!tot) { U.forEach((u, i) => { P[i][s] = Math.round((a + b) / 2 * must[i] / ST); }); continue; }
    // ao nascer e ao por do sol os sinais se misturam e a razao explode: reparte pelo modulo
    const mist = xs.some((x) => x / tot < 0 || x / tot > 1), den = mist ? xs.reduce((q, x) => q + Math.abs(x), 0) : tot;
    U.forEach((u, i) => { P[i][s] = Math.max(-32767, Math.min(32767, Math.round((mist ? Math.abs(xs[i]) : xs[i]) / den * (a + b) / 2))); });
  }
  return { P, z };
}
function poeDia(M, d, r, hojeN) {
  const novos = validos(r.P[0], 0), antes = validos(M.P[0], d);
  M.dl[d] = hojeN;
  if (novos < antes) return 'o arquivo do dia veio com menos leituras (' + novos + ' contra ' + antes + '): fica o que já havia';
  r.P.forEach((x, u) => M.P[u].set(x, d * 288)); r.z.forEach((x, u) => M.z[u].set(x, d * 288)); return null;
}

/* a estacao (10 min) e o descarte de sensor que o SIGO ja decidiu na meia hora */
function poeEstacao(M, ini, est, plano) {
  const plan = new Map(((plano && plano.serie) || []).map((r) => [r.t.slice(0, 16), r])), dias = new Set;
  est.forEach((e, u) => (e ? e.dias : []).forEach((dia, i) => {
    const d = (Date.parse(dia) - Date.parse(ini)) / DIA - M.d0; if (d < 0 || d >= M.nd) return; dias.add(d);
    for (let j = 0; j < 144; j++) { const v = e.v.poa[i * 144 + j]; if (v == null || v < -20 || v > 1500) continue; const k = d * 144 + j, x = Math.round(Math.max(0, v) * 10); if (M.G[u][k] < 0 || Math.abs(M.G[u][k] - x) > 5) M.G[u][k] = x; }   // a estação publica o inteiro: a leitura com decimal que já havia fica
  }));
  M.trv = M.trv.filter(([, i]) => !dias.has(Math.floor(i / 48) - M.d0));
  for (const d of dias) {
    const L = Array.from({ length: 48 }, (_, h) => plan.get(new Date(Date.parse(ini) + (M.d0 + d) * DIA + h * 18e5).toISOString().slice(0, 16)));
    if (!L.some((r) => r && U.some((u) => r['gti_w_' + u] != null))) continue;   // o dia ainda nao foi julgado: nada se descarta
    U.forEach((u, ui) => L.forEach((r, h) => {
      const k = (d * 48 + h) * 3; if (r && r['gti_w_' + u] != null) return;
      if ([0, 1, 2].every((q) => M.G[ui][k + q] >= 0)) { M.trv.push([ui, (M.d0 + d) * 48 + h]); for (let q = 0; q < 3; q++) M.G[ui][k + q] = -1; }
    }));
  }
}

/* o ONS do mes: referencia, limite, motivo e corte do conjunto, com as correcoes que o gen-executivo publica */
function restricao(M, ons, ex) {
  const n = M.nd * 48, R = { ref: new Float64Array(n).fill(NaN), lim: new Float64Array(n).fill(NaN), mot: new Array(n).fill(''), cj: new Float64Array(n) };
  const soma = new Map((ex.ref_conjunto_pela_soma || []).map((x) => [x.ts, x])), med = new Map((ex.ger_conjunto_pelo_medidor || []).map((x) => [x.ts, x]));
  for (const r of (ons && ons.consolidado) || []) {
    if (r.ts.slice(0, 7) !== M.mes) continue;
    const i = (+r.ts.slice(8, 10) - 1) * 48 + (+r.ts.slice(11, 13)) * 2 + (r.ts[14] === '3' ? 1 : 0); if (i >= n) continue;
    const k = r.ts.slice(0, 16), ref = soma.has(k) ? soma.get(k).soma_usinas : num(r.gref), ger = med.has(k) ? med.get(k).medidor_mw : num(r.ger); R.ref[i] = ref;
    // so a meia hora com limite acima de zero e corte
    if (r.razao && +r.lim > 0 && !EXCLUIDOS.has(r.ts.slice(0, 10))) { R.mot[i] = r.razao; R.lim[i] = num(r.lim); const c = Math.max(0, ref - ger) / 2; R.cj[i] = isNaN(c) ? 0 : c; }
  }
  return R;
}
const publicado = (ex, mes) => { const L = U.map((u) => (ex.serie_ufv.find((x) => x.mes === mes && x.ufv === u) || {}).cortado_mwh); return L.some((x) => x == null) ? null : L; };

/* o corte por usina: rateio que fecha com o conjunto em cada meia hora e com o mes publicado de cada usina */
function corte(M, R, rh, al, must, ini) {
  const n = M.nd * 48, X = U.map(() => new Float64Array(n)), I = [], ST = must.reduce((a, b) => a + b, 0); for (let i = 0; i < n; i++) if (R.cj[i] > 0) I.push(i);
  const O = { X, su: 0, cc: 0, sobra: 0 }; if (!I.length) return O;
  if (!al) { O.su = O.cc = 1; return O; }
  if (al.some((x) => !(x >= 0))) throw new Error(M.mes + ': corte publicado negativo ou ilegível');
  U.forEach((u, ui) => { for (const i of I) { const s = rh.get(iso(Date.parse(ini) + (M.d0 + (i / 48 | 0)) * DIA) + u), h = i % 48; X[ui][i] = Math.max(0, ((s && s.ge[h]) || 0) - ((s && s.gv[h]) || 0)) / 2 + must[ui] / ST * .02; } });
  for (let k = 0; k < 400; k++) {
    U.forEach((u, ui) => { const s = I.reduce((a, i) => a + X[ui][i], 0), f = s ? al[ui] / s : 0; for (const i of I) X[ui][i] *= f; });
    for (const i of I) { let s = 0; for (const x of X) s += x[i]; const f = s ? R.cj[i] / s : 0; for (const x of X) x[i] *= f; }
  }
  const sa = al.reduce((a, b) => a + b, 0), sc = I.reduce((a, i) => a + R.cj[i], 0);
  // a soma publicada das usinas difere do conjunto: vale o mes de cada usina, e o conjunto vai a parte
  if (Math.abs(sa - sc) > sc * .001) { O.cc = 1; U.forEach((u, ui) => { const s = I.reduce((a, i) => a + X[ui][i], 0), f = s ? al[ui] / s : 0; for (const i of I) X[ui][i] *= f; }); }
  U.forEach((u, ui) => { O.sobra = Math.max(O.sobra, Math.abs(I.reduce((a, i) => a + X[ui][i], 0) - al[ui])); });
  if (O.sobra > Math.max(.5, sc * .002)) throw new Error(M.mes + ': o corte por usina não fecha com o publicado (sobra ' + O.sobra.toFixed(2) + ' MWh)');
  return O;
}

/* a potencia pedida nas ordens, em 5 min (media no tempo e minimo do intervalo); livre = -1 */
function ordens(M, R, eventos, ini) {
  const N = M.nd * 288, SP = new Int16Array(N).fill(-1), SM = new Int16Array(N).fill(-1), ert = [], spl = [], b = M.d0, dias = Array.from({ length: M.nd }, (_, d) => iso(Date.parse(ini) + (M.d0 + d) * DIA)), di = new Map(dias.map((d, i) => [d, i]));
  const EV = eventos.filter((e) => di.has(e.dia)).map((e) => Object.assign({}, e)).sort((x, y) => x.ms - y.ms), tot = (i) => (i < 0 || i >= N || M.P.some((p) => p[i] === NUL) ? NaN : M.P.reduce((a, p) => a + p[i], 0) / 500);
  // ordem digitada com erro: abaixo das duas vizinhas e, por mais de 20 MW, abaixo do limite do ONS e de toda potencia medida enquanto valeu, sem que a potencia tenha caido
  EV.forEach((e, k) => {
    const a = EV[k - 1], c = EV[k + 1]; if (!e.restr || !a || !c || a.dia !== e.dia || c.dia !== e.dia || e.pot >= a.pot || e.pot >= c.pot) return;
    const o = di.get(e.dia) * 288, i0 = Math.floor(e.min / 5) + 1, i1 = Math.max(i0, Math.ceil(c.min / 5) - 1); let m = 1e9;
    for (let i = i0; i <= i1; i++) { const v = tot(o + i); if (!isNaN(v)) m = Math.min(m, v); }
    const l = R.lim[di.get(e.dia) * 48 + Math.floor(e.min / 30)];
    if (m < 1e9 && m > tot(o + Math.floor(e.min / 5) - 1) - 5 && m > e.pot + 20 && l > e.pot + 20) { e.erro = 1; ert.push([o + Math.floor(e.min / 5), o + Math.ceil(c.min / 5)]); }
  });
  for (let d = 0; d < M.nd; d++) {
    const L = EV.filter((e) => e.dia === dias[d]), min = new Float64Array(1440).fill(-1);
    L.forEach((e, k) => { const f = k + 1 < L.length ? L[k + 1].min : 1140; if (e.restr && !e.erro) for (let q = e.min; q < Math.min(1440, f); q++) min[q] = e.pot; });
    for (let s = 0; s < 288; s++) { let a = 0, n = 0, m = 1e4; for (let q = 0; q < 5; q++) if (min[s * 5 + q] >= 0) { a += min[s * 5 + q]; n++; m = Math.min(m, min[s * 5 + q]); } if (n >= 3) { SP[d * 288 + s] = Math.round(a / n * 10); SM[d * 288 + s] = Math.round(m * 10); } }
  }
  for (const [x, y] of ert) for (let i = x; i < y; i++) if (SP[i] < 0 && !isNaN(R.lim[i / 6 | 0])) SP[i] = SM[i] = Math.round(R.lim[i / 6 | 0] * 10);
  // meia hora com limite do ONS e sem ordem registrada: vale o limite
  for (let i = 0; i < M.nd * 48; i++) if (R.mot[i] && !isNaN(R.lim[i]) && [0, 1, 2, 3, 4, 5].every((k) => SP[i * 6 + k] < 0)) { for (let k = 0; k < 6; k++) SP[i * 6 + k] = SM[i * 6 + k] = Math.round(R.lim[i] * 10); spl.push(b * 48 + i); }
  return { SP, SM, ert: ert.map(([x, y]) => [b * 288 + x, b * 288 + y]), spl };
}

/* parada: todos os medidores da usina em zero por 1 h ou mais. A causa ja registrada continua; parada nova sai sem causa informada */
const trechos = (M) => { const L = []; M.z.forEach((z, u) => { for (let i = 0; i < z.length; i++) { if (!z[i]) continue; let j = i; while (j < z.length && z[j]) j++; L.push([u, M.d0 * 288 + i, M.d0 * 288 + j]); i = j; } }); return L; };
function paradas(Ms, pri, ini) {
  const T = [], PAR = [], p0 = pri.map((d) => (Date.parse(d) - Date.parse(ini)) / DIA * 288), ini0 = Ms[0].d0 * 288;
  for (const M of Ms) for (const t of trechos(M)) { const a = T.find((x) => x[0] === t[0] && x[2] === t[1]); if (a) a[2] = t[2]; else T.push(t.slice()); }
  T.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const velhas = Ms.flatMap((M) => M.par0);
  for (const [u, i, j] of T) {
    if (j - i < 12 || i < p0[u]) continue;
    if (i === ini0) continue;   // vem do mes anterior, que nao esta aberto nesta rodada: o trecho e dele
    const g = PAR.find((q) => !q[2].includes(u) && Math.abs(q[0] - i) <= 36 && Math.abs(q[1] - j) <= 36); if (g) { g[0] = Math.min(g[0], i); g[1] = Math.max(g[1], j); g[2].push(u); } else PAR.push([i, j, [u]]);
  }
  for (const q of PAR) { const v = velhas.find((x) => x[3] && x[3] !== 'w_com' && x[2].some((u) => q[2].includes(u)) && x[0] < q[1] && q[0] < x[1]); q.push(v ? v[3] : 'w_sem'); }
  return PAR.concat(velhas.filter((x) => x[3] === 'w_com')).sort((x, y) => x[0] - y[0]);
}

function fecha(M, R, X, O, par) {
  const s = (A) => (vaz(A) ? null : b64(A)), q = (f, n) => { const x = new Int16Array(n); for (let i = 0; i < n; i++) x[i] = f(i); return x; }, H = M.nd * 48, no = (i) => i >= M.d0 * 288 && i < (M.d0 + M.nd) * 288;
  return { mes: M.mes, d0: M.d0, nd: M.nd, p: M.P.map(s), g: M.G.map(s), sp: s(O.SP), sm: s(O.SM), ref: s(q((i) => (isNaN(R.ref[i]) ? -1 : Math.round(R.ref[i] * 50)), H)), lim: s(q((i) => (isNaN(R.lim[i]) ? -1 : Math.round(R.lim[i] * 50)), H)),
    mot: R.mot.map((x) => (x ? ({ ENE: 1, REL: 2, CNF: 3 }[x] || 9) : 0)).join(''), trv: M.trv, spl: O.spl, ert: O.ert, par: par.filter((x) => no(x[0])), su: X.su, cc: X.cc ? b64(q((i) => Math.round(R.cj[i] * 100), H)) : null,
    corte: X.X.map((x) => { const y = q((i) => Math.round(x[i] * 1000), H); return y.some((v) => v) ? b64(y) : null; }), z: trechos(M), dl: M.dl, est: M.est };
}

/* a rodada inteira. le(nome) devolve o objeto ou null SO quando o arquivo nao existe; quem chama grava os meses antes do indice */
async function roda({ le, hoje, dias = 0, meses = [], log = () => {} }) {
  const idx = await le('intervalos/indice.json'); if (!idx) throw new Error('intervalos/indice.json não existe: a carga inicial ainda não foi feita');
  const ini = idx.ini, hojeN = (Date.parse(hoje) - Date.parse(ini)) / DIA, mes = hoje.slice(0, 7), ex = await le('executivo.json'), rhj = await le('ref_hora.json'), ppc = await le('ppc_restricao.json');
  if (!ex || !Array.isArray(ex.serie_ufv) || !rhj || !ppc || !Array.isArray(ppc.eventos)) throw new Error('fonte ausente: executivo, ref_hora ou ppc_restricao');
  if (hoje < idx.fim) throw new Error('o índice já vai a ' + idx.fim);
  const rh = new Map(rhj.serie.map((s) => [s.dia + s.ufv, s])), avisos = [], alvo = Object.assign({}, idx.al), M0 = [mesAntes(mes), mes];
  for (let m = idx.meses[idx.meses.length - 1][0]; m < M0[0]; m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 7)) if (!M0.includes(m)) M0.push(m);   // parou por mais de um mes: refaz o vao inteiro
  // o corte publicado de um mes antigo mudou: ele volta a ser refeito
  const mudou = idx.meses.map((x) => x[0]).filter((m) => !M0.includes(m)).filter((m) => { const a = publicado(ex, m), v = alvo[m]; return a && (!v || a.some((x, i) => Math.abs(x - v[i]) > .05)); }).reverse();
  if (mudou.length > MAX_ANTIGOS) avisos.push('corte mudou em ' + mudou.length + ' meses antigos: ' + MAX_ANTIGOS + ' por rodada');
  const ALVO = [...new Set([...mudou.slice(0, MAX_ANTIGOS), ...meses, ...M0])].filter((m) => m >= ini.slice(0, 7) && m <= mes).sort(), Ms = [], velhos = new Map; let lidos = 0;
  for (const m of ALVO) {
    const v = await le('intervalos/' + m + '.json'); if (!v && idx.meses.some((x) => x[0] === m)) throw new Error('intervalos/' + m + '.json está no índice e não existe'); velhos.set(m, v);
    const M = abre(m, v, ini, hoje); Ms.push(M);
    for (const d of aLer(M, hojeN, false).concat(dias ? Array.from({ length: M.nd }, (_, d) => d).filter((d) => hojeN - M.d0 - d < dias) : []).filter((d, i, a) => a.indexOf(d) === i)) {
      const dia = iso(Date.parse(ini) + (M.d0 + d) * DIA), a = await le('hist/way2_' + dia + '.json'); if (!a) { avisos.push(dia + ': sem arquivo de medidores'); continue; }
      const w = poeDia(M, d, potenciaDoDia(a, dia, idx.must), hojeN); lidos++; if (w) avisos.push(dia + ': ' + w);
    }
  }
  // a estacao chega uma vez por dia, de manha: le na primeira rodada do dia e enquanto a vespera nao tiver chegado
  const Ma = Ms.find((M) => hojeN - 1 >= M.d0 && hojeN - 1 < M.d0 + M.nd), o = Ma ? (hojeN - 1 - Ma.d0) * 144 : 0, vesp = Ma && Ma.G.some((g) => g.subarray(o, o + 144).some((x) => x >= 0));
  if (!vesp || Ms.some((M) => M0.includes(M.mes) && M.est !== hoje)) {
    const est = []; for (const u of U) est.push(await le('estacao_10min_' + u + '.json')); if (est.every((e) => !e)) throw new Error('nenhuma estação publicada');
    const pl = await le('irr_plano_30min.json'); for (const M of Ms) { poeEstacao(M, ini, est, pl); M.est = hoje; }
  }
  const blocos = []; Ms.forEach((M) => { const b = blocos[blocos.length - 1], a = b && b[b.length - 1]; if (a && a.d0 + a.nd === M.d0) b.push(M); else blocos.push([M]); });
  const par = blocos.flatMap((b) => paradas(b, idx.pri, ini)), saida = [];
  for (const M of Ms) {
    const ons = await le('ons_restricao_' + M.mes.replace('-', '_') + '.json'), tinha = velhos.get(M.mes) && velhos.get(M.mes).ref; if (!ons && tinha) throw new Error(M.mes + ': o arquivo do ONS sumiu');
    const R = restricao(M, ons, ex), al = publicado(ex, M.mes), X = corte(M, R, rh, al, idx.must, ini), O = ordens(M, R, ppc.eventos, ini), J = fecha(M, R, X, O, par); if (al) alvo[M.mes] = al;
    // guarda: a rodada nunca perde leitura que ja estava gravada
    const v = velhos.get(M.mes); if (v) { const a = U.reduce((s, _, u) => s + dec(v.p[u], v.nd * 288, NUL).filter((x) => x !== NUL).length, 0), n = M.P.reduce((s, p) => s + p.filter((x) => x !== NUL).length, 0); if (n < a) throw new Error(M.mes + ': a rodada perderia ' + (a - n) + ' leituras'); }
    if (!v || JSON.stringify(v) !== JSON.stringify(J)) saida.push(['intervalos/' + M.mes + '.json', J]);
    log(M.mes + ' · ' + M.nd + ' dias · leituras ' + (M.P[0].filter((x) => x !== NUL).length / (M.nd * 288) * 100).toFixed(1) + ' % · corte ' + R.cj.reduce((a, b) => a + b, 0).toFixed(1) + ' MWh' + (X.su ? ' (por usina ainda não publicado)' : '') + ' · paradas ' + J.par.length);
  }
  const mm = new Map(idx.meses.map((x) => [x[0], x[1]])); Ms.forEach((M) => mm.set(M.mes, M.nd)); const lista = [...mm].sort((a, b) => (a[0] < b[0] ? -1 : 1)); let soma = 0;
  for (const [m, n] of lista) { if ((Date.parse(m + '-01') - Date.parse(ini)) / DIA !== soma) throw new Error('falta mês antes de ' + m); soma += n; }
  if (soma !== hojeN + 1) throw new Error('os meses somam ' + soma + ' dias e o calendário tem ' + (hojeN + 1));
  const I = Object.assign({}, idx, { fim: hoje, nd: soma, refx: (ex.ref_dias_retidos || []).filter((r) => r.dia >= ini && r.dia <= hoje).map((r) => [(Date.parse(r.dia) - Date.parse(ini)) / DIA, +(r.ref_mwh - r.gref_mwh).toFixed(2)]), meses: lista, al: alvo });
  if (JSON.stringify(I) !== JSON.stringify(idx)) saida.push(['intervalos/indice.json', I]);
  return { saida, avisos, lidos };
}
module.exports = { roda, abre, aLer, potenciaDoDia, poeEstacao, restricao, corte, ordens, paradas, trechos, dec, publicado, U, C, NUL, EXCLUIDOS };
