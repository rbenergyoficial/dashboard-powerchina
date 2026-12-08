# -*- coding: utf-8 -*-
"""Boletim de Desempenho · UMA rodada do pipeline (boletim.yml, na janela da manhã).
Entrada: a pasta BOLETIM_DIR com os blobs baixados (executivo.json, pr_ufv.json, sg_disp_dia.json, irr_ufv.json, benchmark_ne.json,
way2_30min.json, irr_plano_30min.json, ons_restricao_<mês e anterior>.json, acervo__catalogo.json) e o estado anterior
(boletim__estado.json, boletim__fila.json, boletim__indice.json).
Saída: BOLETIM_DIR/saida/boletim/... com os nomes de blob (o passo seguinte sobe para o contêiner `dados`):
  diario/<dia>/diario_{claro,escuro}.html, diario_claro.pdf, diario_claro_p<n>.png|jpg, resumo.json
  mensal/<AAAA-MM>/mensal_{claro,escuro}.html, mensal_claro.pdf, partes, resumo.json
  fatos/<id>.mp4 e .png · fila.json · estado.json · indice.json (o que a página do SIGO lista)
    python rodada.py --precisa                    só com as entradas leves: há o que gerar? (pesado=true|false, agora=...)
    python rodada.py [--agora AAAA-MM-DDTHH:MM] [--sem-render]
    python rodada.py --semeia [--feitos a,b]      a primeira rodada no ar (marca o que já foi; fixa o `desde`; fila vazia)
A rodada normal recusa sem a semeadura. --sem-render não chama o Chrome nem o ffmpeg: as partes e o PDF ficam de fora."""
import datetime as dt
import glob
import json
import os
import shutil
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import fila as F  # noqa: E402
import curvas as C  # noqa: E402
import desempenho_rodada as DR  # noqa: E402  (SIGO · Desempenho na mesma fila, lote desempenho-envio)
import cartao as CT  # noqa: E402  (os informes do grupo em cartão, lote wecom-informes-minimal)

DIR = os.environ.get('BOLETIM_DIR') or os.getcwd()
SAI = os.path.join(DIR, 'saida', 'boletim')
# boletim-pdf-executivo: o diário leva, junto da imagem e do PDF, o arquivo HTML da tela executiva (tela.py). BOLETIM_TELA=0 tira o
# anexo sem mexer em código.
TELA = os.environ.get('BOLETIM_TELA', '1') != '0'
TELA_ERROS = {}   # id do item -> por que a tela executiva não foi anexada (o boletim vai sem ela e a rodada sai vermelha)


def le_curvas():
    """o curvas.json da rodada anterior; ilegível vale como ausente (é derivado, a rodada refaz do zero)"""
    try:
        return le('boletim/curvas.json')
    except Exception as e:   # noqa: BLE001
        print('::warning::curvas da página ilegíveis, refeitas do zero: ' + str(e)[:200])
        return None


def le(nome, padrao=None):
    p = os.path.join(DIR, nome.replace('/', '__'))
    return json.load(open(p, encoding='utf-8-sig')) if os.path.exists(p) else padrao   # utf-8-sig: com ou sem BOM


