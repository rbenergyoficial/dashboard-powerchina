'use strict';
/*
 * inversores-resumo-wecom.js · o resumo de inversores e fusíveis ao grupo do WeCom (lote inversores-resumo-wecom, 31/12/2026).
 * Pedido: só os cartões e os gráficos, em português e inglês, todo dia no horário do Relatório Diário e sempre que os dados mudarem.
 *
 * Roda no fim do downloads-inversores.yml (a cada 5 min). NÃO envia: põe o item em boletim/fila.json e o timer boletimEnvio do servidor
 * (a cada 10 min, 06:00 às 20:50 de Brasília) manda uma vez só, pelo registro dele. Texto em inglês, texto em português e um HTML.
 *   diário       entra na fila a partir das 18:20, até 20:40; id inv-resumo-<dia>
 *   atualização  a origem mudou E o que o resumo mostra mudou; espera 20 min sem outro lançamento (uma rajada vira um envio só); entre 17:50 e
 *                18:20 fica para o diário; de noite fica para as 06:00; id inv-atualiza-<dia>-<chave>
 * O HTML sai do arquivo publicado do Downloads: ficam o cabeçalho, os cartões e os gráficos; saem as tabelas, o PDF e o chinês.
 * 🔴 Outro workflow grava a mesma fila sem condição: por 60 min cada rodada confere se o item continua lá e o repõe (o servidor não repete id).
 * Estado: boletim/inversores/estado.json. Só este workflow o grava (o `concurrency` dele deixa uma execução por vez).
 * Uso: node scripts/inversores-resumo-wecom.js [--seco <pasta>]    --seco mostra a decisão e grava o HTML na pasta; nada vai à nuvem
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const BASE = 'https://rbenergydata.blob.core.windows.net/dados/';
const RESUMO = 'downloads/inversores_fusiveis.json', ESTADO = 'boletim/inversores/estado.json', FILA = 'boletim/fila.json';
const DIARIO_DE = '18:20', FIM = '20:40', INICIO = '06:00', SEGURA_DE = '17:50';
const QUIETO_MS = 20 * 60e3, CONFERE_MS = 60 * 60e3;
const PORTUGUES = /[ãõçáéíóúâêô]|\b(?:de|do|da|dos|das|em|com|não|mês|dia|meta|usina|corte|geração)\b/i;   // a guarda do servidor para o texto em inglês

const brt = (ms) => { const s = new Date(ms - 3 * 36e5).toISOString(); return { dia: s.slice(0, 10), hm: s.slice(11, 16), min: s.slice(0, 16) }; };

/* o que fazer agora. Pura: E = estado (ou null), sha = impressão da origem, ms = agora */
function decide(E, sha, ms) {
  const { dia, hm } = brt(ms);
  if (hm >= DIARIO_DE && hm <= FIM && (!E || E.diario !== dia)) return { acao: 'diario' };
  if (!E) return { acao: 'inicio' };
  if (sha === E.base) return { acao: E.vista ? 'desfaz' : 'nada' };
  if (!E.vista || E.vista.sha !== sha) return { acao: 'viu' };
  if (ms - E.vista.desde < QUIETO_MS) return { acao: 'espera', motivo: 'lançamento recente' };
  if (hm < INICIO || hm > FIM) return { acao: 'espera', motivo: 'fora do horário' };
  if (hm >= SEGURA_DE && hm < DIARIO_DE) return { acao: 'espera', motivo: 'vai no diário' };
  return { acao: 'atualizacao' };
}

