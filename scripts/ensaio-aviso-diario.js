'use strict';
/*
 * ensaio-aviso-diario.js — a regra do aviso de relatorio nao enviado (lote aviso-diario-nao-enviado, 27/12/2026). Sem rede e sem segredo:
 * o aviso-diario.js e o lib-alerta de verdade, com a fila, os comprovantes, o GitHub e o e-mail em memoria. Cada regra tem plantio.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const https = require('https');

for (const k of ['PA_ALERT_WEBHOOK', 'ALERTA_ROTULO', 'GH_TOKEN', 'GH_REPO', 'FILA_JSON', 'RECIBOS_DIR', 'AGORA', 'SECO']) delete process.env[k];
Object.assign(process.env, { GITHUB_TOKEN: 'x', AZ_MAIL_TENANT_ID: 't', AZ_MAIL_CLIENT_ID: 'c', MAIL_DE: 'de@ensaio.test', MAIL_PARA: 'para@ensaio.test',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.ensaio.test/x?a=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'y' });

/* o mundo em memoria: o https inteiro e trocado; host desconhecido estoura, entao nada sai do ensaio */
const W = { issues: [], emails: [], emailFalha: false, n: 0 };
const zera = () => { W.issues = []; W.emails = []; W.emailFalha = false; W.n = 0; };
function responde(o, corpo) {
  const h = o.hostname || o.host, p = o.path, m = o.method || 'GET', j = () => JSON.parse(corpo);
  if (h === 'token.ensaio.test') return [200, { value: 'id' }];
  if (h === 'login.microsoftonline.com') return [200, { access_token: 'g' }];
  if (h === 'graph.microsoft.com') { if (W.emailFalha) return [503, { e: 1 }]; W.emails.push(j().message); return [202, null]; }
  if (h !== 'api.github.com') throw new Error('rede no ensaio: ' + h);
  let x;
  if (m === 'GET' && /\/issues\?/.test(p)) {
    const q = new URL('https://x' + p).searchParams, L = q.get('labels').split(','), s = q.get('state');
    return [200, W.issues.filter((i) => i.state === s && L.every((l) => i.labels.some((y) => y.name === l)))];
  }
  if ((x = /\/issues\/(\d+)\/comments/.exec(p))) {
    const i = W.issues.find((y) => y.number === +x[1]);
    if (m === 'GET') return [200, i.cs];
    i.cs.push({ body: j().body }); i.comments = i.cs.length; return [201, {}];
  }
  if ((x = /\/issues\/(\d+)\/labels$/.exec(p)) && m === 'POST') { const i = W.issues.find((y) => y.number === +x[1]); j().labels.forEach((n) => i.labels.push({ name: n })); return [200, []]; }
  if ((x = /\/issues\/(\d+)$/.exec(p)) && m === 'PATCH') { const i = W.issues.find((y) => y.number === +x[1]), c = j(); if (c.state) i.state = c.state; if (c.labels) i.labels = c.labels.map((name) => ({ name })); return [200, i]; }
  if (/\/issues$/.test(p) && m === 'POST') { const c = j(), i = { number: ++W.n, title: c.title, body: c.body, labels: c.labels.map((name) => ({ name })), state: 'open', comments: 0, cs: [], created_at: new Date().toISOString() }; W.issues.push(i); return [201, i]; }
  throw new Error('chamada inesperada: ' + m + ' ' + p);
}
https.request = (o, cb) => {
  const r = new EventEmitter(), b = [];
  r.write = (x) => b.push(Buffer.from(x)); r.destroy = (e) => r.emit('error', e);
  r.end = () => setImmediate(() => {
    let v; try { v = responde(o, Buffer.concat(b).toString()); } catch (e) { return r.emit('error', e); }
    const s = new EventEmitter(); s.statusCode = v[0]; s.resume = () => {}; cb(s);
    setImmediate(() => { if (v[1] !== null) s.emit('data', Buffer.from(JSON.stringify(v[1]))); s.emit('end'); });
  });
  return r;
};
const LA = require('./lib-alerta'), AM = require('./aviso-malha');

