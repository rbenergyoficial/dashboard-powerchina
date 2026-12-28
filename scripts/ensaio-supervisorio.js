'use strict';
/* ensaio-supervisorio.js — gen-supervisorio.js sem rede: a escolha do dia, o arquivo mais novo e a conferência (com plantios). Valores inventados. */
const G = require('./gen-supervisorio'); let n = 0, ruim = 0; const ok = (c, m) => { n++; if (!c) { ruim++; console.log('[X] ' + m); } };
const nomes = (d, fora) => G.BANCOS.map((b) => 'SCADA_DB/bruto/' + d.slice(0, 7) + '/' + b + '_' + d + '.zip').concat('SCADA_DB/bruto/alarmes/' + d.slice(0, 7) + '/alarms_' + d + '.csv.gz').filter((x) => !fora || !x.includes('/' + fora + '_'));
const L = nomes('2030-01-01').concat(nomes('2030-01-02'), nomes('2030-01-03', 'UFV_MRT07'), nomes('2030-01-04'), ['SCADA_DB/bruto/2030-01/MRT_2030-01-02.zip~20300103-070000', 'SCADA_DB/bruto/2030-01/MRT_2030-01-02.zip~20300102-070000',
  'SCADA_DB/bruto/2030-01/OUTRO_2030-01-02.zip', 'Estacao_Meteorologica_Logger/2030/01_jan/M10/CRD_M10_Data_10m_2030-01-02.dat', 'SCADA_DB/saida/2030-01/MRT_2030-01-05.zip']);
const D = G.porDia(L), dias = ['2030-01-01', '2030-01-02', '2030-01-03', '2030-01-04'];
ok(D['2030-01-02'].MRT.n.endsWith('~20300103-070000'), 'vale a versão mais nova do zip'); ok(D['2030-01-02'].estacao_M10, 'a estação do dia entra'); ok(!D['2030-01-05'] && Object.keys(D['2030-01-02']).length === 13, 'arquivo de outra pasta não entra');
ok(G.escolhe(D, dias, '2030-01-05') === '2030-01-04', 'o dia completo mais novo'); ok(G.escolhe(D, dias, '2030-01-04') === '2030-01-02', 'hoje não vale, e dia sem um banco é pulado');
ok(G.escolhe(D, ['2030-01-01'], '2030-01-05') === '2030-01-01', 'dia sem a leitura dos inversores é pulado'); ok(G.escolhe({}, dias, '2030-01-05') === null, 'cofre vazio não escolhe dia'); ok(!G.completo(undefined), 'dia ausente não é completo');
const bom = () => { const o = { sup: '2030-01-02', s: {}, inv: {}, ip: {}, pos: {}, cha: {}, irr: {}, est10: {}, evt: [], evtot: 9, rel: [], ppc: { s: {} } }, v = [null, 1, 2];
  for (let i = 0; i < 720; i++) o.s['x' + i] = v; ['T1.P', 'T2.P', 'T1.oleo', 'T2.oleo', 'PC.P', 'PC.U'].forEach((k) => { o.s[k] = v; });
  for (let i = 0; i < 1155; i++) o.inv['i' + i] = 1; for (let i = 0; i < 56; i++) { o.ip['k' + i] = ['']; o.cha['k' + i] = {}; o.s['k' + i + '.NTR'] = 130; } for (let i = 0; i < 255; i++) o.pos['p' + i] = [];
  for (let u = 1; u < 10; u++) { o.s['M' + u + '.PP'] = v; o.s['M' + u + '.1.P'] = v; o.irr['M' + u] = []; o.est10['M' + u] = {}; } ['P', 'Q', 'U', 'FP'].forEach((k) => { o.ppc.s[k] = Array(1441).fill(1); }); return o; };
ok(G.confere(bom(), '2030-01-02').length === 0, 'o arquivo inteiro passa: ' + G.confere(bom(), '2030-01-02'));
const planta = { 'dia trocado': (o) => { o.sup = '2030-01-01'; }, 'inversor a menos': (o) => { delete o.inv.i0; }, 'eletrocentro sem curva': (o) => { delete o.ip.k0; }, 'transformador mudo': (o) => { o.s['T2.oleo'] = [null, null]; }, 'usina sem potência': (o) => { delete o.s['M7.PP']; },
  'poucas séries': (o) => { for (let i = 0; i < 200; i++) delete o.s['x' + i]; }, 'posições perdidas': (o) => { o.pos = {}; }, 'controlador vazio': (o) => { o.ppc.s.U = Array(1441).fill(null); }, 'eventos vazios': (o) => { o.evtot = 0; }, 'rastreadores sumidos': (o) => { for (let i = 0; i < 9; i++) o.s['k' + i + '.NTR'] = 0; }, 'releitura ausente': (o) => { delete o.rel; } };
for (const [k, g] of Object.entries(planta)) { const o = bom(); g(o); ok(G.confere(o, '2030-01-02').length > 0, 'plantio não pego: ' + k); }
console.log(ruim ? 'ENSAIO REPROVADO: ' + ruim + ' de ' + n : 'ENSAIO APROVADO: ' + n + ' casos'); process.exit(ruim ? 1 : 0);
