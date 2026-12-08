# -*- coding: utf-8 -*-
"""Os informes do grupo em CARTÃO (lote wecom-informes-minimal; humano, 06/12/2026: "todos os informes no wecom sejam minimalist e quando
possivel dinamico animado"; o cartão de teste no grupo: "Certo, com Traduzir").

Cada item novo da fila ganha `cartao` {titulo, sub, numero, desc, linhas [[rótulo, valor]], link}, que o boletim_envio.js manda no lugar do texto;
`texto` passa a ser o mesmo conteúdo em texto simples (vai só se o WeCom recusar o cartão). Os números saem do MESMO resumo da imagem e do PDF.
  · diário + registro diário do Desempenho = UMA mensagem: o cartão, o informe animado (informe.py) e o PDF;
  · mensal + registro mensal do Desempenho = UMA mensagem: o cartão, o PDF do boletim e a planilha;
  · 17:30: o cartão, a imagem da curva e a mesma curva animada; fato: o cartão e o vídeo; RD: o cartão e os dois PDF.
O que saiu do grupo segue guardado em boletim/ e na página do SIGO.
Falha de cartão NÃO barra o item: ele vai como ia antes (texto, imagens e arquivos) e a rodada sai vermelha no fim.
BOLETIM_CARTAO=0 volta tudo ao formato anterior sem mexer em código.
Regras: só inglês; nunca "ONS apurou 0"; dia que o ONS não publicou nunca é "sem limitação"."""
import datetime as dt
import json
import os
import re

import fila as F

LINK = 'https://sigo.rbenergy.com.br/#bol'
LINK_ACERVO = 'https://sigo.rbenergy.com.br/acervo/'
TETO = {'titulo': 26, 'sub': 34, 'numero': 14, 'desc': 30, 'rotulo': 10, 'valor': 32}   # os do boletim_envio.js: o que se viu inteiro no grupo
MOTIVO = {'ENE_FREQ': 'energy, frequency control', 'FLUXO': 'flow or interchange', 'ELE_SGI': 'contingency or unavailability',
          'REATIVO': 'reactive power control', 'PATAMAR': 'load level', 'OUTRO': 'other reason'}
en = F.nf_en


def ligado():
    return os.environ.get('BOLETIM_CARTAO', '1') != '0'


def data(d):
    return f'{F.SEMANA_EN[dt.date.fromisoformat(d).weekday()][:3]}, {F.data_en(d)}'


def curta(d):
    return f'{int(d[8:])} {F.MES_EN3[int(d[5:7]) - 1]}'


def valida(c):
    """a forma que o boletim_envio.js aceita; fora dela o item não ganha cartão"""
    def ve(v, k, vazio=False):
        if vazio and v == '':
            return
        if not isinstance(v, str) or not v.strip() or len(v) > TETO[k] or re.search(r'[\r\n<>]', v) or re.search(r'\b(?:None|nan|inf)\b', v) or '—' in v:
            raise ValueError(f'cartão com {k} fora da forma: {v!r}')
        F.confere_texto(v)
        F.sem_portugues(v)
    ve(c['titulo'], 'titulo')
    for k in ('sub', 'numero', 'desc'):
        ve(c[k], k, True)
    if len(c['linhas']) > 6:
        raise ValueError('cartão com mais de 6 linhas')
    for r, v in c['linhas']:
        ve(r, 'rotulo')
        ve(v, 'valor')
    return c


def monta(titulo, sub, numero='', desc='', linhas=(), link=LINK):
    return valida({'titulo': titulo, 'sub': sub, 'numero': numero, 'desc': desc, 'linhas': [list(x) for x in linhas if x], 'link': link})


def simples(c):
    """o mesmo conteúdo em texto puro"""
    L = ['SIGO · ' + c['titulo'] + (' · ' + c['sub'] if c['sub'] else '')]
    if c['numero']:
        L.append(c['numero'] + ((' ' if c['desc'].startswith('of ') else ', ') + c['desc'] if c['desc'] else ''))
    return '\n'.join(L + [f'{r}: {v}' for r, v in c['linhas']])


# ───────────────────────── as linhas ─────────────────────────
def sob_limite(h, lmin):
    return f'{en(h, 1)} h' + (f', lowest {en(lmin, 0)} MW' if lmin is not None else ' under order')


