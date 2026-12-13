'use strict';
/*
 * gen-malha-estado.js — o estado da malha de dados para a pagina Malha de Dados do Portal Corporativo (lote malha-estado, 19/10/2026).
 *
 * Publica `malha_estado.json` (versao 1 do contrato da pagina) no conteiner PRIVADO do portal admin, em gzip. A pagina le pela
 * rota admin do portal; ela nunca le o cofre nem a agenda. O texto fixo de cada etapa (o que faz, quando) mora na PAGINA,
 * traduzivel: este arquivo so traz estado, datas ISO UTC, numeros e CODIGOS.
 *
 * De onde vem cada estado (a tabela do contrato):
 *   · estado da ponte: os registros do dia que a ponte grava no cofre (`Ponte/estado/`), 15 ultimos dias. Vale, por dia, o
 *     arquivo MAIS NOVO com `modo` = "diario"; o de teste nunca vence. Arquivo sem `modo` (ate 18/10) = diario de versao 0,
 *     SEM o bloco `fontes`: as etapas que dependem dele saem "sem". Dia sem arquivo = "n" no historico;
 *   · frescor: a data de gravacao (cabecalho, lib-le-dados) dos arquivos que o portal le, contra o PRAZO = 2 periodos do
 *     agendamento do workflow que grava cada um, lido da agenda do relogio (`relogio/agenda.json`); workflow que roda uma vez
 *     por dia = 26 h. E a fonte nomeada do limiar: a propria agenda. ok <= prazo, at <= 2 x prazo, fa acima, sem = nao existe;
 *   · frescor pelo CONTEUDO (lote malha-frescor-conteudo, 19/10/2026): arquivo regravado todo dia com o dado congelado (o export
 *     do supervisorio parou em 14/10 e os derivados dele seguiam verdes) so se pega pelo ULTIMO INSTANTE DO DADO. Cada fonte com
 *     campo de data legivel declara em `conteudo` onde ele esta (`ler`), o passo do dado (`passo`: 5 min, o dia) e a regra de
 *     chegada (`chegada`: a latencia da medicao, a ponte das 05:55, o operador nacional no dia seguinte). O prazo do conteudo e
 *     ate a execucao da agenda que deveria trazer o PERIODO SEGUINTE do dado, mais a folga de uma execucao, ate 2 h (a mesma do
 *     prazo de gravacao: 2 periodos para o que roda de hora em hora ou mais, 26 h para o diario). Vale a pior das duas medidas
 *     (conteudo e gravacao, pela fracao do prazo usada); a saida diz qual (`medida`) e o fim do dado (`ate`). Fonte sem campo de
 *     data legivel fica pela gravacao, declarada (`conteudo: null` e o porque). Conteudo que nao se le sai `sem`, nunca ok.
 *     Trafego de saida: o conteudo so e baixado quando a gravacao mudou desde a execucao anterior do MESMO dia de Brasilia (o
 *     `gravado` e o `ate` da saida anterior, lida do conteiner do portal admin); a primeira execucao do dia le tudo;
 *   · execucoes do GitHub Actions: as 2 ultimas execucoes CONCLUIDAS de cada workflow da agenda (API REST, GITHUB_TOKEN),
 *     cruzadas com o frescor do que cada workflow grava: `proc` so e `fa` quando um workflow de producao PAROU DE GRAVAR
 *     (vermelho nas 2 ultimas e arquivo dele fora do prazo); vermelho que segue gravando e ressalva (lote malha-v2, etapaProc);
 *   · o que e declarado por lote (Power Automate, backup local, PC, aviso): constantes abaixo, nada lido de API.
 *
 * 🔴 NADA INVENTADO: etapa sem registro sai `st: "sem"` e "n" no historico, NUNCA ok. Etapa ok/at/fa tem de ter `ultima`.
 * 🔴 O COFRE E SO LEITURA: o conteiner do cofre tem retencao imutavel. Este gerador so LISTA e BAIXA ali; a unica gravacao e
 *    no conteiner do portal admin. Nenhum conteiner e criado.
 * 🔴 SO O 404 DO PROPRIO BLOB E AUSENCIA. Conteiner que nao existe (404 ContainerNotFound), 403, 409, 5xx, rede: ESTOURA.
 * 🔴 TEXTO PUBLICO: nenhum IP, servidor, conta, conteiner, blob, credencial ou caminho na saida. O `log` e o `obs` do estado
 *    da ponte NUNCA entram. A guarda `confere()` roda antes de gravar e aborta SEM GRAVAR: chave fora do contrato, valor de
 *    texto fora da lista (codigos, ids, datas), prazo ausente, ok sem registro.
 *
 * Env: a credencial do storage pela lib-conteiner (a chave ou o OIDC do job: le o cofre e o frescor pelo SDK, grava o resultado)
 *      GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL (o Actions define os dois ultimos; sem token, `proc` e `portal` saem "sem")
 *      LOCAL_OUT (arquivo: grava ali, em JSON legivel, em vez do blob)
 *      LOCAL_PONTE_DIR (pasta com arquivos de estado da ponte, AAAA-MM-DD[_HHMMSS].json: substitui a leitura do cofre)
 *      Sem credencial do storage e sem LOCAL_PONTE_DIR as etapas da ponte saem "sem" (nunca ok); o frescor le o publico, com aviso.
 *      So para o ensaio: AGENDA_JSON (outra agenda), MALHA_AGORA (instante ISO no lugar do relogio).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const http = require('http');
const LD = require('./lib-le-dados');
const LC = require('./lib-conteiner');   // a chave ou o OIDC do job

const COFRE = 'backup-dados-scada';          // SO LEITURA (retencao imutavel)
const DESTINO = 'portal-admin';              // conteiner privado do portal admin; ja existe, nao se cria
const OUT_BLOB = 'malha_estado.json';
const PREFIXO_ESTADO = 'Ponte/estado/';
const RE_NOME = /^Ponte\/estado\/(\d{4}-\d{2}-\d{2})(?:_(\d{6}))?\.json$/;
const DIAS_LISTA = 15;                       // dias listados no cofre (hoje e os 14 anteriores)
const DIAS_H = 14;                           // tamanho do historico `h`
const BRT_MS = 3 * 3600000;                  // Brasilia, UTC-3 (sem horario de verao desde 2019)
const DIARIO_MIN = 26 * 60;                  // prazo de workflow que roda uma vez por dia (contrato)
const PONTE_LIGA_BRT = { h: 5, m: 55 };      // o agendador da ponte liga a maquina as 05:55 de Brasilia, todo dia

/* 🔴 POWER AUTOMATE: estado DECLARADO, atualizado a cada lote do plano de desligar o Power Automate (nada e lido da API dele).
 *    Ao desligar um fluxo, tirar o nome daqui no MESMO lote e mudar `atualizado`. */
const PA = {
  fluxos: [],
  fim_licenca: '2026-11-09',
  atualizado: '2026-11-01',   // pa-scada: parado o "SCADA SharePoint para Blob" (sem fonte desde 15/10), o ultimo pago; antes, pa-sungrow: saiu o "Sungrow OneDrive RB para Blob" (os zips pelo cofre); antes, pa-way2-mes e pa-inversores
};
/* As outras etapas declaradas (contrato, decisoes de 19/10/2026). `desde` = primeiro dia do historico com a letra declarada;
 * antes dele nao ha registro ("n"). aviso: o pipeline nao le o agendador do aviso (sem); local: backup local em implantacao
 * ate existir registro (plan); pc: o computador sai do caminho (des); pa: detalhe no bloco `pa` (des). */
const DECLARADAS = {
  aviso: { st: 'sem', desde: null },
  local: { st: 'plan', desde: '2026-10-19' },
  pc: { st: 'des', desde: '2026-10-19' },
  pa: { st: 'des', desde: '2026-10-19' },
};
/* O deploy do portal NAO roda no GitHub Actions: o Portal Corporativo e publicado da maquina do humano (CLI do Static Web
 * Apps). O unico workflow azure-static-web-apps-*.yml deste repositorio publica o site APOSENTADO em 18/10/2026, entao ler a
 * execucao dele como "deploy do portal" seria mentir. Ate o deploy do portal ganhar registro legivel, `portal` sai "sem". */

/* ───────────── conteudo: onde esta o ultimo instante do DADO de cada arquivo (lote malha-frescor-conteudo) ───────────── */
const MIN = 60000;
const DIA_MIN = 1440;
/* As regras de chegada, cada uma com a sua fonte nomeada:
 *   · WAY2_LAT_MIN: a latencia estrutural da medicao de faturamento, ~15-16 min (gen-way2-recent.js, `OK_MIN`);
 *   · PONTE_MIN: o dia D da usina (logger dos inversores, datalogger das estacoes, export do supervisorio) so sai da VM pela
 *     ponte, que o agendador liga as 05:55 de Brasilia de D+1 (`PONTE_LIGA_BRT`; contrato da malha, etapa `ponte`);
 *   · o operador nacional publica o dia D em D+1, e o consolidado o le na execucao da agenda (`ons-consolidado.yml`);
 *   · o dia fechado do medidor sai do historico da madrugada (`way2-hist.yml`);
 *   · SAGER_ENVIO_MIN: o dia D do SAGER chega ao cofre no envio das 04:00 de D+2 do computador da usina (o Relatorio Geral do dia D
 *     sai em D+1 pela pasta da Iqony e entra no historico; `gen-sager-disp.js`, "o computador da usina envia todo dia as 04:00").
 *     Medido em 12/12/2026 pelas versoes do historico no cofre (30/11 a 10/12): o dia chegou entre 04:22 e 16:28 de D+2; com a pasta
 *     da Iqony fechada (04/12 e 07/12), dias chegaram em D+3 ou D+4 e ficam at/fa, que e o atraso de verdade.
 * FOLGA_MAX_MIN: a folga de uma execucao, limitada a 2 h, como os 26 h do diario no contrato. */
