'use strict';
/*
 * ensaio-servicos-saude.js — prova o contrato do `servicos_saude.json` (lote adm-saude-servicos, 15/12/2026). Sem rede e sem segredo.
 *   1. o GERADOR DE VERDADE num processo a parte contra um GitHub de mentira (servidor local), com o relogio parado em SERVICOS_AGORA;
 *   2. os mundos que TEM de estourar sem gravar (janela no teto da busca, conclusao desconhecida, 403, vigia ilegivel, texto proibido);
 *   3. os PLANTIOS: copias do gerador (e da lib-conferencias-fora) quebradas de proposito, que TEM de reprovar — e reprovar por CONTEUDO: copia que
 *      nem carrega nao conta (saude-auditoria-ons, 16/12/2026).
 * Esperados contados a mao a partir dos fixtures abaixo, nunca pelo gerador.
 */
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { execFile } = require('child_process');
const GEN = path.join(__dirname, 'gen-servicos-saude.js'), LIB = path.join(__dirname, 'lib-conteiner').replace(/\\/g, '/');
const LIB_F = path.join(__dirname, 'lib-conferencias-fora.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ensaio-servicos-'));
let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok    ' : '  FALHA ') + m); if (!c) falhas++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ── os fixtures ── agora = 15/12 17:30:00 UTC (14:30 de Brasilia). Janela: 24 horas de relogio, de 14/12 18:00 UTC */
const AGORA = '2026-12-15T17:30:00Z';
const run = (id, wf, i, f, c) => ({ id, path: '.github/workflows/' + wf + '@main', created_at: i, run_started_at: i, updated_at: f, conclusion: c, status: c ? 'completed' : 'in_progress' });
const RUNS = [
  run(1, 'a.yml', '2026-12-14T17:59:00Z', '2026-12-14T18:01:00Z', 'failure'),        // antes da janela: fora
  run(2, 'a.yml', '2026-12-14T18:00:00Z', '2026-12-14T18:01:30Z', 'success'),        // 0 s, 90 s
  run(3, 'a.yml', '2026-12-15T03:10:00Z', '2026-12-15T03:10:40Z', 'failure'),        // 33000 s, 40 s
  run(4, 'a.yml', '2026-12-15T05:10:00Z', '2026-12-15T05:11:00Z', 'timed_out'),      // 40200 s: falha, e a ULTIMA
  run(5, 'a.yml', '2026-12-15T17:28:00Z', '2026-12-15T17:29:00Z', null),             // 84480 s, ainda rodando: 3, sem duracao
  run(6, 'b.yml', '2026-12-15T12:00:00Z', '2026-12-15T12:00:20Z', 'cancelled'),      // 64800 s
  run(7, 'fora.yml', '2026-12-15T12:00:00Z', '2026-12-15T12:00:20Z', 'failure'),     // o vigia nao o julga: fora
  /* saude-auditoria-ons: o workflow de conferencia de dado real */
  run(20, 'ons-consolidado.yml', '2026-12-15T09:00:00Z', '2026-12-15T09:01:00Z', 'failure'),   // 54000 s: so a auditoria -> 4
  run(21, 'ons-consolidado.yml', '2026-12-15T11:00:00Z', '2026-12-15T11:01:00Z', 'failure'),   // 61200 s: auditoria E outro passo -> 1
  run(23, 'ons-consolidado.yml', '2026-12-15T13:00:00Z', '2026-12-15T13:01:00Z', 'failure'),   // 68400 s: um job vermelho sem passo vermelho -> 1
  run(24, 'ons-consolidado.yml', '2026-12-15T14:00:00Z', '2026-12-15T14:01:00Z', 'failure'),   // 72000 s: vermelho sem passo vermelho nenhum -> 1, a ULTIMA falha
  run(22, 'ons-consolidado.yml', '2026-12-15T15:00:00Z', '2026-12-15T15:01:00Z', 'failure')    // 75600 s: so a auditoria -> 4, a ULTIMA
];
const P = (...L) => L.map(([name, conclusion]) => ({ name, conclusion })), AUD = 'Auditar o registro do PPC contra o ONS';
const JOBS = {
  3: [{ conclusion: 'failure', steps: P(['Set up job', 'success'], ['Ler', 'success'], [AUD, 'failure']) }],     // a.yml nao e conferencia: o nome do passo nao basta
  20: [{ conclusion: 'failure', steps: P(['Set up job', 'success'], ['Consolidar', 'success'], ['Ensaio', 'success'], [AUD, 'failure'], ['Complete job', 'success']) }],
  21: [{ conclusion: 'failure', steps: P(['Consolidar', 'failure'], [AUD, 'failure']) }],
  23: [{ conclusion: 'failure', steps: P(['Ler', 'success']) }, { conclusion: 'failure', steps: P([AUD, 'failure']) }],
  24: [{ conclusion: 'success', steps: P(['Ler', 'success']) }],
  22: [{ conclusion: 'failure', steps: P(['Set up job', 'success'], ['Consolidar', 'success'], ['Ensaio', 'success'], [AUD, 'timed_out'], ['Complete job', 'success']) }],
  4: [{ steps: [['Set up job', 'success'], ['Ler', 'success'], ['Gravar o dia', 'failure'], ['Avisar', 'success'], ['Fim', 'skipped'], ['Post Ler', 'success'], ['Complete job', 'success']].map(([name, conclusion]) => ({ name, conclusion })) }] };
