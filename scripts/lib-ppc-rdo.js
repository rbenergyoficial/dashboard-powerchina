/*
 * lib-ppc-rdo.js — as ordens do operador nacional pelo RDO do SIGO, e a troca de fonte do registro do PPC (lote ppc-fonte-rdo, 23/12/2026).
 *
 * A mesa parou de preencher a planilha em 10/12/2026 e as ordens seguem na aba Restrições do RDO. Desde este lote o
 * `ppc_restricao.json` tem DUAS fontes, cada dia de UMA só:
 *   até 31/10/2026          a planilha da mesa (as cópias do contêiner `ppc-raw`);
 *   de 01/11/2026 em diante  o RDO do SIGO (`rdo_ordens.json`, contêiner `indicadores` do armazenamento do Gestão).
 *
 * 🔴 O CORTE MORA AQUI, NÃO NO ARQUIVO DO GESTÃO. O Gestão pode passar a exportar meses anteriores (a carga do histórico da coleta); sem o
 *    corte, outubro trocaria de fonte sozinho e as correções da planilha sumiriam.
 * 🔴 A BASE DA PLANILHA É SÓ O QUE FICA ANTES DO CORTE. O gerador funde as cópias com o que já publicou; o publicado agora leva o RDO
 *    dentro, e sem o corte na base uma ordem corrigida no RDO continuaria no ar com o valor antigo.
 * 🔴 SEM O RDO NÃO SE PUBLICA. Arquivo ausente, vazio ou parado estoura: o que está no ar fica. A planilha parou por 13 dias sem que nada
 *    acusasse; o arquivo do Gestão leva o dia em que foi montado (`hoje`) e muda todo dia, então `hoje` anterior a ontem é fonte parada.
 */
'use strict';
const P = require('./lib-ppc.js');

const CORTE = '2026-11-01';   // o primeiro dia do RDO do SIGO preenchido pela mesa
const GESTAO_CONTA = process.env.GESTAO_CONTA_URL || 'https://siddgestaodocs.blob.core.windows.net';
const diaDe = (e) => e.dia || String(e.ts).slice(0, 10);

/* LOCAL_RDO=<arquivo> lê do disco; senão, pelo OIDC do job, só leitura e só nesse contêiner. Qualquer falha estoura, o 404 inclusive */
async function leRdo() {
  let b;
  if (process.env.LOCAL_RDO) b = require('fs').readFileSync(process.env.LOCAL_RDO);
  else b = await require('./lib-conteiner').conteinerEm(GESTAO_CONTA, 'indicadores').getBlobClient('rdo_ordens.json').downloadToBuffer();
  if (b[0] === 0x1f && b[1] === 0x8b) b = require('zlib').gunzipSync(b);
  return JSON.parse(b.toString('utf8'));
}

/* o dia anterior ao de hoje, em Brasília */
const ontemBRT = (agoraMs) => new Date(agoraMs - 27 * 3600000).toISOString().slice(0, 10);

function confereRdo(R, agoraMs) {
  if (!R || !Array.isArray(R.dias)) throw new Error('rdo_ordens.json sem a lista de dias: o contrato do Gestão mudou?');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(R.hoje || ''))) throw new Error('rdo_ordens.json sem o campo `hoje`: não dá para saber se a fonte está viva');
  if (R.hoje < ontemBRT(agoraMs)) throw new Error('rdo_ordens.json parado: montado em ' + R.hoje + '. O Gestão deixou de exportar as ordens do RDO');
  if (!R.dias.some((d) => d.dia >= CORTE && (d.ordens || []).length)) throw new Error('rdo_ordens.json sem ordem nenhuma de ' + CORTE + ' em diante: publicar apagaria o registro');
}

/*
 * Cada ordem do RDO é um evento no minuto dela: a liberação vale a potência plena (restr 0, motivo LIVRE); a ordem e a alteração valem o
 * limite do conjunto (restr 1) com o código do motivo. A ordem herdada do RDO anterior entra às 00:00, marcada `herdada: 1`. Cenário e turno
 * eram campos só da planilha: ficam vazios, não se inventam. O técnico não vai (o arquivo do Gestão não leva nome): no lugar, a origem
 * ("coleta" ou "mesa") e a conferência ("sistema", "mesa", "corrigida"). Sem `linha`: não há planilha.
 */
