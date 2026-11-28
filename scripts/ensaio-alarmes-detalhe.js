'use strict';
/*
 * ensaio-alarmes-detalhe.js — o detalhe mensal de TCU sem comunicação e de redução de potência (lote alarmes-detalhe, 22/11/2026), sem rede.
 *
 * Dois dias forjados (04 e 05/03/2026) com cinco casos de instante conhecido:
 *   1. TCU005 de M2/TS1 cai 04/03 10:00:00 e volta 10:10:00 (600 s);
 *   2. o mesmo TCU cai 04/03 23:50:00 e volta 05/03 00:20:00 (atravessa a meia-noite: 10 min num dia, 20 no outro, UMA entrada);
 *   3. TCU015 de M4/TS3 cai 05/03 08:00:00 sem linha de volta e cai de novo 09:00:00: a 2ª entrada encerra a 1ª (fim inferido, marca 1);
 *   4. a 2ª queda do TCU015 não volta: duração nula, contada até o fim da janela;
 *   5. INV05 de M2/TS3 reduz potência 04/03 14:00:00 a 14:30:00.
 * Exige: o detalhe com esses instantes; o detalhe somado por dia igual ao resumo do mês (confereDetalhe); o mês publicado sem o detalhe
 * dentro; o nome do arquivo fora do prefixo dos meses; o gerador gravando o arquivo. Depois PLANTA defeitos (no detalhe, numa cópia da
 * lib e numa cópia do gerador) e exige que cada um reprove.
 * uso: node scripts/ensaio-alarmes-detalhe.js   (sai 1 se algo falhar)
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { spawnSync } = require('child_process');
const LIB = path.join(__dirname, 'lib-alarmes-scada.js'), GEN = path.join(__dirname, 'gen-alarmes-scada.js');
const A = require(LIB);

const COLS = ['E3TimeStamp', 'InTime', 'OutTime', 'EventTimeDbl', 'Acked', 'ActiveSource', 'ConditionActive', 'Severity', 'EventType',
  'ConditionName', 'FormattedValue', 'CurrentValue', 'Quality', 'Area', 'Source', 'AlarmSourceName', 'FullAlarmSourceName', 'Message', 'ActorID'];
const SEM = '1899-12-30 00:00:00.000';
// entra (sem `fim`) ou sai (com `fim`): a linha de saída repete o InTime da entrada, como o E3
const L = (quando, ini, fim, area, cn, msg) => {
  const o = { E3TimeStamp: quando + '.000', InTime: ini + '.000', OutTime: fim ? fim + '.000' : SEM, EventTimeDbl: '0', Acked: '0', ActiveSource: '1',
    ConditionActive: fim ? '0' : '1', Severity: '0', EventType: 'Condition', ConditionName: cn, FormattedValue: fim ? 'NORMAL' : 'ALARME', CurrentValue: '0', Quality: 'Good',
    Area: area, Source: '', AlarmSourceName: '', FullAlarmSourceName: 'UFV_Alarmes.' + area + '.[' + cn + ']', Message: msg, ActorID: '' };
  return COLS.map((c) => o[c]).join(';');
};
const csv = (linhas) => COLS.join(';') + '\r\n' + linhas.join('\r\n') + '\r\n';
const T5 = ['GRL.UFV.MRT02.TS1.NCU01.TCU005', 'MRT02-C01-WAA01GJ005XM92', 'MRT02 TS1 TCU005 FALHA DE COMUNICAÇÃO'];
const T15 = ['GRL.UFV.MRT04.TS3.NCU01.TCU015', 'MRT04-C03-WAA01GJ015XM92', 'MRT04 TS3 TCU015 FALHA DE COMUNICAÇÃO'];
const I5 = ['GRL.UFV.MRT02.TS3.INV05', 'MRT02-C03-WAA01GW005XG41', 'MRT02 TS3 INV05 REDUÇÃO DE POTÊNCIA'];
const DIAS = {
  '2026-03-04': [
    L('2026-03-04 10:00:00', '2026-03-04 10:00:00', null, ...T5), L('2026-03-04 10:10:00', '2026-03-04 10:00:00', '2026-03-04 10:10:00', ...T5),
    L('2026-03-04 14:00:00', '2026-03-04 14:00:00', null, ...I5), L('2026-03-04 14:30:00', '2026-03-04 14:00:00', '2026-03-04 14:30:00', ...I5),
    L('2026-03-04 23:50:00', '2026-03-04 23:50:00', null, ...T5)],
  '2026-03-05': [
    L('2026-03-05 00:20:00', '2026-03-04 23:50:00', '2026-03-05 00:20:00', ...T5),
    L('2026-03-05 08:00:00', '2026-03-05 08:00:00', null, ...T15), L('2026-03-05 09:00:00', '2026-03-05 09:00:00', null, ...T15)],
};
const DE = '2026-03-01', ATE = '2026-03-05', S = (d, h, m) => (d - 1) * 86400 + h * 3600 + m * 60;
const ESPERADO = {
  tcu_com: { 'M2/TS1/NCU01/TCU005': [[S(4, 10, 0), 600], [S(4, 23, 50), 1800]], 'M4/TS3/NCU01/TCU015': [[S(5, 8, 0), 3600, 1], [S(5, 9, 0), null]] },
  inv_red: { 'M2/TS3/INV05': [[S(4, 14, 0), 1800]] },
};
const RESUMO = { tcu_com: [['2026-03-04', 'M2/TS1/NCU01/TCU005', 2, 20], ['2026-03-05', 'M2/TS1/NCU01/TCU005', 0, 20], ['2026-03-05', 'M4/TS3/NCU01/TCU015', 2, 960]],
  inv_red: [['2026-03-04', 'M2/TS3/INV05', 1, 30]] };

const falhas = [];
const exige = (ok, o_que, achado) => { if (!ok) falhas.push(o_que + (achado !== undefined ? ' · achado: ' + JSON.stringify(achado).slice(0, 220) : '')); };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const textos = () => Object.keys(DIAS).map((dia) => ({ dia, txt: csv(DIAS[dia]) }));

// -> lista de falhas da lib passada (a de verdade ou a cópia com defeito)
function confereLib(lib) {
  const f = [], ex = (ok, q, a) => { if (!ok) f.push(q + (a !== undefined ? ' · achado: ' + JSON.stringify(a).slice(0, 220) : '')); };
  const o = lib.compoe(textos(), DE, ATE, { gerado: '2026-03-06T12:00:00.000Z' });
  ex(!!o.det, 'compoe devolve o detalhe em `det`');
  if (!o.det) return f;
  ex(igual(o.det.tcu_com, ESPERADO.tcu_com), 'detalhe de TCU sem comunicação com os instantes forjados', o.det.tcu_com);
  ex(igual(o.det.inv_red, ESPERADO.inv_red), 'detalhe de redução de potência com os instantes forjados', o.det.inv_red);
  ex(igual(o.tcu_com, RESUMO.tcu_com) && igual(o.inv_red, RESUMO.inv_red), 'o resumo do mês não muda (o detalhe é à parte)', [o.tcu_com, o.inv_red]);
  ex(igual(lib.resumoDoDetalhe(o.det.tcu_com, DE, ATE), RESUMO.tcu_com), 'o detalhe somado por dia devolve o resumo de TCU', lib.resumoDoDetalhe(o.det.tcu_com, DE, ATE));
  const erros = lib.confereDetalhe(o.det, o);
  ex(erros.length === 0, 'confereDetalhe: o detalhe confere com o mês', erros);
  ex(!('det' in JSON.parse(JSON.stringify(o))) && !JSON.stringify(o).includes('"det"'), 'o mês publicado não leva o detalhe dentro');
  ex(!JSON.stringify(o.det).includes('MRT\\\\') && !/ActorID|op_adm/.test(JSON.stringify(o.det)), 'o detalhe não leva login');
  return f;
}

// 1. a lib de verdade
confereLib(A).forEach((x) => falhas.push(x));

// 2. defeitos no DETALHE: o confereDetalhe tem de acusar cada um
const base = A.compoe(textos(), DE, ATE, {});
const clona = () => JSON.parse(JSON.stringify(base.det));
const plantiosDet = [
  ['entrada sumida', (d) => { d.tcu_com['M2/TS1/NCU01/TCU005'].shift(); }],
  ['duração 2 min maior', (d) => { d.tcu_com['M2/TS1/NCU01/TCU005'][0][1] += 120; }],
  ['entrada no dia errado', (d) => { d.tcu_com['M4/TS3/NCU01/TCU015'][1][0] -= 86400; }],
  ['equipamento sumido', (d) => { delete d.inv_red['M2/TS3/INV05']; }],
  ['equipamento a mais', (d) => { d.inv_red['M2/TS3/INV06'] = [[S(4, 9, 0), 60]]; }],
  ['janela de outro mês', (d) => { d.janela.ate = '2026-03-04'; }],
  ['esquema desconhecido', (d) => { d.esquema = 99; }],
];
let reprovados = 0;
for (const [nome, estraga] of plantiosDet) {
  const d = clona(); estraga(d);
  const e = A.confereDetalhe(d, base);
  if (e.length) { reprovados++; console.log('  ✅ reprovado: ' + nome + ' (' + e[0].slice(0, 110) + ')'); } else falhas.push('PLANTIO NÃO REPROVADO no detalhe: ' + nome);
}

// 3. defeitos na LIB (cópia com os require apontando para a pasta de verdade)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-det-'));
const aqui = __dirname.split(path.sep).join('/');
const copia = (arq, nome, de, para) => {
  const src = fs.readFileSync(arq, 'utf8');
  if (!src.includes(de)) throw new Error('plantio "' + nome + '": o trecho a trocar não existe mais em ' + path.basename(arq));
  const f = path.join(tmp, nome.replace(/\W+/g, '_') + '_' + path.basename(arq));
  fs.writeFileSync(f, src.replace(de, para).replace(/require\('\.\//g, "require('" + aqui + '/'));
  return f;
};
const plantiosLib = [
  ['a duração não vai ao detalhe', "e.f ? Math.round((ms(e.f) - ms(e.i)) / 1000) : null", 'null'],
  ['a redução sai da classe errada', "inv_red: um('inversor_reducao')", "inv_red: um('inversor_alarme')"],
  ['o detalhe dentro do mês publicado', 'det: { value: det || null, enumerable: false }', 'det: { value: det || null, enumerable: true }'],
  ['o que começou antes da janela fica de fora', '(e.f || fimJ) < ini || e.i > fimJ', '(e.f || fimJ) < ini || e.i > fimJ || e.i.slice(11) > "23:00:00"'],
  ['o fim inferido sem marca', 'if (e.fx) x.push(1);', ''],
];
for (const [nome, de, para] of plantiosLib) {
  const f = confereLib(require(copia(LIB, nome, de, para)));
  if (f.length) { reprovados++; console.log('  ✅ reprovado: ' + nome + ' (' + f[0].slice(0, 110) + ')'); } else falhas.push('PLANTIO NÃO REPROVADO na lib: ' + nome);
}

// 4. o GERADOR: grava o arquivo do detalhe, com o nome fora do prefixo dos meses, e não grava detalhe que não confere
function rodaGen(gen) {
  const entra = fs.mkdtempSync(path.join(tmp, 'entra-')), sai = fs.mkdtempSync(path.join(tmp, 'sai-'));
  for (const dia of Object.keys(DIAS)) { const f = path.join(entra, dia.slice(0, 7), 'alarms_' + dia + '.csv.gz'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(Buffer.from(csv(DIAS[dia])))); }
  const env = { ...process.env, LOCAL_DIR: entra, LOCAL_OUT_DIR: sai, AGORA: '2026-03-06T10:00:00-03:00' }; delete env.BACKFILL; delete env.ATE;
  const r = spawnSync(process.execPath, [gen], { env, encoding: 'utf8' });
  const nomes = fs.existsSync(path.join(sai, 'hist')) ? fs.readdirSync(path.join(sai, 'hist')).sort() : [];
  const le = (n) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(sai, 'hist', n))).toString('utf8'));
  return { status: r.status, saida: (r.stdout || '') + (r.stderr || ''), nomes, le };
}
function confereGen(gen) {
  const f = [], ex = (ok, q, a) => { if (!ok) f.push(q + (a !== undefined ? ' · achado: ' + JSON.stringify(a).slice(0, 220) : '')); };
  const r = rodaGen(gen);
  ex(r.status === 0, 'o gerador sai 0', r.saida.slice(-200));
  const det = r.nomes.filter((n) => /det/.test(n));
  ex(igual(det, ['alarmes_det_scada_2026_03.json']), 'grava hist/alarmes_det_scada_2026_03.json', r.nomes);
  // quem lista os meses: o prefixo `hist/alarmes_scada_` (gen-inversores) e a forma alarmes_<fonte>_AAAA_MM.json
  const comoMes = r.nomes.filter((n) => n.startsWith('alarmes_scada_') || /^alarmes_[a-z]+_\d{4}_\d{2}\.json$/.test(n));
  ex(igual(comoMes, ['alarmes_scada_2026_03.json']), 'o detalhe não se confunde com um mês publicado', comoMes);
  if (det.length === 1) { const d = r.le(det[0]); ex(igual(d.tcu_com, ESPERADO.tcu_com) && igual(d.inv_red, ESPERADO.inv_red), 'o arquivo gravado é o detalhe esperado', d); }
  return f;
}
confereGen(GEN).forEach((x) => falhas.push(x));
const plantiosGen = [
  ['o detalhe com nome de mês', "'hist/alarmes_det_scada_'", "'hist/alarmes_scada_det_'"],
  ['o detalhe não é gravado', 'const bd = await escreve(nomeDet(m), o.det)', 'const bd = 0'],
];
for (const [nome, de, para] of plantiosGen) {
  const f = confereGen(copia(GEN, nome, de, para));
  if (f.length) { reprovados++; console.log('  ✅ reprovado: ' + nome + ' (' + f[0].slice(0, 110) + ')'); } else falhas.push('PLANTIO NÃO REPROVADO no gerador: ' + nome);
}
// detalhe que não confere: não grava e sai 1 (o mês e a janela ficam gravados)
{
  const g = copia(GEN, 'detalhe que nao confere', 'const errosDet = A.confereDetalhe(o.det, o);', "const errosDet = ['forjado'];");
  const r = rodaGen(g);
  exige(r.status === 1 && !r.nomes.some((n) => /det/.test(n)) && r.nomes.includes('alarmes_scada_2026_03.json') && /NÃO gravado/.test(r.saida),
    'detalhe que não confere: não é gravado, o mês fica gravado e a rodada sai 1', { status: r.status, nomes: r.nomes });
}
fs.rmSync(tmp, { recursive: true, force: true });

const TOTAL = plantiosDet.length + plantiosLib.length + plantiosGen.length;
if (reprovados !== TOTAL) falhas.push('plantios reprovados: ' + reprovados + ' de ' + TOTAL);
if (falhas.length) { console.error('🔴 ensaio-alarmes-detalhe: ' + falhas.length + ' falha(s)\n  - ' + falhas.join('\n  - ')); process.exit(1); }
console.log('✅ ensaio limpo: ' + TOTAL + ' plantios reprovados');
