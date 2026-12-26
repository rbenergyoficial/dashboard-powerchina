'use strict';
/*
 * lib-ref-conjunto.js — a guarda de fechamento do `ref_dia_ufv`: a referencia do Complexo, somada das nove usinas, contra
 * o `gref` do arquivo do CONJUNTO, dia a dia (PROMOVER executivo-vermelho, 10/10/2026). Saiu do `gen-executivo.js` para
 * o ensaio de regra (`ensaio-ref-conjunto.js`) julgar a MESMA conta que o gerador roda, e nao uma copia dela.
 *
 * A referencia do conjunto e o SOMATORIO das parcelas das usinas (RO-AO.BR.13 5.2.2.5, medido em 17.376 patamares do
 * SAGER). Se o dia nao fecha, uma usina sumiu ou foi lida errada do nosso lado, e o campo nao sai.
 *
 * O PATAMAR COM NENHUMA OU UMA PARCELA NO CONJUNTO e o unico que se confere pela soma das usinas:
 *   - 03/10/2026 (`ref-buraco-conjunto`): 01/10 09:00 veio no conjunto com `gref` 0 e `disp` 0 e 245,6 MW gerados;
 *   - 10/10/2026: o operador revisou os dois arquivos, e o mesmo patamar voltou com `gref` 47,246 e `disp` 49,105 com os
 *     mesmos 245,6 MW gerados; as nove usinas, 317,78 MW (vizinhos 285,7 e 321,1). 47,246 e a parcela do M6 (47,25).
 * As tres condicoes, e o que cada uma segura:
 *   - o patamar NAO fecha com a soma (|gref − Σ| > FOLGA_MW): o que fecha nao se mexe nem entra no log. O das 18 h, de
 *     geracao residual com nada publicado (gref 0, Σ 0), fecha e nao e defeito de ninguem;
 *   - o conjunto declara disponivel MENOS do que gerou (`disp < ger`): um conjunto com 49 MW disponiveis nao gera 245.
 *     Com `disp` coerente, a diferenca e nossa ou de vintage, e segue derrubando;
 *   - o `gref` dele e ZERO ou a parcela de UMA usina (± FOLGA_MW): duas parcelas ou mais, ou uma diferenca de outra forma
 *     (a de 06–07/10, o conjunto de uma revisao anterior contra as usinas da nova), seguem derrubando.
 * E SO NO DIA QUE NAO FECHA como foi publicado: dia que fecha com o conjunto cru (folga FOLGA_DIA) nao troca nem conta
 * patamar nenhum — o resíduo de fim de tarde que as usinas trazem e o conjunto nao publica (gref 0, disp 0) fecha no dia e
 * nao pode parar o executivo (revisor-ensaio, 10/10/2026: com o teto contando esses, um dia correto derrubava tudo).
 * E o TETO, no dia que nao fecha: no maximo MAX_POR_DIA patamar(es). Ele NAO e medida, e o limite de risco: varridos mar/26
 * a 09/10 (10.704 patamares do conjunto, 223 dias), so 01/10 09:00 nao fecha com as nove usinas, nunca dois no mesmo dia.
 * 17/10/2026 (ref-teto-2, decisao do humano): o arquivo de 15/10 trouxe DOIS patamares zerados (09:00 e 13:00, gref 0 e disp 0 com
 * ~340 MW gerados; soma das usinas 320,19 e 322,66), sem restricao. O teto passou a 2; tres no mesmo dia seguem derrubando.
 * Acima do teto e um arquivo do conjunto quebrado em atacado: o corte do Complexo usa o `gref` dele, e aceitar calado
 * publicaria corte perto de zero. Ele derruba, e o humano olha.
 *
 * E O CORTE (PROMOVER ref-parcela-corte, 11/10/2026, decisao do humano): o patamar absorvido entra no corte do conjunto
 * pela soma das usinas, e a `disp` dele sai da media como nao publicada (`corrigeConjunto`). O gerador roda a guarda e a
 * correcao logo depois de ler o conjunto, ANTES de apurar o corte; mais adiante a guarda roda de novo e o patamar ja fecha.
 */
