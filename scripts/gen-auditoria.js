'use strict';
/*
 * gen-auditoria.js — os arquivos da página Auditoria do SIGO (lote auditoria-pagina, 25/12/2026), uma vez por dia.
 *
 * Baixa as fontes já publicadas para uma pasta, roda as regras (scripts/auditoria/*.py), confere o resultado e só então grava. As regras não têm
 * achado digitado: o que é levantamento fixo mora em auditoria_base.json, no contêiner privado, e o gerador só o lê.
 *   auditoria_dados.json       sensores das estações: parados, desvios, o que voltou
 *   auditoria_sensores.json    cada sensor por dia
 *   auditoria_operacao.json    perdas por dia e usina, corte por mês e motivo
 *   auditoria_inversores.json  barramento, inversores e strings
 *   auditoria_fontes.json      energia bruta e líquida, SAGER, contas com dois valores
 *   auditoria_avisos.json      a lista curta que as páginas de origem leem (gravada por último)
 * A leitura do histórico de 5 min abre só os dias que faltam (até 3 por rodada, ~4 MB cada); os já lidos vêm do arquivo anterior.
 *
 * Env: a credencial pela lib-conteiner · LOCAL_DIR=<pasta com as fontes já baixadas> · LOCAL_OUT_DIR=<pasta> (não publica) · PYTHON
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');
const SAIDAS = ['auditoria_dados.json', 'auditoria_sensores.json', 'auditoria_operacao.json', 'auditoria_inversores.json', 'auditoria_fontes.json', 'auditoria_avisos.json'];
const US = Array.from({ length: 9 }, (_, i) => 'M' + (i + 1));
const FIXAS = ['estacao_dia.json', 'irr_ufv.json', 'relatorio_desempenho.json', 'executivo.json', 'perdas_diario.json', 'sg_ts_dia.json', 'sg_str_alarme.json', 'ref_hora.json', 'way2_daily.json',
  'sager_disp_30min.json', 'corte_gemeo.json', 'fontes_saude.json', 'sg_ident.json', 'auditoria_base.json'].concat(US.map((u) => 'sg_inv_dia_' + u + '.json'));
const local = (d, n) => path.join(d, n.replace(/\//g, '__'));
const abre = (b) => (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);

/* os meses da estação desde jul/2025 e os dias de 5 min que faltam */
function meses(hoje) { const o = []; for (let a = 2025, m = 7; ; m++) { if (m > 12) { m = 1; a++; } const k = a + '-' + String(m).padStart(2, '0'); if (k > hoje.slice(0, 7)) return o; o.push(k); } }
function faltam(ant, hoje) { const tem = new Set(((ant && ant.partes) || []).map((p) => p[0])), o = []; for (let i = 1; i <= 10 && o.length < 3; i++) { const d = new Date(Date.parse(hoje + 'T12:00Z') - i * 864e5).toISOString().slice(0, 10); if (!tem.has(d)) o.push(d); } return o; }

/* o resultado só é publicado se estiver inteiro. Devolve a lista de falhas. */
function confere(j, ant, hoje) {
  const f = [], ok = (c, m) => { if (!c) f.push(m); }, idade = (d) => (Date.parse(hoje + 'T12:00Z') - Date.parse(d.slice(0, 10) + 'T12:00Z')) / 864e5;
  const D = j['auditoria_dados.json'], I = j['auditoria_inversores.json'], F = j['auditoria_fontes.json'], S = j['auditoria_sensores.json'], O = j['auditoria_operacao.json'], V = j['auditoria_avisos.json'];
  ok(D.dias[1] > 500, 'série dos sensores curta: ' + D.dias[1]); ok(idade(D.fim) <= 4, 'estações paradas em ' + D.fim); ok(idade(I.fim) <= 5, 'inversores parados em ' + I.fim);
  ok(Object.keys(I.tmx).length === 56, 'eletrocentros: ' + Object.keys(I.tmx).length); ok(US.every((u) => D.estado[u] && S.v.poa[u].length === D.dias[1] && O.perdas.u[u]), 'usina faltando');
  ok(F.partes.length > 0 && F.partes.every((p) => p[1] > 0 && p[2] >= 0), 'perda até a subestação sem sentido'); ok(F.contas.length > 12, 'meses das contas: ' + F.contas.length);
  const A = D.achados.concat(I.achados, F.achados), ids = A.map((w) => w.id);
  ok(new Set(ids).size === ids.length, 'achado repetido: ' + ids.filter((x, i) => ids.indexOf(x) !== i)); ok(A.every((w) => ['aberto', 'acompanhar', 'encerrado'].includes(w.est) && /^\d{4}-\d\d-\d\d/.test(w.desde)), 'achado sem situação ou data');
  const serie = Object.assign({}, D.serie, I.serie, F.serie); ok(A.every((w) => serie[w.id] || serie[w.id.replace('-enc', '')]), 'achado sem série: ' + A.filter((w) => !serie[w.id] && !serie[w.id.replace('-enc', '')]).map((w) => w.id));
  ok(V.avisos.length === A.filter((w) => w.est !== 'encerrado').length, 'avisos não batem com os achados abertos');
  if (ant) ok(A.length >= ant / 2 && A.length <= ant * 2 + 10, 'achados foram de ' + ant + ' para ' + A.length);
  return f;
}

