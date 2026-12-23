'use strict';
/*
 * gen-fprod.js — o dado da pagina "Funcao de produtividade" do portal, sozinho (lote fprod-auto, 20/11/2026). A regra esta em
 * `lib-fprod.js`; aqui so a leitura e a gravacao.
 *
 * Le:  `fprod-funcoes.json` (a lista versionada das tabelas, neste repositorio) e, do conteiner `dados`, os arquivos que ela declara
 *      (fprod/funcoes/…), o `cmp_30min.json` (a medicao de faturamento) e o proprio `fprod.json` da rodada anterior;
 *      do ONS, o arquivo aberto RESTRICAO_COFF_FOTOVOLTAICA_DETAIL (parquet) dos meses que a rodada refaz.
 * Grava: `fprod.json` (versao 2, um bloco por mes), em gzip.
 *
 * Cada rodada refaz o mes corrente e o anterior (e o mes que o blob ainda nao tem); os mais antigos ficam como estao gravados.
 * So o 404 do proprio blob e "primeira rodada": qualquer outra falha de leitura estoura sem gravar (lib-le-dados).
 * Mes que o ONS ainda nao publicou (403/404 do arquivo aberto) fica sem dia completo, e o que ja estava gravado e mantido.
 *
 * Env: a credencial de gravar pela lib-conteiner (DADOS_STORAGE ou o OIDC do job); a de ler pela lib-le-dados.
 *      Na maquina, sem rede: LOCAL_DIR=<pasta com cmp_30min.json e, se houver, fprod.json> · LOCAL_FUNCOES=<pasta com os CSV, pelo nome
 *      do ONS> · LOCAL_ONS=<pasta com AAAA_MM.parquet ou AAAA_MM.json> · LOCAL_OUT_DIR=<pasta de saida> · FPROD_LISTA=<outra lista> ·
 *      AGORA=<instante ISO, para o ensaio>
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const L = require('./lib-fprod');
const RO = require('./lib-ons-ref');   // o nome da coluna da referencia por usina, que o ONS trocou em 23/12/2026

const OUT = process.env.OUT || 'dados', NOME = 'fprod.json';
const ONS = 'https://ons-aws-prod-opendata.s3.amazonaws.com/dataset/restricao_coff_fotovoltaica_detail_tm/RESTRICAO_COFF_FOTOVOLTAICA_DETAIL_';
const COLUNAS = ['nom_conjuntousina', 'id_ons', 'din_instante', 'val_irradianciaverificado', 'flg_dadoirradianciainvalido', 'flg_geracaorestrita'];   // mais a da referencia
const LISTA = process.env.FPROD_LISTA || path.join(__dirname, 'fprod-funcoes.json');
const gunzip = (b) => (b && b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);
const LD = () => require('./lib-le-dados');

async function leDados(nome) {   // Buffer | null (so o 404 do proprio blob)
  if (process.env.LOCAL_DIR) { const p = path.join(process.env.LOCAL_DIR, nome.replace(/\//g, '__')); return fs.existsSync(p) ? gunzip(fs.readFileSync(p)) : null; }
  return gunzip(await LD().bytes(LD().BASE + nome));
}
async function leTabela(t) {
  if (process.env.LOCAL_FUNCOES) { const p = path.join(process.env.LOCAL_FUNCOES, t.arquivo); return fs.existsSync(p) ? fs.readFileSync(p) : null; }
  return leDados(t.blob);
}
/* o arquivo aberto do ONS: 403 e 404 = o operador ainda nao publicou o mes; o resto estoura */
function baixaOns(url) {
  return new Promise((ok, ko) => {
    const r = https.get(url, { timeout: 120000 }, (res) => {
      if (res.statusCode === 403 || res.statusCode === 404) { res.resume(); return ok(null); }
      if (res.statusCode !== 200) { res.resume(); return ko(new Error('HTTP ' + res.statusCode + ' no arquivo do ONS')); }
      const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => ok(Buffer.concat(c))); res.on('error', ko);
    });
    r.on('timeout', () => r.destroy(new Error('tempo esgotado no arquivo do ONS')));
    r.on('error', ko);
  });
}
async function leOnsMes(mes) {   // linhas (objetos com as colunas do dicionario de dados) | null
  const a = mes.replace('-', '_');
  let buf;
  if (process.env.LOCAL_ONS) {
    const pj = path.join(process.env.LOCAL_ONS, a + '.json'), pp = path.join(process.env.LOCAL_ONS, a + '.parquet');
    if (fs.existsSync(pj)) return JSON.parse(fs.readFileSync(pj, 'utf8'));
    if (!fs.existsSync(pp)) return null;
    buf = fs.readFileSync(pp);
  } else buf = await baixaOns(ONS + a + '.parquet');
  if (buf === null) return null;
  const { parquetReadObjects } = await import('hyparquet');
  const linhas = await parquetReadObjects({ file: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), columns: COLUNAS.concat(RO.colunaRef(await RO.colunasDoParquet(buf))) });
  return linhas.filter((l) => l.nom_conjuntousina === L.CONJUNTO);
}
async function escreve(obj) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 9 });
  if (process.env.LOCAL_OUT_DIR) { fs.writeFileSync(path.join(process.env.LOCAL_OUT_DIR, NOME), gz); return gz.length; }
  await require('./lib-conteiner').conteiner(OUT).getBlockBlobClient(NOME).upload(gz, gz.length, {
    blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
  return gz.length;
}

async function main() {
  const agoraMs = process.env.AGORA ? Date.parse(process.env.AGORA) : Date.now();
  if (!Number.isFinite(agoraMs)) throw new Error('AGORA ilegivel');
  const lista = JSON.parse(fs.readFileSync(LISTA, 'utf8'));
  const textos = {};
  for (const t of lista.tabelas) {
    const b = await leTabela(t);
    if (b === null) throw new Error('a tabela ' + t.blob + ' esta na lista e nao esta no conteiner (enviar com fprod-funcoes.js envia)');
    textos[t.blob] = b;
  }
  const T = L.montaTabelas(lista, textos);
  const antB = await leDados(NOME), anterior = antB === null ? null : JSON.parse(antB.toString('utf8'));
  const cmpB = await leDados('cmp_30min.json');
  if (cmpB === null) throw new Error('cmp_30min.json ausente: sem ele nao ha medicao');
  const P = L.planeja(T, anterior, agoraMs), ons = {};
  for (const m of P.refaz) ons[m] = await leOnsMes(m);
  const { saida, relato } = L.compoe({ lista, textos, ons, cmp: JSON.parse(cmpB.toString('utf8')), anterior, agoraMs });
  const bytes = await escreve(saida);
  relato.forEach((r) => console.log((/RETIDO|FORA/.test(r) ? '::warning::' : '') + r));
  saida.pendente_tabela.forEach((p) => console.log('::warning::PENDENTE-HUMANO · sem tabela da funcao do ONS para ' + p.mes + ' (' + p.usinas.join(', ') + '): sem ela ficam sem dado a curva, o maximo e o valor a 1.000 W/m2 dessas usinas; o resto sai pela geracao estimada do ONS'));
  console.log(NOME + ': ' + Object.keys(saida.meses).join(', ') + ' · ' + (anterior === null ? 'primeira rodada' : 'refeitos ' + (P.refaz.join(', ') || 'nenhum')) + ' · ' + Math.round(bytes / 1024) + ' KB gravados (gzip)');
}

if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
module.exports = { main, leOnsMes };
