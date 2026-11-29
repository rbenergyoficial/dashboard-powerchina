/* cronograma-wecom · a CONFERÊNCIA da folha: refaz as contas direto do cai.json e das linhas da Programação, com código próprio (datas
 * em UTC, sem usar o bloco.js nem a cola), e compara com o que está ESCRITO nos SVG. É a guarda antes de qualquer envio e o crivo do ensaio.
 * Devolve a lista das diferenças, cada uma com nome; lista vazia = a folha confere.
 *
 *   lingua   os textos fixos da folha estão na língua pedida
 *   semana   a janela é a semana seguinte ao "hoje" (primeira segunda depois dele), de segunda a sexta
 *   eixo     na semana, cinco rótulos de dia, de segunda a sexta, com as datas certas; nenhum sábado nem domingo
 *   sombra   cada dia sem programação da janela (fim de semana, feriado) está sombreado, em toda página do gráfico
 *   ocorr    as barras do gráfico e as linhas da lista são exatamente as ocorrências com dia útil na janela
 *   dia      nenhuma ocorrência começa ou termina em dia sem programação
 *   grupo    por usina: quantas ocorrências e quantas horas de dupla (a hora na janela = horas × dias úteis na janela ÷ dias)
 *   equipe   na lista, o texto da equipe de cada linha é o que a Programação diz; nome só quando a linha traz equipe_nomes
 *   doc      na lista, o código do documento e a situação de cada linha
 *   pagina   a folha enche a página antes de quebrar: a lista começa abaixo do gráfico quando há espaço
 *   coluna   na lista, nenhum texto passa do começo da coluna seguinte (largura estimada: 0,5 × o corpo por caractere) */
'use strict';
const D = (s) => new Date(s + 'T00:00:00Z');
const soma = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ddmm = (s) => s.slice(8, 10) + '/' + s.slice(5, 7);
const UFV = { MRT10: 'M1', MRT02: 'M2', MRT03: 'M3', MRT04: 'M4', MRT05: 'M5', MRT06: 'M6', MRT07: 'M7', MRT08: 'M8', MRT09: 'M9' };
const DIA = { pt: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };
const MES = { pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] };
const NUM = { pt: 'pt-BR', en: 'en-US' };
const desfaz = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function calendario(cai) { const sp = new Set((cai.dias_sem_programacao || []).map((x) => x.dia)); return (d) => { const w = D(d).getUTCDay(); return w >= 1 && w <= 5 && !sp.has(d); }; }
function semanaSeguinte(hoje) { let d = soma(hoje, 1); while (D(d).getUTCDay() !== 1) d = soma(d, 1); return [d, soma(d, 4)]; }
function mesInteiro(am) { const [a, m] = am.split('-').map(Number); return [am + '-01', am + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')]; }
/* o mês acompanha a semanal quando a semana seguinte já entra num mês que ainda não começou */
function mesQueAcompanha(hoje) { const sex = semanaSeguinte(hoje)[1]; return sex.slice(0, 7) > hoje.slice(0, 7) ? sex.slice(0, 7) : null; }

function esperado(cai, i, f) {
  const util = calendario(cai), out = [];
  (cai.ocorrencias || []).forEach((o, oi) => {
    if (o.fim < i || o.inicio > f) return;
    let n = 0; for (let d = o.inicio < i ? i : o.inicio, z = o.fim > f ? f : o.fim; d <= z; d = soma(d, 1)) if (util(d)) n++;
    if (n) out.push({ oi, codigo: o.codigo, escopo: o.escopo, u: UFV[o.ufv] || '', inicio: o.inicio, fim: o.fim, horas: o.horas * Math.min(1, n / (o.dias || 1)), desl: !!o.desligamento });
  });
  return out;
}
const curto = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0]; };
function situacao(l, lido, hoje) {
  if (!l) return lido ? 'sd' : 'nl';
  if (l.programa === 'cancelado') return 'ca';
  if (/^(Conclu|Fechad)/.test(l.os_situacao || '')) return 'en';
  if (l.fim < hoje) return 'at';
  if (l.programa === 'programado') return 'pr';
  return /execu/i.test(l.os_situacao || '') ? 'ex' : 'cf';
}
function equipe(l, sit, rot) {
  if (!l || sit === 'ca') return '—';
  if (Array.isArray(l.equipe_nomes) && l.equipe_nomes.length) return l.equipe_nomes.map(curto).join(' + ') + (l.empresa_nome ? ' · ' + l.empresa_nome : '');
  return l.programa === 'programado' ? rot.eqDef : rot.eqConf;
}

