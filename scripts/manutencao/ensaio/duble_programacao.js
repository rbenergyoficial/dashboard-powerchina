/* cronograma-wecom · DUBLÊ da Programação do SIGO Gestão (NÃO é a rota de verdade nem o banco).
 * Linhas inventadas sobre as ocorrências REAIS do cai.json, na forma do GET /api/gestao/programacao (lote gestao-programacao-dupla), mais
 * os três campos que o lote acervo-manutencao-cronograma pede à dona da rota (equipe_nomes, responsavel_nome, empresa_nome).
 * Os nomes de pessoa são FICTÍCIOS ("Alfa Ensaio"). Seis casos, pela ordem da ocorrência na janela:
 *   0 e 1  confirmado, com os nomes da dupla        2  confirmado SEM nomes (como a rota devolve hoje)
 *   3      programado, com dupla sugerida           4  programado, sem sugestão          5  sem linha (documento ainda não gerado) */
'use strict';
const DUPLAS = [['Alfa Ensaio', 'Beta Ensaio'], ['Gama Ensaio', 'Delta Ensaio'], ['Épsilon Ensaio', 'Zeta Ensaio']];

function linhas(cai, de, ate) {
  const out = []; let k = 0;
  cai.ocorrencias.forEach((o) => {
    if (o.fim < de || o.inicio > ate) return;
    const m = k % 6, d = DUPLAS[k % 3]; k += 1;
    if (m === 5) return;
    const l = { raiz_codigo: 'OS-ES-MRT-2026-' + String(900 + k).padStart(4, '0'), atividade: o.codigo, escopo: o.escopo, instalacao: o.ufv || 'SE', inicio: o.inicio, fim: o.fim,
      dias: o.dias, hh_previsto: o.horas * 2, regime: 'R3', natureza: 'preventiva', it: null, programa: 'programado', sgi_marcado: false, motivo: null, confirmado_dia: null,
      os_situacao: 'Programado', hh_reais: null, concluida_dia: null };
    if (m <= 1) { l.programa = 'confirmado'; l.os_situacao = 'Aberta'; l.equipe_nomes = d.slice(); l.responsavel_nome = d[0]; l.empresa_nome = 'Intrepid'; }
    else if (m === 2) { l.programa = 'confirmado'; l.os_situacao = 'Aberta'; }
    else if (m === 3) l.sugestao = { completa: true, pessoas: d.map((n) => ({ nome: n, email: 'x@ensaio' })) };
    else l.sugestao = { completa: false, pessoas: [] };
    out.push(l);
  });
  return out;
}
module.exports = { linhas, DUPLAS };
