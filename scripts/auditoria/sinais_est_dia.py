# sinais_est_dia.py <pasta com CRD_M??_Data_10m_<dia>.dat> <AAAA-MM-DD> <saida.npz> - as estacoes de um dia, 10 min, reduzidas aos campos que as regras usam
import sys, os, re, glob, numpy as np
C = ['Irr_Up_Avg', 'Irr_Tilted_1_Avg', 'Irr_Direct_Avg', 'AmbTemp_Avg'] + ['TempPanel%d_%s' % (i, s) for i in (1, 2, 3, 4) for s in ('Avg', 'Max', 'Min')]
def main(pasta, dia, saida):
    A = np.full((9, 144, len(C)), np.nan, np.float32); n = 0
    for f in glob.glob(os.path.join(pasta, 'CRD_M*_Data_10m_%s.dat' % dia)):
        u = int(re.search(r'CRD_M(\d+)_', f)[1]); u = 1 if u == 10 else u; t = open(f, encoding='utf-8', errors='replace').read(); h = re.findall(r'<field name="([^"]+)"', t); falta = [c for c in C if c not in h]
        if falta: print('M%d fora: campo ausente: %s' % (u, falta[0])); continue
        ix = [h.index(c) for c in C]
        for hh, mm, b in re.findall(r'<r time="%sT(\d\d):(\d\d)[^>]*>(.*?)</r>' % dia, t, re.S):
            v = re.findall(r'<v\d+>(.*?)</v\d+>', b); A[u - 1, int(hh) * 6 + int(mm) // 10] = [float(v[i]) if re.match(r'^-?[\d.]+(e-?\d+)?$', v[i]) else np.nan for i in ix]
        n += 1
    if not n: raise SystemExit(dia + ': nenhuma estacao')
    np.savez_compressed(saida, dia=dia, campos=np.array(C), a=A); print(dia, n, 'estacoes', int(np.isfinite(A[..., 0]).sum()), 'registros', os.path.getsize(saida) // 1024, 'KB')
if __name__ == '__main__': main(*sys.argv[1:4])
