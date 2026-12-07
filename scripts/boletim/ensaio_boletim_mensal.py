# -*- coding: utf-8 -*-
"""Ensaio do lote boletim-mensal-dia-parcial (02/12/2026). Sem rede e sem Chrome.
O mensal de nov/26 saiu em 01/12 17:37 com 30/11 ainda parcial na medição: 29 dias somados como "mês fechado" (61.084,88 em vez de
63.835,75 MWh) e o impedido sem o ONS de 30/11. Cada caso roda o boletim_aprovado.py (pelo prepara.py) sobre a forja do ensaio_boletim.py
estendida a outubro e novembro inteiros (com a linha do Complexo na serie_ufv: o corte do mês é o impedido ÷ potencial do ONS,
boletim-corte-potencial-ons); cada trava tem um PLANTIO (o código sem ela) que tem de reprovar.
boletim-rodada-completa (02/12/2026): o período só sai com rodada COMPLETA do executivo depois do fim dele (carimbo `atualizado` a partir das
00:00 de Brasília do dia seguinte); de 27/11 16:13 a 02/12 09:16 só o remendo de 5 min o atualizou (a última completa: 27/11 18:14:02Z).
    python ensaio_boletim_mensal.py     sai 0 = aprovado; 1 = algum caso falhou ou algum plantio passou"""
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import ensaio_boletim as EB  # noqa: E402  (a forja)
import prepara as P  # noqa: E402

OUT = [f'2026-10-{i:02d}' for i in range(1, 32)]
NOV = [f'2026-11-{i:02d}' for i in range(1, 31)]
APROVADO = io.open(os.path.join(AQUI, 'boletim_aprovado.py'), encoding='utf-8').read()
RODADA = io.open(os.path.join(AQUI, 'rodada.py'), encoding='utf-8').read()
TRADUZ = io.open(os.path.join(AQUI, 'traduz_en.py'), encoding='utf-8').read()
DESEMP = io.open(os.path.join(AQUI, 'desempenho_envio.py'), encoding='utf-8').read()


def mexe_exec(d, f):
    p = os.path.join(d, 'executivo.json')
    e = json.load(open(p, encoding='utf-8'))
    for r in e['serie_dia_ufv']:
        f(r)
    json.dump(e, open(p, 'w', encoding='utf-8'))


def parcial30(d):
    mexe_exec(d, lambda r: r.update(parcial=True) if r['dia'] == '2026-11-30' else None)


def sem30(d):
    mexe_exec(d, lambda r: r.update(liq_mwh=None) if r['dia'] == '2026-11-30' else None)


POT = {'cortado_mwh': 55.5, 'potencial_mwh': 500.0}   # boletim-corte-potencial-ons: 55,5 ÷ 500 = 11,1 %, longe do critério regional da forja


def carimbo(at):
    """boletim-rodada-completa: o carimbo da última rodada completa do executivo; None tira o campo"""
    def f(d):
        p = os.path.join(d, 'executivo.json')
        e = json.load(open(p, encoding='utf-8'))
        e.pop('atualizado', None)
        if at:
            e['atualizado'] = at
        json.dump(e, open(p, 'w', encoding='utf-8'))
    return f


PARADO = '2026-11-27T18:14:02Z'   # a última rodada completa antes da pane de 27/11 a 02/12


def pela_soma(*ts):
    """boletim-mensal-ressalva-ons: as meias horas em que a referência do conjunto entrou pela soma das usinas"""
    def f(d):
        p = os.path.join(d, 'executivo.json')
        e = json.load(open(p, encoding='utf-8'))
        e['acerto_projecao'] = [{'dia': 27, 'erro_abs_pp': 2.4}, {'dia': 28, 'erro_abs_pp': 1.7}]   # boletim-recupera-diario: a faixa do dia refeito
        e['ref_conjunto_pela_soma'] = [{'ts': t, 'gref_publicado': 0, 'disp_publicada': 0, 'ger': 1, 'soma_usinas': 2} for t in ts]
        json.dump(e, open(p, 'w', encoding='utf-8'))
    return f


