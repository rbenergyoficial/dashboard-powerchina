# -*- coding: utf-8 -*-
"""SIGO · Dados · Downloads: a planilha pronta "Inversores e fusíveis" do Conjunto Fotovoltaico Mauriti, em PT, EN e 中文,
e a versão em HTML de cada uma.

Uso:  python monta_planilha.py                      lê o blob acervo/inversores.json (contêiner `dados`) e grava saida/ (3 planilhas,
                                                    3 HTML, 3 PDF, o resumo em JSON e o manifesto)
      python monta_planilha.py origem.json pasta    o mesmo, com o arquivo do SIGO (JSON ou gzip) e a pasta de saída dados (ensaio)

Na nuvem (lote downloads-inversores-nuvem, 19/12/2026): o workflow downloads-inversores.yml do pipeline roda este gerador a cada
lançamento (o relógio confere a cada 5 min se o arquivo do SIGO mudou), com a origem, o registrador (SG_IDENT) e o catálogo dos lotes
(INV_LOTES) já baixados do contêiner, e o Chrome do executor. A rodada horária do notebook deixou de gerar estes arquivos.

Origem (lote downloads-inversores-sigo, 27/11/2026): desde a virada de 24/11 a troca de inversor e a entrada de fusível são lançadas só no
SIGO, que refaz o acervo/inversores.json a cada lançamento (BASE + META, versão 2.0). A planilha de controle do SharePoint parou de ser
preenchida; ler o arquivo do SIGO evita credencial de banco na rodada (a chave da conta é a mesma com que a rodada grava).

Três abas, no molde da planilha de controle da PowerChina (o desenho de antes da virada):
  Painel                  padrão Intrepid (logo, rótulo, título, filete, rodapé), página branca em grade fixa: indicadores em
                          dois grupos e 7 gráficos presos às células (nada desalinha), posições com mais de uma troca; base no pé
  Falhas e substituições  cada substituição de inversor: falha, condição, séries, fusíveis danificados e fases
  Estoque                 inversores novos e reparados; fusível NH (especificação, movimentos e saldo)
O HTML traz os mesmos números (cartões, gráficos em SVG, tabelas), sem script: abre em qualquer navegador.

Fontes (só dado com fonte; o que falta fica vazio com nota):
- lançamentos do SIGO: trocas de inversor (BASE.substituicoes), estoque por série (BASE.estoqueSerie), movimentos de fusível
  (BASE.fusiveisMov) e o resumo do almoxarifado (BASE.resumoAlmoxarifado), que serve de conferência;
- Sungrow: LST-5402 rev 10 (MVS7040-LV, 66 fusíveis) e LST-5401 rev 10 (MVS3520-LV, 33) · Bussmann 400NHG2S-900-H,
  alternativo Sinofuse RT331-2-Q5Z-400A 800V-T; LST-5405 rev 10, item 12 (reserva de 40); inversor SG350HX (DAT-5401);
- placa do parque: 1.155 inversores.

Os arquivos são FUNÇÃO DO DADO: a mesma origem dá os mesmos arquivos, byte a byte (sem data de hoje, sem carimbo de gravação),
para a tarefa do Acervo só enviar quando um lançamento muda. As fórmulas saem com o valor já calculado (abre certo em
qualquer leitor) e o Excel as recalcula ao abrir. Conferências contra a própria origem: aborta se uma falhar (o arquivo é o do SIGO,
inteiro pelo sha256 do META, contagens do META, números de troca únicos, fases = fusíveis, e os disponíveis e o saldo de fusíveis = o
resumo que o próprio SIGO publica).
"""
import collections
import csv
import datetime as dt
import base64
import gzip
import hashlib
import html
import importlib.util
import io
import json
import time
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

import openpyxl
from openpyxl.chart import AreaChart, BarChart, LineChart, Reference
from openpyxl.chart.axis import ChartLines
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.legend import LegendEntry
from openpyxl.chart.series import DataPoint
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.chart.text import RichText
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.line import LineProperties
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor, TwoCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils.units import pixels_to_EMU
from openpyxl.drawing.text import CharacterProperties, Font as DFont, Paragraph, ParagraphProperties
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.pagebreak import Break
from openpyxl.utils import get_column_letter

sys.stdout.reconfigure(encoding="utf-8")
AQUI = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- textos em PT, EN e 中文 (antes em textos.py; dentro do gerador
# porque a tarefa do Acervo copia e confere um arquivo só). T(texto, lg) PARA se faltar tradução.
TR = {
    # títulos e abas
    "Inversores e fusíveis · Conjunto Fotovoltaico Mauriti": ("Inverters and fuses · Mauriti Photovoltaic Complex", "逆变器与熔断器 · Mauriti 光伏电站群"),
    "Painel": ("Dashboard", "面板"),
    "Falhas e substituições": ("Failures and replacements", "故障与更换"),
    "Estoque": ("Stock", "库存"),
    "Falhas e substituições de inversores": ("Inverter failures and replacements", "逆变器故障与更换"),
    "Estoque de inversores e de fusíveis": ("Inverter and fuse stock", "逆变器与熔断器库存"),
    "Fonte: controle de falhas e substituições de inversores da PowerChina (SharePoint, pasta 09); fusível: listas de componentes da Sungrow.":
        ("Source: PowerChina inverter failure and replacement control (SharePoint, folder 09); fuse: Sungrow component lists.",
         "来源：PowerChina 逆变器故障与更换台账（SharePoint，文件夹 09）；熔断器：阳光电源（Sungrow）部件清单。"),
    "Último lançamento na origem": ("Last entry in the source", "源表最新记录"),
    "Linha laranja = fusível danificado. Use o filtro do cabeçalho.": ("Orange row = damaged fuse. Use the header filter.", "橙色行 = 熔断器损坏。可使用表头筛选。"),
    "Linha verde = disponível.": ("Green row = available.", "绿色行 = 可用。"),
    # cartões
    "Substituições": ("Replacements", "更换次数"),
    "desde jan/25": ("since Jan 2025", "自 2025 年 1 月起"),
    "Últimos 30 dias": ("Last 30 days", "近 30 天"),
    "substituições até o último lançamento": ("replacements up to the last entry", "截至最新记录的更换次数"),
    "Inversores novos": ("New inverters", "新逆变器"),
    "Inversores reparados": ("Repaired inverters", "维修后逆变器"),
    "disponíveis": ("available", "可用"),
    "Fusíveis danificados": ("Damaged fuses", "损坏熔断器"),
    "todo o histórico": ("full history", "全部历史"),
    "Fusíveis em estoque": ("Fuses in stock", "库存熔断器"),
    "reserva recomendada: {0}": ("recommended reserve: {0}", "建议备品：{0}"),
    "Fusíveis instalados": ("Installed fuses", "已安装熔断器"),
    "3 por inversor (L1, L2, L3)": ("3 per inverter (L1, L2, L3)", "每台逆变器 3 个（L1、L2、L3）"),
    "Inversores no parque": ("Inverters in the plant", "电站逆变器总数"),
    "Sungrow SG350HX": ("Sungrow SG350HX", "阳光电源 SG350HX"),
    # painéis
    "Substituições e fusíveis danificados por mês da falha": ("Replacements and damaged fuses by month of failure", "按故障月份统计的更换次数与损坏熔断器"),
    "Substituições por usina": ("Replacements by plant", "各电站更换次数"),
    "Fusíveis danificados por usina": ("Damaged fuses by plant", "各电站损坏熔断器"),
    "Tipos de falha · 10 códigos mais frequentes": ("Failure types · 10 most frequent codes", "故障类型 · 最常见的 10 个代码"),
    "Condição do inversor na falha": ("Inverter condition at failure", "故障时逆变器状况"),
    "Fusíveis danificados por fase": ("Damaged fuses by phase", "按相统计的损坏熔断器"),
    "Estoque de inversores · disponíveis e já usados": ("Inverter stock · available and already used", "逆变器库存 · 可用与已使用"),
    "Posições com mais de uma substituição": ("Positions replaced more than once", "多次更换的位置"),
    "Base dos gráficos (calculada da aba Falhas e substituições; não digitar)":
        ("Chart data (calculated from the Failures and replacements sheet; do not type)", "图表数据（由“故障与更换”工作表计算；请勿手动输入）"),
    # colunas
    "Item": ("Item", "序号"), "Mês": ("Month", "月份"), "Data da falha": ("Failure date", "故障日期"),
    "Data da substituição": ("Replacement date", "更换日期"), "Usina": ("Plant", "电站"), "Eletrocentro": ("Power station", "箱变"),
    "Inversor": ("Inverter", "逆变器"), "Código de falha": ("Fault code", "故障代码"), "Origem do código": ("Code source", "代码来源"),
    "Falha": ("Failure", "故障"), "Descrição da falha": ("Failure description", "故障描述"),
    "Condição do inversor": ("Inverter condition", "逆变器状况"), "Série retirado": ("Removed serial", "拆下序列号"),
    "Série instalado": ("Installed serial", "安装序列号"), "Instalado (novo ou reparado)": ("Installed (new or repaired)", "安装类型（新或维修）"),
    "Comissionado": ("Commissioned", "已调试"), "Fases atuadas": ("Phases tripped", "动作相"),
    "Fusível entra no saldo": ("Counts in fuse balance", "计入熔断器余额"), "Troca na posição": ("Replacement at position", "该位置更换次序"),
    "Chamado Sungrow": ("Sungrow ticket", "阳光电源工单"), "RNC": ("NCR", "不符合项报告"), "Total": ("Total", "合计"),
    "Posição": ("Position", "位置"), "1ª falha": ("1st failure", "首次故障"), "Última falha": ("Last failure", "最近故障"),
    "Dias entre as duas": ("Days between them", "间隔天数"), "Itens no controle": ("Items in the control", "台账序号"),
    "Série instalado hoje": ("Serial installed today", "当前安装序列号"), "Ocorrências": ("Occurrences", "次数"),
    "Ocorrências com fusível": ("Occurrences with fuse", "涉及熔断器次数"), "Código": ("Code", "代码"),
    "Tipo de falha": ("Failure type", "故障类型"), "Fase": ("Phase", "相"), "Disponíveis": ("Available", "可用"),
    "Usados": ("Used", "已使用"), "Quantidade": ("Quantity", "数量"), "Em estoque": ("In stock", "库存"),
    "Reserva recomendada": ("Recommended reserve", "建议备品"),
    "Nº": ("No.", "序号"), "Tipo": ("Type", "类型"), "Código do material": ("Material code", "物料编码"),
    "Número de série": ("Serial number", "序列号"), "Situação": ("Status", "状态"), "Ordem de uso": ("Order of use", "使用顺序"),
    "Instalado em": ("Installed at", "安装位置"), "Data da instalação": ("Installation date", "安装日期"),
    "Campo": ("Field", "项目"), "Valor": ("Value", "值"), "Fonte": ("Source", "来源"), "Indicador": ("Indicator", "指标"),
    "Como se obtém": ("How it is obtained", "计算方式"), "Data": ("Date", "日期"), "Movimento": ("Movement", "变动"),
    "Observação (da origem)": ("Note (from the source)", "备注（源表原文）"),
    # valores
    "Novo": ("New", "新"), "Reparado": ("Repaired", "维修后"), "Disponível": ("Available", "可用"), "Usado": ("Used", "已使用"),
    "Sim": ("Yes", "是"), "Não": ("No", "否"), "Não se aplica": ("Not applicable", "不适用"), "Sem código": ("No code", "无代码"),
    "Não · 1ª troca": ("No · 1st replacement", "否 · 第 1 次更换"), "Sim · 2ª troca": ("Yes · 2nd replacement", "是 · 第 2 次更换"),
    "Sim · 3ª troca": ("Yes · 3rd replacement", "是 · 第 3 次更换"),
    "Base inicial": ("Initial base", "初始基数"), "Recebimento": ("Receipt", "到货"), "Ajuste de inventário": ("Inventory adjustment", "盘点调整"),
    "Reportado": ("Reported", "上报"), "Inferido": ("Inferred", "推断"),
    "Carbonizado": ("Carbonized", "碳化"), "Inflado": ("Inflated", "鼓胀"), "Superaquecimento": ("Overheating", "过热"),
    "Módulo interno": ("Internal module", "内部模块"), "Leitura de MPPT": ("MPPT reading", "MPPT 读数"),
    "Comunicação": ("Communication", "通讯"), "Ventilação": ("Ventilation", "散热风扇"),
    "Placa ou componente danificado": ("Damaged board or component", "电路板或部件损坏"),
    "Anomalia de operação": ("Operation anomaly", "运行异常"), "Outras": ("Other", "其他"), "Sem descrição": ("No description", "无描述"),
    # nomes de falha (a origem traz PT / EN; a 中文 é daqui)
    "Falha do sistema": ("System fault", "系统故障"), "Alarme do sistema": ("System alarm", "系统告警"),
    "Alarme de condições anormais de entrada": ("Abnormal input conditions alarm", "输入条件异常告警"),
    "Rede anormal": ("Abnormal grid", "电网异常"), "Ilhamento": ("Islanding", "孤岛"), "Conexão reversa": ("Reverse connection", "反接"),
    "Corrente reversa": ("Reverse current", "反向电流"), "Baixa resistência de isolação": ("Low insulation resistance", "绝缘阻抗低"),
    "Sobretensão da rede": ("Grid overvoltage", "电网过压"),
    "Alarme de comunicação paralela do inverso": ("Inverter parallel communication alarm", "逆变器并联通讯告警"),
    "Alarme de comunicação paralela do inversor": ("Inverter parallel communication alarm", "逆变器并联通讯告警"),
    "Código fora da lista do manual": ("Code not in the manual list", "代码不在手册列表中"), "sem nome": ("no name", "无名称"),
    # estoque e fusível
    "Inversores Sungrow SG350HX": ("Sungrow SG350HX inverters", "阳光电源 SG350HX 逆变器"),
    "Fusível NH do inversor": ("Inverter NH fuse", "逆变器 NH 熔断器"),
    "Movimentos de estoque": ("Stock movements", "库存变动"),
    "Fabricante e designação": ("Manufacturer and designation", "制造商与型号"),
    "Alternativo aceito": ("Accepted alternative", "可替代型号"),
    "Tamanho · corrente · tensão": ("Size · current · voltage", "规格 · 电流 · 电压"),
    "Onde fica": ("Location", "安装位置"), "Fases": ("Phases", "相"),
    "Código no almoxarifado": ("Warehouse code", "仓库编码"),
    "Painel de baixa tensão do skid, na saída de cada inversor (junto da seccionadora QS)":
        ("Skid low-voltage panel, at each inverter output (next to the QS disconnector)", "箱变低压柜内，每台逆变器出线处（隔离开关 QS 旁）"),
    "L1, L2 e L3 · 3 por inversor": ("L1, L2 and L3 · 3 per inverter", "L1、L2、L3 · 每台逆变器 3 个"),
    "Sungrow LST-5401 e LST-5402 rev 10": ("Sungrow LST-5401 and LST-5402 rev 10", "阳光电源 LST-5401 与 LST-5402 第 10 版"),
    "Designação do fabricante": ("Manufacturer designation", "制造商型号"),
    "66 no skid MVS7040-LV (22 inversores); 33 no MVS3520-LV (11)":
        ("66 in the MVS7040-LV skid (22 inverters); 33 in the MVS3520-LV (11)", "MVS7040-LV 箱变 66 个（22 台逆变器）；MVS3520-LV 33 个（11 台）"),
    "Sem código na origem (pendente)": ("No code in the source (pending)", "源表无编码（待补）"),
    "Instalados no parque": ("Installed in the plant", "电站已安装"),
    "{0} inversores × 3 fases": ("{0} inverters × 3 phases", "{0} 台逆变器 × 3 相"),
    "Recebidos (entradas e ajustes)": ("Received (receipts and adjustments)", "已收（到货与调整）"),
    "Movimentos abaixo": ("Movements below", "见下方变动"),
    "Consumidos desde o item {0}": ("Used since item {0}", "自序号 {0} 起消耗"),
    "Critério do saldo na origem (base inicial de 18/08/2026)": ("Balance rule in the source (initial base on 18/08/2026)", "源表余额规则（初始基数日期 2026-08-18）"),
    "Disponíveis em estoque": ("Available in stock", "库存可用"), "Recebidos − consumidos": ("Received − used", "已收 − 已消耗"),
    "Sungrow LST-5405 rev 10, item 12": ("Sungrow LST-5405 rev 10, item 12", "阳光电源 LST-5405 第 10 版，第 12 项"),
    "Diferença para a recomendada": ("Difference to the recommended", "与建议值之差"),
    "Negativo = abaixo da recomendada": ("Negative = below the recommended", "负数 = 低于建议值"),
    "Danificados (todo o histórico)": ("Damaged (full history)", "损坏（全部历史）"),
    "Aba Falhas e substituições": ("Failures and replacements sheet", "“故障与更换”工作表"),
    # notas
    "Reparado = inversor que voltou do conserto da Sungrow. Ordem de uso = sequência da lista de disponíveis da origem. \"Instalado em\" vem do série instalado registrado em cada substituição.":
        ("Repaired = inverter returned from Sungrow repair. Order of use = sequence of the source's available list. \"Installed at\" comes from the installed serial recorded in each replacement.",
         "维修后 = 经阳光电源维修返回的逆变器。使用顺序 = 源表可用清单的顺序。“安装位置”来自每次更换记录的安装序列号。"),
    "Condição do inversor = agrupamento da descrição da falha por palavra-chave. Mauriti 1 aparece como M10 na planilha de campo. \"Fusível entra no saldo\" segue o critério da origem (item {0} em diante).":
        ("Inverter condition = failure description grouped by keyword. Mauriti 1 appears as M10 in the field sheet. \"Counts in fuse balance\" follows the source rule (item {0} onwards).",
         "逆变器状况 = 按关键词归类的故障描述。现场表格中 Mauriti 1 记为 M10。“计入熔断器余额”遵循源表规则（序号 {0} 及以后）。"),
    "Responsável pelo serviço": ("Responsible for the service", "服务责任方"),
    "EPC": ("EPC", "EPC"), "O&M Intrepid": ("Intrepid O&M", "Intrepid 运维"),
    "Responsável pelo serviço = EPC nas trocas até {0}; O&M Intrepid a partir de {1} (data da substituição).":
        ("Responsible for the service = EPC for replacements up to {0}; Intrepid O&M from {1} (replacement date).",
         "服务责任方 = {0} 及以前的更换为 EPC；自 {1} 起为 Intrepid 运维（以更换日期为准）。"),
    "Mauriti 1 aparece como M10 na planilha de campo. \"Fusível entra no saldo\" segue o critério da origem (item {0} em diante).":
        ("Mauriti 1 appears as M10 in the field sheet. \"Counts in fuse balance\" follows the source rule (item {0} onwards).",
         "现场表格中 Mauriti 1 记为 M10。“计入熔断器余额”遵循源表规则（序号 {0} 及以后）。"),
    "A descrição da falha e a observação dos movimentos são o texto livre da origem: saem em inglês quando a origem traz a versão em inglês e, nos demais casos, como foram lançados.":
        ("The failure description and the movement notes are the source's free text: they appear in English when the source has the English version and, otherwise, as entered.",
         "故障描述与库存变动备注为源表自由文本：源表有英文版本时显示英文，否则按原始录入显示。"),
    "Notas: tipo de falha = código e nome do manual Sungrow registrados na origem (\"sem código\" = a origem não registrou). Condição = agrupamento da descrição por palavra-chave. Mês = mês da falha. Fusível: Bussmann 400NHG2S-900-H, NH 2, 400 A, 900 V, um por fase em cada inversor (Sungrow LST-5401 e LST-5402); reserva recomendada de 40 (LST-5405).":
        ("Notes: failure type = Sungrow manual code and name recorded in the source (\"no code\" = not recorded). Condition = description grouped by keyword. Month = month of failure. Fuse: Bussmann 400NHG2S-900-H, NH 2, 400 A, 900 V, one per phase in each inverter (Sungrow LST-5401 and LST-5402); recommended reserve of 40 (LST-5405).",
         "说明：故障类型 = 源表记录的阳光电源手册代码与名称（“无代码” = 未记录）。状况 = 按关键词归类的描述。月份 = 故障月份。熔断器：Bussmann 400NHG2S-900-H，NH 2，400 A，900 V，每台逆变器每相一个（阳光电源 LST-5401 与 LST-5402）；建议备品 40 个（LST-5405）。"),
    # HTML
    "Versão em HTML da planilha de inversores e fusíveis": ("HTML version of the inverter and fuse spreadsheet", "逆变器与熔断器表格的 HTML 版本"),
    "Mostrar as {0} substituições": ("Show the {0} replacements", "显示全部 {0} 次更换"),
    "Mostrar a lista de inversores ({0})": ("Show the inverter list ({0})", "显示逆变器清单（{0}）"),
    "Inversores": ("Inverters", "逆变器"), "Fusíveis": ("Fuses", "熔断器"),
    # versão 4 (padrão Intrepid)
    "Lançamentos até {0}": ("Entries up to {0}", "记录截至 {0}"),
    "Relatório de inversores e fusíveis": ("Inverter and fuse report", "逆变器与熔断器报告"),
    "Falhas, substituições e estoque de inversores e fusíveis": ("Inverter and fuse failures, replacements and stock", "逆变器与熔断器的故障、更换与库存"),
    "Intrepid Participações S.A. — Complexo Fotovoltaico Mauriti": ("Intrepid Participações S.A. — Mauriti Photovoltaic Complex", "Intrepid Participações S.A. — Mauriti 光伏电站群"),
    "Página &P de &N": ("Page &P of &N", "第 &P 页，共 &N 页"),
    "Linha destacada = fusível danificado. Use o filtro do cabeçalho.": ("Highlighted row = damaged fuse. Use the header filter.", "高亮行 = 熔断器损坏。可使用表头筛选。"),
    "Linha destacada = disponível.": ("Highlighted row = available.", "高亮行 = 可用。"),
    "até o último lançamento": ("up to the last entry", "截至最新记录"),
    "Disponíveis para troca": ("Available for replacement", "可用于更换"),
    "disponíveis em estoque": ("available in stock", "库存可用"),
    "Fusíveis recebidos": ("Fuses received", "已收熔断器"),
    "Idioma": ("Language", "语言"),
    "Baixar PDF": ("Download PDF", "下载 PDF"),
    "Rótulo": ("Label", "标签"),
    "Tema": ("Theme", "主题"), "Claro": ("Light", "浅色"), "Escuro": ("Dark", "深色"),
    "Tema claro": ("Light theme", "浅色主题"), "Tema escuro": ("Dark theme", "深色主题"),
    # a faixa de indicadores do HTML e do PDF: o nome do grupo já diz "inversores" ou "fusíveis", o rótulo cabe numa linha
    "No parque": ("In the plant", "电站在装"), "Novos": ("New", "新机"), "Reparados": ("Repaired", "维修机"),
    "Instalados": ("Installed", "在装"), "Danificados": ("Damaged", "损坏"), "Recebidos": ("Received", "已收"),
    "Reserva": ("Reserve", "备品"), "em estoque": ("in stock", "库存"), "inversores substituídos": ("inverters replaced", "台逆变器更换"),
    "3 por inversor": ("3 per inverter", "每台逆变器 3 个"), "desde 18/08/2026": ("since 18/08/2026", "自 2026-08-18 起"),
    # no HTML e no PDF, "substituições" diz de quê (humano, 20/11/2026: "não está claro o que")
    "Substituições de inversores": ("Inverter replacements", "逆变器更换次数"),
    "Substituições de inversores e fusíveis danificados por mês da falha": ("Inverter replacements and damaged fuses by month of failure", "按故障月份统计的逆变器更换次数与损坏熔断器"),
    "Substituições de inversores por usina": ("Inverter replacements by plant", "各电站逆变器更换次数"),
    "recomendada (LST-5405)": ("recommended (LST-5405)", "建议值（LST-5405）"),
    "entradas e ajustes desde 18/08/2026": ("receipts and adjustments since 18/08/2026", "自 2026-08-18 起的到货与调整"),
    "{0} novos · {1} reparados": ("{0} new · {1} repaired", "新 {0} 台 · 维修后 {1} 台"),
    "{0} abaixo da reserva recomendada": ("{0} below the recommended reserve", "低于建议备品 {0} 个"),
    "dentro da reserva recomendada": ("within the recommended reserve", "符合建议备品"),
    "Sungrow LST-5405, item 12": ("Sungrow LST-5405, item 12", "阳光电源 LST-5405，第 12 项"),
    "Garantia": ("Warranty", "质保"), "de {0} para troca": ("of {0} for replacement", "共 {0} 台可更换"),
    "Disponíveis para troca em garantia: {0} de {1} ({2}, chegada {3}; {4} já instaladas)":
        ("Available for warranty replacement: {0} of {1} ({2}, arrived {3}; {4} already installed)",
         "可用于质保更换：{0} / {1}（{2}，{3} 到货；已安装 {4} 台）"),
}


def T(s, lg, *args):
    if s is None:
        return None
    if lg == "pt":
        out = s
    else:
        if s not in TR:
            raise KeyError("sem tradução: %r" % s)
        out = TR[s][0 if lg == "en" else 1]
    return out.format(*args) if args else out


MESES = {"pt": ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
         "en": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]}


