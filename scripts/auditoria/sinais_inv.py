# sinais_inv.py <pasta com aud_sinais_<dia>.npz> <pasta com sg_inv_dia_M*.json> <saida.json>
# Os sinais dos inversores na janela (ate 60 dias). Todo inversor e comparado com os outros do MESMO eletrocentro na mesma hora (mesmo sol, mesma ordem de limitacao).
# Limites: isolacao 50 kohm = manual do fabricante; os outros sao estatisticos, aprovados com a previa de 30/12/2026.
import sys, os, re, json, glob, collections, warnings, datetime as DT, numpy as np
warnings.filterwarnings('ignore'); nm = np.nanmedian
JAN = 60; A0 = 48; NULO = -32768
INTERNA = [(19, 25), (36, 36), (38, 38), (40, 42), (116, 128)]          # falhas de sistema do manual
LIM = dict(iso=50, atraso=10, deficit=8, parada=10, polo=(-.38, -.62), polo_min=10, cronico=.6, cronico_dias=10, temp=2.0, subiu=1.5, der_min=300, der_dias=10, frio=120, borda=.90, meio=.96, partidas=40, baixo=.80)

def carrega(pasta):
    F = sorted(glob.glob(os.path.join(pasta, 'aud_sinais_*.npz')))[-JAN:]; Z = [np.load(f) for f in F]; D = [str(z['dia']) for z in Z]; pos = [str(x) for x in Z[-1]['pos']]
    if any([str(x) for x in z['pos']] != pos for z in Z): Z = [realinha(z, pos) for z in Z]
    X = {k: np.stack([z['i_' + k] for z in Z], 1) for k in ('p', 'st', 'fa', 'iso', 'vn', 'vm', 'vb', 'ti', 'top', 'de')}
    X['hj'] = np.stack([np.unpackbits(z['hj'], axis=1)[:, :X['p'].shape[2]].astype(bool) for z in Z], 1); X['sn'] = np.stack([z['sn'] for z in Z], 1); X['e0'] = np.stack([z['e0'] for z in Z], 1); X['part'] = np.stack([z['part'] for z in Z], 1)
    return D, pos, X

def realinha(z, pos):
    ix = {str(q): i for i, q in enumerate(z['pos'])}; o = {k: z[k] for k in z.files}; v = [ix.get(q, -1) for q in pos]
    for k in z.files:
        if k[:2] == 'i_' or k in ('sn', 'e0', 'hj', 'part'):
            a = z[k][v].copy(); s = [i for i, x in enumerate(v) if x < 0]
            if s: a[s] = '' if k == 'sn' else np.nan if k == 'e0' else 65534 if k == 'i_st' else 0 if k in ('hj', 'part') else NULO
            o[k] = a
    return o

def fl(a, f=1.): r = a.astype(np.float32); r[a == NULO] = np.nan; return r * f if f != 1 else r

