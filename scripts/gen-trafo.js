/*
 * gen-trafo.js — os dois transformadores de forca da SE Mauriti -> dados/trafo_scada_*.json (a COPIA DO SUPERVISORIO)
 *
 * 🔴 Desde o lote fonte-trafo-way2 (19/10/2026) as telas leem `trafo_*.json` do gen-trafo-way2.js: o lado de 230 kV pelo medidor de
 *   faturamento (5 min, integralizado) e, desta copia, so as grandezas que o medidor nao tem. Este gerador continua igual por dentro
 *   e grava `trafo_scada_5min/30min/60min/diario.json` (o nome se troca no `grava`).
 *
 * A PERGUNTA QUE ELE RESPONDE: como estao carregados o 04T1 e o 04T2, ao longo do tempo, e com que
 * equilibrio entre fases. Sao os mesmos dois trafos da pagina de Oleo Isolante — que hoje diz a
 * saude do isolante e nao diz o esforco a que ele foi submetido.
 *
 * FONTE: `Trafo_<AAAAMMDD>_<HHMMSS>.csv` no container scada-raw, `;`, BOM, passo de 30 min.
 *
 * 🔴 O CONTAINER TEM DOIS TIPOS DE ARQUIVO Trafo, e escolher "o mais recente" ou "o maior" erra
 *   nos dois sentidos: ha UM despejo historico (7,1 MB, 365 dias, 12/08/2025 a 11/08/2026) e
 *   arquivos DIARIOS de ~27 KB que chegam todo dia as ~03:30. O historico esta congelado na data
 *   em que alguem o exportou; os diarios e que mantem a serie viva. Le-se TODOS e mescla-se por
 *   carimbo de tempo, o mais recente vencendo — igual ao gen-scada com as planilhas.
 *
 * 🔴 O DADO NAO ESTA NA COLUNA QUE O NOME SUGERE. O export repete o mesmo conjunto de tags em sete
 *   grupos (`IEC_61850`, `SE_MRT.[..].Measurements`, `MRT_Storage`) e MEDIDO em 25/08/2026 no
 *   despejo: 89 das 142 colunas estao VAZIAS — so os grupos `IEC_61850` tem dado, e as analogicas
 *   ora vem no `IEC_61850.URT1`, ora no `SE_MRT.[04T2].Measurements`. Entao a regra e a mesma do
 *   gen-inv-scada: para cada (trafo, grandeza) escolhe-se a coluna que REALMENTE tem valores.
 *   Fixar o grupo produziria um blob de campos nulos com rotulo certo.
 *
 * COMO OS PONTOS DE MEDICAO FORAM IDENTIFICADOS — pela FISICA, nunca pelo nome da tag. Uma tag
 *   `CMMXU1_A_phsA` diz "corrente do ponto 1" e nao diz se o ponto 1 e a alta ou a baixa tensao.
 *   Medido no despejo (mediana / maximo):
 *        VMMXU1 = 238 kV  -> barramento de 230 kV        VMMXU2 e VMMXU3 = 34,4 kV -> os dois
 *        CMMXU1 max 460 A -> lado de 230 kV                 enrolamentos de 34,5 kV
 *   E FECHA: raiz(3) x 238 kV x 460 A = 189,6 MVA contra VolAmp maximo de 187,5 — o que tambem
 *   estabelece que Watt/VolAmp/VolAmpr estao em MW/MVAr/MVA, e nao em W. Os dois secundarios
 *   somam 199 MVA contra 189,6 no primario, coerente com duas baixas alimentando um primario.
 *   Isso vira GUARDA la embaixo: se o layout do export mudar, o job fica vermelho em vez de
 *   publicar corrente de 34,5 kV rotulada como 230 kV.
 *
 * 🔴 O FATOR DE POTENCIA VEM COM O SINAL TROCADO em relacao a potencia. Medido: `Watt` vai a
 *   +187 MW gerando, e `PwrFact` no mesmo regime vai a -1,00, com maximo de apenas +0,51.
 *   Publicar o valor cru poria "FP -1,00" no pico de geracao, que le como pessimo sendo perfeito.
 *   Publica-se o MODULO; o sentido ja esta no sinal de `p_mw`.
 *
 * AS ANALOGICAS SAIRAM DA LISTA DE PONTOS OFICIAL DA SE — `ETX-24007-LP-HV-R1`, aba
 *   "Lista de Pontos". O CSV do supervisorio nao as identifica, e a assinatura do dado nao bastava:
 *        AnIn30 = TEMPERATURA OLEO TRANSFORMADOR (°C)
 *        AnIn31 = TEMPERATURA OLEO CDC (°C)          <- comutador sob carga, nao o tanque principal
 *        AnIn32 = TEMPERATURA ENROLAMENTO (°C)
 *        AnIn16 = POSICAO TAP (sem unidade)
 *   A mesma lista confirma, PALAVRA POR PALAVRA, a identificacao que eu havia derivado da fisica:
 *   `CMMXU1` = "CORRENTE LADO 230kV", `CMMXU2`/`CMMXU3` = "LADO 1X/2X 34,5kV", e Watt/VolAmp/
 *   VolAmpr em MW/MVA/MVAr. Duas rotas independentes no mesmo resultado.
 *
 * 🔴 O CANAL DE TEMPERATURA DO 04T2 ESTA COM DEFEITO, e o gerador NAO o esconde. Medido em
 *   25/08/2026, histograma da ponta baixa das tres grandezas:
 *        04T1  0-2:8    2-5:2   5-10:9    10-15:5    15-20:4    20-25:4    25+:18034
 *        04T2  0-2:1585 2-5:745 5-10:1239 10-15:1238 15-20:1246 20-25:1237 25+:10204
 *   Abaixo do piso conservador de 10 °C: 19,7% a 20,8% no 04T2 contra 0,1% no 04T1.
 *   No 04T2 sao ~7.800 leituras (43% da serie) abaixo de 25 °C, com distribuicao UNIFORME —
 *   ~1.240 em cada faixa de 5 °C, ate 0,01 °C. Temperatura se AGRUPA; distribuicao chata assim e
 *   um canal descendo em rampa ate zero e voltando.
 *
 *   Primeiro eu filtrei o zero exato. Estava errado por duas razoes: pegava so a ponta da rampa
 *   (o minimo continuava saindo 0,0 porque 0,01 passava), e sobretudo ALISAVA a curva, deixando
 *   o defeito invisivel justamente na tela que existe para revela-lo. Hoje o valor implausivel
 *   FICA na serie — a rampa se reconhece de relance — e o que o blob acrescenta e a CONTAGEM, em
 *   `temperaturas_implausiveis`, para o painel poder dizer "este canal nao esta medindo" em vez
 *   de desenhar uma media que nao significa nada.
 *
 *   ⚠️ Enquanto isso durar, a media e a mediana de temperatura do 04T2 NAO representam o
 *   transformador. Comparar 04T1 com 04T2 em temperatura, hoje, compara um sensor com um defeito.
 *
 * ⚠️ O CARIMBO DE TEMPO E `dd/mm/aaaa HH:MM` no despejo, e os exports irmaos (IRR, IIRR) usam
 *   `aaaa-mm-dd HH:MM:SS`. O parser aceita as DUAS formas e RECUSA linha que nao case nenhuma —
 *   adivinhar aqui troca dia por mes calado nos doze primeiros dias de cada mes.
 *
 * ✅ NAO EXISTE BALDE: o valor e uma AMOSTRA INSTANTANEA no instante do rotulo. Medido em
 *   25/08/2026 contra o medidor de faturamento a 5 min (`cmp_5min.json`, borda esquerda), em 667
 *   instantes com geracao — erro medio da potencia do trafo contra a energia de cada janela:
 *        esquerda [T, T+30)    8,422 MWh   · vence em 20,4% dos casos
 *        CENTRO   [T-15, T+15) 3,028 MWh   · vence em 59,5%      <- 2,57x melhor
 *        direita  [T-30, T)    7,792 MWh   · vence em 24,0%
 *   Uma amostra instantanea em T se parece com a media da janela CENTRADA em T; e o que a
 *   medicao mostra, e a propria tag ja dizia: `AnIn30_InstMag_f`, `...$cVal$mag$f` — *instantaneous
 *   magnitude*. Nao ha borda a escolher porque nao ha intervalo integrado.
 *
 * 🔴 A VARREDURA DE 30 MIN NAO TINHA RESOLVIDO, e a razao vale para a proxima vez: deslocar de
 *   balde em balde compara em passos do MESMO tamanho da duvida. Desloc -1 deu 8,646 MWh e desloc
 *   0 deu 8,969 — 4% de diferenca, dentro do ruido, enquanto +-2 saltavam para 19. Empate assim
 *   NAO significa "os dois servem": significa que a resposta esta ENTRE eles, e que a referencia
 *   precisa ser mais fina que a ambiguidade.
 *
 * ⚠️ CONSEQUENCIA PARA QUEM SOMAR ENERGIA: amostra a cada 30 min nao integra. `p x 0,5 h` e uma
 *   aproximacao — sobra ~3,9% de erro medio contra o medidor —, e o pico diario e o maior valor
 *   AMOSTRADO, que subestima o pico real. Para energia, a fonte continua sendo o medidor.
 *
 * 🔴 A SERIE DE 5 MIN DO HISTORIADOR DA SE (lote trafo-ied, 06/10/2026): as planilhas da pasta IED/04T1 e IED/04T2
 *   (`<id>_01.01 A 05.10.xlsx` no scada-raw) trazem as MESMAS tags a cada 5 min, de 01/05/2025 em diante. Leitura,
 *   identificacao do trafo e trechos congelados: lib-trafo-ied.js. A FUSAO, instante a instante e grandeza a grandeza:
 *   o valor da planilha VIVA vence; onde ela esta congelada ou nao tem o instante, fica o export de 30 min. Medido:
 *     - corrente, tensao e potencia ativa sao IGUAIS nas duas fontes nos instantes comuns (guarda abaixo);
 *     - a temperatura do 04T1 no export DIFERE da planilha de jan a set/2026 — mas la a planilha esta congelada (o mesmo
 *       valor de 01/01 ate set), entao fica o export; depois de 18/09 o export esta vazio e a planilha viva preenche;
 *     - a temperatura do 04T2 no export tinha zeros e rampas ate jul/2026 (o "canal com defeito" de 25/08/2026) onde a
 *       planilha esta viva e plausivel: era o EXPORT, nao o sensor. A contagem de implausiveis passa a ser da serie fundida.
 *   Os produtos de 30 e 60 min continuam sendo a amostra no instante (:00 e :30), como antes; o de 5 min (30 dias) e o
 *   diario (pico e media) usam todos os instantes da serie fundida.
 *
 * 🔴 O BANCO DO SUPERVISORIO (lote trafo-db, 22/10/2026): o export de 30 min acabou em 15/10/2026 e nao e mais fonte. O
 *   historico do banco do E3 traz os dois trafos a cada 5 min no zip diario da subestacao (`MRT_AAAA-MM-DD.zip`, tabelas
 *   `MRT_04T1.csv` e `MRT_04T2.csv`, o trafo pelo NOME da tabela, que e o caminho `SE_MRT.[04T1]` do dicionario de pontos),
 *   no cofre (`backup-dados-scada`, prefixo `SCADA_DB/saida/`), com as MESMAS tags. So entra a extracao da media da reta
 *   (`lib-scada-db.js`, METODOS_ACEITOS). A FUSAO: o banco vence o export e a planilha no mesmo instante e grandeza; onde
 *   ele nao tem valor (o tap do 04T1 ate nov/2025, as temperaturas do 04T2 ate jan/2026), fica o que havia. Medido em
 *   22/10/2026 nos dias em comum (96 dias do banco contra a copia do export):
 *     - tensao: 0,01 a 0,07 % de diferenca; temperatura: 0,04 a 0,35 °C; tap igual e sempre inteiro;
 *     - corrente e potencia: 1 a 3 % na mediana a 5 min — o banco e a MEDIA dos 5 min a partir do rotulo, o export a amostra
 *       no instante; nas horas de nuvem a amostra pula e a media nao.
 *   Por isso, nos instantes do banco, os produtos de 30 e 60 min sao a MEDIA dos valores de 5 min do balde, nao a amostra.
 *   ⚠️ A GUARDA do banco e de ESCALA (tensao e corrente contra o export nos instantes comuns), nao de identidade: a carga se
 *   divide quase meio a meio e nenhuma das duas grandezas separa o 04T1 do 04T2. A identidade e documental (o nome da tabela).
 *
 * Env: a credencial pela lib-conteiner (DADOS_STORAGE, ou o OIDC do job) · RAW_CONTAINER=scada-raw · OUT_CONTAINER=dados · DB_CONTAINER=backup-dados-scada
 *      LOCAL_DIR / LOCAL_OUT_DIR / LOCAL_DB_DIR (a pasta `saida` com AAAA-MM/MRT_*.zip) para ensaio sem segredo; SEM_DB=1 sem o banco.
 */
