// Ensaio do CANAL do vigia da Way2 — prova que os quatro eventos dele deduplicam e fecham.
//
// 🔴 O QUE ESTA SENDO PROVADO, E POR QUE
// O `gen-way2-watchdog.js` passou a falar pelo `lib-alerta`, que ACRESCENTA uma issue no
// repositorio ao webhook do Power Automate. Ele vigia a UNICA entrada de dado do ao-vivo, entao
// o canal dele nao pode ter dois modos de falhar:
//
//   chave que MUDA          → abre uma issue nova a cada lembrete, e issue a cada lembrete
//                             ensina a ignorar a issue;
//   chave DESEMPARELHADA    → a normalizacao nao acha a issue da falha e nunca fecha nada, e o
//                             repositorio acumula alarme aberto de coisa que ja voltou.
//
// ⚠️ As chaves saem do CODIGO-FONTE do vigia, nao de uma copia escrita aqui. Um ensaio que
//    redigitasse `way2:telemetria` provaria que a constante do ensaio bate com ela mesma.
//
// 🔴 GitHub SIMULADO: um ensaio que abrisse issue de verdade a cada execucao encheria o
//    repositorio do ruido que o dedup existe para evitar.
'use strict';
const Module = require('module');
const fs = require('fs');
const path = require('path');

let mau = 0;
const ok = (c, m) => { if (!c) { mau += 1; console.log('  [X] ' + m); } else console.log('  ok  ' + m); };

// ── as chaves, extraidas do vigia COMO ELE SOBE ────────────────────────────────────────────
// ⚠️ `WATCHDOG_SRC` existe para o ensaio NEGATIVO: um teste que so foi visto passando nao esta
//    testado. Com ele se aponta para uma copia quebrada de proposito e se confere que o ensaio
//    reprova. Em uso normal fica vazio e le o arquivo de verdade.
const ALVO = process.env.WATCHDOG_SRC || path.join(__dirname, 'gen-way2-watchdog.js');
const fonte = fs.readFileSync(ALVO, 'utf8');
function evDo(nome) {
  const m = new RegExp('const ' + nome + ' = (\\{[^}]*\\});').exec(fonte);
  if (!m) throw new Error(nome + ' nao encontrado em gen-way2-watchdog.js');
  return new Function('return ' + m[1] + ';')();
}
const EV_TELEMETRIA = evDo('EV_TELEMETRIA');
const EV_MEDIDOR = evDo('EV_MEDIDOR');
// e o evento POR MEDIDOR (alerta-ruido, 15/12/2026), tambem do fonte
const mEvMed = /const evMedidor = (\(pid, nome\) => \(\{[^;]*\}\));/.exec(fonte);
if (!mEvMed) throw new Error('evMedidor nao encontrado em gen-way2-watchdog.js');
const evMedidor = new Function('EV_MEDIDOR', 'return ' + mEvMed[1] + ';')(EV_MEDIDOR);

// e a funcao de entrega, tambem do fonte
const mEnt = /const entregou = \(r\) =>[\s\S]*?\n\}\);/.exec(fonte);
if (!mEnt) throw new Error('entregou() nao encontrada em gen-way2-watchdog.js');
const entregou = new Function('return ' + mEnt[0].replace(/^const entregou = /, '').replace(/;$/, '') + ';')();

