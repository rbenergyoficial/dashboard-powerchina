'use strict';
/*
 * gen-sungrow.js — o logger Sungrow (container `sungrow-raw`) vira resumos por dia de cada inversor, PID e eletrocentro.
 *
 * O logger da Sungrow registra a cada 5 minutos o que o export do SCADA traz a cada 30, e mais: codigo de falha, estado
 * de operacao, eficiencia, horarios de partida e parada, o PID de cada eletrocentro e o proprio logger (setpoint do
 * arranjo, inversores na rede, PT100). Cobre as nove usinas: a pasta tem o M2, o M3 e o M4 desde 05/10/2026, e o historico
 * tem os 1.155 inversores desde 12/04/2026 (medido no sg_disp_dia em 19/10/2026). Auditoria e decisoes: livro do pipeline,
 * secao do logger Sungrow (03/10/2026).
 *
 * 🔴 A PASTA NAO E POSICAO. No M1 os grupos de inversores dos TS5 e TS6 estao trocados nas pastas, e o M9/TS1 01-05 esta
 *    na pasta do TS2. Cada inversor foi identificado pelo CONTADOR DE VIDA: no fim do dia ele e IGUAL (a 0,5 kWh) ao
 *    `ENERGIA TOTAL GERADA` do mesmo inversor no export do SCADA. Medido: 594 de 594, sem ambiguidade. A identificacao fica
 *    guardada em `sg_ident.json` e vale para sempre. O export do SCADA parou em 14/10/2026: o inversor que chega numa troca
 *    depois disso assume a POSICAO VAGA do mesmo logger, quando ela e unica (lib-sungrow-disp, posicaoPelaVaga; fonte-inv-logger,
 *    19/10/2026). Inversor que nao casa por nenhuma das duas regras fica fora dos produtos por posicao e e contado em `sem_posicao`.
 * 🔴 INCREMENTAL. O historico tem 3,9 GB de zip e 38 GB de CSV; cada rodada le so os zips novos ou mudados (nome +
 *    tamanho, no manifesto `sg_lidos.json`) e funde no historico interno (`sg_hist.json`). REFAZER=1 relê tudo.
 *    No mesmo inversor-dia vindo de dois zips (a PowerChina renomeia e regrava os lotes), fica o de mais amostras.
 * 🔴 DIA PARCIAL SE PROVA (esquema 2, 03/10/2026): cada inversor-dia diz se o logger viu a janela de geracao nas duas
 *    pontas (`parcial`); a conferencia com o SCADA so compara o dia provado inteiro. O historico de esquema 1 e relido.
 * 🔴 SO O 404 E "PRIMEIRA RODADA". Falha ao ler o historico publicado aborta: regravar sem ele apagaria o acumulado.
 * 🔴 UM LOGGER POR ELETROCENTRO (sg-ts-logger, 01/11/2026). O TS de cada logger sai da potencia (tsDoLogger) e a decisao
 *    persiste no historico; a releitura completa (esquema novo, REFAZER) a LEVA junto. Dois loggers no mesmo eletrocentro com
 *    instantes em comum abortam a rodada antes de gravar: fundidos, um cobriria o outro no arquivo de 5 min acumulado. Na
 *    releitura completa (e no REPARO, para os eletrocentros que ele nomeia), o dia relido SUBSTITUI o dia inteiro no arquivo de 5 min.
 *
 * 🔴 DISPONIBILIDADE (lib-sungrow-disp, 11/10/2026): o estado de cada inversor a cada 5 min vai para um historico proprio
 *    (`sg_disp_hist.json`, interno) e sai `sg_disp_dia.json` (publico: por usina e Complexo, dia a dia) e `sg_disp_inv_dia.json`
 *    (publico: por posicao de inversor, dia a dia, so as meias horas de sol), refeitos do
 *    historico inteiro a cada rodada com a irradiancia do `estacao_logger_30min.json`.
 *
 * 🔴 AS STRINGS E A CURVA DE 5 MIN (lib-sungrow-str, 13/10/2026, PROMOVER sg-logger-str): por eletrocentro sg_str_dia_<k> (o pico e a
 *    razao do dia de cada entrada, 180 dias), sg_str_<k> e sg_curva_<k> (5 min, 7 dias), e sg_str_alarme (sem corrente e fracas pela
 *    lib-strings) e sg_str_entradas (interno). Esquema 7 do historico: a primeira rodada rele todos os zips.
 *
 * 🔴 DE ONDE VEM O ZIP (lote pa-sungrow, 20/10/2026): o fluxo pago do Power Automate copia os zips para o `sungrow-raw`; desde
 *    18/10/2026 a maquina-ponte grava os mesmos zips no cofre (`backup-dados-scada/Sungrow_Logger/Sungrow_dados/<ano>/...`). O
 *    nome do cofre vira o do sungrow-raw e a versao `~AAAAMMDD-HHMMSS` mais nova vale (lib-sungrow-cofre). FONTE escolhe:
 *    `raw` (o sungrow-raw, como sempre), `cofre` (so o cofre: medicao) ou `uniao` (o historico do sungrow-raw e o cofre; no
 *    nome dos dois vale o cofre). Zip RECUSADO pelo cofre (nome fora da forma, mesmo nome em dois anos) nao e lido e deixa a
 *    rodada vermelha depois de gravar. SOMBRA=1 nao gera nada: compara o cofre com o sungrow-raw lote a lote e fica vermelho
 *    se divergirem (CONFERE_BYTES=n baixa n pares do lote mais novo e compara byte a byte).
 *
 * Env: a credencial pela lib-conteiner (a chave ou o OIDC do job) · RAW=sungrow-raw · SCADA_RAW=scada-raw · OUT=dados · REFAZER=1 · FONTE=raw|cofre|uniao
 *      · COFRE=backup-dados-scada · SOMBRA=1 · CONFERE_BYTES=n · VIVO_MIN=120 (lote mais novo que isso nao e julgado na sombra)
 *      ensaio: LOCAL_RAW_DIR (pasta com a mesma arvore M05/TS01/...) · LOCAL_SCADA_DIR · LOCAL_OUT_DIR · LOCAL_INV_SCADA
 *      · LOCAL_RAW_LISTA (recorte da pasta local, um caminho relativo por linha)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const LD = require('./lib-le-dados');   // Fase 2: leitura de `dados` com credencial (o https saiu: era so o leitor do puxa)
const { entradas } = require('./lib-zip.js');
const S = require('./lib-sungrow.js');
const D = require('./lib-sungrow-disp.js');
const SS = require('./lib-sungrow-str.js');
const SD = require('./lib-sungrow-dia.js');   // sungrow-alarme-dia (18/12/2026): o sg_mppt de cada dia
const { casaCru } = require('./lib-inversor-cru.js');

const RAW = process.env.RAW || 'sungrow-raw';
const SCADA_RAW = process.env.SCADA_RAW || 'scada-raw';
const OUT = process.env.OUT || 'dados';
const REFAZER = !!process.env.REFAZER;
/* sungrow-carga-7dias (27/12/2026): RELER_DESDE=AAAA-MM-DD (so no dispatch) rele tambem os zips dos DIAS_5MIN dias a partir da data. Serve ao produto
   novo que so nasce do zip (as grandezas de 5 min): o dia relido se funde ao publicado pelas mesmas regras do zip reenviado. Vazio = rodada normal */
const RELER_DESDE = (process.env.RELER_DESDE || '').trim();
if (RELER_DESDE && !(/^20\d\d-\d\d-\d\d$/.test(RELER_DESDE) && new Date(RELER_DESDE + 'T00:00:00Z').toJSON() && new Date(RELER_DESDE + 'T00:00:00Z').toISOString().slice(0, 10) === RELER_DESDE)) {
  throw new Error('RELER_DESDE "' + RELER_DESDE + '": esperado AAAA-MM-DD'); }
const C = require('./lib-sungrow-cofre.js');
/* custo-sungrow (24/10/2026): os exports do SCADA que a identificacao le (os K_EXPORTS mais novos de cada usina, ~201 MB por rodada,
   medido em 24/10) nao mudam depois de gravados e o export parou em 14/10: a copia em disco da execucao anterior vale (lib-cache-blob,
   etag, tamanho e MD5 da listagem). So o export novo, ou o da busca funda, vem pela rede. Sem CACHE_BLOB_DIR nada muda */
/* custo-saida-pipeline (15/12/2026): a copia do export usado nos ultimos SCADA_RETEM_DIAS dias fica no disco mesmo quando a rodada nao o le.
   A busca funda da primeira rodada do dia com zips novos le 154 a 231 exports antigos (~1 GB), a rodada seguinte nao, e a poda os apagava:
   na manha seguinte (06, 08, 14 e 15/12/2026) vinham de novo pela rede. Sem a variavel, a poda e a de antes */
const CACHE_SC = require('./lib-cache-blob').abre(SCADA_RAW, undefined, { retemDias: Number(process.env.SCADA_RETEM_DIAS) || 0 });
const FONTE = process.env.FONTE || 'raw';
const COFRE = process.env.COFRE || C.COFRE;
if (!['raw', 'cofre', 'uniao'].includes(FONTE)) throw new Error('FONTE "' + FONTE + '" desconhecida (raw, cofre ou uniao)');
const DIAS_5MIN = 7;                                        // a serie de 5 min do PID publicada (o resto vira resumo do dia)
const TOL_VIDA = 0.5;                                       // kWh: contador de vida igual nas duas fontes (medido: 594/594)
const ESQ_HIST = 8;                                         // 2: t0/t1 por inversor-dia e PID sem minutos com tensao; 3: PT100 do eletrocentro;
                                                            // 4: PT100 de 5 min por eletrocentro com o historico inteiro (so relendo se constroi)
                                                            // 5: eletrocentro de 5 min (potencia, capacidade, inversores na rede) e horas fora
                                                            // 6: tensao dos MPPT por inversor-dia, com o historico inteiro
                                                            // 7: as strings e a curva de 5 min do logger (sg-logger-str), com o historico inteiro
                                                            // 8: a energia CC do inversor-dia (ecc, sg-frota-dia), com o historico inteiro
const DIAS_STR = 180;                                       // o sg_frota_dia (o logger guarda ~180 dias)
/* sg-str-historico (18/11/2026), pedido do humano: "nao quero limitacao". O sg_str_dia_<k> (o pico e a razao do dia de cada string) deixa
   de cortar em 180 dias: com o corte ele ja tinha perdido 03/04 a 21/05/2026, que estao no sungrow-raw. ~8 KB por eletrocentro e dia */
const DIAS_STR_DIA = 36500;
const DIAS_MPPT = 30;                                       // a janela do ranking dos MPPT (o arquivo por eletrocentro guarda DIAS_PT)
const MPPT_DIAS_MIN = 5;                                    // dias com a razao do MPPT para ele entrar no ranking
// modulos por string: a placa do parque (1.155 inversores, strings de 29 modulos). Um modulo a menos = 1/29 da tensao
const MOD_STRING = 29;
const DIAS_PT = 365;                                        // a serie de 5 min do PT100 por eletrocentro guarda um ano
/* 🔴 REPARO POR MARCA (sg-ts-logger, 01/11/2026): `reler` sao os prefixos cujos zips se releem UMA vez; `refazer`, os eletrocentros
   cujos arquivos de 5 min (sg_pt_, sg_etc_) tem o dia SUBSTITUIDO por todo dia em que o logger do proprio eletrocentro leu alguma
   coisa (PT100 ou eletrocentro) nesses zips. Os outros eletrocentros relidos so fundem, como numa rodada normal. O `reler` tem de
   cobrir TODA pasta onde o logger aparece (o CSV do logger vem do `PID 100` e, desde 06/10/2026, do `Coletor` de qualquer pasta).
   A marca vai para o historico (H.reparos) so na rodada que grava, e so para o reparo que releu o logger de cada eletrocentro dele.
   sg-ts-logger: as duas releituras de 14/10/2026 (esquemas 6 -> 7 -> 8) perderam a decisao do TS dos loggers; os dois da pasta TS7 do
   M1 (o do TS7 e o do TS8) cairam no TS7 pela pasta e o do TS8 cobriu o sg_pt_M1_TS7 e o sg_etc_M1_TS7 de 03/04 a ~13/10. O TS8
   ficou certo (211 de 211 dias contra o resumo do logger) e nao entra. Releitura: os 1.845 zips do M1 (1,1 GB, medido em 01/11) */
