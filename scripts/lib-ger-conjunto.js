'use strict';
/*
 * lib-ger-conjunto.js — a geracao ZERADA no arquivo do CONJUNTO do operador (PROMOVER corte-geracao-zerada).
 *
 * O DEFEITO. Em 16/05/2026, das 09:00 as 11:00 (cinco patamares), e em 26/05/2026, as 07:30 e 08:00, o conjunto veio com `ger` 0,
 * limitacao registrada e a disponibilidade inteira (343 MW). O medidor de faturamento marcava de 232 a 257 MW no dia 16 e ~250 no
 * dia 26. O corte e max(0, gref - ger): com a geracao zerada, a referencia INTEIRA do patamar virava corte (804,9 MWh no dia 16 e
 * 611,8 no dia 26; pelo medidor, ~202 e ~375), e o PR sem o corte subia a 93 %. No dia 26 o arquivo POR USINA tambem veio
 * zerado: a soma das usinas nao corrige, so o medidor.
 *
 * A REGRA (decisao do humano, 22/12/2026: "Usar o medidor"). O patamar com limitacao registrada (`lim` > 0) e geracao ZERO no
 * conjunto passa a usar a potencia media do medidor na mesma meia hora (`meiasHoras` da lib-fontes-exec, ponto do Complexo, as seis
 * leituras de 5 min). Medido em 22/12/2026 nas demais meias horas de 06/03, 16/05 e 26/05: a diferenca mediana entre o conjunto e o ponto do
 * Complexo e 0,00 % (a soma das duas entradas de 230 kV fica 0,3 % abaixo): e a mesma grandeza que o operador publica.
 *   - so com o medidor ACIMA de zero: parque de fato parado continua zero;
 *   - so com a disponibilidade publicada COBRINDO o medidor (`disp` >= medidor): se ela tambem esta quebrada, o patamar e do
 *     defeito da `lib-ref-conjunto` e nao se decide aqui — fica como publicado, e a rodada avisa;
 *   - sem a meia hora inteira do medidor: fica como publicado, e a rodada avisa. Nada se inventa.
 * O executivo decide e publica a lista (`ger_conjunto_pelo_medidor`); quem apura o mesmo corte por outra via (PR, benchmark, gemeo,
 * KPIs do consolidado) aplica a lista SO onde o cru ainda traz o zero: se o operador republicar certo, a lista velha nao troca nada.
 */
const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; };
const r3 = (x) => Math.round(x * 1000) / 1000;
const ts16 = (ts) => String(ts).slice(0, 16).replace('T', ' ');

/** o cru traz o defeito: limitacao registrada e geracao publicada em zero (celula VAZIA e ausencia de publicacao, nao zero) */
const zerado = (r) => num(r.lim) > 0 && String(r.ger == null ? '' : r.ger).trim() !== '' && num(r.ger) === 0;

/** os patamares a conferir no medidor, de `desde` em diante e fora dos dias excluidos do corte */
function candidatos(consolidado, { desde, excluidos } = {}) {
  return (consolidado || []).filter((r) => { const d = ts16(r.ts).slice(0, 10); return (!desde || d >= desde) && !(excluidos && excluidos.has(d)) && zerado(r); });
}
/**
 * Decide cada candidato contra o medidor.
 * @param medidor  dia -> Map('AAAA-MM-DDTHH:MM' -> { Complexo: MW | null }) — o retorno de `meiasHoras`; dia ausente = sem arquivo
 * @returns {{ lista: Array, avisos: string[] }}
 */
function decide(cands, medidor) {
  const lista = [], avisos = [];
  for (const r of cands) {
    const ts = ts16(r.ts), m = medidor[ts.slice(0, 10)], o = m && m.get(ts.replace(' ', 'T')), mw = o ? o.Complexo : null;
    if (mw == null || !isFinite(mw)) { avisos.push(ts + ': geracao zero no conjunto e o medidor sem a meia hora inteira; fica como publicado'); continue; }
    if (!(mw > 0)) continue;   // parque parado de verdade
    if (num(r.disp) < mw) { avisos.push(ts + ': geracao zero no conjunto e disponibilidade ' + num(r.disp) + ' MW abaixo do medidor (' + r3(mw) + '); fica como publicado'); continue; }
    lista.push({ ts, ger_publicada: num(r.ger), gref: num(r.gref), disp: num(r.disp), lim: num(r.lim), medidor_mw: r3(mw) });
  }
  return { lista, avisos };
}
/** a lista publicada como mapa ts -> MW do medidor */
const mapa = (lista) => new Map((lista || []).filter((x) => x && x.ts != null && Number.isFinite(x.medidor_mw) && x.medidor_mw > 0).map((x) => [ts16(x.ts), x.medidor_mw]));
/** o MW do medidor para esta linha ({ ts, ger, lim }), se ela esta na lista e o cru ainda traz o zero; senao null */
function daLista(m, r) { const mw = m.get(ts16(r.ts)); return mw != null && zerado(r) ? mw : null; }
/** aplica a lista nas linhas do conjunto, no lugar. Devolve quantas trocou. */
function aplica(consolidado, lista) {
  const m = mapa(lista); let n = 0; if (!m.size) return 0;
  for (const r of consolidado || []) { const mw = daLista(m, r); if (mw != null) { r.ger = String(mw); n++; } }
  return n;
}
/** o corte publicado a mais por causa do zero, em MWh, por mes: a parte que a lista explica (para comparar safras) */
function excessoPorMes(lista) {
  const o = {};
  for (const x of lista || []) { const k = ts16(x.ts).slice(0, 7); o[k] = (o[k] || 0) + (Math.max(0, x.gref - x.ger_publicada) - Math.max(0, x.gref - x.medidor_mw)) * 0.5; }
  return o;
}
module.exports = { zerado, candidatos, decide, mapa, daLista, aplica, excessoPorMes };
