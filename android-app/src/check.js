// Проверка по фото в самом телефоне: снимок разбирает тот же код, что и программа на компьютере
// (Python в WebAssembly, см. check-worker.js и py/phone.py). В интернет ничего не уходит.
// Буквы, которые софер подтвердил («дообучение»), хранятся в телефоне (IndexedDB) и подмешиваются
// к встроенной базе почерка при каждом запуске проверки.
import { photoQuality } from './checklog.js';

const DB = 'sofer_day_ktav';
const STORE = 'samples';
// длинная сторона снимка, который уходит в разбор: меньше — быстрее и легче для памяти телефона.
// Мезуза (22 строки) разбирается одинаково от 1400 px; у амуда Сефер Торы 42 строки — ему нужно больше.
const SIDE = { mezuzah: 1600, amud: 2200 };
export const SHARE_SIDE = 2000; // снимок для общей базы почерков

let dbp = null;
function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }).createIndex('tag', 'tag');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const learnedSamples = () => tx('readonly', (s) => s.getAll());
export const learnedCount = () => tx('readonly', (s) => s.count());
/** Настройка почерка: столько проверенных мезуз своего письма софер снимает до первой проверки. */
export const SETUP_N = 4;
const SETUP = 'setup-';
/** сколько настроечных мезуз уже выучено (по меткам образцов в телефоне) */
export async function setupDone() {
  const all = await learnedSamples();
  return new Set(all.filter((s) => String(s.tag).startsWith(SETUP)).map((s) => s.tag)).size;
}

/** выученные настроечные мезузы по порядку: [{ tag, n — образцов, at }] — чтобы ошибочный снимок можно было убрать */
export async function setupList() {
  const by = new Map();
  for (const s of await learnedSamples()) {
    if (!String(s.tag).startsWith(SETUP)) continue;
    const o = by.get(s.tag) ?? { tag: s.tag, n: 0, at: s.at ?? 0 };
    o.n++;
    o.at = Math.min(o.at, s.at ?? o.at);
    by.set(s.tag, o);
  }
  return [...by.values()].sort((a, b) => a.at - b.at);
}

let worker = null;
let ready = null;
let seq = 0;
const waiting = new Map();
let onStage = () => {};

// сколько ждать ответа: телефон без памяти может молча остановить Python — тогда ответа не будет никогда
// На сервере разбор мезузы — около 30 с; телефон в несколько раз медленнее, поэтому ждём до 6 минут.
const LIMIT = { init: 300e3, check: 360e3 };
function call(op, args = {}, transfer = []) {
  if (!worker) return Promise.reject(new Error('worker'));
  return new Promise((res, rej) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      if (!waiting.has(id)) return;
      for (const w of waiting.values()) w.rej(new Error('timeout'));
      waiting.clear();
      worker?.terminate();
      worker = ready = null;
    }, LIMIT[op] ?? 60e3);
    waiting.set(id, { res: (v) => (clearTimeout(timer), res(v)), rej: (e) => (clearTimeout(timer), rej(e)) });
    worker.postMessage({ id, op, ...args }, transfer);
  });
}
function boot() {
  worker = new Worker('check/worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.stage) return onStage(data.stage);
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (w) data.ok ? w.res(data.result) : w.rej(new Error(data.error));
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.rej(new Error(e.message || 'worker'));
    waiting.clear();
    worker?.terminate(); // упавший Python занимает сотни мегабайт — не оставляем его жить рядом с новым
    worker = ready = null;
  };
}
const reinit = async () => call('init', { learned: (await learnedSamples()).map((s) => ({ letter: s.letter, png: s.png, large: !!s.large })) });

/** есть ли в этой сборке проверка по фото (check/ собирается отдельно, см. tools/build_check.mjs) */
export async function available() {
  try {
    return (await fetch('check/manifest.json')).ok;
  } catch {
    return false;
  }
}
/** запускает Python и базу почерка; -> { coverage, target, total } */
export function start(stage) {
  if (stage) onStage = stage;
  if (!ready) {
    boot();
    ready = reinit().catch((e) => {
      worker?.terminate();
      worker = ready = null;
      throw e;
    });
  }
  return ready;
}

