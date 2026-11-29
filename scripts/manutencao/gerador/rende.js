/* cronograma-wecom · SVG -> PNG e PDF pelo conversor que o projeto já usa: o Chrome sem janela (o mesmo do Boletim de Desempenho,
 * dashboard-github/scripts/boletim/render_ci.py: --screenshot e --print-to-pdf). No pipeline, google-chrome; no PC, o Chrome do Windows.
 *   PNG: uma imagem por página, 1600×1131 CSS a 2× = 3200×2262. Se passar de 2 MB (limite da imagem no robô do WeCom), cai para 1,5× e 1×.
 *   PDF: A4 paisagem, uma página por SVG, VETORIAL (o texto é selecionável; o do navegador era imagem).
 * Perfil próprio e descartável (--user-data-dir): não toca no Chrome aberto de quem roda. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');

const LIMITE_IMG = 2 * 1024 * 1024, LIMITE_ARQ = 20 * 1024 * 1024;
function chrome() {
  const c = [process.env.CHROME, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  const achou = c.find((p) => !path.isAbsolute(p) || fs.existsSync(p));
  if (!achou) throw new Error('Chrome não encontrado (defina CHROME)');
  return achou;
}
const url = (p) => 'file:///' + path.resolve(p).replace(/\\/g, '/').replace(/ /g, '%20');
function roda(args, perfil) {
  const base = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--disable-extensions', '--user-data-dir=' + perfil];
  if (process.platform === 'linux') base.push('--no-sandbox');
  const r = spawnSync(chrome(), base.concat(args), { timeout: 120000, windowsHide: true });
  if (r.error) throw r.error;
}
function dimensoes(buf) {
  if (!buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw new Error('não é PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}
const CSS = 'html,body{margin:0;padding:0;background:#fff}svg{display:block}';

/* svgs -> [arquivos PNG]; cada um com no máximo 2 MB */
function png(svgs, pasta, nome, W, H) {
  fs.mkdirSync(pasta, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cronwecom-')), out = [];
  try {
    svgs.forEach((svg, n) => {
      const html = path.join(tmp, 'p' + n + '.html'), alvo = path.join(pasta, nome + (svgs.length > 1 ? '_p' + (n + 1) : '') + '.png');
      fs.writeFileSync(html, '<!doctype html><meta charset="utf-8"><style>' + CSS + '</style>' + svg, 'utf8');
      let ok = false;
      for (const esc of [2, 1.5, 1]) {
        fs.rmSync(alvo, { force: true });
        roda(['--force-device-scale-factor=' + esc, '--window-size=' + W + ',' + H, '--virtual-time-budget=2000', '--screenshot=' + alvo, url(html)], path.join(tmp, 'perfil'));
        if (!fs.existsSync(alvo)) throw new Error('o Chrome não gravou ' + path.basename(alvo));
        const b = fs.readFileSync(alvo), d = dimensoes(b);
        if (d[0] !== Math.round(W * esc) || d[1] !== Math.round(H * esc)) throw new Error('PNG com ' + d.join('×') + ', esperado ' + Math.round(W * esc) + '×' + Math.round(H * esc));
        if (b.length <= LIMITE_IMG) { out.push({ arquivo: alvo, bytes: b.length, largura: d[0], altura: d[1], escala: esc }); ok = true; break; }
      }
      if (!ok) throw new Error('RECUSADO: imagem acima de 2 MB mesmo a 1×: ' + path.basename(alvo));
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return out;
}

/* svgs -> um PDF A4 paisagem, uma página por SVG */
function pdf(svgs, pasta, nome) {
  fs.mkdirSync(pasta, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cronwecom-')), alvo = path.join(pasta, nome + '.pdf');
  try {
    const html = path.join(tmp, 'folha.html');
    fs.writeFileSync(html, '<!doctype html><meta charset="utf-8"><style>@page{size:297mm 210mm;margin:0}' + CSS
      + '.p{width:297mm;height:210mm;overflow:hidden;break-after:page}.p:last-child{break-after:auto}.p svg{width:297mm;height:210mm}</style>'
      + svgs.map((s) => '<div class="p">' + s + '</div>').join(''), 'utf8');
    fs.rmSync(alvo, { force: true });
    roda(['--no-pdf-header-footer', '--virtual-time-budget=2000', '--print-to-pdf=' + alvo, url(html)], path.join(tmp, 'perfil'));
    if (!fs.existsSync(alvo)) throw new Error('o Chrome não gravou ' + path.basename(alvo));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const b = fs.readFileSync(alvo), r = conferePdf(b, svgs.length);
  if (r) throw new Error('RECUSADO: ' + r);
  return { arquivo: alvo, bytes: b.length, paginas: svgs.length };
}
function paginasPdf(b) { const t = b.toString('latin1'), m = [...t.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)].concat([...t.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)]); return m.length ? Math.max(...m.map((x) => +x[1])) : (t.match(/\/Type\s*\/Page\b(?!s)/g) || []).length; }
function conferePdf(b, paginas) {
  if (b.slice(0, 5).toString('latin1') !== '%PDF-') return 'arquivo que não começa em %PDF-';
  if (!/%%EOF\s*$/.test(b.slice(-32).toString('latin1'))) return 'PDF sem %%EOF no fim';
  if (b.length > LIMITE_ARQ) return 'PDF acima de 20 MB';
  const n = paginasPdf(b); if (n !== paginas) return 'PDF com ' + n + ' página(s), esperado ' + paginas;
  return '';
}

module.exports = { png, pdf, conferePdf, paginasPdf, dimensoes, LIMITE_IMG, LIMITE_ARQ };
