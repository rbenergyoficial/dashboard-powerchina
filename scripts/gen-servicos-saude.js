'use strict';
/*
 * gen-servicos-saude.js — o estado dos servicos para a aba "Saude dos servicos" da Administracao do SIGO (lote adm-saude-servicos, 15/12/2026).
 *
 * Publica `servicos_saude.json` no conteiner `dados` (privado desde a fase 2; a API do portal so o entrega ao administrador). Roda no
 * fim do `malha-estado.yml`, de 15 em 15 min. A tela junta este arquivo com a malha de dados, a do Acervo e a da Gestao, que ja tem.
 *
 * De onde vem cada parte (nada e julgado aqui: nenhum limiar novo):
 *   · vigia     o `relogio_saude.json` do vigia: idade, limite (2,5 x cadencia + 20 min) e o ultimo resultado de cada workflow;
 *   · agenda    `relogio/agenda.json`: a tela calcula a proxima execucao (contagem regressiva);
 *   · exec      as execucoes do Actions das ultimas 24 horas DE RELOGIO (a ultima ainda correndo): inicio, duracao e resultado;
 *   · falhas    o passo em que parou a ultima falha de cada workflow da janela, e quantos passos certos ha antes e depois;
 *   · auditorias o mesmo, da ultima execucao que so reprovou numa conferencia de dado real (lib-conferencias-fora: resultado 4, "auditoria
 *               com achados"; lote saude-auditoria-ons, 16/12/2026, humano: "marque o ONS consolidado como auditoria com achados");
 *   · avisos    as issues `alerta-automatico` abertas e as dos ultimos 8 dias, com a conta dos e-mails de cada dia (alerta-ruido:
 *               sem rotulo de e-mail = um na abertura e um no fechamento; `email-enviado` = um na troca do rotulo e um no fechamento;
 *               `sem-email` e `email-pendente` = nenhum; `resumido` = o resumo das 07:00 do dia seguinte ao fechamento, um por dia).
 *
 * 🔴 NADA INVENTADO: conclusao desconhecida, janela truncada pela API (1000), resposta que nao e 200 e vigia ilegivel ESTOURAM.
 * 🔴 TEXTO: so o nome do passo e o titulo da issue, que ja sao publicos no repositorio. Nada do corpo da issue entra. A guarda
 *    `confere()` roda antes de gravar e aborta SEM GRAVAR.
 *
 * Env: a credencial do storage pela lib-conteiner; GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL
 *      LOCAL_OUT (grava ali em vez do blob) · LOCAL_VIGIA (arquivo no lugar do relogio_saude.json) · SERVICOS_AGORA (instante ISO, ensaio)
 *      SERVICOS_SEM_TOKEN=1 (so para ensaio local: API publica sem credencial)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const https = require('https');
const LC = require('./lib-conteiner');
const { CONFERENCIAS_FORA, soConferencia } = require('./lib-conferencias-fora');

const CONTEINER = 'dados', OUT_BLOB = 'servicos_saude.json', VIGIA_BLOB = 'relogio_saude.json';
const HORA = 3600e3, DIA = 86400e3, BRT = 3 * HORA, ND = 8, NH = 24;
const ROTULO = 'alerta-automatico';
const RES = { success: 0, failure: 1, timed_out: 1, startup_failure: 1, cancelled: 2, skipped: 2, neutral: 2, stale: 2, action_required: 2 };   // sem conclusao = 3
const RESUMO_H = 7;                             // a hora do resumo diario do vigia (Brasilia)
const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const inicioDia = (ms) => Math.floor((ms - BRT) / DIA) * DIA + BRT;      // 00:00 de Brasilia do dia que contem ms

function gh(caminho) {
  const repo = process.env.GITHUB_REPOSITORY, tk = process.env.GITHUB_TOKEN;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('GITHUB_REPOSITORY nao definido');
  if (!tk && process.env.SERVICOS_SEM_TOKEN !== '1') throw new Error('GITHUB_TOKEN nao definido');
  const url = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '') + '/repos/' + repo + caminho;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'gen-servicos-saude' };
  if (tk) headers.Authorization = 'Bearer ' + tk;
  return new Promise((ok, erro) => {
    const req = (url.startsWith('http:') ? http : https).get(url, { headers }, (r) => {
      const p = [];
      r.on('data', (c) => p.push(c));
      r.on('error', erro);
      r.on('end', () => {
        if (r.statusCode !== 200) return erro(new Error('GitHub HTTP ' + r.statusCode + ' ' + caminho.split('?')[0]));
        try { ok(JSON.parse(Buffer.concat(p).toString('utf8'))); } catch (e) { erro(new Error('GitHub: resposta ilegivel ' + caminho.split('?')[0])); }
      });
    });
    req.on('error', erro);
    req.setTimeout(30000, () => req.destroy(new Error('GitHub: timeout')));
  });
}

/* a primeira hora da janela: 24 horas de relogio contando a que esta correndo, para o mostrador nunca se sobrepor */
const inicioJanela = (agoraMs) => Math.floor(agoraMs / HORA) * HORA - (NH - 1) * HORA;

