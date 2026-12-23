'use strict';
/*
 * lib-fprod.js — a REGRA da pagina "Funcao de produtividade" do portal (lote fprod-auto, 20/11/2026). Sem rede e sem relogio:
 * recebe o que o gen-fprod.js leu e devolve o que ele grava. A conta e a do fp_mensal.py (a auditoria de 20/11/2026, feita a mao
 * ate aqui), numero a numero:
 *
 *   - irradiancia, geracao estimada e a marca de restricao: o arquivo aberto do ONS RESTRICAO_COFF_FOTOVOLTAICA_DETAIL do mes,
 *     so o Conj. Mauriti (CEFMT1..9), rotulo no INICIO da semi-hora;
 *   - medicao de faturamento por usina: o comparativo de 30 min (`cmp_30min.json`, colunas w1..w9, MWh por intervalo, rotulo no
 *     INICIO do intervalo) x 2 = MW medio;
 *   - a funcao: a tabela do ONS em vigor no mes, de cada usina, lida da lista versionada `fprod-funcoes.json`.
 *
 * Semi-hora que entra: irradiancia >= 100 W/m2, medida valida, com funcao e com medicao. LIVRE = sem restricao, medicao > 0,5 MW e
 * funcao > 0,5 MW: medido / funcao (a mediana e o numero da pagina). Com restricao: a funcao soma na referencia das restritas, e o
 * efeito e essa soma x (mediana - 1). So entram dias COMPLETOS nas duas fontes (48 semi-horas nas 9 usinas).
 *
 * 🔴 USINA SEM A TABELA DO MES: a tabela vem do ONS (portal SINtegre, com login) e nao se inventa nem se estica de outro mes. O valor da
 *    funcao em cada semi-hora, porem, o ONS publica no arquivo aberto: e a geracao estimada. Medido em 07/12/2026, nas 9 usinas, de
 *    01/10 a 06/12: estimada / funcao entre 0,999 e 1,001 em 100 % das semi-horas validas onde ha tabela. Entao a usina sem tabela entra com a
 *    estimada no lugar da funcao, e so ficam sem dado a curva, o maximo e o valor a 1.000 W/m2, que exigem a tabela. O bloco diz
 *    quais sao (`sem_tabela`), `pendente_tabela` continua a cobrar o arquivo, e `premissa` confere a igualdade a cada rodada nas usinas
 *    com tabela: se ela deixar de valer, o mes com usina sem tabela nao e gravado de novo.
 *
 * 🔴 O ARREDONDAMENTO E O DO PYTHON (metade exata vai para o PAR). `toFixed` leva a metade exata para cima: 523,25 W/m2 viraria
 *    523,3 aqui e 523,2 na auditoria, e a funcao lida mudaria. A irradiancia do ONS tem valor terminado em ,25 e ,75 (446 de 7.776
 *    linhas em nov/26). `arred` reproduz o `round` do Python; `soma` reproduz o `sum` (compensado, desde o Python 3.12).
 */
const crypto = require('crypto');
const { refDaLinha } = require('./lib-ons-ref');   // a referencia por usina, com o nome antigo ou o de 23/12/2026

