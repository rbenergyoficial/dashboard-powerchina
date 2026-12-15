/* cronograma-wecom · ENSAIO. Sem rede: a Programação é DUBLÊ (duble_programacao.js) e o WeCom é DUBLÊ (duble_wecom.js).
 * 🔴 Ensaio com dublê NÃO prova a rota: não prova a leitura da Programação de verdade, o robô, o grupo, a chave nem o Function App.
 * Parte A: a base passa. Parte B: cada DEFEITO PLANTADO tem de ser reprovado, pelo motivo certo (plantio que passa = ensaio reprovado;
 * plantio que não muda nada = ensaio reprovado por vacuidade).
 *   node ensaio.js               só as contas e os SVG (rápido)
 *   node ensaio.js --com-imagem  também converte a folha da semana (PT) em PNG e PDF pelo Chrome e confere tamanho e páginas
 *   node ensaio.js --pipeline    o que roda no pipeline ANTES do produto: tudo menos a parte D (o envio ao dublê do WeCom precisa do
 *                                boletim_envio.js, que só existe na api/ do Portal; a parte D e o timer se ensaiam lá: ensaio_timer.js)
 * O "hoje" do ensaio é FIXO (sexta 27/11/2026, 16:30 de Brasília) e o cronograma é um RECORTE CONGELADO (ensaio/cai_fixo.json, o cai.json
 * de 28/11/2026 12:01, de nov/2026 a jan/2027, com o sha256 conferido): o resultado não depende do dia em que roda nem do cai.json do dia.
 * (Em 28/11 o ensaio reprovou sozinho: a referência "semana de 23/11 = 14 · 166 h" era do cai.json de 21/11 e o de 28/11 traz 13 · 164 h.)
 * Com CAI_JSON=<arquivo> o ensaio roda sobre outro cai.json; as referências de número fixo viram conta independente. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const LOTE = path.dirname(__dirname);
const P = require(path.join(LOTE, 'gerador', 'programa.js')), C = require(path.join(LOTE, 'gerador', 'conferencia.js')), R = require(path.join(LOTE, 'gerador', 'rende.js'));
const E = require(path.join(LOTE, 'envio', 'programacao_envio.js')), DP = require('./duble_programacao.js'), DW = require('./duble_wecom.js'), CT = require('./confere_texto.js');

const FIXO = !process.env.CAI_JSON, CAI = process.env.CAI_JSON || process.env.CAI_FIXO || path.join(__dirname, 'cai_fixo.json'), PIPE   /* CAI_FIXO: o mesmo recorte, vindo de outro lugar (no pipeline ele desce do contêiner privado; o sha256 é conferido do mesmo jeito) */ = process.argv.includes('--pipeline');
const SHA_FIXO = '979630acf12de5e4956368bdd43ac944d020cdba2e7524a3cd39359cd1d4231c';
const RL = require(path.join(LOTE, 'gerador', 'retrato_le.js')), RS = require(path.join(LOTE, 'gerador', 'resumo.js')), G = require(path.join(LOTE, 'gerador', 'gera.js'));
const cai = JSON.parse(fs.readFileSync(CAI, 'utf8')), logo = fs.readFileSync(path.join(LOTE, 'gerador', 'logo_intrepid.png'));
const HOJE = '2026-11-27', GERADO = '27/11/2026 16:30', ms = (dia, hm) => Date.parse(dia + 'T' + hm + ':00-03:00');
const linhas = DP.linhas(cai, '2026-11-01', '2027-01-31'), clona = (x) => JSON.parse(JSON.stringify(x));
const base = (extra) => P.gera(Object.assign({ cai, linhas, lido: true, hoje: HOJE, gerado: GERADO, logo, linguas: ['pt', 'en'], render: false, mesSempre: true, marca: 'ENSAIO' }, extra));

let nOk = 0, nPl = 0; const ruins = [];
const ok = (nome, cond, det) => { if (cond) { nOk += 1; console.log('  ok   ' + nome); } else { ruins.push(nome); console.log('  FALHOU ' + nome + (det ? ' · ' + det : '')); } };
/* o plantio é reprovado quando a conferência acusa uma falha do tipo esperado */
const plantio = (nome, falhas, tipo) => { const pegou = falhas.filter((f) => f.includes(' · ' + tipo + ':'));
  if (pegou.length) { nPl += 1; console.log('  ok   plantio reprovado · ' + nome + ' · ' + pegou[0].slice(0, 150)); } else { ruins.push('plantio ' + nome); console.log('  FALHOU plantio NÃO reprovado · ' + nome + ' · falhas: ' + (falhas.join(' | ').slice(0, 200) || 'nenhuma')); } };