def linha_ons(r):
    """o ONS no dia do boletim: o apurado quando ele publicou; senão as ordens recebidas, nunca "sem limitação" """
    e, iq = F.estado_ons(r), r.get('iqony') or {}
    if e == 'ordens':
        return ['ONS limit', sob_limite(iq.get('h'), iq.get('lmin'))]
    if e == 'nenhuma':
        return ['ONS limit', 'no order received']
    if e == 'sem_registro':
        return ['ONS limit', 'record of orders unavailable']
    ons, ld = r.get('ons_mwh') or 0, r.get('limitado') or {}
    if ons > 0:
        return ['Curtailed', f'{en(ons)} MWh in {en(ld.get("h") or 0, 1)} h']
    if (ld.get('h') or 0) > 0:
        return ['ONS limit', (f'≈ {en(ld["est"])} MWh in {en(ld["h"], 1)} h' if ld.get('est') is not None else f'{en(ld["h"], 1)} h')]
    return ['ONS limit', 'no limitation']


def valor_conf(c):
    """o dia que o ONS publicou depois (D-1 do boletim), do registro do Desempenho"""
    if c['excluido']:
        return 'day not counted'
    if not c['publicado']:
        return 'not published yet'
    if not c['horas']:
        return 'no limitation'
    return f'{en(c["fru"])} MWh in {en(c["horas"], 1)} h' if c['fru'] >= 0.005 else f'{en(c["horas"], 1)} h with limitation'


def linha_conf(D):
    c = (D or {}).get('conf')
    return ['ONS ' + curta(c['dia']), valor_conf(c)] if c else None


def faltas(D, iq=None):
    """o que faltou nos dados do dia: [(inglês curto, inglês inteiro, português)]"""
    out = []
    if D:
        if not D.get('estacoes'):
            out.append(('weather stations, no data', 'Weather stations: no data received', 'Estações: nenhum dado recebido'))
        for u, n in sorted((D.get('estacoes') or {}).items()):
            if n < 144:
                out.append((f'{u} station, {n} of 144' if n else f'{u} station, no record',
                            f'{u} weather station: {n} of 144 records' if n else f'{u} weather station: no record',
                            f'Estação de {u}: {n} de 144 registros' if n else f'Estação de {u}: sem registro'))
        oc = D.get('ons_completo')
        if oc and oc['meias'] != 48:
            out.append((f'ONS {curta(oc["dia"])}, {oc["meias"]} of 48', f'ONS on {curta(oc["dia"])}: {oc["meias"]} of 48 half hours',
                        f'ONS em {F.ddmm(oc["dia"])}: {oc["meias"]} de 48 meias horas'))
        w = D.get('medidores') or {}
        if w.get('falha'):
            de = f' of {w["total"]}' if w.get('total') else ''
            pt = f' de {w["total"]}' if w.get('total') else ''
            out.append((f'{w["falha"]}{de} boundary meters', f'{w["falha"]}{de} boundary meters without reading', f'{w["falha"]}{pt} medidores de fronteira sem leitura'))
    if isinstance(iq, dict) and iq.get('coletor') == 'parado':
        out.append(('ONS orders, collector stopped', 'The order collector is stopped; ONS orders may be missing',
                    'O coletor das ordens está parado; podem faltar ordens do ONS'))
    return out


def linha_falta(fs, com_lista):
    if not fs:
        return None
    return ['Missing', fs[0][0] if len(fs) == 1 else f'{len(fs)} items' + (', listed in the file' if com_lista else '')]


def par(a, b, c):
    """'Complex 17.6%, PPA 24.4%' com o que houver"""
    v = [f'{n} {en(x, c)}%' for n, x in (('Complex', a), ('PPA', b)) if x is not None]
    return ', '.join(v)


# ───────────────────────── os cartões ─────────────────────────
def diario(r, D=None, com_lista=False):
    cx, pp, d = r.get('complexo') or {}, r.get('ppa') or {}, r['dia']
    mes, proj = par(cx.get('pct'), pp.get('pct'), 1), par(cx.get('proj_pct'), pp.get('proj_pct'), 0)
    disp = f'availability {en(r["disp"], 2)}%' if r.get('disp') is not None else 'availability at 10h'
    return monta('Daily bulletin', data(d), f'{en(r["liq"])} MWh', f'{en(r["liq"] / r["meta_dia"] * 100, 1)}% of the day target' if r.get('meta_dia') else '',
                 [['Month', mes] if mes else None, ['Projection', proj] if proj else None, linha_ons(r), linha_conf(D),
                  ['PR', (f'{en(r["pr"], 1)}%' if r.get('pr') is not None else 'pending') + ', ' + disp],
                  linha_falta(faltas(D, r.get('iqony') if F.estado_ons(r) in ('ordens', 'nenhuma') else None), com_lista)])


