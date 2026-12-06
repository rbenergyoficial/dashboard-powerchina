/* cronograma-wecom · gera a folha em arquivo (PNG e PDF, PT e EN), a conferência dos números contra o cai.json e o RESUMO que o timer lê.
 * Nada é enviado: só grava arquivos na pasta de saída.
 *
 * PROVA (à mão):   node gera.js --hoje 2026-11-27 --saida ../prova --prog duble|vazia|<arquivo.json> [--ref AAAA-MM-DD] [--marca "texto"] [--gerado "27/11/2026 16:30"] [--mes]
 *   --prog duble   a Programação do DUBLÊ do ensaio (nomes fictícios): mostra todas as situações
 *   --prog vazia   a Programação lida e sem nenhuma linha: tudo "sem documento ainda"
 *   --prog <arq>   linhas da Programação em JSON ({linhas:[…]}, na forma do GET /api/gestao/programacao)
 *   --ref          o dia de referência do plano (a folha é a da semana seguinte a ele); sem ele, o --hoje
 *
 * PIPELINE:        node gera.js --pipeline --prog <retrato.json> --saida <pasta> [--agora 2026-11-27T16:30:00-03:00]
 *   Pelo relógio de Brasília (programa.alvos): de segunda a sexta a semana CORRENTE; de sexta 16:00 a domingo a semana SEGUINTE.
 *   Cada alvo vai para <pasta>/<segunda>/ com os PNG, os PDF, conferencia.txt e, POR ÚLTIMO, resumo.json.
 *   O retrato passa pelo retrato_le.js: ausente, ilegível, com e-mail, com campo de fora ou VELHO = Programação NÃO LIDA (a folha diz
 *   "não lida", o resumo sai com lido = false e o envio não acontece).
 *   🔴 Em --pipeline NADA do retrato é impresso: só contagens e motivos (o executor do pipeline é de um repositório público). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const P = require('./programa.js'), C = require('./conferencia.js'), E = require('../envio/programacao_envio.js'), RL = require('./retrato_le.js'), RS = require('./resumo.js');
const arg = (n, d) => { const k = process.argv.indexOf('--' + n); return k > 0 ? process.argv[k + 1] : d; };
const tem = (n) => process.argv.includes('--' + n);
const LOTE = path.dirname(__dirname);
const CAI = process.env.CAI_JSON || path.join(LOTE, '..', '..', 'automacao_acervo', 'geradores', 'acervo-cai-dados', 'saida', 'cai.json');
const carimbo = (ms) => { const s = new Date(ms - 3 * 36e5).toISOString(); return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) + ' ' + s.slice(11, 16); };
const n2 = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);

/* uma pasta: a folha (semana e, quando cabe, mês; PT e EN), conferencia.txt e resumo.json. Devolve { falhas } ou { resumo, texto } */
function pasta({ cai, linhas, lido, hoje, ref, gerado, geradoMs, saida, marca, mesSempre, retrato, tipo, progNome }) {
  fs.mkdirSync(saida, { recursive: true });
  const velho = path.join(saida, 'resumo.json'); if (fs.existsSync(velho)) fs.rmSync(velho);   // o resumo é o último a nascer: enquanto os arquivos mudam, ele não existe
  const r = P.gera({ cai, linhas, lido, hoje, ref, gerado, logo: fs.readFileSync(path.join(__dirname, 'logo_intrepid.png')), pasta: saida, linguas: ['pt', 'en'], marca, render: true, mesSempre });
  if (r.falhas.length) return { falhas: r.falhas };
  const L = [];
  L.push('CONFERÊNCIA DA FOLHA CONTRA O cai.json · cronograma-wecom', 'cai.json gerado em ' + cai.gerado + ' · ' + cai.atividades.length + ' atividades · ' + cai.ocorrencias.length + ' ocorrências',
    'hoje = ' + hoje + (r.ref !== hoje ? ' · referência do plano = ' + r.ref : '') + ' · Programação: ' + progNome + ' (' + (lido ? linhas.length + ' linha(s)' : 'NÃO LIDA') + ') · folha gerada em ' + gerado, '');
  const bloco = (nome, folha) => {
    const e = C.esperado(cai, folha.i, folha.f), porU = new Map();
    e.forEach((x) => { const k = x.u || 'SE'; const g = porU.get(k) || { n: 0, h: 0 }; g.n++; g.h += x.horas; porU.set(k, g); });
    const hf = folha.fatos.reduce((t, x) => t + x.h, 0), he = e.reduce((t, x) => t + x.horas, 0);
    L.push(nome + ' · ' + folha.i + ' a ' + folha.f, '  ocorrências: folha ' + folha.fatos.length + ' · cai.json ' + e.length + (folha.fatos.length === e.length ? ' · CONFERE' : ' · DIFERE'),
      '  horas de dupla na janela: folha ' + n2(hf) + ' · cai.json ' + n2(he) + (Math.abs(hf - he) < 1e-6 ? ' · CONFERE' : ' · DIFERE'),
      '  por usina (cai.json): ' + [...porU.entries()].sort().map(([k, g]) => k + ' ' + g.n + ' · ' + n2(g.h) + ' h').join(' | '),
      '  por usina (escrito na folha): ' + folha.grupos.map((g) => g.t + ' ' + g.n + ' · ' + Math.round(g.h) + ' h').join(' | '), '');
  };
  bloco('SEMANA', r.linguas.pt.semana.folha); if (r.linguas.pt.mes) bloco('MÊS', r.linguas.pt.mes.folha);
  const res = RS.monta({ r, lido, gerado, geradoMs, retrato, cai, tipo, le: (f) => fs.readFileSync(f) });
  L.push('Situação na semana: ' + JSON.stringify(res.resumo), 'Chave do reenvio: ' + res.chave, '', 'ARQUIVOS');
  Object.entries(r.linguas).forEach(([lg, x]) => [x.semana, x.mes].filter(Boolean).forEach((y) => {
    y.png.forEach((p) => L.push('  ' + path.basename(p.arquivo) + ' · ' + p.largura + '×' + p.altura + ' · ' + p.bytes + ' bytes · sha256 ' + sha(p.arquivo)));
    L.push('  ' + path.basename(y.pdf.arquivo) + ' · ' + y.pdf.paginas + ' página(s) · ' + y.pdf.bytes + ' bytes · sha256 ' + sha(y.pdf.arquivo)); }));
  const texto = E.texto({ resumo: res.resumo, mes: res.mes ? { pt: res.mes.pt, en: res.mes.en } : null });
  L.push('', 'MENSAGEM QUE ACOMPANHA (markdown em português, msgtype "markdown")', '---', texto, '---');
  fs.writeFileSync(path.join(saida, 'conferencia.txt'), L.join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(saida, 'resumo.json'), JSON.stringify(res), 'utf8');   // por último
  return { resumo: res, conferencia: L.join('\n') };
}