def recupera(rod, rec, sobra=(), tela=None, boom=None, env=None, ons=('2026-11-30',), exe=True, ruins=()):
    """boletim-recupera-diario: o recupera_diario da rodada com o gera de mentira. Devolve (erro, índice, erros, pasta existe?, ENVIADOS, TELA_ERROS, chamadas)"""
    import datetime
    import shutil
    with tempfile.TemporaryDirectory() as d:
        chamadas = []
        m = {'__name__': 'rodada_x', 'dt': datetime, 'os': type('O', (), {'environ': dict(env or {}), 'path': os.path}), 'shutil': shutil, 'SAI': d,
             'ENVIADOS': {}, 'TELA_ERROS': {}}

        def gera(modo, dia, render):
            chamadas.append((modo, dia))
            os.makedirs(os.path.join(d, 'diario', dia))
            m['ENVIADOS']['diario-' + dia] = ['x']
            if tela:
                m['TELA_ERROS']['diario-' + dia] = tela
            if boom:
                raise SystemExit(boom)
            return {}, {}, list(sobra), 'boletim/diario/' + dia
        m['gera'] = gera
        i = rod.index('def recupera_diario(')
        exec(rod[i:rod.index('\ndef ', i + 5)], m)
        ind, erros = {'diario': {'2026-11-30': {'gerado': 'antes'}}}, []
        with contextlib.redirect_stdout(io.StringIO()):   # o ::error:: de mentira não vira anotação no GitHub
            e = m['recupera_diario'](rec, datetime.datetime(2026, 12, 6, 19, 0), {} if exe else None, set(ons), list(ruins), ind, True, erros)
        return e, ind['diario'], erros, os.path.exists(os.path.join(d, 'diario', '2026-11-30')), m['ENVIADOS'], m['TELA_ERROS'], chamadas


def visivel(h):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', re.sub(r'<style>.*?</style>', '', h or '', flags=re.S)))


def potencial(d, linha=None):
    """a linha do Complexo de novembro na serie_ufv (o potencial do ONS do mês); linha=False tira a linha"""
    p = os.path.join(d, 'executivo.json')
    e = json.load(open(p, encoding='utf-8'))
    e['serie_ufv'] = [] if linha is False else [dict({'ufv': 'Complexo', 'mes': '2026-11', 'parcial': 0}, **POT, **(linha or {}))]
    json.dump(e, open(p, 'w', encoding='utf-8'))


def roda(src, modo, dia, mexe=None, pub=None, pot=None, refeito=''):
    """(código de saída, stderr, resumo | None, html | None) do boletim sobre a forja de out e nov"""
    EB.DIAS_ = OUT + NOV
    with tempfile.TemporaryDirectory() as d:
        EB.forja(d, iqony=None, pub=OUT + NOV if pub is None else pub)
        potencial(d, pot)
        if mexe:
            mexe(d)
        io.open(os.path.join(d, 'boletim_ci.py'), 'w', encoding='utf-8').write(P.branco(P.prepara(src)))
        env = dict(os.environ, BOLETIM_DIR=d, BOLETIM_LOGO=os.path.join(AQUI, 'logo_intrepid_800.png'), TEMA='claro', PYTHONPATH=AQUI,
                   PYTHONIOENCODING='utf-8', BOLETIM_RECUPERA_DIARIO=refeito)
        r = subprocess.run([sys.executable, os.path.join(d, 'boletim_ci.py'), modo, dia], cwd=d, env=env, capture_output=True, text=True,
                           encoding='utf-8', timeout=180)
        base = 'diario' if modo == 'diario' else 'mensal_' + dia[:7]
        pr, ph = os.path.join(d, base + '_claro_resumo.json'), os.path.join(d, base + '_claro.html')
        res = json.load(open(pr, encoding='utf-8')) if os.path.exists(pr) else None
        html = open(ph, encoding='utf-8').read() if os.path.exists(ph) else None
        return r.returncode, r.stderr, res, html


def soma(u):
    """o total da forja em novembro: 2000 + 100 × índice do dia (o PPA é 60%)"""
    t = sum(2000.0 + 100 * (len(OUT) + i) for i in range(len(NOV)))
    return t * .6 if u == 'PPA' else t


def recusou(r, *trechos):
    return r[0] != 0 and r[2] is None and 'RECUSADO' in r[1] and all(t in r[1] for t in trechos)


def mes_aberto(src):
    m = {'__name__': 'rodada_x'}
    i = src.index('def mes_aberto(')
    exec(src[i:src.index('\ndef ', i + 5)], m)
    return m['mes_aberto']


