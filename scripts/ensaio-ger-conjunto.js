'use strict';
/*
 * ensaio-ger-conjunto.js — a geracao ZERADA no arquivo do conjunto do operador, trocada pelo medidor (PROMOVER corte-geracao-zerada).
 *
 *   node scripts/ensaio-ger-conjunto.js             a REGRA em casos forjados, os PLANTIOS e a FIACAO nos cinco geradores. Sem rede.
 *   node scripts/ensaio-ger-conjunto.js --produto   ... e o executivo e o benchmark publicados contra o cru do operador.
 *
 * PLANTIOS: cada defeito e uma troca na fonte da lib, compilada e julgada pelos MESMOS casos; troca que nao acha o trecho, ou que passa em
 * tudo, reprova o ensaio. A FIACAO le os geradores: a troca tem de vir ANTES da conta do corte, e cada conferencia e provada com o fio tirado.
 */
const fs = require('fs'), path = require('path'), Module = require('module');
const f = [];
const LIB = path.join(__dirname, 'lib-ger-conjunto.js');
const src = fs.readFileSync(LIB, 'utf8').replace(/\r\n/g, '\n');
function compila(s) { const m = new Module(LIB); m.filename = LIB; m.paths = Module._nodeModulePaths(__dirname); m._compile(s, LIB); return m.exports; }
const perto = (a, b, t) => Math.abs(a - b) <= t;

