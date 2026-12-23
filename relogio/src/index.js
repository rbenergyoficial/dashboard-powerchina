// O RELOGIO — dispara os workflows do repo na cadencia que eles proprios declaram.
//
// 🔴 POR QUE ELE EXISTE
// O agendador do GitHub entrega uma fracao do que o cron pede. Medido em 01/09/2026, 40 execucoes
// de cada workflow:
//
//     way2-recent   39 de 40 por dispatch externo   mediana   5 min   pior caso     5 min
//     executivo     24 de 40 pelo agendador         mediana 159 min   pior caso   970 min
//
// Os dois declaram cron. A diferenca e so QUEM aperta o botao. Quem apertava era um fluxo do Power
// Automate, por HTTP — conector premium, licenca com prazo. Este relogio ocupa esse lugar sem
// depender de licenca nenhuma.
//
// ⚠️ Ele NAO coleta e NAO gera nada. So dispara. Toda a logica continua nos geradores do repo, com
// as guardas e o gauntlet que eles ja tem — mover isso para ca seria risco real para resolver um
// problema de relogio.

'use strict';
const { app } = require('@azure/functions');
const AGENDA = require('../agenda.json');
// Workflows de OUTRO repositorio (lote relogio-externo, 23/12/2026). Escrita a mao: o gerador da agenda so le os workflows
// deste repo. Mudou o cron la, mude aqui; o ensaio-externo.js confere os horarios contra uma tabela.
const EXTERNA = require('../agenda-externa.json');
const { regras, plano } = require('./cron');

const REPO = process.env.GH_REPO || 'rbenergyoficial/dashboard-powerchina';
const REF = process.env.GH_REF || 'main';
// Cada workflow vai ao SEU repositorio. Nome repetido nas duas agendas derruba a carga: o disparo iria ao repositorio errado.
for (const wf of Object.keys(EXTERNA)) if (AGENDA[wf]) throw new Error('workflow nas duas agendas: ' + wf);
const externo = (wf) => (Object.prototype.hasOwnProperty.call(EXTERNA, wf) ? EXTERNA[wf] : null);
const api = (caminho) => {
  const x = externo(caminho.split('/')[2]);
  return 'https://api.github.com/repos/' + (x ? x.repo : REPO) + '/actions' + caminho;
};

function cabecalho() {
  const t = process.env.GH_TOKEN;
  if (!t) throw new Error('GH_TOKEN nao definido nas configuracoes do aplicativo');
  return {
    Authorization: 'Bearer ' + t,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'relogio-mauriti'
  };
}

async function gh(caminho, init = {}) {
  const r = await fetch(api(caminho), { ...init, headers: { ...cabecalho(), ...(init.headers || {}) } });
  if (r.status === 204) return null;
  const corpo = await r.text();
  if (!r.ok) throw Object.assign(new Error('GitHub HTTP ' + r.status + ': ' + corpo.slice(0, 200)), { status: r.status });
  return corpo ? JSON.parse(corpo) : null;
}

// 🔴 A GUARDA CONTRA EMPILHAR. O `way2-recent` roda a cada 5 min e leva 1 a 2; se um dia levar
// mais, disparar em cima gera fila. Foi assim que o fluxo do Power Automate foi throttled em
// 09/07/2026 — com runs zumbis marcadas como canceladas segurando o slot por 10h+. Os workflows
// tem `concurrency` propria; isto e o cinto por cima do suspensorio, do lado de quem chama.
//
// 🔴 E FOI ELA QUE DESLIGOU UM WORKFLOW POR 26 DIAS (medido em 02/09/2026).
// O `way2-agg.yml` tinha uma run criada em 07/08 presa em `queued`: zero jobs, `updated_at`
// igual ao `created_at`, e o GitHub recusando cancelar (HTTP 409). Um registro morto — que
// nunca ia executar. A guarda lia `total_count > 0`, concluia "ja esta rodando" e PULAVA o
// disparo. Toda hora. Por 26 dias.
//
// O efeito e o modo de falhar mais caro desta casa: nada quebra, nada fica vermelho, o
// workflow simplesmente cai do relogio para o agendador do GitHub — que entrega mediana de
// 146 min contra os 60 declarados, p90 de 451 e maximo de 796. Ninguem ve.
//
// ⚠️ O TETO NAO E ESCOLHIDO, sai da plataforma: um JOB do GitHub morre em 6 h. Uma run mais
// velha que isso nao pode estar viva, entao ignora-la nunca descarta uma execucao de verdade.
// Nos workflows deste repo o maior `timeout-minutes` declarado e 120 — o teto tem 3x de folga
// para cima e pega o zumbi de 26 dias por fator 100.
const TETO_VIVO_MS = 6 * 60 * 60 * 1000;

