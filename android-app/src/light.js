// «Свет на столе»: освещённость в люксах по датчику телефона и вердикт — хватает ли света для письма.
// Телефон кладут на стол экраном вверх, туда, где лежит пергамент. Датчик есть только в приложении
// для Android (плагин LightMeter); iPhone и браузер его программам не дают.
import { Capacitor, registerPlugin } from '@capacitor/core';

// Ориентиры для мелкой точной работы, лк: ниже low — мало, от ok до high — норма, выше glare — слепит.
export const LUX = { low: 500, ok: 750, high: 1500, glare: 2000 };
export const EVEN_MIN = 0.7; // самая тёмная точка — не темнее 70 % самой светлой
export const SCALE_MAX = 2500; // правый край шкалы на экране
export const MAX_POINTS = 6;

/** 'dark' | 'dim' | 'ok' | 'bright' | 'glare'; '' — числа нет */
export function luxVerdict(lux) {
  if (!Number.isFinite(lux) || lux < 0) return '';
  if (lux < LUX.low) return 'dark';
  if (lux < LUX.ok) return 'dim';
  if (lux <= LUX.high) return 'ok';
  if (lux <= LUX.glare) return 'bright';
  return 'glare';
}
/** цвет вердикта: good — норма, warn — терпимо, bad — исправлять */
export const verdictLevel = (v) => ({ ok: 'good', dim: 'warn', bright: 'warn', dark: 'bad', glare: 'bad' })[v] ?? '';

export function median(values) {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
/** показание без дрожания: медиана отсчётов за последние windowMs; samples — [{ t, lux }] */
export const steady = (samples, now, windowMs = 1500) => median(samples.filter((s) => now - s.t <= windowMs).map((s) => s.lux));

/** число на экране: до 100 лк — как есть, дальше — до десятков (точнее датчик телефона всё равно не меряет) */
export const shown = (lux) => (Number.isFinite(lux) ? (lux < 100 ? Math.round(lux) : Math.round(lux / 10) * 10) : null);

/** ровно ли падает свет, по запомненным точкам -> { min, max, ratio, ok } | null (точек меньше двух) */
export function evenness(points) {
  const a = points.filter((p) => Number.isFinite(p) && p >= 0);
  if (a.length < 2) return null;
  const min = Math.min(...a);
  const max = Math.max(...a);
  const ratio = max > 0 ? min / max : 1;
  return { min, max, ratio, ok: ratio >= EVEN_MIN };
}
/** место отметки на шкале, 0..100 % */
export const scalePos = (lux) => (Number.isFinite(lux) ? Math.max(0, Math.min(100, (lux / SCALE_MAX) * 100)) : 0);

// --- экран ------------------------------------------------------------------------------------
const st = { status: 'idle', samples: [], points: [], handle: null, web: null, lock: null };
let ui = null;
const q = (sel) => ui?.root.querySelector(sel);
const current = () => steady(st.samples, Date.now());

function onLux(lux) {
  if (!Number.isFinite(lux)) return;
  const now = Date.now();
  st.samples.push({ t: now, lux });
  while (st.samples.length && now - st.samples[0].t > 4000) st.samples.shift();
  if (!q('#lx-val')) return void stop(); // с экрана ушли, а датчик ещё шлёт
  paint();
}

async function start() {
  if (st.status === 'on' || st.status === 'starting') return;
  st.status = 'starting';
  st.samples = [];
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      const Native = registerPlugin('LightMeter');
      st.handle = await Native.addListener('lux', (e) => onLux(e.lux));
      await Native.start();
      st.stopNative = () => Native.stop().catch(() => {});
    } else if (typeof AmbientLightSensor === 'function') {
      // в Chrome для Android датчик открыт только с включённым флагом; попробовать ничего не стоит
      const s = new AmbientLightSensor({ frequency: 5 });
      await new Promise((ok, fail) => {
        s.onactivate = ok;
        s.onerror = (e) => fail(e.error);
        s.start();
      });
      s.onreading = () => onLux(s.illuminance);
      s.onerror = null;
      st.web = s;
    } else {
      st.status = 'web';
      return void ui?.rerender();
    }
    st.status = 'on';
    navigator.wakeLock?.request('screen').then((l) => (st.lock = l)).catch(() => {});
  } catch (e) {
    st.handle?.remove?.();
    st.handle = null;
    st.status = Capacitor.isNativePlatform() ? 'none' : 'web';
    ui?.rerender();
  }
}

export function stop() {
  st.handle?.remove?.();
  st.handle = null;
  st.stopNative?.();
  st.stopNative = null;
  try {
    st.web?.stop();
  } catch (e) { /* уже остановлен */ }
  st.web = null;
  st.lock?.release().catch(() => {});
  st.lock = null;
  if (st.status === 'on' || st.status === 'starting') st.status = 'idle';
}

