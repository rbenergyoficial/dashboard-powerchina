/* cronograma-wecom-minimal (04/12/2026) · CONFERÊNCIA do texto da programação semanal no formato aprovado pelo humano ("Markdown em
 * português", "Saem fonte e folha"; prévia previa_texto_minimal.html). Escrita SEM olhar o gerador do texto: o esperado sai do resumo.
 * Devolve a lista de falhas, cada uma "texto · <tipo>: <detalhe>" (tipos: titulo, contexto, estado, cor, acao, lingua, bytes).
 *   confere(texto, resumo, { reenvio })  */
'use strict';
const LINK = 'https://sigo.rbenergy.com.br/gestao/#programacao';
const dm = (s) => s.slice(8, 10) + '/' + s.slice(5, 7);
const n = (v) => Number(v).toLocaleString('pt-BR');   // o ponto de milhar do português (1.200)

function confere(txt, r, o) {
  const f = [], falha = (tipo, det) => f.push('texto · ' + tipo + ': ' + det), L = String(txt || '').split('\n');
  const reenvio = !!(o && o.reenvio);
  /* título: a semana sem o ano; o dia de início sem o mês quando a semana não vira o mês */
  const sem = (r.i.slice(5, 7) === r.f.slice(5, 7) ? r.i.slice(8, 10) : dm(r.i)) + ' a ' + dm(r.f);
  const tit = '**Manutenção programada · semana de ' + sem + (reenvio ? ' · atualizada' : '') + '**';
  if (L[0] !== tit) falha('titulo', JSON.stringify(L[0]) + ' ≠ ' + JSON.stringify(tit));
  /* contexto em cinza: atividades e horas (ou "nenhuma atividade programada"); o desligamento só quando houver */
  const plural = (v, um, varios) => n(v) + ' ' + (v === 1 ? um : varios);
  const ctx = (r.ocorrencias ? plural(r.ocorrencias, 'atividade', 'atividades') + ' · ' + n(r.horas) + ' h de dupla' : 'nenhuma atividade programada')
    + (r.comDesligamento ? ' · ' + n(r.comDesligamento) + ' com desligamento' : '');
  if (L[1] !== '<font color="comment">' + ctx + '</font>') falha('contexto', JSON.stringify(L[1]) + ' ≠ ' + JSON.stringify(ctx));
  /* os estados: só os que têm valor, em citação, cada um na sua cor */
  const esp = [];
  if (r.ocorrencias && r.comEquipe === r.ocorrencias) esp.push(['info', r.ocorrencias === 1 ? 'com a equipe confirmada' : 'todas com a equipe confirmada']);
  else {
    if (r.comEquipe) esp.push(['info', n(r.comEquipe) + ' com a equipe confirmada']);
    if (r.aDefinir) esp.push(['warning', n(r.aDefinir) + ' com a equipe a definir']);
    if (r.semDocumento) esp.push(['warning', n(r.semDocumento) + ' sem documento ainda']);
    if (r.atrasadas) esp.push(['warning', plural(r.atrasadas, 'atrasada', 'atrasadas')]);
    if (r.canceladas) esp.push(['comment', plural(r.canceladas, 'cancelada', 'canceladas')]);
  }
  const cit = L.filter((l) => l.startsWith('>'));
  const vistos = cit.map((l) => { const m = l.match(/^> <font color="(\w+)">([^<]*)<\/font>$/); return m ? [m[1], m[2]] : null; });
  if (vistos.some((v) => !v)) falha('estado', 'linha de citação fora do formato: ' + JSON.stringify(cit[vistos.indexOf(null)]));
  else if (JSON.stringify(vistos.map((v) => v[1])) !== JSON.stringify(esp.map((e) => e[1]))) falha('estado', JSON.stringify(vistos.map((v) => v[1])) + ' ≠ ' + JSON.stringify(esp.map((e) => e[1])));
  else vistos.forEach((v, k) => { if (v[0] !== esp[k][0]) falha('cor', '"' + v[1] + '" em ' + v[0] + ', esperado ' + esp[k][0]); });
  if (/^\s*>?\s*(<font[^>]*>)?0 /m.test(txt) || /\b0 (atividades|h de dupla|com|sem|atrasad|cancelad)/.test(txt)) falha('estado', 'contagem zero na mensagem');
  const cores = (String(txt).match(/<font color="(\w+)">/g) || []).map((s) => s.slice(13, -2));
  if (cores.some((c) => ['comment', 'info', 'warning'].indexOf(c) < 0)) falha('cor', 'cor fora de comment/info/warning: ' + cores.join(','));
  /* a ação: a última linha, só o link */
  if (L[L.length - 1] !== '[Abrir a Programação](' + LINK + ')') falha('acao', 'a última linha não é o link da Programação: ' + JSON.stringify(L[L.length - 1]));
  if (String(txt).split(LINK).length !== 2) falha('acao', 'o link não aparece uma vez só');
  /* a língua e o que saiu: português só; sem a fonte, sem a frase da folha, sem o rótulo antigo, sem "Perna" */
  [[/\b(week|Maintenance|crew|Crew|Source|Sheet|attached|confirmed|UPDATE)\b/, 'inglês no texto'], [/Fonte|PL-MRT|Segue a folha|em imagem e em PDF|cronograma de \w+ de \d{4}/, 'rodapé de volta (fonte ou folha anexa)'],
    [/ATUALIZAÇÃO|Programação de manutenção|Equipe:/, 'texto antigo'], [/Perna/i, '"Perna" no texto'], [/\d{2}\/\d{2}\/\d{4}/, 'data com o ano']]
    .forEach(([re, det]) => { if (re.test(txt)) falha('lingua', det); });
  if (Buffer.byteLength(String(txt), 'utf8') > 4096) falha('bytes', Buffer.byteLength(String(txt), 'utf8') + ' bytes (limite 4096)');
  return f;
}

module.exports = { confere, LINK };