def mes(d, lg):
    if lg == "zh":
        return "%d年%d月" % (d.year % 100, d.month)
    return ("%s/%02d" if lg == "pt" else "%s %02d") % (MESES[lg][d.month - 1], d.year % 100)


def data_txt(d, lg):
    if d is None:
        return ""
    return d.strftime("%Y-%m-%d") if lg == "zh" else d.strftime("%d/%m/%Y")


PLAT = os.path.join(os.path.expanduser("~"), "OneDrive - rbenergy.com.br", "PWC", "PWC_Docs", "Plataforma_Mauriti", "_pipeline")
LANGS = ("pt", "en", "zh")
BASE_NOME = "Inversores_Fusiveis_Mauriti"   # sem o "_e_" (humano, 19/11/2026)
SUF = {"pt": "", "en": "_EN", "zh": "_ZH"}
ITEM_INI_SALDO = 166      # critério da origem: o saldo de fusíveis desconta o consumo a partir do item 166
# responsável pelo serviço de cada troca (humano, 21/12/2026: "por data de corte", "18/08/2026"): a origem não registra quem fez a troca;
# pela data da substituição, até 17/08/2026 a EPC, a partir de 18/08/2026 a O&M Intrepid
CORTE_OM = dt.date(2026, 8, 18)
INVERSORES = 1155         # placa do parque
FUS_POR_INV = 3           # LST-5402: 66 fusíveis / 22 seccionadoras; LST-5401: 33 / 11
RESERVA_FUS = 40          # LST-5405 rev 10, item 12 (saiu dos cartões em 20/12/2026; fica na aba Estoque e na tabela do HTML)
MARGEM_P = 48             # largura (caracteres) da coluna A do Painel: centraliza B..W numa janela de 1.920 px

# cores: a paleta dos documentos gerenciais (apresentações Iqony/MBRF): página branca, marinho nos títulos, uma cor por série;
# cor de estado só onde o título a explica (o estoque de fusíveis abaixo da reserva recomendada da LST-5405)
MARINHO, RUBRICA, TINTA2, BORDA_C, CLARO, GRADE = "0F2A4A", "004CA0", "5B6778", "D5DBE3", "F2F5F9", "E3E7ED"
AZUL, VERDE, CINZA_S = "1F6FB2", "2E9E84", "A9B4C2"
# gráficos no estilo do SIGO: as cores do aurora.json (hex_claro das usinas, porque a página é clara)
COMPLEXO, ATENCAO, OK_SIGO, NEUTRO = "B85137", "FF8A3D", "43966B", "8A93A3"
COR_USINA = {1: "B6056C", 2: "A58C03", 3: "22907C", 4: "4E5435", 5: "AB43D0", 6: "B08374", 7: "9E84A6", 8: "7453FE", 9: "049AA4"}
SERIES_SIGO = {COMPLEXO, ATENCAO, OK_SIGO, NEUTRO} | set(COR_USINA.values())
MONO = "Consolas"     # o eixo do SIGO é mono (IBM Plex Mono na tela; Consolas é a mono do Office)
AMBAR = "B26B00"
REALCE, REALCE_OK = "FFF4E5", "EAF5EF"


CONTA, CONT, BLOB = "rbenergydata", "dados", "acervo/inversores.json"   # o arquivo que o SIGO refaz a cada lançamento
RE_FASES = re.compile(r"^L[123](/L[123]){0,2}$")


def aborta(msg):
    raise SystemExit("ABORTADO: " + msg)


