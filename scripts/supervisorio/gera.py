"""Arquivo do dia da área Supervisório do SIGO (lote supervisorio, 28/12/2026): o último dia gravado do supervisório, na grade da tela.
Só lê arquivos já baixados pelo gen-supervisorio.js; não fala com a usina nem com a nuvem.
Uso: python gera.py <pasta das entradas> <AAAA-MM-DD> <pasta de saída>
Entradas: <banco>_<dia>.zip e alarms_<dia>.csv.gz (registro bruto do dia) · estacao_M*.dat (estação, 10 min) · sg_curva_*.json, sg_disp_inv_dia.json,
estacao_logger_30min.json, estacao_dia.json (já publicados) · supervisorio_base.json (que medida é cada ponto; privado) · supervisorio_posicoes.json (última
posição de cada chave até a véspera). Saídas: supervisorio_dia.json e supervisorio_posicoes.json."""
import bisect, collections, csv, gzip, io, json, os, re, sys, zipfile
from concurrent.futures import ProcessPoolExecutor
ENT, DIA, SAI = (sys.argv + ['', '', ''])[1:4]
le = lambda n: json.load(open(os.path.join(ENT, n), encoding='utf-8'))
MAPA = le('supervisorio_base.json') if ENT else {}; N = MAPA.get('controlador', {})
REGRA = 2                                                    # versão das regras de alarme; a mesma do gen-supervisorio.js
PASSO = 10                                                   # minutos da grade do supervisório
usina = lambda n: 'M1' if int(n) == 10 else 'M%d' % int(n)   # MRT10 = Mauriti 1
seg = lambda h: int(h[:2]) * 3600 + int(h[3:5]) * 60 + int(h[6:8])

def tabela(banco, tab, pega):
    """último valor bom em cada passo da grade; None até o primeiro registro. pega(nome) -> (chave, casas) ou None"""
    z = zipfile.ZipFile(os.path.join(ENT, '%s_%s.zip' % (banco, DIA))); dic = {}; S = {}; dono = {}
    for l in z.read('dicionario_pontos.csv').decode('utf-8-sig').splitlines()[1:]:
        a, f, n = l.split(';')[:3]
        if a == tab:
            k = pega(n)
            if k: dic[f] = k
    if tab + '.csv' not in z.namelist(): return {}
    for l in z.read(tab + '.csv').decode('utf-8-sig').splitlines()[1:]:
        f, t, q, v = l.split(';')[:4]
        if f not in dic or t[:10] != DIA or not 192 <= int(float(q)) <= 255: continue
        k, c = dic[f]; assert dono.setdefault(k, f) == f, ('dois pontos na mesma medida', k)
        S.setdefault(k, []).append((seg(t[11:19]), round(float(v.replace(',', '.')), c)))
    o = {}
    for k, v in S.items():
        v.sort(key=lambda p: p[0]); g = []; i = 0; u = None
        for m in range(0, 1440, PASSO):
            while i < len(v) and v[i][0] <= m * 60 + 59: u = v[i][1]; i += 1
            g.append(u)
        g.append(v[-1][1])                                   # posição 144 = o último registro do dia
        o[k] = [None if x is not None and re.search(r'\.\d\.T[12]$', k) and not 0 < x < 180 else int(x) if x is not None and x == int(x) else x for x in g]   # temperatura fora de 0 a 180 °C não é leitura
    return o
def fim(mapa): return lambda n: next((v for k, v in mapa.items() if n.endswith(k)), None)