const UU = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'];
const CAP = { M1: 49.11, M2: 24.555, M3: 49.11, M4: 49.11, M5: 49.11, M6: 49.11, M7: 14.733, M8: 49.11, M9: 9.822 };   // a da auditoria (fp_mensal.py)
const CEG = { M1: '038364-3', M2: '038365-1', M3: '038366-0', M4: '038367-8', M5: '038368-6', M6: '038369-4', M7: '038370-8', M8: '038371-6', M9: '038372-4' };
const VIZ = ['M1', 'M2', 'M4', 'M5', 'M6', 'M8'];   // sem falha de medicao conhecida no historico da funcao
const MES_NOME = { Jan: 1, Fev: 2, Mar: 3, Abr: 4, Mai: 5, Jun: 6, Jul: 7, Ago: 8, Set: 9, Out: 10, Nov: 11, Dez: 12 };
const FAIXAS = [[100, 300], [300, 500], [500, 700], [700, 900], [900, 1300]];
const IRR = Array.from({ length: 121 }, (_, i) => i * 10);
const CONJUNTO = 'Conj. Mauriti';
const HORAS = Array.from({ length: 48 }, (_, i) => String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00'));
const CAMPOS = ['cap_mw', 'razao_mediana', 'acima_pct', 'por_mw_1000', 'funcao_max_pct_cap', 'efeito_mwh', 'livres', 'faixas', 'dispersao'];   // o que a pagina le

/* ── numeros como o Python os faz ── */
function arred(x, n) {
  if (x === null || x === undefined) return null;
  if (!Number.isFinite(x)) throw new Error('arred: valor nao finito ' + x);
  const cima = x.toFixed(n);                       // a metade exata sobe (em modulo)
  const exato = Math.abs(x).toFixed(100);          // a expansao decimal exata do double (ate 100 casas)
  const p = exato.indexOf('.') + 1 + n;
  if (n > 0 && /^50*$/.test(exato.slice(p))) {     // metade EXATA: vai para o digito par
    const baixo = exato.slice(0, p);
    if ((+baixo[baixo.length - 1]) % 2 === 0) return (x < 0 ? -1 : 1) * Number(baixo);
  }
  return Number(cima);
}
function soma(a) {   // o sum() do CPython >= 3.12 para float: Neumaier
  let s = 0, c = 0;
  for (const x of a) { const t = s + x; c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s; s = t; }
  return c && Number.isFinite(c) ? s + c : s;
}
function mediana(a) {
  if (!a.length) return null;
  const v = a.slice().sort((x, y) => x - y), n = v.length;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const mesSeguinte = (m) => { const a = +m.slice(0, 4), k = +m.slice(5, 7); return (k === 12 ? a + 1 : a) + '-' + String(k === 12 ? 1 : k + 1).padStart(2, '0'); };
const mesAnterior = (m) => { const a = +m.slice(0, 4), k = +m.slice(5, 7); return (k === 1 ? a - 1 : a) + '-' + String(k === 1 ? 12 : k - 1).padStart(2, '0'); };
const fimDoMes = (m) => m + '-' + String(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate()).padStart(2, '0');
function diasDoMes(m) { const n = +fimDoMes(m).slice(8), o = []; for (let d = 1; d <= n; d++) o.push(m + '-' + String(d).padStart(2, '0')); return o; }
/* o mes corrente em Brasilia (UTC-3, sem horario de verao) */
const mesBRT = (agoraMs) => new Date(agoraMs - 3 * 3600 * 1000).toISOString().slice(0, 7);

/* ── a tabela da funcao (o CSV do ONS: linha 1 = mes de cada coluna, linha 2 = semi-hora, depois irradiancia;valores) ── */
function leFuncao(texto) {
  const linhas = String(texto).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.split(';'));
  const meses = linhas[0], horas = linhas[1], F = {};
  if (!meses || !horas || String(horas[0]).trim() !== 'Irrad') throw new Error('tabela da funcao fora da forma: a 2a linha nao comeca por "Irrad"');
  for (const ln of linhas.slice(2)) {
    if (!ln.length || !String(ln[0]).trim()) continue;
    const irr = Number(String(ln[0]).trim()), i = irr / 10;
    if (!Number.isInteger(i) || i < 0 || i > 120) throw new Error('tabela da funcao com irradiancia fora da grade de 10 em 10 ate 1.200: ' + ln[0]);
    for (let j = 1; j < ln.length; j++) {
      const s = String(ln[j]).trim();
      if (!s) continue;
      const nm = MES_NOME[String(meses[j]).trim()], h = String(horas[j]).trim(), v = Number(s);
      if (!nm) throw new Error('tabela da funcao com mes desconhecido na coluna ' + j + ': ' + meses[j]);
      if (!/^\d\d:[03]0$/.test(h)) throw new Error('tabela da funcao com semi-hora ilegivel na coluna ' + j + ': ' + horas[j]);
      if (!Number.isFinite(v)) throw new Error('tabela da funcao com valor ilegivel (' + h + ', ' + irr + '): ' + s);
      ((F[nm] = F[nm] || {})[h] = F[nm][h] || new Array(121).fill(null))[i] = v;
    }
  }
  return F;   // { numero do mes: { 'HH:MM': [121 valores em MW, nulo onde o ONS nao publicou] } }
}
/* a funcao lida na irradiancia: interpolacao linear na grade de 10 W/m2 (irradiancia presa a 0..1.200) */
function fOns(Fm, hora, irr) {
  if (irr === null || irr === undefined) return null;
  const x = Math.min(Math.max(irr, 0), 1200);
  const div = (x - (x % 10)) / 10; let fl = Math.floor(div); if (div - fl > 0.5) fl += 1;   // o `//` do Python
  const i = Math.min(fl, 119), linha = Fm[hora];
  if (!linha) return null;
  const a = linha[i], b = linha[i + 1];
  return a === null || b === null ? null : a + (b - a) * (x - IRR[i]) / 10;
}
/* so as semi-horas com sol (funcao nao nula), como a pagina desenha */
function tabela(Fm) {
  const o = {};
  for (const h of Object.keys(Fm).sort()) if (Fm[h].some((v) => v)) o[h] = Fm[h].slice();
  return o;
}

/* ── a lista versionada das tabelas: qual arquivo vale para qual usina e mes ──
   lista = { tabelas: [{ usina, ceg, publicada, vigente_de, arquivo, blob, sha256, meses: ['AAAA-MM', …] }] }; textos = { blob: Buffer }.
   Confere o hash de cada arquivo, que os meses declarados sao os que o arquivo traz, e que ninguem declara o mesmo (usina, mes) duas vezes. */
function montaTabelas(lista, textos) {
  if (!lista || !Array.isArray(lista.tabelas) || !lista.tabelas.length) throw new Error('fprod-funcoes.json sem a lista `tabelas`');
  const T = {}, dono = {};
  for (const t of lista.tabelas) {
    const onde = 'fprod-funcoes.json · ' + (t && t.arquivo);
    for (const k of ['usina', 'ceg', 'publicada', 'vigente_de', 'arquivo', 'blob', 'sha256', 'meses']) if (!t || t[k] === undefined) throw new Error(onde + ': falta o campo ' + k);
    if (UU.indexOf(t.usina) < 0 || CEG[t.usina] !== t.ceg) throw new Error(onde + ': usina ' + t.usina + ' com CEG ' + t.ceg + ' (esperado ' + CEG[t.usina] + ')');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.publicada) || !/^\d{4}-\d{2}-01$/.test(t.vigente_de) || t.publicada > t.vigente_de) throw new Error(onde + ': publicada ' + t.publicada + ' e vigente desde ' + t.vigente_de);
    if (!Array.isArray(t.meses) || !t.meses.length || t.meses.some((m) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) || t.meses.join() !== t.meses.slice().sort().join()) throw new Error(onde + ': `meses` vazio, ilegivel ou fora de ordem');
    const de = t.vigente_de.slice(0, 7); let lim = de; for (let i = 0; i < 12; i++) lim = mesSeguinte(lim);
    if (t.meses.some((m) => m < de || m >= lim)) throw new Error(onde + ': mes declarado fora dos 12 meses a partir da vigencia (' + de + ')');
    const b = textos[t.blob];
    if (!Buffer.isBuffer(b)) throw new Error(onde + ': o arquivo ' + t.blob + ' nao foi lido');
    if (sha256(b) !== t.sha256) throw new Error(onde + ': o arquivo ' + t.blob + ' nao e o da lista (sha256 ' + sha256(b).slice(0, 12) + ' x ' + String(t.sha256).slice(0, 12) + ')');
    const F = leFuncao(b.toString('utf8'));
    const noArq = Object.keys(F).map(Number).sort((x, y) => x - y).join(), decl = t.meses.map((m) => +m.slice(5)).sort((x, y) => x - y).join();
    if (noArq !== decl) throw new Error(onde + ': o arquivo traz os meses ' + noArq + ' e a lista declara ' + decl);
    for (const m of t.meses) {
      const k = t.usina + ' ' + m;
      if (dono[k]) throw new Error('fprod-funcoes.json: ' + k + ' declarado em dois arquivos (' + dono[k] + ' e ' + t.arquivo + ')');
      dono[k] = t.arquivo;
      ((T[t.usina] = T[t.usina] || {})[m] = { F: F[+m.slice(5)], publicada: t.publicada, arquivo: t.arquivo });
    }
  }
  return T;   // { usina: { 'AAAA-MM': { F, publicada, arquivo } } }
}
/* quem publicou a tabela em vigor em cada mes, na forma que a nota de metodo da pagina le: `_demais` = a lista da maioria */
function publicacoes(lista) {
  const por = {};
  for (const u of UU) {
    por[u] = lista.tabelas.filter((t) => t.usina === u).sort((a, b) => (a.publicada < b.publicada ? -1 : a.publicada > b.publicada ? 1 : 0))
      .map((t) => ({ publicada: t.publicada, de: t.meses[0] + '-01', ate: fimDoMes(t.meses[t.meses.length - 1]) }));
  }
  const conta = {}; UU.forEach((u) => { const k = JSON.stringify(por[u]); conta[k] = (conta[k] || 0) + 1; });
  const maioria = Object.keys(conta).sort((a, b) => conta[b] - conta[a])[0], o = { _demais: JSON.parse(maioria) };
  UU.forEach((u) => { if (JSON.stringify(por[u]) !== maioria) o[u] = por[u]; });
  return o;
}

