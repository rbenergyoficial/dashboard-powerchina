/* cronograma-wecom · cola DEPOIS do bloco.js: o que no navegador é o crFolhas (canvas, fetch do logo), aqui sem tela.
   - gráfico: a MESMA crDesenho do bloco.js, com a folha de 1600×1131 e as páginas de crFolhas. Única diferença declarada: na escala
     Semana a janela é de segunda a sexta (a tela mostra os sete dias, com o fim de semana sombreado); `seteDias` desliga (plantio do ensaio).
   - lista: parte própria deste lote, "equipe de cada atividade". Na barra do gráfico o nome da dupla é cortado quando a barra é curta;
     na lista ele nunca é cortado (quebra em duas linhas).
   - a folha ENCHE a página antes de quebrar (humano, 22/11/2026): a lista começa logo abaixo do gráfico, na última página dele, e só o que
     não couber segue em página própria. `listaEmPaginaNova` volta ao comportamento antigo (plantio do ensaio).
   Devolve os SVG e os FATOS de cada ocorrência (para a mensagem e para a chave de reenvio). */
;({
  poe(linhas, lidas){ CR.prog = {}; (linhas || []).forEach(l => { CR.prog[l.atividade + '|' + l.escopo + '|' + l.inicio] = l; }); CR.ok = lidas || []; CR.est = {}; },
  folha(o){
    CR.esc = o.esc; CR.ref = o.ref; CR.grp = o.grp || 'u';
    const j0 = crJanela;
    if (o.esc === 'sem' && !o.seteDias) crJanela = function(){ const i = crSeg(CR.ref); return [i, addD(i, 4)]; };
    try {
      const M = crModelo(), P = Object.assign({}, o.tokens, CR_FOLHA, {font:o.font, mono:o.mono}), L = o.L;
      const W0 = 1600, H = 1131, MG = 40, W = W0 - 2 * MG, fs = 11, cw = fs * .56;
      const Y0 = 128 + 34 + 38, RH = 26;   /* medidas do crDesenho: cabeçalho + eixo + faixa de carga; altura da linha do gráfico */
      const porPag = Math.floor((H - 128 - 34 - 38 - 96) / 26), cortes = [];
      for (let k = 0; k < Math.max(1, M.rows.length); k += porPag) cortes.push([k, Math.min(M.rows.length, k + porPag)]);
      const tit = crTitulo(M.i, M.f), marca = o.marca ? ' · ' + o.marca : '';
      const sub = CRT.orig + ' · ' + [CRT.todas, CRT.grp[CR.grp].toLowerCase()].join(' · ') + ' · ' + CRT.ger(o.gerado) + marca;

      const tx = (X, Y, s, q) => { q = q || {}; return '<text x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" font-family="' + (q.m ? P.mono : P.font) + '" font-size="' + (q.s || fs) + '" fill="' + (q.c || P.t2) + '"' + (q.w ? ' font-weight="' + q.w + '"' : '') + (q.a ? ' text-anchor="' + q.a + '"' : '') + (q.ls ? ' letter-spacing="' + q.ls + '"' : '') + (q.k ? ' data-k="' + q.k + '"' : '') + '>' + crX(s) + '</text>'; };
      const rc = (X, Y, w, h, f, x) => '<rect x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + f + '"' + (x || '') + '/>';
      const corta = (s, px) => { const k = Math.floor(px / cw); return s.length <= k ? s : s.slice(0, k - 1).trimEnd() + '…'; };
      /* a equipe: quebra só no " + ", nunca corta */
      const quebra = (s, px) => { const k = Math.floor(px / cw); if (s.length <= k) return [s]; const out = ['']; s.split(' + ').forEach((p, n) => { const add = (n ? ' + ' : '') + p; if (out[out.length - 1] && out[out.length - 1].length + add.length > k){ out[out.length - 1] += ' +'; out.push(p); } else out[out.length - 1] += add; }); return out; };
      /* usina, atividade e escopo: até duas linhas, quebradas na palavra (só a segunda pode ser cortada) */
      const duas = (s, px) => { const k = Math.floor(px / cw); if (s.length <= k) return [s]; let a = ''; const w = s.split(' '); while (w.length && (a ? a.length + 1 : 0) + w[0].length <= k) a += (a ? ' ' : '') + w.shift(); return a ? [a, corta(w.join(' '), px)] : [corta(s, px)]; };
      const C = o.C || [0, 135, 272, 340, 600, 825, 1090, 1235], CW = o.CW || [129, 131, 62, 254, 219, 259, 139, 263];   /* o.C / o.CW: só o ensaio (plantio de coluna estreita) */
      const ord = (a, b) => a.ini !== b.ini ? (a.ini < b.ini ? -1 : 1) : (a.u || 'ZZ') !== (b.u || 'ZZ') ? ((a.u || 'ZZ') < (b.u || 'ZZ') ? -1 : 1) : a.c !== b.c ? (a.c < b.c ? -1 : 1) : (a.ep < b.ep ? -1 : 1);
      const linhas = !o.lista ? [] : M.todas.slice().sort(ord).map(x => { const st = crSit(x), e = crEquipe(x), a = at(x.c);
        const el = quebra((st[0] === 'sd' || st[0] === 'nl' || st[0] === 'ca') ? '—' : e.t, CW[5]), al = duas(a[2], CW[3]), sl = duas(x.esc, CW[4]), ul = duas(x.u ? NOME_UFV[x.u] : CRT.se, CW[1]);
        return {x, st:st[0], l:st[1], el, al, sl, ul, h:22 + 13 * (Math.max(el.length, al.length, sl.length, ul.length) - 1)}; });

      /* onde a lista começa: abaixo do gráfico, na última página dele, se couberem pelo menos 3 linhas (ou todas); o resto, em página própria */
      const LIM = H - 88, CABL = 48, ult = cortes[cortes.length - 1], yJunto = Y0 + Math.max(ult[1] - ult[0], 1) * RH + 26;
      let junto = [], resto = linhas;
      if (linhas.length && !o.listaEmPaginaNova){ let y = yJunto + CABL, n = 0; while (n < linhas.length && y + linhas[n].h <= LIM){ y += linhas[n].h; n++; }
        if (n >= Math.min(3, linhas.length)){ junto = linhas.slice(0, n); resto = linhas.slice(n); } }
      const pagsL = []; { const lim = LIM - 158; let alt = 0, pg = []; resto.forEach(r => { if (alt + r.h > lim && pg.length){ pagsL.push(pg); pg = []; alt = 0; } pg.push(r); alt += r.h; }); if (pg.length) pagsL.push(pg); }
      const total = cortes.length + pagsL.length;

      const colunas = y => L.col.map((t, k) => tx(C[k] + (k === 7 ? 22 : 0), y, t.toUpperCase(), {c:P.t3, s:9.5, w:700, ls:.8})).join('') + rc(0, y + 9, W, 1, P.borda);
      const corpo = (pg, y) => { let s = ''; pg.forEach((r, k) => { const x = r.x, E = crEst(P, r.st), b = y + 15, col = (ls, n, q) => ls.map((t, i) => tx(C[n], b + 13 * i, t, q)).join('');
        s += '<g data-oi="' + O.indexOf(x) + '" data-ln="1">' + (k % 2 ? rc(0, y, W, r.h, P.painel2) : '')
          + tx(C[0], b, SEMANA[d2(x.ini).getDay()] + ' ' + ddmm(x.ini) + (x.fim !== x.ini ? ' – ' + SEMANA[d2(x.fim).getDay()] + ' ' + ddmm(x.fim) : ''), {c:P.t1, w:600, k:'dt'})
          + col(r.ul, 1, {k:'u'}) + tx(C[2], b, x.c, {m:1, c:P.t3, s:10.5, k:'c'})
          + (x.desl ? '<path d="M' + (C[3] - 11) + ' ' + (y + 6) + 'h9l-9 9z" fill="' + P.desl + '"/>' : '') + col(r.al, 3, {k:'a'}) + col(r.sl, 4, {k:'e'})
          + col(r.el, 5, {c:P.t1, w:r.el[0] === '—' ? 0 : 600, k:'eq'})
          + tx(C[6], b, r.l ? r.l.raiz_codigo : '—', {m:1, c:P.t3, s:10.5, k:'doc'})
          + rc(C[7], y + 6, 16, 10, E[0], ' rx="3" stroke="' + E[1] + '"' + (E[2] ? ' stroke-dasharray="' + E[2] + '"' : '')) + tx(C[7] + 22, b, CRT.sit[r.st], {k:'sit'}) + '</g>';
        y += r.h; }); return s; };

      const gantt = cortes.map((c, n) => crDesenho(M, P, W0, c[0], c[1], {logo:o.logo, tit, sub, pag:n + 1, de:total, H}));
      if (junto.length){ const bl = tx(0, yJunto + 14, L.titLista, {c:P.t1, s:13, w:700}) + colunas(yJunto + 36) + corpo(junto, yJunto + CABL);
        gantt[gantt.length - 1] = gantt[gantt.length - 1].replace(/<\/g><\/svg>$/, () => bl + '</g></svg>'); }
      const lista = pagsL.map((pg, n) => { let s = '';
        if (o.logo) s += '<image href="' + o.logo + '" x="0" y="26" width="186" height="30"/>';
        s += tx(W, 46, CRT.rub, {a:'end', c:P.rub, s:12, w:700, ls:2.2}) + tx(0, 90, tit, {c:P.t1, s:24, w:700}) + tx(0, 110, L.subLista + ' · ' + CRT.ger(o.gerado) + marca, {c:P.t3, s:12}) + rc(0, 118, W, 2, P.t1);
        s += colunas(148) + corpo(pg, 158);
        if (pg.some(r => r.x.desl)) s += '<path d="M3 ' + (H - 70 - 9) + 'h10l-10 10z" fill="' + P.desl + '"/>' + tx(22, H - 70, CRT.desl, {c:P.t3, s:10.5});
        s += rc(0, H - 40, W, 1, P.borda) + tx(0, H - 22, CRT.pe, {c:P.t3, s:11}) + tx(W, H - 22, CRT.pag(cortes.length + n + 1, total), {a:'end', c:P.t3, s:11});
        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W0 + '" height="' + H + '" viewBox="0 0 ' + W0 + ' ' + H + '" role="img" aria-label="' + crX(CRT.rub + ' · ' + tit) + '">' + rc(0, 0, W0, H, P.bg) + '<g transform="translate(' + MG + ',0)">' + s + '</g></svg>'; });

      const fatos = M.todas.map(x => { const st = crSit(x), e = crEquipe(x), sem = st[0] === 'sd' || st[0] === 'nl' || st[0] === 'ca';
        return {oi:O.indexOf(x), c:x.c, ep:x.ep, u:x.u, ini:x.ini, fim:x.fim, h:hJan(x, M.i, M.f), desl:!!x.desl, sit:st[0], eq:sem ? '' : e.t, nomes:!sem && e.k[0] === '0', doc:st[1] ? st[1].raiz_codigo : ''}; });
      return {esc:o.esc, i:M.i, f:M.f, titulo:tit, gantt, lista, fatos, W:W0, H, grupos:M.grupos.map(g => ({k:g.k, t:g.t, n:g.os.length, h:g.h})),
        nome:CRT.arq + '_' + semAc(CRT.esc[CR.esc]) + '_' + M.i, rot:{sit:CRT.sit, carga:CRT.carga, se:CRT.se, eqDef:CRT.eqDef, eqConf:CRT.eqConf}};
    } finally { crJanela = j0; }
  }
})
