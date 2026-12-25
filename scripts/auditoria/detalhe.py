"""dados de apoio das telas interativas · python detalhe.py <pasta das fontes> <pasta de saída>
auditoria_sensores.json: cada sensor das nove estações por dia. auditoria_operacao.json: perdas por dia e usina (com o que faltou) e o corte por mês, dia e motivo."""
import json, sys, os, collections as C, datetime as D
R0, SA = sys.argv[1:3]; EX = R0 + '/executivo.json'; J = lambda n: json.load(open(n, encoding='utf-8')); US = ['M%d' % i for i in range(1, 10)]
base = J(SA + '/auditoria_dados.json'); d0 = D.date.fromisoformat(base['dias'][0]); dias = [(d0 + D.timedelta(days=i)).isoformat() for i in range(base['dias'][1])]
def salva(n, o):
    json.dump(o, open(f'{SA}/{n}', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(n, os.path.getsize(f'{SA}/{n}') // 1024, 'KB')
# 1 · sensores: soma do dia só com o dia inteiro; médias com meia jornada ou mais
X = C.defaultdict(dict)
for r in J(R0 + '/estacao_dia.json')['serie']: X[r['u']][r['d']] = r
V = dict(poa=(1, 1, 2), ghi=(1, 1, 2), dni=(1, 1, 2), dif=(1, 1, 2), ta=(1, 0, 1), ur=(1, 0, 1), ws=(1, 0, 2), tm1=(1, 0, 1), tm2=(1, 0, 1), tm3=(1, 0, 1), tm4=(1, 0, 1), bat=(1, 0, 2))
o = {k: {u: [None if d not in X[u] or X[u][d].get(k) is None or (c and X[u][d]['n'] < 144) or X[u][d]['n'] < 72 else round(X[u][d][k], n) for d in dias] for u in US} for k, (_, c, n) in V.items()}
o['s1'], o['s2'] = ({u: base['serie'][u + '-suj'][i] for u in US} for i in (0, 1)); o['n'] = {u: [round(100 * X[u][d]['n'] / 144, 1) if d in X[u] else 0 for d in dias] for u in US}
salva('auditoria_sensores.json', dict(dias=base['dias'], v=o))
# 2 · perdas: o dia só entra com todos os inversores lidos do começo ao fim, nos dois lados, e com o medidor
P = J(R0 + '/perdas_diario.json')['serie']; fim = max(x['dia'] for x in J(EX)['corte_diario_ufv']); P = [x for x in P if x['dia'] <= fim]; sem = C.defaultdict(list); par = C.defaultdict(list)
for u in US:
    L = J(f'{R0}/sg_inv_dia_{u}.json')['serie']; todos = sorted({x['chave'] for x in L}); dd = C.defaultdict(dict)
    for x in L: dd[x['d']][x['chave']] = x
    for d, q in dd.items():
        sem[u, d] = [k for k in todos if k not in q]; par[u, d] = sorted(k for k, x in q.items() if x['parcial'])
def curto(L):   # onze inversores do mesmo eletrocentro viram "TS2 (11)"
    c = C.Counter(k.split('/')[1] for k in L); return [k for k in L] if len(L) <= 2 else [f'{t} ({n})' for t, n in sorted(c.items())]
per = {}
for u in US:
    per[u] = []
    for x in P:
        g = lambda k: x.get(f'{u}_{k}'); n = g('n_placa'); ok = g('n_cc') == n and g('n_conta') == n and g('e_med') is not None; m = None
        if not ok:
            a, b = sem[u, x['dia']], par[u, x['dia']]
            m = ['sem', len(a), curto(a)] if a else ['parcial', len(b), curto(b)] if b else ['medidor', 0, []] if g('e_med') is None else ['parcial', n - min(g('n_cc') or 0, g('n_conta') or 0), []]
        per[u].append([g('e_cc'), g('e_ca'), g('e_conta'), g('e_med'), g('consumo_mwh'), n - min(g('n_cc') or 0, g('n_conta') or 0) if n else None, 1 if ok else 0, m])
# 3 · corte: mês (o certo e a soma dos motivos) e dia por motivo
e = J(EX); dc = C.defaultdict(dict); nd = C.Counter()
for x in e['corte_diario_ufv']: dc[x['ufv']][x['dia']] = x
mes = {}; MO = {(x['mes'], x['ufv']): x['razoes_mwh'] for x in e['motivo_ufv']}; CM = {(x['mes'], x['ufv']): x['cortado_mwh'] for x in e['serie_ufv']}
for u in US:
    mes[u] = []
    for m in sorted({a for a, b in MO if b == u}):
        q = [x['cortado_mwh'] or 0 for d, x in dc[u].items() if d[:7] == m]; cheio = q and m + '-01' in dc[u]; r = MO[m, u]
        mes[u].append([m, round(sum(q) if cheio else CM.get((m, u)) or 0), *[round(r.get(k) or 0) for k in ('ENE', 'CNF', 'REL')]])
D2 = sorted({d for u in US for d in dc[u]})
dia = {u: [[round((dc[u].get(d, {}).get('razoes_mwh') or {}).get(k) or 0, 1) for k in ('ENE', 'CNF', 'REL')] for d in D2] for u in US}
salva('auditoria_operacao.json', dict(perdas=dict(dias=[x['dia'] for x in P], u=per), corte=dict(mes=mes, dias=D2, dia=dia)))
m = fim[:7]; ix = [i for i, x in enumerate(P) if x['dia'][:7] == m]
print({u: sum(per[u][i][6] for i in ix) for u in US}, 'Complexo', sum(all(per[u][i][6] for u in US) for i in ix), 'esperado', base['perdas'])
for u in US: print(u, [(P[i]['dia'], per[u][i][7]) for i in ix if not per[u][i][6]], mes[u][-3:])
print({x['dia'][:7]: sum(all(per[u][i][6] for u in US) for i, x2 in enumerate(P) if x2['dia'][:7] == x['dia'][:7]) for x in P})
