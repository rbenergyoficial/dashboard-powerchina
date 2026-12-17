# -*- coding: utf-8 -*-
"""Bloco `dx` do relatorio_desempenho.json: o que a barra de dias da pagina Desempenho mostra alem da energia, dia a dia, em todos os meses.
  pr, prc, disp por entidade: PR, PR corrigido pelo corte e disponibilidade dos inversores (%), das mesmas fontes do mes;
  pe por usina e Complexo: [CC, CC - CA, CA - medidor, contador do inversor - medidor, consumo proprio] em MWh (diferencas curtas: o arquivo fica leve),
  so no dia completo, com o criterio do vivo_mes;
  mo e pf do Complexo: por motivo da restricao [horas, MWh impedidos], e MWh impedidos por hora do dia;
  tr por transformador: [carga %, MVA, hora, oleo, enrolamento], temperatura so onde e fisicamente plausivel.
Prova: cada grandeza do dia, somada, tem de reproduzir o mes publicado. A que nao reproduz fica FORA daquele mes e vira aviso: a pagina mostra
traco nela e o relatorio do mes continua saindo. Dia sem fonte = nulo, nunca zero."""
import collections
from vivo_mes import motivo, f, U

r = lambda x, n=2: None if x is None else round(float(x), n)
K = ('e_cc', 'e_ca', 'e_conta', 'e_med', 'consumo_mwh')


