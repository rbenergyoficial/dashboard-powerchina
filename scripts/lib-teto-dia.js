// lib-teto-dia.js — a guarda do DIA EM CURSO no executivo.json (PROMOVER executivo-teto-fisico).
//
// 🔴 POR QUE MUDOU. A guarda antiga comparava o dia em curso com o maior dia JA REGISTRADO NO MES x 1,25. No inicio de um mes
// com dias cortados ela trava um dia de sol: em 05/10/2026 outubro so tinha 01-04 (2.456,66 / 1.478,56 / 759,49 / 828,02 MWh,
// todos com restricao), o teto deu 3.071 MWh e o dia, 3.153,88 MWh as 18:10, foi recusado a cada 5 min desde as 16:45 — e os
// passos seguintes do job (perdas, resumo do assistente, watchdog de frescor, ensaios de produto) deixaram de rodar.
//
// O TETO AGORA E FISICO: nenhuma energia do dia passa de 343,77 MW (a outorga) x as horas desde as 05:00 ate o ultimo instante
// lido. Medido nos 618 dias do historico do Ao vivo (hist/portal_vivo_DIA.json, 25/01/2025 a 04/10/2026): a primeira geracao
// acima de 1 MW nunca veio antes das 05:10, e a energia acumulada nunca passou de 78,9 % desse teto em instante nenhum (o
// maximo, 09/09/2026 e 22/09/2026). O que a guarda existe para pegar continua pego: unidade errada (kWh por MWh, x 1000) sempre,
// e o dia contado em dobro sempre que a razao real passa de 50 % (da metade da manha em diante, num dia de sol).
//
// 🔴 O "DIA NUNCA ENCOLHE" COMPARA O MESMO TRECHO (PROMOVER dia-noite-encolhe). A energia LIQUIDA nao so cresce: depois do
// pico (~17:30) o trafo consome e ela cai ate a meia-noite, 6,6 / 7,6 / 7,1 MWh em 07, 08 e 09/10/2026 (6196+6197 do
// snapshot de cada dia). A regra antiga (`novo < antes - 1`) seguia a queda enquanto o remendo rodava a cada 5 min (~0,1
// MWh por passo); depois de qualquer pausa maior que ~1 h ela recusava todo o resto do dia, porque `antes` nao andava mais.
// Em 08/10 o TR2 atrasou no snapshot (19:35 a 21:30, guarda de cobertura), o remendo parou em 19:20 (1.992,81 MWh) e dali
// ate 23:55 cada rodada disse "ENCOLHEU (1992.81 -> 1987.27)"; o dia inteiro foi 1.987,00.
//
// O publicado e a soma dos trafos ate o ultimo instante DELES (o CORTE), e o `ate` e o ultimo instante do 6233. Em 56 rodadas
// de 07 a 09/10/2026 (log "Complexo X -> Y" contra o snapshot final de cada dia) o publicado foi o snapshot final cortado 10 min
// antes do `ate` em 54 e no proprio `ate` em 2, com diferenca de no maximo 0,005 MWh: os trafos chegam ~10 min atras do 6233, e
// a Way2 nao revisou o passado. Por isso o remendo GRAVA o corte na linha (`liq_corte`, HH:MM) e a rodada seguinte rele o
// snapshot novo EXATAMENTE ate ele: qualquer defasagem passa (revisor RE-104, decidido com o humano em 10/10/2026). Linha sem
// `liq_corte` (escrita pela rodada completa do executivo, que nao o grava) cai na JANELA: o maior acumulado entre `ate` - 10 e
// `ate` + 10 min (de dia esta no fim da janela, de noite no comeco), que tolera defasagem de -15 a +10 min.
//
// Os numeros, todos MEDIDOS:
//  - DEFASAGEM_MIN = 10: a defasagem acima, so para a janela.
//  - CONSUMO_MAX_MW = 3,5 (PROMOVER teto-consumo-noturno, 15/12/2026). Era 2,494: o maior consumo do complexo (6196+6197
//    negativo) num instante de 5 min em 400 dias de hist/portal_eletrico_DIA.json (05/09/2025 a 09/10/2026, 27/03/2026 18:00).
//    🔴 A SE MUDOU: desde 08/12/2026 os filtros harmonicos e os bancos de reatores ficam energizados em operacao permanente
//    (PE-RN-MTD-2026-0235 e RTM-MTD-2026-0236), e o consumo da noite subiu em dois degraus. Medido nos snapshots da Way2
//    (hist/way2_DIA.json, 6196+6197, noite de 18:30 a 05:00): mediana 0,93-1,13 MW e pior instante <= 1,31 MW de 15/11 a 07/12
//    (29/11 teve 1,80); 1,39-1,54 MW e pior 1,55-1,77 MW de 08 a 13/12; desde 14/12 ~19:00, 2,27-2,37 MW e pior 2,86 MW
//    (14/12 23:35). Com 2,494 a folga (0,208 MWh) ficou menor que UMA amostra da noite (15/12 00:05: 2,587 MW = 0,216 MWh) e a
//    guarda recusou ~90 rodadas do way2-recent ("publicado 0, relido -0,22 ate 00:05", dia em curso parado de 00:10 a 11:13).
//    3,5 = o pior instante medido (2,86) com ~20 % de margem, arredondado a 0,5 MW.
//  - FOLGA_MWH = uma amostra de 5 min desse consumo (0,29 MWh): o que um trafo um instante a frente do outro (a guarda de
//    cobertura deixa 1) muda na soma relida, de noite.
// E tres recusas: o relido abaixo do publicado menos a folga (leitura torta: o passado perdeu energia); o valor novo abaixo
// do relido menos o consumo maximo no tempo ate o corte novo (cauda torta: sinal, escala, pico espurio); e o corte novo ANTES
// do gravado (snapshot que recuou: de noite ele subiria pelo consumo que deixou de contar, e o `ate` andaria para tras — a
// camada horaria do mesmo remendo ja recusa "RECUOU"). Linha publicada sem `ate` nem `liq_corte`: a regra antiga.

