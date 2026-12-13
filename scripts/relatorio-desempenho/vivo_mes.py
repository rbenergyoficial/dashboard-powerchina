# -*- coding: utf-8 -*-
"""Historico do MES EM CURSO para as abas ONS, Perdas e Ativos do Relatorio de Desempenho, no mesmo formato dos meses fechados
(base congelada, bloco hist). Cada grandeza ate o ultimo dia da SUA fonte. As contas sao as do Relatorio de Desempenho mensal:
  perdas: cascata CC -> CA -> contador do inversor -> medidor -> consumo proprio, so nos dias completos de cada entidade;
  demanda: pico diario em 15 min contra o MUST contratado; trocas: pela data da substituicao;
  transformadores: maior potencia aparente no 230 kV contra a ONAF2 de placa, temperatura so onde e fisicamente plausivel;
  ONS: registro do conjunto de 30 em 30 min, horas e motivos da restricao, energia impedida por hora.
SAGER e documentos nao tem fonte publicada no conteiner: ficam para o documento do mes (codigo em 'sem')."""
import re, calendar, collections

U = ['M%d' % i for i in range(1, 10)]
f = lambda s: float(s) if s not in ('', None) else 0.0
r2 = lambda x: None if x is None else round(float(x), 2)


class Falta(Exception):
    pass


def tag(s):      # a mesma etiqueta do documento: Mauriti 1 e M10 no campo
    m = re.match(r'M(\d+)/TS0*(\d+)/INV(\d+)', s)
    return ('M10' if m.group(1) == '1' else 'M%02d' % int(m.group(1))) + '-TS%s-INV%02d' % (m.group(2), int(m.group(3))) if m else s


def motivo(x):
    z = (x['dsc'] or '').upper().split('PREVENINDO')[0]      # so a linha controlada; a que se previne perder tambem vem citada no texto
    return 'freq' if 'FREQU' in z else 'lt' if 'MAURITI II / MILAGRES' in z else 'ineq' if 'CONJUNTO FOTOVOLTAICO MAURITI' in z else 'ext' if x['razao'] == 'REL' else 'rede'


def perdas(le, dias, grupos):
    S = {x['dia']: x for x in le('perdas_diario.json')['serie'] if dias and dias[0] <= x['dia'] <= dias[-1]}
    K = ('e_cc', 'e_ca', 'e_conta', 'e_med', 'consumo_mwh', 'e_liq')
    def soma(pref, ds):
        for d in ds:
            kb = 'e_bruto' if S[d].get(pref + 'e_bruto') is not None else 'e_med'
            if abs(S[d][pref + kb] - S[d][pref + 'consumo_mwh'] - S[d][pref + 'e_liq']) > 0.0151: raise Falta('perdas %s %s: bruto - consumo != liquida' % (pref, d))
        return [len(ds)] + [r2(sum(S[d][pref + k] for d in ds)) for k in ('e_cc', 'e_ca', 'e_conta', 'e_med', 'consumo_mwh')]
    dcx = [d for d in dias if d in S and all(S[d].get('Complexo_' + k) is not None for k in K)]
    if not dcx: return None, 'h_perdas', None
    o = {'Complexo': soma('Complexo_', dcx)}
    for u in U:
        du = [d for d in dias if d in S and all(S[d].get(u + '_' + k) is not None for k in K)
              and S[d].get(u + '_n_cc') == S[d].get(u + '_n_placa') and S[d].get(u + '_n_conta') == S[d].get(u + '_n_placa')]
        if not du: return None, 'h_perdas', None
        o[u] = soma(u + '_', du)
    for k in ('e_med', 'e_liq'):
        if abs(sum(S[d][u + '_' + k] for d in dcx for u in U) - sum(S[d]['Complexo_' + k] for d in dcx)) > 0.01 * 9 * len(dcx): raise Falta('perdas: usinas x Complexo (%s)' % k)
    for g, us in grupos.items(): o[g] = [min(o[u][0] for u in us)] + [round(sum(o[u][i] for u in us), 2) for i in range(1, 6)]
    return o, None, max(dcx)


def demanda(le, dias, todos):
    m = le('must_diario.json'); L = [x for x in m['serie'] if dias and dias[0] <= x['dia'] <= dias[-1] and not x.get('parcial') and x.get('pct_must') is not None]
    MU = {(x['parque'], x['dia']): x for x in L}; o = {}
    for p in ['Complexo'] + U:
        lp = [x for x in L if x['parque'] == p]
        if len(lp) != len(dias): raise Falta('demanda: %s com %d de %d dias' % (p, len(lp), len(dias)))
        mx = max(lp, key=lambda x: x['pct_must'])
        o[p] = dict(d=[r2(MU[(p, d)]['pct_must']) if (p, d) in MU else None for d in todos], mw=mx['pico_mw'], dia=mx['dia'], hora=mx['pico_hora'], contrato=m['contratos'][p])
    lc = [x for x in L if x['parque'] == 'Complexo']
    o['Complexo'].update(acima100=len([x for x in lc if x['pct_must'] > 100]), acima98=len([x for x in lc if x['pct_must'] > 98]), ultrapassagens=len([x for x in L if x['pct_must'] > 100]))
    return o


