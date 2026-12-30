# ensaio_sinais.py - as regras dos sinais contra um mundo inventado (3 usinas, 6 eletrocentros, 132 inversores, 40 dias). Sem rede e sem dado real.
# O mundo sao nao pode dar caso nenhum; cada defeito plantado tem de aparecer no equipamento dele, com o tipo dele, e nada mais.
import sys, os, json, tempfile, datetime as D, numpy as np
pos = lambda m, t, i: 'M%d/TS%d/INV%02d' % (m, t, i)   # posicao inventada; o repositorio nao leva nome de equipamento
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import sinais_inv, sinais_ts, sinais_est, sinais_est_dia, sinais_junta
ND = 40; F = 188; A0 = 48; POS = ['U%d/TS%d/INV%02d' % (u, t, n) for u in (1, 2, 3) for t in (1, 2) for n in range(1, 23)]; POS = [q.replace('U', 'M') for q in POS]; TS = ['M%d/TS%d' % (u, t) for u in (1, 2, 3) for t in (1, 2)]; N = len(POS); DIAS = [(D.date(2027, 1, 1) + D.timedelta(i)).isoformat() for i in range(ND)]
I = lambda q: POS.index(q)
def mundo():
    r = np.random.default_rng(7); s = np.arange(F) + A0; f = np.clip(np.sin(np.pi * (s - 64) / 152), 0, None); f[(s < 65) | (s > 215)] = 0; nuv = 1 - .65 * (r.random((ND, 1)) < .3); p = 300 * f[None, None] * nuv[None] * (1 + r.normal(0, .004, (N, 1, 1))) + 0 * np.zeros((N, ND, F)); w = {}
    w['claro'] = nuv[:, 0] > .9; w['p'] = p; w['st'] = np.where(p > 0, 0, 5120); w['fa'] = np.zeros_like(p); w['iso'] = np.full_like(p, 900.) + r.normal(0, 30, (N, 1, 1)); w['vb'] = np.full_like(p, 1250.); w['vm'] = np.full_like(p, 1240.); w['vn'] = np.full_like(p, -630.); w['ti'] = 30 + p * .12 + r.normal(0, .2, (N, 1, 1))
    w['sn'] = np.array([['S%04d' % i] * ND for i in range(N)]); w['part'] = np.ones((N, ND)); w['pt'] = None; w['enr'] = np.full((6, ND, 288), 45.) ; w['oleo'] = np.full((6, ND, 288), 43.); w['quente'] = {}; w['lag'] = {}; w['Q0'] = set(); w['pid'] = []; w['falta'] = None
    return w
def grava(w, pasta):
    p = w['p']; on = p > 1; top = np.cumsum(on, 2) * 5 + 1; de = np.cumsum(p, 2) / 12; r = np.random.default_rng(3); rede = 800 + np.cumsum(r.normal(0, 1.2, ND * 288 + 8)); rede = 800 + (rede - np.convolve(rede, np.ones(9) / 9, 'same')) * 3
    P = np.zeros((6, ND, 288)); 
    for t in range(6): P[t][:, A0:A0 + F] = p[t * 22:t * 22 + 22].sum(0) * 1000
    e = np.zeros(6); pt = np.zeros((6, ND * 288)); q = (np.hypot(P, 1.2e6) / 7040e3).reshape(6, -1) ** 2; a = 1 - np.exp(-5 / 90)
    for k in range(ND * 288): e = e + a * (q[:, k] - e); pt[:, k] = 30 + 42 * e
    pt = pt.reshape(6, ND, 288); i16 = lambda x: np.where(np.isfinite(x), np.round(x), -32768).astype(np.int16)
    for d in range(ND):
        t1, t2 = pt[:, d].copy(), pt[:, d].copy()
        for (t, k), g in w['quente'].items(): (t1 if k == 1 else t2)[t] += g(d)
        vab = np.array([rede[d * 288 + 4 - w['lag'].get(t, 0):][:288] for t in range(6)]); Q = np.full((6, 288), 6e5)
        for t in w['Q0']: Q[t] = 0
        c = {'i_p': i16(p[:, d] * 10), 'i_st': np.where(np.isfinite(p[:, d]), w['st'][:, d], 65534).astype(np.uint16), 'i_ti': i16(w['ti'][:, d] * 10), 'i_top': i16(top[:, d]), 'i_de': i16(de[:, d] * 10)}
        for k in ('fa', 'iso', 'vn', 'vm', 'vb'): c['i_' + k] = i16(w[k][:, d])
        np.savez(os.path.join(pasta, 'aud_sinais_%s.npz' % DIAS[d]), dia=DIAS[d], pos=np.array(POS), ts=np.array(TS), sn=w['sn'][:, d], e0=np.zeros(N), hj=np.packbits(np.ones((N, F), bool), axis=1), part=w['part'][:, d].astype(np.int16), pidn=np.array([x[0] for x in w['pid']]), pid=np.array([x[1](d) for x in w['pid']], np.float32) if w['pid'] else np.zeros((0, 288, 7), np.float32),
            t_pt1=t1, t_pt2=t2, t_P=P[:, d], t_Q=Q, t_oleo=w['oleo'][:, d], t_enr=w['enr'][:, d], t_vab=vab, t_nv=np.full((6, 288), 22.), **c)
