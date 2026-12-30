# sinais_est.py <pasta com aud_estacao_<dia>.npz> <estacao_dia.json> <saida.json> [1 = mostra os numeros] - os sinais das nove estacoes
# 10 min nos ultimos 120 dias; chuva por mes desde 19/08/2025 (antes disso o pluviometro nao existia em todas). Limites estatisticos aprovados com a previa de 30/12/2026.
import sys, os, glob, json, collections, warnings, numpy as np
warnings.filterwarnings('ignore'); nm = np.nanmedian; JAN = 120; CHUVA0 = '2025-08-19'
LIM = dict(trava=60, trava_dias=3, salto=15, salto_dias=20, direta=5, direta_dias=7, nivel=10, plano=.8, plano_min=60, plano_dias=3, chuva=.5, bat=1., suj=-.3, suj_dias=5, perdidas=100, perdidas_dias=3)
def lst(a, n=0): return [None if x is None or x != x else (int(round(float(x))) if n == 0 else round(float(x), n)) for x in a]
def main(pasta, hist, saida, mostra=''):
    F = sorted(glob.glob(os.path.join(pasta, 'aud_estacao_*.npz')))[-JAN:]; Z = [np.load(f) for f in F]; D = [str(z['dia']) for z in Z]; C = [str(x) for x in Z[-1]['campos']]; A = np.stack([z['a'] for z in Z], 1).astype(float); ND = len(D); ult = ND - 1; O = []; G = lambda c: A[..., C.index(c)]
    def est(dd, k=3): return 'aberto' if max(dd) >= ult - 4 else 'acompanhar' if len(dd) >= k and max(dd) >= ult - 29 else 'encerrado'
    def add(**x): x['u'] = 'M' + x['k'][1]; x['a'] = 'est'; O.append(x)
    def cv(s, r, j, un, dc, sn, rn): return dict(d=D[j], h0=300, st=10, un=un, dc=dc, v=lst(s[j, 30:112], dc), ref=lst(r[j, 30:112], dc), sn=sn, rn=rn)
    T = [G('TempPanel%d_Avg' % i) for i in (1, 2, 3, 4)]; AMP = [G('TempPanel%d_Max' % i) - G('TempPanel%d_Min' % i) for i in (1, 2, 3, 4)]
    for u in range(9):
        for q in range(4):
            s = T[q][u].reshape(-1); o = np.array([T[i][u].reshape(-1) for i in range(4) if i != q]); m = np.zeros(len(s)); ch = np.where(np.concatenate([[True], ~(s[1:] == s[:-1])]))[0]
            for a, b in zip(ch, np.concatenate([ch[1:], [len(s)]])):
                if b - a >= LIM['trava'] // 10 and s[a] == s[a] and np.nanmax(np.nanmax(o[:, a:b], 1) - np.nanmin(o[:, a:b], 1)) > 2: m[a:b] = 10
            v = m.reshape(ND, 144).sum(1); w = np.where(v > 0)[0]
            if len(w) >= LIM['trava_dias']: add(k='M%d' % (u + 1), s='módulo, sensor %d' % (q + 1), campo='tm%d' % (q + 1), g='mod', t='Sensor %d do módulo trava de manhã' % (q + 1), est=est(w), ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(n=len(w), v=int(nm(v[w][-14:]))), dd=dict(un='min', dc=0, x=D, v=lst(v), sn='minutos por dia com a leitura travada', tipo='b'), cv=cv(T[q][u], nm(np.array([T[i][u] for i in range(4) if i != q]), 0), int(w[-1]), '°C', 1, 'sensor %d' % (q + 1), 'mediana dos outros três'))
            c = AMP[q][u] > np.nanmax(np.array([AMP[i][u] for i in range(4) if i != q]), 0) + LIM['salto']; v = c.sum(1); w = np.where(v > 0)[0]
            if len(w) >= LIM['salto_dias'] and not any(x['k'] == 'M%d' % (u + 1) and x['campo'] == 'tm%d' % (q + 1) for x in O): X = G('TempPanel%d_Max' % (q + 1))[u]; add(k='M%d' % (u + 1), s='módulo, sensor %d' % (q + 1), campo='tm%d' % (q + 1), g='mod', t='Sensor %d do módulo dá saltos' % (q + 1), est=est(w), ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(n=len(w), v=None), mx=round(float(np.nanmax(X)), 1), dd=dict(un='leituras', dc=0, x=D, v=lst(v), sn='leituras de 10 min com salto no dia', tipo='b'), cv=cv(X, nm(np.array([G('TempPanel%d_Max' % i)[u] for i in (1, 2, 3, 4) if i != q + 1]), 0), int(v.argmax()), '°C', 1, 'sensor %d, máxima em 10 min' % (q + 1), 'mediana dos outros três'))
    # direta que nao cabe na global: a difusa implicita ficaria negativa
    dt = np.array([np.datetime64(d) for d in D]); doy = np.array([(d - np.datetime64(str(d)[:4] + '-01-01')).astype(int) + 1 for d in dt])[:, None]; hr = (np.arange(144) * 10 - 5)[None] / 60; B = 2 * np.pi * (doy - 81) / 364; e = 9.87 * np.sin(2 * B) - 7.53 * np.cos(B) - 1.5 * np.sin(B); w_ = np.radians(15 * (hr + (e + 4 * (-38.7 + 45)) / 60 - 12)); de = np.radians(23.45 * np.sin(2 * np.pi * (284 + doy) / 365)); la = np.radians(-7.4); cz = np.sin(la) * np.sin(de) + np.cos(la) * np.cos(de) * np.cos(w_)
    gh, dn, gt = G('Irr_Up_Avg'), G('Irr_Direct_Avg'), G('Irr_Tilted_1_Avg'); im = np.where(cz > np.cos(np.radians(80)), gh - dn * cz, np.nan); mi = np.nanmin(im, 2); ruim = [u for u in range(9) if (mi[u] < -LIM['direta']).sum() >= LIM['direta_dias']]; bons = [u for u in range(9) if u not in ruim]; nb = 'mediana de ' + ', '.join('M%d' % (u + 1) for u in bons[:-1]) + ' e M%d' % (bons[-1] + 1) if len(bons) > 1 else ''
    if mostra: print('direta, dias', [(u + 1, int((mi[u] < -LIM['direta']).sum())) for u in range(9)])
    for u in ruim:
        if len(bons) < 3: break
        v = np.clip(-mi[u], 0, None); w = np.where(v > LIM['direta'])[0]; add(k='M%d' % (u + 1), s='irradiância direta', campo='dni', g='irr', t='Irradiância direta alta demais, difusa zerada', est=est(w), ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(n=len(w), v=int(round(np.nanmax(v)))), pico=int(round(np.nanmax(dn[u]))), dd=dict(un='W/m²', dc=0, x=D, v=lst(v), sn='quanto a direta passa do possível, pior leitura do dia', tipo='b'), cv=cv(dn[u], nm(dn[bons], 0), int(np.nanargmax(v)), 'W/m²', 0, 'M%d' % (u + 1), nb))
    # global fora de nivel: a tarde menos a manha contra as outras oito, em dia claro; plano fora de posicao
    a, b = slice(42, 55), slice(87, 100)
    for u in range(9):
        r = nm(np.delete(gh, u, 0), 0); cl = (np.nanmean(r[:, a], 1) > 420) & (np.nanmean(r[:, b], 1) > 420); va, vb = (100 * (np.nansum(gh[u][:, s], 1) / np.nansum(r[:, s], 1) - 1) for s in (a, b)); d = np.where(cl, vb - va, np.nan)
        if mostra: print('nivel', u + 1, 'manha %.1f tarde %.1f dif %.1f n %d' % (nm(va[cl]), nm(vb[cl]), nm(d), cl.sum()))
        if cl.sum() >= 10 and abs(nm(d)) >= LIM['nivel']: j = int(np.nanargmax(np.where(cl & (np.abs(d) < 25), np.nanmean(np.abs(gh[u] - r), 1), np.nan))); add(k='M%d' % (u + 1), s='irradiância global', campo='alb_cima', g='irr', t='Sensor da global fora de nível', est='aberto', ini=D[0], fim=D[-1], n=int(cl.sum()), m=dict(n=int(cl.sum()), v=None), man=round(float(nm(va[cl])), 1), tar=round(float(nm(vb[cl])), 1), dd=dict(un='%', dc=1, x=D, v=lst(d, 1), sn='tarde menos manhã, contra as outras oito, em dia claro', tipo='l'), cv=cv(gh[u], r, j, 'W/m²', 0, 'M%d' % (u + 1), 'mediana das outras oito'))
        r = nm(gt, 0); f = (gt[u] < LIM['plano'] * r) & (np.abs(gh[u] / nm(gh, 0) - 1) < .07) & (r > 200) & ((gt < LIM['plano'] * r).sum(0) <= 2); v = f.sum(1) * 10; v = np.where(v >= LIM['plano_min'], v, 0); w = np.where(v > 0)[0]
        if len(w) >= LIM['plano_dias']: add(k='M%d' % (u + 1), s='irradiância no plano', campo='gti', g='irr', t='Plano dos módulos fora de posição por algumas horas', est='acompanhar' if w[-1] >= ult - 60 else 'encerrado', ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(n=len(w), v=int(v.max())), dd=dict(un='min', dc=0, x=D, v=lst(v), sn='minutos fora de posição no dia', tipo='b'), cv=cv(gt[u], r, int(v.argmax()), 'W/m²', 0, 'M%d' % (u + 1), 'mediana das nove estações'))
    # historico diario: chuva por mes, alimentacao, sujeira e leituras perdidas
    H = json.load(open(hist, encoding='utf-8'))['serie']; dia = sorted({x['d'] for x in H if x['d'] <= D[-1]}); ix = {d: i for i, d in enumerate(dia)}; S = {c: np.full((9, len(dia)), np.nan) for c in ('chuva', 'bat', 's2', 'n')}
    for x in H:
        if x['d'] in ix:
            for c in S:
                if x.get(c) is not None: S[c][int(x['u'][1]) - 1, ix[x['d']]] = x[c]
    dd = np.array(dia); ch = S['chuva'][:, dd >= CHUVA0].copy(); dc = dd[dd >= CHUVA0]
    FO = {}
    for u in range(9): o = np.nanmax(np.delete(ch, u, 0), 0); z = (ch[u] > 5) & (o < 1); FO[u] = [[str(dc[i]), round(float(ch[u, i]), 1)] for i in np.where(z)[0]]; ch[u, z] = 0                 # agua posta no pluviometro (ensaio): so uma estacao mede
    me = sorted({d[:7] for d in dc}); Mm = np.array([[np.nansum(ch[u, [d[:7] == m for d in dc]]) for m in me] for u in range(9)]); ref = nm(Mm, 0); sec = [u for u in range(9) if ref[-12:].sum() > 50 and all(Mm[u, -k:].sum() < LIM['chuva'] * ref[-k:].sum() for k in (2, 12))]; bo = [u for u in range(9) if u not in sec]; ref = nm(Mm[bo], 0) if bo else ref
    if mostra: print('chuva', [(u + 1, round(float(Mm[u].sum()), 1), round(float(Mm[u, -6:].sum()), 1)) for u in range(9)], round(float(ref.sum()), 1))
    for u in sec:
        k = 0
        for i in range(len(me)):
            if ref[i] >= 2 and Mm[u, i] >= LIM['chuva'] * ref[i]: k = i + 1
        t0, r0 = float(Mm[u, k:].sum()), float(ref[k:].sum()); add(k='M%d' % (u + 1), s='chuva', campo='chuva', g='chuva', t='Pluviômetro quase não registra chuva' if t0 < .05 * r0 else 'Pluviômetro registra muito menos chuva', est='aberto', ini=max(CHUVA0, me[k] + '-01'), fim=D[-1], n=int((dc >= me[k]).sum()), m=dict(n=None, v=None), fo=[y for y in FO[u] if y[0] >= me[k]], tot=round(t0, 1), rtot=int(round(r0)), dd=dict(un='mm', dc=1, meses=me[k:], v=lst(Mm[u, k:], 1), ref=lst(ref[k:], 1), sn='M%d' % (u + 1), rn='mediana de ' + ', '.join('M%d' % (x + 1) for x in bo[:-1]) + ' e M%d' % (bo[-1] + 1), tipo='b'), cv=None)
    j = [ix[d] for d in D if d in ix]; X = [dia[i] for i in j]
    for u in range(9):
        b = S['bat'][:, j]; r = nm(np.delete(b, u, 0), 0)
        if nm(r - b[u]) >= LIM['bat']: q = np.where(nm(np.delete(S['bat'], u, 0), 0) - S['bat'][u] >= LIM['bat'])[0]; add(k='M%d' % (u + 1), s='registrador', campo='bat', g='est', t='Tensão de alimentação menor que a das outras', est='acompanhar', ini=dia[q[0]], fim=D[-1], n=None, m=dict(n=None, v=None), med=round(float(nm(b[u])), 2), dd=dict(un='V', dc=2, x=X, v=lst(b[u], 2), ref=lst(r, 2), sn='M%d, mínima do dia' % (u + 1), rn='mediana das outras', tipo='l'), cv=None)
        s = S['s2'][u, j]; w = np.where(s <= LIM['suj'])[0]; vivo = np.nanmax(s[-14:]) - np.nanmin(s[-14:]) > .5     # canal parado ja e outro achado
        if mostra: print('suj/bat', u + 1, len(w), np.nanmin(s), round(float(nm(s[-14:])), 2), 'bat', round(float(nm(r - b[u])), 2), 'perdidas', int((S['n'][u, dd >= '2026-01-01'] < LIM['perdidas']).sum()))
        if vivo and len(w) >= LIM['suj_dias']: add(k='M%d' % (u + 1), s='sujeira, canal 2', campo='s2', g='est', t='Perda por sujeira negativa', est=est(w), ini=X[w[0]], fim=X[w[-1]], n=len(w), m=dict(n=len(w), v=None), med=round(float(nm(s[-14:])), 1), dd=dict(un='%', dc=1, x=X, v=lst(s, 1), sn='canal 2', tipo='l'), cv=None)
        g = dd >= max('2026-01-01', dia[max(0, len(dia) - 365)]); a = S['n'][u, g]; dg = list(dd[g]); w = np.where(a < LIM['perdidas'])[0]
        if len(w) >= LIM['perdidas_dias'] and sum((S['n'][x, g] < LIM['perdidas']).sum() >= LIM['perdidas_dias'] for x in range(9)) <= 3: add(k='M%d' % (u + 1), s='registrador', campo='n', g='est', t='Leituras perdidas em alguns dias', est='acompanhar', ini=dg[w[0]], fim=dg[w[-1]], n=len(w), m=dict(n=len(w), v=None), dd=dict(un='leituras', dc=0, x=dg, v=lst(144 - np.minimum(a, 144)), sn='leituras de 10 min perdidas no dia', tipo='b'), cv=None)
    json.dump(dict(dias=D, itens=O), open(saida, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(len(O), 'itens de estacao em', ND, 'dias', dict(collections.Counter(x['g'] for x in O)))
if __name__ == '__main__': main(*sys.argv[1:5])
