"""fontes_contas.py <pasta das fontes> <pasta de saída>
Da energia bruta à líquida, SAGER contra medidor, disponibilidade inválida no ONS e as contas que saem com dois valores entre páginas.
A situação dos medidores não sai daqui: a página lê a leitura viva."""
import json, sys, os, glob, statistics as S, collections as C, datetime as D
R0, SA = sys.argv[1:3]; J = lambda n: json.loads(open(n, encoding='utf-8-sig').read()); Z = lambda n: J(f'{R0}/{n}.json'); US = ['M%d' % i for i in range(1, 10)]
base = J(SA + '/auditoria_dados.json'); op = J(SA + '/auditoria_operacao.json'); d0 = D.date.fromisoformat(base['dias'][0]); dias = [(d0 + D.timedelta(days=i)).isoformat() for i in range(base['dias'][1])]
o = {}; A = []; SE = {}
# 2 · da energia bruta à líquida: a bruta soma só o que cada circuito entrega, então a diferença junta a perda até a subestação e o consumo das usinas à noite. O esperado sai dos dias de out/25 a nov/26: parte fixa mais parte que cresce com a energia
s0 = (D.datetime.now(D.timezone(D.timedelta(hours=-3)))).date().isoformat(); W = [x for x in Z('way2_daily')['dias'] if x['slots'] == 288]; P = [(x['dia'], x['ene_ger_mwh'], x['ene_ger_mwh'] - x['ene_liq_mwh']) for x in W if x['dia'] >= dias[0]]
Q = [p for p in P if '2025-10-01' <= p[0] <= '2026-11-30' and p[1] > 50]; mx, my = S.mean(p[1] for p in Q), S.mean(p[2] for p in Q); b = sum((p[1] - mx) * (p[2] - my) for p in Q) / sum((p[1] - mx) ** 2 for p in Q); a = my - b * mx
res = {p[0]: p[2] - a - b * p[1] for p in P}; ruido = sorted(abs(res[p[0]]) for p in Q)[int(.99 * len(Q))]
o['bal'] = dict(dias=[p[0] for p in P], ger=[round(p[1], 1) for p in P], dif=[round(p[2], 1) for p in P], esp=[round(a + b * p[1], 1) for p in P], ruido=round(ruido, 1), completos=[W[0]['dia'], len(W), sum(all(n == 288 for n in x['ufv_slots'].values()) for x in W)])
def dia5(d):
    q = Z('hist__way2_' + d); g = lambda k: {x['pontoId']: [v.get('valor') or 0 for v in x['valores']] for x in q['dados'] if x['nomeGrandeza'] == k}; m, r = g('Demat'), g('Demre'); cir = range(6198, 6220)
    if any(len(m.get(p, [])) != 288 for p in (*cir, 6196, 6197)): return None   # dia sem os 24 medidores completos não entra
    h = [round(sum(sum(m[p][i] for p in cir) - m[6196][i] - m[6197][i] for i in range(12 * k, 12 * k + 12)) / 12000, 2) for k in range(24)]
    return h, [d, round(sum(h), 1), round(-sum(min(0, v) for p in cir for v in m[p]) / 12000, 1), round(-sum(r[p][i] for p in cir for i in range(48)) / 48000, 1)]   # perda por hora; [dia, perda, consumo das usinas, reativo absorvido de 0 a 4 h]
ANT = Z('auditoria_anterior') if os.path.exists(R0 + '/auditoria_anterior.json') else Z('auditoria_base')['balanco']; o['perfil'] = dict(ANT['perfil']); PT = {p[0]: p for p in ANT['partes']}   # os dias já lidos vêm da rodada anterior; só o dia novo é aberto
HM = Z('auditoria_base')['balanco'].get('hora', {}); CZ = Z('auditoria_base')['balanco'].get('causa', {}); DW = {x['dia']: x for x in W}   # hora da mudança, quando foi levantada
for f in sorted(glob.glob(R0 + '/hist__way2_*.json')):
    d = f[-15:-5]
    if d in PT or d not in DW: continue
    r = dia5(d)
    if r and abs(r[1][1] + r[1][2] - (DW[d]['ene_ger_mwh'] - DW[d]['ene_liq_mwh'])) < 1: o['perfil'][d], PT[d] = r   # as duas partes têm de fechar com a diferença do dia
o['partes'] = [PT[d] for d in sorted(PT)]
# episódio: a mediana de cinco dias passa do ruído (99 % dos dias do período de referência); começa no primeiro dia acima dele
RD = sorted(res); alto = [S.median(res[d] for d in RD[max(0, i - 4):i + 1]) > ruido for i in range(len(RD))]; ep = []
for i, d in enumerate(RD):
    if not alto[i]: continue
    if ep and i - ep[-1][1] <= 5: ep[-1][1] = i
    else: ep.append([i, i])
