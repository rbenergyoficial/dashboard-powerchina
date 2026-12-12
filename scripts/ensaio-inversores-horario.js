'use strict';
/*
 * ensaio-inversores-horario.js — a conta do "Horário das falhas" (lib-inversores-horario.js + gen-inversores-horario.js), lote inversores-horario.
 *
 * Sem argumento (sem rede, sem credencial):
 *   1. a regra sobre blobs forjados: o que conta do supervisório e do logger, o reemitido, o grupo, a junção dos meses, a hora local,
 *      o limite de 30 min (igual não é longa), o aberto recente, a cobertura pelos dias lidos, o esquema, o nome do mês;
 *   2. o gerador de ponta a ponta num processo à parte (LOCAL_HIST_DIR/LOCAL_OUT): grava o mesmo que a lib monta; sem logger, ou com JSON
 *      ilegível, sai com erro e NÃO grava;
 *   3. PLANTA defeitos na lib e no gerador e exige que cada um reprove (e que cada trecho plantado exista).
 * --real <pasta>   a conta sobre os blobs reais baixados (hist/alarmes_*), contra os números da auditoria de 11/12/2026.
 * --produto        o inversores_horario.json PUBLICADO (lib-le-dados), contra os mesmos números. Roda DEPOIS do gerador.
 * Números da auditoria (Auditoria_Falhas_Inversores_por_Horario.xlsx), janela fechada até 10/12/2026: supervisório 9.036; logger 1.218 de
 * equipamento e 5.209 de rede. Últimos 12 meses (11/12/2025 a 10/12/2026): 1.899 do supervisório, 46,6 % antes das 07h; 3.117 falhas,
 * 54,5 % fora do expediente; 398 longas; 87,2 % voltam em até 30 min; Mauriti 3 lidera fora do expediente com 75,3 %.
 * uso: node scripts/ensaio-inversores-horario.js [--real <pasta> | --produto]   (sai 1 se algo falhar)
 */
const fs = require('fs'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const LIB = path.join(__dirname, 'lib-inversores-horario.js'), GEN = path.join(__dirname, 'gen-inversores-horario.js');
const LE = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const TMPS = [], tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-inv-horario-')); TMPS.push(d); return d; };
const limpa = () => { for (const d of TMPS) try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* o SO limpa */ } };

