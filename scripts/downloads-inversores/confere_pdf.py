# -*- coding: utf-8 -*-
"""downloads-inversores/confere_pdf.py — as fontes embutidas nos PDF gerados na nuvem (lote downloads-inversores-nuvem, 19/12/2026).

No Windows o PDF usa a Calibri e, no 中文, a fonte chinesa do sistema. No Linux do executor, sem a Carlito (métrica da Calibri) o texto
muda de largura e a tabela quebra diferente; sem uma fonte CJK o 中文 sai em caixinhas, e o texto extraído continua certo, então só a
lista de fontes embutidas denuncia. Reprova (código 1) se:
  - algum dos três PDF não embute a Carlito (ou a Calibri);
  - o PDF em 中文 não embute uma fonte CJK.
Uso: python3 confere_pdf.py <pasta de saída do gerador>
"""
import os
import re
import sys

import pymupdf

LATINA = re.compile(r"Carlito|Calibri", re.I)
CJK = re.compile(r"CJK|Noto ?Sans ?(SC|TC|JP|KR)|WenQuanYi|Hei|Song|YaHei|DengXian", re.I)


def fontes(arq):
    nomes = set()
    for pg in pymupdf.open(arq):
        for f in pg.get_fonts(full=True):
            nomes.add(f[3])
    return nomes


def main(pasta):
    prob = []
    for suf in ("", "_EN", "_ZH"):
        arq = os.path.join(pasta, "Inversores_Fusiveis_Mauriti%s.pdf" % suf)
        n = fontes(arq)
        if not any(LATINA.search(x) for x in n):
            prob.append("%s sem a Carlito/Calibri (fontes: %s)" % (os.path.basename(arq), ", ".join(sorted(n))[:200]))
        if suf == "_ZH" and not any(CJK.search(x) for x in n):
            prob.append("%s sem fonte CJK: o 中文 sairia em caixinhas (fontes: %s)" % (os.path.basename(arq), ", ".join(sorted(n))[:200]))
        print("%s · %d fonte(s): %s" % (os.path.basename(arq), len(n), ", ".join(sorted(n))[:160]))
    if prob:
        print("FALHOU: " + "; ".join(prob))
        sys.exit(1)
    print("ok · fontes embutidas conferidas")


if __name__ == "__main__":
    main(sys.argv[1])
