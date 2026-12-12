'use strict';
/*
 * lib-inversores-horario.js — a conta do "Horário das falhas" dos inversores (lote inversores-horario, 12/12/2026).
 *
 * Origem: a auditoria de horário das falhas para avaliar a escala de trabalho (Auditoria_Falhas_Inversores_por_Horario.xlsx, 11/12/2026).
 * A página Inversores do SIGO Dados ganha o subnível "Horário das falhas", que lê `inversores_horario.json` (contêiner `dados`).
 * Tudo o que decide número mora AQUI (classificação, junção dos meses e composição do que se grava): o gerador só lê e grava.
 *
 * Regra (a mesma da auditoria):
 *   supervisório  hist/alarmes_scada_AAAA_MM.json · classe `inversor_*`, tag com `/INV`, mensagem `PARADO POR FALHA`. O reemitido no
 *                 reinício do supervisório (`ri`) não conta: é o mesmo alarme, regravado. O evento de grupo (tag sem `/INV`) fica fora.
 *   logger        hist/alarmes_logger_AAAA_MM.json · classe `inversor_falha`. `o = rede` é falha de REDE (ilhamento, sub e sobretensão):
 *                 vai à parte (categoria `r`), não é falha do inversor. O resto é falha de EQUIPAMENTO (`e`). Evento de grupo conta um por
 *                 inversor (`inv`).
 *   o mesmo `id` em dois meses vale uma vez: a versão com fim (`f`) preenchido; com fim nas duas, a do mês mais novo.
 *   hora = hora local de início (os blobs gravam a hora local, sem fuso).
 *   longa = durou mais de 30 min, ou não tem fim. Evento ainda aberto há menos de 30 min (antes de `agora`) não é longa nem curta.
 *   curta (`auto30`) = terminou em até 30 min.
 * A faixa do dia (antes das 07:00, expediente, a partir das 17:00) é da PÁGINA: o arquivo leva a hora inteira, 0 a 23.
 *
 * Saída: uma linha por (dia, usina, hora, categoria, tipo) com n, longas e auto30; o tipo é CHAVE (o texto de tela é da página, nas três línguas).
 */
const ESQUEMA = 1, ESQ_SCADA = 2, ESQ_LOGGER = 1, LIMITE_MIN = 30;
const MSG_SCADA = 'PARADO POR FALHA', TIPO_SCADA = 'parado_falha';
const CAMPOS = Object.freeze(['dia', 'usina', 'hora', 'cat', 'tipo', 'n', 'longas', 'auto30']);
const USINA_RE = /^M[1-9]$/;

// só o mês publicado: o prefixo do logger pega também o armazém (`_arm_`) e o manifesto (`_lidos`), que não são eventos
const MES_RE = /(?:^|\/)alarmes_(scada|logger)_(\d{4})_(\d{2})\.json$/;
function mesDoNome(n) { const m = MES_RE.exec(n); return m ? { fonte: m[1], mes: m[2] + '-' + m[3] } : null; }

const texto = (j, m) => String((Number.isInteger(m) ? (j.msg || [])[m] : m) || '');
// minutos entre dois carimbos locais 'AAAA-MM-DDTHH:MM:SS' (mesmo fuso dos dois lados: lê-se como UTC só para a diferença)
const min = (a, b) => (Date.parse(b + 'Z') - Date.parse(a + 'Z')) / 60000;
const usinaDe = (t) => String(t).split('/')[0];

/* os eventos que contam, de UM mês. Devolve [{ id, cat: 's'|'e'|'r', tipo, usina, inv, i, f }] */
function doSupervisorio(j) {
  if (j.esquema !== ESQ_SCADA) throw new Error('alarmes do supervisório com o esquema ' + j.esquema + ' (esperado ' + ESQ_SCADA + ')');
  const out = [];
  for (const e of j.ev || []) {
    if (!String(e.c).startsWith('inversor_') || String(e.t).indexOf('/INV') < 0 || texto(j, e.m) !== MSG_SCADA) continue;
    out.push({ id: e.id, ri: !!e.ri, cat: 's', tipo: TIPO_SCADA, usina: usinaDe(e.t), inv: e.t, i: e.i, f: e.f || null });
  }
  return out;
}
function doLogger(j) {
  if (j.esquema !== ESQ_LOGGER) throw new Error('alarmes do logger com o esquema ' + j.esquema + ' (esperado ' + ESQ_LOGGER + ')');
  const out = [];
  for (const e of j.ev || []) {
    if (e.c !== 'inversor_falha') continue;
    const fam = texto(j, e.m), cat = e.o === 'rede' ? 'r' : 'e';
    const invs = [];
    for (const [ts, l] of Object.entries(e.inv || {})) for (const n of l) invs.push(e.t + '/' + ts + '/INV' + n);
    if (!invs.length) invs.push(e.t);
    // o grupo vale um evento por inversor: o id leva o inversor, para a junção dos meses não fundir dois inversores do mesmo grupo
    for (const iv of invs) out.push({ id: e.id + (invs.length > 1 ? '@' + iv : ''), ri: false, cat, tipo: fam, usina: usinaDe(e.t), inv: iv, i: e.i, f: e.f || null });
  }
  return out;
}

/* a junção dos meses: o mesmo id vale uma vez, a versão com fim; com fim nas duas (ou em nenhuma), a do mês mais novo */
function junta(porMes) {
  const vis = new Map();
  for (const mes of Object.keys(porMes).sort()) for (const e of porMes[mes]) {
    const v = vis.get(e.id);
    if (!v || !(v.f && !e.f)) vis.set(e.id, e);
  }
  return [...vis.values()];
}

