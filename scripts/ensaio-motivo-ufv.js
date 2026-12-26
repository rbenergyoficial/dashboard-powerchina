/*
 * ensaio-motivo-ufv.js — o corte por motivo aberto por usina e por contrato (PROMOVER motivo-entidade).
 *
 * POR QUE EXISTE. O executivo passou a publicar `motivo_ufv` (mes a mes, por usina e por contrato) e `razoes_mwh` em cada
 * linha do corte diario por usina: o deficit da usina (potencial - geracao do operador) nas meias horas limitadas, pelo
 * motivo que o operador apurou para o CONJUNTO naquela meia hora. Motivo errado nao quebra tela: faz o painel atribuir a
 * uma usina um corte de confiabilidade que ela nao teve.
 *
 * O QUE PROVA, no blob publicado:
 *   - nenhum valor negativo; nenhum mes antes de mar/26 (antes o potencial por usina do operador nao presta: a soma
 *     sairia ZERO, e o certo e "nao apurado");
 *   - PPA e ML iguais a soma das suas usinas, motivo a motivo (folga 0,01 por usina somada: os dois lados de r2);
 *   - motivo de usina so se o CONJUNTO teve aquele motivo REGISTRADO no mesmo mes (por dia, no mesmo dia) — registrado, e nao
 *     com perda positiva: pela referencia do conjunto a perda pode sair zero na mesma meia hora em que a usina teve deficit;
 *   - no MES, a soma dos motivos mais o `sem_motivo_mwh` e o corte publicado da usina e do contrato (corte-mes-motivo, 26/12/2026: ate ali
 *     era outra conta, e o M3 de ago/26 somava 409 MWh de motivo contra 1.944 de corte); as usinas somam o corte do conjunto;
 *   - corte sem motivo so onde o conjunto tambem nao explica o dele, ou na usina sem registro proprio (o M7 antes de jul/26);
 *   - segunda rota: no mes inteiro dentro da janela diaria, a parte de cada motivo refeita dos dias publicados;
 *   - no DIA, a soma dos motivos de cada usina e o corte publicado dela (motivo-soma-corte), sempre que os motivos do conjunto
 *     explicam o corte inteiro dele; motivo e corte sao dois quadros da mesma tela e mostravam numeros diferentes (PPA de
 *     22/12/2026: 175,98 de motivo contra 161,58 de corte; o M3 com motivo zero e 31,83 de corte).
 *   PLANTIOS: usina do PPA alterada, motivo que o conjunto nao teve, mes de fev/26, motivo do dia zerado, motivo do dia 5 % maior,
 *   motivo do mes 20 % menor, corte sem motivo apagado e motivos do mes trocados entre si reprovam. E os casos da lib-motivo-mes.
 * Sem segredo: le so blob publico (ou BASE_DADOS=<pasta local>).
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { motivoMes } = require('./lib-motivo-mes.js');
const LD = require('./lib-le-dados');   // Fase 2: leitura de `dados` com credencial
const BASE = process.env.BASE_DADOS || 'https://rbenergydata.blob.core.windows.net/dados/';
const deJson = (b) => JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8').replace(/^﻿/, ''));
function getJSON(nome) {
  if (!/^https?:/.test(BASE)) return Promise.resolve(deJson(fs.readFileSync(path.join(BASE, nome))));
  /* Fase 2: o transporte e o da lib-le-dados (credencial para `dados`; timeout de 120 s na lib) */
  return LD.pede(BASE + nome, { 'accept-encoding': 'gzip' }).then((x) => {
    if (x.status !== 200) throw new Error('HTTP ' + x.status + ' em ' + nome);
    return deJson(x.buf);
  });
}
const GRUPOS = { PPA: ['M2', 'M3', 'M4', 'M5', 'M6', 'M8'], ML: ['M1', 'M7', 'M9'] };
const tot = (o) => Object.values(o || {}).reduce((s, x) => s + x, 0);

