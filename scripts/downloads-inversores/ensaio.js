'use strict';
/*
 * downloads-inversores/ensaio.js — ensaio SEM REDE da conferência e do envio (scripts/downloads-inversores-blobs.js) (lote downloads-inversores-nuvem, 19/12/2026).
 * O storage é simulado (a lib-le-dados e o ContainerClient injetados): nenhuma credencial, nenhum blob de verdade.
 * Cada caso planta o defeito e exige a reprovação com a mensagem certa; os casos bons exigem a decisão certa.
 * Uso: node scripts/downloads-inversores/ensaio.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const C = require('../downloads-inversores-blobs');
const E = C;

let falhas = 0, oks = 0;
const ok = (c, m) => { if (c) { oks++; console.log('ok    ' + m); } else { falhas++; console.log('FALHOU ' + m); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dlinv-'));
const BASE = 'https://rbenergydata.blob.core.windows.net/dados/';

/* o storage simulado: blobs = { nome: { buf, etag } }; erro = { nome: 'mensagem' } */
function ld(blobs, erro) {
  const pede = async (url, h, metodo) => {
    const n = url.replace(BASE, '');
    if (erro && erro[n]) throw new Error(erro[n]);
    const b = blobs[n];
    if (!b) return { status: 404 };
    return metodo === 'HEAD' ? { status: 200, etag: b.etag } : { status: 200, etag: b.etag, buf: b.buf };
  };
  return { cabecalho: (u) => pede(u, null, 'HEAD'), pede: (u) => pede(u, null, 'GET'),
    json: async (u) => { const x = await pede(u, null, 'GET'); return x.status === 404 ? null : JSON.parse(zlib.gunzipSync(x.buf).toString('utf8')); } };
}
function conteiner(blobs, falhaEm) {
  const ordem = [];
  return { ordem, getBlockBlobClient: (n) => ({
    uploadData: async (buf, o) => {
      if (falhaEm === n) throw new Error('simulado: rede caiu em ' + n);
      const h = o.blobHTTPHeaders;
      blobs[n] = { buf, etag: '"' + sha(buf).slice(0, 8) + '"', tipo: h.blobContentType, enc: h.blobContentEncoding || null, md5: h.blobContentMD5 };
      ordem.push(n);
    },
    getProperties: async () => { const b = blobs[n]; return { contentLength: b.buf.length, contentMD5: b.md5, contentType: b.tipo, contentEncoding: b.enc }; },
  }) };
}