def grava(rel, obj):
    p = os.path.join(SAI, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(obj, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return p


def traduz_pasta(pasta, arg):
    """grava <arquivo>_en.html de cada HTML do boletim pelo traduz_en.py aprovado e devolve o que sobrou em português (vazio = ok)"""
    import html as H, re
    import traduz_en as TE
    sobra = set()
    for f in sorted(glob.glob(os.path.join(pasta, f'{arg}_*.html'))):
        if f.endswith('_en.html'):
            continue
        # a disponibilidade do dia pendente ("apuração às 10h") vai ao inglês antes do tradutor, inteira
        en = TE.traduz(open(f, encoding='utf-8').read().replace(F.DISP_PENDENTE['pt'], F.DISP_PENDENTE['en']))
        vis = ' '.join(H.unescape(x) for x in re.findall(r'>([^<>]+)<', re.sub(r'<style>.*?</style>', '', en, flags=re.S)))
        sobra |= set(m.group(0) for m in TE.RESTO.finditer(vis.replace('Participações', '').replace('Intrepid', '')))
        open(f[:-5] + '_en.html', 'w', encoding='utf-8').write(en)
    return sorted(sobra)


# RW-302 (boletim-1730): enviados/<dia>/PT|EN/ guarda o que FOI AO GRUPO. O gera só REGISTRA a cópia (origem, destino) pelo id do item; a
# cópia acontece depois que o item entra em novos (copia_enviados). Item que falha depois do render, ou barrado, não deixa nada em enviados/.
ENVIADOS = {}
CARTOES = {}   # wecom-informes-minimal: id do item -> o resumo de que sai o cartão dele (cartao.py)


def informe_animado(iid, r, D):
    """o HTML animado do diário ou da folha das 17:30 (informe.py), gravado na pasta da edição; devolve o caminho de blob"""
    import informe as IF
    dia = r['dia']
    if iid.startswith('diario-'):
        t = json.load(open(os.path.join(SAI, 'diario', dia, 'tela.json'), encoding='utf-8'))
        try:
            w2 = le('way2_recent.json')
        except Exception as e:   # noqa: BLE001  (sem a medição de 5 min, a curva de 30 min do boletim)
            print('::warning::medição de 5 min ilegível, o informe sai com a de 30 min: ' + str(e)[:200])
            w2 = None
        p = IF.grava(IF.dado_diario(r, t, w2, D), os.path.join(SAI, 'diario', dia, f'Mauriti_{dia}.html'))
    else:
        import curva1730 as CV
        c = CV.calcula(le('way2_recent.json'), le('gestao__restricao_iqony.json'), dia, r['ate'])
        if (c['energia_mwh'], c['n_ordens']) != (r['energia_mwh'], r['n_ordens']):
            raise RuntimeError('a curva animada não é a da folha')
        p = IF.grava(IF.dado_curva(c), os.path.join(SAI, 'curva', dia, f'Mauriti_{dia}_17h30.html'))
    return os.path.relpath(p, os.path.dirname(SAI)).replace('\\', '/')


def em_cartao(novos, agora, erros):
    """wecom-informes-minimal: os itens novos em cartão, com o registro do Desempenho dentro do boletim do mesmo período. Devolve (itens, erro). A
    falha (ou o ensaio do cartão reprovado no workflow) deixa o item como era; enviados/ acompanha o que de fato vai ao grupo."""
    if not CT.ligado() or not novos:
        return novos, None
    if os.environ.get('ENSAIO_CARTAO_OK') not in (None, '', 'success', 'skipped'):
        falhas, trocados = {'cartao': 'o ensaio do cartão reprovou (passo: %s)' % os.environ.get('ENSAIO_CARTAO_OK')}, {}
    else:
        try:
            novos, falhas, trocados = CT.aplica(novos, CARTOES, informe_animado)
        except (Exception, SystemExit) as e:   # noqa: BLE001  (nunca derruba a rodada: os itens vão como eram)
            falhas, trocados = {'cartao': (str(e) or type(e).__name__)[:300]}, {}
    for iid, arqs in trocados.items():
        if iid not in ENVIADOS:
            continue
        ext = {os.path.splitext(a)[1] for a in arqs if not os.path.basename(a).startswith('Mauriti_2')}   # o par PT do que foi também fica
        par = [(o, d) for o, d in ENVIADOS[iid] if os.path.splitext(o)[1] in ext]
        for a in arqs:
            if os.path.basename(a).startswith('Mauriti_2'):   # o informe animado (um arquivo, as duas línguas)
                par.append((os.path.join(os.path.dirname(SAI), a), os.path.join(SAI, 'enviados', agora.date().isoformat(), 'EN', os.path.basename(a))))
        ENVIADOS[iid] = par
    erro = None
    for iid, m in falhas.items():
        erro = m
        erros.append({'id': ('cartao-' + iid).replace('cartao-cartao', 'cartao'), 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'cartão do grupo: ' + m})
        print('::error::%s foi ao grupo no formato anterior (cartão): %s' % (iid, m))
    return novos, erro


def a_enviar(iid, origem, destino):
    ENVIADOS.setdefault(iid, []).append((origem, destino))


def copia_enviados(iid):
    for origem, destino in ENVIADOS.pop(iid, []):
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        shutil.copyfile(origem, destino)


def gera(modo, dia, render):
    """roda o boletim nos dois temas; claro vai ao WeCom (partes e PDF), os dois vão à página"""
    pasta = os.path.join(SAI, 'diario' if modo == 'diario' else 'mensal', dia if modo == 'diario' else dia[:7])
    os.makedirs(pasta, exist_ok=True)
    arg = 'diario' if modo == 'diario' else 'mensal'
    base = 'diario' if modo == 'diario' else f'mensal_{dia[:7]}'
    tela_json = os.path.join(pasta, 'tela.json') if modo == 'diario' and TELA else None   # boletim-pdf-executivo: o dado da tela executiva
    for tema in ('claro', 'escuro'):
        env = dict(os.environ, TEMA=tema, BOLETIM_DIR=DIR, PYTHONIOENCODING='utf-8')
        env.pop('BOLETIM_TELA_JSON', None)
        if tela_json and tema == 'claro':   # o dado sai do MESMO processo que desenha o diário e grava o resumo do texto (tela_extrai.py)
            env['BOLETIM_TELA_JSON'] = tela_json
        r = subprocess.run([sys.executable, os.path.join(AQUI, 'boletim_ci.py'), arg, dia], env=env, capture_output=True, text=True, encoding='utf-8')
        if r.returncode:
            raise SystemExit(f'RECUSADO: o boletim {modo} {dia} ({tema}) falhou: ' + r.stderr[-600:])
        suf = '' if tema == 'escuro' else '_claro'
        for f in glob.glob(os.path.join(DIR, f'{base}{suf}*.html')) + glob.glob(os.path.join(DIR, f'{base}{suf}_resumo.json')):
            nome = os.path.basename(f).replace(f'{base}{suf}', f'{arg}_{tema}')
            shutil.move(f, os.path.join(pasta, nome))
    resumo = json.load(open(os.path.join(pasta, f'{arg}_claro_resumo.json'), encoding='utf-8'))
    # a versão em inglês (ao grupo vai SÓ o inglês; PT e EN guardados), pelo traduz_en.py; a guarda (texto visível que sobrou em
    # português) barra o envio: o item não entra na fila e o erro fica no estado
    import re
    sobra = traduz_pasta(pasta, arg)
    rel = lambda p: os.path.relpath(p, os.path.dirname(SAI)).replace('\\', '/')
    guardado = {}
    if render:
        import render_ci
        for idi, base_r in (('pt', f'{arg}_claro'), ('en', f'{arg}_claro_en')):
            if idi == 'en':   # as partes EN têm o nome <arg>_claro_p<n>_en.html: o renderizador procura <base>_p<n>.html
                for f in glob.glob(os.path.join(pasta, f'{arg}_claro_p*_en.html')):
                    n = re.search(r'_p(\d+)_en\.html$', f).group(1)
                    shutil.copyfile(f, os.path.join(pasta, f'{arg}_claro_en_p{n}.html'))
            r = render_ci.rende(pasta, base_r)
            guardado[idi] = {'imagens': [rel(p) for p in r['partes']], 'pdf': rel(r['pdf'])}
            # o arquivo do enviado: enviados/<data>/PT|EN/<nome>, com o sufixo _en no fim (diario_2026-11-07_claro_p1_en.png, mensal_2026-10_claro_en.pdf)
            hoje = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).date().isoformat()
            dst = os.path.join(SAI, 'enviados', hoje, idi.upper())
            base_env = f'diario_{dia}_claro' if modo == 'diario' else f'mensal_{dia[:7]}_claro'   # o dia no nome: dois diários na mesma rodada não se sobrescrevem
            for p in r['partes'] + [r['pdf']]:
                n = os.path.basename(p).replace(f'{arg}_claro_en', f'{arg}_claro').replace(f'{arg}_claro', base_env)
                if idi == 'en':
                    raiz, ext = os.path.splitext(n); n = raiz + '_en' + ext
                a_enviar(f'{modo}-{dia}', p, os.path.join(dst, n))   # RW-302: copiado só se o item entrar em novos
    if tela_json:
        # boletim-pdf-executivo (humano, 22/11/2026: "HTML interativo junto do branco"): o grupo segue recebendo a imagem e o PDF brancos; a
        # tela executiva vai como ARQUIVO HTML anexo, em inglês (o português fica guardado ao lado). Ela é um extra: a tela que a guarda recusa
        # NÃO barra o boletim; o item vai sem o anexo, o motivo fica em TELA_ERROS e a rodada sai vermelha no fim
        try:
            import tela as TL
            if os.environ.get('ENSAIO_TELA_OK') not in (None, '', 'success', 'skipped'):   # o ensaio da tela reprovou no workflow
                raise RuntimeError('o ensaio da tela executiva reprovou (passo: %s)' % os.environ.get('ENSAIO_TELA_OK'))
            if not os.path.exists(tela_json):
                raise RuntimeError('o cálculo do diário não gravou o dado da tela executiva')
            tl = TL.gera(pasta, tela_json)
            guardado['tela'] = {idi: {'html': rel(arqs['html'])} for idi, arqs in tl.items()}
            hoje = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).date().isoformat()
            for idi, arqs in tl.items():
                a_enviar(f'{modo}-{dia}', arqs['html'], os.path.join(SAI, 'enviados', hoje, idi.upper(), os.path.basename(arqs['html'])))
        except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO da guarda da tela também)
            guardado.pop('tela', None)
            TELA_ERROS[f'{modo}-{dia}'] = (str(e) or type(e).__name__)[:300]
    return resumo, guardado, sorted(sobra), rel(pasta)