const WAY2_LAT_MIN = 16;
const PONTE_MIN = PONTE_LIGA_BRT.h * 60 + PONTE_LIGA_BRT.m;
const FOLGA_MAX_MIN = 120;
const SAGER_ENVIO_MIN = DIA_MIN + 4 * 60;
/* 'AAAA-MM-DD[T ]HH:MM[:SS][.mmm][fuso]': sem fuso = Brasilia (como os geradores gravam); com fuso, o dele */
function instante(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s.trim());
  if (!m) return null;
  const t = Date.parse(m[1] + 'T' + m[2] + ':' + (m[3] || '00') + (m[4] || '-03:00'));
  return isFinite(t) ? t : null;
}
/* o fim do dia D de Brasilia (00:00 de D+1) */
const fimDoDia = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T00:00:00-03:00') + 86400000 : null);
const mais = (t, min) => (t == null ? null : t + min * MIN);
function ultimo(lista, f) {
  if (!Array.isArray(lista)) return null;
  let mx = null;
  for (const x of lista) { const t = x && typeof x === 'object' ? f(x) : null; if (t != null && isFinite(t) && (mx == null || t > mx)) mx = t; }
  return mx;
}
const hhmm = (h) => (typeof h === 'number' && isFinite(h) && h >= 0 && h < 24
  ? String(Math.floor(h)).padStart(2, '0') + ':' + String(Math.round((h % 1) * 60)).padStart(2, '0') : null);
/* os tres tipos de dado; `ler` devolve o FIM do dado em ms (null = nao achou) */
const C5 = (ler) => ({ ler, passo: 5, chegada: [{ min: WAY2_LAT_MIN }] });                  // medicao de 5 em 5 min
const CDIA = (ler, chegada) => ({ ler, passo: DIA_MIN, chegada: chegada || [] });           // o dia fechado
const PONTE = [{ min: PONTE_MIN }];
const VIA_ONS = [{ wf: ['ons-consolidado.yml'] }];
const VIA_ESTACAO = [{ min: PONTE_MIN }, { wf: ['estacao-logger.yml'] }];
const lerDia = (lista, campo) => (j) => ultimo(j[lista], (x) => fimDoDia(x[campo]));
const lerMeiaHora = (lista, campo) => (j) => mais(ultimo(j[lista], (x) => instante(x[campo])), 30);   // rotulo = inicio da meia hora
const lerDiaHora = (j) => instante(String(j.dia) + 'T' + String(j.hora));
/* malha-vigia-mais (20/10/2026): a hora rotulada pelo inicio soma 60 min; os transformadores pelo lado do MEDIDOR (o campo
 * `medidor_ate` e o inicio do ultimo intervalo de 5 min lido do medidor, o mesmo nos quatro passos). O `supervisorio_ate` (temperaturas,
 * comutador e 34,5 kV, copia do supervisorio) NAO conta: a juncao cria linhas so do supervisorio, entao o fim da serie mentiria
 * "em dia" com o medidor parado. */
const lerHora = (lista, campo) => (j) => mais(ultimo(j[lista], (x) => instante(x[campo])), 60);
const lerMedidor = (j) => mais(instante(j.medidor_ate), 5);

/* Os arquivos do conteiner de dados que o portal le, com o workflow que GRAVA cada um (lido nos geradores em 19/10/2026), e desde o
 * malha-vigia-mais (20/10/2026) tambem os transformadores de 5, 15, 30 e 60 min; desde o export-att-fim (22/10/2026) sem os sete
 * produtos do export _ATT do supervisorio, que nao e mais fonte (32 fontes).
 * `id` e a chave publica da fonte (a pagina traduz); nunca o nome do arquivo. `conteudo`: onde esta o fim do dado (acima);
 * `conteudo: null` = sem campo de data legivel, fica pela gravacao (o porque ao lado).
 * Ficaram FORA, porque a data de gravacao nao mede a execucao: os que so regravam quando o conteudo muda (dia em curso por
 * hora, comparativo de fontes, MUST de 5/15 min e o diario), o historico do portal (grava uma vez por dia, so quando fecha
 * ontem; o cron e repescagem), o oleo (por campanha, sem agenda), os recortes por usina e por mes (o agregado os representa)
 * e as imagens dos paineis. */
