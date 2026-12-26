"""avisos.py <pasta de saída> · a lista curta que as páginas de origem leem: só o que ainda não terminou, com as telas onde o dado aparece.
O texto do aviso mora na página, por tipo, nos três idiomas."""
import json, sys
SA = sys.argv[1]; J = lambda n: json.load(open(f'{SA}/auditoria_{n}.json', encoding='utf-8'))
EST, IRR = '#relatorio/estacao/sensores', '#relatorio/estacao/irradiancia-comparada'
ONDE = dict(suj=(['est'], [EST]), tm=(['est'], [EST]), irr=(['est'], [IRR]), barra=(['sg'], []), string=(['sg'], []), mudo=(['sg'], []), troca=(['sg'], []), sozinho=(['sg'], []), naosegue=(['sg'], []), balanco=(['vivo'], []),
            insat=(['sager'], ['#relatorio/sager']), dispinv=([], ['#relatorio/ons']), corteref=(['ctf'], ['#restricoes']), perdas=([], ['#relatorio/perdas']), motivo=(['ctf'], ['#relatorio/ons']), oleo=(['inicio'], []))
L = []
for n in ('dados', 'inversores', 'fontes'):
    for w in J(n)['achados']:
        if w['est'] == 'encerrado': continue
        k = w['g'] if w['g'] in ('suj', 'tm', 'irr') else w['tipo']; vw, h = ONDE[k]   # tipo novo sem tela declarada para aqui, com o nome dele
        L.append(dict(id=w['id'], k='nivel' if w['tipo'] == 'nivel' else k, u=w['u'], vw=vw, h=h, **({'s': w['s']} if 's' in w else {}), **({'m': w['meses']} if k == 'corteref' else {})))
json.dump(dict(avisos=L), open(f'{SA}/auditoria_avisos.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print('avisos ·', len(L))
