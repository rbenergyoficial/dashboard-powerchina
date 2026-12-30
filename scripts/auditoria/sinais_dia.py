# sinais_dia.py <pasta com os zips do dia> <AAAA-MM-DD> <ident.json> <saida.npz>
# O registro bruto do logger de UM dia (5 min) reduzido a um arquivo compacto, que nao muda mais. As regras (sinais.py) leem so estes arquivos.
# O nome do zip e o caminho dele no cofre com '/' trocado por '__' (usina, eletrocentro, grupo de inversores ou Coletor/PID, dia).
import sys, os, re, glob, json, zipfile, collections, numpy as np
from concurrent.futures import ProcessPoolExecutor
A0, A1 = 48, 236                    # 04:00 a 19:35
SENT = {65535, 32767, 2147483647, 4294967295, -32768}
NULO = -32768
# chave, coluna, fator para o inteiro guardado
C = [('p', 'Potência ativa total', .01), ('st', 'Status do dispositivo', 1), ('fa', 'Código de falha', 1), ('iso', 'Impedância paralela em relação à terra', 1), ('vn', 'Tensão de pólo negativo / terra', .1),
     ('vb', 'Tensão do barramento', .1), ('ti', 'Temperatura de ar interna', 1), ('top', 'Tempo de operação diário', 1)]
AUX = [('et', 'Geração total'), ('fs', 'Hora de inicialização (HHMMSS)'), ('fd', 'Hora de inicialização (AAMMDD)'), ('gd', 'Hora de desligamento (AAMMDD)'), ('vab', 'Tensão da linha AB')]
MV = ['Tensão MPPT%d' % i for i in range(1, 13)]
W = {'pt1': 'Valor da amostra PT 1', 'pt2': 'Valor da amostra PT 2', 'P': 'Potência ativa total', 'Q': 'Potência reativa total'}

def num(s):
    try: v = float(s)
    except ValueError: return np.nan
    return np.nan if v in SENT else v

def cru(s):
    try: return float(s)
    except ValueError: return np.nan

def le(arg):
    z, dia = arg; b = os.path.basename(z)[:-4]; m = re.search(r'M(\d\d)__TS(\d\d)__(.+?)__', b); u = 1 if m[1] == '10' else int(m[1]); ts = 'M%d/TS%d' % (u, int(m[2])); inv = ' A ' in m[3]; o = []
    with zipfile.ZipFile(z) as f:
        for n in f.namelist():
            if not n.endswith('.csv'): continue
            L = f.read(n).decode('utf-8-sig', 'replace').splitlines()
            if not L: continue
            h = [c.strip() for c in L[0].split(',')]; R = [l.split(',') for l in L[1:] if l.startswith(dia)]; nome = os.path.basename(n).split('_')
            if inv:
                if not R: continue
                falta = [c for _, c, _ in C if c not in h]
                if falta: raise ValueError('%s: coluna ausente: %s' % (ts, falta[0]))
                a = np.full((len(C) + len(AUX) + 1, 288), np.nan); ix = [h.index(c) for _, c, _ in C] + [h.index(c) if c in h else -1 for _, c in AUX]; mv = [h.index(c) for c in MV if c in h]
                for r in R:
                    k = int(r[0][11:13]) * 12 + int(r[0][14:16]) // 5
                    a[:-1, k] = [num(r[i]) if i >= 0 else np.nan for i in ix]; v = [x for x in (num(r[i]) for i in mv) if x == x]; a[-1, k] = max(v) if v else np.nan
                o.append((nome[1], a))
            else:
                ch = nome[1] if len(nome[1]) > 4 else nome[1] + '_' + nome[2]; a = np.full((288, len(h)), np.nan)
                for r in R:
                    k = int(r[0][11:13]) * 12 + int(r[0][14:16]) // 5
                    for i in range(1, min(len(r), len(h))): a[k, i] = cru(r[i])
                o.append((m[3][:1] + ':' + ch, h, a))
    return ts, inv, o

def i16(x): return np.where(np.isfinite(x), np.clip(np.round(x), -32767, 32767), NULO).astype(np.int16)

