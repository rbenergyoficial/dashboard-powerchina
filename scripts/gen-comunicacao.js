'use strict';
/*
 * gen-comunicacao.js — dados/comunicacao.json: o estado de comunicação dos equipamentos da usina, lido pela página /comunicacao/ do SIGO
 * (lote infra-comunicacao, fase 0, 20/12/2026). A conta inteira mora na lib-comunicacao.js; aqui só se lê e se grava. Nenhuma coleta nova:
 * lê só o que o gen-alarmes-scada.js já publica no mesmo contêiner `dados`, e roda no fim do alarmes-scada.yml, depois dele.
 *
 *   hist/alarmes_scada_AAAA_MM.json      todos os meses (a contagem mensal desde o começo) e os dois últimos (a janela de 30 dias)
 *   hist/alarmes_det_scada_AAAA_MM.json  os dois últimos meses: cada entrada de TCU sem comunicação, de quando a quando
 *   comunicacao_inventario.json          o cadastro (eletrocentros, rastreadores, posição no mapa), o mesmo do mapa_ativos.json do portal;
 *                                        fica no `dados` (privado), não no repositório (público)
 * Falha de leitura derruba a rodada: um mês faltando em silêncio mudaria os números sem nada ficar vermelho.
 * comunicacao-periodos (20/12/2026): grava também um arquivo por período que a página oferece na barra (Ano, Mês, 60d e 90d), lido só
 * quando o usuário o escolhe; o comunicacao.json (30 dias) segue igual e ganha `periodos`, a lista do que existe. Período só sai se TODOS os
 * meses dele têm o detalhe dos TCU (sem ele não se sabe quem terminou o dia sem comunicar): nada é preenchido com zero.
 *   comunicacao_90d.json             os últimos 90 dias (janelas 60 e 90)
 *   comunicacao_mes_AAAA_MM.json     cada mês (o mês em curso até o último dia com arquivo)
 *   comunicacao_ano_AAAA.json        cada ano (o primeiro mês com arquivo até o último)
 * Os de período são gravados ANTES do comunicacao.json: o índice nunca aponta para um arquivo que ainda não existe.
 * 💰 O mês fechado não muda: com CACHE_BLOB_DIR (actions/cache) só o blob de etag novo vem pela rede (lib-cache-blob.js).
 *
 * Env: a credencial pela lib-conteiner (o OIDC do job) · OUT_CONTAINER=dados · OUT_BLOB=comunicacao.json · INV_BLOB=comunicacao_inventario.json
 *      · CACHE_BLOB_DIR (opcional). Modo local: LOCAL_HIST_DIR (pasta com os alarmes_scada_*, alarmes_det_scada_* e o inventário) · LOCAL_OUT.
 */
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const C = require('./lib-comunicacao.js');
const OUT_CONTAINER = process.env.OUT_CONTAINER || 'dados';
const OUT_BLOB = process.env.OUT_BLOB || 'comunicacao.json';
const INV_BLOB = process.env.INV_BLOB || 'comunicacao_inventario.json';

const bruto = (b) => JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'));
const conteiner = (nome) => require('./lib-conteiner').conteiner(nome);

async function le() {
  const scada = {}, det = {};
  let inv = null;
  const guarda = (n, j) => { const m = C.mesDoNome(n); if (m) (m.det ? det : scada)[m.mes] = j; };
  if (process.env.LOCAL_HIST_DIR) {
    const dir = process.env.LOCAL_HIST_DIR;
    for (const n of fs.readdirSync(dir).sort()) if (C.mesDoNome(n)) guarda(n, bruto(fs.readFileSync(path.join(dir, n))));
    inv = bruto(fs.readFileSync(path.join(dir, INV_BLOB)));
    return { scada, det, inv };
  }
  const cont = conteiner(OUT_CONTAINER), cache = require('./lib-cache-blob').abre('dados-hist-alarmes');
  for (const pref of ['hist/alarmes_scada_', 'hist/alarmes_det_scada_']) {
    for await (const b of cont.listBlobsFlat({ prefix: pref })) if (C.mesDoNome(b.name)) guarda(b.name, bruto(await cache.baixa(cont, b)));
  }
  cache.poda(); cache.resumo();
  inv = bruto(await cont.getBlobClient(INV_BLOB).downloadToBuffer());
  return { scada, det, inv };
}

