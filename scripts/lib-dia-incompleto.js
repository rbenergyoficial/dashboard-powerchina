'use strict';
/* lib-dia-incompleto.js — o dia PASSADO que o arquivo da medicao guardou pela metade (PROMOVER dia-incompleto-fora).
 *
 * O way2_daily marca `completo: false` no dia sem as 24 h de leitura. Sem a energia liquidada, a soma desse dia e um pedaco dele: nao
 * pode sair como dia fechado. Com a liquidada, o dia esta fechado por ela, tenha a medicao de 5 min quantos buracos tiver.
 * So a marca do arquivo vale: a linha montada do snapshot (o dia corrente, e o de ontem ate o arquivador rodar) segue como estava.
 */
const DESDE = '2025-09-01';   // a operacao comercial: antes dela o arquivo tem dias vazios que nenhuma conta le

const ehIncompleto = (x) => !!x && x.completo === false && !('parcial' in x) && x.liq_fonte !== 'EneatLiquida' && String(x.dia) >= DESDE;

/** { dias: os que entram nas contas, fora: [{ dia, leituras, lido_mwh }] } */
function separa(dias) {
  const L = dias || [];
  return { dias: L.filter((x) => !ehIncompleto(x)),
    fora: L.filter(ehIncompleto).map((x) => ({ dia: x.dia, leituras: x.slots, lido_mwh: x.ene_liq_mwh })) };
}

module.exports = { DESDE, ehIncompleto, separa };