def usina_ts(n):
    """potência, reativo, energia do dia e temperaturas por eletrocentro"""
    b = 'UFV_MRT%02d' % n; u = usina(n); o = {}
    def pg(x):
        m = re.search(r'Comunicacao_TS(\d)\.EMU200A\.\[MRT\d+-C0\d-WAA01EW001XQ(52|53|43)\]$', x)
        return ('%s.%s.%s' % (u, m[1], {'52': 'P', '53': 'Q', '43': 'E'}[m[2]]), 0) if m else None
    o.update(tabela(b, b, pg))
    z = zipfile.ZipFile(os.path.join(ENT, '%s_%s.zip' % (b, DIA)))
    for t in [x[:-4] for x in z.namelist() if re.search(r'_TS\d_TR1\.csv$', x)]:
        k = re.search(r'_TS(\d)_TR1', t)[1]
        o.update(tabela(b, t, lambda x: ('%s.%s.%s' % (u, k, 'T1' if x.endswith('XQ01]') else 'T2'), 1) if re.search(r'MRT%02d-C0%s-WAA01CT100XQ0[12]\]$' % (n, k), x) else None))
    # rastreadores: quantos comunicam, quantos fora da posição (alvo x ângulo) no fim de cada passo de 30 min
    for t in [x[:-4] for x in z.namelist() if re.search(r'_TS\d_TCU\.csv$', x)]:
        k = re.search(r'_TS(\d)_TCU', t)[1]
        A = tabela(b, t, lambda x: (re.search(r'GJ(\d+)XQ', x)[1] + x[-3:-1], 1) if re.search(r'XQ(77|87)\]$', x) else None)
        ang = [v for q, v in A.items() if q.endswith('77')]
        g = []
        for i in range(0, 145, 3):
            L = sorted(v[i] for v in ang if v[i] is not None); g.append(round(L[len(L) // 2], 1) if L else None)
        o['%s.%s.ANG' % (u, k)] = g
        fora = []
        for i in range(0, 145, 3):
            md = g[i // 3]; fora.append(sum(1 for v in ang if v[i] is not None and md is not None and abs(v[i] - md) > 10))
        o['%s.%s.FORA' % (u, k)] = fora; o['%s.%s.NTR' % (u, k)] = len(ang)
        o['%s.%s.TK' % (u, k)] = [''.join(cod(A[q][i]) for i in range(30, 114, 3)) for q in sorted(A) if q.endswith('77')]   # um caractere por meia hora, de 05:00 a 18:30, em passos de 2 graus
        o['%s.%s.ALV' % (u, k)] = [mediana([A[q][i] for q in A if q.endswith('87')]) for i in range(30, 114, 3)]
    for t in [x[:-4] for x in z.namelist() if re.search(r'_TS\d_NCU\d+\.csv$', x)]:       # vento medido na NCU (só nas usinas da STI)
        k = re.search(r'_TS(\d)_NCU(\d+)', t)
        for q, v in tabela(b, t, lambda x: ('VV' if x.endswith('XQ71]') else 'VD', 1) if 'Comunicacao' in x and re.search(r'XQ7[13]\]$', x) else None).items():
            o['%s.%s.%s%s' % (u, k[1], q, k[2])] = v[30:114]
    return o

def cod(a):
    if a is None: return '.'
    c = chr(48 + max(0, min(64, round(a / 2) + 32))); return {'\\': '~', '<': '}'}.get(c, c)
def mediana(L):
    L = sorted(x for x in L if x is not None); return round(L[len(L) // 2], 1) if L else None

def subestacao(_):
    """transformadores, cubículos, filtros, auxiliares e controlador: tabela a tabela, pelo mapa"""
    o = {}
    for t in MAPA['tabelas']: o.update(tabela(t['banco'], t['tab'], fim(t['mapa'])))
    return o
def roda(n): return subestacao(0) if n == 0 else usina_ts(n)

FORA_REL = re.compile(r'STATUS DJ|CHAVE ATERRAMENTO|COMUNICAÇÃO LOGGER|EMU200A|COMANDO|^MRT\d\d TS\d PID|DISSIPADOR')
def releituras():
    """o supervisório voltou e releu os estados: num só minuto mudam sinais de metade ou mais dos 56 eletrocentros. [início, fim, minuto] em segundos"""
    H = collections.defaultdict(set); o = []
    for x in linhas():
        h = x['InTime']
        if h[:10] != DIA or '.TCU' in x['Area'] or x['ConditionActive'] == '0' or FORA_REL.search(x['Message']): continue
        c = classe(x['Area'], x['Message'], x['FormattedValue'])
        if c and c[1]: H[seg(h[11:]) // 60].add((c[1], c[2]))
    for m in sorted(H):
        if len(H[m]) >= 28 and not (o and m * 60 <= o[-1][1]):
            z = m
            while len(H.get(z + 1, ())) >= 10: z += 1
            o.append([m * 60 - 180, z * 60 + 59, m])
    return o
def linhas(d=None): return csv.DictReader(io.TextIOWrapper(gzip.open(os.path.join(ENT, 'alarms_%s.csv.gz' % (d or DIA))), encoding='utf-8-sig', newline=''), delimiter=';')
def o_modo(P):
    """o modo de reativo que o controlador informou por último; ele só registra quando muda, então o valor fica na memória"""
    for d in sorted(f[7:17] for f in os.listdir(ENT) if re.match(r'alarms_\d{4}-\d\d-\d\d\.csv\.gz$', f)):
        L = [l.split(';') for l in gzip.open(os.path.join(ENT, 'alarms_%s.csv.gz' % d)).read().decode('utf-8-sig').splitlines() if '.' + N['modo'] + ';' in l]
        if L and P.get('modo', ['', None])[0] <= max(L, key=lambda p: p[0])[0] and d <= DIA: x = max(L, key=lambda p: p[0]); P['modo'] = [x[0], x[17].split(' - ')[-1].strip()]
LUGQ = re.compile(r'MRT(\d\d)\.TS(\d)\.Q[FS][AB]')         # disjuntor de baixa tensão com o nome de outro eletrocentro: vale o lugar do sinal
def nome_se(x):
    """área e mensagem de um sinal da subestação. Seccionadora de cubículo e chave de terra de filtro pela origem: no cadastro, seis delas têm o nome ou o lugar de outra"""
    o = re.match(r'SE_MRT\.(?:CUB(\d+)_(\d)\.SEC([12]?)|(FH\d)\.SEC2)\.', x.get('FullAlarmSourceName') or '')
    if o and x['Message'].endswith('ESTADO'):
        if o[4]: return 'SE_MRT.[%s]|SEC2 - ESTADO' % o[4]
        if o[1] != '2': return 'SE_MRT.[CUB%s-%s]|CUB%s_%s- SC%s - ESTADO' % (o[1], o[2], o[1], o[2], o[3] or 1)
    return x['Area'].replace('GRL.', '') + '|' + x['Message']
def quando(x):
    """hora em que o sinal chegou ao valor do registro: a da volta, quando o registro é da volta"""
    a, b = x['InTime'], x['OutTime']; return b if x['ConditionActive'] == '0' and b[:10] > '2000' and b > a else a
def posicoes(P):
    """última posição de cada disjuntor e chave: o que já se sabia mais os registros dos dias desde então (em geral, só o próprio dia)"""
    dias = sorted(f[7:17] for f in os.listdir(ENT) if re.match(r'alarms_\d{4}-\d\d-\d\d\.csv\.gz$', f))
    for x in (x for d in dias if P['ate'] < d <= DIA or d == DIA for x in linhas(d)):
        a, m, t = x['Area'], x['Message'], quando(x)
        if t[:10] > DIA: continue
        if 'SE_MRT' in a and re.search(r'ESTADO$|VENTILA|MCB VF|LOCAL|REMOTO|AUTOM|HABIL|PORT[ÃA]O|G[ÁA]S|TRANSFER', m):
            k = nome_se(x); d = P['se']
        elif 'UFV' in a and '.INV' not in a and 'NCU' not in a and re.match(r'MRT\d\d TS\d STATUS (SEC \d|DJ|QFA|QFB|CHAVE ATERRAMENTO SEC \d)', m): z = LUGQ.search(a); k = re.sub(r'^MRT\d\d TS\d', 'MRT%s TS%s' % (z[1], z[2]), m) if z else m; d = P['uf']
        else: continue
        if k not in d or t[:19] >= d[k][0]: d[k] = [t[:19], x['FormattedValue']]
    return P

SEM_TS, SEM_COL = 'Eletrocentro sem comunicação', 'Coletor de dados do eletrocentro sem comunicação'
def classe(a, m, v):
    """(setor, usina, equipamento, texto, gravidade) de um registro; None = rotina, fora da lista. Gravidade: 1 crítica, 2 alta, 3 média, 4 aviso"""
    if '.TCU' in a or re.search(r'(RODANDO|DISPATCH RUN|INICIANDO|EM ESPERA|EM ESPERA INICIAL|CONECTADO À REDE|INV\d+ ALARME)$', m) or 'MODO DE INJECAO' in m: return None
    x = re.match(r'(?:MRT(\d\d)[ .](?:TS(\d)[ .])?)?(.*)$', m); u = usina(x[1]) if x[1] and x[1] != '00' else ''; ts = 'TS' + x[2] if x[2] else ''; t = x[3]; v = str(v); z = LUGQ.search(a)
    if z: u, ts = usina(z[1]), 'TS' + z[2]
    z = re.search(r'MRT(\d\d)', a)
    if not u and z and z[1] != '00': u = usina(z[1])
    z = re.search(r'\bTS(\d)\b', t) or re.search(r'\.TS(\d)\b', a)
    if u and not ts and z: ts = 'TS' + z[1]
    n = (re.findall(r'\d+', t) or [''])[0]; ab = v.startswith('ABERT'); fe = v.startswith('FECH')
    r = lambda g, s, e, p: (s, u, e, g, p)
    if u:
        if 'DETECTOR DE FUMAÇA' in t: return r('Detector de fumaça, sala da RMU', 'UFV', ts, 2)
        if 'PMD ALARME FUMAÇA' in t: return r('Alarme de fumaça no painel', 'UFV', ts, 2)
        if 'TRIP GERAL' in t: return r('Relé do disjuntor: trip geral', 'UFV', ts, 2)
        if re.match(r'RL\d+ 5', t): return r('Relé do disjuntor: função %s atuada' % t.split(' ', 1)[1], 'UFV', ts, 2)
        if 'PARADO POR FALHA' in t: return r('Inversor %s parado por falha' % n, 'UFV', ts, 2)
        if 'STATUS DJ' in t: return r('Disjuntor %s.D %s' % (ts, 'aberto' if ab else 'fechado'), 'UFV', ts, 2 if ab else 4)
        if 'CHAVE ATERRAMENTO' in t: return r('Chave de terra da SEC%s %s' % ((re.search(r'SEC (\d)', t) or ['', ''])[1], 'fechada' if fe else 'aberta'), 'UFV', ts, 2 if fe else 4)
        if 'COMUNICAÇÃO LOGGER' in t: return r(SEM_TS, 'UFV', ts, 2)
        if 'EMU200A COMUNICAÇÃO' in t: return r(SEM_COL, 'UFV', ts, 3)
        z = re.match(r'(RMU VCB|QFA|QFB).*COMANDO (ABRIR|FECHAR)', t)
        if z: return r('Comando de %s o disjuntor %s' % (z[2].lower(), ts + '.D' if z[1] == 'RMU VCB' else z[1]), 'UFV', ts, 4)
        z = re.match(r'PID0?(\d).*(HARDWARE|SOBRETEMPERATURA)', t)
        if z: return r('PID %s%s' % (z[1], ' em falha' if z[2] == 'HARDWARE' else ' com temperatura alta'), 'UFV', ts, 3)
        if 'DISSIPADOR TRIP' in t: return r('Trip por temperatura do dissipador', 'UFV', ts, 2)
        if 'BOTÃO DE PARADA' in t: return r('Inversor %s: botão de parada' % n, 'UFV', ts, 3)
        z = re.match(r'INV\.?(\d+) COMANDO (PARAR|PARTIR)', t)
        if z: return r('Inversor %d: comando de %s' % (int(z[1]), z[2].lower()), 'UFV', ts, 4)
        if 'COMUNICAÇÃO ANEM' in t: return r('NCU %s: anemômetro sem comunicação' % n, 'UFV', ts, 3)
        if 'FALHA SPD' in t: return r('Protetor de surto %s em falha' % n[-1:], 'UFV', ts, 3)
        if 'TEMPERATURA TRAFO AUX' in t: return r('Temperatura do trafo auxiliar', 'UFV', ts, 3)
        if 'STATUS PORTA' in t: return r('Porta aberta: ' + ('sala de painéis' if 'SWITCH' in t else 'trafo auxiliar' if 'TRAFO' in t else 'sala da RMU'), 'UFV', ts, 4)
        if 'RMU CONTROLE' in t: return r('RMU em controle remoto', 'UFV', ts, 4)
        if re.search(r'STATUS SEC \d', t): return r('Seccionadora %s %s' % (n, 'aberta' if ab else 'fechada'), 'UFV', ts, 3 if ab else 4)
        if 'STATUS QF' in t: return r('Disjuntor %s %s' % (re.search(r'QF[AB]', t)[0], 'aberto' if ab else 'fechado'), 'UFV', ts, 2 if ab else 4)
        if 'MULTIMEDIDORES' in t: return r('Multimedidores sem comunicação', 'UFV', ts, 3)
        if 'GATEWAY' in t: return r('Gateway sem comunicação', 'UFV', ts, 3)
    if 'COMUNICAÇÃO PPC' in t: return ('PPC', '', 'PPC', 'Sem comunicação com o PPC', 2)
    if 'COMUNICAÇÃO BANCO' in t: return ('SUP', '', 'Supervisório', 'Sem comunicação com o banco de dados', 3)
    if re.search(r'GATEWAY (PV|SE)', t): return ('SUP', '', 'Supervisório', 'Gateway %s sem comunicação' % re.search(r'GATEWAY (PV|SE)', t)[1], 3)
    if 'CLP PRINCIPAL' in t: return ('PPC', '', 'PPC', 'Controlador principal selecionado', 4)
    if 'REATIVA' in t: return ('PPC', u, 'PPC', 'Modo de controle de reativo', 4)
    if 'PPC - DRIVER' in t: return ('PPC', '', 'PPC', 'Comunicação restabelecida', 4)
    if re.search('AJUSTE POT|ANTERIOR', m): return ('PPC', '', 'PPC', 'Ajuste da potência pedida', 4)
    e = (re.findall(r'\[([^\]]+)\]', a) or [''])[0]; q = re.match(r'CUB(\d+)[-_](\d+)', e); s = 'SUP'
    if q: s, e = ('AUX' if q[1] == '30' else 'MT'), 'Cubículo %s.%s' % (q[1], q[2])
    elif re.match(r'04T\d$', e): s = 'TR'
    elif re.match(r'(14|34)[TD]|B\d_230|UC|UPPT', e): s = '230'
    elif re.match(r'(FH|BR|BC)\d', e): s = 'COMP'; e = {'FH': 'Filtro ', 'BR': 'Reator ', 'BC': 'Capacitor '}[e[:2]] + e[2]
    elif re.match(r'SAC|GMG|52-\d$|72-', e): s = 'AUX'; e = {'SACA': 'Quadro CA', 'SACC': 'Quadro CC', 'GMG': 'Gerador a diesel'}.get(e, e)
    elif re.match(r'52-TE|SC-TE|B\d_34', e): s = 'MT'
    g = lambda txt, p: (s, '', e or 'Subestação', txt, p)
    if 'TRIP GERAL' in t: return g('Relé: trip geral', 1 if s == '230' else 2)
    if 'TRIP MCB' in t: return g('Minidisjuntor do TP desarmado', 3)
    if 'FALTA DE GÁS' in t: return g('Falta de gás', 2)
    if 'ALARME DE GÁS' in t: return g('Alarme de gás', 2)
    if 'FUGA A TERRA' in t: return g('Retificador %s: fuga à terra' % n, 2)
    if 'TENSAO CA ANORMAL' in t: return g('Retificador %s: tensão CA anormal' % n, 3)
    if 'FALTA VCA' in t: return g('Falta de tensão auxiliar', 3)
    if 'FALTA CA MOTOR' in t: return g('Falta de tensão no motor', 3)
    if re.search('CORE A|CORE B', t): return g('Rede interna %s em falha' % t[-1], 3)
    if 'FALHA GOOSE' in t: return g('Mensagem entre relés em falha', 3)
    if 'FALHA CANAL' in t: return g('Canal %s de comunicação em falha' % (re.search(r'CANAL (\w)', t) or ['', ''])[1], 3)
    if 'GPS' in t: return g('Sem sincronismo de horário', 3)
    if 'DISPARO DISJUNTORES' in t: return g('Disparo dos disjuntores de saída', 3)
    if 'FALHA COMANDO' in t: return g('Falha no comando de abertura', 2)
    if 'END FAULT' in t or re.match(r'RELE', t): return g('Relé: ' + t.capitalize(), 2)
    if 'INTRÍNSECAS' in t: return g('Proteção intrínseca ou diferencial atuada', 1)
    if 'TRIP SEP' in t: return g('Desligamento pelo SEP', 1)
    z = re.search(r'PROTEÇÃO ([A-Za-z0-9_]+) ATUADA', t)
    if z: return g('Proteção %s atuada' % z[1], 2)
    z = re.search(r'PICKUP ([A-Za-z0-9_]+)', t)
    if z: return g('Proteção %s sensibilizada' % z[1], 3)
    if 'SF6 ESTAGIO 2' in t: return g('Gás SF6 baixo, estágio 2', 2)
    if 'FALTA CC ABERTURA' in t: return g('Falta de tensão no circuito de abertura', 2)
    if 'INDEFINIDO' in t: return g('Posição indefinida', 3)
    if 'BOBINA ANORMAL' in t: return g('Bobina do disjuntor: supervisão anormal', 3)
    if 'CONTROLE ANORMAL' in t: return g('Circuito de controle anormal', 3)
    if re.match(r'MCB .*ABERTO', t): return g('Minidisjuntor aberto', 3)
    if 'BATERIA DESCARREGANDO' in t: return g('Retificador %s: bateria descarregando' % n, 2)
    if 'SUBTENSAO CC' in t: return g('Retificador %s: subtensão CC' % n, 2)
    if 'COMBUSTÍVEL' in t: return g('Nível baixo de combustível', 3)
    if 'OPERAÇÃO EXCESSIVA' in t: return g('Operação excessiva do motor', 3)
    if re.search(r'FALTA (TENS[ÃA]O|CC|VCC)|FALA VCC| 27 (BARRA|ENTRADA)', t): return g('Falta de tensão de alimentação', 3)
    if re.search(r'FALHA INTERNA|FAL INT', t): return g('Falha interna do relé ou controlador', 3)
    if 'PORTA ABERTA' in t: return g('Porta do painel aberta', 4)
    if 'PORTÃO ABERTO' in t: return g('Portão aberto', 3)
    if 'MCB VF' in t: return g('Ventilação %s ligada' % re.search(r'VF(\d)', t)[1], 4)
    if 'COMANDO CDC' in t: return g('Comutador em comando remoto', 4)
    if 'GMG - EM OPERA' in t: return g('Gerador em operação', 3)
    if 'BLOQUEIO' in t: return g('Comando bloqueado', 4)
    if t.endswith('ESTADO'): return g('%s %s' % ('Seccionadora' if re.search(r'SEC|SC', t) else 'Disjuntor', str(v).lower()), 4)
    return None
FAM = [((532, 547), 'corrente invertida na entrada %d', 531), ((564, 579), 'corrente invertida na entrada %d', 547), ((548, 563), 'leitura anormal na entrada %d', 547), ((580, 595), 'leitura anormal na entrada %d', 563),
       ((39, 39), 'isolação baixa', 0), ((10, 10), 'ilhamento', 0), ((12, 12), 'fuga de corrente', 0), ((2, 3), 'sobretensão na rede', 0), ((14, 15), 'sobretensão na rede', 0), ((4, 5), 'subtensão na rede', 0), ((13, 13), 'rede anormal', 0), ((17, 17), 'desequilíbrio na rede', 0),
       ((106, 106), 'cabo de aterramento', 0), ((37, 37), 'temperatura alta', 0), ((1548, 1579), 'corrente reversa', 0)]
def eventos(cv, REL):
    """tudo o que interessa ao operador no último dia gravado, uma linha por ocorrência: [início, fim, setor, usina, equipamento, texto, gravidade, origem]. Início negativo = já vinha ativo; a data vai na posição 8"""
    E = {}; V = {}; velho = {}; tc = {}; tot = 0; rot = collections.Counter()
    for x in linhas():
        a = x['Area']; m = x['Message']; nome = x['FullAlarmSourceName']; h = x['InTime']; tot += 1
        if '.TCU' in a:
            y = re.search(r'MRT(\d\d) TS(\d) TCU ?(\d+) (FALHA DE COMUNICAÇÃO|PARADA DE EMERGÊNCIA|BLOQUEIO TEMPORÁRIO)$', m)
            if y and h[:10] == DIA and x['ConditionActive'] != '0' and not any(r[0] <= seg(h[11:]) <= r[1] for r in REL): tc.setdefault((usina(y[1]), 'TS' + y[2], y[4], seg(h[11:]) // 600), {})[y[3]] = seg(h[11:])
            else: rot['Rastreadores'] += 1
            continue
        c = classe(a, m, x['FormattedValue'])
        if not c: rot['Inversores' if '.INV' in a else 'Outros'] += 1; continue
        if c[1] and x['ConditionActive'] == '0' and x['OutTime'][:10] == DIA and re.search(r'STATUS (DJ|SEC|QF|CHAVE)', m) and re.match('ABERT|FECH', str(x['FormattedValue'])): V[(nome, x['OutTime'])] = [seg(x['OutTime'][11:]), seg(x['OutTime'][11:]), *c, 0]
        if h[:10] != DIA:
            if x['ConditionActive'] != '0' and c[4] < 4: velho[nome] = (h, c)
            else: velho.pop(nome, None)
            continue
        if c[4] < 4 and m.endswith('NORMAL'): continue
        e = E.setdefault((nome, h, x['FormattedValue'] if m.endswith('ESTADO') else ''), [seg(h[11:]), None, *c, 0])
        if x['OutTime'][:10] == DIA and x['ConditionActive'] == '0': e[1] = seg(x['OutTime'][11:])
    for e in E.values():
        if e[5] in (SEM_TS, SEM_COL) and e[1] is not None and e[1] - e[0] < 60: e[6] = 4
        if e[1] is None and re.search(r'^Comando de (abrir|fechar)|: comando de ', e[5]): e[1] = e[0]
    L = list(E.values()) + list(V.values())
    for h, c in velho.values(): L.append([-1, None, *c, 0, h[:16]])
    T = {'FALHA DE COMUNICAÇÃO': ('sem comunicação', 3), 'PARADA DE EMERGÊNCIA': ('em parada de emergência', 3), 'BLOQUEIO TEMPORÁRIO': ('com bloqueio temporário', 4)}
    for (u, ts, k, _), n in tc.items(): L.append([min(n.values()), min(n.values()), 'UFV', u, ts, ('%d rastreadores ' % len(n) if len(n) > 1 else 'Rastreador %d ' % int(list(n)[0])) + T[k][0], T[k][1], 0])
    for u, ts, inv, h0, fa in cv:
        for i, (p, k) in enumerate(fa):
            if not k: continue
            f = next((q for q in FAM if q[0][0] <= k <= q[0][1]), None); a = h0 + p * 5; z = h0 + fa[i + 1][0] * 5 if i + 1 < len(fa) else None
            L.append([a * 60, z * 60 if z else None, 'UFV', u, ts, 'Inversor %d: %s' % (inv, (f[1] % (k - f[2]) if '%d' in f[1] else f[1]) if f else 'aviso do fabricante, código %d' % k), 3, 1])
    return sorted(L, key=lambda e: (e[0], e[4])), tot, dict(rot)

B36 = '0123456789abcdefghijklmnopqrstuvwxyz'
def par(v): return '..' if v is None else B36[max(0, min(1295, round(v))) // 36] + B36[max(0, min(1295, round(v))) % 36]
OPERA = (0, 33280, 33024, 37120)                             # rodando, em despacho, com redução e com alarme: ligado à rede, vale 0
def mudancas(h0, L, junta=False):
    """[[posição de 5 min no dia, código], ...], só quando muda. 65534 e 65535 são leitura inválida: fica o anterior"""
    o = []
    for i, c in L or []:
        if c is None or c in (65534, 65535): continue
        c = 0 if junta and c in OPERA else c
        if not o or o[-1][1] != c: o.append([h0 // 5 + i, c])
    return o
def inversores():
    """curva de cada inversor no dia, do registrador do fabricante: potência média de 10 em 10 min (kW) e temperatura de 30 em 30 min (°C), das 05:00 às 18:50.
    Também o estado (ies, por inversor) e o código de falha (ifa, só de quem teve), nas mudanças"""
    ip = {}; it = {}; il = {}; ie = {}; fl = {}; cv = []
    for f in sorted(x for x in os.listdir(ENT) if x.startswith('sg_curva_')):
        j = le(f); k = j['usina'] + '.' + j['ts'][2:]; g = {}; st = {}
        for l in (x for x in j['serie'] if x['d'] == DIA):
            h0 = int(l['h0'][:2]) * 60 + int(l['h0'][3:]); n = int(l['inv'][3:]); q = lambda s, m: l[s][(m - h0) // 5] if h0 <= m < h0 + 5 * len(l[s]) else None
            md = lambda a: (lambda y: sum(y) / len(y) if y else None)([z for z in a if z is not None])
            P = [md([q('p', m), q('p', m + 5)]) for m in range(300, 1140, 10)]
            g[n] = (''.join(par(None if v is None else v / 10) for v in P), ''.join(par(None if q('t', m) is None else q('t', m) / 10) for m in range(300, 1140, 30)), [1 if q('lim', m) else 0 for m in range(300, 1140, 10)])
            cv.append((j['usina'], j['ts'], n, h0, l.get('fa') or [])); st[n] = mudancas(h0, l.get('st'), True); fa = mudancas(h0, l.get('fa'))
            if any(c for _, c in fa): fl.setdefault(k, {})[str(n)] = fa
        if not g: continue
        N = max(g); ip[k] = [g[n][0] if n in g else '' for n in range(1, N + 1)]; it[k] = [g[n][1] if n in g else '' for n in range(1, N + 1)]; il[k] = [sum(x[2][i] for x in g.values()) for i in range(84)]; ie[k] = [st.get(n) or None for n in range(1, N + 1)]
    return ip, it, il, ie, fl, cv

num = lambda x: None if x in ('', 'NAN', 'NaN', 'INF', '-INF') else float(x)
def arred(v, c): return None if v is None else (int(round(v)) if c == 0 else round(v, c))
CAMPO = {'tilt': ('Irr_Tilted_1_Avg', 0), 'glo': ('Irr_Up_Avg', 0), 'ref': ('Irr_Down_Avg', 0), 'dif': ('Irr_Difuse_Avg', 0), 'dir': ('Irr_Direct_Avg', 0), 'ta': ('AmbTemp_Avg', 1), 'ur': ('RelH_Avg', 0), 'ws': ('WS_Avg', 1), 'raj': ('WS_Max', 1), 'wd': ('WD_Avg', 0), 'chuva': ('Precip_Tot', 1)}
def estacao(n):
    """posição k = intervalo de 10 min que TERMINA em k x 10 min (o rótulo do registrador é o fim); 0 = sem intervalo"""
    p = 'M10' if n == 1 else 'M%d' % n
    f = os.path.join(ENT, 'estacao_%s.dat' % p)
    if not os.path.exists(f): return {k: [None] * 145 for k in list(CAMPO) + ['tm']}                  # estação sem arquivo no dia: a tela mostra traço
    t = open(f, encoding='utf-8').read(); nomes = [re.search(r'name="([^"]+)"', x)[1] for x in re.findall(r'<field ([^>]*)/?>', t)]
    o = {k: [None] * 145 for k in list(CAMPO) + ['tm']}
    for q, r in re.findall(r'<r time="([^"]+)"[^>]*>(.*?)</r>', t, re.S):
        k = 144 if q[:10] > DIA else (int(q[11:13]) * 60 + int(q[14:16])) // 10
        if q[:10] < DIA or k == 0: continue
        v = re.findall(r'<v\d+>([^<]*)', r); assert len(v) == len(nomes); d = dict(zip(nomes, v))
        for a, (b, c) in CAMPO.items(): o[a][k] = arred(num(d[b]), c)
        L = [x for x in (num(d['TempPanel%d_Avg' % i]) for i in range(1, 5)) if x is not None and 0 < x < 100]; o['tm'][k] = arred(sum(L) / len(L), 1) if L else None
        for a in ('tilt', 'glo', 'ref', 'dif', 'dir'):
            if o[a][k] is not None and o[a][k] < 0: o[a][k] = 0
    ac = 0; ch = []
    for x in o['chuva']: ac += x or 0; ch.append(round(ac, 1))
    o['chuva'] = ch; return o
def ppc():
    z = zipfile.ZipFile(os.path.join(ENT, 'UFV_MRT_%s.zip' % DIA)); dic = {}; S = {}; T = {}
    for l in z.read('dicionario_pontos.csv').decode('utf-8-sig').splitlines()[1:]:
        a, f, n = l.split(';')[:3]
        if a == 'UFV_MRT_PPC' and '_Comunicacao.' in n: dic[f] = n.split('.')[-1]
    for l in z.read('UFV_MRT_PPC.csv').decode('utf-8-sig').splitlines()[1:]:
        f, t, q, v = l.split(';')[:4]
        if f in dic and t[:10] == DIA: T.setdefault(dic[f], []).append((int(t[11:13]) * 3600 + int(t[14:16]) * 60 + int(t[17:19]), float(v.replace(',', '.')) if 192 <= int(float(q)) <= 255 else None))
        if f in dic and t[:10] == DIA and 192 <= int(float(q)) <= 255: S.setdefault(dic[f], []).append((int(t[11:13]) * 3600 + int(t[14:16]) * 60 + int(t[17:19]), float(v.replace(',', '.'))))
    for v in S.values(): v.sort()
    def em(k, s):
        i = bisect.bisect_right(S[k], (s, 1e12)) - 1; return S[k][i][1] if i >= 0 else None
    o = {}; serie = lambda k: [em(k, m * 300 + 59) for m in range(289)]
    fixo = lambda k: max(set(x[1] for x in S[k]), key=[x[1] for x in S[k]].count)
    o['lim'] = {q: round(fixo(k), 1) for q, k in (('Pmax', N['CtrlPotAt_PotAtMax']), ('Pmin', N['CtrlPotAt_PotAtMin']), ('Qmax', N['CtrlPotRea_PotReaMax']), ('Qmin', N['CtrlPotRea_PotReaMin']), ('Qref', N['CtrlPotRea_Ref']), ('Umax', N['CtrlTen_TenMax']), ('Umin', N['CtrlTen_TenMin']), ('FPref', N['CtrlFP_Ref']))}
    o['parq'] = {('M1' if n == 10 else 'M%d' % n): {'qmax': round(fixo(N['Park_PotReaMax'] % n), 1), 'uref': fixo(N['Park_TenRef'] % n)} for n in range(2, 11)}
    # regra do controle de tensão, medida nos próprios registros: Q = k x (referência - tensão)
    X = [(r - u, q) for q, u, r in zip(serie(N['PC_PotRea']), serie(N['PC_Ten']), serie(N['CtrlTen_Ref'])) if None not in (q, u, r) and u > 100 and r > 100]
    mx = sum(a for a, _ in X) / len(X); my = sum(b for _, b in X) / len(X); sx = sum((a - mx) ** 2 for a, _ in X); sy = sum((b - my) ** 2 for _, b in X); sxy = sum((a - mx) * (b - my) for a, b in X)
    o['regra'] = {'k': round(sxy / sx, 1), 'b': round(my - sxy / sx * mx, 1), 'r': round(sxy / (sx * sy) ** .5, 3), 'n': len(X)}
    # série de 1 min: último registro bom até o minuto; leitura ruim (supervisório fora) abre vão
    for v in T.values(): v.sort(key=lambda x: x[0])
    def mm(k, c, pos=False):
        L = T[k]; t = [x[0] for x in L]; r = []
        for m in range(1441):
            i = bisect.bisect_right(t, m * 60 + 59) - 1; v = L[i][1] if i >= 0 else None
            r.append(None if v is None or (pos and v <= 0) else arred(v, c))
        return r
    q9 = [mm(N['Park_PotReaRef'] % n, 3) for n in range(2, 11)]
    o['s'] = {'P': mm(N['PC_PotAt'], 1), 'Q': mm(N['PC_PotRea'], 1), 'U': mm(N['PC_Ten'], 2, True), 'FP': mm(N['PC_FP'], 3), 'Pref': mm(N['CtrlPotAt_Ref'], 1, True), 'Uref': mm(N['CtrlTen_Ref'], 1, True),
              'Qped': [None if None in x else round(sum(x), 1) for x in zip(*q9)]}
    # valores no passo da linha do tempo (5 min), para o mostrador e a curva dizerem o mesmo número
    o['s5'] = {k: mm(t, c, pos)[::5] for k, t, c, pos in [('PC.P', N['PC_PotAt'], 1, False), ('PC.Q', N['PC_PotRea'], 1, False), ('PC.U', N['PC_Ten'], 1, True), ('PC.FP', N['PC_FP'], 3, False), ('PC.Pref', N['CtrlPotAt_Ref'], 1, True), ('PC.Uref', N['CtrlTen_Ref'], 1, True)]}
    for n in range(2, 11):
        u = 'M1' if n == 10 else 'M%d' % n
        for k, t in (('PP', 'PotAt'), ('Pref', 'PotAtRef'), ('Pmax', 'PotAtMax'), ('PQ', 'PotRea'), ('Qref', 'PotReaRef')): o['s5'][u + '.' + k] = mm(N['Park_%s'] % (n, t), 1)[::5]
    # ordens de potência: hora, de, para e segundos até o primeiro registro a menos de 2 % (ou 1 MW) do valor pedido
    R = [x for x in T[N['CtrlPotAt_Ref']]]; M = [x for x in T[N['PC_PotAt']] if x[1] is not None]; od = []
    for a, b in zip(R, R[1:]):
        if a[1] and b[1] and a[1] != b[1]: od.append([b[0], round(a[1], 1), round(b[1], 1), None])
    for i, x in enumerate(od):
        fim = min(x[0] + 600, od[i + 1][0] if i + 1 < len(od) else 86400)
        x[3] = next((t - x[0] for t, v in M if x[0] < t <= fim and abs(v - x[2]) <= max(1, .02 * x[2])), None)
    o['ordens'] = od
    return o
def main():
    sys.stdout.reconfigure(encoding='utf-8'); S = {}
    with ProcessPoolExecutor(min(7, os.cpu_count() or 2)) as p:
        for r in p.map(roda, [0, 3, 4, 5, 6, 8, 10, 2, 7, 9]): S.update(r)
    d = le('sg_disp_inv_dia.json'); i = d['dias'].index(DIA); inv = {k: v['d'][i] for k, v in d['inv'].items()}
    irr = {'M%d' % n: [] for n in range(1, 10)}
    for x in le('estacao_logger_30min.json')['serie']:
        if x['t'][:10] == DIA:
            for n in range(1, 10): irr['M%d' % n].append(x.get('e%d' % n))
    est = {x['u']: {k: x.get(k) for k in ('poa', 'ghi', 'ta', 'ta_max', 'ta_min', 'ur', 'tm_max', 'ws', 'ws_max', 'wd', 'chuva', 's1', 's2', 'bat')} for x in le('estacao_dia.json')['serie'] if x['d'] == DIA}
    P = posicoes(le('supervisorio_posicoes.json')); P['ate'] = DIA; o_modo(P)
    pos = {k.replace('SE_MRT.', '').replace('[', '').replace(']', ''): [v[1], v[0][:16]] for k, v in P['se'].items() if not re.match(r'SE_MRT\.(BC|BR|FH)\d\.', k)}
    REL = releituras(); o = {'sup': DIA, 'rg': REGRA, 's': S, 'inv': inv, 'irr': irr, 'est': est, 'pos': pos, 'rel': REL}
    o['ip'], o['it'], o['il'], o['ies'], o['ifa'], cv = inversores(); o['evt'], o['evtot'], o['evrot'] = eventos(cv, REL)
    for k in [k for k in S if re.match(r'M\d\.\d\.T2$', k)]:      # enrolamento mais de 40 °C acima do óleo não é leitura (os sensores bons ficam até 30 °C)
        S[k] = [x if x is not None and y is not None and x - y <= 40 else None for x, y in zip(S[k], S[k[:-1] + '1'])]
    cha = {}                                                 # chaves do eletrocentro: 'ATUADO' é a posição fechada (conferido com as fotos das telas)
    for k, v in P['uf'].items():
        m = re.match(r'MRT(\d\d) TS(\d) STATUS (SEC \d|DJ|QFA|QFB)', k); t = re.match(r'MRT(\d\d) TS(\d) STATUS CHAVE ATERRAMENTO SEC (\d)', k); z = ['aberto' if v[1].startswith('ABERT') else 'fechado', v[0][:16]]
        if t: cha.setdefault(usina(t[1]) + '.' + t[2], {})['E' + t[3]] = ['fechado' if re.match('FECH|ATUADO', v[1]) else 'aberto', z[1]]
        if m and 'ATERR' not in k: cha.setdefault(usina(m[1]) + '.' + m[2], {})[m[3].replace('SEC ', 'S')] = z
    o['cha'] = cha; o['est10'] = {'M%d' % n: estacao(n) for n in range(1, 10)}; o['ppc'] = ppc(); o['ppc']['modo'] = P.get('modo', [None, None])[1]
    for n, j in (('supervisorio_dia.json', o), ('supervisorio_posicoes.json', P)): json.dump(j, open(os.path.join(SAI, n), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    print(DIA, len(S), 'séries;', len(inv), 'inversores;', len(pos), 'posições;', len(o['evt']), 'eventos;', len(o['ppc']['ordens']), 'ordens; releituras', [r[2] for r in REL])
if __name__ == '__main__': main()