const iss = (number, title, created_at, closed_at, ...rot) => ({ number, title, created_at, closed_at, state: closed_at ? 'closed' : 'open', body: 'fulano@exemplo.com 10.0.0.1', labels: ['alerta-automatico', ...rot].map((name) => ({ name })) });
/* dias: 08/12 .. 15/12 de Brasilia (d0 = 08/12 03:00 UTC) */
const ISS = [
  iss(10, '[cadencia:a.yml] a.yml parou', '2026-12-08T04:00:00Z', '2026-12-09T04:00:00Z'),                               // antigo: 08 e 09
  iss(11, '[resultado:a.yml] a.yml roda e falha', '2026-12-10T02:00:00Z', '2026-12-10T04:00:00Z'),                       // 02:00 UTC ainda e 09: 09 e 10
  iss(12, '[way2:medidor:7] sem leitura', '2026-12-12T10:00:00Z', '2026-12-12T10:30:00Z', 'sem-email', 'resumido'),      // resumo 13/12 07:00
  iss(13, '[way2:medidor:8] sem leitura', '2026-12-12T11:00:00Z', '2026-12-12T11:30:00Z', 'sem-email', 'resumido'),      // o mesmo resumo
  iss(14, '[resultado:b.yml] b.yml', '2026-12-14T10:00:00Z', '2026-12-14T20:00:00Z', 'email-enviado'),                   // troca 14/12 14:00:10
  iss(15, '[cadencia:b.yml] b.yml', '2026-12-14T11:00:00Z', null, 'email-enviado'),                                      // troca no MESMO minuto: um e-mail so
  iss(16, '[frescor] dado fora do prazo', '2026-12-15T16:00:00Z', null, 'email-pendente'),                               // nenhum
  iss(17, '[vencimento:abc:2026-10-01:60] credencial', '2026-10-01T12:00:00Z', null),                                    // aberta antiga: e-mail fora da janela
  iss(18, '[resultado:a.yml] velho', '2026-12-01T12:00:00Z', '2026-12-02T12:00:00Z')                                     // fechada antes da janela: fora
];
const EVT = { 14: [{ event: 'labeled', label: { name: 'email-enviado' }, created_at: '2026-12-14T14:00:10Z' }], 15: [{ event: 'labeled', label: { name: 'email-enviado' }, created_at: '2026-12-14T14:00:12Z' }] };
const wfv = (wf, o) => Object.assign({ wf, cadencia_min: 60, limite_min: 170, idade_min: 5, conclusao: 'success', ok: 1, saudavel: 1, pendente: 0 }, o);
const VIGIA = { gerado_em: '2026-12-15T17:07:22.018Z', workflows: [wfv('a.yml', { saudavel: 0, conclusao: 'failure' }), wfv('b.yml', { ok: 0, saudavel: 0, idade_min: 500 }), wfv('c.yml', {}), wfv('d.yml', { saudavel: null, pendente: 1, conclusao: null }),
  wfv('ons-consolidado.yml', { saudavel: 0, conclusao: 'failure' })] };
const AGENDA = { 'a.yml': ['0 10 * * * *'], 'b.yml': ['0 0 12 * * *'], 'c.yml': ['0 5 * * * *'], 'd.yml': ['0 5 * * * *'], 'ons-consolidado.yml': ['0 0 */2 * * *'] };