const zlib = require('zlib');
const IED = require('./lib-trafo-ied.js');
const DB = require('./lib-scada-db.js');
const { entradas } = require('./lib-zip.js');
const DB_CONTAINER = process.env.DB_CONTAINER || 'backup-dados-scada';
// a guarda de ESCALA do banco, nos instantes comuns com o export (medido 22/10/2026: tensao 0,01-0,07 % e corrente 1-4 % de
// diferenca relativa mediana; kV no lugar de V, ou A no lugar de kA, daria 1000x). Folga de 10x sobre o medido.
const DB_TOL = { v1ab: 0.01, i1a: 0.4 };

const RAW_CONTAINER = process.env.RAW_CONTAINER || 'scada-raw';
const OUT_CONTAINER = process.env.OUT_CONTAINER || 'dados';
const CARIMBO = /Trafo_(\d{8})_(\d{6})\.csv$/i;      // em QUALQUER posicao: o blob vem prefixado
const TRAFOS = ['04T1', '04T2'];

// As janelas saem do MESMO teto de ~8.700 linhas que dimensiona os blobs do MUST e do comparativo.
const RESOLUCOES = [{ min: 30, dias: 180 }, { min: 60, dias: 365 }];
const DIAS_5MIN = 30;                                 // a serie de 5 min do historiador: o mesmo teto de ~8.700 linhas
/* a guarda de identidade da planilha: nos instantes comuns, |dif| mediana contra o export abaixo disto. A CONTA: o export
   publica 2 casas (A, kV, MW) e a planilha o valor cheio, entao o arredondamento sozinho da ate 0,005; medido 0,003 nos
   17,4 mil instantes comuns. 0,05 e 10x o arredondamento, e fica 15x abaixo do que separa os dois trafos com a carga quase
   igual (~0,75 A no lado de 230 kV a 0,3 MVA de diferenca). Menos de MIN_COMUNS instantes comuns: a planilha nao se
   confere, e NAO entra (registrada no log) */