function julga(j) {
  const f = [];
  const M = j.motivo_ufv;
  if (!Array.isArray(M) || !M.length) return ['motivo_ufv ausente ou vazio'];
  const conjMes = new Map((j.serie || []).filter((s) => s.razoes).map((s) => [s.mes, Object.fromEntries(Object.entries(s.razoes).map(([k, v]) => [k, v.mwh != null ? v.mwh : 1000 * v.gwh]))]));
  const conjDia = new Map((j.serie_diaria || []).filter((s) => s.razoes).map((s) => [s.dia, s.razoes]));
  const chave = new Map(M.map((x) => [x.mes + '|' + x.ufv, x]));
  const corteMes = new Map((j.serie_ufv || []).map((x) => [x.mes + '|' + x.ufv, x.cortado_mwh]));
  const primeiroDia = (j.corte_diario_ufv || []).map((r) => r.dia).sort()[0] || '9999';
  let nRota = 0;
  for (const x of M) {
    if (x.mes < '2026-03') f.push(x.ufv + ' ' + x.mes + ': mes antes de mar/26 publicado');
    const corte = corteMes.get(x.mes + '|' + x.ufv), soma = tot(x.razoes_mwh) + x.sem_motivo_mwh;
    if (!(x.sem_motivo_mwh >= 0)) f.push(x.ufv + ' ' + x.mes + ': sem_motivo_mwh ' + x.sem_motivo_mwh);
    // folga: a usina fecha ao centavo; o contrato soma ate seis usinas
    if (corte == null || !(Math.abs(soma - corte) <= (GRUPOS[x.ufv] ? 0.035 : 0.0051))) f.push(x.ufv + ' ' + x.mes + ': motivos do mes somam ' + soma.toFixed(2) + ' contra o corte ' + corte);
    for (const [k, v] of Object.entries(x.razoes_mwh || {})) {
      if (!(v >= 0)) f.push(x.ufv + ' ' + x.mes + ' ' + k + ': valor ' + v);
      const c = conjMes.get(x.mes) || {};
      // o motivo tem de EXISTIR nos registros do conjunto (a perda dele pela referencia do conjunto pode ser zero na mesma meia hora)
      if (v > 0 && !(k in c)) f.push(x.ufv + ' ' + x.mes + ': motivo ' + k + ' que o conjunto nao teve no mes');
    }
  }
  for (const mes of new Set(M.map((x) => x.mes))) {
    for (const [g, mb] of Object.entries(GRUPOS)) {
      const G = chave.get(mes + '|' + g); if (!G) continue;
      const ks = new Set(Object.keys(G.razoes_mwh)); mb.forEach((u) => Object.keys((chave.get(mes + '|' + u) || {}).razoes_mwh || {}).forEach((k) => ks.add(k)));
      for (const k of ks) { const s = mb.reduce((a, u) => a + (((chave.get(mes + '|' + u) || {}).razoes_mwh || {})[k] || 0), 0);
        if (Math.abs(s - (G.razoes_mwh[k] || 0)) > 0.01 * mb.length) f.push(g + ' ' + mes + ' ' + k + ': ' + (G.razoes_mwh[k] || 0) + ' contra a soma das usinas ' + s.toFixed(2)); }
    }
    const comSem = (g) => { const G = chave.get(mes + '|' + g) || {}; return tot(G.razoes_mwh) + (G.sem_motivo_mwh || 0); };
    const c = corteMes.get(mes + '|Complexo'), u = comSem('PPA') + comSem('ML');
    if (c > 0 && Math.abs(u - c) > 0.05) f.push(mes + ': usinas somam ' + u.toFixed(2) + ' contra o corte do conjunto ' + c);
    // o conjunto explica o corte dele inteiro no mes: entao nenhuma usina com linha pode ter corte sem motivo
    const conjCheio = c > 0 && Math.abs(tot(conjMes.get(mes)) - c) <= 0.05;
    for (const usina of [...GRUPOS.PPA, ...GRUPOS.ML]) {
      const x = chave.get(mes + '|' + usina), corte = corteMes.get(mes + '|' + usina);
      if (!x) { if (corte > 0 && !(usina === 'M7' && mes < '2026-07')) f.push(usina + ' ' + mes + ': corte ' + corte + ' sem linha de motivo'); continue; }
      if (conjCheio && x.sem_motivo_mwh > 0.01) f.push(usina + ' ' + mes + ': ' + x.sem_motivo_mwh + ' MWh sem motivo, e o conjunto explica o mes inteiro');
      // segunda rota: a parte de cada motivo, refeita dos dias publicados (so o mes inteiro dentro da janela)
      if (corte > 1 && mes > primeiroDia.slice(0, 7)) {
        const L = (j.corte_diario_ufv || []).filter((r) => r.ufv === usina && r.dia.slice(0, 7) === mes), T = L.reduce((a, r) => a + tot(r.razoes_mwh), 0);
        if (T > 0) { nRota++; for (const k of new Set([...Object.keys(x.razoes_mwh), ...L.flatMap((r) => Object.keys(r.razoes_mwh || {}))])) {
          const pD = 100 * L.reduce((a, r) => a + ((r.razoes_mwh || {})[k] || 0), 0) / T, pM = 100 * (x.razoes_mwh[k] || 0) / tot(x.razoes_mwh);
          if (!(Math.abs(pD - pM) <= 0.05 + 1 / corte)) f.push(usina + ' ' + mes + ' ' + k + ': ' + pM.toFixed(2) + ' % do mes contra ' + pD.toFixed(2) + ' % pelos dias'); } }
      }
    }
  }
  const diaCheio = new Set((j.serie_diaria || []).filter((s) => s.razoes && s.cortado_mwh != null
    && Math.abs(tot(Object.fromEntries(Object.entries(s.razoes).map(([k, v]) => [k, v && v.mwh != null ? v.mwh : +v || 0]))) - s.cortado_mwh) <= 0.05).map((s) => s.dia));
  let nDia = 0, nSoma = 0;
  for (const r of j.corte_diario_ufv || []) {
    if (!r.razoes_mwh) { f.push(r.ufv + ' ' + r.dia + ': corte diario sem razoes_mwh'); continue; }
    nDia++;
    if (diaCheio.has(r.dia) && r.cortado_mwh != null) { if (r.cortado_mwh > 0) nSoma++;
      if (Math.abs(tot(r.razoes_mwh) - r.cortado_mwh) > 0.0051) f.push(r.ufv + ' ' + r.dia + ': motivos somam ' + tot(r.razoes_mwh).toFixed(2) + ' contra o corte ' + r.cortado_mwh); }
    const c = conjDia.get(r.dia);
    for (const [k, v] of Object.entries(r.razoes_mwh)) {
      if (!(v >= 0)) f.push(r.ufv + ' ' + r.dia + ' ' + k + ': valor ' + v);
      if (v > 0 && c && !(k in c)) f.push(r.ufv + ' ' + r.dia + ': motivo ' + k + ' que o conjunto nao teve no dia');
    }
  }
  if (!nRota && [...corteMes].some(([k, v]) => /\|M\d$/.test(k) && k.slice(0, 7) > primeiroDia.slice(0, 7) && v > 1)) f.push('a segunda rota do mes nao foi conferida em nenhuma usina');
  if (!nDia) f.push('nenhuma linha do corte diario com razoes_mwh');
  // vacuidade: havendo corte por usina, a soma tem de ter sido conferida em alguma linha
  if (!nSoma && (j.corte_diario_ufv || []).some((r) => r.cortado_mwh > 0)) f.push('a soma dos motivos do dia nao foi conferida em nenhuma linha');
  return f;
}

