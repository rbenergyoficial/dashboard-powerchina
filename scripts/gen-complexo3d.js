'use strict';
/*
 * gen-complexo3d.js — o histórico que a página Complexo 3D do SIGO lê (lote complexo-3d, 01/01/2027). Roda no supervisorio.yml, depois do dia do Supervisório.
 *
 * Acha no cofre os dias fechados que o histórico ainda não tem (até 10 dias para trás, no máximo 4 por rodada), baixa a série de 5 min e os eventos deles,
 * roda complexo3d/historico.py, confere e grava no contêiner privado `dados`: complexo3d_{se,ppc,ts_…}_{15,dia}.json e complexo3d_ev.json.
 * Não fala com a usina: lê só a cópia de segurança. Que medida é cada ponto fica em complexo3d_pontos.json, no contêiner privado.
 * Sem dia novo, termina sem baixar nada além da lista dos dias. O complexo3d_se_dia.json é gravado por último: é ele que diz até onde o histórico vai.
 *
 * Env: a credencial pela lib-conteiner · LOCAL_OUT_DIR=<pasta> (não publica) · PYTHON
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');
const COFRE = 'backup-dados-scada', BANCOS = ['MRT', 'UFV_MRT'].concat([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => 'UFV_MRT' + String(n).padStart(2, '0')));
const GRUPOS = ['se', 'ppc', 'ts_M6M1M2M3M4', 'ts_M5M7M8M9'], MIN = { se: 150, ppc: 30, ts_M6M1M2M3M4: 185, ts_M5M7M8M9: 85 };
const SAIDAS = GRUPOS.map((g) => g + '_15').concat(GRUPOS.slice(1).map((g) => g + '_dia'), 'ev', 'se_dia');
const abre = (b) => (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b), soma = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);

/* da listagem do cofre: por dia, o arquivo mais novo de cada peça (o que mudou sobe ao lado, com ~AAAAMMDD-HHMMSS no fim) */
function porDia(nomes) {
  const D = {};
  for (const n of nomes) {
    const [base, v = ''] = n.split('~'); let m, k, d;
    if ((m = base.match(/^SCADA_DB\/saida\/\d{4}-\d\d\/([A-Z_0-9]+)_(\d{4}-\d\d-\d\d)\.zip$/)) && BANCOS.includes(m[1])) { k = m[1]; d = m[2]; }
    else if ((m = base.match(/^SCADA_DB\/bruto\/alarmes\/\d{4}-\d\d\/alarms_(\d{4}-\d\d-\d\d)\.csv\.gz$/))) { k = 'alarmes'; d = m[1]; }
    else continue;
    const x = (D[d] = D[d] || {}); if (!x[k] || v > x[k].v) x[k] = { n, v };
  }
  return D;
}
/* os dias fechados e completos que faltam, do mais velho ao mais novo */
function faltam(D, tem, hoje, max = 4) { return Object.keys(D).filter((d) => d < hoje && d >= soma(hoje, -10) && !tem.includes(d) && BANCOS.concat('alarmes').every((k) => D[d][k])).sort().slice(0, max); }

/* só publica se cada dia novo entrou inteiro e nada do que já havia sumiu. Devolve a lista de falhas */
function confere(antes, depois, dias) {
  const f = [], ok = (c, m) => { if (!c) f.push(m); };
  for (const g of GRUPOS) {
    const q = depois[g + '_15'] || {}, d = (depois[g + '_dia'] || {}).d || {}, d0 = antes[g + '_dia'].d, ate = (depois[g + '_dia'] || { dias: [] }).dias;
    for (const x of dias) {
      const a = Object.keys(q).filter((k) => q[k][x]).length, b = Object.keys(d).filter((k) => d[k][x]).length;
      ok(a >= MIN[g] && b === a, g + ' ' + x + ': ' + a + ' séries de 15 min e ' + b + ' do dia'); ok(ate.includes(x), g + ': sem o dia ' + x);
      ok(Object.keys(q).every((k) => !q[k][x] || q[k][x].length === 96), g + ' ' + x + ': série fora das 96 leituras');
    }
    const lim = soma(ate[ate.length - 1] || '2000-01-01', -399); let fora = 0;
    for (const k of Object.keys(d0)) for (const x of Object.keys(d0[k])) if (x >= lim && !(d[k] && JSON.stringify(d[k][x]) === JSON.stringify(d0[k][x]))) fora++;
    ok(!fora, g + ': ' + fora + ' dias guardados mudaram ou sumiram');
  }
  ok(Array.isArray(depois.ev) && depois.ev.length > 0 && depois.ev.every((e) => Array.isArray(e) && e.length === 5), 'eventos fora do formato');
  return f;
}