/* ── as duas series ── */
/* 🔴 o parquet do ONS marca o instante como UTC e o valor e a hora LOCAL: formatar em UTC (a armadilha do gen-irradiancia-ons.js) */
function instante(v) {
  if (typeof v === 'string') return v.replace('T', ' ').replace(/\.\d+Z?$/, '').slice(0, 16);
  const d = new Date(v);
  if (isNaN(d)) throw new Error('din_instante ilegivel: ' + v);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}
function marca(v, campo) {   // 0/1 do ONS: numero no parquet, texto no CSV; qualquer outra coisa estoura (nunca vira "sem restricao")
  if (v === 0 || v === '0' || v === false || v === 'False') return '0';
  if (v === 1 || v === '1' || v === true || v === 'True') return '1';
  throw new Error(campo + ' com valor desconhecido: ' + JSON.stringify(v));
}
const numOuNulo = (v, campo) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(campo + ' ilegivel: ' + JSON.stringify(v));
  return n;
};
/* linhas do arquivo do ONS (objetos com os nomes de coluna do dicionario de dados) -> Map 'M<n>|AAAA-MM-DD HH:MM' -> { irr, inv, ge, restrita } */
function leOns(linhas) {
  const O = new Map();
  for (const l of linhas) {
    if (l.nom_conjuntousina !== CONJUNTO) continue;
    const m = /^CEFMT([1-9])$/.exec(String(l.id_ons));
    if (!m) continue;
    const irr = numOuNulo(l.val_irradianciaverificado, 'val_irradianciaverificado');
    O.set('M' + m[1] + '|' + instante(l.din_instante), {
      irr: irr === null ? null : arred(irr, 1), inv: marca(l.flg_dadoirradianciainvalido, 'flg_dadoirradianciainvalido'),
      ge: numOuNulo(refDaLinha(l), 'geracao de referencia'), restrita: marca(l.flg_geracaorestrita, 'flg_geracaorestrita'),
    });
  }
  return O;
}
/* o comparativo de 30 min -> Map 'M<n>|AAAA-MM-DD HH:MM' -> MW medio da medicao de faturamento */
function leMedicao(j) {
  if (!j || j.resolucao_min !== 30 || j.unidade !== 'MWh por intervalo' || String(j.rotulo_de_tempo).indexOf('INICIO do intervalo') < 0 || !Array.isArray(j.serie)) {
    throw new Error('o comparativo de 30 min mudou de forma (resolucao, unidade ou rotulo de tempo)');
  }
  const W = new Map();
  for (const x of j.serie) {
    if (!/-03:00$/.test(String(x.t))) throw new Error('o comparativo de 30 min com instante fora de Brasilia: ' + x.t);
    const ts = x.t.slice(0, 10) + ' ' + x.t.slice(11, 16);
    for (let n = 1; n <= 9; n++) {
      const v = x['w' + n];
      if (v === null || v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('o comparativo de 30 min com medicao ilegivel em ' + x.t + ' (w' + n + ')');
      W.set('M' + n + '|' + ts, v * 2);
    }
  }
  return { W, gerado: j.gerado };
}
/* os dias do mes que o ONS e a medicao cobrem INTEIROS: 48 semi-horas nas 9 usinas, nas duas fontes */
function diasCompletos(O, W, mes) {
  return diasDoMes(mes).filter((d) => UU.every((u) => HORAS.every((h) => O.has(u + '|' + d + ' ' + h) && W.has(u + '|' + d + ' ' + h))));
}

/* ── a conta de um mes, so nos dias dados ── T = montaTabelas(); devolve { usina: {...} } na forma que a pagina le */
function calcula(mes, T, O, W, dias) {
  const D = new Set(dias), R = {};
  const porU = {}; UU.forEach((u) => { porU[u] = []; });
  for (const [k, x] of O) { const u = k.slice(0, 2), ts = k.slice(3); if (D.has(ts.slice(0, 10))) porU[u].push([ts, x]); }
  for (const u of UU) {
    const tb = T[u] && T[u][mes], Fm = tb ? tb.F : null, cap = CAP[u];   // sem a tabela do mes: a estimada do ONS, nunca a tabela de outro mes
    const val = [], rz = [], dif = [], lv = [], fx = FAIXAS.map(() => [0, 0, 0]);
    let restr = 0, nSol = 0;
    porU[u].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [ts, x] of porU[u]) {
      if (x.irr === null || x.irr < 100 || x.inv !== '0') continue;
      const fv = Fm ? fOns(Fm, ts.slice(11, 16), x.irr) : x.ge, w = W.get(u + '|' + ts);
      if (fv === null || w === undefined) continue;
      nSol++;
      if (Fm && x.ge !== null && fv > 1) val.push(x.ge / fv);
      if (x.restrita === '0' && w > 0.5 && fv > 0.5) {
        rz.push(w / fv); dif.push((w - fv) / 2);
        lv.push([x.irr, arred(w, 3), arred(fv, 3), ts]);
        FAIXAS.forEach((f, i) => { if (f[0] <= x.irr && x.irr < f[1]) { fx[i][0] += w; fx[i][1] += fv; fx[i][2] += 1; } });
      } else if (x.restrita === '1') restr += fv / 2;
    }
    const k = mediana(rz), tab = Fm ? [].concat(...Object.keys(Fm).map((h) => Fm[h].filter((v) => v !== null))) : [];
    const c12 = Fm && Fm['12:00'] ? Fm['12:00'][100] : null;
    R[u] = {
      cap_mw: cap, ceg: CEG[u], semi_horas_sol: nSol, ref_sobre_funcao: val.length ? arred(mediana(val), 4) : null,
      livres: rz.length, razao_mediana: k === null ? null : arred(k, 4),
      acima_pct: rz.length ? arred(100 * rz.filter((r) => r > 1).length / rz.length, 1) : null,
      medido_menos_funcao_mwh: rz.length ? arred(soma(dif), 2) : null,
      ref_restritas_mwh: arred(restr, 2), efeito_mwh: k === null ? null : arred(restr * (k - 1), 2),
      funcao_max_pct_cap: tab.length ? arred(100 * Math.max(...tab) / cap, 2) : null, por_mw_1000: c12 === null || c12 === undefined ? null : arred(c12 / cap, 4),
      faixas: FAIXAS.map((f, i) => ({ de: f[0], ate: Math.min(f[1], 1200), n: fx[i][2], medido_por_mw: fx[i][2] ? arred(fx[i][0] / fx[i][2] / cap, 4) : null,
        funcao_por_mw: fx[i][2] ? arred(fx[i][1] / fx[i][2] / cap, 4) : null, razao: fx[i][1] ? arred(fx[i][0] / fx[i][1], 4) : null })),
      dispersao: lv,
    };
  }
  return R;
}

