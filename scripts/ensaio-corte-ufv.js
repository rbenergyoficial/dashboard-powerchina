/*
 * ensaio-corte-ufv.js — o corte diario aberto por USINA fecha com o corte diario por CONTRATO.
 *
 * POR QUE EXISTE. Em 23/09/2026 o painel "A estrategia PPA x Mercado Livre" ganhou o recorte por
 * usina, a pedido. Ate entao o blob so publicava os dois agregados (`corte_diario`).
 *
 * 🔴 E A ABERTURA NAO FECHA SOZINHA — isso foi MEDIDO, nao suposto: com o corte cru por usina, 50 dos
 * 75 dias da janela divergiam do contrato, sempre com a soma das usinas ACIMA. A causa esta no dado
 * do operador: a referencia por usina nao presta (este pipeline declara "o conjunto e integro; a
 * abertura por usina NAO"), e o M3 vem com a referencia ABAIXO da verificada em 43 dos 75 dias. No
 * grupo essa sobra compensa o deficit dos vizinhos; aberta por usina, nao compensa. Por isso o corte
 * por usina e RECONCILIADO ao total do grupo, pelo mesmo metodo que o mensal ja usa.
 *
 * DUAS ROTAS INDEPENDENTES. O gerador ja ABORTA sem gravar se a soma reconciliada nao reproduzir o
 * grupo — sobre os acumuladores CRUS, em memoria. Este ensaio confere o PRODUTO PUBLICADO, sobre os
 * valores ja arredondados que o painel de fato le. Uma rota pega erro de agregacao; a outra pega erro
 * de emissao (campo faltando, janela diferente, arredondamento que empilha).
 *
 * ⚠️ RODA DEPOIS DE GERAR, como os outros ensaios de PRODUTO. O custo fica declarado — se ele
 * reprovar, o dado ruim ja esta no ar; e dado ruim com o job vermelho e melhor que dado ruim em
 * silencio.
 *
 * Sem segredo nenhum: le blob publico. `BASE_DADOS` apontando para um DIRETORIO le do disco, que e o
 * que permite exercita-lo contra uma rodada local ANTES de publicar.
 */
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const LD = require('./lib-le-dados');   // Fase 2: leitura de `dados` com credencial
const BASE = process.env.BASE_DADOS || 'https://rbenergydata.blob.core.windows.net/dados/';
const PPA = ['M2', 'M3', 'M4', 'M5', 'M6', 'M8'];
const ML = ['M1', 'M7', 'M9'];
const r2 = v => Math.round(v * 100) / 100;
// A data da correcao da tag do M7 sai do PROPRIO gerador — escrita de novo aqui, as duas copias
// divergiriam na primeira edicao, e o ensaio passaria a julgar outra regra.
const TAG_M7_OK = (function () {
  const src = fs.readFileSync(path.join(__dirname, 'gen-executivo.js'), 'utf8');
  const m = src.match(/const TAG_M7_OK = '(\d{4}-\d{2}-\d{2})'/);
  if (!m) { console.error('✗ nao achei TAG_M7_OK no gen-executivo.js — o ensaio nao sabe a data que julga'); process.exit(1); }
  return m[1];
})();

function getJSON(nome) {
  if (!/^https?:/i.test(BASE)) return Promise.resolve(JSON.parse(fs.readFileSync(path.join(BASE, nome), 'utf8')));
  const url = BASE + nome;
  /* Fase 2: o transporte e o da lib-le-dados (credencial para `dados`); o gzip pelos bytes, a lib devolve o que esta gravado */
  return LD.pede(url, { 'accept-encoding': 'gzip' }).then((x) => {
    if (x.status !== 200) throw new Error('HTTP ' + x.status + ' em ' + url);
    const b = x.buf[0] === 0x1f && x.buf[1] === 0x8b ? zlib.gunzipSync(x.buf) : x.buf;
    return JSON.parse(b.toString('utf8'));
  });
}

// A RECALIBRACAO da referencia por usina (corte-ufv-recalibrado): as constantes saem do PROPRIO gerador, pelo mesmo motivo do TAG_M7_OK
const CONST = (function () {
  const src = fs.readFileSync(path.join(__dirname, 'gen-executivo.js'), 'utf8'), o = {};
  for (const [k, re] of [['REF_DESDE', /const REF_DESDE = '(\d{4}-\d{2}-\d{2})'/], ['RTC', /const RTC_M3_REPARO = "(\d{4}-\d{2}-\d{2})"/],
    ['SOL', /const SOL_REF = (\d+), PISO_FATOR_REF = (\d+);/]]) {
    const m = src.match(re); if (!m) { console.error('✗ nao achei ' + k + ' no gen-executivo.js — o ensaio nao sabe a regra que julga'); process.exit(1); }
    if (k === 'SOL') { o.SOL = +m[1]; o.PISO = +m[2]; } else o[k] = m[1];
  }
  return o;
})();

/* O fator de cada usina e mes refeito por OUTRA rota: as meias horas publicadas no `ref_hora` (ge, gv e irradiancia valida por usina, a
   marca de limitacao do conjunto por dia), e nao os acumuladores do gerador. Devolve mes|usina -> { ge, gv, n, duv }.
   🔴 A meia hora NO LIMITE: o gerador corta em SOL pela irradiancia CRUA e o ref_hora a publica arredondada a inteiro. Em 22/12/2026 as
   15:30 da M8 vieram com 99,6 (fora no gerador) e sairam como 100 (dentro aqui): 1,0587 x 1,0526, e o ensaio reprovou um fator certo.
   Publicada em SOL, ela tanto pode ter entrado quanto nao: vai para `duv`, e vale o fator refeito com ou sem cada uma delas (as duas
   pontas da duvida, nunca o intervalo entre elas). A folga de 0,002 nao muda. */