/* ── os blobs forjados ── */
const SC = (dias, ev, msg) => ({ esquema: 2, dias, msg: msg || ['PARADO POR FALHA', 'ALARME GERAL', 'BOTÃO DE PARADA'], ev });
const LG = (dias, ev) => ({ esquema: 1, dias, msg: ['isolacao_baixa', 'ilhamento', 'falha_sistema'], ev });
const s = (id, t, i, f, x) => Object.assign({ id: 'S' + id, c: 'inversor_falha', t, i, f, m: 0 }, x || {});
const g = (id, t, i, f, x) => Object.assign({ id: 'L' + id, c: 'inversor_falha', t, i, f, m: 0, o: 'equipamento' }, x || {});
const AGORA = '2026-05-20T12:00:00';
function forja() {
  const scada = {
    '2026-03': SC(['2026-03-01', '2026-03-31'], [                              // o mês sem inversor nenhum: fora da cobertura
      s(13, 'M1/TS1/INV01', '2026-03-10T10:00:00', '2026-03-10T10:05:00', { c: 'trafo_ts' }),
    ]),
    '2026-04': SC(['2026-04-01', '2026-04-30'], [
      s(1, 'M1/TS1/INV01', '2026-04-10T06:59:59', '2026-04-10T07:29:59'),        // 30 min cravados: curta, hora 6
      s(2, 'M1/TS1/INV02', '2026-04-10T07:00:00', '2026-04-10T07:30:01'),        // 30 min e 1 s: longa, hora 7
      s(3, 'M2/TS3/INV05', '2026-04-11T17:00:00', null),                         // sem fim: longa
      s(4, 'M2/TS3/INV05', '2026-04-11T18:00:00', '2026-04-11T18:05:00', { ri: 1 }),   // reemitido no reinício: fora
      s(5, 'M2', '2026-04-11T19:00:00', '2026-04-11T19:05:00'),                  // grupo (tag sem /INV): fora
      s(6, 'M3/TS1/INV01', '2026-04-12T10:00:00', '2026-04-12T10:05:00', { m: 1 }),    // outra mensagem: fora
      s(7, 'M3/TS1/INV01', '2026-04-12T11:00:00', '2026-04-12T11:05:00', { c: 'trafo_ts' }),   // outra classe: fora
      s(8, 'M4/TS2/INV09', '2026-04-30T23:50:00', null),                         // atravessa o mês: sem fim aqui, com fim em maio
      s(9, 'M5/TS1/INV01', '2026-04-29T09:00:00', '2026-04-29T09:10:00'),        // com fim em abril, sem fim na releitura de maio
      s(10, 'M1/TS1/INV03', '2026-04-15T12:10:00', '2026-04-15T12:20:00', { c: 'inversor_alarme' }),   // inversor_alarme com a mensagem: conta
    ]),
    '2026-05': SC(['2026-05-01', '2026-05-20'], [
      s(8, 'M4/TS2/INV09', '2026-04-30T23:50:00', '2026-05-01T00:10:00'),        // a versão com fim vale: curta (20 min)
      s(9, 'M5/TS1/INV01', '2026-04-29T09:00:00', null),                         // a versão sem fim não apaga a de fim
      s(11, 'M6/TS1/INV01', '2026-05-20T11:45:00', null),                        // aberto há 15 min: nem longa nem curta
      s(12, 'M6/TS1/INV02', '2026-05-20T11:00:00', null),                        // aberto há 60 min: longa
    ]),
  };
  const logger = {
    '2026-05': LG(['2026-05-03', '2026-05-19'], [
      g(1, 'M7/TS1/INV01', '2026-05-05T05:30:00', '2026-05-05T05:40:00'),        // equipamento, curta
      g(2, 'M8', '2026-05-06T16:00:00', '2026-05-06T17:00:00', { inv: { TS5: ['01', '02'], TS6: ['03'] } }),   // grupo: 3 inversores, longas
      g(3, 'M9/TS1/INV01', '2026-05-07T08:00:00', '2026-05-07T08:10:00', { m: 1, o: 'rede' }),   // rede: categoria à parte
      g(4, 'M9/TS1/INV02', '2026-05-07T09:00:00', '2026-05-07T09:10:00', { c: 'inversor_alarme' }),   // alarme: fora
      g(5, 'M9/TS1/INV03', '2026-05-07T09:00:00', '2026-05-07T09:10:00', { c: 'inversor_parada' }),   // parada: fora
      g(6, 'M7/TS1/INV02', '2026-05-08T21:00:00', '2026-05-08T21:20:00', { m: 2 }),   // falha de sistema, equipamento
    ]),
  };
  return { scada, logger };
}
const linhaDe = (o, d, u, h, c) => o.linhas.filter((l) => l[0] === d && l[1] === u && l[2] === h && l[3] === c);
const soma = (L, k) => L.reduce((a, l) => a + l[k], 0);

