// Histórico Way2 Elétrico — arquiva o dia completo (todas as grandezas) e mantém o rollup diário.
//
// Escreve dois tipos de blob no container `dados`:
//   1) hist/way2_AAAA-MM-DD.json  → snapshot 5-min do dia (mesmo formato do way2_eletrico.json ao vivo,
//                                    25 pontos × 8 grandezas). Fidelidade total p/ auditoria e visão de 2 dias.
//   2) way2_daily.json            → rollup diário rolante (1 linha/dia): energia, pico, média, FC, por trafo.
//                                    Alimenta as visões de meses e anos (leve).
//
// Modos:
//   - Cron diário (00:30 BRT): DIAS=1 → arquiva ONTEM (dia completo) e atualiza o rollup.
//   - Backfill manual (workflow_dispatch): DIAS=N → percorre N dias pra trás a partir de ontem.
//     Para cedo após PARAR_APOS_VAZIOS dias consecutivos sem dado (fim da retenção da Way2).
//
// Env (secrets/inputs):
//   a credencial do storage, pela lib-conteiner: DADOS_STORAGE, ou o OIDC do job   [obrigatória]
//   WAY2_TOKEN     Pim-Auth da API Way2                          [obrigatório]
//   DIAS           quantos dias pra trás processar (default 1)
//   FORCAR         '1'/'true' re-baixa dias já arquivados (default: pula os existentes)
//   PARAR_APOS_VAZIOS  early-stop no backfill (default 7)
const https = require('https');

const CONTAINER = 'dados';
const HIST_PREFIX = 'hist/';
const DAILY_BLOB = 'way2_daily.json';
const OUTORGA_MW = 343.77;                       // capacidade instalada do complexo (FC)
const SLOTS_COMPLETO = 280;                      // dia completo: ~24 h dos 288 registros de 5 min

const API = { host: 'pim.way2.com.br', port: 183, path: '/api/v3/dados-de-medicao/pontos' };
const IDS = [6196, 6197, 6198, 6199, 6200, 6201, 6202, 6203, 6204, 6205, 6206, 6207, 6208,
  6209, 6210, 6211, 6212, 6213, 6214, 6215, 6216, 6217, 6218, 6219, 6233];