/* a estimada do ONS e a funcao em vigor? Julgado no mes mais recente que tem usina com tabela: a mediana estimada / funcao de cada uma
   delas a no maximo 0,1 % de 1. Sem nenhuma usina para julgar, nao vale. */
const TOL_PREMISSA = 0.001;
function premissa(meses) {
  for (const m of Object.keys(meses).sort().reverse()) {
    const r = UU.map((u) => meses[m].usinas[u].ref_sobre_funcao).filter((v) => v !== null && v !== undefined);
    if (r.length) return { mes: m, usinas: r.length, vale: r.every((v) => Math.abs(v - 1) <= TOL_PREMISSA + 1e-9) };
  }
  return { mes: null, usinas: 0, vale: false };
}

/* ── o que cada rodada refaz ── todo mes, do primeiro com tabela ate o corrente; refaz o corrente e o anterior (o ONS e a medicao
   corrigem D-1/D-2), qualquer mes que o blob anterior ainda nao tem e o que foi gravado sem uma tabela que agora chegou; o resto fica
   como esta gravado (a medicao so guarda 180 dias). */
function planeja(T, anterior, agoraMs) {
  const corrente = mesBRT(agoraMs), todos = new Set();
  UU.forEach((u) => Object.keys(T[u] || {}).forEach((m) => todos.add(m)));
  const primeiro = [...todos].sort()[0];
  if (!primeiro) throw new Error('fprod-funcoes.json nao declara mes nenhum');
  /* o mes sem a tabela de alguma usina e pendencia dita pelo nome (mes sem tabela nenhuma inclusive) */
  const pendente = [], cobertos = [], falta = {};
  for (let m = primeiro; m <= corrente; m = mesSeguinte(m)) {
    falta[m] = UU.filter((u) => !(T[u] && T[u][m]));
    if (falta[m].length) pendente.push({ mes: m, usinas: falta[m] });
    cobertos.push(m);
  }
  const ja = (anterior && anterior.meses) || {}, chegou = (m) => (ja[m].sem_tabela || []).some((u) => falta[m].indexOf(u) < 0);
  const refaz = cobertos.filter((m) => m === corrente || m === mesAnterior(corrente) || !ja[m] || chegou(m));
  return { corrente, cobertos, refaz, pendente, falta };
}

