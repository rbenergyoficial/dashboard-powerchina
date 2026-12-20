# -*- coding: utf-8 -*-
"""downloads-inversores/confere_pdf.py — as fontes embutidas nos PDF gerados na nuvem (lote downloads-inversores-nuvem, 19/12/2026).

No Windows o PDF usa a Calibri e, no 中文, a fonte chinesa do sistema. No Linux do executor, sem a Carlito (métrica da Calibri) o texto
muda de largura e a tabela quebra diferente; sem uma fonte CJK o 中文 sai em caixinhas, e o texto extraído continua certo, então só a
lista de fontes embutidas denuncia. Reprova (código 1) se:
  - algum dos três PDF não embute a Carlito (ou a Calibri);
  - o PDF em 中文 não tem texto chinês, ou algum caractere chinês foi desenhado com a fonte latina ou a mono (é a caixinha).
O critério é a fonte de cada caractere chinês, não o nome das fontes embutidas: no Linux o Chrome embute a Noto CJK (OpenType CFF)
como fonte Type3, que não tem nome (1ª rodada na nuvem, 20/12/2026), e a caixinha sai dentro da própria fonte latina.
Uso: python3 confere_pdf.py <pasta de saída do gerador>
"""
import os
import re
import sys

import pymupdf

LATINA = re.compile(r"Carlito|Calibri", re.I)
SEM_CJK = re.compile(r"Carlito|Calibri|Consolas|DejaVu", re.I)   # fontes que não têm os caracteres chineses
HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


def fontes(arq):
    nomes = set()
    for pg in pymupdf.open(arq):
        for f in pg.get_fonts(full=True):
            nomes.add(f[3])
    return nomes


def han_por_fonte(arq):
    """quantos caracteres chineses cada fonte desenhou (fonte de cada trecho de texto da página)"""
    c = {}
    for pg in pymupdf.open(arq):
        for b in pg.get_text("dict")["blocks"]:
            for ln in b.get("lines", []):
                for sp in ln["spans"]:
                    n = len(HAN.findall(sp["text"]))
                    if n:
                        c[sp["font"]] = c.get(sp["font"], 0) + n
    return c


def main(pasta):
    prob = []
    for suf in ("", "_EN", "_ZH"):
        arq = os.path.join(pasta, "Inversores_Fusiveis_Mauriti%s.pdf" % suf)
        n = fontes(arq)
        if not any(LATINA.search(x) for x in n):
            prob.append("%s sem a Carlito/Calibri (fontes: %s)" % (os.path.basename(arq), ", ".join(sorted(n))[:200]))
        if suf == "_ZH":
            h = han_por_fonte(arq)
            ruins = {f: k for f, k in h.items() if SEM_CJK.search(f)}
            if not h:
                prob.append("%s sem texto chinês" % os.path.basename(arq))
            elif ruins:
                prob.append("%s com %d caractere(s) chinês(es) na fonte latina, sairiam em caixinhas (%s)"
                            % (os.path.basename(arq), sum(ruins.values()), ", ".join("%s %d" % x for x in sorted(ruins.items()))))
            print("%s · caracteres chineses por fonte: %s" % (os.path.basename(arq), ", ".join("%s %d" % x for x in sorted(h.items())) or "nenhum"))
        print("%s · %d fonte(s): %s" % (os.path.basename(arq), len(n), ", ".join(sorted(n))[:160]))
    if prob:
        print("FALHOU: " + "; ".join(prob))
        sys.exit(1)
    print("ok · fontes embutidas conferidas")


if __name__ == "__main__":
    main(sys.argv[1])