def registro_diario(D):
    """o registro do Desempenho que saiu sem o boletim (o do dia já tinha ido, ou não saiu)"""
    x = D['hoje']
    if x['publicado']:
        lin = ['ONS', valor_conf(x)]
    else:
        lin = ['ONS limit', {'sem_registro': 'record of orders unavailable', 'nenhuma': 'no order received'}.get(x['iq_estado'])
               or sob_limite(x['iq']['h'], x['iq'].get('lmin'))]
    ma = D.get('mes_ate')
    fs = faltas(D, x.get('iq'))
    return monta('Daily record', data(D['dia']), '', '',
                 [lin, linha_conf(D), ['To ' + curta(ma['ate']), f'{en(ma["fru"])} MWh in {en(ma["horas"], 1)} h'] if ma and ma['fru'] >= 0.005 else None]
                 + ([['Missing', f[0]] for f in fs] if len(fs) <= 3 else [['Missing', f'{len(fs)} items']]))


def mensal(r):
    cx, pp, d = r.get('complexo') or {}, r.get('ppa') or {}, r['dia']
    return monta('Monthly bulletin', f'{F.MES_EN[int(d[5:7]) - 1]} {d[:4]}', f'{en(cx["tot"] / 1000)} GWh',
                 f'{en(cx["pct"], 1)}% of the month target' if cx.get('pct') is not None else '',
                 [['PPA', f'{en(pp["tot"] / 1000)} GWh' + (f', {en(pp["pct"], 1)}% of target' if pp.get('pct') is not None else '')] if pp.get('tot') is not None else None])


def registro_mensal(M):
    k, m = M['k'], M['mes']
    return monta('Monthly record', f'{F.MES_EN[int(m[5:7]) - 1]} {m[:4]}', f'{en(k["liq_gwh"])} GWh' if k.get('liq_gwh') is not None else '',
                 f'{en(k["real_p50"], 1)}% of the P50' if k.get('real_p50') is not None and k.get('liq_gwh') is not None else '',
                 [['Curtailed', f'{en(k["fru_mwh"])} MWh in {en(k["horas"], 1)} h'] if k.get('fru_mwh') else None,
                  ['Missing', f'{M["n_exc"]} records, see the file'] if M.get('n_exc') else None])


def motivos(r):
    ms = r.get('motivos') or []
    t = ', '.join(dict.fromkeys(MOTIVO.get(m, 'other reason') for m in ms))
    return t if len(t) <= TETO['valor'] else 'several, listed in the image'


def curva(r):
    h = r.get('horas_sob_limite')
    if r.get('n_ordens'):
        n, a, b = r['n_ordens'], r['primeira'], r['ultima']
        L = [['ONS orders', f'{n}, ' + (f'at {a}' if a == b else f'from {a} to {b}')], ['ONS limit', sob_limite(h, r.get('limite_min_mw'))]]
    elif r.get('herdada'):
        L = [['ONS orders', 'none new today'], ['ONS limit', f'{en(h, 1)} h, from the day before']]
    else:
        L = [['ONS orders', f'none up to {r["medicao_ate"]}']]
    if (r.get('n_ordens') or r.get('herdada')) and r.get('motivos'):
        L.append(['Reason', motivos(r)])
    if r.get('coletor') == 'parado':
        L.append(['Missing', 'ONS orders, collector stopped'])
    return monta('Generation and limit', f'{data(r["dia"])}, to {r["medicao_ate"]}', f'{en(r["energia_mwh"])} MWh', f'peak {en(r["pico_mw"], 1)} MW', L)


def fato(f):
    d = f['dia']
    if f['tipo'] == 'meta':
        return monta(('Complex' if f['ufv'] == 'Complexo' else f['ufv']) + ' target reached', F.data_en(d), f'{en(f["valor"] / f["meta"] * 100, 1)}%',
                     f'of the {F.MES_EN[int(d[5:7]) - 1]} target', [['Generated', f'{en(f["valor"])} MWh'], ['Target', f'{en(f["meta"])} MWh']])
    if f['tipo'] == 'recorde':
        return monta('Daily generation record', F.data_en(d), f'{en(f["valor"])} MWh', 'the highest so far', [['Previous', f'{en(f["anterior"])} MWh']])
    if f['tipo'] == 'marco':
        n = re.fullmatch(r'marco-(\d+)GWh', f['id']).group(1)
        return monta('Generation milestone', F.data_en(d), f'{en(int(n), 0)} GWh', 'since January 2025', [['Total', f'{en(f["valor"])} GWh']])
    raise ValueError('fato de tipo desconhecido: %s' % f['tipo'])