def monta(le, P, meses, dia, hist, cap, grupos, ao, pcc):
    """P = per (periodos publicados); dia = energia por dia; hist = historico por mes; ao = ultimo dia inteiro do operador; pcc = potencia CC (MWp), a mesma do mes."""
    ENT = ['Complexo', 'PPA', 'ML'] + U; av = []; dx = {}
    prc, pru = le('pr.json'), le('pr_ufv.json')['entidades']; SG = {x['dia']: x for x in le('sg_disp_dia.json')['serie']}
    PE = {x['dia']: x for x in le('perdas_diario.json')['serie']}; TD = le('trafo_diario.json'); TS = {x['dia']: x for x in TD['serie']}
    PR = {e: {x['dia']: x for x in (prc['dias'] if e == 'Complexo' else pru[e]['dias'])} for e in ENT}
    ON = collections.defaultdict(list)
    for x in le('ons_restricao_all.json')['consolidado']: ON[x['ts'][:10]].append(x)
    HR = {}
    for x in le('trafo_5min.json')['serie']:
        d = TS.get(x['t'][:10])
        for t in TD['trafos']:
            if d and x.get(t + '_s') is not None and d.get(t + '_s_max') is not None and abs(x[t + '_s'] - d[t + '_s_max']) <= 0.011: HR.setdefault((t, x['t'][:10]), x['t'][11:16])

    def disp(x, e):
        if e == 'Complexo': return x.get('CX_disp_sol_pct')
        z = [(x.get(u + '_disp_sol_pct'), cap[u]) for u in (grupos[e] if e in grupos else [e])]; z = [y for y in z if y[0] is not None]
        return sum(a * b for a, b in z) / sum(b for _, b in z) if z else None

    def completo(k, e):
        x = PE.get(k); p = e + '_'
        if not x or any(x.get(p + c) is None for c in K + ('e_liq',)): return False
        return e == 'Complexo' or (x.get(p + 'n_cc') == x.get(p + 'n_placa') and x.get(p + 'n_conta') == x.get(p + 'n_placa'))

    def confere(m, q, e, a, b, tol):
        if a is None or b is None or abs(a - b) <= tol: return True
        av.append('%s %s %s: dias %.4f x mes %.4f' % (m, q, e, a, b)); return False

    for m in [x for x in meses if x in dia]:
        n = len(dia[m]['g']['Complexo']); ks = ['%s-%02d' % (m, i + 1) for i in range(n)]; o = {}; h = hist.get(m) or {}
        for e in ENT:
            V = P[m]['v'][e]; w = {}
            for q, campo in (('pr', 'pr_pct'), ('prc', 'pr_corrigido_pct')):
                L = [PR[e].get(k, {}).get(campo) if q == 'pr' or (ao and k <= ao) or m not in P or not P[m].get('aberto') else None for k in ks]
                z = [(x, PR[e][k].get('den_mwh') or pcc * PR[e][k]['h_kwh_m2']) for x, k in zip(L, ks) if x is not None]
                if z and (len(z) < n or confere(m, q, e, sum(a * b for a, b in z) / sum(b for _, b in z), V.get(q), 0.2)): w[q] = [r(x) for x in L]
            L = [disp(SG[k], e) if k in SG else None for k in ks]; z = [x for x in L if x is not None]
            if z and confere(m, 'disp', e, sum(z) / len(z), V.get('disp'), 0.01): w['disp'] = [r(x) for x in L]
            if w: o[e] = w
        pb = h.get('perdas')
        if pb:
            pe = {e: [[r(PE[k][e + '_' + c]) for c in K] if completo(k, e) else None for k in ks] for e in ['Complexo'] + U}; ok = True
            for e, L in pe.items():
                z = [x for x in L if x]; b = pb[e]
                if len(z) != b[0]: ok = False; av.append('%s perdas %s: %d dias completos x %d do mes' % (m, e, len(z), b[0])); break
                if not all([confere(m, 'perdas ' + K[j], e, sum(x[j] for x in z), b[j + 1], 0.06) for j in range(5)]): ok = False; break
            if ok: o['pe'] = {e: [[x[0], r(x[0] - x[1]), r(x[1] - x[3]), r(x[2] - x[3]), x[4]] if x else None for x in L] for e, L in pe.items()}
        if h.get('ons') and h['ons'].get('motivos'):
            mo, pf = {}, []; temE = h['ons'].get('perfil') is not None
            for i, k in enumerate(ks):
                xs = ON.get(k) or []; hh = [0.0] * 24
                if len(xs) != 48: pf.append(None); continue
                for x in xs:
                    if x['razao']:
                        v = max(0.0, f(x['gref']) - f(x['ger'])) * .5; c = mo.setdefault(motivo(x), [[0, 0.0] for _ in ks]); c[i][0] += .5; c[i][1] += v; hh[int(x['ts'][11:13])] += v
                pf.append([r(v, 1) for v in hh[5:19]] if sum(hh) else 0)
            M = {x['k']: x for x in h['ons']['motivos']}; tt = sum(y[1] for c in mo.values() for y in c)
            if set(M) == set(mo) and all(confere(m, 'horas por motivo', k, sum(y[0] for y in mo[k]), M[k]['h'], 0.01) for k in M) and (not temE or all(confere(m, 'parte por motivo', k, 100 * sum(y[1] for y in mo[k]) / tt, M[k]['parte'], 0.05) for k in M)):
                o['mo'] = {k: [[y[0], r(y[1], 1) if temE else None] if y[0] else 0 for y in c] for k, c in mo.items()}
                if temE: o['pf'] = pf
            else: av.append('%s motivos: %s x %s' % (m, sorted(mo), sorted(M)))
        tb = h.get('trafo')
        if tb:
            piso = TD['piso_de_plausibilidade_c']; tr = {}
            for t in tb:
                L = []
                for k in ks:
                    x = TS.get(k) or {}; a, b = x.get(t + '_t_oleo_max'), x.get(t + '_t_enrol_max'); q = tb[t]['oleo'] is not None and a is not None and b is not None and piso <= a <= b
                    L.append([r(x[t + '_carga_pct_max']), r(x[t + '_s_max'], 1), HR.get((t, k)), r(a, 1) if q else None, r(b, 1) if q else None] if x.get(t + '_s_max') is not None else None)
                if any(L) and confere(m, 'carga do transformador', t, max(x[0] for x in L if x), tb[t]['carga'], 0.02): tr[t] = L
            if tr: o['tr'] = tr
        if o: dx[m] = o
    return dx, av