const FONTES = [
  /* 7,8 MB regravados a cada 5 min: baixar o conteudo a cada 15 min custaria ~0,75 GB/dia de trafego de saida. O dado da mesma
   * medicao e conferido pelo conteudo do Ao vivo e da Saude dos medidores, gravados na mesma execucao. */
  { id: 'medidor_5min', etapa: 'way2', blob: 'way2_recent.json', wf: ['way2-recent.yml'], conteudo: null },
  { id: 'ons_restricao', etapa: 'ons', blob: 'ons_restricao_all.json', wf: ['ons-consolidado.yml'], conteudo: CDIA(lerMeiaHora('consolidado', 'ts')) },
  /* o dia fechado da Visao Executiva vem do arquivo do operador nacional (o restricao consolidado) */
  { id: 'visao_executiva', etapa: 'pub', blob: 'executivo.json', wf: ['executivo.yml'], conteudo: CDIA(lerDia('serie_diaria', 'dia'), VIA_ONS) },
  { id: 'ao_vivo', etapa: 'pub', blob: 'portal_vivo.json', wf: ['way2-recent.yml'], conteudo: C5(lerDiaHora) },
  { id: 'ao_vivo_eletrico', etapa: 'pub', blob: 'portal_eletrico.json', wf: ['way2-recent.yml'], conteudo: C5(lerDiaHora) },
  { id: 'selo_medidores', etapa: 'pub', blob: 'way2_saude.json', wf: ['way2-recent.yml'], conteudo: C5((j) => instante(j.ancora)) },
  { id: 'assistente_om', etapa: 'pub', blob: 'agente_om.json', wf: ['way2-recent.yml'],
    conteudo: C5((j) => instante(j.tempo_real && j.tempo_real.medidores && j.tempo_real.medidores.ancora)) },
  { id: 'assistente_dia', etapa: 'pub', blob: 'agente_dia.json', wf: ['estacao-logger.yml', 'sungrow.yml', 'way2-hist.yml'],
    conteudo: CDIA((j) => fimDoDia(j.ultimo_dia_fechado), [{ wf: ['way2-hist.yml'] }]) },
  /* os selos sao um indice das OUTRAS fontes (cada uma ja medida aqui): nao ha dado proprio com data */
  { id: 'selos_fontes', etapa: 'pub', blob: 'fontes_saude.json', wf: ['way2-agg.yml'], conteudo: null },
  { id: 'benchmark_ne', etapa: 'pub', blob: 'benchmark_ne.json', wf: ['executivo.yml'], conteudo: CDIA(lerDia('serie_dia', 'dia'), VIA_ONS) },
  { id: 'referencia_hora', etapa: 'pub', blob: 'ref_hora.json', wf: ['executivo.yml'], conteudo: CDIA(lerDia('dias', 'dia'), VIA_ONS) },
  /* meia hora da medicao; o rotulo `h` e tomado como o instante do dado (sem somar a meia hora: a leitura mais estrita) */
  { id: 'perfil_recente', etapa: 'pub', blob: 'perfil_recente.json', wf: ['executivo.yml'],
    conteudo: { ler: (j) => ultimo(j.perfil, (x) => (x.ent_mw == null ? null : instante(String(x.dia) + 'T' + hhmm(x.h)))), passo: 30, chegada: [{ min: WAY2_LAT_MIN }] } },
  /* o PR do dia sai da irradiancia do datalogger, que chega pela ponte e e publicada pela estacao (fonte-pr-logger) */
  { id: 'pr', etapa: 'pub', blob: 'pr.json', wf: ['executivo.yml'], conteudo: CDIA((j) => fimDoDia(j.ultimo_dia), VIA_ESTACAO) },
  { id: 'pr_usina', etapa: 'pub', blob: 'pr_ufv.json', wf: ['executivo.yml'], conteudo: CDIA((j) => fimDoDia(j.ultimo_dia), VIA_ESTACAO) },
  { id: 'pr_hora', etapa: 'pub', blob: 'pr_hora.json', wf: ['executivo.yml'], conteudo: CDIA((j) => fimDoDia(j.ultimo_dia), VIA_ESTACAO) },
  /* serie MENSAL (o mes em curso e o ultimo): sem dia no conteudo */
  { id: 'corte_gemeo', etapa: 'pub', blob: 'corte_gemeo.json', wf: ['ons-consolidado.yml'], conteudo: null },
  { id: 'ons_indicadores', etapa: 'pub', blob: 'ons_kpis.json', wf: ['ons-consolidado.yml'], conteudo: CDIA((j) => mais(instante(j.ultimo_dado), 30)) },
  { id: 'estacao_30min', etapa: 'pub', blob: 'estacao_logger_30min.json', wf: ['estacao-logger.yml'], conteudo: CDIA(lerMeiaHora('serie', 't'), PONTE) },
  { id: 'estacao_dia', etapa: 'pub', blob: 'estacao_dia.json', wf: ['estacao-logger.yml'], conteudo: CDIA(lerDia('serie', 'd'), PONTE) },
  /* export-att-fim (22/10/2026, decisao do humano: o export _ATT do supervisorio NAO e mais fonte; acabou em 15/10): sairam da conta
   * os sete produtos dele (perdas_inv_scada, perdas_diario_scada, perdas_30min, perdas_60min, pvstr_entradas, inv_scada_supervisorio,
   * inv_scada_hora). O logger publica perdas_inv, perdas_diario e inv_scada; os de 30 e 60 min e a hora eram so do Grafana. As copias
   * ficam no conteiner: os geradores do logger conferem que existem (lib-inv-logger, gen-pvstr-logger, gen-ts-setpoint) */
  /* registro de trocas: troca que nao acontece nao e dado velho; o que envelhece e a planilha da equipe, revista todo mes
   * (regra do selo dos inversores, gen-fontes-saude.js, lote invmt1: 30 d, ressalva ate 60 d) */
  { id: 'inversores_registro', etapa: 'pub', blob: 'inversores.json', wf: ['inversores.yml'],
    conteudo: { ler: (j) => instante(j.fontes && j.fontes.substituicoes_planilha_em), prazo_fixo_min: 30 * DIA_MIN } },
  { id: 'ativos', etapa: 'pub', blob: 'portal_ativos.json', wf: ['inversores.yml'],
    conteudo: { ler: (j) => instante(j.fontes && j.fontes.substituicoes_planilha_em), prazo_fixo_min: 30 * DIA_MIN } },
  /* registro de eventos da mesa: hora sem evento nao e dado velho; fica pela gravacao */
  { id: 'registro_mesa', etapa: 'pub', blob: 'ppc_restricao.json', wf: ['ppc.yml'], conteudo: null },
  /* o arquivo do operador chega sem agenda declarada: o dia seguinte conta da propria agenda do workflow */
  { id: 'sager_disp', etapa: 'pub', blob: 'sager_disp_30min.json', wf: ['sager-disp.yml'], conteudo: CDIA(lerMeiaHora('serie', 't'), [{ min: SAGER_ENVIO_MIN }]) },
  { id: 'logger_saude', etapa: 'pub', blob: 'sg_saude.json', wf: ['sungrow.yml'], conteudo: CDIA(lerDia('usina_dia', 'd'), PONTE) },
  { id: 'logger_disp', etapa: 'pub', blob: 'sg_disp_dia.json', wf: ['sungrow.yml'], conteudo: CDIA(lerDia('serie', 'dia'), PONTE) },
  { id: 'supervisorio', etapa: 'pub', blob: 'portal_scada.json', wf: ['scada.yml'], conteudo: CDIA((j) => fimDoDia(j.ultimo_dia), PONTE) },
  /* trafo-um-escritor (23/10/2026): os `trafo_*.json` (o lado de 230 kV pelo medidor de faturamento, com a temperatura, o comutador e o
   * 34,5 kV da copia do supervisorio) tem UM escritor, o trafo-medidor.yml, de 15 em 15 min. O trafo.yml grava so a copia do
   * supervisorio (`trafo_scada_*.json`), que chega pela ponte uma vez por dia e nao e vigiada aqui. O dia a dia segue o medidor: fecha a
   * meia-noite e entra na intradia seguinte, sem esperar a ponte */
  { id: 'trafo_dia', etapa: 'pub', blob: 'trafo_diario.json', wf: ['trafo-medidor.yml'], conteudo: CDIA(lerDia('serie', 'dia')) },
  { id: 'trafo_5', etapa: 'pub', blob: 'trafo_5min.json', wf: ['trafo-medidor.yml'], conteudo: C5(lerMedidor) },
  { id: 'trafo_15', etapa: 'pub', blob: 'trafo_15min.json', wf: ['trafo-medidor.yml'], conteudo: C5(lerMedidor) },
  { id: 'trafo_30', etapa: 'pub', blob: 'trafo_30min.json', wf: ['trafo-medidor.yml'], conteudo: C5(lerMedidor) },
  { id: 'trafo_60', etapa: 'pub', blob: 'trafo_60min.json', wf: ['trafo-medidor.yml'], conteudo: C5(lerMedidor) },
  { id: 'medidor_dia', etapa: 'pub', blob: 'way2_daily.json', wf: ['way2-hist.yml'], conteudo: CDIA(lerDia('dias', 'dia')) },
];

const ETAPAS = ['inv', 'est', 'scada', 'vm', 'vpn', 'ponte', 'aviso', 'local', 'cofre', 'pc', 'onedrive', 'pa', 'way2', 'ons', 'proc', 'pub', 'portal'];
const PONTE_ETAPAS = ['inv', 'est', 'scada', 'vm', 'vpn', 'ponte', 'cofre', 'onedrive'];
const ST = ['ok', 'at', 'fa', 'des', 'plan', 'sem'];
const LETRA = { ok: 'o', at: 'a', fa: 'f', des: 'd', plan: 'p', sem: 'n' };
const CODIGOS = ['sem_estado_hoje', 'sem_fontes_v0', 'ponte_falhou', 'ponte_tentativas', 'fonte_falha', 'fonte_ressalva', 'atrasado',
  'muito_atrasado', 'workflow_vermelho', 'workflow_vermelho_grava', 'deploy_falhou', 'ponte_inicio', 'ponte_fim', 'cofre_gravou', 'onedrive_gravou',
  'coleta_inversores', 'processamento', 'publicacao'];
/* os numeros da linha "resultado" de cada etapa (contrato); nada fora disto entra em `n` */
const N_PERMITIDO = {
  inv: ['arquivos', 'mb'], est: ['arquivos', 'mb'], scada: ['arquivos', 'mb'], vm: ['arquivos'], vpn: [],
  ponte: ['arquivos', 'mb', 'tentativas'], aviso: [], local: [], cofre: ['gravados', 'mb'], pc: [], onedrive: ['gravados'],
  pa: ['restam'], way2: ['idade_min'], ons: ['idade_min'], proc: ['ok', 'total', 'vermelhos', 'parados'], pub: ['no_prazo', 'total'], portal: [],
};
/* as fontes do bloco `fontes` do estado da ponte que este gerador usa (as outras, o espelho, nao viram etapa) */
const FONTES_PONTE = ['inversores', 'estacoes', 'scada_db', 'cofre', 'onedrive'];
const RES_FONTE = ['ok', 'ressalva', 'falha'];
/* conclusoes do GitHub: vermelho = falhou; cancelada/pulada nao conta como nenhum dos dois */
const GH_OK = ['success'], GH_VERMELHO = ['failure', 'timed_out', 'startup_failure'];
const GH_NEUTRO = ['cancelled', 'skipped', 'neutral', 'action_required', 'stale'];