/* emails: 08 um · 09 dois (fecha 10, abre 11) · 10 um · 11, 12 nenhum · 13 o resumo · 14 troca agrupada + fechamento da 14 · 15 nenhum */
const EMAILS = [1, 2, 1, 0, 0, 1, 2, 0];
const A_RUNS = [[0, 90, 0], [33000, 40, 1], [40200, 60, 1], [84480, 0, 3]];
const ONS_RUNS = [[54000, 60, 4], [61200, 60, 1], [68400, 60, 1], [72000, 60, 1], [75600, 60, 4]];

const base = () => ({ runs: RUNS, jobs: JOBS, iss: ISS, evt: EVT, vigia: VIGIA });
function servidor(M) {
  return http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), p = u.pathname.replace('/repos/o/r', '');
    const manda = (o, c) => { r.writeHead(c || 200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.headers.authorization !== 'Bearer token-de-ensaio') return manda({}, 401);
    if (M.codigo) return manda({}, M.codigo);
    let m;
    if (p === '/actions/runs') {
      const [a, b] = u.searchParams.get('created').split('..').map(Date.parse), pg = +u.searchParams.get('page');
      const L = M.runs.filter((x) => Date.parse(x.created_at) >= a && Date.parse(x.created_at) <= b);
      return manda({ total_count: M.teto || L.length, workflow_runs: L.slice((pg - 1) * 100, pg * 100) });
    }
    if ((m = /^\/actions\/runs\/(\d+)\/jobs$/.exec(p))) return manda({ jobs: M.jobs[m[1]] || [] });
    if ((m = /^\/issues\/(\d+)\/events$/.exec(p))) return manda(M.evt[m[1]] || []);
    if (p === '/issues') {
      const ab = u.searchParams.get('state') === 'open', d = Date.parse(u.searchParams.get('since') || 0);
      return manda(u.searchParams.get('page') !== '1' ? [] : M.iss.filter((i) => (ab ? !i.closed_at : Date.parse(i.closed_at || AGORA) >= d - 30 * 86400e3)));
    }
    manda({}, 404);
  });
}
let nro = 0;
function roda(M, gen, env) {
  return new Promise((fim) => {
    const s = servidor(M), k = ++nro, out = path.join(TMP, 'out' + k + '.json'), vg = path.join(TMP, 'vigia' + k + '.json'), ag = path.join(TMP, 'agenda.json');
    fs.writeFileSync(vg, typeof M.vigia === 'string' ? M.vigia : JSON.stringify(M.vigia)); fs.writeFileSync(ag, JSON.stringify(AGENDA));
    s.listen(0, '127.0.0.1', () => execFile(process.execPath, [gen || GEN], { env: Object.assign({}, process.env, { GITHUB_API_URL: 'http://127.0.0.1:' + s.address().port, GITHUB_TOKEN: 'token-de-ensaio',
      GITHUB_REPOSITORY: 'o/r', SERVICOS_AGORA: AGORA, LOCAL_OUT: out, LOCAL_VIGIA: vg, AGENDA_JSON: ag, SERVICOS_SEM_TOKEN: '' }, env) }, (e, so, se) => {
      s.close(); fim({ cod: e ? e.code || 1 : 0, txt: so + se, j: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null });
    }));
  });
}
/* tudo o que o mundo principal tem de dizer: devolve a lista do que NAO bate */
function confereMundo(x) {
  const E = [], c = (b, m) => { if (!b) E.push(m); }, j = x.j;
  if (x.cod || !j) return ['saiu com ' + x.cod + ': ' + x.txt.slice(0, 160)];
  c(j.gerado === AGORA && j.versao === 1, 'versao e hora');
  c(eq(j.agenda, AGENDA), 'a agenda inteira');
  c(j.exec.h0 === '2026-12-14T18:00:00Z', 'a janela comeca 23 horas antes da hora corrente');
  c(eq(j.exec.wf['a.yml'], A_RUNS), 'as execucoes de a.yml: ' + JSON.stringify(j.exec.wf['a.yml']));
  c(eq(j.exec.wf['b.yml'], [[64800, 20, 2]]), 'a cancelada de b.yml');
  c(eq(Object.keys(j.exec.wf).sort(), ['a.yml', 'b.yml', 'ons-consolidado.yml']), 'so workflow que o vigia julga');
  c(eq(j.exec.wf['ons-consolidado.yml'], ONS_RUNS), 'auditoria com achados = 4 so quando a auditoria e o UNICO vermelho: ' + JSON.stringify(j.exec.wf['ons-consolidado.yml']));
  c(eq(j.falhas, { 'a.yml': { id: 4, t: '2026-12-15T05:10:00Z', passo: 'Gravar o dia', antes: 1, depois: 1 },
    'ons-consolidado.yml': { id: 24, t: '2026-12-15T14:00:00Z', passo: null, antes: 1, depois: 0 } }), 'o passo da ULTIMA falha, sem o preparo na conta: ' + JSON.stringify(j.falhas));
  c(eq(j.auditorias, { 'ons-consolidado.yml': { id: 22, t: '2026-12-15T15:00:00Z', passo: AUD, antes: 2, depois: 0 } }), 'a ULTIMA auditoria com achados e o passo dela: ' + JSON.stringify(j.auditorias));
  c(eq(j.vigia.wf.map((w) => w.st), ['fa', 'at', 'ok', 'pend', 'fa']), 'o estado e o do vigia');
  c(j.vigia.wf[0].limite === 170, 'o limite e o do vigia');
  c(j.d0 === '2026-12-08T03:00:00Z', 'oito dias civis de Brasilia');
  c(eq(j.avisos.map((a) => a.n), [10, 11, 12, 13, 14, 15, 16, 17]), 'os avisos: ' + j.avisos.map((a) => a.n));
  c(j.avisos[0].k === 'cadencia:a.yml' && j.avisos[0].t === 'a.yml parou', 'chave e titulo separados');
  c(eq(j.emails_dia, EMAILS), 'os e-mails por dia: ' + j.emails_dia);
  c(!/exemplo|10\.0\.0\.1/.test(JSON.stringify(j)), 'nada do corpo da issue');
  return E;
}