def roda(w):
    with tempfile.TemporaryDirectory() as T:
        grava(w, T); a, b = os.path.join(T, 'a.json'), os.path.join(T, 'b.json'); so = sys.stdout; sys.stdout = open(os.devnull, 'w')
        try: sinais_inv.main(T, T, a); sinais_ts.main(T, b)
        finally: sys.stdout = so
        return sorted({(x['k'], x['t']) for f in (a, b) for x in json.load(open(f, encoding='utf-8'))['itens']}), json.load(open(a, encoding='utf-8')), json.load(open(b, encoding='utf-8'))
def atraso(w):
    i = I(pos(1, 1, 5)); 
    for d in (20, 25, 38): w['p'][i, d, :26] = 0; w['iso'][i, d] = 30
def terra(w): i = I(pos(1, 1, 5)); w['vn'][:11, 30:, 40:] = -60; w['iso'][i, 30:] = 20; w['p'][i, 30:, :19] = 0; w['vn'][i, 30:, 14:19] = -10
def terra_sem(w): w['vn'][44:55, 30:, 40:] = -60
def parada(w): i = I(pos(2, 2, 9)); w['p'][i, 22, 80:92] = 0
def parada_grupo(w): w['p'][:, 22, 80:92] = 0
def sem_leitura(w): w['cala'] = 1; i = I(pos(2, 2, 9)); w['p'][i, 22, 80:92] = np.nan
def interna(w): i = I(pos(3, 1, 12)); w['p'][i, 30, 90:] = 0; w['fa'][i, 30, 90:100] = 19; w['sn'][i, 32:] = 'S9999'
def quente(w): w['ti'][I(pos(3, 2, 22))] += 3.5
def reduz(w): i = I(pos(3, 2, 22)); w['st'][i, 5:, 80:100] = 33024; w['p'][i, 5:, 80:100] *= .9; w['ti'][i, 5:, 80:100] = 85
def bordas(w): i = I(pos(2, 1, 3)); s = np.arange(F) + A0; w['p'][i, w['claro']] *= np.where((s < 108) | (s >= 156), .8, 1); w['ti'][i] = 30 + w['p'][i] * .12
def meio(w): w['p'][I(pos(2, 1, 4))] *= .93; w['ti'][I(pos(2, 1, 4))] = 30 + w['p'][I(pos(2, 1, 4))] * .12
def reparte(w): w['part'][I(pos(2, 1, 4))] = 4
def cronica(w): w['iso'][I(pos(2, 1, 4))] = 300
def caiu(w): i = I(pos(2, 1, 4)); w['st'][:, 12, 60:110] = 33280; w['p'][i, 12, 70:90] *= .4
def barra(w): w['quente'][2, 1] = lambda d: 9
def barra_nova(w): w['quente'][2, 2] = lambda d: 9 * (d >= 35)
def barra_fria(w): w['quente'][2, 2] = lambda d: 9 * (d < 15)
def metade(w): w['p'][66:77, 18, 70:100] = 0; w['st'][66:77, 18, 70:100] = 21760; w['fa'][66:77, 18, 70:100] = 10
def enrol(w): w['enr'][3, 10:, 100:160] = 2867
def enrol_fixo(w): w['enr'][3] += 15
def reativo(w): w['Q0'].add(4)
def relogio(w): w['lag'][1] = 1       # o que aconteceu as 12:00 sai gravado as 12:05: o relogio esta adiantado
def relogio2(w): w['lag'][1] = -1
def pid(w): w['pid'].append(('M2/TS1 7', lambda d: np.tile([75, 0, 1, 66, 8 if d == 39 else 0, 0, 0], (288, 1))))
CASOS = [('mundo sao', None, []), ('atraso com isolacao baixa', atraso, [(pos(1, 1, 5), 'Atraso ao iniciar a geração')]), ('fuga a terra com o inversor achado', terra, [(pos(1, 1, 5), 'Atraso ao iniciar a geração'), (pos(1, 1, 5), 'Fuga à terra')]), ('tensao deslocada sem origem', terra_sem, [(pos(2, 1, 1) + '–11', 'Tensão à terra deslocada, origem não localizada')]),
    ('parada sozinho', parada, [(pos(2, 2, 9), 'Parada no meio do dia')]), ('o Complexo inteiro para: nao e do inversor', parada_grupo, []), ('leitura que faltou nao e parada', sem_leitura, []), ('falha interna com troca', interna, [(pos(3, 1, 12), 'Falha interna do inversor')]), ('temperatura', quente, [(pos(3, 2, 22), 'Temperatura acima dos vizinhos')]), ('reducao propria', reduz, [(pos(3, 2, 22), 'Redução própria por temperatura')]),
    ('gera menos nas bordas do dia', bordas, [(pos(2, 1, 3), 'Gera menos de manhã e à tarde')]), ('gera menos no pico', meio, [(pos(2, 1, 4), 'Gera menos no meio do dia')]), ('partidas repetidas', reparte, [(pos(2, 1, 4), 'Partidas repetidas ao amanhecer')]), ('isolacao cronica', cronica, [(pos(2, 1, 4), 'Isolação sempre menor que a dos vizinhos')]), ('potencia cai sozinha sob a ordem', caiu, [(pos(2, 1, 4), 'Potência caiu sozinha, sem falha gravada')]),
    ('barramento quente', barra, [('M2/TS1', 'Barramento mais quente que os outros na mesma carga')]), ('barramento que esquentou ha 5 dias', barra_nova, [('M2/TS1', 'Esquentou de um dia para o outro')]), ('barramento que esfriou', barra_fria, [('M2/TS1', 'Esfriou depois de rodar mais quente')]), ('metade parada', metade, [('M2/TS2', 'Metade dos inversores parada')]), ('sensor do enrolamento', enrol, [('M2/TS2', 'Sensor do enrolamento com leitura inválida')]), ('enrolamento com desvio', enrol_fixo, [('M2/TS2', 'Sensor do enrolamento com desvio fixo')]),
    ('sem reativo a noite', reativo, [('M3/TS1', 'Único que não entrega reativo à noite')]), ('relogio adiantado', relogio, [('M1/TS2', 'Relógio do coletor adiantado 5 minutos')]), ('relogio atrasado', relogio2, [('M1/TS2', 'Relógio do coletor atrasado 5 minutos')]), ('caixa PID', pid, [('M2/TS1', 'Caixa PID com alarme em hora quente')])]
