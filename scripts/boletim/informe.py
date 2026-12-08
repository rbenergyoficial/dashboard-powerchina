# -*- coding: utf-8 -*-
"""O informe animado do grupo (lote wecom-informes-minimal): UM arquivo HTML sozinho (fonte, logotipo e dado dentro), página branca, inglês com
botão de português, a curva do dia que se desenha e se percorre com o dedo. O WeCom não toca animação na conversa: ela toca ao abrir o arquivo.
  · diário: do tela.json (o MESMO processo do boletim) e da medição de 5 min; sem ela, a curva de 30 min do boletim;
  · 17:30: da conta da folha (curva1730.calcula).
Uma escrita só da página: informe.src.html."""
import base64
import datetime as dt
import json
import math
import os

import cartao as CT
import curva1730 as CV
import fila as F

AQUI = os.path.dirname(os.path.abspath(__file__))
T0, T1 = 300, 1110   # 05:00 a 18:30
PASSO_MAX = 30       # vão maior que isto parte a linha
SEMANA_PT = ['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo']


def en(v, c=2):
    return f'{v:,.{c}f}'


def pt(v, c=2):
    return en(v, c).translate(str.maketrans(',.', '.,'))


def curva5(w2, dia):
    """[[min, MW]] do conjunto, de 5 em 5 min, só onde os dois medidores têm leitura"""
    dem = CV.demanda(w2, dia)
    out = [[CV.minuto(h), CV.soma(dem, CV.COMPLEXO, h)] for h in CV.SLOTS]
    return [[m, round(v, 2)] for m, v in out if v is not None and T0 <= m <= T1]


def corta(degraus):
    out = [[max(int(a), T0), min(int(b), T1), float(v)] for a, b, v in degraus]
    return [x for x in out if x[1] > x[0]]


def datas(dia):
    s = dt.date.fromisoformat(dia).weekday()
    return f'{F.SEMANA_EN[s]}, {F.data_en(dia)}', f'{SEMANA_PT[s]}, {F.ddmm(dia)}/{dia[:4]}'


def linhas_diario(r, t, D):
    """[[rótulo EN, valor EN, rótulo PT, valor PT]]"""
    L = []
    e, iq = F.estado_ons(r), r.get('iqony') or {}
    if e == 'ordens':
        h, m = iq.get('h') or 0, iq.get('lmin')
        L.append(['Under ONS limit', f'{en(h, 1)} h' + (f', lowest {en(m, 0)} MW' if m is not None else ''), 'Sob limite do ONS', f'{pt(h, 1)} h' + (f', mínimo {pt(m, 0)} MW' if m is not None else '')])
    elif e == 'nenhuma':
        L.append(['ONS limit', 'no order received', 'Limite do ONS', 'nenhuma ordem recebida'])
    elif e == 'sem_registro':
        L.append(['ONS limit', 'record of orders unavailable', 'Limite do ONS', 'registro das ordens indisponível'])
    else:
        k, v = CT.linha_ons(r)
        ons, ld = r.get('ons_mwh') or 0, r.get('limitado') or {}
        h = ld.get('h') or 0
        p = (f'{pt(ons)} MWh em {pt(h, 1)} h' if ons > 0 else (f'≈ {pt(ld["est"])} MWh em {pt(h, 1)} h' if ld.get('est') is not None else f'{pt(h, 1)} h') if h > 0 else 'sem limitação')
        L.append([k, v, 'Cortado' if k == 'Curtailed' else 'Limite do ONS', p])
    c = (D or {}).get('conf')
    if c:
        v = CT.valor_conf(c)
        p = {'day not counted': 'dia fora da conta', 'not published yet': 'ainda não publicado', 'no limitation': 'sem limitação'}.get(v) or \
            (f'{pt(c["fru"])} MWh em {pt(c["horas"], 1)} h' if c['fru'] >= 0.005 else f'{pt(c["horas"], 1)} h com limitação')
        L.append([f'Curtailed on {CT.curta(c["dia"])}' if 'MWh' in v else f'ONS on {CT.curta(c["dia"])}', v,
                  f'Cortado em {F.ddmm(c["dia"])}' if 'MWh' in v else f'ONS em {F.ddmm(c["dia"])}', p])
    u = (t.get('ons') or {}).get('ult')
    # a soma dos dias que o rótulo diz, até o último publicado: o acumulado do executivo pode já trazer o dia seguinte
    ac = sum(x.get('cort') or 0 for x in t.get('mes') or [] if u and x['d'] <= u)
    if ac >= 0.005 and u[:7] == r['dia'][:7]:
        L.append([f'Curtailed, 1 to {CT.curta(u)}' if int(u[8:]) > 1 else f'Curtailed to {CT.curta(u)}', f'{en(ac)} MWh',
                  f'Cortado, 01 a {F.ddmm(u)}' if int(u[8:]) > 1 else f'Cortado até {F.ddmm(u)}', f'{pt(ac)} MWh'])
    if r.get('pr') is not None:
        L.append(['PR', f'{en(r["pr"], 1)}%', 'PR', f'{pt(r["pr"], 1)} %'])
    d = r.get('disp')
    L.append(['Availability', f'{en(d, 2)}%' if d is not None else F.DISP_PENDENTE['en'], 'Disponibilidade', f'{pt(d, 2)} %' if d is not None else F.DISP_PENDENTE['pt']])
    return L


