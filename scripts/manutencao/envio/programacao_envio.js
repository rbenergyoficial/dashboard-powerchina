/* cronograma-wecom (22/11/2026) · o ENVIO da programação de manutenção ao grupo do WeCom. MONTADO, NÃO PUBLICADO.
 *
 * Mesmo caminho do Boletim de Desempenho (api/src/boletim_envio.js): robô de grupo por webhook; o texto em msgtype "text" (o WeCom
 * traduz para os colegas chineses; "markdown" não oferece a tradução), cada imagem em msgtype "image" (base64 + md5, no máximo 2 MB,
 * PNG ou JPG) e cada PDF por upload_media type=file com o multipart montado à mão, depois msgtype "file" (no máximo 20 MB).
 * `multipart`, `urlUpload`, `pedidoImagem` e `ROBO` são os do boletim_envio.js, por require (nenhuma cópia).
 *
 * 🔴 SEGREDO (humano, 26/11/2026: o grupo é o "Programação O&M - SIGO"): o endereço do robô é o WECOM_ROBO_MANUTENCAO_URL, o MESMO segredo
 *    dos avisos do gestao-alertas, que só existe na configuração do Function App. Para o envio único de teste, WECOM_MANUTENCAO_TESTE_URL
 *    (robô do grupo "Teste SIGO" novo) tem precedência enquanto existir; apagá-lo depois do teste. Sem nenhum dos dois nada é enviado:
 *    este envio NUNCA cai no robô do Boletim (WECOM_ROBO_URL) nem no dos Downloads.
 * 🔴 UMA VEZ SÓ: cada envio é reservado no registro com gravação condicional antes de mandar; o que falhou fica `falhou` e não repete só.
 * 🔴 SECO É O PADRÃO: só chama o WeCom com MANUTENCAO_MODO=envio (como o GESTAO_AVISO_MODO do gestao-alertas). Como o segredo do grupo é
 *    compartilhado e pode já existir quando este lote subir, sem o modo ligado a rodada só monta, confere e registra como `seco`.
 *    MANUTENCAO_SECO=1 força o seco mesmo com o modo ligado.
 * 🔴 REENVIO só se a programação da semana MUDOU (chave dos fatos), no máximo REENVIOS_DIA por dia, das 07:00 às 19:00, até a sexta
 *    da própria semana. Sem mudança, nada vai ao grupo.
 * Horário proposto do primeiro envio: sexta-feira a partir das 16:00 de Brasília (depois da reunião de manutenção). O humano confirma. */
'use strict';
const crypto = require('crypto');
const path = require('path'), fs = require('fs');
/* `multipart`, `urlUpload`, `pedidoImagem` e `ROBO` vêm do boletim_envio.js, carregado só quando há pedido ao robô (28/11/2026): no pipeline,
   que só usa `chave` e `texto`, o boletim_envio.js não existe. No Function App ele fica AO LADO deste arquivo (api/src → src/portal). */
let _B = null;
const B = () => { if (_B) return _B;
  const lado = path.join(__dirname, 'boletim_envio.js');
  _B = require(process.env.BOLETIM_ENVIO || (fs.existsSync(lado) ? lado : path.join(__dirname, '..', '..', '..', 'api', 'src', 'boletim_envio.js')));
  return _B; };

const LIMITE_ARQ = 20 * 1024 * 1024, LIMITE_TEXTO = 2048, POR_MINUTO = 15;
const CFG = { diaSemana: 5, hora: '16:00', reenvioDe: '07:00', reenvioAte: '19:00', reenviosDia: 2 };
const NOME_ARQ = /^[A-Za-z0-9_.-]{1,120}\.(png|pdf)$/;

/* ── o relógio de Brasília ── */
const brt = (ms) => { const s = new Date(ms - 3 * 36e5).toISOString(); return { dia: s.slice(0, 10), hm: s.slice(11, 16), sem: new Date(ms - 3 * 36e5).getUTCDay() }; };
const somaDias = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* ── a chave do que a folha diz: muda quando muda ocorrência, data, situação, documento ou equipe ── */
function chave(fatos) {
  const l = fatos.map((x) => [x.c, x.ep, x.ini, x.fim, x.sit, x.doc, x.eq].join('|')).sort();
  return crypto.createHash('sha256').update(l.join('\n')).digest('hex').slice(0, 16);
}

/* ── decide: 'primeiro' | 'reenvio' | null (com o motivo) ──
   semana = [segunda, sexta] da folha; reg = o que o registro guarda dessa semana ({chave, envios:[{dia, hm}]}) ou null */
