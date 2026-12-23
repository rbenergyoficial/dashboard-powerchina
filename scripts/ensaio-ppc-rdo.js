/*
 * ensaio-ppc-rdo.js — o registro do PPC com duas fontes (lib-ppc-rdo.js), sem rede: casos montados.
 *   1. a ordem do RDO vira evento: a liberação vale a potência plena e LIVRE; a ordem e a alteração valem o limite, com o código do motivo; a
 *      herdada entra às 00:00; cenário, turno e técnico não se inventam; hora ou limite ilegível estoura;
 *   2. o resumo por dia é o da lib (lib-ppc.resumoDias), o mesmo da planilha;
 *   3. a junção: cada dia de uma fonte só. A planilha até a véspera do corte (inclusive a correção que apaga linha), o RDO do corte em
 *      diante, sem outubro do RDO e sem novembro da planilha; a ordem corrigida no RDO sai do ar; o dia que ficou sem ordem é avisado;
 *   4. os defeitos da planilha do corte em diante saem, os anteriores ficam;
 *   5. rodar de novo sobre o que acabou de sair não muda nada;
 *   6. o RDO ausente de dias, sem ordem depois do corte ou parado há mais de um dia estoura; montado ontem ou hoje, passa.
 * --planta <nome> troca a regra por uma errada, numa cópia ao lado apagada no fim (scripts/_plantio_*, no .gitignore), e o ensaio TEM de
 * reprovar (sai com 0 quando reprova).
 */
'use strict';
const P = require('./lib-ppc.js');
const PLANTA = (process.argv.indexOf('--planta') >= 0 && process.argv[process.argv.indexOf('--planta') + 1]) || '';
const NO_CODIGO = {
  'liberacao-restrita': ['restr: lib ? 0 : 1', 'restr: 1'],
  'base-com-rdo': ["const eventos = planilha.concat(rdo)", "const eventos = [...new Map(publicado.filter((e) => diaDe(e) >= CORTE).concat(planilha, rdo).map((e) => [e.ts, e])).values()]"],
  'sem-corte-rdo': ['eventosDoRdo(R).filter((e) => e.dia >= CORTE)', 'eventosDoRdo(R)'],
  'planilha-depois-do-corte': ['.eventos.filter((e) => diaDe(e) < CORTE)', '.eventos'],
  'defeito-depois-do-corte': ['return x == null || x < CORTE;', 'return true;'],
  'sem-frescor': ['if (R.hoje < ontemBRT(agoraMs))', 'if (false)'],
  'vazio-publica': ['if (!R.dias.some(', 'if (false && !R.dias.some('],
};
if (process.argv.includes('--planta') && !NO_CODIGO[PLANTA]) throw new Error('plantio desconhecido: ' + PLANTA);
const G = (() => {
  if (!PLANTA) return require('./lib-ppc-rdo.js');
  const [de, para] = NO_CODIGO[PLANTA];
  const fs = require('fs'), path = require('path'), src = fs.readFileSync(path.join(__dirname, 'lib-ppc-rdo.js'), 'utf8');
  if (src.split(de).length !== 2) throw new Error('plantio sem âncora: ' + de);
  const tmp = path.join(__dirname, '_plantio_' + process.pid + '_lib-ppc-rdo.js');
  fs.writeFileSync(tmp, src.replace(de, () => para));
  try { return require(tmp); } finally { fs.unlinkSync(tmp); }
})();
let falhas = 0, n = 0;
const ok = (c, nome) => { n++; if (!c) { falhas++; console.log('  FALHA: ' + nome); } else console.log('  ok: ' + nome); };
const estoura = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const R = { versao: 1, hoje: '2026-11-03', dias: [
  // outubro na exportação: a planilha responde por ele
  { dia: '2026-10-31', herdada: null, ordens: [{ h: '10:00', tipo: 'ordem', mw: 111, mot: 'ENE_FREQ', origem: 'coleta' }] },
  { dia: '2026-11-01', herdada: null, ordens: [
    { h: '06:33', tipo: 'ordem', mw: 171, mot: 'ENE_FREQ', motivo: 'Energético · controle de frequência', origem: 'coleta', conf: 'mesa' },
    { h: '06:41', tipo: 'alt', mw: 177, mot: 'ENE_FREQ', origem: 'coleta', conf: 'sistema', sp: { M1: 25.3, M2: 12.65 } },
    { h: '07:36', tipo: 'alt', mw: 157, mot: 'ENE_FREQ', origem: 'coleta', conf: 'mesa' },
    { h: '15:50', tipo: 'lib', mw: 343.77, origem: 'coleta', conf: null }] },
  { dia: '2026-11-02', herdada: { mw: 200, mot: 'ENE_FREQ', motivo: 'Energético · controle de frequência' }, ordens: [
    { h: '09:00', tipo: 'alt', mw: 150, mot: 'ENE_FREQ', origem: 'mesa', conf: null }, { h: '12:00', tipo: 'lib', mw: 343.77, origem: 'mesa' }] },
  { dia: '2026-11-03', herdada: null, ordens: [] }] };