def dado_diario(r, t, w2, D):
    """r: o resumo do boletim; t: o tela.json do mesmo dia; w2: way2_recent.json (ou None); D: o registro do Desempenho (ou None)"""
    if t['dia'] != r['dia'] or abs(t['liq'] - r['liq']) > 0.011:
        raise ValueError('o dado da tela não é o do boletim')
    c = []
    if w2 is not None:
        c = curva5(w2, r['dia'])
        # a curva de 5 min só entra se é a do MESMO dia do boletim: cobre o dia e a energia dela bate com a do dia (2%)
        if len(c) < 150 or abs(sum(v for _, v in c) / 12 - r['liq']) > max(5.0, 0.02 * r['liq']):
            c = []
    if not c:
        c = [[CV.minuto(h), v] for h, v in zip(t['slots'], t['cx_mw']) if v is not None and T0 <= CV.minuto(h) <= T1]
    dg = t['ons'].get('degraus') or []
    if not dg:   # o ONS já publicou: o limite de 30 min dele
        dg = [[CV.minuto(h), CV.minuto(h) + 30, v] for h, v in zip(t['slots'], t['lim']) if v is not None]
    a, b = datas(r['dia'])
    m = int(r['dia'][5:7]) - 1
    cx, pp = r.get('complexo') or {}, r.get('ppa') or {}
    iq = r.get('iqony') if F.estado_ons(r) in ('ordens', 'nenhuma') else None
    return {'dia': r['dia'], 'data': [a, b], 'liq': r['liq'], 'meta': r.get('meta_dia') or None, 'sub': None, 'curva': c, 'degraus': corta(dg),
            'tmes': [f'{F.MES_EN[m]} target', f'Meta de {F.MESES[m]}'],
            'mes': [{'k': k, 'pct': x['pct'], 'proj': x.get('proj_pct')} for k, x in (('cx', cx), ('ppa', pp)) if x.get('pct') is not None],
            'linhas': linhas_diario(r, t, D), 'avisos': [[f[1], f[2]] for f in CT.faltas(D, iq)]}


MOT_PT = {'ENE_FREQ': 'energia, controle de frequência', 'FLUXO': 'fluxo ou intercâmbio', 'ELE_SGI': 'contingência ou indisponibilidade', 'REATIVO': 'controle de reativo',
          'PATAMAR': 'patamar de carga', 'OUTRO': 'outro motivo'}


