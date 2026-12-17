'use strict';
/* lib-conferencias-fora.js — as conferencias que reprovam por DADO REAL, nao por defeito do servico (uma escrita so, lote saude-auditoria-ons, 16/12/2026).
 * malha-sem-mesa (19/10/2026, decisao do humano): a auditoria do registro da mesa de operacao contra o ONS reprova por divergencia de dado real, e isso
 * vai para um painel proprio. A Malha de dados conta como verde uma execucao vermelha SO por esses passos; a tela Saude dos servicos a mostra como
 * "auditoria com achados" (humano, 16/12/2026: "marque o ONS consolidado como auditoria com achados"). Qualquer outro passo vermelho no mesmo
 * workflow continua vermelho, e job vermelho sem passo vermelho (cancelado, sem executor, tempo esgotado) tambem. */
const CONFERENCIAS_FORA = { 'ons-consolidado.yml': ['Auditar o registro do PPC contra o ONS'] };
const VERMELHO = ['failure', 'timed_out', 'startup_failure'];

/* true quando a execucao (os jobs dela, como a API do Actions os devolve) so reprovou nos passos da lista */
function soConferencia(jobs, passos) {
  const falhos = [];
  for (const job of jobs || []) {
    const st = (job.steps || []).filter((s) => VERMELHO.includes(s.conclusion)).map((s) => s.name);
    if (VERMELHO.includes(job.conclusion) && !st.length) return false;
    falhos.push(...st);
  }
  return falhos.length > 0 && falhos.every((n) => passos.includes(n));
}
module.exports = { CONFERENCIAS_FORA, VERMELHO, soConferencia };
