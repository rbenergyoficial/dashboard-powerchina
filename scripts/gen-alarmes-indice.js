'use strict';
/*
 * gen-alarmes-indice.js — o ÍNDICE LEVE dos alarmes guardados (lote alarmes-indice, 22/11/2026).
 *
 * A tela "Alarmes e ocorrências" abre o arquivo de 7 dias; para ver a tendência de meses ela teria de baixar um arquivo por mês e por
 * fonte (o supervisório tem de 0,3 a 1,2 MB por mês na rede). O índice resume cada mês publicado em poucas contagens:
 *   hist/alarmes_indice.json = {esquema, gerado, fontes: {scada|logger|way2: {'AAAA-MM': {
 *     etag,                    a versão do mês que foi resumida (o mês só é relido quando ela muda);
 *     dias,                    dias com dado no mês;
 *     n,                       eventos que COMEÇARAM no mês (nível de cima: o grupo conta 1, os filhos não);
 *     p: [crítica, alta, média, baixa],  est: indicações de estado,  sp: sem prioridade nem estado;
 *     c: {classe: n},  u: {usina: n},
 *     ab,                      dos que começaram no mês, quantos seguem sem fim;
 *     her,                     os que vieram de meses anteriores ainda sem fim (não entram em n);
 *     tcu: [entradas, minutos, equipamentos],  red: [entradas, minutos, equipamentos]   (só no supervisório) }}}}
 * 🔴 INCREMENTAL: lista `hist/alarmes_` (nome + ETag, sem baixar) e só baixa o mês cujo ETag difere do guardado no índice. Reler os 26 meses
 *    do supervisório a cada rodada seriam ~17 MB de saída por rodada. REFAZ=1 relê todos.
 * 🔴 Só o 404 do índice é "primeira vez". Qualquer outra falha de leitura aborta: regravar sem ele obrigaria a reler tudo.
 * O índice só é regravado quando algum mês muda. Mês que sumiu da listagem sai do índice com aviso.
 * Roda no alarmes-scada.yml, depois do gen-alarmes-scada.js. Env: a credencial pela lib-conteiner · OUT=dados · REFAZ=1
 *      ensaio: LOCAL_OUT_DIR (lê e grava ali; o ETag é o SHA-1 do arquivo).
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');

const OUT = process.env.OUT || 'dados';
const ESQUEMA = 1, NOME = 'hist/alarmes_indice.json', PREFIXO = 'hist/alarmes_';
const RE_MES = /^hist\/alarmes_(scada|logger|way2)_(\d{4})_(\d{2})\.json$/;   // o detalhe (alarmes_det_…) e o armazém do logger (…_arm_…) ficam fora
const gunzipSe = (b) => (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);

// um mês publicado (de qualquer das três fontes) -> o resumo dele
function resume(o, mes) {
  const lista = o.ev ? o.ev.map((e) => ({ c: e.c, t: e.t, i: e.i, f: e.f, p: e.p, est: e.est }))
    : [...(o.eventos || []), ...(o.medidor_com || [])].map((e) => ({ c: e.c || e.regra, t: e.tag, i: e.ini, f: e.fim == null ? null : e.fim, p: e.p }));
  const r = { dias: Array.isArray(o.dias) ? o.dias.length : new Set(lista.filter((e) => e.i.slice(0, 7) === mes).map((e) => e.i.slice(0, 10))).size,
    n: 0, p: [0, 0, 0, 0], est: 0, sp: 0, c: {}, u: {}, ab: 0, her: 0 };
  for (const e of lista) {
    const m = (e.i || '').slice(0, 7);
    if (m < mes) { if (e.f === null) r.her++; continue; }
    if (m !== mes) continue;                       // começou depois do mês: não é deste arquivo
    r.n++;
    if (e.p >= 1 && e.p <= 4) r.p[e.p - 1]++; else if (e.est) r.est++; else r.sp++;
    r.c[e.c] = (r.c[e.c] || 0) + 1;
    const u = ((o.eq || {})[e.t] || {}).u || '?'; r.u[u] = (r.u[u] || 0) + 1;
    if (e.f === null) r.ab++;
  }
  const soma = (l) => (Array.isArray(l) ? [l.reduce((s, x) => s + x[2], 0), l.reduce((s, x) => s + x[3], 0), new Set(l.map((x) => x[1])).size] : null);
  if (o.tcu_com) r.tcu = soma(o.tcu_com);
  if (o.inv_red) r.red = soma(o.inv_red);
  return r;
}
// -> lista de erros de coerência do resumo ([] = coerente)
function confere(r) {
  const e = [], tot = (x) => Object.values(x).reduce((s, v) => s + v, 0);
  if (r.p.reduce((s, v) => s + v, 0) + r.est + r.sp !== r.n) e.push('prioridade + estado + sem prioridade ≠ n');
  if (tot(r.c) !== r.n) e.push('soma por classe ≠ n');
  if (tot(r.u) !== r.n) e.push('soma por usina ≠ n');
  if (r.ab > r.n) e.push('abertos > n');
  return e;
}

async function fontes() {
  if (process.env.LOCAL_OUT_DIR) {
    const dir = path.join(process.env.LOCAL_OUT_DIR, 'hist'), nomes = fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => 'hist/' + n) : [];
    const arq = (n) => path.join(process.env.LOCAL_OUT_DIR, n);
    return {
      lista: nomes.filter((n) => RE_MES.test(n)).map((n) => ({ nome: n, etag: crypto.createHash('sha1').update(fs.readFileSync(arq(n))).digest('hex') })),
      le: async (n) => (fs.existsSync(arq(n)) ? JSON.parse(gunzipSe(fs.readFileSync(arq(n))).toString('utf8')) : null),
      grava: async (n, buf) => { fs.mkdirSync(path.dirname(arq(n)), { recursive: true }); fs.writeFileSync(arq(n), buf); },
    };
  }
  const c = require('./lib-conteiner').conteiner(OUT), LD = require('./lib-le-dados'), lista = [];
  for await (const b of c.listBlobsFlat({ prefix: PREFIXO })) if (RE_MES.test(b.name)) lista.push({ nome: b.name, etag: b.properties.etag });
  return {
    lista,
    le: (n) => LD.json(LD.BASE + n),   // só o 404 é ausência (null); o resto estoura
    grava: (n, buf) => c.getBlockBlobClient(n).upload(buf, buf.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } }),
  };
}

async function main() {
  const F = await fontes();
  if (!F.lista.length) throw new Error('nenhum mês de alarmes publicado em ' + OUT + '/' + PREFIXO);
  const ant = process.env.REFAZ === '1' ? null : await F.le(NOME);
  if (ant && ant.esquema !== ESQUEMA) throw new Error('o índice publicado é de outro esquema (' + ant.esquema + '): rode com REFAZ=1');
  const novo = { scada: {}, logger: {}, way2: {} }, relidos = [], erros = [];
  for (const { nome, etag } of F.lista.sort((a, b) => (a.nome < b.nome ? -1 : 1))) {
    const [, fonte, a, m] = nome.match(RE_MES), mes = a + '-' + m, guardado = ant && ant.fontes[fonte] && ant.fontes[fonte][mes];
    if (guardado && guardado.etag === etag) { novo[fonte][mes] = guardado; continue; }
    const o = await F.le(nome);
    if (!o) { console.log('::warning::' + nome + ' sumiu entre a listagem e a leitura: fica de fora nesta rodada'); continue; }
    const r = resume(o, mes), e = confere(r);
    if (e.length) { erros.push(nome + ': ' + e.join('; ')); if (guardado) novo[fonte][mes] = guardado; continue; }   // mês incoerente não entra: fica o resumo anterior, se houver
    novo[fonte][mes] = { etag, ...r }; relidos.push(nome);
  }
  const sumidos = [];
  if (ant) for (const f of Object.keys(ant.fontes)) for (const mes of Object.keys(ant.fontes[f])) if (!novo[f] || !novo[f][mes]) sumidos.push(f + ' ' + mes);
  if (sumidos.length) console.log('::warning::meses que saíram do índice (não estão mais publicados): ' + sumidos.join(', '));
  const meses = Object.values(novo).reduce((s, x) => s + Object.keys(x).length, 0);
  if (!relidos.length && !sumidos.length && ant) console.log(NOME + ': nada mudou (' + meses + ' meses, nenhum relido), não regravado');
  else {
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify({ esquema: ESQUEMA, gerado: new Date().toISOString(), fontes: novo })));
    await F.grava(NOME, buf);
    console.log(NOME + ': ' + meses + ' meses (' + Object.entries(novo).map(([f, x]) => f + ' ' + Object.keys(x).length).join(', ') + '), ' + relidos.length + ' relido(s), ' + (buf.length / 1024).toFixed(1) + ' KB gzip');
  }
  if (erros.length) { console.log('::error::' + erros.length + ' mês(es) com resumo incoerente, fora do índice: ' + erros.join(' | ')); process.exitCode = 1; }
}

module.exports = { ESQUEMA, NOME, RE_MES, resume, confere };
if (require.main === module) main().catch((e) => { console.error('🔴 ' + (e.stack || e.message)); process.exit(1); });
