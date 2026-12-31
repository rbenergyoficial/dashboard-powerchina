'use strict';
/* ensaio-dia-incompleto.js — o dia que a medicao guardou pela metade nao sai como dia fechado (PROMOVER dia-incompleto-fora).
 *
 * POR QUE EXISTE. Em 31/12/2026 o executivo publicou 30/12 fechado com 1.781,62 MWh: 175 das 288 leituras, contra 2.175,8 MWh do ONS.
 *   --lib      a regra, com casos forjados. PLANTIO: a regra antiga (todo dia entra) reprova.
 *   --produto  o blob publicado contra o way2_daily: dia pela metade sem a liquidada esta em `medicao_incompleta` e sem energia nas 12
 *              entidades. PLANTIO: o valor lido devolvido a linha do Complexo reprova.
 * Le `dados` pela lib-le-dados, ou BASE_DADOS=<pasta local>. */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const DI = require('./lib-dia-incompleto'), LD = require('./lib-le-dados');
const morre = (m) => { console.error('ENSAIO REPROVOU: ' + m); process.exit(1); };

function lib(separa) {
  const D = [{ dia: '2024-07-02', completo: false, slots: 0, ene_liq_mwh: 0 }, { dia: '2026-12-28', completo: true, slots: 288, ene_liq_mwh: 1979 },
    { dia: '2026-12-29', completo: false, slots: 200, ene_liq_mwh: 2160, liq_fonte: 'EneatLiquida' },
    { dia: '2026-12-30', completo: false, slots: 175, ene_liq_mwh: 1781.62 }, { dia: '2026-12-31', completo: false, slots: 90, ene_liq_mwh: 400, parcial: 1 }];
  const r = separa(D), f = [];
  if (r.dias.map((x) => x.dia).join() !== '2024-07-02,2026-12-28,2026-12-29,2026-12-31') f.push('dias nas contas: ' + r.dias.map((x) => x.dia).join());
  if (JSON.stringify(r.fora) !== '[{"dia":"2026-12-30","leituras":175,"lido_mwh":1781.62}]') f.push('fora: ' + JSON.stringify(r.fora));
  return f;
}

function produto(ex, w2) {
  const f = [], fora = new Set((ex.medicao_incompleta || []).map((x) => x.dia)), L = {};
  if (!Array.isArray(ex.medicao_incompleta)) f.push('sem o campo medicao_incompleta');
  ex.serie_dia_ufv.forEach((x) => { (L[x.dia] || (L[x.dia] = {}))[x.ufv] = x.liq_mwh; });
  fora.forEach((d) => { const c = Object.keys(L[d] || {}).filter((u) => L[d][u] != null); if (c.length) f.push(d + ' fora das contas, mas com energia em ' + c.join(', ')); });
  w2.dias.filter((x) => x.completo === false && x.dia >= DI.DESDE && L[x.dia] && !fora.has(x.dia)).forEach((x) => {
    const v = L[x.dia].Complexo; if (v != null && Math.abs(v - x.ene_liq_mwh) < 0.5) f.push(x.dia + ' saiu fechado com ' + v + ' MWh de ' + x.slots + ' leituras'); });
  return f;
}

async function le(nome) {
  const B = process.env.BASE_DADOS;
  if (!B) return LD.json('https://rbenergydata.blob.core.windows.net/dados/' + nome);
  const b = fs.readFileSync(path.join(B, nome));
  return JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8').replace(/^\uFEFF/, ''));
}

(async () => {
  if (!process.argv.includes('--produto')) {
    const f = lib(DI.separa); if (f.length) morre(f.join(' · '));
    if (!lib((d) => ({ dias: d, fora: [] })).length) morre('o plantio (a regra antiga) passou');
    console.log('ok: a regra separa o dia pela metade; a regra antiga reprova'); return;
  }
  const ex = await le('executivo.json'), w2 = await le('way2_daily.json');
  if (!ex || !w2) morre('sem executivo.json ou way2_daily.json');
  const f = produto(ex, w2); if (f.length) morre(f.join(' · '));
  /* plantio sobre um dia forjado, para valer tambem quando nao ha dia pela metade */
  const P = { medicao_incompleta: [], serie_dia_ufv: [{ dia: '2026-12-30', ufv: 'Complexo', liq_mwh: 1781.62 }] };
  if (!produto(P, { dias: [{ dia: '2026-12-30', completo: false, slots: 175, ene_liq_mwh: 1781.616 }] }).length) morre('o plantio passou');
  console.log('ok: ' + (ex.medicao_incompleta.length ? 'fora das contas: ' + ex.medicao_incompleta.map((x) => x.dia).join(', ') : 'nenhum dia pela metade'));
})().catch((e) => { console.error(e.message); process.exit(1); });
