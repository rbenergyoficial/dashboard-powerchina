'use strict';
/*
 * lib-comunicacao.js — a conta do comunicacao.json (SIGO · Comunicação, lote infra-comunicacao, 20/12/2026). Sem rede e sem disco: o
 * gen-comunicacao.js lê e grava, o ensaio-comunicacao.js chama esta mesma conta com dados plantados. É o deriva.js da prévia 4 aprovada
 * pelo humano (19/12/2026), sem mudar a conta.
 *
 * Entrada: { meses: { 'AAAA-MM': { j, det } } (os dois últimos meses publicados: hist/alarmes_scada_* e hist/alarmes_det_scada_*),
 *            hist: { 'AAAA-MM': j } (todos os meses, só para a contagem mensal; opcional), inv (o cadastro: eletrocentros e rastreadores) }
 * Saída: o comunicacao.json, esquema 2 (dias, grupos, janelas, inv, oc, eq, min, fim, nos, abertos, mais, eqd, hora, mes).
 * Janela de 30 dias: o detalhe dos TCU só existe desde 01/11/2026, e sem ele não se sabe quem terminou cada dia sem comunicar.
 * comunicacao-periodos (20/12/2026): `faixa: {de, ate}` monta a mesma conta para um período qualquer (um mês, um ano, os últimos 90 dias),
 * com os meses que o cobrem (cada um com o detalhe dos TCU); `janelas` diz para quais janelas finais saem `hora` e `mais` (padrão: o período
 * inteiro); `ultimoMes` é o mês mais novo publicado (o TCU sem retorno só fica aberto até agora se o mês dele for esse). Sem `faixa`, nada muda.
 */
const ND0 = 30, JAN0 = [7, 15, 30], BRT = -3 * 3600e3, DIA = 86400e3;
const GRUPOS = ['tcu', 'ncu', 'anem', 'logger', 'emu', 'ws', 'ppc', 'gw', 'bd', 'se'];
const USINAS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'];
const TODAS = [...USINAS, 'SE', 'Complexo'];
const ms = (s) => Date.parse(s + '-03:00');

/* tipo de equipamento de cada evento: a CLASSE do gerador dos alarmes decide primeiro, o texto só separa dentro dela */
function grupo(c, m, n) {
  if (c === 'tcu_com') return 'tcu';
  if (c === 'tcu_alarme') return /PERDA DE COMUNICA/.test(m) ? 'tcu' : null;
  if (c === 'ncu') return /ANEM.METRO/.test(m) && /COMUNICA/.test(m) ? 'anem' : /GATEWAY.*COMUNICA/.test(m) ? 'ncu' : null;
  if (c === 'falha_ied') return /GOOSE|FALHA CANAL|REDE (CORE|PRP)|PMU FALHA INTERNA REDE|FALHA COMUNICA|GPS|SINCRONISMO/.test(m) ? 'se' : null;
  if (c === 'logger_ppc') return 'logger';
  if (c === 'se_auxiliar') return /MULTIMEDIDORES \(DRIVER\)/.test(m) ? 'gw' : null;
  if (c !== 'comunicacao') return null;
  if (/LOGGER/.test(m)) return 'logger';
  if (/FALHA COMUNICA.*\(DRIVER\)/.test(m) && n === 'ncu') return 'ncu';
  if (/EMU/.test(m)) return 'emu';
  if (/^WS /.test(m)) return 'ws';
  if (/BANCO DADOS/.test(m)) return 'bd';
  if (/PPC/.test(m)) return 'ppc';
  if (/GATEWAY|MEDIDOR|MULTIMEDIDOR/.test(m)) return 'gw';
  if (/DRIVER/.test(m)) return 'ncu';
  return 'gw';
}
/* a usina do evento vem do dicionário `eq` do mês (o rótulo `n` do 'M8' de mar–jun/2026 sai como 'tcu': defeito do gerador dos alarmes) */
const usinaDe = (eq, t) => { const u = (eq[t] && eq[t].u) || t.split('/')[0]; return USINAS.includes(u) ? u : (u === 'SE' ? 'SE' : 'Complexo'); };
/* o nó da malha: o eletrocentro quando a tag o traz; a SE para a rede de proteção; senão a usina ou o Complexo */
function noDe(tag, u, g) { const m = /^(M\d)\/TS(\d+)/.exec(tag); if (g === 'se') return 'SE'; if (m) return m[1] + '/TS' + m[2]; return USINAS.includes(u) ? u : u === 'SE' ? 'SE' : 'Complexo'; }

