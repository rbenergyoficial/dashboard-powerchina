'use strict';
/*
 * ensaio-sg-analise.js — julga a lib-sg-analise (o dado compacto da tela PV · Sungrow) num mundo forjado, sem rede.
 *   node scripts/ensaio-sg-analise.js            (a regra, com plantios)
 *   node scripts/ensaio-sg-analise.js --produto  (os sg_an_* publicados contra os sg_* de origem, por conta refeita aqui)
 * O mundo: duas usinas com dado e as outras vazias, 4 dias, a disponibilidade fecha um dia ANTES do resto (a fonte que atrasa).
 */
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const FONTE = path.join(__dirname, 'lib-sg-analise.js');
const un = (s) => zlib.gunzipSync(Buffer.from(s, 'base64')), u16 = (s) => { const b = un(s); return new Uint16Array(b.buffer, b.byteOffset, b.length / 2); }, js = (s) => JSON.parse(un(s));
let falhas = 0, feitos = 0; const ok = (c, t) => { feitos++; if (!c) { falhas++; console.log('  FALHA: ' + t); } return !!c; };

function mundo() {
  const D = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'], U = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'], M = {};
  const inv = { 'M1/TS1/INV01': { d: [100, 99.5, 0] }, 'M1/TS1/INV02': { d: [100, null, 98.25] }, 'M2/TS1/INV01': { d: [100, 100, 100] } };
  M['sg_disp_inv_dia.json'] = { dias: D.slice(0, 3), inv };
  U.forEach((u) => { M['sg_saude_' + u + '.json'] = { serie: [] }; M['sg_inv_dia_' + u + '.json'] = { serie: [] }; });
  const pk = (f) => Array.from({ length: 24 }, (_, x) => (f && x in f ? f[x] : 10));
  D.forEach((d, j) => ['M1/TS1/INV01', 'M1/TS1/INV02', 'M2/TS1/INV01'].forEach((k, n) => {
    const [u, ts, iv] = k.split('/');
    M['sg_saude_' + u + '.json'].serie.push({ d, ts, inv: iv, e: 2000 + 100 * n + j, tm: 60.4, iso: 800, lim: 12.5, ini: '05:30', fim: '17:45', p: 0, ev: n === 1 && j === 2 ? { isolacao_baixa: 3 } : {}, f: n === 1 && j === 2 ? { 39: 3, 534: 5, 565: 2 } : {} });
    M['sg_inv_dia_' + u + '.json'].serie.push({ chave: k, d, h_op: 720, ecc: n === 2 && j === 1 ? 40 : 1000, eca: 985, parcial: n === 0 && j === 0 ? 1 : 0, p_max: 320.1, sn: n === 0 && j >= 2 ? 'B' : 'A' + n });
  }));
  ['M1_TS1', 'M2_TS1'].forEach((a) => { const u = a.slice(0, 2), iv = u === 'M1' ? ['INV01', 'INV02'] : ['INV01'];
    const r = (f) => [].concat(...D.map((d, j) => iv.map((i) => f(d, i, j))));
    /* INV02 de M1 no dia 12: entrada 3 em zero com a 4 no dobro (leitura somada), entrada 7 em zero com a 8 normal (sem corrente), entrada 20 em 40 % (fraca) */
    M['sg_str_dia_' + a + '.json'] = { serie: r((d, i, j) => ({ d, inv: i, md: 10, pk: pk(i === 'INV02' && j === 2 ? { 2: 0, 3: 20, 6: 0, 19: 4 } : null), r: Array.from({ length: 24 }, (_, x) => (i === 'INV02' && x === 19 ? 41 : 100)) })) };
    /* M2, nos dias 10 e 11: a maioria dos pares somada, a mediana própria dobrada (20) e a dos vizinhos em mv (10); o par 10 sombreado (11 A
       com a outra em zero) e o par 12 com as duas lidas a 9 A. No dia 11 a razão do dia também saiu dobrada; no dia 10 a soma é só do pico */
    if (u === 'M2') [0, 1].forEach((j) => Object.assign(M['sg_str_dia_' + a + '.json'].serie[j], { md: 20, mv: 10, pk: Array.from({ length: 24 }, (_, x) => (x > 21 ? 9 : x % 2 ? 0 : x === 18 ? 11 : 20)) },
      j ? { r: Array.from({ length: 24 }, (_, x) => (x > 21 ? 45 : x % 2 ? 0 : x === 18 ? 55 : 100)) } : {}));
    M['sg_mppt_' + a + '.json'] = { serie: r((d, i) => ({ d, inv: i, n: 50, r: Array.from({ length: 12 }, (_, x) => (x === 4 ? .966 : 1)), i: Array(12).fill(1) })) };
    M['sg_curva_' + a + '.json'] = { serie: r((d, i) => ({ d, inv: i, h0: '06:00', p: [10, 20], t: [300, 310], lim: [0, 1], pdc: [11, 21], iso: [900, 900] })) };
    M['sg_str_' + a + '.json'] = { serie: r((d, i) => ({ d, inv: i, h0: '06:00', reais: 24, s: { 1: [10, 20] } })) };
    M['sg_etc_' + a + '.json'] = { serie: D.map((d, j) => ({ t: d + ' 12:05', p: 5000 + j, rede: 2 })).concat({ t: D[0] + ' 12:06', p: 9999, rede: 2 }) };   /* + uma leitura fora da grade */
    M['sg_pt_' + a + '.json'] = { serie: D.map((d, j) => ({ t: d + ' 12:05', pt1: 80.5 + j, pt2: 70 })) }; });
  M['perdas_diario.json'] = { serie: D.map((dia, j) => ({ dia, M1_e_conta: 300 + j, M1_e_med: 295, M1_e_liq: 290 })) };
  M['estacao_dia.json'] = { serie: D.map((d) => ({ d, u: 'M1', poa: 7.1, ta: 28 })) };
  M['sg_ts_dia.json'] = { serie: D.map((d) => ({ d, ufv: 'M1', ts: 'TS1', pt1_max: 80, pt2_max: 91, pt1_h: '12:00', pt2_h: '13:00', inv_h_fora: 1.5, n_ger5: 140, n_fora: 18 })) };
  M['sg_pid_dia.json'] = { serie: D.map((d, j) => ({ d, ufv: 'M1', ts: 'TS1', pid: 'PID01', t_max: 45, v_max: 5, iso_min: 75, i_max: 1, alarme: j === 1 ? { 12: 4 } : {}, falha: {} })) };
  M['sg_pid_5min_M1.json'] = { serie: [{ t: '2026-12-12 10:00', chave: 'M1/TS1/PID01', temp: 40, v: 5, i: 0 }, { t: '2026-12-13 10:00', chave: 'M1/TS1/PID01', temp: 41, v: 5, i: 0 }] };
  return M;
}
function carrega(troca) {   // a lib, com ou sem uma troca plantada (que tem de casar uma vez)
  let t = fs.readFileSync(FONTE, 'utf8'); if (troca) { if (t.split(troca[0]).length !== 2) throw new Error('plantio não casou: ' + troca[0]); t = t.replace(troca[0], () => troca[1]); }
  const m = { exports: {} }; new Function('require', 'module', 'exports', t)(require, m, m.exports); return m.exports;
}
async function julga(L, calado) {
  const antes = falhas, feitosA = feitos, log = console.log; if (calado) console.log = () => {};
  try {
    const M = mundo(), S = {}, ordem = []; const r = await L.monta(async (n) => M[n] || null, async (n, o) => { S[n] = o; ordem.push(n); return 1; }, { agora: 'x' });
    const b = js(S['sg_an_base.json'].base), g = {}; for (const k in S['sg_an_base.json'].bin) { const z = S['sg_an_base.json'].bin[k]; g[k] = z[0] === 2 ? u16(z[1]) : un(z[1]); }
    ok(r.ND === 3 && b.fim === '2026-12-12' && b.K.length === 3, 'a janela acaba no último dia da disponibilidade');
    ok(ordem[ordem.length - 1] === 'sg_an_base.json', 'a base é a última');
    ok([...g.e].join() === '20000,20010,20020,21000,21010,21020,22000,22010,22020', 'energia por inversor e dia, sem o dia a mais cair no inversor seguinte: ' + [...g.e].join());
    ok([...g.dp].join() === '10000,9950,0,10000,65535,9825,10000,10000,10000', 'disponibilidade em centésimos, sem leitura = 65535');
    ok([...g.ef].join() === '65535,9850,9850,9850,9850,9850,9850,65535,9850', 'conversão só no dia inteiro e acima de 50 kWh: ' + [...g.ef].join());
    ok(g.lim[0] === 25 && g.ini[0] === 66 && un(S['sg_an_extra.json'].fim)[0] === 213, 'limitação em meios pontos; partida e parada em passos de 5 min');
    ok(g.nv[5] === 23 && g.som[5] === 1 && g.fra[5] === 1 && g.nv[4] === 24, 'par somado conta duas vivas; só a entrada em zero com a irmã normal falta: ' + [g.nv[5], g.som[5], g.fra[5]]);
    ok([g.nv[7], g.som[7], g.fra[7], g.md[7]].join() === '24,11,0,1000', 'maioria dos pares somada: todas vivas, onze pares somados, nenhuma fraca, pela mediana dos vizinhos: ' + [g.nv[7], g.som[7], g.fra[7], g.md[7]]);
    const P2 = un(S['sg_an_str_M2_TS1.json'].p); ok([0, 1, 18, 22].map((x) => P2[24 + x]).join() === '200,0,110,90', 'nesse dia, cada string em % dos vizinhos: ' + [0, 1, 18, 22].map((x) => P2[24 + x]));
    const FR = un(S['sg_an_extra.json'].fr); ok(FR[7] === 90 && FR[6] === 100, 'a razão do dia só se refaz quando ela também saiu dobrada: ' + [FR[7], FR[6]]);
    ok(JSON.stringify([b.SOMC, b.FRAC]) === '[[[1,2]],[[1,20,40]]]', 'somada e fraca do último dia: ' + JSON.stringify([b.SOMC, b.FRAC]));
    ok(JSON.stringify(b.TRL) === '[[0,2,"A0","B"]]', 'a série que muda: ' + JSON.stringify(b.TRL));
    ok(g.rev[5] === 2 && JSON.stringify(b.REVC) === '[[1,3,5],[1,18,2]]' && b.revPos['2026-12M1'][2] === 1 && b.revPos['2026-12M1'][17] === 1, 'conexão reversa: código 534 = string 3, 565 = string 18');
    ok(JSON.stringify([b.FAM, b.ev]) === '[["isolacao_baixa"],[5,0,3]]', 'eventos por célula');
    ok(un(S['sg_an_extra.json'].mn)[0] === 108 && un(S['sg_an_extra.json'].mk)[0] === 5, 'o MPPT mais baixo: 96,6 % no 5');
    ok(un(S['sg_an_extra.json'].fr)[5] === 41 && un(S['sg_an_extra.json'].fk)[5] === 20, 'a string mais fraca do dia');
    const de = S['sg_an_det_M1_TS1.json'], p = u16(de.p), q = u16(de.b); ok(p.length === 864 && p[145] === 5000 && p[288 + 145] === 5001 && q[145] === 805 && de.nom === 640, 'o eletrocentro a cada 5 min na posição certa');
    ok(JSON.stringify(js(de.cod)) === '[[1,2,[[39,3],[534,5],[565,2]]]]', 'os códigos do inversor no dia');
    const s = S['sg_an_str_M1_TS1.json'], P = un(s.p); ok(P[(1 * 3 + 2) * 24 + 3] === 200 && P[(1 * 3 + 2) * 24 + 6] === 0 && js(s.c).length === 6, 'a corrente de cada string em % das irmãs, sem o dia a mais na curva');
    ok(b.US.M1.c.join() === '300,301,302' && b.US.M1.poa[0] === 7.1 && b.US.M3.c[0] === null, 'contador e estação por usina e dia');
    ok(b.TD['M1/TS1'].b[0] === 91 && js(S['sg_an_extra.json'].td)['M1/TS1'].h[0] === '13:00', 'barramento: o mais quente dos dois e a hora dele');
    const x = S['sg_an_pid_M1.json']; ok(x.ini === 2 && un(x.x['M1/TS1/PID01'][0]).length === 288 && un(x.x['M1/TS1/PID01'][0])[120] === 40, 'caixa PID a cada 5 min, sem o dia a mais');
    ok(b.PID['M1/TS1/PID01'].al.join() === '0,1,0' && JSON.stringify(js(S['sg_an_extra.json'].px)['M1/TS1/PID01'].al) === '{"1":[12]}', 'alarme da caixa PID no dia');
    const c = await L.monta(async (n) => M[n] || null, async (n, o) => { S[n] = o; return 1; }, { dias: 2 }); ok(c.ND === 2 && c.de === '2026-12-11' && [...c.G.e].join() === '20010,20020,21010,21020,22010,22020', 'a janela corta os dias mais velhos');
    let erro = ''; delete M['sg_mppt_M1_TS1.json']; try { await L.monta(async (n) => M[n] || null, async () => 1); } catch (e) { erro = e.message; } ok(/sg_mppt_M1_TS1\.json ausente/.test(erro), 'fonte ausente para');
  } catch (e) { ok(false, 'estourou: ' + e.message); }
  console.log = log; const n = falhas - antes; if (calado) { falhas = antes; feitos = feitosA; } return n;
}
const PLANTIOS = [
  ['o dia a mais cai no inversor seguinte', ['return j >= 0 && j < ND ? i * ND + j : -1; };\n  const C', 'return i * ND + j; };\n  const C']],
  ['par somado vira string sem corrente', ['r.mv ? 1 : 1.6 * md', '99 * md']],
  ['a mediana dobrada no lugar da dos vizinhos', ['md = r.mv || r.md, z', 'md = r.md, z']],
  ['par sombreado vira string sem corrente', ['r.mv ? 1 : 1.6 * md', '1.6 * md']],
  ['razão do dia refeita sem estar dobrada', ['r.mv && dobrado(r.r) ?', 'r.mv ?']],
  ['razão do dia dobrada sem refazer', ['r.mv && dobrado(r.r) ? r.md / r.mv : 1', '1']],
  ['conversão aceita dia parcial', ['!r.parcial && r.ecc > 50', 'r.ecc > 50']],
  ['posição da string no código reverso', ['c - 547', 'c - 548']],
  ['a base não é a última', ["ev }) });\n  return", "ev }) });\n  await g('sg_an_depois.json', {});\n  return"]],
  ['barramento pelo menos quente', ['const b = Math.max(r.pt1_max ?? -1', 'const b = Math.min(r.pt1_max ?? -1']],
  ['leitura fora da grade de 5 minutos', [' && +r.t.slice(14, 16) % 5 === 0', '']],
  ['minutos trocados', ['+s.slice(0, 2) * 12 +', '+s.slice(0, 2) * 60 +']],
];
async function produto() {
  const LD = require('./lib-le-dados'), B = 'https://rbenergydata.blob.core.windows.net/dados/', le = (n) => (process.env.LOCAL_IN_DIR ? lido(process.env.LOCAL_IN_DIR, n) : LD.json(B + n)), an = (n) => (process.env.LOCAL_OUT_DIR ? lido(process.env.LOCAL_OUT_DIR, n) : LD.json(B + n));
  const lido = (d, n) => { const b = fs.readFileSync(path.join(d, n)); return JSON.parse(b[0] === 0x1f ? zlib.gunzipSync(b) : b); };
  const j = await an('sg_an_base.json'), b = js(j.base), q = await le('sg_disp_inv_dia.json'), e = u16(j.bin.e[1]), dp = u16(j.bin.dp[1]), i0 = (d) => (Date.parse(d) - Date.parse(b.d0)) / 864e5;
  ok(b.fim === q.dias[q.dias.length - 1] && b.K.length === Object.keys(q.inv).length, 'mesmo último dia e mesmos inversores da disponibilidade publicada (' + b.fim + ')');
  let n = 0, ruim = 0; b.K.forEach((k, i) => q.inv[k].d.forEach((v, x) => { const d = i0(q.dias[x]); if (d < 0) return; n++; if (dp[i * b.ND + d] !== (v == null ? 65535 : Math.round(v * 100))) ruim++; })); ok(n > 1000 && !ruim, 'disponibilidade: ' + ruim + ' de ' + n + ' células diferentes');
  for (const u of ['M7', 'M9']) { let a = 0, c = 0, m = 0; const s = (await le('sg_saude_' + u + '.json')).serie; s.forEach((r) => { const d = i0(r.d); if (d >= 0 && d < b.ND && r.e != null) { a += r.e; m++; } }); b.K.forEach((k, i) => { if (k.startsWith(u)) for (let d = 0; d < b.ND; d++) if (e[i * b.ND + d] !== 65535) c += e[i * b.ND + d] / 10; }); ok(m > 10 && Math.abs(a - c) < Math.max(1, m * .06), u + ': energia de origem ' + a.toFixed(0) + ' kWh, no compacto ' + c.toFixed(0)); }
  const t = b.TS[0].replace('/', '_'); for (const p of ['str', 'det', 's5']) { const x = await an('sg_an_' + p + '_' + t + '.json'); ok(x && x.ate === b.fim && x.de === b.d0, 'sg_an_' + p + '_' + t + ' na mesma janela da base'); }
}
(async () => {
  if (process.argv.includes('--produto')) await produto();
  else { await julga(require('./lib-sg-analise.js')); for (const [nome, troca] of PLANTIOS) { const n = await julga(carrega(troca), true); ok(n > 0, 'plantio NÃO reprovado: ' + nome); if (n) console.log('  plantio reprovado (' + n + '): ' + nome); } }
  console.log((falhas ? 'REPROVADO' : 'APROVADO') + ' · ' + feitos + ' conferências, ' + falhas + ' falha(s)'); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('ERRO ensaio-sg-analise: ' + (e && e.stack || e)); process.exit(1); });