const REPAROS = { 'sg-ts-logger': { reler: ['M10/'], refazer: ['M1_TS7'] } };
const K_EXPORTS = 4;                                        // exports mais recentes por usina na passada normal
const BLOB = 'https://rbenergydata.blob.core.windows.net/dados/';
const parque = (nn) => 'M' + (Number(nn) === 10 ? 1 : Number(nn));   // M10 = M1 (nomenclatura das usinas)

/* ------------------------------------------------------------------ armazenamento ------------------------------------- */
// os contêineres (sungrow-raw, cofre, scada-raw, dados) pela lib-conteiner: a chave ou o OIDC do job
const svc = () => ({ getContainerClient: (nome) => require('./lib-conteiner').conteiner(nome) });

/* o REGISTRO DE SUBSTITUICOES (sg-troca-planilha, 30/10/2026; pelo SIGO desde o lote sungrow-trocas-sigo, 07/12/2026): o arquivo que o
   SIGO refaz a cada lancamento, no conteiner `dados`, que este job ja le e grava. Ausente ou recusado: nenhuma troca, e o log avisa (so o
   desempate de vaga ambigua depende dele; quem fica vermelho com arquivo ruim e o inversores.yml). LOCAL_TROCAS_SIGO: o arquivo local,
   para o ensaio; com LOCAL_RAW_DIR e sem ele, nenhuma troca (o ensaio sem rede nao abre o storage) */
const SIGO_BLOB = process.env.SIGO_BLOB || 'acervo/inversores.json';
async function trocasRegistro() {
  const local = process.env.LOCAL_TROCAS_SIGO;
  if (!local && process.env.LOCAL_RAW_DIR) return { trocas: [], motivo: 'modo local sem o arquivo' };
  try {
    const b = local ? fs.readFileSync(local) : await svc().getContainerClient('dados').getBlobClient(SIGO_BLOB).downloadToBuffer();
    const doc = JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'));
    return { trocas: D.trocasDoSigo(doc), em: doc.META.modificadoEm };
  } catch (e) { return { trocas: [], motivo: String(e.message).split('\n')[0].slice(0, 160) }; }
}

async function listaRaw() {
  if (process.env.LOCAL_RAW_DIR) {
    const out = [];
    // so local: um recorte da pasta (um caminho relativo por linha), para conferir um periodo sem ler a pasta inteira
    const so = process.env.LOCAL_RAW_LISTA ? new Set(fs.readFileSync(process.env.LOCAL_RAW_LISTA, 'utf8').split(/\r?\n/).filter(Boolean)) : null;
    const anda = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) anda(path.join(d, e.name), r);
      else if (/^M\d\d\/TS\d\d\/[^/]+\/[^/]+\.zip$/i.test(r) && (!so || so.has(r))) out.push({ nome: r, bytes: fs.statSync(path.join(d, e.name)).size,
        ler: async () => fs.readFileSync(path.join(d, e.name)) }); } };
    if (FONTE !== 'raw') throw new Error('LOCAL_RAW_DIR so vale com FONTE=raw');
    anda(process.env.LOCAL_RAW_DIR, '');
    return out;
  }
  if (FONTE === 'raw') return listaRawAzure();
  const { M, c } = await listaCofre();
  const deCofre = [...M.zips].map(([nome, z]) => ({ nome, bytes: z.bytes, ler: async () => {
    const buf = await c.getBlobClient(z.fonte).downloadToBuffer();
    if (buf.length !== z.bytes) throw new Error(z.fonte + ': baixou ' + buf.length + ' B, a listagem do cofre diz ' + z.bytes);
    if (z.md5 && require('crypto').createHash('md5').update(buf).digest('base64') !== z.md5) throw new Error(z.fonte + ': MD5 do baixado difere da listagem do cofre');
    return buf; } }));
  if (FONTE === 'cofre') return deCofre;
  const U = C.uniao(await listaRawAzure(), deCofre);
  console.log('  uniao: ' + U.filter((z) => z.origem === 'cofre').length + ' do cofre · ' + U.filter((z) => z.origem === 'raw').length + ' so no sungrow-raw');
  return U;
}
async function listaRawAzure() {
  const c = svc().getContainerClient(RAW);
  const out = [];
  for await (const b of c.listBlobsFlat()) {
    if (!C.NOME_RAW.test(b.name)) continue;
    out.push({ nome: b.name, bytes: b.properties.contentLength, ler: async () => c.getBlobClient(b.name).downloadToBuffer() });
  }
  return out;
}
const md5b64 = (p) => (p && p.contentMD5 && p.contentMD5.length ? Buffer.from(p.contentMD5).toString('base64') : null);
/* o cofre so e LIDO (contêiner com retencao imutavel): listBlobsFlat e downloadToBuffer. O que ele recusa fica contado em
   `recusadosCofre` e pinta a rodada de vermelho no fim (depois de gravar o resto) */
let recusadosCofre = 0;
async function listaCofre() {
  const c = svc().getContainerClient(COFRE);
  const L = [];
  for await (const b of c.listBlobsFlat({ prefix: C.PREFIXO })) {
    L.push({ name: b.name, size: b.properties.contentLength, md5: md5b64(b.properties), lastModified: b.properties.lastModified });
  }
  const M = C.mapeia(L);
  recusadosCofre = M.recusados.length;
  console.log('cofre "' + COFRE + '/' + C.PREFIXO + '": ' + L.length + ' blob(s) · ' + M.zips.size + ' zip(s) com o nome do sungrow-raw · '
    + [...M.zips.values()].filter((z) => z.versao).length + ' em versao ~ · ignorados ' + JSON.stringify(M.ignorados) + ' · recusados ' + M.recusados.length);
  for (const r of M.recusados) console.log('::error::RECUSADO ' + r.nome + ': ' + r.motivo);
  return { M, c };
}

/* SOMBRA=1 (lote pa-sungrow): nao gera nada. O cofre mapeado contra o sungrow-raw, lote a lote (lib-sungrow-cofre.compara);
   vermelho com falha ou recusado. CONFERE_BYTES=n: os n pares de mesmo nome e tamanho gravados por ultimo, byte a byte */
async function sombra() {
  const { M, c } = await listaCofre();
  const rc = svc().getContainerClient(RAW);
  const raw = [];
  for await (const b of rc.listBlobsFlat()) raw.push({ name: b.name, size: b.properties.contentLength, md5: md5b64(b.properties), lastModified: b.properties.lastModified });
  const R = C.compara(M, raw, { agora: Date.now(), vivoMin: Number(process.env.VIVO_MIN || 120) });
  console.log('sungrow-raw: ' + raw.length + ' blob(s) · lotes julgados ' + R.lotes.julgados + ', vivos ' + R.lotes.vivos + ', so no cofre ' + R.lotes.so_cofre
    + ', so no sungrow-raw ' + R.lotes.so_raw + ' · nomes iguais ' + R.nomes_iguais);
  for (const n of R.nomeadas) console.log('  (nomeada) ' + n);
  for (const f of R.falhas) console.log('::error::' + f);
  const n = Number(process.env.CONFERE_BYTES || 0);
  let bIg = 0; const bDif = [];
  if (n > 0) {
    const ps = R.pares.slice().sort((a, b) => b[3] - a[3] || (a[1] < b[1] ? -1 : 1)).slice(0, n);
    for (const [fonte, nome] of ps) {
      const x = await c.getBlobClient(fonte).downloadToBuffer();
      const y = await rc.getBlobClient(nome).downloadToBuffer();
      if (x.equals(y)) bIg++; else { bDif.push(nome); console.log('::error::bytes diferentes: ' + fonte + ' x ' + nome); }
    }
    console.log('  conferencia byte a byte: ' + bIg + ' iguais, ' + bDif.length + ' diferentes (' + ps.length + ' pares mais novos)');
  }
  console.log('RESUMO ' + JSON.stringify({ modo: 'sombra', cofre_zips: M.zips.size, raw: raw.length, lotes: R.lotes, nomes_iguais: R.nomes_iguais,
    falhas: R.falhas.length, nomeadas: R.nomeadas.length, recusados: M.recusados.length, ignorados: M.ignorados, bytes_iguais: bIg, bytes_diferentes: bDif.length }));
  if (R.falhas.length || M.recusados.length || bDif.length) process.exitCode = 1;
}

/* Fase 2: o transporte e o da lib-le-dados (credencial para `dados`). So o 404 do PROPRIO blob (BlobNotFound) devolve null, a
   "primeira rodada"; o 404 de contêiner sumido, 403, 409, 5xx, rede e timeout estouram (o leAnterior aborta). */