def trocas(le, ini, fim, mes):
    fatos = le('inversores.json')['p1']['fatos']; dt_ = lambda x: x.get('troca') or x.get('data') or ''
    tr = sorted([x for x in fatos if ini <= dt_(x)[:10] <= fim], key=dt_); tm = collections.Counter(dt_(x)[:7] for x in fatos)
    a, k = int(mes[:4]), int(mes[5:]); ul = ['%04d-%02d' % ((a * 12 + k - 1 - i) // 12, (a * 12 + k - 1 - i) % 12 + 1) for i in range(12)]
    return dict(lista=[[dt_(x)[:10], tag(x['local']), x['parque'], x['modo']] for x in tr], termicas=len([x for x in tr if str(x.get('termico', '')).lower().startswith('t')]),
                media12=round(sum(tm[x] for x in ul) / 12 + 1e-9, 1))


def trafos(le, dias):
    t = le('trafo_diario.json'); t5 = le('trafo_5min.json'); S = {x['dia']: x for x in t['serie'] if dias and dias[0] <= x['dia'] <= dias[-1]}
    piso = t['piso_de_plausibilidade_c']; ref = t['placa']['potencia_at_mva']['onaf2']; o = {}
    for tr in t['trafos']:
        dd = [S[d] for d in sorted(S) if S[d].get(tr + '_s_max') is not None]
        if not dd: o[tr] = dict(carga=None, mva=None, dia=None, hora=None, oleo=None, enrol=None, plaus=0, com_dado=0); continue
        mx = max(dd, key=lambda x: x[tr + '_s_max'])
        if abs(100 * mx[tr + '_s_max'] / ref - mx[tr + '_carga_pct_max']) > 0.011: raise Falta('transformador %s: carga x S/ONAF2' % tr)
        hora = [x['t'][11:16] for x in t5['serie'] if x['t'][:10] == mx['dia'] and x.get(tr + '_s') is not None and abs(x[tr + '_s'] - mx[tr + '_s_max']) <= 0.011]
        Sd = [x for x in t['serie'] if dias[0] <= x['dia'] <= dias[-1]]
        ok = [(x[tr + '_t_oleo_max'], x[tr + '_t_enrol_max'], x['dia']) for x in Sd if x.get(tr + '_t_oleo_max') is not None and x.get(tr + '_t_enrol_max') is not None
              and x[tr + '_t_oleo_max'] >= piso and x[tr + '_t_enrol_max'] >= x[tr + '_t_oleo_max']]
        tp = len(ok) >= 2
        o[tr] = dict(carga=mx[tr + '_carga_pct_max'], mva=mx[tr + '_s_max'], dia=mx['dia'], hora=hora[0] if hora else None,
                     oleo=max(z[0] for z in ok) if tp else None, enrol=max(z[1] for z in ok) if tp else None, plaus=len(ok), com_dado=len(Sd))
    return o


def ons(le, todos, ao):
    ON = collections.defaultdict(list)
    for x in le('ons_restricao_all.json')['consolidado']:
        if x['ts'][:7] == todos[0][:7]: ON[x['ts'][:10]].append(x)
    mh, mw, pf = collections.Counter(), collections.Counter(), [0.0] * 24; ver, hrs, dsp = [], [], []
    dentro = [d for d in todos if ao and d <= ao]
    if any(len(ON[d]) != 48 for d in dentro): raise Falta('ONS: dia do operador sem as 48 meias horas')
    for d in todos:
        xs = ON[d]
        if d not in dentro: ver.append(None); hrs.append(None); dsp.append(None); continue
        ver.append(r2(sum(f(x['ger']) for x in xs) * .5)); dsp.append(r2(sum(f(x['disp']) for x in xs if 6 <= int(x['ts'][11:13]) < 18) / 24))
        rs = [x for x in xs if x['razao']]; hrs.append(len(rs) / 2)
        for x in rs: v = max(0.0, f(x['gref']) - f(x['ger'])) * .5; mh[motivo(x)] += .5; mw[motivo(x)] += v; pf[int(x['ts'][11:13])] += v
    tot = sum(mw.values()); th = sum(mh.values())
    if not dentro: hrs = None      # nenhum dia do operador no mes ainda
    return dict(dias_restr=len([h for h in hrs or [] if h]), verificada=ver, impedida=None, horas=hrs, disp_dia=dsp, cheio_mw=r2(max((f(x['disp']) for d in dentro for x in ON[d]), default=None)) if dentro else None,
                perfil=[round(100 * x / tot, 4) for x in pf] if tot else None,
                motivos=[dict(k=k, h=v, parte=round(100 * mw[k] / tot, 4) if tot else None, parte_h=round(100 * v / th, 4)) for k, v in sorted(mh.items(), key=lambda kv: -kv[1])])


def mes(le, M, fim, ao, hoje, grupos):
    """M = mes em curso; fim = ultimo dia completo da medicao; ao = ultimo dia inteiro do operador; hoje = dia da usina."""
    nd = calendar.monthrange(int(M[:4]), int(M[5:]))[1]; todos = ['%s-%02d' % (M, d) for d in range(1, nd + 1)]; dias = [d for d in todos if d <= fim]
    h = dict(sem={'sager': 'h_sager_rd', 'docs': 'h_docs_rd'}, sager=None, docs=None)
    h['perdas'], sp, pa = perdas(le, dias, grupos)
    if sp: h['sem']['perdas'] = sp
    h['must'] = demanda(le, dias, todos); h['trocas'] = trocas(le, todos[0], min(hoje, todos[-1]), M); h['trafo'] = trafos(le, dias); h['ons'] = ons(le, todos, ao)
    h['ate'] = dict(perdas=pa, must=fim, trafo=fim, trocas=min(hoje, todos[-1]))
    return h
