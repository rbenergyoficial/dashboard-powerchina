/*
 * lib-motivo-mes.js — o motivo do corte por mes, por usina e por contrato (corte-mes-motivo, 26/12/2026).
 *
 * A REGRA. O corte publicado da usina no mes (`serie_ufv[].cortado_mwh`) e repartido na proporcao dos motivos dos dias dela
 * (`corte_diario_ufv[].razoes_mwh`, todos os dias do mes, nao so a janela publicada). A soma dos motivos E o corte, ao centavo:
 * a sobra de arredondamento vai para o maior motivo. PPA e ML somam as usinas.
 *
 * O QUE NAO TEM MOTIVO. `sem_motivo_mwh` e a parte do corte que nenhum dia da usina explica. O caso real e o M7 de mar a
 * jun/26: o registro "M7" do operador ainda nao era o M7 (TAG_M7_OK, 17/07/2026) e o corte dele nesses meses e estimado. Sem dia
 * nenhum a usina nao tem linha, e o corte dela aparece no `sem_motivo_mwh` do contrato. Nunca se reparte pelo motivo das vizinhas.
 */
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const tot = (o) => Object.values(o).reduce((a, x) => a + x, 0);

function motivoMes(diario, serieUfv, grupos, desde) {
  const D = new Map();
  for (const l of diario) {
    const k = l.mes + '|' + l.ufv, d = D.get(k) || D.set(k, { rz: {}, corte: 0, n: 0 }).get(k);
    d.corte += l.cortado_mwh || 0; d.n++;
    for (const [z, x] of Object.entries(l.razoes_mwh || {})) d.rz[z] = (d.rz[z] || 0) + x;
  }
  const porMes = new Map();
  for (const s of serieUfv) if (/^M\d$/.test(s.ufv) && s.mes >= desde && s.cortado_mwh != null) (porMes.get(s.mes) || porMes.set(s.mes, new Map()).get(s.mes)).set(s.ufv, s.cortado_mwh);
  const out = [];
  for (const mes of [...porMes.keys()].sort()) {
    const C = porMes.get(mes), L = new Map();
    for (const u of [...C.keys()].sort()) {
      const corte = C.get(u), d = D.get(mes + '|' + u); if (!d) continue;
      const ks = Object.keys(d.rz), soma = tot(d.rz), cheio = soma > 0 && d.corte - soma <= 0.005 * d.n * (ks.length + 1);   // todo o corte dos dias tem motivo
      const base = cheio ? soma : d.corte, rz = Object.fromEntries(ks.map((k) => [k, base > 0 ? r2(corte * d.rz[k] / base) : 0]));
      if (cheio && corte > 0) { const m = ks.slice().sort((a, b) => rz[b] - rz[a])[0]; rz[m] = r2(rz[m] + r2(corte - tot(rz))); }
      L.set(u, { mes, ufv: u, razoes_mwh: rz, sem_motivo_mwh: r2(corte - tot(rz)) });
    }
    if (!L.size) continue;
    out.push(...L.values());
    for (const [g, membros] of Object.entries(grupos)) {
      const rz = {}; let sem = 0, n = 0;
      for (const u of membros) { const l = L.get(u);
        if (l) { n++; sem += l.sem_motivo_mwh; for (const [k, x] of Object.entries(l.razoes_mwh)) rz[k] = (rz[k] || 0) + x; } else sem += C.get(u) || 0; }
      if (n) out.push({ mes, ufv: g, razoes_mwh: Object.fromEntries(Object.entries(rz).map(([k, x]) => [k, r2(x)])), sem_motivo_mwh: r2(sem) });
    }
  }
  return out;
}
module.exports = { motivoMes };
