'use strict';
/*
 * ensaio-alarmes-indice.js — o índice leve dos alarmes (lote alarmes-indice, 22/11/2026), sem rede (LOCAL_OUT_DIR numa pasta temporária).
 *
 * Meses forjados: supervisório jan e fev/2026, medidores fev/2026, mais dois arquivos que NÃO são mês (o detalhe e o armazém do logger).
 * Fev do supervisório tem: 1 herdado de janeiro ainda sem fim, 1 grupo com 2 filhos (conta 1), 1 indicação de estado, 1 sem fim.
 * 1ª rodada: os três meses resumidos, com as contagens conhecidas. 2ª rodada sem mudança: nada relido, índice não regravado.
 * 3ª rodada com janeiro alterado: só janeiro é relido. 4ª: um mês some, sai do índice. Depois PLANTA defeitos numa cópia do gerador.
 * uso: node scripts/ensaio-alarmes-indice.js   (sai 1 se algo falhar)
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { spawnSync } = require('child_process');
const GEN = path.join(__dirname, 'gen-alarmes-indice.js');

const EQ = { 'M1/TS1/INV01': { u: 'M1', n: 'inversor' }, 'M2/TS2': { u: 'M2', n: 'ts' }, '04T1': { u: 'SE', n: 'trafo' } };
const ev = (c, t, i, f, extra = {}) => ({ id: c + ':' + t + ':' + i, c, t, i, f, m: 0, ...extra });
const JAN = { esquema: 2, fonte: 'supervisorio', dias: ['2026-01-30', '2026-01-31'], eq: EQ, msg: ['x'],
  ev: [ev('inversor_falha', 'M1/TS1/INV01', '2026-01-30T10:00:00', null, { p: 3 }), ev('protecao', '04T1', '2026-01-31T08:00:00', '2026-01-31T08:05:00', { p: 1 })],
  tcu_com: [['2026-01-30', 'M1/TS1/NCU01/TCU001', 2, 30]], inv_red: [] };
const FEV = { esquema: 2, fonte: 'supervisorio', dias: ['2026-02-01', '2026-02-02', '2026-02-03'], eq: EQ, msg: ['x'],
  ev: [ev('inversor_falha', 'M1/TS1/INV01', '2026-01-30T10:00:00', null, { p: 3 }),                                   // herdado, sem fim
    ev('disjuntor', '04T1', '2026-02-01T09:00:00', '2026-02-01T09:30:00', { p: 2, fi: [ev('protecao', '04T1', '2026-02-01T09:00:01', '2026-02-01T09:00:02', { p: 2 }), ev('protecao', '04T1', '2026-02-01T09:00:03', '2026-02-01T09:00:04', { p: 2 })] }),
    ev('eletrocentro', 'M2/TS2', '2026-02-02T07:00:00', '2026-02-02T07:10:00', { est: 1 }),
    ev('inversor_alarme', 'M1/TS1/INV01', '2026-02-03T12:00:00', null, { p: 4 })],
  tcu_com: [['2026-02-01', 'M1/TS1/NCU01/TCU001', 3, 45], ['2026-02-02', 'M1/TS1/NCU01/TCU002', 1, 15]], inv_red: [['2026-02-02', 'M1/TS1/INV01', 4, 80]] };
const W2 = { esquema: 1, fonte: 'medidores', mes: '2026-02', eq: { M3C1: { u: 'M3' }, '04T1': { u: 'SE' } },
  eventos: [{ id: 'a', regra: 'cto_aberto', tag: 'M3C1', ini: '2026-02-10T10:00:00', fim: null }],
  medidor_com: [{ id: 'b', c: 'medidor_com', p: 3, pid: 1, tag: '04T1', ini: '2026-02-11T10:00:00', fim: '2026-02-11T10:20:00' }] };
const ESPERADO = {
  'scada 2026-01': { dias: 2, n: 2, p: [1, 0, 1, 0], est: 0, sp: 0, c: { inversor_falha: 1, protecao: 1 }, u: { M1: 1, SE: 1 }, ab: 1, her: 0, tcu: [2, 30, 1], red: [0, 0, 0] },
  'scada 2026-02': { dias: 3, n: 3, p: [0, 1, 0, 1], est: 1, sp: 0, c: { disjuntor: 1, eletrocentro: 1, inversor_alarme: 1 }, u: { SE: 1, M2: 1, M1: 1 }, ab: 1, her: 1, tcu: [4, 60, 2], red: [4, 80, 1] },
  'way2 2026-02': { dias: 2, n: 2, p: [0, 0, 1, 0], est: 0, sp: 1, c: { cto_aberto: 1, medidor_com: 1 }, u: { M3: 1, SE: 1 }, ab: 1, her: 0 },
};

const grava = (dir, nome, o) => { const f = path.join(dir, 'hist', nome); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(Buffer.from(JSON.stringify(o)))); };
const leIdx = (dir) => { const f = path.join(dir, 'hist', 'alarmes_indice.json'); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')) : null; };
const roda = (gen, dir, env = {}) => { const e = { ...process.env, LOCAL_OUT_DIR: dir, ...env }; if (!env.REFAZ) delete e.REFAZ; const r = spawnSync(process.execPath, [gen], { env: e, encoding: 'utf8' }); return { status: r.status, saida: (r.stdout || '') + (r.stderr || '') }; };
const semEtag = (x) => { const y = { ...x }; delete y.etag; return y; };
const igual = (a, b) => { const ord = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, ord(o[k])])) : o); return JSON.stringify(ord(a)) === JSON.stringify(ord(b)); };

// -> lista de falhas do gerador passado (o de verdade ou a cópia com defeito)
function confere(gen) {
  const f = [], ex = (ok, q, a) => { if (!ok) f.push(q + (a !== undefined ? ' · achado: ' + JSON.stringify(a).slice(0, 260) : '')); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-idx-'));
  try {
    grava(dir, 'alarmes_scada_2026_01.json', JAN); grava(dir, 'alarmes_scada_2026_02.json', FEV); grava(dir, 'alarmes_way2_2026_02.json', W2);
    grava(dir, 'alarmes_det_scada_2026_02.json', { esquema: 1, tcu_com: {}, inv_red: {} }); grava(dir, 'alarmes_logger_arm_2026_02.json', { dias: {} });
    let r = roda(gen, dir), i1 = leIdx(dir);
    ex(r.status === 0 && !!i1, '1ª rodada: sai 0 e grava o índice', r.saida.slice(-200));
    if (!i1) return f;
    const achado = {}; for (const fo of Object.keys(i1.fontes)) for (const m of Object.keys(i1.fontes[fo])) achado[fo + ' ' + m] = semEtag(i1.fontes[fo][m]);
    ex(igual(Object.keys(achado).sort(), Object.keys(ESPERADO).sort()), 'só os meses publicados entram (o detalhe e o armazém do logger não)', Object.keys(achado));
    for (const k of Object.keys(ESPERADO)) ex(igual(achado[k], ESPERADO[k]), 'contagens de ' + k, achado[k]);
    ex(/3 relido/.test(r.saida), '1ª rodada relê os 3 meses', r.saida.slice(-160));
    r = roda(gen, dir); const i2 = leIdx(dir);
    ex(r.status === 0 && /nenhum relido/.test(r.saida) && i2.gerado === i1.gerado, '2ª rodada sem mudança: nada relido, índice não regravado', r.saida.slice(-160));
    const JAN2 = JSON.parse(JSON.stringify(JAN)); JAN2.ev.push(ev('protecao', '04T1', '2026-01-31T09:00:00', '2026-01-31T09:01:00', { p: 1 }));
    grava(dir, 'alarmes_scada_2026_01.json', JAN2);
    r = roda(gen, dir); const i3 = leIdx(dir);
    ex(/1 relido/.test(r.saida) && i3.fontes.scada['2026-01'].n === 3 && i3.fontes.scada['2026-01'].p[0] === 2, '3ª rodada: janeiro mudou e só ele é relido', [r.saida.slice(-120), i3.fontes.scada['2026-01']]);
    ex(i3.fontes.scada['2026-02'].etag === i1.fontes.scada['2026-02'].etag && igual(semEtag(i3.fontes.scada['2026-02']), ESPERADO['scada 2026-02']), '3ª rodada: fevereiro segue como estava');
    fs.rmSync(path.join(dir, 'hist', 'alarmes_way2_2026_02.json'));
    r = roda(gen, dir); const i4 = leIdx(dir);
    ex(r.status === 0 && !i4.fontes.way2['2026-02'] && /saíram do índice/.test(r.saida), '4ª rodada: o mês que sumiu sai do índice, com aviso', r.saida.slice(-200));
    // mês incoerente (evento sem classe conhecida não quebra; usina ausente vira '?'): o resumo tem de fechar as somas
    const RUIM = JSON.parse(JSON.stringify(FEV)); RUIM.ev.push(ev('protecao', 'SEM_CADASTRO', '2026-02-03T13:00:00', null, { p: 1 }));
    grava(dir, 'alarmes_scada_2026_02.json', RUIM);
    r = roda(gen, dir); const i5 = leIdx(dir);
    ex(r.status === 0 && i5.fontes.scada['2026-02'].u['?'] === 1 && i5.fontes.scada['2026-02'].n === 4, 'equipamento sem cadastro conta na usina "?" e as somas fecham', i5.fontes.scada['2026-02']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return f;
}

const falhas = confere(GEN);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-idx-gen-'));
const aqui = __dirname.split(path.sep).join('/');
const plantios = [
  ['o herdado conta como evento do mês', "if (m < mes) { if (e.f === null) r.her++; continue; }", ''],
  ['o mês é relido mesmo sem mudar', 'if (guardado && guardado.etag === etag) { novo[fonte][mes] = guardado; continue; }', ''],
  ['o mês alterado não é relido', 'guardado.etag === etag', 'guardado.etag'],
  ['o detalhe entra como mês', "/^hist\\/alarmes_(scada|logger|way2)_(\\d{4})_(\\d{2})\\.json$/", "/^hist\\/alarmes_(?:det_)?(scada|logger|way2)_(\\d{4})_(\\d{2})\\.json$/"],
  ['o mês que sumiu fica no índice', "if (!novo[f] || !novo[f][mes]) sumidos.push(f + ' ' + mes);", "if (!novo[f] || !novo[f][mes]) { novo[f][mes] = ant.fontes[f][mes]; }"],
  ['os minutos de TCU somados errado', 'l.reduce((s, x) => s + x[3], 0)', 'l.reduce((s, x) => s + x[2], 0)'],
];
let reprovados = 0;
for (const [nome, de, para] of plantios) {
  const src = fs.readFileSync(GEN, 'utf8');
  if (!src.includes(de)) { falhas.push('plantio "' + nome + '": o trecho a trocar não existe mais no gerador'); continue; }
  const g = path.join(tmp, nome.replace(/\W+/g, '_') + '.js');
  fs.writeFileSync(g, src.replace(de, para).replace(/require\('\.\//g, "require('" + aqui + '/'));
  const f = confere(g);
  if (f.length) { reprovados++; console.log('  ✅ reprovado: ' + nome + ' (' + f[0].slice(0, 110) + ')'); } else falhas.push('PLANTIO NÃO REPROVADO: ' + nome);
}
fs.rmSync(tmp, { recursive: true, force: true });
if (falhas.length) { console.error('🔴 ensaio-alarmes-indice: ' + falhas.length + ' falha(s)\n  - ' + falhas.join('\n  - ')); process.exit(1); }
console.log('✅ ensaio limpo: ' + reprovados + ' plantios reprovados');