def um(c):
    nome, f, quer = c; w = mundo(); f and f(w); tem, a, b = roda(w); return nome, tem == sorted(quer), tem
def estacoes():
    r = np.random.default_rng(1); C = sinais_est_dia.C; k = {c: i for i, c in enumerate(C)}; h = np.arange(144) / 6; cz = np.clip(np.sin(np.pi * (h - 5.4) / 12.6), 0, None); g = cz * 950; A = np.zeros((9, ND, 144, len(C)), np.float32)
    A[..., k['Irr_Up_Avg']] = g; A[..., k['Irr_Tilted_1_Avg']] = np.where(g > 0, 900, 0); A[..., k['Irr_Direct_Avg']] = np.where(g > 0, 600, 0); A[..., k['AmbTemp_Avg']] = 30
    for i in (1, 2, 3, 4):
        for s, x in (('Avg', 0), ('Max', .5), ('Min', -.5)): A[..., k['TempPanel%d_%s' % (i, s)]] = 25 + g / 30 + x + r.normal(0, .05, (9, ND, 144))
    H = [dict(u='M%d' % (u + 1), d=(D.date(2026, 1, 1) + D.timedelta(i)).isoformat(), chuva=4. if i % 5 == 0 else 0., bat=13.7, s2=5 + (i % 7) * .3, n=144) for u in range(9) for i in range(365 + ND)]; return A, H, k
def e_trava(A, H, k): A[1, 20:, 36:50, k['TempPanel3_Avg']] = 26
def e_salto(A, H, k): A[1, 5:, 60, k['TempPanel3_Max']] = 99
def e_direta(A, H, k): A[4, 20:, 54:80, k['Irr_Direct_Avg']] = 1300
def e_nivel(A, H, k): A[4, :, 40:60, k['Irr_Up_Avg']] *= .9; A[4, :, 80:102, k['Irr_Up_Avg']] *= 1.06
def e_plano(A, H, k): A[4, 10:14, 50:60, k['Irr_Tilted_1_Avg']] = 500
def e_chuva(A, H, k):
    for x in H:
        if x['u'] == 'M5': x['chuva'] = 0