const TOL_CONCORDA = 0.05;
const MIN_COMUNS = 100;

const num = (v) => {
  const s = String(v == null ? '' : v).trim().replace(',', '.');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
};
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const media = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
// 🔴 maximo e minimo por laco: o espalhamento no Math.max passa cada elemento como argumento e estoura a pilha com a serie inteira
//   (~123 mil instantes em 21/11/2026: "Maximum call stack size exceeded", o trafo parou de publicar em 20/11)
const maxA = (a) => a.reduce((m, x) => (x > m ? x : m), -Infinity);
const minA = (a) => a.reduce((m, x) => (x < m ? x : m), Infinity);

// ---------- carimbo de tempo ------------------------------------------------------------------
// devolve o epoch em ms de Brasilia (UTC-3). Aceita as duas formas e so elas.
function epoch(s) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) + 3 * 3600e3;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + 3 * 3600e3;
  return null;
}
const iso = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const diaDe = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);

// ---------- quais colunas queremos -------------------------------------------------------------
// chave publicada -> pedaco que identifica a grandeza na tag, sem o grupo e sem o prefixo do trafo
const GRANDEZAS = {
  i1a: 'CMMXU1_A_phsA', i1b: 'CMMXU1_A_phsB', i1c: 'CMMXU1_A_phsC',   // 230 kV
  i2a: 'CMMXU2_A_phsA', i2b: 'CMMXU2_A_phsB', i2c: 'CMMXU2_A_phsC',   // 34,5 kV · enrolamento 1
  i3a: 'CMMXU3_A_phsA', i3b: 'CMMXU3_A_phsB', i3c: 'CMMXU3_A_phsC',   // 34,5 kV · enrolamento 2
  v1ab: 'VMMXU1_PPV_phsAB', v1bc: 'VMMXU1_PPV_phsBC', v1ca: 'VMMXU1_PPV_phsCA',
  v2ab: 'VMMXU2_PPV_phsAB', v2bc: 'VMMXU2_PPV_phsBC', v2ca: 'VMMXU2_PPV_phsCA',
  v3ab: 'VMMXU3_PPV_phsAB', v3bc: 'VMMXU3_PPV_phsBC', v3ca: 'VMMXU3_PPV_phsCA',
  p: 'CVMMXN1_Watt', q: 'CVMMXN1_VolAmpr', s: 'CVMMXN1_VolAmp', fp: 'CVMMXN1_PwrFact',
  // Nomes da LISTA DE PONTOS oficial da SE (ETX-24007-LP-HV-R1, aba "Lista de Pontos"), que e o
  // que resolveu as analogicas — o CSV do supervisorio nao as identifica.
  t_oleo: 'AnIn30_InstMag_f',       // TEMPERATURA OLEO TRANSFORMADOR · °C
  t_oleo_cdc: 'AnIn31_InstMag_f',   // TEMPERATURA OLEO CDC (comutador sob carga) · °C
  t_enrol: 'AnIn32_InstMag_f',      // TEMPERATURA ENROLAMENTO · °C
  tap: 'AnIn16_InstMag_f',          // POSICAO TAP · sem unidade
};
const TEMPS = ['t_oleo', 't_oleo_cdc', 't_enrol'];

// ---------- a PLACA -----------------------------------------------------------------------
// Folha de dados do fabricante para o complexo. A regra do equipamento mora no PIPELINE, e nao no JSONata de cada painel: e a
// mesma razao pela qual a interpretacao da norma do oleo mora no gen-oleo. Desde o lote fonte-trafo-way2 (19/10/2026) ela mora na
// lib-trafo-way2.js, que tambem publica o lado de 230 kV pelo medidor: uma escrita so para os dois geradores.
const { PLACA } = require('./lib-trafo-way2.js');
const NOMINAL = PLACA.potencia_at_mva.onaf2;   // o % publicado usa a plena, com os estagios no meta
// Piso de PLAUSIBILIDADE, deliberadamente conservador. Nao e limiar de alarme nem corta dado: so
// serve para CONTAR leitura que nenhuma das tres grandezas pode ter num transformador em Mauriti
// — nem o oleo, nem o enrolamento, nem o ambiente da regiao chegam a 10 °C. Escolhido abaixo de
// qualquer valor defensavel justamente para que a contagem seja indiscutivel.
const IMPLAUSIVEL = 10;

// ---------- entrada ---------------------------------------------------------------------------
/* As planilhas do historiador (~35 MB cada, 11 hoje) e os CSV do supervisorio nao mudam depois de gravados: pela copia em disco da execucao
   anterior (lib-cache-blob: etag, tamanho e MD5 da listagem), so o arquivo novo vem pela rede. Medido em 24/10/2026 pelo registro de leituras
   do storage: ~360 MB por execucao, sempre as mesmas planilhas. Sem CACHE_BLOB_DIR nada muda */
