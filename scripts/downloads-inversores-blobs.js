'use strict';/*
 * downloads-inversores-blobs.js · CONFERE — o passo barato do downloads-inversores.yml (lote downloads-inversores-nuvem, 19/12/2026).
 *
 * Por que existe: o Downloads "Inversores e fusíveis" (XLSX, PDF e HTML em PT, EN e 中文) era refeito na rodada HORÁRIA do notebook. Em 19/12/2026
 * o notebook dormiu de 18/12 19:15 a 19/12 18:10, e os lançamentos das 10:19–17:10 só chegaram ao Downloads às 19:04. O servidor do Gestão
 * regrava o `acervo/inversores.json` no mesmo segundo de cada lançamento; o relógio dispara este workflow a cada 5 min, e este passo diz se o
 * que os arquivos usam mudou desde a última geração.
 *
 * A CHAVE é o sha256 (16) dos etags das três fontes: `acervo/inversores.json` (o SIGO), `sg_ident.json` (o registrador, que entra na conta
 * da garantia) e `acervo/inv_lotes.json` (o catálogo dos lotes). O resumo publicado leva a chave em `fonte.chave`; igual = nada a fazer.
 * Só o cabeçalho das fontes é lido (HEAD, sem corpo) e o resumo publicado tem ~1,4 KB: a conferência quase não gera saída do storage.
 * Mudou: baixa as três fontes para a pasta de trabalho e grava a chave DOS BYTES BAIXADOS (o etag do GET, não o do HEAD: se um lançamento
 * cair entre os dois, a chave fica a do que foi baixado e a próxima conferência refaz).
 *
 * 🔴 Ausência: só o 404 do blob. O arquivo do SIGO ausente ESTOURA (sem ele não há o que gerar); o registrador e o catálogo ausentes entram
 *    na chave como vazio e o gerador segue sem eles, dizendo no log (a garantia conta só as trocas, ou não sai).
 *
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = 'https://rbenergydata.blob.core.windows.net/dados/';
const FONTES = [
  { blob: 'acervo/inversores.json', arq: 'inversores.json', exige: true },
  { blob: 'sg_ident.json', arq: 'sg_ident.json', exige: false },
  { blob: 'acervo/inv_lotes.json', arq: 'inv_lotes.json', exige: false },
];
const RESUMO = 'downloads/inversores_fusiveis.json';

const chaveDe = (etags) => crypto.createHash('sha256').update(etags.map((e) => String(e || '').replace(/"/g, '')).join('|')).digest('hex').slice(0, 16);

/* LD = a lib-le-dados (injetável no ensaio). Devolve { mudou, chave, publicada, motivo } e, se mudou, grava as fontes em `pasta`. */
async function confere(LD, pasta, forca) {
  const cab = [];
  for (const f of FONTES) {
    const h = await LD.cabecalho(BASE + f.blob);
    if (h.status === 404 && f.exige) throw new Error('o arquivo do SIGO (' + f.blob + ') não existe no contêiner');
    cab.push(h.status === 404 ? '' : h.etag);
  }
  const pub = await LD.json(BASE + RESUMO);
  const publicada = pub && pub.fonte && pub.fonte.chave || null;
  const agora = chaveDe(cab);
  if (publicada === agora && !forca) return { mudou: false, chave: agora, publicada, motivo: 'as fontes são as da última geração' };
  /* mudou: baixa e refaz a chave pelos etags do que foi baixado */
  fs.mkdirSync(pasta, { recursive: true });
  const etags = [];
  for (const f of FONTES) {
    const x = await LD.pede(BASE + f.blob);
    if (x.status === 404) {
      if (f.exige) throw new Error('o arquivo do SIGO (' + f.blob + ') sumiu entre o cabeçalho e a leitura');
      try { fs.unlinkSync(path.join(pasta, f.arq)); } catch (e) { /* não havia */ }
      etags.push('');
      continue;
    }
    fs.writeFileSync(path.join(pasta, f.arq), x.buf);
    etags.push(x.etag);
  }
  const chave = chaveDe(etags);
  fs.writeFileSync(path.join(pasta, 'fontes.json'), JSON.stringify({ chave, etags: FONTES.map((f, i) => [f.blob, etags[i] || null]) }));
  const motivo = forca ? 'forçado' : !pub ? 'não há resumo publicado' : !publicada ? 'o resumo publicado não tem a chave das fontes' : 'uma fonte mudou';
  return { mudou: true, chave, publicada, motivo };
}

