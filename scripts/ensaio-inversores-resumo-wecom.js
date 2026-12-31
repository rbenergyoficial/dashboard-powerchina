'use strict';
/* ensaio-inversores-resumo-wecom.js · SEM REDE: a decisão, o corte do HTML, os textos e a fila do inversores-resumo-wecom.js (31/12/2026).
 * O contêiner é simulado, com a gravação condicional de verdade (etag). Cada guarda é provada com o defeito plantado. */
const crypto = require('crypto');
const { Readable } = require('stream');
const M = require('./inversores-resumo-wecom');
let falhas = 0, oks = 0;
const ok = (c, m) => { if (c) { oks++; console.log('ok    ' + m); } else { falhas++; console.log('FALHOU ' + m); } };
const lanca = async (f, re, m) => { try { await f(); ok(false, m + ' (não reprovou)'); } catch (e) { ok(re.test(e.message), m + ' [' + e.message.slice(0, 70) + ']'); } };
const H = (s) => Date.parse(s + ':00-03:00');

/* o HTML do Downloads em miniatura, na mesma forma */
function html(v) {
  v = Object.assign({ subst: 267, trinta: 40, graf: 'M1 32' }, v);
  const folha = (l) => '<main class="m-' + l + '" lang="' + l + '"><header class="topo"><div><nav class="lg"><b></b><label for="lg-zh" title="中文"><svg></svg></label></nav>'
    + '<a class="ib" href="data:application/pdf;base64,AAAA" download="x.pdf"><svg></svg></a></div></header><section class="ind">'
    + '<div class="it"><b>Substituições</b><strong>' + v.subst + '</strong></div><div class="it"><b>Últimos 30 dias</b><strong>' + v.trinta + '</strong><span>x</span></div>' + '<div class="it"><b>c</b></div>'.repeat(8) + '</section>'
    + ('<section class="sec"><h2>g</h2><svg><text>' + v.graf + '</text></svg></section>').repeat(7)
    + '<section class="sec"><h2>Posições</h2><table><tr><td>SERIE-SECRETA</td></tr></table></section><p class="nota">Notas dos gráficos</p><p class="nota">nota da tabela</p><footer></footer></main>';
  return '<!doctype html><html><body>' + ['pt', 'en', 'zh'].map((l) => '<input class="ri" type="radio" name="idioma" id="lg-' + l + '"' + (l === 'en' ? ' checked' : '') + '>').join('') + folha('pt') + folha('en') + folha('zh') + '</body></html>\n';
}
function nuvem(v, sha) {
  const B = {}; let n = 0;
  const cont = { B, grav: [], getBlockBlobClient: (k) => ({
    download: async () => { if (!B[k]) throw Object.assign(new Error('404'), { statusCode: 404 }); return { etag: B[k].etag, readableStreamBody: Readable.from([B[k].b]) }; },
    upload: async (b, _t, o) => {
      if (cont.antes) { const f = cont.antes; cont.antes = null; f(k); }
      const c = o.conditions; if (c && c.ifMatch && (!B[k] || B[k].etag !== c.ifMatch)) throw Object.assign(new Error('412'), { statusCode: 412 });
      B[k] = { b: Buffer.from(b), etag: 'e' + (++n) }; cont.grav.push(k); },
  }) };
  cont.poe = (k, x) => { B[k] = { b: Buffer.isBuffer(x) ? x : Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)), etag: 'e' + (++n) }; };
  cont.json = (k) => (B[k] ? JSON.parse(B[k].b.toString()) : null);
  cont.dado = (v2, s) => { const h = html(v2); cont.poe('downloads/EN.html', h);
    cont.poe(M.RESUMO, { ultimo_lancamento: '2026-12-30', fonte: { sha256_16: s }, arquivos: { en: { html: 'downloads/EN.html', sha256_html: crypto.createHash('sha256').update(h).digest('hex') } },
      resumo: { substituicoes: 1267, ultimos_30_dias: 40, inversores_novos: 0, inversores_reparados: 8, fusiveis_danificados: 114, fusiveis_estoque: 3, garantia: { livres: 404, total: 432 } } }); };
  cont.dado(v, sha); cont.poe(M.FILA, { esquema: 1, itens: [{ id: 'rdo-2026-12-31' }] });
  return cont;
}
const ids = (c) => c.json(M.FILA).itens.map((i) => i.id).filter((i) => i.startsWith('inv-'));
const log = console.log; const mudo = async (f) => { console.log = () => {}; try { return await f(); } finally { console.log = log; } };