/* ── A REGRA ── linhas como o arquivo as traz (texto), medidor como a `meiasHoras` devolve ── */
const L = (ts, ger, gref, lim, disp) => ({ ts, ger, gref, lim, disp: disp == null ? '343.764' : disp });
const med = (o) => { const r = {}; for (const [ts, mw] of Object.entries(o)) { const d = ts.slice(0, 10); (r[d] = r[d] || new Map()).set(ts.replace(' ', 'T').slice(0, 16), { Complexo: mw }); } return r; };
const OPC = { desde: '2026-03-01', excluidos: new Set(['2026-03-11']) };
function julgaRegra(G) {
  const e = [], diz = (ok, m) => { if (!ok) e.push(m); };
  const linhas = () => [
    L('2026-05-16 08:30:00', '250.776', '263.1', '254.7'),        // vizinha sa: nao se toca
    L('2026-05-16 09:00:00', '0', '276.468', '254.7'),            // o defeito
    L('2026-05-16 09:30:00', '0', '200', '256'),                  // o defeito, com o medidor ACIMA da referencia: corte zero, nunca negativo
    L('2026-05-16 17:00:00', '0', '12.107', ''),                  // zero sem limitacao: fora
    L('2026-05-17 10:00:00', '', '280', '250'),                   // celula vazia: ausencia, nao zero
    L('2026-05-18 10:00:00', '0', '280', '250'),                  // parque parado de verdade: medidor zero
    L('2026-05-19 10:00:00', '0', '280', '250', '48.36'),         // disponibilidade abaixo do medidor: outro defeito, so avisa
    L('2026-05-20 10:00:00', '0', '280', '250'),                  // medidor sem a meia hora inteira: so avisa
    L('2026-05-21 10:00:00', '0', '280', '250'),                  // dia sem arquivo do medidor: so avisa
    L('2026-03-11 10:00:00', '0', '280', '250'),                  // dia excluido do corte
    L('2026-02-10 10:00:00', '0', '280', '250'),                  // antes do inicio da referencia
  ];
  const M = med({ '2026-05-16 08:30': 250.8, '2026-05-16 09:00': 254.6904, '2026-05-16 09:30': 255.9, '2026-05-16 17:00': 9, '2026-05-17 10:00': 250,
    '2026-05-18 10:00': 0, '2026-05-19 10:00': 250, '2026-05-20 10:00': null, '2026-03-11 10:00': 250, '2026-02-10 10:00': 250 });
  const C = linhas(), cands = G.candidatos(C, OPC), d = G.decide(cands, M);
  diz(JSON.stringify(d.lista.map((x) => x.ts)) === JSON.stringify(['2026-05-16 09:00', '2026-05-16 09:30']), 'a lista saiu ' + JSON.stringify(d.lista.map((x) => x.ts)));
  diz(d.lista[0] && d.lista[0].medidor_mw === 254.69, 'o medidor de 09:00 saiu ' + (d.lista[0] || {}).medidor_mw);
  diz(d.avisos.length === 3 && ['05-19', '05-20', '05-21'].every((x) => d.avisos.some((a) => a.includes(x))), 'avisos: ' + d.avisos.length + ' (esperados 3: 19, 20 e 21/05)');
  const n = G.aplica(C, d.lista), S = linhas();
  diz(n === 2, 'trocou ' + n + ' linha(s), esperadas 2');
  C.forEach((r, i) => { const troca = i === 1 || i === 2;
    diz(troca ? perto(+r.ger, i === 1 ? 254.69 : 255.9, 1e-9) : JSON.stringify(r) === JSON.stringify(S[i]), r.ts + ': ger ' + JSON.stringify(r.ger) + (troca ? ' em vez do medidor' : ' mexida sem motivo'));
    diz(r.gref === S[i].gref && r.lim === S[i].lim && r.disp === S[i].disp, r.ts + ': outra coluna mexida'); });
  // a lista velha sobre a linha que o operador republicou certo: nada muda
  const R = [L('2026-05-16 09:00:00', '254.1', '276.468', '254.7')];
  diz(G.aplica(R, d.lista) === 0 && R[0].ger === '254.1', 'a lista velha trocou a linha republicada certa');
  diz(G.aplica(linhas(), undefined) === 0 && G.aplica(linhas(), []) === 0, 'sem lista, trocou');
  // o excesso do mes: (276,468 - 21,778 ... ) = medidor abaixo da referencia: 254,69; acima dela: a referencia inteira (200)
  const x = G.excessoPorMes(d.lista);
  diz(perto(x['2026-05'] || 0, (254.69 + 200) * 0.5, 0.01), 'excesso de mai/26 saiu ' + x['2026-05'] + ' MWh, esperado 227,345');
  return e;
}
{ const e = julgaRegra(compila(src)); e.forEach((x) => f.push('regra: ' + x)); console.log('REGRA: ' + (e.length ? e.length + ' falha(s)' : 'ok em 11 patamares forjados')); }
const PLANTIOS = [
  ['troca sem limitacao registrada', "num(r.lim) > 0 && String", 'String'],
  ['a celula vazia vira zero', "String(r.ger == null ? '' : r.ger).trim() !== '' && ", ''],
  ['o parque parado entra', 'if (!(mw > 0)) continue;', ''],
  ['a disponibilidade quebrada entra', 'if (num(r.disp) < mw)', 'if (false)'],
  ['a meia hora sem medidor vira zero, calada', "if (mw == null || !isFinite(mw)) { avisos.push(", 'if (mw == null || !isFinite(mw)) { [].push('],
  ['o dia excluido entra', '!(excluidos && excluidos.has(d))', 'true'],
  ['antes do inicio entra', '(!desde || d >= desde)', 'true'],
  ['a lista velha troca o republicado', 'mw != null && zerado(r) ? mw : null', 'mw != null ? mw : null'],
  ['usa a referencia no lugar do medidor', 'medidor_mw: r3(mw)', 'medidor_mw: r3(num(r.gref))'],
  ['o excesso sem a meia hora', '- Math.max(0, x.gref - x.medidor_mw)) * 0.5', '- Math.max(0, x.gref - x.medidor_mw)) * 1'],
];
for (const [nome, de, para] of PLANTIOS) {
  if (src.split(de).length !== 2) { f.push('plantio "' + nome + '": o trecho aparece ' + (src.split(de).length - 1) + 'x na lib'); continue; }
  let e; try { e = julgaRegra(compila(src.replace(de, () => para))); } catch (x) { f.push('plantio "' + nome + '" nem compilou ou estourou: ' + x.message); continue; }
  if (!e.length) f.push('plantio "' + nome + '" passou');
  console.log('   plantio · ' + nome + ': ' + (e.length ? 'reprovado (' + e[0].slice(0, 90) + ')' : 'PASSOU'));
}