/* 1 e 2 · o evento e o resumo */
const ev = G.eventosDoRdo(R), do1 = ev.filter((e) => e.dia === '2026-11-01'), do2 = ev.filter((e) => e.dia === '2026-11-02');
ok(do1.length === 4 && do1[3].pot === P.PLENA && do1[3].restr === 0 && do1[3].motivo_cod === 'LIVRE', 'a liberação vale a potência plena, sem restrição, LIVRE');
ok(do1[0].pot === 171 && do1[0].restr === 1 && do1[0].motivo_cod === 'ENE_FREQ' && do1[0].ts === '2026-11-01 06:33' && do1[0].ms === P.msDe('2026-11-01', 393), 'a ordem vale o limite, com o código, a hora e o instante');
ok(do1[1].ufvs.M1 && do1[1].ufvs.M1.sp === 25.3 && do1[1].conf === 'sistema' && do1[1].origem === 'coleta', 'o setpoint por usina, a origem e a conferência vão no evento');
ok(ev.every((e) => e.cenario === '' && e.turno === '' && e.tecnico === '' && e.linha === undefined), 'cenário, turno, técnico e linha não se inventam');
ok(do2[0].min === 0 && do2[0].herdada === 1 && do2[0].pot === 200 && do2[0].restr === 1, 'a herdada do RDO anterior entra às 00:00, marcada');
const troca = (o) => ({ hoje: R.hoje, dias: [{ dia: '2026-11-01', ordens: [Object.assign({ h: '06:33', tipo: 'ordem', mw: 171 }, o)] }] });
ok(estoura(() => G.eventosDoRdo(troca({ h: null })), /ilegível/) && estoura(() => G.eventosDoRdo(troca({ mw: null })), /ilegível/), 'hora ou limite ilegível no RDO estoura, não vira número');
const d1 = P.resumoDias(ev).find((d) => d.dia === '2026-11-01');
ok(d1.eventos === 4 && d1.restritos === 3 && d1.pot_min === 157 && d1.horas_restricao === Math.round(((950 - 393) / 60) * 100) / 100 && d1.restricao_aberta === 0,
  'o resumo do dia: 4 eventos, 3 restritos, mínimo 157, horas do degrau de 06:33 a 15:50');

/* 3 · a junção */
const pl = (dia, h, pot, linha) => { const m = +h.slice(0, 2) * 60 + +h.slice(3); return { dia, min: m, ts: dia + ' ' + h, ms: P.msDe(dia, m), pot, restr: pot < 343 ? 1 : 0, motivo: '', motivo_cod: 'ENE_FREQ', linha }; };
const copia = [pl('2026-10-30', '08:00', 200, 10), pl('2026-10-30', '16:00', 343.77, 11), pl('2026-10-31', '09:00', 180, 12), pl('2026-10-31', '15:00', 343.77, 13),
  pl('2026-11-01', '06:34', 170, 14), pl('2026-11-01', '15:50', 343.77, 15), pl('2026-11-02', '09:02', 150.3, 16)];
const publicado = [pl('2026-09-15', '08:00', 210, 3),                        // só no histórico: a cópia não o traz mais
  pl('2026-10-30', '08:00', 200, 10), pl('2026-10-31', '12:58', 0.55, 12),    // 12:58: linha que a mesa corrigiu
  Object.assign(pl('2026-11-01', '06:20', 165), { origem: 'coleta' }),       // ordem do RDO publicada antes e corrigida depois
  Object.assign(pl('2026-11-03', '08:00', 190), { origem: 'mesa' })];        // o único lançamento do dia, apagado no RDO
