/*
 * gen-benchmark-ons.js — dados/benchmark_ne.json : o corte do Mauriti contra o SUBSISTEMA NORDESTE
 * inteiro, solar e eolico, mes a mes, pelo MESMO criterio nos tres.
 *
 * POR QUE EXISTE: o painel executivo comparava o Mauriti com a regiao usando TRES NUMEROS COLADOS no
 * gen-executivo.js (MAURITI 21,20 · NORDESTE 26,80 · ABAIARA 21,32), apurados uma vez fora do pipeline
 * numa janela mar-jul/26 e congelados desde entao. Numero colado apodrece: a janela passou, o mes
 * virou, e o painel seguiu anunciando o mesmo valor. Aqui eles passam a ser calculados.
 *
 * FONTE (dados abertos do ONS, CSV mensal, `;` como separador, semi-hora):
 *   solar   restricao_coff_fotovoltaica_tm/RESTRICAO_COFF_FOTOVOLTAICA_<AAAA_MM>.csv    ~13 MB/mes
 *   eolico  restricao_coff_eolica_tm/RESTRICAO_COFF_EOLICA_<AAAA_MM>.csv                ~35 MB/mes
 * Os dois tem as MESMAS colunas, o que e o que torna a comparacao legitima:
 *   id_subsistema;nom_subsistema;id_estado;nom_estado;nom_usina;id_ons;ceg;din_instante;
 *   val_geracao;val_geracaolimitada;val_disponibilidade;val_geracaoreferencia;
 *   val_geracaoreferenciafinal;cod_razaorestricao;cod_origemrestricao;dsc_restricao
 * Nivel CONJUNTO (nao usina): em jul/26 o NE tem 55 conjuntos solares e 138 eolicos.
 * O Mauriti e o conjunto CJU_CEMTD ("CONJ. MAURITI") — sai do MESMO arquivo que a regiao, de proposito:
 * comparar o nosso numero de uma fonte com o da regiao de outra seria comparar criterio, nao desempenho.
 *
 * CRITERIO — o mesmo da casa, e as DUAS convencoes, porque elas divergem e a diferenca importa:
 *   frustrada = Σ max(0, (gref − ger) × H)  nos intervalos com limitacao registrada
 *   `preenchido`  val_geracaolimitada NAO vazio, INCLUSIVE zero  <- a convencao da apuracao auditada
 *   `maior_zero`  val_geracaolimitada > 0                        <- a que o gen-executivo.js usa hoje
 * Limitacao a ZERO e limitacao real (o ONS mandou parar), e e justamente ela que as duas tratam
 * diferente. Publicar as duas deixa a escolha explicita em vez de escondida numa comparacao.
 *
 * JANELA: jan/2026 em diante — decisao do usuario, todas as analises do painel executivo tem jan/26
 * como referencia.
 *
 * MEMORIA: le em STREAMING, linha a linha. Sao ~390 MB por rodada somando os dois arquivos de oito
 * meses; nada disso fica em memoria nem e versionado — so o resumo mensal, que da alguns KB.
 *
 * Env: a credencial de gravar no container dados, pela lib-conteiner (DADOS_STORAGE, ou o OIDC do job) · LOCAL_OUT p/ teste · MESES p/ limitar a janela.
 */
const rot = require('./lib-rotulos.js');
// o patamar do NOSSO conjunto que o executivo trocou pela soma das usinas (PROMOVER ref-parcela-corte, 11/10/2026): a lista
// publicada (`executivo.ref_conjunto_pela_soma`) vale aqui tambem, senao o nosso corte do comparativo — e o apurado que o
// `corte_gemeo` mostra no painel — fica 36,09 MWh abaixo do executivo em out/26. So troca onde o cru ainda traz o defeito.
const RC = require('./lib-ref-conjunto.js');
let LISTA = new Map(), nLista = 0;
const APLICADOS = new Set();   // os ts trocados, publicados em `ref_conjunto_pela_soma_aplicada` (o ensaio cruza com o executivo)
// a geracao ZERADA do nosso conjunto pelo medidor (PROMOVER corte-geracao-zerada): a lista do executivo, a mesma decisao
const GC = require('./lib-ger-conjunto.js');
// a referencia do conjunto com usina de fora (dicionario do ONS 1.4, em vigor em 23/12/2026; PROMOVER ons-ref-usinas-de-fora): a parcela
// volta, porque a geracao do conjunto continua somando todas as usinas. Vale para TODOS os conjuntos do NE, o mesmo criterio nos tres.
const RO = require('./lib-ons-ref.js');
// ... e o NOSSO conjunto sai do registro que o executivo usa (`ons_restricao_all.json`), e nao do CSV do dia: o operador revisou meses
// fechados ja publicados (0,16 a 0,21 GWh em mar, abr e set/26), e dois numeros para o mesmo corte na mesma pagina e o defeito.
let NOSSO = new Map(), nNosso = 0;
const REPOSTA = [], SEM_DETALHE = [];
let LISTA_GER = new Map();
const GER_APLICADOS = new Set(), GER_ACHADOS = new Map();
const ACHADOS = new Map();     // ts da lista -> a NOSSA linha do CSV (gref, disp, ger): trocada ou nao, o cru pode ja vir certo
const https = require('https'), readline = require('readline'), zlib = require('zlib');
const LD = require('./lib-le-dados');   // Fase 2: leitura de `dados` com credencial; o https fica so para os CSV do ONS
const ONS = 'https://ons-aws-prod-opendata.s3.amazonaws.com/dataset/';
const FONTES = [
  { id: 'solar', dir: 'restricao_coff_fotovoltaica_tm', arq: 'RESTRICAO_COFF_FOTOVOLTAICA',
    det: 'restricao_coff_fotovoltaica_detail_tm/RESTRICAO_COFF_FOTOVOLTAICA_DETAIL' },
  { id: 'eolico', dir: 'restricao_coff_eolica_tm', arq: 'RESTRICAO_COFF_EOLICA',
    det: 'restricao_coff_eolica_detail_tm/RESTRICAO_COFF_EOLICA_DETAIL' },
];
const SUB = 'NE';                 // subsistema Nordeste
// Os conjuntos que saem NOMEADOS do mesmo arquivo da regiao. Tirar os dois daqui, e nao de fontes
// diferentes, e o que torna a comparacao legitima. `abaiara` entra porque o painel compara com ele e o
// valor dele tambem estava colado — os tres numeros tem de se destravar juntos ou a comparacao nao vale.
const CONJ = { CJU_CEMTD: 'nosso', CJU_CEAB2: 'abaiara' };   // CONJ. MAURITI · CONJ. ABAIARA 230 KV
const H = 0.5;                    // intervalo do ONS = 30 min
// DIAS EM QUE O ONS PUBLICOU IMPOSSIVEL PARA O NOSSO CONJUNTO: em 03/03 e 11/03 ele reporta 70% e 77%
// MAIS geracao do que o medidor de faturamento Way2 registrou. Isso infla o gerado, afunda o percentual
// de corte e faz o mes de marco sair 0,90 GWh acima da apuracao auditada do gen-executivo.js — dois
// numeros para a mesma coisa na mesma pagina.
// SO PARA `nosso`, de proposito: o defeito e na publicacao do CJU_CEMTD, nao no no nem na regiao. Tirar
// dois dias BONS do Nordeste e do Abaiara para casar com um defeito do nosso arquivo seria introduzir
// erro, nao remover. O custo e marco apurado em 29 dias do nosso lado e 31 dos outros; num PERCENTUAL
// (que e uma taxa) isso e de segunda ordem, e e a mesma escolha de denominador honesto que o
// gen-executivo.js ja faz.
const DIAS_EXCLUIDOS = new Set(['2026-03-03', '2026-03-11']);

