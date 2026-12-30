# sinais_junta.py <inv.json> <ts.json> <est.json> <pasta de saida> - um arquivo com os casos e um com a energia de cada inversor contra os vizinhos. Sem numero de serie
import sys, os, re, json
# o que sobe para a Visao geral: 1 = risco a pessoas (fuga aberta na maior parte do dia de geracao), 2 = o resto. Dos grupos longos sobe so o caso mais forte
def gravidade(O):
    ab = [x for x in O if x['est'] == 'aberto']; topo = lambda L, f: [max(L, key=f)] if L else []; g = lambda x: x['m'].get('h') or 0
    for x in ab:
        if x['t'] == 'Fuga à terra' and g(x) >= 1: x['ger'] = 1 if g(x) >= 6 else 2
        elif x['t'].startswith('Tensão à terra') and g(x) >= .5 or x.get('cod') or x['t'].startswith('Esquentou') or x['a'] == 'est': x['ger'] = 2
    for x in topo([x for x in ab if x['g'] == 'temp' and x['m'].get('dif')], lambda x: x['m']['dif']) + topo([x for x in ab if x['t'].startswith('Partidas')], lambda x: sum(v or 0 for v in x['dd']['v'])) + topo([x for x in ab if x['g'] == 'trafo' and g(x)], g): x['ger'] = 2
def main(a, b, c, pasta):
    I, T, E = (json.load(open(x, encoding='utf-8')) for x in (a, b, c)); O = []; ids = set()
    if I['dias'] != T['dias']: raise SystemExit('inversores e eletrocentros em janelas diferentes')
    for x in I['itens'] + T['itens'] + E['itens']:
        k = 'x-%s-%s-%s' % (x['g'], re.sub(r'[^A-Za-z0-9]+', '-', x['k']), re.sub(r'[^a-z]', '', x['t'].lower().replace('ç', 'c').replace('ã', 'a'))[:14]); n = k; i = 2
        while n in ids: n = '%s-%d' % (k, i); i += 1
        ids.add(n); x['id'] = n; O.append(x)
    gravidade(O)
    grava = lambda n, o: open(os.path.join(pasta, n), 'w', encoding='utf-8').write(json.dumps(o, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
    grava('auditoria_sinais.json', dict(fim=I['dias'][-1], dias=I['dias'], fim_est=E['dias'][-1], atraso_dia=I['atraso_dia'], itens=O)); grava('auditoria_sinais_energia.json', I['energia']); print(len(O), 'casos,', len(I['energia']), 'inversores, ate', I['dias'][-1])
if __name__ == '__main__': main(*sys.argv[1:5])
