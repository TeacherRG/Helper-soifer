// QR-коды работ. В коде — только адрес с id работы, без имён и цен:
//   https://teacherrg.github.io/Helper-soifer/app/#w=<id>
// Камера телефона откроет по нему веб-версию; сканер внутри приложения сразу открывает карточку работы.
import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';

export const QR_BASE = 'https://teacherrg.github.io/Helper-soifer/app/#w=';
export const qrText = (w) => QR_BASE + w.id;
/** id работы из прочитанного кода (наш адрес или «sofer-day:w:<id>»); null — код не наш */
export function workIdFrom(text) {
  const m = String(text ?? '').match(/(?:[#?&]w=|sofer-day:w:)([a-z0-9]{4,40})/i);
  return m ? m[1] : null;
}

function matrix(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q;
}
export function qrSvgFor(text) {
  return matrix(text).createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
export function drawQr(ctx, text, x, y, size) {
  const q = matrix(text);
  const n = q.getModuleCount();
  const cell = size / (n + 4);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(x + (c + 2) * cell, y + (r + 2) * cell, Math.ceil(cell), Math.ceil(cell));
}
function fitText(ctx, text, maxW, px, weight = 600) {
  let size = px;
  do ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  while (ctx.measureText(text).width > maxW && --size > 10);
}
/** наклейка: QR и подпись под ним */
function drawLabel(ctx, x, y, w, h, item, dir) {
  const qs = Math.min(w, h - 64);
  drawQr(ctx, item.text, x + (w - qs) / 2, y, qs);
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.direction = dir;
  fitText(ctx, item.title, w - 8, 26);
  ctx.fillText(item.title, x + w / 2, y + qs + 28);
  if (item.sub) {
    fitText(ctx, item.sub, w - 8, 18, 400);
    ctx.fillText(item.sub, x + w / 2, y + qs + 54);
  }
}
const toPng = (c) => new Promise((r) => c.toBlob((b) => b.arrayBuffer().then((a) => r(new Uint8Array(a))), 'image/png'));

/** одна наклейка 600×700 px */
export async function labelPng(item, dir = 'ltr') {
  const c = document.createElement('canvas');
  c.width = 600;
  c.height = 700;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  drawLabel(ctx, 30, 20, 540, 670, item, dir);
  return toPng(c);
}
/** лист A4 (150 точек на дюйм): 3 × 4 наклейки на странице, страниц сколько нужно */
export async function sheetPngs(items, dir = 'ltr', heading = '') {
  const W = 1240, H = 1754, COLS = 3, ROWS = 4, M = 60, TOP = 90;
  const cw = (W - 2 * M) / COLS, ch = (H - TOP - M) / ROWS;
  const pages = [];
  for (let p = 0; p * COLS * ROWS < items.length; p++) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#555';
    ctx.font = '400 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.direction = dir;
    ctx.fillText(heading, W / 2, 50);
    ctx.strokeStyle = '#ccc';
    ctx.setLineDash([8, 8]);
    items.slice(p * COLS * ROWS, (p + 1) * COLS * ROWS).forEach((it, i) => {
      const x = M + (i % COLS) * cw, y = TOP + Math.floor(i / COLS) * ch;
      ctx.strokeRect(x, y, cw, ch);
      drawLabel(ctx, x + 24, y + 20, cw - 48, ch - 30, it, dir);
    });
    pages.push(await toPng(c));
  }
  return pages;
}

// --- чтение кода ---
let detector;
async function detect(src, canvas) {
  if ('BarcodeDetector' in window) {
    try {
      detector ??= new window.BarcodeDetector({ formats: ['qr_code'] });
      const r = await detector.detect(src);
      if (r[0]?.rawValue) return r[0].rawValue;
    } catch {
      detector = null;
    }
  }
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw || !sh) return null;
  const k = Math.min(1, 800 / Math.max(sw, sh));
  canvas.width = Math.round(sw * k);
  canvas.height = Math.round(sh * k);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}
/** код с фотографии */
export async function decodeFile(file) {
  const bmp = await createImageBitmap(file);
  return detect(bmp, document.createElement('canvas'));
}
/** сканер с камеры: вызывает onCode(text) для каждого прочитанного кода; возвращает stop() */
export async function startCamera(video, onCode) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  await video.play();
  const canvas = document.createElement('canvas');
  let alive = true;
  (async function loop() {
    while (alive) {
      const code = await detect(video, canvas).catch(() => null);
      if (code && alive) onCode(code);
      await new Promise((r) => setTimeout(r, 250));
    }
  })();
  return () => {
    alive = false;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}