async function grava(obj, nome) {
  const json = JSON.stringify(obj), blob = nome || OUT_BLOB;
  if (process.env.LOCAL_OUT) { fs.writeFileSync(nome ? path.join(path.dirname(process.env.LOCAL_OUT), nome) : process.env.LOCAL_OUT, json); return { cru: json.length, rede: json.length }; }
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'));
  // sem createIfNotExists: o `dados` existe, e criar contêiner não é papel do gerador
  await conteiner(OUT_CONTAINER).getBlockBlobClient(blob).upload(gz, gz.length, {
    blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } });
  return { cru: json.length, rede: gz.length };
}

/* guarda de fechamento: devolve o que impede gravar (vazio = pode gravar). Exportada para o ensaio plantar o defeito. */
function problemas(out) {
  const p = [], S = (v) => v.reduce((a, b) => a + b, 0);
  if (out.esquema !== 2) p.push('esquema ' + out.esquema);
  if (!out.inv || !out.inv.ts || !out.inv.ts.length || !out.inv.trk) p.push('inventário sem eletrocentros ou rastreadores');
  if (!Array.isArray(out.dias) || out.dias.length !== C.ND) p.push('janela com ' + (out.dias || []).length + ' dias');
  const tcu = S(C.USINAS.map((u) => S(out.oc[u].tcu)));
  if (!tcu) p.push('nenhuma ocorrência de TCU em ' + C.ND + ' dias');
  const ult = out.dias && out.dias[out.dias.length - 1];
  if (ult !== out.ate) p.push('o último dia da janela (' + ult + ') não é o fim dos alarmes (' + out.ate + ')');
  if (!out.mes || !out.mes.meses || !out.mes.meses.length) p.push('sem a contagem mensal');
  for (const [k, v] of Object.entries(out.oc)) for (const [g, s] of Object.entries(v)) if (s.some((x) => !(x >= 0))) { p.push('ocorrência negativa ou ilegível em ' + k + '/' + g); break; }
  return p;
}

/* ── comunicacao-periodos: os períodos da barra ── */
const diaMais = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const mesMais = (m, n) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const CAMPOS_P = ['esquema', 'fonte', 'gerado', 'ate', 'dias', 'janelas', 'oc', 'eq', 'min', 'fim', 'nos', 'mais', 'eqd', 'hora', 'faltam'];
/* os meses de `de` a `ate` (AAAA-MM), todos com arquivo e com o detalhe dos TCU; null se falta algum */
function cobre(scada, det, de, ate) { const r = []; for (let m = de; m <= ate; m = mesMais(m, 1)) { if (!scada[m] || !det[m]) return null; r.push(m); } return r; }
/* a lista dos períodos possíveis: [nome do blob, faixa, meses, janelas, periodo] */
function periodos(scada, det, ATE) {
  const todos = Object.keys(scada).sort(), L = [], jn = (m) => scada[m].janela;
  const d90 = diaMais(ATE, -89), M90 = cobre(scada, det, d90.slice(0, 7), ATE.slice(0, 7));
  if (M90 && jn(M90[0]).de <= d90) L.push(['comunicacao_90d.json', { de: d90, ate: ATE }, M90, [60, 90], { tipo: 'w', chave: '90d' }]);
  for (const m of todos) if (det[m]) L.push(['comunicacao_mes_' + m.replace('-', '_') + '.json', { de: jn(m).de, ate: jn(m).ate }, [m], null, { tipo: 'mes', chave: m }]);
  for (const a of [...new Set(todos.map((m) => m.slice(0, 4)))]) {
    const ms = todos.filter((m) => m.slice(0, 4) === a), M = cobre(scada, det, ms[0], ms[ms.length - 1]);
    if (M) L.push(['comunicacao_ano_' + a + '.json', { de: jn(M[0]).de, ate: jn(M[M.length - 1]).ate }, M, null, { tipo: 'ano', chave: a }]);
  }
  return L;
}
/* a guarda de um período: devolve o que impede gravar (vazio = pode gravar). Exportada para o ensaio. */
function problemasP(o, faixa) {
  const p = [], nd = Math.round((Date.parse(faixa.ate + 'T12:00:00Z') - Date.parse(faixa.de + 'T12:00:00Z')) / 864e5) + 1;
  if (o.esquema !== 2) p.push('esquema ' + o.esquema);
  if (!Array.isArray(o.dias) || o.dias.length !== nd || o.dias[0] !== faixa.de || o.dias[nd - 1] !== faixa.ate || o.ate !== faixa.ate) p.push('dias de ' + (o.dias || [])[0] + ' a ' + o.ate + ' (' + (o.dias || []).length + ') ≠ ' + faixa.de + ' a ' + faixa.ate);
  if (!o.mais || !o.hora || !o.janelas || o.janelas.some((w) => !o.mais[w] || !o.hora[w] || w > nd)) p.push('janelas sem hora ou sem mais');
  if (!Array.isArray(o.faltam) || o.faltam.length >= nd) p.push('nenhum dia com arquivo');
  for (const [k, v] of Object.entries(o.oc || {})) for (const [g, s] of Object.entries(v)) if (s.length !== nd || s.some((x) => !(x >= 0))) { p.push('ocorrência ilegível em ' + k + '/' + g); break; }
  for (const [k, v] of Object.entries(o.fim || {})) for (const [g, s] of Object.entries(v)) if (s.length !== nd || s.some((x) => !(x >= 0))) { p.push('fim do dia ilegível em ' + k + '/' + g); break; }
  return p;
}