function decide({ agoraMs, semana, chaveAtual, reg, lido, cfg }) {
  const c = Object.assign({}, CFG, cfg), a = brt(agoraMs), [seg, sex] = semana;
  if (!lido) return { faz: null, motivo: 'programacao_nao_lida' };          /* sem a leitura da Programação a folha não teria equipe: não vai */
  if (a.dia > sex) return { faz: null, motivo: 'semana_passada' };
  if (!reg) {
    const sextaAntes = somaDias(seg, -3);                                   /* a sexta que antecede a semana da folha */
    if (a.dia < sextaAntes || (a.dia === sextaAntes && a.hm < c.hora)) return { faz: null, motivo: 'antes_do_horario' };
    return { faz: 'primeiro', motivo: a.dia === sextaAntes ? 'sexta_depois_da_reuniao' : 'recuperacao' };
  }
  if (reg.chave === chaveAtual) return { faz: null, motivo: 'sem_mudanca' };
  if (a.hm < c.reenvioDe || a.hm >= c.reenvioAte) return { faz: null, motivo: 'fora_do_horario' };
  if ((reg.envios || []).filter((e) => e.dia === a.dia && e.reenvio).length >= c.reenviosDia) return { faz: null, motivo: 'limite_do_dia' };
  return { faz: 'reenvio', motivo: 'programacao_mudou' };
}

/* ── a mensagem: texto simples, português e inglês na mesma mensagem ── */
const dm = (s) => s.slice(8, 10) + '/' + s.slice(5, 7);
function texto({ resumo, reenvio, mes, linguas }) {
  const r = resumo, n = (v, l) => v.toLocaleString(l), bl = [];
  const pt = () => [(reenvio ? 'ATUALIZAÇÃO · ' : '') + 'Programação de manutenção · semana de ' + dm(r.i) + ' a ' + dm(r.f) + '/' + r.f.slice(0, 4),
    n(r.ocorrencias, 'pt-BR') + ' atividades · ' + n(r.horas, 'pt-BR') + ' h de dupla',
    'Equipe: ' + r.comEquipe + ' confirmadas · ' + r.aDefinir + ' a definir · ' + r.semDocumento + ' sem documento ainda' + (r.atrasadas ? ' · ' + r.atrasadas + ' atrasadas' : ''),
    r.comDesligamento ? 'Com desligamento: ' + r.comDesligamento : '',
    'Segue a folha em imagem e em PDF' + (mes ? ', com o cronograma de ' + mes.pt : '') + '.',
    'Fonte: Cronograma de Manutenção PL-MRT-2026-0155 e Programação do SIGO Gestão.'].filter(Boolean).join('\n');
  const en = () => [(reenvio ? 'UPDATE · ' : '') + 'Maintenance schedule · week of ' + dm(r.i) + ' to ' + dm(r.f) + '/' + r.f.slice(0, 4),
    n(r.ocorrencias, 'en-US') + ' activities · ' + n(r.horas, 'en-US') + ' crew-hours',
    'Crew: ' + r.comEquipe + ' confirmed · ' + r.aDefinir + ' to be assigned · ' + r.semDocumento + ' without document yet' + (r.atrasadas ? ' · ' + r.atrasadas + ' overdue' : ''),
    r.comDesligamento ? 'With shutdown: ' + r.comDesligamento : '',
    'Sheet attached as image and PDF' + (mes ? ', with the ' + mes.en + ' schedule' : '') + '.',
    'Source: Maintenance Schedule PL-MRT-2026-0155 and the SIGO Gestão schedule.'].filter(Boolean).join('\n');
  (linguas || ['pt', 'en']).forEach((l) => bl.push(l === 'pt' ? pt() : en()));
  return bl.join('\n\n');
}
function pedidoTexto(t) {
  if (!t || Buffer.byteLength(t, 'utf8') > LIMITE_TEXTO) throw new Error('texto vazio ou acima de ' + LIMITE_TEXTO + ' bytes');
  return JSON.stringify({ msgtype: 'text', text: { content: t } });
}

/* ── manda um item: { id, texto, imagens:[{nome, buf}], arquivos:[{nome, buf}] }. TUDO é conferido antes do primeiro pedido:
      um arquivo fora do limite recusa o item inteiro, para o grupo nunca receber metade. ── */
