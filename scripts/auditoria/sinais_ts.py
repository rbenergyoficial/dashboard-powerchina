# sinais_ts.py <pasta com aud_sinais_<dia>.npz e aud_estacao_<dia>.npz> <saida.json> - os sinais dos eletrocentros na janela (ate 60 dias)
# Teto do barramento: 100 C liga e 90 C desliga (ajuste em vigor desde 14/10/2026). Os outros limites sao estatisticos, aprovados com a previa de 30/12/2026.
import sys, os, glob, json, collections, warnings, numpy as np
warnings.filterwarnings('ignore'); nm = np.nanmedian; JAN = 60
LIM = dict(quente=5.5, degrau=5., esfriou=5., noite=10., enr=120., reativo=2., pid=8)
def lst(a, n=0): return [None if x != x else (int(round(float(x))) if n == 0 else round(float(x), n)) for x in a]
def blocos(w, gap=1): return np.split(w, np.where(np.diff(w) > gap)[0] + 1) if len(w) else []
def hm(k): return '%02d:%02d' % (k // 12, k % 12 * 5)
def main(pasta, saida, mostra=''):
    F = sorted(glob.glob(os.path.join(pasta, 'aud_sinais_*.npz')))[-JAN:]; Z = [np.load(f) for f in F]; D = [str(z['dia']) for z in Z]; T = [str(x) for x in Z[-1]['ts']]; ND = len(D); n = len(T); ult = ND - 1; us = np.array([t[:2] for t in T]); O = []; X = {k: np.stack([z['t_' + k] for z in Z], 1).astype(float) for k in ('pt1', 'pt2', 'P', 'Q', 'oleo', 'enr', 'vab', 'nv')}
    um = np.array([not np.isfinite(X['pt2'][i]).any() for i in range(n)]); pos = [str(x) for x in Z[-1]['pos']]; IT = {t: [i for i, q in enumerate(pos) if q.rsplit('/', 1)[0] == t] for t in T}; ninv = np.array([len(IT[t]) for t in T]); nu = np.array([int(q[-2:]) for q in pos])
    pi = np.stack([z['i_p'] for z in Z], 1).astype(np.float32); pi[pi == -32768] = np.nan; pi *= .1; st = np.stack([z['i_st'] for z in Z], 1); A0 = 48; FI = pi.shape[2]
    def est(dd, k=3): return 'aberto' if max(dd) >= ult - 4 else 'acompanhar' if len(dd) >= k and max(dd) >= ult - 29 else 'encerrado'
    def add(**x): x['u'] = x['k'][:2]; x['a'] = 'ts'; O.append(x)
    ot = lambda i, m=None: [q for q in range(n) if us[q] == us[i] and q != i and (m is None or m[q])]
    # ---- barramento na mesma carga: contra a mediana da frota (os de dois barramentos entre si, os de um entre si), 11:00 a 15:30
    S = np.hypot(X['P'], X['Q']) / 1e3 / np.where(ninv > 11, 7040., 3520.)[:, None, None]; s2 = (S ** 2).reshape(n, -1); a = 1 - np.exp(-5 / 90); E = np.empty_like(s2); c = np.zeros(n)
    for k in range(s2.shape[1]): v = s2[:, k]; c = np.where(np.isfinite(v), c + a * (np.nan_to_num(v) - c), c); E[:, k] = c
    E = E.reshape(n, ND, 288); C = [(i, 1) for i in range(n)] + [(i, 2) for i in range(n) if not um[i]]; M = np.full((len(C), ND), np.nan); J = slice(132, 186)
    for g in (True, False):
        q = [z for z, (i, k) in enumerate(C) if um[i] == g]
        if len(q) < 4: continue
        Y = np.array([X['pt%d' % C[z][1]][C[z][0]] for z in q])[:, :, J]; x = np.array([E[C[z][0]] for z in q])[:, :, J]; xr = nm(x, 0); d = Y - nm(Y, 0) - 42 * (x - xr); d = np.where((np.abs(x - xr) < .12) & (xr > .4), d, np.nan); m = nm(d, 2); m[np.isfinite(d).sum(2) < 9] = np.nan; M[q] = m
    def barra(t, z, b, tipo, W, hot, hh, mx, ant, dep):
        v = W[b]; ok = np.where(np.isfinite(v))[0]; g = 0; cp = 0; s = C[z[b]][1]; A = X['pt%d' % s]
        for k in range(3 if tipo == 'd' else 4, len(ok) - 2):
            y = nm(v[ok[k:]]) - (nm(v[ok[max(0, k - 10):k]]) if tipo == 'd' else nm(v[ok[:k]]))
            if (y > g) if tipo == 'd' else (abs(y) > abs(g)) if tipo == 'q' else (y < g): g, cp = y, int(ok[k])
        if tipo != 'd' and len(ok) >= 8:                                                          # o dia da mudanca: o corte que deixa cada lado mais perto da propria mediana
            sad = lambda k: float(np.abs(v[ok[:k]] - nm(v[ok[:k]])).sum() + np.abs(v[ok[k:]] - nm(v[ok[k:]])).sum()); k = min(range(4, len(ok) - 2), key=sad); cp = int(ok[k]); g = nm(v[ok[k:]]) - nm(v[ok[:k]])
        q = tipo != 'e'; deg = tipo == 'd' or (q and g >= LIM['degrau'] and cp >= 14 and nm(v[:cp]) < 2); w = np.arange(cp, ND) if deg else np.where(v >= LIM['quente'])[0] if q else np.where(np.isfinite(v[:cp]))[0]
        if not len(w): return
        fim = ND if q else cp; j = int(np.nanargmax(np.where(np.arange(ND) < fim, mx, np.nan))); rf = [i for i in range(n) if um[i] and i != t] if um[t] else ot(t)
        add(k=T[t], g='quente', t='Esfriou depois de rodar mais quente' if not q else 'Esquentou de um dia para o outro' if deg else 'Barramento lê acima dos outros, até à noite' if um[t] else 'Barramento mais quente que os outros na mesma carga', est='aberto' if q else 'encerrado', ini=D[w[0]], fim=D[w[-1]] if q else D[max(0, cp - 1)], n=len(w),
            m=dict(k=round(float(g if deg or not q else dep[b]), 1), h=round(float(hh[:fim].sum()), 1), max=round(float(np.nanmax(mx)), 1)), pt='PT %d' % s, mud=None if q else D[cp], dia=D[j], dep=round(float(hh[fim:].sum()), 1), dd=dict(un='°C', dc=1, v=lst(v, 1), sn='acima dos outros na mesma carga', tipo='l'),
            cv=dict(d=D[j], h0=300, st=5, un='°C', dc=1, v=lst(A[t, j, 60:228], 1), ref=lst(nm(np.fmax(X['pt1'], X['pt2'])[rf][:, j, 60:228], 0), 1), sn='%s, barramento %d' % (T[t], s), rn='mediana dos outros %d com um barramento' % len(rf) if um[t] else 'mediana dos outros da usina'))
    for t in range(n):
        z = [q for q, (i, k) in enumerate(C) if i == t]; W = M[z]; dep = nm(W[:, -20:], 1); ant = nm(W[:, :15], 1); hot = np.fmax(X['pt1'][t], X['pt2'][t]); hh = (hot >= 90).sum(1) / 12; mx = np.nanmax(hot, 1)
        if mostra: print(T[t], um[t], np.round(ant, 1), np.round(dep, 1), 'max', np.round(np.nanmax(mx), 1), 'h90', round(float(hh.sum()), 1))
        casos = []
        if np.isfinite(dep).any() and np.nanmax(dep) >= LIM['quente']: casos.append((int(np.nanargmax(dep)), 'q'))
        else:
            for b in range(len(z)):                                                               # esquentou ha poucos dias: a mediana de 20 dias ainda nao mostra
                v = W[b]; ok = np.where(np.isfinite(v))[0]
                if len(ok) >= 14 and max((nm(v[ok[-k:]]) - nm(v[ok[-k - 10:-k]]) if nm(v[ok[-k:]]) >= 5 else 0) for k in (3, 4, 5, 6)) >= LIM['degrau']: casos.append((b, 'd')); break
        if ND >= 30 and np.isfinite(ant).any() and np.nanmax(ant - dep) >= LIM['esfriou'] and ant[int(np.nanargmax(ant - dep))] >= 3.5: casos.append((int(np.nanargmax(ant - dep)), 'e'))
        for b, tipo in casos: barra(t, z, b, tipo, W, hot, hh, mx, ant, dep)
    # ---- metade parada e eletrocentro inteiro sem tensao 
    par = np.isin(st, [21760, 32768, 4864, 5376]) & ~(pi > 1)
    for t in range(n):
        I = np.array(IT[T[t]]); H = [I[nu[I] <= 11], I[nu[I] > 11]]
        for d in range(ND):
            f = ((st[I, d] == 21760) & ~(pi[I, d] >= 1)).mean(0) >= .5; o = nm(pi[[IT[T[q]][0] for q in ot(t)], d], 0) if ot(t) else np.full(FI, np.nan)
            for h, b in enumerate(H):
                if len(b) < 4 or len(H[1 - h]) < 4: continue
                q = (par[b, d].mean(0) >= .5) & (np.nanmean(np.nan_to_num(pi[H[1 - h], d]) > 5, 0) >= .5)
                for g in blocos(np.where(q)[0], 3):
                    if len(g) < 3: continue
                    r = nm(pi[H[1 - h], d], 0); kw = float(np.nansum(np.maximum(r[g] - np.nan_to_num(pi[b, d][:, g]), 0)) / 12)
                    if kw < 300: continue
                    a, c = (nm(np.nan_to_num(pi[x, d]), 0) for x in (b, H[1 - h])); add(k=T[t], g='metade', t='Metade dos inversores parada', est=est([d]), ini=D[d], fim=D[d], n=1, m=dict(kwh=round(kw)), hor='%s a %s' % (hm(int(g[0]) + A0), hm(int(g[-1]) + A0 + 1)), met='01 a 11' if h == 0 else '12 a 22', dd=None,
                        cv=dict(d=D[d], h0=330, st=5, un='kW', dc=0, v=lst(a[66 - A0:216 - A0]), ref=lst(c[66 - A0:216 - A0]), sn='inversores %s, mediana' % ('01 a 11' if h == 0 else '12 a 22'), rn='a outra metade'))
    V = X['vab'].reshape(n, -1); baixo = V < 300; vz = {}
    for t in range(n):
        o = ot(t)
        if not o: continue
        q = baixo[t] & (np.nanmax(np.where(np.isfinite(V[o]), V[o], 0), 0) > 700)
        F_ = (np.stack([((st[IT[T[t]], d] == 21760) & ~(pi[IT[T[t]], d] >= 1)).mean(0) for d in range(ND)]) >= .5); q2 = np.zeros((ND, 288), bool); q2[:, A0:A0 + FI] = F_; oo = np.stack([np.stack([((st[IT[T[x]], d] == 21760)).mean(0) for d in range(ND)]) for x in o]) >= .5; q2[:, A0:A0 + FI] &= ~oo.all(0); q = q | q2.reshape(-1); sem = ~np.isfinite(V[t]) 
        pp = X['P'].reshape(n, -1); ge = np.cumsum(np.nan_to_num(pp[t]) > 1e5); w = np.where(q)[0]; G = np.split(w, [i + 1 for i in range(len(w) - 1) if w[i + 1] - w[i] > 160 or ge[w[i + 1]] > ge[w[i]]]) if len(w) else []
        for g in G:                                                                              # a noite sem leitura une as pontas; geracao no meio separa
            if len(g) < 6: continue
            a, b = int(g[0]), int(g[-1]) + 1; h = (b - a) / 12
            if h < 3: continue
            kw = float(np.nansum(np.maximum(nm(pp[o][:, a:b] / ninv[o][:, None], 0) * ninv[t] - np.nan_to_num(pp[t, a:b]), 0)) / 12 / 1000); d = a // 288
            if kw < 10 or np.nanmedian(np.nan_to_num(pp[t, a:b])) > 1e5: continue
            j = min(ND - 1, d + (1 if kw > 1000 and b // 288 > d else 0)); vz[t] = 1
            add(k=T[t], g='metade', t='Eletrocentro inteiro sem tensão', est=est([b // 288 if b // 288 < ND else ult]), ini=D[d], fim=D[min(ult, (b - 1) // 288)], n=min(ult, (b - 1) // 288) - d + 1, m=dict(kwh=round(kw)), hor='%s/%s %s a %s/%s %s' % (D[d][8:], D[d][5:7], hm(a % 288), D[min(ult, (b - 1) // 288)][8:], D[min(ult, (b - 1) // 288)][5:7], hm(b % 288)), dd=None,
                cv=dict(d=D[j], h0=240, st=5, un='kW', dc=0, v=lst(X['P'][t, j, 48:228] / 1000, 2), ref=lst(nm(X['P'][o][:, j, 48:228], 0) / 1000, 2), sn=T[t], rn='mediana dos outros da usina'))
    # ---- transformador do eletrocentro: enrolamento contra o oleo
    for t in range(n):
        o, w = X['oleo'][t], X['enr'][t]
        if not np.isfinite(w).any(): continue
        y = (w > LIM['enr']).sum(1) / 12; dn = nm(np.where(w < 200, w - o, np.nan)[:, :48], 1); q = np.where(y > 0)[0]
        if mostra: print('trafo', T[t], round(float(y.sum()), 1), len(q), np.round(nm(dn[-14:]), 1), np.round(nm(dn[:20]), 1))
        if len(q) >= 5 and y.sum() >= 5: add(k=T[t], g='trafo', t='Sensor do enrolamento com leitura inválida', est=est(q), ini=D[q[0]], fim=D[q[-1]], n=len(q), m=dict(h=round(float(y.sum())), k=None), dd=dict(un='h', dc=1, v=lst(y, 1), sn='horas por dia com leitura inválida', tipo='b'), cv=None)
        elif nm(dn[-14:]) >= LIM['noite'] or (nm(dn[-14:]) >= 6 and nm(dn[-14:]) - nm(dn[:20]) >= 2):
            f = nm(dn[-14:]) >= LIM['noite']; q = np.where(dn >= (LIM['noite'] / 2))[0]; add(k=T[t], g='trafo', t='Sensor do enrolamento com desvio fixo' if f else 'Sensor do enrolamento se afasta do óleo', est=est(q), ini=D[q[0]], fim=D[q[-1]], n=len(q), m=dict(h=None, k=round(float(nm(dn[-14:])), 1)), dd=dict(un='°C', dc=1, v=lst(dn, 1), sn='enrolamento menos óleo, sem carga', tipo='l'), cv=None)
    # ---- reativo a noite, relogio, leitura e PID
    Qn = nm(X['Q'][:, :, :48] / 1e3, 2); qi = np.abs(Qn) / ninv[:, None]; fr = nm(qi, 0)
    for t in range(n):
        q = np.where((qi[t] < LIM['reativo']) & (fr > 10))[0]
        if len(q) >= 10: add(k=T[t], g='com', t='Único que não entrega reativo à noite' if sum(((qi[x] < LIM['reativo']) & (fr > 10)).sum() >= 10 for x in range(n)) == 1 else 'Não entrega reativo à noite', est=est(q), ini=D[q[0]], fim=D[q[-1]], n=len(q), m={}, dd=dict(un='kvar', dc=0, v=lst(np.abs(Qn[t])), ref=lst(nm(np.abs(Qn[ot(t)]), 0)), sn=T[t], rn='mediana dos outros da usina', tipo='l'), cv=None)
    V = np.where(V < 600, np.nan, V); dv = np.diff(V, axis=1); r0 = nm(dv, 0); h = np.arange(dv.shape[1]) % 288; noi = (h < 54) | (h > 222)
    for t in range(n):
        L = []
        for w in range(ND - 8, -1, -8):
            s = np.arange(w * 288, min((w + 8) * 288, dv.shape[1])); m = noi[s]; a = dv[t, s]; cs = []
            for k in range(-3, 4): x = a[10:-10]; y = r0[s][10 + k:len(s) - 10 + k]; ok = np.isfinite(x) & np.isfinite(y) & m[10:-10] & (np.abs(x) < 40); cs.append(np.corrcoef(x[ok], y[ok])[0, 1] if ok.sum() > 200 else np.nan)
            L.append(int(np.nanargmax(cs)) - 3 if np.isfinite(cs).any() else 0)
        if mostra and any(L): print('relogio', T[t], L)
        if len(L) >= 2 and L[0] and L[0] == L[1]:
            k = next((i for i, x in enumerate(L) if x != L[0]), len(L)); add(k=T[t], g='com', t='Relógio do coletor %s %d minutos' % ('atrasado' if L[0] > 0 else 'adiantado', abs(L[0]) * 5), est='aberto', ini=D[max(0, ND - 8 * k)], fim=D[-1], n=min(ND, 8 * k), m={}, dd=None, cv=None)
    lum = np.zeros((ND, 288), bool); lum[:, 72:204] = True
    for t in range(n):
        fa = np.stack([(~np.isfinite(pi[IT[T[t]], d]) | (st[IT[T[t]], d] >= 65000)).mean(0) for d in range(ND)]); q = (fa >= .5).sum(1) * 5; parc = fa.sum(1) * ninv[t] / 12
        for d in np.where((q >= 120) | (parc >= 25))[0]:
            if np.isfinite(X['P'][t, d, A0:A0 + FI]).mean() < .3: continue
            b = q[d] >= 120; add(k=T[t], g='com', t='Inversores sem leitura no coletor', est=est([d]), ini=D[d], fim=D[d], n=1, m={}, med='%.1f' % (q[d] / 60 if b else parc[d]), un='h' if b else 'h de inversor', dd=None, cv=dict(d=D[d], h0=0, st=5, un='kW', dc=0, v=lst(X['P'][t, d] / 1000, 2), ref=lst(nm(X['P'][ot(t), d], 0) / 1000, 2), sn=T[t] + ', medição do eletrocentro', rn='mediana dos outros da usina'))
    pid = collections.defaultdict(dict)
    for d, z in enumerate(Z):
        for nome, a in zip(z['pidn'], z['pid']):
            q = a[:, 4] == LIM['pid']
            if q.any(): pid[str(nome).split()[0]][d] = float(np.nanmedian(a[q, 3]))
    for k, v in pid.items(): q = sorted(v); add(k=k, g='com', t='Caixa PID com alarme em hora quente', est=est(q, 1), ini=D[q[0]], fim=D[q[-1]], n=len(q), m={}, med='%.0f' % np.median(list(v.values())), dd=None, cv=None)
    json.dump(dict(dias=D, itens=O), open(saida, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(len(O), 'itens de eletrocentro em', ND, 'dias', dict(collections.Counter(x['g'] for x in O)))
if __name__ == '__main__': main(*sys.argv[1:4])
