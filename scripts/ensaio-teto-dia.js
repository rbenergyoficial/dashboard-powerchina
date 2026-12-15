/*
 * ensaio-teto-dia.js — a guarda do dia em curso do executivo.json (lib-teto-dia.js, PROMOVER executivo-teto-fisico).
 *
 * POR QUE EXISTE. A guarda antiga (maior dia do mes x 1,25) recusou um dia de sol no inicio de um mes com dias cortados
 * (05/10/2026: 3.153,88 MWh contra o teto de 3.071) e derrubou o job de 5 min por horas. A nova e fisica (343,77 MW x horas
 * desde 05:00). Este ensaio prova as DUAS coisas: o caso real que travou passa, e cada defeito que a guarda existe para pegar
 * continua reprovando. Sem rede: os numeros reais estao escritos aqui, com a fonte.
 *
 *   node scripts/ensaio-teto-dia.js
 *   LIBTETO=./<copia>.js node scripts/ensaio-teto-dia.js     a regra sobre outra versao da lib (o defeito plantado tem de reprovar)
 */
'use strict';
const L = require(process.env.LIBTETO || './lib-teto-dia.js');   // LIBTETO=./<copia>.js: a regra sobre outra versao (plantio)
const { tetoDia, guardaDia, acumuladoAte, relidoDoPublicado, corteTrafos, snapNoCorteComum, corteGravado } = L;
const { rollupDia } = require('./gen-way2-hist.js');

const f = [];
let nPassa = 0, nBarra = 0;
const passa = (nome, novo, antes, ate, relido, corteNovo) => { nPassa++; const m = guardaDia(novo, antes, ate, relido, corteNovo); if (m) f.push('devia PASSAR · ' + nome + ': ' + m); };
// `motivo` (regex, opcional): a recusa tem de ser ESSA — a guarda do passado e a da cauda se escondem uma atras da outra
const barra = (nome, novo, antes, ate, relido, motivo, corteNovo) => {
  nBarra++;
  const m = guardaDia(novo, antes, ate, relido, corteNovo);
  if (!m) f.push('devia REPROVAR · ' + nome + ' (' + novo + ' MWh ate ' + ate + ', teto ' + tetoDia(ate).toFixed(2) + ')');
  else if (motivo && !motivo.test(m)) f.push('reprovou pelo motivo ERRADO · ' + nome + ': ' + m);
};
const PASSADO = /ENCOLHEU no trecho ja publicado/, CAUDA = /caiu mais que o consumo maximo/;

// o teto, a mao: 343,77 x 13 h 10 min = 4.526,30 MWh as 18:10; zero ate 05:00; 343,77 x 19 h = 6.531,63 as 24:00
const q = (a, b, nome) => { if (Math.abs(a - b) > 1e-6) f.push('teto ' + nome + ': ' + a + ' (esperava ' + b + ')'); };
q(tetoDia('18:10'), 343.77 * (13 + 10 / 60), '18:10'); q(tetoDia('04:55'), 0, '04:55'); q(tetoDia('05:00'), 0, '05:00');
q(tetoDia('00:00'), 343.77 * 19, '00:00 do dia seguinte = 24:00');

// os casos REAIS (executivo.json e hist/portal_vivo_DIA.json, lidos em 05/10/2026)
passa('05/10/2026 as 18:10, o dia que a guarda antiga recusou', 3153.88, 3150.10, '18:10');
passa('09/09/2026, o maior dia do historico, no fim', 3119.3, 3119.3, '24:00');
passa('09/09/2026 as 15:45, o instante de maior razao do historico (78,9 % do teto)', 343.77 * 10.75 * 0.789, null, '15:45');
passa('madrugada: so consumo (energia negativa)', -4.2, -3.9, '03:00');
passa('05:10, a primeira geracao do historico', 0.3, -4.0, '05:10');
passa('o snapshot cresce por arredondamento de 1 MWh', 1500.0, 1500.9, '12:00');

// os defeitos que a guarda existe para pegar
barra('unidade errada (kWh lido como MWh) ao meio-dia', 1500 * 1000, null, '12:00');
barra('dia contado em dobro no fim de um dia de sol', 2 * 3153.88, 3153.88, '18:10');
barra('dia contado em dobro as 15:45 do maior dia', 2 * 343.77 * 10.75 * 0.789, null, '15:45');
barra('energia antes do sol (relogio torto)', 50, null, '04:30');
barra('o dia encolheu', 2900, 3153.88, '18:15');
barra('sem o instante lido', 100, null, null);