def gera_curva(dia, w2r, iq, agora, render):
    """a folha das 17:30 (curva1730.py): claro e escuro, PT e EN; ao grupo vai a imagem e o PDF em inglês (PT e EN guardados)"""
    import base64
    import curva1730 as CV
    pasta = os.path.join(SAI, 'curva', dia)
    logo = os.environ.get('BOLETIM_LOGO') or os.path.join(AQUI, 'logo_intrepid_800.png')
    ger = {'pt': agora.strftime('%d/%m/%Y %H:%M'), 'en': f'{agora.day} {CV.MES_EN[agora.month - 1]} {agora.year} {agora:%H:%M}'}
    resumo, sobra = CV.gera(pasta, w2r, iq, dia, agora.strftime('%H:%M'), base64.b64encode(open(logo, 'rb').read()).decode(), ger)
    rel = lambda p: os.path.relpath(p, os.path.dirname(SAI)).replace('\\', '/')
    guardado = {}
    if render and not sobra:
        import render_ci
        for idi, base_r in (('pt', 'curva_claro'), ('en', 'curva_claro_en')):
            r = render_ci.rende(pasta, base_r)
            guardado[idi] = {'imagens': [rel(p) for p in r['partes']], 'pdf': rel(r['pdf'])}
            dst = os.path.join(SAI, 'enviados', agora.date().isoformat(), idi.upper())
            for p in r['partes'] + [r['pdf']]:
                a_enviar('curva-' + dia, p, os.path.join(dst, os.path.basename(p).replace('curva_claro', 'curva1730_claro')))   # RW-302
    return resumo, guardado, sobra, rel(pasta)


def agora_brt():
    """a hora da rodada: BOLETIM_AGORA (a que o passo que decide fixou) ou --agora, senão o relógio (Brasília, UTC-3)"""
    txt = os.environ.get('BOLETIM_AGORA') or (sys.argv[sys.argv.index('--agora') + 1] if '--agora' in sys.argv else '')
    if txt:
        return dt.datetime.fromisoformat(txt).replace(tzinfo=None)
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=3)).replace(tzinfo=None).replace(second=0, microsecond=0)


def saida_gh(**kv):
    """o resultado do passo para os passos seguintes do workflow (GITHUB_OUTPUT) e para o log"""
    for k, v in kv.items():
        print(f'{k}={v}')
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as f:
            for k, v in kv.items():
                f.write(f'{k}={v}\n')


def mes_aberto(executivo, ons, ultimo):
    """boletim-mensal-dia-parcial (02/12/2026): o que falta para o mês de `ultimo` (o último dia) estar fechado: ([dias do Complexo ou do PPA
    ausentes ou parciais na medição do executivo], [dias que o ONS não publicou]). A mesma regra da guarda do boletim_aprovado.py."""
    mes, n = ultimo[:7], int(ultimo[8:])
    dias = [f'{mes}-{i:02d}' for i in range(1, n + 1)]
    ok = {(r.get('ufv'), r.get('dia')) for r in (executivo or {}).get('serie_dia_ufv') or []
          if r.get('liq_mwh') is not None and not r.get('parcial')}
    return [d for d in dias if ('Complexo', d) not in ok or ('PPA', d) not in ok], [d for d in dias if d not in ons]


def sem_rodada_completa(executivo, ultimo):
    """boletim-rodada-completa (02/12/2026): o carimbo `atualizado` do executivo (só a rodada COMPLETA o grava) quando ele é anterior às 00:00 de
    Brasília do dia seguinte a `ultimo`, ou 'sem carimbo'; None quando a rodada completa já passou do fim do período, ou sem executivo (essa
    falta tem erro próprio). A mesma regra das guardas do boletim_aprovado.py e do desempenho_envio.py, aqui para ESPERAR sem erro."""
    if executivo is None:
        return None
    at = executivo.get('atualizado')
    fim = dt.datetime.combine(dt.date.fromisoformat(ultimo) + dt.timedelta(days=1), dt.time(3), tzinfo=dt.timezone.utc)
    try:
        rc = dt.datetime.fromisoformat(str(at).replace('Z', '+00:00'))
    except ValueError:
        return at or 'sem carimbo'
    return None if rc.tzinfo is not None and rc >= fim else (at or 'sem carimbo')