function fatorPelaMeiaHora(RH) {
  const lim = new Map((RH.dias || []).map((d) => [d.dia, d])), o = new Map();
  for (const s of RH.serie || []) {
    const d = lim.get(s.dia); if (!d || d.excluido) continue;
    const k = s.dia.slice(0, 7) + '|' + s.ufv, a = o.get(k) || o.set(k, { ge: 0, gv: 0, n: 0, duv: [] }).get(k);
    for (let i = 0; i < 48; i++) {
      if (d.lim[i] || s.irr[i] == null || s.irr[i] < CONST.SOL || !(s.ge[i] > 0)) continue;
      if (s.irr[i] - 0.5 < CONST.SOL) { a.duv.push([s.ge[i], s.gv[i] || 0]); continue; }
      a.ge += s.ge[i]; a.gv += s.gv[i] || 0; a.n++;
    }
  }
  return o;
}
/* o fator refeito mais proximo do publicado, entre os possiveis com e sem cada meia hora no limite */
function fatorPossivel(a, pub) {
  if (a.duv.length > 12) throw new Error(a.duv.length + ' meias horas no limite de ' + CONST.SOL + ' W/m2 num mes so: a duvida deixou de ser excecao');
  let m = null;
  for (let b = 0; b < 1 << a.duv.length; b++) {
    let ge = a.ge, gv = a.gv;
    a.duv.forEach((d, i) => { if (b >> i & 1) { ge += d[0]; gv += d[1]; } });
    if (gv > 0 && (m == null || Math.abs(ge / gv - pub) < Math.abs(m - pub))) m = ge / gv;
  }
  return m;
}

/* 5 · A DIVISAO PROPORCIONAL, numa escrita so (ensaio e plantio chamam a mesma). Num grupo-dia reconciliado o gerador faz
   cortado = arredonda(bruto publicado x fator) com UM fator para o grupo, e a sobra dos centavos vai para a usina de maior corte. Entao cada
   linha prende o fator em (cortado ± 0,005) / bruto, e as faixas tem de ter um ponto comum; a de maior corte tem de cair nesse fator, a
   menos dos centavos (0,005 por usina). 🔴 Ate 23/12/2026 a folga era 0,01 na RAZAO, igual para toda linha: a M4 de 22/12, com 0,06 MWh de
   bruto e 0,02 de cortado, da 0,333 contra 0,406 das iguais so pelo arredondamento, e o ensaio reprovou uma divisao certa. E a maior razao
   era ignorada: o corte descarregado a mais numa usina so passava. */
function julgaDivisao(ufv) {
  const ruins = [], chaves = new Map();
  for (const r of ufv) { const k = r.dia + '|' + r.grupo; (chaves.get(k) || chaves.set(k, []).get(k)).push(r); }
  for (const [k, L] of chaves) {
    if (!L.every((r) => r.corte_reconciliado)) continue;
    const fol = 0.005 * (L.length + 1) + 1e-6, eps = 1e-9;   // a sobra: meio centavo por usina
    const semBruto = L.find((r) => !(r.cortado_bruto_mwh > 0) && r.cortado_mwh > fol);   // so os centavos da sobra podem cair ali (dia de corte ~0)
    if (semBruto) { ruins.push(k + ' ' + semBruto.ufv + ': corte ' + semBruto.cortado_mwh + ' sem bruto'); continue; }
    const com = L.filter((r) => r.cortado_bruto_mwh > 0).sort((a, b) => b.cortado_mwh - a.cortado_mwh);
    if (com.length < 2) continue;
    // quem levou a sobra: a de maior corte, ou outra a centavos dela (a sobra negativa pode trocar a ordem entre usinas quase iguais)
    const fecha = (dona) => {
      let lo = 0, hi = Infinity;
      for (const r of com) { if (r === dona) continue;
        lo = Math.max(lo, (r.cortado_mwh - 0.005 - eps) / r.cortado_bruto_mwh); hi = Math.min(hi, (r.cortado_mwh + 0.005 + eps) / r.cortado_bruto_mwh); }
      return lo <= hi && dona.cortado_mwh >= lo * dona.cortado_bruto_mwh - fol && dona.cortado_mwh <= hi * dona.cortado_bruto_mwh + fol;
    };
    if (!com.filter((r) => r.cortado_mwh >= com[0].cortado_mwh - fol).some(fecha))
      ruins.push(k + ': sem fator comum (' + com.map((r) => r.ufv + ' ' + r.cortado_mwh + '/' + r.cortado_bruto_mwh).join(' · ') + ')');
  }
  return { ruins, n: chaves.size };
}

/* As meias horas LIMITADAS de cada usina e dia, do `ref_hora` (corte-diario-limitado): dia|usina -> [[ge, gv], ...] em MW */
function limitadas(RH) {
  const lim = new Map((RH.dias || []).map((d) => [d.dia, d])), o = new Map();
  for (const s of RH.serie || []) { const d = lim.get(s.dia); if (!d || d.excluido) continue;
    const L = []; for (let i = 0; i < 48; i++) if (d.lim[i]) L.push([s.ge[i] || 0, s.gv[i] || 0]);
    o.set(s.dia + '|' + s.ufv, L); }
  return o;
}
const brutoLim = (L, f) => L.reduce((a, [ge, gv]) => a + Math.max(0, ge / f - gv) * 0.5, 0);