/* ── A FIACAO ── */
const le = (n) => fs.readFileSync(path.join(__dirname, n), 'utf8').replace(/\r\n/g, '\n');
const FIOS = [
  { arq: 'gen-executivo.js', fios: ['GC.candidatos(restr.consolidado, { desde: REF_DESDE, excluidos: DIAS_EXCLUIDOS })', 'GC.aplica(restr.consolidado, GER_PELO_MEDIDOR)'],
    antes: 'const perda = Math.max(0, (gref - ger) * H);', tambem: ['ger_conjunto_pelo_medidor: GER_PELO_MEDIDOR'] },
  { arq: 'gen-pr.js', fios: ['.aplica(ons.consolidado, exe && exe.ger_conjunto_pelo_medidor)'], antes: 'L.impedidaMeias(ons.consolidado)', tambem: [] },
  { arq: 'gen-benchmark-ons.js', fios: ['GC.daLista(LISTA_GER,'], antes: 'const perda = Math.max(0, (gref - ger) * H);', tambem: ['LISTA_GER = GC.mapa(EXE.ger_conjunto_pelo_medidor)'] },
  { arq: 'gen-corte-gemeo.js', fios: ['.aplica(restRaw.consolidado, exe && exe.ger_conjunto_pelo_medidor)'], antes: 'const verdade = {};', tambem: [] },
  { arq: 'gen-ons-consolidado.js', fios: ['.aplica(rows, exeGer && exeGer.ger_conjunto_pelo_medidor)'], antes: 'frustrad', depoisDe: 'function gerarKpis', tambem: ['rows = rows.map(r => Object.assign({}, r))'] },
];
const fia = (s0, o) => {
  const e = [], s = o.depoisDe ? s0.slice(Math.max(0, s0.indexOf(o.depoisDe))) : s0;
  const i = o.fios.map((x) => s.indexOf(x)), ult = Math.max(...i), j = s.indexOf(o.antes, o.depoisDe ? Math.max(0, ult) : 0);
  if (i.some((x) => x < 0)) e.push(o.arq + ' nao aplica a lista');
  if (j < 0) e.push(o.arq + ': o marco da conta sumiu'); else if (ult > j) e.push(o.arq + ' aplica a lista DEPOIS da conta');
  o.tambem.forEach((x) => { if (!s.includes(x)) e.push(o.arq + ' sem "' + x.slice(0, 50) + '"'); });
  return e;
};
for (const o of FIOS) {
  const s = le(o.arq), e = fia(s, o); e.forEach((x) => f.push('fiacao: ' + x));
  for (const x of o.fios.concat(o.tambem)) if (!fia(s.split(x).join('/* tirado */'), o).length) f.push('fiacao: a conferencia nao acusa o ' + o.arq + ' sem "' + x.slice(0, 50) + '"');
  console.log('   fiacao no ' + o.arq + ': ' + (e.length ? e.join('; ') : 'ok, antes da conta; sem cada fio, acusado'));
}

