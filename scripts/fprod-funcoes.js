'use strict';
/*
 * fprod-funcoes.js — a ferramenta da lista versionada das tabelas da funcao de produtividade (lote fprod-auto, 20/11/2026).
 *
 * As tabelas sao publicadas pelo ONS no portal SINtegre, com login: nao ha endereco aberto de onde o pipeline as busque sozinho, e
 * este repositorio e publico. Por isso o CONTEUDO fica no conteiner privado `dados` (prefixo fprod/funcoes/), e o repositorio guarda
 * so a LISTA (`fprod-funcoes.json`): qual arquivo vale para qual usina e mes, com o sha256 de cada um. O gen-fprod.js le so o que a
 * lista declara e recusa arquivo com outro hash.
 *
 *   node scripts/fprod-funcoes.js lista <pasta> [<pasta>…]   le os *_Funcao.csv das usinas do conjunto nas pastas e acrescenta a
 *                                                            lista os que ela ainda nao tem (nao grava nada no conteiner)
 *   node scripts/fprod-funcoes.js envia <pasta> [<pasta>…]   grava no conteiner os arquivos DA LISTA que ainda nao estao la
 *                                                            (so cria: arquivo ja gravado com outro conteudo e recusado)
 *
 * Nome do arquivo do ONS: <CEG>_<NOME DA USINA>_<AAAAMMDD publicacao>_<AAAAMMDD vigencia>_Funcao.csv. O mes de cada coluna vem so
 * com o nome (Out, Nov, Dez): vale o primeiro mes de calendario com esse nome a partir da vigencia. A lista leva os meses
 * escritos (AAAA-MM), para a decisao ficar no historico do repositorio e ser revista antes de subir.
 */
const fs = require('fs');
const path = require('path');
const L = require('./lib-fprod');

const LISTA = process.env.FPROD_LISTA || path.join(__dirname, 'fprod-funcoes.json');
const PREFIXO = 'fprod/funcoes/';
const RE = /^(\d{6}-\d)_(.+)_(\d{4})(\d{2})(\d{2})_(\d{4})(\d{2})(\d{2})_Funcao\.csv$/;
const usinaDoCeg = (c) => L.UU.find((u) => L.CEG[u] === c) || null;

function achados(pastas) {
  const o = [];
  for (const p of pastas) for (const n of fs.readdirSync(p).sort()) {
    const m = RE.exec(n), u = m && usinaDoCeg(m[1]);
    if (u) o.push({ caminho: path.join(p, n), nome: n, m, usina: u });
  }
  return o;
}
function entrada(a) {
  const m = a.m, bytes = fs.readFileSync(a.caminho), F = L.leFuncao(bytes.toString('utf8'));
  const publicada = m[3] + '-' + m[4] + '-' + m[5], vigente = m[6] + '-' + m[7] + '-' + m[8];
  if (m[8] !== '01') throw new Error(a.nome + ': vigencia que nao comeca no dia 1 (' + vigente + ')');
  const meses = [];
  let c = vigente.slice(0, 7);
  for (let i = 0; i < 12; i++, c = L.mesSeguinte(c)) if (F[+c.slice(5)]) meses.push(c);
  if (meses.length !== Object.keys(F).length) throw new Error(a.nome + ': mes repetido ou sem lugar nos 12 meses da vigencia');
  return { usina: a.usina, ceg: m[1], publicada, vigente_de: vigente, arquivo: a.nome, blob: PREFIXO + m[1] + '_' + m[3] + m[4] + m[5] + '_' + m[6] + m[7] + m[8] + '_Funcao.csv', sha256: L.sha256(bytes), meses };
}
const leLista = () => (fs.existsSync(LISTA) ? JSON.parse(fs.readFileSync(LISTA, 'utf8')) : { tabelas: [] });

function lista(pastas) {
  const J = leLista(), novas = [];
  for (const a of achados(pastas)) {
    const e = entrada(a), ja = J.tabelas.find((t) => t.blob === e.blob);
    if (ja) { if (ja.sha256 !== e.sha256) throw new Error(a.nome + ': ja esta na lista com outro conteudo (tabela publicada nao muda sob o mesmo nome)'); continue; }
    const choque = J.tabelas.concat(novas).filter((t) => t.usina === e.usina && t.meses.some((x) => e.meses.indexOf(x) >= 0));
    if (choque.length) throw new Error(a.nome + ': ' + e.usina + ' ja tem tabela para ' + e.meses.join(', ') + ' (' + choque.map((t) => t.arquivo).join('; ') + '). Publicacao que SUBSTITUI outra: tirar o mes da entrada antiga, a mao, e rodar de novo');
    novas.push(e);
  }
  if (!novas.length) { console.log('nada novo: a lista ja tem as ' + J.tabelas.length + ' tabelas das pastas'); return; }
  J.tabelas = J.tabelas.concat(novas).sort((a, b) => (a.usina + a.publicada < b.usina + b.publicada ? -1 : 1));
  const txt = JSON.stringify(J, null, 1) + '\n';
  JSON.parse(txt);
  fs.writeFileSync(LISTA, txt);
  novas.forEach((e) => console.log('+ ' + e.usina + ' · publicada ' + e.publicada + ' · ' + e.meses.join(', ') + ' · ' + e.arquivo));
  console.log(path.basename(LISTA) + ': ' + J.tabelas.length + ' tabelas');
}

async function envia(pastas) {
  const J = leLista(), A = achados(pastas);
  const c = require('./lib-conteiner').conteiner(process.env.OUT || 'dados');
  let criados = 0;
  for (const t of J.tabelas) {
    const a = A.find((x) => x.nome === t.arquivo);
    if (!a) throw new Error('nao achei ' + t.arquivo + ' nas pastas dadas');
    const bytes = fs.readFileSync(a.caminho);
    if (L.sha256(bytes) !== t.sha256) throw new Error(t.arquivo + ': o arquivo da pasta nao e o da lista');
    const b = c.getBlockBlobClient(t.blob);
    if (await b.exists()) {
      if (L.sha256(await b.downloadToBuffer()) !== t.sha256) throw new Error(t.blob + ': ja esta no conteiner com OUTRO conteudo; nada foi regravado');
      console.log('= ' + t.blob); continue;
    }
    await b.upload(bytes, bytes.length, { conditions: { ifNoneMatch: '*' }, blobHTTPHeaders: { blobContentType: 'text/csv; charset=utf-8' } });
    criados++; console.log('+ ' + t.blob);
  }
  console.log(criados + ' criados, ' + (J.tabelas.length - criados) + ' ja estavam');
}

if (require.main === module) {
  const [modo, ...pastas] = process.argv.slice(2);
  if (['lista', 'envia'].indexOf(modo) < 0 || !pastas.length) { console.error('uso: node scripts/fprod-funcoes.js lista|envia <pasta> [<pasta>…]'); process.exit(2); }
  Promise.resolve().then(() => (modo === 'lista' ? lista(pastas) : envia(pastas))).catch((e) => { console.error('ERRO: ' + e.message); process.exit(1); });
}
module.exports = { entrada, achados, PREFIXO };