def dado_curva(c):
    """c: curva1730.calcula"""
    g = [[CV.minuto(h), round(v, 2)] for h, v in zip(CV.SLOTS, c['serie']) if v is not None and T0 <= CV.minuto(h) <= T1]
    dg = []
    for h, v in zip(CV.SLOTS, c['limite']):
        if v is None:
            continue
        m = CV.minuto(h)
        if dg and dg[-1][1] == m and dg[-1][2] == v:
            dg[-1][1] = m + 5
        else:
            dg.append([m, m + 5, v])
    a, b = datas(c['dia'])
    n, h, lm = c['n_ordens'], c['horas_sob_limite'], c['limite_min_mw']
    L = []
    if n:
        p, u = c['primeira'], c['ultima']
        L.append(['ONS orders', f'{n}, ' + (f'at {p}' if p == u else f'from {p} to {u}'), 'Ordens do ONS', f'{n}, ' + (f'às {p}' if p == u else f'das {p} às {u}')])
    else:
        L.append(['ONS orders', 'none new today' if c['herdada'] else f'none up to {c["medicao_ate"]}', 'Ordens do ONS', 'nenhuma nova hoje' if c['herdada'] else f'nenhuma até {c["medicao_ate"]}'])
    if h:
        L.append(['Under ONS limit', f'{en(h, 1)} h' + (f', lowest {en(lm, 0)} MW' if lm is not None else ''), 'Sob limite do ONS', f'{pt(h, 1)} h' + (f', mínimo {pt(lm, 0)} MW' if lm is not None else '')])
    if h and c['motivos']:
        L.append(['Reason', ', '.join(dict.fromkeys(CT.MOTIVO.get(m, 'other reason') for m in c['motivos'])),
                  'Motivo', ', '.join(dict.fromkeys(MOT_PT.get(m, 'outro motivo') for m in c['motivos']))])
    return {'dia': c['dia'], 'data': [a, b], 'liq': c['energia_mwh'], 'meta': None,
            'sub': [f'to {c["medicao_ate"]}, peak {en(c["pico_mw"], 1)} MW', f'até {c["medicao_ate"]}, pico de {pt(c["pico_mw"], 1)} MW'],
            'curva': g, 'degraus': corta(dg), 'tmes': None, 'mes': [], 'linhas': L, 'avisos': [[f[1], f[2]] for f in CT.faltas(None, c)]}


def confere(D):
    """nada de número que falta, curva vazia ou inglês com português"""
    def anda(o, onde):
        if isinstance(o, float) and not math.isfinite(o):
            raise ValueError('informe com número inválido em ' + onde)
        for k, v in (o.items() if isinstance(o, dict) else enumerate(o) if isinstance(o, list) else ()):
            anda(v, f'{onde}/{k}')
    anda(D, 'dado')
    if len(D['curva']) < 10 or any(b[0] <= a[0] for a, b in zip(D['curva'], D['curva'][1:])):
        raise ValueError('informe sem a curva do dia')
    if D['liq'] is None:
        raise ValueError('informe sem a geração')
    for s in [D['data'][0], (D['sub'] or [''])[0], (D['tmes'] or [''])[0]] + [x for l in D['linhas'] for x in l[:2]] + [a[0] for a in D['avisos']]:
        if '—' in s or 'None' in s or '<' in s:
            raise ValueError('informe com texto fora da forma: ' + s)
        F.confere_texto(s)
        F.sem_portugues(s)
    return D


def html(D):
    confere(D)
    b64 = lambda *p: base64.b64encode(open(os.path.join(AQUI, *p), 'rb').read()).decode('ascii')
    h = open(os.path.join(AQUI, 'informe.src.html'), encoding='utf-8').read()
    for a, b in (('__TITULO__', 'Mauriti · ' + F.data_en(D['dia'])), ('__FONTE__', b64('fontes', 'Archivo-latin.woff2')), ('__LOGO__', b64('logo_intrepid_tela.png')),
                 ('__DADOS__', json.dumps(D, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/'))):
        if h.count(a) != 1:
            raise ValueError('informe.src.html sem ' + a)
        h = h.replace(a, b)
    return h


def grava(D, caminho):
    h = html(D)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    open(caminho, 'w', encoding='utf-8', newline='\n').write(h)
    return caminho
