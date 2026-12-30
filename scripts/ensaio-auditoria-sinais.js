'use strict';
/*
 * ensaio-auditoria-sinais.js — sem rede e sem dado real. 1) a escolha dos dias e dos zips; 2) a conferência que decide se os sinais podem ser publicados: cada
 * defeito plantado tem de reprovar pela mensagem DELE; 3) as regras em si, contra um mundo inventado (auditoria/ensaio_sinais.py).
 */
const path = require('path'), { spawnSync } = require('child_process'), G = require('./gen-auditoria-sinais.js');
let n = 0, falhas = 0; const ok = (c, m) => { n++; console.log((c ? '  ok    ' : '  FALHA ') + m); if (!c) falhas++; };
/* dias e zips */
ok(G.faltam([], '2027-03-02', 10, 3).join() === '2027-03-01,2027-02-28,2027-02-27', 'sem nada gravado: do mais novo para trás, no limite');
ok(G.faltam(['2027-03-01', '2027-02-27'], '2027-03-02', 4, 9).join() === '2027-02-28,2027-02-26', 'só os dias que faltam, dentro da janela'); ok(!G.faltam([], '2027-03-02', 10, 99).includes('2027-03-02'), 'o dia de hoje, incompleto, nunca entra');
const p = 'R/2027/M02/TS01/G1/', L = [p + '01.03 A 01.03.zip', p + '01.03 A 01.03.zip~20270302-060000', p + '01.03 A 01.03.zip~20270302-090000', p + '28.02 A 28.02.zip', p + '01.02 A 01.03.zip', 'R/2027/M03/TS01/G1/01.03 A 01.03.zip'], Z = G.zipsDoDia(L, '2027-03-01');
ok(Z.length === 2 && Z[0].nome.endsWith('~20270302-090000') && Z[0].local.endsWith('01.03 A 01.03.zip'), 'uma versão por caminho, a mais nova; o zip de vários dias fica fora'); ok(!G.zipsDoDia([p + '01x03 A 01x03.zip'], '2027-03-01').length, 'o ponto da data é ponto');
/* a conferência */
const dia = (i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), ND = 40, HOJE = dia(40);
const mundo = () => {
  const dias = Array.from({ length: ND }, (_, i) => dia(i)), cx = (a, g, k) => ({ id: 'x-' + g + '-' + k, a, g, k, u: 'M1', t: 'Caso', est: 'aberto', ini: dia(3), fim: dia(39), dd: { v: Array(ND).fill(1) }, cv: { v: [1, 2], ref: [1, 2] } });
  const S = { fim: dia(39), fim_est: dia(39), dias, itens: [cx('inv', 'dia', 'a'), cx('ts', 'quente', 'b'), cx('est', 'mod', 'c')].concat(Array.from({ length: 30 }, (_, i) => cx('inv', 'temp', 't' + i))) }, E = {};
  for (let i = 0; i < 1155; i++) E['p' + i] = Array(ND).fill(1); return [S, E];
};
{ const [S, E] = mundo(); ok(!G.confere(S, E, 33, HOJE).length, 'o mundo são passa: ' + G.confere(S, E, 33, HOJE)); ok(!G.confere(S, E, null, HOJE).length, 'a primeira rodada, sem arquivo anterior, passa'); }
[['logger parado há 6 dias', (S, E, o) => { o.hoje = dia(45); }, 'inversores parados'], ['estação parada', (S) => { S.fim_est = dia(30); }, 'estações paradas'], ['janela curta', (S) => { S.dias = S.dias.slice(-20); }, 'janela curta: 20'],
  ['dia repetido', (S) => { S.dias[5] = S.dias[4]; }, 'fora de ordem'], ['cinco dias sem registro', (S) => { S.dias.splice(10, 6); }, 'buraco'], ['caso repetido', (S) => { S.itens.push(S.itens[0]); }, 'caso repetido: x-dia-a'],
  ['tela que não existe', (S) => { S.itens[1].g = 'novo'; }, 'sem tela'], ['situação desconhecida', (S) => { S.itens[1].est = 'voltou'; }, 'sem tela, situação'], ['fim antes do início', (S) => { S.itens[1].fim = dia(1); }, 'sem tela, situação'],
  ['curva vazia', (S) => { S.itens[0].cv = { v: [null], ref: [null] }; }, 'curva vazia'], ['série por dia curta', (S) => { S.itens[0].dd.v.pop(); }, 'série por dia'], ['nenhum caso de estação', (S) => { S.itens = S.itens.filter((x) => x.a !== 'est'); }, 'sem caso nenhum'],
  ['número de série', (S) => { S.itens[0].sn = 'A' + '23' + 'B' + '1234567'; }, 'número de série'], ['inversores a menos', (S, E) => { for (let i = 0; i < 60; i++) delete E['p' + i]; }, 'inversores na energia: 1095'], ['energia com dias a menos', (S, E) => { E.p3.pop(); }, 'energia com outro'],
  ['os casos despencam', (S, E, o) => { o.ant = 100; }, 'casos foram de 100 para 33'], ['os casos disparam', (S, E, o) => { o.ant = 5; }, 'casos foram de 5 para 33'],
].forEach(([nome, f, msg]) => { const [S, E] = mundo(), o = { ant: 33, hoje: HOJE }; f(S, E, o); const r = G.confere(S, E, o.ant, o.hoje); ok(r.some((x) => x.includes(msg)), 'reprova: ' + nome + ' → ' + (r[0] || 'passou')); });
/* as regras */
const r = spawnSync(process.env.PYTHON || 'python3', ['-W', 'ignore', '-X', 'utf8', path.join(__dirname, 'auditoria', 'ensaio_sinais.py')], { encoding: 'utf8', maxBuffer: 1 << 24 }), ult = (r.stdout || '').trim().split('\n').pop();
if (r.status !== 0) console.log(r.stdout, r.stderr); ok(r.status === 0 && /^37 regras e plantios, 0 falha/.test(ult), 'regras contra o mundo inventado: ' + ult);
const ESPERADO = 25; if (n !== ESPERADO) { falhas++; console.log('  FALHA rodaram ' + n + ' casos, esperados ' + ESPERADO); }
console.log(falhas ? falhas + ' FALHA(S)' : 'ensaio dos sinais da auditoria: ' + n + ' casos, tudo certo'); process.exit(falhas ? 1 : 0);