/* a regra, julgada sobre a lib que se passar (a de verdade ou uma plantada) */
function julga(H) {
  const f = [], C = (ok, m) => { if (!ok) f.push(m); };
  const { scada, logger } = forja();
  let o;
  try { o = H.monta({ scada, logger, agora: AGORA, gerado: '2026-05-20T15:00:00.000Z' }); } catch (e) { return ['a montagem estourou com o caso forjado: ' + e.message]; }
  C(o.esquema === 1 && Array.isArray(o.linhas) && JSON.stringify(o.campos) === JSON.stringify(['dia', 'usina', 'hora', 'cat', 'tipo', 'n', 'longas', 'auto30']), 'a forma do arquivo mudou');
  C(o.totais.s === 8, 'supervisório: esperadas 8 falhas (1, 2, 3, 8, 9, 10, 11 e 12), vieram ' + o.totais.s);
  C(o.reemitidos === 1, 'o reemitido no reinício não foi separado (' + o.reemitidos + ')');
  C(!o.linhas.some((l) => l[3] === 's' && l[1] === 'M2' && l[2] === 18), 'o reemitido no reinício (ri) contou');
  C(!o.linhas.some((l) => l[3] === 's' && l[1] === 'M2' && l[2] === 19), 'o evento de grupo do supervisório (tag sem /INV) contou');
  C(!o.linhas.some((l) => l[1] === 'M3'), 'outra mensagem ou outra classe do supervisório contou');
  { const a = linhaDe(o, '2026-04-10', 'M1', 6, 's'), b = linhaDe(o, '2026-04-10', 'M1', 7, 's');
    C(a.length === 1 && a[0][6] === 0 && a[0][7] === 1, 'a hora local 06:59:59 não ficou na hora 6, ou 30 min cravados viraram longa');
    C(b.length === 1 && b[0][6] === 1 && b[0][7] === 0, 'a hora local 07:00:00 não ficou na hora 7, ou 30 min e 1 s não viraram longa'); }
  { const a = linhaDe(o, '2026-04-11', 'M2', 17, 's'); C(a.length === 1 && a[0][6] === 1, 'a falha sem fim não virou longa'); }
  { const a = linhaDe(o, '2026-04-30', 'M4', 23, 's'); C(a.length === 1 && a[0][5] === 1 && a[0][6] === 0 && a[0][7] === 1, 'o mesmo id em dois meses: não valeu uma vez só, com a versão de fim (curta)'); }
  { const a = linhaDe(o, '2026-04-29', 'M5', 9, 's'); C(a.length === 1 && a[0][5] === 1 && a[0][7] === 1, 'a releitura sem fim apagou a versão com fim'); }
  { const a = linhaDe(o, '2026-05-20', 'M6', 11, 's'); C(a.length === 1 && a[0][5] === 2 && a[0][6] === 1 && a[0][7] === 0, 'o aberto há 15 min virou longa ou curta, ou o aberto há 60 min não virou longa'); }
  C(linhaDe(o, '2026-04-15', 'M1', 12, 's').length === 1, 'o inversor_alarme com PARADO POR FALHA ficou fora');
  C(o.totais.e === 5 && o.totais.r === 1, 'logger: esperados 5 de equipamento (1, o grupo de 3, 6) e 1 de rede, vieram ' + o.totais.e + ' e ' + o.totais.r);
  { const a = linhaDe(o, '2026-05-06', 'M8', 16, 'e'); C(a.length === 1 && a[0][5] === 3 && a[0][6] === 3, 'o grupo do logger não contou um por inversor (3 longas)'); }
  C(linhaDe(o, '2026-05-07', 'M9', 8, 'r').length === 1 && !o.linhas.some((l) => l[1] === 'M9' && l[3] !== 'r'), 'a falha de rede não foi à categoria própria, ou alarme/parada do logger contou');
  C(o.tipos[0] === 'parado_falha' && o.tipos.indexOf('isolacao_baixa') > 0 && o.tipos.indexOf('falha_sistema') > 0 && o.tipos.indexOf('ilhamento') > 0
    && o.tipos.every((t) => /^[a-z_]+$/.test(t)), 'os tipos não saíram como chave (parado_falha primeiro): ' + JSON.stringify(o.tipos));
  C(o.linhas.filter((l) => l[3] === 's').every((l) => o.tipos[l[4]] === 'parado_falha'), 'o supervisório saiu com outro tipo');
  C(JSON.stringify(o.cobertura) === JSON.stringify({ s: ['2026-04-01', '2026-05-20'], e: ['2026-05-03', '2026-05-19'], r: ['2026-05-03', '2026-05-19'] }),
    'a cobertura não saiu dos dias lidos (dias), mas de outra coisa: ' + JSON.stringify(o.cobertura));
  C(o.ate === '2026-05-20', 'o último dia não é o maior da cobertura: ' + o.ate);
  C(o.cobertura.s && o.cobertura.s[0] === '2026-04-01', 'o mês do supervisório sem nenhum evento de inversor entrou na cobertura: ' + JSON.stringify(o.cobertura.s));
  C(soma(o.linhas.filter((l) => l[3] === 's'), 5) === o.totais.s && soma(o.linhas.filter((l) => l[3] === 'e'), 5) === o.totais.e, 'os totais não fecham com a soma das linhas');
  C(o.linhas.every((l) => l[6] + l[7] <= l[5]), 'longas + curtas passam do total de alguma linha');
  // esquema e nome do mês
  let erro = null; try { H.monta({ scada, logger: { '2026-05': Object.assign({}, logger['2026-05'], { esquema: 2 }) }, agora: AGORA }); } catch (e) { erro = e; }
  C(erro && /esquema/.test(erro.message), 'o esquema errado do logger não estourou');
  erro = null; try { H.monta({ scada: { '2026-04': Object.assign({}, scada['2026-04'], { esquema: 1 }) }, logger, agora: AGORA }); } catch (e) { erro = e; }
  C(erro && /esquema/.test(erro.message), 'o esquema errado do supervisório não estourou');
  erro = null; try { H.monta({ scada, logger: {}, agora: AGORA }); } catch (e) { erro = e; }
  C(!!erro, 'sem nenhum mês do logger a montagem não estourou');
  C(JSON.stringify(H.mesDoNome('hist/alarmes_scada_2026_04.json')) === '{"fonte":"scada","mes":"2026-04"}' && JSON.stringify(H.mesDoNome('hist/alarmes_logger_2026_05.json')) === '{"fonte":"logger","mes":"2026-05"}',
    'o nome do mês não se lê');
  C(H.mesDoNome('hist/alarmes_logger_arm_2026_05.json') === null && H.mesDoNome('hist/alarmes_logger_lidos.json') === null && H.mesDoNome('hist/alarmes_scada.json') === null,
    'o armazém, o manifesto ou o arquivo de 7 dias passaram por mês publicado');
  return f;
}