const H = 0.5;                 // patamar do ONS: 30 min
const FOLGA_MW = 0.03;         // por patamar: o maximo medido entre o conjunto e a soma das usinas
const FOLGA_DIA = 0.75;        // no dia: FOLGA_MW x 48 x 0,5 h = 0,72 MWh, arredondada
const MAX_POR_DIA = 2;         // limite de risco, no dia que nao fecha (PROMOVER ref-teto-2, 17/10/2026, decisao do humano: 15/10 trouxe dois)
/* 🔴 O DIA LIBERADO PELO NOME (PROMOVER ref-dia-2611, decisao do humano em 02/12/2026: "sim"). O arquivo do conjunto de 26/11/2026
 *    trouxe, das 13:30 as 16:30, o `gref` de UMA ou de poucas usinas com ~300 MW gerados e a `disp` abaixo do gerado: 13:30 zerado;
 *    14:00, 14:30 e 15:00 = a parcela do M1 (46,62 · 45,22 · 44,09); 15:30 = M1+M7 (40,33+6,53); 16:00 e 16:30 = M1+M2+M7
 *    (31,50+15,83+6,67 · 16,91+8,21+3,28). No dia, conjunto 2.322,5 MWh x soma das nove usinas 3.068,8 MWh (= a referencia do dia).
 *    Sete patamares, acima do teto: o executivo parou de 01/12 00h em diante. Os SETE entram pela soma das usinas, como o patamar de
 *    uma parcela, e NAO contam no teto. A declaracao vale so para o instante E o `gref` publicado (± FOLGA_MW): se o operador
 *    republicar, os numeros mudam, a declaracao deixa de cobrir o patamar e a regra geral (com o teto) volta a julgar o dia.
 * 🔴 26/11 17:00 A 30/11 08:00, PELA SOMA (PROMOVER ref-2630, decisao do humano em 02/12/2026: "declare pela soma das usinas, e quando o ons
 *    publicar faca a auditoria e correcao se necessario"). O mesmo defeito seguiu por 94 patamares: o conjunto trouxe `gref` e `disp` de
 *    poucas usinas (disp 137,5 MW o dia inteiro em 27 e 28/11) com a geracao das nove (a `ger` do conjunto fecha com a soma das usinas).
 *    No dia: 27/11 1.003 x 2.661 MWh; 28/11 916 x 2.302; 29/11 1.468 x 2.832; 30/11 2.775 x 3.051. Aqui o `disp` ora fica abaixo da
 *    geracao, ora acima: o patamar declarado troca SEM a condicao `disp < ger` (na guarda e na lista publicada). A mesma trava do gref
 *    publicado: republicado certo, o patamar fecha e nada troca; republicado de outro jeito, a regra geral derruba e o humano olha. */