// 🔴 E O TETO SOZINHO NAO BASTA — medido em 13/09/2026, com o ao-vivo cego por SEIS HORAS.
// Uma run do `way2-recent` prendeu em `queued` as 09:20 UTC. Dentro das 6 h ela conta como viva,
// entao o relogio pulou o disparo a cada 5 min — e o Monitor ficou mostrando o dado de duas horas
// antes. O teto resolve o zumbi ANTIGO e deixa o FRESCO cegar a suite por um turno inteiro.
//
// 🔴 O SINAL QUE SERVE NAO E "ZERO JOBS", e isso foi MEDIDO antes de virar codigo. Dos quatro
// registros presos no repo, tres tinham zero jobs e UM (19/08) tinha um job — parado em `queued`,
// `runner: null`, "iniciado" ha 25 dias. Uma guarda por contagem de jobs teria deixado esse
// passar, e ainda custaria uma chamada de API por run.
//
// O que os QUATRO tem em comum e `updated_at` IGUAL a `created_at`: o registro nasceu e nunca se
// mexeu. Numa execucao de verdade o `updated_at` avanca em **4 segundos** (medido no ato, com um
// disparo real: created 14:02:49, updated 14:02:53). Nao ha chamada extra: os dois campos ja vem
// na mesma listagem.
//
// ⚠️ A MARGEM E DE 5 MINUTOS, e ela nao e gosto: e a menor cadencia da agenda. Assim um registro
// parado custa no maximo UM ciclo do workflow mais rapido, contra os 72 ciclos que custou hoje —
// e ainda e 75x o tempo que uma execucao viva leva para se mexer.
//
// ⚠️ E o custo de errar e pequeno POR CONSTRUCAO: se uma run legitimamente esperando runner for
// lida como parada, o relogio dispara outra, e a `concurrency` do proprio workflow resolve. Esta
// guarda e o cinto por cima do suspensorio — ela pode se dar ao luxo de ser menos conservadora
// justamente porque o suspensorio existe.
const PARADA_MS = 5 * 60 * 1000;

const registroParado = (x) => {
  const c = Date.parse(x.created_at), u = Date.parse(x.updated_at);
  return isFinite(c) && isFinite(u) && u <= c && (Date.now() - c) > PARADA_MS;
};

async function jaRodando(wf, log) {
  const busca = (st) => gh('/workflows/' + wf + '/runs?per_page=20&status=' + st).catch(() => null);
  const [r, q] = await Promise.all([busca('in_progress'), busca('queued')]);
  const corte = Date.now() - TETO_VIVO_MS;
  const todas = [...((r && r.workflow_runs) || []), ...((q && q.workflow_runs) || [])];
  const velhas = todas.filter((x) => Date.parse(x.created_at) < corte);
  const paradas = todas.filter((x) => Date.parse(x.created_at) >= corte && registroParado(x));
  const vivas = todas.filter((x) => Date.parse(x.created_at) >= corte && !registroParado(x));
  // 🔴 O registro morto passa a ser DITO, e com o MOTIVO: sao duas coisas diferentes, e quem le o
  // log precisa saber qual delas aconteceu. Um registro que desabilita um workflow tem de
  // aparecer no log de quem o pula — antes ele agia em silencio.
  if (velhas.length && log) {
    log.warn(`${wf}: ${velhas.length} run(s) presa(s) ha mais de 6 h — ignorada(s). `
      + `Registro morto no GitHub; se persistir, apague-a nas Actions.`);
  }
  if (paradas.length && log) {
    log.warn(`${wf}: ${paradas.length} run(s) criada(s) e nunca iniciada(s) (updated_at = created_at `
      + `ha mais de 5 min) — ignorada(s). Registro morto no GitHub; se persistir, apague-a nas Actions.`);
  }
  return vivas.length > 0;
}