const defeitos = [{ linha: 1, tipo: 'pot_texto' }, { linha: 11, tipo: 'hora_ilegivel' }, { linha: 13, tipo: 'fora_de_ordem' }, { linha: 14, tipo: 'carimbo_duplicado' }, { linha: 1048576, tipo: 'data_ilegivel' }];
const J = G.junta({ publicado, copias: [copia], defeitos, R });
const ts = J.eventos.map((e) => e.ts + ' ' + e.pot);
ok(igual(ts, ['2026-09-15 08:00 210', '2026-10-30 08:00 200', '2026-10-30 16:00 343.77', '2026-10-31 09:00 180', '2026-10-31 15:00 343.77',
  '2026-11-01 06:33 171', '2026-11-01 06:41 177', '2026-11-01 07:36 157', '2026-11-01 15:50 343.77', '2026-11-02 00:00 200', '2026-11-02 09:00 150', '2026-11-02 12:00 343.77']),
  'a sequência inteira: histórico, planilha até 31/10, RDO de 01/11 em diante, em ordem');
ok(J.eventos.filter((e) => e.dia < G.CORTE).every((e) => e.origem === undefined) && !ts.includes('2026-10-31 10:00 111'), 'outubro da exportação do Gestão não entra: a planilha responde por ele');
ok(J.eventos.filter((e) => e.dia >= G.CORTE).every((e) => e.origem && e.linha === undefined), 'do corte em diante nenhum evento vem da planilha');
ok(J.removidos.includes('2026-10-31 12:58') && J.removidos.includes('2026-11-01 06:20') && !ts.some((t) => t.startsWith('2026-11-01 06:20')), 'a linha corrigida na planilha e a ordem corrigida no RDO saem do ar');
ok(igual(J.diasSemOrdem, ['2026-11-03']), 'o dia do RDO que ficou sem ordem é listado para o aviso');
/* 4 · os defeitos */
ok(igual(J.defeitos.map((d) => d.linha), [1, 11, 13]), 'os defeitos da planilha do corte em diante saem (inclusive a célula solta no fim); os anteriores ficam');
/* 5 · idempotência */
const J2 = G.junta({ publicado: J.eventos, copias: [copia], defeitos, R });
ok(igual(J2.eventos, J.eventos) && J2.novos === 0 && !J2.removidos.length && !J2.diasSemOrdem.length, 'rodar de novo sobre o publicado não muda nada');
/* 6 · a fonte */
const as = (d, h) => Date.parse(d + 'T' + h + ':00-03:00');
ok(estoura(() => G.confereRdo({ hoje: '2026-11-03' }, as('2026-11-03', '12:00')), /lista de dias/), 'arquivo sem a lista de dias estoura');
ok(estoura(() => G.confereRdo(Object.assign({}, R, { hoje: undefined }), as('2026-11-03', '12:00')), /hoje/), 'arquivo sem o dia em que foi montado estoura');
ok(estoura(() => G.confereRdo(Object.assign({}, R, { dias: R.dias.slice(0, 1) }), as('2026-11-03', '12:00')), /sem ordem nenhuma/), 'arquivo só com outubro estoura: publicar apagaria o registro');
ok(estoura(() => G.confereRdo(R, as('2026-11-05', '00:10')), /parado/), 'montado anteontem: fonte parada');
ok(!estoura(() => G.confereRdo(R, as('2026-11-04', '00:05')), /./) && !estoura(() => G.confereRdo(R, as('2026-11-03', '22:30')), /./), 'montado ontem, logo depois da meia-noite, ou hoje à noite: passa');

console.log(falhas ? `REPROVADO · ${falhas} de ${n}` + (PLANTA ? ' (plantio ' + PLANTA + ', como devia)' : '') : `APROVADO · ${n} conferências ok` + (PLANTA ? ' — PLANTIO ' + PLANTA + ' PASSOU: o ensaio não pega' : ''));
process.exitCode = PLANTA ? (falhas ? 0 : 1) : (falhas ? 1 : 0);
