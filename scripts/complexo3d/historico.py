"""Histórico da página Complexo 3D do SIGO (lote complexo-3d, 01/01/2027): junta dias novos do supervisório ao que já está guardado.
Só lê arquivos já baixados pelo gen-complexo3d.js; não fala com a usina nem com a nuvem. Que medida é cada ponto vem do complexo3d_pontos.json (privado).
Uso: python historico.py <pasta das entradas> <pasta de saída> <AAAA-MM-DD> [...]
Entradas: complexo3d_*.json (o histórico de hoje), <banco>_<dia>.zip (série de 5 min) e alarms_<dia>.csv.gz. Saída: os mesmos complexo3d_*.json, com os dias novos.
_15 = um valor a cada 15 min, últimos 31 dias · _dia = [mínimo, média, máximo, leituras] por dia, até 400 dias · ev = eventos da subestação, 35 dias."""
import csv, datetime, gzip, io, json, os, re, sys, zipfile
GRUPOS = ('se', 'ppc', 'ts_M6M1M2M3M4', 'ts_M5M7M8M9')
def grupo(k):
    m = re.match(r'(M\d)\.\d\.', k)
    return ('ts_M6M1M2M3M4' if m.group(1) in ('M1', 'M2', 'M3', 'M4', 'M6') else 'ts_M5M7M8M9') if m else 'ppc' if re.match(r'(PC|M\d)\.', k) else 'se'
def num(x):
    try: return float(x)
    except ValueError: return None
def menos(dia, n): return (datetime.date.fromisoformat(dia) - datetime.timedelta(n)).isoformat()
def medida(h, R, L, exato):
    """média, linha a linha, das colunas cujo nome contém cada trecho (a primeira que tiver valor no dia); falta uma, falta a linha"""
    I = []
    for q in L:
        C = [i for i, c in enumerate(h) if (q + '|' in c + '|' if exato else q in c)]; C = [i for i in C if any(i < len(r) and r[i] not in ('', None) for r in R)]
        if not C: continue
        I.append(C[0])
    if not I: return None
    o = []
    for r in R:
        v = [x for x in (num(r[i]) for i in I if i < len(r)) if x is not None]; o.append(sum(v) / len(v) if len(v) == len(I) else None)
    return o
def le_dia(ent, dia, P):
    """{série: 288 valores} do dia"""
    o, Z, T = {}, {}, {}
    for k, (banco, arq, L, exato, faixa) in P['series'].items():
        if banco not in Z: z = zipfile.ZipFile(os.path.join(ent, '%s_%s.zip' % (banco, dia))); Z[banco] = (z, set(z.namelist()))
        z, N = Z[banco]
        if arq not in N: continue
        if (banco, arq) not in T: X = z.read(arq).decode('utf-8-sig').splitlines(); T[banco, arq] = (X[0].split(';'), [l.split(';') for l in X[1:] if l])
        V = medida(*T[banco, arq], L, exato)
        if V and faixa: V = [v if v is not None and faixa[0] <= v < faixa[1] else None for v in V]
        if V: o[k] = V
    for k, L in P['somas'].items():
        X = [o.get(c) for c in L]
        if all(X): o[k] = [None if any(v is None for v in x) else sum(x) for x in zip(*X)]
    return {k: v for k, v in o.items() if k not in P.get('so_soma', ())}
def eventos(ent, dia, P):
    J, f = set(), P['eventos']
    r = csv.reader(io.TextIOWrapper(gzip.open(os.path.join(ent, 'alarms_%s.csv.gz' % dia)), encoding='utf-8-sig', errors='replace', newline=''), delimiter=';'); h = next(r); I = [h.index(k) for k in f['campos']]
    for x in r:
        if not any(c.startswith(f['comeca']) for c in x): continue
        q, v, a, s, m, c = (x[i] for i in I)
        if c == '0' and not m.endswith('ESTADO'): continue
        g, w = re.search(r'\[([^\]]+)\]', a), re.search(r'\.([A-Z]+\d*(?:_\d+)?)_', s); J.add((q[:19], g.group(1) if g else a.split('.')[-1], w.group(1) if w else '', m, v))
    return J
def junta(ent, sai, dias):
    le = lambda n: json.load(open(os.path.join(ent, 'complexo3d_%s.json' % n), encoding='utf-8')); P = le('pontos'); Q = {g: le(g + '_15') for g in GRUPOS}; D = {g: le(g + '_dia') for g in GRUPOS}; E = {tuple(e) for e in le('ev')}; cont = {}
    for dia in sorted(dias):
        c = dict.fromkeys(GRUPOS, 0)
        for k, V in le_dia(ent, dia, P).items():
            g = grupo(k); x = [v for v in V if v is not None]
            if not x: continue
            c[g] += 1; n = 1 if g[:2] == 'ts' else 2
            D[g]['d'].setdefault(k, {})[dia] = [round(min(x), 3), round(sum(x) / len(x), 3), round(max(x), 3), len(x)]
            Q[g].setdefault(k, {})[dia] = [None if v is None else round(v, n) for v in V[::3]]
        for g in GRUPOS: D[g]['dias'] = sorted(set(D[g]['dias']) | {dia})
        N = eventos(ent, dia, P); E |= N; cont[dia] = dict(c, ev=len(N))
    u = max(D['se']['dias']); a15, ad, ae = menos(u, 30), menos(u, 399), menos(u, 35)
    for g in GRUPOS:
        for k in list(Q[g]):
            Q[g][k] = {d: v for d, v in sorted(Q[g][k].items()) if d >= a15}
            if not Q[g][k]: del Q[g][k]
        for k in list(D[g]['d']):
            D[g]['d'][k] = {d: v for d, v in sorted(D[g]['d'][k].items()) if d >= ad}
            if not D[g]['d'][k]: del D[g]['d'][k]
        D[g]['dias'] = [d for d in D[g]['dias'] if d >= ad]
    S = {**{g + '_15': Q[g] for g in GRUPOS}, **{g + '_dia': D[g] for g in GRUPOS}, 'ev': sorted(list(e) for e in E if e[0][:10] >= ae)}
    for n, o in S.items(): json.dump(o, open(os.path.join(sai, 'complexo3d_%s.json' % n), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    return {'ate': u, 'dias': cont}
if __name__ == '__main__': print(json.dumps(junta(sys.argv[1], sys.argv[2], sys.argv[3:])))