// ---------------------------------------------------------------------------------------------------
// JAN e FEV/2026 — corte MODELADO com irradiancia, disponibilidade e geracao PROPRIAS.
//
// Nesses dois meses o `val_geracaoreferencia` do ONS e fisicamente impossivel, e da para provar sem
// modelo nenhum: nos patamares SEM restricao a referencia tem de bater com a geracao (sem corte, a
// referencia E o que a usina produziu). Medido contra o medidor de faturamento Way2:
//     jan gref/ger = 0,790   fev 0,884   |   mar 0,998   abr 1,039   mai 1,031   jun 1,004
// Janeiro publica 21% menos referencia do que gerou; fevereiro, 12% menos. Marco a junho fecham.
//
// COMO O NUMERO FOI OBTIDO (analise fora do pipeline, `scratchpad/modelo_v5.js`):
//   irradiancia  GTI no plano dos modulos, 9 estacoes, media ponderada por capacidade  (pacote NT-ONS)
//   disponibilidade  POT = inversores disponiveis x kW/UG, por patamar                 (pacote NT-ONS)
//   geracao      medidor do COMPLEXO no Way2 (ponto 6233) — uma medicao so, imune a rateio de circuito
//   quando       bandeira `val_geracaolimitada > 0` do ONS, que esta INTEGRA em jan e fev
//   modelo       rendimento = ger / (GTI x fracao_disponivel), mediana por faixa de 100 W/m2,
//                calibrado SO nos patamares sem restricao DO PROPRIO MES, com teto na potencia
//                disponivel. corte = Σ max(0, previsto − real) x 0,5 h nos patamares com limitacao.
//
// EXATIDAO MEDIDA, e ela NAO e boa: validado contra os quatro meses em que o ONS mediu o corte deu
//     mar +34,3%   abr −11,1%   mai −12,0%   jun −4,2%   (erro medio 15,4%)
// Sem marco o erro cai para 9,1% e e sempre para MENOS — o modelo subestima. A causa da fragilidade e
// estrutural e esta medida: o corte e a diferenca entre dois numeros grandes, e em marco o potencial
// nos patamares restritos e ~63 GWh contra 14,6 de corte, entao o vies e amplificado 4,3x. Para o corte
// sair a ±5% o potencial teria de acertar a ~1%.
//
// POR QUE MESMO ASSIM VAI PARA O PAINEL: quatro variantes independentes (geracao do SCADA, do Way2, com
// e sem recalibracao) puseram janeiro entre 17,2 e 18,4 GWh — a ordem de grandeza resiste a troca de
// fonte. E a alternativa em uso, a razao do vizinho Abaiara, poe janeiro em 10,81 GWh, que e ~60% menor
// e nao tem nenhuma medicao propria por tras. Vai em SERIE e COR SEPARADAS, nunca na coluna do medido.
const MODELADO = {
  '2026-01': { gwh: 18.38, pct: 24.58, gerado: 56.37 },
  '2026-02': { gwh: 7.89, pct: 13.39, gerado: 51.06 },
};
const MODELADO_METODO = 'Corte MODELADO com dados proprios: irradiancia no plano dos modulos das 9 '
  + 'estacoes, disponibilidade por inversor e geracao do medidor de faturamento Way2 (ponto do '
  + 'complexo), nos patamares que o ONS marcou com limitacao. O ONS publica para estes dois meses uma '
  + 'referencia menor que a propria geracao verificada (jan 79%, fev 88% da gerada nos patamares SEM '
  + 'restricao), o que e fisicamente impossivel e zera a apuracao normal. Validado nos quatro meses de '
  + 'referencia valida: erro medio 15,4% (mar +34,3 · abr -11,1 · mai -12,0 · jun -4,2), tendencia a '
  + 'SUBESTIMAR fora de marco. Numero de ordem de grandeza, nao de precisao contabil.';
const INI_Y = 2026, INI_M = 1;    // jan/26 = referencia do painel executivo
const BASE_LEITURA = process.env.BASE_DADOS || 'https://rbenergydata.blob.core.windows.net/dados/';
const OUT_CONTAINER = process.env.OUT_CONTAINER || 'dados';
const OUT_BLOB = process.env.OUT_BLOB || 'benchmark_ne.json';
const r2 = v => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);

