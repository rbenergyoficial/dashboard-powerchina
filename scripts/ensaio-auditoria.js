'use strict';
/*
 * ensaio-auditoria.js — sem rede e sem dado real. A conferência que decide se a Auditoria pode ser publicada (gen-auditoria.js), a lista de dias
 * e meses a baixar e a lista de avisos (auditoria/avisos.py). Cada defeito plantado tem de reprovar pela mensagem DELE, e o mundo são tem de passar.
 */
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const G = require('./gen-auditoria.js');
const HOJE = '2027-02-10', US = Array.from({ length: 9 }, (_, i) => 'U' + (i + 1)); let falhas = 0, n = 0;
const ok = (c, m) => { n++; console.log((c ? '  ok    ' : '  FALHA ') + m); if (!c) falhas++; };
const M = Array.from({ length: 9 }, (_, i) => 'M' + (i + 1)), N = 600, por = (f) => Object.fromEntries(M.map((u) => [u, f(u)]));
/* mundo são, montado à mão: um sensor parado, um inversor mudo, uma conta com dois valores e um caso encerrado */
const mundo = () => ({
  'auditoria_dados.json': { dias: ['2025-07-01', N], fim: '2027-02-10T06:00', estado: por(() => ({})), serie: { 'M4-suj': [1], 'M3-suj': [1] },
    achados: [{ id: 'M4-suj', g: 'suj', tipo: 'parado', u: 'M4', est: 'aberto', desde: '2027-01-02T00:00' }, { id: 'M3-suj-enc', g: 'suj', tipo: 'parado', u: 'M3', est: 'encerrado', desde: '2026-12-01T00:00' }] },
  'auditoria_sensores.json': { v: { poa: por(() => Array(N).fill(1)) } }, 'auditoria_operacao.json': { perdas: { u: por(() => [1]) } },
  'auditoria_inversores.json': { fim: '2027-02-09', tmx: Object.fromEntries(Array.from({ length: 56 }, (_, i) => ['E' + i, 1])), serie: { x: [1] }, achados: [{ id: 'x', g: 'inv', tipo: 'mudo', u: 'M1', est: 'aberto', desde: '2027-02-01T00:00' }] },
  'auditoria_fontes.json': { partes: [['2027-02-08', 9.1, 15.2]], contas: Array(13).fill({}), serie: { ref: [1] }, achados: [{ id: 'ref', g: 'ft', tipo: 'corteref', u: 'Complexo', est: 'aberto', desde: '2026-09-01T00:00', meses: ['2026-09', '2026-12'] }] },
  'auditoria_avisos.json': { avisos: [1, 2, 3] },
});
ok(G.confere(mundo(), 4, HOJE).length === 0, 'o mundo são passa: ' + G.confere(mundo(), 4, HOJE)); ok(G.confere(mundo(), null, HOJE).length === 0, 'a primeira rodada, sem arquivo anterior, passa');
const D = (j) => j['auditoria_dados.json'], I = (j) => j['auditoria_inversores.json'], F = (j) => j['auditoria_fontes.json'];
[['estação parada há 9 dias', (j) => { D(j).fim = '2027-02-01T00:00'; }, 'estações paradas'], ['inversor parado há 6 dias', (j) => { I(j).fim = '2027-02-04'; }, 'inversores parados'],
  ['série curta', (j) => { D(j).dias[1] = 100; }, 'série dos sensores curta'], ['um eletrocentro a menos', (j) => { delete I(j).tmx.E3; }, 'eletrocentros: 55'],
  ['uma usina sem perdas', (j) => { delete j['auditoria_operacao.json'].perdas.u.M7; }, 'usina faltando'], ['perda negativa', (j) => { F(j).partes[0][1] = -1; }, 'perda até a subestação'],
  ['achado repetido', (j) => { F(j).achados.push(Object.assign({}, F(j).achados[0])); }, 'achado repetido: ref'], ['achado sem data', (j) => { I(j).achados[0].desde = null; }, 'sem situação ou data'],
  ['achado sem série', (j) => { delete F(j).serie.ref; }, 'achado sem série: ref'], ['aviso a menos', (j) => { j['auditoria_avisos.json'].avisos.pop(); }, 'avisos não batem'],
].forEach(([nome, f, msg]) => { const j = mundo(); f(j); const r = G.confere(j, null, HOJE); ok(r.some((x) => x.includes(msg)), 'reprova: ' + nome + ' → ' + (r[0] || 'passou')); });
ok(G.confere(mundo(), 40, HOJE).some((x) => x.includes('achados foram de 40 para 4')), 'reprova: os achados caem de 40 para 4'); ok(G.confere(mundo(), 1, HOJE).length === 0, 'de 1 para 4 achados passa');
/* o que baixar */
const me = G.meses(HOJE); ok(me[0] === '2025-07' && me[me.length - 1] === '2027-02' && me.length === 20, 'meses da estação de jul/2025 a fev/2027: ' + me.length);
ok(JSON.stringify(G.faltam(null, HOJE)) === '["2027-02-09","2027-02-08","2027-02-07"]', 'sem arquivo anterior: os três últimos dias'); ok(JSON.stringify(G.faltam({ partes: [['2027-02-09'], ['2027-02-07']] }, HOJE)) === '["2027-02-08","2027-02-06","2027-02-05"]', 'só os dias que faltam');
ok(G.faltam({ partes: Array.from({ length: 10 }, (_, i) => ['2027-02-' + String(i).padStart(2, '0')]) }, HOJE).length === 1, 'nunca olha mais de dez dias para trás');
/* a lista de avisos, rodada de verdade */
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-aud-')), roda = (j) => { ['auditoria_dados.json', 'auditoria_inversores.json', 'auditoria_fontes.json'].forEach((x) => fs.writeFileSync(path.join(T, x), JSON.stringify(j[x]))); return spawnSync(process.env.PYTHON || 'python3', ['-X', 'utf8', path.join(__dirname, 'auditoria', 'avisos.py'), T], { encoding: 'utf8' }); };
let r = roda(mundo()); const L = r.status === 0 ? JSON.parse(fs.readFileSync(path.join(T, 'auditoria_avisos.json'), 'utf8')).avisos : [];
ok(L.length === 3 && L.map((x) => x.k).join() === 'suj,mudo,corteref', 'avisos: o encerrado fica fora: ' + L.map((x) => x.k)); ok(L[2] && L[2].m && L[2].m[1] === '2026-12', 'o período do corte vai no aviso');
const j = mundo(); F(j).achados[0].tipo = 'novo'; r = roda(j); ok(r.status !== 0 && /novo/.test(r.stderr), 'tipo sem tela declarada para a rodada'); fs.rmSync(T, { recursive: true, force: true });
/* posição sem leitura: parada, ou inversor trocado que ainda não ganhou posição */
const SL = (vis, sem) => { const x = spawnSync(process.env.PYTHON || 'python3', ['-X', 'utf8', path.join(__dirname, 'auditoria', 'sem_leitura.py')], { encoding: 'utf8', input: JSON.stringify({ vis, fim: '2027-02-09', sem_posicao: sem }) }); return x.status === 0 ? JSON.parse(x.stdout).map((q) => q[0] + ' ' + q[2] + ' ' + q[3] + ' ' + q[4].join('+')).join(' | ') : x.stderr; };
const novo = (o) => Object.assign({ sn: 'N1', ufv: 'M1', ultimo_dia: '2027-02-09' }, o), VI = { 'M1/a': '2027-02-03', 'M1/b': '2027-02-09', 'M2/a': '2027-02-07' };
[['inversor parado, sem novo na usina', VI, [], 'M1/a 6 mudo '], ['inversor novo sem posição na mesma usina: é troca', VI, [novo()], 'M1/a 6 troca N1'], ['o novo é de outra usina', VI, [novo({ ufv: 'M2' })], 'M1/a 6 mudo '],
  ['o novo também parou de ler', VI, [novo({ ultimo_dia: '2027-02-05' })], 'M1/a 6 mudo '], ['duas posições caladas e um novo só: continua parado, com o novo citado', Object.assign({}, VI, { 'M1/c': '2027-02-04' }), [novo()], 'M1/a 6 mudo N1 | M1/c 5 mudo N1'],
  ['dois dias sem leitura ainda não é achado', { 'M2/a': '2027-02-07' }, [], '']].forEach(([nome, vis, sem, quer]) => ok(SL(vis, sem) === quer, nome + ': ' + (SL(vis, sem) || 'nada')));
/* nenhum dado por usina no repositório público */
const cod = fs.readdirSync(path.join(__dirname, 'auditoria')).filter((x) => x.endsWith('.py')).map((x) => fs.readFileSync(path.join(__dirname, 'auditoria', x), 'utf8')).join('\n');
ok(!/M[1-9]\/TS\d+\/INV\d+/.test(cod), 'nenhum equipamento citado no código'); void US;
const CASOS = 28; if (n !== CASOS) { console.log('  FALHA o ensaio rodou ' + n + ' casos, eram ' + CASOS); falhas++; }
console.log(falhas ? falhas + ' FALHA(S)' : 'tudo certo · ' + n + ' casos'); process.exit(falhas ? 1 : 0);