const brt = (s) => Date.parse(s + ':00-03:00');
const OK = { estado: 'enviado', passos: [{ passo: 'texto', ok: true }] }, EM = { estado: 'enviado', n_dest: 7, modo: 'envio' };
const item = (id, criado) => ({ id, criado });
const fila = (...i) => ({ itens: [item('curva-x', '2026-12-28T17:37')].concat(i) });
const D = '2026-12-28', NOITE = brt('2026-12-28T21:07');
const R = (id, g, e) => { const o = {}; if (g !== null) o['boletim-wecom/enviados/' + id + '.json'] = g; if (e !== null) o['relatorio-email/envio/' + id + '.json'] = e; return o; };
/* uma rodada do modulo M com a fila e os comprovantes dados; comprovante que e Error estoura na leitura */
async function vai(M, agoraMs, f, rec, extra) {
  const S = { log: [], erro: [] };
  const log = console.log; console.log = () => {};
  try {
    S.cod = await M.rodada(Object.assign({ agoraMs, seco: false, leFila: async () => f, log: (m) => S.log.push(m), erro: (m) => S.erro.push(m),
      leRecibo: async (n) => { const v = Object.prototype.hasOwnProperty.call(rec, n) ? rec[n] : null; if (v instanceof Error) throw v; return v; },
      rotulaPendente: M.rotulaPendente || (async (n, r) => { W.issues.find((i) => i.number === n).labels.push({ name: r }); }),
      alerta: LA.alerta, tituloDe: LA.tituloDe, ROT_PENDENTE: LA.ROT_PENDENTE, marcaNovos: AM.marcaNovos, idsAvisados: AM.idsAvisados }, extra || {}));
  } finally { console.log = log; }
  return S;
}
const assunto = () => { assert.strictEqual(W.emails.length, 1, 'esperava um e-mail, sairam ' + W.emails.length); return W.emails[0].subject; };
const abertas = () => W.issues.filter((i) => i.state === 'open');
const negado = () => Object.assign(new Error('AuthorizationPermissionMismatch'), { statusCode: 403 });