function meses() {
  const n = new Date(), ny = n.getUTCFullYear(), nm = n.getUTCMonth() + 1, o = [];
  let y = INI_Y, m = INI_M;
  while (y < ny || (y === ny && m <= nm)) { o.push(y + '_' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
  return o;
}

// acumulador: um por (fonte, mes, quem). `quem` = 'NE' (a regiao) ou 'MAURITI'.
const novo = () => ({ ger: 0, gref: 0, fru_p: 0, fru_z: 0, n: 0, n_lim_p: 0, n_lim_z: 0, conj: new Set(),
  dias: new Set(), n_excl: 0, razao: {}, origem: {} });

// ---- SERIE DIARIA, so SOLAR e so na ponta da janela -----------------------------------------------
// O painel de comparacao regional do portal desenhava um unico bloco mensal ao lado de vizinhos que ja
// mostram dia a dia, porque nao havia Nordeste nem Abaiara por dia em lugar nenhum. Sai daqui de graca:
// o laco ja le TODO intervalo de 30 min de todo conjunto do subsistema — o que faltava era nao jogar o
// dia fora ao somar o mes. Custa ~120 linhas no blob, alguns KB.
//
// SO SOLAR: a comparacao do painel e contra a geracao solar da regiao; o eolico dobraria o arquivo para
// alimentar nenhuma tela. So a PONTA: o portal recorta 90 dias na apuracao diaria do operador, e 120
// da folga para a janela dele sem depender de quando esta rodada aconteceu.
const DIA_JANELA = 120;
const DIA_INI = new Date(Date.now() - DIA_JANELA * 86400000).toISOString().slice(0, 10);

// Le um blob JSON ja publicado (historico e corte calculado). Os CSV do ONS vem por `linhas()`,
// em streaming, porque tem dezenas de MB; estes tem dezenas de KB e cabem na memoria.
// Fase 2: o transporte e o da lib-le-dados (credencial para `dados`; BASE_DADOS de outro endereco passa direto). So o 404 do
// proprio blob vira 'HTTP 404' (a ausencia que o chamador testa); o que a lib estoura sai sem casar com /HTTP 404/. O gzip e
// detectado pelos bytes (a lib devolve o que esta gravado, sem o cabecalho content-encoding).
function getJSON(url) {
  return LD.pede(url, { 'accept-encoding': 'gzip' })
    .catch((e) => { throw new Error('lib-le-dados: ' + String(e && e.message).replace(/^HTTP 404/, '404')); })
    .then((x) => {
      if (x.status !== 200) throw new Error('HTTP ' + x.status);
      const b = x.buf[0] === 0x1f && x.buf[1] === 0x8b ? zlib.gunzipSync(x.buf) : x.buf;
      return JSON.parse(b.toString('utf8'));
    });
}

function linhas(url) {
  return new Promise((res, rej) => {
    https.get(url, { headers: { 'accept-encoding': 'gzip' }, timeout: 600000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode + ' em ' + url)); }
      const cru = /gzip/i.test(r.headers['content-encoding'] || '') ? r.pipe(zlib.createGunzip()) : r;
      res(readline.createInterface({ input: cru, crlfDelay: Infinity }));
    }).on('error', rej);
  });
}

/* os patamares com usina de fora da referencia, do arquivo por usina. So o 403/404 e ausencia (mes ainda nao publicado: a coluna do
   conjunto vai como veio, e o blob diz); qualquer outra falha PARA a rodada sem gravar, porque sem a parcela o corte sai menor calado. */
function baixaBytes(url) {
  return new Promise((ok, ko) => {
    const r = https.get(url, { timeout: 120000 }, (x) => {
      if (x.statusCode === 403 || x.statusCode === 404) { x.resume(); return ok(null); }
      if (x.statusCode !== 200) { x.resume(); return ko(new Error('HTTP ' + x.statusCode + ' em ' + url)); }
      const c = []; x.on('data', (d) => c.push(d)); x.on('error', ko);
      x.on('end', () => { const b = Buffer.concat(c), n = +x.headers['content-length'];
        if (isFinite(n) && n !== b.length) return ko(new Error('arquivo truncado: ' + b.length + ' de ' + n + ' bytes em ' + url));
        ok(b); });
    });
    r.on('timeout', () => r.destroy(new Error('tempo esgotado em ' + url))); r.on('error', ko);
  });
}
async function foraDoMes(f, mo) {
  const url = ONS + f.det + '_' + mo + '.parquet';
  try {
    const buf = await baixaBytes(url).catch(() => baixaBytes(url));   // uma segunda tentativa, so na rede
    if (buf === null) { SEM_DETALHE.push(f.id + ' ' + mo); return new Map(); }
    return await RO.foraDaReferencia(buf, SUB);
  } catch (e) { e.message = 'referencia por usina ' + f.id + ' ' + mo + ': ' + e.message; e.fatal = true; throw e; }
}

