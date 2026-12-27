# -*- coding: utf-8 -*-
"""Ensaio do relatorio_desempenho.json: dado SINTETICO, sem rede. Regras, virada de ano e defeitos plantados (no dado, no gerador e no historico do mes em curso).
uso: python3 scripts/relatorio-desempenho/ensaio.py"""
import os, sys, copy, calendar, datetime as dt
AQUI = os.path.dirname(os.path.abspath(__file__)); FONTE = open(os.path.join(AQUI, 'gera.py'), encoding='utf-8').read()
U = ['M%d' % i for i in range(1, 10)]; G = {'PPA': ['M2', 'M3', 'M4', 'M5', 'M6', 'M8'], 'ML': ['M1', 'M7', 'M9']}; ENT = ['Complexo', 'PPA', 'ML'] + U
MEMB = {'Complexo': U, **G, **{u: [u] for u in U}}; nd = lambda m: calendar.monthrange(int(m[:4]), int(m[5:]))[1]
MS = ['2025-%02d' % i for i in range(9, 13)] + ['2026-%02d' % i for i in range(1, 12)]


def carrega(fonte):
    g = {'__name__': 'ensaio', '__file__': os.path.join(AQUI, 'gera.py')}; exec(compile(fonte, 'gera.py', 'exec'), g); return g