/*
 * downloads-inversores-blobs.js · ENVIA — grava no contêiner `dados` o que o monta_planilha.py gerou (lote downloads-inversores-nuvem, 19/12/2026).
 *
 * Antes de gravar, recusa (nada sobe) se:
 *   - o resumo não traz os 3 idiomas × XLSX, PDF e HTML, ou um arquivo da pasta não tem o tamanho e o sha256 que o resumo diz;
 *   - um PDF não começa por %PDF- ou tem menos de 20 kB;
 *   - a `fonte.chave` do resumo não é a das fontes baixadas (o gerador leu outra coisa);
 *   - a garantia não saiu (o catálogo dos lotes é obrigatório na nuvem; sem ele o cartão perde o número);
 *   - as substituições caíram mais de 2 % contra o publicado (a mesma guarda da rodada do Acervo: a lista só cresce; uma exclusão do
 *     administrador cabe na folga). Queda real e conferida passa com ACEITA_ENCOLHIMENTO=1 (o workflow_dispatch, uma rodada).
 * Ordem: os arquivos primeiro, só os que mudaram (o gerador é função do dado, byte a byte), e o resumo POR ÚLTIMO, em gzip: a tela lê o
 * resumo e só então pede os arquivos, então ela nunca aponta para um arquivo que ainda não subiu. Cada envio é conferido no contêiner
 * (tamanho, MD5, tipo e codificação), como na rodada do Acervo.
 */
const zlib = require('zlib');

const LANGS = ['pt', 'en', 'zh'];
const TIPO = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', html: 'text/html; charset=utf-8' };
const QUEDA_MAX = 0.02;

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const md5 = (b) => crypto.createHash('md5').update(b).digest('base64');

/* o que vai subir, conferido; lança com a lista de problemas */
function prepara(saida, fontes, publicado, aceita) {
  const gz = fs.readFileSync(path.join(saida, 'inversores_fusiveis.json.gz'));
  const R = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
  const prob = [];
  const arqs = [];
  for (const lg of LANGS) {
    const a = (R.arquivos || {})[lg];
    if (!a) { prob.push('o resumo não traz o idioma ' + lg); continue; }
    for (const ext of ['xlsx', 'pdf', 'html']) {
      const blob = a[ext];
      if (!blob || blob.indexOf('downloads/') !== 0) { prob.push(lg + '.' + ext + ': caminho ilegível no resumo'); continue; }
      let b;
      try { b = fs.readFileSync(path.join(saida, path.basename(blob))); } catch (e) { prob.push(blob + ' não foi gerado'); continue; }
      if (b.length !== a['bytes_' + ext] || sha(b) !== a['sha256_' + ext]) prob.push(blob + ' não é o que o resumo diz');
      if (ext === 'pdf' && (b.slice(0, 5).toString('latin1') !== '%PDF-' || b.length < 20000)) prob.push(blob + ' não é um PDF completo');
      const antes = publicado && publicado.arquivos && publicado.arquivos[lg] && publicado.arquivos[lg]['sha256_' + ext];
      arqs.push({ blob, buf: b, tipo: TIPO[ext], igual: antes === sha(b) });
    }
  }
  if (!R.fonte || R.fonte.chave !== fontes.chave) prob.push('a fonte do resumo (' + (R.fonte && R.fonte.chave) + ') não é a baixada (' + fontes.chave + ')');
  const g = R.resumo && R.resumo.garantia;
  if (!g || !(g.total > 0) || !(g.livres >= 0) || g.livres > g.total) prob.push('a garantia não saiu no resumo');
  const a0 = publicado && publicado.resumo && publicado.resumo.substituicoes, d0 = R.resumo && R.resumo.substituicoes;
  if (!(d0 > 0)) prob.push('o resumo não traz as substituições');
  else if (a0 && d0 < a0 && (a0 - d0) / a0 > QUEDA_MAX && !aceita) {
    prob.push('ENCOLHEU: substituições ' + a0 + ' -> ' + d0 + ' (queda de ' + (100 * (a0 - d0) / a0).toFixed(1) + ' %, limiar 2 %)');
  }
  if (prob.length) throw new Error(prob.join('; '));
  return { arqs, resumo: { blob: RESUMO, buf: gz, tipo: 'application/json', enc: 'gzip' }, R };
}