def desempenho(dsrc, mexe=None, pub=None):
    """desempenho-mes-fechado: (código, stderr) do Desempenho mensal de nov/26 sobre a forja, como se rodasse em 01/12 às 09:00"""
    EB.DIAS_ = OUT + NOV
    with tempfile.TemporaryDirectory() as d:
        EB.forja(d, iqony=None, pub=OUT + NOV if pub is None else pub)
        if mexe:
            mexe(d)
        arq = os.path.join(d, 'desempenho_x.py')
        io.open(arq, 'w', encoding='utf-8').write(dsrc)
        r = subprocess.run([sys.executable, arq, d, 'mensal', '2026-11', '--agora', '2026-12-01T09:00', '--saida', os.path.join(d, 'sai'), '--boletim', AQUI],
                           cwd=d, env=dict(os.environ, PYTHONPATH=AQUI, PYTHONIOENCODING='utf-8'), capture_output=True, text=True, encoding='utf-8', timeout=180)
        return r.returncode, r.stderr + r.stdout


def casos(src=APROVADO, rod=RODADA, so=None, tr=TRADUZ, ds=DESEMP):
    falhas = []
    ok = lambda c, msg: falhas.append(msg) if not c else None
    quer = lambda k: so is None or k in so
    if quer('completo'):
        r = roda(src, 'mensal', '2026-11-30')
        ok(r[0] == 0 and r[2], 'mês completo: o mensal tem de sair (%s)' % r[1][-300:])
        if r[2]:
            ok(abs(r[2]['complexo']['tot'] - soma('Complexo')) < .01, 'mês completo: Complexo %s ≠ soma dos 30 dias %s' % (r[2]['complexo']['tot'], soma('Complexo')))
            ok(abs(r[2]['ppa']['tot'] - soma('PPA')) < .01, 'mês completo: PPA %s ≠ soma dos 30 dias %s' % (r[2]['ppa']['tot'], soma('PPA')))
            for u in ('Complexo', 'PPA'):
                rot = 'realizado ' + f'{soma(u):,.0f}'.replace(',', '.') + ' MWh'
                ok(rot in r[3], 'mês completo: a curva do %s não diz "%s"' % (u, rot))
            ok(re.search(r'Corte do mês</[^%]{0,300}?>11,1<', r[3] or '') and 'do potencial apurado pelo ONS' in (r[3] or ''),
               'mês completo: o cartão "Corte do mês" tem de ser o impedido ÷ potencial do ONS (11,1 %)')
            ok('Na comparação regional (impedida ÷ gerada + impedida): Mauriti' in (r[3] or ''), 'mês completo: a comparação regional tem de dizer o seu critério')
    if quer('sem_potencial'):
        ok(recusou(roda(src, 'mensal', '2026-11-30', pot=False), 'sem o potencial do ONS'), 'mensal sem o potencial do ONS do mês tem de ser RECUSADO')
    if quer('potencial_parcial'):
        ok(recusou(roda(src, 'mensal', '2026-11-30', pot={'parcial': 1}), 'sem o potencial do ONS'), 'mensal com o potencial do mês parcial tem de ser RECUSADO')
    if quer('parcial'):
        ok(recusou(roda(src, 'mensal', '2026-11-30', parcial30), 'não está fechado', '2026-11-30'), 'mensal com 30/11 parcial tem de ser RECUSADO')
    if quer('ausente'):
        ok(recusou(roda(src, 'mensal', '2026-11-30', sem30), '2026-11-30'), 'mensal sem a medição de 30/11 tem de ser RECUSADO')
    if quer('ons'):
        ok(recusou(roda(src, 'mensal', '2026-11-30', pub=OUT + NOV[:-1]), 'ONS sem o dia: 2026-11-30'), 'mensal sem o ONS de 30/11 tem de ser RECUSADO')
    if quer('diario_parcial'):
        ok(recusou(roda(src, 'diario', '2026-11-30', parcial30), 'o dia 2026-11-30 não está fechado'), 'diário de 30/11 parcial tem de ser RECUSADO')
    if quer('diario_ausente'):
        ok(recusou(roda(src, 'diario', '2026-11-30', sem30), 'o dia 2026-11-30 não está fechado'), 'diário de 30/11 sem medição tem de ser RECUSADO')
    if quer('diario_ok'):
        r = roda(src, 'diario', '2026-11-29', pub=OUT + NOV[:-1])   # o diário não espera o ONS (boletim-ons-pendente)
        ok(r[0] == 0 and r[2] and abs(r[2]['complexo']['tot'] - (soma('Complexo') - 2000.0 - 100 * 60)) < .01,
           'diário de 29/11 com o mês fechado até 29 tem de sair com 29 dias (%s)' % r[1][-300:])
    if quer('rodada'):
        f = mes_aberto(rod)
        ex = lambda parc: {'serie_dia_ufv': [{'ufv': u, 'dia': x, 'liq_mwh': 1.0, 'parcial': parc and x == '2026-11-30'} for u in ('Complexo', 'PPA') for x in NOV]}
        ok(f(ex(False), set(NOV), '2026-11-30') == ([], []), 'rodada: mês completo não espera')
        ok(f(ex(True), set(NOV), '2026-11-30') == (['2026-11-30'], []), 'rodada: 30/11 parcial espera')
        ok(f(ex(False), set(NOV[:-1]), '2026-11-30') == ([], ['2026-11-30']), 'rodada: sem o ONS de 30/11 espera')
        ok(f({'serie_dia_ufv': ex(False)['serie_dia_ufv'][:-1]}, set(NOV), '2026-11-30') == (['2026-11-30'], []), 'rodada: PPA sem 30/11 espera')
    if quer('desempenho'):
        fech = lambda r: r[0] != 0 and 'RECUSADO: o mês 2026-11 não está fechado' in r[1]
        ok(fech(desempenho(ds, parcial30)) and '2026-11-30' in desempenho(ds, parcial30)[1], 'Desempenho mensal com 30/11 parcial tem de ser RECUSADO')
        ok(fech(desempenho(ds, sem30)), 'Desempenho mensal sem a medição de 30/11 tem de ser RECUSADO')
        ok('ONS sem o dia: 2026-11-30' in desempenho(ds, pub=OUT + NOV[:-1])[1], 'Desempenho mensal sem o ONS de 30/11 tem de ser RECUSADO')
        ok('não está fechado' not in desempenho(ds)[1], 'Desempenho mensal com o mês fechado não pode ser recusado pela trava')
        i, j = rod.find("if modo == 'desempenho-mensal' and agora.day < DR.TETO_MENSAL_DIA:"), rod.find('item = F.valida_item(DR.gera_item(')
        ok(0 < i < j and 'mes_aberto(executivo, ons, DR.DE.dias_do_mes(ref)[-1])' in rod[i:j] and 'continue' in rod[i:j],
           'rodada: o Desempenho mensal tem de esperar o mês fechado antes de gerar')
    # boletim-rodada-completa (02/12/2026)
    if quer('rc_diario'):
        ok(recusou(roda(src, 'diario', '2026-11-29', carimbo(PARADO), pub=OUT + NOV[:-1]), 'rodada completa', PARADO),
           'diário de 29/11 com a última rodada completa em 27/11 tem de ser RECUSADO')
    if quer('rc_mensal'):
        # 01/12 02:00 UTC = 30/11 23:00 em Brasília: antes do fim do mês
        ok(recusou(roda(src, 'mensal', '2026-11-30', carimbo('2026-12-01T02:00:00Z')), 'rodada completa'),
           'mensal com a rodada completa às 23:00 de 30/11 (Brasília) tem de ser RECUSADO')
    if quer('rc_sem'):
        ok(recusou(roda(src, 'diario', '2026-11-29', carimbo(None), pub=OUT + NOV[:-1]), 'sem carimbo'), 'diário sem o carimbo da rodada completa tem de ser RECUSADO')
    if quer('rc_borda'):
        r = roda(src, 'diario', '2026-11-29', carimbo('2026-11-30T03:00:00Z'), pub=OUT + NOV[:-1])
        ok(r[0] == 0 and r[2], 'diário de 29/11 com a rodada completa às 00:00 de 30/11 (Brasília) tem de sair (%s)' % r[1][-300:])
    if quer('rc_desempenho'):
        r = desempenho(ds, carimbo(PARADO))
        ok(r[0] != 0 and 'RECUSADO: o executivo não tem rodada completa' in r[1], 'Desempenho mensal com a rodada completa em 27/11 tem de ser RECUSADO')
    if quer('rc_rodada'):
        m = {'__name__': 'rodada_x', 'dt': __import__('datetime')}
        i = rod.index('def sem_rodada_completa(')
        exec(rod[i:rod.index('\ndef ', i + 5)], m)
        f = m['sem_rodada_completa']
        ok(f({'atualizado': PARADO}, '2026-11-29') == PARADO, 'rodada: a rodada completa de 27/11 espera o diário de 29/11')
        ok(f({'atualizado': '2026-11-30T03:00:00Z'}, '2026-11-29') is None, 'rodada: a rodada completa às 00:00 de 30/11 libera o diário de 29/11')
        ok(f({}, '2026-11-29') == 'sem carimbo', 'rodada: sem carimbo espera')
        ok(f(None, '2026-11-29') is None, 'rodada: sem executivo não espera (o erro é outro)')
        i, j = rod.find('rc = sem_rodada_completa(executivo, dia)'), rod.find('resumo, guardado, sobra, pasta = gera(')
        ok(0 < i < j and 'continue' in rod[i:j], 'rodada: o diário e o mensal têm de esperar a rodada completa antes de gerar')
        i, j = rod.find('rc = sem_rodada_completa(executivo, DR.DE.dias_do_mes(ref)[-1])'), rod.find('item = F.valida_item(DR.gera_item(')
        ok(0 < i < j and 'continue' in rod[i:j], 'rodada: o Desempenho mensal tem de esperar a rodada completa antes de gerar')
    # boletim-mensal-ressalva-ons (06/12/2026)
    if quer('soma'):
        r = roda(src, 'mensal', '2026-11-30', pela_soma('2026-10-23 10:00', '2026-11-03 09:00', '2026-11-27 10:00', '2026-11-28 10:00', '2026-11-28 10:30', '2026-12-05 10:30'))
        v = visivel(r[3])
        ok('* Nos dias 03/11, 27/11–28/11 (4 meias horas), a referência do conjunto é a soma das referências das usinas' in v, 'soma: a nota tem de dizer os dias e as meias horas do mês')
        ok('Provisório até o ONS republicar a referência de 03/11, 27/11–28/11.' in v, 'soma: o fato do corte tem de dizer que é provisório')
        ok('h de restrição *' in v and 'do potencial apurado pelo ONS *' in v, 'soma: os dois cartões do corte têm de levar o asterisco')
        T = {'__name__': 'traduz_x'}
        exec(compile(tr, 'traduz_x', 'exec'), T)
        e = visivel(T['traduz'](r[3] or ''))
        ok('* On 3 Nov, 27 Nov–28 Nov (4 half-hours), the reference of the complex is the sum of the plant references' in e
           and 'may change.' in e and 'Provisional until the ONS republishes the reference for 3 Nov, 27 Nov–28 Nov.' in e, 'soma: a nota em inglês')
        ok(not T['RESTO'].search(re.sub('Participações', '', e)), 'soma: sobrou português no inglês')
    if quer('soma_nada'):
        # só outubro e dezembro na lista: novembro sai sem nota e igual ao mês sem lista nenhuma
        a, b = visivel(roda(src, 'mensal', '2026-11-30', pela_soma('2026-10-23 10:00', '2026-12-05 10:30'))[3]), visivel(roda(src, 'mensal', '2026-11-30')[3])
        sem_hora = lambda x: re.sub(r'gerado no SIGO em [\d/]+ (?:às )?[\d:]+', '', x)
        ok(a and sem_hora(a) == sem_hora(b) and 'soma das referências' not in a and 'Provisório' not in a and 'ONS *' not in a, 'soma: mês sem meia hora trocada não leva nota nem asterisco')
    # boletim-recupera-diario (06/12/2026)
    if quer('refeito'):
        um, dois = pela_soma('2026-11-30 10:00'), pela_soma('2026-11-29 10:00', '2026-11-30 10:00', '2026-12-05 10:30')

        def cortado(d):   # o dia com energia impedida: o fato e o cartão do impedido só existem com ela
            dois(d)
            p = os.path.join(d, 'executivo.json')
            e = json.load(open(p, encoding='utf-8'))
            e['serie_diaria'] = [x for x in e['serie_diaria'] if x['dia'] != '2026-11-30'] + [{'dia': '2026-11-30', 'cortado_mwh': 283.3, 'horas_restricao': 7.5}]
            json.dump(e, open(p, 'w', encoding='utf-8'))
        r = roda(src, 'diario', '2026-11-30', cortado, refeito='2026-11-30')
        v = visivel(r[3])
        ok(r[2] and abs(r[2]['complexo']['tot'] - soma('Complexo')) < .01, 'refeito: o diário de 30/11 tem de somar os 30 dias (%s)' % r[1][-300:])
        ok('* Nos dias 29/11–30/11 (2 meias horas), a referência do conjunto' in v and 'h de restrição *' in v and 'Impedido pelo ONS no dia' in v and 'h de limitação *' in v, 'refeito: o diário refeito leva a nota e o asterisco')
        ok('Provisório até o ONS republicar a referência de 29/11–30/11.' in v, 'refeito: o fato do corte diz que é provisório')
        ok('* No dia 30/11 (1 meia hora), a referência do conjunto' in visivel(roda(src, 'diario', '2026-11-30', um, refeito='2026-11-30')[3]), 'refeito: um dia só é "No dia"')
        T = {'__name__': 'traduz_x'}
        exec(compile(tr, 'traduz_x', 'exec'), T)
        ok('On 30 Nov (1 half-hour), the reference' in T['num_en'](T['frase_en'](T['data_en']('* No dia 30/11 (1 meia hora), a referência do conjunto é a soma das referências das usinas '
           'publicadas pelo ONS, até o ONS republicar a do conjunto.'))), 'refeito: "No dia" em inglês')
    if quer('faixa'):
        for dia, pp in (('2026-11-27', '2,4'), ('2026-11-30', '1,7')):
            ok('faixa de acerto histórica ±%s pp' % pp in visivel(roda(src, 'diario', dia, pela_soma(), refeito=dia)[3]), 'faixa: o diário refeito de %s usa o acerto do dia dele (±%s pp)' % (dia, pp))
        ok('faixa de acerto histórica ±3,0 pp' in visivel(roda(src, 'diario', '2026-11-30', pela_soma())[3]), 'faixa: o diário automático segue com a de hoje')
        ok(recusou(roda(src, 'diario', '2026-11-30', refeito='2026-11-30'), 'acerto da projeção'), 'faixa: sem o acerto por dia o refeito é RECUSADO')
    if quer('manha'):
        # o diário de cada manhã (e o refeito de OUTRO dia na mesma rodada) não leva a nota
        for ref in ('', '2026-11-29'):
            v = visivel(roda(src, 'diario', '2026-11-30', pela_soma('2026-11-29 10:00', '2026-11-30 10:00'), refeito=ref)[3])
            ok(v and 'soma das referências' not in v and 'Provisório' not in v and 'restrição *' not in v, 'manhã: o diário automático não muda (refeito=%r)' % ref)
    if quer('rec_diario'):
        e, ind, er, _, env, te, ch = recupera(rod, '2026-11-30')
        ok(e is None and ind['2026-11-30'] == {'pasta': 'boletim/diario/2026-11-30', 'ons': True, 'gerado': '2026-12-06T19:00'} and not er and ch == [('diario', '2026-11-30')],
           'recupera: o diário que já saiu é refeito e entra no índice')
        ok(not env, 'recupera: nada vai para enviados/')
        ok(recupera(rod, '')[0] is None and not recupera(rod, '')[6], 'recupera: sem pedido, nada roda')
        for nome, a, k in (('data torta', '30/11/2026', {}), ('data sem zero', '20261130', {}), ('dia que não saiu', '2026-12-06', {'ons': ('2026-12-06',)}),
                           ('sem o ONS', '2026-11-30', {'ons': ()}), ('sem executivo', '2026-11-30', {'exe': False}), ('ONS ilegível', '2026-11-30', {'ruins': ('x',)}),
                           ('pesado falhou', '2026-11-30', {'env': {'PESADO_OK': 'failure'}}), ('ensaio da imagem falhou', '2026-11-30', {'env': {'ENSAIO_IMG_OK': 'failure'}})):
            e, ind, er, _, _, _, ch = recupera(rod, a, **k)
            ok(e and ind == {'2026-11-30': {'gerado': 'antes'}} and len(er) == 1 and not ch, 'recupera: %s tem de ser recusado sem gerar' % nome)
        for nome, k in (('inglês com português', {'sobra': ('mês',)}), ('tela recusada', {'tela': 'x'}), ('gerador recusou', {'boom': 'RECUSADO: y'})):
            e, ind, er, existe, env, te, _ = recupera(rod, '2026-11-30', **k)
            ok(e and ind == {'2026-11-30': {'gerado': 'antes'}} and len(er) == 1 and not existe and not env and not te,
               'recupera: %s: o que está no ar fica como estava (pasta apagada, índice igual)' % nome)
        i = rod.find("erro_recupera_d = recupera_diario(os.environ.get('BOLETIM_RECUPERA_DIARIO', '')")
        ok(0 < i < rod.find("grava('indice.json'") and 'if erro_recupera_d:' in rod and 'or rec or rec_d else' in rod, 'recupera: ligado na rodada, no --precisa e na saída vermelha')
        y = io.open(os.path.join(AQUI, '..', '..', '.github', 'workflows', 'boletim.yml'), encoding='utf-8').read()
        ok(y.count('BOLETIM_RECUPERA_DIARIO: ${{ inputs.recupera_diario }}') == 2 and '      recupera_diario:\n' in y, 'recupera: o workflow passa o pedido ao Decide e à Rodada')
    if quer('ingles'):
        T = {'__name__': 'traduz_x'}
        exec(compile(tr, 'traduz_x', 'exec'), T)
        en = lambda x: T['num_en'](T['frase_en'](T['data_en'](x)))
        a = en('Melhor dia: 06/11 com 3.068,07 MWh, 4º maior desde set/2025. 17 de 30 dias acima da meta diária.')
        ok('4th largest since Sep 2025' in a and not T['RESTO'].search(a), 'inglês: o melhor dia sai %r' % a)
        b = en('Complexo fechou com 63.835,75 MWh, 103,0% da meta; 2,5% abaixo de 10/2026.')
        ok('2.5% below Oct 2026' in b, 'inglês: a comparação com o mês anterior sai %r' % b)
        c = en('ONS impediu 13.407,82 MWh em 228,5 h (16,7% do potencial apurado pelo ONS); maior corte em 01/11 (1.565,22 MWh). '
               'Na comparação regional (impedida ÷ gerada + impedida): Mauriti 17,2%, Abaiara 21,2%, Nordeste 24,7%.')
        ok('of the potential assessed by the ONS' in c and 'In the regional comparison' in c and not T['RESTO'].search(c), 'inglês: o corte do mês sai %r' % c)
        ok(T['RESTO'].search('3º x') and T['RESTO'].search('Best day, the third maior desde Sep 2025'), 'inglês: a guarda não pega o ordinal que sobrou em português')
    return falhas


