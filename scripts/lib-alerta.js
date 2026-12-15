// lib-alerta.js — para onde vai um alerta dos vigias.
//
// 🔴 POR QUE ELE EXISTE
// Hoje todo alerta sai por um POST no webhook do fluxo "Central de Alertas · Mauriti", que vira
// e-mail e WhatsApp. Esse webhook e um gatilho HTTP do Power Automate — conector Premium, mesma
// licenca com prazo que ja tirou a coleta e o disparo de la. Quando ela cair, os vigias continuam
// medindo certo e **ninguem fica sabendo**: a falha some do radar sem nada quebrar.
//
// ⚠️ ESTE MODULO NAO SUBSTITUI O WEBHOOK — ele ACRESCENTA um segundo destino. A ordem e a mesma
// que funcionou na coleta da Way2: o caminho novo entra ao lado, e prova que funciona antes de o
// antigo sair. Alerta e justamente o que nao se pode migrar no escuro.
//
// DESTINOS
//   webhook   PA_ALERT_WEBHOOK — o de hoje. Sai quando a licenca cair.
//   issue     uma ISSUE no proprio repositorio. Nao custa nada, nao precisa de segredo novo (o
//             GITHUB_TOKEN do Actions basta), tem historico, e o dedup fica natural: uma issue
//             ABERTA por evento, e o alerta de normalizacao a FECHA.
//   email     Microsoft Graph `sendMail`, SEM SEGREDO — ver abaixo.
//
// ⚠️ A issue exige `issues: write` nas permissoes do workflow. Sem isso ela falha com 403 — e o
//    modulo REGISTRA a falha em vez de engoli-la: um canal de alerta que falha calado e pior que
//    nao ter canal.
//
// 🔴 A ISSUE E REGISTRO, NAO NOTIFICACAO — medido em 02/09/2026.
// Eu havia escrito aqui que "o GitHub avisa por e-mail quem acompanha o repositorio". Medido: o
// repo tem **1 colaborador e ZERO watchers**, e quem recebe os alertas hoje **nao tem conta no
// GitHub**. Ou seja: a issue guarda o evento e nao avisa a pessoa que precisa saber.
//
// Por isso o canal de e-mail existe, e por isso ele nao e opcional na aposentadoria do fluxo.
//
// 🔴 E ELE NAO USA SEGREDO. O GitHub troca um token de identidade proprio por um token do Graph,
// pela mesma credencial federada do relogio — amarrada a
// `repo:rbenergyoficial/dashboard-powerchina:ref:refs/heads/main`. Nao ha senha para vazar nem
// girar, o que importa num repo PUBLICO. Exige `id-token: write` no workflow.
//
// ⚠️ DIVIDA DECLARADA: a permissao `Mail.Send` de APLICACAO alcanca qualquer caixa do tenant ate
//    ser restringida por `New-ApplicationAccessPolicy` (Exchange Online PowerShell). Enquanto isso
//    nao for feito, o que limita o alcance e a credencial federada — so o branch main deste repo
//    consegue pedir o token. Ver `ALERTAS.md`.
'use strict';
const https = require('https');

const REPO = process.env.GH_REPO || 'rbenergyoficial/dashboard-powerchina';
const GH = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const WEBHOOK = (process.env.PA_ALERT_WEBHOOK || '').trim();
const ROTULO = process.env.ALERTA_ROTULO || 'alerta-automatico';

// e-mail: so liga quando as quatro pecas existem. Faltando qualquer uma, o canal fica '-' em vez
// de falhar — os outros destinos nao podem morrer junto com este.
const MAIL_TENANT = (process.env.AZ_MAIL_TENANT_ID || '').trim();
const MAIL_CLIENT = (process.env.AZ_MAIL_CLIENT_ID || '').trim();
const MAIL_DE = (process.env.MAIL_DE || '').trim();
const MAIL_PARA = (process.env.MAIL_PARA || '').trim();
const TEM_OIDC = !!(process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);

function pedeJson(opts, corpo) {
  return new Promise((ok, ko) => {
    const r = https.request(opts, (res) => {
      const b = [];
      res.on('data', (c) => b.push(c));
      res.on('end', () => {
        const t = Buffer.concat(b).toString('utf8');
        if (res.statusCode >= 300) {
          return ko(new Error('HTTP ' + res.statusCode + ' · ' + t.slice(0, 200)));
        }
        ok(t ? JSON.parse(t) : null);
      });
    });
    r.on('error', ko);
    if (corpo) r.write(corpo);
    r.end();
  });
}

