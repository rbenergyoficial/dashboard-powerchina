'use strict';
/*
 * aviso-diario.js — o Relatorio Diario da Operacao saiu? (lote aviso-diario-nao-enviado, 27/12/2026)
 *
 * Desde 27/12/2026 so o relogio do Azure dispara o diario (18:30, 18:50, 19:20 e 20:30 de Brasilia). Se os quatro falhassem, ou se o
 * servidor nao mandasse o que recebeu, ninguem era avisado. Este passo cobra o RESULTADO, e nao a rodada: o item do dia na fila e os dois
 * comprovantes que o servidor grava depois de mandar (o do grupo e o do e-mail). O Painel do Desempenho do mes fechado entra pela mesma regra.
 *
 * QUANDO JULGA. O dia julgado e o de (agora - PRAZO): ate as 21:00 de Brasilia o vigia ainda olha a vespera, e das 21:00 em diante, o dia.
 *   PRAZO = 21:00: a ultima tentativa e as 20:30 e a ultima passada do servidor no grupo e as 20:50. O ensaio confere os horarios contra
 *   o relogio/agenda-externa.json: mudar a agenda sem mudar o prazo reprova.
 *   O painel do mes: tentativas do dia 1 ao dia 6. Cobrado do dia 6 em diante; antes disso, so se ja entrou na fila e nao saiu.
 * ONDE RODA. No vigia.yml, que tem dois gatilhos (o relogio do Azure e o cron do GitHub). Com o relogio do Azure parado, o aviso sai na
 *   rodada seguinte do GitHub, que atrasa horas; por isso a vespera segue julgada ate as 21:00 do dia seguinte.
 * DEDUP. Uma issue por relatorio, com o dia no `ids`: o mesmo dia nao repete, um dia NOVO avisa de novo, e o primeiro dia que sai fecha.
 * 🔴 E-MAIL QUE FALHA NAO SE PERDE: a issue aberta calaria a rodada seguinte (`soSeNova`). A issue ganha o rotulo de e-mail pendente, e a
 *    rodada seguinte do vigia manda (a varredura do lib-alerta, ou este passo).
 * 🔴 NAO LER NAO E "NAO SAIU": comprovante ilegivel (sem permissao, storage fora) nao abre nem fecha aviso; a rodada fica vermelha.
 * 🔴 TEXTO PUBLICO: a issue sai num repositorio publico. Nada de endereco, numero de destinatarios, erro do servidor, arquivo ou conta.
 *
 * Env: OIDC do job (AZURE_CLIENT_ID, AZURE_TENANT_ID) e os do lib-alerta. So para ensaiar: AGORA (ISO), SECO=1 (imprime, nenhum canal),
 *      FILA_JSON e RECIBOS_DIR (arquivos locais; o comprovante com `/` trocado por `__`).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PRAZO_MIN = 21 * 60;            // 21:00 de Brasilia
const MENSAL_COBRA_DIA = 6;           // a ultima tentativa do painel do mes e no dia 6
const MENSAL_DESDE = '2026-12';       // o primeiro mes que o fluxo automatico manda
const BRT_MS = 3 * 3600000;
const CT_FILA = 'dados', CT_RECIBOS = 'relatorio-pedidos';
const FILA = 'boletim/fila.json';

const diaJulgado = (agoraMs) => new Date(agoraMs - BRT_MS - PRAZO_MIN * 60000).toISOString().slice(0, 10);
const mesAnterior = (dia) => new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
const dataBR = (d) => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const mesBR = (m) => m.slice(5, 7) + '/' + m.slice(0, 4);
const recibos = (id) => ({ grupo: 'boletim-wecom/enviados/' + id + '.json', email: 'relatorio-email/envio/' + id + '.json' });

/* O que cobrar agora: [{ tipo, id, ref }]. `fila` so decide o painel do mes antes do dia 6. */
function alvos(fila, agoraMs) {
  if (!fila || !Array.isArray(fila.itens)) throw new Error('fila de envio sem a lista de itens');
  const dia = diaJulgado(agoraMs), mes = mesAnterior(dia), idMes = 'painel-' + mes;
  const A = [{ tipo: 'diario', id: 'rdo-' + dia, ref: dia }];
  const it = fila.itens.find((i) => i && i.id === idMes);
  const entrou = !!it && String(it.criado || '9').slice(0, 10) <= dia;
  if (mes >= MENSAL_DESDE && (+dia.slice(8, 10) >= MENSAL_COBRA_DIA || entrou)) A.push({ tipo: 'mensal', id: idMes, ref: mes });
  return A.map((a) => Object.assign(a, { naFila: fila.itens.some((i) => i && i.id === a.id) }));
}