/* folha = o que o gerador devolveu; cai, linhas, lido, hoje = a verdade, lida à parte pelo chamador */
function confere({ cai, linhas, lido, hoje, ref, lingua, tipo, folha }) {   /* ref = o dia de referência do plano (28/11/2026): na rodada de reenvio a folha é a da semana CORRENTE (ref = a sexta anterior) e `hoje` segue sendo o dia real, que decide o que está atrasado */
  const falhas = [], erro = (k, t) => falhas.push(k + ': ' + t), util = calendario(cai);
  const [i, f] = tipo === 'sem' ? semanaSeguinte(ref || hoje) : mesInteiro(folha.i.slice(0, 7));
  if (tipo === 'sem' && (folha.i !== i || folha.f !== f)) erro('semana', 'a folha cobre ' + folha.i + ' a ' + folha.f + '; a semana seguinte a ' + (ref || hoje) + ' é ' + i + ' a ' + f);
  if (tipo === 'mes' && (folha.i !== i || folha.f !== f)) erro('mes', 'a folha cobre ' + folha.i + ' a ' + folha.f + ', que não é um mês inteiro');
  const todos = folha.gantt.concat(folha.lista).map(desfaz);
  /* a língua dos textos fixos é a pedida (o rótulo da carga e o do rodapé de página) */
  const LG = { pt: ['h de dupla', /Página \d+ de \d+/], en: ['crew-hours', /Page \d+ of \d+/] }[lingua];
  if (folha.rot.carga !== LG[0] || !todos.every((s) => LG[1].test(s))) erro('lingua', 'textos fixos da folha fora da língua pedida (' + lingua + ')');
  /* o título de toda página diz a janela */
  const marca = tipo === 'sem' ? [ddmm(i), ddmm(f) + '/' + f.slice(0, 4)] : [MES[lingua][+i.slice(5, 7) - 1], i.slice(0, 4)];
  todos.forEach((s, n) => { const t = (s.match(/font-size="24"[^>]*>([^<]*)</) || [])[1] || ''; if (!marca.every((m) => t.includes(m))) erro(tipo === 'sem' ? 'semana' : 'mes', 'título da página ' + (n + 1) + ' ("' + t + '") sem ' + marca.join(' e ')); });

  const dias = []; for (let d = i; d <= f; d = soma(d, 1)) dias.push(d);
  folha.gantt.map(desfaz).forEach((s, n) => {
    if (tipo === 'sem') {
      /* só os rótulos do eixo (centrados); as datas da lista, que divide a página com o gráfico, têm data-k e não são centradas */
      const rot = [...s.matchAll(/<text [^>]*text-anchor="middle"[^>]*>((?:dom|seg|ter|qua|qui|sex|sáb|Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d\/\d\d)</g)].map((m) => m[1]);
      const quer = dias.map((d) => DIA[lingua][D(d).getUTCDay()] + ' ' + ddmm(d));
      if (rot.join('|') !== quer.join('|')) erro('eixo', 'página ' + (n + 1) + ' com os dias [' + rot.join(', ') + '], esperado [' + quer.join(', ') + ']');
    }
    const sombras = (s.match(/fill="rgba\(\d+,\d+,\d+,0?\.09\)"/g) || []).length, quer = dias.filter((d) => !util(d)).length;
    if (sombras !== quer) erro('sombra', 'página ' + (n + 1) + ' com ' + sombras + ' dia(s) sombreado(s), esperado ' + quer);
  });

  const E = esperado(cai, i, f), ids = (re) => todos.flatMap((s) => [...s.matchAll(re)].map((m) => +m[1])).sort((a, b) => a - b);
  const quer = E.map((e) => e.oi).sort((a, b) => a - b).join(',');
  const barras = ids(/<g data-oi="(\d+)" tabindex/g).join(',');
  if (barras !== quer) erro('ocorr', 'gráfico com ' + (barras ? barras.split(',').length : 0) + ' barra(s), esperado ' + E.length + ' ocorrência(s) com dia útil na janela');
  E.forEach((e) => { if (!util(e.inicio) || !util(e.fim)) erro('dia', e.codigo + ' ' + e.escopo + ' começa ou termina em dia sem programação (' + e.inicio + ' a ' + e.fim + ')'); });

  /* por usina: contagem e horas, como estão escritas na linha do grupo */
  const nf = (v) => Math.round(v).toLocaleString(NUM[lingua]), G = new Map();
  E.forEach((e) => { const k = e.u ? 'Mauriti ' + e.u.slice(1) : folha.rot.se; const g = G.get(k) || { n: 0, h: 0 }; g.n++; g.h += e.horas; G.set(k, g); });
  const escritos = new Map(); folha.gantt.map(desfaz).forEach((s) => { [...s.matchAll(/font-weight="600">([^<]+)<\/text><text[^>]*>([\d.,]+) · ([\d.,]+) /g)].forEach((m) => escritos.set(m[1], m[2] + ' · ' + m[3])); });
  G.forEach((g, k) => { const q = g.n.toLocaleString(NUM[lingua]) + ' · ' + nf(g.h); if (escritos.get(k) !== q) erro('grupo', k + ' escrito "' + (escritos.get(k) || 'ausente') + '", esperado "' + q + '"'); });
  escritos.forEach((v, k) => { if (!G.has(k)) erro('grupo', 'grupo "' + k + '" na folha sem ocorrência no cronograma'); });

  if (tipo === 'sem') {
    const P = new Map(); (lido ? linhas : []).forEach((l) => P.set(l.atividade + '|' + l.escopo + '|' + l.inicio, l));
    const lin = new Map(); todos.forEach((s) => { [...s.matchAll(/<g data-oi="(\d+)" data-ln="1">(.*?)<\/g>/g)].forEach((m) => {
      const campo = (k) => [...m[2].matchAll(new RegExp('data-k="' + k + '">([^<]*)<', 'g'))].map((x) => x[1]).join(' '); lin.set(+m[1], { dt: campo('dt'), eq: campo('eq'), doc: campo('doc'), sit: campo('sit'), u: campo('u'), c: campo('c') }); }); });
    /* a folha enche a página antes de quebrar: sobrando 200 px ou mais abaixo do gráfico, a lista começa nessa mesma página */
    { const ult = desfaz(folha.gantt[folha.gantt.length - 1]), ys = [...ult.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="[\d.]+" fill="[^"]*" class="b"/g)].map((m) => +m[1]);
      const fundo = ys.length ? Math.max(...ys) + 22 : 0, sobra = (folha.H - 88) - fundo;
      if (E.length && ys.length && sobra >= 200 && !/data-ln="1"/.test(ult)) erro('pagina', 'sobram ' + Math.round(sobra) + ' px abaixo do gráfico e a lista começa em outra página'); }
    todos.forEach((s, n) => { const ts = [...s.matchAll(/<text x="([\d.]+)" y="[\d.]+" font-family="[^"]*" font-size="([\d.]+)"[^>]*data-k="(\w+)">([^<]*)</g)].map((m) => ({ x: +m[1], fs: +m[2], k: m[3], t: m[4] }));
      const xs = [...new Set(ts.map((t) => t.x))].sort((a, b) => a - b);
      ts.forEach((t) => { const prox = xs.find((x) => x > t.x); if (prox && t.x + t.t.length * t.fs * 0.5 > prox - 2) erro('coluna', 'página ' + (n + 1) + ', lista: "' + t.t + '" (' + t.k + ') invade a coluna seguinte'); }); });
    if ([...lin.keys()].sort((a, b) => a - b).join(',') !== quer) erro('ocorr', 'lista com ' + lin.size + ' linha(s), esperado ' + E.length);
    E.forEach((e) => { const r = lin.get(e.oi); if (!r) return; const l = P.get(e.codigo + '|' + e.escopo + '|' + e.inicio), st = situacao(l, lido, hoje), id = e.codigo + ' ' + e.escopo + ' ' + e.inicio;
      const qe = equipe(l, st, folha.rot); if (r.eq !== qe) erro('equipe', id + ': a lista diz "' + r.eq + '", a Programação diz "' + qe + '"');
      const qd = l ? l.raiz_codigo : '—'; if (r.doc !== qd) erro('doc', id + ': documento "' + r.doc + '", esperado "' + qd + '"');
      if (r.sit !== folha.rot.sit[st]) erro('doc', id + ': situação "' + r.sit + '", esperado "' + folha.rot.sit[st] + '"');
      if (!r.dt.includes(ddmm(e.inicio)) || r.c !== e.codigo) erro('ocorr', id + ': a linha diz ' + r.c + ' em ' + r.dt); });
  }
  return falhas;
}

module.exports = { confere, esperado, semanaSeguinte, mesInteiro, mesQueAcompanha, calendario, situacao, equipe, curto, soma, ddmm };