def baixa_blob(nome=None):
    """o acervo/inversores.json do contêiner `dados` (ou outro blob dele, por nome), com a chave da conta (a mesma com que a rodada do
    Acervo grava)"""
    from azure.storage.blob import ContainerClient
    az = shutil.which("az") or shutil.which("az.cmd")
    if not az:
        aborta("o az não está instalado neste computador")
    r = subprocess.run([az, "storage", "account", "keys", "list", "-n", CONTA, "--query", "[0].value", "-o", "tsv"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    chave = (r.stdout or "").strip()
    if r.returncode != 0 or not chave:
        aborta("chave da conta não obtida (az storage account keys list): %s" % ((r.stderr or "?").strip().splitlines() or ["?"])[-1][:200])
    cc = ContainerClient("https://%s.blob.core.windows.net" % CONTA, CONT, credential=chave, connection_timeout=30, read_timeout=120)
    return cc.download_blob(nome or BLOB).readall()


def le_sigo(b):
    try:
        if b[:2] == b"\x1f\x8b":
            b = gzip.decompress(b)
        return json.loads(b.decode("utf-8"))
    except (ValueError, EOFError, OSError):
        aborta("o arquivo do SIGO veio ilegível ou incompleto (%d bytes)" % len(b))


def sha16_js(base):
    """o sha256 que o SIGO grava no META: JSON.stringify da BASE antes de receber o `meta`, na ordem das chaves"""
    b = {k: v for k, v in base.items() if k != "meta"}
    return hashlib.sha256(json.dumps(b, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]


ORIGEM = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else None
SAIDA_DIR = sys.argv[2] if len(sys.argv) > 2 else os.path.join(AQUI, "saida")


class Fx(str):
    """Fórmula com o valor já calculado: a célula leva a fórmula e o valor entra no arquivo como resultado guardado."""
    def __new__(cls, formula, valor):
        o = str.__new__(cls, formula)
        o.v = valor
        return o


def num_usina(spv):
    s = str(spv).strip().upper()
    return 1 if s == "M10" else int(s[1:])          # a planilha de campo chama Mauriti 1 de M10


def num(s, pref):
    return int(str(s).strip().upper().replace(pref, ""))


def data(v):
    """data do SIGO ("2026-11-27"); vazio = None; qualquer outra coisa aborta"""
    if v in (None, ""):
        return None
    if not (isinstance(v, str) and re.match(r"^\d{4}-\d{2}-\d{2}$", v)):
        aborta("data ilegível no arquivo do SIGO: %r" % (v,))
    return dt.date.fromisoformat(v)


def txt(v):
    return None if v in (None, "") else str(v).strip()


def bi(v):
    """Texto bilíngue da origem ("Inflado / Inflated") -> (pt, en); en = None quando a origem só traz um idioma."""
    s = txt(v)
    if not s:
        return None, None
    if " / " in s:
        a, b = s.split(" / ", 1)
        return a.strip(), b.strip()
    return s, None


# condição física do inversor, agrupada pela descrição da falha (palavras-chave; a ordem decide)
CONDICAO = [("Carbonizado", r"carboniz|queimad"), ("Inflado", r"inflad|insufl|estufad"),
            ("Superaquecimento", r"superaqu?e?cimento|superaquec|overheat|temperatura"),
            ("Módulo interno", r"m[óo]dulo interno|internal module"), ("Leitura de MPPT", r"mppt"),
            ("Comunicação", r"comunica"), ("Ventilação", r"ventilador|exaust"),
            ("Placa ou componente danificado", r"placa|chave|dps|fia[çc][ãa]o|boost|danificad"),
            ("Anomalia de operação", r"anomalia|anormalidade|anomaly")]


def condicao(desc):
    s = (desc or "").lower()
    for nome, rx in CONDICAO:
        if re.search(rx, s):
            return nome
    return "Outras" if s else "Sem descrição"


# ================================================================ leitura da origem (uma vez): o arquivo do SIGO
J = le_sigo(open(ORIGEM, "rb").read() if ORIGEM else baixa_blob())
if not (isinstance(J, dict) and isinstance(J.get("BASE"), dict) and isinstance(J.get("META"), dict)):
    aborta("o arquivo não tem BASE e META")
BS, MT = J["BASE"], J["META"]
if not str(MT.get("origem", "")).startswith("SIGO"):
    aborta("o arquivo não é o que o SIGO refaz (origem: %r); a planilha de controle parou em 24/11" % MT.get("origem"))
if MT.get("versao") != "2.0":
    aborta("versão do arquivo do SIGO %r (este gerador lê a 2.0)" % MT.get("versao"))
if sha16_js(BS) != MT.get("sha256_16"):
    aborta("o sha256 da BASE não confere com o META (%s × %s): arquivo cortado ou editado" % (sha16_js(BS), MT.get("sha256_16")))
ES0 = BS.get("estoqueSerie") or {}
if not (isinstance(BS.get("substituicoes"), list) and isinstance(ES0.get("novos"), list) and isinstance(ES0.get("reparados"), list)
        and isinstance(BS.get("fusiveisMov"), list) and isinstance(BS.get("resumoAlmoxarifado"), dict)):
    aborta("o arquivo do SIGO não traz trocas, estoque por série, movimentos de fusível e resumo do almoxarifado")
LN = MT.get("linhas") or {}
for chave, lista in (("substituicoes", BS["substituicoes"]), ("estoqueNovos", ES0["novos"]), ("estoqueReparados", ES0["reparados"])):
    if len(lista) != LN.get(chave):
        aborta("%s: %d na lista × %r no META" % (chave, len(lista), LN.get(chave)))
if (BS.get("escopo") or {}).get("inversoresPlanta") != INVERSORES:
    aborta("inversores da planta: %r no SIGO × %d na placa" % ((BS.get("escopo") or {}).get("inversoresPlanta"), INVERSORES))
NUMS = [s.get("item") for s in BS["substituicoes"]]
if not all(isinstance(n, int) and not isinstance(n, bool) for n in NUMS) or len(set(NUMS)) != len(NUMS):
    aborta("número de troca repetido ou ilegível")
ocorr = []
for s in sorted(BS["substituicoes"], key=lambda x: x["item"]):
    q = s.get("fusiveisDanificados") or 0
    if not isinstance(q, int) or isinstance(q, bool) or not 0 <= q <= 3:
        aborta("troca %s: quantidade de fusíveis ilegível (%r)" % (s["item"], q))
    fz = str(s.get("fases") or "").replace(" ", "")
    if q and not (RE_FASES.match(fz) and len(set(fz.split("/"))) == q == len(fz.split("/"))):
        aborta("troca %s: %d fusíveis com fases %r" % (s["item"], q, s.get("fases")))
    nome_pt, nome_en = bi(s.get("nomeFalha"))
    if nome_pt == "CODE NOT IN FAULT_CODES":
        nome_pt, nome_en = "Código fora da lista do manual", None
    desc_pt, desc_en = bi(s.get("descricaoFalha"))
    orig_pt, _ = bi(s.get("origemCodigo"))
    c = s.get("codigo")
    o = dict(item=s["item"], u=num_usina(s.get("parque")), ts=num(s.get("ts"), "TS"), inv=num(s.get("inv"), "INV"),
             cod=c if isinstance(c, int) and not isinstance(c, bool) else txt(c), origem=orig_pt, nome=nome_pt, nome_en=nome_en,
             desc=desc_pt, desc_en=desc_en, data=data(s.get("data")), sn_ret=txt(s.get("sn")), data_sub=data(s.get("dataSubstituicao")),
             qtd=q, fases=fz.split("/") if q else [], chamado=txt(s.get("chamado")), rnc=txt(s.get("rnc")),
             sn_inst=txt(s.get("markup")), tipo={"New": "Novo", "Repaired": "Reparado"}.get(txt(s.get("origem")), txt(s.get("origem"))),
             comiss={"Yes": "Sim", "No": "Não", "NOT APPLICABLE": "Não se aplica"}.get(txt(s.get("comissionado")), txt(s.get("comissionado"))),
             repet=txt(s.get("jaSubstituido")))
    assert len(o["fases"]) == q and set(o["fases"]) <= {"L1", "L2", "L3"}, (o["item"], r[12], q)
    assert 1 <= o["u"] <= 9 and 1 <= o["ts"] <= 8 and 1 <= o["inv"] <= 22, (o["item"], r[1], r[2], r[3])
    o["cond"] = condicao(o["desc"])
    _d = o["data_sub"] or o["data"]
    o["resp"] = None if _d is None else ("O&M Intrepid" if _d >= CORTE_OM else "EPC")
    o["codk"] = o["cod"] if o["cod"] is not None else "Sem código"
    o["dref"] = o["data"] or o["data_sub"]
    o["mes"] = dt.date(o["dref"].year, o["dref"].month, 1) if o["dref"] else None
    o["pos"] = "M%d · TS%d · INV%02d" % (o["u"], o["ts"], o["inv"])
    ocorr.append(o)

novos = [dict(cod=txt(x.get("codigo")), sn=txt(x.get("serie")), sit=txt(x.get("situacao")), ordem=x.get("ordem"))
         for x in ES0["novos"] if txt(x.get("serie"))]
reparados = [dict(sn=txt(x.get("serie")), sit=txt(x.get("situacao")), ordem=x.get("ordem")) for x in ES0["reparados"] if txt(x.get("serie"))]
entradas = []
for x in BS["fusiveisMov"]:
    d, q, tp = data(x.get("data")), x.get("qtd"), x.get("tipo")
    if d is None or not isinstance(q, int) or isinstance(q, bool) or q == 0 or tp not in ("entrada", "ajuste") or (tp == "entrada" and q < 0):
        aborta("movimento de fusível ilegível: %r" % (x,))
    entradas.append(dict(data=d, qtd=q, obs=txt(x.get("obs"))))

por_pos = collections.defaultdict(list)
for o in ocorr:
    por_pos[(o["u"], o["ts"], o["inv"])].append(o)
repet = sorted([sorted(v, key=lambda x: x["item"]) for v in por_pos.values() if len(v) > 1],
               key=lambda v: (-len(v), v[0]["item"]))
# posições que o SIGO marcou como 2ª troca ou mais (o servidor calcula a marca no lançamento)
n_sigo_rep = len({(o["u"], o["ts"], o["inv"]) for o in ocorr if (o["repet"] or "").startswith("Sim")})
RA = BS["resumoAlmoxarifado"]

T_SUB, T_FUS = len(ocorr), sum(o["qtd"] for o in ocorr)
T_CONS = sum(o["qtd"] for o in ocorr if o["item"] >= ITEM_INI_SALDO)
T_REC = sum(e["qtd"] for e in entradas)
N_NOVO_D = sum(1 for x in novos if x["sit"] == "DISPONIVEL")
N_REP_D = sum(1 for x in reparados if x["sit"] == "DISPONIVEL")
CONF = [("substituições", T_SUB, LN.get("substituicoes")),
        ("saldo de fusíveis", T_REC - T_CONS, RA.get("fusiveis")), ("novos disponíveis", N_NOVO_D, RA.get("novos")),
        ("reparados disponíveis", N_REP_D, RA.get("reparados")),
        ("posições com mais de uma troca", len(repet), n_sigo_rep)]
for nome, nosso, deles in CONF:
    assert deles is not None and nosso == int(deles), "ABORTADO: %s = %s na extração e %s na origem" % (nome, nosso, deles)
    print("ok  %-30s %s" % (nome, nosso))
inst = {o["sn_inst"]: o for o in ocorr if o["sn_inst"]}

# 🔴 DISPONÍVEIS PARA TROCA EM GARANTIA (lote inversores-relatorio-garantia, 17/12/2026; humano: "implemente também nas informações os
#    que estão disponiveis para troca em garantia"). A MESMA regra da tela Inversores (inversores-versao-lote e -campanha-registrador):
#    o lote do catálogo com chegada mais recente; instalada = série que entrou por troca lançada no SIGO (Série instalado) OU que o
#    registrador lê numa posição (sg_ident.json, ident[sn].pos) OU vê sem posição definida (sem_posicao); disponível = do lote e não
#    instalada. Sem catálogo, o número não sai (a faixa volta aos cinco). Sem o registrador, conta só as trocas, como a tela, e diz no log.
#    Ensaio: SG_IDENT=<arquivo> lê o registrador de um arquivo; com origem local e sem SG_IDENT, só as trocas.
CATALOGO = os.environ.get("INV_LOTES") or os.path.join(AQUI, "inv_lotes.json")   # downloads-inversores-nuvem: na nuvem, o do contêiner


def le_ident():
    arq = os.environ.get("SG_IDENT")
    try:
        b = open(arq, "rb").read() if arq else (None if ORIGEM else baixa_blob("sg_ident.json"))
        if b is None:
            return None
        j = json.loads((gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b).decode("utf-8"))
        return j if isinstance(j, dict) and isinstance(j.get("ident"), dict) else None
    except (OSError, ValueError, EOFError, SystemExit) as x:
        print("aviso: registrador (sg_ident.json) ilegível, a garantia conta só as trocas: %s" % str(x)[:160])
        return None


GAR = None
try:
    CAT = json.load(io.open(CATALOGO, encoding="utf-8"))
except (OSError, ValueError):
    CAT = None
    print("aviso: sem o catálogo dos lotes (inv_lotes.json): a garantia não sai")
LOTES_CH = [l for l in ((CAT or {}).get("lotes") or []) if isinstance(l, dict) and l.get("chegada") and l.get("series")]
if LOTES_CH:
    L0 = max(LOTES_CH, key=lambda l: l["chegada"])
    ID0 = le_ident()
    NA_TROCA = {str(s.get("markup")).strip() for s in BS["substituicoes"] if s.get("markup")}
    SEMPOS = {x.get("sn") for x in ((ID0 or {}).get("sem_posicao") or []) if isinstance(x, dict)}
    VE = lambda sn: bool(((ID0 or {}).get("ident") or {}).get(sn, {}).get("pos")) if ID0 else False
    N_GI = sum(1 for sn in L0["series"] if sn in NA_TROCA or VE(sn) or sn in SEMPOS)
    GAR = {"versao": L0["versao"], "chegada": dt.date.fromisoformat(L0["chegada"]), "total": len(L0["series"]), "inst": N_GI,
           "livres": len(L0["series"]) - N_GI, "registrador": ID0 is not None}
    print("ok  %-30s %d de %d (%s; %d instaladas; registrador %s)" % ("garantia", GAR["livres"], GAR["total"], GAR["versao"], N_GI,
                                                              "lido" if ID0 is not None else "AUSENTE: só as trocas"))
REF = max([d for o in ocorr for d in (o["data"], o["data_sub"]) if d] + [e["data"] for e in entradas if e["data"]])
U30 = sum(1 for o in ocorr if o["data_sub"] and o["data_sub"] >= REF - dt.timedelta(days=30))

# agregados (os mesmos na planilha, no HTML e no resumo)
SIT = {"DISPONIVEL": "Disponível", "USADO": "Usado"}
LISTA = [("Novo", x["cod"], x) for x in novos] + [("Reparado", None, x) for x in reparados]
LISTA.sort(key=lambda t: (SIT.get(t[2]["sit"]) != "Disponível", t[0] != "Novo",
                          t[2]["ordem"] if isinstance(t[2]["ordem"], (int, float)) else 999, t[2]["sn"]))
QT = {(t, s): sum(1 for (tp, _, x) in LISTA if tp == t and SIT.get(x["sit"], x["sit"]) == s)
      for t in ("Novo", "Reparado") for s in ("Disponível", "Usado")}
assert QT[("Novo", "Disponível")] == N_NOVO_D and QT[("Reparado", "Disponível")] == N_REP_D
MESES_L = []
y, m = min(o["mes"] for o in ocorr if o["mes"]).year, min(o["mes"] for o in ocorr if o["mes"]).month
while dt.date(y, m, 1) <= dt.date(REF.year, REF.month, 1):
    MESES_L.append(dt.date(y, m, 1))
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)
POR_MES = [(d, sum(o["mes"] == d for o in ocorr), sum(o["qtd"] for o in ocorr if o["mes"] == d)) for d in MESES_L]
POR_USINA = [(u, sum(o["u"] == u for o in ocorr), sum(o["qtd"] for o in ocorr if o["u"] == u),
              sum(1 for o in ocorr if o["u"] == u and o["qtd"])) for u in range(1, 10)]
FASE = {f: sum(f in o["fases"] for o in ocorr) for f in ("L1", "L2", "L3")}
CNT = collections.Counter(o["codk"] for o in ocorr)
NOME_COD = collections.defaultdict(collections.Counter)
for o in ocorr:
    NOME_COD[o["codk"]][o["nome"] or "sem nome"] += 1
TOP = [k for k, _ in sorted(CNT.items(), key=lambda kv: (-kv[1], str(kv[0])))[:10]]
TOP_NOME = {k: sorted(NOME_COD[k].items(), key=lambda kv: (-kv[1], kv[0]))[0][0] for k in TOP}
CCNT = collections.Counter(o["cond"] for o in ocorr)
CONDS = [k for k, _ in sorted(CCNT.items(), key=lambda kv: (-kv[1], kv[0]))]


# ================================================================ textos por idioma
def nome_falha(o, lg):
    if not o["nome"]:
        return None
    if lg == "en" and o["nome_en"]:
        return o["nome_en"]
    return T(o["nome"], lg)


def desc_falha(o, lg):
    """texto livre: PT na PT; a versão em inglês da origem na EN e na 中文 quando existe; senão, como foi lançado"""
    if lg == "pt" or not o["desc_en"]:
        return o["desc"]
    return o["desc_en"]


def rot_cod(c, lg):
    return T("Sem código", lg) if c == "Sem código" else "%s · %s" % (c, T(TOP_NOME[c], lg))


def mov(e):
    ob = (e["obs"] or "").lower()
    return "Ajuste de inventário" if "ajuste" in ob else ("Base inicial" if "base inicial" in ob else "Recebimento")


# ================================================================ planilha (padrão Intrepid: página branca, Calibri, filetes finos)
F_UI = "Calibri"
LIN = Side(style="thin", color=BORDA_C)
B = Border(left=LIN, right=LIN, top=LIN, bottom=LIN)
CEN = Alignment(horizontal="center", vertical="center", wrap_text=True)
ESQ = Alignment(horizontal="left", vertical="center")
ESQW = Alignment(horizontal="left", vertical="top", wrap_text=True)
FILL = lambda c: PatternFill("solid", fgColor=c)
# downloads-inversores-nuvem (19/12/2026): na nuvem a logo vai ao lado do gerador; no computador, a da pasta Logo_Intrepid
LOGO = next((p for p in (os.path.join(AQUI, "logo_intrepid_horizontal_520.png"),
                         os.path.join(os.path.expanduser("~"), "OneDrive - rbenergy.com.br", "PWC", "Logo_Intrepid", "logo_intrepid_horizontal_520.png"))
             if os.path.exists(p)), "logo_intrepid_horizontal_520.png")
LOGO_SHA1 = "dff0da7da45deb4b714abe1fb0cb8124e3a4da01"   # símbolo ao lado do nome Intrepid, sem POWERCHINA (humano, 20/11/2026); versão de 520 px em paleta, 11 KB, para o arquivo ficar leve
assert hashlib.sha1(open(LOGO, "rb").read()).hexdigest() == LOGO_SHA1, "a logo Intrepid não é a do padrão"
LOGO_W, LOGO_H = 520, 84


def fonte(sz=10, cor="000000", neg=False):
    return Font(name=F_UI, size=sz, bold=neg, color=cor)


class Livro:
    def __init__(self, lg):
        self.lg = lg
        self.cache = {}
        self.dfmt = "yyyy-mm-dd" if lg == "zh" else "dd/mm/yyyy"

    def t(self, s, *a):
        return T(s, self.lg, *a)

    def poe(self, ws, lin, col, v):
        c = ws.cell(lin, col)
        if isinstance(v, Fx):
            c.value = str(v)
            self.cache[(ws.title, c.coordinate)] = v.v
        else:
            c.value = v
        return c

    def cabec(self, ws, lin, textos, col0=1, alt=30):
        for j, t in enumerate(textos):
            c = ws.cell(lin, col0 + j, t)
            c.font, c.fill, c.border, c.alignment = fonte(10, "FFFFFF", True), FILL(MARINHO), B, CEN
        ws.row_dimensions[lin].height = alt

    def linha(self, ws, lin, vals, col0=1, neg=False, fill=None, fmt=None, cor="1F2933"):
        for j, v in enumerate(vals):
            c = self.poe(ws, lin, col0 + j, v)
            c.font, c.border = fonte(10, cor, neg), B
            c.alignment = ESQ if isinstance(v, str) and len(v) > 16 and not v.startswith("=") else CEN
            if isinstance(v, (dt.date, dt.datetime)):
                c.number_format = self.dfmt
            if fmt and j in fmt:
                c.number_format = fmt[j]
            if fill:
                c.fill = FILL(fill)

    def topo(self, ws, titulo, sub, col_fim, c0=1):
        """O cabeçalho do padrão: logo Intrepid, rótulo espaçado, título em marinho, fonte da informação e o filete."""
        img = XLImage(LOGO)
        img.width, img.height = 262, round(262 * LOGO_H / LOGO_W)
        # inversores-planilha-ajustes (humano, 20/12/2026: "alinhe a logo no alto"): a logo encostava na borda de cima da folha; agora
        # desce 14 px e termina na linha de base de "Lançamentos até", logo acima do filete (linhas 1 e 2 = 24 + 22 pt = 61 px)
        img.anchor = OneCellAnchor(_from=AnchorMarker(col=c0 - 1, colOff=0, row=0, rowOff=pixels_to_EMU(14)),
                                   ext=XDRPositiveSize2D(pixels_to_EMU(img.width), pixels_to_EMU(img.height)))
        ws.add_image(img)
        ws.row_dimensions[1].height, ws.row_dimensions[2].height = 24, 22
        r = ws.cell(2, col_fim, self.t("Lançamentos até {0}", data_txt(REF, self.lg)))
        r.font, r.alignment = fonte(9, TINTA2), Alignment(horizontal="right", vertical="bottom")
        for c in range(c0, col_fim + 1):
            ws.cell(3, c).border = Border(bottom=Side(style="medium", color=MARINHO))
        ws.row_dimensions[3].height = 6
        x = ws.cell(4, c0, espacado(self.t("Relatório de inversores e fusíveis").upper(), self.lg))
        x.font = fonte(9, TINTA2)
        ws.row_dimensions[4].height = 22
        x = ws.cell(5, c0, titulo)
        x.font = fonte(17, MARINHO, True)
        ws.row_dimensions[5].height = 28
        if sub:
            x = ws.cell(6, c0, sub)
            x.font = fonte(9.5, TINTA2)
        else:
            ws.row_dimensions[6].height = 4
        ws.oddFooter.left.text = self.t("Intrepid Participações S.A. — Complexo Fotovoltaico Mauriti")
        ws.oddFooter.left.size, ws.oddFooter.left.font = 8, F_UI
        ws.oddFooter.right.text = self.t("Página &P de &N")
        ws.oddFooter.right.size, ws.oddFooter.right.font = 8, F_UI


def espacado(s, lg):
    """O rótulo da capa do padrão (R E L A T Ó R I O): letras separadas, palavras com três espaços; em chinês fica como está."""
    if lg == "zh":
        return s
    return "   ".join(" ".join(p) for p in s.split())


def larguras(ws, w, col0=1):
    for j, x in enumerate(w):
        ws.column_dimensions[get_column_letter(col0 + j)].width = x


def impressao(ws):
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = 0.5
    ws.page_margins.top, ws.page_margins.bottom = 0.5, 0.6


# --- gráficos claros, uma cor por série (paleta das apresentações Iqony/MBRF)
def tx(sz=850, cor=TINTA2, neg=False, mono=False):
    cp = CharacterProperties(sz=sz, b=neg, solidFill=cor, latin=DFont(typeface=MONO if mono else F_UI))
    return RichText(p=[Paragraph(pPr=ParagraphProperties(defRPr=cp), endParaRPr=cp)])


def claro(ch, legenda=False, eixo_valor=True):
    ch.title = None
    ch.style = 2
    ch.roundedCorners = False
    ch.graphical_properties = GraphicalProperties(solidFill="FFFFFF", ln=LineProperties(noFill=True))
    ch.plot_area.graphicalProperties = GraphicalProperties(noFill=True, ln=LineProperties(noFill=True))
    if legenda:
        ch.legend.position = "t"
        ch.legend.overlay = False
        ch.legend.txPr = tx(850, TINTA2)
    else:
        ch.legend = None
    ch.x_axis.delete = False
    ch.x_axis.txPr = tx(mono=True)
    ch.x_axis.majorGridlines = None
    ch.x_axis.graphicalProperties = GraphicalProperties(ln=LineProperties(solidFill="C5CCD6", w=9525))
    ch.x_axis.majorTickMark = ch.x_axis.minorTickMark = "none"
    ch.y_axis.delete = not eixo_valor
    ch.y_axis.txPr = tx(mono=True)
    ch.y_axis.majorGridlines = ChartLines(spPr=GraphicalProperties(ln=LineProperties(solidFill=GRADE, w=9525))) if eixo_valor else None
    ch.y_axis.graphicalProperties = GraphicalProperties(ln=LineProperties(noFill=True))
    ch.y_axis.majorTickMark = ch.y_axis.minorTickMark = "none"
    return ch


def rotulos(serie, cor=MARINHO):
    serie.dLbls = DataLabelList()
    serie.dLbls.showVal = True
    serie.dLbls.numFmt = '0;;;'
    serie.dLbls.txPr = tx(850, cor, True)
    for a in ("showSerName", "showCatName", "showLegendKey", "showPercent"):
        setattr(serie.dLbls, a, False)


def pinta(serie, hexa, linha_so=False):
    """a cor da série; o degradê translúcido do SIGO entra na gravação (o openpyxl não escreve transparência)"""
    if not linha_so:
        serie.graphicalProperties.solidFill = hexa
    serie.graphicalProperties.line.solidFill = hexa
    serie.graphicalProperties.line.width = 9525 if not linha_so else 19050


def ancora(ch, c0, r0, c1, r1):
    """O gráfico preso às células: do canto de (c0, r0) ao canto final de (c1, r1), colunas e linhas a partir de 1."""
    ch.anchor = TwoCellAnchor(editAs="twoCell", _from=AnchorMarker(col=c0 - 1, row=r0 - 1, colOff=0, rowOff=0),
                              to=AnchorMarker(col=c1, row=r1, colOff=0, rowOff=0))
    return ch


def indicadores(lg):
    """Os 9 números do alto, em dois grupos, sem cor de estado. A reserva recomendada de fusíveis saiu de todo cartão (fica nas tabelas do estoque) (humano, 20/12/2026:
    "remova a informação de fusiveis recomendado, pode tirar de todos os cards que falam sobre isso")."""
    t = lambda s, *a: T(s, lg, *a)
    saldo = T_REC - T_CONS
    fmt = lambda v: fmt_n(v, lg)
    inv = [(t("Inversores no parque"), INVERSORES, t("Sungrow SG350HX"), None),
           (t("Substituições"), T_SUB, t("desde jan/25"), None),
           (t("Últimos 30 dias"), U30, t("até o último lançamento"), None),
           (t("Inversores novos"), N_NOVO_D, t("disponíveis em estoque"), None),
           (t("Inversores reparados"), N_REP_D, t("disponíveis em estoque"), None)]
    fus = [(t("Fusíveis instalados"), INVERSORES * FUS_POR_INV, t("3 por inversor (L1, L2, L3)"), None),
           (t("Fusíveis danificados"), T_FUS, t("todo o histórico"), None),
           (t("Fusíveis recebidos"), T_REC, t("entradas e ajustes desde 18/08/2026"), None),
           (t("Fusíveis em estoque"), saldo, t("disponíveis em estoque"), None)]
    return [(t("Inversores"), inv), (t("Fusíveis"), fus)], fmt


def indicadores_curtos(lg):
    """Os mesmos 10 números de indicadores(), com o texto da faixa do HTML e do PDF: o grupo já nomeia a entidade,
    então o rótulo cabe numa linha e os números ficam todos na mesma altura. A planilha segue com os rótulos por extenso."""
    t = lambda s, *a: T(s, lg, *a)
    saldo = T_REC - T_CONS
    inv = [(t("No parque"), INVERSORES, t("Sungrow SG350HX"), None),
           (t("Substituições"), T_SUB, t("desde jan/25"), None),
           (t("Últimos 30 dias"), U30, t("inversores substituídos"), None),
           (t("Novos"), N_NOVO_D, t("em estoque"), None),
           (t("Reparados"), N_REP_D, t("em estoque"), None)]
    fus = [(t("Instalados"), INVERSORES * FUS_POR_INV, t("3 por inversor"), None),
           (t("Danificados"), T_FUS, t("todo o histórico"), None),
           (t("Recebidos"), T_REC, t("desde 18/08/2026"), None),
           (t("Em estoque"), saldo, t("disponíveis"), None)]
    longos, _ = indicadores(lg)
    assert [v for _, g in longos for _, v, _, _ in g] == [v for g in (inv, fus) for _, v, _, _ in g], "a faixa curta tem de trazer os mesmos números"
    # inversores-planilha-ajustes (humano, 20/12/2026): a reserva recomendada (LST-5405) não volta a cartão nenhum, em língua nenhuma
    assert not any("LST-5405" in str(x) for g in [i for _, i in longos] + [inv, fus] for it in g for x in it), "a reserva recomendada voltou a um cartão"
    if GAR:   # inversores-relatorio-garantia: fora da conferência dos dez (a planilha o leva numa linha própria do Painel)
        inv.append((t("Garantia"), GAR["livres"], t("de {0} para troca", fmt_n(GAR["total"], lg)), None))
    return [(t("Inversores"), inv), (t("Fusíveis"), fus)]


def monta_xlsx(lg):
    L = Livro(lg)
    t = L.t
    wb = openpyxl.Workbook()
    P = wb.active
    P.title = t("Painel")
    FA = wb.create_sheet(t("Falhas e substituições"))
    ES = wb.create_sheet(t("Estoque"))
    P.sheet_properties.tabColor, FA.sheet_properties.tabColor, ES.sheet_properties.tabColor = MARINHO, AZUL, VERDE
    FQ = "'%s'!" % FA.title
    EQ = "'%s'!" % ES.title
    H0 = 8          # a primeira linha depois do cabeçalho

    # ============================================================ Falhas e substituições
    cols = ["Item", "Mês", "Data da falha", "Data da substituição", "Usina", "Eletrocentro", "Inversor", "Código de falha",
            "Origem do código", "Falha", "Descrição da falha", "Responsável pelo serviço", "Série retirado", "Série instalado",
            "Instalado (novo ou reparado)", "Comissionado", "Fusíveis danificados", "Fases atuadas", "L1", "L2", "L3",
            "Fusível entra no saldo", "Troca na posição", "Chamado Sungrow", "RNC"]
    L.topo(FA, t("Falhas e substituições de inversores"), t("Linha destacada = fusível danificado. Use o filtro do cabeçalho."), len(cols))
    HR = H0
    L.cabec(FA, HR, [t(c) if c not in ("L1", "L2", "L3") else c for c in cols])
    C = {n: get_column_letter(k + 1) for k, n in enumerate(cols)}
    D0 = HR + 1
    lin = D0
    for o in ocorr:
        L.linha(FA, lin, [o["item"], o["mes"], o["data"], o["data_sub"], "Mauriti %d" % o["u"], "TS%d" % o["ts"],
                          "INV%02d" % o["inv"], o["codk"] if o["codk"] != "Sem código" else t("Sem código"),
                          t(o["origem"]) if o["origem"] else None, nome_falha(o, lg), desc_falha(o, lg), t(o["resp"]) if o["resp"] else None,
                          o["sn_ret"], o["sn_inst"], t(o["tipo"]), t(o["comiss"]) if o["comiss"] else None, o["qtd"],
                          " / ".join(o["fases"]) or None, int("L1" in o["fases"]), int("L2" in o["fases"]),
                          int("L3" in o["fases"]), (t("Sim") if o["item"] >= ITEM_INI_SALDO else t("Não")) if o["qtd"] else None,
                          t(o["repet"]) if o["repet"] else None, o["chamado"], o["rnc"]],
                fill=REALCE if o["qtd"] else None, fmt={1: "mm/yyyy"})
        lin += 1
    FA_FIM = lin - 1
    L.linha(FA, lin, [t("Total"), None, None, None, None, None, Fx("=COUNT(A%d:A%d)" % (D0, FA_FIM), T_SUB)] + [None] * 9 +
            [Fx("=SUM(Q%d:Q%d)" % (D0, FA_FIM), T_FUS), None, Fx("=SUM(S%d:S%d)" % (D0, FA_FIM), FASE["L1"]),
             Fx("=SUM(T%d:T%d)" % (D0, FA_FIM), FASE["L2"]), Fx("=SUM(U%d:U%d)" % (D0, FA_FIM), FASE["L3"])] + [None] * 4,
            neg=True, fill=CLARO)
    FA.cell(lin + 2, 1, t("Responsável pelo serviço = EPC nas trocas até {0}; O&M Intrepid a partir de {1} (data da substituição).", data_txt(CORTE_OM - dt.timedelta(days=1), lg), data_txt(CORTE_OM, lg)) + " " +
            t("Mauriti 1 aparece como M10 na planilha de campo. \"Fusível entra no saldo\" segue o critério da origem (item {0} em diante).", ITEM_INI_SALDO)).font = fonte(9, TINTA2)
    if lg != "pt":
        FA.cell(lin + 3, 1, t("A descrição da falha e a observação dos movimentos são o texto livre da origem: saem em inglês quando a origem traz a versão em inglês e, nos demais casos, como foram lançados.")).font = fonte(9, TINTA2)
    larguras(FA, [6, 9, 12, 13, 11, 11, 9, 9, 11, 26, 34, 18, 15, 15, 12, 12, 10, 12, 5, 5, 5, 10, 16, 16, 26])
    FA.freeze_panes, FA.auto_filter.ref = "H%d" % D0, "A%d:Y%d" % (HR, FA_FIM)
    FA.print_title_rows = "%d:%d" % (HR, HR)

    def rng(nome):
        return "%s$%s$%d:$%s$%d" % (FQ, C[nome], D0, C[nome], FA_FIM)

    # ============================================================ Estoque
    L.topo(ES, t("Estoque de inversores e de fusíveis"), t("Linha destacada = disponível."), 13)
    o_ = H0 - 4          # deslocamento das linhas do estoque (o cabeçalho ocupa até a linha 7)
    ES.cell(4 + o_, 1, t("Inversores Sungrow SG350HX")).font = fonte(11, MARINHO, True)
    L.cabec(ES, 5 + o_, ["", t("Disponíveis"), t("Usados"), t("Total")])
    L0, LN = 12 + o_, 11 + o_ + len(LISTA)
    for k, tp in enumerate(["Novo", "Reparado"]):
        r = 6 + o_ + k
        L.linha(ES, r, [t(tp), Fx('=COUNTIFS($B$%d:$B$%d,"%s",$E$%d:$E$%d,"%s")' % (L0, LN, t(tp), L0, LN, t("Disponível")), QT[(tp, "Disponível")]),
                        Fx('=COUNTIFS($B$%d:$B$%d,"%s",$E$%d:$E$%d,"%s")' % (L0, LN, t(tp), L0, LN, t("Usado")), QT[(tp, "Usado")]),
                        Fx("=B%d+C%d" % (r, r), QT[(tp, "Disponível")] + QT[(tp, "Usado")])])
    TD, TU = QT[("Novo", "Disponível")] + QT[("Reparado", "Disponível")], QT[("Novo", "Usado")] + QT[("Reparado", "Usado")]
    R6, R7, R8 = 6 + o_, 7 + o_, 8 + o_
    L.linha(ES, R8, [t("Total"), Fx("=B%d+B%d" % (R6, R7), TD), Fx("=C%d+C%d" % (R6, R7), TU), Fx("=D%d+D%d" % (R6, R7), TD + TU)], neg=True, fill=CLARO)
    L.cabec(ES, 11 + o_, [t(x) for x in ["Nº", "Tipo", "Código do material", "Número de série", "Situação", "Ordem de uso", "Instalado em", "Data da instalação"]])
    lin = L0
    for k, (tp, cod, x) in enumerate(LISTA, 1):
        sit = SIT.get(x["sit"], x["sit"])
        o = inst.get(x["sn"]) if sit == "Usado" else None
        L.linha(ES, lin, [k, t(tp), cod, x["sn"], t(sit), x["ordem"] if sit == "Disponível" else None,
                          o["pos"] if o else None, o["data_sub"] if o else None], fill=REALCE_OK if sit == "Disponível" else None)
        lin += 1
    ES.cell(lin + 1, 1, t("Reparado = inversor que voltou do conserto da Sungrow. Ordem de uso = sequência da lista de disponíveis da origem. \"Instalado em\" vem do série instalado registrado em cada substituição.")).font = fonte(9, TINTA2)
    ES.auto_filter.ref = "A%d:H%d" % (11 + o_, LN)
    X = 10
    ES.cell(4 + o_, X, t("Fusível NH do inversor")).font = fonte(11, MARINHO, True)
    L.cabec(ES, 5 + o_, [t("Campo"), t("Valor"), t("Fonte")], col0=X)
    espec = [("Fabricante e designação", "Bussmann 400NHG2S-900-H", "Sungrow LST-5401 e LST-5402 rev 10"),
             ("Alternativo aceito", "Sinofuse RT331-2-Q5Z-400A 800V-T", "Sungrow LST-5401 e LST-5402 rev 10"),
             ("Tamanho · corrente · tensão", "NH 2 · 400 A · 900 V", "Designação do fabricante"),
             ("Onde fica", t("Painel de baixa tensão do skid, na saída de cada inversor (junto da seccionadora QS)"), "Sungrow LST-5401 e LST-5402 rev 10"),
             ("Fases", t("L1, L2 e L3 · 3 por inversor"), "66 no skid MVS7040-LV (22 inversores); 33 no MVS3520-LV (11)"),
             ("Código no almoxarifado", None, "Sem código na origem (pendente)")]
    for k, (a, v, f) in enumerate(espec):
        L.linha(ES, 6 + o_ + k, [t(a), v, t(f)], col0=X)
        ES.cell(6 + o_ + k, X + 1).alignment = ESQW
    ES.row_dimensions[9 + o_].height = 30
    L.cabec(ES, 13 + o_, [t("Indicador"), t("Quantidade"), t("Como se obtém")], col0=X)
    F_INST, F_REC, F_CON, F_SAL, F_RES, F_DIF, F_DAN = range(14 + o_, 21 + o_)
    M0, MN = 24 + o_, 23 + o_ + len(entradas)
    ind = [(t("Instalados no parque"), Fx("=%d*%d" % (INVERSORES, FUS_POR_INV), INVERSORES * FUS_POR_INV), t("{0} inversores × 3 fases", fmt_n(INVERSORES, lg))),
           (t("Recebidos (entradas e ajustes)"), Fx("=SUM(L%d:L%d)" % (M0, MN), T_REC), t("Movimentos abaixo")),
           (t("Consumidos desde o item {0}", ITEM_INI_SALDO), Fx('=SUMIFS(%s,%s,">=%d")' % (rng("Fusíveis danificados"), rng("Item"), ITEM_INI_SALDO), T_CONS),
            t("Critério do saldo na origem (base inicial de 18/08/2026)")),
           (t("Disponíveis em estoque"), Fx("=K%d-K%d" % (F_REC, F_CON), T_REC - T_CONS), t("Recebidos − consumidos")),
           (t("Reserva recomendada"), RESERVA_FUS, t("Sungrow LST-5405 rev 10, item 12")),
           (t("Diferença para a recomendada"), Fx("=K%d-K%d" % (F_SAL, F_RES), T_REC - T_CONS - RESERVA_FUS), t("Negativo = abaixo da recomendada")),
           (t("Danificados (todo o histórico)"), Fx("=SUM(%s)" % rng("Fusíveis danificados"), T_FUS), t("Aba Falhas e substituições"))]
    for k, v in enumerate(ind):
        r = F_INST + k
        L.linha(ES, r, list(v), col0=X, neg=r in (F_SAL, F_DIF), fill=REALCE_OK if r == F_SAL else None)
    ES.cell(F_RES, X + 1).font = Font(name=F_UI, size=10, color="0000FF")
    ES.cell(22 + o_, X, t("Movimentos de estoque")).font = fonte(11, MARINHO, True)
    L.cabec(ES, 23 + o_, [t("Data"), t("Movimento"), t("Quantidade"), t("Observação (da origem)")], col0=X)
    for k, e in enumerate(entradas):
        L.linha(ES, M0 + k, [e["data"], t(mov(e)), e["qtd"], e["obs"]], col0=X)
        ES.cell(M0 + k, X + 3).alignment = ESQ
    larguras(ES, [7, 11, 16, 17, 12, 11, 20, 15, 3, 30, 36, 14, 62])
    ES.freeze_panes = "A%d" % H0

    # ============================================================ Painel
    # grade: A margem · B..K metade esquerda (10 col.) · L vão · M..V metade direita (10 col.) · W margem
    CW, NC = 8.3, 10                      # cada metade tem 10 colunas: 5 indicadores de 2 colunas
    ESQ0, ESQ1, DIR0, DIR1 = 2, 1 + NC, 3 + NC, 2 + 2 * NC
    # inversores-planilha-ajustes (humano, 20/12/2026: "quero que esse painel fique centralizado nessa aba"): a margem A centraliza o painel
    # (B..W, ~1.190 px) numa janela de 1.920 px a 100 %; na impressão a área é B..W, centralizada na folha
    larguras(P, [MARGEM_P] + [CW] * NC + [2.4] + [CW] * NC + [2.2])
    L.topo(P, t("Falhas, substituições e estoque de inversores e fusíveis"), None, DIR1, c0=ESQ0)

    # --- indicadores: o mesmo cabeçalho do HTML (humano, 21/12/2026: "quero que esse cabeçalho do painel da planilha seja igual ao do html").
    #     Dois cartões com moldura fina: o nome do grupo sublinhado e os números da faixa curta (rótulo, número, nota), separados por
    #     filete; a garantia vira o sexto número de Inversores, como no HTML. Inversores ocupa B..M (6 × 2 colunas; a do vão, L, fica dentro
    #     do sexto), Fusíveis O..V (4 × 2), com N de vão; a proporção é a do HTML (6 : 4)
    grupos = indicadores_curtos(lg)
    FXS = [[INVERSORES, Fx("=%sG%d" % (FQ, FA_FIM + 1), T_SUB),
            Fx('=COUNTIFS(%s,">="&(DATE(%d,%d,%d)-30))' % (rng("Data da substituição"), REF.year, REF.month, REF.day), U30),
            Fx("=%sB%d" % (EQ, R6), N_NOVO_D), Fx("=%sB%d" % (EQ, R7), N_REP_D)] + ([GAR["livres"]] if GAR else []),
           [Fx("=%sK%d" % (EQ, F_INST), INVERSORES * FUS_POR_INV), Fx("=%sK%d" % (EQ, F_DAN), T_FUS), Fx("=%sK%d" % (EQ, F_REC), T_REC),
            Fx("=%sK%d" % (EQ, F_SAL), T_REC - T_CONS)]]
    assert [[i[1] for i in g[1]] for g in grupos] == [[x if not isinstance(x, Fx) else x.v for x in l] for l in FXS]
    GI = H0 + 1
    P.row_dimensions[H0 - 1].height, P.row_dimensions[H0].height = 6, 10
    CAIXAS = [(ESQ0, DIR0), (DIR0 + 2, DIR1)]          # B..M e O..V

    def risca(r, c, **lados):
        b = P.cell(r, c).border
        P.cell(r, c).border = Border(left=lados.get("left", b.left), right=lados.get("right", b.right),
                                     top=lados.get("top", b.top), bottom=lados.get("bottom", b.bottom))

    for g, (nome_g, itens) in enumerate(grupos):
        c0, c1 = CAIXAS[g]
        nc = c1 - c0 + 1
        for r in range(GI, GI + 5):                    # moldura
            risca(r, c0, left=LIN)
            risca(r, c1, right=LIN)
        for cc in range(c0, c1 + 1):
            risca(GI, cc, top=LIN, bottom=LIN)          # o filete de baixo do nome do grupo
            risca(GI + 4, cc, bottom=LIN)
        P.merge_cells(start_row=GI, start_column=c0, end_row=GI, end_column=c1)
        x = P.cell(GI, c0, nome_g.upper())
        x.font, x.alignment = fonte(9, MARINHO, True), Alignment(horizontal="left", vertical="center", indent=1)
        sobra = nc % len(itens)
        larg = [nc // len(itens) + (1 if sobra and j in {round(i * len(itens) / sobra) for i in range(sobra)} else 0) for j in range(len(itens))]
        assert sum(larg) == nc
        for k, (rot, v, ctx, cor) in enumerate(itens):
            cc = c0 + sum(larg[:k])
            for r, va in ((GI + 1, "bottom"), (GI + 2, "center"), (GI + 3, "top")):
                P.merge_cells(start_row=r, start_column=cc, end_row=r, end_column=cc + larg[k] - 1)
                if k:
                    risca(r, cc, left=LIN)
                P.cell(r, cc).alignment = Alignment(horizontal="left", vertical=va, indent=1, wrap_text=True)
            P.cell(GI + 1, cc, rot).font = fonte(9, TINTA2)
            n = L.poe(P, GI + 2, cc, FXS[g][k])
            n.font, n.number_format = fonte(20, cor or MARINHO, True), "#,##0"
            P.cell(GI + 3, cc, ctx).font = fonte(8.5, cor or TINTA2)
    P.row_dimensions[GI].height, P.row_dimensions[GI + 1].height = 26, 22
    P.row_dimensions[GI + 2].height, P.row_dimensions[GI + 3].height, P.row_dimensions[GI + 4].height = 30, 28, 6

    def secao(r, c0, c1, titulo):
        x = P.cell(r, c0, titulo)
        x.font, x.alignment = fonte(11, MARINHO, True), Alignment(horizontal="left", vertical="bottom")
        for cc in range(c0, c1 + 1):
            P.cell(r, cc).border = Border(bottom=Side(style="thin", color=BORDA_C))
        P.row_dimensions[r].height = 24

    S_MES = GI + 6
    H_MES, H_US, H_FAL, H_FUS = 17, 16, 16, 14
    S_US = S_MES + H_MES + 3
    S_FAL = S_US + H_US + 3
    S_FUS = S_FAL + H_FAL + 3
    S_REP = S_FUS + H_FUS + 3
    T_REP = S_REP + 1
    BASE = T_REP + len(repet) + 7

    # --- base dos gráficos (no pé; fórmulas sobre a aba de falhas). Três blocos alinhados à grade: à esquerda (B..K) e à direita (M..V);
    #     cada campo ocupa 2 a 4 colunas mescladas, para o texto caber sem espremer; a coluna do vão (L) fica vazia
    def bloco(r0, c0, campos, linhas, fmt=None):
        """campos = [(título, colunas)]; escreve o cabeçalho na linha r0 e as linhas abaixo; devolve a coluna inicial de cada campo"""
        cols, c = [], c0
        for _, n in campos:
            cols.append(c)
            c += n
        for j, (tit, n) in enumerate(campos):
            for cc in range(cols[j], cols[j] + n):
                x = P.cell(r0, cc)
                x.fill, x.border = FILL(MARINHO), B
            if n > 1:
                P.merge_cells(start_row=r0, start_column=cols[j], end_row=r0, end_column=cols[j] + n - 1)
            x = P.cell(r0, cols[j], tit)
            x.font, x.alignment = fonte(9.5, "FFFFFF", True), CEN
        P.row_dimensions[r0].height = 30
        for k, vals in enumerate(linhas):
            r = r0 + 1 + k
            for j, (v, (_, n)) in enumerate(zip(vals, campos)):
                for cc in range(cols[j], cols[j] + n):
                    P.cell(r, cc).border = B
                if n > 1:
                    P.merge_cells(start_row=r, start_column=cols[j], end_row=r, end_column=cols[j] + n - 1)
                x = L.poe(P, r, cols[j], v(r) if callable(v) else v)
                x.font = fonte(10, "1F2933")
                texto = n >= 4                        # campo de texto: à esquerda e reduzido para caber, nunca cortado
                x.alignment = Alignment(horizontal="left" if texto else "center", vertical="center", indent=1 if texto else 0, shrink_to_fit=texto)
                if isinstance(v, (dt.date, dt.datetime)):
                    x.number_format = L.dfmt
                if fmt and j in fmt:
                    x.number_format = fmt[j]
        return cols

    secao(BASE - 2, ESQ0, DIR1, t("Base dos gráficos (calculada da aba Falhas e substituições; não digitar)"))
    # bloco A · mês (esquerda) e tipos de falha (direita)
    cM = bloco(BASE, ESQ0, [(t("Mês"), 2), (t("Rótulo"), 2), (t("Substituições"), 2), (t("Fusíveis danificados"), 2)],
               [[d, mes(d, lg), (lambda r, ns=ns: Fx('=COUNTIFS(%s,%s%d)' % (rng("Mês"), get_column_letter(ESQ0), r), ns)),
                 (lambda r, nf=nf: Fx('=SUMIFS(%s,%s,%s%d)' % (rng("Fusíveis danificados"), rng("Mês"), get_column_letter(ESQ0), r), nf))]
                for d, ns, nf in POR_MES], fmt={0: "mm/yyyy"})
    M_FIM = BASE + len(POR_MES)
    cT = bloco(BASE, DIR0, [(t("Código"), 2), (t("Tipo de falha"), 4), (t("Ocorrências"), 2), (t("Fusíveis danificados"), 2)],
               [[cd if cd != "Sem código" else t("Sem código"), rot_cod(cd, lg),
                 (lambda r: Fx('=COUNTIFS(%s,%s%d)' % (rng("Código de falha"), get_column_letter(DIR0), r), CNT[TOP[r - BASE - 1]])),
                 (lambda r: Fx('=SUMIFS(%s,%s,%s%d)' % (rng("Fusíveis danificados"), rng("Código de falha"), get_column_letter(DIR0), r),
                               sum(o["qtd"] for o in ocorr if o["codk"] == TOP[r - BASE - 1])))] for cd in TOP])
    T_FIM = BASE + len(TOP)
    # bloco B · usina (esquerda) e condição do inversor (direita)
    RB = BASE + max(len(POR_MES), len(TOP)) + 3
    cU = bloco(RB, ESQ0, [(t("Usina"), 2), (t("Substituições"), 2), (t("Fusíveis danificados"), 2), (t("Ocorrências com fusível"), 2)],
               [["M%d" % u, Fx('=COUNTIFS(%s,"Mauriti %d")' % (rng("Usina"), u), ns),
                 Fx('=SUMIFS(%s,%s,"Mauriti %d")' % (rng("Fusíveis danificados"), rng("Usina"), u), nf),
                 Fx('=COUNTIFS(%s,"Mauriti %d",%s,">0")' % (rng("Usina"), u, rng("Fusíveis danificados")), no)] for u, ns, nf, no in POR_USINA])
    U_INI, U_FIM = RB + 1, RB + 9
    cC = bloco(RB, DIR0, [(t("Condição do inversor"), 4), (t("Ocorrências"), 2), (t("Fusíveis danificados"), 2)],
               # a coluna "Condição do inversor" saiu da aba de falhas (humano, 21/12/2026): a base do gráfico leva os números do gerador
               [[t(cd), CCNT[cd], sum(o["qtd"] for o in ocorr if o["cond"] == cd)] for cd in CONDS])
    CO_INI, CO_FIM = RB + 1, RB + len(CONDS)
    # bloco C · fase (esquerda) e estoque de inversores (direita)
    RC = RB + max(9, len(CONDS)) + 3
    cF = bloco(RC, ESQ0, [(t("Fase"), 2), (t("Fusíveis danificados"), 2)], [[f, Fx("=SUM(%s)" % rng(f), FASE[f])] for f in ("L1", "L2", "L3")])
    cE = bloco(RC, DIR0, [(t("Inversores"), 4), (t("Disponíveis"), 2), (t("Usados"), 2)],
               [[t("Inversores novos"), Fx("=%sB%d" % (EQ, R6), QT[("Novo", "Disponível")]), Fx("=%sC%d" % (EQ, R6), QT[("Novo", "Usado")])],
                [t("Inversores reparados"), Fx("=%sB%d" % (EQ, R7), QT[("Reparado", "Disponível")]), Fx("=%sC%d" % (EQ, R7), QT[("Reparado", "Usado")])]])
    FIM = RC + 6

    P.cell(FIM, 2, t("Notas: tipo de falha = código e nome do manual Sungrow registrados na origem (\"sem código\" = a origem não registrou). Condição = agrupamento da descrição por palavra-chave. Mês = mês da falha. Fusível: Bussmann 400NHG2S-900-H, NH 2, 400 A, 900 V, um por fase em cada inversor (Sungrow LST-5401 e LST-5402); reserva recomendada de 40 (LST-5405).")).font = fonte(9, TINTA2)
    for cc in range(ESQ0, DIR1 + 1):
        P.cell(FIM + 2, cc).border = Border(top=Side(style="thin", color=BORDA_C))
    P.cell(FIM + 2, ESQ0, t("Intrepid Participações S.A. — Complexo Fotovoltaico Mauriti")).font = fonte(8.5, TINTA2)

    # --- os gráficos, presos à grade
    secao(S_MES, ESQ0, DIR1, t("Substituições e fusíveis danificados por mês da falha"))
    g = BarChart()
    g.add_data(Reference(P, min_col=cM[2], min_row=BASE, max_row=M_FIM), titles_from_data=True)
    g.set_categories(Reference(P, min_col=cM[1], min_row=BASE + 1, max_row=M_FIM))
    pinta(g.series[0], COMPLEXO)
    rotulos(g.series[0])
    g.gapWidth = 60
    ln = LineChart()
    ln.add_data(Reference(P, min_col=cM[3], min_row=BASE, max_row=M_FIM), titles_from_data=True)
    s = ln.series[0]
    pinta(s, ATENCAO, linha_so=True)
    s.marker.symbol, s.marker.size = "circle", 4
    s.marker.graphicalProperties = GraphicalProperties(solidFill=ATENCAO, ln=LineProperties(solidFill="FFFFFF"))
    s.smooth = False
    g += ln
    claro(g, legenda=True)
    P.add_chart(ancora(g, ESQ0, S_MES + 1, DIR1, S_MES + H_MES))

    def colunas(col, titulo, c0, c1, cor, r0, h, cat_col, ini, fim, por_usina=False):
        secao(r0, c0, c1, titulo)
        g = BarChart()
        g.add_data(Reference(P, min_col=col, min_row=ini - 1, max_row=fim), titles_from_data=True)
        g.set_categories(Reference(P, min_col=cat_col, min_row=ini, max_row=fim))
        s = g.series[0]
        pinta(s, cor)
        if por_usina:                                # as 9 usinas: cada barra na cor fixa da usina (como no SIGO)
            for i in range(9):
                dp = DataPoint(idx=i)
                dp.graphicalProperties.solidFill = COR_USINA[i + 1]
                dp.graphicalProperties.line.solidFill = COR_USINA[i + 1]
                dp.graphicalProperties.line.width = 9525
                s.dPt.append(dp)
        rotulos(s)
        g.gapWidth = 70
        claro(g)
        P.add_chart(ancora(g, c0, r0 + 1, c1, r0 + h))
    colunas(cU[1], t("Substituições por usina"), ESQ0, ESQ1, COMPLEXO, S_US, H_US, cU[0], U_INI, U_FIM, por_usina=True)
    colunas(cU[2], t("Fusíveis danificados por usina"), DIR0, DIR1, COMPLEXO, S_US, H_US, cU[0], U_INI, U_FIM, por_usina=True)

    def barras_h(cats, vals, ini, fim, titulo, c0, c1, cor):
        secao(S_FAL, c0, c1, titulo)
        g = BarChart()
        g.type = "bar"
        g.add_data(Reference(P, min_col=vals, min_row=ini - 1, max_row=fim), titles_from_data=True)
        g.set_categories(Reference(P, min_col=cats, min_row=ini, max_row=fim))
        pinta(g.series[0], cor)
        rotulos(g.series[0])
        g.gapWidth = 45
        g.x_axis.scaling.orientation = "maxMin"
        claro(g, eixo_valor=False)
        g.x_axis.graphicalProperties = GraphicalProperties(ln=LineProperties(noFill=True))
        P.add_chart(ancora(g, c0, S_FAL + 1, c1, S_FAL + H_FAL))
    barras_h(cT[1], cT[2], BASE + 1, T_FIM, t("Tipos de falha · 10 códigos mais frequentes"), ESQ0, ESQ1, COMPLEXO)
    barras_h(cC[0], cC[1], CO_INI, CO_FIM, t("Condição do inversor na falha"), DIR0, DIR1, COMPLEXO)

    colunas(cF[1], t("Fusíveis danificados por fase"), ESQ0, ESQ1, ATENCAO, S_FUS, H_FUS, cF[0], RC + 1, RC + 3)
    secao(S_FUS, DIR0, DIR1, t("Estoque de inversores · disponíveis e já usados"))
    g = BarChart()
    g.type = "bar"
    g.grouping, g.overlap = "stacked", 100
    g.add_data(Reference(P, min_col=cE[1], min_row=RC, max_row=RC + 2), titles_from_data=True)
    g.add_data(Reference(P, min_col=cE[2], min_row=RC, max_row=RC + 2), titles_from_data=True)
    g.set_categories(Reference(P, min_col=cE[0], min_row=RC + 1, max_row=RC + 2))
    pinta(g.series[0], OK_SIGO)
    pinta(g.series[1], NEUTRO)
    rotulos(g.series[0], MARINHO)
    rotulos(g.series[1], MARINHO)
    g.gapWidth = 70
    g.x_axis.scaling.orientation = "maxMin"
    claro(g, legenda=True, eixo_valor=False)
    g.x_axis.graphicalProperties = GraphicalProperties(ln=LineProperties(noFill=True))
    P.add_chart(ancora(g, DIR0, S_FUS + 1, DIR1, S_FUS + H_FUS))

    # --- posições com mais de uma troca (tabela de largura inteira)
    secao(S_REP, ESQ0, DIR1, t("Posições com mais de uma substituição"))
    hdr = [(t("Posição"), 3), (t("Usina"), 3), (t("Substituições"), 2), (t("1ª falha"), 3), (t("Última falha"), 3),
           (t("Dias entre as duas"), 2), (t("Itens no controle"), 3), (t("Fusíveis danificados"), 2)]
    assert sum(n for _, n in hdr) == DIR1 - ESQ0 + 1

    def celulas(r, vals, cab=False):
        c = ESQ0
        for (v, n) in vals:
            for cc in range(c, c + n):
                x = P.cell(r, cc)
                x.border = Border(bottom=Side(style="thin", color=MARINHO if cab else BORDA_C))
            if n > 1:
                P.merge_cells(start_row=r, start_column=c, end_row=r, end_column=c + n - 1)
            x = L.poe(P, r, c, v)
            x.font = fonte(9, TINTA2, True) if cab else fonte(10, "1F2933")
            x.alignment = Alignment(horizontal="left" if c == ESQ0 else "center", vertical="center", wrap_text=True)
            if isinstance(v, (dt.date, dt.datetime)):
                x.number_format = L.dfmt
            c += n
    celulas(T_REP, hdr, cab=True)
    P.row_dimensions[T_REP].height = 28
    for k, v in enumerate(repet):
        d0, d1 = v[0]["dref"], v[-1]["dref"]
        celulas(T_REP + 1 + k, [(v[0]["pos"], 3), ("Mauriti %d" % v[0]["u"], 3), (len(v), 2), (d0, 3), (d1, 3),
                                ((d1 - d0).days if d0 and d1 else None, 2), (" · ".join(str(x["item"]) for x in v), 3),
                                (sum(x["qtd"] for x in v), 2)])
    # sem painel congelado no Painel: a linha do congelamento cortava o cabeçalho, que no HTML rola com a página (21/12/2026)
    # impressão: uma folha para o alto (indicadores, mês e usinas), outra para falhas e fusíveis, outra para as posições e a base
    for r in (S_FAL - 1, S_REP - 1, BASE - 3):
        P.row_breaks.append(Break(id=r))
    for ws in wb.worksheets:
        impressao(ws)
    P.print_area = "B1:%s%d" % (get_column_letter(DIR1 + 1), P.max_row)
    P.print_options.horizontalCentered = True
    return wb, L.cache


# ================================================================ gravação determinística
A_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'


def _grad(cor, ang, a0, a1):
    """degradê linear da cor: a0 (alfa, em milésimos de %) no início e a1 no fim; ang em 60.000 avos de grau"""
    return ('<a:gradFill %s rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="%s"><a:alpha val="%d"/></a:srgbClr></a:gs>'
            '<a:gs pos="100000"><a:srgbClr val="%s"><a:alpha val="%d"/></a:srgbClr></a:gs></a:gsLst><a:lin ang="%d" scaled="0"/></a:gradFill>'
            % (A_NS, cor, a0, cor, a1, ang))


def degrade_sigo(xml, nome):
    """O preenchimento das séries como no SIGO (aurora-graf, SPEC.barra topo .50 / base .06; SPEC.linha área .12 → 0):
    coluna = do topo (50 %) à base (6 %); barra deitada = da base, à esquerda (6 %), à ponta (50 %); área = 12 % em cima a 0 embaixo.
    O contorno de 1 px na cor cheia fica (vem do pinta)."""
    sol = re.compile(r'<spPr><a:solidFill %s><a:srgbClr val="([0-9A-F]{6})"/></a:solidFill>' % re.escape(A_NS))
    partes = re.split(r'(<barChart>.*?</barChart>|<areaChart>.*?</areaChart>)', xml, flags=re.S)
    n = 0
    for i, pt in enumerate(partes):
        if pt.startswith("<barChart>"):
            deitada = '<barDir val="bar"/>' in pt
            f = (lambda c: _grad(c, 0, 6000, 50000)) if deitada else (lambda c: _grad(c, 5400000, 50000, 6000))
        else:
            continue

        def sub(mo):
            nonlocal n
            if mo.group(1) not in SERIES_SIGO:
                return mo.group(0)
            n += 1
            return "<spPr>" + f(mo.group(1))
        partes[i] = sol.sub(sub, pt)
    assert n, "nenhuma série recebeu o degradê: " + nome
    return "".join(partes)
def grava_xlsx(wb, cache, caminho):
    carimbo = dt.datetime(REF.year, REF.month, REF.day)
    wb.properties.creator = "SIGO · Conjunto Fotovoltaico Mauriti"
    wb.properties.created = wb.properties.modified = carimbo
    mem = io.BytesIO()
    wb.save(mem)
    folha = {"xl/worksheets/sheet%d.xml" % (i + 1): ws.title for i, ws in enumerate(wb.worksheets)}
    usados = set()

    def guarda_valor(aba):
        def troca(mo):
            v = cache[(aba, mo.group(1))]            # KeyError = fórmula sem valor calculado: o gerador para
            usados.add((aba, mo.group(1)))
            assert isinstance(v, (int, float)) and not isinstance(v, bool), (aba, mo.group(1), v)
            return '<c r="%s"%s><f>%s</f><v>%s</v></c>' % (mo.group(1), mo.group(2), mo.group(3), repr(v))
        return troca

    sai = io.BytesIO()
    with zipfile.ZipFile(mem) as zi, zipfile.ZipFile(sai, "w", zipfile.ZIP_DEFLATED) as zo:
        for it in zi.infolist():
            b = zi.read(it.filename)
            if it.filename in folha:
                s = b.decode("utf-8")
                s = re.sub(r'<c r="([A-Z]+[0-9]+)"([^>]*)><f>(.*?)</f><v></v></c>', guarda_valor(folha[it.filename]), s)
                assert "<v></v>" not in s and "<v />" not in s, it.filename
                b = s.encode("utf-8")
            elif it.filename == "docProps/core.xml":
                # o openpyxl regrava o "modificado" com a hora da gravação: fica a data do último lançamento
                b = re.sub(rb"(<dcterms:modified[^>]*>)[^<]*(</dcterms:modified>)",
                           lambda mo: mo.group(1) + carimbo.strftime("%Y-%m-%dT%H:%M:%SZ").encode() + mo.group(2), b)
            elif it.filename.startswith("xl/charts/chart"):
                s = b.decode("utf-8")
                # o formato do rótulo sem sourceLinked o Excel ignora (o "0" apareceria nas barras vazias)
                s = s.replace('<numFmt formatCode="0;;;"/>', '<numFmt formatCode="0;;;" sourceLinked="0"/>')
                # sem título: o Excel põe o nome da série como título se o "autoTitleDeleted" faltar
                assert s.count("<chart>") == 1 and "<title>" not in s, it.filename
                s = s.replace("<chart>", '<chart><autoTitleDeleted val="1"/>')
                s = degrade_sigo(s, it.filename)
                b = s.encode("utf-8")
            zo.writestr(zipfile.ZipInfo(it.filename, date_time=(2026, 1, 1, 0, 0, 0)), b, zipfile.ZIP_DEFLATED)
    assert usados == set(cache), "valor calculado sem fórmula no arquivo: %s" % sorted(set(cache) - usados)[:5]
    dados = sai.getvalue()
    open(caminho, "wb").write(dados)
    return dados


# ================================================================ HTML (sem script; SVG em linha; padrão Intrepid em página branca)
def e(s):
    return html.escape("" if s is None else str(s), quote=True)


def fmt_n(v, lg):
    s = "{:,}".format(v)
    return s.replace(",", ".") if lg == "pt" else s


def defs_sigo(cores, deitada=False):
    """os degradês do SIGO: coluna 50 % no topo a 6 % na base; barra deitada 6 % na base a 50 % na ponta; área 12 % a 0"""
    o = []
    for c in sorted(set(cores)):
        if deitada:
            o.append('<linearGradient id="h%s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#%s" stop-opacity=".06"/>'
                     '<stop offset="1" stop-color="#%s" stop-opacity=".5"/></linearGradient>' % (c, c, c))
        else:
            o.append('<linearGradient id="v%s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#%s" stop-opacity=".5"/>'
                     '<stop offset="1" stop-color="#%s" stop-opacity=".06"/></linearGradient>' % (c, c, c))
            o.append('<linearGradient id="a%s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#%s" stop-opacity=".12"/>'
                     '<stop offset="1" stop-color="#%s" stop-opacity="0"/></linearGradient>' % (c, c, c))
    return "<defs>" + "".join(o) + "</defs>"


def svg_colunas(cats, barras, lg, linha=None, alt=230, W=900, cores=None, teto=1, vagas=0):
    """colunas no estilo do SIGO, com rótulo de valor; `linha` = (nome, valores, cor) por cima, com área; `cores` = cor por coluna"""
    H, ml, mr, mt, mb = alt, 34, 10, 18, 30
    n = len(cats)
    top = max([v for _, vs, _ in barras for v in vs] + ([v for v in linha[1]] if linha else []) + [teto])
    p = next(x for x in [1, 2, 5, 10, 20, 25, 50, 100] if top / x <= 6)
    ymax = p * (int(top / p) + 1)
    y = lambda v: mt + (H - mt - mb) * (1 - v / ymax)
    bw = (W - ml - mr) / (vagas or n)
    todas = [c for _, _, c in barras] + (cores or []) + ([linha[2]] if linha else [])
    o = ['<svg viewBox="0 0 %d %d" role="img">' % (W, H), defs_sigo(todas)]
    for k in range(0, ymax + 1, p):
        o.append('<line class="g" x1="%d" x2="%d" y1="%.1f" y2="%.1f"/><text class="ax" x="%d" y="%.1f" text-anchor="end">%s</text>'
                 % (ml, W - mr, y(k), y(k), ml - 6, y(k) + 4, k))
    o.append('<line class="x" x1="%d" x2="%d" y1="%.1f" y2="%.1f"/>' % (ml, W - mr, y(0), y(0)))
    nb = len(barras)
    lv = linha[1] if linha else None

    def yl(i, dx):
        """altura da linha a `dx` px do centro da coluna i (a linha é reta entre os pontos vizinhos)"""
        j = i - 1 if dx < 0 else i + 1
        return y(lv[i] + (lv[j] - lv[i]) * abs(dx) / bw) if dx and 0 <= j < n else y(lv[i])

    for i, c in enumerate(cats):
        x0 = ml + i * bw
        for j, (nome, vs, cor) in enumerate(barras):
            v = vs[i]
            w = bw * 0.6 / nb
            x = x0 + bw * 0.2 + j * w
            corx = cores[i] if cores else cor
            if v:
                o.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="1.5" style="fill:url(#v%s);stroke:#%s;stroke-width:1"><title>%s · %s: %s</title></rect>'
                         % (x + .5, y(v) + .5, w - 1, y(0) - y(v) - .5, corx, corx, e(c), e(nome), v))
                yb = y(v) - 5
                if lv:
                    # a linha passa por cima do número? (jul/26: coluna 6 e ponto 7, o "6" ficava coberto) então o número sobe
                    # para logo acima dela; a faixa da linha é medida na largura do número, com a folga do ponto (raio 3)
                    dxc, hw = x + w / 2 - (x0 + bw / 2), 3.3 * len(str(v)) + .5
                    ys = [yl(i, dxc - hw), yl(i, dxc + hw)] + ([yl(i, 0)] if abs(dxc) <= hw else [])
                    if min(ys) - 4 < yb and max(ys) + 4 > yb - 9:
                        yb = max(min(ys) - 6, 10)
                o.append('<text class="vl" x="%.1f" y="%.1f" text-anchor="middle">%s</text>' % (x + w / 2, yb, v))
        larg = sum(13 if ord(ch) > 0x2e80 else 7 for ch in str(c))
        pulo = max(1, -(-larg // max(int(bw) - 4, 1)))
        if i % pulo == 0:
            o.append('<text class="ax" x="%.1f" y="%d" text-anchor="middle">%s</text>' % (x0 + bw / 2, H - 10, e(c)))
    if linha:
        nome, vs, cor = linha
        xs = [ml + (i + .5) * bw for i in range(len(vs))]
        pts = " ".join("%.1f,%.1f" % (x, y(v)) for x, v in zip(xs, vs))
        o.append('<polygon points="%.1f,%.1f %s %.1f,%.1f" style="fill:url(#a%s)"/>' % (xs[0], y(0), pts, xs[-1], y(0), cor))
        o.append('<polyline points="%s" style="fill:none;stroke:#%s;stroke-width:1.5;stroke-linejoin:round"/>' % (pts, cor))
        for i, v in enumerate(vs):
            o.append('<circle cx="%.1f" cy="%.1f" r="3" style="fill:#%s;stroke:var(--pg);stroke-width:1.5"><title>%s · %s: %s</title></circle>'
                     % (ml + (i + .5) * bw, y(v), cor, e(cats[i]), e(nome), v))
    o.append("</svg>")
    return "".join(o)


def svg_barras(rots, vals, cor, lg, segundo=None, larg_rot=290, W=560):
    """barras horizontais com rótulo; `segundo` = (vals, cor) empilhado à direita"""
    lh = 28
    H = lh * len(rots) + 8
    top = max([a + (segundo[0][i] if segundo else 0) for i, a in enumerate(vals)] + [1])
    esc = (W - larg_rot - 60) / top
    o = ['<svg viewBox="0 0 %d %d" role="img">' % (W, H), defs_sigo([cor] + ([segundo[1]] if segundo else []), deitada=True)]
    for i, (r, v) in enumerate(zip(rots, vals)):
        yy = 4 + i * lh
        o.append('<text class="rt" x="%d" y="%.1f" text-anchor="end">%s</text>' % (larg_rot - 10, yy + lh / 2 + 4, e(r)))
        if v:
            o.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%d" rx="1.5" style="fill:url(#h%s);stroke:#%s;stroke-width:1"><title>%s: %s</title></rect>'
                     % (larg_rot + .5, yy + 6.5, v * esc - 1, lh - 13, cor, cor, e(r), v))
        x_fim = larg_rot + v * esc
        if segundo and segundo[0][i]:
            w2 = segundo[0][i] * esc
            o.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%d" rx="1.5" style="fill:url(#h%s);stroke:#%s;stroke-width:1"/>' % (x_fim + .5, yy + 6.5, w2 - 1, lh - 13, segundo[1], segundo[1]))
            if v:
                o.append('<text class="vl" x="%.1f" y="%.1f" text-anchor="middle">%s</text>' % (larg_rot + v * esc / 2, yy + lh / 2 + 4, v))
            o.append('<text class="vl" x="%.1f" y="%.1f" text-anchor="middle">%s</text>' % (x_fim + w2 / 2, yy + lh / 2 + 4, segundo[0][i]))
        else:
            o.append('<text class="vl" x="%.1f" y="%.1f">%s</text>' % (x_fim + 6, yy + lh / 2 + 4, v))
    o.append("</svg>")
    return "".join(o)


def svg_barras_cel(rots, vals, cor, lg, segundo=None, W=332):
    """as barras na largura do celular: o rótulo em cima da barra, à esquerda"""
    lh = 40
    H = lh * len(rots) + 2
    esc = (W - 40) / max([a + (segundo[0][i] if segundo else 0) for i, a in enumerate(vals)] + [1])
    o = ['<svg viewBox="0 0 %d %d" role="img">' % (W, H), defs_sigo([cor] + ([segundo[1]] if segundo else []), deitada=True)]
    for i, (r, v) in enumerate(zip(rots, vals)):
        yy = i * lh
        o.append('<text class="rt" x="0" y="%d">%s</text>' % (yy + 13, e(r)))
        partes = [(v, cor)] + ([(segundo[0][i], segundo[1])] if segundo else [])
        x, dentro = 0, all(not q or q * esc >= 20 for q, _ in partes)
        for q, c in partes:
            if q:
                o.append('<rect x="%.1f" y="%.1f" width="%.1f" height="15" rx="1.5" style="fill:url(#h%s);stroke:#%s;stroke-width:1"/>'
                         % (x + .5, yy + 19.5, max(q * esc - 1, 1), c, c))
                # nas duas partes os números vão dentro, se os dois couberem; senão, e na barra simples, depois da ponta
                if segundo and dentro:
                    o.append('<text class="vl" x="%.1f" y="%d" text-anchor="middle">%s</text>' % (x + q * esc / 2, yy + 31, q))
            x += q * esc
        if not segundo:
            o.append('<text class="vl" x="%.1f" y="%d">%s</text>' % (x + 6, yy + 31, v))
        elif not dentro:
            o.append('<text class="vl" x="%.1f" y="%d">%s</text>' % (x + 6, yy + 31, " + ".join(str(q) for q, _ in partes)))
    o.append("</svg>")
    return "".join(o)


def bandeira_svg(k):
    """A bandeira do idioma, o mesmo desenho do seletor do portal (30 × 21); as cores vêm das variáveis --bd-* do CSS."""
    import math
    def estrela(cx, cy, r):
        pts = []
        for i in range(10):
            a = -math.pi / 2 + i * math.pi / 5
            q = r * 0.382 if i % 2 else r
            pts.append("%.2f,%.2f" % (cx + q * math.cos(a), cy + q * math.sin(a)))
        return '<polygon points="%s" style="fill:var(--bd-cn-a)"/>' % " ".join(pts)
    o = '<svg viewBox="0 0 30 21" aria-hidden="true" focusable="false">'
    if k == "pt":
        o += ('<rect width="30" height="21" style="fill:var(--bd-br-v)"/><path d="M15 2.3 27.4 10.5 15 18.7 2.6 10.5z" style="fill:var(--bd-br-a)"/>'
              '<circle cx="15" cy="10.5" r="4.7" style="fill:var(--bd-br-z)"/><path d="M10.5 9.6q4.7-1.3 9.2 1.9" style="fill:none;stroke:var(--bd-br-b);stroke-width:.9"/>')
    elif k == "en":
        o += '<rect width="30" height="21" style="fill:var(--bd-us-v)"/>'
        for i in range(1, 13, 2):
            o += '<rect y="%.3f" width="30" height="%.3f" style="fill:var(--bd-us-b)"/>' % (i * 21 / 13, 21 / 13)
        o += '<rect width="12" height="%.3f" style="fill:var(--bd-us-z)"/>' % (7 * 21 / 13)
        for y in range(4):
            for x in range(5):
                o += '<circle cx="%.2f" cy="%.2f" r=".42" style="fill:var(--bd-us-b)"/>' % (1.4 + x * 2.3 + (y % 2) * 1.15, 1.5 + y * 2.35)
    else:
        o += ('<rect width="30" height="21" style="fill:var(--bd-cn-v)"/>' + estrela(5, 5.25, 3.15)
              + estrela(10, 2.1, 1.05) + estrela(12, 4.2, 1.05) + estrela(12, 7.35, 1.05) + estrela(10, 9.45, 1.05))
    return o + "</svg>"


CSS = """:root{color-scheme:light}
body{--pg:#FFFFFF;--marinho:#0F2A4A;--titulo:#0F2A4A;--rubrica:#004CA0;--t2:#1F2933;--t3:#5B6778;--bd:#D5DBE3;--claro:#F2F5F9;--grade:#E3E7ED;--at:#B26B00;--realce:#FFF4E5;--realce-ok:#EAF5EF}
/* tema escuro, escolhido no topo, sem script: as superfícies e os textos do SIGO escuro */
body:has(#escuro:target){color-scheme:dark;--pg:#0A0B0D;--titulo:#FAFBFC;--rubrica:#7FB0FF;--t2:#DCE1E8;--t3:#A3ABB8;--bd:#25272C;--claro:#1A1D23;--grade:#25272C;--at:#FF8A3D;--realce:#2A1F14;--realce-ok:#142A1F}
html:has(#escuro:target){background:#0A0B0D}
.ancora{position:absolute;top:0;left:0;width:0;height:0}
*{box-sizing:border-box}html{background:#FFFFFF}body{margin:0;background:var(--pg);color:var(--t2);font:14px/1.5 Calibri,Carlito,"Segoe UI",system-ui,sans-serif}
main{max-width:1180px;margin:0 auto;padding:28px 24px 40px}
.topo{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;padding-bottom:10px;border-bottom:2px solid var(--titulo)}
.topo img{height:42px;width:auto;display:block;box-sizing:content-box;border-radius:6px}
body:has(#escuro:target) .topo img{background:#FFFFFF;padding:6px 10px}
/* controles do topo: só ícone (o nome fica no title e no aria-label). Idioma = bandeira; tema = um botão que mostra o tema para
   onde se vai (lua no claro, sol no escuro); PDF = folha com seta. Sem script: o tema vai no endereço (:target). */
.topo .data{font-size:12px;color:var(--t3);text-align:right}
.ctl{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-bottom:8px}
.lg{display:inline-flex;height:30px;border:1px solid var(--bd);border-radius:8px;padding:2px;gap:2px;
--bd-br-v:#009B3A;--bd-br-a:#FEDF00;--bd-br-z:#002776;--bd-br-b:#FFFFFF;--bd-us-v:#B22234;--bd-us-b:#FFFFFF;--bd-us-z:#3C3B6E;--bd-cn-v:#EE1C25;--bd-cn-a:#FFFF00}
.lg a,.lg b{display:inline-flex;align-items:center;justify-content:center;width:34px;border-radius:6px}
.lg b{background:var(--claro)}
.ctl svg{display:block;flex:none}
.lg svg{width:20px;height:14px;border-radius:2px;box-shadow:0 0 0 1px var(--bd)}
.lg a svg{opacity:.5;filter:saturate(.5);transition:opacity .15s,filter .15s}.lg a:hover svg,.lg a:focus-visible svg{opacity:1;filter:none}
/* os links de idioma levam o tema: um par para o claro, outro para o escuro; só um aparece */
.lg .le{display:none}body:has(#escuro:target) .lg .lc{display:none}body:has(#escuro:target) .lg .le{display:inline-flex}
.ib{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border:1px solid var(--bd);border-radius:8px;color:var(--t3);transition:color .15s,border-color .15s}
.ib:hover{color:var(--rubrica);border-color:var(--rubrica)}
.ib svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ib.cl{display:none}body:has(#escuro:target) .ib.cl{display:inline-flex}body:has(#escuro:target) .ib.es{display:none}
.ib:focus-visible,.lg a:focus-visible{outline:2px solid var(--rubrica);outline-offset:1px}
@media (prefers-reduced-motion:reduce){.lg a svg,.ib{transition:none}}
.rot{margin:22px 0 4px;font-size:11.5px;letter-spacing:.28em;text-transform:uppercase;color:var(--t3)}
h1{margin:0;font-size:26px;line-height:1.25;color:var(--titulo);font-weight:700}.sub{color:var(--t3);font-size:13px;margin:6px 0 22px}
/* faixa de indicadores: dois cartões de cinco. As quatro linhas (grupo, rótulo, número, nota) são da grade de fora e descem
   por subgrade até cada indicador: rótulo, número e nota ficam na mesma altura nos dez, qualquer que seja o tamanho do texto. */
.ind{display:grid;grid-template-columns:minmax(0,var(--ca,1fr)) minmax(0,var(--cb,1fr));grid-template-rows:repeat(4,auto);column-gap:20px;margin-bottom:26px}
.gr{display:grid;grid-template-columns:repeat(var(--n,5),minmax(0,1fr));grid-template-rows:subgrid;grid-row:span 4;border:1px solid var(--bd);border-radius:10px;padding:12px 4px 14px;break-inside:avoid}
.gr h3{grid-column:1/-1;margin:0 12px 12px;padding-bottom:7px;border-bottom:1px solid var(--bd);font-size:11.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--titulo)}
.it{display:grid;grid-template-rows:subgrid;grid-row:span 3;min-width:0;padding:0 12px;border-left:1px solid var(--bd)}.gr div:first-of-type{border-left:0}
.it b{align-self:end;font-size:12px;line-height:1.3;font-weight:400;color:var(--t3)}
.it strong{margin:2px 0 3px;font-size:26px;line-height:1.15;color:var(--titulo);font-variant-numeric:tabular-nums}
.it span{font-size:11.5px;line-height:1.35;color:var(--t3)}.it.at strong,.it.at span{color:var(--at)}
h2{margin:0 0 8px;padding-bottom:5px;border-bottom:1px solid var(--bd);font-size:15px;color:var(--titulo)}
.sec{margin-bottom:26px}.g2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px;margin-bottom:26px}.g2 .sec{margin:0}
svg{display:block;width:100%;height:auto}svg text{font:12px Calibri,Carlito,"Segoe UI",system-ui,sans-serif}
svg .ax{fill:var(--t3);font:11.5px "IBM Plex Mono",Consolas,ui-monospace,monospace}svg .rt{fill:var(--t2)}svg .vl{fill:var(--titulo);font-weight:700}svg .vb{fill:#FFFFFF;font-weight:700}svg .g{stroke:var(--grade);stroke-width:1}svg .x{stroke:#C5CCD6;stroke-width:1}
.leg{display:flex;gap:18px;font-size:12px;color:var(--t3);margin-top:4px}.leg i{display:inline-block;width:10px;height:10px;margin-right:6px;vertical-align:-1px}
.tb{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:12.5px}
th{background:var(--marinho);color:#FFFFFF;font-weight:700;text-align:left;padding:6px 9px;white-space:nowrap;position:sticky;top:0}
td{padding:5px 9px;border-bottom:1px solid var(--bd);white-space:nowrap}td.n{text-align:right;font-variant-numeric:tabular-nums}
tr.f td{background:var(--realce)}tr.d td{background:var(--realce-ok)}
details>summary{cursor:pointer;color:var(--rubrica);font-size:13px;margin:4px 0 8px}.tb.alta{max-height:620px;overflow:auto;border:1px solid var(--bd)}
.nota{font-size:12px;color:var(--t3);margin:6px 0}
.rodape{margin-top:28px;padding-top:8px;border-top:1px solid var(--bd);font-size:11.5px;color:var(--t3)}
/* tela estreita (só tela: a folha do PDF tem ~1030 px de largura e mantém o arranjo largo) */
@media screen and (max-width:1100px){.ind{grid-template-columns:minmax(0,1fr)}.gr+.gr{margin-top:16px}}
@media screen and (max-width:900px){.g2{grid-template-columns:minmax(0,1fr)}}
@media screen and (max-width:700px){.gr{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:none;grid-row:auto;row-gap:14px}
.gr h3{margin-bottom:0}.it{display:block;grid-row:auto}.it b,.it strong,.it span{display:block}.gr div:nth-of-type(2n+1){border-left:0}}
/* folha do PDF: nada pode passar da largura da folha, senão o navegador encolhe a página INTEIRA para caber (era o que deixava a
   letra em 4,8 pt). Por isso as colunas de texto longo (td.w) e os cabeçalhos quebram linha, e os tamanhos vão em pt. */
@media print{main{padding:0;max-width:none}.sec{break-inside:avoid}.sec:has(table){break-inside:auto}h2{break-after:avoid}.ctl{display:none}details>summary{display:none}
.tb,.tb.alta{max-height:none;overflow:visible;border:0}th{position:static;white-space:normal;vertical-align:bottom}td.w{white-space:normal}
table{font-size:8pt;line-height:1.3}td,th{padding:3px 5px}tr{break-inside:avoid}thead{display:table-header-group}
.nota{font-size:8.5pt}.rodape{font-size:8pt}.it{padding:0 9px}.gr h3{margin-left:9px;margin-right:9px}}"""


def monta_html(lg, para_pdf=False):
    t = lambda s, *a: T(s, lg, *a)
    nf = lambda v: fmt_n(v, lg)
    logo = "data:image/png;base64," + base64.b64encode(open(LOGO, "rb").read()).decode("ascii")
    nomes_lg = {"pt": "Português", "en": "English", "zh": "中文"}
    def link_lg(x, tema):
        return ('<a class="%s" href="%s%s.html#%s" hreflang="%s" title="%s" aria-label="%s">%s</a>'
                % ("lc" if tema == "claro" else "le", BASE_NOME, SUF[x], tema, x, nomes_lg[x], nomes_lg[x], bandeira_svg(x)))
    troca_lg = '<nav class="lg" aria-label="%s">%s</nav>' % (e(t("Idioma")), "".join(
        ('<b title="%s" aria-label="%s" aria-current="true">%s</b>' % (nomes_lg[x], nomes_lg[x], bandeira_svg(x))) if x == lg
        else (link_lg(x, "claro") + link_lg(x, "escuro")) for x in LANGS))
    ico = lambda d: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">%s</svg>' % d
    pdf_link = '<a class="ib" href="%s%s.pdf" download title="%s" aria-label="%s">%s</a>' % (
        BASE_NOME, SUF[lg], e(t("Baixar PDF")), e(t("Baixar PDF")),
        ico('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6"/><path d="m9.5 14.5 2.5 2.5 2.5-2.5"/>'))
    seletor_tema = ('<a class="ib es" href="#escuro" title="%s" aria-label="%s">%s</a><a class="ib cl" href="#claro" title="%s" aria-label="%s">%s</a>' % (
        e(t("Tema escuro")), e(t("Tema escuro")), ico('<path d="M20 14.2A8 8 0 0 1 9.8 4a8 8 0 1 0 10.2 10.2z"/>'),
        e(t("Tema claro")), e(t("Tema claro")),
        ico('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>')))
    o = ['<!doctype html><html lang="%s"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
         % {"pt": "pt-BR", "en": "en", "zh": "zh-CN"}[lg],
         "<title>%s</title><style>%s</style></head><body><span class=\"ancora\" id=\"claro\"></span><span class=\"ancora\" id=\"escuro\"></span><main>" % (e(t("Falhas, substituições e estoque de inversores e fusíveis")), CSS),
         '<header class="topo"><img src="%s" alt="Intrepid Participações S.A."><div class="data">%s<div>%s</div></div></header>'
         % (logo, '<div class="ctl">' + troca_lg + seletor_tema + pdf_link + "</div>", e(t("Lançamentos até {0}", data_txt(REF, lg)))),
         '<div class="rot">%s</div><h1 style="margin-bottom:22px">%s</h1>' % (
             e(t("Relatório de inversores e fusíveis")), e(t("Falhas, substituições e estoque de inversores e fusíveis")))]
    grupos = indicadores_curtos(lg)
    # a largura de cada cartão segue o número de itens; os rótulos do grupo Inversores são mais longos ("Últimos 30 dias", "Substituições"),
    # então, com o sexto número, ele leva 10 % a mais por item, para o rótulo seguir numa linha a 1240 px; sem ele, 1 : 1 como antes
    o.append('<section class="ind" style="--ca:%.1ffr;--cb:%dfr">' % (len(grupos[0][1]) * (1.1 if len(grupos[0][1]) > len(grupos[1][1]) else 1), len(grupos[1][1])) + "".join(
        '<div class="gr" style="--n:%d"><h3>%s</h3>%s</div>' % (len(itens), e(nome), "".join(
            '<div class="it%s"><b>%s</b><strong>%s</strong><span>%s</span></div>' % (" at" if cor else "", e(r), nf(v), e(c))
            for r, v, c, cor in itens)) for nome, itens in grupos) + "</section>")

    def sec(titulo, corpo, leg=None):
        lg_html = ('<div class="leg">%s</div>' % "".join('<span><i style="background:#%s"></i>%s</span>' % (c, e(n)) for n, c in leg)) if leg else ""
        return '<section class="sec"><h2>%s</h2>%s%s</section>' % (e(titulo), corpo, lg_html)
    def duas(larga, *estreitas):
        """o gráfico da tela larga e o do celular (o estilo mostra um dos dois); a folha do PDF só leva o da tela larga. Os degradês do
        celular têm nome próprio: o navegador não pinta com o degradê de um gráfico escondido"""
        if para_pdf:
            return larga
        return '<div class="lar">%s</div><div class="cel">%s</div>' % (larga, re.sub(r'(<linearGradient id="|url\(#)([hva][0-9A-Fa-f]{6})', r"\1c\2", "".join(estreitas)))
    teto = max([max(x[1], x[2]) for x in POR_MES] + [1])
    cats = [mes(d, lg) for d, _, _ in POR_MES]
    o.append(sec(t("Substituições de inversores e fusíveis danificados por mês da falha"),
                 duas(svg_colunas(cats, [(t("Substituições de inversores"), [x[1] for x in POR_MES], COMPLEXO)], lg,
                             linha=(t("Fusíveis danificados"), [x[2] for x in POR_MES], ATENCAO)),
                      # no celular, 12 meses por faixa, na mesma escala
                      *[svg_colunas(cats[k:k + 12], [(t("Substituições de inversores"), [x[1] for x in POR_MES[k:k + 12]], COMPLEXO)], lg,
                                    linha=(t("Fusíveis danificados"), [x[2] for x in POR_MES[k:k + 12]], ATENCAO), alt=190, W=332, teto=teto, vagas=12)
                        for k in range(0, len(cats), 12)]),
                 [(t("Substituições de inversores"), COMPLEXO), (t("Fusíveis danificados"), ATENCAO)]))
    us = ["M%d" % u for u, *_ in POR_USINA]
    cu = [COR_USINA[u] for u, *_ in POR_USINA]
    o.append('<div class="g2">' + sec(t("Substituições de inversores por usina"), duas(svg_colunas(us, [(t("Substituições de inversores"), [x[1] for x in POR_USINA], COMPLEXO)], lg, alt=250, W=560, cores=cu), svg_colunas(us, [(t("Substituições de inversores"), [x[1] for x in POR_USINA], COMPLEXO)], lg, alt=200, W=332, cores=cu)))
             + sec(t("Fusíveis danificados por usina"), duas(svg_colunas(us, [(t("Fusíveis danificados"), [x[2] for x in POR_USINA], COMPLEXO)], lg, alt=250, W=560, cores=cu), svg_colunas(us, [(t("Fusíveis danificados"), [x[2] for x in POR_USINA], COMPLEXO)], lg, alt=200, W=332, cores=cu))) + "</div>")
    o.append('<div class="g2">' + sec(t("Tipos de falha · 10 códigos mais frequentes"), duas(svg_barras([rot_cod(c, lg) for c in TOP], [CNT[c] for c in TOP], COMPLEXO, lg, larg_rot=270), svg_barras_cel([rot_cod(c, lg) for c in TOP], [CNT[c] for c in TOP], COMPLEXO, lg)))
             + sec(t("Condição do inversor na falha"), duas(svg_barras([t(c) for c in CONDS], [CCNT[c] for c in CONDS], COMPLEXO, lg, larg_rot=210), svg_barras_cel([t(c) for c in CONDS], [CCNT[c] for c in CONDS], COMPLEXO, lg))) + "</div>")
    o.append('<div class="g2">' + sec(t("Fusíveis danificados por fase"), duas(svg_colunas(["L1", "L2", "L3"], [(t("Fusíveis danificados"), [FASE[f] for f in ("L1", "L2", "L3")], ATENCAO)], lg, alt=220, W=560), svg_colunas(["L1", "L2", "L3"], [(t("Fusíveis danificados"), [FASE[f] for f in ("L1", "L2", "L3")], ATENCAO)], lg, alt=180, W=332)))
             + sec(t("Estoque de inversores · disponíveis e já usados"),
                   duas(svg_barras([t("Inversores novos"), t("Inversores reparados")], [QT[("Novo", "Disponível")], QT[("Reparado", "Disponível")]], OK_SIGO, lg,
                              segundo=([QT[("Novo", "Usado")], QT[("Reparado", "Usado")]], NEUTRO), larg_rot=170),
                        svg_barras_cel([t("Inversores novos"), t("Inversores reparados")], [QT[("Novo", "Disponível")], QT[("Reparado", "Disponível")]], OK_SIGO, lg,
                                       segundo=([QT[("Novo", "Usado")], QT[("Reparado", "Usado")]], NEUTRO))),
                   [(t("Disponíveis"), OK_SIGO), (t("Usados"), NEUTRO)]) + "</div>")

    def tabela(cab, linhas, nums=(), cls=None, longos=()):
        # longos = colunas de texto corrido: na folha do PDF elas quebram linha para a tabela caber na largura (na tela, não)
        h = "<tr>" + "".join("<th>%s</th>" % e(c) for c in cab) + "</tr>"
        corpo = []
        for i, l in enumerate(linhas):
            corpo.append('<tr%s>' % (' class="%s"' % cls[i] if cls and cls[i] else "") +
                         "".join('<td%s>%s</td>' % (' class="n"' if j in nums else ' class="w"' if j in longos else "", e(v)) for j, v in enumerate(l)) + "</tr>")
        # mais de 4 colunas: no celular cada linha vira um cartão, e o nome da coluna vem daqui
        cel = "" if para_pdf or len(cab) <= 4 else ' class="tc%s" style="%s"' % (" t9" if len(cab) == 9 else "", e(";".join('--c%d:"%s"' % (j, c) for j, c in enumerate(cab, 1))))
        assert len(cab) <= 16 and not any(ch in str(c) for c in cab for ch in '"\\'), "cabeçalho que o cartão do celular não escreve"
        return "<table%s><thead>%s</thead><tbody>%s</tbody></table>" % (cel, h, "".join(corpo))
    rep = [[v[0]["pos"], "Mauriti %d" % v[0]["u"], len(v), data_txt(v[0]["dref"], lg), data_txt(v[-1]["dref"], lg),
            (v[-1]["dref"] - v[0]["dref"]).days, " · ".join(str(x["item"]) for x in v), sum(x["qtd"] for x in v), v[-1]["sn_inst"] or ""] for v in repet]
    o.append(sec(t("Posições com mais de uma substituição"), '<div class="tb">' + tabela(
        [t("Posição"), t("Usina"), t("Substituições"), t("1ª falha"), t("Última falha"), t("Dias entre as duas"), t("Itens no controle"),
         t("Fusíveis danificados"), t("Série instalado hoje")], rep, nums=(2, 5, 7), longos=(6,)) + "</div>"))
    ordem = sorted(ocorr, key=lambda x: -x["item"])
    linhas = [[x["item"], data_txt(x["data"], lg), data_txt(x["data_sub"], lg), "Mauriti %d" % x["u"], "TS%d" % x["ts"], "INV%02d" % x["inv"],
               x["codk"] if x["codk"] != "Sem código" else t("Sem código"), nome_falha(x, lg) or "", desc_falha(x, lg) or "", t(x["resp"]) if x["resp"] else "",
               t(x["tipo"]) if x["tipo"] else "", x["qtd"] or "", " / ".join(x["fases"]), x["sn_ret"] or "", x["sn_inst"] or "", x["chamado"] or ""]
              for x in ordem]
    o.append(sec(t("Falhas e substituições"), '<details><summary>%s</summary><div class="tb alta">%s</div></details>' % (
        e(t("Mostrar as {0} substituições", T_SUB)),
        tabela([t("Item"), t("Data da falha"), t("Data da substituição"), t("Usina"), t("Eletrocentro"), t("Inversor"), t("Código de falha"),
                t("Falha"), t("Descrição da falha"), t("Responsável pelo serviço"), t("Instalado (novo ou reparado)"), t("Fusíveis danificados"),
                t("Fases atuadas"), t("Série retirado"), t("Série instalado"), t("Chamado Sungrow")], linhas, nums=(0, 11), longos=(7, 8, 9, 15),
               cls=["f" if x["qtd"] else "" for x in ordem]))))
    inv = []
    for k, (tp, cod, x) in enumerate(LISTA, 1):
        sit = SIT.get(x["sit"], x["sit"])
        oo = inst.get(x["sn"]) if sit == "Usado" else None
        inv.append([k, t(tp), cod or "", x["sn"], t(sit), x["ordem"] if sit == "Disponível" else "", oo["pos"] if oo else "", data_txt(oo["data_sub"], lg) if oo else ""])
    resumo_inv = tabela(["", t("Disponíveis"), t("Usados"), t("Total")],
                        [[t(tp), QT[(tp, "Disponível")], QT[(tp, "Usado")], QT[(tp, "Disponível")] + QT[(tp, "Usado")]] for tp in ("Novo", "Reparado")], nums=(1, 2, 3))
    espec = tabela([t("Campo"), t("Valor"), t("Fonte")], [
        [t("Fabricante e designação"), "Bussmann 400NHG2S-900-H", t("Sungrow LST-5401 e LST-5402 rev 10")],
        [t("Alternativo aceito"), "Sinofuse RT331-2-Q5Z-400A 800V-T", t("Sungrow LST-5401 e LST-5402 rev 10")],
        [t("Tamanho · corrente · tensão"), "NH 2 · 400 A · 900 V", t("Designação do fabricante")],
        [t("Onde fica"), t("Painel de baixa tensão do skid, na saída de cada inversor (junto da seccionadora QS)"), t("Sungrow LST-5401 e LST-5402 rev 10")],
        [t("Fases"), t("L1, L2 e L3 · 3 por inversor"), t("66 no skid MVS7040-LV (22 inversores); 33 no MVS3520-LV (11)")],
        [t("Código no almoxarifado"), "", t("Sem código na origem (pendente)")]], longos=(1, 2))
    indic = tabela([t("Indicador"), t("Quantidade"), t("Como se obtém")], [
        [t("Instalados no parque"), nf(INVERSORES * FUS_POR_INV), t("{0} inversores × 3 fases", nf(INVERSORES))],
        [t("Recebidos (entradas e ajustes)"), T_REC, t("Movimentos abaixo")],
        [t("Consumidos desde o item {0}", ITEM_INI_SALDO), T_CONS, t("Critério do saldo na origem (base inicial de 18/08/2026)")],
        [t("Disponíveis em estoque"), T_REC - T_CONS, t("Recebidos − consumidos")],
        [t("Reserva recomendada"), RESERVA_FUS, t("Sungrow LST-5405 rev 10, item 12")],
        [t("Diferença para a recomendada"), T_REC - T_CONS - RESERVA_FUS, t("Negativo = abaixo da recomendada")],
        [t("Danificados (todo o histórico)"), T_FUS, t("Aba Falhas e substituições")]], nums=(1,), cls=["", "", "", "d", "", "", ""], longos=(2,))
    movs = tabela([t("Data"), t("Movimento"), t("Quantidade"), t("Observação (da origem)")],
                  [[data_txt(x["data"], lg), t(mov(x)), x["qtd"], x["obs"] or ""] for x in entradas], nums=(2,), longos=(3,))
    o.append('<div class="g2">' + sec(t("Inversores Sungrow SG350HX"), '<div class="tb">' + resumo_inv + '</div><details><summary>%s</summary><div class="tb alta">%s</div></details>'
                                      % (e(t("Mostrar a lista de inversores ({0})", len(LISTA))), tabela([t(x) for x in ["Nº", "Tipo", "Código do material", "Número de série", "Situação", "Ordem de uso", "Instalado em", "Data da instalação"]],
                                                                                                         inv, nums=(0, 5), cls=["d" if r[4] == t("Disponível") else "" for r in inv])))
             + sec(t("Fusível NH do inversor"), '<div class="tb">' + espec + "</div>") + "</div>")
    o.append('<div class="g2">' + sec(t("Fusíveis"), '<div class="tb">' + indic + "</div>") + sec(t("Movimentos de estoque"), '<div class="tb">' + movs + "</div>") + "</div>")
    o.append('<p class="nota">%s</p>' % e(t("Notas: tipo de falha = código e nome do manual Sungrow registrados na origem (\"sem código\" = a origem não registrou). Condição = agrupamento da descrição por palavra-chave. Mês = mês da falha. Fusível: Bussmann 400NHG2S-900-H, NH 2, 400 A, 900 V, um por fase em cada inversor (Sungrow LST-5401 e LST-5402); reserva recomendada de 40 (LST-5405).")))
    o.append('<p class="nota">%s</p>' % e(t("Responsável pelo serviço = EPC nas trocas até {0}; O&M Intrepid a partir de {1} (data da substituição).", data_txt(CORTE_OM - dt.timedelta(days=1), lg), data_txt(CORTE_OM, lg))))
    if lg != "pt":
        o.append('<p class="nota">%s</p>' % e(t("A descrição da falha e a observação dos movimentos são o texto livre da origem: saem em inglês quando a origem traz a versão em inglês e, nos demais casos, como foram lançados.")))
    o.append('<footer class="rodape">%s</footer></main></body></html>\n' % e(t("Intrepid Participações S.A. — Complexo Fotovoltaico Mauriti")))
    s = "".join(o)
    if para_pdf:
        # a folha: A4 deitado, as listas abertas e só a paginação à direita. A Intrepid aparece como no HTML: a logo no topo da
        # 1ª página e o rodapé uma vez, no fim (humano, 20/11/2026: "não quero a Intrepid em todas as páginas, faça igual ao html")
        a, resto = t("Página &P de &N").split("&P")
        b, c = resto.split("&N")
        pag = '"%s" counter(page) "%s" counter(pages) "%s"' % (a, b, c)
        folha = ('<style>@page{size:A4 landscape;margin:12mm 12mm 15mm;'
                 '@bottom-right{content:%s;font:8pt Calibri,Carlito,sans-serif;color:#5B6778}}'
                 # a folha mantém o arranjo da tela larga (indicadores em dois cartões de cinco, gráficos em pares); as tabelas vão em coluna única
                 '.g2:not(:has(svg)){grid-template-columns:minmax(0,1fr)}.g2:has(svg){break-inside:avoid}</style>'
                 % pag)
        s = s.replace("</head>", folha + "</head>", 1).replace("<details>", "<details open>")
    assert "<script" not in s.lower(), "o HTML não leva script"
    return s.encode("utf-8")


CSS_IDIOMAS = """
/* um arquivo, três idiomas (08/12/2026): a bandeira marca o botão de rádio do idioma, e só a folha dele aparece. Sem script e sem abrir
   outro arquivo: funciona no visualizador do WeCom, no WhatsApp, no e-mail e salvo no computador */
.ri{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
main{display:none}#lg-pt:checked~.m-pt,#lg-en:checked~.m-en,#lg-zh:checked~.m-zh{display:block}
.lg label{display:inline-flex;align-items:center;justify-content:center;width:34px;border-radius:6px;cursor:pointer}
.lg label svg{opacity:.5;filter:saturate(.5);transition:opacity .15s,filter .15s}.lg label:hover svg{opacity:1;filter:none}
.ri:focus-visible~main .lg b{outline:2px solid var(--rubrica);outline-offset:1px}
@media (prefers-reduced-motion:reduce){.lg label svg{transition:none}}
/* celular (08/12/2026): tudo na largura da tela. Cada gráfico tem uma versão estreita (.cel), com a letra no tamanho de leitura; a
   tabela de muitas colunas vira um cartão por linha, com o nome da coluna em cada valor (--c1, --c2…); a curta quebra linha */
.cel{display:none}
@media screen and (max-width:700px){html{-webkit-text-size-adjust:100%;text-size-adjust:100%}main{padding:18px 14px 28px}
.lar{display:none}.cel{display:block}.cel svg{max-width:480px;margin:0 auto}.cel svg+svg{margin-top:10px}
.topo{flex-wrap:wrap;gap:12px}.topo img{height:auto;width:232px;max-width:100%}
.topo .data{width:100%;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;text-align:left}.ctl{margin:0}
.rot{margin-top:16px;letter-spacing:.14em}h1{font-size:22px}
.leg{flex-wrap:wrap;gap:4px 18px}
.tb td,.tb th{white-space:normal;overflow-wrap:anywhere;padding:6px 7px}.tb th{overflow-wrap:normal;vertical-align:bottom}
.tb.alta{max-height:520px;border:0}
.tc,.tc tbody{display:block}.tc thead{display:none}
.tc tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-auto-flow:dense;align-items:end;gap:7px 10px;margin:0 0 10px;padding:10px 12px;border:1px solid var(--bd);border-radius:10px}
.tb .tc td{display:block;padding:0;border:0;text-align:left;background:none}.tb .tc td:empty{display:none}
.tc td::before{display:block;font-size:11.5px;line-height:1.35;font-weight:400;color:var(--t3)}
.tc td:first-child{grid-column:1/-1;font-size:14px;font-weight:700;color:var(--titulo)}.tc td.w{grid-column:1/-1}.tc.t9 td.w{grid-column:auto}
.tc tr.f{background:var(--realce)}.tc tr.d{background:var(--realce-ok)}
.tc td:nth-child(1)::before{content:var(--c1)}.tc td:nth-child(2)::before{content:var(--c2)}.tc td:nth-child(3)::before{content:var(--c3)}.tc td:nth-child(4)::before{content:var(--c4)}.tc td:nth-child(5)::before{content:var(--c5)}.tc td:nth-child(6)::before{content:var(--c6)}.tc td:nth-child(7)::before{content:var(--c7)}.tc td:nth-child(8)::before{content:var(--c8)}.tc td:nth-child(9)::before{content:var(--c9)}.tc td:nth-child(10)::before{content:var(--c10)}.tc td:nth-child(11)::before{content:var(--c11)}.tc td:nth-child(12)::before{content:var(--c12)}.tc td:nth-child(13)::before{content:var(--c13)}.tc td:nth-child(14)::before{content:var(--c14)}.tc td:nth-child(15)::before{content:var(--c15)}.tc td:nth-child(16)::before{content:var(--c16)}}
"""


def junta_idiomas(lg, folhas, pdfs):
    """O HTML que se baixa e se envia: as três folhas num arquivo, aberto no idioma lg (a folha dele vem primeiro: é a que a aba
    Relatório do SIGO lê). folhas = {idioma: monta_html(idioma)}; pdfs = {idioma: os bytes do PDF}, que vão DENTRO do
    arquivo: o botão de PDF funciona sem o arquivo ao lado (humano, 08/12/2026: o HTML que baixa o PDF vai sozinho ao WeCom)."""
    nomes_lg = {"pt": "Português", "en": "English", "zh": "中文"}
    FIM = "</main></body></html>\n"

    def parte(x):
        s = folhas[x].decode("utf-8")
        assert s.count("<main>") == 1 and s.count(FIM) == 1 and s.endswith(FIM), "a folha %s mudou de forma" % x
        topo, corpo = s[:-len(FIM)].split("<main>")
        corpo, n = re.subn(r'(<nav class="lg"[^>]*>).*?</nav>', lambda m: m.group(1) + "".join(
            ('<b title="%s" aria-label="%s" aria-current="true">%s</b>' if y == x else '<label for="lg-' + y + '" title="%s" aria-label="%s">%s</label>')
            % (nomes_lg[y], nomes_lg[y], bandeira_svg(y)) for y in LANGS) + "</nav>", corpo, flags=re.S)
        assert n == 1, "a folha %s tem %d seletores de idioma" % (x, n)
        # degradês com nome próprio por idioma: o navegador não pinta com o degradê que está numa folha escondida
        corpo = re.sub(r'(<linearGradient id="|url\(#)(c?[hva][0-9A-Fa-f]{6})', lambda m: m.group(1) + x + "-" + m.group(2), corpo)
        rel = 'href="%s%s.pdf" download ' % (BASE_NOME, SUF[x])
        assert corpo.count(rel) == 1 and pdfs[x][:5] == b"%PDF-", "o botão de PDF da folha %s mudou" % x
        corpo = corpo.replace(rel, 'href="data:application/pdf;base64,%s" download="%s%s.pdf" ' % (base64.b64encode(pdfs[x]).decode("ascii"), BASE_NOME, SUF[x]))
        return topo, corpo
    ordem = [lg] + [x for x in LANGS if x != lg]
    topo = parte(lg)[0]
    assert topo.count("</style></head>") == 1
    s = topo.replace("</style></head>", CSS_IDIOMAS + "</style></head>") + "".join(
        '<input class="ri" type="radio" name="idioma" id="lg-%s" aria-label="%s" autocomplete="off"%s>' % (x, nomes_lg[x], " checked" if x == lg else "")
        for x in LANGS) + "".join('<main class="m-%s" lang="%s">%s</main>' % (x, {"pt": "pt-BR", "en": "en", "zh": "zh-CN"}[x], parte(x)[1]) for x in ordem) + "</body></html>\n"
    assert "<script" not in s.lower(), "o HTML não leva script"
    assert 'hreflang=' not in s and not re.search(r'href="[^"#]*\.html', s), "sobrou link para o arquivo de outro idioma"
    alvo, uso = re.findall(r'<linearGradient id="([^"]+)"', s), set(re.findall(r"url\(#([^)]+)\)", s))
    assert uso and uso <= set(alvo), "degradê sem definição: %s" % sorted(uso - set(alvo))[:3]
    return s.encode("utf-8")


NAVEGADORES = [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
               r"C:\Program Files\Google\Chrome\Application\chrome.exe"]
# downloads-inversores-nuvem (19/12/2026): na nuvem (Linux) é o Chrome do executor
NAVEGADORES += [x for x in (os.environ.get("CHROME"), shutil.which("google-chrome"), shutil.which("chromium"),
                            shutil.which("chromium-browser")) if x]


LETRA_MIN_PT = 7.5   # menor letra aceita no PDF (o eixo dos gráficos em par sai com 7,8 pt; a tabela, com 8 pt)


def confere_letra_pdf(b):
    """Auditoria da letra do PDF: mede o tamanho REAL de cada trecho de texto. Se alguma coisa passar da largura da folha, o
    navegador encolhe a página inteira e a letra cai (em 20/11/2026, 92 % do texto saía com 4,8 pt); aqui isso reprova a geração."""
    import pymupdf
    menor, onde = 99.0, ""
    for i, pg in enumerate(pymupdf.open("pdf", b)):
        for bl in pg.get_text("dict")["blocks"]:
            for l in bl.get("lines", []):
                for sp in l["spans"]:
                    if sp["text"].strip() and sp["size"] < menor:
                        menor, onde = sp["size"], "pág. %d, %r" % (i + 1, sp["text"].strip()[:30])
    assert menor >= LETRA_MIN_PT - 0.05, "letra de %.1f pt no PDF (%s); o mínimo é %.1f pt" % (menor, onde, LETRA_MIN_PT)
    return menor


# limite de cada PDF no navegador. Eram 180 s; em 20/11/2026, com a máquina carregada, o PDF de ~20 s passou disso e a rodada falhou.
# São 3 PDF por rodada e a tarefa dá 1200 s ao gerador inteiro: 3 × 360 s cabem. Cada PDF pronto fica guardado (.fonte), então uma
# rodada que falhe no terceiro só refaz o terceiro na seguinte.
PDF_LIMITE_S = 360
# Em 21/11/2026 (09:52 e 10:47) o Edge sem janela saiu sem gravar nada (PDF de 0 bytes) nas rodadas lançadas à mão pelo terminal de
# uma sessão do Claude; pela tarefa agendada (10:01) o mesmo HTML deu certo. Nesse ambiente o Edge sai em 0,2 s, código 0, com qualquer
# opção, e o Chrome grava o mesmo PDF em 10 s (mesmas páginas, mesma letra). Quando o navegador não grava o arquivo, tentar de novo com
# o PRÓXIMO navegador instalado (Edge, Chrome, Edge…), perfil novo e uma pausa. Só nesse caso: o tempo esgotado (TimeoutExpired) não
# se repete, porque 3 PDF × 360 s já ocupam o tempo do gerador.
PDF_TENTATIVAS = 3
PDF_PAUSA_S = 20


def edge_pdf(nav, src, out, perfil):
    """Uma chamada ao navegador; devolve os bytes do PDF (vazio quando ele não gravou) e o fim do que ele disse."""
    # downloads-inversores-nuvem: no Linux do executor o Chrome roda sem a caixa de areia (como o boletim); o endereço vale nos dois
    linux = ["--no-sandbox"] if sys.platform.startswith("linux") else []
    r = subprocess.run([nav, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--no-first-run"] + linux +
                       ["--user-data-dir=" + perfil, "--print-to-pdf=" + out,
                        "file:///" + src.replace("\\", "/").lstrip("/")], capture_output=True, timeout=PDF_LIMITE_S)
    b = open(out, "rb").read() if os.path.exists(out) else b""
    fala = (r.stderr or b"").decode("utf-8", "replace").strip().splitlines()[-1:]
    return b, "código %s%s" % (r.returncode, (", " + fala[0][:120]) if fala else "")


def pdf_de(html_bytes, destino):
    """O PDF do HTML de impressão, pelo Edge sem janela. Reaproveita o PDF anterior quando o HTML é o mesmo (sha256 no .fonte):
    o Edge grava a data no PDF, e sem isso o arquivo mudaria a cada rodada e a tarefa o reenviaria toda hora."""
    fonte = destino + ".fonte"
    h = hashlib.sha256(html_bytes).hexdigest()
    if os.path.exists(destino) and os.path.exists(fonte) and io.open(fonte, encoding="ascii").read().strip() == h:
        return open(destino, "rb").read(), False
    navs = [x for x in NAVEGADORES if os.path.exists(x)]
    assert navs, "nenhum navegador para gerar o PDF"
    tmp = tempfile.mkdtemp(prefix="pdf_invfus_")
    try:
        src, out = os.path.join(tmp, "p.html"), os.path.join(tmp, "p.pdf")
        open(src, "wb").write(html_bytes)
        for t in range(1, PDF_TENTATIVAS + 1):
            if os.path.exists(out):
                os.remove(out)
            nav = navs[(t - 1) % len(navs)]
            b, fala = edge_pdf(nav, src, out, os.path.join(tmp, "perfil%d" % t))
            if b[:5] == b"%PDF-" and len(b) > 20000:
                if t > 1:
                    print("PDF %s saiu na tentativa %d (%s)" % (os.path.basename(destino), t, os.path.basename(nav)))
                break
            print("PDF %s não gravado na tentativa %d (%s; %d bytes; %s)" % (os.path.basename(destino), t, os.path.basename(nav), len(b), fala))
            if t < PDF_TENTATIVAS:
                time.sleep(PDF_PAUSA_S)
        assert b[:5] == b"%PDF-" and len(b) > 20000, "o PDF não foi gerado (%d bytes em %d tentativas; %s)" % (len(b), PDF_TENTATIVAS, fala)
        # o Edge grava milhares de objetos soltos: recompactar (sem perda, mesmas páginas) leva o arquivo de ~1,6 MB a ~0,4 MB
        import pymupdf
        doc = pymupdf.open("pdf", b)
        n = doc.page_count
        # downloads-inversores-nuvem: sem data de gravação nem identificador aleatório, o mesmo HTML dá o mesmo PDF byte a byte
        # (na nuvem não há o .fonte da rodada anterior para reaproveitar)
        doc.set_metadata({})
        doc.del_xml_metadata()
        if doc.xref_get_key(-1, "ID")[0] != "null":
            doc.xref_set_key(-1, "ID", "null")
        b = doc.tobytes(garbage=4, deflate=True, use_objstms=1, no_new_id=True)
        assert pymupdf.open("pdf", b).page_count == n, "a compactação mudou o PDF"
        confere_letra_pdf(b)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    open(destino, "wb").write(b)
    io.open(fonte, "w", encoding="ascii").write(h)
    return b, True


# ================================================================ saída
os.makedirs(SAIDA_DIR, exist_ok=True)
ARQS = {}
FOLHAS = {x: monta_html(x) for x in LANGS}
PDFS = {x: pdf_de(monta_html(x, para_pdf=True), os.path.join(SAIDA_DIR, BASE_NOME + SUF[x] + ".pdf")) for x in LANGS}
linhas_man = []
for lg in LANGS:
    nome = BASE_NOME + SUF[lg]
    wb, cache = monta_xlsx(lg)
    dx = grava_xlsx(wb, cache, os.path.join(SAIDA_DIR, nome + ".xlsx"))
    dh = junta_idiomas(lg, FOLHAS, {x: PDFS[x][0] for x in LANGS})
    open(os.path.join(SAIDA_DIR, nome + ".html"), "wb").write(dh)
    dp, refeito = PDFS[lg]
    ARQS[lg] = {"xlsx": "downloads/%s.xlsx" % nome, "html": "downloads/%s.html" % nome, "pdf": "downloads/%s.pdf" % nome,
                "nome_xlsx": nome + ".xlsx", "bytes_xlsx": len(dx), "sha256_xlsx": hashlib.sha256(dx).hexdigest(),
                "bytes_html": len(dh), "sha256_html": hashlib.sha256(dh).hexdigest(),
                "bytes_pdf": len(dp), "sha256_pdf": hashlib.sha256(dp).hexdigest()}
    for ext in ("xlsx", "html", "pdf"):
        linhas_man.append(["downloads/%s.%s" % (nome, ext), os.path.abspath(os.path.join(SAIDA_DIR, nome + "." + ext))])
    print("%s · %s.xlsx %d bytes (%d fórmulas com valor) · .html %d bytes · .pdf %d bytes (%s)" % (lg, nome, len(dx), len(cache), len(dh), len(dp),
          "refeito" if refeito else "o mesmo"))

resumo = {"gerado": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
          "ultimo_lancamento": REF.isoformat(), "arquivos": ARQS,
          "resumo": {"substituicoes": T_SUB, "ultimos_30_dias": U30, "inversores_novos": N_NOVO_D,
                     "inversores_reparados": N_REP_D, "fusiveis_danificados": T_FUS, "fusiveis_estoque": T_REC - T_CONS,
                     "fusiveis_reserva": RESERVA_FUS, "fusiveis_instalados": INVERSORES * FUS_POR_INV,
                     "inversores_parque": INVERSORES},
          "substituicoes": [o["item"] for o in ocorr], "movimentos_fusivel": [[x["data"].isoformat(), x["qtd"]] for x in entradas]}
# downloads-inversores-nuvem (19/12/2026): a garantia do lote de chegada mais recente (a mesma conta da tela; o cartão do Downloads lê
# resumo.garantia de reserva) e a versão do arquivo do SIGO de onde estes arquivos saíram
resumo["resumo"]["garantia"] = ({"versao": GAR["versao"], "chegada": GAR["chegada"].isoformat(), "total": GAR["total"],
                                 "instaladas": GAR["inst"], "livres": GAR["livres"], "registrador": GAR["registrador"]} if GAR else None)
resumo["fonte"] = {"sha256_16": MT.get("sha256_16"), "modificadoEm": MT.get("modificadoEm"),
                  "chave": os.environ.get("FONTE_CHAVE") or None}   # na nuvem: a chave das fontes baixadas (downloads-inversores-blobs.js decide por ela)
js = json.dumps(resumo, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
open(os.path.join(SAIDA_DIR, "inversores_fusiveis.json"), "wb").write(js)
with gzip.GzipFile(os.path.join(SAIDA_DIR, "inversores_fusiveis.json.gz"), "wb", compresslevel=9, mtime=0) as gz:
    gz.write(js)
with io.open(os.path.join(SAIDA_DIR, "manifesto_arquivos.csv"), "w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["blob", "origem"])
    w.writerows(linhas_man)
print("pronto · lançamentos até %s · 9 arquivos e o resumo" % REF.strftime("%d/%m/%Y"))