const PELA_SOMA_DECLARADO = {
  '2026-11-26': { patamares: { '13:30': 0, '14:00': 46.623, '14:30': 45.217, '15:00': 44.087, '15:30': 46.864, '16:00': 54.006, '16:30': 28.404,
      '17:00': 6.744, '17:30': 0.261 },
    decisao: 'humano, 02/12/2026 (ref-dia-2611; 17:00 e 17:30 em ref-2630)',
    evidencia: 'conjunto 2322,5 x soma das usinas 3068,8 MWh; gref = M1 (14:00-15:00), M1+M7 (15:30), M1+M2+M7 (16:00-16:30), 13:30 zerado' },
  '2026-11-27': { patamares: { '05:00': 0.444, '05:30': 10.209, '06:00': 14.503, '06:30': 26.921, '07:00': 66.04, '07:30': 114.715, '08:00': 103.953,
      '08:30': 95.974, '09:00': 0, '09:30': 124.285, '10:00': 104.537, '10:30': 120.241, '11:00': 123.791, '11:30': 132.307, '12:00': 127.476,
      '12:30': 115.257, '13:00': 124.166, '13:30': 120.838, '14:00': 122.116, '14:30': 115.671, '15:00': 98.759, '15:30': 75.446, '16:00': 49.192,
      '16:30': 16.002, '17:00': 3.398, '17:30': 0.259 },
    decisao: 'humano, 02/12/2026 (ref-2630)', evidencia: 'conjunto 1003 x soma das usinas 2661 MWh; disp do conjunto 137,5 MW o dia inteiro' },
  '2026-11-28': { patamares: { '05:00': 0.206, '05:30': 3.247, '06:00': 10.872, '06:30': 30.933, '07:00': 68.582, '07:30': 65.583, '08:00': 54.89,
      '08:30': 83.379, '09:00': 118.855, '09:30': 101.052, '10:00': 101.658, '10:30': 102.315, '11:00': 120.174, '11:30': 116.236, '12:00': 117.115,
      '12:30': 113.6, '13:00': 114.483, '13:30': 117.447, '14:00': 96.085, '14:30': 53.382, '15:00': 104.198, '15:30': 67.341, '16:00': 35.843,
      '16:30': 28.846, '17:00': 5.618, '17:30': 0.359 },
    decisao: 'humano, 02/12/2026 (ref-2630)', evidencia: 'conjunto 916 x soma das usinas 2302 MWh; disp do conjunto 137,5 MW o dia inteiro' },
  '2026-11-29': { patamares: { '05:00': 1.28, '05:30': 19.974, '06:00': 51.108, '06:30': 57.324, '07:00': 108.93, '07:30': 120.375, '08:00': 120.172,
      '08:30': 129.047, '09:00': 129.742, '09:30': 169.485, '10:00': 167.714, '10:30': 150.903, '11:00': 171.184, '11:30': 162.871, '12:00': 157.005,
      '12:30': 172.267, '13:00': 176.163, '13:30': 168.019, '14:00': 152.816, '14:30': 143.006, '15:00': 128.443, '15:30': 129.428, '16:00': 92.399,
      '16:30': 46.148, '17:00': 9.112, '17:30': 0.6 },
    decisao: 'humano, 02/12/2026 (ref-2630)', evidencia: 'conjunto 1468 x soma das usinas 2832 MWh; disp do conjunto 137,5-186,3 MW' },
  '2026-11-30': { patamares: { '05:00': 1.277, '05:30': 20.113, '06:00': 76.01, '06:30': 130.878, '07:00': 159.123, '07:30': 163.954, '08:00': 169.924 },
    decisao: 'humano, 02/12/2026 (ref-2630)', evidencia: 'conjunto x soma das usinas ate 08:00; de 08:30 em diante o conjunto fecha com as usinas' },
  // 24/12/2026 (ref-dia-2412): a referencia E a disponibilidade do conjunto sairam sem uma usina de 49 MW (08:00, 08:30, 09:30, 12:30: disp 294 MW
  // em vez de 343) ou sem duas (06:00 e 06:30: 245 MW, M3 e M8), com a geracao das nove. Mesma trava do gref publicado.
  '2026-12-24': { patamares: { '06:00': 43.192, '06:30': 119.064, '08:00': 251.008, '08:30': 245.089, '09:30': 220.171, '12:30': 265.944 },
    decisao: 'humano, 26/12/2026 (ref-dia-2412)', evidencia: 'conjunto 2797,81 x soma das usinas 2914,78 MWh; disp 245 ou 294 MW nos seis patamares, 343 nos vizinhos' },
};
/** o patamar (dia, 'AAAA-MM-DD HH:MM', gref publicado) e um dos declarados, com o MESMO gref */
const pelaSomaDeclarado = (dd, ts, g) => { const D = PELA_SOMA_DECLARADO[dd]; const p = D && D.patamares[String(ts).slice(11, 16)];
  return p != null && Math.abs(num(g) - p) <= FOLGA_MW; };
/** o teto do dia: o geral, mais os patamares declarados daquele dia (para quem confere a lista publicada) */
const tetoDoDia = (d) => MAX_POR_DIA + (PELA_SOMA_DECLARADO[d] ? Object.keys(PELA_SOMA_DECLARADO[d].patamares).length : 0);

const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; };
const r2 = (x) => Math.round(x * 100) / 100;
const slot = (ts) => { const s = String(ts); return Number(s.slice(11, 13)) * 2 + (Number(s.slice(14, 16)) >= 30 ? 1 : 0); };

/**
 * O `gref` do conjunto por dia, em MWh, com o patamar de nenhuma ou uma parcela trocado pela soma das usinas.
 * @param consolidado  linhas do arquivo do conjunto: { ts, ger, disp, gref }
 * @param refHora      dia -> usina -> { ge: [48] } · MW por patamar, como o publicado no `ref_hora`
 * @param opts         { desde: 'AAAA-MM-DD', usinas: ['M1', …], refDia: { dia: ref_mwh do Complexo } }
 * @returns {{ grefDia: Object<string, number>, absorvidos: Array, excesso: Object<string, number> }}
 *   `excesso`: dia -> quantos patamares pediriam a troca, nos dias acima do teto (neles nada e trocado).
 */