async function main() {
  const { scada, det, inv } = await le();
  const dois = Object.keys(scada).sort().slice(-2);
  const falta = dois.filter((m) => !det[m]);
  if (falta.length) throw new Error('comunicacao.json NÃO gravado: falta o detalhe dos TCU de ' + falta.join(', '));
  const meses = Object.fromEntries(dois.map((m) => [m, { j: scada[m], det: det[m] }]));
  const out = C.monta({ meses, hist: scada, inv });
  const prob = problemas(out);
  if (prob.length) throw new Error('comunicacao.json NÃO gravado: ' + prob.join('; '));
  /* comunicacao-periodos: cada período possível, gravado antes do comunicacao.json; um período que não passa na guarda fica de fora (e a rodada sai 1) */
  const idx = { janelas: [], meses: [], anos: [] }, ultimo = Object.keys(scada).sort().pop(), ruins = [];
  let kb = 0;
  for (const [nome, faixa, MS, janelas, per] of periodos(scada, det, out.ate)) {
    let o;
    try { o = C.monta({ meses: Object.fromEntries(MS.map((m) => [m, { j: scada[m], det: det[m] }])), inv, faixa, janelas, ultimoMes: ultimo }); } catch (e) { ruins.push(nome + ': ' + e.message); continue; }
    const pp = problemasP(o, faixa); if (pp.length) { ruins.push(nome + ': ' + pp.join('; ')); continue; }
    const sub = { periodo: per }; for (const k of CAMPOS_P) sub[k] = o[k];
    kb += (await grava(sub, nome)).rede / 1024;
    if (per.tipo === 'w') idx.janelas.push(...janelas); else if (per.tipo === 'mes') idx.meses.push(per.chave); else idx.anos.push(per.chave);
  }
  out.periodos = idx;
  const t = await grava(out);
  const S = (v) => v.reduce((a, b) => a + b, 0), ud = C.ND - 1;
  console.log('comunicacao.json OK · ' + out.dias[0] + ' a ' + out.ate + ' · ' + out.mes.meses.length + ' meses no histórico · sem comunicar no fim do último dia: '
    + C.GRUPOS.map((g) => g + ' ' + S(Object.keys(out.fim).map((u) => out.fim[u][g][ud]))).join(' ') + ' · lista ' + out.abertos.length
    + ' · ' + (t.cru / 1024).toFixed(0) + ' KB crus, ' + (t.rede / 1024).toFixed(1) + ' KB na rede');
  console.log('períodos: ' + (idx.janelas.length ? 'últimos ' + idx.janelas.join(' e ') + ' dias · ' : '') + idx.meses.length + ' meses (' + (idx.meses[0] || '—') + ' a ' + (idx.meses[idx.meses.length - 1] || '—') + ') · '
    + idx.anos.length + ' anos (' + (idx.anos.join(', ') || '—') + ') · ' + kb.toFixed(1) + ' KB na rede; sem o detalhe dos TCU: ' + (Object.keys(scada).filter((m) => !det[m]).length) + ' meses');
  if (ruins.length) { console.error('::error::períodos NÃO gravados: ' + ruins.join(' | ')); process.exitCode = 1; }
}

module.exports = { le, problemas, problemasP, periodos };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
