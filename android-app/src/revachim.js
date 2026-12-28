// «Сетка и линейка» — проверка шиура букв и пробелов (רווחים) по фото: поверх снимка клафа ложится сетка
// с шагом в ширину буквы, линейка меряет пробел в «буквах» и подсказывает, не похож ли он на шиур паршии.
// Всё считается в телефоне, снимок никуда не уходит. Перенесено из отдельной страницы Stam_revachim.

/** пороги в ширинах буквы: обычный пробел между словами, подозрение на шиур паршии, шиур паршии */
export const GAP = { word: 1.5, doubt: 6, wide: 9 };

/** что значит пробел шириной в `letters` букв: 'wide' | 'doubt' | 'word' | '' (между порогами — без вывода) */
export function gapVerdict(letters) {
  if (!Number.isFinite(letters) || letters < 0) return '';
  if (letters >= GAP.wide) return 'wide';
  if (letters >= GAP.doubt) return 'doubt';
  if (letters <= GAP.word) return 'word';
  return '';
}

/**
 * Ширина буквы по снимку: медиана длин тёмных отрезков в строках пикселей, взятых с шагом `step`.
 * `data` — RGBA подряд (как у ImageData). Нет подходящих отрезков — 0.
 */
export function letterWidth(data, width, height, { step = 15, dark = 120, min = 10, max = 120 } = {}) {
  const runs = [];
  for (let y = Math.min(10, height - 1); y >= 0 && y < height; y += step) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const i = (y * width + x) * 4;
      const isDark = x < width && (data[i] + data[i + 1] + data[i + 2]) / 3 < dark;
      if (isDark && start < 0) start = x;
      else if (!isDark && start >= 0) {
        const w = x - start;
        if (x < width && w >= min && w <= max) runs.push(w); // отрезок, упёршийся в край кадра, не считаем
        start = -1;
      }
    }
  }
  if (!runs.length) return 0;
  runs.sort((a, b) => a - b);
  return runs[Math.floor(runs.length / 2)];
}

/** длина линейки в ширинах буквы */
export const lettersIn = (dist, grid) => (grid > 0 ? dist / grid : 0);

// --- экран ------------------------------------------------------------------------------------
const DETECT_SIDE = 1500; // автоопределение считается по уменьшенной копии: быстрее и не зависит от размера снимка
const st = { img: null, url: '', rot: 0, zoom: 1, min: 1, max: 8, panX: 0, panY: 0, fitted: false, grid: 30, sx: 0, sy: 0, alpha: 0.15, ruler: false, a: null, b: null };
let ui = null; // { root, box, canvas, ctx, t, toast, rerender }
let observer = null;
let listening = false;
const pointers = new Map();
let pinch = null;
let drag = null;
let measuring = false;

const rotated = () => st.rot === 90 || st.rot === 270;
const viewW = () => (st.img ? (rotated() ? st.img.naturalHeight : st.img.naturalWidth) : 0);
const viewH = () => (st.img ? (rotated() ? st.img.naturalWidth : st.img.naturalHeight) : 0);
const gridMax = () => Math.max(150, Math.round(viewW() / 8));
const q = (sel) => ui?.root.querySelector(sel);

export const hasImage = () => !!st.img;