// A NOITE (PROMOVER dia-noite-encolhe). Os numeros da regra sao medidos e a lib diz de onde vem; o ensaio prende cada um.
const qn = (a, b, nome) => { if (Math.abs(a - b) > 1e-6) f.push(nome + ': ' + a + ' (esperava ' + b + ')'); };
// 3,5 MW desde a SE de 08/12/2026 (filtros e reatores energizados, PE-RN-MTD-2026-0235): o pior instante medido na Way2, 2,86 MW
// em 14/12/2026 23:35, com ~20 % de margem (PROMOVER teto-consumo-noturno). Era 2,494 (400 dias do portal_eletrico, 27/03/2026).
const CMAX = 3.5;
qn(L.CONSUMO_MAX_MW, CMAX, 'consumo maximo do complexo (Way2 6196+6197, pior instante 2,86 MW em 14/12/2026 23:35, com margem)');
qn(L.FOLGA_MWH, CMAX * 5 / 60, 'folga = uma amostra de 5 min do consumo maximo');
qn(L.DEFASAGEM_MIN, 10, 'defasagem trafos x 6233 (54 de 56 rodadas de 07 a 09/10/2026)');

// Casos REAIS de 08 e 09/10/2026. Publicado 1.992,81 ate 19:20 e 1.976,28 ate 18:20 (executivo.json). Relido no snapshot final
// de cada dia (hist/way2_DIA.json, 6196+6197) em volta do instante publicado: 1.992,813 as 19:10 e 1.976,283 as 18:10 — o
// publicado, com os trafos 10 min atras do 6233. Os remendos das 21:30 e 23:55 de 08/10 e das 23:00 de 09/10 leram 1.990,03,
// 1.987,27 e 1.971,65 (runs 37865084777, 37876829165, 38015313604) e foram recusados por "ENCOLHEU".
passa('08/10/2026 21:30, a noite consome', 1990.03, 1992.81, '21:30', { mwh: 1992.813, em: '19:10' });
passa('08/10/2026 23:55, a ultima rodada do dia', 1987.27, 1992.81, '23:55', { mwh: 1992.813, em: '19:10' });
passa('09/10/2026 23:00', 1971.65, 1976.28, '23:00', { mwh: 1976.283, em: '18:10' });

// Um trecho REAL, relido pela lib (revisor RE-102): 09/10/2026 de 23:05 a 23:35, 6196 e 6197 em kW (hist/way2_2026-10-09.json,
// 3 casas), sobre a energia ate 23:00 (1.971,348129 MWh, posta num instante so). Os 10 min mais consumidos da noite (1,86 MW,
// 0,26 MWh de 23:15 a 23:25) passam da folga (0,21): publicado com os trafos ate 23:15 e o `ate` 23:25, so a metade de TRAS da
// janela acha o corte. Sem ela o relido cai para o acumulado das 23:25 e a guarda recusa a noite.
const TR = { 6196: [-993.765, -1046.143, -1023.52, -847.901, -777.001, -742.792, -750.847],
  6197: [-810.496, -827.693, -821.354, -772.445, -735.143, -707.777, -714.575] };
const real = (k) => [{ data: '2026-10-09T12:00:00', valor: k === 6196 ? 1971.348129 * 12000 : 0 }]
  .concat(TR[k].map((v, i) => ({ data: '2026-10-09T23:' + String(5 + 5 * i).padStart(2, '0') + ':00', valor: v })));
const SR = [real(6196), real(6197)];
const pubR = Math.round(acumuladoAte(SR, '2026-10-09', '23:15') * 100) / 100;
qn(pubR, 1970.89, 'trecho real: acumulado ate 23:15');
const relR = relidoDoPublicado(SR, '2026-10-09', '23:25');
if (!relR || relR.em !== '23:15') f.push('trecho real: o relido devia achar o corte das 23:15 (achou ' + JSON.stringify(relR) + ')');
passa('09/10/2026 23:45, trecho real relido pela lib', Math.round(acumuladoAte(SR, '2026-10-09', '23:35') * 100) / 100, pubR, '23:45', relR);

