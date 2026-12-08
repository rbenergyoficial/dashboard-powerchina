# -*- coding: utf-8 -*-
"""Ensaio dos informes do grupo em cartão (lote wecom-informes-minimal): cartao.py, informe.py e a ligação deles na rodada.py. Sem rede, sem
Chrome, com dados forjados e fixos. Cada regra tem um PLANTIO: a pasta é copiada com UM defeito e os casos têm de reprovar.
    python ensaio_cartao.py            os casos e os plantios; sai 0 = aprovado
    python ensaio_cartao.py --casos    só os casos (é o que cada plantio roda)"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

FALHAS = []


def ok(c, m):
    if not c:
        FALHAS.append(m)


def recusa(f, *a):
    try:
        f(*a)
    except (Exception, SystemExit):   # noqa: BLE001
        return True
    return False


IQ = {'n': 13, 'h': 9.3, 'lmin': 50.0, 'ini': '05:54', 'fim': '15:14', 'coletor': 'ok'}
R0 = {'dia': '2026-12-05', 'liq': 1712.01, 'meta_dia': 2096.77, 'complexo': {'tot': 11440.35, 'pct': 17.6005, 'proj_pct': 109.12},
      'ppa': {'tot': 9068.72, 'pct': 24.3788, 'proj_pct': 151.15}, 'pr': 44.83, 'disp': 99.9925, 'ons_estado': 'pendente', 'iqony': IQ}


def reg(**k):
    return dict({'dia': '2026-12-05', 'hoje': {'dia': '2026-12-05', 'publicado': False, 'excluido': False, 'fru': 0, 'horas': 0, 'iq_estado': 'ordens', 'iq': IQ},
                 'conf': {'dia': '2026-12-04', 'excluido': False, 'publicado': True, 'horas': 9.0, 'fru': 316.69},
                 'mes_ate': {'ate': '2026-12-04', 'fru': 835.48, 'horas': 26.0}, 'estacoes': {'M%d' % i: 144 for i in range(1, 10)},
                 'medidores': {'ok': 23, 'total': 24, 'atraso': 0, 'falha': 1}, 'ons_completo': {'dia': '2026-12-04', 'meias': 48}}, **k)


def linhas(c):
    return {r: v for r, v in c['linhas']}


def casos_cartao():
    import cartao as CT
    c = CT.diario(R0, reg(), True)
    ok((c['titulo'], c['sub'], c['numero'], c['desc']) == ('Daily bulletin', 'Sat, 5 Dec 2026', '1,712.01 MWh', '81.6% of the day target'), 'diário: título, data, geração e % da meta')
    ok(c['linhas'] == [['Month', 'Complex 17.6%, PPA 24.4%'], ['Projection', 'Complex 109%, PPA 151%'], ['ONS limit', '9.3 h, lowest 50 MW'], ['ONS 4 Dec', '316.69 MWh in 9.0 h'],
                       ['PR', '44.8%, availability 99.99%'], ['Missing', '1 of 24 boundary meters']], 'diário: as seis linhas do cartão aprovado no grupo: %s' % c['linhas'])
    ok(CT.simples(c).splitlines()[:2] == ['SIGO · Daily bulletin · Sat, 5 Dec 2026', '1,712.01 MWh, 81.6% of the day target'], 'o texto simples é o mesmo conteúdo')
    # o ONS: pendente nunca é "sem limitação"
    for rot, r in (('sem registro', dict(R0, iqony=None)), ('nenhuma ordem', dict(R0, iqony=dict(IQ, n=0, h=0, lmin=None))),
                   ('sem o estado', {k: v for k, v in R0.items() if k not in ('ons_estado', 'iqony')})):
        v = linhas(CT.diario(r))['ONS limit']
        ok(v in ('record of orders unavailable', 'no order received'), 'ONS pendente (%s) nunca diz "no limitation": %s' % (rot, v))
    ok(linhas(CT.diario(dict(R0, iqony=None)))['ONS limit'] == 'record of orders unavailable', 'sem o registro das ordens, o cartão diz isso')
    pub = dict(R0, ons_estado='publicado')
    ok(linhas(CT.diario(dict(pub, ons_mwh=316.69, limitado={'h': 9.0}))).get('Curtailed') == '316.69 MWh in 9.0 h', 'ONS publicado com corte')
    v = linhas(CT.diario(dict(pub, ons_mwh=0, limitado={'h': 5.5, 'est': 36.82})))['ONS limit']
    ok(v == '≈ 36.82 MWh in 5.5 h', 'ONS sem energia apurada com limitação: o estimado, nunca zero: ' + v)
    ok(linhas(CT.diario(dict(pub, ons_mwh=0, limitado={'h': 0})))['ONS limit'] == 'no limitation', 'ONS publicado sem limitação')

    def K(**k):
        return linhas(CT.diario(R0, reg(conf=dict(reg()['conf'], **k))))['ONS 4 Dec']
    ok(K(publicado=False, horas=0, fru=0) == 'not published yet', 'o dia anterior ainda não publicado')
    ok(K(excluido=True) == 'day not counted' and K(horas=0, fru=0) == 'no limitation' and K(fru=0.0) == '9.0 h with limitation',
       'o dia anterior: fora da conta, sem limitação, e horas sem energia (nunca 0.00 MWh)')
    ok('ONS 4 Dec' not in linhas(CT.diario(R0, reg(conf=None))), 'sem conferência, sem a linha')
    # os dados que faltam
    ok('Missing' not in linhas(CT.diario(R0, reg(medidores={'falha': 0, 'total': 24}))), 'nada faltou: sem a linha Missing')
    e2 = dict(reg()['estacoes'], M4=130, M7=0)
    ok(linhas(CT.diario(R0, reg(estacoes=e2), True))['Missing'] == '3 items, listed in the file' and linhas(CT.diario(R0, reg(estacoes=e2), False))['Missing'] == '3 items',
       'várias faltas: a conta, e "no arquivo" só quando o arquivo vai')
    ok(linhas(CT.diario(dict(R0, iqony=dict(IQ, coletor='parado')), reg(medidores={})))['Missing'] == 'ONS orders, collector stopped', 'coletor das ordens parado: avisa')
    ok('no data' in linhas(CT.diario(R0, reg(estacoes={}, medidores={})))['Missing'], 'nenhum dado das estações: avisa')
    ok(linhas(CT.diario(dict(R0, disp=None)))['PR'] == '44.8%, availability at 10h' and linhas(CT.diario(dict(R0, pr=None)))['PR'].startswith('pending'),
       'PR e disponibilidade que ainda não chegaram: nunca um traço')
    # o pior caso cabe em 6 linhas e nos tetos
    grande = dict(R0, dia='2026-09-30', liq=13712.01, complexo={'pct': 117.6, 'proj_pct': 119}, ppa={'pct': 224.4, 'proj_pct': 251})
    ok(not recusa(CT.diario, grande, reg(conf=dict(reg()['conf'], dia='2026-09-29', fru=1316.69, horas=13.5), estacoes=e2), True), 'o dia de números compridos cabe no cartão')
    ok(recusa(CT.monta, 'Daily', 'x', '— MWh'), 'a guarda: traço no lugar do número')
    ok(recusa(CT.monta, 'Geração do dia', 'x'), 'a guarda: português')
    ok(recusa(CT.monta, 'A', 'x', '', '', [['Month', 'x' * 33]]) and recusa(CT.monta, 'A', 'x', '', '', [['a', 'b']] * 7) and recusa(CT.monta, 'A', 'ONS apurou 0 MWh'),
       'a guarda: valor comprido, sete linhas e "ONS apurou 0"')
    # os outros
    m = CT.mensal({'dia': '2026-11-30', 'complexo': {'tot': 63843.2, 'pct': 102.97}, 'ppa': {'tot': 50650.1, 'pct': 140.7}})
    ok((m['titulo'], m['sub'], m['numero'], m['desc'], m['linhas']) == ('Monthly bulletin', 'November 2026', '63.84 GWh', '103.0% of the month target', [['PPA', '50.65 GWh, 140.7% of target']]), 'mensal: %s' % m)
    cv = {'dia': '2026-12-05', 'medicao_ate': '17:20', 'energia_mwh': 1722.43, 'pico_mw': 285.4, 'n_ordens': 13, 'herdada': False, 'primeira': '05:54', 'ultima': '15:14',
          'horas_sob_limite': 9.3, 'limite_min_mw': 50.0, 'motivos': ['ENE_FREQ'], 'coletor': 'ok'}
    c = CT.curva(cv)
    ok((c['sub'], c['numero'], c['desc']) == ('Sat, 5 Dec 2026, to 17:20', '1,722.43 MWh', 'peak 285.4 MW')
       and linhas(c) == {'ONS orders': '13, from 05:54 to 15:14', 'ONS limit': '9.3 h, lowest 50 MW', 'Reason': 'energy, frequency control'}, '17:30: %s' % c)
    ok(linhas(CT.curva(dict(cv, n_ordens=0, horas_sob_limite=0.0, limite_min_mw=None, motivos=[]))) == {'ONS orders': 'none up to 17:20'}, '17:30 sem ordem')
    ok(linhas(CT.curva(dict(cv, n_ordens=0, herdada=True)))['ONS limit'] == '9.3 h, from the day before', '17:30 com a ordem da véspera')
    for ms in (['ELE_SGI'], ['FLUXO', 'ELE_SGI', 'REATIVO'], ['DESPACHO_ÚNICO', 'de']):
        ok(not recusa(CT.curva, dict(cv, motivos=ms)), '17:30 com os motivos %s cabe e não tem português' % ms)
    ok('Missing' in linhas(CT.curva(dict(cv, coletor='parado'))), '17:30 com o coletor parado: avisa')
    f = CT.fato({'id': 'meta-PPA-2026-11', 'tipo': 'meta', 'ufv': 'PPA', 'dia': '2026-11-22', 'valor': 36119.31, 'meta': 35999.28})
    ok((f['titulo'], f['numero'], f['desc']) == ('PPA target reached', '100.3%', 'of the November target') and linhas(f) == {'Generated': '36,119.31 MWh', 'Target': '35,999.28 MWh'}, 'fato: meta batida')
    ok(CT.fato({'id': 'recorde-2026-11-22', 'tipo': 'recorde', 'dia': '2026-11-22', 'valor': 3301.5, 'anterior': 3290.1})['numero'] == '3,301.50 MWh'
       and CT.fato({'id': 'marco-1050GWh', 'tipo': 'marco', 'dia': '2026-11-22', 'valor': 1050.4})['numero'] == '1,050 GWh', 'fato: recorde e marco')
    r = CT.rd({'id': 'rd-x', 'tipo': 'rd', 'rd_tipo': 'mensal', 'codigo': 'RD-MRT-2026-0210', 'texto': 'SIGO · Monthly performance report issued: RD-MRT-2026-0210 Rev00. Attached: x'})
    ok((r['titulo'], r['sub'], r['link']) == ('Monthly report issued', 'RD-MRT-2026-0210, Rev. 00', CT.LINK_ACERVO), 'RD emitido')
    ok(not recusa(CT.registro_diario, reg()) and linhas(CT.registro_diario(reg()))['ONS limit'] == '9.3 h, lowest 50 MW', 'o registro diário sozinho')
    ok(not recusa(CT.registro_mensal, {'mes': '2026-11', 'n_exc': 12, 'k': {'liq_gwh': 63.84, 'real_p50': 69.9, 'fru_mwh': 13407.82, 'horas': 223.0}}), 'o registro mensal sozinho')


def itens():
    D, M = '2026-12-05', '2026-11-30'
    return [{'id': 'diario-' + D, 'tipo': 'diario', 'dia': D, 'texto': 'old', 'imagens': ['boletim/p1.png'], 'arquivos': ['boletim/d.pdf', 'boletim/tela.html'], 'guardado': {}},
            {'id': 'mensal-' + M, 'tipo': 'mensal', 'dia': M, 'texto': 'old', 'imagens': ['boletim/m1.png'], 'arquivos': ['boletim/m.pdf'], 'guardado': {}},
            {'id': 'desempenho-diario-' + D, 'tipo': 'desempenho-diario', 'dia': D, 'texto': 'old record', 'imagens': [], 'arquivos': []},
            {'id': 'desempenho-mensal-2026-11', 'tipo': 'desempenho-mensal', 'dia': '2026-11', 'texto': 'old record', 'imagens': [], 'arquivos': ['boletim/r.pdf', 'boletim/r.xlsx']}]


def casos_fila():
    import cartao as CT
    n = itens()
    dados = {n[0]['id']: R0, n[1]['id']: {'dia': '2026-11-30', 'complexo': {'tot': 63843.2, 'pct': 102.97}, 'ppa': {'tot': 50650.1, 'pct': 140.7}}, n[2]['id']: reg(),
             n[3]['id']: {'mes': '2026-11', 'n_exc': 12, 'k': {}}}
    antes = json.dumps(n)
    o, f, _ = CT.aplica(n, dados, lambda i, r, D: 'boletim/Mauriti_x.html')
    ok([x['id'] for x in o] == [n[0]['id'], n[1]['id']] and not f, 'o registro do Desempenho vai dentro do boletim: duas mensagens, não quatro (%s, %s)' % ([x['id'] for x in o], f))
    ok(o[0]['imagens'] == [] and o[0]['arquivos'] == ['boletim/Mauriti_x.html', 'boletim/d.pdf'] and o[0].get('junto') == n[2]['id'],
       'diário: o informe animado e o PDF, sem as imagens (%s)' % o[0]['arquivos'])
    ok(len(o) > 1 and o[1]['imagens'] == [] and o[1]['arquivos'] == ['boletim/m.pdf', 'boletim/r.xlsx'], 'mensal: o PDF do boletim e a planilha')
    ok('ONS 4 Dec' in linhas(o[0]['cartao']) and o[0]['texto'] == CT.simples(o[0]['cartao']), 'o cartão do diário leva a conferência do registro')
    ok(json.dumps(n) == antes, 'os itens de entrada não são mudados no lugar')

    def quebra(*a):
        raise ValueError('informe de mentira')
    o, f, _ = CT.aplica(n, dados, quebra)
    ok(bool(o[0].get('cartao')) and o[0]['arquivos'] == ['boletim/d.pdf', 'boletim/tela.html'] and 'informe-' + n[0]['id'] in f,
       'sem o informe animado: o cartão vai com os arquivos de antes e a falha fica dita')
    o, f, _ = CT.aplica(n, dict(dados, **{n[0]['id']: dict(R0, liq=None)}), None)
    ids = [x['id'] for x in o]
    ok(o[0] == n[0] and n[2]['id'] in ids and n[0]['id'] in f, 'cartão que falha: o item vai no formato anterior e o registro não se perde (%s)' % ids)
    o, f, _ = CT.aplica([n[2]], dados, None)
    ok(len(o) == 1 and o[0].get('cartao', {}).get('titulo') == 'Daily record', 'o registro sem o boletim vai sozinho, em cartão')
    o, f, _ = CT.aplica([dict(n[0], tipo='outro')], dados, None)
    ok('cartao' not in o[0] and bool(f), 'item de tipo desconhecido segue como era')


def base_dia():
    """05/12 forjado: 5 min dos dois medidores, que fecha com a energia do R0; três eventos de ordem"""
    ms = list(range(300, 1140, 5))
    mw = R0['liq'] * 12 / len([m for m in ms if m <= 1110])

    def ponto(p):
        return {'nomeGrandeza': 'Demat', 'pontoId': p, 'valores': [{'data': '2026-12-05T%02d:%02d:00' % (m // 60, m % 60), 'valor': mw * 500} for m in ms]}
    ev = [['2026-12-05', '08:00:00', 'limite', 150, 'ENE', 'ENE_FREQ', 'x', 'rdo'], ['2026-12-05', '10:00:00', 'limite', 200, 'ENE', 'ENE_FREQ', 'x', 'rdo'],
          ['2026-12-05', '11:00:00', 'fim', None, None, None, 'x', 'rdo']]
    iq = {'versao': 1, 'gerado_em': '2026-12-06T09:00:00Z', 'campos': ['dia', 'h', 'tipo', 'mw', 'raz', 'mot', 'origem_ons', 'destino'], 'eventos': ev,
          'coletor': {'estado': 'ok', 'ultimo_pulso': '2026-12-06T09:00:00Z'}}
    return {'dados': [ponto(6196), ponto(6197)]}, iq, ['%02d:%02d' % (m // 60, m % 60) for m in range(300, 1111, 30)]


def casos_informe():
    import informe as IF
    import curva1730 as CV
    w2, iq, slots = base_dia()
    t = {'dia': '2026-12-05', 'liq': R0['liq'], 'slots': slots, 'cx_mw': [100.0] * len(slots), 'lim': [None] * len(slots), 'imp_mes': 2025.07,
         'mes': [{'d': '2026-12-03', 'cort': 518.79}, {'d': '2026-12-04', 'cort': 316.69}, {'d': '2026-12-05', 'cort': 1189.59}],
         'ons': {'ult': '2026-12-04', 'degraus': [[200, 400, 50.0], [400, 500, 64.0]]}}
    r = dict(R0)
    d = IF.dado_diario(r, t, w2, reg())
    ok(len(d['curva']) == 163 and d['curva'][0][0] == 300 and d['curva'][-1][0] == 1110, 'diário: a curva de 5 min, das 05:00 às 18:30 (%d pontos)' % len(d['curva']))
    ok(d['degraus'][0] == [300, 400, 50.0], 'o degrau que começou antes das 05:00 é cortado no eixo')
    ok(len(IF.dado_diario(dict(r, liq=900.0), dict(t, liq=900.0), w2, reg())['curva']) == len(slots), 'curva de 5 min que não fecha com a energia do dia: vale a de 30 min')
    ok(len(IF.dado_diario(r, t, None, reg())['curva']) == len(slots), 'sem a medição de 5 min: a de 30 min')
    ok(recusa(IF.dado_diario, r, dict(t, dia='2026-12-04'), w2, reg()), 'o dado de outro dia é recusado')
    ok(['Curtailed, 1 to 4 Dec', '835.48 MWh'] in [x[:2] for x in d['linhas']], 'o cortado do mês soma só os dias do rótulo (%s)' % d['linhas'])
    h = IF.html(d)
    limpo = re.sub(r'base64,[A-Za-z0-9+/=]+', '', h)
    ok(not re.search(r'__[A-Z]+__', limpo) and h.count('base64,') == 2 and len(h) < 400000, 'a página sai inteira, sozinha e leve')
    ok(not re.search(r'(?:src|href)="https?:|url\(https?:|fetch\(|import ', limpo), 'a página não busca nada fora dela')
    ok(d['avisos'] == [['1 of 24 boundary meters without reading', '1 de 24 medidores de fronteira sem leitura']], 'a falta do dia está no informe')
    for rot, m in (('número inválido', {'liq': float('nan')}), ('curva vazia', {'curva': []}), ('português no inglês', {'linhas': [['Geração', 'x', 'a', 'b']]}),
                   ('traço', {'linhas': [['PR', '—', 'PR', '—']]})):
        ok(recusa(IF.html, dict(d, **m)), 'informe com %s é recusado' % rot)
    ok(any(x[1] == 'no order received' for x in IF.dado_diario(dict(r, iqony=dict(IQ, h=0)), t, w2, None)['linhas']) and
       any(x[1] == 'record of orders unavailable' for x in IF.dado_diario(dict(r, iqony=None), t, w2, None)['linhas']), 'informe com o ONS pendente: nunca "sem limitação"')
    c = IF.dado_curva(CV.calcula(w2, iq, '2026-12-05', '17:30'))
    ok(c['meta'] is None and c['mes'] == [] and c['degraus'] == [[480, 600, 150.0], [600, 660, 200.0]] and c['sub'][0].startswith('to 17:30, peak'),
       '17:30: a curva da folha, com o degrau das ordens (%s)' % c['degraus'])
    ok(not recusa(IF.html, c), '17:30: a página sai')


def casos_rodada():
    """a rodada inteira, com o desenho do boletim e o registro trocados por dublês que gravam os arquivos de verdade"""
    import ensaio_curva1730 as E17
    import rodada as R
    w2, iq, slots = base_dia()
    est = {'esquema': 1, 'feitos': ['diario:2026-12-03', 'diario:2026-12-04', 'mensal:2026-11-30', 'desempenho-mensal:2026-11'], 'semeado': '2026-11-06T20:00',
           'desde': '2026-11-06', 'desempenho_desde': '2026-11-20'}
    ex = {'atualizado': '2026-12-06T10:13:00Z', 'serie_dia_ufv': [], 'manchete_ufv': []}
    arqs = {'boletim__estado.json': est, 'boletim__fila.json': {'itens': []}, 'executivo.json': ex, 'way2_recent.json': w2, 'gestao__restricao_iqony.json': iq}

    def gera(modo, dia, render):
        p = os.path.join(R.SAI, 'diario', dia)
        os.makedirs(p, exist_ok=True)
        with open(os.path.join(p, 'tela.json'), 'w', encoding='utf-8') as fh:
            json.dump({'dia': dia, 'liq': R0['liq'], 'slots': slots, 'cx_mw': [100.0] * len(slots), 'lim': [None] * len(slots), 'imp_mes': 1.0,
                       'ons': {'ult': '2026-12-04', 'degraus': []}}, fh)
        g = {'tela': {}}
        for idi in ('pt', 'en'):
            for n in ('p1.png', 'd.pdf', 'tela.html'):
                f = os.path.join(p, f'{idi}_{n}')
                with open(f, 'w', encoding='utf-8') as fh:
                    fh.write('x')
                R.a_enviar('diario-' + dia, f, os.path.join(R.SAI, 'enviados', '2026-12-06', idi.upper(), n))
            b = 'boletim/diario/%s/%s_' % (dia, idi)
            g[idi] = {'imagens': [b + 'p1.png'], 'pdf': b + 'd.pdf'}
            g['tela'][idi] = {'html': b + 'tela.html'}
        return dict(R0, dia=dia), g, [], 'boletim/diario/' + dia

    def item(entradas, sai, modo, ref, agora, aqui):
        p = os.path.join(sai, 'desempenho', modo.split('-', 1)[1], ref)
        os.makedirs(p, exist_ok=True)
        with open(os.path.join(p, 'resumo.json'), 'w', encoding='utf-8') as fh:
            json.dump(reg(), fh)
        return {'id': f'{modo}-{ref}', 'tipo': modo, 'dia': ref, 'texto': 'SIGO · Performance · daily record', 'imagens': [], 'arquivos': []}

    item0 = R.DR.gera_item
    chaves = ('BOLETIM_CARTAO', 'ENSAIO_CARTAO_OK', 'ENSAIO_IMG_OK', 'ENSAIO_TELA_OK')
    env0 = {k: os.environ.get(k) for k in chaves}

    def roda(agora, env=None, arqs_=None, g=gera, it=item):
        for k in chaves:
            os.environ.pop(k, None)
        os.environ.update(env or {})
        R.DR.gera_item = it
        getattr(R, 'CARTOES', {}).clear()
        try:
            rc, fl, e = E17.roda(R, arqs_ or arqs, agora, gera=g)
        finally:
            R.DR.gera_item = item0
        return rc, fl['itens'], e or {}, list(E17.ENVIADOS_VISTOS)

    def quebra(*a, **k):
        raise ValueError('de mentira')

    def ids(f):
        return [i['id'] for i in f]
    try:
        D, REG = 'diario-2026-12-05', 'desempenho-diario-2026-12-05'
        rc, f, e, env = roda('2026-12-06T08:05')
        ok(rc == 0 and ids(f) == [D] and {'diario:2026-12-05', 'desempenho-diario:2026-12-05'} <= set(e.get('feitos', [])),
           'a rodada das 08:00: uma mensagem só, o boletim e o registro feitos (rc %r, %s, erros %s)' % (rc, ids(f), e.get('erros')))
        ok(bool(f) and f[0].get('cartao', {}).get('numero') == '1,712.01 MWh' and f[0]['imagens'] == []
           and [os.path.basename(a) for a in f[0]['arquivos']] == ['Mauriti_2026-12-05.html', 'en_d.pdf'], 'o item da fila: o cartão, o informe animado e o PDF (%s)' % (f and f[0].get('arquivos')))
        ok(env == ['2026-12-06/EN/Mauriti_2026-12-05.html', '2026-12-06/EN/d.pdf', '2026-12-06/PT/d.pdf'], 'enviados/ guarda o que foi ao grupo (%s)' % env)
        rc, f, e, env = roda('2026-12-06T08:05', {'BOLETIM_CARTAO': '0'})
        ok(rc == 0 and ids(f) == [D, REG] and not any('cartao' in i for i in f) and bool(f[0]['imagens']), 'BOLETIM_CARTAO=0: tudo como antes (rc %r, %s)' % (rc, ids(f)))
        rc, f, e, env = roda('2026-12-06T08:05', {'ENSAIO_CARTAO_OK': 'failure'})
        ok(rc == 1 and ids(f) == [D, REG] and not any('cartao' in i for i in f) and any(x['id'] == 'cartao' for x in e.get('erros', [])),
           'o ensaio do cartão reprovou: formato anterior e rodada vermelha (rc %r)' % (rc,))
        # o boletim não saiu: o registro espera por ele até o teto, depois vai sozinho
        rc, f, e, env = roda('2026-12-06T08:05', g=quebra)
        ok(rc == 1 and f == [] and 'desempenho-diario:2026-12-05' not in e.get('feitos', []), 'o boletim falhou às 08:00: o registro espera (%s)' % ids(f))
        rc, f, e, env = roda('2026-12-06T11:05', g=quebra)
        ok(ids(f) == [REG] and bool(f[0].get('cartao')), 'passadas as 11:00, o registro vai sozinho (%s)' % ids(f))
        # o registro falhou: o boletim vai, e o registro na rodada seguinte
        rc, f, e, env = roda('2026-12-06T08:05', it=quebra)
        ok(rc == 1 and ids(f) == [D] and bool(f[0].get('cartao')) and 'desempenho-diario:2026-12-05' not in e['feitos'], 'o registro falhou: o boletim vai em cartão e o registro tenta de novo')
        rc, f, e, env = roda('2026-12-06T08:35', arqs_=dict(arqs, **{'boletim__estado.json': e, 'boletim__fila.json': {'itens': f}}))
        ok(rc == 0 and ids(f) == [D, REG] and f[1].get('cartao', {}).get('titulo') == 'Daily record', 'e sai sozinho na rodada seguinte (rc %r, %s)' % (rc, ids(f)))
        # o informe falha: o cartão vai com o arquivo de antes e a rodada sai vermelha
        inf0 = R.informe_animado
        R.informe_animado = quebra
        try:
            rc, f, e, env = roda('2026-12-06T08:05')
        finally:
            R.informe_animado = inf0
        ok(rc == 1 and ids(f) == [D] and bool(f[0].get('cartao')) and len(f[0]['arquivos']) == 2 and f[0]['arquivos'][1].endswith('tela.html'),
           'o informe falhou: o cartão vai com o PDF e a tela de antes, e a rodada sai vermelha (rc %r, %s)' % (rc, f and f[0]['arquivos']))
        rc, f, e, env = roda('2026-12-06T08:05', arqs_={k: v for k, v in arqs.items() if k != 'way2_recent.json'})
        ok(rc == 0 and bool(f) and f[0]['arquivos'][0].endswith('Mauriti_2026-12-05.html'), 'sem a medição de 5 min o informe sai mesmo assim (rc %r)' % (rc,))
        # a folha das 17:30
        e17 = dict(est, feitos=est['feitos'] + ['diario:2026-12-02', 'desempenho-diario:2026-12-04'])
        rc, f, e, env = roda('2026-12-05T17:35', arqs_=dict(arqs, **{'boletim__estado.json': e17}))
        ok(rc == 0 and ids(f) == ['curva-2026-12-05'] and f[0]['cartao']['titulo'] == 'Generation and limit'
           and f[0]['arquivos'] == ['boletim/curva/2026-12-05/Mauriti_2026-12-05_17h30.html'], 'as 17:30: o cartão e a curva animada (rc %r, %s, %s)' % (rc, [(i['id'], i['arquivos']) for i in f], e.get('erros')))
    finally:
        for k, v in env0.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v


PLANTIOS = [
    ('cartao.py', 'ONS pendente vira "sem limitação"', "        return ['ONS limit', 'no order received']", "        return ['ONS limit', 'no limitation']"),
    ('cartao.py', 'energia zero do ONS escrita', " if c['fru'] >= 0.005 else f'{en(c[\"horas\"], 1)} h with limitation'", ''),
    ('cartao.py', 'o registro segue em mensagem própria', "            juntados.add(p)", "            pass"),
    ('cartao.py', 'o registro se perde quando o cartão falha', "            out.append(n)\n            continue", "            out.append(n)\n            juntados.add(p)\n            continue"),
    ('cartao.py', 'a guarda de português some', "        F.sem_portugues(v)\n", ''),
    ('cartao.py', 'o traço passa', " or '—' in v:", ":"),
    ('cartao.py', 'as imagens seguem no diário', "                    m['cartao'] = diario(r, D, bool(inf))\n                    m['imagens'] = []", "                    m['cartao'] = diario(r, D, bool(inf))"),
    ('cartao.py', 'a planilha do mensal some', "a.endswith('.xlsx')", "a.endswith('.xls')"),
    ('cartao.py', 'a falha do informe derruba o cartão', "                    except (Exception, SystemExit) as e:   # noqa: BLE001  (o animado", "                    except ZeroDivisionError as e:   # noqa: BLE001  (o animado"),
    ('informe.py', 'a curva de outro dia entra', "abs(sum(v for _, v in c) / 12 - r['liq']) > max(5.0, 0.02 * r['liq'])", "False"),
    ('informe.py', 'o cortado do mês passa do rótulo', " if u and x['d'] <= u)", ' if u)'),
    ('informe.py', 'o dado de outro dia entra', "t['dia'] != r['dia'] or ", ''),
    ('informe.py', 'a conferência do informe some', "    confere(D)\n", ''),
    ('rodada.py', 'o registro não espera o boletim', "            if par not in feitos and espera:", "            if False:"),
    ('rodada.py', 'o registro espera para sempre', "            if par not in feitos and espera:", "            if par not in feitos:"),
    ('rodada.py', 'o ensaio reprovado é ignorado', "    if os.environ.get('ENSAIO_CARTAO_OK') not in (None, '', 'success', 'skipped'):", "    if False:"),
    ('rodada.py', 'a falha do cartão sai verde', "    if erro_cartao:   # wecom-informes-minimal: idem\n        sys.exit(1)\n", ''),
    ('rodada.py', 'enviados/ guarda o que não foi', "        ENVIADOS[iid] = par\n", ''),
    ('rodada.py', 'o cartão nunca entra', "    novos, erro_cartao = em_cartao(novos, agora, erros)", "    novos, erro_cartao = novos, None"),
]


def main():
    for f in (casos_cartao, casos_fila, casos_informe, casos_rodada):
        try:
            f()
        except (Exception, SystemExit) as e:   # noqa: BLE001
            FALHAS.append('%s estourou: %s: %s' % (f.__name__, type(e).__name__, str(e)[:300]))
    for x in FALHAS:
        print('  FALHOU ·', x)
    print('código real:' if '--casos' not in sys.argv else 'casos:', 'REPROVADO (%d)' % len(FALHAS) if FALHAS else 'APROVADO')
    ruim = bool(FALHAS)
    if '--casos' in sys.argv:
        sys.exit(1 if ruim else 0)
    for arq, nome, de, para in PLANTIOS:
        src = io.open(os.path.join(AQUI, arq), encoding='utf-8').read()
        if src.count(de) != 1:
            print('  PLANTIO SEM ÂNCORA:', nome, src.count(de))
            ruim = True
            continue
        with tempfile.TemporaryDirectory() as d:
            alvo = os.path.join(d, 'scripts', 'boletim')
            shutil.copytree(AQUI, alvo, ignore=shutil.ignore_patterns('__pycache__'))
            io.open(os.path.join(alvo, arq), 'w', encoding='utf-8').write(src.replace(de, para))
            r = subprocess.run([sys.executable, os.path.join(alvo, 'ensaio_cartao.py'), '--casos'], capture_output=True, text=True, encoding='utf-8',
                               env=dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONDONTWRITEBYTECODE='1'))
        m = re.search(r'FALHOU · (.*)', r.stdout or '')
        pegou = r.returncode == 1 and m
        print('  plantio "%s": %s' % (nome, 'reprovado, como devia (%s)' % m.group(1)[:110] if pegou else 'PASSOU, o ensaio não pega ' + (r.stderr or '')[-200:]))
        ruim = ruim or not pegou
    print('ensaio do cartão:', 'REPROVADO' if ruim else 'APROVADO')
    sys.exit(1 if ruim else 0)


if __name__ == '__main__':
    main()