async function leMes(f, mo, acc, accD) {
  const FORA = await foraDoMes(f, mo), REP = { patamares: 0, mwh: 0, conj: new Set() };
  const rl = await linhas(ONS + f.dir + '/' + f.arq + '_' + mo + '.csv');
  let cab = null, iSub, iUsi, iOns, iTs, iGer, iLim, iGref, iRaz, iOri, iDisp, n = 0;
  for await (const l of rl) {
    if (!l) continue;
    const c = l.replace(/^﻿/, '').split(';');
    if (!cab) {
      cab = c.map(x => x.trim());
      iSub = cab.indexOf('id_subsistema'); iUsi = cab.indexOf('nom_usina'); iOns = cab.indexOf('id_ons');
      iTs = cab.indexOf('din_instante'); iGer = cab.indexOf('val_geracao');
      iLim = cab.indexOf('val_geracaolimitada'); iGref = cab.indexOf('val_geracaoreferencia');
      iRaz = cab.indexOf('cod_razaorestricao'); iOri = cab.indexOf('cod_origemrestricao');
      iDisp = cab.indexOf('val_disponibilidade');
      if ([iSub, iOns, iTs, iGer, iLim, iGref].some(i => i < 0)) throw new Error('layout mudou em ' + f.id + ' ' + mo);
      continue;
    }
    if (c[iSub] !== SUB) continue;                       // so o Nordeste
    const mes = String(c[iTs]).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) continue;
    const reg = CONJ[c[iOns]] === 'nosso' ? NOSSO.get(String(c[iTs]).slice(0, 16)) : null;
    if (reg) {   // o registro do executivo, linha inteira (geracao, limite, disponibilidade, referencia e motivo)
      const tx = v => (v == null ? '' : String(v));
      c[iGer] = tx(reg.ger); c[iLim] = tx(reg.lim); c[iGref] = tx(reg.gref);
      if (iDisp >= 0) c[iDisp] = tx(reg.disp);
      if (iRaz >= 0) c[iRaz] = tx(reg.razao);
      if (iOri >= 0) c[iOri] = tx(reg.orig);
      nNosso++;
    }
    let ger = Number(String(c[iGer] || '').replace(',', '.')) || 0;
    let gref = Number(String(c[iGref] || '').replace(',', '.')) || 0;
    if (!reg) {
      const todas = RO.repoe(FORA, c[iOns], c[iTs], gref);
      if (todas != null) { REP.patamares++; REP.mwh += (todas - gref) * H; REP.conj.add(c[iOns]); gref = todas; }
    }
    if (CONJ[c[iOns]] === 'nosso' && LISTA.size) {
      const dispTxt = iDisp >= 0 ? String(c[iDisp] || '').replace(',', '.') : '';
      if (LISTA.has(String(c[iTs]).slice(0, 16))) ACHADOS.set(String(c[iTs]).slice(0, 16), { gref, disp: Number(dispTxt) || 0, ger });
      const s = RC.somaDaLista(LISTA, { ts: c[iTs], gref, ger, disp: dispTxt });
      if (s != null) { gref = s; nLista++; APLICADOS.add(String(c[iTs]).slice(0, 16)); }
    }
    if (CONJ[c[iOns]] === 'nosso' && LISTA_GER.size) {   // DEPOIS do gref, que julga o `ger` cru
      const t = String(c[iTs]).slice(0, 16), mw = GC.daLista(LISTA_GER, { ts: c[iTs], ger: c[iGer], lim: c[iLim] });
      if (LISTA_GER.has(t)) GER_ACHADOS.set(t, { ger, lim: Number(String(c[iLim] || '').replace(',', '.')) || 0 });
      if (mw != null) { ger = mw; GER_APLICADOS.add(t); }
    }
    const limTxt = String(c[iLim] == null ? '' : c[iLim]).trim();
    const temLim = limTxt !== '';                        // PREENCHIDO, inclusive zero
    const limNum = Number(limTxt.replace(',', '.')) || 0;
    const perda = Math.max(0, (gref - ger) * H);
    const alvos = [[f.id, mes, 'NE']];
    if (CONJ[c[iOns]]) alvos.push([f.id, mes, CONJ[c[iOns]]]);
    const dia = String(c[iTs]).slice(0, 10);
    for (const [fo, me, quem] of alvos) {
      const k = fo + '|' + me + '|' + quem;
      const a = acc[k] || (acc[k] = novo());
      if (quem === 'nosso' && DIAS_EXCLUIDOS.has(dia)) { a.n_excl++; continue; }   // ver DIAS_EXCLUIDOS
      a.ger += ger * H; a.gref += gref * H; a.n++; a.conj.add(c[iOns]); a.dias.add(dia);
      if (temLim) { a.fru_p += perda; a.n_lim_p++; }
      if (limNum > 0) { a.fru_z += perda; a.n_lim_z++;
        // razao e origem da restricao, na MESMA convencao maior_zero dos cards do painel. O codigo vem
        // como texto curto (ENE/CNF/REL e SIS/LOC); guarda-se a ENERGIA por codigo, nao a contagem de
        // patamares — um patamar de 200 MW cortados nao pesa igual a um de 2 MW.
        const rz = String(iRaz >= 0 ? (c[iRaz] || '') : '').trim().toUpperCase() || 'SEM_CODIGO';
        const or = String(iOri >= 0 ? (c[iOri] || '') : '').trim().toUpperCase() || 'SEM_CODIGO';
        a.razao[rz] = (a.razao[rz] || 0) + perda;
        a.origem[or] = (a.origem[or] || 0) + perda; }
      // o MESMO intervalo tambem cai no balde do DIA — mesmo criterio, mesma exclusao, mesma formula.
      // Somar por fora depois seria a segunda escrita da mesma regra.
      if (accD && fo === 'solar' && dia >= DIA_INI) {
        const kd = dia + '|' + quem, d = accD[kd] || (accD[kd] = novo());
        d.ger += ger * H; d.gref += gref * H; d.n++; d.conj.add(c[iOns]);
        if (temLim) { d.fru_p += perda; d.n_lim_p++; }
        if (limNum > 0) { d.fru_z += perda; d.n_lim_z++; }
      }
    }
    n++;
  }
  if (FORA.size) REPOSTA.push({ fonte: f.id, mes: mo.replace('_', '-'), patamares_com_usina_de_fora: FORA.size, patamares_repostos: REP.patamares,
    conjuntos: REP.conj.size, referencia_reposta_gwh: r2(REP.mwh / 1000) });
  return n;
}

async function grava(obj) {
  rot.localizaTudo(obj, ['lbl']);
  const json = JSON.stringify(obj);
  if (process.env.LOCAL_OUT) { require('fs').writeFileSync(process.env.LOCAL_OUT, json); return json.length; }
  // a chave ou o OIDC do job (lib-conteiner); sem createIfNotExists: o `dados` existe, e criar conteiner nao e papel do gerador
  const cont = require('./lib-conteiner').conteiner(OUT_CONTAINER);
  await cont.getBlockBlobClient(OUT_BLOB).upload(json, Buffer.byteLength(json),
    { blobHTTPHeaders: { blobContentType: 'application/json', blobCacheControl: 'public, max-age=900' } });
  return json.length;
}