async function puxa(url) {
  const x = await LD.pede(url, { 'accept-encoding': 'gzip' });
  if (x.status === 404) return null;
  if (x.status !== 200) throw new Error(url + ' -> HTTP ' + x.status);
  let b = x.buf; if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
  return JSON.parse(b.toString('utf8'));
}
async function leAnterior(nome) {
  if (process.env.LOCAL_OUT_DIR) {
    const f = path.join(process.env.LOCAL_OUT_DIR, nome);
    if (!fs.existsSync(f)) return null;
    let b = fs.readFileSync(f); if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
    return JSON.parse(b.toString('utf8'));
  }
  try { return await puxa(BLOB + nome); } catch (e) {
    throw new Error('nao consegui ler o ' + nome + ' publicado (' + e.message + '). Abortando: regravar sem ele apagaria o acumulado.');
  }
}
async function escreve(nome, obj) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj)));
  if (process.env.LOCAL_OUT_DIR) { const f = path.join(process.env.LOCAL_OUT_DIR, nome); fs.mkdirSync(path.dirname(f), { recursive: true });   // hist/ (sg-str-historico)
    fs.writeFileSync(f, gz); return gz.length; }
  const c = svc().getContainerClient(OUT);
  const up = await c.getBlockBlobClient(nome).upload(gz, gz.length, { blobHTTPHeaders: {
    blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
  if (OUT === 'dados') LD.lembra(nome, up.etag, gz);   // a proxima leitura deste blob (nesta rodada ou na seguinte) vem pela copia (304)
  return gz.length;
}

/* ------------------------------------------------------------------ o SCADA, para identificar ------------------------- */
// os exports do SCADA por usina, do mais novo para o mais velho, um por carimbo (o envio mais recente do carimbo)
const CARIMBO = /M(\d{2})(?:_ATT(?:-\d+)?)?_(\d{8})_\d{6}\.csv$/i;
const RE = /^UFV_(\w+?)_(TS\d+)_(INV\d+)_\1 \2 \3 (.+?)(_\d)?$/;
async function exportsScada() {
  let arqs = [];
  if (process.env.LOCAL_SCADA_DIR) {
    arqs = fs.readdirSync(process.env.LOCAL_SCADA_DIR).filter((n) => CARIMBO.test(n))
      .map((n) => ({ nome: n, ler: async () => fs.readFileSync(path.join(process.env.LOCAL_SCADA_DIR, n)) }));
  } else {
    const c = svc().getContainerClient(SCADA_RAW);
    for await (const b of c.listBlobsFlat()) if (CARIMBO.test(b.name.split('/').pop())) arqs.push({ nome: b.name, ler: async () => CACHE_SC.baixa(c, b) });
  }
  const porU = new Map();
  for (const a of arqs) { const m = a.nome.split('/').pop().match(CARIMBO); const u = parque(m[1]);
    (porU.get(u) || porU.set(u, []).get(u)).push({ ...a, carimbo: m[2] }); }
  for (const [u, L] of porU) {
    L.sort((x, y) => (x.carimbo < y.carimbo ? 1 : x.carimbo > y.carimbo ? -1 : (x.nome < y.nome ? 1 : -1)));
    const vistos = new Set();
    porU.set(u, L.filter((a) => (vistos.has(a.carimbo) ? false : vistos.add(a.carimbo))));
  }
  return porU;
}
// o contador de vida de cada POSICAO no fim do dia de UM export: { dia, mp: Map(pos -> kWh) }, ou null se vazio
async function vidaDoExport(a, u) {
  const txt = (await a.ler()).toString('utf8').replace(/^\uFEFF/, '').replace(/\r/g, '');
  const Ls = txt.split('\n'); const cab = Ls[0].split(';');
  const rows = Ls.slice(1).filter((l) => /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(l)).map((l) => l.split(';'));
  if (!rows.length) return null;
  const melhor = new Map();
  cab.forEach((c, i) => {
    const nc = c.trim(); const cr = casaCru(nc); const m = nc.match(RE) || (cr && [null, null, cr.ts, cr.inv, cr.grandeza]);
    if (!m || m[4] !== 'ENERGIA TOTAL GERADA') return;
    const pos = u + '/' + m[2] + '/' + m[3];
    let ult = null, n = 0;
    for (const r of rows) { const x = Number(String(r[i] || '').trim().replace(',', '.')); if (String(r[i] || '').trim() && Number.isFinite(x) && x > 0) { ult = x; n += 1; } }
    if (ult != null && (!melhor.has(pos) || n > melhor.get(pos).n)) melhor.set(pos, { v: ult, n });
  });
  return { dia: rows[0][0].slice(0, 10), mp: new Map([...melhor].map(([p, o]) => [p, o.v])) };
}
const juntaVida = (sc, r) => { if (!r) return; const md = sc.get(r.dia) || sc.set(r.dia, new Map()).get(r.dia); for (const [p, v] of r.mp) md.set(p, v); };
const maisDias = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
/* sg-recarga (18/11/2026): os zips sao BAIXADOS ate JANELA adiante, em paralelo, enquanto o atual e processado. O processamento segue a
   ordem da lista, um por vez: o dia repetido em dois zips fica com o primeiro que a lista traz, e o sg_lidos guarda os nomes na mesma
   ordem. A falha de leitura de um zip aparece quando chega a vez DELE, como antes (os anteriores ja processados); a leitura adiantada que
   falha nao derruba o processo antes disso. A releitura completa (18.916 zips do cofre, ~0,32 s de ida e volta cada) baixava um a um. */
const JANELA = Math.max(1, Math.floor(Number(process.env.SG_JANELA)) || 8);
const PROGRESSO = Math.max(1, Math.floor(Number(process.env.SG_PROGRESSO)) || 1000);
async function* adiante(lista, n) {
  const voo = [];
  let prox = 0;
  const pede = () => { const z = lista[prox]; prox += 1; const p = Promise.resolve().then(() => z.ler()); p.catch(() => {}); voo.push({ z, p }); };
  while (prox < lista.length && voo.length < n) pede();
  while (voo.length) {
    const v = voo.shift();
    let buf = null, erro = null;
    try { buf = await v.p; } catch (e) { erro = e; }
    // repoe DEPOIS de receber: no maximo n downloads ao mesmo tempo, e n adiante enquanto este e processado
    if (prox < lista.length) pede();
    yield { z: v.z, buf, erro };
  }
}

/* ------------------------------------------------------------------ principal ------------------------------------------ */
(async () => {
  const t0 = Date.now();
  if (process.env.SOMBRA === '1') { await sombra(); return; }
  let hist = REFAZER ? null : await leAnterior('sg_hist.json');
  /* 🔴 MIGRACAO POR MARCA: o historico de esquema 1 nao guarda a primeira e a ultima amostra do dia (t0, t1), sem as quais
     o dia parcial nao se prova; e o PID ainda carrega os minutos com tensao. Esquema velho = reler todos os zips, uma vez */
  const migra = !!hist && (hist.esquema || 1) < ESQ_HIST;
  /* a decisao do TS de cada logger SOBREVIVE a releitura (sg-ts-logger): ela fala do aparelho, nao do esquema. Sem ela, a
     rodada que rele tudo so decide pela potencia de P_DIAS dias e cai na pasta onde a votacao nao fecha (14/10/2026: 9 de 56) */
  // e a marca dos REPAROS feitos tambem: o reparo e de um defeito do arquivo publicado, que a releitura nao refaz
  let tsLoggerAnt = null, reparosAnt = null, semHistorico = false;
  { const h0 = REFAZER ? await leAnterior('sg_hist.json') : hist; const a = h0 || {}; tsLoggerAnt = a.tsLogger || null; reparosAnt = a.reparos || null; semHistorico = !h0; }
  if (migra) { console.log('  historico esquema ' + (hist.esquema || 1) + ' -> ' + ESQ_HIST + ': relendo todos os zips'); hist = null; }
  const lidosAnt = REFAZER || migra ? null : await leAnterior('sg_lidos.json');
  const identAnt = await leAnterior('sg_ident.json');
  const H = hist || { esquema: ESQ_HIST, inv: {}, pid: {}, est: {}, pid5: {} };
  /* sungrow-vaga-pasta (16/12/2026): a pasta de grupo do export ("16 A 20") do ultimo dia lido de cada inversor desempata a vaga.
     Campo novo, sem esquema novo: ausente = ainda nao lido (vale ate cada inversor aparecer de novo; a releitura o refaz inteiro) */
  H.grupo = H.grupo || {};
  H.pinv = H.pinv || {}; H.pest = H.pest || {}; delete H.pt5;                  // potencia de 5 min dos ultimos P_DIAS dias: prova o TS do logger
  /* sem historico publicado e SEM os arquivos de 5 min do `refazer` no ar (a primeira carga), nao ha o que reparar: esse reparo nasce
     feito. Com historico sem a marca (o de antes deste lote), ou com o arquivo do `refazer` publicado (historico apagado, RE-301), o
     reparo roda. Antes do tsLogger: a releitura sai com as chaves na mesma ordem */
  let nascemFeitos = [];
  if (!H.reparos && !reparosAnt && semHistorico) {
    for (const id of Object.keys(REPAROS)) {
      let nada = true;
      for (const k of REPAROS[id].refazer) for (const p of ['sg_pt_', 'sg_etc_']) if (await leAnterior(p + k + '.json')) nada = false;
      if (nada) nascemFeitos.push(id);
    }
    console.log('  sem historico publicado: reparo(s) nascido(s) feito(s): ' + (nascemFeitos.join(', ') || 'nenhum') + ' · pendente(s), com arquivo publicado: '
      + (Object.keys(REPAROS).filter((id) => !nascemFeitos.includes(id)).join(', ') || 'nenhum'));
  }
  H.reparos = H.reparos || reparosAnt || nascemFeitos;
  if (!H.tsLogger && tsLoggerAnt) { H.tsLogger = tsLoggerAnt; console.log('  TS de ' + Object.keys(tsLoggerAnt).length + ' logger(s) mantido da rodada anterior (releitura)'); }
  const reparos = Object.keys(REPAROS).filter((id) => !H.reparos.includes(id)), prefReparo = reparos.flatMap((id) => REPAROS[id].reler);
  // sem distinguir caixa: o cofre aceita o nome em qualquer caixa (lib-sungrow-cofre, NOME_RAW)
  const idsDoZip = (nome) => reparos.filter((id) => REPAROS[id].reler.some((p) => nome.toUpperCase().startsWith(p.toUpperCase())));
  const doReparo = (nome) => idsDoZip(nome).length > 0;
  // os loggers lidos nos zips de cada reparo: os eletrocentros deles refazem o dia, e o reparo sem logger nenhum NAO e marcado
  const loggersPorReparo = Object.fromEntries(reparos.map((id) => [id, new Set()]));
  const P_DIAS = 3;
  /* 🔴 O CORTE E FEITO DURANTE A LEITURA, nao no fim (03/10/2026): na carga inteira (824 zips, seis meses) guardar a
     potencia de 5 min de todo dia e cortar depois levou o processo a 3,4 GB e o coletor de lixo a dominar o tempo. O
     resultado e o mesmo: um dia que fica entre os ultimos no fim nunca saiu dos ultimos durante a leitura */
  const corta = (s, n) => { const ds = Object.keys(s).sort(); for (const d of ds.slice(0, Math.max(0, ds.length - n))) delete s[d]; };
  const guardaP = (store, key, linhas) => { const s = store[key] || (store[key] = {});
    for (const x of linhas) { const p = x._p; delete x._p; if (p && (!s[x.d] || Object.keys(p).length > Object.keys(s[x.d]).length)) s[x.d] = p; }
    corta(s, P_DIAS); };
  const ptRodada = {};                                     // PT100 de 5 min de TUDO o que esta rodada leu, por logger
  const etcRodada = {};                                    // e o eletrocentro de 5 min (potencia, capacidade, rede), idem
  const mpptRodada = {};                                   // e a tensao dos MPPT de cada inversor-dia, por numero de serie
  /* as STRINGS do logger (sg-logger-str, 13/10/2026): o pico e a razao do dia de cada entrada, de todo dia lido (strRodada), e a
     corrente de 5 min com a curva do inversor so dos ultimos DIAS_5MIN dias de cada numero de serie (g5Rodada, cortado DURANTE a
     leitura, como a potencia de 5 min: guardar o 5 min de seis meses e cortar depois estoura a memoria) */
  const strRodada = {}, g5Rodada = {};
  /* 🔴 A DISPONIBILIDADE (lib-sungrow-disp) tem historico PROPRIO, sg_disp_hist.json: a classe de cada 5 min de cada
     inversor-dia. Ausente (404) ou de esquema velho = reler TODOS os zips uma vez (a primeira rodada constroi o historico
     inteiro; o sg_hist fica, e os dias relidos saem iguais). Outra falha de leitura aborta, como o sg_hist */
  let DH = REFAZER ? null : await leAnterior('sg_disp_hist.json');
  if (DH && (DH.esquema || 0) < D.ESQUEMA) { console.log('  sg_disp_hist esquema ' + (DH.esquema || 0) + ' -> ' + D.ESQUEMA + ': relendo todos os zips'); DH = null; }
  const releDisp = !DH;
  DH = DH || D.histVazio();
  const lidos = new Map(Object.entries((lidosAnt && lidosAnt.zips) || {}));
  const raw = await listaRaw();
  /* reparo pendente cujo prefixo nao casa zip nenhum AVISA e fica pendente: marcado como feito sem reler nada, ele nunca mais rodaria
     (um erro de digitacao no prefixo deixaria o arquivo contaminado com o log dizendo "reparo"). Avisa, nao aborta: a fonte sem a pasta
     (um ensaio, uma fonte recortada) continua gerando o resto */
  const semZip = reparos.filter((id) => !raw.some((z) => idsDoZip(z.nome).includes(id)));
  if (semZip.length) console.error('::warning::gen-sungrow: reparo ' + semZip.join(', ') + ': nenhum zip casa o prefixo ' + semZip.map((id) => REPAROS[id].reler.join(', ')).join(' · ') + '; a marca NAO anda');
  const doReler = (nome) => !!RELER_DESDE && C.noPeriodo(nome, RELER_DESDE, DIAS_5MIN), nReler = raw.filter((z) => doReler(z.nome)).length;
  // data sem zip nenhum e engano de quem disparou: para antes de gravar, em vez de ficar verde sem ter relido nada
  if (RELER_DESDE && !nReler) throw new Error('RELER_DESDE ' + RELER_DESDE + ': nenhum zip termina nos ' + DIAS_5MIN + ' dias a partir dela; nada foi gravado');
  if (RELER_DESDE) console.log('reler desde ' + RELER_DESDE + ' (' + DIAS_5MIN + ' dias): ' + nReler + ' zip(s)');
  const novos = releDisp ? raw : raw.filter((z) => lidos.get(z.nome) !== z.bytes || doReler(z.nome) || doReparo(z.nome));
  // a rodada que rele TODOS os zips: o dia relido substitui o dia inteiro no arquivo de 5 min do eletrocentro (sg-ts-logger)
  const releTudo = REFAZER || migra || releDisp;
  console.log('fonte ' + FONTE + ': ' + raw.length + ' zips · novos ou mudados: ' + novos.length + (REFAZER ? ' (REFAZER)' : releDisp ? ' (sem sg_disp_hist: todos)' : '')
    + (reparos.length ? ' · reparo ' + reparos.join(', ') + ': ' + raw.filter((z) => doReparo(z.nome)).length + ' zip(s) de ' + prefReparo.join(', ') : ''));
  let dispFora = 0;

  const junta = (dias, linhas) => { for (const x of linhas) { const a = dias[x.d]; if (!a || x.n > a.n) dias[x.d] = x; } };
  let nCsv = 0;
  const tipos = {};
  /* sg-str-historico: o 5 min de cada string de TODO dia lido vai para o disco (o acumula corta em DIAS_5MIN); no fim, o arquivo mensal */
  const GSTR = SS.abreGuarda(process.env.SG_STR_GUARDA || null);
  const tLe = Date.now();
  let nZip = 0;
  if (novos.length) console.log('  leitura: ' + JANELA + ' zip(s) adiante em paralelo · progresso a cada ' + PROGRESSO);
  for await (const { z, buf, erro } of adiante(novos, JANELA)) {
    nZip += 1;
    if (nZip % PROGRESSO === 0) { const s = (Date.now() - tLe) / 1000;
      console.log('  progresso: ' + nZip + ' de ' + novos.length + ' zips · ' + Math.round(s) + ' s · previsao +' + Math.round(s / nZip * (novos.length - nZip)) + ' s'); }
    const [mm, tt] = z.nome.split('/');
    const u = parque(mm.slice(1)), tsPasta = 'TS' + Number(tt.slice(2));
    let es;
    try { if (erro) throw erro; es = entradas(buf, z.nome); } catch (e) { throw new Error(z.nome + ': ' + e.message); }
    /* o PID e identificado pelo LOGGER do mesmo zip (o logger do eletrocentro, na pasta `PID 100`): o TS do logger sai
       da energia dele contra a soma dos inversores identificados, e a caixa herda. A pasta so vale sem essa prova */
    const lidas = [];
    for (const e of es) {
      const m = e.nome.match(/HIS_([^_]+(?:_\d+)?)_(\d{12})_(\d{12})\.csv$/i);
      if (!m) continue;
      const { cab, linhas } = S.le(e.dados.toString('utf8'));
      if (!linhas.length) continue;
      lidas.push({ e, m, cab, linhas, t: S.tipo(cab) });
    }
    const logger = (lidas.find((x) => x.t === 'estacao') || { m: [null, null] }).m[1];
    for (const { e, m, cab, linhas, t } of lidas) {
      tipos[t] = (tipos[t] || 0) + 1; nCsv += 1;
      const onde = z.nome + ' :: ' + e.nome;
      // a disponibilidade de 5 min: so o CSV de INVERSOR pelo cabecalho (o do proprio logger, serial B..., fica fora)
      if (t === 'inversor') { const dd = D.diaDisp(cab, linhas, onde); dispFora += dd.reduce((s, x) => s + x.fora, 0); D.junta(DH, m[1], u, dd); }
      if (t === 'inversor') {
        const o = H.inv[m[1]] || (H.inv[m[1]] = { ufv: u, pasta: tsPasta, dias: {} });
        const dl = S.diaInversor(cab, linhas, onde); guardaP(H.pinv, m[1], dl);
        { const g = z.nome.split('/'); if (g.length >= 4) for (const x of dl) D.notaGrupo(H.grupo, m[1], x.d, g[2]); }
        // a tensao dos MPPT sai do resumo (nao vai para o historico: pesaria 24 numeros por inversor-dia) e fica na rodada;
        // no mesmo dia vindo de dois zips, fica o de mais amostras julgadas
        const mr = mpptRodada[m[1]] || (mpptRodada[m[1]] = {});
        for (const x of dl) { const v = x._mppt; delete x._mppt; if (v && (!mr[x.d] || v.n > mr[x.d].n)) mr[x.d] = v; }
        junta(o.dias, dl);
        // as strings e a curva: no mesmo dia vindo de dois zips, fica o de mais amostras com potencia lida
        const itS = SS.diaStrings(cab, linhas, onde);
        SS.acumula(strRodada, g5Rodada, m[1], itS, DIAS_5MIN);
        SS.guarda(GSTR, m[1], itS);
      } else if (t === 'pid') {
        const end = m[1].split('_')[0];
        const id = (logger || (u + '/' + tsPasta)) + '/' + end;
        const o = H.pid[id] || (H.pid[id] = { ufv: u, pasta: tsPasta, logger, end, dias: {} });
        const serie = S.seriePid(cab, linhas, onde);
        junta(o.dias, S.diaPid(serie));
        const s5 = H.pid5[id] || (H.pid5[id] = {});
        for (const x of serie) s5[x.t] = [x.iso, x.v, x.i, x.temp, x.al, x.fa, x.st];
        const ds5 = [...new Set(Object.keys(s5).map((t) => t.slice(0, 10)))].sort();
        if (ds5.length > DIAS_5MIN) { const c5 = ds5[ds5.length - DIAS_5MIN]; for (const t of Object.keys(s5)) if (t.slice(0, 10) < c5) delete s5[t]; }
      } else if (t === 'estacao') {
        const o = H.est[m[1]] || (H.est[m[1]] = { ufv: u, pasta: tsPasta, dias: {} });
        const dl = S.diaEstacao(cab, linhas, onde); guardaP(H.pest, m[1], dl);
        // a temperatura de 5 min do barramento de BT (PT 1, PT 2) e a potencia do eletrocentro no mesmo carimbo, para o
        // arquivo por eletrocentro (so o que esta rodada leu; o resto vem do arquivo publicado). O historico nao guarda mais
        // a serie: ela so servia ao `sg_pt_5min_<usina>`, que saiu em 06/10/2026
        for (const id of idsDoZip(z.nome)) loggersPorReparo[id].add(m[1]);
        const sr = ptRodada[m[1]] || (ptRodada[m[1]] = {});
        for (const x of dl) { const v = x._pt; delete x._pt; if (v) for (const [h, a] of Object.entries(v)) sr[x.d + ' ' + h] = a; }
        const se = etcRodada[m[1]] || (etcRodada[m[1]] = {});
        for (const x of dl) { const v = x._etc; delete x._etc; if (v) for (const [h, a] of Object.entries(v)) se[x.d + ' ' + h] = a; }
        junta(o.dias, dl);
      }
    }
    lidos.set(z.nome, z.bytes);
  }
  console.log('  lidos ' + nCsv + ' CSV ' + JSON.stringify(tipos) + ' · ' + Math.round((Date.now() - t0) / 1000) + ' s');

  // a potencia de 5 min guarda so os ultimos P_DIAS dias de cada aparelho
  for (const store of [H.pinv, H.pest]) for (const s of Object.values(store)) {
    const ds = Object.keys(s).sort(); for (const d of ds.slice(0, Math.max(0, ds.length - P_DIAS))) delete s[d]; }
  // o 5 min do PID guarda so os ultimos DIAS_5MIN dias de cada aparelho
  for (const id of Object.keys(H.pid5)) {
    const ts = Object.keys(H.pid5[id]).sort();
    const dias = [...new Set(ts.map((t) => t.slice(0, 10)))].slice(-DIAS_5MIN);
    const corte = dias[0];
    for (const t of ts) if (t.slice(0, 10) < corte) delete H.pid5[id][t];
  }

  /* -------- identificacao: contador de vida do logger = ENERGIA TOTAL GERADA do SCADA no fim do mesmo dia -------- */
  const exps = await exportsScada();
  const sc = new Map();
  for (const [u, L] of exps) for (const a of L.slice(0, K_EXPORTS)) juntaVida(sc, await vidaDoExport(a, u));
  const ident = { ...((identAnt && identAnt.ident) || {}) };
  let casados = 0, ambiguos = 0;
  const casa = (sn, o, scm) => {
    for (const [d, mp] of scm) {
      const x = o.dias[d]; if (!x || x.vida == null) continue;
      const hits = [...mp].filter(([p, v]) => p.startsWith(o.ufv + '/') && Math.abs(v - x.vida) <= TOL_VIDA).map(([p]) => p);
      if (hits.length === 1) { const a = ident[sn]; if (!a || a.d <= d) ident[sn] = { pos: hits[0], d, metodo: 'contador de vida' }; casados += 1; return true; }
      if (hits.length > 1) ambiguos += 1;
    }
    return false;
  };
  for (const [sn, o] of Object.entries(H.inv)) casa(sn, o, sc);
  /* -------- BUSCA FUNDA, so para quem ficou sem posicao. O inversor que o logger parou de ler antes dos ultimos exports
     (M5/TS4: o A23B1707347 tem logger ate 26/09) nunca casa na passada normal. Aqui se le export a export, do mais novo
     para o mais velho, so os que podem conter um dia dele (carimbo ate 2 dias depois do ultimo dia do logger), e para no
     primeiro casamento. A busca fica LEMBRADA pelo ultimo dia do logger: sem dado novo do inversor, nao se repete -------- */
  const busca = { ...((identAnt && identAnt.busca) || {}) };
  let lidosFundo = 0;
  for (const [u, L] of exps) {
    const ultimo = (sn) => Object.keys(H.inv[sn].dias).sort().pop();
    const procurados = Object.keys(H.inv).filter((sn) => H.inv[sn].ufv === u && !ident[sn] && busca[sn] !== ultimo(sn));
    let faltam = procurados;
    if (!faltam.length) continue;
    const teto = maisDias(faltam.map(ultimo).sort().pop(), 2).replace(/-/g, '');
    for (const a of L.slice(K_EXPORTS)) {
      if (!faltam.length) break;
      if (a.carimbo > teto) continue;
      const r = await vidaDoExport(a, u); lidosFundo += 1;
      if (!r) continue;
      const um = new Map([[r.dia, r.mp]]);
      faltam = faltam.filter((sn) => !casa(sn, H.inv[sn], um));
    }
    for (const sn of procurados) if (!ident[sn]) busca[sn] = ultimo(sn);
  }
  for (const sn of Object.keys(busca)) if (ident[sn] || !H.inv[sn]) delete busca[sn];
  if (lidosFundo) console.log('  busca funda: ' + lidosFundo + ' export(s) mais velhos lidos');
  if (!process.env.LOCAL_SCADA_DIR) { CACHE_SC.poda(); CACHE_SC.resumo(); }   // custo-sungrow: so fica no disco o export que esta rodada leu
  /* -------- a POSICAO VAGA NO MESMO LOGGER (fonte-inv-logger, 19/10/2026): o export do SCADA parou em 14/10/2026, e o inversor que
     entra numa troca depois disso nao casa com contador nenhum. Quem ainda esta sem posicao assume a posicao vaga do mesmo logger,
     quando ela e unica e ele e o unico candidato (D.posicaoPelaVaga). A atribuicao e REVISTA a cada rodada: se o dono volta a ter
     leitura a partir do dia da atribuicao, ela cai e o caso volta a ser julgado -------- */
  const dupVaga = (novo, dono, d) => D.dupContador(H.inv[novo].dias, H.inv[dono].dias, d);
  for (const [sn, a] of Object.entries(ident)) {
    if (a.metodo !== D.METODO_VAGA && a.metodo !== D.METODO_PLANILHA) continue;
    const dono = a.dono && H.inv[a.dono];
    if (!H.inv[sn] || !dono || Object.keys(dono.dias).some((d) => d >= a.d)) {
      console.log('  ⚠️ ' + a.metodo + ' revista: ' + sn + ' deixa ' + a.pos + ' (o dono ' + a.dono + ' voltou a ler, ou saiu do historico)');
      delete ident[sn];
    }
  }
  /* o registro de substituicoes desempata ANTES da vaga (sg-troca-planilha): quem ele posiciona sai da disputa da vaga */
  { const P = await trocasRegistro();
    if (P.motivo) console.log((process.env.LOCAL_RAW_DIR ? '  ⚠️ ' : '::warning::') + 'registro de trocas nao lido (' + P.motivo + '): sem desempate pelo registro nesta rodada');
    else {
      const R = D.posicaoPelaPlanilha(H.inv, ident, P.trocas, dupVaga);
      for (const [sn, a] of Object.entries(R.atribui)) { ident[sn] = a; delete busca[sn];
        console.log('  registro de trocas: ' + sn + ' -> ' + a.pos + ' a partir de ' + a.d + ' (retirado ' + a.dono + ')'); }
      for (const x of R.recusados) console.log((x.preso ? '::warning::inversor reinstalado com a posicao antiga no mapa: ' : '  ⚠️ registro de trocas recusado: ') + x.sn + ' · ' + x.motivo);
      console.log('  registro de trocas (ultimo lancamento ' + P.em + '): ' + P.trocas.length + ' troca(s) com o instalado · nesta rodada '
        + Object.keys(R.atribui).length + ' posicionado(s), ' + R.recusados.length + ' recusado(s)');
    } }
  { const V = D.posicaoPelaVaga(H.inv, ident, dupVaga, (sn) => (H.grupo[sn] || {}).g);
    for (const [sn, a] of Object.entries(V.atribui)) { ident[sn] = a; delete busca[sn];
      console.log('  posicao vaga no mesmo logger: ' + sn + ' -> ' + a.pos + ' a partir de ' + a.d + ' (dono anterior ' + a.dono + ')'
        + (a.desempate ? ' · desempate: ' + a.desempate : '')); }
    if (V.ambiguos.length) console.log('  ⚠️ posicao vaga AMBIGUA (fica sem posicao): ' + V.ambiguos.map((x) => x.sn ? x.sn + ' em ' + x.vagas.join('|') : x.pos + ' para ' + x.novos.join('|')).join(' · ')); }
  // uma posicao com DOIS numeros de serie e troca: cada um vale no seu periodo (o mais novo a partir do primeiro dia dele)
  const porPos = new Map();
  for (const [sn, a] of Object.entries(ident)) (porPos.get(a.pos) || porPos.set(a.pos, []).get(a.pos)).push(sn);
  const semPos = Object.keys(H.inv).filter((sn) => !ident[sn]);
  console.log('  identificados ' + Object.keys(ident).length + ' de ' + Object.keys(H.inv).length + ' (nesta rodada ' + casados
    + ', ambiguos ' + ambiguos + ') · posicoes com troca: ' + [...porPos.values()].filter((l) => l.length > 1).length
    + ' · sem posicao: ' + semPos.length);

  /* -------- produtos -------- */
  const pesos = {};
  const porU = {};
  // com troca, cada serie vale do seu inicio efetivo ao do sucessor (D.janelasTroca, sungrow-disp 11/10/2026): o sucessor comeca no
  // primeiro dia que NAO repete o contador de vida e a energia do dono no mesmo dia (arquivo duplicado nao antecipa a troca)
  // e o dia do sucessor que CONTINUA o contador do dono e do dono (D.dupContador, sg-troca-contador 16/10/2026): o arquivo do dono
  // cortado no mesmo dia nao antecipa mais a troca; nesse dia vale o arquivo com mais amostras (D.substitutosTroca)
  const dupDia = (novo, dono, d) => D.dupContador(H.inv[novo].dias, H.inv[dono].dias, d);
  const janela = {}, subst = {};
  for (const lista of porPos.values()) {
    const ser = Object.fromEntries(lista.filter((s) => H.inv[s]).map((s) => [s, Object.values(H.inv[s].dias).map((x) => x.d)]));
    const J = D.janelasTroca(ser, dupDia); Object.assign(janela, J);
    Object.assign(subst, D.substitutosTroca(ser, J, dupDia, (s, d) => (H.inv[s].dias[d] && H.inv[s].dias[d].n) || 0));
  }
  const posNoDia = (sn, d) => { const a = ident[sn], w = janela[sn]; if (!a || !H.inv[sn]) return null;
    const t = subst[sn] && subst[sn][d]; if (t === true) return a.pos; if (t === false) return null;
    if (!w || !w.ini) return null; return d >= w.ini && (!w.fim || d < w.fim) ? a.pos : null; };
  for (const [sn, o] of Object.entries(H.inv)) {
    const a = ident[sn]; if (!a) continue;
    const [u, ts, inv] = a.pos.split('/');
    for (const x of Object.values(o.dias)) {
      if (!posNoDia(sn, x.d)) continue;
      (porU[u] || (porU[u] = [])).push({ ...x, ufv: u, ts, inv, sn, chave: u + '/' + ts + '/' + inv });
    }
  }
  const agora = new Date().toISOString();
  /* 🔴 O DIA INTEIRO SE PROVA, NAO SE PRESUME. Um inversor-dia e completo quando o logger tem amostra ANTES da partida e
     DEPOIS da parada: a janela de geracao foi vista nas duas pontas (t0 < ini e t1 > fim). Sem geracao no dia, a janela e
     a da usina no mesmo dia (do primeiro ini ao ultimo fim); sem nenhuma, nada prova o dia inteiro. Nenhum numero
     escolhido: o logger que parou as 16:05 (M9, 30/09) tem fim = t1 e sai parcial; o dia com uma amostra a 00:00 (01 e
     02/10) tambem. Linha sem t0/t1 nao foi apurada (null).
     🔴 E A JANELA DO PARQUE TAMBEM (sungrow-dia-inteiro, 26/12/2026): so com a do proprio inversor, a leitura que VOLTA no meio do dia com
     uma amostra ainda sem geracao se provava sozinha. M5/TS7 em 08/12: t0 14:45, ini 14:50, dia "inteiro" com 8,8 MWh dos 50,7 do contador
     de vida, e o medidor 39 MWh acima dos inversores. A referencia de fora e a mediana do parque (lib-sungrow.janelaDoParque) */
  let nParc = 0;
  const janParque = S.janelaDoParque(Object.values(porU).flat());
  for (const L of Object.values(porU)) {
    const jan = new Map();
    for (const x of L) if (x.ini) { const j = jan.get(x.d) || jan.set(x.d, { ini: x.ini, fim: x.fim }).get(x.d);
      if (x.ini < j.ini) j.ini = x.ini; if (x.fim > j.fim) j.fim = x.fim; }
    for (const x of L) {
      if (x.t0 == null || x.t1 == null) { x.parcial = null; continue; }
      const j = x.ini ? { ini: x.ini, fim: x.fim } : jan.get(x.d);
      x.parcial = !S.diaInteiro(x, j, janParque.get(x.d));
      if (x.parcial) nParc += 1;
    }
  }
  console.log('  inversor-dias parciais no logger: ' + nParc);
  for (const [u, L] of Object.entries(porU)) {
    L.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.chave < y.chave ? -1 : 1));
    pesos['sg_inv_dia_' + u + '.json'] = await escreve('sg_inv_dia_' + u + '.json', { gerado_em: agora, usina: u, esquema: 2,
      unidade: 'e kWh (subida do contador de vida); p kW; t °C; iso kΩ; ef %; v V; h_op min; lim_pct % dos instantes gerando;'
        + ' t0/t1 primeira e ultima amostra do dia; parcial = o logger nao viu a janela de geracao nas duas pontas', serie: L });
  }
  /* -------- DISPONIBILIDADE DOS INVERSORES por usina e do Complexo, dia a dia (lib-sungrow-disp; NT-MRT-2026-0057, decisoes
     do humano de 11/10/2026). Refeita do historico INTEIRO a cada rodada: a heranca do ultimo estado valido atravessa a
     meia-noite e o dia que ganhou leitura (ou irradiancia) depois se completa sozinho. Conta so o inversor que ocupa a
     posicao no dia (posNoDia, a mesma regra do sg_inv_dia). A irradiancia e a do estacao_logger_30min.json (estacao-logger.yml,
     06:47 BRT, antes deste): sem ela nao ha dia, e a ausencia aborta em vez de publicar vazio -------- */
  const estLog = await leAnterior('estacao_logger_30min.json');
  if (!estLog || !Array.isArray(estLog.serie) || !estLog.serie.length) throw new Error('estacao_logger_30min.json ausente ou vazio: a disponibilidade do dia precisa da irradiancia');
  const dCalc = D.calcula(DH, D.estacaoPorMeia(estLog), { regra: 'posicao', posNoDia, porInv: true });
  const dProd = D.produto(dCalc.linhas, agora);
  pesos['sg_disp_dia.json'] = await escreve('sg_disp_dia.json', dProd);
  /* e POR INVERSOR (sungrow-disp-inv, pedido de 11/10/2026: o mapa e a Visao Executiva pela disponibilidade do logger): a mesma
     conta, por posicao e dia, so as meias horas de sol com leitura */
  const dInv = D.produtoInv(dCalc.inv, agora);
  pesos['sg_disp_inv_dia.json'] = await escreve('sg_disp_inv_dia.json', dInv);
  console.log('  disponibilidade por inversor: ' + Object.keys(dInv.inv).length + ' posicoes x ' + dInv.dias.length + ' dias');
  const dUlt = dProd.serie.filter((r) => r.CX_disp_sol_pct != null).pop();
  console.log('  disponibilidade: ' + dProd.serie.length + ' dias, ' + Object.keys(DH.inv).length + ' inversores no historico · '
    + dispFora + ' carimbo(s) fora da grade de 5 min nesta rodada · ultimo dia com Complexo: '
    + (dUlt ? dUlt.dia + ' ' + dUlt.CX_disp_sol_pct + ' % (' + dUlt.CX_usinas_sol + ' usinas)' : 'nenhum'));
  /* -------- TENSAO DOS MPPT (lote 5): um arquivo por eletrocentro, uma linha por inversor-dia, acumulado DIAS_PT dias como o
     PT100 (o historico interno nao guarda os MPPT: 24 numeros por inversor-dia). r = tensao do MPPT / mediana dos irmaos do
     mesmo inversor (instantes sem limitacao, ver a lib); i = a corrente do MPPT / mediana dos irmaos; v = a mediana das
     tensoes dos MPPT, V. Todo eletrocentro com inversor identificado tem arquivo, mesmo vazio. E o RANKING dos MPPT nos
     ultimos DIAS_MPPT dias de todo o parque (sg_mppt.json): a mediana da razao e o deficit em MODULOS de uma string -------- */
  /* 🔴 A TROCA VALE PARA TODA LINHA, NOVA OU JA PUBLICADA (achado do revisor, 05/10/2026): a linha guarda o numero de serie e
     so fica se aquele numero de serie ocupa a posicao naquele dia (posNoDia, a mesma regra do sg_inv_dia). Sem isso, a linha
     do inversor retirado gravada ANTES de a troca ser conhecida ficava no arquivo acumulado e entrava no ranking da posicao */
  const mNovo = {};
  for (const [sn, dias] of Object.entries(mpptRodada)) for (const [d, mp] of Object.entries(dias)) {
    const a = ident[sn]; if (!a) continue;
    const [u, ts, inv] = a.pos.split('/'), k = u + '_' + ts;
    (mNovo[k] || (mNovo[k] = [])).push({ d, ms: Date.parse(d + 'T03:00:00Z'), inv, sn, n: mp.n, v: mp.v, r: mp.r, i: mp.i });
  }
  const vale = (l, u, ts) => !l.sn || !H.inv[l.sn] || posNoDia(l.sn, l.d) === u + '/' + ts + '/' + l.inv;
  const mEtcs = [...new Set(Object.values(ident).map((a) => a.pos.split('/').slice(0, 2).join('_')))].sort();
  const mSeries = {};
  let mEscritos = 0, mLinhas = 0;
  for (const k of mEtcs) {
    const [u, tsx] = k.split('_');
    const novo = (mNovo[k] || []).filter((l) => vale(l, u, tsx));
    const ant = await leAnterior('sg_mppt_' + k + '.json');
    const antV = ((ant && ant.serie) || []).filter((l) => vale(l, u, tsx));
    const tirados = ((ant && ant.serie) || []).length - antV.length;
    const mTudo = new Map(antV.map((l) => [l.d + '|' + l.inv, l]));
    for (const l of novo) mTudo.set(l.d + '|' + l.inv, l);
    const ks = [...mTudo.keys()].sort();
    const ult = ks.length ? ks[ks.length - 1].slice(0, 10) : '';
    const corte = ult ? new Date(Date.parse(ult + 'T00:00:00Z') - (DIAS_PT - 1) * 864e5).toISOString().slice(0, 10) : '';
    const serie = ks.filter((c) => c.slice(0, 10) >= corte).map((c) => mTudo.get(c));
    mSeries[k] = serie;
    if (!novo.length && ant && !tirados) continue;         // nada novo nem tirado: o publicado continua valendo
    pesos['sg_mppt_' + k + '.json'] = await escreve('sg_mppt_' + k + '.json', { gerado_em: agora, usina: u, ts: tsx, esquema: 1, janela_dias: DIAS_PT,
      unidade: 'r tensao de cada MPPT / mediana dos MPPT do mesmo inversor no mesmo instante (1..12), i idem para a corrente; v V (mediana'
        + ' das tensoes dos MPPT); n instantes julgados (sem limitacao, inversor > 150 kW, MPPT > 3 A); sn numero de serie; ms epoch do dia (BRT)', serie });
    mEscritos += 1; mLinhas += serie.length;
  }
  const mUlt = Object.values(mSeries).flat().reduce((a, l) => (l.d > a ? l.d : a), '');
  const mDe = mUlt ? new Date(Date.parse(mUlt + 'T00:00:00Z') - (DIAS_MPPT - 1) * 864e5).toISOString().slice(0, 10) : '';
  const med = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
  const rank = [];
  for (const [k, serie] of Object.entries(mSeries)) {
    const [u, ts] = k.split('_');
    const porInv = {};
    for (const l of serie) if (l.d >= mDe) (porInv[l.inv] || (porInv[l.inv] = [])).push(l);
    for (const [inv, L] of Object.entries(porInv)) for (let m = 0; m < S.MPPT.n; m += 1) {
      const rs = L.map((l) => l.r[m]).filter((x) => x != null);
      if (rs.length < MPPT_DIAS_MIN) continue;
      const rm = med(rs);
      rank.push({ ufv: u, ts, inv, mppt: m + 1, r: rm, i: med(L.map((l) => l.i[m])), dias: rs.length,
        mod: Math.round((1 - rm) * MOD_STRING * 100) / 100 });
    }
  }
  const chaveInv = (x) => x.ufv + '/' + x.ts + '/' + x.inv;
  rank.sort((x, y) => x.r - y.r || (chaveInv(x) < chaveInv(y) ? -1 : chaveInv(x) > chaveInv(y) ? 1 : 0) || x.mppt - y.mppt);
  pesos['sg_mppt.json'] = await escreve('sg_mppt.json', { gerado_em: agora, esquema: 1, de: mDe, ate: mUlt, janela_dias: DIAS_MPPT,
    modulos_por_string: MOD_STRING, unidade: 'r mediana diaria da razao da tensao do MPPT contra os irmaos, na janela; i idem para a corrente;'
      + ' mod = (1 - r) x modulos por string (positivo: tensao abaixo dos irmaos); dias com a razao', serie: rank });
  console.log('  MPPT: ' + mEscritos + ' eletrocentro(s) gravado(s), ' + mLinhas + ' linhas · ranking ' + rank.length + ' MPPT de ' + mDe + ' a ' + mUlt);
  /* sungrow-alarme-dia (18/12/2026): o mesmo ranking para cada dia, na janela dos DIAS_MPPT dias que terminam nele (a lib-sungrow-str grava
     junto com as strings do dia). O último dia tem de dar o ranking acima nas contagens que a tela usa */
  const mpptDia = SD.mpptPorDia({ mSeries, nMppt: S.MPPT.n, modString: MOD_STRING, diasMin: MPPT_DIAS_MIN, janela: DIAS_MPPT });
  { const u = mpptDia.dias.get(mUlt), c = (L) => L.filter((x) => x.mod >= 1).length + '/' + L.filter((x) => x.mod <= -1 && x.i < 0.7).length;
    console.log('  MPPT por dia: ' + mpptDia.dias.size + ' dia(s) · ' + (u && c(u.serie) === c(rank) ? 'o último dia é o ranking (' + c(rank) + ')' : '⚠️ o último dia NÃO é o ranking')); }
  const STRB = await SS.produtos({ strRodada, g5Rodada, ident, mEtcs, vale, leAnterior, escreve, pesos, agora, mpptDia, dias5: DIAS_5MIN, diasStr: DIAS_STR_DIA });
  { const A = await SS.arquivo({ G: GSTR, ident, vale, reaisDe: STRB.reaisDe, leAnterior, escreve, pesos, agora, conc: 8 });
    console.log('  arquivo mensal das strings: ' + GSTR.idx.size + ' inversor-dias lidos · ' + A.grupos + ' inversor-meses · ' + A.gravados + ' gravados ('
      + A.linhas + ' linhas) · meses ' + (A.meses.length ? A.meses[0] + ' a ' + A.meses[A.meses.length - 1] : 'nenhum'));
    try { fs.rmSync(GSTR.dir, { recursive: true, force: true }); } catch (e) { } }
  /* -------- SAUDE DO INVERSOR (lote 3): o sg_inv_dia passa do teto de ~1.100 KB que a pagina baixa (M1: 1.325 KB). Aqui
     sai o recorte que a pagina de saude usa, por usina (73 a 333 KB gzipado com o historico inteiro), e um resumo do
     conjunto por usina e dia. Familia, tipo (alarme/falha) e origem (rede/equipamento) de cada codigo: lib-sungrow,
     tabela 8.1 do manual do SG350HX. Grandeza fisica (temperatura, eficiencia, isolamento, limitacao) so do dia INTEIRO;
     evento conta em qualquer dia (um codigo registrado e um codigo registrado) -------- */
  const msBrt = (d) => Date.parse(d + 'T00:00:00-03:00');
  const mediana = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
  const evDe = (falha) => { const ev = {}; for (const [c, n] of Object.entries(falha || {})) { const f = S.familia(c).fam; ev[f] = (ev[f] || 0) + n; } return ev; };
  const FAM = Object.fromEntries(S.FAIXAS.map(([fam, tipo, origem]) => [fam, { tipo, origem }]));
  const usinaDia = [], famDia = [];
  for (const [u, L] of Object.entries(porU)) {
    const linhas = L.map((x) => { const r = { d: x.d, ms: msBrt(x.d), ts: x.ts, inv: x.inv, p: x.parcial == null ? null : (x.parcial ? 1 : 0), e: x.e,
      tm: x.t_max, ef: x.ef_med, iso: x.iso_min, lim: x.lim_pct, ini: x.ini, fim: x.fim, ecc: x.ecc == null ? null : x.ecc, eca: x.eca == null ? null : x.eca };
      /* as strings do dia (sg-logger-str): a mais fraca em % da mediana das reais no pico, quantas lidas e quantas sem corrente */
      const sd = STRB.disp.get(x.chave + '|' + x.d);
      if (sd) { r.smin = sd.min_pct; r.smax = sd.max_pct; r.sn = sd.n; r.smo = sd.mortas; r.sw = sd.min_n; }
      if (Object.keys(x.falha || {}).length) { r.f = x.falha; r.ev = evDe(x.falha); }
      /* 🔴 O TIPO DO DIA, em bits, pela tabela do manual (FAIXAS): 1 teve alarme, 2 teve falha, 4 teve codigo FORA do
         manual (tipo desconhecido). A regra mora aqui; a pagina so le o numero (lote sungrow-saude-tipo, 06/10/2026) */
      if (r.ev) r.tp = Object.keys(r.ev).reduce((b, f) => b | ((FAM[f] || {}).tipo === 'alarme' ? 1 : (FAM[f] || {}).tipo === 'falha' ? 2 : 4), 0);
      return r; });
    pesos['sg_saude_' + u + '.json'] = await escreve('sg_saude_' + u + '.json', { gerado_em: agora, usina: u, esquema: 1,
      unidade: 'e kWh; tm °C (temperatura interna maxima); ef % (eficiencia mediana gerando); iso kΩ (isolamento minimo gerando);'
        + ' lim % dos instantes gerando com potencia limitada; ini/fim primeira e ultima amostra gerando; p 1 = dia parcial do logger;'
        + ' f codigo de falha -> amostras de 5 min; ev familia -> amostras (sg_saude.json, familias); tp bits do dia (OU, so nas linhas com f): 1 alarme,'
        + ' 2 falha, 4 codigo fora do manual; strings no pico do dia (logger, so as reais): smin e smax a mais fraca e a mais forte em % da mediana,'
        + ' sn quantas lidas, smo quantas sem corrente (ate 0,5 A), sw qual e a mais fraca; ecc e eca kWh, a energia CC e CA do dia integradas da potencia de 5 min x 5/60 h (comparaveis entre si no dia inteiro)', serie: linhas });
    const porD = new Map();
    for (const r of linhas) (porD.get(r.d) || porD.set(r.d, []).get(r.d)).push(r);
    for (const [d, R] of porD) {
      const inteiros = R.filter((r) => r.p === 0);
      const temTipo = (r, k, v) => r.ev && Object.keys(r.ev).some((f) => FAM[f] && FAM[f][k] === v);
      usinaDia.push({ d, ms: msBrt(d), ufv: u, n_inv: inteiros.length, n_ev: R.filter((r) => r.ev).length,
        n_alarme: R.filter((r) => temTipo(r, 'tipo', 'alarme')).length, n_falha: R.filter((r) => temTipo(r, 'tipo', 'falha')).length,
        n_rede: R.filter((r) => temTipo(r, 'origem', 'rede')).length, n_equip: R.filter((r) => temTipo(r, 'origem', 'equipamento')).length,
        lim_med: mediana(inteiros.map((r) => r.lim)), tm_max: inteiros.length ? Math.max(...inteiros.map((r) => r.tm).filter((x) => x != null), -99) : null,
        tm_med: mediana(inteiros.map((r) => r.tm)), ef_med: mediana(inteiros.map((r) => r.ef)),
        iso_min: inteiros.some((r) => r.iso != null) ? Math.min(...inteiros.map((r) => r.iso).filter((x) => x != null)) : null });
      const ud = usinaDia[usinaDia.length - 1]; if (ud.tm_max === -99) ud.tm_max = null;
      /* a CASCATA da usina no dia (sg-perdas, 15/10/2026, pagina Confiabilidade e perdas): a energia CC e CA somadas dos inversores com o
         dia INTEIRO e os dois lados (o mesmo metodo da conversao do sg_frota_dia), em MWh, e quantos entraram (n_cc). A pagina so usa o dia em
         que n_cc e o parque inteiro: com inversor faltando, a soma do logger fica abaixo do medidor e a "perda" seria cobertura */
      const cas = inteiros.filter((r) => r.ecc != null && r.eca != null && r.ecc > 0);
      const somaM = (k) => Math.round(cas.reduce((a, r) => a + r[k], 0)) / 1000;
      ud.n_cc = cas.length; ud.ecc = cas.length ? somaM('ecc') : null; ud.eca = cas.length ? somaM('eca') : null;
      const pf = {};
      for (const r of R) for (const [f, n] of Object.entries(r.ev || {})) { const o = pf[f] || (pf[f] = { n_inv: 0, amostras: 0 }); o.n_inv += 1; o.amostras += n; }
      for (const [f, o] of Object.entries(pf)) famDia.push({ d, ms: msBrt(d), ufv: u, fam: f, tipo: (FAM[f] || {}).tipo || null,
        origem: (FAM[f] || {}).origem || null, n_inv: o.n_inv, amostras: o.amostras });
    }
  }
  const ordDU = (x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.ufv < y.ufv ? -1 : x.ufv > y.ufv ? 1 : (x.fam || '') < (y.fam || '') ? -1 : 1);
  usinaDia.sort(ordDU); famDia.sort(ordDU);
  pesos['sg_saude.json'] = await escreve('sg_saude.json', { gerado_em: agora, esquema: 1,
    fonte: 'familias, tipo e origem: manual do usuario do SG350HX, secao 8.1 (p. 105 a 113)',
    unidade_cascata: 'usina_dia: ecc e eca MWh, a energia CC e CA somadas dos n_cc inversores com o dia inteiro e os dois lados integrados da potencia'
      + ' de 5 min x 5/60 h (o kWh de cada inversor arredondado; a soma em MWh); n_inv inversores com o dia inteiro',
    familias: S.FAIXAS.map(([fam, tipo, origem, fx]) => ({ fam, tipo, origem, codigos: fx.map(([a, b]) => (a === b ? String(a) : a + '-' + b)).join(', ') })),
    usina_dia: usinaDia, familia_dia: famDia });
  /* -------- A FROTA DIA A DIA (sg-frota-dia, 14/10/2026): o que a pagina PV · Sungrow precisa de TODOS os inversores do parque num arquivo so,
     sem baixar os 9 sg_saude_<usina> (~650 KB cada): por posicao e dia (os ultimos DIAS_STR dias), em inteiros. e e ec kWh (energia CA pelo
     contador), cv a conversao CA/CC x 1000 (os dois lados da potencia de 5 min, so dia inteiro), sm a string mais fraca no pico (% das reais,
     inteiro), p um caractere por dia (1 parcial, 0 inteiro, - sem leitura). So o inversor que ocupa a posicao no dia (porU, a regra do sg_inv_dia) -------- */
  { const fDias = [...new Set(Object.values(porU).flat().map((x) => x.d))].sort().slice(-DIAS_STR), fIx = new Map(fDias.map((d, i) => [d, i])), F = {};
    const ri = (x, k) => (x == null ? null : Math.round(x * k));
    for (const L of Object.values(porU)) for (const x of L) {
      const i = fIx.get(x.d); if (i == null) continue;
      const o = F[x.chave] || (F[x.chave] = { e: new Array(fDias.length).fill(null), cv: new Array(fDias.length).fill(null), sm: new Array(fDias.length).fill(null), p: '-'.repeat(fDias.length) });
      const sd = STRB.disp.get(x.chave + '|' + x.d);
      o.e[i] = ri(x.e, 1); o.sm[i] = sd ? ri(sd.min_pct, 1) : null;
      // a conversao CA/CC so no dia INTEIRO e com os dois lados integrados da potencia de 5 min (o mesmo metodo)
      o.cv[i] = x.parcial === false && x.ecc > 0 && x.eca != null ? ri(x.eca / x.ecc, 1000) : null;
      o.p = o.p.slice(0, i) + (x.parcial == null ? '-' : x.parcial ? '1' : '0') + o.p.slice(i + 1);
    }
    pesos['sg_frota_dia.json'] = await escreve('sg_frota_dia.json', { gerado_em: agora, esquema: 1, janela_dias: DIAS_STR, dias: fDias,
      unidade: 'por posicao (usina/TS/inversor), um valor por dia de `dias`: e energia CA do dia, kWh (subida do contador); cv conversao CA/CC'
        + ' x 1000, as duas da potencia de 5 min x 5/60 h, so no dia inteiro; sm a string mais fraca no pico em % da mediana das reais (inteiro);'
        + ' p um caractere por dia: 1 parcial, 0 inteiro, - sem leitura', inv: F });
    console.log('  frota dia a dia: ' + Object.keys(F).length + ' posicoes x ' + fDias.length + ' dias'); }
  /* -------- o TS de cada LOGGER: a potencia dele a cada 5 min e a SOMA dos inversores que ele le, no mesmo carimbo.
     Contra o TS certo bate em quase todo instante; contra o vizinho erra por kW a cada instante (os TS de uma usina geram
     quase igual no dia, entao a energia do dia nao separa). Folga: 22 arredondamentos de 0,05 kW, ou 0,2 % ------- */
  const tsDoLogger = {};
  for (const [sn, o] of Object.entries(H.est)) {
    const votos = {};
    let dias = 0;
    for (const [d, pst] of Object.entries(H.pest[sn] || {})) {
      const porTs = {};
      for (const [isn, a] of Object.entries(ident)) {
        if (!a.pos.startsWith(o.ufv + '/')) continue;
        const pi = (H.pinv[isn] || {})[d]; if (!pi) continue;
        const t = a.pos.split('/')[1]; (porTs[t] || (porTs[t] = [])).push(pi);
      }
      /* a MEDIANA do erro instantaneo |soma dos inversores - logger|. Medido no M1 (28 a 30/09): o TS certo erra 0,2 a
         0,4 kW; o vizinho, 79 a 137 kW. A fracao de acertos (0,80 a 0,88) ficava encostada em qualquer limiar */
      const erro = {};
      for (const [t, Ls] of Object.entries(porTs)) {
        const e = [];
        for (const [h, v] of Object.entries(pst)) {
          if (!(v > 100)) continue;
          let s = 0, falta = false;
          for (const pi of Ls) { if (pi[h] == null) { falta = true; break; } s += pi[h]; }
          if (!falta) e.push(Math.abs(s - v));
        }
        if (e.length >= 20) { e.sort((a, b) => a - b); erro[t] = e[e.length >> 1]; }
      }
      const ord = Object.entries(erro).sort((a, b) => a[1] - b[1]);
      if (ord.length && ord[0][1] <= 2 && (ord.length === 1 || ord[1][1] >= 10)) { votos[ord[0][0]] = (votos[ord[0][0]] || 0) + 1; dias += 1; }
    }
    const melhor = Object.entries(votos).sort((a, b) => b[1] - a[1])[0];
    // a decisao PERSISTE no historico: a potencia de 5 min so guarda P_DIAS dias, e a prova de ontem continua valendo
    H.tsLogger = H.tsLogger || {};
    if (melhor && melhor[1] >= Math.max(2, 0.8 * dias)) H.tsLogger[sn] = { ts: melhor[0], por: 'potencia', dias: melhor[1], de: dias, d: Object.keys(H.pest[sn] || {}).sort().pop() };
    tsDoLogger[sn] = H.tsLogger[sn] || { ts: o.pasta, por: 'pasta', dias: 0, de: dias };
  }
  const trocados = Object.entries(tsDoLogger).filter(([sn, a]) => a.ts !== H.est[sn].pasta);
  console.log('  loggers: ' + Object.keys(tsDoLogger).length + ' · pela potencia ' + Object.values(tsDoLogger).filter((a) => a.por === 'potencia').length
    + ' · TS diferente da pasta: ' + trocados.map(([sn, a]) => H.est[sn].ufv + ' pasta ' + H.est[sn].pasta + ' -> ' + a.ts).join(', '));
  /* 🔴 UM LOGGER POR ELETROCENTRO EM CADA INSTANTE (sg-ts-logger): dois loggers no mesmo TS com instantes em comum NESTA rodada
     teriam as series fundidas no arquivo de 5 min (o ultimo a escrever ganha) e o acumulado nao se desfaz sozinho. Aborta antes de
     gravar o que depende do TS do logger: o sg_lidos nao anda e a proxima rodada rele. Logger trocado (o velho para, o novo comeca)
     nao tem instante em comum e passa */
  const etcDoLogger = (sn) => H.est[sn].ufv + '_' + tsDoLogger[sn].ts;
  const porEtcLogger = {};
  for (const sn of Object.keys(tsDoLogger)) (porEtcLogger[etcDoLogger(sn)] || (porEtcLogger[etcDoLogger(sn)] = [])).push(sn);
  const colisoes = [];
  for (const [k, sns] of Object.entries(porEtcLogger)) {
    if (sns.length < 2) continue;
    const dono = new Map(); let comuns = 0;
    for (const sn of sns) for (const t of new Set([...Object.keys(ptRodada[sn] || {}), ...Object.keys(etcRodada[sn] || {})])) {
      if (dono.has(t)) comuns += 1; else dono.set(t, sn); }
    if (comuns) colisoes.push(k + ': ' + sns.map((sn) => sn + ' (pasta ' + H.est[sn].pasta + ', pela ' + tsDoLogger[sn].por + ')').join(' e ') + ', ' + comuns + ' instante(s) em comum');
  }
  if (colisoes.length) throw new Error('dois loggers no mesmo eletrocentro, nada gravado do que depende do TS do logger: ' + colisoes.join(' · '));
  /* o reparo FEITO: o que releu o logger de CADA eletrocentro do `refazer`. O resto fica pendente, com aviso: sem o logger, o dia do
     arquivo nao tem por que ser trocado, e a marca, se andasse, encerraria o reparo sem efeito */
  const loggersReparo = new Set(Object.values(loggersPorReparo).flatMap((s) => [...s]));
  const etcsLidos = (id) => new Set([...loggersPorReparo[id]].filter((sn) => tsDoLogger[sn]).map(etcDoLogger));
  const feitos = reparos.filter((id) => REPAROS[id].refazer.every((k) => etcsLidos(id).has(k)));
  const semLogger = reparos.filter((id) => !semZip.includes(id) && !feitos.includes(id));
  if (semLogger.length) console.error('::warning::gen-sungrow: reparo ' + semLogger.join(', ') + ': os zips de ' + semLogger.map((id) => REPAROS[id].reler.join(', ')).join(' · ')
    + ' nao trouxeram logger de ' + semLogger.map((id) => REPAROS[id].refazer.filter((k) => !etcsLidos(id).has(k)).join(', ')).join(' · ') + '; a marca NAO anda');
  const refazEtc = new Set(feitos.flatMap((id) => REPAROS[id].refazer));
  /* os dias que o reparo substitui num eletrocentro: todo dia em que o PROPRIO logger dele leu alguma coisa nos zips relidos, no PT100 ou
     no eletrocentro (o logger sem sensor PT100 tambem limpa o sg_pt_). Dia em que so o logger de outro TS tem leitura nao entra: o dia
     legitimo de outra pasta nao se distingue dele sem reler essa pasta (no M1/TS7, os 212 dias do arquivo tem leitura do logger dele) */
  const diasDoEtc = {};
  for (const sn of loggersReparo) {
    if (!tsDoLogger[sn] || !refazEtc.has(etcDoLogger(sn))) continue;
    const s = diasDoEtc[etcDoLogger(sn)] || (diasDoEtc[etcDoLogger(sn)] = new Set());
    for (const t of [...Object.keys(ptRodada[sn] || {}), ...Object.keys(etcRodada[sn] || {})]) s.add(t.slice(0, 10));
  }
  if (reparos.length) console.log('  reparo ' + reparos.join(', ') + ': ' + loggersReparo.size + ' logger(s) relido(s); o dia relido substitui o dia em ' + ([...refazEtc].sort().join(', ') || 'nenhum eletrocentro'));
  const tsPid = (o) => { const a = o.logger && tsDoLogger[o.logger]; return a ? a : { ts: o.pasta, por: 'pasta' }; };
  const pidRows = [];
  for (const [id, o] of Object.entries(H.pid)) { const a = tsPid(o);
    for (const x of Object.values(o.dias)) pidRows.push({ ...x, ufv: o.ufv, ts: a.ts, ts_por: a.por, pid: o.end, chave: o.ufv + '/' + a.ts + '/' + o.end }); }
  pidRows.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.chave < y.chave ? -1 : 1));
  pesos['sg_pid_dia.json'] = await escreve('sg_pid_dia.json', { gerado_em: agora, esquema: 2,
    unidade: 'iso kΩ (impedancia de isolamento CA); v_max V e i_max mA de saida; t °C', serie: pidRows });
  const p5 = {};
  for (const [id, s] of Object.entries(H.pid5)) {
    const o = H.pid[id]; if (!o) continue;
    const u = o.ufv, ch = u + '/' + tsPid(o).ts + '/' + o.end;
    for (const [t, v] of Object.entries(s)) (p5[u] || (p5[u] = [])).push({ t, ms: Date.parse(t.replace(' ', 'T') + ':00Z') + 3 * 3600e3,
      chave: ch, iso: v[0], v: v[1], i: v[2], temp: v[3], al: v[4], fa: v[5], st: v[6] });
  }
  for (const [u, L] of Object.entries(p5)) {
    L.sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : x.chave < y.chave ? -1 : 1));
    pesos['sg_pid_5min_' + u + '.json'] = await escreve('sg_pid_5min_' + u + '.json', { gerado_em: agora, usina: u, esquema: 1, janela_dias: DIAS_5MIN, serie: L });
  }
  const estRows = [];
  for (const [sn, o] of Object.entries(H.est)) { const a = tsDoLogger[sn];
    for (const x of Object.values(o.dias)) estRows.push({ ...x, ufv: o.ufv, ts: a.ts, ts_por: a.por, logger: sn, chave: o.ufv + '/' + a.ts }); }
  estRows.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.chave < y.chave ? -1 : 1));
  pesos['sg_ts_dia.json'] = await escreve('sg_ts_dia.json', { gerado_em: agora, esquema: 2,
    unidade: 'p_max kW; sp_min kW e taxa_min ‰ (valores de CONFIGURACAO do logger, constantes; nao sao o despacho); inv_h_fora horas-inversor'
      + ' fora da rede com o eletrocentro gerando (n_ger5 amostras gerando, n_fora quantas com a rede legivel); pt1/pt2 °C (PT100 do barramento de BT do eletrocentro: _max, _min, _h hora do maximo,'
      + ' n_pt amostras validas; zero e 32767 sao sem leitura)', serie: estRows });
  /* o `sg_pt_5min_<usina>` (7 dias, um arquivo por usina) saiu em 06/10/2026: nenhum painel o lia desde o arquivo POR
     ELETROCENTRO, abaixo, que tem a mesma serie com o historico (varredura de consumidores no livro do pipeline) */
  /* -------- o PT100 de 5 min POR ELETROCENTRO, com o historico (DIAS_PT), para o grafico que acompanha o filtro de periodo
     da pagina (pedido de 04/10/2026). Seis meses das oito usinas num arquivo so passariam do teto de ~1.100 KB que a pagina
     baixa; por eletrocentro sao ~400 KB e a pagina baixa so o da caixa escolhida. 🔴 ACUMULATIVO: o historico interno nao
     guarda o 5 min do PT100 (memoria e peso), entao o que a rodada leu e FUNDIDO no arquivo publicado do
     eletrocentro (a rodada nova ganha no mesmo instante). Arquivo ausente (404) = primeira vez; outra falha de leitura
     aborta (regravar sem ele apagaria o acumulado). O historico inteiro so se constroi relendo os zips: ESQ_HIST 4 -------- */
  // todo eletrocentro com logger tem arquivo, mesmo vazio: URL que nao resolve deixa o painel em erro, nao vazio
  const etcs = new Set(Object.keys(H.est).filter((sn) => tsDoLogger[sn]).map((sn) => H.est[sn].ufv + '_' + tsDoLogger[sn].ts));
  const porEletrocentro = async (pref, rodada, campos, unidade, rotulo) => {
    const porEtc = {};
    for (const [sn, s] of Object.entries(rodada)) {
      const o = H.est[sn]; if (!o || !tsDoLogger[sn]) continue;
      const k = o.ufv + '_' + tsDoLogger[sn].ts;
      const m = porEtc[k] || (porEtc[k] = new Map());
      for (const [t, v] of Object.entries(s)) m.set(t, v);
    }
    let escritos = 0, linhas = 0;
    for (const k of [...etcs].sort()) {
      const novo = porEtc[k] || new Map();
      const ant = await leAnterior(pref + k + '.json');
      if (!novo.size && ant && !refazEtc.has(k)) continue;  // nada novo deste eletrocentro: o publicado continua valendo
      /* na releitura completa o dia relido SUBSTITUI o dia inteiro: o instante que so o publicado tem nesse dia veio de outro logger.
         No reparo, todo dia em que o logger do eletrocentro leu algo. Na rodada normal o dia funde (o lote do meio-dia traz so a tarde) */
      const dNovo = new Set([...novo.keys()].map((t) => t.slice(0, 10)));
      const diasNovos = refazEtc.has(k) ? new Set([...dNovo, ...(diasDoEtc[k] || [])]) : releTudo ? dNovo : new Set();
      const tudo = new Map(((ant && ant.serie) || []).filter((r) => !diasNovos.has(r.t.slice(0, 10))).map((r) => [r.t, campos.map((c) => r[c])]));
      for (const [t, v] of novo) tudo.set(t, v);
      const ts = [...tudo.keys()].sort();
      const corte = ts.length ? new Date(Date.parse(ts[ts.length - 1].slice(0, 10) + 'T00:00:00Z') - (DIAS_PT - 1) * 864e5).toISOString().slice(0, 10) : '';
      const serie = ts.filter((t) => t.slice(0, 10) >= corte).map((t) => { const v = tudo.get(t);
        const l = { t, ms: Date.parse(t.replace(' ', 'T') + ':00Z') + 3 * 3600e3 }; campos.forEach((c, i) => { l[c] = v[i]; }); return l; });
      const [u, tsx] = k.split('_');
      pesos[pref + k + '.json'] = await escreve(pref + k + '.json', { gerado_em: agora, usina: u, ts: tsx, esquema: 1, janela_dias: DIAS_PT, unidade, serie });
      escritos += 1; linhas += serie.length;
    }
    console.log('  ' + rotulo + ' por eletrocentro: ' + escritos + ' arquivo(s) gravado(s), ' + linhas + ' linhas');
  };
  await porEletrocentro('sg_pt_', ptRodada, ['pt1', 'pt2', 'p'],
    'pt1/pt2 °C (PT100 do barramento de BT do eletrocentro); p kW (potencia do eletrocentro); ms epoch do instante (BRT)', 'PT100');
  /* -------- o ELETROCENTRO de 5 min, com o historico (DIAS_PT): potencia, capacidade em operacao (a soma do nominal dos
     inversores ligados), inversores na rede e quantidade. Mesmo acumulo do PT100; a noite (tudo zero) nao entra -------- */
  await porEletrocentro('sg_etc_', etcRodada, ['p', 'cap', 'rede', 'qtd'],
    'p kW (potencia do eletrocentro); cap kW (soma do nominal dos inversores em operacao); rede inversores conectados a rede;'
      + ' qtd inversores do eletrocentro; ms epoch do instante (BRT)', 'eletrocentro');

  /* -------- conferencia: energia do dia, logger x export do SCADA, mesmo inversor e dia -------- */
  let invSc = null;
  if (process.env.LOCAL_INV_SCADA) { let b = fs.readFileSync(process.env.LOCAL_INV_SCADA); if (b[0] === 0x1f) b = zlib.gunzipSync(b); invSc = JSON.parse(b.toString('utf8')); }
  else invSc = await puxa(BLOB + 'inv_scada_hist.json');
  const scK = new Map(((invSc && invSc.serie) || []).map((l) => [l.dia + '|' + l.ufv + '/' + l.ts + '/' + l.inv, l.kwh]));
  /* so o inversor-dia que o logger provou INTEIRO entra na comparacao; o resto e contado em n_parcial. O lado do SCADA
     nao tem marca de cobertura no historico (inv_scada_hist): dia parcial dele (30/07) continua aparecendo aqui, e e isso
     que a conferencia existe para mostrar */
  const conf = new Map();
  for (const L of Object.values(porU)) for (const x of L) {
    const s = scK.get(x.d + '|' + x.chave);
    if (s == null || x.e == null || s <= 0) continue;
    const k = x.d + '|' + x.ufv;
    const c = conf.get(k) || conf.set(k, { d: x.d, ufv: x.ufv, n: 0, n_parcial: 0, e_logger: 0, e_scada: 0, rs: [] }).get(k);
    if (x.parcial !== false) { c.n_parcial += 1; continue; }
    c.n += 1; c.e_logger += x.e; c.e_scada += s; c.rs.push(x.e / s);
  }
  const confRows = [...conf.values()].map((c) => ({ d: c.d, ufv: c.ufv, n: c.n, n_parcial: c.n_parcial,
    e_logger_mwh: c.n ? Math.round(c.e_logger) / 1000 : null, e_scada_mwh: c.n ? Math.round(c.e_scada) / 1000 : null,
    razao: c.n ? Math.round((c.e_logger / c.e_scada) * 10000) / 10000 : null,
    dentro_1pct: c.n ? Math.round(100 * c.rs.filter((x) => Math.abs(x - 1) <= 0.01).length / c.rs.length * 10) / 10 : null }))
    .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.ufv < y.ufv ? -1 : 1));
  pesos['sg_conf.json'] = await escreve('sg_conf.json', { gerado_em: agora, esquema: 2, serie: confRows });

  pesos['sg_ident.json'] = await escreve('sg_ident.json', { gerado_em: agora, esquema: 2, ident, busca,
    sem_posicao: semPos.map((sn) => ({ sn, ufv: H.inv[sn].ufv, pasta: H.inv[sn].pasta, ultimo_dia: Object.keys(H.inv[sn].dias).sort().pop() })) });
  pesos['sg_disp_hist.json'] = await escreve('sg_disp_hist.json', DH);
  H.reparos.push(...feitos);                               // a marca do reparo so anda na rodada que grava o historico
  pesos['sg_hist.json'] = await escreve('sg_hist.json', H);
  pesos['sg_lidos.json'] = await escreve('sg_lidos.json', { gerado_em: agora, zips: Object.fromEntries(lidos) });
  // o sinal de GRAVOU, separado do vermelho do recusado do cofre: os passos que leem os sg_* dependem dele, nao do verde do passo
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'gravou=1\n');
  if (!process.env.LOCAL_OUT_DIR) LD.podaProprios();   // a copia do sg_* que esta rodada nao gravou nem leu sai do disco (e do cache)
  for (const [k, v] of Object.entries(pesos)) if (!k.startsWith('hist/sg_str_')) console.log('  ' + k.padEnd(24) + ' ' + (v / 1024).toFixed(0).padStart(6) + ' KB');
  { const h = Object.entries(pesos).filter(([k]) => k.startsWith('hist/sg_str_')); if (h.length) console.log('  hist/sg_str_* (arquivo mensal)  '
    + h.length + ' blobs, ' + (h.reduce((s, [, v]) => s + v, 0) / 1048576).toFixed(1) + ' MB, maior ' + (Math.max(...h.map(([, v]) => v)) / 1024).toFixed(0) + ' KB'); }
  const cf = confRows.filter((c) => c.n >= 10);
  if (cf.length) { const rz = cf.map((c) => c.razao).sort((a, b) => a - b);
    console.log('  conferencia logger x SCADA: ' + cf.length + ' usina-dias · razao p01 ' + rz[Math.floor(rz.length * 0.01)] + ' p50 ' + rz[rz.length >> 1] + ' p99 ' + rz[Math.floor(rz.length * 0.99)]
      + ' · inversor-dias fora por parcial: ' + confRows.reduce((s, c) => s + c.n_parcial, 0)
      + ' · usina-dias fora de 1 %: ' + confRows.filter((c) => c.razao != null && Math.abs(c.razao - 1) > 0.01).map((c) => c.d + ' ' + c.ufv + ' ' + c.razao).join(', ')); }
  console.log('fim em ' + Math.round((Date.now() - t0) / 1000) + ' s');
  if (recusadosCofre) { console.log('::error::' + recusadosCofre + ' zip(s) recusado(s) pelo cofre nao foram lidos (acima)'); process.exitCode = 1; }
})().catch((e) => { console.error('ERRO ' + e.message); process.exit(1); });