// 1) o GitHub emite um token de identidade para o audience que o Entra espera
async function idTokenGitHub() {
  const u = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  u.searchParams.set('audience', 'api://AzureADTokenExchange');
  const r = await pedeJson({ hostname: u.hostname, path: u.pathname + u.search, method: 'GET',
    headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    timeout: 30000 });
  return r.value;
}

// 2) o Entra o troca por um token do Graph — sem senha, so a asercao
async function tokenGraph() {
  const corpo = new URLSearchParams({
    client_id: MAIL_CLIENT,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: await idTokenGitHub(),
  }).toString();
  const r = await pedeJson({ hostname: 'login.microsoftonline.com',
    path: '/' + MAIL_TENANT + '/oauth2/v2.0/token', method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(corpo) }, timeout: 30000 }, corpo);
  return r.access_token;
}

async function mandaEmail(acao) {
  const token = await tokenGraph();
  const corpo = JSON.stringify({
    message: {
      subject: String(acao.assunto || acao.tipo || 'Alerta Mauriti').slice(0, 240),
      // O corpo dos vigias ja e HTML (`<b>`, `<br>`, `<ul>`) — declarar `Text` mostraria as tags.
      // `corpoEmail` (aviso-vencimentos, 02/11/2026): o detalhe que so o destinatario le; a issue (publica) fica com o `corpo`
      body: { contentType: 'HTML', content: texto(acao.corpoEmail || acao.corpo) },
      toRecipients: MAIL_PARA.split(/[;,]/).map((e) => e.trim()).filter(Boolean)
        .map((e) => ({ emailAddress: { address: e } })),
    },
    saveToSentItems: false,
  });
  await pedeJson({ hostname: 'graph.microsoft.com',
    path: '/v1.0/users/' + encodeURIComponent(MAIL_DE) + '/sendMail', method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(corpo) }, timeout: 60000 }, corpo);
  // 🔴 so 'enviado': este texto vai a linha do log do Actions, que e publico; o endereco fica no Graph (lib-alerta-destino, 03/11/2026)
  return 'enviado';
}

function pedeGh(caminho, metodo, corpo) {
  return new Promise((ok, ko) => {
    const d = corpo ? JSON.stringify(corpo) : null;
    const r = https.request({ host: 'api.github.com', path: '/repos/' + REPO + caminho,
      method: metodo, family: 4,
      headers: { 'User-Agent': 'alerta-mauriti', Authorization: 'Bearer ' + GH,
        Accept: 'application/vnd.github+json',
        ...(d ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } : {}) } },
    (x) => { const b = []; x.on('data', (c) => b.push(c));
      x.on('end', () => { const t = Buffer.concat(b).toString();
        if (x.statusCode >= 300) return ko(new Error('GitHub HTTP ' + x.statusCode + ': ' + t.slice(0, 160)));
        ok(t ? JSON.parse(t) : null); }); });
    r.on('error', ko); if (d) r.write(d); r.end();
  });
}

function postWebhook(url, obj) {
  return new Promise((ok, ko) => {
    const u = new URL(url); const body = JSON.stringify(obj);
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 30000 }, (res) => { res.resume();
      res.on('end', () => (res.statusCode < 300 ? ok(res.statusCode)
        : ko(new Error('webhook HTTP ' + res.statusCode)))); });
    r.on('error', ko); r.on('timeout', () => { r.destroy(new Error('webhook timeout')); });
    r.write(body); r.end();
  });
}

