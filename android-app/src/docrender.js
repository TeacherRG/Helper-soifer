// Рисование документа на листах A4 (150 точек на дюйм) и выдача PDF. Содержание — из docs.js.
import { pdfFromJpegs } from './docs.js';
import { drawQr } from './qr.js';

const W = 1240, H = 1754, M = 96;      // лист и поля
const CW = W - 2 * M;                  // ширина текста
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Hebrew", Arial, sans-serif';
const INK = '#1F1A14', MUTED = '#6B6155', LINE = '#CFC6B8', ACCENT = '#8A4B08';

const toJpeg = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a)), rej) : rej(new Error('jpeg'))), 'image/jpeg', 0.88));
const loadImage = (url) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });

/**
 * spec — из docSpec(); opts: { dir: 'ltr'|'rtl', qr: текст QR-кода, photos: [адреса картинок], page(n, of) -> 'стр. 1 из 2', info }
 * -> Uint8Array файла PDF
 */
export async function renderPdf(spec, opts = {}) {
  const rtl = opts.dir === 'rtl';
  const pages = [];
  let ctx, y;
  // всё считается от «начального» края листа: слева в русском и английском, справа в иврите
  const X = (x) => (rtl ? W - x : x);
  const font = (px, weight = 400) => { ctx.font = `${weight} ${px}px ${FONT}`; };
  const text = (s, x, yy, align = 'start') => { ctx.textAlign = align; ctx.fillText(s, X(x), yy); };
  const rule = (x1, x2, yy, color = LINE, w = 2) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(X(x1), yy); ctx.lineTo(X(x2), yy); ctx.stroke(); };
  /** перенос по словам; слишком длинное слово режется по буквам */
  const wrap = (s, maxW) => {
    const out = [];
    for (const para of String(s ?? '').split('\n')) {
      let line = '';
      for (let word of para.split(/\s+/).filter(Boolean)) {
        while (ctx.measureText(word).width > maxW) {
          let n = word.length - 1;
          while (n > 1 && ctx.measureText(word.slice(0, n)).width > maxW) n--;
          if (line) { out.push(line); line = ''; }
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        const tryLine = line ? `${line} ${word}` : word;
        if (ctx.measureText(tryLine).width > maxW && line) { out.push(line); line = word; } else line = tryLine;
      }
      out.push(line);
    }
    return out.length ? out : [''];
  };
  const FOOT = 104; // место под сноску и номер страницы
  const newPage = () => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK;
    pages.push(c);
    y = M;
  };
  const need = (h) => { if (y + h > H - M - FOOT) { newPage(); return true; } return false; };

  // --- шапка: название, номер-дата-версия, изделие; QR-код изделия — в дальнем углу
  newPage();
  const QR = 170;
  if (opts.qr) { try { drawQr(ctx, opts.qr, rtl ? M : W - M - QR, M - 10, QR); } catch {} }
  const headW = CW - (opts.qr ? QR + 30 : 0);
  font(46, 700); ctx.fillStyle = INK;
  for (const ln of wrap(spec.title, headW)) { y += 46; text(ln, M, y); y += 10; }
  y += 8;
  font(23, 400); ctx.fillStyle = MUTED;
  for (const m of spec.meta ?? []) for (const ln of wrap(m, headW)) { y += 26; text(ln, M, y); y += 6; }
  y = Math.max(y, M + (opts.qr ? QR : 0)) + 22;
  rule(M, W - M, y, ACCENT, 3);
  y += 14;

  const photos = (await Promise.all((opts.photos ?? []).map(loadImage))).filter(Boolean);
  const PH_COLS = 3, PH_GAP = 18, PH_W = (CW - PH_GAP * (PH_COLS - 1)) / PH_COLS, PH_H = Math.round(PH_W * 0.78);
  for (const [bi, b] of spec.blocks.entries()) {
    ctx.fillStyle = INK;
    if (b.h) {
      // заголовок не остаётся один внизу листа: вместе с ним должно поместиться начало раздела
      const nx = spec.blocks[bi + 1];
      need(nx?.photos ? PH_H + 110 : nx?.table ? 210 : nx?.lines ? 190 : 130);
      y += 40;
      font(21, 700); ctx.fillStyle = ACCENT;
      text(String(b.h).toUpperCase(), M, y);
      y += 12; rule(M, W - M, y); y += 6;
    } else if (b.kv) {
      const KW = CW * 0.36, VW = CW - KW - 16;
      for (const [k, v] of b.kv) {
        font(23, 400); const kl = wrap(k, KW - 12);
        font(25, 600); const vl = wrap(v, VW);
        const rows = Math.max(kl.length, vl.length);
        const h = rows * 31 + 14;
        need(h);
        font(23, 400); ctx.fillStyle = MUTED; kl.forEach((ln, i) => text(ln, M, y + 31 + i * 31));
        font(25, 600); ctx.fillStyle = INK; vl.forEach((ln, i) => text(ln, M + KW + 16, y + 31 + i * 31));
        y += h; rule(M, W - M, y, LINE, 1);
      }
    } else if (b.p) {
      font(25, 400);
      for (const ln of wrap(b.p, CW)) { need(36); y += 36; text(ln, M, y); }
      y += 8;
    } else if (b.table) {
      const { head, rows, widths, end = [] } = b.table;
      const ws = (widths ?? head.map(() => 1 / head.length)).map((f) => f * CW);
      const xs = ws.map((_, i) => M + ws.slice(0, i).reduce((a, n) => a + n, 0));
      const drawRow = (cells, bold) => {
        font(bold ? 21 : 24, bold ? 700 : 400);
        const lines = cells.map((cell, i) => wrap(cell, ws[i] - 16));
        const h = Math.max(...lines.map((l) => l.length)) * 32 + 16;
        const fresh = need(h);
        ctx.fillStyle = bold ? MUTED : INK;
        lines.forEach((ls, i) => ls.forEach((ln, k) => (end.includes(i) ? text(ln, xs[i] + ws[i], y + 32 + k * 32, 'end') : text(ln, xs[i], y + 32 + k * 32))));
        y += h; rule(M, W - M, y, LINE, bold ? 2 : 1);
        return fresh;
      };
      drawRow(head, true);
      for (const r of rows) if (y + 60 > H - M - FOOT) { newPage(); drawRow(head, true); drawRow(r, false); } else drawRow(r, false);
      y += 6;
    } else if (b.lines) {
      for (let i = 0; i < b.lines; i++) {
        if (i >= 3 && y + 54 > H - M - FOOT) break; // строки для записи не переносятся на новый лист ради одной-двух
        need(54); y += 54; rule(M, W - M, y, LINE, 1.5);
      }
      y += 10;
    } else if (b.sign) {
      need(140);
      y += 96;
      const cw = (CW - 60) / b.sign.length;
      b.sign.forEach((label, i) => {
        const x = M + i * (cw + 60);
        rule(x, x + cw, y, INK, 1.5);
        font(21, 400); ctx.fillStyle = MUTED; text(label, x, y + 30);
      });
      y += 44;
    } else if (b.photos && photos.length) {
      const COLS = PH_COLS, GAP = PH_GAP, cw = PH_W, ch = PH_H;
      for (let i = 0; i < photos.length; i += COLS) {
        need(ch + GAP + 10);
        y += 14;
        photos.slice(i, i + COLS).forEach((img, k) => {
          const x0 = M + k * (cw + GAP);
          const left = rtl ? W - x0 - cw : x0;
          ctx.fillStyle = '#F4EFE6'; ctx.fillRect(left, y, cw, ch);
          const s = Math.min(cw / img.naturalWidth, ch / img.naturalHeight);
          const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
          ctx.drawImage(img, left + (cw - iw) / 2, y + (ch - ih) / 2, iw, ih);
          ctx.strokeStyle = LINE; ctx.lineWidth = 1; ctx.strokeRect(left, y, cw, ch);
        });
        y += ch + GAP - 14;
      }
      y += 10;
    }
  }

  // --- сноска и номер страницы на каждом листе
  pages.forEach((c, i) => {
    ctx = c.getContext('2d');
    ctx.direction = rtl ? 'rtl' : 'ltr';
    let fy = H - M - FOOT + 40;
    rule(M, W - M, fy - 24, LINE, 1);
    font(19, 400); ctx.fillStyle = MUTED;
    for (const ln of wrap(spec.footer ?? '', CW).slice(0, 3)) { text(ln, M, fy); fy += 26; }
    font(19, 400);
    text(opts.page ? opts.page(i + 1, pages.length) : `${i + 1} / ${pages.length}`, W - M, H - M + 6, 'end');
    if (spec.meta?.[0]) text(spec.meta[0], M, H - M + 6);
  });

  const jpegs = [];
  for (const c of pages) jpegs.push({ jpeg: await toJpeg(c), w: W, h: H });
  return pdfFromJpegs(jpegs, opts.info ?? {});
}