'use strict';
const OUTORGA = 343.77;      // MW
const INICIO_MIN = 5 * 60;   // 05:00: antes disso nao ha geracao (medido: a primeira, 05:10)
const DEFASAGEM_MIN = 10;    // o corte dos trafos no publicado, contra o `ate` do 6233 (medido, ver acima)
const CONSUMO_MAX_MW = 3.5;                        // o consumo maximo do complexo com a SE de 08/12/2026 (medido, ver acima)
const FOLGA_MWH = CONSUMO_MAX_MW * 5 / 60;         // uma amostra de 5 min desse consumo

const minutos = (ate) => (ate === '00:00' || ate === '24:00') ? 1440 : (+String(ate).slice(0, 2)) * 60 + (+String(ate).slice(3, 5));
const hhmm = (m) => (m >= 1440 ? '00:00' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));

// MWh: o maximo que o complexo pode ter gerado do inicio do dia ate `ate` (HH:MM)
function tetoDia(ate) { return OUTORGA * Math.max(0, minutos(ate) - INICIO_MIN) / 60; }

// MWh: a energia acumulada do dia `dia` ate `ate` (HH:MM, inclusive; '00:00' e '24:00' = fim do dia), somando series de
// 5 min em kW ([{data, valor}], rotulo na borda DIREITA da Way2: o dia vai de 00:05 a 00:00 do dia seguinte). E a MESMA
// conta do `rollupDia` (soma tudo, inclusive o negativo, x 5/60/1000), cortada no instante.
function acumuladoAte(series, dia, ate) {
  const ini = dia + 'T00:00';
  const fim = (ate === '00:00' || ate === '24:00')
    ? new Date(Date.parse(dia + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) + 'T00:00'
    : dia + 'T' + ate;
  let s = 0;
  series.forEach((vs) => (vs || []).forEach((v) => {
    const t = String(v.data).slice(0, 16);
    if (v.valor != null && t > ini && t <= fim) s += v.valor;
  }));
  return s * 5 / 60 / 1000;
}

// O CORTE de uma leitura: o ultimo instante do dia (HH:MM; '00:00' = 24:00) com valor em alguma das series — ate onde a soma
// dos trafos (o `rollupDia`, o `acumuladoAte`) chega. null se nenhuma tem valor no dia.
function corteTrafos(series, dia) {
  const ini = dia + 'T00:00';
  const fim = new Date(Date.parse(dia + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) + 'T00:00';
  let c = null;
  series.forEach((vs) => (vs || []).forEach((v) => {
    const t = String(v.data).slice(0, 16);
    if (v.valor != null && t > ini && t <= fim && (c == null || t > c)) c = t;
  }));
  return c == null ? null : c.slice(11, 16);
}

// O snapshot NOVO relido no trecho que estava publicado: { mwh, em, exato }.
//  - com `antesCorte` (a linha gravada pelo remendo): o acumulado EXATO ate ele;
//  - sem ele: o maior acumulado entre `antesAte` - 10 min e `antesAte` + 10 min, e o instante dele;
//  - sem os dois, com `antes` (so no fechamento de ONTEM pelo snapshot completo — fecha-ontem): a linha que a rodada completa
//    grava com o snapshot TRUNCADO (`parcial`, sem `ate`), de corte desconhecido. Rele no instante, entre 05:00 e 24:00, em que a
//    curva nova chega mais perto do publicado: a guarda confere que o publicado esta NA curva (nao acima dela) e a cauda dali.
//    E mais fraca que as duas acima (de dia uma perda no passado fica escondida pela subida), e so vale com o snapshot completo.
//  - sem nada: null (a guarda cai na regra antiga).
function relidoDoPublicado(series, dia, antesAte, antesCorte, antes) {
  if (/^\d\d:\d\d$/.test(String(antesCorte || ''))) return { mwh: acumuladoAte(series, dia, antesCorte), em: antesCorte, exato: true };
  if (!/^\d\d:\d\d$/.test(String(antesAte || ''))) {
    if (antes == null || !isFinite(Number(antes))) return null;
    let r = null;
    for (let m = INICIO_MIN; m <= 1440; m += 5) {
      const v = acumuladoAte(series, dia, hhmm(m));
      if (!r || Math.abs(v - antes) < Math.abs(r.mwh - antes)) r = { mwh: v, em: hhmm(m), exato: false, semInstante: true };
    }
    return r;
  }
  const c = minutos(antesAte);
  let r = null;
  for (let m = Math.max(5, c - DEFASAGEM_MIN); m <= Math.min(1440, c + DEFASAGEM_MIN); m += 5) {
    const v = acumuladoAte(series, dia, hhmm(m));
    if (!r || v > r.mwh) r = { mwh: v, em: hhmm(m), exato: false };
  }
  return r;
}

// null = pode gravar; texto = o motivo para nao gravar.
// `relido`: o `relidoDoPublicado` do snapshot novo. Sem ele, a regra antiga (`novo < antes - 1`).
// `corteNovo`: o `corteTrafos` do snapshot novo (ate onde `novo` soma); sem ele, a cauda vai ate `ate` + 10 min.
function guardaDia(novo, antes, ate, relido, corteNovo) {
  if (!/^\d\d:\d\d$/.test(String(ate || ''))) return 'dia em curso sem o instante lido (' + ate + ')';
  const t = tetoDia(ate);
  if (novo > t) return 'dia em curso ' + novo + ' MWh acima do teto fisico ' + t.toFixed(2) + ' MWh (343,77 MW x horas desde 05:00, ate ' + ate + ')';
  if (antes == null) return null;
  if (!relido) return novo < antes - 1 ? 'dia em curso ENCOLHEU (' + antes + ' -> ' + novo + ')' : null;
  if (relido.exato && /^\d\d:\d\d$/.test(String(corteNovo || '')) && minutos(corteNovo) < minutos(relido.em)) {
    return 'dia em curso RECUOU (corte gravado ' + relido.em + ', snapshot novo so ate ' + corteNovo + ')';
  }
  if (relido.mwh < antes - FOLGA_MWH) {
    return 'dia em curso ENCOLHEU no trecho ja publicado (publicado ' + antes + ', relido ' + relido.mwh.toFixed(2) + ' ate ' + relido.em + ')';
  }
  // a cauda: do instante relido ao corte novo, no maximo o consumo maximo
  const fimCauda = /^\d\d:\d\d$/.test(String(corteNovo || '')) ? minutos(corteNovo) : minutos(ate) + DEFASAGEM_MIN;
  const horas = Math.max(0, fimCauda - minutos(relido.em)) / 60;
  const piso = relido.mwh - FOLGA_MWH - CONSUMO_MAX_MW * horas;
  if (novo < piso) {
    return 'dia em curso caiu mais que o consumo maximo (' + relido.mwh.toFixed(2) + ' ate ' + relido.em + ' -> ' + novo + ' ate ' + (corteNovo || ate)
      + ', piso ' + piso.toFixed(2) + ': ' + String(CONSUMO_MAX_MW).replace('.', ',') + ' MW x ' + horas.toFixed(2) + ' h)';
  }
  return null;
}

// 🔴 O DIA EM CURSO DA RODADA COMPLETA, NO CORTE COMUM DOS DOIS TRAFOS (PROMOVER executivo-corte-comum, 12/12/2026).
// O executivo montava a linha de hoje com o `rollupDia` do snapshot como estava, um trafo ate onde chegou e o outro ate onde
// chegou, e nao gravava corte nenhum. Com o TR2 parado uma hora no snapshot (11/12/2026, TR2 ate 18:10 e TR1 ate 18:50), a
// rodada das 19:13 publicou 2.753,53 MWh "ate 19:00": o TR1 ate 18:50 mais o TR2 ate 18:10. De noite falta o consumo do trafo
// atrasado, e a soma fica ACIMA de qualquer corte de verdade (os dois ate 18:50 dao 2.753,07). O remendo relia na janela do
// `ate`, achava 0,46 MWh a menos e recusava "ENCOLHEU" a cada 5 min ate a meia-noite (way2-recent vermelho de 19:30 a 23:20;
// 10/12: -0,72 MWh, TR1 ate 00:50 e TR2 ate 00:10, vermelho de 01:45 a 06:40). O remendo ja recusava somar trafos desiguais (a
// guarda de cobertura); a rodada completa agora corta os DOIS no ultimo instante que ambos tem e grava esse corte, com a fonte
// `rodada completa`, para o remendo reler o mesmo trecho, exato.
// Devolve { snap, corte, cortes }: o snapshot (o MESMO objeto quando os cortes ja sao iguais; senao uma copia com os instantes
// do trafo adiantado depois do corte comum em nulo), o corte comum (HH:MM) e o corte de cada trafo. Um trafo sem nada no dia:
// o snapshot como esta e corte nulo (a soma de antes, sem corte gravado; o remendo recusa pela cobertura).
const TRAFOS = [6196, 6197];
const fimDe = (dia, c) => (c === '00:00' ? new Date(Date.parse(dia + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) + 'T00:00' : dia + 'T' + c);
function snapNoCorteComum(snap, dia) {
  const serieDe = (pid) => ((snap.dados || []).find((x) => x.pontoId === pid && x.nomeGrandeza === 'Demat') || {}).valores || [];
  const cortes = TRAFOS.map((pid) => corteTrafos([serieDe(pid)], dia));
  if (cortes.some((c) => c == null)) return { snap, corte: null, cortes };
  const corte = minutos(cortes[0]) <= minutos(cortes[1]) ? cortes[0] : cortes[1];
  if (cortes[0] === cortes[1]) return { snap, corte, cortes };
  const ini = dia + 'T00:00', fimDia = fimDe(dia, '00:00'), lim = fimDe(dia, corte);
  const dados = (snap.dados || []).map((x) => (TRAFOS.includes(x.pontoId) && x.nomeGrandeza === 'Demat'
    ? Object.assign({}, x, { valores: (x.valores || []).map((v) => {
      const t = String(v.data).slice(0, 16);
      return v.valor != null && t > lim && t > ini && t <= fimDia ? Object.assign({}, v, { valor: null }) : v;
    }) })
    : x));
  return { snap: Object.assign({}, snap, { dados }), corte, cortes };
}

// O corte gravado numa linha publicada, so se quem a escreveu somou ate ele: o remendo (`snapshot 5 min`) ou a rodada completa
// com o corte comum (`rodada completa`). Linha sem fonte (ou de outra) nao vale: um corte herdado de outra escrita compararia o
// valor de um trecho com outro (revisor RE-206).
const FONTES_COM_CORTE = ['snapshot 5 min', 'rodada completa'];
const corteGravado = (x) => (x && FONTES_COM_CORTE.includes(x.liq_fonte) && /^\d\d:\d\d$/.test(String(x.liq_corte || '')) ? x.liq_corte : null);

module.exports = { tetoDia, acumuladoAte, corteTrafos, relidoDoPublicado, guardaDia, snapNoCorteComum, corteGravado, FONTES_COM_CORTE, OUTORGA, INICIO_MIN, DEFASAGEM_MIN, CONSUMO_MAX_MW, FOLGA_MWH };