/* o gerador de ponta a ponta, num processo à parte, sem credencial nenhuma */
function rodaGen(genArq, dados, extra) {
  const d = tmp(), hist = path.join(d, 'hist'), out = path.join(d, 'out.json');
  fs.mkdirSync(hist);
  for (const [m, j] of Object.entries(dados.scada)) fs.writeFileSync(path.join(hist, 'alarmes_scada_' + m.replace('-', '_') + '.json'), JSON.stringify(j));
  for (const [m, j] of Object.entries(dados.logger)) fs.writeFileSync(path.join(hist, 'alarmes_logger_' + m.replace('-', '_') + '.json'), typeof j === 'string' ? j : JSON.stringify(j));
  fs.writeFileSync(path.join(hist, 'alarmes_logger_arm_2026_05.json'), '{"esquema":9,"dias":{}}');   // o armazém: não pode ser lido como mês
  fs.writeFileSync(path.join(hist, 'alarmes_logger_lidos.json'), '[]');
  const env = Object.assign({}, process.env, { LOCAL_HIST_DIR: hist, LOCAL_OUT: out, AGORA }, extra || {});
  for (const k of ['DADOS_STORAGE', 'DADOS_SAS', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'CACHE_BLOB_DIR']) delete env[k];
  const r = spawnSync(process.execPath, [genArq], { env, encoding: 'utf8', timeout: 60000 });
  return { cod: r.status, saida: (r.stdout || '') + (r.stderr || ''), out: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
}
function julgaGen(genArq, H) {
  const f = [], C = (ok, m) => { if (!ok) f.push(m); };
  const d = forja(), r = rodaGen(genArq, d);
  const esperado = H.monta(Object.assign({ agora: AGORA, gerado: 'x' }, d)), tira = (o) => Object.assign({}, o, { gerado: null, ms: null });
  C(r.cod === 0 && r.out, 'o gerador não gravou com o caso forjado: ' + r.saida.slice(0, 300));
  C(r.out && JSON.stringify(tira(r.out)) === JSON.stringify(tira(esperado)), 'o gerador gravou outra coisa que a lib monta');
  C(r.out && typeof r.out.ms === 'number' && r.out.ms === Date.parse(r.out.gerado), 'o arquivo saiu sem a âncora ms do selo de frescor');
  const semLogger = rodaGen(genArq, { scada: d.scada, logger: {} });
  C(semLogger.cod !== 0 && !semLogger.out, 'sem nenhum mês do logger o gerador gravou (ou saiu sem erro)');
  const ilegivel = rodaGen(genArq, { scada: d.scada, logger: { '2026-05': '{"esquema":1,"dias":[' } });
  C(ilegivel.cod !== 0 && !ilegivel.out, 'com um mês ilegível o gerador gravou (ou saiu sem erro)');
  const semFalha = rodaGen(genArq, { scada: { '2026-04': SC(['2026-04-01'], []) }, logger: d.logger });
  C(semFalha.cod !== 0 && !semFalha.out, 'com o supervisório sem nenhuma falha a guarda de fechamento não barrou a gravação');
  return f;
}

/* os números da auditoria, sobre um arquivo montado (pela lib ou o publicado). Tolerância = meia casa publicada (uma decimal) */
const REF = { ate: '2026-12-10', s: 9036, e: 1218, r: 5209, cobS: '2025-01-01', cobE: '2026-04-03',
  m12: { de: '2025-12-11', ate: '2026-12-10', s: 1899, sAntes7: 46.6, n: 3117, fora: 54.5, longas: 398, auto30: 87.2, lider: 'M3', liderPct: 75.3 } };
function julgaReferencia(H, o) {
  const f = [], C = (ok, m) => { if (!ok) f.push(m); }, p = (a, b) => (b ? 100 * a / b : NaN), perto = (x, y) => Math.abs(x - y) <= 0.05;
  const t = H.resumo(o, null, REF.ate);
  C(o.cobertura && o.cobertura.s && o.cobertura.s[0] === REF.cobS && o.cobertura.e && o.cobertura.e[0] === REF.cobE, 'a cobertura começa em ' + JSON.stringify(o.cobertura) + ' (auditoria: supervisório ' + REF.cobS + ', logger ' + REF.cobE + '; antes disso não há inversor nos arquivos)');
  C(t.s === REF.s && t.e === REF.e && t.r === REF.r, 'até ' + REF.ate + ': supervisório ' + t.s + ' (auditoria ' + REF.s + '), equipamento ' + t.e + ' (' + REF.e + '), rede ' + t.r + ' (' + REF.r + ')');
  const M = REF.m12, a = H.resumo(o, M.de, M.ate);
  C(a.s === M.s && perto(p(a.sAntes7, a.s), M.sAntes7), '12 meses: supervisório ' + a.s + ' e ' + p(a.sAntes7, a.s).toFixed(2) + '% antes das 07h (auditoria ' + M.s + ' e ' + M.sAntes7 + '%)');
  C(a.n === M.n && perto(p(a.antes7 + a.de17, a.n), M.fora), '12 meses: ' + a.n + ' falhas e ' + p(a.antes7 + a.de17, a.n).toFixed(2) + '% fora do expediente (auditoria ' + M.n + ' e ' + M.fora + '%)');
  C(a.longas === M.longas && perto(p(a.auto30, a.n), M.auto30), '12 meses: ' + a.longas + ' longas e ' + p(a.auto30, a.n).toFixed(2) + '% em até 30 min (auditoria ' + M.longas + ' e ' + M.auto30 + '%)');
  const lid = Object.entries(a.usina).map(([u, x]) => [u, p(x.fora, x.n)]).sort((x, y) => y[1] - x[1])[0] || [];
  C(lid[0] === M.lider && perto(lid[1], M.liderPct), '12 meses: lidera fora do expediente ' + lid[0] + ' com ' + (lid[1] || 0).toFixed(2) + '% (auditoria ' + M.lider + ' com ' + M.liderPct + '%)');
  // coerência do arquivo: os totais fecham com as linhas
  const tot = { s: 0, e: 0, r: 0 }; for (const l of o.linhas) tot[l[3]] += l[5];
  C(tot.s === o.totais.s && tot.e === o.totais.e && tot.r === o.totais.r, 'os totais do arquivo não fecham com a soma das linhas');
  return f;
}

/* os plantios: cada defeito, na lib (ou no gerador), tem de reprovar */
const PLANTIOS_LIB = [
  ['o reemitido no reinício conta', 'if (e.ri) { ri++; continue; }', 'if (false) { ri++; continue; }'],
  ['o grupo do supervisório conta', "String(e.t).indexOf('/INV') < 0 || ", ''],
  ['qualquer mensagem do supervisório conta', ' || texto(j, e.m) !== MSG_SCADA', ''],
  ['a rede vira equipamento', "e.o === 'rede' ? 'r' : 'e'", "'e'"],
  ['o alarme do logger conta', "if (e.c !== 'inversor_falha') continue;", "if (e.c === 'inversor_parada') continue;"],
  ['o grupo do logger vale um', 'if (!invs.length) invs.push(e.t);', 'invs.length = 0; invs.push(e.t);'],
  ['a junção fica com a primeira versão', 'if (!v || !(v.f && !e.f)) vis.set(e.id, e);', 'if (!v) vis.set(e.id, e);'],
  ['a junção fica com a última versão', 'if (!v || !(v.f && !e.f)) vis.set(e.id, e);', 'vis.set(e.id, e);'],
  ['sem junção (o mesmo id conta duas vezes)', 'return [...vis.values()];', 'return Object.values(porMes).flat();'],
  ['30 min cravados viram longa', '> LIMITE_MIN ? \'longa\'', '>= LIMITE_MIN ? \'longa\''],
  ['a falha sem fim vira curta', "return agora && min(e.i, agora) < LIMITE_MIN ? null : 'longa';", "return 'curta';"],
  ['o aberto recente vira longa', "return agora && min(e.i, agora) < LIMITE_MIN ? null : 'longa';", "return 'longa';"],
  ['a hora lida como UTC e passada a BRT', 'hora = Number(String(e.i).slice(11, 13))', "hora = new Date(e.i + 'Z').getUTCHours() - 3 + (new Date(e.i + 'Z').getUTCHours() < 3 ? 24 : 0)"],
  ['a cobertura pelos eventos', 'for (const d of blobs[m].dias || [])', 'for (const d of (blobs[m].ev || []).map((x) => String(x.i).slice(0, 10)))'],
  ['a cobertura conta o mês sem inversor', 'const ms = Object.keys(blobs).sort(), k = ms.findIndex((m) => temInversor(blobs[m]));', 'const ms = Object.keys(blobs).sort(), k = 0;'],
  ['o armazém passa por mês', 'const m = MES_RE.exec(n);', 'const m = /alarmes_(scada|logger)_\\D*(\\d{4})_(\\d{2})/.exec(n);'],
  ['o esquema do logger não se confere', 'if (j.esquema !== ESQ_LOGGER) throw', 'if (false) throw'],
  ['o tipo sai como texto de tela', "TIPO_SCADA = 'parado_falha'", "TIPO_SCADA = 'Parado por falha'"],
];
const PLANTIOS_GEN = [
  ['a guarda de fechamento não barra', 'if (prob.length) throw', 'if (false) throw'],
  ['o gerador grava antes da conta', 'const out = H.monta({ scada, logger, agora, gerado: new Date().toISOString() });',
    "let out; try { out = H.monta({ scada, logger, agora, gerado: new Date().toISOString() }); } catch (e) { out = { linhas: [], totais: {}, cobertura: {} }; require('fs').writeFileSync(process.env.LOCAL_OUT, '{}'); process.exit(0); }"],
  ['o gerador toma a hora UTC por hora local', 'process.env.AGORA || new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19)', 'new Date().toISOString().slice(0, 19)'],
];
function planta(arq, de, para) {
  const src = LE(arq);
  if (src.split(de).length !== 2) return null;
  const d = tmp();
  fs.copyFileSync(LIB, path.join(d, 'lib-inversores-horario.js'));
  fs.copyFileSync(GEN, path.join(d, 'gen-inversores-horario.js'));
  const novo = src.split(de).join(para);
  if (novo === src) return null;
  fs.writeFileSync(path.join(d, path.basename(arq)), novo);
  return d;
}

let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok · ' : '  REPROVADO · ') + m); if (!c) falhas++; };
async function main() {
  const H = require(LIB);
  if (process.argv[2] === '--real') {
    const dir = process.argv[3];
    if (!dir || !fs.existsSync(dir)) throw new Error('--real precisa da pasta com os alarmes_*_AAAA_MM.json');
    const zlib = require('zlib'), scada = {}, logger = {};
    for (const n of fs.readdirSync(dir)) { const m = H.mesDoNome(n); if (!m) continue; const b = fs.readFileSync(path.join(dir, n));
      (m.fonte === 'scada' ? scada : logger)[m.mes] = JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8')); }
    const o = H.monta({ scada, logger, agora: new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19), gerado: new Date().toISOString() });
    console.log('os blobs reais de ' + dir + ' (' + Object.keys(scada).length + '+' + Object.keys(logger).length + ' meses), contra a auditoria');
    const f = julgaReferencia(H, o); ok(!f.length, 'os números da auditoria' + (f.length ? ': ' + f.join('; ') : ''));
  } else if (process.argv[2] === '--produto') {
    const LD = require('./lib-le-dados.js');
    const o = await LD.json(LD.BASE + 'inversores_horario.json');
    console.log('o inversores_horario.json publicado (modo ' + LD.modo() + '), contra a auditoria');
    ok(!!o, 'o arquivo existe');
    if (o) {
      ok(o.esquema === H.ESQUEMA && Array.isArray(o.linhas) && o.cobertura && o.cobertura.s && o.cobertura.e && typeof o.ms === 'number', 'a forma (esquema, linhas, cobertura das duas fontes, âncora ms)');
      const f = julgaReferencia(H, o); ok(!f.length, 'os números da auditoria' + (f.length ? ': ' + f.join('; ') : ''));
    }
  } else {
    console.log('1. a regra, com blobs forjados');
    const f = julga(H); ok(!f.length, 'a lib de verdade' + (f.length ? ': ' + f.join('; ') : ''));
    const r = julgaReferencia(H, H.monta(Object.assign({ agora: AGORA }, forja())));
    ok(r.length > 0, 'a conferência dos números da auditoria reprova um arquivo que não é o real (não passa por vacuidade)');
    console.log('2. o gerador de ponta a ponta, sem rede e sem credencial');
    const g = julgaGen(GEN, H); ok(!g.length, 'o gerador de verdade' + (g.length ? ': ' + g.join('; ') : ''));
    console.log('3. os plantios');
    for (const [nome, de, para] of PLANTIOS_LIB) {
      const d = planta(LIB, de, para);
      if (!d) { ok(false, 'plantio "' + nome + '": o trecho não casou uma vez só na lib'); continue; }
      let fp; try { delete require.cache[path.join(d, 'lib-inversores-horario.js')]; fp = julga(require(path.join(d, 'lib-inversores-horario.js'))); } catch (e) { fp = ['estourou: ' + e.message]; }
      ok(fp.length > 0, 'plantio na lib "' + nome + '" reprova' + (fp.length ? ' (' + fp[0].slice(0, 90) + ')' : ''));
    }
    for (const [nome, de, para] of PLANTIOS_GEN) {
      const d = planta(GEN, de, para);
      if (!d) { ok(false, 'plantio "' + nome + '": o trecho não casou uma vez só no gerador'); continue; }
      const fp = julgaGen(path.join(d, 'gen-inversores-horario.js'), H);
      ok(fp.length > 0, 'plantio no gerador "' + nome + '" reprova' + (fp.length ? ' (' + fp[0].slice(0, 90) + ')' : ''));
    }
  }
  limpa();
  console.log(falhas ? 'REPROVADO: ' + falhas + ' falha(s)' : 'ensaio-inversores-horario: tudo ok');
  process.exit(falhas ? 1 : 0);
}
main().catch((e) => { limpa(); console.error('FALHOU: ' + e.message); process.exit(1); });