/* a busca por data devolve no maximo 1000: quatro janelas, e a que chega ao teto estoura em vez de sair cortada */
async function leRuns(agoraMs, h0) {
  const runs = new Map(), passo = 6 * HORA;
  for (let a = h0 - HORA; a < agoraMs; a += passo) {
    const b = Math.min(a + passo, agoraMs + 60e3), q = encodeURIComponent(isoZ(a) + '..' + isoZ(b));
    for (let p = 1; ; p++) {
      const j = await gh('/actions/runs?per_page=100&page=' + p + '&created=' + q);
      if (!Array.isArray(j.workflow_runs) || typeof j.total_count !== 'number') throw new Error('GitHub: lista de execucoes fora do formato');
      if (j.total_count >= 1000) throw new Error('GitHub: ' + j.total_count + ' execucoes numa janela de 6 h, a busca so devolve 1000');
      for (const r of j.workflow_runs) runs.set(r.id, r);
      if (j.workflow_runs.length < 100) break;
    }
  }
  return [...runs.values()];
}
const wfDe = (r) => String(r.path || '').split('/').pop().split('@')[0];

/* as execucoes de cada workflow vigiado: [segundos desde h0, duracao em s, resultado]; `ids` o id e o inicio de cada execucao, na mesma ordem (a
   ultima falha sai do reclassifica) */
function execucoes(runs, wfs, h0, agoraMs) {
  const wf = {}, ids = {};
  for (const r of runs) {
    const w = wfDe(r), t = Date.parse(r.run_started_at || r.created_at);
    if (!wfs.includes(w)) continue;
    if (!isFinite(t)) throw new Error('GitHub: execucao sem inicio em ' + w);
    if (t < h0 || t > agoraMs + 60e3) continue;
    if (r.conclusion != null && !(r.conclusion in RES)) throw new Error('GitHub: conclusao desconhecida em ' + w + ': ' + r.conclusion);
    const c = r.conclusion == null ? 3 : RES[r.conclusion];
    const d = c === 3 ? 0 : Math.max(0, Math.round((Date.parse(r.updated_at) - t) / 1e3));
    (wf[w] = wf[w] || []).push([Math.max(0, Math.round((t - h0) / 1e3)), d, c, { id: r.id, t }]);
  }
  for (const w in wf) { wf[w].sort((a, b) => a[0] - b[0]); ids[w] = wf[w].map((x) => x.pop()); }
  return { wf, ids };
}
/* saude-auditoria-ons: a falha que so reprovou numa conferencia de dado real (`so[id] === true`) vira 4; refaz a ultima falha (`ult`) e a ultima
   auditoria com achados (`aud`) */