for i0, i1 in ep:
    a0 = next(i for i in range(max(0, i0 - 4), i0 + 1) if res[RD[i]] > ruido); ab = i1 >= len(RD) - 3; i1 = max(i for i in range(a0, i1 + 1) if res[RD[i]] > ruido)
    if i1 - a0 < 4: continue
    ini, fim = RD[a0], RD[i1]; ex = [res[d] for d in RD if ini <= d and (ab or d <= fim)]; mad = lambda d: S.mean(o['perfil'][d][:5]); an, de = [d for d in sorted(PT) if d < ini][-30:], [d for d in sorted(PT) if ini < d and (ab or d <= fim)]   # o dia da mudança é meio antes e meio depois: fica fora da comparação
   
    M3 = lambda k: [round(S.median(PT[d][k] for d in an), 1), min(PT[d][k] for d in de), max(PT[d][k] for d in de)]
    A.append(dict(id='bal' if ini == '2026-12-08' else 'bal-' + ini, tipo='balanco', g='ft', t='med', u='Complexo', us=US, est='encerrado' if not ab else 'acompanhar' if ini in CZ else 'aberto', grav=1 if ab else 3, area=['dados', 'desempenho', 'executivo'], **({'causa': CZ[ini]} if ini in CZ else {}), desde=ini + 'T' + HM.get(ini, '00:00'), ate=None if ab else fim + 'T00:00', dias=len(ex), v=[round(S.median(ex), 1), round(sum(ex))] + ([round(S.median(map(mad, an)), 2), round(S.median(map(mad, de)), 2), round(ruido, 1), *M3(2), *M3(3)] if an and de else [None, None, round(ruido, 1)] + [None] * 6)))
    m = {p[0]: p for p in P}; SE[A[-1]['id']] = [[round(m[d][2], 1) if d in m else None for d in dias], [round(a + b * m[d][1], 1) if d in m else None for d in dias]]
# 3 · SAGER: meias horas que o ONS marcou como dado insatisfatório, e a geração dele contra o medidor da usina
G = Z('sager_disp_30min')['serie']; ds = sorted({p['t'][:10] for p in G}); X = {u: {k: C.Counter() for k in ('t', 's', 'g', 'z')} for u in US}; HH = {u: [0] * 24 for u in US}
for p in G:
    d, h = p['t'][:10], int(p['t'][11:13])
    for k, u in enumerate(US):
        X[u]['g'][d] += (p['g'][k] or 0) / 2
        if p['i'][k]:
            X[u]['t'][d] += 1; HH[u][h] += 1
            if 6 <= h < 18: X[u]['s'][d] += 1
WD = {x['dia']: x for x in W}
o['sager'] = dict(dias=ds, n=len(G), t={u: [X[u]['t'][d] for d in ds] for u in US}, s={u: [X[u]['s'][d] for d in ds] for u in US}, h=HH, g={u: [round(X[u]['g'][d], 1) for d in ds] for u in US}, m={u: [round(WD[d]['ufv_ger_mwh'][u], 1) if d in WD else None for d in ds] for u in US})
def entra(de, ate, us):
    q = {x: sum(X[x]['t'][d] for d in ds if de <= d <= ate) for x in US}; sol = {x: sum(X[x]['s'][d] for d in ds if de <= d <= ate) for x in US}; u = max(us, key=q.get); ab = ate >= ds[-2]; i = 'sag-' + de
    A.append(dict(id=i, tipo='insat', g='ft', t='ons', u='Complexo' if len(us) > 1 else u, ex=u, us=us, est='aberto' if ab else 'encerrado', grav=2 if ab else 3, area=['dados', 'desempenho', 'executivo'], desde=de + 'T00:00', ate=None if ab else ate + 'T00:00', fim=ate, dias=(D.date.fromisoformat(ate) - D.date.fromisoformat(de)).days + 1, v=[sum(q.values()), sum(sol.values()), q[u], sol[u]], q=q, sol=sol))
    SE[i] = [round(sum(X[x]['t'][d] for x in us) / len(us), 1) if ds[0] <= d <= ds[-1] else None for d in dias]
# episódio: três dias seguidos ou mais em que alguma usina teve 6 h (12 meias horas) ou mais marcadas
RU = [d for d in ds if any(X[u]['t'][d] >= 12 for u in US)]; g = []
for d in RU:
    if g and (D.date.fromisoformat(d) - D.date.fromisoformat(g[-1][-1])).days == 1: g[-1].append(d)
    else: g.append([d])
for L in g:
    if len(L) >= 3: entra(L[0], L[-1], [u for u in US if sum(X[u]['t'][d] for d in L) >= 12 * len(L)] or US)
# 4 · disponibilidade inválida no ONS: levantamento fixo, com o prazo de revisão; depois do prazo o achado vai para "voltou"
for q in Z('auditoria_base')['dispinv']:
    fora = s0 > q['prazo']; o['m2'] = q['meses']; A.append(dict(id=q['u'] + '-disp', tipo='dispinv', g='ft', t='ons', u=q['u'], us=[q['u']], est='encerrado' if fora else 'acompanhar', grav=3 if fora else 1, area=['dados', 'desempenho', 'executivo'], desde=q['desde'] + 'T00:00', ate=q['ate'] + 'T00:00', dias=q['dias'], v=q['v'], prazo=q['prazo'])); SE[q['u'] + '-disp'] = [[r[0] for r in q['meses']], [r[3] for r in q['meses']]]