/* o HTML publicado em inglês (que já leva os três idiomas) vira o resumo: cartões e gráficos, em inglês e português */
function resumoHtml(h) {
  const erro = (m) => { throw new Error('HTML do Downloads fora da forma: ' + m); };
  const p = h.split(/(?=<main class="m-)/);
  if (p.length !== 4) erro((p.length - 1) + ' idiomas');
  const folhas = {};
  for (let m of p.slice(1)) {
    const lg = m.slice(15, 17);
    if (lg === 'zh') continue;
    const t = m.indexOf('<table'), i = m.lastIndexOf('<section class="sec">', t), u = m.lastIndexOf('</table>'), j = m.indexOf('<p class="nota">', u);
    if (t < 0 || i < 0 || j < 0) erro('tabelas em ' + lg);
    m = m.slice(0, i) + m.slice(j);
    let n = 0;
    m = m.replace(/<a class="ib" href="data:application\/pdf[^>]*>[\s\S]*?<\/a>/g, () => { n++; return ''; });
    if (n !== 1) erro('botão do PDF em ' + lg);
    n = 0;
    m = m.replace(/<label for="lg-zh"[\s\S]*?<\/label>/g, () => { n++; return ''; });
    if (n !== 1) erro('bandeira em ' + lg);
    n = 0;
    m = m.replace(/<p class="nota">[\s\S]*?<\/p>/g, (x) => (n++ ? '' : x));   // só a 1ª nota explica os gráficos; as outras são das tabelas
    const c = (r) => (m.match(r) || []).length;
    if (/<table/.test(m) || c(/<h2>/g) !== 7 || c(/class="it"/g) !== 10) erro(lg + ': ' + c(/<h2>/g) + ' gráficos e ' + c(/class="it"/g) + ' cartões');
    if (c(/<section/g) !== c(/<\/section>/g) || c(/<div/g) !== c(/<\/div>/g)) erro('marcação aberta em ' + lg);
    folhas[lg] = lg === 'en' ? m : m.replace(/<\/body>[\s\S]*$/, '');
  }
  if (!folhas.pt || !folhas.en) erro('falta português ou inglês');
  let cab = p[0], n = 0;
  cab = cab.replace(/<input class="ri"[^>]*id="lg-zh"[^>]*>/, () => { n++; return ''; });
  if (n !== 1 || !/<input class="ri"[^>]*id="lg-en"[^>]* checked>/.test(cab)) erro('seletor de idioma');
  const fim = '</body></html>\n';
  return cab + folhas.pt + folhas.en.replace(/<\/body>[\s\S]*$/, '') + fim;
}
/* o que a pessoa lê no resumo, sem o que muda sozinho com o calendário (a data e o cartão dos 30 dias) */
function lido(h) {
  const m = h.slice(h.indexOf('<main class="m-pt"'), h.indexOf('<main class="m-en"'));
  const t = m.replace(/<header[\s\S]*?<\/header>/, '').replace(/<div class="it"><b>Últimos 30 dias<\/b>[\s\S]*?<\/div>/, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  return crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
}

const MES = { en: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '), pt: 'jan fev mar abr mai jun jul ago set out nov dez'.split(' ') };
function textos(R, dia, atualizacao) {
  const r = R.resumo || {}, g = r.garantia || {};
  for (const k of ['substituicoes', 'ultimos_30_dias', 'inversores_novos', 'inversores_reparados', 'fusiveis_danificados', 'fusiveis_estoque']) {
    if (!Number.isFinite(r[k])) throw new Error('resumo sem ' + k);
  }
  if (!Number.isFinite(g.livres) || !Number.isFinite(g.total)) throw new Error('resumo sem a garantia');
  const d = (s, l) => { const [a, m, x] = String(s).slice(0, 10).split('-'); if (!(+m >= 1 && +x >= 1)) throw new Error('data ilegível: ' + s); return +x + (l === 'en' ? ' ' : '/') + MES[l][m - 1] + (l === 'en' ? ' ' : '/') + a; };
  const n = (v, l) => v.toLocaleString(l === 'en' ? 'en-US' : 'de-DE');   // de-DE: ponto de milhar também nos números de 4 algarismos
  const en = ['Mauriti PV Complex · Inverters and Fuses' + (atualizacao ? ' · update' : ''), d(dia, 'en') + ' · entries up to ' + d(R.ultimo_lancamento, 'en'), '',
    '🔧 Inverters replaced: ' + n(r.substituicoes, 'en') + ' (' + n(r.ultimos_30_dias, 'en') + ' in the last 30 days)',
    '📦 Inverters in stock: ' + n(r.inversores_novos, 'en') + ' new, ' + n(r.inversores_reparados, 'en') + ' repaired',
    '🛡️ Warranty replacements available: ' + n(g.livres, 'en') + ' of ' + n(g.total, 'en'),
    '⚡ Fuses: ' + n(r.fusiveis_danificados, 'en') + ' damaged, ' + n(r.fusiveis_estoque, 'en') + ' in stock',
    '📎 Summary attached, in English and Portuguese.'].join('\n');
  const pt = ['Complexo Fotovoltaico Mauriti · Inversores e fusíveis' + (atualizacao ? ' · atualização' : ''), d(dia, 'pt') + ' · lançamentos até ' + d(R.ultimo_lancamento, 'pt'), '',
    '🔧 Inversores substituídos: ' + n(r.substituicoes, 'pt') + ' (' + n(r.ultimos_30_dias, 'pt') + ' nos últimos 30 dias)',
    '📦 Inversores em estoque: ' + n(r.inversores_novos, 'pt') + ' novos, ' + n(r.inversores_reparados, 'pt') + ' reparados',
    '🛡️ Garantia disponível para troca: ' + n(g.livres, 'pt') + ' de ' + n(g.total, 'pt'),
    '⚡ Fusíveis: ' + n(r.fusiveis_danificados, 'pt') + ' danificados, ' + n(r.fusiveis_estoque, 'pt') + ' em estoque',
    '📎 Resumo em anexo, em português e inglês.'].join('\n');
  if (PORTUGUES.test(en)) throw new Error('o texto em inglês tem português: o servidor o recusaria');
  return { en, pt };
}

/* ── a nuvem (cont = ContainerClient, injetável) ── */
async function le(cont, nome) {
  try {
    const r = await cont.getBlockBlobClient(nome).download(), ch = [];
    for await (const x of r.readableStreamBody) ch.push(x);
    let b = Buffer.concat(ch);
    if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
    return { b, etag: r.etag };
  } catch (e) { if (e.statusCode === 404) return null; throw e; }
}
const sobe = (cont, nome, b, tipo, cond) => cont.getBlockBlobClient(nome).upload(b, b.length, { blobHTTPHeaders: { blobContentType: tipo }, conditions: cond });
async function enfileira(cont, item) {
  for (let i = 0; i < 5; i++) {
    const x = await le(cont, FILA);
    if (!x) throw new Error('não há ' + FILA);
    const F = JSON.parse(x.b.toString('utf8'));
    if (!Array.isArray(F.itens)) throw new Error(FILA + ' fora da forma');
    if (F.itens.some((k) => k.id === item.id)) return false;
    F.itens.push(item);
    try { await sobe(cont, FILA, Buffer.from(JSON.stringify(F, null, 1)), 'application/json', { ifMatch: x.etag }); return true; }
    catch (e) { if (e.statusCode !== 412 && e.statusCode !== 409) throw e; }
  }
  throw new Error('a fila mudou 5 vezes seguidas');
}

async function rodada(cont, ms, seco) {
  const jl = async (n) => { const x = await le(cont, n); return x && JSON.parse(x.b.toString('utf8')); };
  const R = await jl(RESUMO), E = await jl(ESTADO), t = brt(ms);
  const sha = R && R.fonte && R.fonte.sha256_16;
  if (!sha) throw new Error('o resumo publicado não traz a impressão da origem');
  const guarda = (x) => (seco ? null : sobe(cont, ESTADO, Buffer.from(JSON.stringify(x)), 'application/json'));
  const D = decide(E, sha, ms), S = Object.assign({}, E);
  if (E && E.item && ms - E.em < CONFERE_MS && !seco && await enfileira(cont, E.item)) console.log('::warning::o item ' + E.item.id + ' tinha sumido da fila e foi reposto');
  if (D.acao === 'nada' || D.acao === 'espera') return D;
  if (D.acao === 'desfaz') { S.vista = null; await guarda(S); return D; }
  if (D.acao === 'viu') { S.vista = { sha, desde: ms }; await guarda(S); return D; }
  const src = await le(cont, R.arquivos.en.html);
  if (!src) throw new Error('não há ' + R.arquivos.en.html);
  if (crypto.createHash('sha256').update(src.b).digest('hex') !== R.arquivos.en.sha256_html) throw new Error('o HTML publicado não é o que o resumo diz');
  const h = resumoHtml(src.b.toString('utf8')), ver = lido(h);
  if (D.acao === 'inicio') { await guarda({ base: sha, lido: ver, vista: null }); return D; }
  if (D.acao === 'atualizacao' && ver === E.lido) { S.base = sha; S.vista = null; await guarda(S); return { acao: 'nada', motivo: 'a origem mudou, o resumo não' }; }
  const diario = D.acao === 'diario', T = textos(R, t.dia, !diario), id = diario ? 'inv-resumo-' + t.dia : 'inv-atualiza-' + t.dia + '-' + sha.slice(0, 8);
  const nome = 'boletim/inversores/' + id + '/Mauriti_Inverters_Fuses_Summary_' + t.dia + '.html';
  const item = { id, tipo: 'inversores-resumo', dia: t.dia, criado: t.min, texto: T.en, texto_pt: T.pt, imagens: [], arquivos: [nome] };
  if (seco) return { acao: D.acao, item, html: h };
  await sobe(cont, nome, Buffer.from(h), 'text/html; charset=utf-8');
  await enfileira(cont, item);
  await guarda({ base: sha, lido: ver, vista: null, diario: diario ? t.dia : E.diario, item, em: ms });
  return { acao: D.acao, item };
}

async function main() {
  const s = process.argv.indexOf('--seco'), pasta = s > 0 && process.argv[s + 1];
  const r = await rodada(require('./lib-conteiner').conteiner('dados'), Date.now(), s > 0);
  console.log(r.acao + (r.motivo ? ' · ' + r.motivo : '') + (r.item ? ' · na fila: ' + r.item.id : ''));
  if (pasta && r.html) fs.writeFileSync(path.join(pasta, 'resumo.html'), r.html);
}

module.exports = { decide, resumoHtml, lido, textos, rodada, enfileira, ESTADO, FILA, RESUMO };
if (require.main === module) main().catch((e) => { console.error('::error::' + e.message); process.exit(1); });