/* os casos da lib: o que o dado publicado nao mostra todo mes */
function casosLib() {
  const f = [], G = { PPA: ['M2'], ML: ['M1', 'M7'] }, dia = (ufv, cortado_mwh, razoes_mwh) => ({ mes: '2026-05', ufv, cortado_mwh, razoes_mwh });
  const mes = (ufv, cortado_mwh) => ({ mes: '2026-05', ufv, cortado_mwh });
  const confere = (nome, veio, quer) => { if (JSON.stringify(veio) !== JSON.stringify(quer)) f.push('lib (' + nome + '): ' + JSON.stringify(veio) + ', esperado ' + JSON.stringify(quer)); };
  const R = motivoMes([dia('M1', 30, { ENE: 20, REL: 10 }), dia('M1', 10, { ENE: 10 }), dia('M2', 10, { ENE: 6 })],
    [mes('M1', 100), mes('M2', 50), mes('M7', 7.5), mes('PPA', 50), { mes: '2026-02', ufv: 'M1', cortado_mwh: 9 }], G, '2026-03'), de = (u) => R.find((x) => x.ufv === u);
  confere('reparte pelo peso dos dias', de('M1').razoes_mwh, { ENE: 75, REL: 25 });
  confere('dia so em parte explicado', [de('M2').razoes_mwh, de('M2').sem_motivo_mwh], [{ ENE: 30 }, 20]);
  confere('usina sem dia nenhum', [de('M7'), de('ML').sem_motivo_mwh, de('ML').razoes_mwh], [undefined, 7.5, { ENE: 75, REL: 25 }]);
  confere('antes de mar/26', R.filter((x) => x.mes < '2026-03').length, 0);
  const T = motivoMes([dia('M1', 3, { ENE: 1, CNF: 1, REL: 1 })], [mes('M1', 100)], G, '2026-03')[0];
  confere('centavo de arredondamento', [Math.round(100 * tot(T.razoes_mwh)), T.sem_motivo_mwh], [10000, 0]);
  confere('mes sem corte', motivoMes([dia('M1', 0, { ENE: 0 })], [mes('M1', 0)], G, '2026-03')[0], { mes: '2026-05', ufv: 'M1', razoes_mwh: { ENE: 0 }, sem_motivo_mwh: 0 });
  return f;
}