async function dispara(wf, log) {
  if (await jaRodando(wf, log)) { log.warn(`${wf}: ja ha execucao em andamento — pulando`); return 'pulado'; }
  const x = externo(wf);
  await gh('/workflows/' + wf + '/dispatches', {
    method: 'POST',
    body: JSON.stringify(x ? { ref: x.ref, inputs: x.inputs } : { ref: REF }),
    headers: { 'Content-Type': 'application/json' }
  });
  log.info(`${wf}: disparado`);
  return 'disparado';
}

// UM temporizador de minuto le a agenda e dispara o que toca naquele minuto (lote relogio-um-temporizador,
// 09/11/2026; o porque e o custo estao em src/cron.js). A agenda continua GERADA dos proprios workflows (ver
// gerar-agenda.js) e conferida no CI: se alguem mudar um cron no workflow e nao aqui, fica vermelho — em vez de o
// relogio continuar tocando no horario antigo, calado. Uma linha que este relogio nao sabe tocar derruba a CARGA
// (compila recusa), e o deploy fica vermelho na conferencia das funcoes.
const REGRAS = regras({ ...AGENDA, ...Object.fromEntries(Object.entries(EXTERNA).map(([wf, x]) => [wf, x.horarios])) });

app.timer('relogio', {
  schedule: '0 * * * * *',       // todo minuto, segundo 0, UTC
  runOnStartup: false,           // subir o app nao e motivo para disparar tudo de uma vez
  handler: async (t, ctx) => {
    const ultimo = Date.parse(t && t.scheduleStatus && t.scheduleStatus.last);
    const p = plano(REGRAS, ultimo, Date.now());
    if (p.de !== p.ate) ctx.warn(`relogio: varrendo ${p.de} a ${p.ate} (volta de parada ou atraso)`);
    const falhas = [];
    for (const wf of p.workflows) {
      try { await dispara(wf, ctx); }
      catch (e) { ctx.error(`${wf}: FALHOU — ${e.message}`); falhas.push(wf); }
    }
    // Estourar de proposito, DEPOIS de tentar todos: no Azure isso vira execucao falha e fica visivel. Engolir aqui
    // deixaria o relogio parado sem ninguem saber; parar no primeiro erro tiraria os outros workflows do minuto.
    if (falhas.length) throw new Error('falharam: ' + falhas.join(', '));
  }
});

// Sonda manual: abre /api/saude e diz o que o relogio acha que tem de fazer. Serve para conferir
// que a agenda subiu inteira, sem esperar o proximo horario.
app.http('saude', {
  methods: ['GET'],
  authLevel: 'function',
  handler: async () => {
    const linhas = Object.entries(AGENDA).map(([wf, c]) => ({ workflow: wf, horarios: c }));
    return {
      jsonBody: {
        repo: REPO, ref: REF,
        temTokenn: Boolean(process.env.GH_TOKEN),
        workflows: linhas.length,
        temporizadores: 1,
        linhas_da_agenda: linhas.reduce((s, x) => s + x.horarios.length, 0),
        agenda: linhas,
        externos: Object.entries(EXTERNA).map(([wf, x]) => ({ workflow: wf, horarios: x.horarios }))
      }
    };
  }
});