export const coverageNow = () => call('coverage');

export async function jpegBytes(file, maxSide = SIDE.amud) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(file);
  }
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.(); // полный кадр камеры (до 50 МБ в памяти) больше не нужен
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  c.width = c.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

/** file — снимок (File/Blob); what: '' | 'mezuzah' | номер амуда. -> результат + tag (метка этой проверки) */
export async function checkPhoto(file, what, stage) {
  await start(stage);
  onStage('photo');
  const data = await jpegBytes(file, /^\d+$/.test(String(what ?? '')) || !what ? SIDE.amud : SIDE.mezuzah);
  onStage('check');
  const res = await call('check', { data, what: String(what ?? '') }, [data.buffer]);
  res.tag = Date.now().toString(36);
  res.imageUrl = URL.createObjectURL(new Blob([res.image], { type: 'image/jpeg' }));
  for (const d of res.doubtful) d.url = URL.createObjectURL(new Blob([d.png], { type: 'image/png' }));
  return res;
}
/** замечания к снимку до разбора: маленький, тёмный, засвеченный, без контраста, нерезкий (см. photoQuality) */
export async function quality(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(file);
  }
  const side = Math.max(bmp.width, bmp.height);
  const k = Math.min(1, 640 / side);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const px = new Uint8Array(c.width * c.height);
  for (let i = 0; i < px.length; i++) px[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
  const out = photoQuality(px, c.width, c.height, side);
  c.width = c.height = 0;
  return out;
}
/** Полный отчёт последней проверки: { missing, letters: [{ letter, n, unsure, bad, jpg, url }] } — лист вырезок на букву. */
export async function fullReport() {
  const r = await call('sheets');
  for (const l of r.letters) l.url = URL.createObjectURL(new Blob([l.jpg], { type: 'image/jpeg' }));
  return r;
}
/**
 * Настройка почерка: снимок проверенной мезузы своего письма. Все буквы, вставшие на место тикуна, становятся
 * образцами — без вопросов к соферу. -> { ok, why, n, added, coverage, total }; why — почему снимок не годится.
 */
export async function setupPhoto(file, stage) {
  // метка — по содержимому файла: тот же снимок второй раз за новую мезузу не засчитается
  const buf = await file.arrayBuffer();
  let id = `${file.size}`;
  try {
    id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {}
  const tag = SETUP + id;
  if ((await learnedSamples()).some((s) => s.tag === tag)) return { ok: false, why: 'same' };
  const res = await checkPhoto(file, 'mezuzah', stage);
  URL.revokeObjectURL(res.imageUrl);
  for (const d of res.doubtful) URL.revokeObjectURL(d.url);
  const fit = await call('setupFit');
  if (!fit.ok) return fit;
  return { ...fit, ...(await learn('aligned', tag)) };
}
/** which: [номера букв] — софер подтвердил; 'ok' — все буквы, подтверждённые программой; 'aligned' — все, вставшие на место тикуна. -> { added, coverage, total } */
export async function learn(which, tag) {
  const r = await call('learn', { which, tag });
  if (r.files.length) await tx('readwrite', (s) => r.files.forEach((f) => s.add({ tag, letter: f.letter, png: f.png, large: !!f.large, at: Date.now() })));
  return r;
}
/** убрать образцы одной проверки (tag) или все свои (без tag); база почерка пересобирается */
export async function forget(tag) {
  const n = await tx('readwrite', (s) => {
    if (!tag) {
      const c = s.count();
      s.clear();
      return c;
    }
    let k = 0;
    s.index('tag').openCursor(IDBKeyRange.only(tag)).onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      cur.delete();
      k++;
      cur.continue();
    };
    return { get result() { return k; } };
  });
  const cov = worker ? await reinit() : null;
  return { forgotten: n, ...(cov ?? {}) };
}