/* ───────────── tempo ───────────── */
const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const diaBRT = (ms) => new Date(ms - BRT_MS).toISOString().slice(0, 10);
const somaDias = (dia, k) => new Date(Date.parse(dia + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
function paraIso(v, onde) {
  if (v == null || v === '') return null;
  const t = Date.parse(v);
  if (!isFinite(t)) throw new Error('data ilegivel em ' + onde);
  return isoZ(t);
}
const r1 = (x) => Math.round(x * 10) / 10;
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

/* ───────────── agenda: prazo e proxima execucao ───────────── */
function expande(campo, max) {
  const out = new Set();
  for (const parte of String(campo).split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(parte);
    if (!m) throw new Error('agenda: campo de cron nao reconhecido "' + campo + '"');
    let a, b;
    if (m[1] === '*') { a = 0; b = max - 1; } else { a = +m[2]; b = m[3] != null ? +m[3] : (m[4] ? max - 1 : a); }
    const passo = m[4] ? +m[4] : 1;
    if (a > b || b >= max || passo < 1) throw new Error('agenda: campo de cron fora da faixa "' + campo + '"');
    for (let x = a; x <= b; x += passo) out.add(x);
  }
  return [...out];
}
/* NCRONTAB do relogio (6 campos, UTC): os minutos do dia em que dispara. Dia, mes e semana tem de ser '*': o prazo por
 * periodo diario nao vale para agenda semanal ou mensal, e e melhor estourar do que inventar um prazo. */
function minutosDoDia(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 6 || f[0] !== '0') throw new Error('agenda: cron fora do formato do relogio "' + expr + '"');
  if (f[3] !== '*' || f[4] !== '*' || f[5] !== '*') throw new Error('agenda: cron com dia/mes/semana nao tem prazo por periodo "' + expr + '"');
  const out = [];
  for (const h of expande(f[2], 24)) for (const m of expande(f[1], 60)) out.push(h * 60 + m);
  return out;
}
function instantes(crons) {
  const T = [...new Set(crons.flatMap(minutosDoDia))].sort((a, b) => a - b);
  if (!T.length) throw new Error('agenda: nenhum disparo');
  return T;
}
/* 2 periodos: o maior intervalo entre um disparo e o SEGUNDO seguinte (agenda irregular, ex.: de hora em hora so de dia);
 * uma vez por dia = 26 h (contrato). */
function prazoMin(crons) {
  const T = instantes(crons);
  if (T.length === 1) return DIARIO_MIN;
  const g = T.map((t, i) => (i + 1 < T.length ? T[i + 1] : T[0] + 1440) - t);
  let mx = 0;
  for (let i = 0; i < g.length; i++) mx = Math.max(mx, g[i] + g[(i + 1) % g.length]);
  return mx;
}
function cronsDe(agenda, wfs) {
  const out = [];
  for (const w of wfs) {
    const c = agenda[w];
    if (!Array.isArray(c) || !c.length) throw new Error('sem prazo: ' + w + ' nao esta na agenda do relogio');
    out.push(...c);
  }
  return out;
}
function prazoDe(agenda, wfs) { return prazoMin(cronsDe(agenda, wfs)); }
/* 🔴 O PROXIMO DISPARO aceita dia, mes e semana (lote malha-cron-semanal, 02/12/2026). Em 29/11 01:11 a agenda ganhou o
 * `manutencao.yml` de sexta (`0 3,18,33,48 19 * * 5`): o `proximo` passava pelo `minutosDoDia`, que recusa dia/mes/semana, e a
 * malha inteira parou de gravar (o "fontes x de 10" do portal congelou). O PRAZO segue recusando agenda semanal ou mensal
 * (`minutosDoDia`, so para quem tem frescor); o proximo disparo e so uma data, e essa se calcula sem inventar nada.
 * Cron do relogio (NCRONTAB, UTC): dia 1-31, mes 1-12, semana 0-6 (0 = domingo); dia E semana restritos = um OU outro. */
function casaDia(f, diaMs) {
  const d = new Date(diaMs), tem = (campo, v, max) => campo === '*' || expande(campo, max).includes(v);
  if (!tem(f[4], d.getUTCMonth() + 1, 13)) return false;
  if (f[3] !== '*' && f[5] !== '*') return tem(f[3], d.getUTCDate(), 32) || tem(f[5], d.getUTCDay(), 7);
  return tem(f[3], d.getUTCDate(), 32) && tem(f[5], d.getUTCDay(), 7);
}
function proximo(crons, agoraMs) {
  const d0 = Date.parse(new Date(agoraMs).toISOString().slice(0, 10) + 'T00:00:00Z');
  let melhor = null;
  for (const expr of crons) {
    const f = String(expr).trim().split(/\s+/);
    if (f.length !== 6 || f[0] !== '0') throw new Error('agenda: cron fora do formato do relogio "' + expr + '"');
    const T = [];
    for (const h of expande(f[2], 24)) for (const m of expande(f[1], 60)) T.push(h * 60 + m);
    T.sort((a, b) => a - b);
    for (let k = 0; k <= 366; k++) {
      const dia = d0 + k * 86400000;
      if (!casaDia(f, dia)) continue;
      const t = T.find((x) => dia + x * 60000 > agoraMs);
      if (t != null) { const ms = dia + t * 60000; if (melhor == null || ms < melhor) melhor = ms; break; }
    }
  }
  if (melhor == null) throw new Error('agenda: sem proximo disparo');
  return melhor;
}
function proximaPonte(agoraMs) {
  const d = diaBRT(agoraMs);
  let ms = Date.parse(d + 'T00:00:00Z') + (PONTE_LIGA_BRT.h * 60 + PONTE_LIGA_BRT.m) * 60000 + BRT_MS;
  if (ms <= agoraMs) ms += 86400000;
  return ms;
}

/* ───────────── frescor ───────────── */
function estadoFrescor(idadeMin, prazo) {
  if (idadeMin == null) return 'sem';
  return idadeMin <= prazo ? 'ok' : idadeMin <= 2 * prazo ? 'at' : 'fa';
}
/* O prazo do CONTEUDO: o dado termina em E; o periodo seguinte termina em E + passo e fica disponivel depois da regra de chegada
 * (latencia, ponte, outro workflow da agenda); a execucao R1 do proprio workflow e a primeira a partir dai. Prazo = (R1 - E)
 * mais a folga de uma execucao (R2 - R1), limitada a 2 h. Prazo fixo (registro revisto todo mes) passa por cima. */
function prazoConteudo(C, wfs, agenda, E) {
  if (C.prazo_fixo_min) return C.prazo_fixo_min;
  const meus = cronsDe(agenda, wfs);
  let t = E + C.passo * MIN;
  for (const p of C.chegada) t = p.min != null ? t + p.min * MIN : proximo(cronsDe(agenda, p.wf), t - 1);   // a partir de t, inclusive
  const R1 = proximo(meus, t - 1), R2 = proximo(meus, R1);
  return Math.round((R1 - E) / MIN + Math.min((R2 - R1) / MIN, FOLGA_MAX_MIN));
}
function fimDoConteudo(C, buf) {
  if (!buf || !buf.length) return null;
  let j;
  try {
    const b = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
    j = JSON.parse(b.toString('utf8').replace(/^﻿/, ''));
  } catch (e) { return null; }
  if (!j || typeof j !== 'object') return null;
  let t = null;
  try { t = C.ler(j); } catch (e) { t = null; }
  return typeof t === 'number' && isFinite(t) ? t : null;
}
/* A saida anterior, para nao baixar de novo o que nao foi regravado (trafego de saida). So vale a do MESMO dia de Brasilia: a
 * primeira execucao do dia le tudo (assim uma regra de conteudo nova vale em ate um dia). So o 404 do proprio arquivo e ausencia. */
async function leAnterior(agoraMs) {
  if (!LC.credencial()) return null;
  let buf;
  try {
    const r = await LC.conteiner(DESTINO).getBlobClient(OUT_BLOB).download();
    const p = [];
    for await (const c of r.readableStreamBody) p.push(c);
    buf = Buffer.concat(p);
  } catch (e) {
    const cod = (e && (e.code || (e.details && e.details.errorCode))) || '';
    if (e && e.statusCode === 404 && cod === 'BlobNotFound') return null;
    throw e;
  }
  let j;
  try { j = parseEstado(buf, 'saida anterior'); } catch (e) { console.log('::warning::gen-malha-estado: a saida anterior nao se le; o conteudo sera lido inteiro'); return null; }
  if (!j || j.versao !== 1 || !RE_ISO.test(String(j.gerado)) || diaBRT(Date.parse(j.gerado)) !== diaBRT(agoraMs) || !Array.isArray(j.frescor)) return null;
  const M = new Map();
  for (const x of j.frescor) if (x && typeof x.id === 'string' && RE_ISO.test(String(x.gravado)) && RE_ISO.test(String(x.ate))) M.set(x.id, { gravado: x.gravado, ate: x.ate });
  return M;
}
async function leFrescor(agenda, agoraMs, anterior) {
  const prazos = FONTES.map((f) => prazoDe(agenda, f.wf));           // estoura antes de ler: fonte sem prazo nao e publicada
  for (const f of FONTES) if (f.conteudo) prazoConteudo(f.conteudo, f.wf, agenda, agoraMs);   // regra de chegada sem agenda estoura
  const cab = await Promise.all(FONTES.map((f) => LD.cabecalho(LD.BASE + f.blob)));
  const conta = { lidos: 0, anteriores: 0, ilegiveis: [] };
  const R = await Promise.all(FONTES.map(async (f, i) => {
    const sem = { id: f.id, etapa: f.etapa, idade_min: null, prazo_min: prazos[i], st: 'sem', medida: f.conteudo ? 'conteudo' : 'gravacao', ate: null, gravado: null, _t: null };
    let h = cab[i];
    if (h.status === 404) return sem;
    if (h.status !== 200) throw new Error('frescor ' + f.id + ': resposta ' + h.status);
    let tG = Date.parse(h.ultimaMod);
    if (!isFinite(tG)) throw new Error('frescor ' + f.id + ': sem data de gravacao');
    let E = null;
    if (f.conteudo) {
      const a = anterior && anterior.get(f.id);
      if (a && a.gravado === isoZ(tG)) { E = Date.parse(a.ate); conta.anteriores++; }
      else {
        const x = await LD.pede(LD.BASE + f.blob);
        if (x.status === 404) return sem;                              // sumiu entre o cabecalho e a leitura
        const t2 = Date.parse(x.ultimaMod);
        if (isFinite(t2)) tG = t2;                                     // a gravacao do que foi LIDO
        E = fimDoConteudo(f.conteudo, x.buf);
        conta.lidos++;
      }
    }
    const gIdade = Math.max(0, (agoraMs - tG) / MIN);
    const base = { id: f.id, etapa: f.etapa, gravado: isoZ(tG), _t: tG };
    if (!f.conteudo) return Object.assign(base, { idade_min: Math.round(gIdade), prazo_min: prazos[i], st: estadoFrescor(gIdade, prazos[i]), medida: 'gravacao', ate: null });
    /* conteudo que nao se le: sem registro, NUNCA a gravacao no lugar */
    if (E == null) { conta.ilegiveis.push(f.id); return Object.assign(base, { idade_min: null, prazo_min: prazos[i], st: 'sem', medida: 'conteudo', ate: null }); }
    const cIdade = Math.max(0, (agoraMs - E) / MIN), cPrazo = prazoConteudo(f.conteudo, f.wf, agenda, E);
    const peloConteudo = cIdade / cPrazo >= gIdade / prazos[i];        // vale a medida que usou mais do proprio prazo
    const idade = peloConteudo ? cIdade : gIdade, prazo = peloConteudo ? cPrazo : prazos[i];
    return Object.assign(base, { idade_min: Math.round(idade), prazo_min: prazo, st: estadoFrescor(idade, prazo), medida: peloConteudo ? 'conteudo' : 'gravacao', ate: isoZ(E) });
  }));
  if (conta.ilegiveis.length) console.log('::warning::gen-malha-estado: conteudo sem data legivel (sai sem registro): ' + conta.ilegiveis.join(', '));
  R.conta = conta;
  return R;
}

/* ───────────── estado da ponte ───────────── */
function fonteCofre() {
  const cont = LC.conteiner(COFRE);
  return {
    async lista(dia) {
      const out = [];
      for await (const b of cont.listBlobsFlat({ prefix: PREFIXO_ESTADO + dia })) {
        out.push({ nome: b.name, mod: b.properties && b.properties.lastModified ? +new Date(b.properties.lastModified) : null });
      }
      return out;
    },
    async le(nome) {
      try {
        const r = await cont.getBlobClient(nome).download();
        const p = [];
        for await (const c of r.readableStreamBody) p.push(c);
        return Buffer.concat(p);
      } catch (e) {
        const cod = (e && (e.code || (e.details && e.details.errorCode))) || '';
        if (e && e.statusCode === 404 && cod === 'BlobNotFound') return null;     // listado e sumiu: ausencia; o resto estoura
        throw e;
      }
    },
  };
}
function fontePasta(dir) {
  const nomes = fs.readdirSync(dir);                                   // pasta que nao existe estoura (configuracao errada)
  return {
    async lista(dia) {
      return nomes.filter((n) => n.startsWith(dia)).map((n) => ({ nome: PREFIXO_ESTADO + n, mod: +fs.statSync(path.join(dir, n)).mtime }));
    },
    async le(nome) { return fs.readFileSync(path.join(dir, nome.slice(PREFIXO_ESTADO.length))); },
  };
}
function parseEstado(buf, onde) {
  const b = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  try { return JSON.parse(b.toString('utf8').replace(/^﻿/, '')); } catch (e) { throw new Error('estado da ponte ilegivel: ' + onde); }
}
function normaliza(j, versao, mod, onde) {
  if (j.resultado !== 'ok' && j.resultado !== 'falhou') throw new Error('estado da ponte com resultado desconhecido em ' + onde);
  const S = {
    versao,
    resultado: j.resultado,
    tentativas: num(j.tentativas),
    inicio: paraIso(j.ciclo && j.ciclo.inicio, onde),
    fim: paraIso(j.ciclo && j.ciclo.fim, onde) || (mod ? isoZ(mod) : null),
    fontes: null,
  };
  if (versao === 1 && j.fontes) {
    if (j.fontes.versao !== 1) throw new Error('bloco fontes com versao desconhecida em ' + onde);
    S.fontes = {};
    for (const k of FONTES_PONTE) {
      const f = j.fontes[k];
      if (!f || typeof f !== 'object') throw new Error('bloco fontes sem ' + k + ' em ' + onde);
      if (!RES_FONTE.includes(f.resultado)) throw new Error('fonte ' + k + ' com resultado desconhecido em ' + onde);
      /* so os campos do contrato; `obs` NUNCA */
      S.fontes[k] = { resultado: f.resultado, fim: paraIso(f.fim, onde) || S.fim, arquivos_vm: num(f.arquivos_vm),
        azure_novos: num(f.azure_novos), azure_mb: num(f.azure_mb), onedrive: num(f.onedrive) };
    }
  }
  return S;
}
async function escolheDiario(itens, dia, le) {
  const cand = itens.map((it) => {
    const m = RE_NOME.exec(it.nome);
    if (!m || m[1] !== dia) throw new Error('estado da ponte com nome fora do formato: ' + String(it.nome).slice(PREFIXO_ESTADO.length));
    return { nome: it.nome, mod: it.mod, hora: m[2] || '' };
  }).sort((a, b) => b.hora.localeCompare(a.hora) || ((b.mod || 0) - (a.mod || 0)));
  /* malha-ciclo-vazio (23/10/2026): um ciclo SEM NADA NOVO (as tres fontes da usina com 0 arquivos, nenhuma em falha, ponte ok) nao
     cobre um ciclo mais cedo do mesmo dia que trouxe arquivo. Em 23/10 os pedidos de relatorio das 08:33 ligaram a ponte, ela rodou de
     novo o ciclo da usina, nao achou nada e marcou as fontes como ressalva: o lado da usina inteiro ficou laranja com o dado em dia.
     Ciclo que falhou nao e vazio e continua valendo. Dia so com ciclos vazios fica com o mais novo. */
  let vazio = null;
  for (const c of cand) {
    const buf = await le(c.nome);
    if (!buf) continue;
    const onde = c.nome.slice(PREFIXO_ESTADO.length);
    const j = parseEstado(buf, onde);
    if (j.dia != null && j.dia !== dia) throw new Error('estado da ponte de outro dia no nome ' + onde);   // o dia sai do conteudo
    const modo = j.modo;
    if (modo === 'teste') continue;
    if (modo !== undefined && modo !== 'diario') throw new Error('estado da ponte com modo desconhecido em ' + onde);
    const S = normaliza(j, modo === undefined ? 0 : 1, c.mod, onde);
    if (!cicloVazio(S)) { if (vazio) console.log('estado da ponte ' + dia + ': ' + onde + ' (pulado o ciclo sem nada novo ' + vazio.onde + ')'); return S; }
    if (!vazio) vazio = Object.assign(S, { onde });
  }
  if (vazio) { console.log('estado da ponte ' + dia + ': so ciclo(s) sem nada novo, vale ' + vazio.onde); delete vazio.onde; }
  return vazio;
}
function cicloVazio(S) {
  if (!S || S.versao !== 1 || !S.fontes || S.resultado !== 'ok') return false;
  const us = ['inversores', 'estacoes', 'scada_db'].map((k) => S.fontes[k]);
  return us.every((f) => f.arquivos_vm === 0 && f.resultado !== 'falha');
}
async function estadosPorDia(fonte, hoje) {
  const por = {};
  for (let k = DIAS_LISTA - 1; k >= 0; k--) {
    const dia = somaDias(hoje, -k);
    if (!fonte) { por[dia] = null; continue; }
    const itens = await fonte.lista(dia);
    por[dia] = await escolheDiario(itens, dia, fonte.le);
  }
  return por;
}
const stFonte = (r) => (r === 'ok' ? ['ok', null] : r === 'ressalva' ? ['at', 'fonte_ressalva'] : ['fa', 'fonte_falha']);
function semTodas(motivo) {
  const R = {};
  for (const id of PONTE_ETAPAS) R[id] = { st: 'sem', motivo, ultima: null, ref_dia: null, n: {} };
  return R;
}
/* As etapas da ponte num dia. `ref_dia`: as fontes da usina trazem o que a VM exportou de madrugada, que cobre o dia
 * anterior ao do ciclo; a ponte, o cofre e o OneDrive sao o proprio ciclo. */
function etapasPonte(S, dia, ehHoje) {
  if (!S) return semTodas(ehHoje ? 'sem_estado_hoje' : null);
  const R = semTodas('sem_fontes_v0');
  const ontem = somaDias(dia, -1);
  const F = S.fontes;
  const nPonte = {};
  if (S.tentativas != null) nPonte.tentativas = S.tentativas;
  if (F) {
    const us = ['inversores', 'estacoes', 'scada_db'].map((k) => F[k]);
    const arq = us.map((f) => f.arquivos_vm).filter((x) => x != null);
    const mb = us.map((f) => f.azure_mb).filter((x) => x != null);
    if (arq.length) nPonte.arquivos = arq.reduce((a, b) => a + b, 0);
    if (mb.length) nPonte.mb = r1(mb.reduce((a, b) => a + b, 0));
    const usina = (id, f) => {
      const [st, motivo] = stFonte(f.resultado);
      const n = {};
      if (f.arquivos_vm != null) n.arquivos = f.arquivos_vm;
      if (f.azure_mb != null) n.mb = r1(f.azure_mb);
      R[id] = { st, motivo, ultima: f.fim, ref_dia: ontem, n };
    };
    usina('inv', F.inversores); usina('est', F.estacoes); usina('scada', F.scada_db);
    const rs = us.map((f) => f.resultado);
    const [stVm, moVm] = rs.every((r) => r === 'falha') ? ['fa', 'fonte_falha'] : rs.includes('falha') ? ['at', 'fonte_falha']
      : rs.includes('ressalva') ? ['at', 'fonte_ressalva'] : ['ok', null];
    const fimVm = us.map((f) => f.fim).filter(Boolean).sort().pop() || S.fim;
    R.vm = { st: stVm, motivo: moVm, ultima: fimVm, ref_dia: ontem, n: nPonte.arquivos != null ? { arquivos: nPonte.arquivos } : {} };
    R.vpn = { st: stVm, motivo: moVm, ultima: fimVm, ref_dia: dia, n: {} };      // a ponte so chega a VM pela VPN
    const [stC, moC] = stFonte(F.cofre.resultado);
    const nC = {};
    if (F.cofre.azure_novos != null) nC.gravados = F.cofre.azure_novos;
    if (F.cofre.azure_mb != null) nC.mb = r1(F.cofre.azure_mb);
    R.cofre = { st: stC, motivo: moC, ultima: F.cofre.fim, ref_dia: dia, n: nC };
    const [stO, moO] = stFonte(F.onedrive.resultado);
    R.onedrive = { st: stO, motivo: moO, ultima: F.onedrive.fim, ref_dia: dia, n: F.onedrive.onedrive != null ? { gravados: F.onedrive.onedrive } : {} };
  }
  const [stP, moP] = S.resultado === 'falhou' ? ['fa', 'ponte_falhou'] : (S.tentativas != null && S.tentativas > 1) ? ['at', 'ponte_tentativas'] : ['ok', null];
  R.ponte = { st: stP, motivo: moP, ultima: S.fim, ref_dia: dia, n: nPonte };
  return R;
}

/* ───────────── GitHub Actions ───────────── */
function gh(url, tk) {
  const mod = url.startsWith('http:') ? http : https;
  return new Promise((ok, erro) => {
    const req = mod.get(url, { headers: { Authorization: 'Bearer ' + tk, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'gen-malha-estado' } }, (r) => {
      const p = [];
      r.on('data', (c) => p.push(c));
      r.on('error', erro);
      r.on('end', () => {
        if (r.statusCode !== 200) return erro(new Error('GitHub HTTP ' + r.statusCode + ' ' + url.split('?')[0].replace(/^.*\/actions\//, 'actions/')));
        try { ok(JSON.parse(Buffer.concat(p).toString('utf8'))); } catch (e) { erro(new Error('GitHub: resposta ilegivel')); }
      });
    });
    req.on('error', erro);
    req.setTimeout(30000, () => req.destroy(new Error('GitHub: timeout')));
  });
}
async function leExecucoes(agenda) {
  const tk = process.env.GITHUB_TOKEN;
  if (!tk) return null;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('GITHUB_REPOSITORY nao definido');
  const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  return Promise.all(Object.keys(agenda).sort().map(async (wf) => {
    const j = await gh(api + '/repos/' + repo + '/actions/workflows/' + encodeURIComponent(wf) + '/runs?status=completed&per_page=2&exclude_pull_requests=true', tk);
    const runs = await Promise.all((j.workflow_runs || []).slice(0, 2).map(async (r) => {
      let c = r.conclusion;
      if (![...GH_OK, ...GH_VERMELHO, ...GH_NEUTRO].includes(c)) throw new Error('GitHub: conclusao desconhecida em ' + wf);
      if (GH_VERMELHO.includes(c) && CONFERENCIAS_FORA[wf]) c = await semConferenciaFora(api, repo, tk, r.id, CONFERENCIAS_FORA[wf], c);
      return { c, t: Date.parse(r.updated_at) };
    }));
    return { wf, runs };
  }));
}
/* malha-sem-mesa (19/10/2026, decisão do humano): conferências que NÃO entram na Malha de Dados. A auditoria do registro da mesa de
 * operação contra o ONS reprova por divergência de dado real, e isso vai para um painel próprio; aqui, uma execução vermelha SÓ por
 * esses passos conta como verde. Qualquer outro passo vermelho no mesmo workflow continua vermelho. */
const CONFERENCIAS_FORA = { 'ons-consolidado.yml': ['Auditar o registro do PPC contra o ONS'] };
async function semConferenciaFora(api, repo, tk, runId, passos, c) {
  const jj = await gh(api + '/repos/' + repo + '/actions/runs/' + runId + '/jobs?per_page=50', tk);
  const falhos = [];
  for (const job of jj.jobs || []) {
    const st = (job.steps || []).filter((s) => GH_VERMELHO.includes(s.conclusion)).map((s) => s.name);
    if (GH_VERMELHO.includes(job.conclusion) && !st.length) return c;   // job vermelho sem passo vermelho (cancelado, sem runner): fica vermelho
    falhos.push(...st);
  }
  return falhos.length && falhos.every((n) => passos.includes(n)) ? 'success' : c;
}
/* proc (lote malha-v2, regra aprovada pelo humano em 19/10/2026): vermelho sozinho NAO derruba a etapa. Um passo de auditoria
 * que reprova por dado real pinta o workflow de vermelho enquanto o gerador dele gravou normalmente (no ar em 19/10: `fa` com
 * 2 vermelhos em 46). Cada workflow vermelho e cruzado com o frescor dos arquivos que ELE grava (o mapa `FONTES.wf`):
 *   · parado = vermelho em TODAS as ultimas execucoes (as 2, ou a unica que ha) E algum arquivo dele fora do prazo (at/fa)
 *     ou ausente (sem) no frescor -> `fa`: o workflow de producao parou de gravar;
 *   · qualquer outro vermelho -> `at`. Motivo `workflow_vermelho_grava` quando TODO workflow vermelho grava arquivo do frescor
 *     e todos os arquivos deles estao no prazo; senao `workflow_vermelho` (vermelho em 1 das 2 com arquivo atrasado, ou
 *     workflow que nao grava nenhum arquivo do frescor, ex.: ensaios). Com `fa`, o motivo e `workflow_vermelho`;
 *   · n: `ok` e `total` contam EXECUCOES; `vermelhos` e `parados` contam WORKFLOWS (sempre presentes quando ha execucao). */
function etapaProc(execs, frescor) {
  if (!execs) return { st: 'sem', motivo: null, ultima: null, n: {} };
  const stDe = new Map((frescor || []).map((x) => [x.id, x.st]));
  let ok = 0, total = 0, ult = null, verm = 0, parados = 0, gravam = 0;
  for (const e of execs) {
    const v = e.runs.filter((r) => GH_VERMELHO.includes(r.c)).length;
    total += e.runs.length; ok += e.runs.filter((r) => GH_OK.includes(r.c)).length;
    for (const r of e.runs) if (isFinite(r.t) && (ult == null || r.t > ult)) ult = r.t;
    if (!v) continue;
    verm++;
    const sts = FONTES.filter((f) => f.wf.includes(e.wf)).map((f) => {
      if (!stDe.has(f.id)) throw new Error('proc: frescor sem a fonte ' + f.id + ' (gravada por ' + e.wf + ')');   // nao inventa "no prazo"
      return stDe.get(f.id);
    });
    if (!sts.length) continue;                                       // nao grava nada do frescor: so ressalva
    const fora = sts.some((s) => s !== 'ok');
    if (fora && v === e.runs.length) parados++;                      // vermelho nas 2 ultimas (ou na unica) e arquivo fora do prazo
    else if (!fora) gravam++;                                        // vermelho, mas tudo o que ele grava esta no prazo
  }
  if (!total) return { st: 'sem', motivo: null, ultima: null, n: {} };
  const st = parados ? 'fa' : verm ? 'at' : 'ok';
  const motivo = st === 'ok' ? null : st === 'at' && gravam === verm ? 'workflow_vermelho_grava' : 'workflow_vermelho';
  return { st, motivo, ultima: ult == null ? null : isoZ(ult), n: { ok, total, vermelhos: verm, parados } };
}

/* ───────────── montagem ───────────── */
function historico(letraDoDia, hoje) {
  let h = '';
  for (let k = DIAS_H - 1; k >= 0; k--) h += letraDoDia(somaDias(hoje, -k));
  return h;
}
function monta({ agoraMs, agenda, por, frescor, execs }) {
  const hoje = diaBRT(agoraMs);
  const E = {};
  const todos = Object.keys(agenda);
  const proxPonte = isoZ(proximaPonte(agoraMs));

  /* ponte: hoje e o historico de 14 dias */
  const ponteHoje = etapasPonte(por[hoje], hoje, true);
  const porDia = {};
  for (let k = DIAS_H - 1; k >= 0; k--) { const d = somaDias(hoje, -k); porDia[d] = d === hoje ? ponteHoje : etapasPonte(por[d], d, false); }
  for (const id of PONTE_ETAPAS) {
    const x = ponteHoje[id];
    E[id] = { st: x.st, ultima: x.ultima, ref_dia: x.ref_dia, prox: proxPonte, n: x.n, motivo: x.motivo,
      h: historico((d) => LETRA[porDia[d][id].st], hoje) };
  }
  /* declaradas */
  for (const [id, D] of Object.entries(DECLARADAS)) {
    E[id] = { st: D.st, ultima: null, ref_dia: null, prox: null, n: id === 'pa' ? { restam: PA.fluxos.length } : {}, motivo: null,
      h: historico((d) => (D.desde && d >= D.desde ? LETRA[D.st] : 'n'), hoje) };
  }
  /* sem acumulado: o que nao vem da ponte so tem registro de hoje */
  const soHoje = (st) => historico((d) => (d === hoje ? LETRA[st] : 'n'), hoje);
  const motivoFrescor = (st) => (st === 'at' ? 'atrasado' : st === 'fa' ? 'muito_atrasado' : null);
  for (const id of ['way2', 'ons']) {
    const f = frescor.find((x) => x.etapa === id);
    const prox = isoZ(proximo(cronsDe(agenda, FONTES.find((x) => x.id === f.id).wf), agoraMs));
    E[id] = { st: f.st, ultima: f._t == null ? null : isoZ(f._t), ref_dia: null, prox, n: f.idade_min == null ? {} : { idade_min: f.idade_min },
      motivo: motivoFrescor(f.st), h: soHoje(f.st) };
  }
  /* pub: o pior frescor do que o portal le. Arquivo que o portal le e nao existe quebra a pagina: conta como `fa`. */
  const P = frescor.filter((x) => x.etapa === 'pub');
  const stP = P.some((x) => x.st === 'fa' || x.st === 'sem') ? 'fa' : P.some((x) => x.st === 'at') ? 'at' : 'ok';
  /* `ultima` = a gravacao mais antiga entre os que dao o estado (os medidos, se os piores nao existem) */
  const medidos = (L) => L.map((x) => x._t).filter((t) => t != null);
  const tP = medidos(P.filter((x) => x.st === stP)).length ? medidos(P.filter((x) => x.st === stP)) : medidos(P);
  /* (o prazo de cada fonte ja exigiu o workflow na agenda, em leFrescor) */
  const wfP = [...new Set(P.flatMap((x) => FONTES.find((f) => f.id === x.id).wf))].filter((w) => agenda[w]);
  E.pub = { st: stP, ultima: tP.length ? isoZ(Math.min(...tP)) : null,
    ref_dia: null, prox: isoZ(Math.min(...wfP.map((w) => proximo(agenda[w], agoraMs)))),
    n: { no_prazo: P.filter((x) => x.st === 'ok').length, total: P.length }, motivo: motivoFrescor(stP), h: soHoje(stP) };
  /* proc e portal */
  const pr = etapaProc(execs, frescor);
  E.proc = { st: pr.st, ultima: pr.ultima, ref_dia: null, prox: isoZ(Math.min(...todos.map((w) => proximo(agenda[w], agoraMs)))), n: pr.n,
    motivo: pr.motivo, h: soHoje(pr.st) };
  E.portal = { st: 'sem', ultima: null, ref_dia: null, prox: null, n: {}, motivo: null, h: soHoje('sem') };

  const etapas = {};
  for (const id of ETAPAS) etapas[id] = E[id];

  /* o dia de hoje */
  const S = por[hoje], So = por[somaDias(hoje, -1)];
  const ponte_hoje = { resultado: S ? S.resultado : 'sem', tentativas: S ? S.tentativas : null, inicio: S ? S.inicio : null, fim: S ? S.fim : null,
    ontem: { resultado: So ? So.resultado : 'sem', tentativas: So ? So.tentativas : null } };
  const us = S && S.fontes ? ['inversores', 'estacoes', 'scada_db'].map((k) => S.fontes[k]) : null;
  const soma = (L) => (L.length ? L.reduce((a, b) => a + b, 0) : null);
  const recebido_hoje = { arquivos: us ? soma(us.map((f) => f.arquivos_vm).filter((x) => x != null)) : null,
    mb: us ? (soma(us.map((f) => f.azure_mb).filter((x) => x != null)) == null ? null : r1(soma(us.map((f) => f.azure_mb).filter((x) => x != null)))) : null,
    dia: hoje };

  const linha = [];
  const ev = (ts, etapa, codigo) => { const st = etapas[etapa].st; if (ts && ['ok', 'at', 'fa'].includes(st)) linha.push({ ts, etapa, st, ev: codigo }); };
  if (S) {
    ev(S.inicio, 'ponte', 'ponte_inicio');
    if (S.fontes) { ev(S.fontes.inversores.fim, 'inv', 'coleta_inversores'); ev(S.fontes.cofre.fim, 'cofre', 'cofre_gravou'); ev(S.fontes.onedrive.fim, 'onedrive', 'onedrive_gravou'); }
    ev(S.fim, 'ponte', 'ponte_fim');
  }
  if (etapas.proc.ultima && diaBRT(Date.parse(etapas.proc.ultima)) === hoje) ev(etapas.proc.ultima, 'proc', 'processamento');
  const tPub = P.map((x) => x._t).filter((t) => t != null);
  if (tPub.length && diaBRT(Math.max(...tPub)) === hoje) ev(isoZ(Math.max(...tPub)), 'pub', 'publicacao');
  linha.sort((a, b) => a.ts.localeCompare(b.ts) || ETAPAS.indexOf(a.etapa) - ETAPAS.indexOf(b.etapa));

  let proxima = null;
  for (const id of ETAPAS) { const p = etapas[id].prox; if (p && (!proxima || p < proxima.quando)) proxima = { etapa: id, quando: p }; }

  return {
    versao: 1,
    gerado: isoZ(agoraMs),
    etapas,
    ponte_hoje,
    recebido_hoje,
    proxima,
    linha_dia: linha,
    frescor: frescor.map((x) => ({ id: x.id, etapa: x.etapa, idade_min: x.idade_min, prazo_min: x.prazo_min, st: x.st, medida: x.medida, ate: x.ate, gravado: x.gravado })),
    pa: { restam: PA.fluxos.length, fluxos: PA.fluxos.slice(), fim_licenca: PA.fim_licenca, atualizado: PA.atualizado },
    acesso: null,
  };
}

/* ───────────── guarda: o contrato e o texto publico ───────────── */
const RE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const RE_H = /^[oafdpn]{14}$/;
const MEDIDAS = ['conteudo', 'gravacao'];
/* o que nunca pode aparecer, para o diagnostico (a lista de valores permitidos abaixo ja barra tudo que nao e codigo) */
const PROIBIDO = [
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'endereco IP'],
  [/backup-dados-scada|portal-admin|scada-raw|sungrow-raw|inversores-raw|rbenergydata|blob\.core|\bdados\b/i, 'nome de conteiner ou conta'],
  [/\.(json|csv|zip|gz|log|xlsx?|parquet)\b/i, 'nome de arquivo'],
  [/AccountKey|SharedAccessSignature|\bsig=|Bearer|token/i, 'credencial'],
  [/[\\/]/, 'caminho'],
];
function confere(o) {
  const erros = [];
  const e = (m) => erros.push(m);
  const ids = FONTES.map((f) => f.id);
  const textos = new Set([...ST, ...CODIGOS, ...ETAPAS, ...ids, ...MEDIDAS, 'ok', 'falhou', 'sem', ...PA.fluxos]);
  const chaves = (x, lista, onde) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return e(onde + ': nao e objeto');
    for (const k of Object.keys(x)) if (!lista.includes(k)) e(onde + ': chave fora do contrato "' + k + '"');
    for (const k of lista) if (!(k in x)) e(onde + ': falta "' + k + '"');
  };
  const isoOuNulo = (v, onde) => { if (v !== null && !(typeof v === 'string' && RE_ISO.test(v))) e(onde + ': data fora do formato'); };
  chaves(o, ['versao', 'gerado', 'etapas', 'ponte_hoje', 'recebido_hoje', 'proxima', 'linha_dia', 'frescor', 'pa', 'acesso'], 'topo');
  if (o.versao !== 1) e('versao diferente de 1');
  if (!RE_ISO.test(o.gerado || '')) e('gerado fora do formato');
  if (o.acesso !== null) e('acesso deve ser null');
  chaves(o.etapas, ETAPAS, 'etapas');
  for (const id of ETAPAS) {
    const x = (o.etapas || {})[id];
    if (!x) continue;
    chaves(x, ['st', 'ultima', 'ref_dia', 'prox', 'n', 'motivo', 'h'], 'etapa ' + id);
    if (!ST.includes(x.st)) e('etapa ' + id + ': st invalido');
    isoOuNulo(x.ultima, 'etapa ' + id + '.ultima'); isoOuNulo(x.prox, 'etapa ' + id + '.prox');
    if (x.ref_dia !== null && !RE_DIA.test(String(x.ref_dia))) e('etapa ' + id + ': ref_dia fora do formato');
    if (x.motivo !== null && !CODIGOS.includes(x.motivo)) e('etapa ' + id + ': motivo fora dos codigos');
    if (!RE_H.test(String(x.h))) e('etapa ' + id + ': h fora do formato');
    else if (x.h[DIAS_H - 1] !== LETRA[x.st]) e('etapa ' + id + ': hoje no h nao e o st');
    if (['ok', 'at', 'fa'].includes(x.st) && !x.ultima) e('etapa ' + id + ': ' + x.st + ' sem registro (ultima nula)');
    if (x.n && typeof x.n === 'object') for (const [k, v] of Object.entries(x.n)) {
      if (!N_PERMITIDO[id].includes(k)) e('etapa ' + id + ': numero fora do contrato "' + k + '"');
      if (typeof v !== 'number' || !isFinite(v) || v < 0) e('etapa ' + id + '.n.' + k + ': nao e numero');
    } else e('etapa ' + id + ': n nao e objeto');
  }
  const ph = o.ponte_hoje || {};
  chaves(ph, ['resultado', 'tentativas', 'inicio', 'fim', 'ontem'], 'ponte_hoje');
  if (!['ok', 'falhou', 'sem'].includes(ph.resultado)) e('ponte_hoje.resultado invalido');
  isoOuNulo(ph.inicio, 'ponte_hoje.inicio'); isoOuNulo(ph.fim, 'ponte_hoje.fim');
  chaves(ph.ontem, ['resultado', 'tentativas'], 'ponte_hoje.ontem');
  if (ph.ontem && !['ok', 'falhou', 'sem'].includes(ph.ontem.resultado)) e('ponte_hoje.ontem.resultado invalido');
  chaves(o.recebido_hoje, ['arquivos', 'mb', 'dia'], 'recebido_hoje');
  if (o.proxima !== null) { chaves(o.proxima, ['etapa', 'quando'], 'proxima'); if (o.proxima && !ETAPAS.includes(o.proxima.etapa)) e('proxima.etapa invalida'); }
  if (!Array.isArray(o.linha_dia)) e('linha_dia nao e lista');
  else o.linha_dia.forEach((x, i) => {
    chaves(x, ['ts', 'etapa', 'st', 'ev'], 'linha_dia[' + i + ']');
    if (!RE_ISO.test(String(x.ts))) e('linha_dia[' + i + ']: ts fora do formato');
    if (!ETAPAS.includes(x.etapa) || !['ok', 'at', 'fa'].includes(x.st) || !CODIGOS.includes(x.ev)) e('linha_dia[' + i + ']: valor fora dos codigos');
  });
  if (!Array.isArray(o.frescor)) e('frescor nao e lista');
  else o.frescor.forEach((x, i) => {
    chaves(x, ['id', 'etapa', 'idade_min', 'prazo_min', 'st', 'medida', 'ate', 'gravado'], 'frescor[' + i + ']');
    if (!ids.includes(x.id)) e('frescor[' + i + ']: id fora da lista');
    if (!['way2', 'ons', 'pub'].includes(x.etapa)) e('frescor[' + i + ']: etapa invalida');
    if (typeof x.prazo_min !== 'number' || !isFinite(x.prazo_min) || x.prazo_min <= 0) e('frescor[' + i + ']: sem prazo_min');
    if (!['ok', 'at', 'fa', 'sem'].includes(x.st)) e('frescor[' + i + ']: st invalido');
    if ((x.st === 'sem') !== (x.idade_min === null)) e('frescor[' + i + ']: idade e st nao concordam');
    /* malha-frescor-conteudo: a medida e declarada; medido pelo conteudo exige o fim do dado; medido exige a gravacao */
    if (!MEDIDAS.includes(x.medida)) e('frescor[' + i + ']: medida fora da lista');
    isoOuNulo(x.ate, 'frescor[' + i + '].ate'); isoOuNulo(x.gravado, 'frescor[' + i + '].gravado');
    if (x.st !== 'sem' && x.medida === 'conteudo' && !x.ate) e('frescor[' + i + ']: medido pelo conteudo sem o fim do dado');
    if (x.st !== 'sem' && !x.gravado) e('frescor[' + i + ']: medido sem a gravacao');
    const F = FONTES.find((f) => f.id === x.id);
    if (F && !F.conteudo && x.ate !== null) e('frescor[' + i + ']: fonte sem conteudo declarado com fim do dado');
  });
  chaves(o.pa, ['restam', 'fluxos', 'fim_licenca', 'atualizado'], 'pa');
  /* todo texto da saida e um codigo, um id, uma data ou um nome de fluxo declarado; e nada da lista proibida */
  const anda = (v, onde) => {
    if (typeof v === 'string') {
      if (!(textos.has(v) || RE_ISO.test(v) || RE_DIA.test(v) || RE_H.test(v))) e(onde + ': texto fora da lista do contrato');
      for (const [re, oque] of PROIBIDO) if (!PA.fluxos.includes(v) && re.test(v)) e(onde + ': ' + oque);
    } else if (Array.isArray(v)) v.forEach((x, i) => anda(x, onde + '[' + i + ']'));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
      for (const [re, oque] of PROIBIDO) if (re.test(k)) e(onde + '.' + k + ': ' + oque + ' na chave');
      if (k === 'log' || k === 'obs') e(onde + '.' + k + ': log/obs da ponte na saida');
      anda(x, onde + '.' + k);
    }
  };
  anda(o, 'saida');
  return erros;
}

/* ───────────── principal ───────────── */
async function main() {
  const agoraMs = process.env.MALHA_AGORA ? Date.parse(process.env.MALHA_AGORA) : Date.now();
  if (!isFinite(agoraMs)) throw new Error('MALHA_AGORA ilegivel');
  if (DESTINO === COFRE) throw new Error('destino igual ao cofre');
  const agenda = JSON.parse(fs.readFileSync(process.env.AGENDA_JSON || path.join(__dirname, '..', 'relogio', 'agenda.json'), 'utf8'));

  let fonte = null, modoPonte = 'nenhuma';
  if (process.env.LOCAL_PONTE_DIR) { fonte = fontePasta(process.env.LOCAL_PONTE_DIR); modoPonte = 'pasta local'; }
  else if (LC.credencial()) { fonte = fonteCofre(); modoPonte = 'cofre'; }
  else console.log('::warning::gen-malha-estado: sem credencial do storage e sem LOCAL_PONTE_DIR — as etapas da ponte saem "sem"');

  const anterior = await leAnterior(agoraMs);
  const [por, frescor, execs] = await Promise.all([estadosPorDia(fonte, diaBRT(agoraMs)), leFrescor(agenda, agoraMs, anterior), leExecucoes(agenda)]);
  if (!execs) console.log('::warning::gen-malha-estado: sem GITHUB_TOKEN — proc e portal saem "sem"');
  const out = monta({ agoraMs, agenda, por, frescor, execs });

  const erros = confere(out);
  if (erros.length) {
    console.error('malha_estado: NAO gravado — ' + erros.length + ' achado(s) da guarda:\n  ' + erros.slice(0, 20).join('\n  '));
    process.exit(1);
  }
  console.log('ponte: ' + modoPonte + ' · frescor: ' + LD.modo() + ' · conteudo: ' + frescor.conta.lidos + ' lidos, ' + frescor.conta.anteriores
    + ' da saida anterior · execucoes: ' + (execs ? execs.length + ' workflows' : 'sem token'));
  for (const id of ETAPAS) { const x = out.etapas[id]; console.log('  ' + id.padEnd(9) + x.st.padEnd(5) + x.h + (x.motivo ? '  ' + x.motivo : '')); }
  const ruins = out.frescor.filter((x) => x.st !== 'ok');
  console.log('frescor: ' + (out.frescor.length - ruins.length) + '/' + out.frescor.length + ' no prazo' + (ruins.length ? ' · ' + ruins.map((x) => x.id + ' ' + x.st + (x.idade_min != null ? ' ' + x.idade_min + '/' + x.prazo_min + ' min' : '') + ' (' + x.medida + (x.ate ? ' ate ' + x.ate : '') + ')').join(', ') : ''));

  const json = JSON.stringify(out);
  if (process.env.LOCAL_OUT) {
    fs.writeFileSync(process.env.LOCAL_OUT, JSON.stringify(out, null, 1));
    console.log('local: ' + process.env.LOCAL_OUT + ' · ' + json.length + ' bytes');
    return;
  }
  const gz = zlib.gzipSync(Buffer.from(json, 'utf8'));
  await LC.conteiner(DESTINO).getBlockBlobClient(OUT_BLOB)   // so este arquivo: o papel no conteiner do portal e condicionado ao nome
    .upload(gz, gz.length, { blobHTTPHeaders: { blobContentType: 'application/json', blobContentEncoding: 'gzip', blobCacheControl: 'no-store' } });
  console.log('malha_estado OK · ' + json.length + ' bytes · ' + gz.length + ' gzip');
}

if (require.main === module) main().catch((e) => { console.error('ERRO: ' + (e && e.message ? e.message : e)); process.exit(1); });
else module.exports = { FONTES, ETAPAS, PONTE_ETAPAS, CODIGOS, PA, prazoMin, prazoDe, proximo, proximaPonte, estadoFrescor, escolheDiario, cicloVazio,
  etapasPonte, etapaProc, monta, confere, normaliza, diaBRT, prazoConteudo, fimDoConteudo, instante, fimDoDia, WAY2_LAT_MIN, PONTE_MIN, FOLGA_MAX_MIN };