# cada plantio arranca uma trava e diz qual caso tem de reprovar
PLANTIOS = [
    ('guarda arrancada', 'gerador', 'if _ABERTOS or _SEM_ONS:', 'if False:', ('parcial',)),
    ('guarda sem o ONS', 'gerador', "_SEM_ONS = [d for d in dias_mes if d not in ONS_DIAS] if MODO == 'mensal' else []", '_SEM_ONS = []', ('ons',)),
    ('diário aceita o dia ausente', 'gerador', "(MODO == 'mensal' or d == DIA)", "MODO == 'mensal'", ('diario_ausente',)),
    ('rodada não vê o parcial', 'rodada', "if r.get('liq_mwh') is not None and not r.get('parcial')}", "if r.get('liq_mwh') is not None}", ('rodada',)),
    ('rodada não vê o ONS', 'rodada', '[d for d in dias if d not in ons]', '[]', ('rodada',)),
    ('tradutor sem o ordinal', 'traduz', "if m.group(2).lower() in MES_PT3 else m.group(0)", "if False else m.group(0)", ('ingles',)),
    ('guarda sem maior/desde', 'traduz', '|geração|maior|desde)', '|geração)', ('ingles',)),
    # boletim-corte-potencial-ons (02/12/2026)
    ('corte do mês no critério regional', 'gerador', "{kpi(CORTE,'Corte do mês',nf(corte_mes,1)", "{kpi(CORTE,'Corte do mês',nf(b_m['nosso'],1)", ('completo',)),
    ('corte do mês sem guarda do potencial', 'gerador', "if not _cm or not _cm.get('potencial_mwh') or _cm.get('cortado_mwh') is None:", 'if False:',
     ('sem_potencial',)),
    ('corte do mês com o potencial parcial', 'gerador', "and not r.get('parcial')), None)", "), None)", ('potencial_parcial',)),
    # desempenho-mes-fechado (02/12/2026)
    ('Desempenho sem a trava', 'desemp', '    if abertos or sem_ons:', '    if False:', ('desempenho',)),
    ('Desempenho sem o ONS', 'desemp', 'sem_ons = [d for d in dias_do_mes(m) if d not in publicados]', 'sem_ons = []', ('desempenho',)),
    ('rodada não espera o Desempenho', 'rodada', "if modo == 'desempenho-mensal' and agora.day < DR.TETO_MENSAL_DIA:", 'if False:', ('desempenho',)),
    # boletim-rodada-completa (02/12/2026)
    ('gerador sem a trava da rodada completa', 'gerador', 'if _RC is None or _RC.tzinfo is None or _RC < _FIM:', 'if False:', ('rc_diario', 'rc_mensal', 'rc_sem')),
    ('gerador mede o fim em UTC', 'gerador', 'dt.time(3), tzinfo=dt.timezone.utc)', 'dt.time(0), tzinfo=dt.timezone.utc)', ('rc_mensal',)),
    ('gerador aceita sem carimbo', 'gerador', 'if _RC is None or _RC.tzinfo is None or _RC < _FIM:', 'if _RC is not None and _RC < _FIM:', ('rc_sem',)),
    ('Desempenho sem a trava da rodada completa', 'desemp', '    if rc is None or rc.tzinfo is None or rc < fim:', '    if False:', ('rc_desempenho',)),
    ('rodada não espera a rodada completa', 'rodada', 'rc = sem_rodada_completa(executivo, dia)', 'rc = None', ('rc_rodada',)),
    ('rodada aceita sem carimbo', 'rodada', "        return at or 'sem carimbo'\n", '        return None\n', ('rc_rodada',)),
    ('Desempenho não espera a rodada completa', 'rodada', 'rc = sem_rodada_completa(executivo, DR.DE.dias_do_mes(ref)[-1])', 'rc = None', ('rc_rodada',)),
    # boletim-mensal-ressalva-ons (06/12/2026)
    ('mensal sem a nota', 'gerador', "</div>{nota_soma}\n<div", "</div>\n<div", ('soma',)),
    # boletim-recupera-diario (06/12/2026)
    ('diário refeito sem a nota', 'gerador', "</div>{nota_soma}\n{painel", "</div>\n{painel", ('refeito',)),
    ('diário refeito com a faixa de hoje', 'gerador', "    erro = next((a for a in _AC if a['dia'] == D), _AC[-1])['erro_abs_pp']\n", '', ('faixa',)),
    ('a nota vai a todo diário', 'gerador', "if MODO == 'mensal' or _REFEITO else []", 'if True else []', ('manha',)),
    ('a nota vai ao diário de outro dia', 'gerador', "os.environ.get('BOLETIM_RECUPERA_DIARIO', '').strip() == DIA", "bool(os.environ.get('BOLETIM_RECUPERA_DIARIO', '').strip())", ('manha',)),
    ('recupera dia que não saiu', 'rodada', "if rec not in (indice.get('diario') or {}):", 'if False:', ('rec_diario',)),
    ('recupera sem o ONS', 'rodada', '        if rec not in ons:\n', '        if False:\n', ('rec_diario',)),
    ('recupera e manda para enviados', 'rodada', "        ENVIADOS.pop('diario-' + rec, None)", '        pass', ('rec_diario',)),
    ('recupera falho deixa a pasta', 'rodada', '            shutil.rmtree(pasta, ignore_errors=True)\n', '            pass\n', ('rec_diario',)),
    ('recupera aceita a tela recusada', 'rodada', "if 'diario-' + rec in TELA_ERROS:", 'if False:', ('rec_diario',)),
    ('mensal sem o provisório', 'gerador', "nf(b_m[\"ne\"],1)}%.{prov_soma}'", "nf(b_m[\"ne\"],1)}%.'", ('soma',)),
    ('cartão do dia refeito sem asterisco', 'gerador', 'h de limitação{ast_dia}', 'h de limitação', ('refeito',)),
    ('diário refeito sem o provisório', 'gerador', "nf(b_d[\"ne\"],1)}%.{prov_soma}'", "nf(b_d[\"ne\"],1)}%.'", ('refeito',)),
    ('cartão do corte sem asterisco', 'gerador', "'do potencial apurado pelo ONS' + ast)", "'do potencial apurado pelo ONS')", ('soma',)),
    ('nota com a lista inteira, não a do mês', 'gerador', " if str(x.get('ts'))[:10] in dias_mes})", '})', ('soma', 'soma_nada')),
    ('nota sem juntar os dias seguidos', 'gerador', '== dt.timedelta(days=1): _trechos', '== dt.timedelta(days=0): _trechos', ('soma',)),
    ('tradutor sem a nota', 'traduz', " 'Provisório até o ONS republicar a referência de': 'Provisional until the ONS republishes the reference for',", '', ('soma',)),
    ('tradutor sem o potencial', 'traduz', " 'do potencial apurado pelo ONS': 'of the potential assessed by the ONS',", '', ('ingles',)),
]


def main():
    falhas = casos()
    for f in falhas:
        print('FALHA:', f)
    ruim = bool(falhas)
    for nome, onde, de, para, so in PLANTIOS:
        alvo = {'gerador': APROVADO, 'rodada': RODADA, 'traduz': TRADUZ, 'desemp': DESEMP}[onde]
        if alvo.count(de) != 1:
            print('FALHA: plantio "%s": a âncora casou %d vezes' % (nome, alvo.count(de)))
            ruim = True
            continue
        alvo = alvo.replace(de, para)
        f = casos(**{'gerador': dict(src=alvo), 'rodada': dict(rod=alvo), 'traduz': dict(tr=alvo), 'desemp': dict(ds=alvo)}[onde], so=so)
        print('plantio "%s": %s' % (nome, 'reprovou (certo)' if f else 'PASSOU (errado)'))
        ruim |= not f
    print('REPROVADO' if ruim else 'APROVADO (24 casos, %d plantios reprovam)' % len(PLANTIOS))
    sys.exit(1 if ruim else 0)


if __name__ == '__main__':
    main()