def loo(X):
    """mediana dos OUTROS, em cada coluna: [inversor, ...] -> mesma forma"""
    n = np.isfinite(X).sum(0); o = np.argsort(X, 0); S = np.take_along_axis(X, o, 0); r = np.empty_like(o); np.put_along_axis(r, o, np.arange(X.shape[0]).reshape((-1,) + (1,) * (X.ndim - 1)) * np.ones_like(o), 0)
    v = np.isfinite(X); m = np.where(v, n - 1, n); R = np.where(v, r, X.shape[0] + 1); k2 = np.maximum(m // 2, 0); k1 = np.where(m % 2 == 1, k2, np.maximum(k2 - 1, 0))
    g = lambda k: np.take_along_axis(S, np.clip(np.where(k < R, k, k + 1), 0, X.shape[0] - 1), 0)
    q = (g(k1) + g(k2)) / 2; q[m < 4] = np.nan; return q

def corre(b, k):                                                        # onde comeca uma sequencia de k verdadeiros
    c = np.cumsum(np.concatenate([np.zeros(b.shape[:-1] + (1,), np.int32), b], -1), -1); r = np.zeros(b.shape, bool); r[..., :b.shape[-1] - k + 1] = (c[..., k:] - c[..., :-k]) == k; return r

def blocos(w, gap=1): return np.split(w, np.where(np.diff(w) > gap)[0] + 1) if len(w) else []
def lst(a, n=0): return [None if x is None or x != x else (int(round(float(x))) if n == 0 else round(float(x), n)) for x in a]

def main(pasta, inv_dia, saida):
    D, pos, X = carrega(pasta); N, ND, F = X['p'].shape; IX = {q: i for i, q in enumerate(pos)}; ts = np.array([q.rsplit('/', 1)[0] for q in pos]); nu = np.array([int(q[-2:]) for q in pos]); O = []; hoje = np.arange(F) + A0
    TS = {t: np.where(ts == t)[0] for t in dict.fromkeys(ts)}; ult = ND - 1; cod = X['fa']; st = X['st']
    def est(dd, n=2, jan=29): dd = list(dd); return 'aberto' if max(dd) >= ult - 4 else 'acompanhar' if len(dd) >= n and max(dd) >= ult - jan else 'encerrado'
    def add(**x): x['u'] = x['k'][:2]; x['a'] = 'inv'; O.append(x)
    p = fl(X['p'], .1); med = np.empty_like(p); medtudo = np.empty_like(p); fv = np.zeros((N, ND, F), bool); frd = np.zeros((N, ND, F), np.float32); fri = frd.copy(); on = p >= 1; fon = frd.copy()
    val = np.isfinite(p) & (st < 65000); gera = val & (p > 5)
    for t, k in TS.items():
        med[k] = loo(p[k]); g = gera[k]; ng = np.maximum(g.sum(0), 1); fv[k] = (((st[k] == 0) | (st[k] == 37120)) & g).sum(0) / ng >= .8; frd[k] = ((st[k] == 33024) & g).sum(0) / ng; fri[k] = ((st[k] == 33280) & g).sum(0) / ng
        fon[k] = (on[k].sum(0) - on[k]) / np.maximum(np.isfinite(p[k]).sum(0) - np.isfinite(p[k]), 1)
    top = fl(X['top']); okc = np.isfinite(top) & (top > 0) & (st < 65000)
    # energia do dia pelo contador de vida
    ed = np.full((N, ND), np.nan); de = fl(X['de'], .1); q = np.nanmax(de, 2); ed = np.where((q >= 0) & (q < 5000), q, np.nan)
    # leitura congelada: contador e potencia parados o dia todo com os vizinhos variando
    par = np.zeros((N, ND), bool); s = (p[:, :, 1:] == p[:, :, :-1]) & (p[:, :, 1:] > 5); mv = np.abs(np.diff(med, axis=2)) > 1; par = (s & mv).sum(2) >= 60; cong = par.copy()
    ed[cong] = np.nan; par[:, 1:] |= cong[:, :-1]; ed[par] = np.nan; evz = np.empty_like(ed)
    for t, k in TS.items(): evz[k] = loo(ed[k])
    ep = 100 * ed / evz; ep[ep > 160] = np.nan
    tr = np.array([[len({str(s) for s in X['sn'][i, max(0, d - 2):d + 3]} - {''}) > 1 for d in range(ND)] for i in range(N)])
    def curva(i, j, a, b, A=None, un='kW', dc=0, ref=None): a -= A0; b -= A0; v = p[i, j, a:b] if A is None else A[i, j, a:b]; r = med[i, j, a:b] if ref is None else ref; return dict(d=D[j], h0=(a + A0) * 5, st=5, un=un, dc=dc, v=lst(v, dc), ref=lst(r, dc), sn=pos[i], rn='mediana dos vizinhos')
    # ---- partida: 60 min seguidos gerando, tolerando uma queda de ate 10 min (medida da isolacao)
    c = on | ~np.isfinite(p); c2 = c.copy(); c2[..., 1:-1] |= c[..., :-2] & c[..., 2:]; c2[..., 1:-2] |= c[..., :-3] & c[..., 3:]; c2[..., 2:-1] |= c[..., :-3] & c[..., 3:]
    r = corre(c2, 12) & on; r[..., :6] = False; ini = np.where(r.any(2), r.argmax(2), -1).astype(float); ini[ini < 0] = np.nan; r = corre(c2[..., ::-1], 12) & on[..., ::-1]; fim = np.where(r.any(2), F - 1 - r.argmax(2), -1).astype(float); fim[fim < 0] = np.nan
    vi = np.empty_like(ini); vf = np.empty_like(ini); df = np.full((N, ND), np.nan); I, J = np.indices(ini.shape)
    for t, k in TS.items():
        vi[k] = loo(ini[k]); vf[k] = loo(fim[k]); a = nm(vi[k], 0); w = np.where(np.isfinite(a) & (a < 42), a, 0).astype(int); x = np.where(okc[k][:, np.arange(ND), w] & okc[k][:, :, 60] & np.isfinite(a) & (a < 42), top[k][:, :, 60] - top[k][:, np.arange(ND), w], np.nan)
        x[:, np.isfinite(x).sum(0) < 6] = np.nan; df[k] = nm(x, 0) - x
    iso = fl(X['iso']); lim = np.where(np.isfinite(ini), ini, 152)[..., None] + 3; ag = np.arange(F)[None, None]; dw = (ag >= 6) & (ag <= lim)
    isod = np.nanmin(np.where(X['hj'] & dw & (iso > 0), iso, np.nan), 2); c39 = ((cod == 39) & dw).any(2); cob = np.isfinite(p[..., :36]).mean(2) > .95
    atr = (ini - vi) * 5; baixa = (isod < LIM['iso']) | c39; invl = ((st >= 65000) & (ag >= vi[..., None]) & (ag < np.where(np.isfinite(ini), ini, 0)[..., None])).any(2)
    at = cob & ~tr & ~par & baixa & (((atr >= LIM['atraso']) & ~(invl & (df < LIM['deficit']))) | (df >= LIM['deficit'])); mn = np.where(at, np.where((df >= LIM['deficit']) & ~(ini >= 60), df, np.fmax(np.where(atr >= LIM['atraso'], atr, 0), np.where(df >= LIM['deficit'], df, 0))), 0)      # o contador de operacao manda ate as 9 h, onde ele e lido; depois, a hora em que a potencia aparece
    pz = np.clip(med - np.nan_to_num(p), 0, None); jan = (ag >= vi[..., None]) & (ag < ini[..., None]); kat = np.where(at, np.nansum(np.where(jan, pz, 0), 2) / 12, 0)
    for i in np.where(at.any(1))[0]:
        dd = np.where(at[i])[0]; j = int(mn[i].argmax()); h = int((ini[i, j] if ini[i, j] == ini[i, j] else 60) + A0); add(g='dia', k=pos[i], t='Atraso ao iniciar a geração', est=est(dd), ini=D[dd[0]], fim=D[dd[-1]], n=len(dd), m=dict(n=len(dd), min=int(round(mn[i, j])), kwh=round(float(kat[i].sum()))), iso=None if np.isnan(isod[i, dd]).all() else int(np.nanmin(isod[i, dd])),
            dd=dict(un='min', dc=0, v=lst(mn[i]), sn='minutos de atraso', tipo='b'), cv=curva(i, j, 58, max(96, min(200, h + 12))))
    # partidas repetidas: horas de partida gravadas pelo inversor entre 04:00 e 12:00
    np_ = X['part'].astype(float); ex = np.zeros((N, ND))
    for t, k in TS.items(): ex[k] = np.clip(np_[k] - np.nan_to_num(loo(np.where(np_[k] > 0, np_[k], np.nan)), nan=99), 0, None)
    ex[at | tr | cong] = 0; muitos = (ex > 0).sum(0) > .05 * N; ex[:, muitos] = 0
    for i in np.where((ex.sum(1) >= LIM['partidas']) & ((ex > 0).sum(1) >= 5))[0]:
        dd = np.where(ex[i] > 0)[0]; add(g='dia', k=pos[i], t='Partidas repetidas ao amanhecer', est=est(dd), ini=D[dd[0]], fim=D[dd[-1]], n=len(dd), m=dict(n=len(dd), min=None, kwh=None), med=float(ex[i].sum()), dd=dict(un='partidas', dc=0, v=lst(ex[i]), sn='partidas a mais que os vizinhos', tipo='b'), cv=curva(i, int(ex[i].argmax()), 58, 96))
    # ---- fuga a terra: tensao do polo negativo em relacao a tensao CC, pela metade do eletrocentro (mesmo barramento)
    vn = fl(X['vn']); vm = fl(X['vm']); vb = fl(X['vb']); r = np.where((vb > 900) & (vb < 1600) & (vn != 0) & (np.abs(vn) < 1700), vn / vb, np.nan); r[cong] = np.nan; rg = np.where(p > 5, r, np.nan); ab = (np.nan_to_num(p) < 1) & np.isin(st, [5632, 5120, 21760, 4608, 4864, 32768]) & (vm > 900) & (ag >= 12) & (ag < 167); ow = np.zeros((N, ND, 2), int)
    rr_ = r; MB = {}
    for t, k in TS.items():
        for h in (0, 1):
            b = k[(nu[k] > 11) == bool(h)]
            if len(b) < 4: continue
            MB[t, h] = b; m = loo(rr_[b]); ok = ab[b] & (m > -.65) & (m < -.35); ow[b, :, 0] = (ok & (rr_[b] > -.10)).sum(2); ow[b, :, 1] = (ok & (rr_[b] < -.75)).sum(2)
    for (t, h), b in MB.items():
        x = nm(rg[b], 0); n = ((x > LIM['polo'][0]) | (x < LIM['polo'][1])).sum(1) * 5; w = np.where(n >= LIM['polo_min'])[0]
        if not len(w) or (len(w) < 3 and n[w].sum() < 300 and w[-1] < ult - 4): continue
        e = est(w, 2, 14); pr = ow[b][:, max(0, ND - 14):].sum((1, 2)) if e == 'aberto' else ow[b].sum((1, 2))
        if pr.max() < 2: pr = ow[b].sum((1, 2))
        pr = np.where(((iso[b] > 0) & (iso[b] < LIM['iso'])).any((1, 2)), pr, 0); do = [i for i, z in zip(b, pr) if z >= 2 and z >= .5 * pr.max()]; fx = '%s/INV%s' % (t, '01–11' if h == 0 else '12–22'); k = fx if not do or len(do) > 2 else pos[do[0]] + (' e ' + pos[do[1]][-2:] if len(do) == 2 else ''); j = int(w[-1]) if e == 'aberto' else int(n.argmax()); ot = [i for i in TS[t] if i not in set(b)]; a = slice(66 - A0, 216 - A0)
        s = ow[do].sum((0, 1)) if k != fx else None; add(g='terra', k=k, ts=t, h=h, pos=None if s is None else ('positivo' if s[1] > s[0] else 'negativo'), t='Fuga à terra' if k != fx else 'Tensão à terra deslocada, origem não localizada', est=e, ini=D[w[0]], fim=D[w[-1]], n=len(w),
            m=dict(n=len(w), h=round(float(nm(n[w])) / 60, 1), kwh=None if s is None else round(float(kat[do].sum()))), teto=int(s is not None and nm(iso[do][:, w[-7:], 72:120]) >= 19999), dd=dict(un='h', dc=1, v=[round(float(x) / 60, 1) for x in n], sn='horas com a tensão deslocada', tipo='b'),
            cv=dict(d=D[j], h0=330, st=5, un='V', dc=0, v=lst(nm(vn[b, j, a], 0)), ref=lst(nm(vn[ot, j, a], 0)) if ot else [None] * 150, sn='inversores 01 a 11' if h == 0 else 'inversores 12 a 22', rn='outra metade do eletrocentro'))
    i8 = np.where((iso[..., 48] > 0) & (iso[..., 48] < 3000), iso[..., 48], np.nan); v8 = np.empty_like(i8)
    for t, k in TS.items(): v8[k] = loo(i8[k])
    rz = i8 / v8; q = rz < LIM['cronico']
    for i in np.where((q.sum(1) >= LIM['cronico_dias']) & (nm(rz, 1) < .75))[0]:
        dd = np.where(q[i])[0]
        add(g='terra', k=pos[i], t='Isolação sempre menor que a dos vizinhos', est=est(dd, 3), ini=D[dd[0]], fim=D[dd[-1]], n=len(dd), m=dict(n=len(dd), h=None, kwh=None), med=round(float(nm(rz[i])), 2), dd=dict(un='kΩ', dc=0, v=lst(i8[i]), ref=lst(v8[i]), sn=pos[i], rn='mediana dos vizinhos', tipo='l'), cv=None)
    # ---- paradas: sozinho a zero com pelo menos 80 % dos vizinhos gerando
    pa = np.isfinite(p) & (p < 1) & (med >= 10) & (fon >= .8) & ~cong[..., None] & (ag > np.where(np.isfinite(ini), ini, F)[..., None]) & (ag <= vf[..., None]); fi = np.zeros((N, ND, F), bool)
    for a, b in INTERNA: fi |= (cod >= a) & (cod <= b)
    fid = fi.any(2); ev = collections.defaultdict(list); lote = pa.sum(0)
    for i, d in np.argwhere(pa.any(2) & ~tr):
        for g in blocos(np.where(pa[i, d])[0]):
            a, e = g[0], g[-1] + 1; x = np.where(okc[i, d, :a])[0]; y = np.where(okc[i, d, e:])[0]; mi = len(g) * 5
            real = min(mi, max(0, (e + y[0] - x[-1]) * 5 - (top[i, d, e + y[0]] - top[i, d, x[-1]]))) if len(x) and len(y) else mi
            if real < 5 or pa[TS[ts[i]]][:, d, max(0, a - 3):e + 3].any(1).sum() >= 4 or lote[d, max(0, a - 3):e + 3].max() >= 12: continue
            ev[i].append((int(d), int(a), float(real), float(np.nansum(pz[i, d, a:e]) / 12)))
    for i, q in ev.items():
        if fid[i].any() and all(fid[i, max(0, d - 1):d + 2].any() for d, *_ in q): continue        # a falha interna conta esta parada
        q = [x for x in q if not at[i, x[0]] or x[1] > 60]; mi = sum(x[2] for x in q)
        if mi < LIM['parada']: continue
        dd = sorted({x[0] for x in q}); j = max(q, key=lambda x: x[3])[0]; add(g='parada', k=pos[i], t='Parada no meio do dia', est=est(dd), ini=D[dd[0]], fim=D[dd[-1]], n=len(dd), m=dict(kwh=round(sum(x[3] for x in q)), n=len(dd)), mi=mi, cod=None, troca=None, horas=['%s %02d:%02d' % (D[d][5:], (a + A0) // 12, (a + A0) % 12 * 5) for d, a, *_ in q][:12],
            dd=dict(un='%', dc=0, v=lst(ep[i]), sn='energia do dia contra os vizinhos', tipo='l', cem=1), cv=curva(i, j, 60, 216))
    x = cob & ~tr & ~cong & ~baixa & ~fid & np.isfinite(vi) & (np.isnan(ini) | (atr >= 60)) & ~(df < 30)
    for i, d in np.argwhere(x):
        if x[TS[ts[i]], d].sum() >= 4: continue
        if ini[i, d] == ini[i, d]:
            y = min(F - 1, int(ini[i, d]) + 1); o = [z for z in TS[ts[i]] if z != i and okc[z, d, y]]
            if okc[i, d, y] and len(o) >= 4 and nm(top[o, d, y]) - top[i, d, y] < 30: continue             # so a leitura faltou: o contador de operacao andou
        e = int(ini[i, d]) if ini[i, d] == ini[i, d] else int(vf[i, d]); add(g='parada', k=pos[i], t='Partiu horas depois dos vizinhos', est=est([d]), ini=D[d], fim=D[d], n=1, m=dict(kwh=round(float(np.nansum(pz[i, d, int(vi[i, d]):e + 1]) / 12)), n=1), mi=float((e - vi[i, d]) * 5), cod=None, troca=None, horas=[], dd=dict(un='%', dc=0, v=lst(ep[i]), sn='energia do dia contra os vizinhos', tipo='l', cem=1), cv=curva(i, int(d), 60, 216))
    for t, k in TS.items():
        for d in np.where(fid[k].sum(0) >= 4)[0]: fid[k, d] = False                                 # em grupo: rede ou manobra
    for i in np.where(fid.any(1))[0]:
        dd = np.where(fid[i])[0]; cs = sorted({int(z) for z in cod[i, dd][fi[i, dd]]}); kw = 0; j = int(dd[np.argmin(np.nan_to_num(ep[i, dd], nan=-1))]); tz = None
        for d in dd: kw += float(np.nansum(np.where(np.nan_to_num(p[i, d]) < 1, pz[i, d], 0)) / 12)
        a = str(X['sn'][i, max(0, dd[0] - 1)])
        for d in range(dd[0], min(ND, dd[-1] + 5)):
            if a and str(X['sn'][i, d]) not in ('', a): tz = D[d]; break
        add(g='parada', k=pos[i], t='Falha interna do inversor', est='encerrado' if tz else est(dd), ini=D[dd[0]], fim=D[dd[-1]], n=len(dd), m=dict(kwh=round(kw), n=len(dd)), mi=None, cod='/'.join(map(str, cs)), troca=tz, horas=[], dd=dict(un='%', dc=0, v=lst(ep[i]), sn='energia do dia contra os vizinhos', tipo='l', cem=1), cv=curva(i, j, 60, 216))
    # ---- temperatura na mesma carga e reducao propria
    ti = fl(X['ti'], .1); ti[(ti <= 0) | (ti >= 100)] = np.nan; dT = np.full((N, ND), np.nan); nT = np.zeros((N, ND), int); tm = np.empty_like(ti); der = (st == 33024) & (p > 50); dkw = np.zeros((N, ND))
    for t, k in TS.items():
        P = np.where(val[k], p[k], np.nan); g = gera[k]; m = nm(np.where(g, P, np.nan), 0); m = np.where(g.sum(0) >= 5, m, np.nan); e = np.ones(m.shape, bool); e[:, :7] = False
        for z in range(1, 7): e[:, z:] &= np.abs(m[:, :-z] / m[:, z:] - 1) <= .10
        s = (np.abs(P / m - 1) <= .05) & (m >= 150) & np.isfinite(ti[k]) & e; x = np.where(s & (s.sum(0) >= 6), ti[k] - nm(np.where(s, ti[k], np.nan), 0), np.nan); dT[k] = nm(x, 2); nT[k] = np.isfinite(x).sum(2); tm[k] = nm(np.where(g, ti[k], np.nan), 0)
        o = g & ~der[k]; mo = nm(np.where(o, P, np.nan), 0); mo = np.where(o.sum(0) >= 3, mo, np.nan); dkw[k] = np.nansum(np.where(der[k], np.maximum(mo - P, 0), 0), 2) / 12
    dT[(nT < 6) | cong] = np.nan; dmin = der.sum(2) * 5; dz = nm(dT[:, -14:], 1); fr = der & (ti < 75) & (ti <= tm + 1.5) & (frd <= .15); fm = fr.sum(2) * 5; sob, M = historico(inv_dia, pos, TS)
    for i in range(N):
        tp = []; q = dz[i] >= LIM['temp']; s = not q and sob[i] >= LIM['subiu'] and M[i, -1] > 0 and not tr[i].any(); d1 = dmin[i].sum() >= LIM['der_min'] and (dmin[i] >= 10).sum() >= LIM['der_dias']; d2 = fm[i].sum() >= LIM['frio']
        if q: tp.append('temperatura_acima_vizinhos')
        if s: tp.append('temperatura_subindo')
        if d1: tp.append('derating_proprio')
        if d2: tp.append('derating_sem_calor')
        if not tp: continue
        w = set(); 
        if q: w |= set(np.where(dT[i] >= 1)[0])
        if s: w |= set(np.where(np.isfinite(dT[i]))[0])
        if d1: w |= set(np.where(dmin[i] >= 10)[0])
        if d2: w |= set(np.where(fm[i] > 0)[0])
        w = sorted(w); tem = q or s; j = int(dmin[i].argmax()) if dmin[i].max() > 0 else int(np.nan_to_num(dT[i], nan=-9).argmax()); lz = lambda A, n: dict(un='min', dc=0, v=lst(A), sn=n, tipo='b')
        add(g='temp', k=pos[i], t='Temperatura acima dos vizinhos e redução própria' if tem and (d1 or d2) else 'Temperatura acima dos vizinhos' if q else 'Temperatura subindo desde o meio do ano' if s else 'Redução própria sem temperatura acima dos vizinhos' if d2 else 'Redução própria por temperatura',
            est='aberto' if w[-1] >= ult - 4 else 'acompanhar', ini=D[w[0]], fim=D[w[-1]], n=int((dmin[i] > 0).sum()), m=dict(h=round(float(dmin[i].sum()) / 60, 1), dif=round(float(dz[i]), 1) if tem and dz[i] == dz[i] else None, kwh=(round(float(dkw[i].sum())) or None) if d1 or d2 or q else None), tipos=tp, sub=round(float(sob[i]), 1) if s else None, semc=int(fm[i].sum()) if d2 else None,
            dd=dict(un='°C', dc=1, v=lst(dT[i], 1), sn='diferença para os vizinhos na mesma carga', tipo='l') if tem else lz(dmin[i], 'minutos em redução própria'), cv=dict(curva(i, j, 72, 204, ti, '°C', 1, ref=tm[i, j, 72 - A0:204 - A0])))
    # ---- gera menos: ceu claro e sem limitacao, por hora
    ok = fv & ((st == 0) | (st == 37120)) & gera & np.isfinite(med) & ~cong[..., None]; H = np.full((N, 12), np.nan); Hn = H.copy(); raz = np.where(ok, p / med, np.nan)
    for h in range(6, 18):
        s = slice(h * 12 - A0, h * 12 - A0 + 12); q95 = np.empty(N)
        for t, k in TS.items(): q95[k] = np.nanpercentile(med[k[0], :, s], 97)
        q = q95[:, None, None]; x = raz[:, :, s]; m = med[:, :, s]; H[:, h - 6] = nm(np.where(m >= .7 * q, x, np.nan).reshape(N, -1), 1); Hn[:, h - 6] = nm(np.where((m <= .4 * q) & (m > 30), x, np.nan).reshape(N, -1), 1)
    meio = np.nanmean(H[:, 4:6], 1); bor = np.nanmean(H[:, [1, 2, 8, 9]], 1); nub = np.nanmean(Hn[:, 2:10], 1); cont = np.nansum(evz - ed, 1); lv = ok & (med >= 200) & (ag >= 48) & (ag <= 138); rl = np.nansum(np.where(lv, p, 0), 2) / np.where(lv.sum(2) >= 6, np.nansum(np.where(lv, med, 0), 2), np.nan)
    for i in range(N):
        geo = bor[i] < LIM['borda'] and meio[i] >= .97 and nub[i] - bor[i] >= .07; pl = meio[i] < LIM['meio'] and cont[i] > 0
        if not geo and not pl: continue
        w = np.where(rl[i] < .95)[0]
        if not len(w): continue
        if geo: s = np.array([(np.nansum(p[i, d, 168 - A0:198 - A0]) / max(1, np.nansum(med[i, d, 168 - A0:198 - A0]))) if np.nanmin(med[i, d, 168 - A0:192 - A0]) > 180 else 9 for d in range(ND)])
        else: s = np.array([(np.nansum(p[i, d, 114 - A0:138 - A0]) / max(1, np.nansum(med[i, d, 114 - A0:138 - A0]))) if np.nanmean(med[i, d, 114 - A0:138 - A0]) > 270 else 9 for d in range(ND)])
        s[np.isnan(ep[i]) | tr[i]] = 9; add(g='menos', k=pos[i], t='Gera menos de manhã e à tarde' if geo else 'Gera menos no meio do dia', est=est(w, 3), ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(kwh=round(float(cont[i])), pct=round(100 - float(nm(ep[i])), 1)), med='%.2f' % (bor[i] if geo else meio[i]), un='', dd=dict(un='%', dc=0, v=lst(ep[i]), sn='energia do dia contra os vizinhos', tipo='l', cem=1), cv=curva(i, int(s.argmin()), 60, 216))
    so = (st == 33280) & (fri >= .8) & (p < LIM['baixo'] * med) & (med > 50) & ~cong[..., None]
    sd = so.sum(2) >= 12; sd[:, sd.sum(0) >= 4] = False                                              # muitos no mesmo dia: ordem de limitacao em transicao
    for i in np.where(sd.any(1))[0]:
        w = np.where(sd[i])[0]; so[i, ~sd[i]] = False; add(g='menos', k=pos[i], t='Potência caiu sozinha, sem falha gravada', est=est(w), ini=D[w[0]], fim=D[w[-1]], n=len(w), m=dict(kwh=round(float((med[i] - p[i])[so[i]].sum() / 12)), pct=round(100 - float(nm(ep[i])), 1)), med=str(int(so[i].sum() * 5)), un='min', dd=dict(un='%', dc=0, v=lst(ep[i]), sn='energia do dia contra os vizinhos', tipo='l', cem=1), cv=curva(i, int(so[i].sum(1).argmax()), 60, 216))
    # energia contra os vizinhos, para a busca de qualquer equipamento
    en = {pos[i]: lst(ep[i]) for i in range(N)}
    json.dump(dict(dias=D, itens=O, atraso_dia=[int(x) for x in at.sum(0)], energia=en), open(saida, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(len(O), 'itens de inversor em', ND, 'dias', dict(collections.Counter(x['g'] for x in O)))

# o relatorio do teste usa os dois numeros da temperatura que subiu
def historico(pasta, pos, TS):
    """diferenca media do mes para os vizinhos (mesma energia do dia): o mes mais novo contra a mediana dos tres primeiros"""
    ix = {k: i for i, k in enumerate(pos)}; R = collections.defaultdict(dict); 
    for f in glob.glob(os.path.join(pasta, 'sg_inv_dia_M?.json')):
        for r in json.load(open(f, encoding='utf-8'))['serie']:
            i = ix.get(r['chave'])
            if i is not None and not r.get('parcial'): R[r['d']][i] = (r.get('e'), r.get('t_med'))
    dias = sorted(R); ms = sorted({d[:7] for d in dias if sum(x[:7] == d[:7] for x in dias) >= 8}); T = np.full((len(pos), len(dias)), np.nan)
    for j, d in enumerate(dias):
        e = np.full(len(pos), np.nan); t = e.copy()
        for i, (a, b) in R[d].items(): e[i] = np.nan if a is None else a; t[i] = np.nan if b is None else b
        for k in TS.values(): x = np.where(np.abs(e[k] / nm(e[k]) - 1) < .05, t[k], np.nan); T[k, j] = x - nm(x)
    if len(ms) < 6: return np.full(len(pos), np.nan), np.zeros((len(pos), 1))
    mm = np.array([d[:7] for d in dias]); M = np.stack([nm(T[:, mm == m], 1) for m in ms], 1); return M[:, -1] - nm(M[:, :3], 1), M
if __name__ == '__main__': main(*sys.argv[1:4])