// as bordas, para nenhuma das duas folgas poder andar sem reprovar
const F = L.FOLGA_MWH;
passa('relido abaixo do publicado por 0,9 da folga', 1989.7, 1990, '19:30', { mwh: 1990 - 0.9 * F, em: '19:20' });
barra('relido abaixo do publicado por 1,1 da folga (o passado perdeu energia)', 1999, 1990, '19:30', { mwh: 1990 - 1.1 * F, em: '19:20' }, PASSADO);
const piso = 1990 - F - CMAX * (21 * 60 + 30 + 10 - (19 * 60 + 20)) / 60;   // relido 1990 as 19:20, novo ate 21:30 (+10 min)
passa('cauda no piso + 0,01 (3,5 MW x 2 h 20)', piso + 0.01, 1990, '21:30', { mwh: 1990, em: '19:20' });
barra('cauda no piso - 0,01', piso - 0.01, 1990, '21:30', { mwh: 1990, em: '19:20' }, CAUDA);
// com o corte novo conhecido (o remendo sempre o tem), a cauda vai ate ELE, nao ate `ate` + 10 min
const pisoC = 1990 - F - CMAX * (21 * 60 + 20 - (19 * 60 + 20)) / 60;      // relido 1990 as 19:20, corte novo 21:20
passa('cauda ate o corte novo, no piso + 0,01 (3,5 MW x 2 h)', pisoC + 0.01, 1990, '21:30', { mwh: 1990, em: '19:20' }, '21:20');
barra('cauda ate o corte novo, no piso - 0,01', pisoC - 0.01, 1990, '21:30', { mwh: 1990, em: '19:20' }, CAUDA, '21:20');