# 5 · contas entre páginas: a energia do mês e o corte do mês
e = Z('executivo'); gm = {x['mes']: x for x in Z('corte_gemeo')['serie']}; wm = C.Counter(); mo = C.Counter()
for x in W: wm[x['dia'][:7]] += x['ene_liq_mwh'] / 1000
for x in e['motivo_ufv']:
    if x['ufv'] in US: mo[x['mes']] += sum(v or 0 for v in x['razoes_mwh'].values()) / 1000
hoje = e['atualizado'][:7]; o['contas'] = [dict(m=x['mes'], med=round(wm[x['mes']], 2), ex=x['way2_liq_gwh'], ce=x['frustrada_gwh'], cd=gm[x['mes']]['corte_final_gwh'], calc=int(gm[x['mes']]['base'] == 'calculado'), mot=round(mo[x['mes']], 2) if x['mes'] in mo else None, ab=int(x['mes'] == hoje)) for x in e['serie']]
q = [x for x in o['contas'] if x['calc']]; A.append(dict(id='corte-ref', tipo='corteref', g='ft', t='sigo', u='Complexo', us=US, est='acompanhar', grav=1, area=['dados', 'executivo'], desde=q[0]['m'] + '-01T00:00', ate=((D.date.fromisoformat(q[-1]['m'] + '-28') + D.timedelta(days=4)).replace(day=1) - D.timedelta(days=1)).isoformat() + 'T00:00', meses=[q[0]['m'], q[-1]['m']], dias=None, v=[round(sum(x['ce'] for x in q), 1), round(sum(x['cd'] for x in q), 1)])); SE['corte-ref'] = [[x['m'] for x in o['contas']], [x['cd'] for x in o['contas']], [x['ce'] for x in o['contas']]]
p = op['perdas']; mm = max(p['dias'])[:7]; ix = [i for i, d in enumerate(p['dias']) if d[:7] == mm]; dentro = [i for i in ix if all(p['u'][u][i][6] for u in US)]; tot = sum(sum(p['u'][u][i][3] or 0 for u in US) for i in ix); fora = tot - sum(sum(p['u'][u][i][3] or 0 for u in US) for i in dentro)
A += [dict(id='perdas-dias', tipo='perdas', g='ft', t='sigo', u='Complexo', us=US, est='aberto', grav=1, area=['desempenho'], desde=mm + '-01T00:00', ate=None, dias=None, v=[len(dentro), len(ix), round(fora), round(100 * fora / tot)], mes=mm)] if len(dentro) < len(ix) else []; k = {d: i for i, d in enumerate(p['dias'])}
SE['perdas-dias'] = [sum(p['u'][u][k[d]][5] or 0 for u in US) if d in k else None for d in dias]
CM = {u: next(x for x in op['corte']['mes'][u] if x[0] == mm) for u in US if any(x[0] == mm for x in op['corte']['mes'][u])}; df = {u: c[1] - sum(c[2:]) for u, c in CM.items()}
if df and max(map(abs, df.values())) > .1 * max(1, sum(c[1] for c in CM.values()) / 9):   # diferença maior que 10 % do corte médio por usina
    u = max(df, key=lambda x: abs(df[x])); w = (min if df[u] > 0 else max)(df, key=df.get); c = op['corte']['mes'][u]
    A.append(dict(id='corte-motivo', tipo='motivo', g='ft', t='sigo', u='Complexo', ex=u, ex2=w if df[w] * df[u] < 0 else None, us=US, est='aberto', grav=1, area=['dados', 'desempenho', 'executivo'], desde=mm + '-01T00:00', ate=None, dias=None, v=[CM[u][1], sum(CM[u][2:]), CM[w][1], sum(CM[w][2:])], mes=mm)); SE['corte-motivo'] = [[x[0] for x in c], [x[1] for x in c], [sum(x[2:]) for x in c]]
# 6 · óleo: idade da última coleta contra o limite do selo do SIGO Dados
f = Z('fontes_saude')['badges_oleo'][0]; ult = D.datetime.fromtimestamp(f['ms'] / 1000, D.timezone(D.timedelta(hours=-3))); n = (D.date.fromisoformat(s0) - ult.date()).days
if n > f['ok'] / 1440: A.append(dict(id='oleo', tipo='oleo', g='ft', t='sigo', u='Complexo', us=US, est='acompanhar', grav=2, area=['dados'], desde=ult.isoformat()[:16], ate=None, dias=n, v=[f['ok'] // 1440, f['alt'] // 1440])); SE['oleo'] = [max(0, (D.date.fromisoformat(d) - ult.date()).days) if d >= ult.date().isoformat() else None for d in dias]
o['achados'] = A; o['serie'] = SE; json.dump(o, open(SA + '/auditoria_fontes.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('fontes e contas ·', len(A), 'achados ·', os.path.getsize(SA + '/auditoria_fontes.json') // 1024, 'KB ·', [(x['id'], x['est'], x['desde'][:10], x['v']) for x in A])
