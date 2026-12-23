// Ensaio dos workflows de OUTRO repositorio (lote relogio-externo, 23/12/2026).
// Carrega o PROPRIO src/index.js, com o Azure e a rede trocados por dubles, e chama o temporizador minuto a minuto.
// Prova: (1) o externo sai no horario, no repositorio e com a entrada certos (sem `seco: false` ele gera e nao envia nada);
// (2) os deste repo continuam indo para ca, sem entradas; (3) falha no externo nao tira os outros do minuto e fica visivel;
// (4) cinco defeitos plantados reprovam.
'use strict';
const fs = require('fs'), path = require('path');
const FONTE = fs.readFileSync(path.join(__dirname, 'src', 'index.js'), 'utf8');
const EXT = JSON.parse(fs.readFileSync(path.join(__dirname, 'agenda-externa.json'), 'utf8'));
const AG = JSON.parse(fs.readFileSync(path.join(__dirname, 'agenda.json'), 'utf8'));
const CASA = 'rbenergyoficial/dashboard-powerchina', FORA = 'rbenergyoficial/sigo-relatorio-diario';
// horarios UTC escritos a mao: 18:30, 18:50, 19:20 e 20:30 de Brasilia todo dia; 14:00 e 19:30 de Brasilia nos dias 1 a 6
const DIARIO = ['21:30', '21:50', '22:20', '23:30'], MENSAL = ['17:00', '22:30'];

function monta(fonte, ext, resp) {
  const pedidos = [], reg = {};
  const app = { timer: (n, o) => { reg[n] = o; }, http: (n, o) => { reg[n] = o; } };
  const req = (n) => (n === '@azure/functions' ? { app } : n === '../agenda.json' ? AG : n === '../agenda-externa.json' ? ext : n === './cron' ? require('./src/cron.js') : require(n));
  const fetch = async (url, o) => {
    pedidos.push({ url, metodo: (o && o.method) || 'GET', corpo: o && o.body ? JSON.parse(o.body) : null });
    const st = resp ? resp(url, o) : 0;
    if (st) return { status: st, ok: false, text: async () => '{}' };
    return (o && o.method) === 'POST' ? { status: 204, ok: true, text: async () => '' } : { status: 200, ok: true, text: async () => '{"workflow_runs":[]}' };
  };
  let T = 0; class Relogio extends Date { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } }
  new Function('require', 'module', 'exports', 'process', 'fetch', 'Date', fonte)(req, { exports: {} }, {}, { env: { GH_TOKEN: 'ensaio' } }, fetch, Relogio);
  const ctx = { info() {}, warn() {}, error() {} };
  return async (iso) => {
    T = Date.parse(iso); pedidos.length = 0; let erro = null;
    try { await reg.relogio.handler({ scheduleStatus: { last: new Date(T - 60000).toISOString() } }, ctx); } catch (e) { erro = e.message; }
    return { posts: pedidos.filter((p) => p.metodo === 'POST'), todos: [...pedidos], erro };
  };
}
const repoDe = (u) => /repos\/([^/]+\/[^/]+)\//.exec(u)[1], wfDe = (u) => /workflows\/([^/]+)\//.exec(u)[1];

async function confere(fonte, ext) {
  const falhas = [], diz = (c, m) => { if (!c) falhas.push(m); };
  let toca;
  try { toca = monta(fonte, ext); } catch (e) { return ['nao carregou: ' + e.message]; }
  const casa = new Set();
  for (const [dia, quer] of [['2026-12-24', { 'relatorio-diario.yml': DIARIO }], ['2027-01-01', { 'relatorio-diario.yml': DIARIO, 'painel-mensal.yml': MENSAL }], ['2027-01-07', { 'relatorio-diario.yml': DIARIO }]]) {
    const saiu = {};
    for (let k = 0; k < 1440; k++) {
      const hm = String(k / 60 | 0).padStart(2, '0') + ':' + String(k % 60).padStart(2, '0'), r = await toca(dia + 'T' + hm + ':00.200Z');
      diz(!r.erro, dia + ' ' + hm + ': ' + r.erro);
      for (const p of r.todos) {
        const wf = wfDe(p.url), fora = wf === 'relatorio-diario.yml' || wf === 'painel-mensal.yml';
        diz(repoDe(p.url) === (fora ? FORA : CASA), wf + ' foi a ' + repoDe(p.url));
        if (p.metodo !== 'POST') continue;
        if (fora) { (saiu[wf] = saiu[wf] || []).push(hm); diz(p.corpo.ref === 'main' && p.corpo.inputs && p.corpo.inputs.seco === 'false', wf + ': entrada ' + JSON.stringify(p.corpo)); }
        else { casa.add(wf); diz(JSON.stringify(p.corpo) === '{"ref":"main"}', wf + ': corpo mudou ' + JSON.stringify(p.corpo)); }
      }
    }
    diz(JSON.stringify(saiu, Object.keys(saiu).sort()) === JSON.stringify(quer, Object.keys(quer).sort()) && Object.keys(quer).every((w) => String(saiu[w]) === String(quer[w])), dia + ': saiu ' + JSON.stringify(saiu));
  }
  diz(casa.size >= Object.keys(AG).length - 2, 'so ' + casa.size + ' workflows deste repo sairam');   // semanal pode nao tocar nos tres dias
  return [...new Set(falhas)];
}

(async () => {
  let mau = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  [X] ') + m); if (!c) mau++; };
  const f = await confere(FONTE, EXT); f.slice(0, 6).forEach((x) => console.log('      ' + x));
  ok(!f.length, 'tres dias, minuto a minuto: horario, repositorio e entrada dos externos; os deste repo sem mudanca');
  // sem acesso ao outro repositorio (404): o minuto fica vermelho e os outros workflows dele saem
  const nega = monta(FONTE, EXT, (u) => (repoDe(u) === FORA ? 404 : 0)), r = await nega('2026-12-24T21:50:00.200Z');
  ok(/relatorio-diario/.test(r.erro || ''), 'sem acesso ao outro repositorio: a execucao falha e diz qual');
  const r2 = await nega('2026-12-24T22:20:00.200Z');
  ok(r2.posts.some((p) => repoDe(p.url) === CASA), 'e os deste repo, no mesmo minuto, saem');
  const clone = () => JSON.parse(JSON.stringify(EXT)), D = 'relatorio-diario.yml';
  const plantios = [
    ['sem a entrada seco=false', FONTE, (() => { const e = clone(); delete e[D].inputs; return e; })()],
    ['horario de Brasilia no lugar do UTC', FONTE, (() => { const e = clone(); e[D].horarios = ['0 30,50 18 * * *', '0 20 19 * * *', '0 30 20 * * *']; return e; })()],
    ['repositorio trocado', FONTE, (() => { const e = clone(); e[D].repo = CASA; return e; })()],
    ['nome nas duas agendas', FONTE, { ...clone(), [Object.keys(AG)[0]]: clone()[D] }],
    ['o fonte ignora o repositorio externo', FONTE.replace('(x ? x.repo : REPO)', '(REPO)'), EXT]];
  const res = await Promise.all(plantios.map(([, s, e]) => confere(s, e)));
  plantios.forEach(([n], i) => ok(res[i].length > 0, 'plantio reprovado: ' + n + ' · ' + (res[i][0] || 'PASSOU').slice(0, 90)));
  console.log(mau ? mau + ' FALHA(S)' : 'tudo passou'); process.exit(mau ? 1 : 0);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