let CACHE_RAW = null;
async function listaArquivos() {
  if (process.env.LOCAL_DIR) {
    const fs = require('fs'), path = require('path');
    const ns = fs.readdirSync(process.env.LOCAL_DIR).sort();
    const csvs = ns.filter((n) => CARIMBO.test(n))
      .map((n) => ({ nome: n, ler: async () => fs.readFileSync(path.join(process.env.LOCAL_DIR, n)) }));
    csvs.ied = ns.filter((n) => IED.ARQ_IED.test(n))
      .map((n) => ({ nome: n, ler: async () => fs.readFileSync(path.join(process.env.LOCAL_DIR, n)) }));
    return csvs;
  }
  const c = require('./lib-conteiner').conteiner(RAW_CONTAINER);   // a chave ou o OIDC do job (lib-conteiner)
  const out = []; let total = 0;
  out.ied = [];
  CACHE_RAW = require('./lib-cache-blob').abre(RAW_CONTAINER);
  for await (const b of c.listBlobsFlat()) {
    total++;
    if (IED.ARQ_IED.test(b.name)) { out.ied.push({ nome: b.name, bytes: b.properties.contentLength || 0,
      ler: async () => CACHE_RAW.baixa(c, b) }); continue; }
    if (!CARIMBO.test(b.name)) continue;
    out.push({ nome: b.name, bytes: b.properties.contentLength || 0,
      ler: async () => CACHE_RAW.baixa(c, b) });
  }
  // 🔴 a guarda diz o TOTAL, nao so o casado: "0 candidatos" sem denominador ja me fez concluir
  // que um arquivo nao existia quando o padrao e que estava errado.
  if (!out.length) throw new Error('nenhum Trafo_<data>_<hora>.csv em "' + RAW_CONTAINER
    + '" — 0 de ' + total + ' blob(s). A ponte SharePoint->blob esta copiando?');
  // ordena pelo CARIMBO do arquivo, nunca pelo nome inteiro: o prefixo e o id do item do
  // SharePoint, e ordenar por ele ordena por ordem de upload, que nao e ordem de conteudo.
  out.sort((a, b) => {
    const ma = a.nome.match(CARIMBO), mb = b.nome.match(CARIMBO);
    return (ma[1] + ma[2]) < (mb[1] + mb[2]) ? -1 : 1;
  });
  console.log('  container "' + RAW_CONTAINER + '": ' + total + ' blob(s) · '
    + out.length + ' arquivo(s) de trafo · '
    + Math.round(out.reduce((s, x) => s + x.bytes, 0) / 1048576) + ' MB · planilhas do historiador: ' + out.ied.length);
  return out;
}

// ---------- um arquivo ------------------------------------------------------------------------
function leArquivo(buf, nome) {
  const txt = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf)
    .toString('utf8').replace(/^﻿/, '');
  const L = txt.split(/\r?\n/).filter((x) => x.length);
  if (L.length < 2) return { linhas: [], mapa: {}, recusadas: 0 };
  const cab = L[0].split(';').map((x) => x.trim());

  // candidatas por (trafo, grandeza) — QUALQUER grupo
  const cand = new Map();
  cab.forEach((c, i) => {
    for (const t of TRAFOS) {
      if (!c.includes(t)) continue;
      for (const [chave, pedaco] of Object.entries(GRANDEZAS)) {
        if (IED.casa(c, pedaco)) {
          const k = t + '|' + chave;
          if (!cand.has(k)) cand.set(k, []);
          cand.get(k).push(i);
        }
      }
    }
  });

  const corpo = [];
  let recusadas = 0;
  for (let k = 1; k < L.length; k++) {
    const p = L[k].split(';');
    const ms = epoch(p[0]);
    if (ms == null) { recusadas++; continue; }
    corpo.push({ ms, p });
  }

  // 🔴 escolhe, para cada (trafo, grandeza), a coluna que TEM dado neste arquivo
  const mapa = {};
  for (const [k, idxs] of cand) {
    let melhor = null, melhorN = 0;
    for (const i of idxs) {
      let n = 0;
      for (const l of corpo) if (num(l.p[i]) != null) n++;
      if (n > melhorN) { melhorN = n; melhor = i; }
    }
    if (melhorN) mapa[k] = melhor;
  }
  // 🔴 NOMEIA o que faltou. "48/52" nao permite decidir nada: a serie so fica furada se o que
  // falta for coluna que importa, e um arquivo diario sem as temperaturas congela a serie de
  // temperatura no ultimo despejo — em silencio, porque as outras 48 continuam chegando.
  const esperadas = [];
  for (const t of TRAFOS) for (const k of Object.keys(GRANDEZAS)) esperadas.push(t + '|' + k);
  const faltam = esperadas.filter((k) => mapa[k] == null);
  console.log('    ' + nome.split('/').pop() + ': ' + corpo.length + ' linha(s) · '
    + Object.keys(mapa).length + '/' + esperadas.length + ' colunas com dado'
    + (faltam.length ? ' · SEM: ' + faltam.join(' ') : '')
    + (recusadas ? ' · ' + recusadas + ' linha(s) com carimbo irreconhecivel' : ''));
  return { linhas: corpo, mapa, recusadas };
}

// ---------- guardas de identidade --------------------------------------------------------------
// Confirmam, do proprio dado, que o ponto 1 e a ALTA e que as unidades sao kV/A/MVA. Se o export
// trocar de layout, o job fica VERMELHO em vez de publicar corrente de 34,5 kV chamada de 230 kV.
// ---------- o banco do supervisorio (lote trafo-db, 22/10/2026) ---------------------------------------
// os zips MRT do cofre (o mais novo de cada dia, `DB.escolhe`), ou da pasta local no ensaio. Dia de hoje nao entra (parcial).
async function listaZipsDb() {
  if (/^(1|sim|true)$/i.test(process.env.SEM_DB || '')) return [];
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  if (process.env.LOCAL_DB_DIR) {
    const fs = require('fs'), path = require('path');
    const raiz = process.env.LOCAL_DB_DIR, nomes = [];
    for (const m of fs.readdirSync(raiz)) if (/^\d{4}-\d{2}$/.test(m)) for (const f of fs.readdirSync(path.join(raiz, m))) nomes.push(DB.PREFIXO + m + '/' + f);
    return [...DB.escolhe(nomes)].filter(([d]) => d < hoje)
      .map(([dia, nome]) => ({ dia, nome, ler: async () => fs.readFileSync(path.join(raiz, nome.slice(DB.PREFIXO.length))) }));
  }
  const cont = require('./lib-conteiner').conteiner(DB_CONTAINER);
  const itens = new Map();
  for await (const b of cont.listBlobsFlat({ prefix: DB.PREFIXO })) itens.set(b.name, b);
  const esc = [...DB.escolhe([...itens.keys()])].filter(([d]) => d < hoje);
  console.log('  banco "' + DB_CONTAINER + '/' + DB.PREFIXO + '": ' + esc.length + ' dia(s) com zip MRT'
    + (esc.length ? ' · ' + esc[0][0] + ' a ' + esc[esc.length - 1][0] : ''));
  const cache = require('./lib-cache-blob').abre(DB_CONTAINER);
  return esc.map(([dia, nome]) => ({ dia, nome, ler: () => cache.baixa(cont, itens.get(nome)) }));
}

