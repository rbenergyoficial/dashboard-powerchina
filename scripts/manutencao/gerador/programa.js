/* cronograma-wecom · uma rodada de geração: a folha da SEMANA SEGUINTE (gráfico de segunda a sexta + lista de equipes) e, quando a semana
 * seguinte já entra num mês que ainda não começou, a folha desse MÊS; em cada língua pedida. Confere cada folha (conferencia.js) ANTES de
 * converter: folha que não confere não vira arquivo. `planeja` e `opcoes` existem para o ensaio plantar defeito. */
'use strict';
const path = require('path');
const F = require('./folha.js'), C = require('./conferencia.js'), R = require('./rende.js');

const planejaPadrao = (hoje) => ({ semana: C.semanaSeguinte(hoje), mes: C.mesQueAcompanha(hoje) });

function gera({ cai, linhas, lido, hoje, ref, gerado, logo, pasta, linguas, marca, render, mesSempre, planeja, opcoes, caiDoGerador, linhasDoGerador }) {
  /* ref (28/11/2026) = o dia de referência do plano; sem ele, o hoje. Na rodada de reenvio a folha é a da semana corrente: ref = a sexta anterior */
  const plano = (planeja || planejaPadrao)(ref || hoje), out = { hoje, ref: ref || hoje, plano, linguas: {}, falhas: [] };
  const mes = plano.mes || (mesSempre ? plano.semana[1].slice(0, 7) : null);
  (linguas || ['pt', 'en']).forEach((lg) => {
    const D = F.monta(Object.assign({ cai: caiDoGerador || cai, lingua: lg, hoje, logo }, (opcoes && opcoes.monta) || {}));
    D.poe(linhasDoGerador || linhas, lido);
    const r = { semana: null, mes: null };
    const uma = (tipo, o) => {
      const folha = D.folha(Object.assign({ gerado, marca: marca && typeof marca === 'object' ? marca[lg] : marca }, o, (opcoes && opcoes[tipo]) || {}));
      const falhas = C.confere({ cai, linhas, lido, hoje, ref: ref || hoje, lingua: lg, tipo, folha });
      falhas.forEach((x) => out.falhas.push(lg + ' ' + tipo + ' · ' + x));
      const svgs = folha.gantt.concat(folha.lista), x = { folha, falhas, png: [], pdf: null };
      if (render && !falhas.length) { x.png = R.png(svgs, pasta, folha.nome, folha.W, folha.H); x.pdf = R.pdf(svgs, pasta, folha.nome); }
      return x;
    };
    r.semana = uma('sem', { esc: 'sem', ref: plano.semana[0], lista: true });
    if (mes) r.mes = uma('mes', { esc: 'mes', ref: mes + '-01', lista: false });
    out.linguas[lg] = r;
  });
  return out;
}

/* os números que vão na mensagem e a chave do reenvio, a partir dos fatos da folha da semana */
function resumo(folha) {
  const f = folha.fatos, conta = (k) => f.filter((x) => k.includes(x.sit)).length;
  return { i: folha.i, f: folha.f, ocorrencias: f.length, horas: Math.round(f.reduce((t, x) => t + x.h, 0)), comEquipe: conta(['cf', 'ex', 'en']), aDefinir: conta(['pr']),
    semDocumento: conta(['sd']), naoLida: conta(['nl']), atrasadas: conta(['at']), canceladas: conta(['ca']), comDesligamento: f.filter((x) => x.desl).length,
    comNomes: f.filter((x) => x.nomes).length };
}

/* o que o pipeline gera a cada passada, pelo relógio de Brasília (28/11/2026):
   · de segunda a sexta, a folha da semana CORRENTE (para o reenvio quando a programação muda e para recuperar um envio que falhou);
   · de sexta a partir das 16:00 (fim da reunião de manutenção) até domingo, a folha da semana SEGUINTE.
   Antes das 16:00 de sexta a semana seguinte NÃO é gerada: o envio nunca encontra uma folha de antes da reunião. */
function alvos(agoraMs, hora) {
  const s = new Date(agoraMs - 3 * 36e5), dia = s.toISOString().slice(0, 10), hm = s.toISOString().slice(11, 16), sem = s.getUTCDay(), out = [];
  const soma = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  if (sem >= 1 && sem <= 5) { const seg = soma(dia, 1 - sem); out.push({ tipo: 'corrente', hoje: dia, ref: soma(seg, -3), semana: seg }); }
  if ((sem === 5 && hm >= (hora || '16:00')) || sem === 6 || sem === 0) out.push({ tipo: 'seguinte', hoje: dia, ref: dia, semana: C.semanaSeguinte(dia)[0] });
  return out;
}

module.exports = { gera, resumo, planejaPadrao, alvos, base: (p) => path.basename(p) };