function eventosDoRdo(R) {
  const min = (h) => +String(h).slice(0, 2) * 60 + +String(h).slice(3, 5);
  const ev = [];
  for (const d of (R && R.dias) || []) {
    const lista = [];
    if (d.herdada && Number.isFinite(d.herdada.mw)) lista.push({ min: 0, pot: d.herdada.mw, restr: 1, motivo: d.herdada.motivo || '', motivo_cod: d.herdada.mot || null, herdada: 1, origem: 'rdo', conf: null, ufvs: {} });
    for (const o of d.ordens || []) {
      const lib = o.tipo === 'lib';
      const e = { min: min(o.h), pot: lib ? P.PLENA : o.mw, restr: lib ? 0 : 1, motivo: lib ? 'Fim da restrição' : (o.motivo || ''), motivo_cod: lib ? 'LIVRE' : (o.mot || null),
        origem: o.origem || null, conf: o.conf || null,
        ufvs: o.sp ? Object.fromEntries(Object.entries(o.sp).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, { st: null, sp: v }])) : {} };
      // hora ou limite ilegível no contrato é erro da exportação, não dado: o valor cru não entra na conta
      if (!Number.isFinite(e.min) || !Number.isFinite(e.pot)) throw new Error('ordem ilegível no RDO de ' + d.dia + ': hora ' + JSON.stringify(o.h) + ', limite ' + JSON.stringify(o.mw));
      lista.push(e);
    }
    lista.sort((a, b) => a.min - b.min);
    for (const e of lista) ev.push(Object.assign({ dia: d.dia, ts: d.dia + ' ' + P.hhmm(e.min), ms: P.msDe(d.dia, e.min), cenario: '', turno: '', tecnico: '' }, e));
  }
  return ev;
}

/*
 * A JUNÇÃO das duas fontes. `publicado` = os eventos do ppc_restricao.json no ar; `copias` = as cópias da planilha em ordem cronológica;
 * `defeitos` = os da cópia mais nova; `R` = o arquivo do Gestão.
 * Devolve { eventos, defeitos, novos, removidos, diasSemOrdem }: `diasSemOrdem` são os dias do RDO que estavam no ar com ordem e ficaram sem.
 * O defeito não tem data própria: vale a da última linha LEGÍVEL até ele (a regra da auditoria), e os do corte em diante saem com a planilha.
 */
function junta({ publicado, copias, defeitos, R }) {
  const base = publicado.filter((e) => diaDe(e) < CORTE);
  const planilha = P.fundeCopias(base, copias).eventos.filter((e) => diaDe(e) < CORTE);
  const rdo = eventosDoRdo(R).filter((e) => e.dia >= CORTE);
  const eventos = planilha.concat(rdo).sort((a, b) => a.ms - b.ms);

  const marcos = (copias.length ? copias[copias.length - 1] : []).filter((e) => e.linha != null).sort((a, b) => a.linha - b.linha);
  const diaDoDefeito = (d) => { let dia = null; for (const m of marcos) { if (m.linha <= d.linha) dia = diaDe(m); else break; } return dia; };

  const antes = new Set(publicado.map((e) => e.ts)), agora = new Set(eventos.map((e) => e.ts)), diasAgora = new Set(eventos.map(diaDe));
  return { eventos,
    defeitos: defeitos.filter((d) => { const x = diaDoDefeito(d); return x == null || x < CORTE; }),
    novos: eventos.filter((e) => !antes.has(e.ts)).length,
    removidos: [...antes].filter((ts) => !agora.has(ts)).sort(),
    diasSemOrdem: [...new Set(publicado.map(diaDe))].filter((d) => d >= CORTE && !diasAgora.has(d)).sort() };
}

module.exports = { CORTE, leRdo, confereRdo, eventosDoRdo, junta };
