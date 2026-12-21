// ensaio-coleta-prazo.js — a coleta de 5 min da Way2 desiste dentro do prazo (way2-nao-trava, 21/12/2026).
//
// Roda o GERADOR de verdade (gen-way2-eletrico.js) contra uma Way2 forjada em 127.0.0.1, com o relogio acelerado: o preload troca so
// o destino da chamada, o setTimeout e o Date.now. Nenhuma rede, nenhuma credencial, saida em arquivo local.
// Os prazos saem do way2-recent.yml, nunca escritos aqui: mudar o workflow muda o que se julga.
//   node scripts/ensaio-coleta-prazo.js        GEN=<caminho> julga outra copia do gerador (a prova de que o defeito antigo reprova)
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const ESCALA = 50;                       // 1 s de verdade vale 50 s no processo filho
const GEN = process.env.GEN || path.join(__dirname, 'gen-way2-eletrico.js');
const YML = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'way2-recent.yml'), 'utf8').replace(/\r\n/g, '\n');
let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALHA ') + m); if (!c) falhas++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coleta-prazo-'));
const PRE = path.join(tmp, 'pre.js');
fs.writeFileSync(PRE, `
const http = require('http'), https = require('https'), K = ${ESCALA}, t0 = Date.now(), agora = Date.now, st = global.setTimeout;
Date.now = () => t0 + (agora() - t0) * K;
global.setTimeout = (f, ms, ...a) => st(f, (ms || 0) / K, ...a);
https.get = (o, cb) => {
  if (o.host !== 'pim.way2.com.br') throw new Error('chamada fora do ensaio: ' + o.host);
  return http.get({ host: '127.0.0.1', port: process.env.PORTA, path: o.path, headers: o.headers, timeout: o.timeout / K }, cb);
};`);

// a resposta boa: 25 pontos x 8 grandezas, a mesma forma que o gerador confere
const PONTOS = []; for (let p = 6196; p <= 6219; p++) PONTOS.push(p); PONTOS.push(6233);
const GRAND = ['CorrenteA', 'CorrenteB', 'CorrenteC', 'Demat', 'Demre', 'TensaoA', 'TensaoB', 'TensaoC'];
const BOA = JSON.stringify({ inicio: 'x', fim: 'x', dataInicio: 'x', dataFim: 'x', intervalo: 'CincoMinutos',
  dados: PONTOS.flatMap((pontoId) => GRAND.map((nomeGrandeza) => ({ pontoId, nomeGrandeza, valores: [{ data: '2026-12-21T10:00:00', valor: 1 }] }))) });
const MODO = {
  boa: (q, r) => r.end(BOA),
  muda: () => {},                                                                       // aceita a conexao e nunca responde
  pinga: (q, r) => { r.writeHead(200); const i = setInterval(() => r.write(' '), 200); r.on('close', () => clearInterval(i)); },   // 10 s de silencio por vez
  cai: (q, r) => { r.writeHead(200); r.write(BOA.slice(0, 500)); setTimeout(() => r.destroy(), 20); },
  limita: (q, r) => { r.statusCode = 429; r.end(); },
  fora: (q, r) => { r.statusCode = 503; r.end(); },
  recusa: (q, r) => { r.statusCode = 401; r.end(); }
};

let nCaso = 0;
// `roteiro`: o que a Way2 faz em cada chamada; a ultima se repete. `mata`: segundos do relogio acelerado em que o job morreria
async function caso(roteiro, env, mata) {
  let n = 0, t = null, fim = null, morto = false, f; const socks = new Set();
  const srv = http.createServer((q, r) => { if (t == null) { t = Date.now(); fim = setTimeout(() => { morto = true; f.kill('SIGKILL'); }, mata * 1000 / ESCALA); } const m = roteiro[Math.min(n, roteiro.length - 1)]; n++; MODO[m](q, r); });
  srv.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)); });
  await new Promise((f) => srv.listen(0, '127.0.0.1', f));
  const saida = path.join(tmp, 'saida' + (++nCaso) + '.json');
  const e = { ...process.env, ...env, PORTA: String(srv.address().port), WAY2_TOKEN: 'ensaio', LOCAL_OUT: saida, DIA: '2026-12-21' };
  for (const k of ['COLETA_CHAMADA_S', 'COLETA_TETO_S']) if (!(k in env)) delete e[k];
  for (const k of ['DADOS_SAS', 'AZURE_CLIENT_ID', 'AZURE_STORAGE_CONNECTION_STRING', 'COMPARAR', 'ELET_LOCAL_DIR']) delete e[k];
  f = spawn(process.execPath, ['-r', PRE, GEN], { env: e }); let txt = '';
  f.stdout.on('data', (d) => txt += d); f.stderr.on('data', (d) => txt += d);
  const cod = await new Promise((r) => f.on('close', r)); clearTimeout(fim);
  const fim2 = Date.now();
  for (const s of socks) s.destroy(); srv.close();
  return { cod, morto, n, seg: t == null ? 0 : Math.round((fim2 - t) * ESCALA / 1000), gravou: fs.existsSync(saida), txt };
}