// um zip MRT -> { aceito, metodo, linhas: { '04T1': [{ ms, v: { chave: valor } }], '04T2': [...] } }. O trafo vem do NOME da
// tabela; a grandeza, da tag com fronteira (`IED.casa`); entre colunas candidatas vale a que tem mais valor. Linha de outro dia
// estoura: o zip de um dia nao pode trazer o vizinho calado.
// o banco escreve ponto decimal e, em valor pequeno, notacao cientifica (`1.2e-05`), que o `num` do export recusa
const numDb = (v) => { const t = String(v == null ? '' : v).trim(); if (!t) return null; const n = Number(t); return isFinite(n) ? n : null; };
function leTrafoDb(buf, dia, nome) {
  const ent = new Map(entradas(buf, nome).map((e) => [e.nome.split('/').pop(), e.dados]));
  const m = ent.get('metodo.txt');
  const metodo = m ? m.toString('utf8').replace(/^﻿/, '').trim() : null;
  const out = { aceito: DB.METODOS_ACEITOS.includes(metodo), metodo, linhas: {} };
  if (!out.aceito) return out;
  for (const t of TRAFOS) {
    const b = ent.get('MRT_' + t + '.csv');
    if (!b) continue;
    const L = b.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter((x) => x.length);
    if (L.length < 2) continue;
    const cab = L[0].split(';').map((x) => x.trim());
    const corpo = L.slice(1).map((l) => l.split(';'));
    const col = {};
    for (const [chave, pedaco] of Object.entries(GRANDEZAS)) {
      let melhor = null, mn = 0;
      cab.forEach((c, j) => {
        if (j === 0 || !IED.casa(c, pedaco)) return;
        const n = corpo.reduce((s, p) => s + (numDb(p[j]) != null ? 1 : 0), 0);
        if (n > mn) { mn = n; melhor = j; }
      });
      if (melhor != null) col[chave] = melhor;
    }
    out.linhas[t] = corpo.map((p) => {
      const ms = epoch(p[0]);
      if (ms == null) return null;
      if (diaDe(ms) !== dia) throw new Error(nome + '/MRT_' + t + '.csv: linha de ' + diaDe(ms) + ' no zip de ' + dia);
      const v = {};
      for (const [chave, j] of Object.entries(col)) { const x = numDb(p[j]); if (x != null) v[chave] = x; }
      return { ms, v };
    }).filter(Boolean);
  }
  return out;
}

function confereFisica(serie) {
  for (const t of TRAFOS) {
    const cheias = serie.filter((r) => r[t] && r[t].s != null && r[t].i1a != null && r[t].v1ab != null);
    if (cheias.length < 100) throw new Error('trafo ' + t + ': so ' + cheias.length
      + ' instante(s) com S, I1 e V1 — nao da para conferir a identificacao dos pontos');
    // decil superior de carga: e onde a relacao vale, porque a vazio S e dominado por reativo
    const ord = cheias.slice().sort((a, b) => b[t].s - a[t].s).slice(0, Math.floor(cheias.length / 10));
    const erros = [], fps = [];
    for (const r of ord) {
      const o = r[t];
      const v = media([o.v1ab, o.v1bc, o.v1ca].filter((x) => x != null));
      const i = media([o.i1a, o.i1b, o.i1c].filter((x) => x != null));
      if (v == null || i == null || !o.s) continue;
      erros.push(Math.abs(Math.sqrt(3) * v * i / 1000 - o.s) / o.s);
      if (o.fp != null) fps.push(Math.abs(o.fp));
    }
    const err = media(erros);
    const fp = media(fps);
    console.log('  guarda ' + t + ': raiz(3)xV1xI1 contra S no decil de maior carga -> erro medio '
      + (err * 100).toFixed(1) + '% · |FP| medio ' + (fp == null ? '-' : fp.toFixed(3)));
    if (!(err < 0.12)) throw new Error('trafo ' + t + ': raiz(3)xV1xI1 diverge de S em '
      + (err * 100).toFixed(1) + '% no decil de maior carga. O ponto de medicao 1 deixou de ser a '
      + 'alta tensao, ou a unidade mudou — NAO publicar rotulo de 230 kV sobre isso.');
    if (fp != null && !(fp > 0.85)) throw new Error('trafo ' + t + ': |FP| medio de ' + fp.toFixed(3)
      + ' no decil de maior carga. Sob carga alta o fator de potencia tem de estar perto de 1; '
      + 'abaixo disso a coluna nao e cos(fi) e nao pode ser publicada como tal.');

    // CARREGAMENTO contra os TRES estagios de ventilacao. Nao aborta — e informacao, nao defeito —
    // mas fica visivel no log, porque o mesmo MVA muda de significado conforme o estagio: passar
    // de ONAN ou de ONAF1 quer dizer que os ventiladores TEM de estar ligados naquela hora.
    const ss = serie.map((r) => (r[t] || {}).s).filter((x) => x != null);
    if (ss.length) {
      const mx = maxA(ss);
      const est = Object.entries(PLACA.potencia_at_mva)
        .map(([n, v]) => n.toUpperCase() + ' ' + ((mx / v) * 100).toFixed(1) + '%').join(' · ');
      console.log('  carga ' + t + ': maximo ' + mx.toFixed(1) + ' MVA -> ' + est);
      if (mx > PLACA.potencia_at_mva.onaf2) {
        console.log('  ⚠️ ' + t + ' passou da potencia PLENA de ' + PLACA.potencia_at_mva.onaf2 + ' MVA');
      }
    }

    // TEMPERATURA: a grandeza foi confirmada pela operacao, entao a faixa vira guarda. Ela nao
    // diz qual sensor e qual — diz que continua sendo temperatura. Se a escala do transdutor
    // mudar (4-20 mA reescalado, por exemplo), o job fica vermelho em vez de publicar "1.480
    // graus" com rotulo certo.
    for (const k of TEMPS) {
      const vs = serie.map((r) => (r[t] || {})[k]).filter((x) => x != null);
      if (!vs.length) { console.log('  guarda ' + t + ' ' + k + ': sem dado'); continue; }
      const mx = maxA(vs), mn = minA(vs);
      // 🔴 histograma da PONTA BAIXA. O filtro de zero exato nao basta: leituras de 0,04 °C
      // passam e sao tao impossiveis quanto o zero. Em vez de inventar um piso, mede-se onde o
      // dado se separa — se ha um vao entre o amontoado do sensor mudo e o dado de verdade,
      // qualquer piso dentro do vao e defensavel, e o numero sai da medicao.
      const faixas = [0, 2, 5, 10, 15, 20, 25];
      const h = faixas.map((f, n) => {
        const ate = faixas[n + 1] == null ? Infinity : faixas[n + 1];
        return f + '-' + (ate === Infinity ? '+' : ate) + ':' + vs.filter((v) => v >= f && v < ate).length;
      });
      console.log('  guarda ' + t + ' ' + k + ': ' + mn.toFixed(2) + ' a ' + mx.toFixed(1)
        + ' °C · mediana ' + media(vs).toFixed(1) + ' · ponta baixa ' + h.join(' '));
      if (mx > 130 || mn < -10) throw new Error('trafo ' + t + ' ' + k + ': faixa de ' + mn.toFixed(1)
        + ' a ' + mx.toFixed(1) + ' fora do que uma temperatura de transformador pode ser. '
        + 'A escala do transdutor mudou — nao publicar como °C.');
    }
  }
}

