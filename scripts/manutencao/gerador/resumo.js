/* cronograma-wecom (28/11/2026) · o RESUMO que o pipeline grava ao lado dos arquivos da folha (dados/manutencao/<segunda>/resumo.json) e
 * que o timer do Function App (envio/manutencao_envio.js) lê para decidir e mandar, sem gerar nada.
 * Leva: a semana, se a Programação foi lida, os números da mensagem, os fatos da folha da semana que formam a CHAVE do reenvio (ocorrência,
 * data, situação, documento e equipe), a chave, e os arquivos (nome, bytes e sha256) separados em `semana` e `mes`.
 * O resumo é gravado POR ÚLTIMO: o timer confere o sha256 de cada arquivo contra ele e não reserva o envio enquanto não baterem. */
'use strict';
const crypto = require('crypto'), path = require('path');
const E = require('../envio/programacao_envio.js'), P = require('./programa.js');
const VERSAO = 1;
const FATO = ['c', 'ep', 'ini', 'fim', 'sit', 'doc', 'eq'];   // os campos que entram na chave (programacao_envio.chave)

/* r = o que P.gera devolveu (com render); le(arquivo) devolve o Buffer do arquivo gravado */
function monta({ r, lido, gerado, geradoMs, retrato, cai, tipo, le }) {
  const pt = r.linguas.pt, fatos = pt.semana.folha.fatos.map((x) => { const o = {}; FATO.forEach((k) => { o[k] = x[k]; }); return o; });
  const arqs = {}, um = (arquivo) => { const b = le(arquivo), nome = path.basename(arquivo); arqs[nome] = { bytes: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }; return nome; };
  const grupo = (qual) => { const imagens = [], arquivos = [];
    Object.keys(r.linguas).forEach((lg) => { const y = r.linguas[lg][qual]; if (!y) return; y.png.forEach((p) => imagens.push(um(p.arquivo))); if (y.pdf) arquivos.push(um(y.pdf.arquivo)); });
    return { imagens, arquivos }; };
  const semana = grupo('semana');
  const mes = pt.mes ? Object.assign({ pt: pt.mes.folha.titulo, en: (r.linguas.en && r.linguas.en.mes ? r.linguas.en.mes.folha.titulo : pt.mes.folha.titulo) }, grupo('mes')) : null;
  return { versao: VERSAO, semana: r.plano.semana.slice(), tipo: tipo || null, hoje: r.hoje, ref: r.ref, gerado, gerado_ms: geradoMs, lido: !!lido,
    retrato: { ms: (retrato && retrato.ms) || null, motivo: (retrato && retrato.motivo) || null, nomes_omitidos: (retrato && retrato.nomes_omitidos) || 0 },
    cai_gerado: cai.gerado || null, resumo: P.resumo(pt.semana.folha), fatos, chave: E.chave(fatos), linguas: Object.keys(r.linguas), arquivos_semana: semana, mes, arquivos: arqs };
}

module.exports = { monta, VERSAO, FATO };