// um dia FORJADO, kW de 5 min, com os dois trafos DIFERENTES (um ensaio com series iguais nao sabe que ponto entrou na soma):
// TR1 sino de 90 MW e consumo de 1.350 kW, TR2 sino de 76 MW e consumo de 1.100 kW. Os 2,45 MW da noite ficam acima do
// limiar em que a metade de tras da janela decide (folga / 10 min = 1,75 MW com 3,5) e abaixo do consumo maximo da regra (3,5).
const DIA = '2026-10-08';
const inst = []; for (let m = 5; m <= 1440; m += 5) inst.push(m);
const carimbo = (m) => (m === 1440 ? '2026-10-09T00:00:00' : DIA + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00');
const PICO = { 1: 90000, 2: 76000 }, NOITE = { 1: -1350, 2: -1100 };
const pot = (k, m) => (m > 360 && m < 1080 ? PICO[k] * Math.sin(Math.PI * (m - 360) / 720) : NOITE[k]);
const serie = (k, ate, mexe) => inst.filter((m) => m <= ate).map((m) => ({ data: carimbo(m), valor: mexe ? mexe(m, pot(k, m)) : pot(k, m) }));
const hm = (m) => (m >= 1440 ? '00:00' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
const A = (ate) => acumuladoAte([serie(1, 1440), serie(2, 1440)], DIA, hm(ate));
const caso = (nome, deve, antesCorte, antesAte, novoAte, mexe1, mexe2, motivo) => {
  const S = [serie(1, novoAte, mexe1), serie(2, novoAte, mexe2)];     // o snapshot NOVO (trafos ate novoAte)
  const antes = Math.round(A(antesCorte) * 100) / 100;                // publicado: trafos ate antesCorte, `ate` do 6233 = antesAte
  const novo = Math.round(acumuladoAte(S, DIA, hm(novoAte)) * 100) / 100;
  const rel = relidoDoPublicado(S, DIA, hm(antesAte));
  if (deve) passa('forjado · ' + nome, novo, antes, hm(Math.min(novoAte + 10, 1435)), rel);
  else barra('forjado · ' + nome, novo, antes, hm(Math.min(novoAte + 10, 1435)), rel, motivo);
};
caso('noite depois de 2 h sem remendo, trafos 10 min atras', true, 19 * 60 + 10, 19 * 60 + 20, 23 * 60 + 45);
caso('trafos 5 min A FRENTE do 6233 no publicado, de dia', true, 13 * 60, 12 * 60 + 55, 13 * 60 + 5);
caso('trafos alinhados, de dia, 5 min depois', true, 12 * 60, 12 * 60, 12 * 60 + 5);
caso('trafos alinhados, de noite, 5 min depois', true, 21 * 60, 21 * 60, 21 * 60 + 5);
caso('leitura torta: o TR2 zerado das 12:00 as 12:55 no snapshot novo, de noite', false, 19 * 60 + 10, 19 * 60 + 20, 21 * 60 + 30,
  null, (m, p) => (m >= 720 && m <= 775 ? 0 : p), PASSADO);
caso('cauda torta: o TR1 das 21:00 em W lido como kW (-600.000)', false, 19 * 60 + 10, 19 * 60 + 20, 23 * 60 + 45,
  (m, p) => (m === 1260 ? -600000 : p), null, CAUDA);
// O CORTE GRAVADO (`liq_corte`, revisor RE-104): o relido sai exato, e qualquer defasagem passa. Sem ele, a janela de +/- 10 min
// tolera de -15 a +10 min: com os trafos 20 min atras do 6233 ela recusa, e o caso fica aqui para o limite nao andar calado.
const casoC = (nome, deve, antesCorte, antesAte, novoAte, gravado, motivo, mexe1) => {
  const S = [serie(1, novoAte, mexe1), serie(2, novoAte)];
  const antes = Math.round(A(antesCorte) * 100) / 100;
  const novo = Math.round(acumuladoAte(S, DIA, hm(novoAte)) * 100) / 100;
  const rel = relidoDoPublicado(S, DIA, hm(antesAte), gravado ? hm(antesCorte) : undefined);
  if (gravado && !(rel && rel.exato && rel.em === hm(antesCorte))) f.push('corte gravado · ' + nome + ': o relido devia ser exato no corte (' + JSON.stringify(rel) + ')');
  // o VALOR do exato: o acumulado do snapshot novo ate o corte, nem um passo a mais nem a menos (revisor RE-201)
  if (gravado && rel && Math.abs(rel.mwh - acumuladoAte(S, DIA, hm(antesCorte))) > 1e-9) f.push('corte gravado · ' + nome + ': relido ' + rel.mwh + ' (esperava o acumulado ate ' + hm(antesCorte) + ')');
  const corteNovo = corteTrafos(S, DIA);
  if (corteNovo !== hm(novoAte)) f.push('corteTrafos · ' + nome + ': ' + corteNovo + ' (esperava ' + hm(novoAte) + ')');
  if (deve) passa('corte · ' + nome, novo, antes, hm(Math.min(novoAte + 20, 1435)), rel, corteNovo);
  else barra('corte · ' + nome, novo, antes, hm(Math.min(novoAte + 20, 1435)), rel, motivo, corteNovo);
};
casoC('noite, trafos 20 min atras, corte gravado', true, 19 * 60, 19 * 60 + 20, 23 * 60 + 25, true);
casoC('noite, trafos 40 min atras, corte gravado', true, 18 * 60 + 40, 19 * 60 + 20, 23 * 60 + 25, true);
casoC('dia, trafos 20 min atras, corte gravado', true, 12 * 60, 12 * 60 + 20, 12 * 60 + 5, true);
casoC('noite, trafos 20 min atras, SEM o corte: a janela recusa (o limite declarado)', false, 19 * 60, 19 * 60 + 20, 23 * 60 + 25, false, PASSADO);
casoC('noite, o TR1 das 12:00 zerado no snapshot novo (o passado perdeu 7,5 MWh), relido no corte gravado', false,
  19 * 60, 19 * 60 + 20, 23 * 60 + 25, true, PASSADO, (m, p) => (m === 12 * 60 ? 0 : p));
// DE DIA a perda tem de ser menor que um passo de geracao (~13,8 MWh ao meio-dia): o TR1 das 11:00 zerado tira 7,2 MWh. Um
// relido exato lido um passo DEPOIS do corte a esconderia (revisor RE-201: de noite um passo e 0,20 MWh, abaixo da folga).
casoC('dia, o TR1 das 11:00 zerado no snapshot novo (o passado perdeu 7,2 MWh), relido no corte gravado das 13:00', false,
  13 * 60, 13 * 60 + 10, 13 * 60 + 30, true, PASSADO, (m, p) => (m === 11 * 60 ? 0 : p));
// o snapshot que RECUA: corte gravado 21:00, o novo so ate 20:30 (revisor RE-204); de dia e de noite
casoC('noite, o snapshot novo recuou meia hora antes do corte gravado', false, 21 * 60, 21 * 60 + 10, 20 * 60 + 30, true, /RECUOU/);
casoC('dia, o snapshot novo recuou meia hora antes do corte gravado', false, 13 * 60, 13 * 60 + 10, 12 * 60 + 30, true, /RECUOU/);
// as BORDAS do recuo (revisor RE-301/RE-302): a fonte que nao avancou (corte novo IGUAL ao gravado) passa, de dia, de noite e no
// 24:00; o recuo de UM passo (o ultimo instante perdido nos dois trafos) recusa
casoC('dia, a fonte nao avancou: corte novo igual ao gravado', true, 13 * 60, 13 * 60 + 10, 13 * 60, true);
casoC('noite, a fonte nao avancou: corte novo igual ao gravado', true, 21 * 60, 21 * 60 + 10, 21 * 60, true);
casoC('24:00, a fonte nao avancou: corte 00:00 contra 00:00', true, 1440, 1440, 1440, true);
casoC('noite, o snapshot novo recuou UM passo', false, 21 * 60, 21 * 60 + 10, 20 * 60 + 55, true, /RECUOU/);
// SEM instante nenhum (a rodada completa com o snapshot truncado: `parcial`, sem `ate` nem corte), so no fechamento de ontem
// (fecha-ontem): rele onde a curva nova passa mais perto do publicado. O publicado NA curva (truncado as 21:00) passa e a cauda
// ate 24:00 cabe; o publicado ACIMA de toda a curva nova (o passado perdeu energia) recusa.
(() => {
  const S = [serie(1, 1440), serie(2, 1440)];
  const a21 = Math.round(A(21 * 60) * 100) / 100, fim = Math.round(A(1440) * 100) / 100;
  const r = relidoDoPublicado(S, DIA, null, null, a21);
  if (!r || r.em !== '21:00' || !r.semInstante || Math.abs(r.mwh - a21) > 0.005) f.push('sem instante: devia reler as 21:00 (' + JSON.stringify(r) + ')');
  passa('sem instante: publicado truncado as 21:00, o dia inteiro novo', fim, a21, '00:00', r, '00:00');
  let topo = -Infinity; for (let m = 5; m <= 1440; m += 5) topo = Math.max(topo, A(m));
  const acima = Math.round((topo + 1) * 100) / 100;
  barra('sem instante: publicado 1 MWh acima de toda a curva nova', fim, acima, '00:00', relidoDoPublicado(S, DIA, null, null, acima), PASSADO, '00:00');
  if (relidoDoPublicado(S, DIA, null, null) !== null) f.push('sem instante e sem o publicado: devia ser null (a regra antiga)');
})();
if (relidoDoPublicado([serie(1, 1440)], DIA, null) !== null) f.push('relidoDoPublicado sem instante devia ser null (a guarda cai na regra antiga)');

// a conta do acumulado: rotulo na borda DIREITA (o dia vai de 00:05 a 00:00 do dia seguinte), inclusive no instante, soma o
// negativo, ignora o nulo e o que e de outro dia. 12.000 kW num passo de 5 min = 1 MWh.
const qa = (a, b, nome) => qn(a, b, 'acumulado ' + nome);
const S1 = [{ data: '2026-10-08T00:00:00', valor: 99000 }, { data: '2026-10-08T00:05:00', valor: -1200 },
  { data: '2026-10-08T12:00:00', valor: 12000 }, { data: '2026-10-08T19:20:00', valor: 12000 }, { data: '2026-10-08T19:25:00', valor: null },
  { data: '2026-10-08T23:55:00', valor: -1200 }, { data: '2026-10-09T00:00:00', valor: -1200 }, { data: '2026-10-09T00:05:00', valor: 99000 }];
const S2 = [{ data: '2026-10-08T19:20:00', valor: 12000 }, { data: '2026-10-08T19:25:00', valor: -1200 }];
// corteTrafos nas bordas: o ultimo instante do dia com valor em ALGUMA serie; 00:00 do dia seguinte = '00:00'; nulo nao conta
const CT = (sr) => corteTrafos(sr, '2026-10-08');
const ct = (a, b, nome) => { if (a !== b) f.push('corteTrafos ' + nome + ': ' + a + ' (esperava ' + b + ')'); };
ct(CT([S1, S2]), '00:00', 'com o 00:00 do dia seguinte');
ct(CT([S2]), '19:25', 'uma serie so');
ct(CT([[{ data: '2026-10-08T19:20:00', valor: 5 }, { data: '2026-10-08T19:25:00', valor: null }]]), '19:20', 'o nulo do fim nao conta');
ct(CT([[{ data: '2026-10-08T00:00:00', valor: 5 }, { data: '2026-10-09T00:05:00', valor: 5 }]]), null, 'so instantes de outros dias');
qa(acumuladoAte([S1, S2], '2026-10-08', '19:20'), (-1200 + 12000 * 3) * 5 / 60 / 1000, 'ate 19:20 (inclusive, as duas series)');
qa(acumuladoAte([S1, S2], '2026-10-08', '19:15'), (-1200 + 12000) * 5 / 60 / 1000, 'ate 19:15 (sem o instante seguinte)');
qa(acumuladoAte([S1, S2], '2026-10-08', '00:00'), (12000 * 3 - 1200 * 4) * 5 / 60 / 1000, 'ate 24:00 (00:00 do dia seguinte entra, 00:00 do proprio dia nao)');
// e a MESMA conta do rollupDia (o publicado sai dele): o dia forjado inteiro pelos dois caminhos
const snapF = { dados: [{ pontoId: 6196, nomeGrandeza: 'Demat', valores: serie(1, 1440) }, { pontoId: 6197, nomeGrandeza: 'Demat', valores: serie(2, 1440) },
  { pontoId: 6233, nomeGrandeza: 'Demat', valores: serie(1, 1440) }] };
qa(Math.round(acumuladoAte([serie(1, 1440), serie(2, 1440)], DIA, '00:00') * 1000) / 1000, rollupDia(snapF, DIA).ene_liq_mwh, 'ate 24:00 = rollupDia do mesmo snapshot');

// O CORTE COMUM DA RODADA COMPLETA (PROMOVER executivo-corte-comum, 12/12/2026). Caso REAL: hist/way2_2026-12-11.json, 6196 e 6197
// em kW das 18:10 as 18:50 (3 casas), sobre a energia ate 18:05 posta num instante so. A rodada completa das 19:13 somou o TR1 ate
// 18:50 e o TR2 ate 18:10 (o log dela: 2.753,531 MWh); o snapshot final relido nos dois ate 18:50 da 2.753,07.
const D11 = '2026-12-11';
const K11 = { 6196: [-727.72, -717.775, -718.225, -718.453, -717.525, -716.587, -709.079, -720.582, -721.828],
  6197: [-692.906, -693.812, -694.597, -694.012, -695.759, -698.011, -693.476, -698.079, -698.09] };
const ATE_1805 = { 6196: 1409.760260, 6197: 1344.374595 };   // MWh ate 18:05, cada trafo, no mesmo snapshot
const s11 = (k, ate) => [{ data: D11 + 'T12:00:00', valor: ATE_1805[k] * 12000 }]
  .concat(K11[k].map((v, i) => ({ data: D11 + 'T18:' + String(10 + 5 * i).padStart(2, '0') + ':00', valor: v })).filter((v) => v.data.slice(11, 16) <= ate));
const snap11 = { dados: [{ pontoId: 6196, nomeGrandeza: 'Demat', valores: s11(6196, '18:50') }, { pontoId: 6197, nomeGrandeza: 'Demat', valores: s11(6197, '18:10') },
  { pontoId: 6233, nomeGrandeza: 'Demat', valores: s11(6196, '18:50') }] };
const cc11 = snapNoCorteComum(snap11, D11);
if (cc11.corte !== '18:10' || cc11.cortes.join(',') !== '18:50,18:10') f.push('corte comum · 11/12: ' + JSON.stringify([cc11.corte, cc11.cortes]) + ' (esperava 18:10 de 18:50 e 18:10)');
const comum11 = rollupDia(cc11.snap, D11).ene_liq_mwh, desig11 = rollupDia(snap11, D11).ene_liq_mwh;
const tr = (k, c) => acumuladoAte([s11(k, '18:50')], D11, c);
qa(comum11, Math.round((tr(6196, '18:10') + tr(6197, '18:10')) * 1000) / 1000, 'corte comum · 11/12: o rollup do snapshot cortado = os dois trafos ate 18:10');
qa(desig11, Math.round((tr(6196, '18:50') + tr(6197, '18:10')) * 1000) / 1000, 'corte comum · 11/12: o rollup do snapshot como estava = TR1 ate 18:50 + TR2 ate 18:10');
// e os numeros do caso: a soma desigual e a que a rodada das 19:13 publicou (2.753,531 no log dela); os dois ate 18:50, a do snapshot final
if (Math.abs(desig11 - 2753.531) > 0.01) f.push('corte comum · 11/12: a soma desigual deu ' + desig11 + ' (o executivo publicou 2753,531)');
if (Math.abs(acumuladoAte([s11(6196, '18:50'), s11(6197, '18:50')], D11, '18:50') - 2753.074) > 0.005) f.push('corte comum · 11/12: os dois ate 18:50 deviam dar 2753,074');
// o snapshot de entrada NAO muda (o executivo ainda le o 6233 e os circuitos dele), e o 6233 nao e cortado
if (snap11.dados[0].valores.filter((v) => v.valor != null).length !== 10) f.push('corte comum · 11/12: o snapshot de ENTRADA foi mexido');
if (cc11.snap.dados[2].valores.filter((v) => v.valor != null).length !== 10) f.push('corte comum · 11/12: o 6233 foi cortado junto');
if (cc11.snap.dados[0].valores.filter((v) => v.valor != null).length !== 2) f.push('corte comum · 11/12: o TR1 devia ficar ate 18:10 (o meio-dia e as 18:10)');
// o snapshot FINAL (os dois ate 18:50) relido contra cada publicado
const fin11 = [s11(6196, '18:50'), s11(6197, '18:50')];
const novo11 = Math.round(acumuladoAte(fin11, D11, '18:50') * 100) / 100;
barra('11/12/2026: publicado com o TR2 40 min atras, sem corte (a janela recusa: o defeito)', novo11, Math.round(desig11 * 100) / 100, '19:00', relidoDoPublicado(fin11, D11, '19:00'), PASSADO, '18:50');
const rel11 = relidoDoPublicado(fin11, D11, '19:00', corteGravado({ liq_fonte: 'rodada completa', liq_corte: cc11.corte }));
if (!rel11 || !rel11.exato || rel11.em !== '18:10') f.push('corte comum · 11/12: o corte da rodada completa devia valer exato (' + JSON.stringify(rel11) + ')');
passa('11/12/2026: publicado no corte comum, com o corte gravado (o conserto)', novo11, Math.round(comum11 * 100) / 100, '19:00', rel11, '18:50');
// os cortes ja iguais: o MESMO snapshot, sem copia; um trafo sem nada no dia: o snapshot como esta e corte nulo
const igual = { dados: [{ pontoId: 6196, nomeGrandeza: 'Demat', valores: s11(6196, '18:30') }, { pontoId: 6197, nomeGrandeza: 'Demat', valores: s11(6197, '18:30') }] };
const ccI = snapNoCorteComum(igual, D11);
if (ccI.snap !== igual || ccI.corte !== '18:30') f.push('corte comum · cortes iguais: devia devolver o mesmo snapshot e 18:30 (' + ccI.corte + ')');
const so1 = { dados: [{ pontoId: 6196, nomeGrandeza: 'Demat', valores: s11(6196, '18:30') }, { pontoId: 6197, nomeGrandeza: 'Demat', valores: [] }] };
const cc1 = snapNoCorteComum(so1, D11);
if (cc1.snap !== so1 || cc1.corte !== null) f.push('corte comum · um trafo vazio: devia devolver o snapshot como esta e corte nulo');
// o instante de OUTRO dia fica (o snapshot traz o 00:00 do dia seguinte, que entra no dia; o resto e de outro dia)
const outro = { dados: [{ pontoId: 6196, nomeGrandeza: 'Demat', valores: [{ data: D11 + 'T10:00:00', valor: 1 }, { data: D11 + 'T11:00:00', valor: 1 }, { data: '2026-12-12T00:05:00', valor: 7 }] },
  { pontoId: 6197, nomeGrandeza: 'Demat', valores: [{ data: D11 + 'T10:00:00', valor: 1 }] }] };
const ccO = snapNoCorteComum(outro, D11);
if (ccO.corte !== '10:00' || ccO.snap.dados[0].valores[1].valor !== null || ccO.snap.dados[0].valores[2].valor !== 7) f.push('corte comum · outro dia: ' + JSON.stringify(ccO.snap.dados[0].valores));
// a fonte decide (RE-206): so o remendo e a rodada completa somaram ate o corte
[['snapshot 5 min', '18:10', '18:10'], ['rodada completa', '18:10', '18:10'], [undefined, '18:10', null], ['EneatLiquida', '18:10', null], ['rodada completa', null, null], ['rodada completa', '18h10', null]]
  .forEach(([fonte, c, esp]) => { if (corteGravado({ liq_fonte: fonte, liq_corte: c }) !== esp) f.push('corteGravado · ' + fonte + ' ' + c + ': esperava ' + esp); });

// A SE NOVA (PROMOVER teto-consumo-noturno). Filtros e reatores energizados desde 08/12/2026; desde 14/12 ~19:00 a noite consome
// 2,3-2,9 MW, acima do consumo maximo antigo (2,494). Dois casos REAIS, kW de 5 min de cada trafo lidos de hist/way2_DIA.json (3 casas):
// (a) 15/12/2026 00:15 (run 49454113759 e as ~90 seguintes ate 11:13): o remendo das 00:10 gravou 0 MWh "ate 00:10" com os trafos
//     ainda vazios (corte nulo: a linha cai na janela). A rodada seguinte achou os trafos em 00:05 e 00:10; a janela (00:05 a 00:20)
//     releu a 1a amostra, -2.586,9 kW = -0,216 MWh, abaixo de 0 - 0,208 (a folga antiga): "ENCOLHEU (publicado 0, relido -0.22 ate
//     00:05)", a cada 5 min, porque o publicado nao anda mais.
const D15 = '2026-12-15';
const K15 = { 6196: [-1299.911, -1296.074], 6197: [-1287.037, -1282.626] };
const S15 = [6196, 6197].map((k) => K15[k].map((v, i) => ({ data: D15 + 'T00:' + String(5 + 5 * i).padStart(2, '0') + ':00', valor: v })));
const rel15 = relidoDoPublicado(S15, D15, '00:10', corteGravado({ liq_fonte: 'snapshot 5 min', liq_corte: null }));
if (!rel15 || rel15.em !== '00:05' || Math.abs(rel15.mwh - (-1299.911 - 1287.037) * 5 / 60000) > 1e-9) f.push('15/12: a janela devia reler a 1a amostra, 00:05 (' + JSON.stringify(rel15) + ')');
passa('15/12/2026 00:15: publicado 0 com os trafos vazios, a 1a amostra da noite (2,59 MW) relida pela janela',
  Math.round(acumuladoAte(S15, D15, '00:10') * 100) / 100, 0, '00:15', rel15, corteTrafos(S15, D15));
// (b) 14/12/2026, a noite mais consumida: de 22:45 a 24:00 os trafos perderam 3,552 MWh (2,84 MW de media, o pico de 2,860 MW as
//     23:35). Publicado no corte 22:40 (o remendo) e relido exato; o dia inteiro no fechamento de ontem: a cauda passou do piso
//     antigo (3.001,28 - 0,21 - 2,494 x 1 h 20 = 2.997,75; o dia deu 2.997,73) por 0,02 MWh, e a guarda antiga deixava ontem aberto.
const D14 = '2026-12-14';
const K14 = { 6196: [-1280.731, -1312.46, -1345.732, -1353.362, -1385.035, -1362.426, -1325.523, -1347.995, -1379.705, -1406.944, -1434.495, -1336.751, -1269.266, -1277.995, -1304.411, -1297.156],
  6197: [-1264.101, -1297.078, -1332.485, -1339.399, -1372.662, -1350.582, -1312.196, -1335.906, -1368.876, -1397.075, -1425.155, -1324.26, -1254.067, -1263.127, -1288.859, -1282.792] };
const ATE_2240 = { 6196: 1524.615931, 6197: 1476.663419 };   // MWh ate 22:40, cada trafo, no snapshot final de 14/12
const s14 = (k) => [{ data: D14 + 'T12:00:00', valor: ATE_2240[k] * 12000 }].concat(K14[k].map((v, i) => {
  const m = 22 * 60 + 45 + 5 * i;
  return { data: m >= 1440 ? '2026-12-15T00:00:00' : D14 + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00', valor: v };
}));
const S14 = [s14(6196), s14(6197)];
const pico14 = Math.max.apply(null, K14[6196].map((v, i) => -(v + K14[6197][i])));
if (Math.abs(pico14 - 2859.65) > 0.01) f.push('14/12: o pico do trecho devia ser 2.859,65 kW (' + pico14 + ')');
if (pico14 / 1000 > L.CONSUMO_MAX_MW) f.push('14/12: o pico medido (' + pico14 + ' kW) acima do consumo maximo da regra');
const pub14 = Math.round(acumuladoAte(S14, D14, '22:40') * 100) / 100, dia14 = Math.round(acumuladoAte(S14, D14, '00:00') * 100) / 100;
qn(dia14, 2997.73, '14/12: o dia inteiro (o fechamento de ontem do log das 00:15 de 15/12)');
passa('14/12/2026: fechamento de ontem, publicado no corte 22:40, a noite de 2,84 MW ate 24:00', dia14, pub14, '00:00',
  relidoDoPublicado(S14, D14, '22:50', corteGravado({ liq_fonte: 'snapshot 5 min', liq_corte: '22:40' })), corteTrafos(S14, D14));
// e o consumo de 2,86 MW SUSTENTADO de 19:00 a 24:00 (o pior instante medido, a noite inteira): cabe com folga na regra nova
// (0,29 + 3,5 x 5 h) e a antiga recusava (0,21 + 2,494 x 5 h = 12,68 contra 14,30). Uma noite de 4 MW (acima da regra) reprova.
passa('2,86 MW sustentados de 19:00 a 24:00 (o pior instante de 14/12, a noite inteira)', 2500 - 2.86 * 5, 2500, '00:00', { mwh: 2500, em: '19:00', exato: true }, '00:00');
barra('4 MW sustentados de 19:00 a 24:00 (acima do consumo maximo)', 2500 - 4 * 5 - F - 0.01, 2500, '00:00', { mwh: 2500, em: '19:00', exato: true }, CAUDA, '00:00');

// a guarda ANTIGA, para registro: com os dias de outubro ate 04/10, ela recusava o caso real (o defeito que motivou o lote)
const antiga = (novo, outros) => novo > Math.max.apply(null, outros) * 1.25;
if (!antiga(3153.88, [2456.66, 1478.56, 759.49, 828.02])) f.push('a guarda antiga devia recusar o caso de 05/10 (o ensaio nao reproduz o defeito)');

if (f.length) { console.error('REPROVADO:\n  ' + f.join('\n  ')); process.exit(1); }
console.log('ensaio-teto-dia: TUDO PASSOU · teto as 18:10 = ' + tetoDia('18:10').toFixed(2) + ' MWh · ' + nPassa + ' casos passam · ' + nBarra
  + ' defeitos reprovam · a guarda antiga recusava o 05/10 · a noite real de 08 e 09/10 passa · a SE nova (15/12 00:15 e 14/12 ate 24:00) passa · acumulado = rollupDia');
