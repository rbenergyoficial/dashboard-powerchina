'use strict';
/*
 * gen-auditoria-sinais.js — os sinais de problema da página Auditoria do SIGO (lote auditoria-sinais, 30/12/2026), uma vez por dia.
 *
 * Inversor (atraso ao iniciar, fuga à terra, parada, temperatura, geração menor), eletrocentro (barramento, metade parada, sensor, coletor) e
 * estação (sensor travado, irradiância, chuva). Todo equipamento é comparado com os vizinhos na mesma hora.
 *
 * 1. lê do cofre só os dias que faltam: os zips do logger (378 por dia, ~46 MB) e os 9 arquivos das estações (~1 MB). Cada dia vira um arquivo
 *    compacto (~1,5 MB) em hist/aud_sinais_<dia>.npz e hist/aud_estacao_<dia>.npz, que não muda mais;
 * 2. roda as regras (scripts/auditoria/sinais_*.py) sobre a janela: 60 dias de inversor e eletrocentro, 120 de estação;
 * 3. confere e só então grava auditoria_sinais.json e auditoria_sinais_energia.json.
 * O dia compacto fica também na cópia do Actions (CACHE_DIR), para não sair de novo do Azure.
 *
 * Env: a credencial pela lib-conteiner · CACHE_DIR=<pasta> · LOCAL_DIAS=<pasta com os dias compactos> e LOCAL_FONTES=<sg_inv_dia_M*, estacao_dia> (sem rede)
 *      LOCAL_OUT_DIR=<pasta> (não publica) · MAX_DIAS (4) · PYTHON
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { spawnSync, execFile } = require('child_process');
const JAN = 60, JAN_EST = 120, MIN_ZIPS = 330, DIAS_EXIGIDOS = 30, SAIDAS = ['auditoria_sinais_energia.json', 'auditoria_sinais.json'];   // o de casos por último: é ele que a página lê
const US = Array.from({ length: 9 }, (_, i) => 'M' + (i + 1));
const abre = (b) => (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b);
const mais = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);

/* os dias a ler: do mais novo para trás, dentro da janela, só os que não existem. Ontem é o mais novo possível */
function faltam(tem, hoje, jan, max) { const t = new Set(tem), o = []; for (let i = 1; i <= jan && o.length < max; i++) { const d = mais(hoje, -i); if (!t.has(d)) o.push(d); } return o; }
/* o zip do dia: <dd.MM A dd.MM>.zip, com o sufixo ~AAAAMMDD-HHMMSS quando a ponte reenviou. Vale a versão mais nova de cada caminho */
function zipsDoDia(nomes, d) {
  const dm = d.slice(8, 10) + '.' + d.slice(5, 7), re = new RegExp('^(.*/' + dm.replace('.', '\\.') + ' A ' + dm.replace('.', '\\.') + ')\\.zip(~[0-9-]+)?$'), m = new Map();
  for (const n of nomes) { const x = re.exec(n); if (!x) continue; const a = m.get(x[1]); if (!a || (x[2] || '') > a[1]) m.set(x[1], [n, x[2] || '']); }
  return [...m.entries()].map(([k, v]) => ({ nome: v[0], local: k.replace(/\//g, '__') + '.zip' })).sort((a, b) => (a.nome < b.nome ? -1 : 1));
}

const TELAS = { inv: ['dia', 'terra', 'parada', 'temp', 'menos'], ts: ['quente', 'metade', 'trafo', 'com'], est: ['mod', 'irr', 'chuva', 'est'] };
/* o resultado só é publicado se estiver inteiro. Devolve a lista de falhas */
function confere(S, E, ant, hoje) {
  const f = [], ok = (c, m) => { if (!c) f.push(m); }, idade = (d) => Math.round((Date.parse(hoje + 'T12:00Z') - Date.parse(d + 'T12:00Z')) / 864e5), I = S.itens || [], ND = (S.dias || []).length;
  ok(ND >= DIAS_EXIGIDOS, 'janela curta: ' + ND + ' dias'); ok(S.fim === S.dias[ND - 1] && idade(S.fim) <= 5, 'inversores parados em ' + S.fim); ok(idade(S.fim_est) <= 5, 'estações paradas em ' + S.fim_est);
  ok(S.dias.every((d, i) => !i || d > S.dias[i - 1]), 'dias fora de ordem'); ok(S.dias.every((d, i) => !i || mais(S.dias[i - 1], 5) >= d), 'buraco de mais de quatro dias na janela');
  const ids = I.map((x) => x.id); ok(new Set(ids).size === ids.length, 'caso repetido: ' + ids.filter((x, i) => ids.indexOf(x) !== i)[0]);
  const ruim = I.filter((x) => !TELAS[x.a] || !TELAS[x.a].includes(x.g) || !['aberto', 'acompanhar', 'encerrado'].includes(x.est) || !/^\d{4}-\d\d-\d\d$/.test(x.ini) || x.fim < x.ini || !US.includes(x.u) || !x.t); ok(!ruim.length, 'caso sem tela, situação ou data: ' + (ruim[0] && ruim[0].id));
  const cv = I.filter((x) => x.cv && (x.cv.v.length !== x.cv.ref.length || !x.cv.v.some((v) => v != null))); ok(!cv.length, 'curva vazia ou torta: ' + (cv[0] && cv[0].id));
  const dd = I.filter((x) => x.dd && x.dd.v.length !== (x.dd.meses || x.dd.x || S.dias).length); ok(!dd.length, 'série por dia com outro tamanho: ' + (dd[0] && dd[0].id));
  ok(['inv', 'ts', 'est'].every((a) => I.some((x) => x.a === a)), 'uma das três telas ficou sem caso nenhum');
  ok(!/"[AB]\d{2}[0-9A-C]\d{7}"/.test(JSON.stringify(S)), 'número de série no arquivo');
  const inv = Object.keys(E); ok(inv.length >= 1100, 'inversores na energia: ' + inv.length); ok(inv.every((k) => E[k].length === ND), 'energia com outro número de dias');
  if (ant) ok(I.length >= ant / 2 && I.length <= ant * 2 + 20, 'casos foram de ' + ant + ' para ' + I.length); else ok(I.length > 20 && I.length < 900, 'número de casos fora do esperado: ' + I.length);
  return f;
}

async function main() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'auds-')), hoje = process.env.HOJE || new Date(Date.now() - 108e5).toISOString().slice(0, 10), py = process.env.PYTHON || 'python3', P = path.join(__dirname, 'auditoria');
  const roda = (...a) => { const r = spawnSync(py, ['-W', 'ignore', '-X', 'utf8', path.join(P, a[0]), ...a.slice(1)], { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(a[0] + ' falhou: ' + (r.stderr || String(r.error)).slice(-700)); const l = r.stdout.trim().split('\n').pop(); console.log(' ', a[0], '·', l.slice(0, 220)); return l; };
  const junto = (...a) => new Promise((ok, ko) => execFile(py, ['-W', 'ignore', '-X', 'utf8', path.join(P, a[0]), ...a.slice(1)], { encoding: 'utf8', maxBuffer: 1 << 26 }, (e, so, se) => { if (e) return ko(new Error(a[0] + ' falhou: ' + String(se || e.message).slice(-700))); console.log(' ', a[0], '·', so.trim().split('\n').pop().slice(0, 220)); ok(); }));
  let dias = process.env.LOCAL_DIAS, fontes = process.env.LOCAL_FONTES, c = null;
  if (!dias) {
    const L = require('./lib-conteiner'); c = L.conteiner('dados'); const cofre = L.conteiner(process.env.RAW || 'backup-dados-scada'); let mb = 0;
    dias = process.env.CACHE_DIR || path.join(T, 'dias'); fontes = path.join(T, 'fontes'); [dias, fontes].forEach((d) => fs.mkdirSync(d, { recursive: true }));
    const fila = async (L1, n, f) => { const q = L1.slice(); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()); })); }, baixa = async (k, n, p) => { const b = await k.getBlockBlobClient(n).downloadToBuffer(); mb += b.length / 1048576; fs.writeFileSync(p, b); }, lista = async (k, prefix) => { const o = []; for await (const b of k.listBlobsFlat({ prefix })) o.push(b.name); return o; };
    /* os dias compactos: os que já existem no contêiner vêm da cópia local ou da rede; os que saíram da janela saem da cópia */
    for (const [pre, jan] of [['aud_sinais_', JAN], ['aud_estacao_', JAN_EST]]) {
      const de = mais(hoje, -jan - 5), N = (await lista(c, 'hist/' + pre)).filter((n) => n.slice(-14, -4) >= de); await fila(N.filter((n) => !fs.existsSync(path.join(dias, path.basename(n)))), 6, (n) => baixa(c, n, path.join(dias, path.basename(n))));
      for (const f of fs.readdirSync(dias)) if (f.startsWith(pre) && !N.includes('hist/' + f)) fs.unlinkSync(path.join(dias, f));
    }
    const tem = (pre) => fs.readdirSync(dias).filter((f) => f.startsWith(pre)).map((f) => f.slice(-14, -4)), max = +(process.env.MAX_DIAS || 4), guarda = async (f) => c.getBlockBlobClient('hist/' + f).uploadFile(path.join(dias, f), { blobHTTPHeaders: { blobContentType: 'application/octet-stream' } });
    await baixa(c, 'sg_ident.json', path.join(fontes, 'sg_ident.json')); { const p = path.join(fontes, 'sg_ident.json'); fs.writeFileSync(p, abre(fs.readFileSync(p))); }
    const FI = faltam(tem('aud_sinais_'), hoje, 10, max), anos = [...new Set(FI.map((d) => d.slice(0, 4)))], nomes = {}; for (const a of anos) nomes[a] = [].concat(...await Promise.all(Array.from({ length: 10 }, (_, i) => lista(cofre, 'Sungrow_Logger/Sungrow_dados/' + a + '/M' + String(i + 1).padStart(2, '0') + '/'))));
    for (const d of FI) {
      const Z = zipsDoDia(nomes[d.slice(0, 4)], d); if (Z.length < MIN_ZIPS) { console.log(d, 'ainda sem o registro inteiro:', Z.length, 'zips'); continue; }
      const p = path.join(T, 'z' + d); fs.mkdirSync(p); await fila(Z, 12, (z) => baixa(cofre, z.nome, path.join(p, z.local))); const f = 'aud_sinais_' + d + '.npz'; roda('sinais_dia.py', p, d, path.join(fontes, 'sg_ident.json'), path.join(dias, f)); fs.rmSync(p, { recursive: true, force: true }); await guarda(f);
    }
    for (const d of faltam(tem('aud_estacao_'), hoje, 10, max)) {
      const m = +d.slice(5, 7), pre = 'Estacao_Meteorologica_Logger/' + d.slice(0, 4) + '/' + String(m).padStart(2, '0') + ' - ', N = (await lista(cofre, pre)).filter((n) => n.endsWith('_Data_10m_' + d + '.dat')); if (N.length < 7) { console.log(d, 'estações ainda sem o arquivo:', N.length); continue; }
      const p = path.join(T, 'e' + d); fs.mkdirSync(p); await fila(N, 6, (n) => baixa(cofre, n, path.join(p, path.basename(n)))); const f = 'aud_estacao_' + d + '.npz'; roda('sinais_est_dia.py', p, d, path.join(dias, f)); await guarda(f);
    }
    await fila(US.map((u) => 'sg_inv_dia_' + u + '.json').concat('estacao_dia.json'), 5, async (n) => { await baixa(c, n, path.join(fontes, n)); fs.writeFileSync(path.join(fontes, n), abre(fs.readFileSync(path.join(fontes, n)))); }); console.log('rede:', mb.toFixed(1), 'MB');
  }
  const [a, b, e] = ['inv', 'ts', 'est'].map((x) => path.join(T, x + '.json'));
  await Promise.all([junto('sinais_inv.py', dias, fontes, a), junto('sinais_ts.py', dias, b), junto('sinais_est.py', dias, path.join(fontes, 'estacao_dia.json'), e)]); roda('sinais_junta.py', a, b, e, T);
  const j = {}; SAIDAS.forEach((n) => { const t = fs.readFileSync(path.join(T, n), 'utf8'); if (/\bNaN\b|\bInfinity\b/.test(t)) throw new Error(n + ' tem número inválido'); j[n] = JSON.parse(t); });
  let ant = null; if (c) try { ant = JSON.parse(abre(await c.getBlockBlobClient('auditoria_sinais.json').downloadToBuffer())).itens.length; } catch (x) { if (x.statusCode !== 404) throw x; }
  const falhas = confere(j['auditoria_sinais.json'], j['auditoria_sinais_energia.json'], ant, hoje); if (falhas.length) throw new Error('nada publicado: ' + falhas.join(' · ')); j['auditoria_sinais.json'].gerado_em = new Date().toISOString();
  for (const n of SAIDAS) {
    const t = JSON.stringify(j[n]), z = zlib.gzipSync(Buffer.from(t, 'utf8')); if (process.env.LOCAL_OUT_DIR) fs.writeFileSync(path.join(process.env.LOCAL_OUT_DIR, n), t);
    else { if (!c) throw new Error('sem contêiner para gravar'); await c.getBlockBlobClient(n).upload(z, z.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'public, max-age=300' } }); }
    console.log(process.env.LOCAL_OUT_DIR ? 'ensaio' : 'publicado', n, Math.round(z.length / 1024), 'KB');
  }
  fs.rmSync(T, { recursive: true, force: true });
}
module.exports = { confere, faltam, zipsDoDia, SAIDAS, TELAS };
if (require.main === module) main().catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
