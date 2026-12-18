/*
 * ensaio-sungrow-dia.js — prova a situação das strings e dos MPPT dia a dia (lib-sungrow-dia.js, sungrow-alarme-dia 18/12/2026), sem rede.
 *
 * A regra é: o dia D do arquivo diário tem de ser EXATAMENTE o que o gerador publicaria se D fosse o último dia lido. Por isso o ensaio
 * não refaz a conta: ele corta o mundo forjado em D e roda o código do gerador (o passo 3 da lib-sungrow-str e o ranking do gen-sungrow,
 * copiados aqui como estão no gerador) e compara, dia a dia, com o que a lib devolve.
 *
 * 1 · alarmeSerie = lib-strings.alarme em CADA corte, em séries forjadas (sem corrente, leitura somada, fraca entrando e saindo da janela de
 *     30 dias, dias inválidos no meio, desde o início) e em 3.000 séries sorteadas (semente fixa).
 * 2 · alarmesPorDia = o passo 3 do gerador no mundo cortado em D, para todo D de um mundo de 2 eletrocentros, 3 inversores, 24 entradas e 75
 *     dias, com: a string que vira real no meio (antes disso não entra), a zerada de um par somado que nunca foi real (fora_da_apuracao e o
 *     resumo), o inversor que para de mandar (o último dia válido fica), a fraca e a sem corrente, o "último com corrente" de cada D.
 * 3 · mpptPorDia = o ranking do gerador no mundo cortado em D, para todo D: as linhas com módulo a menos e com string aberta, os 20 mais
 *     afastados de cada usina, a menor razão por inversor e a janela de 30 dias com o mínimo de 5.
 * 4 · grava: um arquivo por dia e o índice; a segunda rodada só refaz os últimos DIAS_REFAZ dias; o esquema novo refaz tudo.
 * 5 · plantios na lib (uma cópia mudada, o ensaio inteiro de novo): cada um tem de reprovar.
 *
 * uso: node scripts/ensaio-sungrow-dia.js
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const STRL = require('./lib-strings.js');
const LIB = path.join(__dirname, 'lib-sungrow-dia.js');
const PISO_A = 3, N_ENT = 24, MOD = 29, NM = 12;
const J = (x) => JSON.stringify(x);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
const dd = (n) => new Date(Date.parse('2026-09-01T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function sorteio(s) { return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }

/* ── o gerador, copiado: o passo 3 da lib-sungrow-str (strings) e o ranking do gen-sungrow (MPPT) ── */
function retrato(sDia, placaDe, usinas) {
  const obs = [];
  for (const [k, L] of Object.entries(sDia)) { const [u, ts] = k.split('_'); for (const l of L) obs.push({ ufv: u, ts, inv: l.inv, g: 's', dia: l.d, c: Object.fromEntries(l.pk.map((x, i) => [i + 1, x])) }); }
  const ENT = STRL.fundeEntradas([], obs, PISO_A), REAIS = STRL.indiceReais(ENT);
  const ALARMES = []; let ate = '';
  for (const [k, L] of Object.entries(sDia)) { const [u, ts] = k.split('_');
    const porInv = {}; for (const l of L) { (porInv[l.inv] || (porInv[l.inv] = [])).push(l); if (l.d > ate) ate = l.d; }
    for (const [inv, ls] of Object.entries(porInv)) {
      const R = REAIS.get(u + '|' + ts + '|' + inv + '|s'); if (!R) continue;
      ls.sort((a, b) => (a.d < b.d ? -1 : 1));
      const mds = ls.map((l) => STRL.mediana([...R.reais].map((n) => l.pk[n - 1]).filter((x) => x != null)));
      const cand = new Set(R.reais); for (const n of R.reais) { const p = STRL.parDe(n); if (p >= 1 && p <= N_ENT) cand.add(p); }
      for (const n of [...cand].sort((a, b) => a - b)) {
        const p = STRL.parDe(n), real = R.reais.has(n);
        const al = STRL.alarme(ls.map((l, i) => ({ dia: l.d, x: l.pk[n - 1], md: mds[i], xp: l.pk[p - 1], mi: l.md })), PISO_A);
        if (!al || (!real && al.classe !== 'somada')) continue;
        const i = ls.findIndex((l) => l.d === al.dia);
        const A = { ufv: u, ts, inv, str: n, ...al, a: r2(ls[i].pk[n - 1]), med_a: r2(mds[i]), ultimo_com_corrente: R.ultimo_ok[n] || null };
        if (al.classe === 'somada') { A.mppt = Math.ceil(n / 2); A.str_alta = p; A.a_alta = r2(ls[i].pk[p - 1]); A.irmas_a = r2(ls[i].md); if (!real) A.fora_da_apuracao = 1; }
        ALARMES.push(A);
      } } }
  const ORD = { morta: 0, somada: 1, fraca: 2 };
  ALARMES.sort((a, b) => (a.classe !== b.classe ? ORD[a.classe] - ORD[b.classe] : a.pct - b.pct || (a.ufv + a.ts + a.inv < b.ufv + b.ts + b.inv ? -1 : 1) || a.str - b.str));
  const resumo = usinas.map((u) => { let n = 0;
    for (const [kk, v] of REAIS) if (kk.startsWith(u + '|') && kk.endsWith('|s')) n += v.reais.size;
    const som = ALARMES.filter((a) => a.ufv === u && a.classe === 'somada');
    n += som.filter((a) => a.fora_da_apuracao).length;
    const placa = placaDe(u);
    return { ufv: u, strings_com_corrente: n, placa, sem_corrente_no_registro: placa - n, mppt_somada: som.length }; });
  return { ENT, REAIS, ate, resumo, serie: ALARMES };
}
function ranking(mSeries, mUlt) {
  const mDe = new Date(Date.parse(mUlt + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
  const med = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
  const rank = [];
  for (const [k, serie] of Object.entries(mSeries)) { const [u, ts] = k.split('_'); const porInv = {};
    for (const l of serie) if (l.d >= mDe) (porInv[l.inv] || (porInv[l.inv] = [])).push(l);
    for (const [inv, L] of Object.entries(porInv)) for (let m = 0; m < NM; m += 1) {
      const rs = L.map((l) => l.r[m]).filter((x) => x != null); if (rs.length < 5) continue;
      const rm = med(rs);
      rank.push({ ufv: u, ts, inv, mppt: m + 1, r: rm, i: med(L.map((l) => l.i[m])), dias: rs.length, mod: Math.round((1 - rm) * MOD * 100) / 100 }); } }
  const ch = (x) => x.ufv + '/' + x.ts + '/' + x.inv;
  rank.sort((x, y) => x.r - y.r || (ch(x) < ch(y) ? -1 : ch(x) > ch(y) ? 1 : 0) || x.mppt - y.mppt);
  return rank;
}

/* ── o mundo forjado ── */
function mundo() {
  const rnd = sorteio(7), ND = 75, sDia = {}, mSeries = {};
  const ETC = [['M1', 'TS1', ['INV01', 'INV02']], ['M5', 'TS3', ['INV01']]];
  for (const [u, ts, invs] of ETC) {
    const k = u + '_' + ts; sDia[k] = []; mSeries[k] = [];
    for (const inv of invs) for (let d = 0; d < ND; d += 1) {
      if (u === 'M5' && d > 60) continue;                       // o inversor que para de mandar: o último dia válido fica
      if (d === 20 && inv === 'INV02') continue;                // um dia sem linha no meio
      const nuvem = d === 33 ? 0.5 : 1, md = 10 * nuvem;
      const pk = []; for (let s = 1; s <= N_ENT; s += 1) {
        let x = md * (0.92 + 0.16 * rnd());
        if (s >= 23) x = 0;                                     // entradas vazias: nunca reais
        if (u === 'M1' && inv === 'INV01') {
          if (s === 3 && d >= 40) x = 0.2;                      // sem corrente desde o dia 40
          if (s === 5 && d >= 10 && d < 58) x = md * (0.3 + 0.15 * rnd());   // fraca, entra e sai da janela de 30 dias
          if (s === 7) x = d < 30 ? 0 : md * (0.95 + 0.1 * rnd());           // vira real no dia 32 (3º dia a 40 %)
          if (s === 9 && d >= 50) x = 0;                        // a zerada do par somado ...
          if (s === 10 && d >= 50) x = md * 2;                  // ... e a par com a soma
        }
        if (u === 'M1' && inv === 'INV02') {
          if (s === 21) x = d >= 25 ? md * 2.1 : 0;             // par somado cuja zerada (22) nunca foi real: fora_da_apuracao
          if (s === 22) x = 0;
          if (s === 12 && d % 7 === 3) x = null;               // leitura que falta
          if (s === 14 && d >= 64) x = 0;                       // sem corrente nos últimos dias
        }
        if (u === 'M5' && s === 2 && d >= 45) x = md * 0.35;    // fraca no inversor que para
        pk.push(x == null ? null : Math.round(x * 100) / 100);
      }
      const irm = pk.filter((x) => x != null && x > 1).sort((a, b) => a - b);
      sDia[k].push({ d: dd(d), inv, pk, md: irm.length ? irm[irm.length >> 1] : null });
      const r = [], i = []; for (let m = 0; m < NM; m += 1) {
        let rv = 1 + 0.01 * (rnd() - 0.5), iv = 1 + 0.02 * (rnd() - 0.5);
        if (u === 'M1' && inv === 'INV01' && m === 4 && d >= 35) rv = 1 - 1.3 / MOD;       // um módulo e pouco a menos desde o dia 35
        if (u === 'M1' && inv === 'INV02' && m === 8 && d >= 15 && d < 50) { rv = 1 + 1.2 / MOD; iv = 0.55; }   // string aberta, some depois
        if (u === 'M5' && m === 2 && d % 4 === 0) rv = null;   // dias sem razão: o mínimo de 5 dias pesa
        if (u === 'M5' && m === 6 && d > 40) rv = d % 9 === 0 ? 1 - 2 / MOD : null;      // poucos dias na janela: fica fora (menos de 5)
        r.push(rv == null ? null : Math.round(rv * 1e4) / 1e4); i.push(Math.round(iv * 1e4) / 1e4);
      }
      mSeries[k].push({ d: dd(d), inv, r, i });
    }
  }
  return { sDia, mSeries, ND };
}

/* ── a prova, sobre uma lib (a de verdade ou uma cópia plantada) ── */
async function prova(SD, falhas) {
  const ok = (c, m) => { if (!c) falhas.push(m); };
  // 1 · alarmeSerie contra alarme em cada corte
  const series = [];
  const S0 = []; for (let d = 0; d < 80; d += 1) S0.push({ dia: dd(d), x: d < 40 ? 10 : d < 60 ? 0.3 : 4, md: d === 45 ? 2 : 10, xp: d >= 70 ? 20 : 10, mi: 10 });
  series.push(S0);
  const S1 = []; for (let d = 0; d < 90; d += 1) S1.push({ dia: dd(d), x: d % 11 === 0 ? null : d > 20 && d < 70 ? 4 : 9.5, md: 10, xp: 10, mi: 10 });
  series.push(S1);
  const rnd = sorteio(42);
  for (let t = 0; t < 3000; t += 1) { const n = 1 + Math.floor(rnd() * 70), S = []; let x = 10;
    for (let d = 0; d < n; d += 1) { const q = rnd(); x = q < 0.1 ? 0 : q < 0.15 ? null : q < 0.5 ? 10 * rnd() : x == null ? 10 : x;
      S.push({ dia: dd(d), x, md: rnd() < 0.05 ? 2 : 10, xp: rnd() < 0.3 ? 20 : 10, mi: 10 }); }
    series.push(S); }
  let cortes = 0, dif1 = 0;
  for (const S of series) { const A = SD.alarmeSerie(S, PISO_A); for (let i = 0; i < S.length; i += 1) { cortes += 1; if (J(A[i]) !== J(STRL.alarme(S.slice(0, i + 1), PISO_A))) dif1 += 1; } }
  ok(dif1 === 0, '1 · alarmeSerie difere do alarme em ' + dif1 + ' de ' + cortes + ' cortes');
  // 2 · strings: o passo 3 do gerador no mundo cortado em D
  const W = mundo(), usinas = ['M1', 'M5'], placaDe = (u) => (u === 'M1' ? 48 : 24);
  const T = retrato(W.sDia, placaDe, usinas);
  const H = SD.alarmesPorDia({ sDia: W.sDia, ENT: T.ENT, REAIS: T.REAIS, piso: PISO_A, nEnt: N_ENT, placaDe, usinas });
  let dif2 = 0, vistos = new Set();
  for (let d = 0; d < W.ND; d += 1) {
    const D = dd(d), cort = Object.fromEntries(Object.entries(W.sDia).map(([k, L]) => [k, L.filter((l) => l.d <= D)]));
    const w = retrato(cort, placaDe, usinas), h = H.get(D);
    if (!h || J(h) !== J({ ate: D, resumo: w.resumo, serie: w.serie })) { dif2 += 1; if (dif2 === 1) falhas.push('2 · primeiro dia diferente: ' + D); }
    (h ? h.serie : []).forEach((a) => vistos.add(a.classe + (a.fora_da_apuracao ? '-fora' : '')));
  }
  ok(dif2 === 0, '2 · strings: ' + dif2 + ' de ' + W.ND + ' dias diferentes do gerador no mundo cortado');
  ok(['morta', 'fraca', 'somada', 'somada-fora'].every((c) => vistos.has(c)), '2 · o mundo forjado não exercitou todas as classes: ' + [...vistos].join(','));
  ok(H.get(dd(31)) && !H.get(dd(31)).serie.some((a) => a.inv === 'INV01' && a.ufv === 'M1' && a.str === 7) && J(H.get(dd(74))) === J({ ate: T.ate, resumo: T.resumo, serie: T.serie }),
    '2 · a S7 (vira real no dia 32) não pode estar na lista antes, e o último dia é o retrato');
  // 3 · MPPT: o ranking do gerador no mundo cortado em D
  const M = SD.mpptPorDia({ mSeries: W.mSeries, nMppt: NM, modString: MOD, diasMin: 5, janela: 30 });
  let dif3 = 0;
  for (let d = 0; d < W.ND; d += 1) {
    const D = dd(d), cort = Object.fromEntries(Object.entries(W.mSeries).map(([k, L]) => [k, L.filter((l) => l.d <= D)]));
    const R = ranking(cort, D), h = M.dias.get(D);
    if (!h) { if (R.length) dif3 += 1; continue; }
    const red = R.map((o, n) => [o, n]).filter(([o, n]) => o.mod >= 1 || (o.mod <= -1 && o.i < 0.7)
      || R.filter((x) => x.ufv === o.ufv).map((x) => R.indexOf(x)).sort((a, b) => Math.abs(R[b].mod) - Math.abs(R[a].mod) || a - b).slice(0, 20).includes(n))
      .map(([o]) => ({ ...o, r: r4(o.r), i: r4(o.i) }));
    const mi = {}; R.forEach((o) => { const k = o.ufv + '/' + o.ts + '/' + o.inv; if (mi[k] == null || o.r < mi[k]) mi[k] = o.r; });
    const miL = M.inv.map((k) => (mi[k] == null ? null : r4(mi[k])));
    if (J(h.serie) !== J(red) || J(h.mi) !== J(miL) || h.de !== dd(d - 29) || h.ate !== D) { dif3 += 1; if (dif3 === 1) falhas.push('3 · primeiro dia diferente: ' + D); }
  }
  ok(dif3 === 0, '3 · MPPT: ' + dif3 + ' de ' + W.ND + ' dias diferentes do ranking do gerador no mundo cortado');
  ok(M.dias.get(dd(60)).serie.some((o) => o.mod >= 1) && M.dias.get(dd(30)).serie.some((o) => o.mod <= -1 && o.i < 0.7) && !M.dias.get(dd(74)).serie.some((o) => o.mod <= -1 && o.i < 0.7),
    '3 · o mundo forjado não exercitou o módulo a menos e a string aberta que entra e sai');
  // 4 · grava
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sgdia-')), gravou = [];
  const escreve = async (n, o) => { gravou.push(n); const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, J(o)); return 1; };
  const leAnterior = async (n) => { const f = path.join(dir, n); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const pesos = {};
  const g1 = await SD.grava({ strDia: H, mpptDia: M, escreve, leAnterior, pesos, agora: 'x' });
  const um = await leAnterior(SD.nomeArq(dd(50)));
  ok(g1.length === W.ND && fs.existsSync(path.join(dir, SD.INDICE)) && um && um.dia === dd(50) && J(um.str) === J(H.get(dd(50))) && J(um.mppt) === J(M.dias.get(dd(50))) && J(um.inv) === J(M.inv),
    '4 · a primeira rodada grava um arquivo por dia com str, mppt e inv, e o índice (' + g1.length + ')');
  gravou.length = 0;
  const g2 = await SD.grava({ strDia: H, mpptDia: M, escreve, leAnterior, pesos, agora: 'x' });
  ok(g2.length === SD.DIAS_REFAZ && g2[0] === dd(W.ND - SD.DIAS_REFAZ) && gravou.includes(SD.INDICE), '4 · a segunda rodada refaz só os últimos ' + SD.DIAS_REFAZ + ' dias (' + g2.length + ')');
  const ix = await leAnterior(SD.INDICE); ix.esquema = -1; fs.writeFileSync(path.join(dir, SD.INDICE), J(ix));
  const g3 = await SD.grava({ strDia: H, mpptDia: M, escreve, leAnterior, pesos, agora: 'x' });
  ok(g3.length === W.ND, '4 · o esquema novo refaz todos os dias (' + g3.length + ')');
  fs.rmSync(dir, { recursive: true, force: true });
}

const PLANTIOS = [
  ['a janela da fraca com 29 dias', 'mediana(v.slice(Math.max(0, j - JANELA_FRACA + 1), j + 1)', 'mediana(v.slice(Math.max(0, j - JANELA_FRACA + 2), j + 1)'],
  ['a contagem da fraca sem a janela', 'const a = Math.max(0, j - JANELA_FRACA + 1); return', 'const a = 0; return'],
  ['as reais de hoje em todo dia (sem as eras)', 'const reais = [...R.reais].filter((n) => virou.get(chave + n) <= e0);', 'const reais = [...R.reais];'],
  ['a era sem o fim (o dia depois da virada usa a conta velha)', 'const xa = pos.get(e0), xb = ne + 1 < eras.length ? pos.get(eras[ne + 1]) - 1 : DIAS.length - 1;', 'const xa = pos.get(e0), xb = DIAS.length - 1;'],
  ['o último com corrente de todo o registro', 'if (rz[i] && rz[i][n] != null && rz[i][n] >= STRL.RAZAO_REAL) ult = ls[i].d;', 'for (let z = 0; z < ls.length; z += 1) if (rz[z] && rz[z][n] != null && rz[z][n] >= STRL.RAZAO_REAL) ult = ls[z].d;'],
  ['a janela do MPPT com um dia a mais', 'g.L[lo].x <= x - janela) lo += 1;', 'g.L[lo].x < x - janela) lo += 1;'],
  ['o MPPT sem o mínimo de dias', 'if (k < diasMin) continue;', 'if (k < 1) continue;'],
  ['os 20 do MPPT no parque, não por usina', "const porU = {}; rank.forEach((o, n) => (porU[o.ufv]", "const porU = {}; rank.forEach((o, n) => (porU.x"],
  ['a gravação que nunca refaz o dia velho', 'if (d < corte && tem.has(d)) continue;', 'if (d < corte) continue;'],
];

(async () => {
  const falhas = [];
  await prova(require(LIB), falhas);
  falhas.forEach((f) => console.log('  ✗ ' + f));
  console.log(falhas.length ? 'REPROVADO: ' + falhas.length + ' falha(s) na lib' : 'a lib: aprovada (1 · cortes, 2 · strings, 3 · MPPT, 4 · gravação)');
  let ruins = 0;
  const src = fs.readFileSync(LIB, 'utf8');
  for (const [nome, de, para] of PLANTIOS) {
    if (src.split(de).length !== 2) { console.log('  ✗ plantio "' + nome + '" não casa uma vez'); ruins += 1; continue; }
    const f = path.join(__dirname, '.plantio-sungrow-dia.js');
    fs.writeFileSync(f, src.replace(de, () => para));
    delete require.cache[require.resolve(f)];
    const fl = []; try { await prova(require(f), fl); } catch (e) { fl.push('estourou: ' + e.message); }
    fs.rmSync(f, { force: true });
    if (!fl.length) { console.log('  ✗ plantio "' + nome + '" passou'); ruins += 1; } else console.log('  plantio "' + nome + '" reprovado (' + fl[0].slice(0, 90) + ')');
  }
  console.log(ruins ? 'REPROVADO: ' + ruins + ' plantio(s) sem efeito' : 'plantios: ' + PLANTIOS.length + ' de ' + PLANTIOS.length + ' reprovados');
  if (falhas.length || ruins) process.exit(1);
  console.log('APROVADO');
})().catch((e) => { console.error(e); process.exit(1); });