export function view(t, esc) {
  const pick = (primary) => `<label class="btn ${primary ? 'primary' : ''}">${esc(t('rv.camera'))}<input type="file" accept="image/*" capture="environment" data-rvphoto hidden></label>
      <label class="btn">${esc(t('rv.gallery'))}<input type="file" accept="image/*" data-rvphoto hidden></label>`;
  if (!st.img) return `<section class="card"><p class="muted">${esc(t('rv.intro'))}</p><div class="row">${pick(true)}</div></section>
    <p class="muted small">${esc(t('rv.note'))}</p>`;
  const range = (id, label, min, max, step, value, shown) => `<label class="rv-set"><span>${esc(label)}${shown === undefined ? '' : ` <b id="rv-${id}-val">${esc(shown)}</b>`}</span>
      <input type="range" data-rv="${id}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  return `<div class="rv-bar" dir="ltr">
      <button data-rv="rot" title="${esc(t('rv.rotate'))}" aria-label="${esc(t('rv.rotate'))}">↻ 90°</button>
      <button data-rv="ruler" class="${st.ruler ? 'on' : ''}" aria-pressed="${st.ruler}">📏 <span dir="auto">${esc(t('rv.ruler'))}</span></button>
    </div>
    <div class="rv-box" id="rv-box"><canvas id="rv-canvas"></canvas>
      <span class="rv-zoom" dir="ltr"><button data-rv="out" aria-label="${esc(t('rv.zoomOut'))}">−</button><output id="rv-zoom" aria-live="polite">100%</output><button data-rv="in" aria-label="${esc(t('rv.zoomIn'))}">+</button></span></div>
    <p class="rv-res" id="rv-res" aria-live="polite"></p>
    <section class="card">
      ${range('grid', t('rv.grid'), 10, gridMax(), 1, st.grid, `${st.grid} px`)}
      <div class="row"><button data-rv="auto">${esc(t('rv.auto'))}</button></div>
      ${range('sx', t('rv.shiftX'), 0, 100, 1, st.sx)}
      ${range('sy', t('rv.shiftY'), 0, 100, 1, st.sy)}
      ${range('alpha', t('rv.alpha'), 0, 1, 0.05, st.alpha)}
      <div class="row">${pick(false)}</div>
    </section>
    <p class="muted small">${esc(t('rv.note'))}</p>`;
}

function fit() {
  const { clientWidth: w, clientHeight: h } = ui.box;
  if (!st.img || !w || !h) return;
  st.min = Math.min((w * 0.95) / viewW(), (h * 0.95) / viewH());
  st.max = st.min * 8;
  st.zoom = st.min;
  st.panX = (w - viewW() * st.zoom) / 2;
  st.panY = (h - viewH() * st.zoom) / 2;
  st.fitted = true;
}

function resize() {
  if (!ui?.canvas.isConnected) return;
  const { clientWidth: w, clientHeight: h } = ui.box;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  ui.canvas.width = Math.round(w * dpr);
  ui.canvas.height = Math.round(h * dpr);
  ui.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!st.fitted) fit();
  else {
    st.min = Math.min((w * 0.95) / viewW(), (h * 0.95) / viewH());
    st.max = st.min * 8;
    st.zoom = Math.max(st.min, Math.min(st.max, st.zoom));
  }
  syncZoom();
  draw();
}

function syncZoom() {
  const out = q('#rv-zoom');
  if (!out) return;
  out.textContent = `${Math.round((st.zoom / st.min) * 100)}%`;
  q('[data-rv=in]').disabled = st.zoom >= st.max;
  q('[data-rv=out]').disabled = st.zoom <= st.min;
}

function setZoom(next, x = ui.box.clientWidth / 2, y = ui.box.clientHeight / 2) {
  const z = Math.max(st.min, Math.min(st.max, next));
  const k = z / st.zoom;
  st.panX = x - (x - st.panX) * k;
  st.panY = y - (y - st.panY) * k;
  st.zoom = z;
  syncZoom();
  draw();
}

function showResult() {
  const el = q('#rv-res');
  if (!el) return;
  const { t } = ui;
  if (!st.a || !st.b) return void (el.textContent = t(st.ruler ? 'rv.hintRuler' : 'rv.hint'));
  const dist = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y);
  const letters = lettersIn(dist, st.grid);
  const verdict = gapVerdict(Number(letters.toFixed(2)));
  el.textContent = t('rv.res', { px: Math.round(dist), n: letters.toFixed(2) });
  if (verdict) {
    const b = document.createElement('b');
    b.className = `rv-${verdict}`;
    b.textContent = ` ${t(`rv.v.${verdict}`)}`;
    el.append(b);
  }
}

function draw() {
  if (!ui?.canvas.isConnected) return;
  const { ctx } = ui;
  const { clientWidth: vw, clientHeight: vh } = ui.box;
  ctx.clearRect(0, 0, vw, vh);
  if (!st.img) return;
  const w = viewW(), h = viewH();
  ctx.save();
  ctx.translate(st.panX, st.panY);
  ctx.scale(st.zoom, st.zoom);
  ctx.save();
  if (st.rot === 90) ctx.translate(w, 0);
  else if (st.rot === 180) ctx.translate(w, h);
  else if (st.rot === 270) ctx.translate(0, h);
  ctx.rotate((st.rot * Math.PI) / 180);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(st.img, 0, 0);
  ctx.restore();
  // сетка: шаг — ширина буквы; рисуются только линии, попавшие в окно
  if (st.alpha > 0) {
    const g = st.grid;
    const x0 = Math.max(0, -st.panX / st.zoom), x1 = Math.min(w, (vw - st.panX) / st.zoom);
    const y0 = Math.max(0, -st.panY / st.zoom), y1 = Math.min(h, (vh - st.panY) / st.zoom);
    const ox = (g * st.sx) / 100, oy = (g * st.sy) / 100;
    ctx.strokeStyle = `rgba(0, 230, 118, ${st.alpha})`;
    ctx.lineWidth = 1 / st.zoom;
    ctx.beginPath();
    for (let x = ox + Math.max(0, Math.ceil((x0 - ox) / g)) * g; x <= x1; x += g) {
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    for (let y = oy + Math.max(0, Math.ceil((y0 - oy) / g)) * g; y <= y1; y += g) {
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
    }
    ctx.stroke();
  }
  ctx.restore();
  // линейка привязана к снимку: остаётся на месте при сдвиге и увеличении
  if (st.a && st.b) {
    const p = (pt) => [st.panX + pt.x * st.zoom, st.panY + pt.y * st.zoom];
    const [ax, ay] = p(st.a), [bx, by] = p(st.b);
    ctx.strokeStyle = ctx.fillStyle = '#e74c3c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function setGrid(v) {
  st.grid = Math.max(10, Math.min(gridMax(), Math.round(v)));
  const inp = q('[data-rv=grid]');
  if (inp) inp.value = st.grid;
  const val = q('#rv-grid-val');
  if (val) val.textContent = `${st.grid} px`;
  showResult();
  draw();
}

function autoDetect() {
  const k = Math.min(1, DETECT_SIDE / Math.max(viewW(), viewH()));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(viewW() * k));
  c.height = Math.max(1, Math.round(viewH() * k));
  const x = c.getContext('2d', { willReadFrequently: true });
  x.scale(k, k);
  if (st.rot === 90) x.translate(viewW(), 0);
  else if (st.rot === 180) x.translate(viewW(), viewH());
  else if (st.rot === 270) x.translate(0, viewH());
  x.rotate((st.rot * Math.PI) / 180);
  x.drawImage(st.img, 0, 0);
  const found = letterWidth(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  if (!found) return ui.toast(ui.t('rv.auto.none'));
  setGrid(found / k);
  ui.toast(ui.t('rv.auto.ok', { n: st.grid }));
}

function setImage(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    if (st.url) URL.revokeObjectURL(st.url);
    Object.assign(st, { img, url, rot: 0, fitted: false, a: null, b: null });
    st.grid = Math.min(st.grid, gridMax());
    ui?.rerender();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    ui?.toast(ui.t('rv.badPhoto'));
  };
  img.src = url;
}

const at = (e) => {
  const r = ui.box.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const toImage = (p) => ({ x: (p.x - st.panX) / st.zoom, y: (p.y - st.panY) / st.zoom });

function onDown(e) {
  if (!st.img) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [p1, p2] = pointers.values();
    const r = ui.box.getBoundingClientRect();
    pinch = { dist: Math.hypot(p2.x - p1.x, p2.y - p1.y), zoom: st.zoom, mx: (p1.x + p2.x) / 2 - r.left, my: (p1.y + p2.y) / 2 - r.top, panX: st.panX, panY: st.panY };
    drag = null;
    measuring = false;
    return;
  }
  if (st.ruler) {
    st.a = st.b = toImage(at(e));
    measuring = true;
    showResult();
    draw();
  } else drag = { x: e.clientX - st.panX, y: e.clientY - st.panY };
}
function onMove(e) {
  if (!ui?.canvas.isConnected || !pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size >= 2) {
    const [p1, p2] = pointers.values();
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (!pinch.dist || !dist) return;
    const r = ui.box.getBoundingClientRect();
    const z = Math.max(st.min, Math.min(st.max, (pinch.zoom * dist) / pinch.dist));
    st.panX = (p1.x + p2.x) / 2 - r.left - (pinch.mx - pinch.panX) * (z / pinch.zoom);
    st.panY = (p1.y + p2.y) / 2 - r.top - (pinch.my - pinch.panY) * (z / pinch.zoom);
    st.zoom = z;
    syncZoom();
    draw();
  } else if (measuring) {
    st.b = toImage(at(e));
    showResult();
    draw();
  } else if (drag) {
    st.panX = e.clientX - drag.x;
    st.panY = e.clientY - drag.y;
    draw();
  }
}
function onUp(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  measuring = false;
  drag = null;
  if (pointers.size === 1 && !st.ruler) {
    const p = pointers.values().next().value;
    drag = { x: p.x - st.panX, y: p.y - st.panY };
  }
}

/** привязать экран к только что нарисованной разметке `view()`; состояние (снимок, сетка, линейка) живёт в модуле */
export function mount(root, { t, toast, rerender }) {
  ui = { root, t, toast, rerender, box: root.querySelector('#rv-box'), canvas: root.querySelector('#rv-canvas') };
  root.querySelectorAll('input[data-rvphoto]').forEach((inp) => (inp.onchange = () => setImage(inp.files[0])));
  observer?.disconnect();
  pointers.clear();
  pinch = drag = null;
  measuring = false;
  if (!ui.canvas) return;
  ui.ctx = ui.canvas.getContext('2d');
  const on = (id, ev, fn) => (q(`[data-rv=${id}]`)[ev] = fn);
  on('rot', 'onclick', () => {
    st.rot = (st.rot + 90) % 360;
    st.a = st.b = null; // линейка мерила прежнюю ориентацию
    st.grid = Math.min(st.grid, gridMax());
    fit();
    const g = q('[data-rv=grid]');
    g.max = gridMax();
    g.value = st.grid;
    syncZoom();
    showResult();
    draw();
  });
  on('ruler', 'onclick', (e) => {
    st.ruler = !st.ruler;
    e.currentTarget.classList.toggle('on', st.ruler);
    e.currentTarget.setAttribute('aria-pressed', st.ruler);
    showResult();
  });
  on('in', 'onclick', () => setZoom(st.zoom * 1.25));
  on('out', 'onclick', () => setZoom(st.zoom / 1.25));
  on('auto', 'onclick', autoDetect);
  on('grid', 'oninput', (e) => setGrid(Number(e.target.value)));
  for (const id of ['sx', 'sy', 'alpha'])
    on(id, 'oninput', (e) => {
      st[id] = Number(e.target.value);
      draw();
    });
  q('.rv-zoom').onpointerdown = (e) => e.stopPropagation(); // кнопки поверх снимка не двигают его
  ui.box.onpointerdown = onDown;
  ui.box.onwheel = (e) => {
    e.preventDefault();
    const p = at(e);
    setZoom(st.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y);
  };
  if (!listening) {
    listening = true;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }
  observer = new ResizeObserver(resize);
  observer.observe(ui.box);
  resize();
  showResult();
}