async function manda({ robo, item, seco, posta, espera, log }) {
  const pedidos = [['texto', pedidoTexto(item.texto), 'application/json']];
  (item.imagens || []).forEach((im) => { if (!NOME_ARQ.test(im.nome)) throw new Error('nome de imagem fora do padrão: ' + im.nome); pedidos.push(['imagem ' + im.nome, B().pedidoImagem(im.buf), 'application/json']); });
  (item.arquivos || []).forEach((ar) => {
    if (!NOME_ARQ.test(ar.nome)) throw new Error('nome de arquivo fora do padrão: ' + ar.nome);
    if (ar.buf.length > LIMITE_ARQ) throw new Error('arquivo acima de 20 MB: ' + ar.nome);
    if (ar.buf.slice(0, 5).toString('latin1') !== '%PDF-') throw new Error('arquivo que não é PDF: ' + ar.nome);
    pedidos.push(['arquivo ' + ar.nome, ar, 'file']);
  });
  const passos = []; let n = 0;
  for (const [rotulo, corpo, tipo] of pedidos) {
    if (seco) { passos.push({ passo: rotulo, seco: true, bytes: tipo === 'file' ? corpo.buf.length : corpo.length }); continue; }
    let envio = corpo;
    if (tipo === 'file') {
      const mp = B().multipart(corpo.nome, corpo.buf), up = await posta(B().urlUpload(robo), mp.corpo, mp.tipo);
      if (up.status !== 200 || !up.j || up.j.errcode || !up.j.media_id) throw new Error('upload ' + corpo.nome + ': WeCom ' + up.status + ' errcode ' + (up.j && up.j.errcode));
      envio = JSON.stringify({ msgtype: 'file', file: { media_id: up.j.media_id } });
    }
    const r = await posta(robo, envio, 'application/json');
    if (r.status !== 200 || (r.j && r.j.errcode)) throw new Error(rotulo + ': WeCom ' + r.status + ' errcode ' + (r.j && r.j.errcode));
    passos.push({ passo: rotulo, ok: true }); n += 1; if (n % POR_MINUTO === 0) await espera(61000);
  }
  log && log('manutencao: ' + item.id + ' ' + (seco ? 'seco' : 'enviado') + ' em ' + passos.length + ' passo(s)');
  return passos;
}

/* ── uma rodada: decide, reserva, manda, fecha. `registro` = { le(semana), reserva(id, corpo) -> etag|false, fecha(id, corpo, etag), anota(semana, corpo) }
      `monta()` devolve o item pronto (só é chamado quando há o que mandar: gerar custa). ── */
/* seco é o padrão: só `MANUTENCAO_MODO=envio` chama o WeCom, e `MANUTENCAO_SECO=1` força o seco mesmo com o modo ligado */
const ehSeco = (env) => String((env || process.env).MANUTENCAO_MODO || '').trim() !== 'envio' || String((env || process.env).MANUTENCAO_SECO || '') === '1';

async function rodada({ agoraMs, semana, chaveAtual, lido, registro, monta, posta, espera, log, env, cfg }) {
  env = env || process.env;
  const seco = ehSeco(env);
  const teste = String(env.WECOM_MANUTENCAO_TESTE_URL || '').trim(), alvo = teste ? 'teste' : 'programacao_om';
  const robo = teste || String(env.WECOM_ROBO_MANUTENCAO_URL || '').trim();
  if (!seco && !B().ROBO.test(robo)) return { enviado: false, motivo: 'sem_robo' };
  /* o robô da manutenção nunca é o de outro envio: o "Teste SIGO" de 07/11 virou o "Reports O&M - SIGO", e o endereço dele é o WECOM_ROBO_URL */
  if (!seco && [env.WECOM_ROBO_URL, env.WECOM_DOWNLOADS_URL].some((u) => String(u || '').trim() === robo)) return { enviado: false, motivo: 'robo_de_outro_envio' };
  const reg = await registro.le(semana[0]), d = decide({ agoraMs, semana, chaveAtual, reg, lido, cfg });
  if (!d.faz) return { enviado: false, motivo: d.motivo };
  const a = brt(agoraMs), id = 'manut-' + semana[0] + '-' + chaveAtual;
  const etag = await registro.reserva(id, { id, estado: 'enviando', inicio: new Date(agoraMs).toISOString(), seco, alvo });
  if (!etag) return { enviado: false, motivo: 'ja_reservado' };
  try {
    const item = await monta(d.faz === 'reenvio');
    const passos = await manda({ robo, item: Object.assign({ id }, item), seco, posta, espera, log });
    await registro.fecha(id, { id, estado: seco ? 'seco' : 'enviado', fim: new Date(agoraMs).toISOString(), alvo, passos }, etag);
    await registro.anota(semana[0], { chave: chaveAtual, envios: ((reg && reg.envios) || []).concat([{ dia: a.dia, hm: a.hm, id, reenvio: d.faz === 'reenvio', seco, alvo }]) });
    return { enviado: true, id, tipo: d.faz, motivo: d.motivo, passos: passos.length, seco, alvo };
  } catch (e) {
    await registro.fecha(id, { id, estado: 'falhou', fim: new Date(agoraMs).toISOString(), motivo: String(e.message).slice(0, 300) }, etag);
    log && log('manutencao: ' + id + ' falhou: ' + String(e.message).slice(0, 200));
    return { enviado: false, id, motivo: 'falhou', erro: String(e.message) };
  }
}

module.exports = { chave, decide, texto, pedidoTexto, manda, rodada, ehSeco, brt, somaDias, CFG, NOME_ARQ, LIMITE_ARQ, LIMITE_TEXTO };