// html simples -> texto, para o corpo da issue ficar legivel
// ⚠️ nao e um sanitizador nem finge ser: o corpo vem dos nossos proprios vigias, nao de fora.
function texto(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|ul|div)>/gi, '\n')
    .replace(/<li>/gi, '- ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// 🔴 A CHAVE e o que faz o dedup funcionar: o mesmo evento tem de produzir o MESMO titulo, sempre.
//    Titulo que carrega numero variavel (idade, quantidade) abriria uma issue nova a cada rodada —
//    e vigia que abre issue a cada 5 min ensina a ignorar a issue.
function tituloDe(acao) {
  return '[' + (acao.chave || acao.tipo || 'alerta') + '] ' + (acao.titulo || acao.tipo || 'alerta');
}

// 🔴 REGISTRAR NA HORA, AVISAR SO O QUE PERSISTE (alerta-ruido, 15/12/2026).
// Medido de 08/12 a 15/12/2026: 41 issues e 80 e-mails. Mais da metade era evento curto, que se resolve sozinho: o `way2-recent`
// alternando falha e sucesso (9 eventos, 14 a 240 min) e medidor da Way2 (22 eventos). Alerta que chega toda hora sem acao ensina a
// ignorar o alerta. A issue continua abrindo na hora (e o registro); o E-MAIL espera o evento persistir:
//   `emailApos_min`  minutos que a issue fica aberta antes do e-mail. 0 ou ausente = na hora, como sempre foi. O e-mail adiado sai
//                    pela `varre()` (o vigia a chama a cada rodada) ou, com `reafirmar`, quando o proprio vigia repete o evento
//                    depois do prazo (quem so repete enquanto o problema dura: a tarefa do Acervo).
//   normalizacao     so manda e-mail se a abertura mandou. O evento que fechou sem e-mail vai ao RESUMO DIARIO (`varre({resumo})`).
// O estado mora nos ROTULOS da issue (a issue e a memoria, como no `soSeNova`): pendente -> enviado, ou pendente -> sem e-mail -> resumido.
// ⚠️ `corpoEmail` nunca e adiado: a varredura so tem o texto PUBLICO da issue, e o detalhe privado se perderia.
const ROT_PENDENTE = 'email-pendente';
const ROT_ENVIADO = 'email-enviado';
const ROT_SEM = 'sem-email';
const ROT_RESUMIDO = 'resumido';
const temRotulo = (i, nome) => ((i && i.labels) || []).some((l) => (l && l.name ? l.name : l) === nome);
const nomesRotulos = (i) => ((i && i.labels) || []).map((l) => (l && l.name ? l.name : l));
const trocaRotulo = (i, sai, entra) => nomesRotulos(i).filter((n) => n !== sai && n !== entra).concat(entra ? [entra] : []);
const idadeMin = (i, agoraMs) => ((agoraMs || Date.now()) - Date.parse(i.created_at)) / 60000;
// avisou = algum canal que chega a uma PESSOA aceitou (a issue nao conta: e registro, nao notificacao)
const avisou = (o) => /^enviado/.test(o.email || '') || /^HTTP 2/.test(o.webhook || '');
function fmtDur(min) {
  min = Math.max(0, Math.round(min)); const h = Math.floor(min / 60), m = min % 60;
  return h ? h + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min';
}
// "15/12 13:54" no horario de Brasilia
const hBRT = (iso) => { const d = new Date(Date.parse(iso) - 3 * 3600e3).toISOString(); return d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + d.slice(11, 16); };
// os campos do evento que o `alerta` grava no fim do corpo da issue
function rodapeDe(body) {
  const m = /`(\{[^`]*\})`\s*$/.exec(String(body || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// o texto publico da issue (sem o rodape), para o e-mail que a varredura monta
const textoDaIssue = (body) => esc(String(body || '').split('\n\n---\n')[0]).replace(/\n/g, '<br>');
const semChave = (titulo) => String(titulo || '').replace(/^\[[^\]]*\]\s*/, '');

async function achaAberta(titulo) {
  // pagina ate achar ou esgotar (ate 10 paginas): com mais de 100 issues abertas no rotulo, uma pagina so deixava a issue do
  // evento de fora — e o `soSeNova` repetiria o aviso, e o `resolve` nunca o fecharia (vigia-desmente-2, RE-030)
  for (let p = 1; p <= 10; p++) {
    const r = await pedeGh('/issues?state=open&labels=' + encodeURIComponent(ROTULO) + '&per_page=100&page=' + p, 'GET');
    const achou = (r || []).find((i) => i.title === titulo);
    if (achou) return achou;
    if (!r || r.length < 100) break;
  }
  return null;
}

/**
 * Envia o alerta para todos os destinos configurados.
 * @param acao   { tipo, assunto, corpo, chave?, titulo?, resolve? }
 *               `chave`   identifica o EVENTO (o que dedup usa). Sem ela, usa `tipo`.
 *               `resolve` quando true, FECHA a issue aberta daquele evento em vez de abrir.
 * @returns { webhook, issue }  o que cada destino respondeu ('-' = nao configurado)
 */
async function alerta(acao) {
  const out = { webhook: '-', issue: '-', email: '-' };
  const titulo = tituloDe(acao);
  const espera = Math.max(0, Number(acao.emailApos_min) || 0);
  const adiavel = espera > 0 && !acao.corpoEmail && !acao.resolve;

  // 🔴 NORMALIZACAO SEM EVENTO ABERTO NAO E NOTICIA — e sem esta guarda vira ENXURRADA.
  // O vigia da intake do SCADA chama `resolve` a CADA rodada em que esta tudo bem. O canal de
  // issue ja tratava isso ("nada aberto para fechar"), mas o WEBHOOK nao sabe o que e `resolve`:
  // ele so posta, e o fluxo manda e-mail. Ou seja, hoje sai um "normalizada" por rodada.
  //
  // Acrescentar o canal de e-mail sem corrigir isto seria multiplicar o ruido — e alerta que
  // chega todo dia sem motivo ensina a ignorar o alerta, que e o oposto do que este modulo existe
  // para fazer. Com evento aberto, a confirmacao continua saindo por todos os canais.
  // a issue aberta do evento, lida UMA vez: decide a normalizacao, o `soSeNova` e o adiamento. A consulta que falha nao e
  // "nada aberto" para quem avisa: repetir e melhor que calar (o e-mail sai na hora e a issue diz FALHOU, como antes).
  let aberta = null, erroBusca = null;
  if (GH) { try { aberta = await achaAberta(titulo); } catch (e) { erroBusca = e; } }
  const pendente = !!aberta && temRotulo(aberta, ROT_PENDENTE);

  if (acao.resolve && GH && !aberta) {
    // a consulta que falhou NAO e "nada aberto": quem chama apagaria o evento do seu estado e a issue ficaria aberta para sempre
    out.issue = erroBusca ? 'FALHOU: ' + erroBusca.message : 'nada aberto para fechar';
    console.log('  alerta [' + (acao.chave || acao.tipo) + '] · nada aberto — '
      + 'nenhum canal acionado');
    return out;
  }

  // o que este chamado faz com o e-mail: `avisa` (na hora), e os rotulos que a issue passa a ter se o aviso sair
  let avisa = true, rotulos = null;
  if (acao.resolve) {
    // fechar o que nunca foi avisado nao e noticia: fecha calado, e o evento vai ao resumo diario
    if (pendente) { avisa = false; rotulos = trocaRotulo(aberta, ROT_PENDENTE, ROT_SEM); out.email = 'sem e-mail: fechou antes de ' + (rodapeDe(aberta.body) || {}).emailApos_min + ' min'; }
  } else if (pendente) {
    // aberta e ainda sem e-mail: avisa quando passou do prazo (o vigia repetiu o evento, entao ele persiste)
    const idade = idadeMin(aberta);
    if (adiavel && idade < espera) { avisa = false; out.email = 'adiado: aberta ha ' + Math.round(idade) + ' de ' + espera + ' min'; }
    else rotulos = trocaRotulo(aberta, ROT_PENDENTE, ROT_ENVIADO);
  } else if (!aberta && adiavel && GH && !erroBusca) {
    avisa = false; out.email = 'adiado: ' + espera + ' min';
  }

  // `soSeNova`: o evento ja aberto NAO e noticia de novo — nenhum canal. E o dedup de quem nao tem onde guardar estado (o
  // vigia sem o blob de estado, PROMOVER vigia-desmente-2): a issue aberta e a memoria. Se a consulta falhar, avisa (repetir
  // e melhor que calar). A unica excecao e o aviso adiado que amadureceu agora (`rotulos` com o enviado).
  if (acao.soSeNova && !acao.resolve && aberta && !(avisa && pendente)) {
    out.issue = 'ja aberta #' + aberta.number;
    console.log('  alerta [' + (acao.chave || acao.tipo) + '] · ja aberto (#' + aberta.number + ')'
      + (out.email !== '-' ? ' · e-mail ' + out.email : '') + ' — nenhum canal acionado');
    return out;
  }

  // o e-mail que sai porque o evento persistiu diz ha quanto tempo ele esta aberto: o numero do corpo e o do instante
  // em que a issue abriu
  const persiste = avisa && pendente && !acao.resolve
    ? '<i>Evento aberto em ' + hBRT(aberta.created_at) + ' (Brasilia) e que persiste ha ' + fmtDur(idadeMin(aberta))
      + '. O aviso espera ' + espera + ' min para nao avisar oscilacao que se resolve sozinha.</i><br><br>' : '';
  const acaoCanal = persiste ? { ...acao, assunto: '⏱ ' + (acao.assunto || titulo), corpo: persiste + (acao.corpo || '') } : acao;

  if (avisa && WEBHOOK) {
    try { out.webhook = 'HTTP ' + (await postWebhook(WEBHOOK, acaoCanal)); }
    catch (e) { out.webhook = 'FALHOU: ' + e.message; }
  }

  if (avisa && MAIL_TENANT && MAIL_CLIENT && MAIL_DE && MAIL_PARA) {
    // 🔴 Dito, nunca engolido: sem `id-token: write` no workflow o canal simplesmente nao existe,
    //    e canal de alerta ausente em silencio e o defeito que este modulo combate.
    if (!TEM_OIDC) {
      out.email = 'FALHOU: sem OIDC no job (falta `id-token: write` nas permissoes do workflow)';
    } else {
      try { out.email = await mandaEmail(acaoCanal); }
      catch (e) { out.email = 'FALHOU: ' + e.message; }
    }
  }
  // os rotulos so mudam quando o que eles dizem aconteceu: o aviso que FALHOU deixa a issue pendente, e a proxima chamada
  // (ou a varredura) tenta de novo
  const novosRotulos = rotulos && (!avisa || avisou(out)) ? rotulos : null;

  if (GH) {
    try {
      if (erroBusca) throw erroBusca;
      const corpo = texto(acao.corpo) + '\n\n---\n`' + JSON.stringify(
        Object.fromEntries(Object.entries(acao).filter(([k]) => !['corpo', 'assunto', 'corpoEmail'].includes(k)))
      ) + '`';
      if (acao.resolve) {
        await pedeGh('/issues/' + aberta.number + '/comments', 'POST', { body: corpo });
        await pedeGh('/issues/' + aberta.number, 'PATCH', { state: 'closed', ...(novosRotulos ? { labels: novosRotulos } : {}) });
        out.issue = 'fechou #' + aberta.number;
      } else if (aberta) {
        // ⚠️ evento que continua: COMENTA, nao abre outra. O dedup dos vigias ja limita a
        //    frequencia; isto e a segunda rede, do lado do canal. Com `soSeNova` (o aviso adiado que amadureceu agora), so os
        //    rotulos mudam.
        if (!acao.soSeNova) await pedeGh('/issues/' + aberta.number + '/comments', 'POST', { body: corpo });
        if (novosRotulos) await pedeGh('/issues/' + aberta.number, 'PATCH', { labels: novosRotulos });
        out.issue = (acao.soSeNova ? 'ja aberta #' : 'comentou #') + aberta.number;
      } else {
        const i = await pedeGh('/issues', 'POST',
          { title: titulo, body: corpo, labels: avisa ? [ROTULO] : [ROTULO, ROT_PENDENTE] });
        out.issue = 'abriu #' + i.number;
      }
    } catch (e) { out.issue = 'FALHOU: ' + e.message; }
  }

  // 🔴 REGISTRA sempre, inclusive a falha. Canal de alerta que falha calado e pior que canal
  //    nenhum: some o alerta E some a noticia de que ele sumiu.
  console.log('  alerta [' + (acao.chave || acao.tipo) + '] · webhook: ' + out.webhook
    + ' · issue: ' + out.issue + ' · email: ' + out.email);
  return out;
}