function grefConjuntoPorDia(consolidado, refHora, { desde, usinas, refDia }) {
  const cand = [], cru = {};
  for (const r of consolidado || []) {
    const dd = String(r.ts).slice(0, 10); if (desde && dd < desde) continue;
    const g = num(r.gref);
    cru[dd] = (cru[dd] || 0) + g * H;
    let troca = null, decl = false;
    if (refHora[dd]) {
      const k = slot(r.ts);
      const parc = usinas.map((u) => num(((refHora[dd][u] || {}).ge || [])[k]));
      const soma = parc.reduce((a, x) => a + x, 0);
      if (num(r.disp) < num(r.ger) && Math.abs(g - soma) > FOLGA_MW && (g === 0 || parc.some((x) => Math.abs(g - x) <= FOLGA_MW))) troca = soma;
      // ref-dia-2611: o patamar declarado pelo nome troca tambem com parcelas de varias usinas, e nao conta no teto
      decl = pelaSomaDeclarado(dd, r.ts, g) && Math.abs(g - soma) > FOLGA_MW;   // ref-2630: sem a condicao `disp < ger`
      if (decl) troca = soma;
    }
    cand.push({ dd, ts: String(r.ts).slice(0, 16), g, troca, decl });
  }
  // so o dia que NAO fecha como publicado troca ou conta patamar; dia sem Complexo nao e julgado e nao precisa de troca
  const naoFechaCru = (d) => refDia && refDia[d] != null && Math.abs(refDia[d] - cru[d]) > FOLGA_DIA;
  cand.forEach((c) => { if (c.troca != null && !naoFechaCru(c.dd)) c.troca = null; });
  const nDia = {};
  // o patamar declarado pelo nome nao conta no teto (ref-dia-2611); os outros do mesmo dia seguem contando
  cand.forEach((c) => { if (c.troca != null && !c.decl) nDia[c.dd] = (nDia[c.dd] || 0) + 1; });
  const excesso = {};
  Object.keys(nDia).forEach((d) => { if (nDia[d] > MAX_POR_DIA) excesso[d] = nDia[d]; });
  const grefDia = {}, absorvidos = [];
  for (const c of cand) {
    let g = c.g;
    if (c.troca != null && !(c.dd in excesso)) { absorvidos.push({ dia: c.dd, ts: c.ts, gref: r2(c.g), soma: r2(c.troca) }); g = c.troca; }
    grefDia[c.dd] = (grefDia[c.dd] || 0) + g * H;
  }
  return { grefDia, absorvidos, excesso };
}

/**
 * A referencia das usinas a partir do detalhe do ONS (`ons_irradiancia_AAAA_MM`), na MESMA forma que o gerador monta mais
 * adiante: `refHora` dia -> usina -> { ge: [48] } com o MW do patamar a 2 casas, e `refDia` dia -> MWh do Complexo, so nos
 * dias com as nove usinas (tudo-ou-nada, como o `ref_dia_ufv`). Cru: sem a soma M3+M7 de antes do reparo, sem reconstrucao.
 * Existe para a correcao do corte rodar ANTES da secao 1 do gerador (PROMOVER ref-parcela-corte, 11/10/2026).
 */
function refPorUsina(cruPorMes, { desde, usinas }) {
  const refHora = {}, soma = {};
  for (const C of Object.values(cruPorMes || {})) for (const r of C || []) {
    const dd = String(r.ts).slice(0, 10); if (desde && dd < desde) continue;
    const u = String(r.u).replace('CEFMT', 'M'); if (!usinas.includes(u)) continue;
    const k = slot(r.ts); if (!(k >= 0 && k < 48)) continue;
    const hd = refHora[dd] || (refHora[dd] = {});
    const hu = hd[u] || (hd[u] = { ge: new Array(48).fill(null) });
    hu.ge[k] = r2(num(r.ge));
    const sd = soma[dd] || (soma[dd] = {});
    sd[u] = (sd[u] || 0) + num(r.ge) * H;
  }
  const refDia = {};
  Object.entries(soma).forEach(([d, s]) => { if (usinas.every((u) => s[u] != null)) refDia[d] = r2(usinas.reduce((a, u) => a + s[u], 0)); });
  return { refHora, refDia };
}