/* 9 · O CORTE DO DIA SO DAS HORAS COM LIMITACAO (corte-diario-limitado, 23/12/2026). (a) as nove usinas somam o corte do conjunto no dia
   (`serie_diaria`), ao centavo; (b) a parte de cada contrato sai refeita das meias horas limitadas do `ref_hora`: Σ max(0, referencia −
   verificada) do contrato, na proporcao que reparte o conjunto. Ate 23/12 o contrato levava o saldo do dia inteiro: 22/12 tinha 74,1 MWh no
   PPA, com 78,6 MWh de distancia entre as nove usinas e o conjunto. A folga de (b) e a do ref_hora (2 casas em MW, meia hora, ge e gv). */
function julgaConjunto(ufv, serieDia, LIM) {
  const ruins = [], D = new Map(serieDia.map((x) => [x.dia, x])), dias = new Map();
  for (const r of ufv) (dias.get(r.dia) || dias.set(r.dia, []).get(r.dia)).push(r);
  let comRota = 0;
  for (const [dia, L] of dias) {
    if (!L.every((r) => r.corte_reconciliado)) continue;
    const d = D.get(dia); if (!d) { ruins.push(dia + ': sem o dia do conjunto'); continue; }
    const soma = (g) => L.filter((r) => !g || r.grupo === g).reduce((a, r) => a + r.cortado_mwh, 0);
    if (Math.abs(soma() - d.cortado_mwh) > 0.011) ruins.push(dia + ': nove usinas ' + r2(soma()) + ' MWh x conjunto ' + d.cortado_mwh + ' MWh');
    if (!L.every((r) => LIM.has(dia + '|' + r.ufv))) continue;   // dia retido, fora do ref_hora
    comRota++;
    const b = { PPA: 0, ML: 0 }, n = LIM.get(dia + '|' + L[0].ufv).length;
    for (const g of ['PPA', 'ML']) for (let i = 0; i < n; i++)
      b[g] += Math.max(0, L.filter((r) => r.grupo === g).reduce((a, r) => { const [ge, gv] = LIM.get(dia + '|' + r.ufv)[i]; return a + (ge - gv) * 0.5; }, 0));
    const t = b.PPA + b.ML, esp = t > 0 ? d.cortado_mwh * b.PPA / t : 0, fol = 0.02 + 0.0025 * 2 * L.length * n;
    if (Math.abs(esp - soma('PPA')) > fol) ruins.push(dia + ' PPA: ' + r2(soma('PPA')) + ' MWh x ' + r2(esp) + ' refeito das ' + n + ' meias horas limitadas');
  }
  return { ruins, dias: dias.size, comRota };
}

/* A REGRA da recalibracao, numa escrita so (ensaio e plantio chamam a mesma). Devolve a lista de divergencias. */
function julgaFator(ufv, LIM, fatMH) {
  const ruins = [];
  const mesRTC = CONST.RTC.slice(0, 7);
  for (const r of ufv) {
    if (!('fator_ref' in r) || !('fator_ref_mes' in r)) { ruins.push(r.dia + ' ' + r.ufv + ': sem fator_ref/fator_ref_mes'); continue; }
    if (r.dia < CONST.REF_DESDE) { if (r.fator_ref != null) ruins.push(r.dia + ' ' + r.ufv + ': fator antes de ' + CONST.REF_DESDE); continue; }
    const mh = fatMH.get(r.mes + '|' + r.ufv);
    // o mes ate a virada do RTC do M3 soma o registro "M7" no M3, que o ref_hora publica separado: a segunda rota nao vale ali
    const comparavel = !(r.ufv === 'M3' && r.mes <= mesRTC);
    if (r.fator_ref == null) {
      if (comparavel && mh && mh.n >= CONST.PISO) ruins.push(r.dia + ' ' + r.ufv + ': sem fator, e o mes tem ' + mh.n + ' meias horas livres de sol');
    } else {
      if (!(r.fator_ref > 0)) { ruins.push(r.dia + ' ' + r.ufv + ': fator_ref ' + r.fator_ref); continue; }
      const f = comparavel && r.fator_ref_mes === r.mes && mh && mh.n + mh.duv.length >= CONST.PISO ? fatorPossivel(mh, r.fator_ref) : null;
      if (f != null && Math.abs(f - r.fator_ref) > 0.002)
        ruins.push(r.dia + ' ' + r.ufv + ': fator ' + r.fator_ref + ' x ' + f.toFixed(4) + ' refeito das meias horas (' + mh.n + (mh.duv.length ? ' + ' + mh.duv.length + ' no limite' : '') + ')');
      if (comparavel && r.fator_ref_mes === r.mes && mh && mh.n + mh.duv.length < CONST.PISO)
        ruins.push(r.dia + ' ' + r.ufv + ': fator do proprio mes com ' + mh.n + ' meias horas, abaixo do piso ' + CONST.PISO);
      if (r.fator_ref_mes > r.mes) ruins.push(r.dia + ' ' + r.ufv + ': fator emprestado de mes POSTERIOR (' + r.fator_ref_mes + ')');
    }
    // o bruto sai da referencia recalibrada, so nas meias horas limitadas: Σ max(0, ge / fator − gv), com o ge e o gv do ref_hora
    const L = LIM.get(r.dia + '|' + r.ufv);
    if (L && comparavel) {
      const f = r.fator_ref || 1, esp = brutoLim(L, f);
      // folga DERIVADA do arredondamento publicado: o fator a 4 casas (meia unidade = 5e-5) pesa ge x 5e-5 / fator^2; o ge e o gv a 2 casas em
      // MW, meia hora (0,0025 MWh cada, o ge dividido pelo fator), e o bruto a 2 casas (0,005)
      const fol = L.reduce((a, [ge]) => a + ge * 0.5 * 5e-5 / (f * f) + 0.0025 / f + 0.0025, 0.005) + 1e-6;
      if (Math.abs(esp - r.cortado_bruto_mwh) > fol) ruins.push(r.dia + ' ' + r.ufv + ': bruto ' + r.cortado_bruto_mwh + ' x ' + r2(esp) + ' da referencia recalibrada');
    }
  }
  return ruins;
}