def mundo(hoje, ons, med=None, ons_hora='23:30'):
    """hoje = data do relogio da usina; ons = ultimo dia do operador; med = ultimo dia da medicao (padrao: ontem, e hoje parcial)"""
    cap = {u: 10.0 + i for i, u in enumerate(U)}; mens = {}
    for e in ENT:
        n = len(MEMB[e]); mens[e] = {}
        for m in MS:
            c = m >= '2026-03'
            mens[e][m] = dict(entregue=1000.0 * n, meta=900.0 * n, horas=24 * nd(m), imp=100.0 * n if c else None, poss=1100.0 * n if c else None, p50=1500.0 * n if e == 'Complexo' and m >= '2025-12' else None,
                              hr=10.0 if e == 'Complexo' else None, trocas=n, must=[90.0, m + '-10'] if e not in G else None, pr=[600.0 * n, 1000.0 * n] if m >= '2025-12' else None,
                              prc=[700.0 * n, 1000.0 * n] if c else None, disp=[99.0 * 30, 30] if m >= '2026-04' else None)
    base = dict(esquema=1, ult='2026-11', retrato='x', meses=MS, usinas=U, grupos=G, cap={e: sum(cap[u] for u in MEMB[e]) for e in ENT}, gf={e: 4.0 * len(MEMB[e]) for e in ENT}, cap_usina=cap,
                p50_mes={str(i): 3100.0 for i in range(1, 13)}, p_cc_mwp=900.0, rd={'2026-11': dict(n='0210', emissao='2026-12-02'), '2026T3': dict(n='0080', emissao='2026-10-20')}, mensal=mens, dia={}, confere={})
    ex = dict(atualizado=hoje + 'T15:00:00.000Z', conjunto_ate='%s %s:00' % (ons, ons_hora), serie_dia_ufv=[], corte_diario_ufv=[], serie_ufv=[])
    W = {'relatorio_desempenho_base.json': base, 'executivo.json': ex, 'pr.json': dict(dias=[]), 'pr_ufv.json': dict(entidades={e: dict(dias=[]) for e in ENT}), 'sg_disp_dia.json': dict(serie=[]),
         'must_diario.json': dict(serie=[], contratos={p: 40.0 for p in ['Complexo'] + U}),
         'inversores.json': dict(p1=dict(fatos=[dict(parque='M3', troca='2026-12-02', data='2026-12-01', local='M3/TS01/INV02', modo='a', termico='nao'), dict(parque='M4', troca=hoje, data=hoje, local='M4/TS02/INV05', modo='b', termico='termico'),
                                                dict(parque='M6', troca='2026-12-20', data='2026-12-20', local='M6/TS01/INV03', modo='a', termico='nao'),
                                                dict(parque='M5', troca='2027-02-09', data='2027-02-09', local='M5/TS01/INV01', modo='a', termico='nao')])),
         'perdas_diario.json': dict(serie=[]), 'trafo_diario.json': dict(trafos=['04T1'], piso_de_plausibilidade_c=30.0, placa=dict(potencia_at_mva=dict(onaf2=200.0)), serie=[]),
         'trafo_5min.json': dict(serie=[]), 'ons_restricao_all.json': dict(consolidado=[])}
    d = dt.date(2026, 11, 1); H = dt.date.fromisoformat(hoje); med = med or (H - dt.timedelta(days=1)).isoformat(); pot = {}
    while d <= H:
        k = d.isoformat(); d += dt.timedelta(days=1)
        for e in ENT:
            n = len(MEMB[e]); ex['serie_dia_ufv'].append(dict(ufv=e, dia=k, mes=k[:7], liq_mwh=(50.0 * n if k <= med else 7.0 * n if k == hoje else None), **(dict(parcial=1, ate='09:50', liq_corte='09:40') if k == hoje else {})))
            if e not in G: W['must_diario.json']['serie'].append(dict(parque=e, dia=k, pct_must=80.0 if k < hoje else 99.0, parcial=True if k == hoje else None, pico_mw=32.0, pico_hora='11:15'))
            x = dict(dia=k, inj_mwh=50.0 * n, pr_pct=50.0, pr_corrigido_pct=60.0, impedida_mwh=10.0 * n)
            if e == 'Complexo': W['pr.json']['dias'].append(dict(x, h_kwh_m2=1.0))
            else: W['pr_ufv.json']['entidades'][e]['dias'].append(dict(x, den_mwh=100.0 * n))
        W['sg_disp_dia.json']['serie'].append(dict({u + '_disp_sol_pct': 99.5 for u in U}, dia=k, CX_disp_sol_pct=99.5))
        if k < hoje:
            W['trafo_diario.json']['serie'].append({'dia': k, '04T1_s_max': 100.0 + (k == '2026-12-03'), '04T1_carga_pct_max': 50.0 + 0.5 * (k == '2026-12-03'), '04T1_t_oleo_max': 40.0, '04T1_t_enrol_max': 45.0 + (k == '2026-12-02')})
            W['trafo_5min.json']['serie'].append({'t': k + 'T13:20:00', '04T1_s': 100.0 + (k == '2026-12-03')})
        if k <= ons:
            for j in range(48): W['ons_restricao_all.json']['consolidado'].append(dict(ts='%s %02d:%02d:00' % (k, j // 2, 30 * (j % 2)), ger='100', disp='300', gref='100', razao='', dsc=''))
        if k <= ons:
            for u in U: ex['corte_diario_ufv'].append(dict(ufv=u, dia=k, mes=k[:7], cortado_mwh=10.0, potencial_mwh=60.0))
            pot[k[:7]] = pot.get(k[:7], 0) + 60.0
    for m in sorted({x['mes'] for x in ex['serie_dia_ufv']}):
        for e in ENT: ex['serie_ufv'].append(dict(ufv=e, mes=m, meta_mwh=1550.0 * len(MEMB[e]), potencial_mwh=pot.get(m, 0) * len(MEMB[e]), horas_restricao=0.0 if m == hoje[:7] else 5.0))      # mes em curso: o registro do operador nao tem restricao
    return W


def fecha_base(g, W):      # grava na base o que a emissao mostrava
    D, _ = g['gera'](lambda n: copy.deepcopy(W[n])); ps = {i: p['v'] for i, p in D['per'].items() if not p['aberto']}; W['relatorio_desempenho_base.json']['confere'] = copy.deepcopy(ps); return W


SO = None      # nos plantios, cada lado roda so os seus casos: True = dia a dia, False = o mes; None = todos
AG = lambda h: dt.datetime.fromisoformat(h + 'T16:00:00')


def casos(g):
    """lista de (nome, passou); qualquer excecao conta como reprovado"""
    R = []
    def caso(nome, f):
        if SO is not None and nome.startswith('dia a dia') != SO: return
        try: R.append((nome, bool(f())))
        except Exception as e: R.append((nome + ' [%s: %s]' % (type(e).__name__, str(e)[:90]), False))
    roda = lambda W, h: g['gera'](lambda n: copy.deepcopy(W[n]), AG(h))[0]
    def recusa(W, h, trecho):
        try: roda(W, h)
        except g['Falha'] as e: return trecho in str(e)
        return False
    A = fecha_base(g, mundo('2026-12-07', '2026-12-05'))
    c = lambda D, i, e='Complexo': D['per'][i]['v'][e]
    caso('energia ate o ultimo dia completo da medicao, sem esperar o operador', lambda: (lambda v: (v['ate'], v['med_ate'], v['dias'], v['fontes']['energia'], v['fontes']['ons'], v['atraso']) == ('2026-12-06', '2026-12-06', 6, '2026-12-06', '2026-12-05', 1))(roda(A, '2026-12-07')['vivo']))
    caso('entregue, meta, P50 e horas pelos mesmos dias', lambda: (lambda v: (v['entregue'], v['meta'], v['p50'], v['horas']) == (2700.0, 2700.0, 600.0, 144))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('impedida e possivel so nos dias do operador', lambda: (lambda v: (v['imp'], v['poss'], v['corte'], v['e_ons'], v['h_ons']) == (450.0, 2700.0, 16.6667, 2250.0, 120))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('garantia fisica e P50 com a impedida pelos mesmos dias do operador', lambda: (lambda v: (v['at_gf'], v['ei_p50'], v['demais']) == (round(100 * (2250 + 450) / (36 * 120), 4), round(100 * (2250 + 450) / 500, 4), 500 - 450 - 2250))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('o dia de hoje vem a parte, com a hora da medicao, e nao entra no mes', lambda: (lambda D: D['vivo']['hoje'] == dict(dia='2026-12-07', ate='09:40', g={e: 7.0 * len(MEMB[e]) for e in ENT}) and c(D, '2026-12')['entregue'] == 2700.0)(roda(A, '2026-12-07')))
    caso('PR e corrigido pelos somatorios dos dias', lambda: (lambda v: (v['pr'], v['prc']) == (50.0, 60.0))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('troca de hoje entra, a de depois nao; MUST de hoje (parcial) fica fora', lambda: (c(roda(A, '2026-12-07'), '2026-12')['trocas'], c(roda(A, '2026-12-07'), '2026-12')['must']) == (2, 80.0))
    caso('4T26 soma os dois meses do documento e o mes em curso', lambda: c(roda(A, '2026-12-07'), '2026T4')['entregue'] == 2 * 9000 + 2700)
    caso('periodo com o mes em curso fica aberto e sem documento', lambda: all(roda(A, '2026-12-07')['per'][i]['aberto'] and not roda(A, '2026-12-07')['per'][i]['rd'] for i in ('2026-12', '2026T4', '2026S2', '2026')))
    caso('mes emitido guarda codigo e nao muda com a entrada do dia', lambda: (lambda D: D['per']['2026-11']['rd'] == '0210' and c(D, '2026-11')['entregue'] == 9000 and D['ult'] == '2026-11')(roda(A, '2026-12-07')))
    caso('por dia: so os dias completos; impedida vazia depois do operador', lambda: (lambda d: len(d['g']['M1']) == 6 and d['i']['M1'][-1] is None and d['i']['Complexo'][-2] == 90.0)(roda(A, '2026-12-07')['dia']['2026-12']))
    caso('abas do mes em curso: cada grandeza ate a sua fonte', lambda: (lambda D: {k: D['vivo']['fontes'][k] for k in ('must', 'trafo', 'trocas', 'ons')} == dict(must='2026-12-06', trafo='2026-12-06', trocas='2026-12-07', ons='2026-12-05')
                                                                      and D['hist']['2026-12']['ons']['horas'][:6] == [0.0] * 5 + [None] and D['hist']['2026-12']['trafo']['04T1']['dia'] == '2026-12-03')(roda(A, '2026-12-07')))
    caso('mes em curso: SAGER e documentos esperam o documento do mes', lambda: (lambda h: h['sager'] is None and h['docs'] is None and h['sem']['docs'] == 'h_docs_rd' and h['sem']['sager'] == 'h_sager_rd')(roda(A, '2026-12-07')['hist']['2026-12']))
    caso('mes em curso: trocas com etiqueta do campo, ate hoje', lambda: roda(A, '2026-12-07')['hist']['2026-12']['trocas']['lista'] == [['2026-12-02', 'M03-TS1-INV02', 'M3', 'a'], ['2026-12-07', 'M04-TS2-INV05', 'M4', 'b']])
    caso('mes em curso: demanda dia a dia e o pico do mes', lambda: (lambda m: m['M1']['d'][:7] == [80.0] * 6 + [None] and m['Complexo']['acima100'] == 0 and m['M1']['hora'] == '11:15')(roda(A, '2026-12-07')['hist']['2026-12']['must']))
    caso('mes em curso: transformador com a hora do maximo e temperatura plausivel', lambda: (lambda t: (t['carga'], t['hora'], t['oleo'], t['enrol'], t['plaus']) == (50.5, '13:20', 40.0, 46.0, 6))(roda(A, '2026-12-07')['hist']['2026-12']['trafo']['04T1']))
    mu = lambda f: (lambda W: (f(W), W)[1])(copy.deepcopy(A))
    def restr(W):
        [x.update(horas_restricao=2.0) for x in W['executivo.json']['serie_ufv'] if x['mes'] == '2026-12']
        for x in W['ons_restricao_all.json']['consolidado']:
            if x['ts'][:10] == '2026-12-03' and '10:00' <= x['ts'][11:16] < '12:00': x.update(razao='CNF', ger='60', dsc='Controle de frequencia do SIN')
    caso('mes em curso: horas, motivo e perfil da restricao pelo registro do operador', lambda: (lambda o: (o['horas'][2], o['dias_restr'], o['motivos'][0]['k'], o['motivos'][0]['h'], o['perfil'][10], o['perfil'][11]) == (2.0, 1, 'freq', 2.0, 50.0, 50.0))(roda(mu(restr), '2026-12-07')['hist']['2026-12']['ons']))
    def perd(W):
        for k in ['2026-12-%02d' % d for d in range(1, 7)]:
            x = {'dia': k}
            for p, nn in [('Complexo_', 9)] + [(u + '_', 1) for u in U]:
                x.update({p + 'e_cc': 100.0 * nn, p + 'e_ca': 98.0 * nn, p + 'e_conta': 97.0 * nn, p + 'e_med': 96.0 * nn, p + 'consumo_mwh': 1.0 * nn, p + 'e_liq': 95.0 * nn})
                if nn == 1: x.update({p + 'n_cc': 10, p + 'n_conta': 10, p + 'n_placa': 10})
            W['perdas_diario.json']['serie'].append(x)
    caso('mes em curso: perdas pelos dias completos de cada usina, contrato pela soma', lambda: (lambda p: p['Complexo'] == [6, 5400.0, 5292.0, 5238.0, 5184.0, 54.0] and p['PPA'] == [6, 3600.0, 3528.0, 3492.0, 3456.0, 36.0])(roda(mu(perd), '2026-12-07')['hist']['2026-12']['perdas']))
    def negat(W): perd(W); [x.update(M1_e_med=97.3, M1_e_liq=96.3, Complexo_e_med=865.3, Complexo_e_liq=856.3) for x in W['perdas_diario.json']['serie']]
    caso('mes em curso com o medidor acima do contador: so a aba de perdas espera, com aviso; o mes sai', lambda: (lambda D: D['hist']['2026-12']['perdas'] is None and D['hist']['2026-12']['sem']['perdas'] == 'h_perdas' and D['vivo']['fontes']['perdas'] is None
                                                                                                                         and c(D, '2026-12')['entregue'] == 2700.0 and D['hper']['2026-12']['perdas'] is None and any('perdas de fora' in a and 'M1' in a for a in g['AVISOS']))(roda(mu(negat), '2026-12-07')))
    caso('mes em curso sem perdas completas: aba vazia com a razao', lambda: (lambda h: h['perdas'] is None and h['sem']['perdas'] == 'h_perdas')(roda(A, '2026-12-07')['hist']['2026-12']))
    X = fecha_base(g, mundo('2026-12-07', '2026-12-05', ons_hora='21:00'))
    caso('dia do operador sem as 23:30 nao entra', lambda: (lambda D: D['vivo']['fontes']['ons'] == '2026-12-04' and D['vivo']['ate'] == '2026-12-06' and c(D, '2026-12')['hr'] == 0 and c(D, '2026-12')['imp'] == 360.0)(roda(X, '2026-12-07')))
    Z = fecha_base(g, mundo('2026-12-02', '2026-11-30'))
    caso('primeiro dia sem o operador: o mes entra pela medicao, sem impedida, nada quebra', lambda: (lambda D: D['vivo']['ate'] == '2026-12-01' and D['meses'][-1] == '2026-12' and D['vivo']['atraso'] == 1 and c(D, '2026-12')['imp'] is None
                                                                                                              and c(D, '2026-12')['hr'] is None and D['hist']['2026-12']['ons']['horas'] is None and D['hist']['2026-12']['ons']['impedida'] is None)(roda(Z, '2026-12-02')))
    Y = fecha_base(g, mundo('2027-01-05', '2027-01-03'))
    caso('virada: dezembro inteiro continua aberto sem documento e janeiro entra', lambda: (lambda D: D['per']['2026-12']['aberto'] and c(D, '2026-12')['horas'] == 744 and c(D, '2026-12')['hr'] == 5 and D['vivo']['mes'] == '2027-01' and D['vivo']['dias'] == 4)(roda(Y, '2027-01-05')))
    caso('virada: 1T27, 1S27 e 2027 nascem; 2026 tem doze meses', lambda: (lambda D: all(i in D['per'] for i in ('2027T1', '2027S1', '2027')) and '2027T2' not in D['per'] and len(D['per']['2026']['meses']) == 12)(roda(Y, '2027-01-05')))
    K = copy.deepcopy(A); K['sg_disp_dia.json']['serie'] = []; K['pr.json']['dias'] = []
    caso('sem PR e sem disponibilidade no mes: vazio com a razao neutra', lambda: (lambda v: v['pr'] is None and v['disp'] is None and v['f']['pr'] == 'f_must' and v['f']['disp'] == 'f_must')(c(roda(K, '2026-12-07'), '2026-12')))
    # defeitos plantados no dado: tem de recusar
    def muda(f):
        W = copy.deepcopy(A); f(W); return W
    RT = {'2026-11': dict(ons=dict(disp_dia=[1.0, 2.5, None], faixas=[['a', 3]]), docs=[dict(cod='RD-0210', rev='00')], texto='como emitido')}
    def comR(W): W['relatorio_desempenho_base.json']['retr'] = copy.deepcopy(RT)
    caso('retrato do documento emitido passa da base ao produto sem recalculo', lambda: (lambda D: D['retr'] == RT and c(D, '2026-11')['entregue'] == 9000)(roda(muda(comR), '2026-12-07')))
    caso('base sem retrato: o produto leva o retrato vazio, nada quebra', lambda: roda(A, '2026-12-07')['retr'] == {})
    def comH(W):
        B = W['relatorio_desempenho_base.json']; B['hist'] = {}
        for m in MS[-9:]:      # mar a nov/26; perdas so de abr em diante, com o peso de cada mes diferente
            k = int(m[5:]); cc = 1000.0 * k
            B['hist'][m] = dict(perdas=None if k < 4 else {e: [k, cc, cc * (0.98 if k < 11 else 0.95), cc * 0.98, cc * 0.97, cc * 0.01] for e in ENT}, must={e: dict(d=[70.0, 90.0]) for e in ['Complexo'] + U},
                                trocas=dict(lista=[[m + '-05', 'INV', u, 'a' if u < 'M5' else 'b'] for u in U], termicas=2, media12=9.0), trafo={'04T1': dict(carga=60.0 + (20 if k == 7 else k), dia=m + '-03')}, sager=None,
                                ons=dict(dias_restr=2, horas=[4.0, 6.0, None], impedida=None if k < 5 else [400.0, 500.0], motivos=[dict(k='freq', h=k), dict(k='lt', h=1)]), docs=dict(n=3, por_tipo=dict(NT=2, RO=1)), sem={})
    hp = lambda i: roda(muda(comH), '2026-12-07')['hper'][i]; nh = lambda f: muda(lambda W: (comH(W), f(W['relatorio_desempenho_base.json']['hist'])))
    caso('historico do mes passa da base ao produto sem recalculo', lambda: (lambda W: (lambda D: all(D['hist'][m] == h for m, h in W['relatorio_desempenho_base.json']['hist'].items()))(roda(W, '2026-12-07')))(muda(comH)))
    caso('base sem historico: so o mes em curso, e os periodos que o contem', lambda: (lambda D: list(D['hist']) == ['2026-12'] and set(D['hper']) == {'2026-12', '2026T4', '2026S2', '2026'})(roda(A, '2026-12-07')))
    caso('perda do ano pelos somatorios, nao pela media dos meses', lambda: (hp('2026')['perdas']['M1']['cc'], hp('2026')['perdas']['M1']['p_conv'], hp('2026')['perdas']['M1']['dias']) == (60000.0, 2.55, 60))
    caso('periodo diz os meses que tem perdas; mes sem fonte fica vazio', lambda: hp('2026T1')['perdas'] is None and hp('2026T1')['perdas_meses'] == [] and hp('2026S1')['perdas_meses'] == ['2026-04', '2026-05', '2026-06'])
    caso('ano: trocas, motivos e documentos somam os meses; transformador e o maior', lambda: (lambda o: (o['trocas']['n'], o['trocas']['por_modo'], o['motivos'][0]['h'], o['motivos'][1]['h'], o['dias_restr'], o['docs']['por_tipo'], o['trafo']['04T1']['dia']) == (83, {'b': 46, 'a': 37}, 63, 9, 18, {'NT': 18, 'RO': 9}, '2026-07-03'))(hp('2026')))
    caso('mes em curso entra no historico; documentos do periodo so dos meses com lista', lambda: (lambda D: '2026-12' in D['hper']['2026']['meses'] and D['hper']['2026']['docs_meses'] == MS[-9:] and D['hper']['2026-12']['docs'] is None)(roda(muda(comH), '2026-12-07')))
    caso('recusa ONS do mes em curso com dia pela metade', lambda: recusa(muda(lambda W: W['ons_restricao_all.json']['consolidado'].pop(30 * 48 + 60)), '2026-12-07', '48 meias horas'))
    caso('recusa perdas do mes em curso em que bruto - consumo nao da a liquida', lambda: recusa(muda(lambda W: (perd(W), W['perdas_diario.json']['serie'][2].update(M4_e_liq=80.0))), '2026-12-07', 'liquida'))
    caso('recusa demanda do mes em curso com dia faltando', lambda: recusa(muda(lambda W: W['must_diario.json']['serie'].pop(-25)), '2026-12-07', 'demanda'))
    caso('recusa troca do historico diferente da do mes', lambda: recusa(nh(lambda H: H['2026-05']['trocas']['lista'].pop()), '2026-12-07', 'historico: trocas'))
    caso('recusa demanda maxima do historico diferente da do mes', lambda: recusa(nh(lambda H: H['2026-05']['must']['M2'].update(d=[95.0])), '2026-12-07', 'historico: demanda'))
    caso('recusa impedida por dia que nao soma o mes', lambda: recusa(nh(lambda H: H['2026-06']['ons'].update(impedida=[400.0, 600.0])), '2026-12-07', 'impedida por dia'))
    caso('recusa horas por dia que nao somam o mes', lambda: recusa(nh(lambda H: H['2026-06']['ons'].update(horas=[4.0, 7.0])), '2026-12-07', 'horas por dia'))
    caso('recusa perda fora da faixa fisica', lambda: recusa(nh(lambda H: H['2026-06']['perdas'].update(M4=[6, 6000.0, 7000.0, 6000.0, 5900.0, 10.0])), '2026-12-07', 'faixa fisica'))
    caso('recusa documentos por tipo que nao somam o total', lambda: recusa(nh(lambda H: H['2026-06']['docs'].update(n=4)), '2026-12-07', 'documentos'))
    caso('recusa historico de mes sem documento', lambda: recusa(nh(lambda H: H.update({'2026-12': H['2026-11']})), '2026-12-07', 'sem documento'))
    def maisM1(W): [x.update(liq_mwh=90.0) for x in W['executivo.json']['serie_dia_ufv'] if x['ufv'] == 'M1' and x['dia'] == '2026-12-03']
    caso('recusa usina que nao soma o Complexo', lambda: recusa(muda(maisM1), '2026-12-07', 'nao fecha'))
    caso('recusa possivel dos dias diferente da publicada', lambda: recusa(muda(lambda W: [x.update(potencial_mwh=99999.0) for x in W['executivo.json']['serie_ufv'] if x['mes'] == '2026-12']), '2026-12-07', 'possivel'))
    caso('recusa mes emitido alterado na base', lambda: recusa(muda(lambda W: W['relatorio_desempenho_base.json']['mensal']['Complexo']['2026-11'].update(hr=11.0)), '2026-12-07', 'emitido mudou'))
    caso('recusa executivo parado ha mais de 30 h', lambda: recusa(A, '2026-12-09', 'parado'))
    caso('recusa disponibilidade acima de 100 %', lambda: recusa(muda(lambda W: [x.update(CX_disp_sol_pct=140.0) for x in W['sg_disp_dia.json']['serie']]), '2026-12-07', 'faixa'))
    caso('recusa base de outro esquema', lambda: recusa(muda(lambda W: W['relatorio_desempenho_base.json'].update(esquema=2)), '2026-12-07', 'esquema'))
    def buraco(W): [x.update(liq_mwh=None) for x in W['executivo.json']['serie_dia_ufv'] if x['dia'] == '2026-12-03']
    caso('buraco na medicao para o mes no dia anterior', lambda: roda(muda(buraco), '2026-12-07')['vivo']['ate'] == '2026-12-02')
    # ---- dia a dia (dx) da barra de dias: cada dia tem de reproduzir o mes; o que nao reproduz fica fora, com aviso, e o mes sai igual
    def tudo(W): restr(W); perd(W)
    dxm = lambda W, m='2026-12': (lambda D: ((D['dx'] or {}).get(m), list(g['AVISOS']), D))(roda(W, '2026-12-07')); avisa = lambda av, x: any(x in a for a in av)
    caso('dia a dia: PR e disponibilidade por entidade, um valor por dia', lambda: (lambda x: all(x[0][e]['pr'] == [50.0] * 6 and x[0][e]['disp'] == [99.5] * 6 for e in ENT))(dxm(mu(tudo))))
    caso('dia a dia: PR corrigido vazio no dia que o operador nao publicou', lambda: dxm(mu(tudo))[0]['M4']['prc'] == [60.0] * 5 + [None])
    caso('dia a dia: perdas em diferencas, por usina e Complexo', lambda: (lambda x: x['pe']['M1'] == [[100.0, 2.0, 2.0, 1.0, 1.0]] * 6 and x['pe']['Complexo'][0] == [900.0, 18.0, 18.0, 9.0, 9.0])(dxm(mu(tudo))[0]))
    def semM6(W): W['perdas_diario.json']['serie'][1].update(M6_n_cc=9)
    caso('dia a dia: medicao incompleta da usina deixa so o dia dela vazio', lambda: (lambda x: x['pe']['M6'][1] is None and x['pe']['M6'][0] is not None and x['pe']['M5'][1] is not None)(dxm(mu(lambda W: (tudo(W), semM6(W))))[0]))
    caso('dia a dia: motivo com horas e energia, perfil na hora certa, zero so no dia sem restricao', lambda: (lambda x: x['mo'] == {'freq': [0, 0, [2.0, 80.0], 0, 0, 0]} and x['pf'][2][5:7] == [40.0, 40.0] and sum(x['pf'][2]) == 80.0 and x['pf'][0] == 0 and x['pf'][5] is None)(dxm(mu(tudo))[0]))
    caso('dia a dia: transformador com carga, hora e temperatura', lambda: (lambda x: x['tr']['04T1'][2] == [50.5, 101.0, '13:20', 40.0, 45.0] and x['tr']['04T1'][1][4] == 46.0 and len(x['tr']['04T1']) == 6)(dxm(mu(tudo))[0]))
    def frio(W): W['trafo_diario.json']['serie'][-1].update({'04T1_t_oleo_max': 5.0})
    caso('dia a dia: temperatura implausivel vira vazio, a carga fica', lambda: (lambda x: x['tr']['04T1'][-1][0] == 50.0 and x['tr']['04T1'][-1][3] is None and x['tr']['04T1'][-1][4] is None)(dxm(mu(lambda W: (tudo(W), frio(W))))[0]))
    caso('dia a dia: o dia de hoje nao entra', lambda: (lambda x: all(len(v) == 6 for e in ENT for v in x[e].values()) and len(x['pf']) == 6)(dxm(mu(tudo))[0]))
    def comNov(W): W['relatorio_desempenho_base.json']['dia']['2026-11'] = dict(g={e: [300.0 * len(MEMB[e])] * 30 for e in ENT}, i={e: [None] * 30 for e in ENT})      # o mes emitido tem PR 60; os dias da fonte, 50
    caso('dia a dia: PR que nao reproduz o mes emitido fica fora, com aviso', lambda: (lambda x: 'pr' not in (x[0] or {}).get('M1', {}) and avisa(x[1], '2026-11 pr M1'))(dxm(mu(lambda W: (tudo(W), comNov(W))), '2026-11')))
    caso('dia a dia com defeito proprio nao derruba o relatorio do mes', lambda: quebrado(roda, mu(tudo), g, c))
    return R


def quebrado(roda, W, g, c):      # o modulo do dia a dia falha: o resto do produto sai igual, dx nulo e aviso
    import dia_a_dia; certo = dia_a_dia.monta; antes = roda(W, '2026-12-07')
    def cai(*a): raise KeyError('campo')
    dia_a_dia.monta = cai
    try: D = roda(W, '2026-12-07')
    finally: dia_a_dia.monta = certo
    return antes['dx'] and D['dx'] is None and any('bloco inteiro' in a for a in g['AVISOS']) and {k: v for k, v in D.items() if k != 'dx'} == {k: v for k, v in antes.items() if k != 'dx'}


# gerador quebrado de proposito: o ensaio tem de reprovar cada um
PLANTIOS = [('perda fora da faixa no mes aberto derruba o produto', "if ruim: fora.append(", "if False: fora.append("), ('conta o dia de hoje', 'while d.isoformat() < HOJE:', 'while d.isoformat() <= HOJE:'), ('ignora o atraso do operador', 'tem = lambda k: k <= ONS and all(', 'tem = lambda k: True or all('),
            ('meta do mes cheio', "meta=round(s['meta_mwh'] * fr, 2)", "meta=round(s['meta_mwh'], 2)"), ('P50 do mes cheio', "B['p50_mes'][str(int(m[5:]))] * fr", "B['p50_mes'][str(int(m[5:]))]"),
            ('mes virado fecha sem documento', "PER = [(m, 'm', [m], m in DV) for m in MESES]", "PER = [(m, 'm', [m], m == UM) for m in MESES]"), ('aceita dia do operador pela metade', "if ca[11:16] != '23:30' and ONS:", 'if False:'),
            ('nao confere o emitido', "if i not in P or P[i]['v'] != esp:", 'if False:'), ('sem guarda de idade', 'agora - at > dt.timedelta(hours=30)', 'False'), ('possivel = entregue + impedida', "poss=round(sum(co[(u, k)]['potencial_mwh']", "poss=round(sum(sd[(u, k)] + co[(u, k)]['cortado_mwh'] + 1"),
            ('troca sem corte de data', "if k[:7] in DV and k <= HOJE: tr[", "if k[:7] in DV: tr["), ('fechamento frouxo', 'not abs(a - b) <= tol', 'False'),
            ('retrato do emitido fica na base', "retr=B.get('retr', {}), ", "retr={}, "), ('historico fica na base', 'hist=H, hper=HP, ', 'hist={}, hper=HP, '),
            ('periodo so com o ultimo mes', "ms = [m for m in P[i]['meses'] if m in H]; o = {}", "ms = [m for m in P[i]['meses'] if m in H][-1:]; o = {}"), ('perda sobre a saida', 'p_conv=round(pc(cc - ca, cc), 2)', 'p_conv=round(pc(cc - ca, ca), 2)'),
            ('transformador pelo menor', "o['trafo'] = {t: max(", "o['trafo'] = {t: min("), ('historico sem conferir a impedida', "if o['impedida']: perto(", "if False: perto("), ('historico sem conferir as horas', "if o['horas']: perto(", "if False: perto("),
            ('historico aceita qualquer mes', "if m not in B['meses']: raise", "if False: raise"), ('perda sem faixa', "if not all(0 <= w[k] <= 10 for", "if False and not all(0 <= w[k] <= 10 for"),
            ('energia espera o operador', "if segue: AO = k", "if segue: AO = k\n        else: break"), ('impedida depois do operador', "noONS = lambda k: AO is not None and k <= AO", "noONS = lambda k: k <= ATE"),
            ('razao mista com a energia toda', "o['at_gf'] = pc(eo + o['imp'], GF[e] * ho)", "o['at_gf'] = pc(o['entregue'] + o['imp'], GF[e] * ho)"), ('o dia de hoje some', "vivo['hoje'] = dict(", "vivo['hoje'] = None and dict("),
            ('historico do mes em curso fica fora', "        H[m] = h\n", "        pass\n")]
# plantios no historico do mes em curso (vivo_mes.py): o gerador importa o modulo; o ensaio troca o modulo carregado
VM = os.path.join(AQUI, 'vivo_mes.py'); FVM = open(VM, encoding='utf-8').read()
PLANTIOS_VM = [('ONS aceita dia pela metade', "if any(len(ON[d]) != 48 for d in dentro)", "if False"), ('perdas sem conferir a liquida', "> 0.0151: raise Falta(", "> 1e9: raise Falta("),
               ('trocas sem corte de data', "tr = sorted([x for x in fatos if ini <= dt_(x)[:10] <= fim]", "tr = sorted([x for x in fatos if ini <= dt_(x)[:10]]"), ('perfil pela hora errada', "pf[int(x['ts'][11:13])] += v", "pf[int(x['ts'][14:16]) % 24] += v"),
               ('transformador sem a hora', "hora=hora[0] if hora else None", "hora=None"), ('demanda aceita dia faltando', "if len(lp) != len(dias): raise", "if False: raise")]


# plantios no dia a dia (dia_a_dia.py)
DD = os.path.join(AQUI, 'dia_a_dia.py'); FDD = open(DD, encoding='utf-8').read()
PLANTIOS_DD = [('aceita dia que nao reproduz o mes', "abs(a - b) <= tol: return True", "True: return True"), ('PR corrigido sem o operador', "if q == 'pr' or (ao and k <= ao) or m not in P or not P[m].get('aberto') else None", ""),
               ('perda sobre o contador', "r(x[1] - x[3]), r(x[2] - x[3])", "r(x[1] - x[2]), r(x[2] - x[3])"), ('dia incompleto entra', "if completo(k, e) else None for k in ks] for e in ['Complexo'] + U}", "if k in PE else None for k in ks] for e in ['Complexo'] + U}"),
               ('dia do operador vazio vira zero', "pf.append(None); continue", "pf.append(0); continue"), ('perfil pela hora errada', "hh[int(x['ts'][11:13])] += v", "hh[int(x['ts'][14:16]) % 24] += v"),
               ('temperatura sem piso', "piso <= a <= b", "a <= b"), ('horas em meias horas', "c[i][0] += .5", "c[i][0] += 1"), ('transformador sem a hora', "HR.get((t, k))", "None")]


def com_dd(fonte):
    import types; m = types.ModuleType('dia_a_dia'); m.__file__ = DD; exec(compile(fonte, 'dia_a_dia.py', 'exec'), m.__dict__); sys.modules['dia_a_dia'] = m


def com_vm(fonte_vm):
    import types; m = types.ModuleType('vivo_mes'); m.__file__ = VM; exec(compile(fonte_vm, 'vivo_mes.py', 'exec'), m.__dict__); sys.modules['vivo_mes'] = m

if __name__ == '__main__':
    com_vm(FVM); com_dd(FDD); R = casos(carrega(FONTE)); ruim = [n for n, ok in R if not ok]
    for n, ok in R: print('  [%s] %s' % ('ok' if ok else 'X', n))
    SO = False
    for nome, de, para in PLANTIOS:
        if FONTE.count(de) != 1: ruim.append('plantio sem alvo: ' + nome); print('  [X] plantio sem alvo: ' + nome); continue
        try: q = [n for n, ok in casos(carrega(FONTE.replace(de, para))) if not ok]
        except Exception as e: q = ['%s' % type(e).__name__]
        print('  [%s] plantio "%s": %s' % ('ok' if q else 'X', nome, 'reprovado em %d caso(s), ex.: %s' % (len(q), q[0][:70]) if q else 'PASSOU'))
        if not q: ruim.append('plantio passou: ' + nome)
    for nome, de, para in PLANTIOS_VM:
        if FVM.count(de) != 1: ruim.append('plantio sem alvo: ' + nome); print('  [X] plantio sem alvo: ' + nome); continue
        com_vm(FVM.replace(de, para))
        try: q = [n for n, ok in casos(carrega(FONTE)) if not ok]
        except Exception as e: q = ['%s' % type(e).__name__]
        com_vm(FVM); print('  [%s] plantio no historico "%s": %s' % ('ok' if q else 'X', nome, 'reprovado em %d caso(s), ex.: %s' % (len(q), q[0][:70]) if q else 'PASSOU'))
        if not q: ruim.append('plantio passou: ' + nome)
    for nome, de, para in PLANTIOS_DD:
        if FDD.count(de) != 1: ruim.append('plantio sem alvo: ' + nome); print('  [X] plantio sem alvo: ' + nome); continue
        com_dd(FDD.replace(de, para)); SO = True
        try: q = [n for n, ok in casos(carrega(FONTE)) if not ok]
        except Exception as e: q = ['%s' % type(e).__name__]
        SO = None; com_dd(FDD); print('  [%s] plantio no dia a dia "%s": %s' % ('ok' if q else 'X', nome, 'reprovado em %d caso(s), ex.: %s' % (len(q), q[0][:70]) if q else 'PASSOU'))
        if not q: ruim.append('plantio passou: ' + nome)
    print('ensaio relatorio de desempenho: %d casos, %d plantios, %d falha(s)' % (len(R), len(PLANTIOS) + len(PLANTIOS_VM) + len(PLANTIOS_DD), len(ruim))); sys.exit(1 if ruim else 0)