async function main() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cx3-')), ent = path.join(T, 'in'), out = process.env.LOCAL_OUT_DIR || path.join(T, 'out'); [ent, out].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const L = require('./lib-conteiner'), c = L.conteiner('dados'), r = L.conteiner(COFRE), nome = (n) => 'complexo3d_' + n + '.json', baixa = async (k, n) => abre(await k.getBlockBlobClient(n).downloadToBuffer());
  let se; try { se = JSON.parse(await baixa(c, nome('se_dia'))); } catch (e) { if (e.statusCode === 404) { console.log('::warning::o histórico do Complexo 3D ainda não foi semeado; nada a fazer'); return; } throw e; }
  const hoje = new Date(Date.now() - 108e5).toISOString().slice(0, 10), M = [...new Set([hoje.slice(0, 7), soma(hoje, -10).slice(0, 7)])], lista = async (p) => { const o = []; for await (const b of r.listBlobsFlat({ prefix: p })) o.push(b.name); return o; };
  const D = porDia((await Promise.all(M.flatMap((m) => ['SCADA_DB/saida/' + m + '/', 'SCADA_DB/bruto/alarmes/' + m + '/']).map(lista))).flat()), dias = faltam(D, se.dias, hoje);
  if (!dias.length) { console.log('histórico em dia: até ' + se.dias[se.dias.length - 1]); return; }
  const antes = {}; await Promise.all(SAIDAS.concat('pontos').map(async (n) => { const b = await baixa(c, nome(n)); fs.writeFileSync(path.join(ent, nome(n)), b); antes[n] = JSON.parse(b); }));
  const F = dias.flatMap((d) => Object.entries(D[d]).map(([k, x]) => [x.n, k === 'alarmes' ? 'alarms_' + d + '.csv.gz' : k + '_' + d + '.zip']));
  await Promise.all(Array.from({ length: 6 }, async () => { while (F.length) { const [n, a] = F.shift(); fs.writeFileSync(path.join(ent, a), await r.getBlockBlobClient(n).downloadToBuffer()); } }));
  const p = spawnSync(process.env.PYTHON || 'python3', ['-X', 'utf8', path.join(__dirname, 'complexo3d', 'historico.py'), ent, out, ...dias], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (p.status !== 0) throw new Error('historico.py falhou: ' + (p.stderr || String(p.error)).trim().slice(-600)); console.log(p.stdout.trim());
  const depois = {}; for (const n of SAIDAS) depois[n] = JSON.parse(fs.readFileSync(path.join(out, nome(n)), 'utf8'));
  const falhas = confere(antes, depois, dias); if (falhas.length) throw new Error('nada publicado: ' + falhas.join(' · '));
  for (const n of SAIDAS) {
    const z = zlib.gzipSync(fs.readFileSync(path.join(out, nome(n))), { level: 9 });
    if (!process.env.LOCAL_OUT_DIR) await c.getBlockBlobClient(nome(n)).upload(z, z.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'no-cache' } });
    console.log(process.env.LOCAL_OUT_DIR ? 'ensaio' : 'publicado', nome(n), Math.round(z.length / 1024), 'KB');
  }
}
module.exports = { porDia, faltam, confere, BANCOS, GRUPOS, SAIDAS, MIN };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
