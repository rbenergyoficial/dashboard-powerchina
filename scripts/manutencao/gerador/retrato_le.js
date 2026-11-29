/* cronograma-wecom (28/11/2026) · o pipeline LÊ o retrato da Programação (indicadores/programacao_retrato.json, gravado pelo servidor do
 * Gestão: servidor/programacao_retrato.js) e decide se ele serve. Quando não serve, a Programação conta como NÃO LIDA: a folha diz
 * "não lida", nenhuma equipe aparece e o envio não sai (motivo `programacao_nao_lida`). Nunca se usa retrato duvidoso.
 * 🔴 Este módulo não imprime o retrato nem nome nenhum: devolve só o motivo e contagens.
 * Serve quando: é JSON; versão 1; `linhas` é lista; não há "@" em lugar nenhum (e-mail não sai no retrato: se há, o arquivo não é o que o
 * servidor grava); cada linha só tem os campos que a folha lê; e está FRESCO: foi gravado depois da última gravação agendada (o servidor
 * grava todo dia útil às 07:30 de Brasília, e depois de cada confirmação, edição ou cancelamento; tolerância de 30 min para o timer). */
'use strict';
const VERSAO = 1;
const CAMPOS = ['raiz_codigo', 'atividade', 'escopo', 'inicio', 'fim', 'programa', 'os_situacao', 'equipe_nomes', 'empresa_nome'];
const TOLERANCIA = 30 * 60e3;

/* a última gravação agendada (dia útil, 07:30 de Brasília) que já devia ter acontecido em `agoraMs` */
function ultimaAgendada(agoraMs) {
  let d = new Date(agoraMs - TOLERANCIA - 3 * 36e5);                      // o relógio de Brasília, menos a tolerância
  for (let k = 0; k < 8; k += 1) {
    const dia = d.toISOString().slice(0, 10), sem = d.getUTCDay(), marco = Date.parse(dia + 'T07:30:00-03:00');
    if (sem >= 1 && sem <= 5 && marco <= agoraMs - TOLERANCIA) return marco;
    d = new Date(Date.parse(dia + 'T12:00:00Z') - 864e5);                 // o dia anterior
  }
  return null;
}

function le(texto, agoraMs) {
  const nao = (motivo, ms) => ({ lido: false, linhas: [], motivo, ms: ms || null, nomes_omitidos: 0 });
  if (texto == null) return nao('ausente');
  let j; try { j = JSON.parse(String(texto)); } catch (e) { return nao('ilegivel'); }
  if (!j || j.versao !== VERSAO || !Array.isArray(j.linhas) || typeof j.ms !== 'number') return nao('formato');
  if (String(texto).indexOf('@') >= 0) return nao('com_email', j.ms);
  if (!j.linhas.every((l) => l && typeof l === 'object' && Object.keys(l).every((k) => CAMPOS.indexOf(k) >= 0))) return nao('campo_fora', j.ms);
  const marco = ultimaAgendada(agoraMs);
  if (marco == null || j.ms < marco || j.ms > agoraMs + 5 * 60e3) return nao('velho', j.ms);
  return { lido: true, linhas: j.linhas, motivo: 'ok', ms: j.ms, nomes_omitidos: Number(j.nomes_omitidos) || 0 };
}

module.exports = { le, ultimaAgendada, CAMPOS, VERSAO, TOLERANCIA };
