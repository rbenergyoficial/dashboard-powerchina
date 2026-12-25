"""barramento.py <pasta das fontes> <pasta de trabalho>
Grade de 5 min por eletrocentro desde 03/04/2026 (duas temperaturas do barramento, potência, limitação do ONS) em pt.npz, e os eventos de trava por
temperatura em ev_barra.json. O ajuste do barramento mudou em 06/10/2026 às 15 h: antes a trava começa perto de 88 °C, depois perto de 100 °C."""
import json, sys, os, glob, numpy as np, datetime as D
R0, TR = sys.argv[1:3]; J = lambda n: json.load(open(os.path.join(R0, n), encoding='utf-8'))
F = sorted(glob.glob(os.path.join(R0, 'sg_pt_M*_TS*.json'))); K = [os.path.basename(f)[6:-5] for f in F]; fim = max(x['d'] for x in J('sg_ts_dia.json')['serie'])
t0 = D.datetime(2026, 4, 3); ND = (D.date.fromisoformat(fim) - t0.date()).days + 1; N = ND * 288; ep = 1000 * (D.datetime(2026, 4, 3, 3) - D.datetime(1970, 1, 1)).total_seconds()
P = np.full((len(K), N), np.nan, 'f4'); A = P.copy(); B = P.copy()
for i, f in enumerate(F):
    for x in json.load(open(f, encoding='utf-8'))['serie']:
        j = int((x['ms'] - ep) // 300000)
        if 0 <= j < N: P[i, j] = np.nan if x['p'] is None else x['p']; A[i, j] = x['pt1'] or np.nan; B[i, j] = x['pt2'] or np.nan
nom = {x['chave'].replace('/', '_'): x['nom'] for x in J('sg_ts_dia.json')['serie']}; nom = np.array([nom[k] for k in K], 'f4') * 320 / 352
lim = np.full(N, -1, 'i1')
for d in J('ref_hora.json')['dias']:
    a = (D.date.fromisoformat(d['dia']) - t0.date()).days
    if 0 <= a < ND: lim[a * 288:a * 288 + 288] = np.repeat(np.array(d['lim'], 'i1'), 6)
np.savez(os.path.join(TR, 'pt.npz'), P=P, A=A, B=B, nom=nom, lim=lim, K=np.array(K))
with np.errstate(all='ignore'):
    T = np.fmax(A, B); R = P / nom[:, None]; tt = lambda j: t0 + D.timedelta(minutes=5 * int(j)); U = np.array([k[:2] for k in K]); V1 = (D.date(2026, 10, 6) - t0.date()).days * 288 + 15 * 12; ev = []
    import warnings; warnings.simplefilter('ignore')
    for i, k in enumerate(K):
        ot = (U == k[:2]) & (np.arange(len(K)) != i); ref = np.nanmedian(R[ot], 0); q = np.nan_to_num(T[i], nan=0); no = np.abs(R[i] - .8835) < .0035; j = 2
        while j < N - 2:
            if no[j] and no[j + 1] and max(q[j - 2:j + 2]) >= (88 if j < V1 else 97.5) and max(np.nan_to_num(R[i, j - 3:j])) > .895 and ref[j:j + 3].max() > .9:
                f = j
                while f + 1 < min(N, (j // 288 + 1) * 288):
                    if R[i, f + 1] > .892 or q[f + 1] < (79 if j < V1 else 89): break
                    f += 1
                ret = np.nansum(np.clip(ref[j:f + 1] - R[i, j:f + 1], 0, .15) * (ref[j:f + 1] > .8835) * (lim[j:f + 1] == 0)) * nom[i] * 5 / 60 / 1000
                ev.append(dict(k=k.replace('_', '/'), ini=tt(j).strftime('%Y-%m-%dT%H:%M'), fim=tt(f).strftime('%Y-%m-%dT%H:%M'), min=int((f - j + 1) * 5), t0=round(float(max(q[j - 2:j + 1])), 1), tmax=round(float(q[j:f + 1].max()), 1), tf=round(float(q[f]), 1), mwh=round(float(ret), 2), ons=round(float((lim[j:f + 1] == 1).mean()), 2), dep=int(j >= V1))); j = f
            j += 1
json.dump(ev, open(os.path.join(TR, 'ev_barra.json'), 'w')); print('barramento até', fim, '·', len(ev), 'eventos', sum(e['dep'] for e in ev), 'depois da mudança do ajuste')
