/* acervo-manutencao-cronograma (22/11/2026): vista Cronograma (semana, mes, trimestre, ano; por usina, equipamento e equipe), com a equipe e a situacao do documento lidas da Programacao do SIGO Gestao (GET /api/gestao/programacao), e saida em imagem e PDF na folha branca do padrao dos downloads. Um desenho so (SVG) serve a tela e a folha. Cor = situacao do documento; a cor da usina fica no ponto do grupo. */
/*CRT*/
const CR = {esc:'sem', grp:'u', ref:proxUtil(HOJE, addD(HOJE, 7)), prog:{}, est:{}, ok:[]};   /* em fim de semana ou feriado, abre na semana do proximo dia util */
const CR_FOLHA = {bg:'#FFFFFF', painel:'#FFFFFF', painel2:'#F2F5F9', borda:'#D5DBE3', linha:'#E3E7ED', t1:'#0F2A4A', t2:'#1F2933', t3:'#5B6778', t4:'#5B6778', rub:'#004CA0'};   /* folha do padrao dos downloads (cabecalho Intrepid) */
const crX = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const crDif = (a, b) => Math.round((d2(b) - d2(a)) / 864e5);
const crSeg = s => addD(s, -((d2(s).getDay() + 6) % 7));
const crP2 = n => String(n).padStart(2, '0');
const crUlt = (a, m) => new Date(a, m, 0).getDate();
function crJanela(){
  const r = CR.ref, a = +r.slice(0,4), m = +r.slice(5,7);
  if (CR.esc === 'sem'){ const i = crSeg(r); return [i, addD(i, 6)]; }
  if (CR.esc === 'mes') return [a + '-' + crP2(m) + '-01', a + '-' + crP2(m) + '-' + crP2(crUlt(a, m))];
  if (CR.esc === 'tri'){ const q = Math.floor((m - 1) / 3) * 3 + 1; return [a + '-' + crP2(q) + '-01', a + '-' + crP2(q + 2) + '-' + crP2(crUlt(a, q + 2))]; }
  return [a + '-01-01', a + '-12-31'];
}
function crAnda(n){
  if (CR.esc === 'sem'){ CR.ref = addD(CR.ref, 7 * n); return; }
  let a = +CR.ref.slice(0,4), m = +CR.ref.slice(5,7) - 1 + (CR.esc === 'mes' ? 1 : CR.esc === 'tri' ? 3 : 12) * n;
  a += Math.floor(m / 12); m = ((m % 12) + 12) % 12; CR.ref = a + '-' + crP2(m + 1) + '-01';
}
function crTitulo(i, f){
  if (CR.esc === 'sem') return CRT.tSem(ddmm(i), ddmm(f) + '/' + f.slice(0,4));
  if (CR.esc === 'mes') return PER.mesAno(i.slice(0,7));
  if (CR.esc === 'tri') return CRT.tTri(Math.floor((+i.slice(5,7) - 1) / 3) + 1, i.slice(0,4));
  return i.slice(0,4);
}
/* a equipe e a situacao do documento: a Programacao do SIGO Gestao, por janela; quem nao tem o perfil recebe 401/403 e ve so o plano */
function crLe(){
  const [i, f] = crJanela(), k = i + '|' + f; if (CR.est[k]) return; CR.est[k] = 'lendo';
  fetch('/api/gestao/programacao?de=' + i + '&ate=' + f, {credentials:'same-origin', cache:'no-store'})
    .then(r => r.ok ? r.json() : Promise.reject(r.status))
    .then(j => { (j.linhas || []).forEach(l => { CR.prog[l.atividade + '|' + l.escopo + '|' + l.inicio] = l; }); CR.est[k] = 'ok'; CR.ok.push([i, f]); })
    .catch(e => { CR.est[k] = (e === 401 || e === 403) ? 'sem' : 'erro'; })
    .then(() => { if (VISTA === 'cronograma') desenha(); });
}
const crLido = o => CR.ok.some(w => o.fim >= w[0] && o.ini <= w[1]);
function crSit(o){
  const l = CR.prog[o.c + '|' + o.ep + '|' + o.ini];
  if (!l) return [crLido(o) ? 'sd' : 'nl', null];
  if (l.programa === 'cancelado') return ['ca', l];
  if (/^(Conclu|Fechad)/.test(l.os_situacao || '')) return ['en', l];
  if (l.fim < HOJE) return ['at', l];
  if (l.programa === 'programado') return ['pr', l];
  return [/execu/i.test(l.os_situacao || '') ? 'ex' : 'cf', l];
}
const crCurto = n => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0]; };
function crEquipe(o){
  const l = crSit(o)[1];
  if (!l) return {k:'~2', t:CRT.eqSemDoc};
  const ns = Array.isArray(l.equipe_nomes) && l.equipe_nomes.length ? l.equipe_nomes : null;
  if (ns) return {k:'0' + ns.slice().sort().join('+'), t:ns.map(crCurto).join(' + ') + (l.empresa_nome ? ' · ' + l.empresa_nome : '')};
  if (l.programa === 'programado') return {k:'~1', t:CRT.eqDef, sug:l.sugestao && l.sugestao.completa ? l.sugestao.pessoas.map(p => crCurto(p.nome)).join(' + ') : ''};
  return {k:'~0', t:CRT.eqConf};
}
function crLinhas(i, f){
  const G = new Map(), porAtiv = CR.esc === 'sem' || CR.esc === 'mes';
  O.filter(o => passa(o, true) && o.fim >= i && o.ini <= f && uteisEm(o, i, f) > 0).forEach(o => {
    const a = at(o.c); let k, t, c = null;
    if (CR.grp === 'u'){ k = o.u || 'ZZ'; t = o.u ? NOME_UFV[o.u] : CRT.se; c = o.u ? o.u.toLowerCase() : 'se'; }
    else if (CR.grp === 'obj'){ k = a[3] || '~'; t = a[3] || CRT.semObj; }
    else { const e = crEquipe(o); k = e.k; t = e.k[0] === '~' ? CRT.gEq[e.k] : e.t; }
    if (!G.has(k)) G.set(k, {k, t, c, os:[]}); G.get(k).os.push(o); });
  return [...G.values()].sort((a, b) => a.k < b.k ? -1 : 1).map(g => {
    const lanes = [];
    g.os.sort((a, b) => porAtiv && a.c !== b.c ? (a.c < b.c ? -1 : 1) : (a.ini < b.ini ? -1 : a.ini > b.ini ? 1 : 0));
    g.os.forEach(o => { let L = lanes.find(x => (!porAtiv || x.c === o.c) && x.fim < o.ini); if (!L){ L = {c:o.c, fim:'', os:[]}; lanes.push(L); } L.os.push(o); L.fim = o.fim; });
    g.lanes = lanes; g.h = g.os.reduce((s, o) => s + hJan(o, i, f), 0); return g; });
}
function crModelo(){
  const [i, f] = crJanela(), grupos = crLinhas(i, f), rows = [];
  grupos.forEach(g => { rows.push({g}); g.lanes.forEach(L => rows.push({g, L})); });
  return {i, f, n:crDif(i, f) + 1, grupos, rows, todas:grupos.flatMap(g => g.os), porAtiv:CR.esc === 'sem' || CR.esc === 'mes'};
}
const crTok = n => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();
const crA = (hex, a) => { if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex; return 'rgba(' + parseInt(hex.slice(1,3), 16) + ',' + parseInt(hex.slice(3,5), 16) + ',' + parseInt(hex.slice(5,7), 16) + ',' + a + ')'; };
function crPaleta(folha){
  const R = document.documentElement, antes = R.getAttribute('data-theme'), t = {};
  if (folha) R.setAttribute('data-theme', 'light');
  ['bg','painel','painel2','borda','linha','t1','t2','t3','t4','acc','aten','ok','desl','cinza','se','m1','m2','m3','m4','m5','m6','m7','m8','m9'].forEach(n => { t[n] = crTok(n); });
  if (folha){ if (antes === null) R.removeAttribute('data-theme'); else R.setAttribute('data-theme', antes); Object.assign(t, CR_FOLHA); }
  t.rub = t.rub || t.t3; t.font = folha ? 'Calibri, Arial, sans-serif' : 'Inter, system-ui, sans-serif'; t.mono = folha ? 'Consolas, monospace' : 'IBM Plex Mono, ui-monospace, monospace';
  return t;
}
const crEst = (P, s) => ({nl:[crA(P.cinza, .14), crA(P.cinza, .6), ''], sd:[crA(P.cinza, .06), crA(P.cinza, .6), '4 3'], pr:[crA(P.aten, .22), crA(P.aten, .7), ''], cf:[crA(P.acc, .18), crA(P.acc, .7), ''], ex:[crA(P.acc, .45), P.acc, ''], en:[crA(P.ok, .26), crA(P.ok, .75), ''], at:[crA(P.desl, .24), crA(P.desl, .75), ''], ca:[crA(P.cinza, .04), crA(P.cinza, .35), '2 3']})[s];
function crDesenho(M, P, WO, de, ate, cab){
  const MG = cab ? 40 : 0, W = WO - 2 * MG, RH = 26, LBL = M.porAtiv ? (W < 1100 ? 230 : 310) : 170, TW = W - LBL - 8, top = cab ? 128 : 0, AX = 34, CG = 38;
  const y0 = top + AX + CG, rows = M.rows.slice(de, ate), HB = y0 + Math.max(rows.length, 1) * RH, H = cab ? cab.H : HB + 58, fs = 11, cw = fs * .56;
  const x = d => LBL + crDif(M.i, d) / M.n * TW, dw = TW / M.n;
  const tx = (X, Y, s, o) => { o = o || {}; return '<text x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" font-family="' + (o.m ? P.mono : P.font) + '" font-size="' + (o.s || fs) + '" fill="' + (o.c || P.t2) + '"' + (o.w ? ' font-weight="' + o.w + '"' : '') + (o.a ? ' text-anchor="' + o.a + '"' : '') + (o.ls ? ' letter-spacing="' + o.ls + '"' : '') + '>' + crX(s) + '</text>'; };
  const rc = (X, Y, w, h, f, o) => '<rect x="' + X.toFixed(1) + '" y="' + Y.toFixed(1) + '" width="' + Math.max(w, 0).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + f + '"' + (o || '') + '/>';
  const ln = (x1, y1, x2, y2, c, o) => '<path d="M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + 'L' + x2.toFixed(1) + ' ' + y2.toFixed(1) + '" stroke="' + c + '"' + (o || '') + '/>';
  const corta = (s, px, c) => { const k = Math.floor(px / (c || cw)); return s.length <= k ? s : k < 3 ? '' : s.slice(0, k - 1).trimEnd() + '…'; };
  let s = '';
  if (cab){
    if (cab.logo) s += '<image href="' + cab.logo + '" x="0" y="26" width="186" height="30"/>';
    s += tx(W, 46, CRT.rub, {a:'end', c:P.rub, s:12, w:700, ls:2.2}) + tx(0, 90, cab.tit, {c:P.t1, s:24, w:700}) + tx(0, 110, cab.sub, {c:P.t3, s:12}) + rc(0, 118, W, 2, P.t1);
  }
  const dias = []; for (let d = M.i; d <= M.f; d = addD(d, 1)) dias.push(d);
  if (CR.esc !== 'ano') dias.forEach(d => { if (!util(d)) s += rc(x(d), top + AX, dw, HB - top - AX, crA(P.cinza, .09)); });
  const bins = [];
  if (M.porAtiv) dias.forEach(d => bins.push([d, d, CR.esc === 'sem' ? SEMANA[d2(d).getDay()] + ' ' + ddmm(d) : d.slice(8)]));
  else if (CR.esc === 'tri') for (let d = M.i; d <= M.f; ){ const z = addD(crSeg(d), 6), e = z > M.f ? M.f : z; bins.push([d, e, ddmm(d)]); d = addD(e, 1); }
  else for (let m = 1; m <= 12; m++){ const k = M.i.slice(0,4) + '-' + crP2(m); bins.push([k + '-01', k + '-' + crP2(crUlt(+M.i.slice(0,4), m)), MESES[m - 1].slice(0,3)]); }
  const cargas = bins.map(b => M.todas.reduce((t, o) => t + (o.fim >= b[0] && o.ini <= b[1] ? hJan(o, b[0], b[1]) : 0), 0)), cmax = Math.max(1, ...cargas);
  s += tx(LBL - 10, top + AX + CG - 8, CRT.carga, {a:'end', c:P.t4, s:10});
  bins.forEach((b, k) => { const xa = x(b[0]), xb = x(addD(b[1], 1)), w = xb - xa, hc = cargas[k] / cmax * (CG - 16);
    s += ln(xa, top + AX - 6, xa, HB, P.linha) + (w >= b[2].length * 5.6 ? tx((xa + xb) / 2, top + 22, b[2], {a:'middle', c:(M.porAtiv && !util(b[0])) ? P.t4 : P.t3, s:10.5}) : '');
    if (cargas[k] > 0) s += rc(xa + Math.min(3, w * .2), top + AX + CG - 3 - hc, w - 2 * Math.min(3, w * .2), hc, crA(P.cinza, .32), ' rx="2"') + (w >= 24 ? tx((xa + xb) / 2, top + AX + CG - 6 - hc, nf(Math.round(cargas[k])), {a:'middle', c:P.t3, s:9.5}) : ''); });
  s += ln(0, y0, W, y0, P.borda);
  if (!rows.length) s += tx(W / 2, y0 + 17, CRT.vazio, {a:'middle', c:P.t3, s:12});
  rows.forEach((r, k) => { const y = y0 + k * RH;
    if (!r.L){ const g = r.g, tit = g.c ? 20 : 8;
      s += rc(0, y, W, RH, P.painel2) + (g.c ? '<circle cx="10" cy="' + (y + RH / 2) + '" r="4" fill="' + P[g.c] + '"/>' : '') + tx(tit, y + 17, corta(g.t, LBL - tit - 6, 6.6), {c:P.t1, s:12, w:600}) + tx(LBL + 6, y + 17, nf(g.os.length) + ' · ' + nf(Math.round(g.h)) + ' ' + CRT.carga, {c:P.t3, s:10.5});
      return; }
    s += ln(0, y + RH, W, y + RH, P.linha, ' stroke-opacity=".7"');
    if (M.porAtiv){ const a = at(r.L.c); s += tx(8, y + 17, r.L.c, {m:1, c:P.t3, s:10.5}) + tx(74, y + 17, corta(a[2], LBL - 82), {c:P.t2}); }
    r.L.os.forEach(o => { const [st, l] = crSit(o), E = crEst(P, st), a = at(o.c), e = crEquipe(o);
      const x1 = x(o.ini < M.i ? M.i : o.ini) + 1, x2 = x(addD(o.fim > M.f ? M.f : o.fim, 1)) - 1, w = Math.max(x2 - x1, 5), eq = (st === 'sd' || st === 'nl') ? '' : e.t;
      const rot = (M.porAtiv ? [CR.grp === 'u' ? o.esc : (o.u ? o.u + ' ' : '') + o.esc, eq] : [o.c, eq]).filter(Boolean).join(' · ');
      const dica = o.c + ' · ' + a[2] + ' — ' + (o.u ? NOME_UFV[o.u] + ' · ' : '') + o.esc + ' · ' + ddmm(o.ini) + (o.fim !== o.ini ? ' – ' + ddmm(o.fim) : '') + ' · ' + nf(o.h) + ' ' + CRT.carga + ' · ' + CRT.sit[st] + (eq ? ' · ' + eq : '') + (e.sug ? ' (' + CRT.sug + e.sug + ')' : '') + (l ? ' · ' + l.raiz_codigo : '') + (o.desl ? ' · ' + CRT.desl : '');
      s += '<g data-oi="' + O.indexOf(o) + '" tabindex="0" role="button" aria-label="' + crX(dica) + '"><title>' + crX(dica) + '</title>' + rc(x1, y + 4, w, RH - 8, E[0], ' class="b" rx="4" stroke="' + E[1] + '"' + (E[2] ? ' stroke-dasharray="' + E[2] + '"' : '')) + (o.desl ? '<path d="M' + x1.toFixed(1) + ' ' + (y + 4) + 'h9l-9 9z" fill="' + P.desl + '"/>' : '') + tx(x1 + (o.desl ? 12 : 6), y + 17, corta(rot, w - (o.desl ? 16 : 10)), {c:st === 'ca' ? P.t4 : P.t1, s:10.5}) + '</g>'; }); });
  if (HOJE >= M.i && HOJE <= M.f){ const xh = x(HOJE) + dw / 2; s += ln(xh, top + AX - 2, xh, HB, P.t1, ' stroke-opacity=".5" stroke-dasharray="3 3"') + tx(xh, top + 10, CRT.hoje.toLowerCase(), {a:'middle', c:P.t1, s:9.5, w:600}); }
  const pres = new Set(M.todas.map(o => crSit(o)[0])); let lx = 0, ly = cab ? H - 70 : HB + 22;
  const leg = (sw, t) => { const need = 22 + t.length * 5.9 + 18; if (lx + need > W){ lx = 0; ly += 17; } s += sw(lx, ly - 9) + tx(lx + 22, ly, t, {c:P.t3, s:10.5}); lx += need; };
  ['nl','sd','pr','cf','ex','en','at','ca'].filter(k => pres.has(k)).forEach(k => { const E = crEst(P, k); leg((X, Y) => rc(X, Y, 16, 10, E[0], ' rx="3" stroke="' + E[1] + '"' + (E[2] ? ' stroke-dasharray="' + E[2] + '"' : '')), CRT.sit[k]); });
  if (M.todas.some(o => o.desl)) leg((X, Y) => '<path d="M' + (X + 3) + ' ' + Y + 'h10l-10 10z" fill="' + P.desl + '"/>', CRT.desl);
  if (CR.esc !== 'ano') leg((X, Y) => rc(X, Y, 16, 10, crA(P.cinza, .16)), CRT.sp);
  if (cab) s += rc(0, H - 40, W, 1, P.borda) + tx(0, H - 22, CRT.pe, {c:P.t3, s:11}) + tx(W, H - 22, CRT.pag(cab.pag, cab.de), {a:'end', c:P.t3, s:11});
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + WO + '" height="' + H + '" viewBox="0 0 ' + WO + ' ' + H + '" role="img" aria-label="' + crX(CRT.rub + ' · ' + crTitulo(M.i, M.f)) + '">' + rc(0, 0, WO, H, cab ? P.bg : 'none') + '<g transform="translate(' + MG + ',0)">' + s + '</g></svg>';
}
/* largura do desenho: a do miolo da pagina, com piso de 980 px (abaixo disso o grafico rola de lado) */
function crLarg(){ const main = document.getElementById('main'), cs = getComputedStyle(main); return Math.max(980, Math.round((main.clientWidth || 1200) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2)); }
let crW0 = 0;
function vCronograma(){
  const t0 = performance.now(); crLe(); const M = crModelo(), est = CR.est[M.i + '|' + M.f];
  const W = crLarg(); crW0 = W;
  const cont = {}; M.todas.forEach(o => { const k = crSit(o)[0]; cont[k] = (cont[k] || 0) + 1; });
  const seg = (grupo, obj, atual) => '<div class="seg" role="group">' + Object.keys(obj).map(v => '<button type="button" data-cr="' + grupo + ':' + v + '" class="' + (v === atual ? 'on' : '') + '" aria-pressed="' + (v === atual) + '">' + obj[v] + '</button>').join('') + '</div>';
  const b = (acao, rot, tit) => '<button class="btn" type="button" data-cr="' + acao + '"' + (tit ? ' aria-label="' + tit + '" title="' + tit + '"' : '') + '>' + rot + '</button>';
  const res = ['<b>' + CRT.res(nf(M.todas.length), nf(Math.round(M.todas.reduce((t, o) => t + hJan(o, M.i, M.f), 0)))) + '</b>'], nd = M.todas.filter(o => o.desl).length;
  if (est === 'ok'){ const ce = (cont.cf || 0) + (cont.ex || 0) + (cont.en || 0); if (ce) res.push(CRT.rEq(nf(ce))); if (cont.pr) res.push(CRT.rDef(nf(cont.pr))); if (cont.sd) res.push(CRT.rSd(nf(cont.sd))); if (cont.at) res.push(CRT.rAt(nf(cont.at))); }
  if (nd) res.push(CRT.rDesl(nf(nd)));
  const av = est === 'lendo' ? CRT.lendo : est === 'sem' ? CRT.semAcesso : est === 'erro' ? CRT.erro : '';
  const desenho = crDesenho(M, crPaleta(false), W, 0, M.rows.length, null);
  /* medida para a conferencia no ar: quantas vezes a vista foi montada e quanto levou a ultima (22/11/2026, depois da volta do lote) */
  window.crMedida = {montagens:((window.crMedida || {}).montagens || 0) + 1, ms:Math.round(performance.now() - t0), barras:M.todas.length, largura:W};
  return '<div class="cr-bar">' + seg('esc', CRT.esc, CR.esc) + b('nav:-1', '‹', CRT.ant) + '<span class="cr-tit">' + crTitulo(M.i, M.f) + '</span>' + b('nav:1', '›', CRT.prox) + b('nav:0', CRT.hoje) + '<span class="cr-esp"></span>' + seg('grp', CRT.grp, CR.grp) + b('png', CRT.png) + b('pdf', CRT.pdf) + '</div>'
    + '<p class="cr-res">' + res.map(t => '<span>' + t + '</span>').join('') + '</p>' + (av ? '<p class="cr-av" role="status">' + av + '</p>' : '')
    + '<div class="cr-rol">' + desenho + '</div>';
}
function crPdf(jp){   /* PDF de paginas JPEG, A4 paisagem */
  const enc = new TextEncoder(), partes = [], off = []; let pos = 0;
  const poe = v => { const u = typeof v === 'string' ? enc.encode(v) : v; partes.push(u); pos += u.length; };
  const obj = (n, corpo) => { off[n] = pos; poe(n + ' 0 obj\n'); corpo(); poe('\nendobj\n'); };
  const N = jp.length, PW = 841.89, PH = 595.28, T = 3 + N * 3;
  poe('%PDF-1.4\n');
  obj(1, () => poe('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => poe('<< /Type /Pages /Count ' + N + ' /Kids [' + jp.map((_, k) => (3 + k * 3) + ' 0 R').join(' ') + '] >>'));
  jp.forEach((p, k) => { const a = 3 + k * 3, cs = 'q ' + PW + ' 0 0 ' + PH + ' 0 0 cm /I Do Q';
    obj(a, () => poe('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /XObject << /I ' + (a + 2) + ' 0 R >> >> /Contents ' + (a + 1) + ' 0 R >>'));
    obj(a + 1, () => poe('<< /Length ' + cs.length + ' >>\nstream\n' + cs + '\nendstream'));
    obj(a + 2, () => { poe('<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.b.length + ' >>\nstream\n'); poe(p.b); poe('\nendstream'); }); });
  const x0 = pos; poe('xref\n0 ' + T + '\n0000000000 65535 f \n');
  for (let n = 1; n < T; n++) poe(String(off[n]).padStart(10, '0') + ' 00000 n \n');
  poe('trailer\n<< /Size ' + T + ' /Root 1 0 R >>\nstartxref\n' + x0 + '\n%%EOF');
  return new Blob(partes, {type:'application/pdf'});
}
async function crFolhas(){
  const M = crModelo(), P = crPaleta(true), W = 1600, H = 1131, porPag = Math.floor((H - 128 - 34 - 38 - 96) / 26), cortes = [];
  for (let k = 0; k < Math.max(1, M.rows.length); k += porPag) cortes.push([k, Math.min(M.rows.length, k + porPag)]);
  const logo = await fetch('/desempenho/logo_intrepid.png').then(r => r.ok ? r.blob() : Promise.reject(0)).then(bl => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(bl); })).catch(() => '');
  const ag = new Date(Date.now() - 3 * 36e5).toISOString(), filt = [F.u ? (NOME_UFV[F.u] || CRT.se) : CRT.todas, CRT.grp[CR.grp].toLowerCase(), F.q].filter(Boolean).join(' · ');
  const sub = CRT.orig + ' · ' + CRT.filt + filt + ' · ' + CRT.ger(ag.slice(8,10) + '/' + ag.slice(5,7) + '/' + ag.slice(0,4) + ' ' + ag.slice(11,16)), telas = [];
  for (let n = 0; n < cortes.length; n++){
    const svg = crDesenho(M, P, W, cortes[n][0], cortes[n][1], {logo, tit:crTitulo(M.i, M.f), sub, pag:n + 1, de:cortes.length, H}), img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2; const cx = cv.getContext('2d'); cx.fillStyle = P.bg; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height); telas.push(cv); }
  return {telas, nome:CRT.arq + '_' + semAc(CRT.esc[CR.esc]) + '_' + M.i};
}
function crSalva(blob, nome){ const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
async function crBaixa(tipo, botao){
  if (botao) botao.disabled = true;
  try { const r = await crFolhas(); window.crUltima = {tipo, paginas:r.telas.length, nome:r.nome};
    if (tipo === 'png') for (let n = 0; n < r.telas.length; n++) crSalva(await new Promise(ok => r.telas[n].toBlob(ok, 'image/png')), r.nome + (r.telas.length > 1 ? '_p' + (n + 1) : '') + '.png');
    else crSalva(crPdf(r.telas.map(cv => { const u = cv.toDataURL('image/jpeg', .92), bin = atob(u.slice(u.indexOf(',') + 1)), by = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) by[k] = bin.charCodeAt(k); return {b:by, w:cv.width, h:cv.height}; })), r.nome + '.pdf');
  } catch (e) { window.crUltima = {erro:String(e && e.message || e)}; }
  if (botao) botao.disabled = false;
}
document.getElementById('main').addEventListener('click', e => { const b = e.target.closest('[data-cr]'); if (!b) return; const p = b.dataset.cr.split(':');
  if (p[0] === 'png' || p[0] === 'pdf'){ crBaixa(p[0], b); return; }
  if (p[0] === 'esc') CR.esc = p[1]; else if (p[0] === 'grp') CR.grp = p[1]; else if (p[0] === 'nav'){ if (p[1] === '0') CR.ref = proxUtil(HOJE, addD(HOJE, 7)); else crAnda(+p[1]); }
  desenha(); });
document.getElementById('main').addEventListener('keydown', e => { const g = (e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('.cr-rol [data-oi]'); if (g){ e.preventDefault(); detOcorrencia(O[+g.dataset.oi]); } });
/* a janela mudou: so redesenha se a LARGURA do desenho mudou de fato (evento de resize sem mudanca de largura nao remonta a vista) */
let crT = 0; window.addEventListener('resize', () => { clearTimeout(crT); crT = setTimeout(() => { if (VISTA === 'cronograma' && crLarg() !== crW0) desenha(); }, 250); });
/* o detalhe da ocorrencia passa a dizer a equipe e o documento lidos da Programacao (antes: texto fixo) */
const crDet0 = detOcorrencia;
detOcorrencia = function(o){ crDet0(o); const dl = document.querySelector('#detCorpo dl.kv'); if (!dl || dl.children.length < 8) return; const st = crSit(o), l = st[1], e = crEquipe(o);
  dl.children[6].textContent = CRT.dupla;
  dl.children[7].textContent = !l ? CRT.aDef : e.k[0] !== '~' ? e.t : st[0] === 'pr' ? CRT.aDef + (e.sug ? ' · ' + CRT.sug + e.sug : '') : CRT.semNomes;
  const dt = document.createElement('dt'), dd = document.createElement('dd'), depois = dl.children[8] || null; dt.textContent = CRT.doc;
  dd.innerHTML = l ? '<b>' + crX(l.raiz_codigo) + '</b> · ' + CRT.sit[st[0]] + ' · <a href="/gestao/">' + CRT.abrir + '</a>' : CRT.sit[st[0]] + (st[0] === 'sd' ? ' · ' + CRT.nd : '');
  dl.insertBefore(dt, depois); dl.insertBefore(dd, depois); };