/**
 * Aplica no arquivo do CONJUNTO, no lugar, a troca que a guarda aceitou (PROMOVER ref-parcela-corte, 11/10/2026): no patamar
 * absorvido o `gref` passa a ser a soma das usinas, e a `disp` vira 0 — AUSENCIA de publicacao, a mesma leitura que o
 * gerador ja da ao 0 —, porque o detalhe por usina nao traz disponibilidade para somar, e o 49 MW do conjunto e de uma usina
 * so. A linha leva `_ref_pela_soma: 1`, que o gerador conta no dia. Devolve quantas linhas trocou.
 * Por que no corte e nao so na guarda: o corte do conjunto e max(0, gref − ger) nos patamares limitados, e com a parcela do
 * M6 no lugar da soma o de 01/10 09:00 dava ZERO; pela soma, 36,09 MWh (decisao do humano em 11/10/2026).
 */
function corrigeConjunto(consolidado, absorvidos) {
  const porTs = new Map((absorvidos || []).map((a) => [a.ts, a]));
  let n = 0;
  for (const r of consolidado || []) {
    const a = porTs.get(String(r.ts).slice(0, 16)); if (!a) continue;
    r.gref = String(a.soma); r.disp = '0'; r._ref_pela_soma = 1; n++;
  }
  return n;
}

/**
 * A LISTA PUBLICADA pelo executivo (`ref_conjunto_pela_soma`: [{ ts, gref_publicado, soma_usinas }]) para quem le o conjunto
 * por OUTRA via e tem de apurar o mesmo corte: o `gen-pr` (impedida do PR corrigido) e o `gen-benchmark-ons` (o nosso corte
 * no comparativo regional, de onde o `corte_gemeo` tira o apurado do painel). Uma decisao so, a do executivo; quem a aplica
 * troca SO onde o cru ainda traz o defeito (`disp < ger` e o `gref` longe da soma), entao a lista velha de um patamar que o
 * operador ja republicou certo nao troca nada.
 */
function mapaDaLista(lista) {
  return new Map((lista || []).filter((x) => x && x.ts != null && Number.isFinite(Number(x.soma_usinas)))
    .map((x) => [String(x.ts).slice(0, 16), Number(x.soma_usinas)]));
}
/** a soma das usinas para esta linha do conjunto ({ ts, gref, ger, disp }), se ela esta na lista e o cru ainda traz o defeito */
function somaDaLista(mapa, r) {
  const s = mapa.get(String(r.ts).slice(0, 16));
  if (s == null) return null;
  if (Math.abs(num(r.gref) - s) <= FOLGA_MW) return null;
  if (!(num(r.disp) < num(r.ger)) && !pelaSomaDeclarado(String(r.ts).slice(0, 10), r.ts, r.gref)) return null;   // ref-2630
  return s;
}
/** aplica a lista publicada nas linhas do conjunto, no lugar, pela mesma troca do executivo. Devolve quantas trocou. */
function aplicaLista(consolidado, lista) {
  const m = mapaDaLista(lista), abs = [];
  for (const r of consolidado || []) { const s = somaDaLista(m, r); if (s != null) abs.push({ ts: String(r.ts).slice(0, 16), soma: s }); }
  return corrigeConjunto(consolidado, abs);
}

