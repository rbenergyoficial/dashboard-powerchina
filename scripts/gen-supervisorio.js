'use strict';
/*
 * gen-supervisorio.js — o arquivo do dia da área Supervisório do SIGO (lote supervisorio, 28/12/2026), uma vez por dia.
 *
 * A área mostra os medidores do dia corrente (a página os lê direto do que já é publicado a cada 5 min) e o último dia GRAVADO do supervisório. Este
 * gerador faz só a segunda parte: acha o dia mais novo com o registro bruto completo no cofre, baixa, roda supervisorio/gera.py, confere e grava no
 * contêiner privado `dados`:
 *   supervisorio_posicoes.json  última posição de cada disjuntor e chave (memória do gerador; a página não lê)
 *   supervisorio_dia.json       o que a página lê (gravado por último)
 * Não fala com a usina: lê só a cópia de segurança. Que medida é cada ponto fica em supervisorio_base.json, no contêiner privado.
 * Dia já publicado não é refeito (FORCAR=1 refaz), salvo se saiu sem o estado dos inversores (`ies`): esse é refeito uma vez. Sem dia completo, a publicação anterior fica e a página mostra a data dela.
 *
 * Env: a credencial pela lib-conteiner · DIA=<AAAA-MM-DD> · FORCAR=1 · LOCAL_DIR=<pasta com as entradas do DIA> · LOCAL_OUT_DIR=<pasta> (não publica) · PYTHON
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');
const COFRE = 'backup-dados-scada', BANCOS = ['MRT', 'UFV_MRT'].concat([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => 'UFV_MRT' + String(n).padStart(2, '0')));
const FIXAS = ['sg_disp_inv_dia.json', 'estacao_logger_30min.json', 'estacao_dia.json', 'supervisorio_base.json', 'supervisorio_posicoes.json'];
const US = Array.from({ length: 9 }, (_, i) => 'M' + (i + 1)), PASTA = 'SCADA_DB/bruto/';
const abre = (b) => (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);
const soma = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);

/* da listagem do cofre: por dia, o arquivo mais novo de cada peça (o que mudou sobe ao lado, com ~AAAAMMDD-HHMMSS no fim) */
function porDia(nomes) {
  const D = {};
  for (const n of nomes) {
    const [base, v = ''] = n.split('~'); let m, k, d;
    if ((m = base.match(/^SCADA_DB\/bruto\/\d{4}-\d\d\/([A-Z_0-9]+)_(\d{4}-\d\d-\d\d)\.zip$/)) && BANCOS.includes(m[1])) { k = m[1]; d = m[2]; }
    else if ((m = base.match(/^SCADA_DB\/bruto\/alarmes\/\d{4}-\d\d\/alarms_(\d{4}-\d\d-\d\d)\.csv\.gz$/))) { k = 'alarmes'; d = m[1]; }
    else if ((m = base.match(/^Estacao_Meteorologica_Logger\/.*\/(M\d+)\/CRD_M[^/]*_Data_10m_(\d{4}-\d\d-\d\d)\.dat$/))) { k = 'estacao_' + m[1]; d = m[2]; }
    else continue;
    const x = (D[d] = D[d] || {}); if (!x[k] || v > x[k].v) x[k] = { n, v };
  }
  return D;
}
const completo = (x) => !!x && BANCOS.concat('alarmes').every((k) => x[k]);
/* o dia mais novo com tudo gravado e com os inversores já lidos */
function escolhe(D, diasInv, hoje) { return Object.keys(D).filter((d) => d < hoje && completo(D[d]) && diasInv.includes(d)).sort().pop() || null; }

/* falta publicar? Dia mais novo que o do ar: sim. O mesmo dia: só se foi gravado sem o estado dos inversores ou com regras de alarme antigas (rg). Mais velho: nunca */
const REGRA = 2, falta = (ja, dia) => !ja || !(ja.sup >= dia) || (ja.sup === dia && (!ja.ies || ja.rg !== REGRA));
/* inversores sem nenhum estado no dia. Não impede a publicação: sem ele, a tela segue pela potência */
const semEstado = (o) => Object.values(o.ies || {}).reduce((a, L) => a + L.filter((x) => !x || !x.length).length, 0);

/* o resultado só é publicado se estiver inteiro. Devolve a lista de falhas. */
function confere(o, dia) {
  const f = [], ok = (c, m) => { if (!c) f.push(m); }, tem = (v) => Array.isArray(v) && v.some((x) => x != null), S = o.s || {};
  ok(o.sup === dia, 'dia trocado: ' + o.sup); ok(o.rg === REGRA, 'versão das regras: ' + o.rg); ok(Object.keys(S).length > 700, 'séries: ' + Object.keys(S).length);
  ok(Object.keys(o.inv || {}).length === 1155, 'inversores: ' + Object.keys(o.inv || {}).length); ok(Object.keys(o.ip || {}).length === 56, 'eletrocentros com curva: ' + Object.keys(o.ip || {}).length);
  ok(Object.keys(o.ip || {}).every((k) => ((o.ies || {})[k] || []).length === o.ip[k].length) && !!o.ifa, 'estado dos inversores fora do lugar');
  ok(Object.keys(o.pos || {}).length > 200, 'posições: ' + Object.keys(o.pos || {}).length); ok(Object.keys(o.cha || {}).length === 56, 'chaves de eletrocentro: ' + Object.keys(o.cha || {}).length);
  ok(['T1.P', 'T2.P', 'T1.oleo', 'T2.oleo', 'PC.P', 'PC.U'].every((k) => tem(S[k])), 'transformador ou conexão sem leitura');
  ok(US.every((u) => tem(S[u + '.PP']) && tem(S[u + '.1.P']) && Array.isArray(o.irr[u]) && o.est10[u]), 'usina faltando');
  ok(Object.keys(S).filter((k) => /\.NTR$/.test(k)).reduce((a, k) => a + S[k], 0) > 7000, 'rastreadores demais fora');
  ok(o.ppc && ['P', 'Q', 'U', 'FP'].every((k) => o.ppc.s[k].length === 1441 && tem(o.ppc.s[k])), 'controlador sem série'); ok(Array.isArray(o.evt) && o.evtot > 0, 'sem a tabela de eventos'); ok(Array.isArray(o.rel), 'sem a lista de releituras');
  return f;
}