const C = {
  saiu: async (M) => { const s = await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, OK, EM)); assert.deepStrictEqual([s.cod, W.issues.length, W.emails.length], [0, 0, 0]); },
  naoFicou: async (M) => {
    const s = await vai(M, NOITE, fila(), {});
    assert.deepStrictEqual([s.cod, W.issues.length, W.emails.length], [0, 1, 1]);
    assert.ok(/28\/12\/2026: nao ficou pronto/.test(assunto()), W.emails[0].subject);
    assert.ok(/quatro tentativas/.test(W.issues[0].body));
  },
  antes: async (M) => {   // 20:59: ainda ha a vespera a julgar, e ela saiu; o dia de hoje, sem nada, nao avisa
    const s = await vai(M, brt('2026-12-28T20:59'), fila(), R('rdo-2026-12-27', OK, EM)); assert.deepStrictEqual([s.cod, W.issues.length], [0, 0]);
  },
  vespera: async (M) => {   // o relogio do Azure parado: a rodada do GitHub so veio as 06:19 do dia seguinte
    await vai(M, brt('2026-12-29T06:19'), fila(), {}); assert.strictEqual(W.emails.length, 1); assert.ok(/28\/12\/2026/.test(W.emails[0].subject), W.emails[0].subject);
  },
  grupo: async (M) => { await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, { estado: 'falhou', motivo: 'WeCom 200 errcode 45009' }, EM)); assert.ok(/saiu por e-mail, mas nao no grupo/.test(assunto())); assert.ok(!/45009|errcode/.test(W.issues[0].body), 'erro do servidor no texto publico'); },
  preso: async (M) => { await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, { estado: 'enviando' }, EM)); assert.strictEqual(W.emails.length, 1); },
  seco: async (M) => { await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, { estado: 'seco' }, EM)); assert.strictEqual(W.emails.length, 1); },
  email: async (M) => { await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, OK, null)); assert.ok(/saiu no grupo, mas nao por e-mail/.test(assunto())); },
  incerto: async (M) => { await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, OK, { estado: 'incerto' })); assert.ok(/pode ter chegado/.test(W.issues[0].body)); },
  repete: async (M) => {   // o mesmo dia avisa uma vez; o dia seguinte avisa de novo, na mesma issue; o dia que sai fecha
    for (const h of ['2026-12-28T21:07', '2026-12-28T21:30', '2026-12-29T09:07']) assert.strictEqual((await vai(M, brt(h), fila(), {})).cod, 0, h);
    assert.deepStrictEqual([W.issues.length, W.emails.length], [1, 1], 'o mesmo dia repetiu');
    for (const h of ['2026-12-29T21:07', '2026-12-29T21:30']) await vai(M, brt(h), fila(), {});
    assert.deepStrictEqual([W.issues.length, W.emails.length], [1, 2], 'o dia novo');
    await vai(M, brt('2026-12-30T21:07'), fila(), R('rdo-2026-12-30', OK, EM));
    assert.deepStrictEqual([abertas().length, W.emails.length], [0, 3], 'a normalizacao');
  },
  tarde: async (M) => { await vai(M, NOITE, fila(), {}); await vai(M, brt('2026-12-29T06:30'), fila(), R('rdo-' + D, OK, EM)); assert.strictEqual(abertas().length, 0); },
  emailCai: async (M) => {   // o e-mail do aviso caiu: vermelho agora, e a rodada seguinte manda
    W.emailFalha = true; const s = await vai(M, NOITE, fila(), {}); assert.strictEqual(s.cod, 1); assert.strictEqual(W.issues.length, 1);
    W.emailFalha = false; const t = await vai(M, brt('2026-12-28T21:30'), fila(), {}); assert.deepStrictEqual([t.cod, W.emails.length], [0, 1], 'o aviso se perdeu');
    await vai(M, brt('2026-12-28T21:53'), fila(), {}); assert.strictEqual(W.emails.length, 1, 'repetiu depois de mandar');
  },
  negado: async (M) => {   // sem permissao de ler: nem abre nem fecha, e fica vermelho
    await vai(M, brt('2026-12-27T21:07'), fila(), {}); const antes = W.emails.length;
    const s = await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, negado(), negado()));
    assert.deepStrictEqual([s.cod, W.emails.length, abertas().length], [1, antes, 1]); assert.ok(/403/.test(s.erro.join()));
  },
  meioNegado: async (M) => { const s = await vai(M, NOITE, fila(item('rdo-' + D, D + 'T18:31')), R('rdo-' + D, negado(), OK)); assert.deepStrictEqual([s.cod, W.emails.length, W.issues.length], [1, 0, 0]); },
  semFila: async (M) => { await assert.rejects(vai(M, NOITE, {}, {})); assert.strictEqual(W.issues.length, 0); },
  filaPodada: async (M) => { const s = await vai(M, NOITE, fila(), R('rdo-' + D, OK, EM)); assert.deepStrictEqual([s.cod, W.issues.length], [0, 0]); },
  mensal: async (M) => {
    const dia = (d, h) => brt('2027-01-0' + d + 'T' + h), ok = (d) => R('rdo-2027-01-0' + d, OK, EM);
    await vai(M, dia(5, '21:07'), fila(), ok(5)); assert.strictEqual(W.issues.length, 0, 'dia 5: ainda ha tentativa');
    await vai(M, dia(6, '20:07'), fila(), ok(5)); assert.strictEqual(W.issues.length, 0, 'dia 6 antes do prazo');
    await vai(M, dia(6, '21:07'), fila(), ok(6)); assert.strictEqual(W.emails.length, 1); assert.ok(/Painel do Desempenho de 12\/2026: nao ficou pronto/.test(assunto()), W.emails[0].subject);
    await vai(M, dia(7, '21:07'), fila(), ok(7)); assert.strictEqual(W.emails.length, 1, 'o mesmo mes repetiu');
    await vai(M, dia(8, '21:07'), fila(), Object.assign(ok(8), R('painel-2026-12', OK, EM))); assert.strictEqual(abertas().length, 0);
  },
  mensalPreso: async (M) => { await vai(M, brt('2027-01-02T21:07'), fila(item('painel-2026-12', '2027-01-02T14:05')), R('rdo-2027-01-02', OK, EM)); assert.ok(/Painel do Desempenho de 12\/2026: ficou pronto/.test(assunto())); },
  mensalNovo: async (M) => { await vai(M, brt('2027-01-02T20:00'), fila(item('painel-2026-12', '2027-01-02T19:35')), R('rdo-2027-01-01', OK, EM)); assert.strictEqual(W.issues.length, 0, 'entrou hoje: o servidor ainda manda'); },
  mensalAntigo: async (M) => { await vai(M, NOITE, fila(), R('rdo-' + D, OK, EM)); assert.strictEqual(W.issues.length, 0, 'o mes 11/2026 e anterior ao envio automatico'); },
  virada: async (M) => { await vai(M, brt('2027-01-01T21:07'), fila(), {}); assert.strictEqual(W.emails.length, 1); assert.ok(/Diario da Operacao de 01\/01\/2027/.test(W.emails[0].subject)); },
  publico: async (M) => {
    for (const f of [fila(), fila(item('rdo-' + D, D + 'T18:31'))]) for (const g of [null, { estado: 'falhou', motivo: 'https://x errcode' }]) for (const e of [null, { estado: 'falha', erro: 'a@b.com recusou', n_dest: 7 }]) await (zera(), vai(M, NOITE, f, R('rdo-' + D, g, e)).then(() => {
      const t = W.issues[0].title + W.issues[0].body; const m = t.match(/@|https?:|errcode|\.json|blob|cont[eê]iner|rbenergydata|relatorio-pedidos|destinat|WeCom|rdo-/i); assert.ok(!m, 'texto publico com ' + (m && m[0])); }));
  },
  agenda: async (M) => {   // o prazo contra a agenda de verdade: a ultima tentativa + 20 min de rodada e servidor, e o ultimo dia do painel
    const A = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'relogio', 'agenda-externa.json'), 'utf8')), T = [];
    for (const h of A['relatorio-diario.yml'].horarios) { const p = h.split(' '); for (const mi of p[1].split(',')) for (const ho of p[2].split(',')) T.push(+ho * 60 + +mi - 180); }
    assert.strictEqual(T.length, 4, 'o texto do aviso cita quatro tentativas');
    assert.deepStrictEqual(T.slice().sort((a, b) => a - b).map((t) => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0')), ['18:30', '18:50', '19:20', '20:30']);
    assert.ok(Math.max(...T) + 20 < M.PRAZO_MIN, 'prazo antes da ultima tentativa terminar');
    for (const h of A['painel-mensal.yml'].horarios) assert.strictEqual(h.split(' ')[3], '1-' + M.MENSAL_COBRA_DIA);
  },
  ligado: async () => {   // o passo mora no vigia (dois gatilhos) e roda mesmo com o passo de antes vermelho
    const y = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'vigia.yml'), 'utf8').replace(/\r\n/g, '\n');
    const passo = y.split(/\n {6}- /).find((p) => /run: node scripts\/aviso-diario\.js/.test(p));
    assert.ok(passo && /if: \$\{\{ !cancelled\(\) \}\}/.test(passo) && !/SECO|AGORA|FILA_JSON|RECIBOS_DIR/.test(passo), 'passo ausente ou preso');
    assert.ok(/\n {2}schedule:\n/.test(y) && /workflow_dispatch/.test(y), 'o vigia perdeu um gatilho');
  },
};
const NOMES = { saiu: 'saiu nos dois: nada', naoFicou: 'nao ficou pronto: uma issue e um e-mail', antes: '20:59 nao julga o dia', vespera: 'relogio parado: a rodada da manha avisa a vespera',
  grupo: 'falhou no grupo, sem o erro no texto', preso: 'envio preso no meio', seco: 'servidor em modo de ensaio nao conta como envio', email: 'faltou o e-mail', incerto: 'e-mail sem confirmacao',
  repete: 'o mesmo dia uma vez; dia novo avisa; o que sai fecha', tarde: 'saiu atrasado: fecha', emailCai: 'e-mail do aviso caiu: a rodada seguinte manda', negado: 'sem permissao: vermelho, nem abre nem fecha',
  meioNegado: 'um lido e um ilegivel: vermelho sem aviso', semFila: 'fila fora da forma estoura', filaPodada: 'fora da fila mas com comprovantes: nada', mensal: 'painel do mes: cobra so depois da ultima tentativa',
  mensalPreso: 'painel do mes pronto e preso', mensalNovo: 'painel do mes que acabou de entrar', mensalAntigo: 'mes anterior ao envio automatico', virada: '1 de janeiro', publico: 'texto publico limpo',
  agenda: 'o prazo contra a agenda do relogio', ligado: 'o passo no vigia' };