/*
 * O DIA QUE NAO FECHA E RETIDO, E NAO PARA O EXECUTIVO (PROMOVER ref-retem-dia, 11/10/2026, decisao do humano). De 06/10 23:00Z
 * a 07/10 18:13Z o operador republicou 01–05/10 inteiros e os dois arquivos chegaram em horas diferentes: o por usina (5
 * vezes por dia) ja trazia a revisao nova, o do conjunto (consolidado 1 vez por dia) a velha; a guarda viu certo e derrubou o
 * executivo inteiro por ~19 h — manchete, dias fechados e o resto congelados por causa de um campo de referencia.
 * Agora o dia que nao fecha sai do `ref_dia_ufv` (todas as linhas: as nove usinas e os agregados) e do `ref_hora`, e vai para
 * `ref_dias_retidos` com a hora em que comecou a ser retido (`desde`, carregada da publicacao anterior). O resto do executivo
 * grava. O teto (atacado) segue parando: ali o corte do conjunto estaria errado.
 * E a retencao NAO se cala: dia retido ha mais de LIMITE_RETIDO_H e o ensaio de produto reprova. 27 h = o pior caso da
 * cadencia das duas fontes (o mensal do conjunto e escrito as 16:00Z, o consolidado roda as 18:17Z, o executivo de hora em
 * hora: uma revisao que chega logo depois das 16:00Z so entra no consolidado do dia seguinte, ~26,3 h depois); a fase A
 * medida durou 19 h.
 * A MARGEM sobre o pior caso e de minutos: um dia retido na rodada das 16:13Z so fecha na das 19:13Z do dia seguinte, e so
 * se o consolidado das 18:17Z rodou antes. Se o consolidado atrasa ou falha, a retencao vence e o ensaio fica vermelho — e
 * esse e o sinal certo: o descompasso entre os dois arquivos do operador deixou de ser so de cadencia.
 * E a retencao nao esconde defeito NOSSO: o ensaio de produto confere cada dia retido contra os dois arquivos crus do
 * operador (a soma das nove usinas do arquivo por usina tem de ser a referencia que o executivo calculou, o gref tem de ser o
 * do arquivo do conjunto, e os dois tem de discordar entre si); fora disso o defeito e nosso e reprova na hora.
 */
const LIMITE_RETIDO_H = 27;
/** tira do `ref_dia_ufv` os dias que nao fecham; devolve as linhas que ficam e a lista de retidos com o `desde` carregado */
function retemDias(refDiaUfv, ruins, desdeAntes, agoraIso) {
  const fora = new Set((ruins || []).map((x) => x.dia));
  const retidos = (ruins || []).map((x) => ({ dia: x.dia, ref_mwh: x.ref_mwh, gref_mwh: x.gref_mwh, desde: (desdeAntes || {})[x.dia] || agoraIso }));
  return { linhas: (refDiaUfv || []).filter((x) => !fora.has(x.dia)), retidos, fora };
}
/* 🔴 O DESCOMPASSO PERMANENTE, DECLARADO (decisao do humano, 26/10/2026, PROMOVER janela-restricao). O dia 15/10/2026 ficou retido desde
 *    21/10 19:13Z: o arquivo por usina soma a referencia em 2.805,01 MWh e o do conjunto em 2.555,17 MWh. Baixados de novo do operador
 *    em 26/10 (gravados 15:07:05Z e 15:07:15Z), os dois seguem iguais: NAO houve republicacao. As duas referencias ficam abaixo da
 *    verificada do dia (2.917,32 MWh, que fecha entre os dois arquivos), o defeito da funcao de produtividade (NT-MRT-2026-0088). O dia
 *    nao teve limitacao: a retencao nao mexe no corte, so tira 15/10 do `ref_dia_ufv` e do `ref_hora`. O dia segue RETIDO (fora das
 *    duas series) e a segunda rota do ensaio segue julgando que os dois arquivos discordam; so o vencimento deixa de reprovar.
 *    A declaracao vale SO para os numeros declarados: se o operador republicar, os numeros mudam, a declaracao deixa de cobrir o dia e
 *    o vencimento volta a valer (se os dois passarem a fechar, o dia sai da retencao sozinho).
 *    16/11/2026, o MESMO quadro (decisao do humano, 24/11/2026, PROMOVER retido-1611): retido desde 17/11 19:13Z; por usina 1.968,70 x
 *    conjunto 1.722,17 MWh (o conjunto ja com 09:30 e 10:30, publicados zerados, trocados pela soma das usinas); as duas abaixo da
 *    verificada do dia (2.101,19 MWh); dia sem limitacao; o arquivo do conjunto relido em 24/11 (gravado 03:57Z) sem republicacao.
 *    30/11/2026 (decisao do humano, 17/12/2026, "Declarar descompasso"; lote retido-3011): retido desde 04/12 04:13Z; por usina
 *    3.052,64 x conjunto 3.050,57 MWh. O conjunto ja com 05:00-08:00 pela soma das usinas (ref-2630); o que sobra e UM patamar, 10:30:
 *    gref do conjunto 314,953 MW x soma das nove usinas 319,070 MW (-4,117 MW = -2,06 MWh, a diferenca inteira do dia); 10:00 e 11:00
 *    fecham. Nao e parcela de uma usina (a regra geral nao troca) e nao e o defeito da lista pela soma. Arquivos relidos em 17/12
 *    (conjunto gravado 00:04Z, por usina 16/12 22:42Z): o operador republicou 26/11 certo e ainda nao 27-30/11.
 *    17/12/2026 (decisao do humano, 21/12/2026; lote retido-1712): retido desde 18/12 19:14Z; por usina 2.500,93 x conjunto 2.468,79 MWh.
 *    Dois patamares, e em cada um o conjunto saiu sem UMA usina: 11:30, gref 243,654 x soma 284,31 MW (falta a M8, 40,66); 14:30, 123,53 x
 *    147,11 MW (falta a M5, 23,57). Os outros 46 fecham. Nos dois a geracao passa da soma, entao o corte do dia nao muda. A regra geral nao
 *    troca (sao oito parcelas, nao uma). Arquivos do operador regravados em 21/12 15:07Z e 15:08Z sem mudanca. */