async function baixa(tmp) {
  const L = require('./lib-conteiner'), c = L.conteiner('dados'), r = L.conteiner(COFRE); let mb = 0;
  const de = async (k, n, a) => { const b = await k.getBlockBlobClient(n).downloadToBuffer(); mb += b.length / 1048576; fs.writeFileSync(path.join(tmp, a), k === c ? abre(b) : b); };
  const lista = async (p) => { const o = []; for await (const b of r.listBlobsFlat({ prefix: p })) o.push(b.name); return o; };
  const hoje = new Date(Date.now() - 108e5).toISOString().slice(0, 10), M = [...new Set([hoje.slice(0, 7), soma(hoje, -8).slice(0, 7)])];
  await Promise.all(FIXAS.map((n) => de(c, n, n)));
  const nomes = (await Promise.all(M.flatMap((m) => [PASTA + m + '/', PASTA + 'alarmes/' + m + '/', 'Estacao_Meteorologica_Logger/' + m.slice(0, 4) + '/' + m.slice(5)]).map(lista))).flat();
  const D = porDia(nomes), J = JSON.parse(fs.readFileSync(path.join(tmp, 'sg_disp_inv_dia.json'), 'utf8')), dia = process.env.DIA || escolhe(D, J.dias, hoje);
  if (!dia || !completo(D[dia])) throw new Error('nenhum dia completo no cofre');
  let ja = null; try { ja = JSON.parse(abre(await c.getBlockBlobClient('supervisorio_dia.json').downloadToBuffer())); } catch (e) { if (e.statusCode !== 404) throw e; }
  if (!falta(ja, dia) && !process.env.FORCAR && !process.env.DIA) return { c, dia: null, ja: ja.sup };
  const ate = JSON.parse(fs.readFileSync(path.join(tmp, 'supervisorio_posicoes.json'), 'utf8')).ate, F = [];
  for (const [k, x] of Object.entries(D[dia])) F.push([r, x.n, k === 'alarmes' ? 'alarms_' + dia + '.csv.gz' : k.startsWith('estacao_') ? k + '.dat' : k + '_' + dia + '.zip']);
  for (const d of Object.keys(D)) if (d > ate && d < dia && D[d].alarmes) F.push([r, D[d].alarmes.n, 'alarms_' + d + '.csv.gz']);   // os dias que as posições ainda não viram
  for (const k of new Set(Object.keys(J.inv).map((x) => x.split('/').slice(0, 2).join('_')))) F.push([c, 'sg_curva_' + k + '.json', 'sg_curva_' + k + '.json']);
  await Promise.all(Array.from({ length: 6 }, async () => { while (F.length) await de(...F.shift()); }));
  console.log('dia ' + dia + '; entradas:', mb.toFixed(1), 'MB'); return { c, dia };
}

async function main() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-')), ent = process.env.LOCAL_DIR || path.join(T, 'in'), out = process.env.LOCAL_OUT_DIR || path.join(T, 'out');
  [ent, out].forEach((d) => fs.mkdirSync(d, { recursive: true })); let c = null, dia = process.env.DIA;
  if (!process.env.LOCAL_DIR) { const b = await baixa(ent); c = b.c; dia = b.dia; if (!dia) { console.log('já publicado: ' + b.ja + '; nada a fazer'); return; } }
  const p = spawnSync(process.env.PYTHON || 'python3', ['-X', 'utf8', path.join(__dirname, 'supervisorio', 'gera.py'), ent, dia, out], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (p.status !== 0) throw new Error('gera.py falhou: ' + (p.stderr || String(p.error)).trim().slice(-600)); console.log(p.stdout.trim());
  const o = JSON.parse(fs.readFileSync(path.join(out, 'supervisorio_dia.json'), 'utf8')), falhas = confere(o, dia), se = semEstado(o); if (falhas.length) throw new Error('nada publicado: ' + falhas.join(' · '));
  if (se) console.log('::warning::' + se + ' inversores sem estado no dia; a tela mostra esses pela potencia');
  for (const n of ['supervisorio_posicoes.json', 'supervisorio_dia.json']) {
    const z = zlib.gzipSync(fs.readFileSync(path.join(out, n)), { level: 9 });
    if (c && !process.env.LOCAL_OUT_DIR) await c.getBlockBlobClient(n).upload(z, z.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'no-cache' } });
    console.log(c && !process.env.LOCAL_OUT_DIR ? 'publicado' : 'ensaio', n, Math.round(z.length / 1024), 'KB');
  }
}
module.exports = { REGRA, porDia, completo, escolhe, falta, semEstado, confere, BANCOS, FIXAS };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