/* Um comprovante: undefined = nao deu para ler; null = nao existe; objeto = o que o servidor gravou. So `enviado` conta como saida. */
function situacao(r) {
  if (r === undefined) return 'ilegivel';
  if (r === null) return 'falta';
  return r.estado === 'enviado' ? 'ok' : r.estado === 'incerto' ? 'incerto' : 'falhou';
}
const TXT = { ok: 'saiu', falta: 'nao saiu', falhou: 'a tentativa falhou', incerto: 'sem confirmacao (pode ter chegado)', ilegivel: 'nao deu para conferir' };

/* A decisao de um alvo: a acao para o lib-alerta, ou { ilegivel } quando a falta nao se prova. */
function decide(alvo, r) {
  const g = situacao(r.grupo), e = situacao(r.email), mensal = alvo.tipo === 'mensal';
  const nome = mensal ? 'Painel do Desempenho de ' + mesBR(alvo.ref) : 'Relatorio Diario da Operacao de ' + dataBR(alvo.ref);
  const base = { tipo: 'relatorio_nao_enviado', chave: 'relatorio:' + alvo.tipo, titulo: mensal ? 'Painel do Desempenho do mes nao enviado' : 'Relatorio Diario da Operacao nao enviado' };
  if (g === 'ok' && e === 'ok') return Object.assign(base, { resolve: true, assunto: '✅ Mauriti · ' + nome + ' enviado', corpo: 'O ' + nome + ' saiu para o grupo e por e-mail.' });
  const provado = [g, e].some((s) => s !== 'ok' && s !== 'ilegivel');
  if (!provado) return { ilegivel: true, chave: base.chave };
  const pronto = alvo.naFila || g !== 'falta' || e !== 'falta';
  const oque = !pronto ? 'nao ficou pronto' : g !== 'ok' && e !== 'ok' ? 'ficou pronto, mas nao tem envio confirmado' : g !== 'ok' ? 'saiu por e-mail, mas nao no grupo' : 'saiu no grupo, mas nao por e-mail';
  return Object.assign(base, { soSeNova: true, ids: [alvo.ref],
    assunto: '🔴 Mauriti · ' + nome + ': ' + oque,
    corpo: '<b>O ' + nome + ' ' + oque + '.</b><br><br>'
      + (pronto ? '<ul><li>Grupo: ' + TXT[g] + '</li><li>E-mail: ' + TXT[e] + '</li></ul>'
        : (mensal ? 'As tentativas vao do dia 1 ao dia 6 e ja terminaram. A causa pode ser a medicao ou o ONS sem todos os dias do mes.<br><br>'
          : 'As quatro tentativas do dia (18:30, 18:50, 19:20 e 20:30, Brasilia) ja passaram.<br><br>'))
      + 'Este aviso nao reenvia nada: e preciso ver a causa e decidir se o relatorio ainda sai. Ele fecha sozinho quando um envio for confirmado.' });
}