/* O mensal por usina (`serie_ufv`) contra o diario (`corte_diario_ufv`). Nos meses que a janela do diario cobre desde o dia 1: (a) a usina
   do diario com fator tem o MESMO fator no mensal; (b) o cortado do mensal fica a no maximo 10 % (ou 30 MWh, o que for maior) da soma dos
   dias. A folga: as duas reconciliam a totais diferentes (o mensal ao corte do conjunto no mes, o diario ao deficit de cada grupo no dia),
   e medido com o fator nas duas a maior distancia em out/26 foi 7,5 % (M9). Sem o fator no mensal a M3 de nov/26 fica a 56 %.
   🔴 O DIA QUE SO O CONJUNTO TEM (corte-diario-limitado, 23/12/2026): o mensal ja soma o corte dele e o diario ainda nao tem a linha. No
   comeco do mes um dia pesa mais que a folga e reprovaria sem erro nenhum. O mensal e trazido aos dias que o diario cobre, na proporcao
   do corte do conjunto (`serie_diaria`), que e como o gerador rateia essas horas. Sem dia faltando, nada muda. */
function julgaMensal(SU, ufv, serieDia) {
  const ruins = [], dias = new Map(), fd = new Map();
  for (const r of ufv) { const k = r.mes + '|' + r.ufv; dias.set(k, (dias.get(k) || 0) + (r.cortado_mwh || 0)); if (r.fator_ref != null) fd.set(k, r.fator_ref); }
  const prim = ufv.map((x) => x.dia).sort()[0] || '';
  const meses = [...new Set(ufv.map((x) => x.mes))].filter((m) => prim <= m + '-01');
  const tem = new Set(ufv.map((x) => x.dia)), cobre = (m) => {
    const L = (serieDia || []).filter((x) => x.dia.slice(0, 7) === m), so = (l) => l.reduce((a, x) => a + (x.cortado_mwh || 0), 0), tot = so(L);
    return tot > 0 ? so(L.filter((x) => tem.has(x.dia))) / tot : 1; };
  for (const m of meses) for (const u of PPA.concat(ML)) {
    const k = m + '|' + u, s = SU.find((x) => x.mes === m && x.ufv === u); if (!s || !dias.has(k)) continue;
    if (fd.has(k) && s.fator_ref !== fd.get(k)) ruins.push(m + ' ' + u + ': fator do mensal ' + s.fator_ref + ' x diario ' + fd.get(k));
    if (s.cortado_mwh == null) continue;
    const d = dias.get(k), fol = Math.max(30, 0.10 * d), men = r2(s.cortado_mwh * cobre(m));
    if (Math.abs(men - d) > fol) ruins.push(m + ' ' + u + ': mensal ' + men + ' MWh x soma dos dias ' + r2(d) + ' (folga ' + r2(fol) + ')');
  }
  return ruins;
}

let falhas = 0, conferidos = 0;
const nok = m => { console.error('  ✗ ' + m); falhas++; };

/* A REGRA, numa escrita so — o ensaio e o plantio chamam a MESMA funcao. Duas copias provariam
   apenas que a copia concorda consigo mesma. Devolve a lista de divergencias. */
function julga(agg, ufv) {
  const ruins = [];
  const porDia = new Map();
  for (const r of ufv) {
    const g = porDia.get(r.dia) || porDia.set(r.dia, { PPA: [0, 0, true], ML: [0, 0, true] }).get(r.dia);
    if (!g[r.grupo]) { ruins.push(r.dia + ': grupo desconhecido ' + r.grupo); continue; }
    g[r.grupo][0] += r.potencial_mwh; g[r.grupo][1] += r.cortado_mwh;
    if (!r.corte_reconciliado) g[r.grupo][2] = false;
  }
  const porDiaAgg = new Map(agg.map(x => [x.dia, x]));
  for (const [dia, g] of porDia) {
    const a = porDiaAgg.get(dia);
    if (!a) { ruins.push(dia + ': aberto por usina, e sem o agregado'); continue; }
    for (const [k, campo] of [['PPA', 'ppa_corte_pct'], ['ML', 'ml_corte_pct']]) {
      if (!g[k][2]) continue;   // dia declarado sem reconciliacao nao fecha por construcao
      const pct = g[k][0] > 0 ? r2(100 * g[k][1] / g[k][0]) : 0;
      if (Math.abs(pct - a[campo]) > 0.05) ruins.push(dia + ' ' + k + ': usinas ' + pct + '% x grupo ' + a[campo] + '%');
    }
  }
  return ruins;
}

