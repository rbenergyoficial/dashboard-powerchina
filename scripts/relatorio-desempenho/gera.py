# -*- coding: utf-8 -*-
"""relatorio_desempenho.json · o dado da pagina Relatorio de Desempenho do portal, todo dia. So biblioteca padrao, sem rede.
uso: python3 scripts/relatorio-desempenho/gera.py <pasta>     le as entradas e a base da pasta e grava relatorio_desempenho.json nela

Mes com documento emitido: sai da BASE CONGELADA, nunca recalculado. Mes depois do ultimo documento: sai das entradas do dia, so com dia
COMPLETO NAS DUAS FONTES (medicao de faturamento e apuracao do operador ate 23:30); meta, P50, garantia fisica e horas rateados pelos
mesmos dias. Continua aberto (" *" na tela) ate o documento dele ser emitido, mesmo com o mes virado.
Energia soma os meses; percentual sai do numerador e do denominador do periodo. Energia impedida = soma das nove usinas por dia; geracao
possivel = a referencia publicada, somada pelos mesmos dias. Qualquer fechamento que falhe sai 1 sem gravar: vale o produto anterior."""
import sys, os, io, json, calendar, collections, datetime as dt


AVISOS = []      # o que o dia a dia deixou de fora nesta rodada


class Falha(Exception):
    pass


