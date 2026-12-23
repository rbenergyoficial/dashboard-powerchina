'use strict';
/*
 * lib-ons-ref.js — a geracao de referencia no arquivo POR USINA do ONS (RESTRICAO_COFF_*_DETAIL), depois do dicionario de dados
 * 1.4 (18/12/2026), que o operador aplicou em 23/12/2026 a todos os meses publicados.
 *
 * O QUE MUDOU LA, lido no dicionario e medido no arquivo:
 *   1. a coluna `val_geracaoestimada` passou a se chamar `val_geracaoreferencia`;
 *   2. a referencia do CONJUNTO passou a somar so as usinas com irradiancia E disponibilidade validas
 *      (`flg_geracaoreferenciaconsiderada` = 1). Antes somava todas. A geracao verificada do conjunto continua somando TODAS.
 * Com 2, o conjunto com uma usina de fora compara referencia de oito com geracao de nove: a energia impedida sai menor sem a usina
 * ter deixado de perder. Medido em 23/12/2026: em Mauriti, jul/26 cai de 14,79 para 11,59 GWh so por Mauriti 2, cuja
 * disponibilidade chegou invalida (0 MW) ao operador; no Nordeste solar, o mesmo mes cai de 28,71 % para 21,78 %.
 *
 * A CONTA DA CASA continua a de antes: a referencia do conjunto e a soma das usinas dele (decisao do humano de 02/12/2026, `ref-2630`,
 * para o mesmo defeito em 26 a 30/11). `foraDaReferencia` acha os patamares com usina de fora, e `repoe` devolve a parcela, so onde a
 * linha do conjunto FECHA com a soma das consideradas: linha que nao fecha (os dois arquivos em safras diferentes, ou o operador que
 * ja somou todas, como em parte de set/26) fica como foi publicada.
 */
const COL_NOVA = 'val_geracaoreferencia', COL_ANTIGA = 'val_geracaoestimada', FLAG = 'flg_geracaoreferenciaconsiderada';
const FECHA_MW = 0.1;   // folga do fechamento do conjunto com a soma das consideradas (o NE solar inteiro fecha de jan a ago/26)

const num = (v) => { if (v == null || v === '') return 0; const x = Number(String(v).replace(',', '.')); return Number.isFinite(x) ? x : 0; };

/** o nome da coluna da referencia por usina neste arquivo; nenhum dos dois = o operador mudou de novo, e ESTOURA */
function colunaRef(nomes) {
  if (nomes.includes(COL_NOVA)) return COL_NOVA;
  if (nomes.includes(COL_ANTIGA)) return COL_ANTIGA;
  throw new Error('arquivo por usina do ONS sem a coluna da geracao de referencia (' + COL_NOVA + ' ou ' + COL_ANTIGA + ')');
}
/** o valor da referencia numa linha ja lida como objeto, com qualquer dos dois nomes; a coluna AUSENTE estoura, o vazio nao */
const refDaLinha = (l) => l[colunaRef(Object.keys(l))];

const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const colunasDe = (meta) => meta.schema.slice(1).map((s) => s.name);
async function colunasDoParquet(buf) {
  const { parquetMetadata } = await import('hyparquet');
  return colunasDe(parquetMetadata(ab(buf)));
}

// o parquet marca o instante como UTC e ele e hora de Brasilia (ver gen-irradiancia-ons.js): formatar em UTC reproduz o CSV
function instante(v) {
  if (typeof v === 'string') return v.replace('T', ' ').slice(0, 16);
  const d = new Date(v);
  if (isNaN(d)) throw new Error('din_instante ilegivel: ' + v);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/** as colunas do arquivo por usina (arranjos paralelos) -> Map 'id do conjunto|AAAA-MM-DD HH:MM' -> { todas, consideradas, fora }, SO os
 *  patamares com usina de fora (parcela > 0 e nao considerada). Usina fora de conjunto entra pelo id dela. */
function soOsDeFora(C, sub) {
  const S = new Map(), n = C.din_instante.length;
  let nSub = 0;
  for (const [k, v] of Object.entries(C)) if (!v || v.length !== n) throw new Error('coluna ' + k + ' do arquivo por usina com tamanho diferente');
  for (let i = 0; i < n; i++) {
    if (C.id_subsistema[i] !== sub) continue;
    nSub++;
    const id = C.id_ons_conjuntousina[i] || C.id_ons[i], v = num(C.ref[i]);
    let T = S.get(id);
    if (!T) S.set(id, T = new Map());
    const t = +new Date(C.din_instante[i]);
    let s = T.get(t);
    if (!s) T.set(t, s = { todas: 0, consideradas: 0, fora: 0, em: C.din_instante[i] });
    s.todas += v;
    if (Number(C.flag[i]) === 1) s.consideradas += v; else if (v > 0) s.fora++;
  }
  if (!nSub) throw new Error('arquivo por usina do ONS sem linha do subsistema ' + sub);
  const F = new Map();
  for (const [id, T] of S) for (const s of T.values()) if (s.fora) F.set(id + '|' + instante(s.em), { todas: s.todas, consideradas: s.consideradas, fora: s.fora });
  return F;
}

/** le o parquet por usina (Buffer) por COLUNA (por linha custa oito vezes mais) e devolve os patamares com usina de fora */
async function foraDaReferencia(buf, sub) {
  const { parquetMetadata, parquetRead } = await import('hyparquet');
  const file = ab(buf), metadata = parquetMetadata(file), nomes = colunasDe(metadata);
  const de = { id_subsistema: 'id_subsistema', id_ons: 'id_ons', id_ons_conjuntousina: 'id_ons_conjuntousina', din_instante: 'din_instante', ref: colunaRef(nomes), flag: FLAG };
  for (const c of Object.values(de)) if (!nomes.includes(c)) throw new Error('arquivo por usina do ONS sem a coluna ' + c);
  const C = {}, total = Number(metadata.num_rows);
  for (const [k, c] of Object.entries(de)) {
    const v = C[k] = new Array(total);
    let lidas = 0;
    await parquetRead({ file, metadata, columns: [c], onChunk: (x) => { for (let i = 0; i < x.columnData.length; i++) v[x.rowStart + i] = x.columnData[i]; lidas += x.columnData.length; } });
    if (lidas !== total) throw new Error('coluna ' + c + ' do arquivo por usina veio com ' + lidas + ' de ' + total + ' linhas');
  }
  return soOsDeFora(C, sub);
}

/** a referencia do conjunto com a parcela de fora devolvida; null = nada a devolver nesta linha */
function repoe(FORA, id, ts, gref) {
  const s = FORA.get(id + '|' + String(ts).slice(0, 16));
  if (!s || Math.abs(num(gref) - s.consideradas) > FECHA_MW) return null;
  return s.todas;
}

module.exports = { COL_NOVA, COL_ANTIGA, FLAG, FECHA_MW, colunaRef, refDaLinha, colunasDoParquet, instante, soOsDeFora, foraDaReferencia, repoe };
