/* cronograma-wecom (22/11/2026) · a folha do Cronograma de Manutenção gerada SEM navegador.
 *
 * O desenho é o do lote acervo-manutencao-cronograma: o arquivo fonte/bloco.js (crDesenho, crModelo, crSit, crEquipe) e os textos
 * fonte/crt_pt.js e crt_en.js são LIDOS de lá e executados num contexto do Node (vm), sem cópia. O que a página define em volta
 * (calendário de dia útil, horas na janela, nomes) está em cola_antes.js; o que no navegador era canvas está em cola_depois.js.
 * As cores da folha vêm do tema claro da própria página do lote (o que o crPaleta(true) lê pelo getComputedStyle), mais o CR_FOLHA.
 *
 * Entrada: o cai.json (cronograma) e as linhas da Programação do SIGO Gestão, na forma do GET /api/gestao/programacao.
 * Saída: os SVG das páginas (gráfico e, na semana, a lista de equipes) e os fatos de cada ocorrência.
 * Nenhum nome é inventado: o nome só aparece quando a linha traz `equipe_nomes`; senão, "equipe confirmada" ou "equipe a definir". */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const LOTE1 = process.env.CRONOGRAMA_FONTE || path.join(__dirname, '..', '..', 'acervo-manutencao-cronograma');
const le = (...p) => fs.readFileSync(path.join(LOTE1, ...p), 'utf8');
const UFV = { MRT10: 'M1', MRT02: 'M2', MRT03: 'M3', MRT04: 'M4', MRT05: 'M5', MRT06: 'M6', MRT07: 'M7', MRT08: 'M8', MRT09: 'M9' };

/* cópia do `converte` da página (PT) e da página inglesa: a forma compacta das vistas */
function converte(j, en) {
  const A = {};
  (j.atividades || []).forEach((a) => { A[a.codigo] = [String(a.tipo || '?').charAt(0), a.natureza, (en && a.descricao_en) || a.descricao, (en && a.objeto_en) || a.objeto,
    (en && a.cadencia_en) || a.cadencia, a.horas, (en && a.executante_en) || a.executante, a.desligamento ? 1 : 0, a.fonte, a.documento || '', a.agrupamento, a.executante]; });
  const O = (j.ocorrencias || []).map((o) => [o.codigo, (en && o.escopo_en) || o.escopo, UFV[o.ufv] || '', o.inicio, o.fim, o.horas, o.desligamento ? 1 : 0, o.dias || 1, o.escopo]);
  return { A, O, gerado: j.gerado || '', sp: j.dias_sem_programacao || [] };
}

/* os tokens do tema claro da página do lote (a regra :root[data-theme="light"]) */
const NOMES = ['acc', 'aten', 'ok', 'desl', 'cinza', 'se', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'];
function tokensClaros() {
  const bloco = (le('acervo', 'cai', 'index.html').match(/:root\[data-theme="light"\]\s*\{([^}]*--acc:[^}]*)\}/) || [])[1];
  if (!bloco) throw new Error('tema claro não encontrado na página do lote acervo-manutencao-cronograma');
  const t = {};
  NOMES.forEach((n) => { const m = bloco.match(new RegExp('--' + n + ':\\s*(#[0-9A-Fa-f]{6})\\b')); if (!m) throw new Error('token --' + n + ' ausente no tema claro'); t[n] = m[1]; });
  return t;
}

const LINGUA = {
  pt: { crt: 'crt_pt.js', locale: 'pt-BR', semana: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], sep: ' de ',
    meses: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
    L: { titLista: 'Equipe de cada atividade', subLista: 'Equipe de cada atividade, confirmada pelo Engenheiro Residente na Programação do SIGO Gestão',
      col: ['Data', 'Usina', 'Código', 'Atividade', 'Escopo', 'Equipe', 'Documento', 'Situação'] } },
  en: { crt: 'crt_en.js', locale: 'en-US', semana: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], sep: ' ',
    meses: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    L: { titLista: 'Crew of each activity', subLista: 'Crew of each activity, confirmed by the Resident Engineer in the SIGO Gestão schedule',
      col: ['Date', 'Plant', 'Code', 'Activity', 'Scope', 'Crew', 'Document', 'Status'] } },
};
const FONTE = 'Calibri, Carlito, Arial, sans-serif';   /* Carlito = a métrica da Calibri onde ela não existe (Linux) */
const MONO = 'Consolas, DejaVu Sans Mono, monospace';

/* monta o desenho para um cronograma, uma língua e um "hoje" (AAAA-MM-DD de Brasília) */
function monta({ cai, lingua, hoje, logo, crtArquivo }) {
  const G = LINGUA[lingua]; if (!G) throw new Error('língua desconhecida: ' + lingua);
  if (!/^\d{4}-\d\d-\d\d$/.test(hoje || '')) throw new Error('hoje fora do formato');
  const fonte = fs.readFileSync(path.join(__dirname, 'cola_antes.js'), 'utf8') + '\n' + le('fonte', crtArquivo || G.crt) + '\n' + le('fonte', 'bloco.js') + '\n'
    + fs.readFileSync(path.join(__dirname, 'cola_depois.js'), 'utf8');
  const api = vm.runInNewContext(fonte, { DADOS_JSON: JSON.stringify(converte(cai, lingua === 'en')), HOJE_: hoje, LOCALE_: G.locale,
    SEMANA_JSON: JSON.stringify(G.semana), MESES_JSON: JSON.stringify(G.meses), MES_SEP_: G.sep }, { filename: 'folha-cronograma.vm.js' });
  const tokens = tokensClaros();
  const logoUrl = logo ? 'data:image/png;base64,' + logo.toString('base64') : '';
  return {
    /* linhas = as da Programação; lido = a leitura deu certo (false: a folha diz "situação do documento não lida") */
    poe(linhas, lido, janelas) { api.poe(lido ? linhas : [], lido ? (janelas || [['0000-01-01', '9999-12-31']]) : []); },
    folha(o) { return api.folha(Object.assign({ tokens, font: FONTE, mono: MONO, logo: logoUrl, L: G.L }, o)); },
  };
}

module.exports = { monta, converte, tokensClaros, LINGUA, UFV };