def recupera_mensal(rec, agora, executivo, ons, ons_ruins, indice, render, erros):
    """boletim-recupera-mensal (humano, 22/11/2026: o mensal de outubro nunca saiu, porque o pipeline entrou no ar em 08/11, a rodada só
    recupera o mensal até o dia TETO_MENSAL_DIA e a semeadura marcou mensal:2026-10-31 como enviado à mão). O mensal de um mês FECHADO,
    pedido à mão no workflow_dispatch (recupera_mensal=AAAA-MM): gera nos dois temas e nas duas línguas, guarda em boletim/mensal/AAAA-MM/ e
    entra no índice (o "Baixar PDF" da página acha). NÃO vai à fila do grupo nem mexe em `feitos`. Recusa mês aberto ou futuro, mês sem o
    arquivo do ONS (o corte sairia zero) e inglês com português. Devolve o erro (texto) ou None; o erro entra em `erros`."""
    import calendar
    import re
    rec = (rec or '').strip()
    if not rec:
        return None
    iid = 'mensal-recuperado-' + rec
    try:
        if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', rec):
            raise RuntimeError('recupera_mensal tem de ser AAAA-MM (recebido %r)' % rec)
        if rec >= agora.date().isoformat()[:7]:
            raise RuntimeError('o mês %s não está fechado' % rec)
        if executivo is None or os.environ.get('PESADO_OK') not in (None, '', 'success', 'skipped'):
            raise RuntimeError('as entradas pesadas não foram baixadas (passo: %s)' % os.environ.get('PESADO_OK'))
        if ons_ruins:
            raise RuntimeError('arquivo do ONS ilegível: ' + ', '.join(sorted(ons_ruins)))
        if not any(d.startswith(rec) for d in ons):
            raise RuntimeError('sem o arquivo do ONS de %s (a rodada só desce o mês corrente e o anterior)' % rec)
        ultimo = '%s-%02d' % (rec, calendar.monthrange(int(rec[:4]), int(rec[5:]))[1])
        _, _, sobra, pasta = gera('mensal', ultimo, render)
        ENVIADOS.pop('mensal-' + ultimo, None)   # não vai ao grupo: nada para enviados/
        if sobra:
            raise RuntimeError('inglês com português: ' + ', '.join(sorted(sobra)))
    except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO do gera também)
        msg = (str(e) or type(e).__name__)[:300]
        erros.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'mensal recuperado: ' + msg})
        print('::error::mensal recuperado de %s não gerado: %s' % (rec, msg))
        return msg
    indice.setdefault('mensal', {})[rec] = {'pasta': pasta, 'ons': ultimo in ons, 'gerado': agora.isoformat(timespec='minutes')}
    print('mensal recuperado:', rec, '->', pasta, '(no índice; não vai ao grupo)')
    return None


def recupera_diario(rec, agora, executivo, ons, ons_ruins, indice, render, erros):
    """boletim-recupera-diario (humano, 06/12/2026: "corrija o diário de 30/11 na página"): o diário de 30/11 saiu em 01/12 17:37 com o próprio dia
    ainda parcial (98,5% da meta do mês em vez de 103,0%). O diário que JÁ SAIU, pedido à mão no workflow_dispatch (recupera_diario=AAAA-MM-DD):
    gera de novo com o dia fechado e o ONS publicado e troca o guardado em boletim/diario/AAAA-MM-DD/. NÃO vai à fila do grupo, não mexe em
    `feitos` nem em enviados/. Recusa dia que ainda não está no índice (esse é da rodada automática). Se falha, a pasta da rodada é apagada: o
    que está no ar fica como estava. Devolve o erro (texto) ou None."""
    rec = (rec or '').strip()
    if not rec:
        return None
    pasta = None
    try:
        try:
            certo = dt.date.fromisoformat(rec).isoformat() == rec
        except ValueError:
            certo = False
        if not certo:
            raise RuntimeError('recupera_diario tem de ser AAAA-MM-DD (recebido %r)' % rec)
        if rec not in (indice.get('diario') or {}):
            raise RuntimeError('o diário de %s ainda não saiu: é da rodada automática' % rec)
        if executivo is None or os.environ.get('PESADO_OK') not in (None, '', 'success', 'skipped'):
            raise RuntimeError('as entradas pesadas não foram baixadas (passo: %s)' % os.environ.get('PESADO_OK'))
        if os.environ.get('ENSAIO_IMG_OK') not in (None, '', 'success', 'skipped'):
            raise RuntimeError('o ensaio da imagem do diário reprovou (passo: %s)' % os.environ.get('ENSAIO_IMG_OK'))
        if ons_ruins:
            raise RuntimeError('arquivo do ONS ilegível: ' + ', '.join(sorted(ons_ruins)))
        if rec not in ons:
            raise RuntimeError('sem o ONS de %s (a rodada só desce o mês corrente e o anterior)' % rec)
        pasta = os.path.join(SAI, 'diario', rec)
        _, _, sobra, rel = gera('diario', rec, render)
        if sobra:
            raise RuntimeError('inglês com português: ' + ', '.join(sorted(sobra)))
        if 'diario-' + rec in TELA_ERROS:
            raise RuntimeError('tela executiva: ' + TELA_ERROS['diario-' + rec])
    except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO do gera também)
        msg = (str(e) or type(e).__name__)[:300]
        if pasta:
            shutil.rmtree(pasta, ignore_errors=True)
        erros.append({'id': 'diario-recuperado-' + rec, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'diário recuperado: ' + msg})
        print('::error::diário recuperado de %s não gerado: %s' % (rec, msg))
        return msg
    finally:
        ENVIADOS.pop('diario-' + rec, None)   # não vai ao grupo: nada para enviados/
        TELA_ERROS.pop('diario-' + rec, None)
    indice['diario'][rec] = {'pasta': rel, 'ons': True, 'gerado': agora.isoformat(timespec='minutes')}
    print('diário recuperado:', rec, '->', rel, '(no índice; não vai ao grupo)')
    return None


