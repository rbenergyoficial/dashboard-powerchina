# -*- coding: utf-8 -*-
"""relatorio_desempenho_pr.json: o que a secao PR da pagina Desempenho le quando e aberta. Uso: python pr_secao.py <pasta com as entradas>
  e  por entidade e dia: energia injetada, referencia (potencia CC x irradiacao no plano) e energia impedida, em MWh. O PR sai da divisao; periodo = soma das energias.
  p  por entidade e dia: energia na entrada (cc) e na saida (ca) dos inversores, so com todas as usinas da entidade medidas.
  hc o Complexo de meia em meia hora (injetada, irradiancia, impedida); hu cada usina de hora em hora (energia e irradiancia).
Prova: os dias, somados, reproduzem todo mes publicado de PR e de PR sem o corte, em todas as entidades. Nao reproduziu: nada e gravado e vale o arquivo anterior.
Dia sem fonte = nulo, nunca zero."""
import sys, os, json, datetime as dt

US = ['M%d' % i for i in range(1, 10)]; TOL = 0.05; I0, I1 = 10, 37; H0, H1 = 5, 18
r = lambda x, d=1: None if x is None else round(x, d)


class Falha(Exception): pass


def monta(le):
    P, U, H, PE, HU, I6 = [le(n) for n in ('pr.json', 'pr_ufv.json', 'pr_hora.json', 'perdas_diario.json', 'hora_ufv.json', 'irr_60min.json')]
    G, PL, PC = U['grupos'], U['placa_mwp'], P['p_cc_mwp']
    if not P['dias'] or set(PL) < set(US): raise Falha('entrada sem dias ou sem a potencia das nove usinas')
    if abs(sum(PL[u] for u in US) - PC) > 0.05: raise Falha('potencia das nove usinas difere da do Complexo')
    d0, d1 = min(x['dia'] for x in P['dias']), max(x['dia'] for x in P['dias']); D = []; a = dt.date.fromisoformat(d0)
    while a.isoformat() <= d1: D.append(a.isoformat()); a += dt.timedelta(1)
    T = {'Complexo': {x['dia']: dict(x, den_mwh=None if x.get('h_kwh_m2') is None else PC * x['h_kwh_m2']) for x in P['dias']}}
    for e, v in U['entidades'].items(): T[e] = {x['dia']: x for x in v['dias']}
    if set(T) != {'Complexo', *G, *US}: raise Falha('entidades: %s' % sorted(T))
    E, V = {}, {}
    for e, t in T.items():
        o = E[e] = {'inj': [], 'den': [], 'imp': []}
        for k in D:
            x = t.get(k) or {}; ok = x.get('pr_pct') is not None and x.get('inj_mwh') is not None and (x.get('den_mwh') or 0) > 0
            o['inj'].append(r(x['inj_mwh'], 2) if ok else None); o['den'].append(r(x['den_mwh'], 2) if ok else None)
            o['imp'].append(r(x['impedida_mwh'], 2) if ok and x.get('pr_corrigido_pct') is not None and x.get('impedida_mwh') is not None else None)
    pd = {x['dia']: x for x in PE['serie']}
    for e in T:
        ms = US if e == 'Complexo' else G.get(e, [e]); o = V[e] = {'cc': [], 'ca': []}
        for k in D:
            p = pd.get(k) or {}; ok = all(p.get(u + '_e_cc') is not None and p.get(u + '_e_ca') is not None for u in ms)
            for q in ('cc', 'ca'): o[q].append(r(sum(p[u + '_e_' + q] for u in ms)) if ok else None)
    n = 0
    for e in T:
        for m in (P['meses'] if e == 'Complexo' else U['entidades'][e]['meses']):
            ix = [i for i, k in enumerate(D) if k[:7] == m['mes']]; o = E[e]
            for campo, q in (('pr_pct', 'inj'), ('pr_corrigido_pct', 'imp')):
                z = [i for i in ix if o[q][i] is not None]
                if m.get(campo) is None: continue
                if not z: raise Falha('%s %s: mes publicado sem nenhum dia' % (e, m['mes']))
                v = 100 * sum(o['inj'][i] + (o['imp'][i] if q == 'imp' else 0) for i in z) / sum(o['den'][i] for i in z); n += 1
                if abs(v - m[campo]) > TOL: raise Falha('%s %s %s: dias %.3f x mes %.3f' % (e, m['mes'], campo, v, m[campo]))
    if not n: raise Falha('nenhum mes conferido')
    hc = {'desde': H['desde'], 'i0': I0, 'den': PC / 2000, 'inj': {}, 'irr': {}, 'imp': {}}
    for x in H['dias']:
        if len(x['inj']) != 48 or len(x['irr']) != 48 or (x.get('imp') and len(x['imp']) != 48): raise Falha('dia sem as 48 meias horas: ' + x['dia'])
        hc['inj'][x['dia']] = [r(v) for v in x['inj'][I0:I1]]; hc['irr'][x['dia']] = [None if v is None else round(v) for v in x['irr'][I0:I1]]
        if x.get('imp'): hc['imp'][x['dia']] = [r(v) for v in x['imp'][I0:I1]]
    IR = {(x['t'][:10], int(x['t'][11:13])): x for x in I6['serie']}; EN = {(x['dia'], x['ufv'], x['h']): x['mwh'] for x in HU['horas']}; HS = range(H0, H1 + 1)
    hu = {'h0': H0, 'placa': {u: PL[u] for u in US}, 'e': {}, 'w': {}}
    for k in HU['dias']:
        if k > d1: continue
        hu['e'][k] = {u: [None if EN.get((k, u, h)) is None else r(max(0, EN[(k, u, h)])) for h in HS] for u in US}
        hu['w'][k] = {u: [None if (IR.get((k, h)) or {}).get(u) is None else round(IR[(k, h)][u]) for h in HS] for u in US}
    return {'esquema': 1, 'gerado_em': P['gerado_em'], 'dias': [d0, d1], 'placa': dict({u: PL[u] for u in US}, Complexo=PC, **{g: sum(PL[u] for u in G[g]) for g in G}), 'e': E, 'p': V, 'hc': hc, 'hu': hu}, n


if __name__ == '__main__':
    pasta = sys.argv[1]
    try: J, n = monta(lambda a: json.loads(open(os.path.join(pasta, a), 'rb').read().decode('utf-8-sig')))
    except Exception as e: print('::error::secao PR do relatorio de desempenho: %s %s (nada gravado; vale o arquivo anterior)' % (type(e).__name__, e)); sys.exit(1)
    b = json.dumps(J, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8'); open(os.path.join(pasta, 'relatorio_desempenho_pr.json'), 'wb').write(b)
    print('ok relatorio_desempenho_pr.json · %d bytes · %s a %s · %d meses conferidos' % (len(b), J['dias'][0], J['dias'][1], n))