/* ── das leituras cruas ate o que se grava ──
   E = { lista, textos, ons: { 'AAAA-MM': linhas | null (o ONS ainda nao publicou o mes) }, cmp, anterior (o fprod.json no ar, ou null), agoraMs } */
function compoe(E) {
  const T = montaTabelas(E.lista, E.textos);
  const P = planeja(T, E.anterior, E.agoraMs);
  const { W, gerado } = leMedicao(E.cmp);
  if (E.anterior && (E.anterior.versao !== 2 || !E.anterior.meses)) throw new Error('o fprod.json no ar nao e da versao 2: esta rodada nao regrava por cima do que nao conhece');
  const ja = (E.anterior && E.anterior.meses) || {};
  const meses = {}, relato = [], retidos = [];
  for (const m of Object.keys(ja).sort()) if (P.cobertos.indexOf(m) < 0) throw new Error('o fprod.json no ar tem o mes ' + m + ', que a lista de tabelas nao cobre mais: rever fprod-funcoes.json');
  for (const m of P.cobertos) {
    if (P.refaz.indexOf(m) < 0) { meses[m] = ja[m]; relato.push(m + ': mantido como esta gravado (' + ja[m].de + ' a ' + ja[m].ate + ')'); continue; }
    if (!(m in E.ons)) throw new Error('o arquivo do ONS de ' + m + ' nao foi pedido');
    const O = E.ons[m] === null ? new Map() : leOns(E.ons[m]);
    const dias = diasCompletos(O, W, m);
    if (!dias.length) {
      if (ja[m]) { meses[m] = ja[m]; retidos.push({ mes: m, dias_gravados: ja[m].dias, dias_agora: 0 }); relato.push(m + ': RETIDO, as fontes nao trazem mais nenhum dia completo (gravado: ' + ja[m].dias + ' dias)'); }
      else relato.push(m + ': sem dia completo nas duas fontes' + (E.ons[m] === null ? ' (o ONS ainda nao publicou o mes)' : '') + ', fora');
      continue;
    }
    if (ja[m] && dias.length < ja[m].dias) {   // as fontes encolheram: fica o gravado, e a rodada diz
      meses[m] = ja[m]; retidos.push({ mes: m, dias_gravados: ja[m].dias, dias_agora: dias.length });
      relato.push(m + ': RETIDO, as fontes trazem ' + dias.length + ' dias completos e o gravado tem ' + ja[m].dias); continue;
    }
    const fim = fimDoMes(m), todos = diasDoMes(m), i0 = todos.indexOf(dias[0]), i1 = todos.indexOf(dias[dias.length - 1]);
    const fora = todos.slice(i0, i1 + 1).filter((d) => dias.indexOf(d) < 0);   // dia incompleto no meio: fica fora da conta e e dito
    const us = calcula(m, T, O, W, dias), funcoes = {}, sem = P.falta[m];
    UU.forEach((u) => { if (sem.indexOf(u) < 0) funcoes[u] = tabela(T[u][m].F); });
    if (sem.length) {
      const pr = premissa(Object.assign({}, meses, { [m]: { usinas: us } }));
      if (!pr.vale) {
        if (ja[m]) { meses[m] = ja[m]; retidos.push({ mes: m, dias_gravados: ja[m].dias, dias_agora: dias.length }); }
        relato.push(m + ': ' + (ja[m] ? 'RETIDO' : 'FORA') + ', sem a tabela de ' + sem.join(', ') + ' e a estimada do ONS nao e a funcao em vigor nas usinas com tabela' + (pr.mes ? ' (' + pr.mes + ')' : ' (nenhuma para julgar)'));
        continue;
      }
    }
    meses[m] = { de: dias[0], ate: dias[dias.length - 1], dias: dias.length, parcial: dias[dias.length - 1] !== fim || dias[0] !== m + '-01', dias_fora: fora, sem_tabela: sem.slice(), funcoes, usinas: us };
    relato.push(m + ': ' + dias[0] + ' a ' + dias[dias.length - 1] + ' (' + dias.length + ' dias' + (meses[m].parcial ? ', parcial' : '') + (fora.length ? ', fora ' + fora.join(' ') : '') + ')' + (sem.length ? ' · ' + sem.join(', ') + ' pela estimada do ONS, sem a tabela do mes' : ''));
  }
  if (!Object.keys(meses).length) throw new Error('nenhum mes com analise: nada a gravar');
  const saida = {
    versao: 2, gerado_em: new Date(E.agoraMs).toISOString().replace(/\.\d+Z$/, 'Z'), medicao_gerada_em: gerado,
    vizinhas: VIZ.slice(), funcao_irr: IRR.slice(), publicacoes: publicacoes(E.lista),
    tabelas: E.lista.tabelas.map((t) => ({ usina: t.usina, publicada: t.publicada, vigente_de: t.vigente_de, meses: t.meses, sha256: t.sha256 })),
    pendente_tabela: P.pendente, retidos, meses,
  };
  confere(saida);
  return { saida, relato, plano: P };
}