def rd(i):
    rev = re.search(r'\bRev(\w+)\.', i['texto']).group(1)
    return monta(F.RD_EN[i['rd_tipo']] + ' report issued', f'{i["codigo"]}, Rev. {rev}', link=LINK_ACERVO)


# ───────────────────────── a fila ─────────────────────────
def aplica(novos, dados, informe=None):
    """os itens novos da rodada em cartão. `dados`: id do item -> o resumo dele (o do boletim, o da folha, o do registro, o fato). `informe(id, resumo,
    D)` gera o HTML animado e devolve o caminho de blob (estoura se não der). Devolve (itens, falhas {id: motivo}, trocados {id: arquivos novos});
    a falha do cartão deixa o item (e o que se juntaria a ele) como estava. Nenhum item de `novos` é mudado no lugar."""
    ids = {n['id']: n for n in novos}
    # o registro do Desempenho que se junta ao boletim do MESMO período
    parceiro = {}
    for n in novos:
        if n['tipo'] == 'diario':
            parceiro[n['id']] = 'desempenho-diario-' + n['dia']
        elif n['tipo'] == 'mensal':
            parceiro[n['id']] = 'desempenho-mensal-' + n['dia'][:7]
    out, falhas, trocados, juntados = [], {}, {}, set()
    for n in novos:
        if n['id'] in juntados:
            continue
        p = parceiro.get(n['id'])
        p = p if p in ids else None
        try:
            r, m = dados.get(n['id']), dict(n)
            if n['tipo'] != 'rd' and r is None:
                raise ValueError('sem o resumo do item')
            D = dados.get(p) if p else None
            if p and D is None:
                raise ValueError('sem o resumo de ' + p)
            if n['tipo'] in ('diario', 'curva'):
                inf = None
                if informe:
                    try:
                        inf = informe(n['id'], r, D)
                    except (Exception, SystemExit) as e:   # noqa: BLE001  (o animado é extra: sem ele vai o arquivo de antes)
                        falhas['informe-' + n['id']] = (str(e) or type(e).__name__)[:300]
                if n['tipo'] == 'diario':
                    m['cartao'] = diario(r, D, bool(inf))
                    m['imagens'] = []
                    if inf:
                        m['arquivos'] = [inf] + [a for a in n['arquivos'] if a.endswith('.pdf')]
                else:
                    m['cartao'] = curva(r)
                    if inf:
                        m['arquivos'] = [inf]
            elif n['tipo'] == 'mensal':
                m['cartao'] = mensal(r)
                m['imagens'] = []
                m['arquivos'] = list(n['arquivos']) + ([a for a in ids[p]['arquivos'] if a.endswith('.xlsx')] if p else [])
            elif n['tipo'] == 'desempenho-diario':
                m['cartao'] = registro_diario(r)
            elif n['tipo'] == 'desempenho-mensal':
                m['cartao'] = registro_mensal(r)
            elif n['tipo'] == 'fato':
                m['cartao'] = fato(r)
                if any(a.endswith('.mp4') for a in n['arquivos']):
                    m['imagens'] = []
            elif n['tipo'] == 'rd':
                m['cartao'] = rd(n)
            else:
                raise ValueError('item de tipo desconhecido: %s' % n['tipo'])
            m['texto'] = simples(m['cartao'])
            F.valida_item(m)
            if p:
                m['junto'] = p   # o registro do Desempenho foi nesta mensagem
        except (Exception, SystemExit) as e:   # noqa: BLE001
            falhas[n['id']] = (str(e) or type(e).__name__)[:300]
            out.append(n)
            continue
        if p:
            juntados.add(p)
        trocados[n['id']] = m['imagens'] + m['arquivos']
        out.append(m)
    # o parceiro que veio ANTES do boletim na lista já estaria em `out`: sai daqui
    return [x for x in out if x['id'] not in juntados], falhas, trocados


def resumo_desempenho(sai, modo, ref):
    """o resumo.json que o gerador do Desempenho acabou de gravar"""
    return json.load(open(os.path.join(sai, 'desempenho', modo.split('-', 1)[1], ref, 'resumo.json'), encoding='utf-8'))