// as issues do rotulo que tambem tem `outro` (a API faz o E dos rotulos), paginadas
async function listaRotulo(estadoIssue, outro, desdeIso) {
  const todas = [];
  for (let p = 1; p <= 10; p++) {
    const r = await pedeGh('/issues?state=' + estadoIssue + '&labels=' + encodeURIComponent(ROTULO + ',' + outro)
      + (desdeIso ? '&since=' + encodeURIComponent(desdeIso) : '') + '&per_page=100&page=' + p, 'GET');
    todas.push(...(r || []).filter((i) => !i.pull_request));
    if (!r || r.length < 100) break;
  }
  return todas;
}

async function emailSolto(assunto, corpo) {
  if (!(MAIL_TENANT && MAIL_CLIENT && MAIL_DE && MAIL_PARA)) return '-';
  if (!TEM_OIDC) return 'FALHOU: sem OIDC no job (falta `id-token: write` nas permissoes do workflow)';
  try { return await mandaEmail({ assunto, corpo }); } catch (e) { return 'FALHOU: ' + e.message; }
}

/**
 * A varredura dos avisos adiados (alerta-ruido). Quem chama e o vigia (`gen-relogio-watchdog`, a cada ~23 min), fora dos jobs
 * vigiados.
 *  1) as issues ABERTAS com e-mail pendente e prazo vencido (o evento persiste): UM e-mail com todas, e elas passam a enviado.
 *     As de `reafirmar` ficam de fora: so o vigia que as abriu sabe se o problema continua.
 *  2) com `resumo`: UM e-mail com os eventos das ultimas 72 h que nunca mandaram e-mail (fechados sem e-mail, ou ainda
 *     pendentes); eles passam a `resumido` e nao voltam no resumo seguinte. Nada a resumir, nada sai.
 * O rotulo so muda se o e-mail saiu: o que falhou volta na rodada seguinte.
 * @returns { persistentes, email, resumidos, resumo }
 */