function reclassifica(X, so) {
  const ult = {}, aud = {};
  for (const w in X.wf) X.wf[w].forEach((x, i) => {
    const r = X.ids[w][i];
    if (x[2] === 1 && so[r.id] === true) x[2] = 4;
    const alvo = x[2] === 1 ? ult : x[2] === 4 ? aud : null;
    if (alvo && (!alvo[w] || r.t > alvo[w].t)) alvo[w] = r;
  });
  X.ult = ult; X.aud = aud;
  return X;
}
/* em que passo parou: o primeiro vermelho, com os passos de verdade certos antes e depois (preparo e fecho do executor nao contam) */
const RE_CASCA = /^(Set up job|Complete job|Post )/;
function passoDaFalha(jobs) {
  const S = (jobs || []).flatMap((j) => j.steps || []), k = S.findIndex((s) => s.conclusion === 'failure' || s.conclusion === 'timed_out');
  const certo = (s) => s.conclusion === 'success' && !RE_CASCA.test(s.name);
  if (k < 0) return { passo: null, antes: S.filter(certo).length, depois: 0 };      // caiu fora de um passo (tempo do job, executor)
  return { passo: String(S[k].name).slice(0, 120), antes: S.slice(0, k).filter(certo).length, depois: S.slice(k + 1).filter(certo).length };
}

/* os e-mails de um aviso (as horas); `troca` = a hora em que o rotulo email-enviado entrou */
function emailsDe(rotulos, ini, fim, troca) {
  const tem = (x) => rotulos.includes(x);
  if (tem('sem-email') || tem('email-pendente')) return [];
  const L = [tem('email-enviado') ? troca : ini];
  if (fim != null) L.push(fim);
  return L.filter((t) => t != null);
}
/* o resumo diario que leva um aviso fechado sem e-mail: o primeiro 07:00 de Brasilia depois do fechamento */
function resumoDe(fim) { const t = inicioDia(fim) + RESUMO_H * HORA; return t > fim ? t : t + DIA; }

async function leAvisos(agoraMs) {
  const d0 = inicioDia(agoraMs) - (ND - 1) * DIA, iss = new Map();
  for (const q of ['state=open', 'state=all&since=' + encodeURIComponent(isoZ(d0))]) {
    for (let p = 1; p <= 10; p++) {
      const L = await gh('/issues?labels=' + ROTULO + '&per_page=100&page=' + p + '&' + q);
      if (!Array.isArray(L)) throw new Error('GitHub: lista de avisos fora do formato');
      for (const i of L) iss.set(i.number, i);
      if (L.length < 100) break;
      if (p === 10) throw new Error('GitHub: mais de 1000 avisos');
    }
  }
  const avisos = [], emails = [], resumos = new Set();
  for (const i of [...iss.values()].sort((a, b) => a.number - b.number)) {
    const ini = Date.parse(i.created_at), fim = i.closed_at ? Date.parse(i.closed_at) : null;
    if (fim != null && fim < d0) continue;
    const rot = (i.labels || []).map((l) => (l && l.name ? l.name : l));
    let troca = null;
    if (rot.includes('email-enviado')) {
      const ev = await gh('/issues/' + i.number + '/events?per_page=100');
      const x = ev.filter((e) => e.event === 'labeled' && e.label && e.label.name === 'email-enviado').pop();
      troca = x ? Date.parse(x.created_at) : ini;                                     // a issue nasceu com o rotulo: o e-mail foi na abertura
    }
    const m = /^\[([^\]]{1,120})\]\s*(.*)$/.exec(String(i.title || ''));
    avisos.push({ n: i.number, k: m ? m[1] : '', t: (m ? m[2] : String(i.title || '')).slice(0, 160), ini: isoZ(ini), fim: fim == null ? null : isoZ(fim) });
    if (rot.includes('resumido') && fim != null) { const r = resumoDe(fim); if (r <= agoraMs) resumos.add(r); }
    for (const t of emailsDe(rot, ini, fim, troca)) emails.push([t, rot.includes('email-enviado') && t === troca]);
  }
  /* os adiados que vencem na mesma passada saem num e-mail so: um por minuto da troca */
  const juntos = new Set(), dia = Array(ND).fill(0);
  const conta = (t) => { const d = Math.floor((t - d0) / DIA); if (d >= 0 && d < ND) dia[d]++; };
  for (const [t, agrupa] of emails) { if (agrupa) { const k = Math.floor(t / 60e3); if (juntos.has(k)) continue; juntos.add(k); } conta(t); }
  resumos.forEach(conta);
  return { d0: isoZ(d0), avisos, emails_dia: dia };
}

