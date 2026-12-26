"""achados_inversores.py <pasta das fontes> <pasta de trabalho> <pasta de saída>
Eventos do barramento, inversores sem leitura, limitados sozinhos ou que não seguem a limitação, e strings com perda real."""
import json, sys, glob, os, collections as C, statistics as S, datetime as D, numpy as np
from sem_leitura import classifica
R0, TR, PS = sys.argv[1:4]; AD, SA = os.path.join(PS, 'auditoria_dados.json'), os.path.join(PS, 'auditoria_inversores.json'); J = lambda n: json.load(open(os.path.join(R0, n), encoding='utf-8'))
base = json.load(open(AD, encoding='utf-8')); d0 = D.date.fromisoformat(base['dias'][0]); nd = base['dias'][1]; dias = [(d0 + D.timedelta(days=i)).isoformat() for i in range(nd)]
z = np.load(os.path.join(TR, 'pt.npz')); P, A, B, nom, lim, K = (z[k] for k in ('P', 'A', 'B', 'nom', 'lim', 'K')); N = P.shape[1]; T = np.fmax(A, B); R = P / nom[:, None]
t0 = D.datetime(2026, 4, 3); tt = lambda j: t0 + D.timedelta(minutes=5 * int(j)); U = np.array([k[:2] for k in K]); ix = {k.replace('_', '/'): i for i, k in enumerate(K)}
f1 = lambda v, n=1: None if v is None or not np.isfinite(v) else round(float(v), n)
# 1 · eventos do barramento, com a série de 5 min dos que o painel abre
ev = json.load(open(os.path.join(TR, 'ev_barra.json'))); abre = ev
for e in ev:
    e['s'] = None
    if e in abre:
        i = ix[e['k']]; j0 = int((D.datetime.fromisoformat(e['ini']) - t0).total_seconds() // 300) - 18; j1 = int((D.datetime.fromisoformat(e['fim']) - t0).total_seconds() // 300) + 12; ot = (U == e['k'][:2]) & (np.arange(len(K)) != i)
        e['s'] = dict(h=tt(j0).strftime('%H:%M'), t=[f1(v) for v in T[i, j0:j1]], p=[f1(100 * v) for v in R[i, j0:j1]], o=[f1(100 * v) for v in np.nanmedian(R[ot, j0:j1], 0)])
V2 = (D.date(2026, 10, 9) - t0.date()).days * 288; q = (T >= 95.5) & (R > .895); q[:, :V2] = False
seg = 0
for i in range(len(K)):
    r = 0
    for j in range(V2, N): r = r + 1 if q[i, j] else 0; seg = max(seg, r)
dz = (tt(N - 1).date().replace(day=1) - t0.date()).days * 288
quente = sorted([dict(k=k.replace('_', '/'), t=f1(np.nanmax(T[i, dz:])), h90=round(float((T[i, dz:] >= 89.8).sum() / 12), 1), h95=round(float((T[i, dz:] >= 95).sum() / 12), 1)) for i, k in enumerate(K)], key=lambda x: -x['t'])[:10]
# máxima do dia e horas quentes de cada eletrocentro, para o mês e a usina que a pessoa escolher
nh = N // 288; Tq = T[:, :nh * 288].reshape(len(K), nh, 288); tmx = {k.replace('_', '/'): [f1(np.nanmax(v)) if np.isfinite(v).any() else None for v in Tq[i]] for i, k in enumerate(K)}
h90 = {k.replace('_', '/'): {str(j): round(float(c) / 12, 1) for j, c in enumerate((Tq[i] >= 89.8).sum(1)) if c} for i, k in enumerate(K)}
# 2 · redução do próprio inversor: fração do tempo com carga alta, por temperatura interna; e o resumo de cada dia lido
BS = J('auditoria_base.json')['der']; fx = {int(k): v for k, v in BS['fx'].items()}; dd = BS['dias']; frio = BS['frio']   # amostra de dias lidos a cada 5 min, inversor a inversor: levantamento fixo
# 3 · resumo do dia de cada inversor
L = []
for m in range(1, 10): L += J(f'sg_inv_dia_M{m}.json')['serie']
G = C.defaultdict(list)
for x in L:
    if not x['parcial'] and x['e'] is not None and x['lim_pct'] is not None: G[(x['d'], x['ufv'] + '/' + x['ts'])].append(x)
rel = C.defaultdict(dict); so = C.defaultdict(list); nao = C.defaultdict(list); livre = {}
for (d, t), g in G.items():
    if len(g) < 6: continue
    me = S.median(x['e'] for x in g); ml = S.median(x['lim_pct'] for x in g); livre[(d, t)] = me > 1200 and ml < 60
    if me <= 200: continue
    for x in g:
        rel[x['chave']][d] = x['e'] / me; df = x['lim_pct'] - ml
        if df >= 20: so[x['chave']].append((d, me - x['e']))
        if df <= -20 and ml >= 20: nao[x['chave']].append((d, x['e'] - me))
def per(v): return dict(ini=min(a for a, b in v), fim=max(a for a, b in v), n=len(v), mwh=round(sum(b for a, b in v) / 1000, 1))
sozinho = [dict(k=k, **per(v)) for k, v in so.items() if len(v) >= 10]; naoseg = sorted([dict(k=k, **per(v)) for k, v in nao.items() if len(v) >= 10], key=lambda x: -x['n'])
# strings sem corrente: a energia do inversor contra os pares, antes e depois
M = C.defaultdict(list); al = J('sg_str_alarme.json')
for x in al['serie']:
    if x['classe'] == 'morta': M[f"{x['ufv']}/{x['ts']}/{x['inv']}"].append((x['str'], x['desde']))
strs = []
for k, v in sorted(M.items()):
    a, b = min(y for x, y in v), max(y for x, y in v); t = k.rsplit('/', 1)[0]; de = [r for d, r in rel[k].items() if d >= b and livre.get((d, t))]; an = [r for d, r in sorted(rel[k].items()) if d < a and livre.get((d, t))][-25:]
    e = 1 - len(v) / 22; dp = S.median(de) if de else None; strs.append(dict(k=k, s=sorted(x for x, y in v), d=a, d2=b, an=f1(100 * S.median(an)) if an else None, dp=f1(100 * dp) if dp else None, n=len(de), esp=round(100 * e, 1), r='poucos' if len(de) < 3 else 'perda' if dp < (1 + e) / 2 else 'leitura'))
iso = C.defaultdict(set); isom = C.Counter()
for x in L:
    if x['falha'].get('39'): isom[x['d'][:7]] += 1; iso[x['chave']].add(x['d'])
ultd = max(x['d'] for x in L); iso_dez = sorted(k for k, v in iso.items() if max(v)[:7] == ultd[:7])
# 4 · achados na linha do tempo
W = []; SE = {}
def serie(fn): return [fn(d) for d in dias]
for u in sorted({e['k'][:2] for e in ev if e['dep']}):
    E = [e for e in ev if e['dep'] and e['k'][:2] == u]; q2 = [i for i in range(len(K)) if K[i][:2] == u]; mx = np.nanmax(T[q2], 0)[:N // 288 * 288].reshape(-1, 288); dm = {(t0.date() + D.timedelta(days=i)).isoformat(): f1(np.nanmax(v)) if np.isfinite(v).any() else None for i, v in enumerate(mx)}
    W.append(dict(id=u + '-barra', tipo='barra', g='inv', u=u, est='acompanhar', desde=E[0]['ini'], ate=None, dias=None, ets=sorted({e['k'] for e in E}), n=len(E), ult=E[-1]['ini'], v=[max(max(e['tmax'], e['t0']) for e in E), round(sum(e['mwh'] for e in E), 1)])); SE[u + '-barra'] = serie(dm.get)
for lst, tp in ((sozinho, 'sozinho'), (naoseg, 'naosegue')):
    for x in lst:
        i = x['k'].replace('/', '-') + '-' + tp; W.append(dict(id=i, tipo=tp, g='inv', u=x['k'][:2], k=x['k'], est=(ab := (D.date.fromisoformat(ultd) - D.date.fromisoformat(x['fim'])).days <= 3) and 'aberto' or 'encerrado', desde=x['ini'] + 'T00:00', ate=None if ab else x['fim'] + 'T00:00', dias=(D.date.fromisoformat(x['fim']) - D.date.fromisoformat(x['ini'])).days + 1, n=x['n'], v=[x['mwh']], frio=next((dict(d=d, **v) for d, v in frio.items() if v['k'] == x['k']), None))); SE[i] = serie(lambda d: f1(100 * rel[x['k']][d]) if d in rel[x['k']] else None)
for x in strs:
    if x['r'] == 'perda': i = x['k'].replace('/', '-') + '-string'; W.append(dict(id=i, tipo='string', g='inv', u=x['k'][:2], k=x['k'], est='aberto', desde=x['d'] + 'T00:00', ate=None, dias=(D.date.fromisoformat(ultd) - D.date.fromisoformat(x['d'])).days + 1, s=x['s'], v=[x['an'], x['dp'], x['esp']])); SE[i] = serie(lambda d: f1(100 * rel[x['k']][d]) if d in rel[x['k']] else None)
vis = {}
for x in L: vis[x['chave']] = max(vis.get(x['chave'], ''), x['d'])
for k, v, f, tp, nv in classifica(vis, ultd, J('sg_ident.json').get('sem_posicao') or []):   # sem leitura há três dias ou mais: parado, ou trocado e ainda sem posição
    i = k.replace('/', '-') + '-' + tp; W.append(dict(id=i, tipo=tp, g='inv', u=k[:2], k=k, est='aberto', desde=(D.date.fromisoformat(v) + D.timedelta(days=1)).isoformat() + 'T00:00', ate=None, dias=f, ult=v, v=[], nv=nv)); SE[i] = serie(lambda d: f1(100 * rel[k][d]) if d in rel[k] else None)
an, de = [e for e in ev if not e['dep']], [e for e in ev if e['dep']]
o = dict(fim=max(x['d'] for x in L), ev=ev, resumo=dict(antes=[len(an), len({e['k'] for e in an}), round(sum(e['mwh'] for e in an), 1)], depois=[len(de), len({e['k'] for e in de}), round(sum(e['mwh'] for e in de), 1)], t_ini=[min(e['t0'] for e in de), max(e['t0'] for e in de)], acima95=int(q.sum()), ets95=int(q.any(1).sum()), seguido=seg * 5), quente=quente, der=dict(fx=[[x, *fx[x]] for x in sorted(fx)], dias=dd), strs=strs, somadas=sum(x['classe'] == 'somada' for x in al['serie']), fracas=sum(x['classe'] == 'fraca' for x in al['serie']), sozinho=sozinho, naoseg=naoseg, iso=dict(mes=sorted(isom.items()), dez=iso_dez, inv={k: sorted(v) for k, v in sorted(iso.items())}), dias=[t0.date().isoformat(), nh], tmx=tmx, h90=h90, rel={k: [f1(100 * rel[k][d]) if d in rel[k] else None for d in ((t0.date() + D.timedelta(days=i)).isoformat() for i in range(nh))] for k in sorted({x['k'] for x in strs} | {x['k'] for x in sozinho + naoseg})}, achados=W, serie=SE)
json.dump(o, open(SA, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('inversores até', o['fim'], '·', len(W), 'achados ·', os.path.getsize(SA) // 1024, 'KB')