/* 0 · CASOS FIXOS das duas folgas do arredondamento (22/12/2026): nao dependem do dado do dia, que muda a cada rodada. Os numeros sao os
   publicados naquele dia (PPA) e um mes de 80 meias horas com uma no limite de sol. */
function casosFixos() {
  const L = (o) => Object.entries(o).map(([u, [b, c]]) => ({ dia: '2026-12-22', mes: '2026-12', ufv: u, grupo: 'PPA', cortado_bruto_mwh: b, cortado_mwh: c, corte_reconciliado: 1 }));
  const ppa = { M2: [22.47, 9.13], M3: [44.95, 18.27], M4: [0.06, 0.02], M5: [53.83, 21.88], M6: [60.98, 24.8], M8: [0, 0] };
  const div = (troca) => julgaDivisao(L(Object.assign({}, ppa, troca))).ruins.length;
  const ge = new Array(48).fill(0), gv = new Array(48).fill(0), irr = new Array(48).fill(0);
  for (let i = 14; i < 34; i++) { ge[i] = 40; gv[i] = 38; irr[i] = 900; }
  const s1 = { dia: '2026-12-22', ufv: 'M8', ge: ge.slice(), gv: gv.slice(), irr: irr.slice() };
  s1.ge[34] = 6; s1.gv[34] = 38; s1.irr[34] = CONST.SOL;
  const dias = ['19', '20', '21'].map((d) => ({ dia: '2026-12-' + d, ufv: 'M8', ge, gv, irr })), lim = new Array(48).fill(0);
  const RH = { serie: dias.concat([s1]), dias: dias.concat([s1]).map((x) => ({ dia: x.dia, lim })) }, mh = fatorPelaMeiaHora(RH);
  const fat = (f) => julgaFator([{ dia: '2026-12-22', mes: '2026-12', ufv: 'M8', fator_ref: f, fator_ref_mes: '2026-12' }], new Map(), mh).length;
  // dia de duas meias horas: limitada (as duas cortam) e livre (o PPA gera 40 MW acima da referencia, que o saldo do dia inteiro descontava)
  const h2 = (a, b) => Object.assign(new Array(48).fill(0), { 20: a, 28: b }), un = (u, g, c) => ({ dia: 'x', ufv: u, grupo: g, cortado_mwh: c, corte_reconciliado: 1 });
  const RD = { dias: [{ dia: 'x', lim: h2(1, 0) }], serie: [{ dia: 'x', ufv: 'M8', ge: h2(100, 10), gv: h2(40, 50), irr: h2(900, 160) }, { dia: 'x', ufv: 'M1', ge: h2(60, 60), gv: h2(40, 60), irr: h2(900, 900) }] };
  // dois dias de 900 MWh no conjunto; o diario por usina so com o primeiro (falta) ou o conjunto tambem so com ele
  const me = (d, m, falta) => julgaMensal([{ mes: '2027-01', ufv: 'M3', cortado_mwh: m }], [{ dia: '2027-01-01', mes: '2027-01', ufv: 'M3', cortado_mwh: d }],
    [{ dia: '2027-01-01', cortado_mwh: 900 }].concat(falta ? [{ dia: '2027-01-02', cortado_mwh: 900 }] : [])).length;
  const cj = (p, m) => julgaConjunto([un('M8', 'PPA', p), un('M1', 'ML', m)], [{ dia: 'x', cortado_mwh: 40 }], limitadas(RD)).ruins.length;
  const sem = 3200 / 3040, com = 3206 / 3078;
  return [
    ['divisao de 22/12 passa', div({}) === 0],
    ['0,06 MWh de bruto com 0,05 de corte reprova', div({ M4: [0.06, 0.05] }) > 0],
    ['corte sem bruto reprova', div({ M8: [0, 0.3] }) > 0],
    ['5 MWh a mais so na usina de maior corte reprova', div({ M6: [60.98, 29.8] }) > 0],
    ['0,3 MWh passados de uma usina a outra reprova', div({ M2: [22.47, 8.83], M3: [44.95, 18.57] }) > 0],
    ['meia hora no limite fora do fator passa', fat(Math.round(sem * 1e4) / 1e4) === 0],
    ['meia hora no limite dentro do fator passa', fat(Math.round(com * 1e4) / 1e4) === 0],
    ['fator entre as duas pontas reprova', fat(Math.round((sem + com) / 2 * 1e4) / 1e4) > 0],
    ['fator 0,5 % fora reprova', fat(Math.round(sem * 1.005 * 1e4) / 1e4) > 0],
    ['corte so das horas limitadas passa', cj(30, 10) === 0],
    ['mes com um dia so do conjunto passa', me(100, 200, true) === 0],
    ['mes com um dia so do conjunto e a usina trocada reprova', me(100, 320, true) > 0],
    ['mensal com o dobro dos dias, sem dia faltando, reprova', me(100, 200, false) > 0],
    ['saldo do dia inteiro reprova', cj(10, 10) > 0],
    ['total certo com a divisao do dia inteiro reprova', cj(20, 20) > 0],
  ];
}