function monta({ meses, hist, inv, faixa, janelas, ultimoMes }) {
  const MM = faixa ? Object.keys(meses).sort() : Object.keys(meses).sort().slice(-2);
  if (!MM.length) throw new Error('nenhum mês de alarmes');
  for (const m of MM) { if (!meses[m].j || !meses[m].j.ev) throw new Error('mês ' + m + ' sem eventos'); if (!meses[m].det || !meses[m].det.tcu_com) throw new Error('mês ' + m + ' sem o detalhe dos TCU'); }
  const ult = meses[MM[MM.length - 1]].j, ATE = faixa ? faixa.ate : ult.janela.ate, ULT = ultimoMes || MM[MM.length - 1];
  const ND = faixa ? Math.round((Date.parse(faixa.ate + 'T12:00:00Z') - Date.parse(faixa.de + 'T12:00:00Z')) / DIA) + 1 : ND0, JAN = janelas || (faixa ? [ND] : JAN0);
  if (!(ND >= 1)) throw new Error('faixa inválida: ' + JSON.stringify(faixa));
  const fimMs = Date.parse(ATE + 'T24:00:00-03:00'), iniMs = fimMs - ND * DIA;
  const DIAS = Array.from({ length: ND }, (_, i) => new Date(iniMs + i * DIA + BRT).toISOString().slice(0, 10));
  const z = () => Array(ND).fill(0), sets = () => DIAS.map(() => new Set());
  const oc = {}, eqs = {}, minu = {}, fim = {}, hora = {}, nos = {};
  for (const u of TODAS) { oc[u] = {}; eqs[u] = {}; minu[u] = {}; fim[u] = {}; for (const g of GRUPOS) { oc[u][g] = z(); eqs[u][g] = sets(); minu[u][g] = z(); fim[u][g] = sets(); } }
  for (const w of JAN) { hora[w] = {}; for (const u of TODAS) { hora[w][u] = {}; for (const g of GRUPOS) hora[w][u][g] = Array(24).fill(0); } }
  const no = (k, g) => { const o = nos[k] || (nos[k] = { oc: {}, fim: {} }); if (!o.oc[g]) { o.oc[g] = z(); o.fim[g] = sets(); } return o; };
  const porEq = new Map();
  const conta = (g, t, m, k, n) => { const ch = g + '|' + t + '|' + m, v = porEq.get(ch) || porEq.set(ch, z()).get(ch); v[k] += n; };
  const horaDe = (u, g, k, h, n) => { for (const w of JAN) if (k >= ND - w) hora[w][u][g][h] += n; };
  /* quem está sem comunicar no instante em que cada dia termina (24:00): a ≤ fim do dia < b */
  function abertoEm(a, b, f) { for (let d = Math.max(0, Math.ceil((a - iniMs) / DIA) - 1); d < ND; d++) { const E = iniMs + (d + 1) * DIA; if (E >= b) break; if (a <= E) f(d); } }

  const abertos = [], vistos = new Set();
  let gerado = null;
  for (const mm of MM) {
    const j = meses[mm].j; gerado = j.gerado;
    for (const e of j.ev) {
      if (vistos.has(e.id)) continue; vistos.add(e.id);   // o mesmo evento nos dois meses (atravessa a virada) conta uma vez
      const m = String(j.msg[e.m] || ''), n = (j.eq[e.t] || {}).n, g = grupo(e.c, m, n);
      if (!g || g === 'tcu') continue;                     // o TCU sai do resumo diário e do detalhe, abaixo
      const u = usinaDe(j.eq, e.t), k0 = noDe(e.t, u, g), a = ms(e.i), b = e.f ? ms(e.f) : fimMs;
      if (!e.f) abertos.push({ g, u, t: e.t, m, i: e.i, conf: e.a_conferir ? 1 : 0 });
      if (b < iniMs || a >= fimMs) continue;
      const k = DIAS.indexOf(e.i.slice(0, 10));
      if (k >= 0) { oc[u][g][k]++; no(k0, g).oc[g][k]++; conta(g, e.t, m, k, 1); horaDe(u, g, k, +e.i.slice(11, 13), 1); }
      if (e.a_conferir) continue;                          // sem retorno há mais de 24 h: o fim não é conhecido, não soma tempo nem estado
      for (let x = Math.max(a, iniMs); x < Math.min(b, fimMs);) { const d = Math.floor((x - iniMs) / DIA), y = Math.min(b, iniMs + (d + 1) * DIA); minu[u][g][d] += (y - x) / 6e4; eqs[u][g][d].add(e.t); x = y; }
      abertoEm(a, e.f ? b : Infinity, (d) => { fim[u][g][d].add(e.t); no(k0, g).fim[g][d].add(e.t); });
    }
    for (const [d, tag, nE, mn] of j.tcu_com) {
      const k = DIAS.indexOf(d); if (k < 0) continue; const u = tag.split('/')[0]; if (!USINAS.includes(u)) continue;
      oc[u].tcu[k] += nE; minu[u].tcu[k] += mn; eqs[u].tcu[k].add(tag); no(noDe(tag, u, 'tcu'), 'tcu').oc.tcu[k] += nE; conta('tcu', tag, 'FALHA DE COMUNICAÇÃO', k, nE);
    }
  }
  /* TCU: de quando a quando, pelo detalhe (estado no fim de cada dia, hora em que cai, quem segue sem comunicar) */
  const tcuAbertos = [];
  MM.forEach((mm) => {
    const det = meses[mm].det, t0 = ms(det.janela.de + 'T00:00:00'), fimMes = Date.parse(det.janela.ate + 'T24:00:00-03:00'), ultimo = mm === ULT;
    for (const [tag, L] of Object.entries(det.tcu_com)) {
      const u = tag.split('/')[0]; if (!USINAS.includes(u)) continue; const k0 = noDe(tag, u, 'tcu');
      L.forEach((x, ix) => {
        const a = t0 + x[0] * 1e3, b = x[1] == null ? (ultimo ? Infinity : fimMes + 1) : a + x[1] * 1e3;
        abertoEm(a, b, (d) => { fim[u].tcu[d].add(tag); no(k0, 'tcu').fim.tcu[d].add(tag); });
        const k = Math.floor((a - iniMs) / DIA); if (x[0] >= 0 && k >= 0 && k < ND) horaDe(u, 'tcu', k, new Date(a + BRT).getUTCHours(), 1);
        if (ultimo && x[1] == null && ix === L.length - 1) tcuAbertos.push({ g: 'tcu', u, t: tag, m: 'FALHA DE COMUNICAÇÃO', i: new Date(a + BRT).toISOString().slice(0, 19), conf: 0 });
      });
    }
  });

  /* o histórico inteiro, por mês, usina e tipo (só a contagem) */
  let mes = null;
  if (hist && Object.keys(hist).length) {
    const HM = Object.keys(hist).sort(), v2 = new Set();
    mes = { meses: HM, oc: Object.fromEntries(TODAS.map((u) => [u, Object.fromEntries(GRUPOS.map((g) => [g, HM.map(() => 0)]))])) };
    HM.forEach((mm, i) => {
      const j = hist[mm];
      for (const e of j.ev) { if (v2.has(e.id)) continue; v2.add(e.id); const g = grupo(e.c, String(j.msg[e.m] || ''), (j.eq[e.t] || {}).n); if (g && g !== 'tcu' && e.i.slice(0, 7) === mm) mes.oc[usinaDe(j.eq, e.t)][g][i]++; }
      for (const x of j.tcu_com) { const u = String(x[1]).split('/')[0]; mes.oc[USINAS.includes(u) ? u : 'Complexo'].tcu[i] += x[2]; }
    });
  }

  const tam = (o) => Object.fromEntries(Object.entries(o).map(([u, x]) => [u, Object.fromEntries(Object.entries(x).map(([g, v]) => [g, v.map((s) => s.size)]))]));
  /* os 60 que mais falham no todo e os 8 de cada usina e tipo; a série por dia fica uma vez só, em eqd */
  const mais = {}, eqd = {};
  for (const w of JAN) {
    const T0 = [...porEq.entries()].map(([k, v]) => { const x = v.slice(ND - w), p = k.split('|'); return { g: p[0], t: p[1], m: p[2], n: x.reduce((a, b) => a + b, 0), d: x.filter((y) => y > 0).length }; }).filter((x) => x.n).sort((a, b) => b.n - a.n || b.d - a.d);
    const cota = {}, fica = T0.filter((x, i) => { const c = x.t.split('/')[0] + '|' + x.g; cota[c] = (cota[c] || 0) + 1; return i < 60 || cota[c] <= 8; });
    mais[w] = fica; for (const x of fica) eqd[x.g + '|' + x.t + '|' + x.m] = porEq.get(x.g + '|' + x.t + '|' + x.m);
  }
  /* comunicacao-periodos: os dias do período sem arquivo do supervisório (a página avisa; zero ali não é "sem falha") */
  const comArq = new Set(); MM.forEach((mm) => (meses[mm].j.dias || []).forEach((d) => comArq.add(d)));
  const extra = faixa ? { faltam: DIAS.filter((d) => !comArq.has(d)) } : {};
  return {
    esquema: 2, fonte: 'alarmes do supervisório', gerado, ate: ATE, dias: DIAS, grupos: GRUPOS, janelas: JAN, inv,
    oc, eq: tam(eqs), min: Object.fromEntries(Object.entries(minu).map(([u, o]) => [u, Object.fromEntries(Object.entries(o).map(([g, v]) => [g, v.map((x) => Math.round(x))]))])), fim: tam(fim),
    nos: Object.fromEntries(Object.entries(nos).map(([k, o]) => [k, { oc: o.oc, fim: Object.fromEntries(Object.entries(o.fim).map(([g, v]) => [g, v.map((s) => s.size)])) }])),
    abertos: [...tcuAbertos, ...abertos].sort((a, b) => (a.i < b.i ? 1 : -1)), mais, eqd, hora, mes, ...extra,
  };
}

/* nome do blob → mês e tipo ('hist/alarmes_scada_2026_12.json' → { mes: '2026-12', det: false }) */
function mesDoNome(n) {
  const m = /(?:^|\/)alarmes_(det_)?scada_(\d{4})_(\d{2})\.json$/.exec(n);
  return m ? { mes: m[2] + '-' + m[3], det: !!m[1] } : null;
}

module.exports = { monta, grupo, mesDoNome, GRUPOS, USINAS, ND: ND0, JAN: JAN0 };