const SRC = fs.readFileSync(path.join(__dirname, 'aviso-diario.js'), 'utf8').replace(/\r\n/g, '\n');
function carrega(de, para) {
  if (de && SRC.split(de).length !== 2) throw new Error('ancora casou ' + (SRC.split(de).length - 1) + ' vezes');
  const m = { exports: {} }; new Function('module', 'exports', 'require', '__dirname', de ? SRC.split(de).join(para) : SRC)(m, m.exports, Object.assign((x) => require(x), { main: null }), __dirname);
  return m.exports;
}
const PLANTIOS = [
  ['prazo as 20:00', 'PRAZO_MIN = 21 * 60', 'PRAZO_MIN = 20 * 60', 'antes'], ['prazo as 20:40 com a agenda ate 20:30', 'PRAZO_MIN = 21 * 60', 'PRAZO_MIN = 20 * 60 + 40', 'agenda'],
  ['o dia em UTC', 'agoraMs - BRT_MS - PRAZO_MIN', 'agoraMs - PRAZO_MIN', 'antes'], ['a vespera esquecida', "id: 'rdo-' + dia, ref: dia", "id: 'rdo-' + new Date(agoraMs - BRT_MS).toISOString().slice(0, 10), ref: new Date(agoraMs - BRT_MS).toISOString().slice(0, 10)", 'vespera'],
  ['qualquer comprovante vale', "r.estado === 'enviado' ? 'ok'", "r.estado ? 'ok'", 'grupo'], ['o modo de ensaio vale como envio', "r.estado === 'enviado' ? 'ok'", "/enviado|seco/.test(r.estado) ? 'ok'", 'seco'],
  ['o preso vale como envio', "r.estado === 'enviado' ? 'ok'", "/^envia/.test(r.estado) ? 'ok'", 'preso'], ['so o grupo conta', "g === 'ok' && e === 'ok'", "g === 'ok'", 'email'], ['so o e-mail conta', "g === 'ok' && e === 'ok'", "e === 'ok'", 'grupo'],
  ['sem permissao vira falta', "if (r === undefined) return 'ilegivel';", "if (r === undefined) return 'falta';", 'negado'], ['sem permissao vira ok', "if (r === undefined) return 'ilegivel';", "if (r === undefined) return 'ok';", 'negado'],
  ['ilegivel sem ficar vermelho', "r[k] = undefined; erro(", "r[k] = undefined; d.log(", 'meioNegado'], ['repete a cada rodada', 'soSeNova: true, ids', 'soSeNova: false, ids', 'repete'], ['o dia novo calado', 'ids: [alvo.ref]', "ids: ['x']", 'repete'],
  ['e-mail caido esquecido', 'if (m) { try { await d.rotulaPendente', 'if (false) { try { await d.rotulaPendente', 'emailCai'], ['e-mail caido passa verde', "erro(a.chave + ' · e-mail: ' + email);", '', 'emailCai'],
  ['o painel cobrado no dia 5', 'MENSAL_COBRA_DIA = 6', 'MENSAL_COBRA_DIA = 5', 'mensal'], ['o painel cobrado no dia 7', 'MENSAL_COBRA_DIA = 6', 'MENSAL_COBRA_DIA = 7', 'agenda'], ['o painel preso so no dia 6', ' || entrou)', ')', 'mensalPreso'],
  ['o painel recem-entrado', "String(it.criado || '9').slice(0, 10) <= dia", 'true', 'mensalNovo'], ['o mes de antes do automatico', 'mes >= MENSAL_DESDE', 'true', 'mensalAntigo'],
  ['o erro no texto publico', "'<ul><li>Grupo: ' + TXT[g]", "'<ul><li>Grupo: ' + TXT[g] + (r.grupo ? r.grupo.motivo : '')", 'publico'], ['a fila vazia vira tudo bem', "throw new Error('fila de envio sem a lista de itens')", 'return []', 'semFila'],
];
(async () => {
  let falhas = 0; const M = carrega();
  for (const k of Object.keys(C)) { zera(); try { await C[k](M); console.log('  ok    ' + NOMES[k]); } catch (e) { falhas++; console.log('  FALHA ' + NOMES[k] + '\n        ' + e.message); } }
  for (const [nome, de, para, k] of PLANTIOS) {
    zera(); let r = null, P; try { P = carrega(de, para); } catch (e) { falhas++; console.log('  FALHA plantio "' + nome + '": ' + e.message); continue; }
    try { await C[k](P); } catch (e) { r = e; }
    if (r instanceof assert.AssertionError) console.log('  ok    plantio reprovado: ' + nome); else { falhas++; console.log('  FALHA plantio "' + nome + '" ' + (r ? 'quebrou por outro motivo: ' + r.message : 'NAO reprovado')); }
  }
  console.log(falhas ? '\nensaio-aviso-diario: ' + falhas + ' FALHA(S)' : '\nensaio-aviso-diario: tudo certo (' + Object.keys(C).length + ' casos, ' + PLANTIOS.length + ' plantios)');
  process.exit(falhas ? 1 : 0);
})();