// ---------- saida -------------------------------------------------------------------------------
/* 🔴 lote fonte-trafo-way2 (19/10/2026): este gerador passa a publicar a COPIA DO SUPERVISORIO, com nome proprio
   (`trafo_scada_<res>.json`). Os nomes `trafo_<res>.json`, que as telas leem, sao do gen-trafo-way2.js: lado de 230 kV pelo medidor
   de faturamento, e daqui so as grandezas que o medidor nao tem (temperaturas, comutador, 34,5 kV). O nome se troca AQUI, num lugar
   so, para cada chamada abaixo continuar dizendo qual passo grava. */
const nomeDaCopia = (nome) => nome.replace(/^trafo_/, 'trafo_scada_');
async function grava(nome, obj) {
  nome = nomeDaCopia(nome);
  obj = Object.assign({ copia_do_supervisorio: 'lado de 230 kV, temperaturas, comutador e 34,5 kV como o supervisório da subestação os exporta; '
    + 'as telas leem trafo_<passo>.json, com o lado de 230 kV pelo medidor de faturamento' }, obj);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj)));
  if (process.env.LOCAL_OUT_DIR) {
    require('fs').writeFileSync(require('path').join(process.env.LOCAL_OUT_DIR, nome), gz);
    return gz.length;
  }
  const c = require('./lib-conteiner').conteiner(OUT_CONTAINER);   // sem createIfNotExists: o `dados` existe, e criar conteiner nao e papel do gerador
  await c.getBlockBlobClient(nome).upload(gz, gz.length, { blobHTTPHeaders: {
    blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
  return gz.length;
}

// ---------- principal ---------------------------------------------------------------------------
(async () => {
  const arqs = await listaArquivos();

  // mescla por carimbo de tempo; o arquivo mais NOVO vence, porque vem depois na ordem
  const porMs = new Map();
  let recusadasTotal = 0;
  const ruins = {};                      // (trafo|grandeza) -> leituras abaixo do piso de plausibilidade
  for (const a of arqs) {
    const { linhas, mapa, recusadas } = leArquivo(await a.ler(), a.nome);
    recusadasTotal += recusadas;
    for (const l of linhas) {
      const reg = porMs.get(l.ms) || { ms: l.ms };
      for (const t of TRAFOS) {
        const o = reg[t] || {};
        for (const chave of Object.keys(GRANDEZAS)) {
          const j = mapa[t + '|' + chave];
          if (j == null) continue;
          const v = num(l.p[j]);
          // 🔴 A LEITURA IMPLAUSIVEL FICA, e e CONTADA. Filtrar esconderia a prova.
          // Medido em 25/08/2026: o canal de temperatura do 04T2 tem 43% da serie abaixo de 25 °C
          // com distribuicao UNIFORME (~1.240 leituras em cada faixa de 5 °C, ate 0,01 °C).
          // Temperatura se agrupa; distribuicao chata assim e um canal descendo em rampa ate zero
          // e voltando — defeito sistematico do sensor, nao dia frio. Um filtro deixaria a curva
          // lisa e o defeito invisivel; publicando, a rampa aparece na tela e se reconhece de
          // relance. O que o blob acrescenta e a CONTAGEM, para o painel poder dizer que aquele
          // canal nao esta medindo em vez de desenhar uma media que nao significa nada.
          if (v != null) o[chave] = v;
        }
        if (Object.keys(o).length) reg[t] = o;
      }
      porMs.set(l.ms, reg);
    }
  }
  // ---- a serie de 5 min do historiador, por trafo: le, tira os trechos congelados, confere contra o export, funde ----
  const XLSX = arqs.ied.length ? require('xlsx') : null;
  const ied = { '04T1': new Map(), '04T2': new Map() };
  /* 🔴 A ORDEM DAS COPIAS: a mesma planilha chega mais de uma vez (o fluxo grava `<id do item>_<nome>`). Le-se em ordem
     NUMERICA do id, e a de id maior (a mais nova no SharePoint) vence no mesmo instante — nunca a ordem alfabetica do
     nome, em que '1000_' viria antes de '201_' */
  const idDe = (n) => { const m = String(n).split('/').pop().match(/^(\d+)_/); return m ? Number(m[1]) : -1; };
  arqs.ied.sort((x, y) => idDe(x.nome) - idDe(y.nome) || (x.nome < y.nome ? -1 : 1));
  for (const a of arqs.ied) {
    const r = IED.leIed(XLSX, await a.ler(), a.nome);
    if (!r) { console.log('    ' + a.nome.split('/').pop() + ': nao e planilha do historiador do trafo (sem DataHora ou sem tag UCT/URT) — ignorada'); continue; }
    for (const l of r.linhas) { const o = ied[r.trafo].get(l.ms) || ied[r.trafo].set(l.ms, {}).get(l.ms); Object.assign(o, l.v); }
    console.log('    ' + a.nome.split('/').pop() + ': ' + r.trafo + ' · ' + r.lado + ' kV · ' + r.linhas.length + ' instante(s)'
      + (r.linhas.length ? ' · ' + iso(r.linhas[0].ms) + ' a ' + iso(r.linhas[r.linhas.length - 1].ms) : '')
      + (r.recusadas ? ' · ' + r.recusadas + ' linha(s) sem carimbo' : ''));
  }
  if (CACHE_RAW) { CACHE_RAW.poda(); CACHE_RAW.resumo(); }   // so fica no disco o bruto que esta execucao leu
  const congelados = {}, historiador = {};
  for (const t of TRAFOS) {
    if (!ied[t].size) continue;
    const tir = IED.tiraCongelados(ied[t], Object.keys(IED.GRANDEZAS_IED));
    for (const [k, n] of Object.entries(tir)) congelados[t + '|' + k] = n;
    let semConferir = false;
    // 🔴 GUARDA DE IDENTIDADE: nos instantes comuns, a planilha e o export tem de dar o MESMO numero (sao a mesma tag no
    //    mesmo historiador). Se a pasta de um trafo trouxer o outro, ou a escala mudar, o job fica vermelho
    for (const k of ['i1a', 'v1ab', 'p']) {
      const d = [];
      for (const [ms, o] of ied[t]) { const e = (porMs.get(ms) || {})[t]; if (o[k] != null && e && e[k] != null) d.push(Math.abs(o[k] - e[k])); }
      if (d.length < MIN_COMUNS) { console.log('  guarda ' + t + ' ' + k + ': so ' + d.length + ' instante(s) comuns com o export — a planilha deste trafo NAO entra'); semConferir = true; continue; }
      d.sort((x, y) => x - y);
      const m = d[d.length >> 1];
      console.log('  guarda ' + t + ' ' + k + ': planilha x export em ' + d.length + ' instantes comuns, |dif| mediana ' + m.toFixed(3));
      if (!(m < TOL_CONCORDA)) throw new Error('trafo ' + t + ' ' + k + ': a planilha do historiador difere do export (|dif| mediana '
        + m.toFixed(3) + ' em ' + d.length + ' instantes). Arquivo de outro trafo, ou escala trocada — NAO fundir.');
    }
    if (semConferir) { ied[t] = new Map(); continue; }
    const vivos = [...ied[t].entries()].filter(([, o]) => Object.keys(o).length).map(([ms]) => ms).sort((a, b) => a - b);
    if (vivos.length) historiador[t] = { de: iso(vivos[0]), ate: iso(vivos[vivos.length - 1]) };
  }
  for (const [k, n] of Object.entries(congelados)) console.log('  CONGELADO: ' + k + ' -> ' + n + ' instante(s) de 5 min tirados (mais de 24 h com o mesmo valor)');
  // a FUSAO: a planilha viva vence o export no mesmo instante e grandeza; o resto do export fica
  let fundidos = 0;
  for (const t of TRAFOS) for (const [ms, o] of ied[t]) {
    if (!Object.keys(o).length) continue;
    const reg = porMs.get(ms) || porMs.set(ms, { ms }).get(ms);
    reg[t] = Object.assign(reg[t] || {}, o); fundidos += 1;
  }
  // ---- o BANCO do supervisorio (lote trafo-db): le, confere a ESCALA contra o que ja havia, e vence no mesmo instante ----
  const banco = { '04T1': new Map(), '04T2': new Map() };
  const bancoVelho = [];
  for (const z of await listaZipsDb()) {
    const r = leTrafoDb(await z.ler(), z.dia, z.nome);
    if (!r.aceito) { bancoVelho.push(z.dia); continue; }
    for (const t of TRAFOS) for (const l of (r.linhas[t] || [])) if (Object.keys(l.v).length) banco[t].set(l.ms, l.v);
  }
  if (bancoVelho.length) console.log('  banco: ' + bancoVelho.length + ' dia(s) ainda pela extracao antiga (sem metodo.txt da reta), fora · '
    + bancoVelho[0] + ' a ' + bancoVelho[bancoVelho.length - 1]);
  const banco5 = {};
  for (const t of TRAFOS) {
    if (!banco[t].size) continue;
    for (const [k, tol] of Object.entries(DB_TOL)) {
      const d = [];
      for (const [ms, o] of banco[t]) { const e = (porMs.get(ms) || {})[t]; if (o[k] != null && e && e[k] != null && Math.abs(e[k]) > 1) d.push(Math.abs(o[k] - e[k]) / Math.abs(e[k])); }
      if (d.length < MIN_COMUNS) { console.log('  guarda banco ' + t + ' ' + k + ': so ' + d.length + ' instante(s) comuns — sem conferencia de escala (a identidade e o nome da tabela)'); continue; }
      d.sort((x, y) => x - y);
      const m = d[d.length >> 1];
      console.log('  guarda banco ' + t + ' ' + k + ': banco x anterior em ' + d.length + ' instantes comuns, diferenca relativa mediana ' + (m * 100).toFixed(2) + '%');
      if (!(m < tol)) throw new Error('trafo ' + t + ' ' + k + ': o banco difere do que havia em ' + (m * 100).toFixed(1) + '% (mediana, '
        + d.length + ' instantes; folga ' + (tol * 100) + '%). Escala ou unidade trocada — NAO fundir.');
    }
    const ms = [...banco[t].keys()].sort((a, b) => a - b);
    banco5[t] = { de: iso(ms[0]), ate: iso(ms[ms.length - 1]) };
    for (const [m, o] of banco[t]) {
      const reg = porMs.get(m) || porMs.set(m, { ms: m }).get(m);
      reg[t] = Object.assign(reg[t] || {}, o);
      reg.db = true;   // o instante e MEDIA de 5 min: entra nos baldes de 30 e 60 min (abaixo), nao so a grade
    }
    console.log('  banco ' + t + ': ' + banco[t].size + ' instante(s) de 5 min · ' + banco5[t].de + ' a ' + banco5[t].ate);
  }
  const serie = [...porMs.values()].sort((a, b) => a.ms - b.ms);
  if (!serie.length) throw new Error('nenhuma linha aproveitada de ' + arqs.length + ' arquivo(s)');
  // 🔴 A LEITURA IMPLAUSIVEL FICA, e e CONTADA — agora na serie FUNDIDA (a planilha viva substituiu os zeros do export)
  for (const r of serie) for (const t of TRAFOS) for (const k of TEMPS) {
    const v = (r[t] || {})[k];
    if (v != null && v < IMPLAUSIVEL) ruins[t + '|' + k] = (ruins[t + '|' + k] || 0) + 1;
  }
  const ied5 = serie.filter((r) => r.ms % 1800000 !== 0).length;
  console.log('  fusao: ' + fundidos + ' instante(s) da planilha · ' + ied5 + ' fora da grade de 30 min');
  for (const [k, n] of Object.entries(ruins)) console.log('  IMPLAUSIVEL: ' + k + ' -> ' + n
    + ' leitura(s) abaixo de ' + IMPLAUSIVEL + ' °C (' + ((n / serie.length) * 100).toFixed(1)
    + '% da serie) — o canal nao esta medindo nessas horas');
  console.log('  serie mesclada: ' + serie.length + ' instante(s) · '
    + iso(serie[0].ms) + ' a ' + iso(serie[serie.length - 1].ms)
    + (recusadasTotal ? ' · ' + recusadasTotal + ' linha(s) recusadas por carimbo' : ''));

  confereFisica(serie);

  // ---- arquivos por resolucao ----------------------------------------------------------------
  const ultimo = serie[serie.length - 1].ms;
  const meta = {
    gerado_em: new Date().toISOString(),
    trafos: TRAFOS,
    // Medido contra o medidor a 5 min: nao ha intervalo integrado, ha amostra pontual.
    rotulo_de_tempo: 'nos dias do banco do supervisório (banco_5min), média dos 5 minutos que começam no rótulo; antes dele, '
      + 'amostra no instante do rótulo',
    passo: 'nos dias do banco do supervisório: 5 min é a média do intervalo, e 30 e 60 min a média dos valores de 5 min do '
      + 'intervalo; antes dele, 30 e 60 min são a amostra do supervisório no instante e 5 min o valor do historiador da '
      + 'subestação, gravado por exceção e interpolado entre registros (trechos de mais de 24 h com o mesmo valor descartados '
      + 'como congelados)',
    energia_derivada: 'p × passo é aproximação — amostra não integra; para energia, use o medidor',
    unidades: { i: 'A', v: 'kV', p: 'MW', q: 'MVAr', s: 'MVA',
      fp: 'modulo de cos(fi), 0..1', t_oleo: '°C', t_oleo_cdc: '°C', t_enrol: '°C', tap: 'degrau' },
    pontos: { 1: 'lado 230 kV', 2: 'lado 1X 34,5 kV', 3: 'lado 2X 34,5 kV' },
    rotulos: { t_oleo: 'temperatura do óleo do transformador',
      t_oleo_cdc: 'temperatura do óleo do comutador sob carga',
      t_enrol: 'temperatura do enrolamento', tap: 'posição do tap' },
    fonte_dos_nomes: 'lista de pontos da subestação',
    placa: PLACA,
    carga_pct_referencia: 'ONAF2 (' + NOMINAL + ' MVA); os estágios ONAN e ONAF1 estão em placa.potencia_at_mva',
    // leituras de 0 °C descartadas por grandeza e por trafo — sensor mudo, nao dia frio
    temperaturas_implausiveis: ruins,
    piso_de_plausibilidade_c: IMPLAUSIVEL,
    congelados_5min: congelados,
    // ate onde a planilha do historiador (5 min) cobre cada trafo; depois disso, so o export de 30 min. Nulo = sem planilha
    historiador_5min: TRAFOS.reduce((o, t) => { o[t] = historiador[t] || null; return o; }, {}),
    // de onde ate onde o banco do supervisorio (media de 5 min) cobre cada trafo (lote trafo-db). Nulo = sem banco
    banco_5min: TRAFOS.reduce((o, t) => { o[t] = banco5[t] || null; return o; }, {}),
  };
  const saidas = [];
  // 30 e 60 min: os instantes da grade de 30 min (amostra no instante, como sempre foi) e, desde o trafo-db, TODOS os do banco:
  // la o valor e a media de 5 min, e a media dos seis de um balde de 30 min e a media do balde, nao uma amostra
  const serie30 = serie.filter((r) => r.ms % 1800000 === 0 || r.db);
  for (const { min, dias } of RESOLUCOES) {
    const corte = ultimo - (dias - 1) * 86400e3;
    const baldes = new Map();
    for (const r of serie30) {
      if (r.ms < corte) continue;
      const b = Math.floor(r.ms / (min * 60e3)) * (min * 60e3);
      if (!baldes.has(b)) baldes.set(b, []);
      baldes.get(b).push(r);
    }
    const linhas = [...baldes.entries()].sort((a, b) => a[0] - b[0]).map(([b, rs]) => {
      const o = { ms: b, t: iso(b) };
      for (const t of TRAFOS) {
        for (const chave of Object.keys(GRANDEZAS)) {
          const vs = rs.map((r) => (r[t] || {})[chave]).filter((x) => x != null);
          if (!vs.length) continue;
          // FP vai em MODULO: a fonte o entrega negativo exportando (ver o cabecalho)
          o[t + '_' + chave] = r2(chave === 'fp' ? media(vs.map(Math.abs)) : media(vs));
        }
        // carregamento em % da potencia PLENA (ONAF2). Os tres estagios vao no meta:
        // o mesmo MVA e 81% de ONAF2 e 125% de ONAN, entao um numero so nao basta para julgar.
        if (o[t + '_s'] != null) o[t + '_carga_pct'] = r2((o[t + '_s'] / NOMINAL) * 100);
      }
      return o;
    });
    const nome = 'trafo_' + min + 'min.json';
    const bytes = await grava(nome, { ...meta, resolucao_min: min,
      janela_dias: new Set(linhas.map((l) => diaDe(l.ms))).size, janela_dias_alvo: dias, serie: linhas });
    saidas.push(nome + ': ' + linhas.length + ' linhas · ' + Math.round(bytes / 1024) + ' KB');
  }

  // ---- 5 min: os ultimos DIAS_5MIN dias da serie fundida, instante a instante (sem tap: a planilha nao o tem) ----------
  {
    const corte = ultimo - (DIAS_5MIN - 1) * 86400e3;
    const linhas = serie.filter((r) => r.ms >= corte).map((r) => {
      const o = { ms: r.ms, t: iso(r.ms) };
      for (const t of TRAFOS) {
        for (const chave of Object.keys(GRANDEZAS)) {
          const v = (r[t] || {})[chave];
          if (v == null) continue;
          o[t + '_' + chave] = r2(chave === 'fp' ? Math.abs(v) : v);
        }
        if (o[t + '_s'] != null) o[t + '_carga_pct'] = r2((o[t + '_s'] / NOMINAL) * 100);
      }
      return o;
    });
    const bytes = await grava('trafo_5min.json', { ...meta, resolucao_min: 5,
      janela_dias: new Set(linhas.map((l) => diaDe(l.ms))).size, janela_dias_alvo: DIAS_5MIN, serie: linhas });
    saidas.push('trafo_5min.json: ' + linhas.length + ' linhas · ' + Math.round(bytes / 1024) + ' KB');
  }

  // ---- diario: a serie inteira, com pico e media ---------------------------------------------
  const porDia = new Map();
  for (const r of serie) {
    const d = diaDe(r.ms);
    if (!porDia.has(d)) porDia.set(d, []);
    porDia.get(d).push(r);
  }
  const diario = [...porDia.entries()].sort().map(([d, rs]) => {
    const o = { dia: d, ms: Date.parse(d + 'T00:00:00Z') + 3 * 3600e3, n: rs.length };
    for (const t of TRAFOS) {
      const s = rs.map((r) => (r[t] || {}).s).filter((x) => x != null);
      const p = rs.map((r) => (r[t] || {}).p).filter((x) => x != null);
      if (s.length) { o[t + '_s_max'] = r2(Math.max(...s)); o[t + '_s_med'] = r2(media(s)); }
      if (s.length) o[t + '_carga_pct_max'] = r2((Math.max(...s) / NOMINAL) * 100);
      if (p.length) { o[t + '_p_max'] = r2(Math.max(...p)); o[t + '_p_med'] = r2(media(p)); }
      // desequilibrio de corrente no lado de 230 kV: (max-min)/media entre as tres fases, em %
      const des = [];
      for (const r of rs) {
        const f = [(r[t] || {}).i1a, (r[t] || {}).i1b, (r[t] || {}).i1c].filter((x) => x != null);
        if (f.length !== 3) continue;
        const m = media(f);
        if (m > 20) des.push(((Math.max(...f) - Math.min(...f)) / m) * 100);   // a vazio nao diz nada
      }
      if (des.length) { o[t + '_deseq_max'] = r2(Math.max(...des)); o[t + '_deseq_med'] = r2(media(des)); }
      // temperatura: o PICO do dia e o que interessa a vida do isolante, e e o que cruza com a
      // pagina de Oleo — a media esconde justamente a hora quente.
      for (const k of TEMPS) {
        const vs = rs.map((r) => (r[t] || {})[k]).filter((x) => x != null);
        if (!vs.length) continue;
        o[t + '_' + k + '_max'] = r2(Math.max(...vs));
        o[t + '_' + k + '_med'] = r2(media(vs));
      }
    }
    return o;
  });
  const bd = await grava('trafo_diario.json', { ...meta, resolucao: 'dia',
    janela_dias: diario.length, serie: diario });
  saidas.push('trafo_diario.json: ' + diario.length + ' dias · ' + Math.round(bd / 1024) + ' KB');

  for (const s of saidas) console.log('  ' + s);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
