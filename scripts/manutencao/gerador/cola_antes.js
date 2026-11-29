/* cronograma-wecom · cola ANTES do bloco.js: o que a página /acervo/cai/ define antes da vista Cronograma e que o desenho usa.
   CÓPIA das linhas 324–343, 359 e 375 de acervo-manutencao-cronograma/acervo/cai/index.html (e das equivalentes da página inglesa).
   Se a página mudar uma destas contas, este arquivo muda junto (o ensaio confere os números contra uma conta independente).
   Entram pelo contexto: DADOS_JSON, HOJE_, LOCALE_, SEMANA_JSON, MESES_JSON, MES_SEP_. Roda dentro de vm, sem navegador. */
const DADOS = JSON.parse(DADOS_JSON);
const HOJE = HOJE_;
const NOME_UFV = {M1:'Mauriti 1',M2:'Mauriti 2',M3:'Mauriti 3',M4:'Mauriti 4',M5:'Mauriti 5',M6:'Mauriti 6',M7:'Mauriti 7',M8:'Mauriti 8',M9:'Mauriti 9'};
const A = DADOS.A, O = DADOS.O.map(o => ({c:o[0], esc:o[1], u:o[2], ini:o[3], fim:o[4], h:o[5], desl:o[6], dias:o[7] || 1, ep:o[8] || o[1]}));
const at = c => A[c] || ['I','','(atividade)','','',0,'',0,'','',''];
const nf = (v,c=0) => v.toLocaleString(LOCALE_,{minimumFractionDigits:c,maximumFractionDigits:c});
const d2 = s => new Date(s+'T12:00:00');
const addD = (s,n) => { const d = d2(s); d.setDate(d.getDate()+n); return d.toISOString().slice(0,10); };
const SP = new Map((DADOS.sp || []).map(x => [x.dia, {n:x.nome, e:x.especie}]));
const util = s => { const w = d2(s).getDay(); return w !== 0 && w !== 6 && !SP.has(s); };
const uteisEm = (o, i, f) => { let n = 0; for (let d = o.ini < i ? i : o.ini, z = o.fim > f ? f : o.fim; d <= z; d = addD(d, 1)) if (util(d)) n++; return n; };
const hJan = (o, i, f) => o.h * Math.min(1, uteisEm(o, i, f) / (o.dias || 1));
const proxUtil = (s, lim) => { while (s < lim && !util(s)) s = addD(s, 1); return s; };
const ddmm = s => s.slice(8,10)+'/'+s.slice(5,7);
const SEMANA = JSON.parse(SEMANA_JSON);
const MESES = JSON.parse(MESES_JSON);
const semAc = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const PER = {mesAno:m => MESES[+m.slice(5,7) - 1] + MES_SEP_ + m.slice(0,4)};
/* o que só existe com tela: a folha não filtra, não redesenha e não abre detalhe */
const F = {u:'', q:''};
let VISTA = 'folha';
function passa(){ return true; }
function desenha(){}
var detOcorrencia = function(){};
const document = {getElementById:() => ({addEventListener(){}}), documentElement:{}, querySelector:() => null};
const window = {addEventListener(){}};