(async () => {
  for (const [nome, ok] of casosFixos()) if (ok) console.log('  ✓ caso fixo: %s', nome); else nok('caso fixo: ' + nome);
  const j = await getJSON('executivo.json');
  const agg = j.corte_diario || [], ufv = j.corte_diario_ufv || [];
  console.log('corte_diario %d linhas · corte_diario_ufv %d linhas', agg.length, ufv.length);
  if (!ufv.length) { console.error('✗ corte_diario_ufv vazio ou ausente'); process.exit(1); }

  // 1 · FECHAMENTO — a soma reconciliada das usinas reproduz o grupo, dia a dia
  const ruins = julga(agg, ufv);
  if (ruins.length) { nok('fechamento em ' + ruins.length + ' caso(s):'); ruins.slice(0, 8).forEach(s => console.error('      ' + s)); }
  else console.log('  ✓ fechamento: as usinas reproduzem os dois contratos em todos os dias');

  // 2 · JANELA — a abertura nao pode cobrir dia que o agregado nao tem, nem faltar dia que ele tem
  const dAgg = new Set(agg.map(x => x.dia)), dUfv = new Set(ufv.map(x => x.dia));
  const sobra = [...dUfv].filter(d => !dAgg.has(d)), falta = [...dAgg].filter(d => !dUfv.has(d));
  if (sobra.length) nok('a abertura cobre ' + sobra.length + ' dia(s) que o agregado nao tem');
  if (falta.length) nok('o agregado tem ' + falta.length + ' dia(s) que a abertura nao cobre');
  if (!sobra.length && !falta.length) console.log('  ✓ janela: os mesmos %d dias nos dois', dAgg.size);

  // 3 · ELENCO — as nove usinas, e o M7 SO desde a correcao da tag
  // O registro "M7" do operador foi o circuito 2 do M3 ate 16/07/2026 e e o proprio M7 desde TAG_M7_OK.
  // 🔴 Ate 23/09 esta guarda exigia o M7 FORA em qualquer data, e por isso nunca viu que o gerador o
  // descartava tambem depois da correcao — 16,7 % do potencial do grupo ML fora do painel. Guarda que
  // cristaliza uma premissa defende a premissa, nao o dado (PROMOVER m7-pos-tag).
  const nomes = [...new Set(ufv.map(x => x.ufv))].sort();
  const esperado = PPA.concat(ML).sort();
  if (nomes.join(',') !== esperado.join(',')) nok('elenco: ' + nomes.join(',') + ' · esperado ' + esperado.join(','));
  const m7cedo = ufv.filter(x => x.ufv === 'M7' && x.dia < TAG_M7_OK);
  if (m7cedo.length) nok('M7 com linha antes de ' + TAG_M7_OK + ' (' + m7cedo.length + '): ate la o registro era o circuito 2 do M3');
  const diasM7 = new Set(ufv.filter(x => x.ufv === 'M7').map(x => x.dia));
  const semM7 = [...new Set(agg.map(x => x.dia))].filter(d => d >= TAG_M7_OK && !diasM7.has(d));
  if (semM7.length) nok('M7 ausente em ' + semM7.length + ' dia(s) depois de ' + TAG_M7_OK + ' (ex.: ' + semM7.slice(0, 3).join(', ') + ')');
  const m7ml = ufv.filter(x => x.ufv === 'M7' && x.grupo !== 'ML');
  if (m7ml.length) nok('M7 fora do grupo ML em ' + m7ml.length + ' linha(s)');
  if (nomes.join(',') === esperado.join(',') && !m7cedo.length && !semM7.length && !m7ml.length)
    console.log('  ✓ elenco: %s · o M7 so desde %s, no grupo ML, em %d dias', nomes.join(' '), TAG_M7_OK, diasM7.size);

  // 4 · ARITMETICA DA PROPRIA LINHA — o percentual publicado sai do potencial e do cortado publicados
  let fora = 0;
  for (const r of ufv) {
    conferidos++;
    const p = r.potencial_mwh > 0 ? r2(100 * r.cortado_mwh / r.potencial_mwh) : 0;
    if (Math.abs(p - r.corte_pct) > 0.02) fora++;
    if (r.cortado_mwh > r.potencial_mwh + 0.01) nok(r.dia + ' ' + r.ufv + ': cortado acima do potencial');
    if (r.cortado_bruto_mwh == null) nok(r.dia + ' ' + r.ufv + ': sem cortado_bruto_mwh (a auditoria do ajuste)');
  }
  if (fora) nok('o percentual nao sai da propria linha em ' + fora + ' de ' + ufv.length);
  else console.log('  ✓ aritmetica: o percentual sai do potencial e do cortado da propria linha (%d)', ufv.length);

  // 5 · A RECONCILIACAO E PROPORCIONAL — nao pode haver usina favorecida
  // Dentro de um grupo-dia reconciliado, cortado/bruto tem de ser o MESMO fator em todas as usinas, a menos do arredondamento publicado
  // (ver julgaDivisao). Sem esta guarda, um ajuste que fechasse o total descarregando tudo numa usina passaria pelo teste de fechamento.
  const dv = julgaDivisao(ufv);
  if (dv.ruins.length) { nok('reconciliacao desproporcional em ' + dv.ruins.length + ' caso(s):'); dv.ruins.slice(0, 8).forEach((x) => console.error('      ' + x)); }
  else console.log('  ✓ reconciliacao proporcional em %d grupo-dia', dv.n);

  // 6 · PROVA QUE REPROVA — defeitos plantados sobre copia sadia do proprio blob
  const copia = () => JSON.parse(JSON.stringify(ufv));
  {
    // 1 % do corte da segunda usina vai para a de maior corte: o total do grupo nao muda, e o fechamento nao ve
    const L = copia(), r = L.filter((x) => x.grupo === 'PPA' && x.corte_reconciliado).sort((a, b) => b.cortado_mwh - a.cortado_mwh)[0];
    const G = r ? L.filter((x) => x.dia === r.dia && x.grupo === 'PPA').sort((a, b) => b.cortado_mwh - a.cortado_mwh) : [];
    if (G.length < 2 || !(G[1].cortado_mwh > 5)) nok('plantio "corte passado de uma usina a outra" sem alvo — nao julgou a guarda');
    else {
      const d = r2(G[1].cortado_mwh * 0.01); G[1].cortado_mwh = r2(G[1].cortado_mwh - d); G[0].cortado_mwh = r2(G[0].cortado_mwh + d);
      if (julgaDivisao(L).ruins.length) console.log('  ✓ reprova o plantio: %s MWh passados da %s para a %s em %s', d, G[1].ufv, G[0].ufv, r.dia);
      else nok('plantio "corte passado de uma usina a outra" passou — a guarda nao mede');
    }
  }
  const plantios = [
    // a linha mudada tem de ter corte: a primeira do PPA pode vir com corte ~0 e o grupo nao mudar de percentual (corte-ufv-recalibrado)
    ['uma usina fora do grupo certo', L => { const r = L.find(x => x.grupo === 'PPA' && x.cortado_mwh > 5); r.grupo = 'ML'; return r; }],
    ['um dia com o cortado inflado', L => { const r = L.find(x => x.cortado_mwh > 1); r.cortado_mwh = r2(r.cortado_mwh * 1.5); return r; }],
    ['o corte CRU no lugar do reconciliado', L => { let m = null; L.forEach(x => { if (x.cortado_bruto_mwh !== x.cortado_mwh) { x.cortado_mwh = x.cortado_bruto_mwh; m = x; } }); return m; }],
    // o defeito que o lote m7-pos-tag conserta, visto pela abertura: sem as linhas do M7 as usinas do
    // ML deixam de reproduzir o grupo, que agora o inclui
    ['o M7 fora do grupo ML depois da correcao da tag', L => { let r = null; for (let k = L.length - 1; k >= 0; k--) if (L[k].ufv === 'M7') r = L.splice(k, 1)[0]; return r; }],
  ];
  for (const [nome, planta] of plantios) {
    const L = copia(), antes = JSON.stringify(L);
    const alvo = planta(L);
    if (!alvo || JSON.stringify(L) === antes) { nok('plantio "' + nome + '" NAO mudou nada — nao julgou a guarda'); continue; }
    if (!julga(agg, L).length) nok('plantio "' + nome + '" passou — a guarda nao mede');
    else console.log('  ✓ reprova o plantio: %s', nome);
  }

  // 7 · A REFERENCIA RECALIBRADA (corte-ufv-recalibrado) — o fator de cada usina e mes refeito das meias horas publicadas, e o bruto
  // refeito das meias horas limitadas com esse fator. Sem esta guarda o gerador poderia voltar a dividir o corte pela referencia crua (a M3 com
  // metade do corte das iguais) e o fechamento passaria: o total do grupo nao muda, so a divisao.
  const RH = await getJSON('ref_hora.json');
  const fatMH = fatorPelaMeiaHora(RH), LIM = limitadas(RH);
  const cru = (x) => { const L = LIM.get(x.dia + '|' + x.ufv); return L ? r2(brutoLim(L, 1)) : null; };   // o bruto com a referencia crua
  const rf = julgaFator(ufv, LIM, fatMH);
  if (rf.length) { nok('recalibracao da referencia em ' + rf.length + ' caso(s):'); rf.slice(0, 8).forEach((s) => console.error('      ' + s)); }
  else {
    const ms = [...new Set(ufv.map((x) => x.mes))].sort().pop();
    console.log('  ✓ recalibracao: fator e bruto refeitos por outra rota em %d linhas · %s: %s', ufv.length, ms,
      [...new Set(ufv.filter((x) => x.mes === ms).map((x) => x.ufv + ' ' + x.fator_ref))].join(' · '));
  }
  const plantiosF = [
    ['o bruto pela referencia CRUA (o fator ignorado)', (L) => { let m = null; L.forEach((x) => { const b = cru(x);
      if (b != null && x.fator_ref && Math.abs(x.fator_ref - 1) > 0.05) { x.cortado_bruto_mwh = b; m = x; } }); return m; }],
    ['o fator de uma usina trocado', (L) => { const ms = L[L.length - 1].mes; let m = null;
      L.forEach((x) => { if (x.ufv === 'M3' && x.mes === ms) { x.fator_ref = r2(x.fator_ref * 1.05); m = x; } }); return m; }],
    ['a recalibracao desligada (fator nulo, bruto cru)', (L) => { let m = null; L.forEach((x) => { const b = cru(x);
      if (b != null && x.fator_ref != null) { x.fator_ref = null; x.fator_ref_mes = null; x.cortado_bruto_mwh = b; m = x; } }); return m; }],
    ['fator antes de REF_DESDE', (L) => { const x = L[0]; x.dia = '2026-02-27'; x.fator_ref = 1.1; x.fator_ref_mes = '2026-02'; return x; }],
  ];
  for (const [nome, planta] of plantiosF) {
    const L = copia(), antes = JSON.stringify(L);
    const alvo = planta(L);
    if (!alvo || JSON.stringify(L) === antes) { nok('plantio "' + nome + '" NAO mudou nada — nao julgou a guarda'); continue; }
    if (!julgaFator(L, LIM, fatMH).length) nok('plantio "' + nome + '" passou — a guarda nao mede');
    else console.log('  ✓ reprova o plantio: %s', nome);
  }

  // 9 · O CORTE DO DIA SO DAS HORAS COM LIMITACAO (ver julgaConjunto)
  const SDI = j.serie_diaria || [], rc = julgaConjunto(ufv, SDI, LIM);
  if (rc.ruins.length) { nok('corte do dia x conjunto em ' + rc.ruins.length + ' caso(s):'); rc.ruins.slice(0, 8).forEach((s) => console.error('      ' + s)); }
  else if (rc.comRota < rc.dias / 2) nok('a parte de cada contrato so foi refeita em ' + rc.comRota + ' de ' + rc.dias + ' dias');
  else console.log('  ✓ corte do dia: as nove usinas somam o conjunto em %d dias; a parte do PPA refeita das meias horas limitadas em %d', rc.dias, rc.comRota);
  {
    // o defeito que o lote conserta: cada contrato com o saldo do dia inteiro, na divisao de sempre entre as usinas
    const L = copia(), RD = new Map((j.ref_dia_ufv || []).map((x) => [x.dia + '|' + x.ufv, x])), G = new Map();
    L.forEach((x) => { const k = x.dia + '|' + x.grupo; (G.get(k) || G.set(k, []).get(k)).push(x); });
    let n = 0;
    G.forEach((g) => { const d = g.map((x) => RD.get(x.dia + '|' + x.ufv)); if (!d.every(Boolean)) return;
      const alvo = Math.max(0, d.reduce((a, x) => a + x.ref_mwh - x.ger_mwh, 0)), t = g.reduce((a, x) => a + x.cortado_mwh, 0);
      if (t > 0 && Math.abs(alvo - t) > 1) { g.forEach((x) => { x.cortado_mwh = r2(x.cortado_mwh * alvo / t); }); n++; } });
    // sem dia em que as duas contas difiram nao ha o que plantar: os casos fixos provam a guarda, e o produto nao e defeito por isso
    if (!n) console.log('  · plantio "o saldo do dia inteiro" sem alvo: as duas contas dao o mesmo em toda a janela');
    else if (!julgaConjunto(L, SDI, LIM).ruins.length) nok('plantio "o saldo do dia inteiro" passou — a guarda nao mede');
    else console.log('  ✓ reprova o plantio: o saldo do dia inteiro em %d grupo-dia', n);
  }

  // 8 · O MENSAL POR USINA COM O MESMO FATOR (corte-ufv-recalibrado) — o `serie_ufv` leva o fator do diario do mesmo mes, e nos meses que a
  // janela cobre desde o dia 1 a parte de cada usina no mensal fica perto da soma dos dias. Antes do lote, a M3 de nov/26 dava 760 MWh no
  // mensal contra 880 na soma dos dias (e 1.725 com o diario recalibrado): a mesma usina com dois tamanhos na Visao Executiva.
  const SU = j.serie_ufv || [];
  const rm = julgaMensal(SU, ufv, SDI);
  if (rm.length) { nok('mensal por usina em ' + rm.length + ' caso(s):'); rm.slice(0, 8).forEach((s) => console.error('      ' + s)); }
  else console.log('  ✓ mensal por usina: o mesmo fator do diario, e a parte de cada usina perto da soma dos dias');
  const plantiosM = [
    ['o mensal sem o fator', (L) => { let m = null; L.forEach((x) => { if (x.fator_ref != null) { x.fator_ref = null; m = x; } }); return m; }],
    // o mes mais recente em que a METADE do corte da M3 passa da folga da guarda (max 30 MWh, 10 %): no dia 1 do mes o ultimo mes tem
    // um dia so, a metade cabe na folga e o plantio passaria sem medir nada (virada de dez/26)
    ['o mensal da M3 com a referencia crua (metade do corte)', (L) => { const x = L.filter((y) => y.ufv === 'M3' && y.cortado_mwh > 80
      && ufv.some((u) => u.mes === y.mes)).sort((a, b) => (a.mes < b.mes ? -1 : 1)).pop();
      if (x) x.cortado_mwh = r2(x.cortado_mwh * 0.5); return x; }],
  ];
  for (const [nome, planta] of plantiosM) {
    const L = JSON.parse(JSON.stringify(SU)), antes = JSON.stringify(L);
    const alvo = planta(L);
    if (!alvo || JSON.stringify(L) === antes) { nok('plantio "' + nome + '" NAO mudou nada — nao julgou a guarda'); continue; }
    if (!julgaMensal(L, ufv, SDI).length) nok('plantio "' + nome + '" passou — a guarda nao mede');
    else console.log('  ✓ reprova o plantio: %s', nome);
  }

  console.log(falhas ? '\n✗ ' + falhas + ' falha(s)' : '\n✓ tudo passou · ' + conferidos + ' linhas conferidas');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error('erro: ' + e.message); process.exit(1); });