/* ── O PRODUTO ── */
const BASE = process.env.BASE_DADOS || 'https://rbenergydata.blob.core.windows.net/dados/';
function pega(nome) {
  return require('./lib-le-dados').pede(BASE + nome, { 'accept-encoding': 'gzip' }).then((r) => {
    if (r.status !== 200) throw new Error(nome + ': HTTP ' + r.status);
    let b = r.buf; if (b[0] === 0x1f && b[1] === 0x8b) b = require('zlib').gunzipSync(b);
    return JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
  });
}
/* os dias fora do corte, lidos do gerador (a lista vive la); sem ela o ensaio nao sabe o mes que refaz */
const EXCL = new Set(((le('gen-executivo.js').match(/const DIAS_EXCLUIDOS = new Set\(\[([^\]]*)\]\)/) || [])[1] || '').match(/\d{4}-\d{2}-\d{2}/g) || []);
if (!EXCL.size) f.push('nao achei DIAS_EXCLUIDOS no gen-executivo.js');
const n0 = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; };
/* a segunda rota e propria: o corte do mes refeito aqui, do cru, sem a lib */
function julgaProduto(E, B, O) {
  const e = [], av = [], P = E.ger_conjunto_pelo_medidor;
  if (!Array.isArray(P)) return { e: ['executivo sem ger_conjunto_pelo_medidor'], av, meses: 0 };
  const cru = new Map((O.consolidado || []).map((r) => [String(r.ts).slice(0, 16), r])), pelaSoma = new Set((E.ref_conjunto_pela_soma || []).map((x) => String(x.ts)));
  const mesFora = new Set([...pelaSoma].map((t) => t.slice(0, 7))); (E.ref_dias_retidos || []).forEach((x) => mesFora.add(String(x.dia).slice(0, 7)));
  for (const x of P) {
    if (!x.ts || ![x.ger_publicada, x.gref, x.disp, x.lim, x.medidor_mw].every(Number.isFinite)) { e.push('item incompleto ' + JSON.stringify(x)); continue; }
    if (x.ger_publicada !== 0 || !(x.lim > 0)) e.push(x.ts + ': fora do defeito (ger ' + x.ger_publicada + ', limite ' + x.lim + ')');
    if (!(x.medidor_mw > 0) || x.medidor_mw > x.disp) e.push(x.ts + ': medidor ' + x.medidor_mw + ' MW fora de (0, disponibilidade ' + x.disp + ']');
    const r = cru.get(x.ts);
    if (!r) { e.push(x.ts + ': nao existe no arquivo do conjunto'); continue; }
    if (n0(r.ger) !== 0) { av.push(x.ts + ': o operador ja republicou (' + r.ger + ' MW)'); mesFora.add(x.ts.slice(0, 7)); continue; }
    if (!pelaSoma.has(x.ts) && !perto(n0(r.gref), x.gref, 0.0005)) e.push(x.ts + ': referencia ' + x.gref + ' contra ' + r.gref + ' no cru');
  }
  const mw = new Map(P.map((x) => [x.ts, x.medidor_mw])); let meses = 0;
  for (const mes of new Set(P.map((x) => String(x.ts).slice(0, 7)))) {
    const s = (E.serie || []).find((y) => y.mes === mes); if (mesFora.has(mes) || mes === (E.mes || {}).mes) continue;
    if (!s || s.frustrada_mwh == null) { e.push(mes + ': sem o corte do mes no executivo'); continue; }
    let c = 0; for (const [ts, r] of cru) if (ts.startsWith(mes) && n0(r.lim) > 0 && !EXCL.has(ts.slice(0, 10))) c += Math.max(0, n0(r.gref) - (mw.has(ts) ? mw.get(ts) : n0(r.ger))) * 0.5;
    meses++; if (!perto(c, s.frustrada_mwh, 0.05)) e.push(mes + ': corte do executivo ' + s.frustrada_mwh + ' MWh contra ' + c.toFixed(2) + ' refeito do cru com a lista');
  }
  const lida = B.ger_conjunto_pelo_medidor_lida, ap = new Set(B.ger_conjunto_pelo_medidor_aplicada || []), sem = new Map((B.ger_conjunto_pelo_medidor_sem_defeito || []).map((x) => [String(x.ts), x]));
  const doE = P.map((x) => String(x.ts)).sort();
  if (!Array.isArray(lida)) e.push('benchmark sem ger_conjunto_pelo_medidor_lida');
  else if (JSON.stringify(lida.slice().sort()) !== JSON.stringify(doE)) av.push('o benchmark leu a lista de outra rodada (' + lida.length + ' contra ' + doE.length + '): alcanca na proxima');
  else for (const ts of doE) {
    if (ap.has(ts)) continue; const s = sem.get(ts);
    if (!s) e.push('o benchmark leu a lista e nao aplicou ' + ts); else if (!(s.ger > 0) && s.lim > 0) e.push(ts + ': o benchmark diz "sem defeito" e a linha ainda traz geracao zero');
    else av.push(ts + ': republicado certo no CSV do operador');
  }
  return { e, av, meses };
}
async function produto() {
  const [E, B, O] = await Promise.all(['executivo.json', 'benchmark_ne.json', 'ons_restricao_all.json'].map(pega));
  const r = julgaProduto(E, B, O); r.e.forEach((x) => f.push('produto: ' + x)); r.av.forEach((x) => console.log('   ⚠️ ' + x));
  console.log('PRODUTO: ' + (E.ger_conjunto_pelo_medidor || []).length + ' patamar(es) na lista · ' + r.meses + ' mes(es) com o corte refeito do cru');
  /* os plantios do produto, sobre um par FORJADO e limpo (nao dependem do que o operador publicou hoje) */
  const base = () => ({ E: { mes: { mes: '2026-12' }, serie: [{ mes: '2026-05', frustrada_mwh: 10 }], ger_conjunto_pelo_medidor: [{ ts: '2026-05-16 09:00', ger_publicada: 0, gref: 270, disp: 343, lim: 254, medidor_mw: 250 }] },
    B: { ger_conjunto_pelo_medidor_lida: ['2026-05-16 09:00'], ger_conjunto_pelo_medidor_aplicada: ['2026-05-16 09:00'], ger_conjunto_pelo_medidor_sem_defeito: [] },
    O: { consolidado: [L('2026-05-16 09:00:00', '0', '270', '254', '343'), L('2026-05-16 09:30:00', '260', '270', '', '343')] } });
  const excl0 = [...EXCL][0], exM = excl0 && excl0.slice(0, 7);
  const j = (m) => { const o = base(); m(o); return julgaProduto(o.E, o.B, o.O); };
  if (j(() => {}).e.length || j(() => {}).meses !== 1) f.push('produto: a base dos plantios nao esta limpa: ' + j(() => {}).e.join('; '));
  for (const [nome, m] of [
    ['o corte do mes sem a troca', (o) => { o.E.serie[0].frustrada_mwh = 135; }], ['o benchmark leu e nao aplicou', (o) => { o.B.ger_conjunto_pelo_medidor_aplicada = []; }],
    ['o benchmark diz sem defeito com o zero', (o) => { o.B.ger_conjunto_pelo_medidor_aplicada = []; o.B.ger_conjunto_pelo_medidor_sem_defeito = [{ ts: '2026-05-16 09:00', ger: 0, lim: 254 }]; }],
    ['o medidor acima da disponibilidade', (o) => { o.E.ger_conjunto_pelo_medidor[0].medidor_mw = 400; }], ['o patamar que nao existe no cru', (o) => { o.E.ger_conjunto_pelo_medidor[0].ts = '2026-05-16 03:00'; }],
    ['o executivo sem a lista', (o) => { delete o.E.ger_conjunto_pelo_medidor; }]]) {
    const r2 = j(m); if (!r2.e.length) f.push('produto: o plantio "' + nome + '" passou'); console.log('   plantio · ' + nome + ': ' + (r2.e.length ? 'reprovado' : 'PASSOU'));
  }
  // o dia excluido do corte, no mesmo mes de um patamar da lista, nao entra na conta refeita
  if (excl0) { const r3 = j((o) => { const t = exM + '-20 09:00'; o.E.serie[0].mes = exM; o.E.ger_conjunto_pelo_medidor[0].ts = t; o.O.consolidado[0].ts = t + ':00'; o.O.consolidado[1].ts = exM + '-20 09:30:00';
      o.O.consolidado.push(L(excl0 + ' 10:00:00', '0', '200', '100', '343')); o.B.ger_conjunto_pelo_medidor_lida = [t]; o.B.ger_conjunto_pelo_medidor_aplicada = [t]; });
    if (r3.e.length) f.push('produto: o dia excluido entrou na conta do mes: ' + r3.e.join('; ')); console.log('   controle · o dia excluido fora da conta: ' + (r3.e.length ? 'ERRADO' : 'ok')); }
  for (const [nome, m] of [['a rodada de atraso', (o) => { o.B.ger_conjunto_pelo_medidor_lida = []; o.B.ger_conjunto_pelo_medidor_aplicada = []; }], ['o operador republicou certo', (o) => { o.O.consolidado[0].ger = '250.2'; }]]) {
    const r2 = j(m); if (r2.e.length || !r2.av.length) f.push('produto: o estado legitimo "' + nome + '" reprovou ou passou calado: ' + r2.e.join('; ')); console.log('   controle · ' + nome + ': ' + (!r2.e.length && r2.av.length ? 'aviso, sem reprovar' : 'ERRADO'));
  }
}
(process.argv.includes('--produto') ? produto() : Promise.resolve()).then(() => {
  if (f.length) { console.error('\n✗ ' + f.length + ' falha(s):'); f.forEach((x) => console.error('  - ' + x)); process.exit(1); }
  console.log('\n✓ geracao zerada do conjunto: regra, plantios, fiacao' + (process.argv.includes('--produto') ? ' e produto' : '') + ' ok');
}).catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