if (require.main === module) {
  const cai = JSON.parse(fs.readFileSync(CAI, 'utf8')), prog = arg('prog', 'vazia'), raiz = path.resolve(arg('saida', path.join(LOTE, 'prova')));
  if (tem('pipeline')) {
    const agoraMs = arg('agora') ? Date.parse(arg('agora')) : Date.now();
    if (!Number.isFinite(agoraMs)) { console.error('--agora ilegível'); process.exit(2); }
    const ret = RL.le(fs.existsSync(prog) ? fs.readFileSync(prog, 'utf8') : null, agoraMs), alvos = P.alvos(agoraMs);
    console.log('retrato da Programação: ' + (ret.lido ? 'lido, ' + ret.linhas.length + ' linha(s), gravado há ' + Math.round((agoraMs - ret.ms) / 6e4) + ' min' : 'NÃO LIDO (' + ret.motivo + ')')
      + (ret.nomes_omitidos ? ' · ' + ret.nomes_omitidos + ' linha(s) sem nome no cadastro' : '') + ' · alvos: ' + (alvos.map((a) => a.tipo + ' ' + a.semana).join(', ') || 'nenhum'));
    let ruim = 0;
    for (const a of alvos) {
      const o = pasta({ cai, linhas: ret.linhas, lido: ret.lido, hoje: a.hoje, ref: a.ref, gerado: carimbo(agoraMs), geradoMs: agoraMs, saida: path.join(raiz, a.semana), retrato: ret, tipo: a.tipo, progNome: 'retrato' });
      if (o.falhas) { ruim += 1; console.error('semana ' + a.semana + ' (' + a.tipo + '): A FOLHA NÃO CONFERE; nenhum arquivo gerado · ' + o.falhas.length + ' falha(s) dos tipos ' + [...new Set(o.falhas.map((f) => (f.split(' · ')[1] || '').split(':')[0]))].join(', ')); continue; }
      const s = o.resumo, n = Object.keys(s.arquivos).length;
      console.log('semana ' + a.semana + ' (' + a.tipo + '): ' + s.resumo.ocorrencias + ' ocorrência(s), ' + s.resumo.horas + ' h, ' + s.resumo.comEquipe + ' com equipe, ' + s.resumo.aDefinir + ' a definir, ' + s.resumo.semDocumento
        + ' sem documento · lido ' + s.lido + ' · chave ' + s.chave + ' · ' + n + ' arquivo(s)' + (s.mes ? ' · com o mês' : ''));
    }
    process.exit(ruim ? 1 : 0);
  }
  const hoje = arg('hoje');
  if (!/^\d{4}-\d\d-\d\d$/.test(hoje || '')) { console.error('uso: node gera.js --hoje AAAA-MM-DD [--saida pasta] [--prog duble|vazia|arquivo.json]   ou   node gera.js --pipeline --prog retrato.json --saida pasta'); process.exit(2); }
  const linhas = prog === 'duble' ? require('../ensaio/duble_programacao.js').linhas(cai, '2026-11-01', '2027-01-31') : prog === 'vazia' ? [] : JSON.parse(fs.readFileSync(prog, 'utf8')).linhas;
  const o = pasta({ cai, linhas, lido: true, hoje, ref: arg('ref'), gerado: arg('gerado', carimbo(Date.now())), geradoMs: Date.now(), saida: raiz, marca: { pt: arg('marca', ''), en: arg('marca-en', arg('marca', '')) }, mesSempre: tem('mes'), retrato: null, tipo: 'prova', progNome: prog });
  if (o.falhas) { console.error('A FOLHA NÃO CONFERE; nenhum arquivo gerado:\n  ' + o.falhas.join('\n  ')); process.exit(1); }
  console.log(o.conferencia);
}

module.exports = { pasta, carimbo };