/* grava um blob e confere no contêiner */
async function grava(cont, x) {
  const bc = cont.getBlockBlobClient(x.blob);
  const m = md5(x.buf);
  await bc.uploadData(x.buf, { blobHTTPHeaders: { blobContentType: x.tipo, blobContentEncoding: x.enc || undefined, blobContentMD5: Buffer.from(m, 'base64') } });
  const p = await bc.getProperties();
  const got = [p.contentLength, p.contentMD5 ? Buffer.from(p.contentMD5).toString('base64') : null, p.contentType, p.contentEncoding || null];
  if (got[0] !== x.buf.length || got[1] !== m || got[2] !== x.tipo || got[3] !== (x.enc || null)) {
    throw new Error('conferência no contêiner falhou para ' + x.blob + ' (' + JSON.stringify(got) + ')');
  }
}

/* cont = ContainerClient (injetável); LD = lib-le-dados (injetável); devolve a lista do que subiu, na ordem */
async function envia(cont, LD, saida, pastaFontes, aceita) {
  const fontes = JSON.parse(fs.readFileSync(path.join(pastaFontes, 'fontes.json'), 'utf8'));
  const publicado = await LD.json('https://rbenergydata.blob.core.windows.net/dados/' + RESUMO);
  const P = prepara(saida, fontes, publicado, aceita);
  const subiu = [];
  for (const a of P.arqs) { if (a.igual) continue; await grava(cont, a); subiu.push(a.blob); }
  await grava(cont, P.resumo);
  subiu.push(P.resumo.blob);
  return { subiu, iguais: P.arqs.filter((a) => a.igual).length, R: P.R };
}

/* ---------------------------------------------------------------- a linha de comando
 * node scripts/downloads-inversores-blobs.js confere <pasta das fontes>        mudou=true|false no GITHUB_OUTPUT (FORCA=1 refaz igual)
 * node scripts/downloads-inversores-blobs.js envia <saida do gerador> <pasta das fontes>   (ACEITA_ENCOLHIMENTO=1 libera UMA queda)
 */
async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'confere' && a) {
    const r = await confere(require('./lib-le-dados'), a, process.env.FORCA === '1');
    console.log((r.mudou ? 'MUDOU' : 'igual') + ' · ' + r.motivo + ' · chave ' + r.chave + ' (publicada ' + (r.publicada || 'nenhuma') + ')');
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'mudou=' + r.mudou + '\n');
    return;
  }
  if (cmd === 'envia' && a && b) {
    const r = await envia(require('./lib-conteiner').conteiner('dados'), require('./lib-le-dados'), a, b, process.env.ACEITA_ENCOLHIMENTO === '1');
    const g = r.R.resumo.garantia;
    console.log('ENVIADO · ' + r.subiu.length + ' blob(s), ' + r.iguais + ' arquivo(s) igual(is) ao publicado · substituições ' + r.R.resumo.substituicoes
      + ' · garantia ' + g.livres + ' de ' + g.total + ' · lançamentos até ' + String(r.R.ultimo_lancamento).slice(0, 10));
    r.subiu.forEach((x) => console.log('  ' + x));
    return;
  }
  throw new Error('uso: node scripts/downloads-inversores-blobs.js confere <pasta> | envia <saida> <fontes>');
}

module.exports = { confere, chaveDe, FONTES, RESUMO, prepara, envia, grava, QUEDA_MAX };
if (require.main === module) main().catch((e) => { console.error('FALHOU: ' + e.message); process.exit(1); });