/* ── guarda: o contrato e o que nunca sai ── */
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, RE_WF = /^[\w-]+\.yml$/;
const PROIBIDO = [[/AccountKey|SharedAccessSignature|\bsig=|Bearer |DefaultEndpointsProtocol/i, 'credencial'], [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'endereco IP'],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'e-mail'], [/https?:\/\//i, 'endereco']];
function confere(o, agoraMs) {
  const E = [], e = (m) => E.push(m), int = (x) => Number.isInteger(x) && x >= 0;
  const chaves = ['versao', 'gerado', 'agenda', 'vigia', 'exec', 'falhas', 'auditorias', 'd0', 'avisos', 'emails_dia'];
  for (const k of Object.keys(o)) if (!chaves.includes(k)) e('chave fora do contrato: ' + k);
  for (const k of chaves) if (!(k in o)) e('falta ' + k);
  if (E.length) return E;
  if (o.versao !== 1) e('versao');
  if (!RE_ISO.test(o.gerado) || !RE_ISO.test(o.d0) || !RE_ISO.test(o.vigia.gerado) || !RE_ISO.test(o.exec.h0)) e('data fora do formato');
  if (!Array.isArray(o.vigia.wf) || !o.vigia.wf.length) e('vigia sem workflow');
  const nomes = o.vigia.wf.map((w) => w.wf);
  for (const w of o.vigia.wf) {
    if (!RE_WF.test(w.wf)) e('nome de workflow: ' + w.wf);
    if (!['ok', 'at', 'fa', 'pend'].includes(w.st)) e(w.wf + ': estado');
    if (!(w.cad > 0) || !(w.limite > 0)) e(w.wf + ': sem cadencia ou limite');
  }
  let n = 0;
  for (const w in o.exec.wf) {
    if (!nomes.includes(w)) e('execucao de workflow que o vigia nao julga: ' + w);
    let ant = -1;
    for (const x of o.exec.wf[w]) {
      n++;
      if (x.length !== 3 || !x.every(int) || x[2] > 4 || x[0] >= NH * 3600 + 60 || x[0] < ant) { e(w + ': execucao fora do contrato ' + JSON.stringify(x)); break; }
      if (x[2] === 4 && !CONFERENCIAS_FORA[w]) { e(w + ': auditoria com achados num workflow sem conferencia de dado real'); break; }
      ant = x[0];
    }
    if (o.exec.wf[w].some((x) => x[2] === 1) !== (w in o.falhas)) e(w + ': a falha e o passo dela nao concordam');
    if (o.exec.wf[w].some((x) => x[2] === 4) !== (w in o.auditorias)) e(w + ': a auditoria com achados e o passo dela nao concordam');
  }
  if (!n) e('nenhuma execucao em 24 horas: o proprio job deveria estar na lista');
  if (o.emails_dia.length !== ND || !o.emails_dia.every(int)) e('emails_dia');
  for (const a of o.avisos) if (!int(a.n) || !RE_ISO.test(a.ini) || (a.fim !== null && (!RE_ISO.test(a.fim) || a.fim < a.ini))) e('aviso ' + a.n);
  const txt = JSON.stringify(o);
  for (const [re, q] of PROIBIDO) if (re.test(txt)) e('texto proibido: ' + q);
  if (Math.abs(Date.parse(o.gerado) - agoraMs) > 60e3) e('gerado nao e agora');
  return E;
}

async function leVigia() {
  let j;
  if (process.env.LOCAL_VIGIA) j = JSON.parse(fs.readFileSync(process.env.LOCAL_VIGIA, 'utf8'));
  else {
    let b = await LC.conteiner(CONTEINER).getBlockBlobClient(VIGIA_BLOB).downloadToBuffer();
    if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b);
    j = JSON.parse(b.toString('utf8'));
  }
  if (!j || !Array.isArray(j.workflows) || !isFinite(Date.parse(j.gerado_em))) throw new Error('relogio_saude fora do formato');
  return { gerado: isoZ(Date.parse(j.gerado_em)), wf: j.workflows.map((w) => ({ wf: w.wf, cad: w.cadencia_min, limite: w.limite_min, idade: w.idade_min,
    st: w.pendente || (w.saudavel == null && w.conclusao == null) ? 'pend' : w.saudavel ? 'ok' : w.ok ? 'fa' : 'at' })) };   // fora do prazo = at; roda no prazo e falha = fa
}

