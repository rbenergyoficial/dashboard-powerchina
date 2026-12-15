// Ensaio da lib de alerta. Ele exercita os tres estados que o canal precisa acertar — abrir,
// comentar e fechar — contra um GitHub SIMULADO, e prova a propriedade que faz o dedup funcionar:
// o mesmo evento produz sempre o MESMO titulo.
//
// 🔴 POR QUE SIMULADO: um ensaio que abrisse issue de verdade a cada execucao encheria o
//    repositorio de ruido — e ruido no canal de alerta e exatamente o defeito que o dedup existe
//    para evitar. O que se prova aqui e a LOGICA; o caminho de rede e o mesmo `https` que os
//    outros vigias ja usam em producao.
'use strict';
const Module = require('module');
const path = require('path');

let mau = 0;
const ok = (c, m) => { if (!c) { mau += 1; console.log('  [X] ' + m); } else console.log('  ok  ' + m); };

// ── GitHub simulado: guarda as issues em memoria e responde como a API ──────────────────────
const estado = { issues: [], chamadas: [], getFalha: 0 };
const httpsFalso = {
  request(op, cb) {
    const corpo = [];
    return {
      on() { return this; },
      write(d) { corpo.push(d); },
      end() {
        let body = null;
        if (corpo.length) { const s = corpo.join(''); try { body = JSON.parse(s); } catch (e) { body = s; } }   // o pedido do token e form-urlencoded
        estado.chamadas.push({ metodo: op.method, caminho: op.path, body });
        let resp = null, status = 200;
        const p = op.path;
        // o caminho do e-mail (caso 9): o token de identidade do GitHub, a troca no Entra e o sendMail do Graph
        if (/^oidc\./.test(op.hostname || '')) resp = { value: 'id-token-de-ensaio' };
        else if (op.hostname === 'login.microsoftonline.com') resp = { access_token: 'token-graph-de-ensaio' };
        else if (op.hostname === 'graph.microsoft.com') { status = estado.graphFalha || 202; if (estado.graphFalha) resp = { error: 'falha de ensaio' }; }
        else if (op.method === 'GET' && /\/issues\?/.test(p) && estado.getFalha) {
          resp = { message: 'Server Error' }; status = estado.getFalha;
        } else if (op.method === 'GET' && /\/issues\?/.test(p)) {
          // paginado como a API: 100 por pagina, na ordem em que foram abertas (a mais nova primeiro)
          const pg = Number((/[?&]page=(\d+)/.exec(p) || [])[1] || 1);
          // o estado e os rotulos (E entre eles) como a API filtra (alerta-ruido: a varredura lista as pendentes e as sem e-mail)
          const st = (/[?&]state=(\w+)/.exec(p) || [])[1] || 'open';
          const rots = decodeURIComponent((/[?&]labels=([^&]*)/.exec(p) || [])[1] || '').split(',').filter(Boolean);
          resp = estado.issues.filter((i) => (st === 'all' || i.state === st) && rots.every((r) => (i.labels || []).some((l) => l.name === r)))
            .slice().reverse().slice((pg - 1) * 100, pg * 100);
        } else if (op.method === 'POST' && /\/issues$/.test(p)) {
          const i = { number: estado.issues.length + 1, title: body.title, body: body.body, state: 'open', comentarios: [],
            labels: (body.labels || []).map((n) => ({ name: n })), created_at: new Date().toISOString() };
          estado.issues.push(i); resp = i; status = 201;
        } else if (op.method === 'POST' && /\/issues\/(\d+)\/comments$/.test(p)) {
          const n = Number(p.match(/\/issues\/(\d+)\//)[1]);
          (estado.issues.find((i) => i.number === n) || { comentarios: [] }).comentarios.push(body.body);
          resp = {}; status = 201;
        } else if (op.method === 'PATCH' && /\/issues\/(\d+)$/.test(p)) {
          const n = Number(p.match(/\/issues\/(\d+)$/)[1]);
          const i = estado.issues.find((x) => x.number === n);
          if (i && body.state) { i.state = body.state; if (body.state === 'closed') i.closed_at = new Date().toISOString(); }
          if (i && body.labels) i.labels = body.labels.map((x) => ({ name: x }));
          resp = i || {};
        }
        const res = { statusCode: status, resume() {}, on(ev, f) {
          if (ev === 'data') f(Buffer.from(JSON.stringify(resp)));
          if (ev === 'end') f(); return res; } };
        cb(res);
      },
    };
  },
};

// injeta o https falso so para o modulo da lib
const originalLoad = Module._load;
Module._load = function (req, pai, isMain) {
  if (req === 'https' && pai && /lib-alerta\.js$/.test(pai.filename)) return httpsFalso;
  return originalLoad.apply(this, arguments);
};
process.env.GH_TOKEN = 'token-de-ensaio';
process.env.PA_ALERT_WEBHOOK = '';              // sem webhook: o ensaio mede so a issue
delete require.cache[require.resolve('./lib-alerta.js')];
const { alerta, tituloDe, texto } = require(path.join(__dirname, 'lib-alerta.js'));
Module._load = originalLoad;

(async () => {
  console.log('1 · a chave produz titulo ESTAVEL (e o que faz o dedup funcionar)');
  const t1 = tituloDe({ chave: 'cadencia:must-intra.yml', titulo: 'must-intra.yml fora da cadencia' });
  const t2 = tituloDe({ chave: 'cadencia:must-intra.yml', titulo: 'must-intra.yml fora da cadencia' });
  ok(t1 === t2, 'duas chamadas, mesmo titulo: ' + t1);
  const t3 = tituloDe({ chave: 'cadencia:way2-agg.yml', titulo: 'way2-agg.yml fora da cadencia' });
  ok(t1 !== t3, 'workflows diferentes, titulos diferentes');

  console.log('\n2 · abrir · comentar · fechar');
  const evento = { tipo: 'relogio_atrasado', chave: 'cadencia:must-intra.yml',
    titulo: 'must-intra.yml fora da cadencia', assunto: 'x',
    corpo: '<b>must-intra.yml</b> esta fora da cadencia.<br>Sem rodar ha 90 min.' };

  const a = await alerta(evento);
  ok(/abriu #1/.test(a.issue), 'primeira vez ABRE a issue (' + a.issue + ')');
  ok(estado.issues.length === 1, 'uma issue no repositorio');

  const b = await alerta(evento);
  ok(/comentou #1/.test(b.issue), 'segunda vez COMENTA, nao abre outra (' + b.issue + ')');
  ok(estado.issues.length === 1, '🔴 continua UMA issue — o dedup e o que evita ruido a cada 5 min');

  const c = await alerta({ ...evento, tipo: 'relogio_normalizado', resolve: true,
    corpo: '<b>voltou</b>' });
  ok(/fechou #1/.test(c.issue), 'normalizar FECHA a issue (' + c.issue + ')');
  ok(estado.issues[0].state === 'closed', 'a issue ficou fechada');

  const d = await alerta(evento);
  ok(/abriu #2/.test(d.issue), 'depois de fechada, um evento NOVO abre outra (' + d.issue + ')');

  console.log('\n3 · o corpo vira texto legivel');
  const tx = texto('<b>a</b><br>b<ul><li>c</li></ul>&amp;');
  ok(!/[<>]/.test(tx) && /a\nb/.test(tx) && /- c/.test(tx), 'html simples -> texto: ' + JSON.stringify(tx));

  console.log('\n4 · o alerta carrega os campos do evento, nao so o texto');
  const ult = estado.issues[1] ? estado.chamadas.filter((x) => x.metodo === 'POST').pop() : null;
  ok(ult && /relogio_atrasado/.test(ult.body.body), 'o corpo da issue traz o tipo do evento');

  console.log('\n5 · `soSeNova`: o evento ja aberto nao aciona canal nenhum (o vigia sem o estado, 11/10/2026)');
  const ev5 = { tipo: 'vigia_estado_ilegivel', chave: 'vigia:estado', titulo: 'vigia sem o estado dos alarmes', assunto: 'x',
    corpo: 'o vigia nao le o estado', soSeNova: true };
  const e1 = await alerta(ev5);
  ok(/abriu #/.test(e1.issue), 'primeira vez ABRE (' + e1.issue + ')');
  const nCham = estado.chamadas.length;
  const e2 = await alerta(ev5);
  ok(/ja aberta #/.test(e2.issue), 'segunda vez nao abre nem comenta (' + e2.issue + ')');
  ok(estado.chamadas.slice(nCham).every((x) => x.metodo === 'GET'), 'so consultou: nenhum POST nem PATCH');
  const e3 = await alerta({ ...ev5, tipo: 'vigia_estado_legivel', resolve: true, corpo: 'voltou' });
  ok(/fechou #/.test(e3.issue), '`resolve` com `soSeNova` continua fechando (' + e3.issue + ')');
  const e4 = await alerta(ev5);
  ok(/abriu #/.test(e4.issue), 'fechada, o evento seguinte abre de novo (' + e4.issue + ')');
  const semOpcao = await alerta({ ...ev5, soSeNova: false });
  ok(/comentou #/.test(semOpcao.issue), 'sem a opcao, o comportamento de antes: comenta (' + semOpcao.issue + ')');

  console.log('\n6 · `soSeNova` com a consulta de issues FORA (HTTP 500): avisa assim mesmo, e diz que a issue falhou');
  estado.getFalha = 500;
  const e6 = await alerta({ ...ev5, chave: 'vigia:estado6', titulo: 'outro evento' });
  estado.getFalha = 0;
  ok(/^FALHOU/.test(e6.issue), 'a issue diz FALHOU, nao "ja aberta" (' + e6.issue + ')');
  ok(!/ja aberta/.test(e6.issue), 'fail-open: a falha da consulta nao vira dedup');

  console.log('\n7 · a issue do evento fora da primeira pagina (mais de 100 abertas) ainda e achada');
  for (let k = 0; k < 120; k++) await alerta({ tipo: 't', chave: 'enchimento:' + k, titulo: 'enchimento ' + k, assunto: 'x', corpo: 'x' });
  const nCh7 = estado.chamadas.length;
  const e7 = await alerta(ev5);
  ok(/ja aberta #/.test(e7.issue), 'o evento aberto antes das 120 segue achado (' + e7.issue + ')');
  ok(estado.chamadas.slice(nCh7).every((x) => x.metodo === 'GET'), 'e nada foi aberto nem comentado');

  console.log('\n8 · `corpoEmail` (o detalhe so para o destinatario) nunca chega a issue publica');
  const nCh8 = estado.chamadas.length;
  await alerta({ tipo: 'vencimento', chave: 'vencimento:teste8', titulo: 'credencial a vencer (teste8)', assunto: 'x',
    corpo: 'texto publico', corpoEmail: 'SEGREDO-DO-EMAIL conta-x conteiner-y' });
  const posts8 = estado.chamadas.slice(nCh8).filter((x) => x.metodo === 'POST').map((x) => JSON.stringify(x.body));
  ok(posts8.length > 0 && posts8.every((b) => b.indexOf('SEGREDO-DO-EMAIL') < 0 && b.indexOf('corpoEmail') < 0),
    'o corpo e o JSON da issue nao levam o corpoEmail (' + posts8.length + ' POST)');

  console.log('\n9 · o e-mail sai, e o destinatario NAO vai ao retorno nem ao log publico (lib-alerta-destino, 03/11/2026)');
  // 🔴 o log do Actions e publico (o repositorio e publico): o endereco de quem recebe o alerta nao pode aparecer nele
  Object.assign(process.env, { AZ_MAIL_TENANT_ID: 'tenant-de-ensaio', AZ_MAIL_CLIENT_ID: 'cliente-de-ensaio', MAIL_DE: 'de@ensaio.test',
    MAIL_PARA: 'pessoa-secreta@ensaio.test', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.ensaio.test/token?x=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-de-ensaio' });
  Module._load = function (req, pai) {
    if (req === 'https' && pai && /lib-alerta\.js$/.test(pai.filename)) return httpsFalso;
    return originalLoad.apply(this, arguments);
  };
  delete require.cache[require.resolve('./lib-alerta.js')];
  const L9 = require(path.join(__dirname, 'lib-alerta.js'));   // de novo: a lib le o MAIL_* ao carregar
  Module._load = originalLoad;
  const linhas9 = [], log0 = console.log;
  console.log = (...a) => { linhas9.push(a.join(' ')); };
  let r9;
  try { r9 = await L9.alerta({ tipo: 't9', chave: 'ensaio:destino9', titulo: 'destino 9', assunto: 'x', corpo: 'x' }); }
  finally { console.log = log0; }
  const envio9 = estado.chamadas.filter((x) => /\/sendMail$/.test(x.caminho)).pop();
  ok(envio9 && JSON.stringify(envio9.body).indexOf('pessoa-secreta@ensaio.test') >= 0, 'o Graph recebeu o pedido com o destinatario');
  ok(/^enviado/.test(r9.email), 'o canal diz que enviou (' + r9.email + ')');
  ok(JSON.stringify(r9).indexOf('pessoa-secreta') < 0, '🔴 o retorno do alerta nao leva o endereco');
  ok(linhas9.length > 0 && linhas9.every((l) => l.indexOf('pessoa-secreta') < 0), '🔴 a linha do log nao leva o endereco');

  console.log('\n10 · alerta-ruido (15/12/2026): a issue abre na hora, o e-mail so sai do que persiste');
  // 🔴 medido de 08 a 15/12/2026: 41 issues e 80 e-mails, mais da metade de evento curto. A politica roda contra a lib COMO ELA SOBE e
  //    contra copias com um defeito plantado cada; cada copia tem de reprovar a checagem que o defeito quebra.
  const ROT = (i) => (i.labels || []).map((l) => l.name);
  const LIBSRC = require('fs').readFileSync(path.join(__dirname, 'lib-alerta.js'), 'utf8').replace(/\r\n/g, '\n');
  const carrega = (src) => {
    const d = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'ensaio-lib-alerta-'));
    const f = path.join(d, 'lib-alerta.js'); require('fs').writeFileSync(f, src);
    Module._load = function (req, pai) { if (req === 'https' && pai && /lib-alerta\.js$/.test(pai.filename)) return httpsFalso; return originalLoad.apply(this, arguments); };
    try { return require(f); } finally { Module._load = originalLoad; }
  };
  async function politica(L, silencioso) {
    const falhou = [];
    const chk = (c, nome) => { if (!c) falhou.push(nome); if (!silencioso) (c ? console.log('  ok  ' + nome) : console.log('  [X] ' + nome)); };
    estado.issues = []; estado.chamadas = []; estado.graphFalha = 0; estado.getFalha = 0;
    const log0 = console.log; if (silencioso) console.log = () => {};
    const mails = () => estado.chamadas.filter((x) => /\/sendMail$/.test(x.caminho)).length;
    const envelhece = (n, min) => { const i = estado.issues.find((x) => x.number === n); i.created_at = new Date(Date.now() - min * 60000).toISOString(); };
    const num = (r) => Number(String(r.issue).replace(/\D+/g, ''));
    try {
      let m0 = mails();
      const ra = await L.alerta({ tipo: 't', chave: 'p:a', titulo: 'a', assunto: 'a', corpo: 'a' });
      chk(mails() === m0 + 1 && /^enviado/.test(ra.email), 'a · sem `emailApos_min`, o e-mail sai na hora (como antes)');
      m0 = mails();
      const rb = await L.alerta({ tipo: 't', chave: 'p:b', titulo: 'evento-b', assunto: 'b', corpo: 'b', emailApos_min: 60 });
      const nb = num(rb), ib = estado.issues.find((x) => x.number === nb);
      chk(/^abriu #/.test(rb.issue) && /^adiado/.test(rb.email) && mails() === m0 && ROT(ib).includes(L.ROT_PENDENTE),
        'b · com prazo, a issue abre pendente e nenhum e-mail sai (' + rb.email + ')');
      const rb2 = await L.alerta({ tipo: 't', chave: 'p:b', titulo: 'evento-b', assunto: 'b2', corpo: 'b2', emailApos_min: 60 });
      chk(/^comentou #/.test(rb2.issue) && mails() === m0, 'b · o evento repetido antes do prazo comenta, sem e-mail');
      const rc = await L.alerta({ tipo: 't', chave: 'p:b', titulo: 'evento-b', assunto: 'ok', corpo: 'voltou', resolve: true });
      chk(/^fechou #/.test(rc.issue) && mails() === m0 && ROT(ib).includes(L.ROT_SEM) && !ROT(ib).includes(L.ROT_PENDENTE),
        'c · fechar o que nunca mandou e-mail fecha calado, rotulado sem-email (' + rc.email + ')');
      // d · amadurece pela varredura, e a normalizacao do avisado manda e-mail
      const rd = await L.alerta({ tipo: 't', chave: 'p:d', titulo: 'd', assunto: 'd', corpo: 'd', emailApos_min: 60 });
      const nd = num(rd); envelhece(nd, 90); m0 = mails();
      const vd = await L.varre();
      const id = estado.issues.find((x) => x.number === nd);
      chk(mails() === m0 + 1 && vd.persistentes === 1 && ROT(id).includes(L.ROT_ENVIADO) && !ROT(id).includes(L.ROT_PENDENTE),
        'd · passado o prazo, a varredura manda o e-mail e marca enviado');
      m0 = mails();
      await L.alerta({ tipo: 't', chave: 'p:d', titulo: 'd', assunto: 'ok', corpo: 'voltou', resolve: true });
      chk(mails() === m0 + 1, 'd · a normalizacao do evento avisado manda e-mail');
      // e · varredura AGRUPA: dois maduros, um novo, um que so o vigia reafirma
      const e1 = num(await L.alerta({ tipo: 't', chave: 'p:e1', titulo: 'e1', assunto: 'e', corpo: 'e1', emailApos_min: 30 }));
      const e2 = num(await L.alerta({ tipo: 't', chave: 'p:e2', titulo: 'e2', assunto: 'e', corpo: 'e2', emailApos_min: 30 }));
      const e3 = num(await L.alerta({ tipo: 't', chave: 'p:e3', titulo: 'e3', assunto: 'e', corpo: 'e3', emailApos_min: 30 }));
      const e4 = num(await L.alerta({ tipo: 't', chave: 'p:e4', titulo: 'e4', assunto: 'e', corpo: 'e4', emailApos_min: 30, reafirmar: true, soSeNova: true }));
      envelhece(e1, 45); envelhece(e2, 31); envelhece(e3, 10); envelhece(e4, 400); m0 = mails();
      const ve = await L.varre();
      const R = (n) => ROT(estado.issues.find((x) => x.number === n));
      chk(mails() === m0 + 1 && ve.persistentes === 2, 'e · dois eventos maduros saem num e-mail so (' + (mails() - m0) + ' e-mail)');
      chk(R(e1).includes(L.ROT_ENVIADO) && R(e2).includes(L.ROT_ENVIADO), 'e · os dois maduros passam a enviado');
      chk(R(e3).includes(L.ROT_PENDENTE), 'e · o que ainda nao venceu o prazo fica pendente');
      chk(R(e4).includes(L.ROT_PENDENTE), 'e · o de `reafirmar` a varredura nao manda: so o vigia sabe se continua');
      // f · reafirmado pelo proprio vigia (soSeNova) depois do prazo
      m0 = mails();
      const f1 = await L.alerta({ tipo: 't', chave: 'p:e4', titulo: 'e4', assunto: 'e4 de novo', corpo: 'e4', emailApos_min: 500, reafirmar: true, soSeNova: true });
      chk(/^ja aberta #/.test(f1.issue) && mails() === m0, 'f · reafirmado antes do prazo: ja aberta, sem e-mail');
      const f2 = await L.alerta({ tipo: 't', chave: 'p:e4', titulo: 'e4', assunto: 'e4 de novo', corpo: 'e4', emailApos_min: 300, reafirmar: true, soSeNova: true });
      const envio = estado.chamadas.filter((x) => /\/sendMail$/.test(x.caminho)).pop();
      chk(mails() === m0 + 1 && R(e4).includes(L.ROT_ENVIADO) && /persiste ha/.test(JSON.stringify(envio.body)),
        'f · reafirmado depois do prazo: o e-mail sai, dizendo ha quanto tempo persiste (' + f2.email + ')');
      const nCom = estado.issues.find((x) => x.number === e4).comentarios.length;
      chk(nCom === 0, 'f · e o `soSeNova` continua sem comentar');
      m0 = mails();
      await L.alerta({ tipo: 't', chave: 'p:e4', titulo: 'e4', assunto: 'e4', corpo: 'e4', emailApos_min: 300, reafirmar: true, soSeNova: true });
      chk(mails() === m0, 'f · avisado uma vez, o evento ja aberto nao manda de novo');
      // h · o e-mail da varredura que falha nao muda o rotulo, e sai na rodada seguinte
      envelhece(e3, 40); estado.graphFalha = 500; m0 = mails();
      const vh = await L.varre();
      chk(/^FALHOU/.test(vh.email) && R(e3).includes(L.ROT_PENDENTE), 'h · o e-mail falhou: a issue segue pendente (' + vh.email.slice(0, 40) + ')');
      estado.graphFalha = 0;
      const vh2 = await L.varre();
      chk(/^enviado/.test(vh2.email) && R(e3).includes(L.ROT_ENVIADO), 'h · e a rodada seguinte manda');
      // g · o resumo diario: o curto (b) e o pendente que ainda nao venceu; uma vez so
      const g0 = num(await L.alerta({ tipo: 't', chave: 'p:g', titulo: 'evento-g', assunto: 'g', corpo: 'g', emailApos_min: 600 }));
      m0 = mails();
      const vg = await L.varre({ resumo: true });
      const resumo = estado.chamadas.filter((x) => /\/sendMail$/.test(x.caminho)).pop();
      const txt = JSON.stringify(resumo && resumo.body);
      chk(mails() === m0 + 1 && vg.resumidos === 2 && /evento-b/.test(txt) && /evento-g/.test(txt),
        'g · o resumo leva o evento curto e o pendente, num e-mail so (' + vg.resumidos + ' itens)');
      chk(R(nb).includes(L.ROT_RESUMIDO) && R(g0).includes(L.ROT_RESUMIDO), 'g · os dois ficam rotulados resumido');
      m0 = mails();
      const vg2 = await L.varre({ resumo: true });
      chk(mails() === m0 && vg2.resumidos === 0, 'g · o resumo seguinte nao repete nada');
      // i · a consulta que falha no fechamento nao vira "nada aberto"
      estado.getFalha = 500;
      const ri = await L.alerta({ tipo: 't', chave: 'p:g', titulo: 'evento-g', assunto: 'x', corpo: 'x', resolve: true });
      estado.getFalha = 0;
      chk(/^FALHOU/.test(ri.issue), 'i · a busca que falhou no fechamento diz FALHOU, nao "nada aberto" (' + ri.issue.slice(0, 30) + ')');
      // j · `corpoEmail` nunca e adiado: a varredura nao tem o texto privado
      m0 = mails();
      const rj = await L.alerta({ tipo: 't', chave: 'p:j', titulo: 'j', assunto: 'j', corpo: 'publico', corpoEmail: 'privado', emailApos_min: 60 });
      chk(mails() === m0 + 1 && /^enviado/.test(rj.email), 'j · com `corpoEmail`, o e-mail sai na hora mesmo com prazo');
    } catch (e) { falhou.push('excecao: ' + e.message); if (!silencioso) console.log('  [X] excecao: ' + e.message); }
    finally { console.log = log0; }
    return falhou;
  }
  const real = await politica(L9, false);
  real.forEach(() => { mau += 1; });
  // os plantios: cada copia quebrada TEM de reprovar a checagem que nomeia
  const PLANTIOS = [
    ['o adiamento desligado', 'const adiavel = espera > 0 && !acao.corpoEmail && !acao.resolve;', 'const adiavel = false;', /^b ·/],
    ['a normalizacao do pendente com e-mail', 'if (pendente) { avisa = false; rotulos = trocaRotulo(aberta, ROT_PENDENTE, ROT_SEM);', 'if (false) { avisa = false; rotulos = trocaRotulo(aberta, ROT_PENDENTE, ROT_SEM);', /^c ·/],
    ['a varredura sem prazo', 'idadeMin(i, agora) >= (Number(j.emailApos_min) || 0)', 'true', /^e · o que ainda/],
    ['a varredura que manda o reafirmar', 'return !!j && !j.reafirmar && ', 'return !!j && ', /^e · o de `reafirmar`/],
    ['um e-mail por evento na varredura', "    r.email = await emailSolto(assunto, '<b>'", "    for (const x of maduros.slice(1)) await emailSolto('x', 'x');\n    r.email = await emailSolto(assunto, '<b>'", /^e · dois eventos/],
    ['o rotulo trocado com o e-mail falhando', "    if (/^enviado/.test(r.email)) {\n      for (const i of maduros)", "    if (true) {\n      for (const i of maduros)", /^h · o e-mail falhou/],
    ['o resumo repetido', '.filter((i) => !temRotulo(i, ROT_RESUMIDO))', '.filter(() => true)', /^g · o resumo seguinte/],
    ['a busca que falha vira nada aberto', "out.issue = erroBusca ? 'FALHOU: ' + erroBusca.message : 'nada aberto para fechar';", "out.issue = 'nada aberto para fechar';", /^i ·/],
    ['o reafirmado sem e-mail', 'if (acao.soSeNova && !acao.resolve && aberta && !(avisa && pendente)) {', 'if (acao.soSeNova && !acao.resolve && aberta) {', /^f · reafirmado depois/],
  ];
  for (const [nome, de, para, deve] of PLANTIOS) {
    const n = LIBSRC.split(de).length - 1;
    if (n !== 1) { ok(false, 'plantio "' + nome + '": o trecho casou ' + n + ' vezes na lib'); continue; }
    const caidas = await politica(carrega(LIBSRC.replace(de, para)), true);
    ok(caidas.some((c) => deve.test(c)), 'plantio "' + nome + '" reprova: ' + (caidas.join(' | ').slice(0, 160) || 'NADA'));
  }

  console.log('\n' + (mau ? '[X] ' + mau + ' problemas' : 'abrir, comentar e fechar funcionam, e o dedup segura o ruido'));
  process.exit(mau ? 1 : 0);
})().catch((e) => { console.log('ERRO ' + e.message); process.exit(1); });