const GRANDEZAS = ['Demat', 'Demre', 'TensaoA', 'TensaoB', 'TensaoC', 'CorrenteA', 'CorrenteB', 'CorrenteC'];
const INTERVALO = 'CincoMinutos';                // 5 min → 288 slots/dia

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// dia-calendário em BRT (UTC-3), independente do fuso do runner (UTC)
function diaBRT(offsetDias = 0) {
  const d = new Date(Date.now() - 3 * 3600 * 1000 - offsetDias * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

function apiGet(query, token, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const req = https.get({ ...API, path: `${API.path}?${query}`, headers: { 'Pim-Auth': token }, timeout }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Way2 HTTP ' + res.statusCode)); }
      let buf = ''; res.on('data', c => buf += c);
      res.on('end', () => { try { resolve(JSON.parse(buf.replace(/^﻿/, ''))); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function baseQuery(day, grandezas) {
  return `ids=${IDS.join(',')}&grandezas=${grandezas.join(',')}&contextodasdatas=ConsiderarDiaCheio` +
    `&intervalo=${INTERVALO}&medicao-datainicio=${day}T00:00:00&medicao-datafim=${day}T23:59:59` +
    `&aplicarhorariodeverao=false&separardadoscomcpsemcp=false&medicao-hasvalue=false`;
}

async function getComRetry(query, token) {
  for (let t = 1; t <= 5; t++) {
    try { return await apiGet(query, token); }
    catch (e) { if (t === 5) throw e; await sleep(1500 * t); }
  }
}

// Busca o dia com TODAS as grandezas. Caminho rápido: 1 chamada com a lista completa.
// Fallback seguro: se a resposta vier com menos de 8 grandezas, refaz uma por uma e mescla.
async function buscarDia(day, token) {
  let j = await getComRetry(baseQuery(day, GRANDEZAS), token);
  const grs = new Set((j.dados || []).map(s => s.nomeGrandeza));
  if (grs.size < GRANDEZAS.length) {
    const merged = { ...j, dados: [] };
    for (const g of GRANDEZAS) {
      const jg = await getComRetry(baseQuery(day, [g]), token);
      merged.dados.push(...(jg.dados || []));
      await sleep(300);
    }
    j = merged;
  }
  return j;
}

function contaLeituras(j) {
  let n = 0; (j.dados || []).forEach(s => (s.valores || []).forEach(v => { if (v.valor != null) n++; }));
  return n;
}

// --------- rollup diário (a partir do snapshot 5-min) ----------
function valores(j, pid, g) {
  const s = (j.dados || []).find(x => x.pontoId === pid && x.nomeGrandeza === g);
  return (s && s.valores) || [];
}
const somaPos = (vs) => vs.reduce((a, v) => a + (v.valor > 0 ? v.valor : 0), 0);
// soma TUDO, inclusive negativo. Num medidor de fluxo o sinal é informação: negativo = consumindo.
const soma = (vs) => vs.reduce((a, v) => a + (v.valor != null ? v.valor : 0), 0);
const maxVal = (vs) => vs.reduce((m, v) => (v.valor != null && v.valor > m ? v.valor : m), 0);
const nNaoNulo = (vs) => vs.filter(v => v.valor != null).length;
const r = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

// valor Demat vem em kW → MW = /1000 ; energia MWh = Σ(kW)·(5/60 h)/1000
function rollupDia(j, day) {
  const g6233 = valores(j, 6233, 'Demat');       // somatório geração
  const g6196 = valores(j, 6196, 'Demat');       // TR1
  const g6197 = valores(j, 6197, 'Demat');       // TR2
  const nn = nNaoNulo(g6233);
  const horas = nn * 5 / 60;
  // BRUTA: fica com somaPos. É a referência de GERAÇÃO (alimenta PR e potencial) e o consumo
  // noturno do trafo não é "geração negativa" — somá-lo aqui distorceria o PR.
  const eneGer = somaPos(g6233) * 5 / 60 / 1000;
  // LÍQUIDA: soma COMPLETA, com os slots negativos. À noite o transformador CONSOME da rede
  // (magnetização + auxiliares): ~0,26 MW por trafo, ~12 MWh/dia no complexo. Descartar isso com
  // somaPos inflava a líquida em 0,72% — e era exatamente o desvio contra a planilha da PowerChina,
  // que usa a EneatLiquida da própria Way2. Medido em 25/07/2026: 40,914 GWh publicados contra
  // 40,623 corretos em jul/26 (dias 01–25).
  const eneTr1 = soma(g6196) * 5 / 60 / 1000;
  const eneTr2 = soma(g6197) * 5 / 60 / 1000;

  // energia LÍQUIDA por UFV — equação MUST (rateio): por slot,
  // UFV_liq = (bruta_UFV / bruta_total) × líquida_total(6196+6197); integra no dia.
  const UFV_CIRC = { M1: [6198, 6199, 6200], M2: [6201, 6202], M3: [6203, 6204, 6205], M4: [6206, 6207, 6208], M5: [6209, 6210, 6211], M6: [6212, 6213, 6214], M7: [6215], M8: [6216, 6217, 6218], M9: [6219] };
  const ALL_CIRC = [6198, 6199, 6200, 6201, 6202, 6203, 6204, 6205, 6206, 6207, 6208, 6209, 6210, 6211, 6212, 6213, 6214, 6215, 6216, 6217, 6218, 6219];
  const smap = {};   // pontoId -> { data: valor }
  for (const pid of ALL_CIRC.concat([6196, 6197])) { const m = {}; for (const v of valores(j, pid, 'Demat')) if (v.valor != null) m[v.data] = v.valor; smap[pid] = m; }
  // os slots dos TRAFOS entram no conjunto: à noite os circuitos ficam em zero e, se o tset saísse
  // só deles, os slots de consumo do trafo não existiriam para ninguém.
  const tset = new Set(); for (const pid of ALL_CIRC.concat([6196, 6197])) for (const t in smap[pid]) tset.add(t);
  // EQUAÇÃO OFICIAL DA WAY2 (conferida no print do cadastro em 25/07/2026, UFV Mauriti 1):
  //   ((P1+P2+P3) / (P1+P4+…+P22)) × (P23+P24)
  //   numerador   = circuitos DAQUELA usina · denominador = os 22 circuitos
  //   P23,P24     = SE Mauriti TR1 e TR2  ·  aplicada na INTEGRALIZAÇÃO (por slot)
  // A estrutura confere com UFV_CIRC: 3+2+3+3+3+3+1+3+1 = 22 circuitos.
  //
  // ATENÇÃO ao denominador à noite: ele NÃO é zero, é NEGATIVO (~−813 kW no complexo) — os próprios
  // circuitos consomem. Logo a razão existe e a equação continua valendo, distribuindo o consumo
  // noturno na proporção do consumo de cada usina. Um guard `brutaTot <= 0` mandava esses 144 slots
  // (metade do dia!) para um rateio alternativo pela bruta diurna — desvio da equação, corrigido.
  const ufvLiq = {}; for (const u in UFV_CIRC) ufvLiq[u] = 0;
  // CIRCUITO SEM LEITURA NÃO É CIRCUITO EM ZERO (rateio-circuito-mudo, 30/12/2026). Em 30/12/2026 a Way2 caiu com seis circuitos
  // parados em 13:20 e o resto em 14:35: o mudo entrava como zero, saía do denominador e a energia dele ia para as outras usinas
  // (M3 -9,5 %, M7 +8,1 % no relatório diário). O total dos mudos é MEDIDO: a líquida do ponto de conexão, levada à bruta pela
  // razão entre as duas, menos a bruta dos circuitos lidos. Só a divisão ENTRE os mudos é estimada, pela parte de cada um, e a
  // usina sai marcada em `ufv_estimado` (registros estimados). A razão e as partes vêm da última hora de sol com tudo lido
  // antes do furo; sem ela (mudo desde a madrugada), a razão mediana de dezembro/2026 e a potência instalada do circuito.
  // Com menos de 5 % da outorga a razão não vale, e os mudos seguem a proporção com os lidos. Trafo sem leitura: fica como era.
  const REF_SLOTS = 12, SOL_KW = 0.05 * OUTORGA_MW * 1000, RAZAO_LIQ_BRUTA = 0.9946;
  const ufv_estimado = {}; let ref = [], capCirc = null;   // ref: os últimos registros de sol com os 22 circuitos e os 2 trafos
  for (const t of [...tset].sort()) {
    const val = {}, mudos = []; for (const pid of ALL_CIRC) if (t in smap[pid]) val[pid] = smap[pid][t]; else mudos.push(pid);
    const comTrafos = t in smap[6196] && t in smap[6197];
    const liqTot = (smap[6196][t] || 0) + (smap[6197][t] || 0);
    if (!mudos.length) { if (comTrafos && liqTot > SOL_KW) ref = ref.concat([t]).slice(-REF_SLOTS); }
    else if (comTrafos && mudos.length < ALL_CIRC.length) {
      if (!ref.length && !capCirc) { const K = require('./lib/portal-vivo.js').CAP_CIRC; capCirc = {}; for (const u in UFV_CIRC) UFV_CIRC[u].forEach((pid, i) => { capCirc[pid] = K[u][i]; }); }
      const peso = (pid) => (ref.length ? ref.reduce((a, k) => a + smap[pid][k], 0) : capCirc[pid]);
      const total = ALL_CIRC.reduce((a, pid) => a + peso(pid), 0), dosMudos = mudos.reduce((a, pid) => a + peso(pid), 0);
      const lidos = ALL_CIRC.reduce((a, pid) => a + (val[pid] || 0), 0);
      const razao = ref.length ? ref.reduce((a, k) => a + smap[6196][k] + smap[6197][k], 0) / total : RAZAO_LIQ_BRUTA;
      const falta = liqTot > SOL_KW ? Math.max(0, liqTot / razao - lidos) : lidos * dosMudos / (total - dosMudos);
      if (dosMudos > 0 && Number.isFinite(falta)) {
        for (const pid of mudos) val[pid] = falta * peso(pid) / dosMudos;
        for (const u in UFV_CIRC) if (UFV_CIRC[u].some(pid => mudos.includes(pid))) ufv_estimado[u] = (ufv_estimado[u] || 0) + 1;
      }
    }
    let brutaTot = 0; for (const pid of ALL_CIRC) brutaTot += (val[pid] || 0);
    if (brutaTot === 0) continue;                 // só o 0/0 real fica de fora
    for (const u in UFV_CIRC) { let bu = 0; for (const pid of UFV_CIRC[u]) bu += (val[pid] || 0);
      ufvLiq[u] += bu / brutaTot * liqTot * 5 / 60 / 1000; }
  }
  const ufv_liq_mwh = {}; for (const u in ufvLiq) ufv_liq_mwh[u] = r(ufvLiq[u], 3);

  // BRUTA POR UFV (PROMOVER w2-bruta-usina, 16/10/2026): a soma dos circuitos de 34,5 kV da usina em cada registro, só a parte
  // positiva (o mesmo critério da bruta do conjunto, somaPos do 6233: o consumo noturno não é geração negativa), integrada no
  // dia. É o ponto de 34,5 kV da cascata de perdas por usina (logger CC -> CA -> 34,5 kV -> 230 kV). Reconstruí-la do rateio
  // da líquida (ufv_liq × bruta/líquida do conjunto) errava a usina pequena: 10/09/2026 M7 109,4 contra 112,2 MWh medidos.
  // O 6233 é a soma dos 22 circuitos registro a registro (medido em 20/05, 10/09 e 13/10/2026: diferença 0,00 kW), então a
  // soma das nove fica >= a bruta do conjunto, maior só no registro em que uma usina gera e outra consome.
  const ufvGer = {}; for (const u in UFV_CIRC) ufvGer[u] = 0;
  for (const t of tset) for (const u in UFV_CIRC) { let bu = 0; for (const pid of UFV_CIRC[u]) bu += (smap[pid][t] || 0); if (bu > 0) ufvGer[u] += bu * 5 / 60 / 1000; }
  const ufv_ger_mwh = {}; for (const u in ufvGer) ufv_ger_mwh[u] = r(ufvGer[u], 3);

  // COBERTURA DA MEDIÇÃO POR USINA (PROMOVER med-entidade): registros de 5 min em que TODOS os circuitos da usina têm
  // valor. O contrato (PPA, ML) conta o instante em que todos os circuitos de todas as suas usinas têm valor: a
  // interseção, e não a menor das usinas, porque um furo em cada usina em horas diferentes deixa o contrato sem leitura
  // nas duas horas. Mesmo critério de dia completo do conjunto (SLOTS_COMPLETO).
  const GRUPOS = { PPA: ['M2', 'M3', 'M4', 'M5', 'M6', 'M8'], ML: ['M1', 'M7', 'M9'] };
  const cobre = (pids) => { let n = 0; for (const t of tset) if (pids.every(pid => t in smap[pid])) n++; return n; };
  const ufv_slots = {};
  for (const u in UFV_CIRC) ufv_slots[u] = cobre(UFV_CIRC[u]);
  for (const g in GRUPOS) ufv_slots[g] = cobre([].concat(...GRUPOS[g].map(u => UFV_CIRC[u])));
  const ufv_completo = {}; for (const u in ufv_slots) ufv_completo[u] = ufv_slots[u] >= SLOTS_COMPLETO;

  // O PICO DE 5 MIN POR USINA E POR CONTRATO (lote fonte-perfil-way2, 19/10/2026): o maior registro de 5 min da SOMA dos circuitos da
  // usina no MESMO instante (so instante com todos os circuitos lidos); o contrato, a soma SIMULTANEA dos circuitos das usinas dele
  // (nunca a soma dos picos). A hora e o rotulo do registro (o fim dos 5 min). A regra mora na lib-fontes-exec (`picosDia`), que o
  // ensaio-fontes-exec julga. Antes a Visao Executiva usava a maior media de UMA hora do arquivo por hora. Usina sem instante completo: null.
  const PK = require('./lib-fontes-exec.js').picosDia(j, day);
  const ufv_pico_mw = {}, ufv_pico_hora = {};
  for (const e of Object.keys(UFV_CIRC).concat(Object.keys(GRUPOS))) { ufv_pico_mw[e] = PK[e] ? PK[e].mw : null; ufv_pico_hora[e] = PK[e] ? PK[e].hora : null; }

  return {
    dia: day,
    ene_ger_mwh: r(eneGer, 3),
    ene_liq_mwh: r(eneTr1 + eneTr2, 3),
    tr1_ene_mwh: r(eneTr1, 3),
    tr2_ene_mwh: r(eneTr2, 3),
    ufv_liq_mwh,                                   // energia líquida por UFV (rateio MUST) — p/ PPA×ML
    ufv_ger_mwh,                                   // bruta por UFV nos circuitos de 34,5 kV (só a parte positiva) — cascata de perdas
    pico_mw: r(maxVal(g6233) / 1000, 3),
    pico_hora: PK.Complexo ? PK.Complexo.hora : null,   // o instante do pico do conjunto (rotulo do registro de 5 min)
    ufv_pico_mw,                                   // pico de 5 min por usina e por contrato (soma simultanea dos circuitos)
    ufv_pico_hora,
    tr1_pico_mw: r(maxVal(g6196) / 1000, 3),
    tr2_pico_mw: r(maxVal(g6197) / 1000, 3),
    media_mw: r(horas > 0 ? eneGer / horas : 0, 3),
    fc_pct: r(horas > 0 ? eneGer / (OUTORGA_MW * horas) * 100 : 0, 2),
    slots: nn,
    completo: nn >= SLOTS_COMPLETO,               // ~24h de dados
    ufv_slots,                                     // registros de 5 min com todos os circuitos da usina (ou do contrato)
    ufv_completo,
    ...(Object.keys(ufv_estimado).length ? { ufv_estimado } : {}),   // registros de 5 min com circuito mudo estimado; ausente = nenhum
  };
}

// --------- blob helpers ----------
async function baixarJson(container, nome) {
  const blob = container.getBlockBlobClient(nome);
  if (!(await blob.exists())) return null;
  const buf = await blob.downloadToBuffer();
  return JSON.parse(buf.toString('utf8').replace(/^﻿/, ''));
}
async function subirJson(container, nome, obj) {
  const body = JSON.stringify(obj);
  await container.getBlockBlobClient(nome).upload(body, Buffer.byteLength(body),
    { blobHTTPHeaders: { blobContentType: 'application/json' } });
}

// rollupDia é a UNICA fonte da verdade do rateio MUST (bruta -> liquida por UFV). O painel
// executivo importa ela p/ montar a barra do dia corrente sem duplicar a equacao: se o rateio
// mudar, muda nos dois lugares de uma vez. Por isso a IIFE abaixo so roda quando este arquivo
// e o ponto de entrada — importado, ele apenas exporta.
module.exports = { rollupDia, valores, SLOTS_COMPLETO };
if (require.main !== module) return;

(async () => {
  const token = process.env.WAY2_TOKEN;
  if (!token) { console.error('ERRO: secret WAY2_TOKEN ausente.'); process.exit(1); }
  const DIAS = Math.max(1, parseInt(process.env.DIAS || '1', 10) || 1);
  const FORCAR = /^(1|true|sim)$/i.test(process.env.FORCAR || '');
  const PARAR = Math.max(1, parseInt(process.env.PARAR_APOS_VAZIOS || '7', 10) || 7);

  const container = require('./lib-conteiner').conteiner(CONTAINER);   // a chave ou o OIDC do job; sem nenhum, estoura nomeando o que falta

  // rollup existente → mapa por dia (preserva o histórico já consolidado)
  const daily = (await baixarJson(container, DAILY_BLOB)) || { atualizado: null, dias: [] };
  const mapa = new Map((daily.dias || []).map(x => [x.dia, x]));

  let arquivados = 0, jaExistiam = 0, vazios = 0, vaziosSeguidos = 0;
  for (let i = 1; i <= DIAS; i++) {
    const day = diaBRT(i);                         // i=1 → ontem
    const histNome = `${HIST_PREFIX}way2_${day}.json`;
    const histBlob = container.getBlockBlobClient(histNome);

    // idempotência: dia já arquivado e não forçado — recomputa o rollup a partir do hist
    // (sem gastar API Way2), garantindo que campos novos do rollup entrem nos dias antigos.
    if (!FORCAR && await histBlob.exists()) {
      jaExistiam++;
      const j = await baixarJson(container, histNome);
      if (j) mapa.set(day, rollupDia(j, day));
      vaziosSeguidos = 0;
      continue;
    }

    let j;
    try { j = await buscarDia(day, token); }
    catch (e) { console.error(`  ${day}: falha na API (${e.message}) — pulando`); continue; }

    const n = contaLeituras(j);
    if (n === 0) {
      vazios++; vaziosSeguidos++;
      console.log(`  ${day}: sem dados (vazio ${vaziosSeguidos}/${PARAR})`);
      if (vaziosSeguidos >= PARAR) { console.log(`  parando: ${PARAR} dias vazios seguidos (fim da retenção).`); break; }
      continue;
    }
    vaziosSeguidos = 0;
    await subirJson(container, histNome, j);
    mapa.set(day, rollupDia(j, day));
    arquivados++;
    console.log(`  ${day}: arquivado · ${n} leituras`);
    await sleep(400);
  }

  // reescreve o rollup diário ordenado
  const dias = [...mapa.values()].sort((a, b) => a.dia.localeCompare(b.dia));
  await subirJson(container, DAILY_BLOB, { atualizado: new Date().toISOString(), dias });

  console.log(`OK · arquivados ${arquivados} · já existiam ${jaExistiam} · vazios ${vazios} · rollup: ${dias.length} dias`);
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