const descompacta = (b) => JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'));
async function leBlob(ct, nome) {   // null = 404; qualquer outro erro estoura
  const LC = require('./lib-conteiner');
  if (!LC.credencial()) throw new Error('sem credencial para ler o envio');
  try { return descompacta(await LC.conteiner(ct).getBlobClient(nome).downloadToBuffer()); }
  catch (e) { if (e.statusCode === 404 && e.code !== 'ContainerNotFound') return null; throw e; }
}
async function leFila() {
  const f = process.env.FILA_JSON ? descompacta(fs.readFileSync(process.env.FILA_JSON)) : await leBlob(CT_FILA, FILA);
  if (!f) throw new Error('a fila de envio nao existe');
  return f;
}
async function leRecibo(nome) {
  if (process.env.RECIBOS_DIR) { const a = path.join(process.env.RECIBOS_DIR, nome.replace(/\//g, '__')); return fs.existsSync(a) ? descompacta(fs.readFileSync(a)) : null; }
  return leBlob(CT_RECIBOS, nome);
}
/* a issue cujo e-mail nao saiu volta a ficar pendente: a rodada seguinte manda */
function rotulaPendente(numero, rotulo) {
  const https = require('https'), d = JSON.stringify({ labels: [rotulo] });
  return new Promise((ok, ko) => {
    const r = https.request({ host: 'api.github.com', path: '/repos/' + (process.env.GH_REPO || 'rbenergyoficial/dashboard-powerchina') + '/issues/' + numero + '/labels', method: 'POST', family: 4, timeout: 20000,
      headers: { 'User-Agent': 'aviso-diario', Authorization: 'Bearer ' + (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } },
    (x) => { x.resume(); x.on('end', () => (x.statusCode < 300 ? ok() : ko(new Error('GitHub HTTP ' + x.statusCode)))); });
    r.on('timeout', () => r.destroy(new Error('GitHub sem resposta'))); r.on('error', ko); r.write(d); r.end();
  });
}

/* A rodada. Os acessos entram por `d`, para o ensaio trocar todos. Devolve o codigo de saida. */
async function rodada(d) {
  let vermelho = 0;
  const erro = (m) => { vermelho = 1; d.erro('::error::aviso-diario: ' + m); };
  for (const alvo of alvos(await d.leFila(), d.agoraMs)) {
    const n = recibos(alvo.id), r = {};
    for (const k of ['grupo', 'email']) {
      try { r[k] = await d.leRecibo(n[k]); if (r[k] !== null && typeof (r[k] || {}).estado !== 'string') throw new Error('comprovante fora da forma'); }
      catch (e) { r[k] = undefined; erro(alvo.tipo + ' · comprovante do ' + k + ' ilegivel (' + (e.statusCode || e.message) + ')'); }
    }
    const a = decide(alvo, r);
    if (a.ilegivel) { d.log(alvo.id + ': sem veredito, nada se abre nem se fecha'); continue; }
    d.log((a.resolve ? 'saiu  ' : 'AVISA ') + alvo.id + ' · ' + a.assunto);
    if (d.seco) continue;
    const env = a.ids ? d.marcaNovos(a, await d.idsAvisados(d.tituloDe(a))) : a;
    const out = await d.alerta(env), issue = String(out.issue || ''), email = String(out.email || '-');
    if (/^FALHOU/.test(issue)) erro(a.chave + ' · issue: ' + issue);
    if (a.resolve) continue;
    if (/^enviado/.test(email) || (email === '-' && /^ja aberta #\d/.test(issue))) continue;
    erro(a.chave + ' · e-mail: ' + email);
    const m = /^(?:abriu|comentou|ja aberta) #(\d+)/.exec(issue);
    if (m) { try { await d.rotulaPendente(+m[1], d.ROT_PENDENTE); d.log('e-mail pendente na issue ' + m[1] + ': a rodada seguinte manda'); } catch (e) { erro('rotulo: ' + e.message); } }
  }
  return vermelho;
}

async function main() {
  const agoraMs = process.env.AGORA ? Date.parse(process.env.AGORA) : Date.now();
  if (!isFinite(agoraMs)) throw new Error('AGORA ilegivel');
  const seco = process.env.SECO === '1';
  const falta = ['GITHUB_TOKEN', 'AZ_MAIL_TENANT_ID', 'AZ_MAIL_CLIENT_ID', 'MAIL_DE', 'MAIL_PARA'].filter((k) => !String(process.env[k] || '').trim());
  if (!seco && falta.length) throw new Error('canal incompleto, falta ' + falta.join(', ') + ' (nada julgado)');
  const LA = require('./lib-alerta'), AM = require('./aviso-malha');
  return rodada({ agoraMs, seco, leFila, leRecibo, rotulaPendente, alerta: LA.alerta, tituloDe: LA.tituloDe, ROT_PENDENTE: LA.ROT_PENDENTE,
    marcaNovos: AM.marcaNovos, idsAvisados: AM.idsAvisados, log: (m) => console.log(m), erro: (m) => console.error(m) });
}

if (require.main === module) main().then((c) => process.exit(c)).catch((e) => { console.error('::error::aviso-diario: ' + (e && e.message ? e.message : e)); process.exit(1); });
else module.exports = { alvos, decide, situacao, rodada, diaJulgado, recibos, PRAZO_MIN, MENSAL_COBRA_DIA, MENSAL_DESDE };