/* a duração classifica: 'longa' | 'curta' | null (aberto há menos do limite: ainda não se sabe) */
function duracao(e, agora) {
  if (e.f) return min(e.i, e.f) > LIMITE_MIN ? 'longa' : 'curta';
  return agora && min(e.i, agora) < LIMITE_MIN ? null : 'longa';
}

/* cobertura de uma fonte: o primeiro e o último dia que os blobs dizem ter lido (`dias`), não o primeiro e o último evento */
/* os dias lidos, a partir do primeiro mês em que a fonte traz algum evento de inversor: antes disso o arquivo existe, mas os inversores
   ainda não estavam nele (o supervisório de out a dez/2024 não tem nenhum evento inversor_*), e contar esses dias faria "zero falha" de
   um período sem leitura (inversores-horario, 12/12/2026) */
const temInversor = (j) => (j.ev || []).some((e) => String(e.c).startsWith('inversor_'));
function cobertura(blobs) {
  const ms = Object.keys(blobs).sort(), k = ms.findIndex((m) => temInversor(blobs[m]));
  if (k < 0) return null;
  let a = null, b = null;
  for (const m of ms.slice(k)) for (const d of blobs[m].dias || []) { if (a === null || d < a) a = d; if (b === null || d > b) b = d; }
  return a ? [a, b] : null;
}

/* das respostas cruas até o que se grava. scada/logger: { 'AAAA-MM': json } · agora: 'AAAA-MM-DDTHH:MM:SS' (hora local) · gerado: ISO */
function monta({ scada, logger, agora, gerado }) {
  if (!scada || !Object.keys(scada).length) throw new Error('hist/alarmes_scada_ sem nenhum mês: sem o supervisório a aba não se monta');
  if (!logger || !Object.keys(logger).length) throw new Error('hist/alarmes_logger_ sem nenhum mês: sem o logger a aba não se monta');
  const S = {}, L = {};
  let ri = 0;
  for (const [m, j] of Object.entries(scada)) S[m] = doSupervisorio(j);
  for (const [m, j] of Object.entries(logger)) L[m] = doLogger(j);
  const ev = [];
  for (const e of junta(S)) { if (e.ri) { ri++; continue; } ev.push(e); }
  ev.push(...junta(L));

  const fams = [...new Set(ev.filter((e) => e.cat !== 's').map((e) => e.tipo))].sort();
  const tipos = [TIPO_SCADA].concat(fams.filter((t) => t !== TIPO_SCADA));
  const ag = new Map(), tot = { s: 0, e: 0, r: 0 }, fora = [];
  for (const e of ev) {
    const dia = String(e.i).slice(0, 10), hora = Number(String(e.i).slice(11, 13));
    if (!USINA_RE.test(e.usina) || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !(hora >= 0 && hora <= 23)) { fora.push(e.id); continue; }
    const k = [dia, e.usina, hora, e.cat, tipos.indexOf(e.tipo)].join('|');
    const a = ag.get(k) || ag.set(k, [0, 0, 0]).get(k);
    a[0]++; tot[e.cat]++;
    const d = duracao(e, agora);
    if (d === 'longa') a[1]++; else if (d === 'curta') a[2]++;
  }
  const linhas = [...ag.entries()].map(([k, v]) => { const p = k.split('|'); return [p[0], p[1], Number(p[2]), p[3], Number(p[4])].concat(v); })
    .sort((x, y) => (x[0] + x[1] + String(x[2]).padStart(2, '0') + x[3] + x[4] < y[0] + y[1] + String(y[2]).padStart(2, '0') + y[3] + y[4] ? -1 : 1));
  const cS = cobertura(scada), cL = cobertura(logger);
  const ate = [cS && cS[1], cL && cL[1]].filter(Boolean).sort().pop() || null;
  return {
    esquema: ESQUEMA, gerado: gerado || null, ms: gerado ? Date.parse(gerado) : null, ate,
    regra: { limite_min: LIMITE_MIN },
    cobertura: { s: cS, e: cL, r: cL },
    totais: tot, reemitidos: ri, descartados: fora.length,
    tipos, campos: CAMPOS.slice(), linhas,
  };
}

/* a mesma conta que a página faz, para o ensaio e para o log: soma n/longas/auto30 de [de, ate] por categoria, e a parte por faixa */
function resumo(o, de, ate, filtro) {
  const r = { s: 0, e: 0, r: 0, n: 0, longas: 0, auto30: 0, antes7: 0, de17: 0, sAntes7: 0, usina: {} };
  for (const l of o.linhas) {
    const [d, u, h, c, , n, lg, au] = l;
    if ((de && d < de) || (ate && d > ate) || (filtro && !filtro(l))) continue;
    r[c] += n;
    if (c === 'r') continue;
    r.n += n; r.longas += lg; r.auto30 += au;
    if (h < 7) r.antes7 += n; if (h >= 17) r.de17 += n; if (c === 's' && h < 7) r.sAntes7 += n;
    const x = r.usina[u] || (r.usina[u] = { n: 0, fora: 0 }); x.n += n; if (h < 7 || h >= 17) x.fora += n;
  }
  return r;
}

module.exports = { ESQUEMA, LIMITE_MIN, TIPO_SCADA, CAMPOS, mesDoNome, doSupervisorio, doLogger, junta, duracao, cobertura, monta, resumo };