async function main() {
  const agoraMs = process.env.SERVICOS_AGORA ? Date.parse(process.env.SERVICOS_AGORA) : Date.now();
  if (!isFinite(agoraMs)) throw new Error('SERVICOS_AGORA ilegivel');
  const agenda = JSON.parse(fs.readFileSync(process.env.AGENDA_JSON || path.join(__dirname, '..', 'relogio', 'agenda.json'), 'utf8'));
  const vigia = await leVigia(), h0 = inicioJanela(agoraMs);
  const X = execucoes(await leRuns(agoraMs, h0), vigia.wf.map((w) => w.wf), h0, agoraMs);
  const JB = {}, jobs = async (id) => (JB[id] = JB[id] || (await gh('/actions/runs/' + id + '/jobs?per_page=100')).jobs);
  const so = {};
  for (const w of Object.keys(X.wf)) {
    const passos = CONFERENCIAS_FORA[w];
    if (!passos) continue;                                              // so os workflows de conferencia de dado real
    for (const [i, x] of X.wf[w].entries()) if (x[2] === 1) so[X.ids[w][i].id] = soConferencia(await jobs(X.ids[w][i].id), passos);
  }
  reclassifica(X, so);
  const falhas = {}, auditorias = {};
  for (const [L, D] of [[X.ult, falhas], [X.aud, auditorias]]) for (const w of Object.keys(L).sort()) D[w] = { id: L[w].id, t: isoZ(L[w].t), ...passoDaFalha(await jobs(L[w].id)) };
  const A = await leAvisos(agoraMs);
  const out = { versao: 1, gerado: isoZ(agoraMs), agenda, vigia, exec: { h0: isoZ(h0), wf: X.wf }, falhas, auditorias, d0: A.d0, avisos: A.avisos, emails_dia: A.emails_dia };
  const erros = confere(out, agoraMs);
  if (erros.length) { console.error('servicos_saude: NAO gravado — ' + erros.length + ' achado(s):\n  ' + erros.slice(0, 20).join('\n  ')); process.exit(1); }
  const n = Object.values(X.wf).reduce((a, L) => a + L.length, 0), f = Object.values(X.wf).reduce((a, L) => a + L.filter((x) => x[2] === 1).length, 0);
  console.log('execucoes ' + n + ' · falhas ' + f + ' em ' + Object.keys(falhas).length + ' workflows · avisos ' + out.avisos.length + ' (' + out.avisos.filter((a) => !a.fim).length
    + ' abertos) · e-mails por dia ' + out.emails_dia.join(','));
  for (const w in falhas) console.log('  ' + w + ' para em: ' + falhas[w].passo);
  for (const w in auditorias) console.log('  ' + w + ' auditoria com achados (' + X.wf[w].filter((x) => x[2] === 4).length + ' execucao(oes)) em: ' + auditorias[w].passo);
  const json = JSON.stringify(out);
  if (process.env.LOCAL_OUT) { fs.writeFileSync(process.env.LOCAL_OUT, json); console.log('local: ' + json.length + ' bytes'); return; }
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'));
  await LC.conteiner(CONTEINER).getBlockBlobClient(OUT_BLOB)
    .upload(gz, gz.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'no-store' } });
  console.log('servicos_saude OK · ' + json.length + ' bytes · ' + gz.length + ' gzip');
}
module.exports = { inicioJanela, execucoes, reclassifica, passoDaFalha, emailsDe, resumoDe, inicioDia, confere };
if (require.main === module) main().catch((e) => { console.error('ERRO ' + e.message); process.exit(1); });