def gera(le, agora=None):
    """le(nome) -> objeto; agora = datetime UTC, para a guarda de idade (None = sem guarda). Devolve (produto, n. de fechamentos)."""
    B = le('relatorio_desempenho_base.json'); ex = le('executivo.json')
    if B.get('esquema') != 1: raise Falha('base congelada de esquema desconhecido')
    ULT, U, G = B['ult'], B['usinas'], B['grupos']; ENT = ['Complexo', 'PPA', 'ML'] + U
    MEMB = {'Complexo': U, 'PPA': G['PPA'], 'ML': G['ML']}; MEMB.update({u: [u] for u in U})
    CAP, GF, CAPU = B['cap'], B['gf'], B['cap_usina']; nd = lambda m: calendar.monthrange(int(m[:4]), int(m[5:]))[1]
    nf = [0]

    def perto(a, b, tol, *q):
        nf[0] += 1
        if a is None or b is None or not abs(a - b) <= tol: raise Falha('nao fecha: %s | %s x %s' % (q, a, b))

    at = dt.datetime.strptime(ex['atualizado'][:19], '%Y-%m-%dT%H:%M:%S')
    if agora is not None and agora - at > dt.timedelta(hours=30): raise Falha('executivo.json parado desde %s' % ex['atualizado'])
    HOJE = (at - dt.timedelta(hours=3)).strftime('%Y-%m-%d')      # relogio da usina
    sd = {(x['ufv'], x['dia']): x['liq_mwh'] for x in ex['serie_dia_ufv']}
    co = {(x['ufv'], x['dia']): x for x in ex['corte_diario_ufv']}
    su = {(x['ufv'], x['mes']): x for x in ex['serie_ufv']}
    ca = str(ex.get('conjunto_ate') or ''); ONS = ca[:10]
    if ca[11:16] != '23:30' and ONS: ONS = (dt.date.fromisoformat(ONS) - dt.timedelta(days=1)).isoformat()      # ultimo dia do operador inteiro
    # ------------------------------------------------ dias completos depois do ultimo documento, sem buraco
    fim = dt.date(int(ULT[:4]), int(ULT[5:]), nd(ULT)); d = fim + dt.timedelta(days=1); DV = collections.OrderedDict(); ATE = med = AO = None; segue = True
    tem = lambda k: k <= ONS and all(co.get((u, k)) and co[(u, k)].get('cortado_mwh') is not None and co[(u, k)].get('potencial_mwh') is not None for u in U)
    while d.isoformat() < HOJE:
        k = d.isoformat(); d += dt.timedelta(days=1)
        if any(sd.get((e, k)) is None for e in ENT): break
        med = k; segue = segue and tem(k); DV.setdefault(k[:7], []).append(k); ATE = k
        if segue: AO = k
    atraso = (dt.date.fromisoformat(med) - dt.date.fromisoformat(AO or ONS)).days if med and (AO or ONS) else 0
    noONS = lambda k: AO is not None and k <= AO
    for m in (B.get('hist') or {}):
        if m not in B['meses']: raise Falha('historico de mes sem documento: ' + m)
    HV = {}      # abas ONS, Perdas e Ativos do mes em curso, cada grandeza ate a sua fonte (SAGER e documentos esperam o documento do mes)
    if DV:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import vivo_mes
        try: HV = {list(DV)[-1]: vivo_mes.mes(le, list(DV)[-1], ATE, AO, HOJE, G)}
        except vivo_mes.Falta as e: raise Falha('historico do mes em curso: %s' % e)
    VIVOS = list(DV); MESES = B['meses'] + VIVOS; vale = lambda k: k[:7] in DV and k <= ATE
    Bm = {e: dict(B['mensal'][e]) for e in ENT}
    for e in ENT:
        for m, ds in DV.items():
            if (e, m) not in su: raise Falha('sem a linha do mes %s para %s' % (m, e))
            fr = len(ds) / nd(m); s = su[(e, m)]
            # o total publicado do mes cobre exatamente estes dias? (mes inteiro, ou operador parado as 23:30 do mesmo dia)
            dO = [k for k in ds if noONS(k)]; fo = len(dO) / nd(m)
            bate = bool(dO) and (dO[-1] == '%s-%02d' % (m, nd(m)) or (dO[-1] == ca[:10] and ca[11:16] == '23:30'))      # o total publicado cobre os dias do operador
            o = dict(entregue=round(sum(sd[(e, k)] for k in ds), 2), meta=round(s['meta_mwh'] * fr, 2), horas=24 * len(ds), p50=None, hr=None,
                     imp=round(sum(co[(u, k)]['cortado_mwh'] for u in MEMB[e] for k in dO), 2) if dO else None, poss=round(sum(co[(u, k)]['potencial_mwh'] for u in MEMB[e] for k in dO), 2) if dO else None,
                     e_ons=round(sum(sd[(e, k)] for k in dO), 2), h_ons=24 * len(dO))
            if e == 'Complexo':
                o['p50'] = round(B['p50_mes'][str(int(m[5:]))] * fr, 2); o['p50_ons'] = round(B['p50_mes'][str(int(m[5:]))] * fo, 2)
                o['hr'] = s['horas_restricao'] if bate else (sum(x or 0 for x in HV[m]['ons']['horas']) if m in HV and dO else None)
            if bate: perto(o['poss'], s['potencial_mwh'], 1.5, 'possivel dos dias x mes publicado', e, m)
            Bm[e][m] = o
    if DV:
        tr = collections.Counter()
        for x in le('inversores.json')['p1']['fatos']:
            k = x.get('troca') or x.get('data') or ''
            if k[:7] in DV and k <= HOJE: tr[(x['parque'], k[:7])] += 1
        mu = collections.defaultdict(list)
        for z in le('must_diario.json')['serie']:
            if not z.get('parcial') and z.get('pct_must') is not None and vale(z['dia']): mu[(z['parque'], z['dia'][:7])].append([z['pct_must'], z['dia']])
        prc, pru, sg = le('pr.json'), le('pr_ufv.json')['entidades'], le('sg_disp_dia.json')['serie']
        for e in ENT:
            a = collections.defaultdict(lambda: [0.0, 0.0, 0.0, 0.0, 0, 0]); w = collections.defaultdict(lambda: [0.0, 0])
            for x in (prc['dias'] if e == 'Complexo' else pru[e]['dias']):
                if not vale(x['dia']): continue
                k = a[x['dia'][:7]]; den = B['p_cc_mwp'] * x['h_kwh_m2'] if e == 'Complexo' and x.get('h_kwh_m2') is not None else x.get('den_mwh')
                im = sum(co[(u, x['dia'])]['cortado_mwh'] for u in MEMB[e]) if noONS(x['dia']) else None
                if x.get('pr_pct') is not None: k[0] += x['inj_mwh']; k[1] += den; k[4] += 1
                if x.get('pr_corrigido_pct') is not None and im is not None: k[2] += x['inj_mwh'] + (im if e == 'Complexo' else x['impedida_mwh']); k[3] += den; k[5] += 1
            for x in sg:
                if not vale(x['dia']): continue
                if e == 'Complexo': v = x.get('CX_disp_sol_pct')
                elif e in G:
                    xs = [(x.get(u + '_disp_sol_pct'), CAPU[u]) for u in G[e]]; xs = [y for y in xs if y[0] is not None]
                    v = sum(p * c for p, c in xs) / sum(c for _, c in xs) if xs else None
                else: v = x.get(e + '_disp_sol_pct')
                if v is not None: w[x['dia'][:7]][0] += v; w[x['dia'][:7]][1] += 1
            for m in DV:
                o, k = Bm[e][m], a[m]
                o.update(trocas=sum(tr[(u, m)] for u in MEMB[e]), must=max(mu[(e, m)]) if e not in G and mu[(e, m)] else None,
                         pr=k[:2] if k[4] else None, prc=k[2:4] if k[5] else None, disp=w[m] if w[m][1] else None)

    # ------------------------------------------------ periodos: os da base e os que o calendario abre
    rd = B['rd']; ms_ = lambda a, b: [m for m in MESES if a <= m <= b]; UM = MESES[-1]
    PER = [(m, 'm', [m], m in DV) for m in MESES]
    grupos = [('2025T4', 't', '2025-10', '2025-12')]; anos = range(2026, int(UM[:4]) + 1)
    grupos += [('%dT%d' % (y, q), 't', '%d-%02d' % (y, 3 * q - 2), '%d-%02d' % (y, 3 * q)) for y in anos for q in (1, 2, 3, 4)]
    grupos += [('%dS%d' % (y, h), 's', '%d-%02d' % (y, 6 * h - 5), '%d-%02d' % (y, 6 * h)) for y in anos for h in (1, 2)]
    grupos += [('2025', 'a', '2025-09', '2025-12')] + [(str(y), 'a', '%d-01' % y, '%d-12' % y) for y in anos]
    PER += [(i, t, ms_(a, b), b > ULT) for i, t, a, b in grupos if ms_(a, b)]
    pc = lambda a, b: None if a is None or not b else 100 * a / b
    r4 = lambda x: None if x is None else round(float(x), 4)

    def agrega(e, ms):
        b = [Bm[e][m] for m in ms]; f = {}
        eo = sum(x.get('e_ons', x['entregue']) for x in b); ho = sum(x.get('h_ons', x['horas']) for x in b)
        S = lambda k: sum(x[k] for x in b) if all(x[k] is not None for x in b) else None
        # a razao do vazio: antes do inicio da serie (texto proprio) ou dia sem registro no mes em curso (texto neutro)
        rz = lambda k, cod: cod if any(not x[k] for x, m in zip(b, ms) if m not in DV) else 'f_must'
        o = dict(entregue=S('entregue'), meta=S('meta'), imp=S('imp'), poss=S('poss'), trocas=S('trocas'), horas=S('horas'))
        o['ating'] = pc(o['entregue'], o['meta']); o['corte'] = pc(o['imp'], o['poss']); o['fc'] = pc(o['entregue'], CAP[e] * o['horas'])
        if o['imp'] is None: f['imp'] = f['corte'] = 'f_corte'
        elif o['poss'] is None: f['corte'] = 'f_poss'
        if ms[0] >= '2025-12':
            o['gf'] = GF[e] * o['horas']; o['e_gf'] = pc(o['entregue'], o['gf']); o['at_gf'] = pc(eo + o['imp'], GF[e] * ho) if o['imp'] is not None else None
            if o['at_gf'] is None: f['at_gf'] = 'f_corte'
        else:
            o['gf'] = o['e_gf'] = o['at_gf'] = None; f['gf'] = f['e_gf'] = f['at_gf'] = 'f_gf'
        if e == 'Complexo':
            o['hr'] = S('hr'); o['p50'] = S('p50'); o['e_p50'] = pc(o['entregue'], o['p50'])
            po = sum(x.get('p50_ons', x['p50']) for x in b) if o['p50'] is not None else None
            if o['p50'] is None: f['p50'] = f['e_p50'] = f['ei_p50'] = f['demais'] = 'f_p50'; o['ei_p50'] = o['demais'] = None
            elif o['imp'] is None: f['ei_p50'] = f['demais'] = 'f_corte'; o['ei_p50'] = o['demais'] = None
            else: o['ei_p50'] = pc(eo + o['imp'], po); o['demais'] = po - o['imp'] - eo
        for k, cod in (('pr', 'f_pr'), ('prc', 'f_prc')):
            if all(x[k] for x in b): o[k] = 100 * sum(x[k][0] for x in b) / sum(x[k][1] for x in b)
            else: o[k] = None; f[k] = rz(k, cod)
        if all(x['disp'] for x in b): o['disp'] = sum(x['disp'][0] for x in b) / sum(x['disp'][1] for x in b); o['disp_dias'] = sum(x['disp'][1] for x in b)
        else: o['disp'] = None; f['disp'] = rz('disp', 'f_disp')
        if e in G: o['must'] = None; f['must'] = 'f_mustg'
        elif all(x['must'] for x in b): mx = max(x['must'] for x in b); o['must'] = mx[0]; o['must_dia'] = mx[1]
        else: o['must'] = None; f['must'] = 'f_must'
        if eo != o['entregue'] and o['imp'] is not None: o['e_ons'] = eo; o['h_ons'] = ho      # periodo em que a impedida para antes da energia
        r = {k: (v if isinstance(v, (str, int)) else r4(v)) for k, v in o.items()}; r['f'] = f
        return r

    P = collections.OrderedDict(); ids = [p[0] for p in PER]
    for i, tipo, ms, ab in PER:
        x = rd.get(i) if not ab else None
        P[i] = dict(tipo=tipo, meses=ms, aberto=ab, rd=x and x['n'], emissao=x and x['emissao'], v={e: agrega(e, ms) for e in ENT})
    for tipo in 'mtsa':
        xs = [i for i in ids if P[i]['tipo'] == tipo]
        for j, i in enumerate(xs):
            P[i]['ant'] = xs[j - 1] if j else None; y = str(int(i[:4]) - 1) + i[4:]
            P[i]['ano'] = y if y in P and not P[i]['aberto'] and not P[y]['aberto'] and len(P[y]['meses']) == len(P[i]['meses']) else None
    for i in ids:
        for e in ENT:
            v = P[i]['v'][e]
            for nome, outro in (('da', P[i]['ant']), ('dy', P[i]['ano'])):
                z = {}
                if outro:
                    w = P[outro]['v'][e]
                    if not P[i]['aberto'] and not P[outro]['aberto'] and len(P[i]['meses']) == len(P[outro]['meses']):
                        for k in ('entregue', 'imp', 'trocas'):
                            if v.get(k) is not None and w.get(k): z[k] = round(100 * (v[k] / w[k] - 1), 4)
                    for k in ('ating', 'corte', 'pr', 'prc', 'disp', 'e_p50', 'ei_p50', 'e_gf', 'at_gf', 'must', 'fc'):
                        if v.get(k) is not None and w.get(k) is not None: z[k] = round(v[k] - w[k], 4)
                v[nome] = z

    # ------------------------------------------------ fechamentos
    for i in ids:
        v = P[i]['v']; n = len(P[i]['meses'])
        for k in ('entregue', 'meta', 'trocas', 'imp', 'poss'):
            if all(v[u][k] is not None for u in U) and v['Complexo'][k] is not None:
                tol = (1.5 if k == 'poss' else 0.6) * n
                perto(sum(v[u][k] for u in U), v['Complexo'][k], tol, 'usinas x Complexo', i, k); perto(v['PPA'][k] + v['ML'][k], v['Complexo'][k], tol, 'contratos x Complexo', i, k)
                for g in G: perto(sum(v[u][k] for u in G[g]), v[g][k], tol, 'usinas x contrato', i, g, k)
        for e in ENT:
            for k in ('entregue', 'meta', 'imp', 'poss', 'trocas', 'hr', 'p50'):
                if v[e].get(k) is not None and all(P[m]['v'][e].get(k) is not None for m in P[i]['meses']): perto(sum(P[m]['v'][e][k] for m in P[i]['meses']), v[e][k], 0.01, 'meses x periodo', i, e, k)
            for k, hi in (('ating', 400), ('corte', 100), ('pr', 110), ('prc', 110), ('disp', 100.001), ('fc', 100)):
                x = v[e].get(k); nf[0] += 1
                if x is not None and not 0 <= x <= hi: raise Falha('fora da faixa fisica: %s %s %s = %s' % (i, e, k, x))
    for i, esp in B['confere'].items():      # periodo com documento: numero a numero igual ao da emissao
        nf[0] += 1
        if i not in P or P[i]['v'] != esp: raise Falha('periodo emitido mudou: ' + i)
    DIA = dict(B['dia'])
    for m, ds in DV.items():
        g = {e: [round(sd[(e, k)], 2) for k in ds] for e in ENT}; im = {u: [round(co[(u, k)]['cortado_mwh'], 2) if noONS(k) else None for k in ds] for u in U}
        for e in ('Complexo', 'PPA', 'ML'): im[e] = [round(sum(im[u][j] for u in MEMB[e]), 2) if noONS(ds[j]) else None for j in range(len(ds))]
        for j, k in enumerate(ds): perto(sum(g[u][j] for u in U), g['Complexo'][j], 0.3, 'dia: usinas x Complexo', k)
        DIA[m] = dict(g=g, i=im)
    # ------------------------------------------------ historico por mes fechado (perdas, ONS, ativos, documentos): vem da base; o periodo soma os meses que tem o dado
    H, HP = dict(B.get('hist') or {}), collections.OrderedDict()
    fora = []
    for m, h in HV.items():
        # mes em curso com poucos dias: a diferenca entre o medidor e os contadores (exatidao dos dois) ainda nao se compensou e a perda sai negativa.
        # A aba de perdas espera, com aviso; energia, meta, PR e corte nao dependem dela. Mes com documento continua barrado abaixo.
        ruim = ['%s %.2f/%.2f/%.2f' % ((e,) + q) for e, x in (h['perdas'] or {}).items() for q in [(pc(x[1] - x[2], x[1]) or 0, pc(x[3] - x[4], x[3]) or 0, pc(x[5], x[4]) or 0)] if not all(0 <= round(v, 2) <= 10 for v in q)]
        if ruim: fora.append('%s perdas de fora (conversao/medicao/consumo %%): %s' % (m, ', '.join(ruim))); h['perdas'] = None; h['sem']['perdas'] = 'h_perdas'; h['ate']['perdas'] = None
        iv = [DIA[m]['i']['Complexo'][j] if j < len(DIA[m]['i']['Complexo']) else None for j in range(nd(m))]
        h['ons']['impedida'] = iv if any(x is not None for x in iv) else None
        H[m] = h
    for m, h in H.items():
        BM = Bm if m in HV else B['mensal']; C = BM['Complexo'][m]; o = h['ons']; L = h['trocas']['lista']
        for u in U: perto(sum(1 for x in L if x[2] == u), BM[u][m]['trocas'], 0, 'historico: trocas', m, u)
        for e, x in h['must'].items(): perto(max(y for y in x['d'] if y is not None), BM[e][m]['must'][0], 0.006, 'historico: demanda maxima', m, e)
        C = Bm['Complexo'][m] if m in HV else C
        if o['impedida']: perto(sum(x or 0 for x in o['impedida']), C['imp'], 0.5, 'historico: impedida por dia x mes', m)
        if o['horas']: perto(sum(x or 0 for x in o['horas']), C['hr'], 0.01, 'historico: horas por dia x mes', m)
        if h['docs'] is not None: perto(sum(h['docs']['por_tipo'].values()), h['docs']['n'], 0, 'historico: documentos por tipo', m)
    for i in ids:
        ms = [m for m in P[i]['meses'] if m in H]; o = {}
        if not ms: continue
        mp = [m for m in ms if H[m]['perdas']]; o['meses'] = ms; o['perdas_meses'] = mp; o['perdas'] = None
        if mp:
            o['perdas'] = {}
            for e in ENT:
                d, cc, ca, ct, md, cs = [sum(H[m]['perdas'][e][j] for m in mp) for j in range(6)]; w = dict(dias=d, cc=round(cc, 2), ca=round(ca, 2), med=round(md, 2), cons=round(cs, 2), p_conv=round(pc(cc - ca, cc), 2), p_med=round(pc(ct - md, ct), 2), p_cons=round(pc(cs, md), 2)); nf[0] += 1
                if not all(0 <= w[k] <= 10 for k in ('p_conv', 'p_med', 'p_cons')): raise Falha('perda fora da faixa fisica: %s %s %s' % (i, e, w))
                o['perdas'][e] = w
        tr_ = collections.Counter((x[2], x[3]) for m in ms for x in H[m]['trocas']['lista']); md_ = collections.Counter(x[3] for m in ms for x in H[m]['trocas']['lista'])
        o['trocas'] = dict(n=sum(md_.values()), termicas=sum(H[m]['trocas']['termicas'] for m in ms), por_modo=dict(sorted(md_.items(), key=lambda kv: (-kv[1], kv[0]))), modo_us={u: {k: tr_[(u, k)] for k in md_ if tr_[(u, k)]} for u in U})
        o['trafo'] = {t: max((H[m]['trafo'][t] for m in ms), key=lambda x: -1 if x['carga'] is None else x['carga']) for t in H[ms[0]]['trafo']}
        mo = collections.Counter()
        for m in ms:
            for x in H[m]['ons']['motivos']: mo[x['k']] += x['h']
        o['motivos'] = [dict(k=k, h=v, parte_h=round(pc(v, sum(mo.values())), 4)) for k, v in sorted(mo.items(), key=lambda kv: (-kv[1], kv[0]))]; o['dias_restr'] = sum(H[m]['ons']['dias_restr'] for m in ms)
        dc = collections.Counter()
        md = [m for m in ms if H[m]['docs'] is not None]
        for m in md: dc.update(H[m]['docs']['por_tipo'])
        o['docs'] = dict(n=sum(dc.values()), por_tipo=dict(sorted(dc.items(), key=lambda kv: (-kv[1], kv[0])))) if md else None; o['docs_meses'] = md
        HP[i] = o
    vivo = dict(mes=VIVOS[-1] if VIVOS else None, ate=ATE, dias=len(DV[VIVOS[-1]]) if VIVOS else 0, ons_ate=ONS, med_ate=med, atraso=atraso, atualizado=ex['atualizado'])
    hj = {x['ufv']: x for x in ex['serie_dia_ufv'] if x['dia'] == HOJE and x.get('parcial') and x.get('liq_mwh') is not None}
    vivo['hoje'] = dict(dia=HOJE, ate=hj['Complexo'].get('liq_corte') or hj['Complexo'].get('ate'), g={e: round(hj[e]['liq_mwh'], 2) for e in ENT if e in hj}) if 'Complexo' in hj and HOJE[:7] in DV else None
    if vivo['hoje']: perto(sum(vivo['hoje']['g'].get(u, 0) for u in U), vivo['hoje']['g']['Complexo'], 0.3, 'hoje: usinas x Complexo')
    ul = lambda xs: max((x for x in xs if x and x[:7] in DV), default=None)
    vivo['fontes'] = dict(energia=ATE, ons=AO, pr=ul(x['dia'] for x in prc['dias'] if x.get('pr_pct') is not None) if DV else None,
                          disp=ul(x['dia'] for x in sg if x.get('CX_disp_sol_pct') is not None) if DV else None)
    for m in HV: vivo['fontes'].update({k: v for k, v in HV[m]['ate'].items() if k != 'ons'})
    # ------------------------------------------------ o dia a dia da barra de dias: complemento da tela, nunca derruba o relatorio do mes
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import dia_a_dia
    try: dx, AVISOS[:] = dia_a_dia.monta(le, P, MESES, DIA, H, CAP, G, AO, B['p_cc_mwp'])
    except Exception as e: dx = None; AVISOS[:] = ['bloco inteiro de fora: %s %s' % (type(e).__name__, e)]
    AVISOS.extend(fora)
    return dict(dx=dx, ult=ULT, retrato=B['retrato'], retr=B.get('retr', {}), hist=H, hper=HP, vivo=vivo, meses=MESES, ents=ENT, usinas=U, grupos=G, cap=CAP, gf=GF, per=P, ids=ids, dia=DIA), nf[0]


def leitor(pasta):
    return lambda n: json.loads(open(os.path.join(pasta, n), 'rb').read().decode('utf-8-sig'))


if __name__ == '__main__':
    pasta = sys.argv[1]
    try:
        D, n = gera(leitor(pasta), dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)); txt = json.dumps(D, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    except Falha as e:
        print('::error::relatorio de desempenho: %s (nada gravado; vale o produto anterior)' % e); sys.exit(1)
    io.open(os.path.join(pasta, 'relatorio_desempenho.json'), 'w', encoding='utf-8', newline='\n').write(txt)
    v = D['vivo']; print('ok relatorio_desempenho.json · %d bytes · %d fechamentos · cobre ate %s · operador ate %s · medicao ate %s' % (len(txt), n, v['ate'], v['ons_ate'], v['med_ate']))
    for a in AVISOS: print('::warning::dia a dia do relatorio de desempenho: ' + a)
    if v['atraso'] > 4: print('::warning::a apuracao do operador esta mais de 4 dias atras da medicao: o mes em curso para no ultimo dia completo')