/* uma saída do gerador, coerente; `muda` altera o conteúdo de um arquivo; `R` mexe no resumo */
function saida(opc) {
  opc = opc || {};
  const d = tmp();
  const arquivos = {};
  for (const [lg, suf] of [['pt', ''], ['en', '_EN'], ['zh', '_ZH']]) {
    const a = {};
    for (const ext of ['xlsx', 'pdf', 'html']) {
      const nome = 'Inversores_Fusiveis_Mauriti' + suf + '.' + ext;
      let b = ext === 'pdf' ? Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(30000, lg)]) : Buffer.from(ext + ' ' + lg + ' ' + (opc.versao || 1));
      if (opc.pdfRuim && ext === 'pdf' && lg === 'en') b = Buffer.concat([Buffer.from('<html>erro'), Buffer.alloc(30000, ' '), Buffer.from('</html>')]);   // grande, mas não é PDF
      if (opc.pdfCurto && ext === 'pdf' && lg === 'zh') b = Buffer.from('%PDF-1.7\n%%EOF');   // começa certo, mas cortado
      fs.writeFileSync(path.join(d, nome), b);
      a[ext] = 'downloads/' + nome; a['bytes_' + ext] = b.length; a['sha256_' + ext] = sha(b);
    }
    arquivos[lg] = a;
  }
  if (opc.arquivoTrocado) fs.writeFileSync(path.join(d, 'Inversores_Fusiveis_Mauriti_ZH.xlsx'), 'outro conteúdo');
  const R = { gerado: '2026-12-19T21:00:00-03:00', ultimo_lancamento: '2026-12-19', arquivos,
    resumo: { substituicoes: opc.subs || 316, garantia: opc.semGarantia ? null : { versao: 'SG350HX-V116', chegada: '2026-12-14', total: 432, instaladas: 16, livres: 416, registrador: true } },
    fonte: { sha256_16: 'abc', modificadoEm: '2026-12-19T17:10:22', chave: opc.chave === undefined ? 'K1' : opc.chave } };
  fs.writeFileSync(path.join(d, 'inversores_fusiveis.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(R))));
  const f = tmp();
  fs.writeFileSync(path.join(f, 'fontes.json'), JSON.stringify({ chave: 'K1', etags: [] }));
  return { d, f, R };
}
const publicado = (R) => ({ buf: zlib.gzipSync(Buffer.from(JSON.stringify(R))), etag: '"pub"' });

async function deveFalhar(f, trecho, nome) {
  try { await f(); ok(false, nome + ' (passou, devia reprovar em "' + trecho + '")'); }
  catch (e) { ok(String(e.message).indexOf(trecho) >= 0, nome + ' reprova em "' + trecho + '"' + (String(e.message).indexOf(trecho) >= 0 ? '' : ' (veio: ' + e.message + ')')); }
}

(async () => {
  console.log('confere: a decisão');
  const fontes = () => ({ 'acervo/inversores.json': { buf: Buffer.from('{"BASE":1}'), etag: '"0x1"' }, 'sg_ident.json': { buf: Buffer.from('{}'), etag: '"0x2"' },
    'acervo/inv_lotes.json': { buf: Buffer.from('{"lotes":[]}'), etag: '"0x3"' } });
  const k = C.chaveDe(['"0x1"', '"0x2"', '"0x3"']);
  {
    const b = fontes(); b[C.RESUMO] = publicado({ fonte: { chave: k } });
    const r = await C.confere(ld(b), tmp(), false);
    ok(r.mudou === false, 'fontes iguais à última geração: não refaz');
    const r2 = await C.confere(ld(b), tmp(), true);
    ok(r2.mudou === true && r2.motivo === 'forçado', 'FORCA=1 refaz mesmo igual');
  }
  {
    const b = fontes(); b[C.RESUMO] = publicado({ fonte: { chave: k } }); b['acervo/inversores.json'].etag = '"0x9"';
    const p = tmp(); const r = await C.confere(ld(b), p, false);
    const f = JSON.parse(fs.readFileSync(path.join(p, 'fontes.json'), 'utf8'));
    ok(r.mudou && fs.existsSync(path.join(p, 'inversores.json')) && f.chave === C.chaveDe(['"0x9"', '"0x2"', '"0x3"']), 'lançamento novo (etag do SIGO mudou): refaz, baixa as fontes e grava a chave nova');
  }
  {
    const b = fontes(); b[C.RESUMO] = publicado({ fonte: { chave: k } }); b['sg_ident.json'].etag = '"0x8"';
    ok((await C.confere(ld(b), tmp(), false)).mudou, 'o registrador mudou (a garantia pode mudar): refaz');
  }
  {
    const b = fontes(); b[C.RESUMO] = publicado({ fonte: { chave: C.chaveDe(['"0x1"', '"0x2"', '']) } }); delete b['acervo/inv_lotes.json'];
    const p = tmp(); const r = await C.confere(ld(b), p, false);
    ok(r.mudou === false, 'catálogo ausente (404) entra na chave como vazio, sem estourar');
  }
  {
    const b = fontes(); const r = await C.confere(ld(b), tmp(), false);
    ok(r.mudou && r.motivo === 'não há resumo publicado', 'sem resumo publicado: refaz');
    b[C.RESUMO] = publicado({ resumo: {} });
    ok((await C.confere(ld(b), tmp(), false)).motivo === 'o resumo publicado não tem a chave das fontes', 'resumo da rodada do notebook (sem a chave): refaz');
  }
  {
    const b = fontes(); delete b['acervo/inversores.json'];
    await deveFalhar(() => C.confere(ld(b), tmp(), false), 'o arquivo do SIGO (acervo/inversores.json) não existe', 'arquivo do SIGO ausente');
    await deveFalhar(() => C.confere(ld(fontes(), { 'sg_ident.json': 'HTTP 403 AuthorizationFailure' }), tmp(), false), 'HTTP 403', 'leitura negada (403) não vira ausência');
    /* o 403 no CABEÇALHO, com o publicado igual ao que daria se o registrador não existisse: tratado como ausência, sairia "igual" calado */
    const b2 = fontes(); b2[C.RESUMO] = publicado({ fonte: { chave: C.chaveDe(['"0x1"', '', '"0x3"']) } });
    await deveFalhar(() => C.confere(ld(b2, { 'sg_ident.json': 'HTTP 403 AuthorizationFailure' }), tmp(), false), 'HTTP 403', '403 no cabeçalho não vira "igual"');
  }

  console.log('envia: as guardas');
  {
    const s = saida(); const blobs = {}; const c = conteiner(blobs);
    const r = await E.envia(c, ld(blobs), s.d, s.f, false);
    ok(r.subiu.length === 10 && c.ordem[c.ordem.length - 1] === 'downloads/inversores_fusiveis.json', 'primeira vez: 9 arquivos e o resumo POR ÚLTIMO');
    ok(blobs['downloads/inversores_fusiveis.json'].enc === 'gzip' && blobs['downloads/Inversores_Fusiveis_Mauriti.pdf'].tipo === 'application/pdf', 'resumo em gzip; tipos dos arquivos certos');
    const s2 = saida(); const c2 = conteiner(blobs);
    const r2 = await E.envia(c2, ld(blobs), s2.d, s2.f, false);
    ok(r2.subiu.length === 1 && r2.iguais === 9, 'mesma saída: só o resumo sobe, os 9 arquivos iguais ficam');
    const s3 = saida({ versao: 2 }); const c3 = conteiner(blobs);
    const r3 = await E.envia(c3, ld(blobs), s3.d, s3.f, false);
    ok(r3.subiu.length === 7, 'XLSX e HTML mudaram (PDF igual): sobem 6 e o resumo');
  }
  await deveFalhar(() => { const s = saida({ arquivoTrocado: true }); return E.envia(conteiner({}), ld({}), s.d, s.f, false); }, 'não é o que o resumo diz', 'arquivo diferente do resumo');
  await deveFalhar(() => { const s = saida({ pdfRuim: true }); return E.envia(conteiner({}), ld({}), s.d, s.f, false); }, 'não é um PDF completo', 'PDF que não é PDF (30 kB de HTML)');
  await deveFalhar(() => { const s = saida({ pdfCurto: true }); return E.envia(conteiner({}), ld({}), s.d, s.f, false); }, 'não é um PDF completo', 'PDF cortado (começa por %PDF-, poucos bytes)');
  await deveFalhar(() => { const s = saida({ chave: 'K0' }); return E.envia(conteiner({}), ld({}), s.d, s.f, false); }, 'não é a baixada', 'resumo de outra fonte');
  await deveFalhar(() => { const s = saida({ semGarantia: true }); return E.envia(conteiner({}), ld({}), s.d, s.f, false); }, 'a garantia não saiu', 'sem a garantia');
  {
    const pub = { 'downloads/inversores_fusiveis.json': publicado({ resumo: { substituicoes: 316 }, arquivos: {} }) };
    await deveFalhar(() => { const s = saida({ subs: 300 }); return E.envia(conteiner({}), ld(pub), s.d, s.f, false); }, 'ENCOLHEU: substituições 316 -> 300', 'queda de 5 % nas substituições');
    const s = saida({ subs: 315 }); ok((await E.envia(conteiner({}), ld(pub), s.d, s.f, false)).subiu.length === 10, 'uma exclusão (316 -> 315) cabe na folga');
    const s2 = saida({ subs: 300 }); ok((await E.envia(conteiner({}), ld(pub), s2.d, s2.f, true)).subiu.length === 10, 'ACEITA_ENCOLHIMENTO=1 libera a queda conferida');
  }
  {
    const blobs = {}; const s = saida();
    await deveFalhar(() => E.envia(conteiner(blobs, 'downloads/Inversores_Fusiveis_Mauriti_EN.pdf'), ld(blobs), s.d, s.f, false), 'rede caiu', 'falha no meio do envio');
    ok(!blobs['downloads/inversores_fusiveis.json'], 'falha no meio: o resumo NÃO sobe (a tela segue nos arquivos antigos, todos presentes)');
  }
  console.log((falhas ? 'REPROVADO' : 'APROVADO') + ' · ' + oks + ' ok, ' + falhas + ' falha(s)');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU: ' + e.stack); process.exit(1); });