(async () => {
  const x = await roda(base()), E = confereMundo(x);
  ok(!E.length, 'o mundo principal bate em tudo' + (E.length ? ': ' + E.join(' | ') : ''));

  /* estouros: sai vermelho E nao grava */
  const estoura = async (nome, M, re, env) => { const y = await roda(Object.assign(base(), M), null, env); ok(y.cod !== 0 && !y.j && re.test(y.txt), 'estoura sem gravar: ' + nome + (y.cod && !y.j && re.test(y.txt) ? '' : ' — ' + y.cod + ' ' + y.txt.slice(0, 200))); };
  await estoura('a busca no teto de 1000', { teto: 1000 }, /so devolve 1000/);
  await estoura('conclusao que ninguem conhece', { runs: RUNS.concat(run(99, 'a.yml', '2026-12-15T12:00:00Z', '2026-12-15T12:01:00Z', 'misteriosa')) }, /conclusao desconhecida/);
  await estoura('GitHub recusa', { codigo: 403 }, /HTTP 403/);
  await estoura('sem token', {}, /GITHUB_TOKEN/, { GITHUB_TOKEN: '' });
  await estoura('vigia ilegivel', { vigia: '{' }, /ERRO/);
  await estoura('nenhuma execucao', { runs: [] }, /nenhuma execucao/);
  await estoura('e-mail no titulo', { iss: ISS.concat(iss(30, '[frescor] escrever a fulano@exemplo.com', '2026-12-15T10:00:00Z', null)) }, /texto proibido: e-mail/);
  await estoura('IP no nome do passo', { jobs: { 4: [{ steps: [{ name: 'ler 10.0.0.1', conclusion: 'failure' }] }] } }, /endereco IP/);

  /* mais de uma pagina na mesma janela */
  const muitas = Array.from({ length: 130 }, (_, i) => run(1000 + i, 'c.yml', new Date(Date.parse('2026-12-15T13:00:00Z') + i * 60e3).toISOString(), new Date(Date.parse('2026-12-15T13:00:30Z') + i * 60e3).toISOString(), 'success'));
  const y = await roda(Object.assign(base(), { runs: RUNS.concat(muitas) }));
  ok(y.j && y.j.exec.wf['c.yml'].length === 130, 'mais de uma pagina: as 130 execucoes entram');

  /* plantios */
  const srcF = fs.readFileSync(LIB_F, 'utf8'), comLib = (lf) => fs.readFileSync(GEN, 'utf8').replace("require('./lib-conteiner')", "require('" + LIB + "')").replace("require('./lib-conferencias-fora')", () => 'require(' + JSON.stringify(lf) + ')');
  const src = comLib(LIB_F);
  /* o gerador copiado, sem plantio nenhum, tem de bater em tudo: senao o plantio reprova so porque a copia nao carrega */
  { const f = path.join(TMP, 'copia.js'); fs.writeFileSync(f, src); const z = confereMundo(await roda(base(), f)); ok(!z.length, 'a copia sem plantio bate em tudo' + (z.length ? ': ' + z[0].slice(0, 120) : '')); }
  const reprova = async (nome, f) => { const z = confereMundo(await roda(base(), f)); ok(z.length > 0 && !/^saiu com .*Cannot find module/.test(z[0]), 'plantio reprovado: ' + nome + (z.length ? ' (' + z[0].slice(0, 70) + ')' : '')); };
  const planta = async (nome, de, para) => {
    if (src.split(de).length !== 2) { ok(false, 'plantio sem alvo unico: ' + nome); return; }
    const f = path.join(TMP, 'mut' + (++nro) + '.js'); fs.writeFileSync(f, src.replace(de, () => para)); await reprova(nome, f);
  };
  const plantaLib = async (nome, de, para) => {
    if (srcF.split(de).length !== 2) { ok(false, 'plantio sem alvo unico: ' + nome); return; }
    const lf = path.join(TMP, 'lib' + (++nro) + '.js'), f = path.join(TMP, 'mut' + nro + '.js');
    fs.writeFileSync(lf, srcF.replace(de, () => para)); fs.writeFileSync(f, comLib(lf)); await reprova(nome, f);
  };
  await planta('janela de 24 h corridas', 'Math.floor(agoraMs / HORA) * HORA - (NH - 1) * HORA', 'agoraMs - NH * HORA');
  await planta('tempo esgotado deixa de ser falha', 'timed_out: 1', 'timed_out: 2');
  await planta('o preparo entra na conta dos passos', '!RE_CASCA.test(s.name)', 'true');
  await planta('execucao em curso ganha duracao', 'c === 3 ? 0 : ', '');
  await planta('dia em UTC', 'const inicioDia = (ms) => Math.floor((ms - BRT) / DIA) * DIA + BRT', 'const inicioDia = (ms) => Math.floor(ms / DIA) * DIA');
  await planta('aviso sem e-mail contado como e-mail', "if (tem('sem-email') || tem('email-pendente')) return [];", '');
  await planta('e-mails agrupados contados um a um', 'if (juntos.has(k)) continue;', '');
  await planta('o resumo diario some da conta', 'resumos.forEach(conta);', '');
  await planta('fora do prazo vira falhando', "w.ok ? 'fa' : 'at'", "'fa'");
  await planta('workflow que o vigia nao julga entra', 'if (!wfs.includes(w)) continue;', '');
  await planta('auditoria com achados vira execucao certa', 'x[2] = 4;', 'x[2] = 0;');
  await planta('auditoria com achados fica falha', 'x[2] = 4;', 'x[2] = 1;');
  await planta('a primeira falha e a primeira auditoria em vez das ultimas', 'r.t > alvo[w].t', 'r.t < alvo[w].t');
  await planta('qualquer workflow com o passo de auditoria vira auditoria (o contrato barra)', 'const passos = CONFERENCIAS_FORA[w];', "const passos = CONFERENCIAS_FORA[w] || CONFERENCIAS_FORA['ons-consolidado.yml'];");
  await plantaLib('basta um passo de auditoria entre os vermelhos', 'falhos.every(', 'falhos.some(');
  await plantaLib('job vermelho sem passo vermelho vira auditoria', '    if (VERMELHO.includes(job.conclusion) && !st.length) return false;\n', '');
  await plantaLib('execucao sem passo vermelho vira auditoria', 'return falhos.length > 0 && ', 'return ');
  await plantaLib('tempo esgotado na auditoria deixa de ser vermelho', "const VERMELHO = ['failure', 'timed_out', 'startup_failure'];", "const VERMELHO = ['failure', 'startup_failure'];");

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(falhas ? falhas + ' FALHA(S)' : 'ensaio da saude dos servicos: tudo certo');
  process.exit(falhas ? 1 : 0);
})();