(async () => {
  const MS = process.env.MESES ? process.env.MESES.split(',') : meses();
  const acc = {}, accD = {}, faltou = [];
  // so o 404 e ausencia (executivo ainda sem a lista): qualquer outra falha de leitura estoura
  try { const EXE = await getJSON(BASE_LEITURA + 'executivo.json');
    LISTA = RC.mapaDaLista(EXE.ref_conjunto_pela_soma); LISTA_GER = GC.mapa(EXE.ger_conjunto_pelo_medidor); }
  catch (e) { if (!/HTTP 404/.test(e.message)) throw e; }
  const ALL = await getJSON(BASE_LEITURA + 'ons_restricao_all.json');   // sem ele nao ha o nosso corte: qualquer falha estoura
  if (!Array.isArray(ALL.consolidado) || !ALL.consolidado.length) throw new Error('ons_restricao_all.json sem linhas');
  NOSSO = new Map(ALL.consolidado.map(r => [String(r.ts).slice(0, 16), r]));
  for (const f of FONTES) {
    for (const mo of MS) {
      try { const n = await leMes(f, mo, acc, accD); console.log('  ' + f.id + ' ' + mo + '  ' + n + ' linhas NE'); }
      catch (e) { if (e.fatal) throw e; faltou.push(f.id + ' ' + mo + ' (' + e.message.slice(0, 40) + ')'); }
    }
  }
  console.log('conjunto: ' + nLista + ' patamar(es) do nosso conjunto com o gref pela soma das usinas (lista do executivo: '
    + LISTA.size + ') · ' + GER_APLICADOS.size + ' com a geracao pelo medidor (lista: ' + LISTA_GER.size + ')');
  if (!nNosso) throw new Error('nenhum patamar do nosso conjunto veio do ons_restricao_all.json');
  REPOSTA.forEach(x => console.log('  referencia ' + x.fonte + ' ' + x.mes + ': ' + x.patamares_repostos + ' de ' + x.patamares_com_usina_de_fora
    + ' patamar(es) com usina de fora repostos, +' + x.referencia_reposta_gwh + ' GWh em ' + x.conjuntos + ' conjunto(s)'));
  if (SEM_DETALHE.length) console.log('::warning::sem o arquivo por usina do ONS: ' + SEM_DETALHE.join(', ') + ' — referencia do conjunto como publicada');
  // ---- serie mensal: uma linha por (mes, fonte), regiao e os conjuntos nomeados lado a lado ----
  const serie = [];
  const chaves = [...new Set(Object.keys(acc).map(k => k.split('|').slice(0, 2).join('|')))].sort();
  const pct = a => (a && (a.ger + a.fru_p) > 0) ? r2(100 * a.fru_p / (a.ger + a.fru_p)) : null;
  const pctZ = a => (a && (a.ger + a.fru_z) > 0) ? r2(100 * a.fru_z / (a.ger + a.fru_z)) : null;
  for (const ch of chaves) {
    const [fonte, mes] = ch.split('|');
    const ne = acc[ch + '|NE'];
    const l = {
      mes: mes.replace('_', '-'), mes_ts: mes.replace('_', '-') + '-01T00:00:00Z', fonte,
      ne_gerado_gwh: r2(ne.ger / 1000), ne_cortado_gwh: r2(ne.fru_p / 1000),
      ne_cortado_gwh_maior_zero: r2(ne.fru_z / 1000),
      ne_corte_pct: pct(ne), ne_corte_pct_maior_zero: pctZ(ne),
      ne_ref_gwh: r2(ne.gref / 1000), ne_conjuntos: ne.conj.size, intervalos: ne.n,
    };
    // um bloco por conjunto nomeado (nosso, abaiara): mesmas colunas, mesmo criterio
    for (const pref of Object.values(CONJ)) {
      const a = acc[ch + '|' + pref];
      l[pref + '_gerado_gwh'] = a ? r2(a.ger / 1000) : null;
      l[pref + '_cortado_gwh'] = a ? r2(a.fru_p / 1000) : null;
      l[pref + '_cortado_gwh_maior_zero'] = a ? r2(a.fru_z / 1000) : null;
      l[pref + '_corte_pct'] = pct(a);
      l[pref + '_corte_pct_maior_zero'] = pctZ(a);
      l[pref + '_ref_gwh'] = a ? r2(a.gref / 1000) : null;
      l[pref + '_intervalos_com_lim'] = a ? a.n_lim_p : null;
      l[pref + '_dias'] = a ? a.dias.size : null;
      l[pref + '_intervalos_excluidos'] = a ? a.n_excl : null;
      // horas em restricao = patamares com limitacao x 0,5 h (convencao maior_zero)
      l[pref + '_horas_restricao'] = a ? r2(a.n_lim_z * H) : null;
      // energia frustrada por RAZAO e por ORIGEM, em GWh. Colunas fixas para o Grafana nao perder a
      // serie entre meses; codigo que aparecer fora dessas listas cai em `_outras`.
      const soma = (o, ks) => ks.reduce((t, k) => t + ((o || {})[k] || 0), 0);
      const RZ = ['ENE', 'CNF', 'REL'], OR = ['SIS', 'LOC'];
      RZ.forEach(k => { l[pref + '_razao_' + k.toLowerCase() + '_gwh'] = a ? r2((a.razao[k] || 0) / 1000) : null; });
      OR.forEach(k => { l[pref + '_origem_' + k.toLowerCase() + '_gwh'] = a ? r2((a.origem[k] || 0) / 1000) : null; });
      l[pref + '_razao_outras_gwh'] = a
        ? r2((Object.keys(a.razao).reduce((t, k) => t + (RZ.includes(k) ? 0 : a.razao[k]), 0)) / 1000) : null;
      l[pref + '_origem_outras_gwh'] = a
        ? r2((Object.keys(a.origem).reduce((t, k) => t + (OR.includes(k) ? 0 : a.origem[k]), 0)) / 1000) : null;
      l[pref + '_razao_codigos'] = a ? Object.keys(a.razao).sort().join(',') : null;
      l[pref + '_origem_codigos'] = a ? Object.keys(a.origem).sort().join(',') : null;
      void soma;
      // TESTE FISICO: a referencia do ONS nao pode ficar ABAIXO da geracao verificada — usina nao
      // entrega mais do que a propria referencia. Quando acontece, `max(0, gref-ger)` zera em quase
      // todo intervalo e o corte sai artificialmente baixo. Em jan/26 o nosso conjunto publica 28.368
      // MWh de referencia contra 57.230 gerados: metade. E a mesma doenca do `ge` antes de mar/26,
      // agora na referencia. Nao e heuristica de valor, e impossibilidade fisica.
      l[pref + '_ref_suspeita'] = (a && a.gref < a.ger) ? 1 : 0;
    }
    serie.push(l);
  }

  // ---- ESTIMATIVA dos meses com a referencia quebrada -------------------------------------
  // Metodo: a razao entre o corte do conjunto e o do subsistema e estavel nos meses de dado bom.
  // Aplico essa razao a taxa regional do mes quebrado. Escolhi isso em vez da taxa regional cheia
  // porque usa a relacao MEDIDA daquele conjunto com a regiao, em vez de assumir que ele se comporta
  // como a media — e a pagina existe justamente para mostrar que nao se comporta.
  //
  // MEDIDO E ESTIMADO VAO EM COLUNAS SEPARADAS, nao no mesmo campo: assim o grafico mostra a diferenca
  // sozinho, com cor e legenda proprias, e nao depende de ninguem ler a descricao. Um numero estimado
  // nunca ocupa a coluna do medido.
  const estim = [];
  for (const fo of [...new Set(serie.map(x => x.fonte))]) {
    for (const pref of Object.values(CONJ)) {
      const A = serie.filter(x => x.fonte === fo && x[pref + '_corte_pct'] != null);
      // QUAL BASE? Escolhida por estabilidade MEDIDA, nao por intuicao. Nos seis meses de dado bom:
      //   base ABAIARA   razao media 0,997  CV 14,6%  faixa 0,784-1,269
      //   base NORDESTE  razao media 0,790  CV 18,4%  faixa 0,575-1,030
      // O Abaiara ganha, e tem razao FISICA para ganhar: e o conjunto vizinho no MESMO no de 230 kV,
      // entao sofre praticamente a mesma restricao — a razao dar ~1,0 nao e coincidencia. E ele tem
      // referencia VALIDA em jan e fev, quando a nossa esta quebrada, o que tambem mostra que o defeito
      // e da publicacao do NOSSO conjunto e nao do no.
      // O Nordeste fica como reserva: se o par tambem estiver suspeito no mes, cai para a regiao.
      const par = pref === 'nosso' ? 'abaiara' : null;
      const usaPar = par && A.some(x => x[pref + '_ref_suspeita'] && x[par + '_corte_pct'] > 0);
      const baseCol = usaPar ? par + '_corte_pct' : 'ne_corte_pct';
      const baseNome = usaPar ? 'Conj. Abaiara 230 kV, o vizinho no mesmo no' : 'subsistema Nordeste';
      const bons = A.filter(x => !x[pref + '_ref_suspeita'] && x[baseCol] > 0)
        .map(x => x[pref + '_corte_pct'] / x[baseCol]).sort((a, b) => a - b);
      // as colunas existem em TODA linha, mesmo vazias: coluna que aparece e desaparece faz o Grafana
      // perder a serie entre um mes e outro
      A.forEach(x => { x[pref + '_corte_pct_est'] = null; x[pref + '_cortado_gwh_est'] = null; });
      if (!bons.length) continue;
      const razao = bons.length % 2 ? bons[(bons.length - 1) / 2]
        : (bons[bons.length / 2 - 1] + bons[bons.length / 2]) / 2;
      A.filter(x => x[pref + '_ref_suspeita']).forEach(x => {
        if (!(x[baseCol] > 0)) return;                    // sem base valida no mes, nao inventa
        const pe = r2(x[baseCol] * razao);
        // o BRUTO do ONS sai da coluna do medido: ele nao mede corte, mede um gref quebrado
        x[pref + '_corte_pct_bruto'] = x[pref + '_corte_pct'];
        x[pref + '_cortado_gwh_bruto'] = x[pref + '_cortado_gwh'];
        x[pref + '_corte_pct'] = null;
        x[pref + '_cortado_gwh'] = null;
        x[pref + '_corte_pct_est'] = pe;
        // do percentual de volta para energia com o gerado do mes: corte = ger * p/(100-p)
        x[pref + '_cortado_gwh_est'] = (pe != null && pe < 100 && x[pref + '_gerado_gwh'] != null)
          ? r2(x[pref + '_gerado_gwh'] * pe / (100 - pe)) : null;
        x[pref + '_estimado'] = 1;
        x[pref + '_estimado_base'] = baseNome;
        x[pref + '_estimado_razao'] = r2(razao);
        x[pref + '_estimado_metodo'] = 'A referencia do ONS neste mes vem ABAIXO da geracao verificada, '
          + 'o que e fisicamente impossivel e zera o calculo de corte. Estimado pela razao mediana entre '
          + 'o corte deste conjunto e o do ' + baseNome + ', medida em ' + bons.length + ' meses de dado '
          + 'consistente (' + r2(razao) + '). Bruto do ONS em ' + pref + '_corte_pct_bruto.';
        estim.push(fo + ' ' + x.mes + ' ' + pref); });
    }
  }
  // ---- corte MODELADO de jan e fev (ver o bloco MODELADO no topo) --------------------------------
  // Colunas PROPRIAS, presentes em toda linha mesmo vazias: coluna que aparece e some faz o Grafana
  // perder a serie entre um mes e outro. Um modelado NUNCA ocupa a coluna do medido.
  serie.forEach(x => {
    const M = x.fonte === 'solar' ? MODELADO[x.mes] : null;
    x.nosso_cortado_gwh_modelo = M ? M.gwh : null;
    x.nosso_corte_pct_modelo = M ? M.pct : null;
    if (M) { x.nosso_modelo_metodo = MODELADO_METODO; x.nosso_modelo_gerado_gwh = M.gerado; }
  });

  // ---- HISTORICO de set a dez/25, de um blob proprio ---------------------------------------------
  // A janela viva comeca em jan/26 e nao se estica: este job roda 15x/dia e ja le ~390 MB dos dados
  // abertos: cobrir 2025 poria cada rodada em ~950 MB para reler meses FECHADOS, que nunca mudam.
  // O `benchmark-2025.yml` calcula esses meses sob demanda e grava em benchmark_ne_2025.json (~20 KB);
  // aqui so lemos. Nao e numero colado: e dado gerado pelo MESMO script, com procedencia no blob.
  // So entram meses ANTERIORES a janela viva — historico nunca sobrescreve o que foi calculado agora.
  let hist = null;
  try { hist = await getJSON(BASE_LEITURA + 'benchmark_ne_2025.json'); }
  catch (e) { console.log('benchmark_ne_2025.json indisponivel (' + e.message + ') — sem historico'); }
  const INI_MES = INI_Y + '-' + String(INI_M).padStart(2, '0');
  const vivos = new Set(serie.map(x => x.fonte + ' ' + x.mes));
  let nHist = 0;
  for (const h of ((hist || {}).serie || [])) {
    if (h.mes >= INI_MES || vivos.has(h.fonte + ' ' + h.mes)) continue;
    h.origem = 'historico';
    serie.push(h); nHist++;
  }
  serie.sort((a, b) => a.fonte === b.fonte ? (a.mes < b.mes ? -1 : 1) : (a.fonte < b.fonte ? -1 : 1));

  // ---- corte CALCULADO pelo gemeo de irradiancia -------------------------------------------------
  // Nos meses em que a referencia do ONS esta quebrada, o numero da casa passa a ser o do
  // gen-corte-gemeo.js, que e VALIDADO (MAE 5,9% nos seis meses de referencia boa) contra a razao do
  // vizinho, que erra ~37% e tem ruido de ±30%. Nao ha ciclo entre os dois geradores: o gemeo le
  // deste blob apenas os meses de referencia VALIDA, para se validar, e escreve apenas nos meses de
  // referencia quebrada, que sao disjuntos.
  let gemeo = null;
  try { gemeo = await getJSON(BASE_LEITURA + 'corte_gemeo.json'); }
  catch (e) { console.log('corte_gemeo.json indisponivel (' + e.message + ') — sem calculado'); }
  // O criterio e `base === 'calculado'`, e NAO a coluna corte_calculado_gwh: aquela coluna fica vazia
  // nos meses de confianca baixa, que sao publicados numa serie propria para o painel poder marca-los.
  // Filtrando por ela, set/25 caia de volta na razao do vizinho e a serie misturava dois metodos —
  // 26,37% pelo vizinho ao lado de 9% e 11,88% pelo gemeo, no mesmo grafico. A confianca vai em
  // coluna separada (`nosso_calc_confianca`), que e onde ela pertence.
  const GEM = {};
  for (const g of ((gemeo || {}).serie || [])) if (g.base === 'calculado') GEM[g.mes] = g;
  serie.forEach(x => {
    const g = x.fonte === 'solar' ? GEM[x.mes] : null;
    x.nosso_cortado_gwh_calc = g ? g.corte_gwh : null;
    x.nosso_corte_pct_calc = g ? g.corte_pct : null;
    x.nosso_calc_confianca = g ? g.confianca : null;
    if (g) x.nosso_calc_metodo = (gemeo.metodo || '') + ' VALIDACAO: MAE '
      + ((gemeo.validacao || {}).mae_pct) + '%, vies ' + ((gemeo.validacao || {}).vies_pct) + '%.';
  });

  // a vantagem usa o valor VALIDO do mes, e diz qual dos tres foi. Ordem de preferencia: MEDIDO pelo
  // ONS > CALCULADO pelo gemeo (validado) > ESTIMADO pela razao do vizinho (piso, ±30%).
  serie.forEach(x => {
    const p = x.nosso_corte_pct != null ? x.nosso_corte_pct
      : (x.nosso_corte_pct_calc != null ? x.nosso_corte_pct_calc : x.nosso_corte_pct_est);
    x.nosso_corte_pct_final = p;
    x.nosso_cortado_gwh_final = x.nosso_cortado_gwh_maior_zero != null && x.nosso_corte_pct != null
      ? x.nosso_cortado_gwh_maior_zero
      : (x.nosso_cortado_gwh_calc != null ? x.nosso_cortado_gwh_calc : x.nosso_cortado_gwh_est);
    x.vantagem_pp = (p != null && x.ne_corte_pct != null) ? r2(p - x.ne_corte_pct) : null;
    x.base = x.nosso_corte_pct != null ? 'medido'
      : (x.nosso_corte_pct_calc != null ? 'calculado' : (p != null ? 'estimado' : 'sem dado'));
  });

  // ---- serie DIARIA (solar) ------------------------------------------------------------------
  // As mesmas tres entidades e o mesmo criterio da mensal, um ponto por dia. `parcial` NAO sai de um
  // numero escolhido: sai da MEDIANA de intervalos que cada entidade teve na janela — o Nordeste tem
  // dezenas de conjuntos e o nosso tem um, entao um limiar unico reprovaria um e cegaria o outro.
  const serieDia = (() => {
    const dias = [...new Set(Object.keys(accD).map(k => k.split('|')[0]))].sort();
    const mediana = v => { const s = v.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
    const espera = {};
    for (const quem of ['NE', ...Object.values(CONJ)]) {
      espera[quem] = mediana(dias.map(d => (accD[d + '|' + quem] || {}).n || 0).filter(x => x > 0));
    }
    return dias.map(dia => {
      const ne = accD[dia + '|NE'];
      const l = {
        dia, fonte: 'solar',
        ne_gerado_gwh: ne ? r2(ne.ger / 1000) : null, ne_cortado_gwh: ne ? r2(ne.fru_p / 1000) : null,
        ne_corte_pct: pct(ne), ne_conjuntos: ne ? ne.conj.size : null, intervalos: ne ? ne.n : null,
      };
      for (const pref of Object.values(CONJ)) {
        const a = accD[dia + '|' + pref];
        l[pref + '_gerado_gwh'] = a ? r2(a.ger / 1000) : null;
        l[pref + '_cortado_gwh'] = a ? r2(a.fru_p / 1000) : null;
        l[pref + '_corte_pct'] = pct(a);
        l[pref + '_horas_restricao'] = a ? r2(a.n_lim_z * H) : null;
      }
      // parcial se QUALQUER uma das tres chegou curta: o painel desenha as tres lado a lado, e um dia
      // em que so a regiao veio inteira compara meio Mauriti com um Nordeste cheio
      l.parcial = ['NE', ...Object.values(CONJ)].some(q => {
        const a = accD[dia + '|' + q];
        return espera[q] > 0 && (!a || a.n < espera[q] * 0.9);
      }) ? 1 : 0;
      return l;
    });
  })();

  // GUARDA DE FECHAMENTO, e ela ABORTA sem gravar. Os dois baldes saem do MESMO laco, entao a soma dos
  // dias de um mes COMPLETO dentro da janela tem de reproduzir o mes — nao aproximadamente: dentro do
  // arredondamento de duas casas que cada linha carrega. Se alguem mexer na convencao de um lado e nao
  // do outro, a pagina passaria a mostrar dia e mes discordando, que e o defeito que este lote veio
  // consertar. Custa nada: os dois acumuladores estao em memoria aqui.
  (() => {
    const mesesDia = {};
    serieDia.forEach(l => { (mesesDia[l.dia.slice(0, 7)] = mesesDia[l.dia.slice(0, 7)] || []).push(l); });
    const diasNoMes = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
    const erros = [];
    for (const [mes, L] of Object.entries(mesesDia)) {
      if (L.length !== diasNoMes(mes)) continue;                       // mes na ponta da janela, nao fecha
      const mm = serie.find(x => x.fonte === 'solar' && x.mes === mes);
      if (!mm) continue;
      for (const [cd, cm] of [['ne_cortado_gwh', 'ne_cortado_gwh'], ['ne_gerado_gwh', 'ne_gerado_gwh'],
        ['nosso_cortado_gwh', 'nosso_cortado_gwh'], ['nosso_gerado_gwh', 'nosso_gerado_gwh'],
        ['abaiara_cortado_gwh', 'abaiara_cortado_gwh'], ['abaiara_gerado_gwh', 'abaiara_gerado_gwh']]) {
        const soma = L.reduce((a, x) => a + (x[cd] || 0), 0);
        if (mm[cm] == null) continue;
        // tolerancia = o arredondamento de duas casas de cada uma das linhas somadas, e nada alem disso
        const tol = Math.max(0.01, L.length * 0.005);
        if (Math.abs(soma - mm[cm]) > tol) {
          erros.push(mes + ' ' + cd + ': dias somam ' + r2(soma) + ' e o mes diz ' + mm[cm]);
        }
      }
    }
    if (erros.length) {
      throw new Error('serie_dia NAO fecha com a mensal — nada foi gravado:\n  ' + erros.join('\n  '));
    }
    console.log('  fechamento dia x mes: OK em ' + Object.entries(mesesDia)
      .filter(([m, L]) => L.length === diasNoMes(m)).length + ' meses completos');
  })();

  const out = {
    gerado_em: new Date().toISOString(),
    fonte: 'ONS Dados Abertos — restricao_coff_fotovoltaica_tm e restricao_coff_eolica_tm, nivel CONJUNTO, '
      + 'subsistema Nordeste, resolucao semi-hora.',
    criterio: 'frustrada = Σ max(0, (val_geracaoreferencia − val_geracao) × 0,5 h) nos intervalos com '
      + 'val_geracaolimitada PREENCHIDO, inclusive zero. Percentual = frustrada / (gerado + frustrada). '
      + 'A variante *_maior_zero usa val_geracaolimitada > 0, que e a convencao do gen-executivo.js — as '
      + 'duas divergem exatamente nos intervalos de limitacao a ZERO, e por isso vao as duas.',
    referencia: 'A referencia de cada conjunto e a soma de TODAS as usinas dele. Desde 23/12/2026 o operador soma so as usinas com '
      + 'irradiancia (ou vento) e disponibilidade validas; a parcela das demais volta aqui, pelo arquivo por usina dele.',
    referencia_reposta: REPOSTA, meses_sem_detalhe: SEM_DETALHE,
    janela: 'jan/2026 em diante — referencia de todas as analises do painel executivo',
    estimativa: 'Mes com referencia do ONS abaixo da geracao verificada tem o corte ESTIMADO pela '
      + 'razao mediana entre o nosso corte e o do subsistema nos meses sadios. Vem com estimado=1, '
      + 'estimado_metodo e o valor bruto ao lado. Nunca um estimado se passando por medido.',
    meses_estimados: estim,
    conjuntos: CONJ, subsistema: SUB, serie, serie_dia: serieDia,
    // os patamares do nosso conjunto com o gref pela soma das usinas, pela lista do executivo (PROMOVER ref-parcela-corte)
    ref_conjunto_pela_soma_aplicada: [...APLICADOS].sort(),
    // ... a lista que ele LEU do executivo, e os ts dela que o CSV ja traz sem o defeito (o operador republicou certo), COM a
    // linha do CSV: o ensaio separa a rodada de atraso (lida diferente) do benchmark que deixou de aplicar (lida igual), e so
    // aceita o "sem defeito" se a linha de fato nao o traz e nao e a mesma que o executivo viu (revisor-ensaio, RE-032)
    ref_conjunto_pela_soma_lida: [...LISTA.keys()].sort(),
    ref_conjunto_pela_soma_sem_defeito: [...ACHADOS.entries()].filter(([t]) => !APLICADOS.has(t)).sort()
      .map(([ts, r]) => Object.assign({ ts }, r)),
    // o mesmo para a geracao zerada (PROMOVER corte-geracao-zerada): lida, aplicada, e a linha do CSV que ja nao traz o zero
    ger_conjunto_pelo_medidor_lida: [...LISTA_GER.keys()].sort(),
    ger_conjunto_pelo_medidor_aplicada: [...GER_APLICADOS].sort(),
    ger_conjunto_pelo_medidor_sem_defeito: [...GER_ACHADOS.entries()].filter(([t]) => !GER_APLICADOS.has(t)).sort().map(([ts, r]) => Object.assign({ ts }, r)),
    serie_dia_criterio: 'Mesmo criterio da serie mensal, so SOLAR, um ponto por dia nos ultimos '
      + DIA_JANELA + ' dias. `parcial` marca o dia que chegou com menos intervalos que a mediana da '
      + 'janela — a publicacao do operador e D+1 e o ultimo dia costuma vir pela metade. O corte '
      + 'regional de UM dia oscila muito mais que o do mes, porque um evento sistemico pesa inteiro '
      + 'num dia so; a leitura de tendencia continua sendo a mensal.',
  };
  if (faltou.length) out.meses_sem_arquivo = faltou;
  const t = await grava(out);
  console.log('\nbenchmark_ne.json OK · ' + Math.round(t / 1024) + ' KB · ' + serie.length + ' linhas'
    + (faltou.length ? ' · sem arquivo: ' + faltou.join(', ') : ''));
  if (estim.length) console.log('  estimados: ' + estim.join(' · '));
  serie.filter(x => x.fonte === 'solar').forEach(x => console.log('  solar  ' + x.mes
    + '  NE ' + String(x.ne_corte_pct).padStart(6) + '%  nosso ' + String(x.nosso_corte_pct_final).padStart(6)
    + '% (' + x.base + ')  abaiara ' + String(x.abaiara_corte_pct != null ? x.abaiara_corte_pct
      : x.abaiara_corte_pct_est).padStart(6) + '%  vantagem ' + String(x.vantagem_pp).padStart(6) + ' pp'));
  serie.filter(x => x.fonte === 'eolico').forEach(x => console.log('  eolico ' + x.mes
    + '  NE ' + String(x.ne_corte_pct).padStart(6) + '%  ' + String(x.ne_cortado_gwh).padStart(8)
    + ' GWh  ' + x.ne_conjuntos + ' conjuntos'));
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