function paint() {
  const { t } = ui;
  const lux = current();
  const v = luxVerdict(lux);
  q('#lx-val').textContent = shown(lux) ?? '—';
  const box = q('#lx-verdict');
  box.className = `verdict lx-verdict ${verdictLevel(v)}`;
  box.querySelector('b').textContent = v ? t(`lx.v.${v}`) : t('lx.wait');
  box.querySelector('span').textContent = v ? t(`lx.a.${v}`) : '';
  q('#lx-mark').style.left = `${scalePos(lux)}%`;
  q('#lx-mark').hidden = !v;
  q('[data-lx=point]').disabled = !v || st.points.length >= MAX_POINTS;
}

const pointsHtml = (t, esc) => {
  const ev = evenness(st.points);
  const list = st.points.map((p, i) => `<li><span>${i + 1}</span><b>${shown(p)} ${esc(t('lx.unit'))}</b><i class="lx-${verdictLevel(luxVerdict(p))}">${esc(t(`lx.v.${luxVerdict(p)}`))}</i></li>`).join('');
  const even = ev ? `<p class="${ev.ok ? 'ok' : 'warn-t'}">${esc(t(ev.ok ? 'lx.even.ok' : 'lx.even.bad', { p: Math.round(ev.ratio * 100) }))}</p>` : '';
  return `${list ? `<ol class="lx-points">${list}</ol>` : ''}${even}`;
};

export function view(t, esc) {
  const norms = `<section class="card"><h4>${esc(t('lx.normTitle'))}</h4><p class="muted">${esc(t('lx.norm'))}</p><p class="muted">${esc(t('lx.cam'))}</p></section>`;
  if (st.status === 'web' || st.status === 'none') return `<section class="card warn"><p>${esc(t(st.status === 'web' ? 'lx.web' : 'lx.none'))}</p></section>${norms}`;
  const zone = (cls, from, to) => `<i class="${cls}" style="width:${((to - from) / SCALE_MAX) * 100}%"></i>`;
  return `<section class="card center">
      <p class="lx-num"><output id="lx-val" aria-live="off">—</output> <small>${esc(t('lx.unit'))}</small></p>
      <div class="lx-scale" dir="ltr" aria-hidden="true">${zone('bad', 0, LUX.low)}${zone('warn', LUX.low, LUX.ok)}${zone('good', LUX.ok, LUX.high)}${zone('warn', LUX.high, LUX.glare)}${zone('bad', LUX.glare, SCALE_MAX)}<span id="lx-mark" hidden></span></div>
      <div class="lx-ticks" dir="ltr" aria-hidden="true"><span style="left:${scalePos(LUX.low)}%">${LUX.low}</span><span style="left:${scalePos(LUX.ok)}%">${LUX.ok}</span><span style="left:${scalePos(LUX.high)}%">${LUX.high}</span><span style="left:${scalePos(LUX.glare)}%">${LUX.glare}</span></div>
      <div class="verdict lx-verdict" id="lx-verdict" aria-live="polite"><b>${esc(t('lx.wait'))}</b><span></span></div>
    </section>
    <section class="card">
      <h4>${esc(t('lx.points'))}</h4>
      <p class="muted">${esc(t('lx.pointsHint'))}</p>
      <div id="lx-points">${pointsHtml(t, esc)}</div>
      <div class="row"><button class="primary" data-lx="point" disabled>${esc(t('lx.point'))}</button><button data-lx="reset" ${st.points.length ? '' : 'hidden'}>${esc(t('lx.reset'))}</button></div>
    </section>
    <section class="card"><h4>${esc(t('lx.howTitle'))}</h4><ol class="lx-how"><li>${esc(t('lx.how1'))}</li><li>${esc(t('lx.how2'))}</li><li>${esc(t('lx.how3'))}</li></ol></section>
    ${norms}
    <p class="muted small">${esc(t('lx.note'))}</p>`;
}

export function mount(root, { t, esc, rerender }) {
  ui = { root, t, esc, rerender };
  if (st.status === 'web' || st.status === 'none') return;
  const redrawPoints = () => {
    q('#lx-points').innerHTML = pointsHtml(t, esc);
    q('[data-lx=reset]').hidden = !st.points.length;
    paint();
  };
  q('[data-lx=point]').onclick = () => {
    const lux = current();
    if (!Number.isFinite(lux) || st.points.length >= MAX_POINTS) return;
    st.points.push(lux);
    redrawPoints();
  };
  q('[data-lx=reset]').onclick = () => {
    st.points = [];
    redrawPoints();
  };
  if (st.status === 'on') paint();
  else start();
}