async function varre(opc) {
  const o = opc || {};
  const agora = o.agoraMs || Date.now();
  const r = { persistentes: 0, email: '-', resumidos: 0, resumo: '-' };
  if (!GH) return r;
  const pend = await listaRotulo('open', ROT_PENDENTE);
  const maduros = pend.filter((i) => {
    const j = rodapeDe(i.body);
    return !!j && !j.reafirmar && idadeMin(i, agora) >= (Number(j.emailApos_min) || 0);
  });
  if (maduros.length) {
    const itens = maduros.map((i) => '<li><b>' + esc(semChave(i.title)) + '</b> · aberto em ' + hBRT(i.created_at)
      + ' (Brasilia) · persiste ha <b>' + fmtDur(idadeMin(i, agora)) + '</b><br>' + textoDaIssue(i.body) + '</li>').join('');
    const assunto = '⏱ Mauriti · ' + (maduros.length === 1 ? semChave(maduros[0].title) + ' · persiste ha ' + fmtDur(idadeMin(maduros[0], agora))
      : maduros.length + ' alertas que persistem');
    r.email = await emailSolto(assunto, '<b>' + (maduros.length === 1 ? 'Um evento continua aberto' : maduros.length + ' eventos continuam abertos')
      + ' depois do prazo de aviso.</b><br><br><ul>' + itens + '</ul><i>(Alerta automatico · Mauriti · o aviso espera o evento '
      + 'persistir; o que se resolve antes vai ao resumo diario)</i>');
    if (/^enviado/.test(r.email)) {
      for (const i of maduros) await pedeGh('/issues/' + i.number, 'PATCH', { labels: trocaRotulo(i, ROT_PENDENTE, ROT_ENVIADO) });
      r.persistentes = maduros.length;
    }
  }
  if (o.resumo) {
    const desde = new Date(agora - 72 * 3600e3).toISOString();
    const curtos = (await listaRotulo('closed', ROT_SEM, desde)).concat(pend.filter((i) => !maduros.includes(i)))
      .filter((i) => !temRotulo(i, ROT_RESUMIDO))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    if (curtos.length) {
      const linhas = curtos.map((i) => '<li>' + hBRT(i.created_at) + ' · <b>' + esc(semChave(i.title)) + '</b> · '
        + (i.state === 'closed' && i.closed_at ? 'durou ' + fmtDur((Date.parse(i.closed_at) - Date.parse(i.created_at)) / 60000)
          : 'ainda aberto ha ' + fmtDur(idadeMin(i, agora)) + ', sem e-mail') + '</li>').join('');
      r.resumo = await emailSolto('📋 Mauriti · resumo dos alertas curtos · ' + curtos.length + ' evento' + (curtos.length === 1 ? '' : 's'),
        '<b>Eventos registrados que nao chegaram a mandar e-mail</b> (resolveram-se antes do prazo de aviso, ou ainda nao chegaram nele).'
        + '<br><br><ul>' + linhas + '</ul><i>(Resumo diario automatico · Mauriti · horario de Brasilia · o historico esta nas issues do rotulo '
        + ROTULO + ')</i>');
      if (/^enviado/.test(r.resumo)) {
        for (const i of curtos) await pedeGh('/issues/' + i.number, 'PATCH', { labels: nomesRotulos(i).concat([ROT_RESUMIDO]) });
        r.resumidos = curtos.length;
      }
    }
  }
  console.log('  varredura · ' + pend.length + ' com e-mail pendente · ' + maduros.length + ' persistem · email: ' + r.email
    + (o.resumo ? ' · resumo: ' + r.resumo + ' (' + r.resumidos + ')' : ''));
  return r;
}

module.exports = { alerta, varre, texto, tituloDe, ROT_PENDENTE, ROT_ENVIADO, ROT_SEM, ROT_RESUMIDO };