/* ── a guarda de fechamento: a forma que o modulo da pagina le (a mesma do `confere` do construtor do portal), menos a faixa de
   0,5 a 2,0 do medido / funcao como RECUSA: nos primeiros dias do mes uma usina pode nao ter semi-hora livre, e ai o numero e nulo
   ("nao apurado") e a pagina escreve "sem dado". Numero presente fora da faixa recusa. ── */
function confere(j) {
  const erro = (m) => { throw new Error('RECUSADO: ' + m); };
  if (!j || j.versao !== 2) erro('versao ' + (j && j.versao));
  for (const k of ['meses', 'vizinhas', 'funcao_irr', 'publicacoes']) if (!(k in j)) erro('sem o campo ' + k);
  const ms = Object.keys(j.meses).sort();
  if (!ms.length) erro('sem nenhum mes');
  if (!j.publicacoes._demais || !j.publicacoes._demais.length) erro('publicacoes sem a lista das demais usinas');
  for (const m of ms) {
    const B = j.meses[m];
    if (!/^\d{4}-\d{2}$/.test(m) || String(B.de).slice(0, 7) !== m || String(B.ate).slice(0, 7) !== m || B.de > B.ate) erro('o mes ' + m + ' tem intervalo ' + B.de + ' a ' + B.ate);
    if (typeof B.parcial !== 'boolean') erro('o mes ' + m + ' nao diz se e parcial');
    if (!(B.dias >= 1)) erro('o mes ' + m + ' sem dias');
    for (const u of UU) {
      const x = B.usinas && B.usinas[u], f = B.funcoes && B.funcoes[u];
      if (!x || CAMPOS.some((c) => !(c in x))) erro(u + ' em ' + m + ' nao tem os campos da pagina');
      if (x.razao_mediana !== null && !(x.razao_mediana >= 0.5 && x.razao_mediana <= 2.0)) erro(u + ' em ' + m + ' com medido / funcao ' + x.razao_mediana + ' (fora de 0,5 a 2,0)');
      if ((x.razao_mediana === null) !== (x.livres === 0)) erro(u + ' em ' + m + ': medido / funcao e semi-horas livres nao fecham');
      if (x.dispersao.length !== x.livres || x.dispersao.some((p) => p.length !== 4 || String(p[3]).slice(0, 7) !== m)) erro('a dispersao de ' + u + ' em ' + m + ' nao fecha com as semi-horas livres ou nao tem dia e hora do mes');
      if ((B.sem_tabela || []).indexOf(u) >= 0) {
        if (f || x.funcao_max_pct_cap !== null || x.por_mw_1000 !== null) erro(u + ' em ' + m + ' diz que nao tem a tabela e traz numero dela');
      } else if (!f || !f['12:00'] || f['12:00'].length !== j.funcao_irr.length) erro('sem a tabela da funcao de ' + u + ' em ' + m);
    }
  }
  return true;
}

module.exports = { UU, CAP, CEG, VIZ, IRR, HORAS, FAIXAS, CAMPOS, CONJUNTO, arred, soma, mediana, sha256, mesSeguinte, mesAnterior, fimDoMes, diasDoMes, mesBRT,
  leFuncao, fOns, tabela, montaTabelas, publicacoes, instante, leOns, leMedicao, diasCompletos, calcula, premissa, planeja, compoe, confere };
