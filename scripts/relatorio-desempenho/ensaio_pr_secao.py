# -*- coding: utf-8 -*-
"""Ensaio da secao PR: entradas inventadas, sem rede. Cada defeito plantado tem de ser recusado (ou virar nulo), nunca publicado."""
import copy, sys, os, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import pr_secao as S
US = S.US; G = {'PPA': ['M2', 'M3', 'M4', 'M5', 'M6', 'M8'], 'ML': ['M1', 'M7', 'M9']}; PL = {u: 40.0 + i for i, u in enumerate(US)}; PC = sum(PL.values())
DS = [(dt.date(2026, 1, 20) + dt.timedelta(i)).isoformat() for i in range(25)]; n = ruim = 0


def ok(nome, v):
    global n, ruim
    n += 1; ruim += not v; print('  [%s] %s' % ('ok' if v else 'X', nome))


def base():
    def dia(k, j, ms, c):
        h = 5 + j % 4; den = sum(PL[u] for u in ms) * h; imp = None if j < 3 else den * .05; inj = den * (.7 + j * .002)
        return {'dia': k, 'h_kwh_m2': h, 'den_mwh': den, 'inj_mwh': inj, 'impedida_mwh': imp, 'pr_pct': 100 * inj / den, 'pr_corrigido_pct': None if imp is None else 100 * (inj + imp) / den}
    def ent(ms, c=False):
        d = [dia(k, j, ms, c) for j, k in enumerate(DS)]; M = []
        for m in ('2026-01', '2026-02'):
            x = [y for y in d if y['dia'][:7] == m]; z = [y for y in x if y['impedida_mwh'] is not None]
            M.append({'mes': m, 'pr_pct': round(100 * sum(y['inj_mwh'] for y in x) / sum(y['den_mwh'] for y in x), 2), 'pr_corrigido_pct': round(100 * sum(y['inj_mwh'] + y['impedida_mwh'] for y in z) / sum(y['den_mwh'] for y in z), 2)})
        return {'dias': d, 'meses': M}
    c = ent(US, True); [x.pop('den_mwh') for x in c['dias']]
    return {'pr.json': dict(c, p_cc_mwp=PC, gerado_em='2026-02-14T03:00Z'), 'pr_ufv.json': {'grupos': G, 'placa_mwp': PL, 'entidades': dict({g: ent(v) for g, v in G.items()}, **{u: ent([u]) for u in US})},
            'pr_hora.json': {'desde': DS[5], 'dias': [{'dia': k, 'inj': [1.0] * 48, 'irr': [500.4] * 48, 'imp': [0.5] * 48 if k != DS[-1] else None} for k in DS[5:]]},
            'perdas_diario.json': {'serie': [dict({'dia': k}, **{u + '_e_' + q: v for u in US for q, v in (('cc', 10.0), ('ca', 9.8))}) for k in DS]},
            'hora_ufv.json': {'dias': DS[-3:] + ['2026-02-14'], 'horas': [{'dia': k, 'ufv': u, 'h': h, 'mwh': -0.2 if h == 5 else 3.0} for k in DS[-3:] for u in US for h in range(24)]},
            'irr_60min.json': {'serie': [dict({'t': '%s %02d:00' % (k, h)}, **{u: 600.2 for u in US}) for k in DS[-3:] for h in range(24)]}}


roda = lambda B: S.monta(lambda a: B[a])
def recusa(nome, f, trecho):
    B = copy.deepcopy(base()); f(B)
    try: roda(B); ok(nome + ' (passou sem recusa)', False)
    except S.Falha as e: ok(nome, trecho in str(e))


B = base(); J, q = roda(B)
ok('os dois meses conferidos nas doze entidades, com e sem o corte', q == 48)
ok('dias em sequencia, uma posicao por dia em toda serie', all(len(v) == 25 for o in (J['e'], J['p']) for e in o.values() for v in e.values()))
ok('corte nao apurado fica nulo, nunca zero', J['e']['M1']['imp'][:3] == [None] * 3 and J['e']['M1']['imp'][3] > 0 and J['e']['Complexo']['imp'][0] is None)
ok('grupo soma as suas usinas na entrada dos inversores', J['p']['PPA']['cc'][0] == 60 and J['p']['ML']['ca'][0] == 29.4 and J['p']['Complexo']['cc'][0] == 90)
ok('meia hora do Complexo no recorte do dia claro; dia sem apuracao fica fora do corte', len(J['hc']['inj'][DS[5]]) == 27 and DS[-1] in J['hc']['inj'] and DS[-1] not in J['hc']['imp'])
ok('hora negativa vira zero e dia depois do ultimo PR nao entra', J['hu']['e'][DS[-1]]['M1'][0] == 0 and '2026-02-14' not in J['hu']['e'])
ok('potencia dos grupos', abs(J['placa']['PPA'] + J['placa']['ML'] - PC) < 1e-9)
B = base(); del B['pr_ufv.json']['entidades']['M4']['dias'][10]; B['pr_ufv.json']['entidades']['M4']['meses'] = []; J, _ = roda(B); ok('dia ausente vira nulo no lugar dele', J['e']['M4']['inj'][10] is None and J['e']['M4']['inj'][11] is not None and len(J['e']['M4']['inj']) == 25)
B = base(); B['perdas_diario.json']['serie'][7]['M2_e_cc'] = None; J, _ = roda(B); ok('usina sem inversor medido: nulo nela, no grupo e no Complexo, e so', J['p']['M2']['cc'][7] is J['p']['PPA']['cc'][7] is J['p']['Complexo']['cc'][7] is None and J['p']['ML']['cc'][7] == 30)
B = base(); B['irr_60min.json']['serie'] = B['irr_60min.json']['serie'][:-12]; J, _ = roda(B); ok('hora sem irradiancia fica nula', J['hu']['w'][DS[-1]]['M1'][-1] is None and J['hu']['w'][DS[-1]]['M1'][0] == 600)
recusa('plantado: energia de um dia trocada', lambda B: B['pr_ufv.json']['entidades']['M7']['dias'][15].update(inj_mwh=1.0), 'M7')
recusa('plantado: corte de um dia trocado', lambda B: B['pr.json']['dias'][15].update(impedida_mwh=900.0), 'pr_corrigido_pct')
recusa('plantado: potencia trocada numa usina', lambda B: B['pr_ufv.json']['placa_mwp'].update(M1=44.0), 'potencia')
recusa('plantado: entidade que some', lambda B: B['pr_ufv.json']['entidades'].pop('M9'), 'entidades')
recusa('plantado: dia com 47 meias horas', lambda B: B['pr_hora.json']['dias'][0].update(inj=[1.0] * 47), '48')
recusa('plantado: mes publicado sem os dias dele', lambda B: B['pr_ufv.json']['entidades']['M2'].update(dias=[x for x in B['pr_ufv.json']['entidades']['M2']['dias'] if x['dia'] < '2026-02']), 'sem nenhum dia')
recusa('plantado: nenhum dia', lambda B: B['pr.json'].update(dias=[]), 'sem dias')
def semmes(B):
    B['pr.json']['meses'] = []; [v.update(meses=[]) for v in B['pr_ufv.json']['entidades'].values()]
recusa('plantado: nenhum mes para conferir', semmes, 'nenhum mes')
print('ensaio da secao PR: %d casos, %d falha(s)' % (n, ruim)); sys.exit(1 if ruim else 0)