// ── GitHub simulado ────────────────────────────────────────────────────────────────────────
const estado = { issues: [] };
const httpsFalso = {
  request(op, cb) {
    const corpo = [];
    return {
      on() { return this; },
      write(d) { corpo.push(d); },
      end() {
        const body = corpo.length ? JSON.parse(corpo.join('')) : null;
        let resp = null; let status = 200;
        const p = op.path;
        if (op.method === 'GET' && /\/issues\?/.test(p)) {
          resp = estado.issues.filter((i) => i.state === 'open');
        } else if (op.method === 'POST' && /\/issues$/.test(p)) {
          const i = { number: estado.issues.length + 1, title: body.title, state: 'open', comentarios: [] };
          estado.issues.push(i); resp = i; status = 201;
        } else if (op.method === 'POST' && /\/issues\/(\d+)\/comments$/.test(p)) {
          const n = Number(p.match(/\/issues\/(\d+)\//)[1]);
          (estado.issues.find((i) => i.number === n) || { comentarios: [] }).comentarios.push(body.body);
          resp = {}; status = 201;
        } else if (op.method === 'PATCH' && /\/issues\/(\d+)$/.test(p)) {
          const n = Number(p.match(/\/issues\/(\d+)$/)[1]);
          const i = estado.issues.find((x) => x.number === n); if (i) i.state = body.state;
          resp = i || {};
        }
        const res = { statusCode: status, resume() {},
          on(ev, f) { if (ev === 'data') f(Buffer.from(JSON.stringify(resp))); if (ev === 'end') f(); return res; } };
        cb(res);
      },
    };
  },
};

const originalLoad = Module._load;
Module._load = function (req, pai) {
  if (req === 'https' && pai && /lib-alerta\.js$/.test(pai.filename)) return httpsFalso;
  return originalLoad.apply(this, arguments);
};
process.env.GH_TOKEN = 'token-de-ensaio';
process.env.PA_ALERT_WEBHOOK = '';   // sem webhook: o ensaio mede so a issue
delete require.cache[require.resolve('./lib-alerta.js')];
const { alerta, tituloDe } = require(path.join(__dirname, 'lib-alerta.js'));
Module._load = originalLoad;

const abertas = () => estado.issues.filter((i) => i.state === 'open');
const acha = (t) => estado.issues.find((i) => i.title === t);

(async () => {
  console.log('1 · os dois eventos do vigia sao DISTINTOS entre si');
  const tTel = tituloDe(EV_TELEMETRIA);
  const tMed = tituloDe(EV_MEDIDOR);
  console.log('     telemetria: ' + tTel);
  console.log('     medidores : ' + tMed);
  ok(tTel !== tMed, 'telemetria e medidores nao compartilham issue');

  console.log('\n2 · o LEMBRETE nao abre issue nova — o assunto muda, o titulo nao');
  await alerta({ tipo: 'falha', ...EV_TELEMETRIA, assunto: 'sem dados ha 61 min', corpo: 'a' });
  ok(abertas().length === 1, 'primeiro aviso abriu 1 issue');
  await alerta({ tipo: 'falha', ...EV_TELEMETRIA, assunto: 'sem dados ha 4 h', corpo: 'b' });
  await alerta({ tipo: 'falha', ...EV_TELEMETRIA, assunto: 'sem dados ha 11 h', corpo: 'c' });
  ok(abertas().length === 1, 'dois lembretes depois, continua 1 issue aberta');
  ok(acha(tTel).comentarios.length === 2, 'os lembretes viraram 2 comentarios');

  console.log('\n3 · a NORMALIZACAO fecha a issue da falha');
  await alerta({ tipo: 'normalizado', ...EV_TELEMETRIA, resolve: true, assunto: 'voltou', corpo: 'd' });
  ok(acha(tTel).state === 'closed', 'a issue da telemetria foi fechada');
  ok(abertas().length === 0, 'nada aberto sobrou');

  console.log('\n3b · resolver o que NAO esta aberto nao aciona canal nenhum');
  // 🔴 O vigia da intake do SCADA chama `resolve` a CADA rodada em que esta tudo bem. O canal de
  //    issue ja tratava isso, mas o webhook nao sabe o que e `resolve` — ele so posta, e o fluxo
  //    manda e-mail. Sem esta guarda, ligar o canal de e-mail sairia como um "normalizada" por
  //    rodada. Alerta que chega todo dia sem motivo ensina a ignorar o alerta.
  {
    const antes = acha(tTel).comentarios.length;
    const r = await alerta({ tipo: 'normalizado', ...EV_TELEMETRIA, resolve: true,
      assunto: 'voltou de novo', corpo: 'x' });
    ok(r.issue === 'nada aberto para fechar', 'a issue diz que nao havia o que fechar');
    ok(r.webhook === '-' && r.email === '-', 'webhook e e-mail nem foram acionados');
    ok(acha(tTel).comentarios.length === antes, 'e nenhum comentario novo foi escrito');
    ok(!entregou(r), 'e nao conta como entrega');
  }

  console.log('\n4 · o evento de MEDIDOR corre em paralelo, sem se confundir');
  await alerta({ tipo: 'medidor_fora', ...EV_MEDIDOR, assunto: '2 medidores fora', corpo: 'e' });
  await alerta({ tipo: 'falha', ...EV_TELEMETRIA, assunto: 'caiu de novo', corpo: 'f' });
  ok(abertas().length === 2, 'dois eventos simultaneos, duas issues');
  await alerta({ tipo: 'medidor_normalizado', ...EV_MEDIDOR, resolve: true, assunto: 'voltaram', corpo: 'g' });
  ok(abertas().length === 1, 'fechar o de medidor nao fecha o de telemetria');
  ok(abertas()[0].title === tTel, 'a que sobrou aberta e a da telemetria');

  console.log('\n5 · entregou() le a resposta do lib-alerta');
  const E = (o) => entregou({ webhook: '-', issue: '-', email: '-', ...o });
  ok(E({ issue: 'abriu #3' }), 'so a issue basta');
  ok(E({ webhook: 'HTTP 202' }), 'so o webhook basta');
  ok(E({ email: 'enviado para fulano@x.com' }), 'so o e-mail basta');
  ok(E({ webhook: 'FALHOU: x', issue: 'comentou #3' }), 'um canal falhou, o outro entregou');
  ok(!E({}), 'nenhum canal configurado: NAO entregue');
  ok(!E({ webhook: 'FALHOU: x', issue: 'FALHOU: y', email: 'FALHOU: z' }),
    'os tres falharam: NAO entregue');
  ok(!E({ issue: 'nada aberto para fechar' }),
    'fechar o que nao existe nao conta como entrega');
  // 🔴 O canal de e-mail sem `id-token: write` responde com FALHOU, e isso NAO pode contar como
  //    entrega — foi para dizer isso em voz alta que ele nao devolve '-' nesse caso.
  ok(!E({ email: 'FALHOU: sem OIDC no job (falta `id-token: write` ...)' }),
    'e-mail sem OIDC nao conta como entrega');

  console.log('\n6 · UM evento por medidor: o retorno de um nao fecha a queda de outro (alerta-ruido, 15/12/2026)');
  // 🔴 o defeito medido de 08 a 15/12: com uma issue so para todos os medidores, o retorno do TR2 fechava a issue aberta pela
  //    queda do M1 · C1, e os 22 fechamentos da semana falavam de outro medidor
  const a6 = evMedidor('6198', 'M1 · C1'), b6 = evMedidor('6197', 'SE · TR2');
  ok(tituloDe(a6) !== tituloDe(b6), 'dois medidores, dois titulos: ' + tituloDe(a6) + ' | ' + tituloDe(b6));
  ok(tituloDe(evMedidor('6198', 'M1 · C1')) === tituloDe(a6), 'o mesmo medidor, o mesmo titulo (o dedup)');
  ok(tituloDe(a6) !== tTel, 'e nenhum divide a issue da telemetria');
  const n0 = abertas().length;
  await alerta({ tipo: 'medidor_fora', ...b6, assunto: 'TR2 fora', corpo: 'h' });
  await alerta({ tipo: 'medidor_fora', ...a6, assunto: 'M1 C1 fora', corpo: 'i' });
  ok(abertas().length === n0 + 2, 'duas quedas, duas issues abertas');
  const r6 = await alerta({ tipo: 'medidor_normalizado', ...b6, resolve: true, assunto: 'TR2 voltou', corpo: 'j' });
  ok(/^fechou #/.test(r6.issue) && acha(tituloDe(b6)).state === 'closed', 'o retorno do TR2 fecha a issue do TR2 (' + r6.issue + ')');
  ok(acha(tituloDe(a6)).state === 'open', '🔴 e a queda do M1 · C1 continua aberta');
  const r6b = await alerta({ tipo: 'medidor_normalizado', ...evMedidor('6211', 'M5 · C3'), resolve: true, assunto: 'x', corpo: 'k' });
  ok(r6b.issue === 'nada aberto para fechar' && acha(tituloDe(a6)).state === 'open',
    'o retorno de um medidor sem issue diz "nada aberto" e nao fecha a de outro');

  console.log('\n' + (mau ? mau + ' FALHA(S)' : 'tudo passou'));
  process.exit(mau ? 1 : 0);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