async function main() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-')), fontes = process.env.LOCAL_DIR || path.join(T, 'in'), out = path.join(T, 'out'), tr = path.join(T, 'tr'), hoje = new Date(Date.now() - 108e5).toISOString().slice(0, 10);
  [fontes, out, tr].forEach((d) => fs.mkdirSync(d, { recursive: true })); let c = null, mb = 0;
  if (!process.env.LOCAL_DIR) {
    c = require('./lib-conteiner').conteiner('dados');
    const le = async (n) => { const b = await c.getBlockBlobClient(n).downloadToBuffer(); mb += b.length / 1048576; const x = abre(b); fs.writeFileSync(local(fontes, n), x); return x; };
    const tenta = async (n) => { try { return await le(n); } catch (e) { if (e.statusCode === 404) return null; throw e; } };
    let ant = null; const a = await tenta('auditoria_fontes.json'); if (a) { ant = JSON.parse(a); fs.writeFileSync(path.join(fontes, 'auditoria_anterior.json'), a); }
    await le('sg_ts_dia.json'); const ets = [...new Set(JSON.parse(fs.readFileSync(local(fontes, 'sg_ts_dia.json'), 'utf8')).serie.map((x) => x.chave.replace('/', '_')))];
    const L = FIXAS.filter((n) => n !== 'sg_ts_dia.json').concat(meses(hoje).map((m) => 'estacao_30min_' + m.replace('-', '_') + '.json'), ets.map((k) => 'sg_pt_' + k + '.json')), H = faltam(ant, hoje).map((d) => 'hist/way2_' + d + '.json');
    const fila = L.map((n) => [n, le]).concat(H.map((n) => [n, tenta])); await Promise.all(Array.from({ length: 6 }, async () => { while (fila.length) { const [n, g] = fila.shift(); await g(n); } }));
    console.log('fontes:', L.length + H.length + 2, 'arquivos,', mb.toFixed(1), 'MB');
  }
  const py = process.env.PYTHON || 'python3', P = path.join(__dirname, 'auditoria');
  for (const a of [['achados_sensores.py', fontes, out], ['detalhe.py', fontes, out], ['barramento.py', fontes, tr], ['achados_inversores.py', fontes, tr, out], ['fontes_contas.py', fontes, out], ['avisos.py', out]]) {
    const r = spawnSync(py, ['-W', 'ignore', '-X', 'utf8', path.join(P, a[0]), ...a.slice(1)], { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(a[0] + ' falhou: ' + (r.stderr || String(r.error)).slice(-700));
    console.log(r.stdout.trim().split('\n').pop().slice(0, 200));
  }
  const j = {}; SAIDAS.forEach((n) => { const t = fs.readFileSync(path.join(out, n), 'utf8'); if (/\bNaN\b|\bInfinity\b/.test(t)) throw new Error(n + ' tem número inválido'); j[n] = JSON.parse(t); });
  let antes = null; if (c) try { antes = JSON.parse(abre(await c.getBlockBlobClient('auditoria_avisos.json').downloadToBuffer())).total || null; } catch (e) { if (e.statusCode !== 404) throw e; }
  const falhas = confere(j, antes, hoje); if (falhas.length) throw new Error('nada publicado: ' + falhas.join(' · '));
  j['auditoria_avisos.json'].total = ['dados', 'inversores', 'fontes'].reduce((s, n) => s + j['auditoria_' + n + '.json'].achados.length, 0); j['auditoria_avisos.json'].gerado_em = new Date().toISOString();
  for (const n of SAIDAS) {
    const z = zlib.gzipSync(Buffer.from(JSON.stringify(j[n]), 'utf8'));
    if (process.env.LOCAL_OUT_DIR) fs.writeFileSync(path.join(process.env.LOCAL_OUT_DIR, n), JSON.stringify(j[n]));
    else { if (!c) throw new Error('sem contêiner para gravar'); await c.getBlockBlobClient(n).upload(z, z.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } }); }
    console.log(process.env.LOCAL_OUT_DIR ? 'ensaio' : 'publicado', n, Math.round(z.length / 1024), 'KB');
  }
}
module.exports = { confere, faltam, meses, SAIDAS, FIXAS };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