(async () => {
  console.log('cai.json gerado em ' + cai.gerado + ' · ' + cai.atividades.length + ' atividades · ' + cai.ocorrencias.length + ' ocorrências · hoje do ensaio ' + HOJE);

  if (FIXO) ok('o recorte congelado do cronograma é o conferido (sha256 ' + SHA_FIXO.slice(0, 12) + '…)', require('crypto').createHash('sha256').update(fs.readFileSync(CAI)).digest('hex') === SHA_FIXO);
  console.log('A · a base' + (PIPE ? ' (modo pipeline: sem a parte D)' : ''));
  const b = base(), sPt = b.linguas.pt.semana.folha, sEn = b.linguas.en.semana.folha, mPt = b.linguas.pt.mes.folha;
  ok('semana seguinte a 27/11 é 30/11 a 04/12 e o mês que acompanha é dez/2026', b.plano.semana.join() === '2026-11-30,2026-12-04' && b.plano.mes === '2026-12', JSON.stringify(b.plano));
  ok('as quatro folhas conferem (semana e mês, PT e EN)', b.falhas.length === 0, b.falhas.join(' | ').slice(0, 300));
  const esp = C.esperado(cai, '2026-11-30', '2026-12-04'), rs = P.resumo(sPt);
  ok('semana: ' + rs.ocorrencias + ' ocorrências e ' + rs.horas + ' h de dupla = conta independente sobre o cai.json', rs.ocorrencias === esp.length && rs.horas === Math.round(esp.reduce((t, x) => t + x.horas, 0)), esp.length + ' · ' + esp.reduce((t, x) => t + x.horas, 0));
  if (FIXO) ok('no recorte congelado a semana de 30/11 tem 13 ocorrências e 144 h de dupla (143,67)', rs.ocorrencias === 13 && rs.horas === 144 && Math.abs(esp.reduce((t, x) => t + x.horas, 0) - 143.6667) < 0.001, JSON.stringify(rs));
  const ref = P.gera({ cai, linhas, lido: true, hoje: '2026-11-22', gerado: GERADO, logo, linguas: ['pt'], render: false }), rr = P.resumo(ref.linguas.pt.semana.folha);
  const e23 = C.esperado(cai, '2026-11-23', '2026-11-27');
  ok('semana de 23/11 (hoje = 22/11, sem mês junto): ' + rr.ocorrencias + ' ocorrências e ' + rr.horas + ' h = conta independente' + (FIXO ? ' = 13 e 164 h do recorte congelado' : ''),
    rr.ocorrencias === e23.length && rr.horas === Math.round(e23.reduce((t, x) => t + x.horas, 0)) && ref.plano.mes === null && (!FIXO || (rr.ocorrencias === 13 && rr.horas === 164)), JSON.stringify(rr));
  const nLn = (f) => (f.gantt.concat(f.lista).join('').match(/data-ln="1"/g) || []).length, pag = (f) => f.gantt.length + f.lista.length;
  ok('semana: gráfico de segunda a sexta + lista de equipes (' + nLn(sPt) + ' linhas); inglês com os mesmos números', nLn(sPt) === rs.ocorrencias && nLn(sEn) === rs.ocorrencias && JSON.stringify(P.resumo(sEn)) === JSON.stringify(rs));
  ok('a folha enche a página antes de quebrar: a lista começa na página do gráfico (PT ' + pag(sPt) + ' página(s), EN ' + pag(sEn) + ')', /data-ln="1"/.test(sPt.gantt[sPt.gantt.length - 1]) && /data-ln="1"/.test(sEn.gantt[sEn.gantt.length - 1]));
  ok('mês de dezembro: ' + mPt.fatos.length + ' ocorrências, sem lista', mPt.lista.length === 0 && nLn(mPt) === 0 && mPt.fatos.length === C.esperado(cai, '2026-12-01', '2026-12-31').length);
  ok('nomes só onde a linha traz equipe_nomes (' + rs.comNomes + ' de ' + rs.ocorrencias + ')', rs.comNomes > 0 && rs.comNomes < rs.comEquipe);
  /* como a rota devolve HOJE (sem equipe_nomes): nenhum nome na folha, só "equipe confirmada" / "equipe a definir" */
  const semNomes = linhas.map((l) => { const x = clona(l); delete x.equipe_nomes; delete x.responsavel_nome; delete x.empresa_nome; delete x.sugestao; return x; });
  const bn = base({ linhas: semNomes, linguas: ['pt'] }), svgN = bn.linguas.pt.semana.folha.gantt.concat(bn.linguas.pt.semana.folha.lista).join('');
  ok('rota sem os nomes: a folha confere, diz "equipe confirmada" e não traz nome de pessoa', bn.falhas.length === 0 && />equipe confirmada</.test(svgN) && !/Ensaio|E\. \+/.test(svgN), bn.falhas.join(' | ').slice(0, 200));
  const bl = base({ lido: false, linguas: ['pt'] }), rl = P.resumo(bl.linguas.pt.semana.folha);
  ok('Programação não lida: a folha diz "não lida" em tudo e não mostra equipe', bl.falhas.length === 0 && rl.naoLida === rl.ocorrencias && rl.comNomes === 0, JSON.stringify(rl));

  console.log('B · defeitos plantados na folha');
  plantio('semana errada (a corrente no lugar da seguinte)', base({ planeja: () => ({ semana: ['2026-11-23', '2026-11-27'], mes: null }) }).falhas, 'semana');
  const sete = base({ opcoes: { sem: { seteDias: true } } }).falhas;
  plantio('fim de semana na folha (janela de sete dias)', sete, 'semana'); plantio('fim de semana na folha (sábado e domingo no eixo)', sete, 'eixo');
  const feriadoDez = (cai.dias_sem_programacao || []).filter((x) => x.dia.slice(0, 7) === '2026-12' && [1, 2, 3, 4, 5].includes(new Date(x.dia + 'T00:00:00Z').getUTCDay()));
  ok('há feriado em dia de semana em dez/2026 para o plantio seguinte (' + feriadoDez.map((x) => x.dia).join(', ') + ')', feriadoDez.length > 0);
  plantio('feriado tratado como dia útil', base({ caiDoGerador: Object.assign({}, cai, { dias_sem_programacao: [] }) }).falhas, 'sombra');
  const caiSab = clona(cai), alvo = caiSab.ocorrencias.find((o) => o.inicio >= '2026-11-30' && o.fim <= '2026-12-04'); alvo.fim = '2026-12-05';
  plantio('ocorrência que termina no sábado', base({ cai: caiSab }).falhas, 'dia');
  const comNome = linhas.filter((l) => l.inicio >= '2026-11-30' && l.inicio <= '2026-12-04' && l.equipe_nomes), a1 = comNome[0], a2 = comNome.find((l) => l.equipe_nomes.join() !== a1.equipe_nomes.join());
  ok('há duas duplas diferentes na semana para o plantio seguinte', !!(a1 && a2));
  const trocadas = linhas.map((l) => l === a1 ? Object.assign(clona(l), { equipe_nomes: a2.equipe_nomes }) : l === a2 ? Object.assign(clona(l), { equipe_nomes: a1.equipe_nomes }) : l);
  plantio('equipe trocada entre duas atividades', base({ linhasDoGerador: trocadas }).falhas, 'equipe');
  const inventa = linhas.map((l) => (l.programa === 'confirmado' && !l.equipe_nomes) ? Object.assign(clona(l), { equipe_nomes: ['Nome Inventado', 'Outro Inventado'] }) : l);
  plantio('nome inventado onde a rota só diz "confirmado"', base({ linhasDoGerador: inventa }).falhas, 'equipe');
  plantio('documento de outra linha', base({ linhasDoGerador: linhas.map((l) => l === a1 ? Object.assign(clona(l), { raiz_codigo: 'OS-ES-MRT-2026-9999' }) : l) }).falhas, 'doc');
  const caiMenos = Object.assign({}, cai, { ocorrencias: cai.ocorrencias.filter((o, k) => k !== esp[0].oi) });
  const fm = base({ caiDoGerador: caiMenos, linhasDoGerador: linhas }).falhas; plantio('ocorrência que some da folha', fm, 'ocorr'); plantio('contagem e horas por usina', fm, 'grupo');
  plantio('meia folha em branco (a lista só na página seguinte)', base({ opcoes: { sem: { listaEmPaginaNova: true } } }).falhas, 'pagina');
  plantio('coluna estreita na lista (texto invade a coluna seguinte)', base({ linguas: ['en'], opcoes: { sem: { C: [0, 135, 212, 280, 575, 820, 1090, 1235], CW: [129, 500, 62, 289, 239, 264, 139, 263] } } }).falhas, 'coluna');
  plantio('folha inglesa com os textos em português', base({ linguas: ['en'], opcoes: { monta: { crtArquivo: 'crt_pt.js' } } }).falhas, 'lingua');

  console.log('C · a mensagem e a decisão do envio');
  const mes = { pt: 'dezembro de 2026', en: 'December 2026' }, txt = E.texto({ resumo: rs, mes });
  /* cronograma-wecom-minimal (04/12/2026): o texto no formato aprovado (markdown em português; sem a fonte e sem a frase da folha), conferido
     pelo confere_texto.js, que tira o esperado do resumo sem olhar o gerador do texto */
  { const f0 = CT.confere(txt, rs); ok('texto no formato aprovado (markdown em português, ' + rs.ocorrencias + ' atividades da folha), em ' + Buffer.byteLength(txt, 'utf8') + ' bytes (limite 4096)', f0.length === 0, f0.join(' | ')); }
  const R0 = { i: '2026-12-07', f: '2026-12-11', ocorrencias: 9, horas: 96, comEquipe: 9, aDefinir: 0, semDocumento: 0, naoLida: 0, atrasadas: 0, canceladas: 0, comDesligamento: 0 };
  [['semana toda confirmada', R0], ['uma atividade só, confirmada', Object.assign({}, R0, { ocorrencias: 1, horas: 8, comEquipe: 1 })],
    ['semana que vira o mês e o ano, com desligamento e cancelada', Object.assign({}, R0, { i: '2026-12-28', f: '2027-01-01', comEquipe: 6, aDefinir: 1, canceladas: 2, comDesligamento: 3 })],
    ['uma atrasada e nada a definir (reenvio)', Object.assign({}, R0, { comEquipe: 5, semDocumento: 3, atrasadas: 1 }), true], ['duas atrasadas', Object.assign({}, R0, { comEquipe: 4, aDefinir: 3, atrasadas: 2 })],
    ['semana sem atividade', Object.assign({}, R0, { ocorrencias: 0, horas: 0, comEquipe: 0 })], ['mil atividades (número com milhar)', Object.assign({}, R0, { ocorrencias: 1200, horas: 9600, comEquipe: 1000, aDefinir: 200 })]]
    .forEach(([nome, r, re]) => { const t = E.texto({ resumo: r, mes, reenvio: !!re }), f = CT.confere(t, r, { reenvio: !!re }); ok('formato · ' + nome, f.length === 0, f.join(' | ')); });
  ok('o pedido é msgtype "markdown" com o texto inteiro; 4096 bytes passam, 4097 são recusados', JSON.parse(E.pedidoTexto(txt)).msgtype === 'markdown' && JSON.parse(E.pedidoTexto(txt)).markdown.content === txt
    && !!E.pedidoTexto('x'.repeat(4096)) && (() => { try { E.pedidoTexto('x'.repeat(4097)); return false; } catch (e) { return true; } })());
  /* plantios no TEXTO: cada defeito do formato antigo ou do que o humano tirou tem de ser acusado pela conferência, pelo motivo certo */
  plantio('texto do ar (antes do lote: texto simples PT + EN)', CT.confere((() => { const v = path.join(LOTE, 'Old', '20261204_antes_minimal', 'envio', 'programacao_envio.js');
    return fs.existsSync(v) ? require(v).texto({ resumo: rs, mes }) : 'Programação de manutenção · semana de 30/11 a 04/12/2026'; })(), rs), 'titulo');
  plantio('a fonte de volta', CT.confere(txt.replace('[Abrir', 'Fonte: Cronograma de Manutenção PL-MRT-2026-0155.\n[Abrir'), rs), 'lingua');
  plantio('a frase da folha anexa de volta', CT.confere(txt.replace('[Abrir', '<font color="comment">Segue a folha em imagem e em PDF.</font>\n[Abrir'), rs), 'lingua');
  plantio('o bloco em inglês de volta', CT.confere(txt + '\n\nMaintenance schedule · week of 30/11 to 04/12', rs), 'lingua');
  plantio('contagem zero que aparece', CT.confere(txt.replace('\n\n[Abrir', '\n> <font color="warning">0 atrasadas</font>\n\n[Abrir'), rs), 'estado');
  plantio('equipe confirmada em laranja', CT.confere(txt.replace('<font color="info">', '<font color="warning">'), rs), 'cor');
  plantio('sem o link da Programação', CT.confere(txt.split('\n').slice(0, -1).join('\n'), rs), 'acao');
  plantio('"Perna" no texto', CT.confere(txt.replace('com a equipe a definir', 'com a equipe a definir (Perna 1/4)'), rs), 'estado');
  plantio('reenvio sem a marca "atualizada"', CT.confere(txt, rs, { reenvio: true }), 'titulo');
  plantio('acima de 4096 bytes', CT.confere(txt.replace('[Abrir', 'x'.repeat(4100) + '\n[Abrir'), rs), 'bytes');
  const k0 = E.chave(sPt.fatos), fTroca = base({ linhas: trocadas, linguas: ['pt'] }).linguas.pt.semana.folha.fatos, k1 = E.chave(fTroca);
  ok('a chave do reenvio (tirada da folha em português) muda quando a equipe muda e não muda sem mudança', k0 !== k1 && k0 === E.chave(base({ linguas: ['pt'] }).linguas.pt.semana.folha.fatos));
  { const cega = (f) => E.chave(f.map((x) => Object.assign({}, x, { eq: '' }))); if (cega(sPt.fatos) === cega(fTroca)) { nPl += 1; console.log('  ok   plantio reprovado · chave que ignora a equipe não vê a troca (o critério acima a reprovaria)'); } else ruins.push('plantio chave cega'); }
  const sem = ['2026-11-30', '2026-12-04'], dec = (dia, hm, reg, k, lido) => E.decide({ agoraMs: ms(dia, hm), semana: sem, chaveAtual: k || k0, reg, lido: lido !== false });
  ok('sexta 15:00: ainda não', dec('2026-11-27', '15:00', null).motivo === 'antes_do_horario');
  ok('quinta: ainda não', dec('2026-11-26', '18:00', null).motivo === 'antes_do_horario');
  ok('sexta 16:30: primeiro envio', dec('2026-11-27', '16:30', null).faz === 'primeiro');
  ok('sábado, sem envio na sexta: recupera', dec('2026-11-28', '09:00', null).motivo === 'recuperacao');
  const reg = { chave: k0, envios: [{ dia: '2026-11-27', hm: '16:30' }] };
  ok('já enviado e nada mudou: nada vai ao grupo', dec('2026-11-30', '09:00', reg).motivo === 'sem_mudanca');
  ok('mudou na segunda 09:00: reenvio', dec('2026-11-30', '09:00', reg, k1).faz === 'reenvio');
  ok('mudou às 20:00: fora do horário', dec('2026-11-30', '20:00', reg, k1).motivo === 'fora_do_horario');
  ok('terceira mudança no mesmo dia: limite', dec('2026-11-30', '15:00', { chave: k0, envios: [{ dia: '2026-11-30', reenvio: true }, { dia: '2026-11-30', reenvio: true }] }, k1).motivo === 'limite_do_dia');
  ok('semana que já passou: nada', dec('2026-12-05', '09:00', reg, k1).motivo === 'semana_passada');
  ok('Programação não lida: não envia', dec('2026-11-27', '16:30', null, k0, false).motivo === 'programacao_nao_lida');

  if (!PIPE) {
  console.log('D · o envio no dublê do WeCom');
  const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]), pdf = (n) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(n, 32), Buffer.from('\n%%EOF')]);
  const item = (im, ar) => async (reenvio) => ({ texto: E.texto({ resumo: rs, mes, reenvio }), imagens: [{ nome: 'Cronograma_Manutencao_semana_2026-11-30.png', buf: png(im || 400000) }], arquivos: [{ nome: 'Cronograma_Manutencao_semana_2026-11-30.pdf', buf: pdf(ar || 300000) }] });
  const roda = (W, G, dia, hm, k, monta, env) => E.rodada({ agoraMs: ms(dia, hm), semana: sem, chaveAtual: k, lido: true, registro: G, monta: monta || item(), posta: W.posta, espera: async () => {}, env: env || { WECOM_ROBO_MANUTENCAO_URL: DW.ROBO, MANUTENCAO_MODO: 'envio' } });
  let W = DW.cria(), G = DW.registro();
  const r1 = await roda(W, G, '2026-11-27', '16:30', k0);
  ok('primeiro envio: texto (markdown), imagem e arquivo, nesta ordem', r1.enviado && W.mensagens.map((m) => m.tipo).join() === 'markdown,image,file' && W.uploads.length === 1 && W.recusas.length === 0, JSON.stringify(r1) + ' ' + W.recusas.join());
  const r2 = await roda(W, G, '2026-11-27', '17:00', k0);
  ok('segunda rodada sem mudança: nenhuma mensagem nova', !r2.enviado && r2.motivo === 'sem_mudanca' && W.mensagens.length === 3);
  const r3 = await roda(W, G, '2026-11-30', '09:00', k1);
  ok('programação mudou: reenvio marcado "· atualizada" no título, no formato aprovado', r3.enviado && r3.tipo === 'reenvio' && W.mensagens.length === 6 && W.mensagens[3].tipo === 'markdown' && CT.confere(W.mensagens[3].texto, rs, { reenvio: true }).length === 0);
  ok('o registro guarda cada envio e o estado, sem o endereço do robô', G.blobs.size === 2 && [...G.blobs.values()].every((x) => x.corpo.estado === 'enviado') && !JSON.stringify([...G.blobs.values(), ...G.semanas.values()]).includes(DW.CHAVE));
  W = DW.cria(); G = DW.registro();
  const r4 = await roda(W, G, '2026-11-27', '16:30', k0, item(2 * 1024 * 1024 + 1));
  ok('imagem acima de 2 MB: recusada antes do primeiro pedido, nada vai ao grupo', !r4.enviado && r4.motivo === 'falhou' && /2 MB/.test(r4.erro) && W.mensagens.length === 0 && W.uploads.length === 0, JSON.stringify(r4));
  W = DW.cria(); G = DW.registro();
  const r5 = await roda(W, G, '2026-11-27', '16:30', k0, item(0, 20 * 1024 * 1024 + 1));
  ok('PDF acima de 20 MB: recusado antes do primeiro pedido, nada vai ao grupo', !r5.enviado && /20 MB/.test(r5.erro) && W.mensagens.length === 0 && W.uploads.length === 0, JSON.stringify(r5).slice(0, 200));
  ok('o item que falhou não se repete sozinho', (await roda(W, G, '2026-11-27', '16:40', k0)).motivo === 'ja_reservado' && W.mensagens.length === 0);
  { const big = png(2 * 1024 * 1024 + 1), cr = require('crypto'), d = await W.posta(DW.ROBO, JSON.stringify({ msgtype: 'image', image: { base64: big.toString('base64'), md5: cr.createHash('md5').update(big).digest('hex') } }), 'application/json');
    if (d.j.errcode) { nPl += 1; console.log('  ok   plantio reprovado · sem a guarda, o dublê do robô recusa a imagem acima de 2 MB (errcode ' + d.j.errcode + ' do dublê)'); } else ruins.push('plantio imagem grande direto no dublê'); }
  W = DW.cria(); G = DW.registro();
  ok('sem o endereço do robô da manutenção: nada enviado (não cai no robô do Boletim)', (await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_ROBO_URL: DW.ROBO, MANUTENCAO_MODO: 'envio' })).motivo === 'sem_robo' && W.mensagens.length === 0);
  ok('endereço igual ao do robô do Boletim (ou ao dos Downloads): recusado, nada vai ao grupo', (await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_ROBO_MANUTENCAO_URL: DW.ROBO, MANUTENCAO_MODO: 'envio', WECOM_ROBO_URL: DW.ROBO })).motivo === 'robo_de_outro_envio'
    && (await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_MANUTENCAO_TESTE_URL: DW.ROBO, MANUTENCAO_MODO: 'envio', WECOM_DOWNLOADS_URL: DW.ROBO + ' ' })).motivo === 'robo_de_outro_envio' && W.mensagens.length === 0 && G.blobs.size === 0);
  const r6 = await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_ROBO_MANUTENCAO_URL: DW.ROBO, MANUTENCAO_MODO: 'envio', MANUTENCAO_SECO: '1' });
  ok('modo seco: confere e registra, sem chamar o WeCom', r6.enviado && r6.seco && W.mensagens.length === 0 && [...G.blobs.values()][0].corpo.estado === 'seco');
  /* 26/11/2026: grupo = "Programação O&M - SIGO" (segredo WECOM_ROBO_MANUTENCAO_URL, o mesmo do gestao-alertas); seco é o padrão */
  const OUTRO = DW.ROBO.replace(DW.CHAVE, 'outro000-0000-4000-8000-000000000000');
  W = DW.cria(); G = DW.registro();
  const r7 = await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_ROBO_MANUTENCAO_URL: DW.ROBO });
  ok('segredo do grupo presente mas sem MANUTENCAO_MODO=envio: só seco, nada vai ao grupo', r7.enviado && r7.seco && W.mensagens.length === 0 && W.uploads.length === 0, JSON.stringify(r7));
  W = DW.cria(); G = DW.registro();
  const r8 = await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_MANUTENCAO_TESTE_URL: DW.ROBO, WECOM_ROBO_MANUTENCAO_URL: OUTRO, MANUTENCAO_MODO: 'envio' });
  ok('robô de teste presente: vai ao Teste SIGO, e não ao grupo da O&M; o registro diz o alvo, sem o endereço', r8.enviado && !r8.seco && r8.alvo === 'teste' && W.mensagens.length === 3 && W.recusas.length === 0
    && [...G.blobs.values()][0].corpo.alvo === 'teste' && !JSON.stringify([...G.blobs.values(), ...G.semanas.values()]).includes('webhook'), JSON.stringify(r8).slice(0, 200));
  W = DW.cria(); G = DW.registro();
  const r9 = await roda(W, G, '2026-11-27', '16:30', k0, null, { WECOM_ROBO_MANUTENCAO_URL: OUTRO, MANUTENCAO_MODO: 'envio' });
  if (!r9.enviado && W.recusas.length && /9001/.test(W.recusas[0])) { nPl += 1; console.log('  ok   plantio reprovado · sem o robô de teste, o envio vai ao segredo do grupo (o dublê, que só conhece a chave do ensaio, recusa o outro endereço)'); } else ruins.push('plantio alvo do grupo O&M');

  }   /* fim da parte D (fora do modo pipeline) */

  console.log('F · o que o pipeline gera, quando, e com qual leitura da Programação (28/11/2026)');
  const al = (dia, hm) => P.alvos(ms(dia, hm)).map((a) => a.tipo + ':' + a.semana + ':' + a.ref).join(' ');
  ok('quarta: só a semana corrente (referência do plano = a sexta anterior)', al('2026-11-25', '10:00') === 'corrente:2026-11-23:2026-11-20', al('2026-11-25', '10:00'));
  ok('sexta 15:59: ainda só a corrente (a folha da semana seguinte não nasce antes do fim da reunião)', al('2026-11-27', '15:59') === 'corrente:2026-11-23:2026-11-20', al('2026-11-27', '15:59'));
  ok('sexta 16:00: a corrente e a seguinte', al('2026-11-27', '16:00') === 'corrente:2026-11-23:2026-11-20 seguinte:2026-11-30:2026-11-27', al('2026-11-27', '16:00'));
  ok('sábado e domingo: só a seguinte', al('2026-11-28', '09:00') === 'seguinte:2026-11-30:2026-11-28' && al('2026-11-29', '20:00') === 'seguinte:2026-11-30:2026-11-29', al('2026-11-28', '09:00'));
  ok('segunda: a corrente é a semana que começa hoje', al('2026-11-30', '07:10') === 'corrente:2026-11-30:2026-11-27', al('2026-11-30', '07:10'));
  /* a folha da semana CORRENTE (reenvio): o plano sai da referência (a sexta anterior) e o que está atrasado sai do dia real */
  const cor = base({ hoje: '2026-12-04', ref: '2026-11-27', linguas: ['pt'] }), rc = P.resumo(cor.linguas.pt.semana.folha);
  ok('semana corrente (hoje = sex 04/12, referência 27/11): a folha confere, cobre 30/11 a 04/12 e marca ' + rc.atrasadas + ' atrasada(s) pelo dia real (em 27/11 eram ' + rs.atrasadas + ')',
    cor.falhas.length === 0 && cor.plano.semana.join() === '2026-11-30,2026-12-04' && rc.ocorrencias === rs.ocorrencias && rc.atrasadas > 0 && rs.atrasadas === 0, cor.falhas.join(' | ').slice(0, 200) + JSON.stringify(rc));
  plantio('rodada da semana corrente que gera a semana errada', base({ hoje: '2026-12-01', ref: '2026-11-27', linguas: ['pt'], planeja: () => ({ semana: ['2026-12-07', '2026-12-11'], mes: null }) }).falhas, 'semana');
  plantio('rodada da semana corrente sem a referência (o plano sairia do dia real)', P.gera({ cai, linhas, lido: true, hoje: '2026-12-01', gerado: GERADO, logo, linguas: ['pt'], render: false, planeja: () => ({ semana: ['2026-11-30', '2026-12-04'], mes: null }) }).falhas, 'semana');
  /* o retrato da Programação: só serve o que o servidor grava, e fresco */
  const doRetrato = linhas.map((l) => { const x = {}; RL.CAMPOS.forEach((k) => { if (l[k] != null) x[k] = l[k]; }); return x; });
  const retr = (quando, extra, lin) => JSON.stringify(Object.assign({ versao: 1, gerado_em: new Date(quando).toISOString(), ms: quando, hoje: HOJE, de: '2026-11-20', ate: '2027-01-11', nomes_omitidos: 0, linhas: lin || doRetrato }, extra || {}));
  const le = (txt, dia, hm) => RL.le(txt, ms(dia, hm)), sx = ms('2026-11-27', '16:05');
  const l1 = le(retr(sx), '2026-11-27', '16:30');
  ok('retrato gravado na sexta 16:05 e lido 16:30: serve, com as ' + doRetrato.length + ' linhas', l1.lido && l1.linhas.length === doRetrato.length && l1.motivo === 'ok');
  ok('gravado na sexta 06:51: serve na sexta à tarde, no sábado e até a segunda 07:15 (tolerância do timer)', le(retr(ms('2026-11-27', '06:51')), '2026-11-27', '16:30').lido && le(retr(ms('2026-11-27', '06:51')), '2026-11-28', '10:00').lido && le(retr(ms('2026-11-27', '06:51')), '2026-11-30', '07:15').lido);
  ok('retrato de quinta lido na sexta à tarde: VELHO, a Programação conta como não lida e nenhuma linha passa', (() => { const r = le(retr(ms('2026-11-26', '18:00')), '2026-11-27', '16:30'); return !r.lido && r.motivo === 'velho' && r.linhas.length === 0; })());
  ok('retrato de sexta lido na segunda 07:25 e 08:05 (a gravação das 06:50 de segunda não veio): VELHO', le(retr(ms('2026-11-27', '17:00')), '2026-11-30', '07:25').motivo === 'velho' && le(retr(ms('2026-11-27', '17:00')), '2026-11-30', '08:05').motivo === 'velho');
  /* manutencao-retrato-0650 (15/12/2026): o timer do servidor grava às 06:50 desde 09/12; o leitor das 07:30 dava VELHO a toda rodada de dia útil */
  ok('a hora agendada do leitor é a do timer do servidor (06:50 de Brasília)', RL.HORA === '06:50', RL.HORA);
  { const real = retr(ms('2026-12-15', '06:50')), r = le(real, '2026-12-15', '08:13');
    ok('gravado pelo timer às 06:50 de terça e lido às 08:13 (a rodada de 15/12): serve', r.lido && r.motivo === 'ok', r.motivo);
    ok('o mesmo retrato segue servindo às 21:13 de terça e às 05:40 de quarta, antes do timer seguinte', le(real, '2026-12-15', '21:13').lido && le(real, '2026-12-16', '05:40').lido);
    if (!RL.le(real, ms('2026-12-15', '08:13'), '07:30').lido) { nPl += 1; console.log('  ok   plantio reprovado · o leitor das 07:30 acha VELHO o retrato das 06:50 (o vermelho de 14 e 15/12)'); } else ruins.push('plantio leitor das 07:30');
    ok('o retrato de segunda lido na terça depois do timer: VELHO (a hora nova não afrouxa a idade)', le(retr(ms('2026-12-14', '06:50')), '2026-12-15', '08:13').motivo === 'velho'); }
  ok('retrato com "@" (e-mail), com campo de fora, de outra versão, ilegível, ausente ou com hora no futuro: não serve',
    le(retr(sx, {}, doRetrato.concat([{ atividade: 'X', equipe_nomes: ['alguem@exemplo.invalid'] }])), '2026-11-27', '16:30').motivo === 'com_email'
    && le(retr(sx, {}, doRetrato.concat([{ atividade: 'X', sugestao: { pessoas: [] } }])), '2026-11-27', '16:30').motivo === 'campo_fora'
    && le(retr(sx, { versao: 2 }), '2026-11-27', '16:30').motivo === 'formato' && le('{não é json', '2026-11-27', '16:30').motivo === 'ilegivel' && le(null, '2026-11-27', '16:30').motivo === 'ausente'
    && le(retr(ms('2026-11-27', '18:00')), '2026-11-27', '16:30').motivo === 'velho');
  { const v = retr(ms('2026-11-26', '18:00')); if (RL.le(v, ms('2026-11-26', '18:05')).lido && !le(v, '2026-11-27', '16:30').lido) { nPl += 1; console.log('  ok   plantio reprovado · leitor que não olha a idade aceitaria o retrato de quinta (o critério acima o reprova)'); } else ruins.push('plantio retrato velho'); }
  const velho = le(retr(ms('2026-11-26', '18:00')), '2026-11-27', '16:30'), bv = base({ linhas: velho.linhas, lido: velho.lido, linguas: ['pt'] }), rv = P.resumo(bv.linguas.pt.semana.folha);
  ok('com o retrato velho a folha diz "não lida" em tudo e a decisão do envio é não enviar', bv.falhas.length === 0 && rv.naoLida === rv.ocorrencias && rv.comNomes === 0
    && E.decide({ agoraMs: ms('2026-11-27', '16:30'), semana: sem, chaveAtual: E.chave(bv.linguas.pt.semana.folha.fatos), reg: null, lido: velho.lido }).motivo === 'programacao_nao_lida');
  /* o resumo que acompanha os arquivos */
  { const falsos = new Map(), r2 = base(), fz = (nome, b) => { falsos.set(nome, b); return nome; };
    Object.keys(r2.linguas).forEach((lg) => ['semana', 'mes'].forEach((q) => { const y = r2.linguas[lg][q]; y.png = y.folha.gantt.concat(y.folha.lista).map((_, n) => ({ arquivo: fz(y.folha.nome + '_p' + (n + 1) + '.png', Buffer.from('png ' + lg + q + n)) })); y.pdf = { arquivo: fz(y.folha.nome + '.pdf', Buffer.from('%PDF- ' + lg + q)) }; }));
    const rsm = RS.monta({ r: r2, lido: true, gerado: GERADO, geradoMs: ms(HOJE, '16:30'), retrato: l1, cai, tipo: 'seguinte', le: (f) => falsos.get(f) }), cr = require('crypto');
    ok('resumo: a semana, os números da mensagem e a chave são os da folha em português', rsm.semana.join() === '2026-11-30,2026-12-04' && JSON.stringify(rsm.resumo) === JSON.stringify(rs) && rsm.chave === k0 && E.chave(rsm.fatos) === k0 && rsm.lido === true && rsm.versao === 1);
    ok('resumo: ' + rsm.arquivos_semana.imagens.length + ' imagens e ' + rsm.arquivos_semana.arquivos.length + ' PDF da semana (PT antes de EN), o mês à parte (' + rsm.mes.pt + ' / ' + rsm.mes.en + '), cada arquivo com bytes e sha256',
      rsm.arquivos_semana.imagens.length === pag(sPt) + pag(sEn) && /^Cronograma_Manutencao_semana_/.test(rsm.arquivos_semana.imagens[0]) && /^Maintenance_Schedule_week_/.test(rsm.arquivos_semana.imagens[pag(sPt)])
      && rsm.arquivos_semana.arquivos.length === 2 && rsm.mes.pt === 'dezembro de 2026' && rsm.mes.en === 'December 2026' && rsm.mes.arquivos.length === 2
      && [...falsos.keys()].every((n) => rsm.arquivos[n] && rsm.arquivos[n].bytes === falsos.get(n).length && rsm.arquivos[n].sha256 === cr.createHash('sha256').update(falsos.get(n)).digest('hex')) && Object.keys(rsm.arquivos).length === falsos.size);
    ok('resumo: não leva e-mail nem campo além dos da chave em cada fato', !JSON.stringify(rsm).includes('@') && rsm.fatos.every((x) => Object.keys(x).join() === RS.FATO.join())); }

  if (process.argv.includes('--com-imagem')) {
    console.log('E · a conversão pelo Chrome (folha da semana, PT)');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cronwecom-ensaio-'));
    try {
      const svgs = sPt.gantt.concat(sPt.lista), ps = R.png(svgs, tmp, sPt.nome, sPt.W, sPt.H), pf = R.pdf(svgs, tmp, sPt.nome);
      ok('PNG: ' + ps.length + ' de ' + ps.map((x) => x.largura + '×' + x.altura + ' ' + Math.round(x.bytes / 1024) + ' KB').join(', ') + ' (limite 2 MB)', ps.length === svgs.length && ps.every((x) => x.bytes <= R.LIMITE_IMG && x.largura === 3200 && x.altura === 2262));
      ok('PDF: ' + pf.paginas + ' página(s), ' + Math.round(pf.bytes / 1024) + ' KB (limite 20 MB)', pf.paginas === svgs.length && pf.bytes <= R.LIMITE_ARQ);
      const b0 = fs.readFileSync(pf.arquivo), r = R.conferePdf(Buffer.concat([b0.slice(0, 9), Buffer.alloc(20 * 1024 * 1024, 32), b0.slice(9)]), svgs.length);
      if (/20 MB/.test(r)) { nPl += 1; console.log('  ok   plantio reprovado · PDF acima do limite: ' + r); } else ruins.push('plantio PDF grande');
      const r9 = R.conferePdf(fs.readFileSync(pf.arquivo), svgs.length + 1);
      if (r9) { nPl += 1; console.log('  ok   plantio reprovado · página faltando no PDF: ' + r9); } else ruins.push('plantio página faltando');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    console.log('G · a pasta que o pipeline sobe (semana seguinte, PT e EN, com o mês), pelo Chrome');
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cronwecom-pasta-'));
    try {
      const o = G.pasta({ cai, linhas, lido: true, hoje: HOJE, gerado: GERADO, geradoMs: ms(HOJE, '16:30'), saida: tmp2, marca: { pt: 'ENSAIO', en: 'TEST' }, retrato: { ms: ms(HOJE, '16:05'), motivo: 'ok' }, tipo: 'seguinte', progNome: 'dublê' });
      const cr = require('crypto'), j = o.falhas ? null : JSON.parse(fs.readFileSync(path.join(tmp2, 'resumo.json'), 'utf8')), nomes = j ? Object.keys(j.arquivos) : [];
      ok('a pasta sai com ' + nomes.length + ' arquivo(s), conferencia.txt e resumo.json; o sha256 e o tamanho de cada arquivo no resumo são os do disco', !!j && nomes.length === 12
        && nomes.every((n) => { const b = fs.readFileSync(path.join(tmp2, n)); return b.length === j.arquivos[n].bytes && cr.createHash('sha256').update(b).digest('hex') === j.arquivos[n].sha256; }) && fs.existsSync(path.join(tmp2, 'conferencia.txt')), o.falhas ? o.falhas.join(' | ').slice(0, 300) : nomes.length);
      ok('o resumo é o último arquivo a nascer e a chave dele é a da folha', !!j && j.chave === k0 && fs.readdirSync(tmp2).every((n) => fs.statSync(path.join(tmp2, n)).mtimeMs <= fs.statSync(path.join(tmp2, 'resumo.json')).mtimeMs));
      ok('nenhuma imagem acima de 2 MB e nenhum PDF acima de 20 MB na pasta', !!j && nomes.every((n) => j.arquivos[n].bytes <= (/\.png$/.test(n) ? R.LIMITE_IMG : R.LIMITE_ARQ)));
    } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }
  }
  console.log(ruins.length ? '\nREPROVADO · ' + ruins.length + ' falha(s): ' + ruins.join('; ') : '\nAPROVADO · ' + nOk + ' ok · ' + nPl + ' plantios reprovados');
  process.exit(ruins.length ? 1 : 0);
})().catch((e) => { console.error('ERRO NO ENSAIO: ' + (e && e.stack || e)); process.exit(2); });