def main():
    agora = agora_brt()
    render = '--sem-render' not in sys.argv
    semeia = '--semeia' in sys.argv
    estado = le('boletim/estado.json')
    if '--precisa' in sys.argv:
        # só as entradas leves (estado, fila, índice, ONS, catálogo) estão baixadas: decide se há o que gerar (o pesado vem depois)
        if semeia:
            saida_gh(pesado='true', tarde='false', agora=agora.isoformat(timespec='minutes'))
            return
        F.exige_semeado(estado)
        ts = F.tarefas(agora, estado, F.ons_dias(DIR))
        # as curvas de 30 min da página: sem o arquivo, ou parado antes de ontem, a rodada desce a medição e o refaz
        cv = C.velho(le_curvas(), (agora.date() - dt.timedelta(days=1)).isoformat(), agora.date().isoformat())
        tc = F.tarefa_curva(agora, estado)   # a folha das 17:30 (boletim-1730): entradas próprias, as da tarde
        td = DR.tarefas(agora, estado)   # desempenho-envio: o diário e o mensal do SIGO · Desempenho leem o executivo (entradas pesadas)
        rec = os.environ.get('BOLETIM_RECUPERA_MENSAL', '').strip()   # boletim-recupera-mensal: o mensal pedido à mão também precisa do pesado
        rec_d = os.environ.get('BOLETIM_RECUPERA_DIARIO', '').strip()   # boletim-recupera-diario: idem
        print('tarefas:', ', '.join(f'{m}:{d}' for m, d in ts + tc + td) or 'nenhuma', '· curvas da página:', 'refazer' if cv else 'em dia',
              ('· mensal recuperado à mão: ' + rec) if rec else '', ('· diário recuperado à mão: ' + rec_d) if rec_d else '')
        saida_gh(pesado='true' if ts or cv or td or rec or rec_d else 'false', tarde='true' if tc else 'false', agora=agora.isoformat(timespec='minutes'))
        return
    fila = le('boletim/fila.json', {'itens': []})
    indice = le('boletim/indice.json', {'diario': {}, 'mensal': {}})
    executivo = le('executivo.json')
    ons_ruins = []   # RW-503: arquivo do ONS ilegível recai só no diário e no mensal, que dependem dele
    ons = F.ons_dias(DIR, ons_ruins)
    if semeia:
        # a primeira rodada no ar: os RD emitidos até hoje, o total da vida e o que já foi ao grupo à mão (--feitos) contam como feitos
        ja = F.valida_feitos(sys.argv[sys.argv.index('--feitos') + 1] if '--feitos' in sys.argv else '')
        rds = ['rd:' + d['codigo'] for d in le('acervo/catalogo.json', {}).get('documentos', []) if d.get('tipo') == 'RD' and d.get('emissao') == 'AP']
        total = ((executivo or {}).get('totais_vida') or {}).get('total_gwh')
        est, fl = F.semente(estado, rds, ja, total, agora)
        grava('fila.json', fl)
        grava('estado.json', est)
        print('semeado:', len(rds), 'RD e', len(ja), 'item(ns) à mão marcados como feitos; desde', est['desde'], '; fila vazia; total da vida', total, 'GWh')
        return
    F.exige_semeado(estado)
    novos, feitos, erros = [], list(estado.get('feitos', [])), list(estado.get('erros', []))[-200:]
    barrados = []
    erro_diario = None
    erro_tela = None   # boletim-pdf-executivo: o boletim que foi sem o anexo da tela executiva
    a_copiar = []   # RW-401 (b): os ids cujos arquivos vão para enviados/ depois que a fila for gravada
    for modo, dia in F.tarefas(agora, estado, ons):
        if modo == 'diario' and F.ESPERA_DIA_COMPLETO and agora.hour < F.HORA_LIMITE_ESPERA:
            falta = F.faltam_no_dia(DIR, dia)
            if falta:
                print(f'diário de {dia} espera o dia completo em: {", ".join(falta)} (até {F.HORA_LIMITE_ESPERA}:00)')
                continue
        iid = f'{modo}-{dia}'
        try:
            # boletim-1730 (RW-102, RW-201): o diário ou o mensal que não sai NÃO barra o resto (a folha das 17:30, a fila, o estado). TUDO
            # do item fica aqui dentro (as entradas, o gera, a marca, o texto, o índice, os fatos e o vídeo); o resultado só entra em feitos,
            # novos, índice e barrados depois que a iteração inteira deu certo. A falha vai para `erros`, não vira feito (a rodada seguinte
            # tenta de novo) e a rodada sai 1 só no FIM, depois de gravar
            if os.environ.get('ENSAIO_IMG_OK') not in (None, '', 'success', 'skipped'):   # RE-011: o ensaio da imagem do diário reprovou
                raise RuntimeError('o ensaio da imagem do diário reprovou (passo: %s)' % os.environ.get('ENSAIO_IMG_OK'))
            if os.environ.get('PESADO_OK') not in (None, '', 'success', 'skipped'):   # o passo "Entradas pesadas" do workflow falhou
                raise RuntimeError('as entradas pesadas não foram baixadas (passo: %s)' % os.environ.get('PESADO_OK'))
            if executivo is None:
                raise RuntimeError(f'há o que gerar ({modo} {dia}) e as entradas pesadas não foram baixadas')
            if ons_ruins:
                raise RuntimeError('arquivo do ONS ilegível: ' + ', '.join(sorted(ons_ruins)))
            if modo == 'mensal' and agora.day < F.TETO_MENSAL_DIA:
                med, sem = mes_aberto(executivo, ons, dia)
                if med or sem:   # boletim-mensal-dia-parcial: espera sem erro; no dia do teto a guarda do gerador recusa e a rodada sai vermelha
                    print(f'mensal de {dia[:7]} espera o mês fechado (até o dia {F.TETO_MENSAL_DIA}): medição sem {", ".join(med) or "—"} · '
                          f'ONS sem {", ".join(sem) or "—"}')
                    continue
            rc = sem_rodada_completa(executivo, dia)
            if rc and ((modo == 'diario' and agora.hour < F.HORA_LIMITE_ESPERA) or (modo == 'mensal' and agora.day < F.TETO_MENSAL_DIA)):
                # boletim-rodada-completa: espera sem erro; passado o limite, a guarda do gerador recusa e a rodada sai vermelha
                print(f'{modo} de {dia} espera a rodada completa do executivo depois do fim do período (última: {rc}; até '
                      + (f'{F.HORA_LIMITE_ESPERA}:00)' if modo == 'diario' else f'o dia {F.TETO_MENSAL_DIA})'))
                continue
            resumo, guardado, sobra, pasta = gera('mensal' if modo == 'mensal' else 'diario', dia, render)
            CARTOES[iid] = resumo   # wecom-informes-minimal
            feitos_i, novos_i, erros_i = list(F.marca(modo, dia, sobra, ons)), [], []
            if sobra:
                # inglês com português não vai ao grupo e NÃO vira feito: a rodada seguinte tenta de novo e segue vermelha até corrigir
                erros_i.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'inglês com português: ' + ', '.join(sobra)})
            else:
                import tela as TL
                imagens, arquivos = TL.para_o_grupo(guardado)   # boletim-pdf-executivo: as partes e o PDF brancos, mais o HTML da tela executiva
                novos_i.append({'id': iid, 'tipo': modo, 'dia': dia, 'texto': F.texto_en(modo, resumo),
                                'imagens': imagens, 'arquivos': arquivos,
                                'guardado': guardado})
            chave = 'mensal' if modo == 'mensal' else 'diario'
            ind_i = (chave, dia if chave == 'diario' else dia[:7], {'pasta': pasta, 'ons': dia in ons, 'gerado': agora.isoformat(timespec='minutes')})
            if modo == 'diario' and not sobra:
                for fato in F.fatos(executivo, dia, dict(estado, feitos=feitos + feitos_i)):
                    arqs_f, imgs_f = [], []
                    if render:
                        import anima_fato
                        os.makedirs(os.path.join(SAI, 'fatos'), exist_ok=True)
                        mp4, png = anima_fato.anima(fato, executivo, os.path.join(SAI, 'fatos', fato['id'] + '.mp4'))
                        rel = lambda p: os.path.relpath(p, os.path.dirname(SAI)).replace('\\', '/')
                        arqs_f, imgs_f = [rel(mp4)], [rel(png)]
                    novos_i.append({'id': 'fato-' + fato['id'], 'tipo': 'fato', 'dia': dia, 'texto': fato['texto'], 'imagens': imgs_f, 'arquivos': arqs_f})
                    feitos_i.append('fato:' + fato['id'])
                    CARTOES['fato-' + fato['id']] = fato   # wecom-informes-minimal
            for n_ in novos_i:   # RW-401: as guardas de texto do item (e dos fatos dele) aqui dentro: a recusa é erro DESTE item
                F.valida_item(n_)
        except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO do gera também)
            erro_diario = (str(e) or type(e).__name__)[:300]
            erros.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': f'{modo} de {dia}: ' + erro_diario})
            print('::error::%s de %s não gerado: %s' % (modo, dia, erro_diario))
            ENVIADOS.pop(iid, None)
            continue
        feitos += feitos_i
        novos += novos_i
        erros += erros_i
        if erros_i:
            barrados.append(iid)
        indice.setdefault(ind_i[0], {})[ind_i[1]] = ind_i[2]
        if erros_i:
            ENVIADOS.pop(iid, None)
        else:
            a_copiar.append(iid)
        if iid in TELA_ERROS:   # boletim-pdf-executivo: o boletim foi sem o anexo da tela executiva; fica o erro e a rodada sai vermelha
            erro_tela = TELA_ERROS.pop(iid)
            erros.append({'id': 'tela-' + iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'tela executiva não anexada: ' + erro_tela})
            print('::error::%s de %s foi sem o HTML da tela executiva: %s' % (modo, dia, erro_tela))
    erro_recupera = recupera_mensal(os.environ.get('BOLETIM_RECUPERA_MENSAL', ''), agora, executivo, ons, ons_ruins, indice, render, erros)
    erro_recupera_d = recupera_diario(os.environ.get('BOLETIM_RECUPERA_DIARIO', ''), agora, executivo, ons, ons_ruins, indice, render, erros)
    erro_tarde = None
    for _, dia in F.tarefa_curva(agora, dict(estado, feitos=feitos)):
        # a folha das 17:30 (boletim-1730): o dia corrente, uma vez. É ADICIONAL: falha aqui não barra o resto da rodada (o diário recuperado,
        # a fila, o índice e o estado seguem gravados); vai para `erros`, não vira feito, e a rodada sai vermelha no FIM (como erro_curvas)
        iid = 'curva-' + dia
        try:
            # RW-301: TUDO da folha fica aqui dentro (as entradas, o gera, o texto, o item e o índice); o resultado só entra em feitos, novos,
            # erros, barrados e índice depois que a iteração inteira deu certo
            if os.environ.get('TARDE_OK') not in (None, '', 'success'):   # o passo "Entradas da tarde" do workflow falhou ou não rodou
                raise RuntimeError('as entradas da tarde não foram baixadas (passo: %s)' % os.environ.get('TARDE_OK'))
            w2r, iq = le('way2_recent.json'), le('gestao__restricao_iqony.json')
            if w2r is None or iq is None:   # nunca uma folha sem o limite
                raise RuntimeError('faltam as entradas da tarde (%s)' % ', '.join(n for n, x in (('medição de 5 min', w2r), ('ordens da Iqony', iq)) if x is None))
            resumo, guardado, sobra, pasta = gera_curva(dia, w2r, iq, agora, render)
            CARTOES[iid] = dict(resumo, ate=resumo.get('ate') or agora.strftime('%H:%M'))   # wecom-informes-minimal
            feitos_i, novos_i, erros_i = [], [], []
            if sobra:
                erros_i.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'inglês com português: ' + ', '.join(sobra)})
            else:
                en = guardado.get('en', {})
                novos_i.append({'id': iid, 'tipo': 'curva', 'dia': dia, 'texto': F.texto_curva_en(resumo),
                                'imagens': en.get('imagens', []), 'arquivos': [en['pdf']] if en.get('pdf') else [], 'guardado': guardado})
                feitos_i.append('curva:' + dia)
            ind_i = {'pasta': pasta, 'ate': resumo['medicao_ate'], 'gerado': agora.isoformat(timespec='minutes')}
            for n_ in novos_i:   # RW-401: as guardas de texto aqui dentro: a recusa é erro da folha, não da rodada
                F.valida_item(n_)
        except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO do curva1730 também)
            erro_tarde = (str(e) or type(e).__name__)[:300]
            erros.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'folha das 17:30: ' + erro_tarde})
            print('::error::folha das 17:30 de %s não gerada: %s' % (dia, erro_tarde))
            ENVIADOS.pop(iid, None)
            continue
        feitos += feitos_i
        novos += novos_i
        erros += erros_i
        if erros_i:
            barrados.append(iid)
        indice.setdefault('curva', {})[dia] = ind_i
        if erros_i:
            ENVIADOS.pop(iid, None)
        else:
            a_copiar.append(iid)
    erro_desempenho = None
    # desempenho-envio (20/11/2026): o registro diário e o mensal do SIGO · Desempenho, na MESMA fila. A semeadura é a primeira rodada depois do
    # PROMOVER: grava desempenho_desde = hoje, e nada anterior a ela vai ao grupo. Falha aqui é erro DESTE item: não barra o Boletim, não vira
    # feito (a rodada seguinte tenta de novo) e a rodada sai vermelha no fim. A guarda do item roda aqui dentro: a junta_fila não a pega.
    if not estado.get('desempenho_desde'):
        estado = dict(estado, desempenho_desde=agora.date().isoformat())
        print('desempenho: semeado em', estado['desempenho_desde'])
    for modo, ref in DR.tarefas(agora, dict(estado, feitos=feitos)):
        iid = f'{modo}-{ref}'
        if CT.ligado():   # wecom-informes-minimal: o registro vai DENTRO do boletim do mesmo período; espera por ele, sem erro, até o teto
            par = 'diario:' + ref if modo == 'desempenho-diario' else 'mensal:' + DR.DE.dias_do_mes(ref)[-1]
            espera = agora.hour < F.HORA_LIMITE_ESPERA if modo == 'desempenho-diario' else agora.day < DR.TETO_MENSAL_DIA
            if par not in feitos and espera:
                print(f'desempenho: {iid} espera o boletim do mesmo período para ir na mesma mensagem')
                continue
        if modo == 'desempenho-mensal' and agora.day < DR.TETO_MENSAL_DIA:
            med, sem = mes_aberto(executivo, ons, DR.DE.dias_do_mes(ref)[-1])
            rc = sem_rodada_completa(executivo, DR.DE.dias_do_mes(ref)[-1])   # boletim-rodada-completa
            if rc:
                print(f'desempenho: mensal de {ref} espera a rodada completa do executivo (última: {rc}; até o dia {DR.TETO_MENSAL_DIA})')
                continue
            if med or sem:   # desempenho-mes-fechado: espera sem erro; no dia do teto a guarda do gerador recusa e a rodada sai vermelha
                print(f'desempenho: mensal de {ref} espera o mês fechado (até o dia {DR.TETO_MENSAL_DIA}): medição sem {", ".join(med) or "—"} · '
                      f'ONS sem {", ".join(sem) or "—"}')
                continue
        try:
            if executivo is None:
                raise RuntimeError('as entradas pesadas não foram baixadas (passo: %s)' % os.environ.get('PESADO_OK'))
            item = F.valida_item(DR.gera_item(DIR, SAI, modo, ref, agora, AQUI))
        except (Exception, SystemExit) as e:   # noqa: BLE001  (o RECUSADO do gerador também)
            erro_desempenho = (str(e) or type(e).__name__)[:300]
            erros.append({'id': iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': erro_desempenho})
            print('::error::%s não gerado: %s' % (iid, erro_desempenho))
            continue
        novos.append(item)
        feitos.append(f'{modo}:{ref}')
        if CT.ligado():
            try:
                CARTOES[iid] = CT.resumo_desempenho(SAI, modo, ref)
            except Exception as e:   # noqa: BLE001  (sem o resumo, o cartao.py deixa os itens como eram e diz por quê)
                print('::warning::resumo do %s não lido: %s' % (iid, str(e)[:200]))
    erro_img = None
    # RW-010 (boletim-ons-pendente): o ensaio da imagem do diário reprovou. Diário e mensal já não saíram (o try de cada item); a rodada sai
    # vermelha no fim mesmo sem item, para a passada que só refaz as curvas não ficar verde
    if os.environ.get('ENSAIO_IMG_OK') not in (None, '', 'success', 'skipped'):
        erro_img = 'o ensaio da imagem do diário reprovou (passo: %s)' % os.environ.get('ENSAIO_IMG_OK')
        erros.append({'id': 'ensaio-imagem', 'quando': agora.isoformat(timespec='minutes'), 'motivo': erro_img})
        print('::error::' + erro_img)
    erro_iqony = None
    # boletim-ons-pendente (RW-002): as ordens da Iqony não desceram por credencial, rede ou contêiner (não por ausência do blob). O diário já
    # saiu "sem o registro das ordens" (verdade, não "sem limitação"); a rodada sai vermelha no fim para alguém ver
    if os.path.exists(os.path.join(DIR, 'gestao__restricao_iqony.erro')) and any(n.get('tipo') == 'diario' for n in novos):
        erro_iqony = (open(os.path.join(DIR, 'gestao__restricao_iqony.erro'), encoding='utf-8', errors='replace').read() or 'falha')[:300]
        erros.append({'id': 'iqony', 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'ordens da Iqony não lidas: ' + erro_iqony})
        print('::error::o diário saiu sem o registro das ordens da Iqony: ' + erro_iqony)
    erro_curvas = None
    # a página do SIGO desenha as curvas do boletim: a mesma conta do boletim.py, só a demanda ativa por entidade. São DERIVADAS:
    # falha aqui, inclusive na leitura da medição, não derruba o diário (fila, índice e estado seguem gravados; a rodada sai vermelha no fim)
    try:
        w2 = le('way2_30min.json')
        if w2 is not None:
            cv = C.monta(w2, le('irr_ufv.json', {}), le_curvas(), agora.date().isoformat())
            grava('curvas.json', cv)
            print('curvas da página:', len(cv['dias']), 'dias, de', cv['de'], 'a', cv['ate'])
    except Exception as e:   # noqa: BLE001
        erro_curvas = str(e)[:300] or type(e).__name__
        print('::error::curvas da página não refeitas: ' + erro_curvas)
    erro_rd = None
    falhas_rd = []
    try:
        itens_rd = F.itens_rd(le('acervo/catalogo.json', {}), agora.date(), dict(estado, feitos=feitos), falhas_rd)
    except (Exception, SystemExit) as e:   # noqa: BLE001  (o catálogo ilegível: nenhum RD nesta rodada, a rodada segue)
        itens_rd = []
        falhas_rd.append({'codigo': 'catalogo', 'motivo': (str(e) or type(e).__name__)[:200]})
    for fr in falhas_rd:
        erro_rd = fr['motivo']
        erros.append({'id': 'rd-' + fr['codigo'], 'quando': agora.isoformat(timespec='minutes'), 'motivo': erro_rd})
        print('::error::RD %s não vai ao grupo: %s' % (fr['codigo'], erro_rd))
    for item in itens_rd:
        try:
            F.valida_item(item)   # RW-401: a recusa é erro deste RD, não da rodada
        except (Exception, SystemExit) as e:   # noqa: BLE001
            erro_rd = (str(e) or type(e).__name__)[:300]
            erros.append({'id': item.get('id') or 'rd-' + item['codigo'], 'quando': agora.isoformat(timespec='minutes'), 'motivo': erro_rd})
            print('::error::RD %s não vai ao grupo: %s' % (item['codigo'], erro_rd))
            continue
        novos.append(item)
        feitos.append('rd:' + item['codigo'])
    try:
        total = ((executivo or {}).get('totais_vida') or {}).get('total_gwh') or estado.get('ultimo_total_gwh')
    except Exception:   # noqa: BLE001  (executivo fora da forma: fica o último total conhecido)
        total = estado.get('ultimo_total_gwh')
    # a ordem de subida (boletim-blobs.js) é edições → fila → índice → estado; aqui só se grava
    novos, erro_cartao = em_cartao(novos, agora, erros)   # wecom-informes-minimal
    fl = F.junta_fila(fila, novos, agora)
    grava('fila.json', fl)
    # RW-401 (b) e RW-402: enviados/ é o que foi ao grupo. A cópia só depois da fila gravada e só para os ids que estão nela; a cópia que
    # falha deixa o item na fila (ele vai ao grupo), mas é erro: entra em `erros` (enviados-<id>) e a rodada sai 1 no fim
    na_fila = {i['id'] for i in fl['itens']}
    erro_enviados = None
    for iid in a_copiar:
        if iid not in na_fila:
            ENVIADOS.pop(iid, None)
            continue
        try:
            copia_enviados(iid)
        except Exception as e:   # noqa: BLE001
            erro_enviados = (str(e) or type(e).__name__)[:300]
            erros.append({'id': 'enviados-' + iid, 'quando': agora.isoformat(timespec='minutes'), 'motivo': 'cópia para enviados/: ' + erro_enviados})
            print('::error::cópia para enviados/ de %s falhou (o item está na fila): %s' % (iid, erro_enviados))
    estado = dict(estado, feitos=feitos[-2000:], erros=erros, ultimo_total_gwh=total, atualizado=agora.isoformat(timespec='minutes'))
    grava('indice.json', dict(indice, esquema=1, atualizado=agora.isoformat(timespec='minutes')))
    grava('estado.json', estado)
    print('rodada', agora.isoformat(timespec='minutes'), '·', len(novos), 'novo(s):', ', '.join(n['id'] for n in novos) or 'nada')
    if barrados:
        print('::error::boletim barrado pela guarda de português (não enviado, tenta de novo na próxima rodada): ' + ', '.join(barrados))
    if barrados or erro_curvas or erro_tarde or erro_diario or erro_rd or erro_enviados or erro_iqony or erro_img:
        sys.exit(1)
    if erro_desempenho:   # desempenho-envio: linha própria (a de cima é âncora dos ensaios do Boletim)
        sys.exit(1)
    if erro_tela:   # boletim-pdf-executivo: idem
        sys.exit(1)
    if erro_recupera:   # boletim-recupera-mensal: linha própria, pelo mesmo motivo
        sys.exit(1)
    if erro_recupera_d:   # boletim-recupera-diario: idem
        sys.exit(1)
    if erro_cartao:   # wecom-informes-minimal: idem
        sys.exit(1)


if __name__ == '__main__':
    main()