def e_ensaio(A, H, k):
    for x in H:
        if x['u'] == 'M5': x['chuva'] = 40. if x['d'] == '2027-02-03' else 0
def e_bat(A, H, k):
    for x in H:
        if x['u'] == 'M5': x['bat'] = 12.
def e_suj(A, H, k):
    for x in H:
        if x['u'] == 'M5': x['s2'] -= 12
def e_perde(A, H, k):
    for x in H:
        if x['u'] == 'M5' and x['d'] in ('2027-01-05', '2027-01-09', '2027-02-01'): x['n'] = 40
CE = [('estacoes sas', None, []), ('sensor travado', e_trava, [('M2', 'Sensor 3 do módulo trava de manhã')]), ('sensor com saltos', e_salto, [('M2', 'Sensor 3 do módulo dá saltos')]), ('direta impossivel', e_direta, [('M5', 'Irradiância direta alta demais, difusa zerada')]), ('global fora de nivel', e_nivel, [('M5', 'Sensor da global fora de nível')]), ('plano fora de posicao', e_plano, [('M5', 'Plano dos módulos fora de posição por algumas horas')]),
    ('pluviometro mudo', e_chuva, [('M5', 'Pluviômetro quase não registra chuva')]), ('agua do ensaio nao vale como chuva', e_ensaio, [('M5', 'Pluviômetro quase não registra chuva')]), ('alimentacao baixa', e_bat, [('M5', 'Tensão de alimentação menor que a das outras')]), ('sujeira negativa', e_suj, [('M5', 'Perda por sujeira negativa')]), ('leituras perdidas', e_perde, [('M5', 'Leituras perdidas em alguns dias')])]
def ume(c):
    nome, f, quer = c; A, H, k = estacoes(); f and f(A, H, k)
    with tempfile.TemporaryDirectory() as T:
        for d in range(ND): np.savez(os.path.join(T, 'aud_estacao_%s.npz' % DIAS[d]), dia=DIAS[d], campos=np.array(sinais_est_dia.C), a=A[:, d])
        json.dump(dict(serie=H), open(T + '/h.json', 'w')); so = sys.stdout; sys.stdout = open(os.devnull, 'w')
        try: sinais_est.main(T, T + '/h.json', T + '/o.json')
        finally: sys.stdout = so
        tem = sorted((x['k'], x['t']) for x in json.load(open(T + '/o.json', encoding='utf-8'))['itens'])
    return nome, tem == sorted(quer), tem
def visao():
    x = lambda k, t, h=None, g='terra', est='aberto', a='inv', **o: dict(dict(k=k, t=t, g=g, est=est, a=a, m=dict(h=h, dif=o.pop('dif', None)), dd=dict(v=o.pop('v', [1]))), **o)
    L = [x('a', 'Fuga à terra', 11.), x('b', 'Fuga à terra', 4.), x('c', 'Fuga à terra', .2), x('d', 'Fuga à terra', 11., est='encerrado'), x('e', 'Tensão à terra deslocada, origem não localizada', .6), x('f', 'Falha interna do inversor', g='parada', cod=19), x('g', 'T', g='temp', dif=2.), x('h', 'T', g='temp', dif=3.8),
        x('i', 'Partidas repetidas ao amanhecer', g='dia', v=[9, None]), x('j', 'Partidas repetidas ao amanhecer', g='dia', v=[90]), x('k', 'S', 713., g='trafo', a='ts'), x('l', 'S', 994., g='trafo', a='ts'), x('m', 'Esquentou de um dia para o outro', 3., g='quente', a='ts'), x('n', 'Sensor', g='mod', a='est')]
    sinais_junta.gravidade(L); tem = {q['k']: q['ger'] for q in L if 'ger' in q}; return 'o que sobe para a Visao geral', tem == dict(a=1, b=2, e=2, f=2, h=2, j=2, l=2, m=2, n=2), tem
if __name__ == '__main__':
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex: R = list(ex.map(um, CASOS)) + list(ex.map(ume, CE)) + [visao()]
    for nome, ok, tem in R: print('  ok   ' if ok else '  FALHA', nome, '' if ok else tem)
    ruim = sum(not x[1] for x in R); print('%d regras e plantios, %d falha(s)' % (len(R), ruim)); sys.exit(1 if ruim else 0)