(async () => {
  const j = await getJSON('executivo.json');
  const f = casosLib().concat(julga(j));
  const M = j.motivo_ufv || [];
  console.log('   motivo_ufv: ' + M.length + ' linhas · meses ' + [...new Set(M.map((x) => x.mes))].join(' ') + ' · corte diario com motivo: ' + (j.corte_diario_ufv || []).filter((r) => r.razoes_mwh).length);
  if (M.length) {
    const base = new Set(f);
    const planta = (nome, fn, espera) => { const P = JSON.parse(JSON.stringify(j)); fn(P); const nv = julga(P).filter((x) => !base.has(x));
      const ok = nv.some((x) => x.indexOf(espera) >= 0); console.log('   plantio (' + nome + '): ' + nv.length + ' achado(s)' + (ok ? '' : ' — NENHUM com "' + espera + '"'));
      if (!ok) f.push('plantio "' + nome + '" nao reprova pelo que plantou'); };
    const alvo = M.find((x) => x.ufv === 'M5' && x.razoes_mwh.ENE > 0);
    if (alvo) planta('ENE do M5 +10 MWh', (P) => { P.motivo_ufv.find((x) => x.mes === alvo.mes && x.ufv === 'M5').razoes_mwh.ENE += 10; }, 'PPA ' + alvo.mes + ' ENE');
    const semCnf = M.find((x) => x.ufv === 'M3' && !((j.serie.find((s) => s.mes === x.mes) || {}).razoes || {}).CNF);
    if (semCnf) planta('CNF que o conjunto nao teve', (P) => { P.motivo_ufv.find((x) => x.mes === semCnf.mes && x.ufv === 'M3').razoes_mwh.CNF = 5; }, 'M3 ' + semCnf.mes + ': motivo CNF');
    const dz = (j.corte_diario_ufv || []).filter((x) => x.cortado_mwh > 1 && tot(x.razoes_mwh) > 1).pop();
    const acha = (P) => P.corte_diario_ufv.find((x) => x.dia === dz.dia && x.ufv === dz.ufv).razoes_mwh;
    if (dz) { planta('motivo do dia zerado', (P) => { const o = acha(P); Object.keys(o).forEach((k) => { o[k] = 0; }); }, dz.ufv + ' ' + dz.dia + ': motivos somam 0.00');
      planta('motivo do dia 5 % maior', (P) => { const o = acha(P); Object.keys(o).forEach((k) => { o[k] *= 1.05; }); }, dz.ufv + ' ' + dz.dia + ': motivos somam'); }
    const doMes = (P, x) => P.motivo_ufv.find((y) => y.mes === x.mes && y.ufv === x.ufv), escala = (o, k) => Object.keys(o).forEach((z) => { o[z] *= k; });
    const mm = M.filter((x) => x.ufv === 'M3' && tot(x.razoes_mwh) > 1).pop();
    if (mm) planta('motivo do mes 20 % menor', (P) => escala(doMes(P, mm).razoes_mwh, 0.8), 'M3 ' + mm.mes + ': motivos do mes somam');
    const ms = M.find((x) => x.ufv === 'ML' && x.sem_motivo_mwh > 1);
    if (ms) planta('corte sem motivo apagado', (P) => { doMes(P, ms).sem_motivo_mwh = 0; }, 'ML ' + ms.mes + ': motivos do mes somam');
    const mt = M.filter((x) => /^M\d$/.test(x.ufv) && x.razoes_mwh.ENE > 100 && x.razoes_mwh.REL >= 0 && Math.abs(x.razoes_mwh.ENE - x.razoes_mwh.REL) > 100).pop();
    if (mt) planta('motivos do mes trocados entre si', (P) => { const o = doMes(P, mt).razoes_mwh; [o.ENE, o.REL] = [o.REL, o.ENE]; }, mt.ufv + ' ' + mt.mes + ' ENE:');
    planta('mes de fev/26', (P) => { P.motivo_ufv.push({ mes: '2026-02', ufv: 'M1', razoes_mwh: { ENE: 0 } }); }, 'M1 2026-02: mes antes');
  }
  if (f.length) { f.slice(0, 30).forEach((x) => console.error('REPROVADO: ' + x)); process.exit(1); }
  console.log('ensaio-motivo-ufv: TUDO PASSOU');
})().catch((e) => { console.error('ERRO: ' + (e && e.stack || e)); process.exit(1); });