(async () => {
  console.log('1. os prazos do way2-recent.yml');
  const passo = (YML.match(/- name: Coletar da Way2[\s\S]*?(?=\n      - |\n\n)/) || [''])[0];
  const num = (k) => { const m = passo.match(new RegExp('\\n\\s+' + k + ":\\s*'?(\\d+)'?")); return m ? Number(m[1]) : null; };
  const CH = num('COLETA_CHAMADA_S'), TETO = num('COLETA_TETO_S');
  const CAD = Number((YML.match(/cron: '\*\/(\d+) \* \* \* \*'/) || [])[1]) * 60, JOB = Number((YML.match(/timeout-minutes: (\d+)/) || [])[1]) * 60;
  ok(CH > 0 && TETO > 0 && CAD > 0 && JOB > 0, `lidos: chamada ${CH} s, teto ${TETO} s, cadencia ${CAD} s, job ${JOB} s`);
  if (!(CH > 0 && TETO > 0 && CAD > 0 && JOB > 0)) { console.log('\nREPROVADO: sem prazo no workflow'); process.exit(1); }
  // 100 s: a rodada boa inteira, p95 de 97 s em 264 execucoes (20 e 21/12/2026); sobra para o relogio achar a rodada fechada
  ok(TETO + 100 <= CAD, `teto + 100 s do resto da rodada cabe na cadencia (${TETO + 100} <= ${CAD})`);
  ok(CH * 2 + 15 <= TETO, 'cabe uma segunda tentativa depois de uma chamada presa');
  const env = { COLETA_CHAMADA_S: String(CH), COLETA_TETO_S: String(TETO) }, folga = 25;   // o tempo conta da primeira chamada; a folga e a latencia local, acelerada

  // em lotes de quatro: o relogio acelerado nao pode disputar processador
  const C = {};
  const roda = async (L) => { for (let i = 0; i < L.length; i += 4) await Promise.all(L.slice(i, i + 4).map(async ([k, ...a]) => { C[k] = await caso(...a); })); };
  await roda([
    ['boa', ['boa'], env, JOB], ['muda', ['muda'], env, JOB], ['pinga', ['pinga'], env, JOB], ['volta', ['muda', 'boa'], env, JOB],
    ['cai', ['cai', 'boa'], env, JOB], ['limita', ['limita', 'limita', 'boa'], env, JOB], ['fora', ['fora'], env, JOB], ['recusa', ['recusa'], env, JOB],
    ['s_boa', ['fora', 'boa'], {}, JOB], ['s_muda', ['muda'], {}, JOB], ['s_cai', ['cai', 'boa'], {}, JOB], ['torto', ['boa'], { COLETA_CHAMADA_S: 'abc' }, JOB]
  ]);
  const d = (k) => ` · ${C[k].seg} s, ${C[k].n} chamada(s), saida ${C[k].cod}${C[k].morto ? ', MORTO pelo job' : ''}`;
  const falhou = (k) => C[k].cod !== 0 && C[k].cod !== null && !C[k].morto && !C[k].gravou;
  const deu = (k) => C[k].cod === 0 && C[k].gravou;

  console.log('2. a rodada de 5 min, com o prazo');
  ok(deu('boa') && C.boa.n === 1, 'resposta boa: grava na primeira' + d('boa'));
  for (const k of ['muda', 'pinga']) ok(falhou(k) && C[k].n === 2 && C[k].seg <= TETO + folga, (k === 'muda' ? 'Way2 muda' : 'Way2 pingando') + ': duas tentativas, vermelho dentro do teto' + d(k));
  ok(deu('volta') && C.volta.n === 2, 'presa uma vez e depois boa: grava na segunda' + d('volta'));
  ok(deu('cai') && C.cai.n === 2, 'conexao que cai no meio: tenta de novo e grava' + d('cai'));
  ok(deu('limita') && C.limita.n === 3 && C.limita.seg >= 75, '429 duas vezes: respeita as esperas de 15 e 60 s e grava' + d('limita'));
  ok(falhou('fora') && C.fora.n === 3 && C.fora.seg <= TETO + folga, '503 seguido: vermelho dentro do teto' + d('fora'));
  ok(falhou('recusa') && C.recusa.n === 1, '401: nao insiste' + d('recusa'));

  console.log('3. sem as variaveis (portal-dia), as quatro tentativas de antes');
  ok(deu('s_boa') && C.s_boa.n === 2, '503 e depois boa: grava' + d('s_boa'));
  ok(C.s_muda.morto && C.s_muda.n >= 3, `Way2 muda: segue tentando, passa dos ${JOB} s do job de 5 min (o defeito medido)` + d('s_muda'));
  ok(deu('s_cai') && C.s_cai.n === 2, 'conexao que cai no meio: tenta de novo em vez de sair com 0 sem gravar' + d('s_cai'));
  ok(falhou('torto') && C.torto.n === 0, 'prazo ilegivel: recusa antes de chamar' + d('torto'));

  for (const k in C) if (falhas && process.env.VER) console.log('--', k, '\n' + C[k].txt.slice(0, 400));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(falhas ? `\nREPROVADO: ${falhas} falha(s)` : '\nAPROVADO');
  process.exit(falhas ? 1 : 0);
})();
