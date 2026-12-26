"""sem_leitura.py · posição de inversor sem leitura há três dias ou mais. Antes de mandar inspecionar, olha se a usina tem inversor novo lendo e ainda sem
posição (`sem_posicao` do sg_ident): aí é troca que o sistema ainda não reconheceu, e a posição não está parada.
Ensaio: python sem_leitura.py < {"vis": {posição: último dia}, "fim": dia, "sem_posicao": [...]}"""
import datetime as D
def classifica(vis, fim, sem_posicao, dias=3):
    """[(posição, último dia, dias sem leitura, 'mudo' | 'troca', [séries novas da usina])]"""
    n = lambda d: D.date.fromisoformat(d).toordinal(); P = [(k, v, n(fim) - n(v)) for k, v in sorted(vis.items()) if n(fim) - n(v) >= dias]; o = []
    for k, v, f in P:
        nv = sorted(x['sn'] for x in sem_posicao if x['ufv'] == k[:2] and x['ultimo_dia'] > v and n(fim) - n(x['ultimo_dia']) < dias)   # só quem segue lendo depois que a posição calou
        o.append((k, v, f, 'troca' if len(nv) >= sum(p[0][:2] == k[:2] for p in P) else 'mudo', nv))   # menos novos que posições caladas: alguma está mesmo parada
    return o
if __name__ == '__main__':
    import json, sys
    j = json.load(sys.stdin); print(json.dumps(classifica(j['vis'], j['fim'], j['sem_posicao'])))
