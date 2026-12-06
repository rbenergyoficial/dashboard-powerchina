/* cronograma-wecom · DUBLÊ do robô de grupo do WeCom (NÃO é o WeCom: não prova a rota, o grupo, a chave nem os códigos de erro reais).
 * Aceita o que o boletim_envio.js manda hoje com sucesso e recusa o que passa dos limites registrados no projeto: texto em msgtype "text" (e, desde 04/12/2026, markdown até 4096 bytes)
 * até 2048 bytes, imagem PNG ou JPG até 2 MB com md5 que confere, arquivo até 20 MB por upload_media (multipart com name="media",
 * filename e filelength iguais ao conteúdo), no máximo 20 mensagens por minuto. Os errcode daqui são do dublê (9xxx), não os da Tencent. */
'use strict';
const crypto = require('crypto');
const CHAVE = 'ensaio00-0000-4000-8000-000000000000';
const ROBO = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' + CHAVE;

function cria() {
  const S = { mensagens: [], uploads: [], midias: new Map(), recusas: [] };
  const nega = (c, m) => { S.recusas.push(c + ' ' + m); return { status: 200, j: { errcode: c, errmsg: 'duble: ' + m } }; };
  S.posta = async (url, corpo, tipo) => {
    const u = new URL(url);
    if (u.hostname !== 'qyapi.weixin.qq.com' || u.searchParams.get('key') !== CHAVE) return nega(9001, 'endereço ou chave que não é a do ensaio');
    if (u.pathname.endsWith('/upload_media')) {
      const m = /boundary=(.+)$/.exec(tipo || ''); if (!m || u.searchParams.get('type') !== 'file') return nega(9002, 'upload sem boundary ou sem type=file');
      const txt = corpo.toString('latin1'), cab = /name="media"; filename="([^"]+)"; filelength=(\d+)\r\n[^\r]*\r\n\r\n/.exec(txt);
      if (!cab) return nega(9003, 'multipart sem name="media", filename e filelength');
      const ini = cab.index + cab[0].length, fim = txt.lastIndexOf('\r\n--' + m[1] + '--'), dados = corpo.slice(ini, fim);
      if (dados.length !== +cab[2]) return nega(9004, 'filelength diferente do conteúdo');
      if (dados.length < 5 || dados.length > 20 * 1024 * 1024) return nega(9005, 'arquivo fora de 5 bytes a 20 MB');
      const id = 'midia-' + (S.uploads.length + 1); S.uploads.push({ nome: cab[1], bytes: dados.length, sha: crypto.createHash('sha256').update(dados).digest('hex') }); S.midias.set(id, cab[1]);
      return { status: 200, j: { errcode: 0, type: 'file', media_id: id } };
    }
    if (!u.pathname.endsWith('/send')) return nega(9006, 'caminho desconhecido');
    let j; try { j = JSON.parse(corpo); } catch (e) { return nega(9007, 'corpo que não é JSON'); }
    const agora = Date.now(); if (S.mensagens.filter((x) => agora - x.t < 60000).length >= 20) return nega(9008, 'mais de 20 mensagens por minuto');
    if (j.msgtype === 'text') { if (!j.text || !j.text.content || Buffer.byteLength(j.text.content, 'utf8') > 2048) return nega(9010, 'texto vazio ou acima de 2048 bytes'); S.mensagens.push({ t: agora, tipo: 'text', texto: j.text.content }); }
    else if (j.msgtype === 'markdown') { if (!j.markdown || !j.markdown.content || Buffer.byteLength(j.markdown.content, 'utf8') > 4096) return nega(9015, 'markdown vazio ou acima de 4096 bytes'); S.mensagens.push({ t: agora, tipo: 'markdown', texto: j.markdown.content }); }   // cronograma-wecom-minimal (04/12/2026)
    else if (j.msgtype === 'image') { const b = Buffer.from((j.image || {}).base64 || '', 'base64');
      if (b.length > 2 * 1024 * 1024) return nega(9011, 'imagem acima de 2 MB');
      if (crypto.createHash('md5').update(b).digest('hex') !== j.image.md5) return nega(9012, 'md5 da imagem não confere');
      S.mensagens.push({ t: agora, tipo: 'image', bytes: b.length }); }
    else if (j.msgtype === 'file') { if (!S.midias.has((j.file || {}).media_id)) return nega(9013, 'media_id desconhecido'); S.mensagens.push({ t: agora, tipo: 'file', nome: S.midias.get(j.file.media_id) }); }
    else return nega(9014, 'msgtype não aceito no ensaio: ' + j.msgtype);
    return { status: 200, j: { errcode: 0, errmsg: 'ok' } };
  };
  return S;
}
/* o registro em memória, com a mesma gravação condicional do registro de verdade (reserva só se não existe) */
function registro() {
  const blobs = new Map(), semanas = new Map(); let n = 0;
  return { blobs, semanas,
    async le(seg) { return semanas.get(seg) || null; },
    async reserva(id, corpo) { if (blobs.has(id)) return false; n += 1; blobs.set(id, { corpo, etag: 'e' + n }); return 'e' + n; },
    async fecha(id, corpo, etag) { const b = blobs.get(id); if (!b || b.etag !== etag) throw new Error('etag não confere'); b.corpo = corpo; },
    async anota(seg, corpo) { semanas.set(seg, corpo); } };
}
module.exports = { cria, registro, ROBO, CHAVE };