def main(pasta, dia, ident, saida):
    ID = json.load(open(ident, encoding='utf-8'))['ident']; pos = sorted({v['pos'] for v in ID.values()}); ix = {q: i for i, q in enumerate(pos)}; TS = sorted({q.rsplit('/', 1)[0] for q in pos}); tx = {t: i for i, t in enumerate(TS)}
    Z = sorted(glob.glob(os.path.join(pasta, '*.zip'))); N = len(pos); T = len(TS); F = A1 - A0
    G = {k: np.full((N, F), NULO, np.int16) for k, _, _ in C}; G['vm'] = np.full((N, F), NULO, np.int16); G['de'] = np.full((N, F), NULO, np.int16); st = np.full((N, F), 65534, np.uint16)
    sn = np.full(N, '', 'U14'); e0 = np.full(N, np.nan); hj = np.zeros((N, F), bool); part = np.zeros(N, np.int16); tem = np.zeros(N, int); vab = np.full((N, 288), np.nan)
    E = {k: np.full((T, 288), np.nan, np.float32) for k in ['pt1', 'pt2', 'P', 'Q', 'oleo', 'enr', 'vab', 'nv']}; pid = []; sem = collections.Counter(); hoje = int(dia[2:].replace('-', ''))
    with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex:
        for ts, inv, o in ex.map(le, [(z, dia) for z in Z], chunksize=4):
            if inv:
                for s, a in o:
                    q = ID.get(s)
                    if not q: sem[s] += 1; continue
                    i = ix[q['pos']]; nv = int(np.isfinite(a[0]).sum())
                    if tem[i] >= nv: continue                       # dois aparelhos na mesma posicao: fica o de mais leituras
                    tem[i] = nv; sn[i] = s; b = a[:, A0:A1]
                    for j, (k, _, f) in enumerate(C): G[k][i] = i16(b[j] * f) if k not in ('iso', 'st') else (i16(np.minimum(b[j], 32000)) if k == 'iso' else NULO)
                    st[i] = np.where(np.isfinite(b[1]), b[1], 65534).astype(np.uint16); G['vm'][i] = i16(b[-1] * .1); n = len(C); et, fs, fd, gd = b[n], b[n + 1], b[n + 2], b[n + 3]; vab[i] = a[n + 4] * .1
                    v = et > 0
                    if v.any(): e0[i] = np.nanmin(np.where(v, et, np.nan)) * .1; G['de'][i] = i16(np.where(v, et * .1 - e0[i], np.nan) * 10)
                    hj[i] = (fd == hoje) | (gd == hoje); w = a[n + 1, 48:144][a[n + 2, 48:144] == hoje]; part[i] = len(np.unique(w[np.isfinite(w)]))
            else:
                t = tx.get(ts)
                if t is None: continue
                for ch, h, a in o:
                    if '_' not in ch:
                        for g, c in W.items():
                            if c in h: x = a[:, h.index(c)]; E[g][t] = x if g not in ('pt1', 'pt2') else np.where((x > 0) & (x < 200), x, np.nan)
                    elif '5403' in ch: E['oleo'][t] = a[:, 1]
                    elif '5404' in ch: E['enr'][t] = a[:, 1]
                    elif '8510' in ch: pid.append((ts + ' ' + ch[2:].split('_')[0], a[:, 1:8]))
    val = np.zeros((N, 288), bool); val[:, A0:A1] = G['p'] != NULO
    for t, k in enumerate(TS):
        I = [i for i, q in enumerate(pos) if q.rsplit('/', 1)[0] == k]
        with np.errstate(all='ignore'):
            import warnings; warnings.simplefilter('ignore'); E['vab'][t] = np.nanmedian(vab[I], 0)
        E['nv'][t] = val[I].sum(0)
    G['st'] = st
    np.savez_compressed(saida, dia=dia, pos=np.array(pos), ts=np.array(TS), sn=sn, e0=e0, hj=np.packbits(hj, axis=1), part=part, pidn=np.array([x[0] for x in pid]), pid=np.array([x[1] for x in pid], np.float32) if pid else np.zeros((0, 288, 7), np.float32),
        **{'i_' + k: v for k, v in G.items()}, **{'t_' + k: v for k, v in E.items()})
    print(dia, len(Z), 'zips', int((tem > 0).sum()), 'inversores', int(np.isfinite(E['P']).any(1).sum()), 'eletrocentros', 'sem posicao', dict(sem), os.path.getsize(saida) // 1024, 'KB')
if __name__ == '__main__': main(*sys.argv[1:5])