const DESCOMPASSO_DECLARADO = {
  '2026-10-15': { ref_mwh: 2805, gref_mwh: 2555.17, decisao: 'humano, 26/10/2026 (janela-restricao)',
    evidencia: 'por usina 2805,01 x conjunto 2555,17 MWh; verificada 2917,32; arquivos do operador regravados 26/10 15:07Z sem mudanca' },
  '2026-11-16': { ref_mwh: 1968.7, gref_mwh: 1722.17, decisao: 'humano, 24/11/2026 (retido-1611)',
    evidencia: 'por usina 1968,70 x conjunto 1722,17 MWh (1487,31 cru + 09:30 e 10:30 pela soma); verificada 2101,19; conjunto relido 24/11 03:57Z sem mudanca' },
  '2026-11-30': { ref_mwh: 3052.64, gref_mwh: 3050.57, decisao: 'humano, 17/12/2026 (retido-3011)',
    evidencia: 'por usina 3052,64 x conjunto 3050,57 MWh; so 10:30 nao fecha (gref 314,953 x soma 319,070 MW); conjunto relido 17/12 00:04Z sem republicar 30/11' },
  '2026-12-17': { ref_mwh: 2500.93, gref_mwh: 2468.79, decisao: 'humano, 21/12/2026 (retido-1712)',
    evidencia: 'por usina 2500,93 x conjunto 2468,79 MWh; 11:30 sem a M8 e 14:30 sem a M5 (243,654 x 284,31 e 123,53 x 147,11 MW); arquivos do operador regravados 21/12 15:07Z sem mudanca' },
};
const declarado = (x) => { const d = x && DESCOMPASSO_DECLARADO[x.dia];
  return !!d && Math.abs(Number(x.ref_mwh) - d.ref_mwh) <= FOLGA_DIA && Math.abs(Number(x.gref_mwh) - d.gref_mwh) <= FOLGA_DIA; };
/** os retidos ha mais de LIMITE_RETIDO_H horas no instante `agoraMs` (o descompasso declarado, com os mesmos numeros, nao vence) */
function retidosVencidos(retidos, agoraMs) {
  return (retidos || []).filter((x) => !declarado(x) && (!(Date.parse(x.desde) > 0) || (agoraMs - Date.parse(x.desde)) / 3600e3 > LIMITE_RETIDO_H));
}

/** Os dias do Complexo (`[{ dia, ref_mwh }]`) que nao fecham com o `grefDia` do conjunto. Dia sem conjunto nao se julga. */
function diasQueNaoFecham(refComplexo, grefDia) {
  return (refComplexo || []).filter((x) => grefDia[x.dia] != null && Math.abs(x.ref_mwh - grefDia[x.dia]) > FOLGA_DIA)
    .map((x) => ({ dia: x.dia, ref_mwh: x.ref_mwh, gref_mwh: r2(grefDia[x.dia]) }));
}

module.exports = { grefConjuntoPorDia, diasQueNaoFecham, refPorUsina, corrigeConjunto, mapaDaLista, somaDaLista, aplicaLista,
  retemDias, retidosVencidos, declarado, DESCOMPASSO_DECLARADO, LIMITE_RETIDO_H, FOLGA_MW, FOLGA_DIA, MAX_POR_DIA, H,
  PELA_SOMA_DECLARADO, pelaSomaDeclarado, tetoDoDia };
