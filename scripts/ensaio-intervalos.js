'use strict';
/* ensaio-intervalos.js — a regra da lib-intervalos num mundo forjado (tres meses, sem rede e sem dado da usina), com defeitos plantados numa
   copia da lib; e o gerador de verdade num processo a parte. node scripts/ensaio-intervalos.js */
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), Module = require('module');
const FONTE = fs.readFileSync(path.join(__dirname, 'lib-intervalos.js'), 'utf8').replace(/\r\n/g, '\n');
const compila = (t) => { const m = new Module(path.join(__dirname, 'lib-intervalos.js')); m.filename = path.join(__dirname, 'lib-intervalos.js'); m.paths = Module._nodeModulePaths(__dirname); m._compile(t, m.filename); return m.exports; };
const DIA = 864e5, INI = '2026-10-01', must = [40, 20, 40, 40, 40, 40, 10, 40, 10], ST = 280, iso = (x) => new Date(x).toISOString().slice(0, 10), copia = (o) => JSON.parse(JSON.stringify(o)), z2 = (n) => String(n).padStart(2, '0');
const { C, U, dec, NUL } = require('./lib-intervalos');
const N = Object.values(C).reduce((a, x) => a + x.length, 0);
/* um dia de medidores: sino das 6 as 18; `zera` = [usina, slot inicial, slot final]; `ate` = ultimo slot recebido */
function medidores(dia, { zera = [], ate = 288 } = {}) {
  const dados = [], pt = (p, g, f) => { const valores = []; for (let s = 0; s < ate; s++) valores.push({ data: new Date(Date.parse(dia + 'T00:00:00Z') + (s + 1) * 3e5).toISOString().slice(0, 19), valor: f(s) }); dados.push({ pontoId: p, nomeGrandeza: g, valores }); };
  const sol = (s) => Math.max(0, Math.sin((s - 72) / 144 * Math.PI)), z = (u, s) => zera.some(([q, a, b]) => q === u && s >= a && s < b);
  U.forEach((u, i) => C[u].forEach((p) => { pt(p, 'Demat', (s) => (z(u, s) ? 0 : must[i] / C[u].length * 1e3 * sol(s) * .9 + (sol(s) ? 0 : -4))); pt(p, 'Demre', (s) => (z(u, s) ? 0 : 3)); }));
  for (const p of [6196, 6197]) pt(p, 'Demat', (s) => U.reduce((a, u, i) => a + (z(u, s) ? 0 : must[i] * 1e3 * sol(s) * .9), 0) * .49 + (sol(s) ? 0 : -N * 2)); return { dados };
}
let BASE = null;
/* o mundo e montado uma vez; cada bateria leva a sua copia (os dias de medidores nunca sao alterados no lugar, so trocados) */
const solta = (W) => { const o = {}; for (const n in W) o[n] = /^hist\//.test(n) ? W[n] : copia(W[n]); return o; }, mundo = () => solta(BASE = BASE || cria());
function cria() {
  const W = {}, B = { ts: (d, h) => d + ' ' + z2(h >> 1) + ':' + (h % 2 ? '30' : '00') + ':00' }; W['intervalos/indice.json'] = { ini: INI, fim: '2026-11-30', nd: 61, must, mustC: ST, pri: U.map(() => INI), ini_cu: INI, ini_ons: INI, ini_irr: INI, refx: [], meses: [['2026-10', 31], ['2026-11', 30]], al: {} };
  const vz = Array(9).fill(null); for (const [m, d0, nd] of [['2026-10', 0, 31], ['2026-11', 31, 30]]) W['intervalos/' + m + '.json'] = { mes: m, d0, nd, p: vz, g: vz, trv: [], par: [], z: [], dl: Array(nd).fill(-1), est: '' };
  for (let d = 0; d < 62; d++) { const dia = iso(Date.parse(INI) + d * DIA); W['hist/way2_' + dia + '.json'] = medidores(dia, dia === '2026-11-10' ? { zera: [['M3', 120, 144]] } : dia === '2026-11-30' ? { zera: [['M5', 270, 288]] } : dia === '2026-12-01' ? { zera: [['M5', 0, 12]], ate: 150 } : {}); }
  // ONS: corte das 10h as 12h nos dias 5 e 6 de cada mes; no dia 7 o limite e zero e nao conta
  const ons = (m, nd) => ({ consolidado: Array.from({ length: nd * 48 }, (_, i) => { const dia = m + '-' + z2((i / 48 | 0) + 1), h = i % 48, c = h >= 20 && h < 24 && /-0[567]$/.test(dia); return { ts: B.ts(dia, h), ger: c ? '150' : '200', gref: c ? '210' : '200', lim: c ? (/-07$/.test(dia) ? '0' : '150') : '', razao: c ? 'ENE' : '' }; }) });
  W['ons_restricao_2026_10.json'] = ons('2026-10', 31); W['ons_restricao_2026_11.json'] = ons('2026-11', 30);
  const al = must.map((x) => x / ST * 240), pub = (m) => U.map((u, i) => ({ mes: m, ufv: u, cortado_mwh: al[i] })); W['executivo.json'] = { serie_ufv: pub('2026-10').concat(pub('2026-11')), ref_conjunto_pela_soma: [], ger_conjunto_pelo_medidor: [], ref_dias_retidos: [] };
  W['ref_hora.json'] = { serie: [{ dia: '2026-11-05', ufv: 'M1', ge: Array(48).fill(60), gv: Array(48).fill(5) }] };   // peso desigual: o rateio tem de iterar
  const ev = (dia, h, m, pot, restr) => ({ dia, min: h * 60 + m, ms: Date.parse(dia + 'T' + z2(h) + ':' + z2(m) + ':00-03:00'), pot, restr });
  W['ppc_restricao.json'] = { eventos: [ev('2026-11-05', 10, 0, 150, 1), ev('2026-11-05', 11, 0, 180, 1), ev('2026-11-05', 12, 0, 280, 0)] };
  U.forEach((u, i) => { W['estacao_10min_' + u + '.json'] = { dias: ['2026-11-29', '2026-11-30'], v: { poa: Array(288).fill(500 + i) } }; });
  W['irr_plano_30min.json'] = { serie: Array.from({ length: 96 }, (_, i) => { const r = { t: new Date(Date.parse('2026-11-29') + i * 18e5).toISOString().slice(0, 16) + ':00-03:00' }; U.forEach((u) => { r['gti_w_' + u] = u === 'M4' && i >= 48 && i < 58 ? null : 500; }); return r; }) }; return W;
}
async function rodada(L, W, hoje, op) { const lidos = [], r = await L.roda(Object.assign({ hoje, le: async (n) => { lidos.push(n); return W[n] == null ? null : /^hist\//.test(n) ? W[n] : copia(W[n]); } }, op)); for (const [n, o] of r.saida) W[n] = copia(o); return Object.assign(r, { nomes: lidos }); }
const falhou = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } }, perto = (a, b, t) => Math.abs(a - b) <= t;

async function bateria(L) {
  const F = [], ok = (n, c) => { if (!c) F.push(n); }; let n = 0; const ve = (nome, c) => { n++; ok(nome, c); };
  const W = mundo(), r1 = await rodada(L, W, '2026-12-01', { meses: ['2026-10'] }), out = W['intervalos/2026-10.json'], nov = W['intervalos/2026-11.json'], dez = W['intervalos/2026-12.json'], I = W['intervalos/indice.json'];
  ve('o índice é o último a ser gravado', r1.saida.at(-1)[0] === 'intervalos/indice.json'); ve('dezembro nasce com um dia', dez && dez.nd === 1 && dez.d0 === 61 && I.nd === 62 && I.fim === '2026-12-01');
  const p = nov.p.map((s) => dec(s, 30 * 288, NUL)), k = 144; ve('meio-dia: a soma das usinas é a medição do ponto de conexão', perto(p.reduce((a, x) => a + x[k], 0) / 500, ST * .9 * .98, .02)); ve('cada usina leva a parte dela', perto(p[0][k] / 500, 40 * .9 * .98, .01));
  const pd = dec(dez.p[0], 288, NUL); ve('hoje: o que não chegou fica sem leitura, não zero', pd[149] !== NUL && pd[150] === NUL);
  const c = nov.corte.map((s) => dec(s, 1440, 0)), tot = c.map((x) => x.reduce((a, b) => a + b, 0) / 1e3); ve('o corte de cada usina fecha com o publicado', tot.every((x, i) => perto(x, must[i] / ST * 240, .02))); ve('meia hora: a soma das usinas é o corte do conjunto', perto(c.reduce((a, x) => a + x[4 * 48 + 20], 0) / 1e3, 30, .02)); ve('limite zero não é corte', c.every((x) => x[6 * 48 + 20] === 0) && nov.mot[6 * 48 + 20] === '0');
  const sp = dec(nov.sp, 30 * 288, -1); ve('a ordem vale até a seguinte', sp[4 * 288 + 125] === 1500 && sp[4 * 288 + 135] === 1800 && sp[4 * 288 + 144] === -1); ve('sem ordem registrada, vale o limite do ONS', sp[5 * 288 + 122] === 1500 && nov.spl.includes((31 + 5) * 48 + 20));
  ve('parada de 2 h numa usina, sem causa informada', nov.par.some((q) => q[0] === (31 + 9) * 288 + 120 && q[1] - q[0] === 24 && q[2].join() === '2' && q[3] === 'w_sem')); ve('a parada que vira o mês é um trecho só', nov.par.some((q) => q[2].join() === '4' && q[1] - q[0] === 30) && dez.par.length === 0);
  const g = dec(nov.g[3], 30 * 144, -1); ve('irradiância gravada', dec(nov.g[0], 30 * 144, -1)[29 * 144] === 5000); ve('meia hora que o SIGO descartou sai', g[29 * 144] === -1 && g[29 * 144 + 30] === 5030 && nov.trv.length === 10);
  // segunda rodada no mesmo dia: so o dia de hoje volta a ser lido, e nada muda
  const r2 = await rodada(L, W, '2026-12-01'); ve('segunda rodada: só hoje é relido', r2.nomes.filter((x) => /^hist\//.test(x)).join() === 'hist/way2_2026-12-01.json'); ve('segunda rodada: nada muda, nada é gravado', r2.saida.length === 0); ve('a estação não volta a ser lida', !r2.nomes.some((x) => /^estacao/.test(x)) );
  // a causa registrada continua
  W['intervalos/2026-11.json'].par.find((q) => q[2].join() === '2')[3] = 'w_man'; await rodada(L, W, '2026-12-01'); ve('a causa já registrada continua', W['intervalos/2026-11.json'].par.some((q) => q[3] === 'w_man'));
  // dia seguinte: ontem e relido inteiro
  W['hist/way2_2026-12-01.json'] = medidores('2026-12-01'); W['hist/way2_2026-12-02.json'] = medidores('2026-12-02', { ate: 80 }); W['ons_restricao_2026_12.json'] = { consolidado: [] }; const r3 = await rodada(L, W, '2026-12-02'); ve('a véspera é relida depois de fechar', dec(W['intervalos/2026-12.json'].p[0], 576, NUL)[287] !== NUL && r3.lidos === 2);
  // o arquivo do dia encolheu: o que ja havia fica
  W['hist/way2_2026-12-02.json'] = medidores('2026-12-02', { ate: 40 }); const r4 = await rodada(L, W, '2026-12-02'); ve('arquivo com menos leituras não apaga', dec(W['intervalos/2026-12.json'].p[0], 576, NUL)[288 + 79] !== NUL && r4.avisos.length === 1);
  // corte antigo republicado: so aquele mes volta
  W['hist/way2_2026-12-02.json'] = medidores('2026-12-02', { ate: 80 }); W['executivo.json'].serie_ufv.filter((x) => x.mes === '2026-10').forEach((x) => { x.cortado_mwh *= .9; }); const r5 = await rodada(L, W, '2026-12-02'); ve('mês antigo é refeito quando o corte publicado muda', r5.saida.some((x) => x[0] === 'intervalos/2026-10.json') && perto(dec(W['intervalos/2026-10.json'].corte[0], 31 * 48, 0).reduce((a, b) => a + b, 0) / 1e3, 40 / ST * 216, .02)); ve('e o conjunto dele vai à parte', !!W['intervalos/2026-10.json'].cc);
  // virada do mes sem ONS e sem medidor do dia
  const V = solta(W); delete V['ons_restricao_2026_12.json']; const e1 = await falhou(() => rodada(L, V, '2026-12-03')); ve('virada: mês novo sem arquivo do ONS não para a rodada', e1 === '');
  const A = solta(W); delete A['ons_restricao_2026_11.json']; ve('arquivo do ONS que existia e sumiu para a rodada', /sumiu/.test(await falhou(() => rodada(L, A, '2026-12-02'))));
  const Q = solta(W); delete Q['intervalos/indice.json']; ve('sem índice, para', /carga inicial/.test(await falhou(() => rodada(L, Q, '2026-12-02')))); const T = solta(W); delete T['intervalos/2026-11.json']; ve('mês do índice que sumiu para a rodada', /não existe/.test(await falhou(() => rodada(L, T, '2026-12-02'))));
  const X = solta(W); X['executivo.json'].serie_ufv.find((x) => x.mes === '2026-11').cortado_mwh = -5; ve('corte publicado negativo para a rodada', /negativo/.test(await falhou(() => rodada(L, X, '2026-12-02')))); return { F, n };
}
(async () => {
  const b = await bateria(compila(FONTE)); console.log(b.F.length ? 'REPROVADO: ' + b.F.join(' · ') : 'ok · ' + b.n + ' conferências'); let mal = b.F.length;
  const PL = [['limite zero conta como corte', "r.razao && +r.lim > 0 &&", 'r.razao &&'], ['a véspera não é relida', 'lido <= n ||', ''], ['arquivo menor apaga', 'if (novos < antes) return', 'if (false) return'], ['a causa registrada se perde', "q.push(v ? v[3] : 'w_sem')", "q.push('w_sem')"], ['a parada se parte na virada', 'x[2] === t[1])', 'false)'],
    ['o descarte do sensor não vale', 'for (let q = 0; q < 3; q++) M.G[ui][k + q] = -1;', ''], ['mês antigo nunca é refeito', '> .05', '> 1e9'], ['sem índice começa do zero', "if (!idx) throw", 'if (false) throw'], ['rateio fecha só com o conjunto', 'x[i] *= f; }\n  }', 'x[i] *= f; }\n    break;\n  }'], ['o índice sai antes dos meses', "saida.push(['intervalos/indice.json', I])", "saida.unshift(['intervalos/indice.json', I])"], ['rótulo do medidor lido como começo', '(s + 1) * 3e5).toISOString', 's * 3e5).toISOString']];
  for (const [nome, de, para] of PL) {
    if (FONTE.split(de).length !== 2) { console.log('[X] plantio não casou: ' + nome); mal++; continue; }
    let f; try { f = (await bateria(compila(FONTE.replace(de, () => para)))).F; } catch (e) { f = ['parou: ' + e.message]; } if (!f.length) { console.log('[X] passou com o defeito: ' + nome); mal++; } else console.log('ok · reprova "' + nome + '": ' + f[0]);
  }
  // o gerador de verdade: le e grava em pasta; sem indice, sai 1 e nada grava
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interv-')), W = mundo(), out = path.join(dir, 'out'), poe = (d) => { fs.mkdirSync(d); for (const n in W) fs.writeFileSync(path.join(d, n.replace(/\//g, '__')), JSON.stringify(W[n])); }; poe(path.join(dir, 'a')); delete W['intervalos/indice.json']; poe(path.join(dir, 'b'));
  const amb = Object.assign({}, process.env, { HOJE: '2026-12-01', LOCAL_OUT_DIR: out }); for (const k of ['DADOS_STORAGE', 'DADOS_SAS', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'MESES', 'DIAS']) delete amb[k];
  const g = (d, o) => cp.spawnSync(process.execPath, [path.join(__dirname, 'gen-intervalos.js')], { env: Object.assign({}, amb, { LOCAL_DIR: path.join(dir, d), LOCAL_OUT_DIR: o }), encoding: 'utf8' });
  const a = g('a', out), c = g('b', path.join(dir, 'nada')); const certo = a.status === 0 && fs.existsSync(path.join(out, 'intervalos__2026-12.json')) && c.status === 1 && !fs.existsSync(path.join(dir, 'nada')); console.log(certo ? 'ok · o gerador grava com índice e para sem ele' : '[X] gerador: ' + a.stderr + c.stderr); if (!certo) mal++;
  process.exit(mal ? 1 : 0);
})();