(async () => {
  const c = nuvem({}, 'aaaaaaaa1'); const roda = (h) => mudo(() => M.rodada(c, H(h)));
  ok((await roda('2026-12-31T10:00')).acao === 'inicio' && ids(c).length === 0, 'primeira rodada só guarda o ponto de partida: nada vai ao grupo');
  ok((await roda('2026-12-31T18:15')).acao === 'nada' && ids(c).length === 0, '18:15: ainda não entra na fila');
  ok((await roda('2026-12-31T18:20')).acao === 'diario' && ids(c).join() === 'inv-resumo-2026-12-31', '18:20: o diário entra na fila');
  ok((await roda('2026-12-31T18:25')).acao === 'nada' && ids(c).length === 1, '18:25: o diário não entra duas vezes');
  ok(c.json(M.FILA).itens[0].id === 'rdo-2026-12-31' && c.json(M.FILA).esquema === 1, 'os outros itens da fila ficam');
  /* a fila perde o item (outro workflow gravou por cima) */
  c.poe(M.FILA, { esquema: 1, itens: [{ id: 'rdo-2026-12-31' }] });
  await roda('2026-12-31T18:30'); ok(ids(c).length === 1, 'item que sumiu da fila é reposto');
  c.poe(M.FILA, { esquema: 1, itens: [] }); await roda('2026-12-31T19:25'); ok(ids(c).length === 0, 'depois de 60 min não repõe mais');
  /* atualização */
  c.dado({ subst: 268 }, 'bbbbbbbb1');
  ok((await roda('2027-01-01T09:00')).acao === 'viu', 'lançamento novo: marca e espera');
  ok((await roda('2027-01-01T09:15')).acao === 'espera', '15 min depois: espera');
  c.dado({ subst: 269 }, 'cccccccc1');
  ok((await roda('2027-01-01T09:20')).acao === 'viu', 'outro lançamento no meio: a espera recomeça');
  ok((await roda('2027-01-01T09:35')).acao === 'espera' && ids(c).length === 0, 'rajada não vira vários envios');
  ok((await roda('2027-01-01T09:40')).acao === 'atualizacao' && ids(c).join() === 'inv-atualiza-2027-01-01-cccccccc', '20 min quieto: um envio só');
  ok((await roda('2027-01-01T09:45')).acao === 'nada' && ids(c).length === 1, 'não repete a atualização');
  /* só mudou o que o resumo não mostra */
  c.dado({ subst: 269, trinta: 39 }, 'dddddddd1'); await roda('2027-01-01T11:00');
  ok((await roda('2027-01-01T11:30')).acao === 'nada' && ids(c).length === 1, 'mudança que o resumo não mostra (e o cartão dos 30 dias) não gera envio');
  /* só o gráfico mudou */
  c.dado({ subst: 269, graf: 'M1 33' }, 'eeeeeeee1'); await roda('2027-01-01T12:00');
  ok((await roda('2027-01-01T12:30')).acao === 'atualizacao', 'mudança só num gráfico gera envio');
  /* perto do diário e de noite */
  c.dado({ subst: 270 }, 'ffffffff1'); await roda('2027-01-01T17:30');
  ok((await roda('2027-01-01T17:55')).acao === 'espera', '17:55: fica para o diário');
  ok((await roda('2027-01-01T18:20')).acao === 'diario' && (await roda('2027-01-01T18:45')).acao === 'nada', 'o diário leva a mudança, sem segundo envio');
  c.dado({ subst: 271 }, 'abababab1'); await roda('2027-01-01T21:00');
  ok((await roda('2027-01-01T23:00')).acao === 'espera' && (await roda('2027-01-02T05:55')).acao === 'espera', 'de noite espera');
  ok((await roda('2027-01-02T06:00')).acao === 'atualizacao', 'às 06:00 vai');
  /* disputa pela fila */
  const d = nuvem({}, 'aaaaaaaa1'); d.antes = (k) => k === M.FILA && d.poe(M.FILA, { itens: [{ id: 'novo' }] });
  const antes = d.antes; d.antes = null; const g = d.getBlockBlobClient; let uma = true;
  d.getBlockBlobClient = (k) => { const x = g(k); if (k !== M.FILA) return x; return { download: x.download, upload: async (...a) => { if (uma) { uma = false; antes(k); } return x.upload(...a); } }; };
  await mudo(() => M.rodada(d, H('2026-12-31T18:20')));
  ok(d.json(M.FILA).itens.map((i) => i.id).join() === 'novo,inv-resumo-2026-12-31', 'fila gravada por outro no meio: relê e mantém os dois');
  /* o item e o HTML */
  const it = d.json(M.FILA).itens[1], h = d.B[it.arquivos[0]].b.toString();
  ok(/^boletim\/[A-Za-z0-9_./-]{1,160}$/.test(it.arquivos[0]) && /^[A-Za-z0-9_.-]{1,80}$/.test(it.id), 'id e caminho na forma que o servidor aceita');
  ok(!/SERIE-SECRETA|<table|application\/pdf|m-zh|lg-zh|中文/.test(h) && (h.match(/<main/g) || []).length === 2 && (h.match(/<\/html>/g) || []).length === 1, 'HTML: só português e inglês, sem tabela, série nem PDF');
  ok((h.match(/Notas dos gráficos/g) || []).length === 2 && !/nota da tabela/.test(h), 'HTML: fica só a nota dos gráficos');
  ok(/1,267 \(40 in the last 30 days\)/.test(it.texto) && /1\.267 \(40 nos últimos 30 dias\)/.test(it.texto_pt), 'textos com o número na forma de cada idioma');
  ok(d.grav.indexOf(it.arquivos[0]) < d.grav.indexOf(M.FILA) && d.grav.indexOf(M.FILA) < d.grav.indexOf(M.ESTADO), 'ordem: arquivo, fila, estado');
  /* defeitos plantados */
  await lanca(() => M.resumoHtml(html().replace(/<main class="m-zh[\s\S]*<\/main>/, '')), /idiomas/, 'HTML sem um idioma');
  await lanca(() => M.resumoHtml(html().replace('<h2>g</h2>', '')), /gráficos/, 'HTML com gráfico a menos');
  await lanca(() => M.resumoHtml(html().replace('application/pdf', 'x/y')), /PDF/, 'HTML sem o botão conhecido');
  const x = nuvem({}, 'aaaaaaaa1'); x.poe('downloads/EN.html', html({ subst: 1 }));
  await lanca(() => M.rodada(x, H('2026-12-31T18:20')), /não é o que o resumo diz/, 'HTML trocado no meio da publicação'); ok(ids(x).length === 0, 'e nada entrou na fila');
  await lanca(() => M.textos({ resumo: {}, ultimo_lancamento: '2026-12-30' }, '2026-12-31'), /resumo sem/, 'resumo sem número');
  console.log((falhas ? 'REPROVADO' : 'APROVADO') + ' · ' + oks + ' ok, ' + falhas + ' falha(s)'); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log = log; console.error(e); process.exit(1); });
