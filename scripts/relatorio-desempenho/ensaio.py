# -*- coding: utf-8 -*-
"""Ensaio do relatorio_desempenho.json: dado SINTETICO, sem rede. Regras, virada de ano e defeitos plantados (no dado e no gerador).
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
         'must_diario.json': dict(serie=[]), 'inversores.json': dict(p1=dict(fatos=[dict(parque='M3', troca='2026-12-02', data='2026-12-01'), dict(parque='M4', troca=hoje, data=hoje)]))}
    d = dt.date(2026, 11, 1); H = dt.date.fromisoformat(hoje); med = med or (H - dt.timedelta(days=1)).isoformat(); pot = {}
    while d <= H:
        k = d.isoformat(); d += dt.timedelta(days=1)
        for e in ENT:
            n = len(MEMB[e]); ex['serie_dia_ufv'].append(dict(ufv=e, dia=k, mes=k[:7], liq_mwh=(50.0 * n if k <= med else 7.0 * n if k == hoje else None)))
            W['must_diario.json']['serie'].append(dict(parque=e, dia=k, pct_must=80.0 if k < hoje else 99.0, parcial=True if k == hoje else None))
            x = dict(dia=k, inj_mwh=50.0 * n, pr_pct=50.0, pr_corrigido_pct=60.0, impedida_mwh=10.0 * n)
            if e == 'Complexo': W['pr.json']['dias'].append(dict(x, h_kwh_m2=1.0))
            else: W['pr_ufv.json']['entidades'][e]['dias'].append(dict(x, den_mwh=100.0 * n))
        W['sg_disp_dia.json']['serie'].append(dict({u + '_disp_sol_pct': 99.5 for u in U}, dia=k, CX_disp_sol_pct=99.5))
        if k <= ons:
            for u in U: ex['corte_diario_ufv'].append(dict(ufv=u, dia=k, mes=k[:7], cortado_mwh=10.0, potencial_mwh=60.0))
            pot[k[:7]] = pot.get(k[:7], 0) + 60.0
    for m in sorted({x['mes'] for x in ex['serie_dia_ufv']}):
        for e in ENT: ex['serie_ufv'].append(dict(ufv=e, mes=m, meta_mwh=1550.0 * len(MEMB[e]), potencial_mwh=pot.get(m, 0) * len(MEMB[e]), horas_restricao=5.0))
    return W


def fecha_base(g, W):      # grava na base o que a emissao mostrava
    D, _ = g['gera'](lambda n: copy.deepcopy(W[n])); ps = {i: p['v'] for i, p in D['per'].items() if not p['aberto']}; W['relatorio_desempenho_base.json']['confere'] = copy.deepcopy(ps); return W


AG = lambda h: dt.datetime.fromisoformat(h + 'T16:00:00')


def casos(g):
    """lista de (nome, passou); qualquer excecao conta como reprovado"""
    R = []
    def caso(nome, f):
        try: R.append((nome, bool(f())))
        except Exception as e: R.append((nome + ' [%s: %s]' % (type(e).__name__, str(e)[:90]), False))
    roda = lambda W, h: g['gera'](lambda n: copy.deepcopy(W[n]), AG(h))[0]
    def recusa(W, h, trecho):
        try: roda(W, h)
        except g['Falha'] as e: return trecho in str(e)
        return False
    A = fecha_base(g, mundo('2026-12-07', '2026-12-05'))
    c = lambda D, i, e='Complexo': D['per'][i]['v'][e]
    caso('para no ultimo dia completo nas duas fontes', lambda: (roda(A, '2026-12-07')['vivo']['ate'], roda(A, '2026-12-07')['vivo']['med_ate'], roda(A, '2026-12-07')['vivo']['dias']) == ('2026-12-05', '2026-12-06', 5))
    caso('entregue, meta, P50 e horas pelos mesmos dias', lambda: (lambda v: (v['entregue'], v['meta'], v['p50'], v['horas']) == (2250.0, 2250.0, 500.0, 120))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('impedida = soma das usinas; possivel = referencia publicada', lambda: (lambda v: (v['imp'], v['poss'], v['corte']) == (450.0, 2700.0, 16.6667))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('PR e corrigido pelos somatorios dos dias', lambda: (lambda v: (v['pr'], v['prc']) == (50.0, 60.0))(c(roda(A, '2026-12-07'), '2026-12')))
    caso('troca depois do ultimo dia e MUST de hoje ficam fora', lambda: (c(roda(A, '2026-12-07'), '2026-12')['trocas'], c(roda(A, '2026-12-07'), '2026-12')['must']) == (1, 80.0))
    caso('4T26 soma os dois meses do documento e o mes em curso', lambda: c(roda(A, '2026-12-07'), '2026T4')['entregue'] == 2 * 9000 + 2250)
    caso('periodo com o mes em curso fica aberto e sem documento', lambda: all(roda(A, '2026-12-07')['per'][i]['aberto'] and not roda(A, '2026-12-07')['per'][i]['rd'] for i in ('2026-12', '2026T4', '2026S2', '2026')))
    caso('mes emitido guarda codigo e nao muda com a entrada do dia', lambda: (lambda D: D['per']['2026-11']['rd'] == '0210' and c(D, '2026-11')['entregue'] == 9000 and D['ult'] == '2026-11')(roda(A, '2026-12-07')))
    caso('por dia: so os dias completos', lambda: len(roda(A, '2026-12-07')['dia']['2026-12']['g']['M1']) == 5)
    X = fecha_base(g, mundo('2026-12-07', '2026-12-05', ons_hora='21:00'))
    caso('dia do operador sem as 23:30 nao entra', lambda: (lambda D: D['vivo']['ate'] == '2026-12-04' and c(D, '2026-12')['hr'] is None)(roda(X, '2026-12-07')))
    Z = fecha_base(g, mundo('2026-12-02', '2026-11-30'))
    caso('primeiro dia sem o operador: nao ha mes em curso, nada quebra', lambda: (lambda D: D['vivo']['ate'] is None and D['meses'][-1] == '2026-11' and D['vivo']['atraso'] == 1)(roda(Z, '2026-12-02')))
    Y = fecha_base(g, mundo('2027-01-05', '2027-01-03'))
    caso('virada: dezembro inteiro continua aberto sem documento e janeiro entra', lambda: (lambda D: D['per']['2026-12']['aberto'] and c(D, '2026-12')['horas'] == 744 and c(D, '2026-12')['hr'] == 5 and D['vivo']['mes'] == '2027-01' and D['vivo']['dias'] == 3)(roda(Y, '2027-01-05')))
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
    def maisM1(W): [x.update(liq_mwh=90.0) for x in W['executivo.json']['serie_dia_ufv'] if x['ufv'] == 'M1' and x['dia'] == '2026-12-03']
    caso('recusa usina que nao soma o Complexo', lambda: recusa(muda(maisM1), '2026-12-07', 'nao fecha'))
    caso('recusa possivel dos dias diferente da publicada', lambda: recusa(muda(lambda W: [x.update(potencial_mwh=99999.0) for x in W['executivo.json']['serie_ufv'] if x['mes'] == '2026-12']), '2026-12-07', 'possivel'))
    caso('recusa mes emitido alterado na base', lambda: recusa(muda(lambda W: W['relatorio_desempenho_base.json']['mensal']['Complexo']['2026-11'].update(hr=11.0)), '2026-12-07', 'emitido mudou'))
    caso('recusa executivo parado ha mais de 30 h', lambda: recusa(A, '2026-12-09', 'parado'))
    caso('recusa disponibilidade acima de 100 %', lambda: recusa(muda(lambda W: [x.update(CX_disp_sol_pct=140.0) for x in W['sg_disp_dia.json']['serie']]), '2026-12-07', 'faixa'))
    caso('recusa base de outro esquema', lambda: recusa(muda(lambda W: W['relatorio_desempenho_base.json'].update(esquema=2)), '2026-12-07', 'esquema'))
    def buraco(W): [x.update(liq_mwh=None) for x in W['executivo.json']['serie_dia_ufv'] if x['dia'] == '2026-12-03']
    caso('buraco na medicao para o mes no dia anterior', lambda: roda(muda(buraco), '2026-12-07')['vivo']['ate'] == '2026-12-02')
    return R


# gerador quebrado de proposito: o ensaio tem de reprovar cada um
PLANTIOS = [('conta o dia de hoje', 'while d.isoformat() < HOJE:', 'while d.isoformat() <= HOJE:'), ('ignora o atraso do operador', 'tem = lambda k: k <= ONS and all(', 'tem = lambda k: True or all('),
            ('meta do mes cheio', "meta=round(s['meta_mwh'] * fr, 2)", "meta=round(s['meta_mwh'], 2)"), ('P50 do mes cheio', "B['p50_mes'][str(int(m[5:]))] * fr", "B['p50_mes'][str(int(m[5:]))]"),
            ('mes virado fecha sem documento', "PER = [(m, 'm', [m], m in DV) for m in MESES]", "PER = [(m, 'm', [m], m == UM) for m in MESES]"), ('aceita dia do operador pela metade', "if ca[11:16] != '23:30' and ONS:", 'if False:'),
            ('nao confere o emitido', "if i not in P or P[i]['v'] != esp:", 'if False:'), ('sem guarda de idade', 'agora - at > dt.timedelta(hours=30)', 'False'), ('possivel = entregue + impedida', "poss=round(sum(co[(u, k)]['potencial_mwh']", "poss=round(sum(sd[(u, k)] + co[(u, k)]['cortado_mwh'] + 1"),
            ('troca sem corte de data', "            if vale(k): tr[", "            if k: tr["), ('fechamento frouxo', 'not abs(a - b) <= tol', 'False'),
            ('retrato do emitido fica na base', "retr=B.get('retr', {}), ", "retr={}, ")]

if __name__ == '__main__':
    R = casos(carrega(FONTE)); ruim = [n for n, ok in R if not ok]
    for n, ok in R: print('  [%s] %s' % ('ok' if ok else 'X', n))
    for nome, de, para in PLANTIOS:
        if FONTE.count(de) != 1: ruim.append('plantio sem alvo: ' + nome); print('  [X] plantio sem alvo: ' + nome); continue
        try: q = [n for n, ok in casos(carrega(FONTE.replace(de, para))) if not ok]
        except Exception as e: q = ['%s' % type(e).__name__]
        print('  [%s] plantio "%s": %s' % ('ok' if q else 'X', nome, 'reprovado em %d caso(s), ex.: %s' % (len(q), q[0][:70]) if q else 'PASSOU'))
        if not q: ruim.append('plantio passou: ' + nome)
    print('ensaio relatorio de desempenho: %d casos, %d plantios, %d falha(s)' % (len(R), len(PLANTIOS), len(ruim))); sys.exit(1 if ruim else 0)
