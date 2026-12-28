// Фотографии работ: хранятся на устройстве в IndexedDB (в localStorage им не хватит места).
// Связь с работой — по её неизменному id, поэтому смена номера или названия работы фото не теряет.
// Снимок уменьшается до 2400 px по длинной стороне, JPEG 0.9: файл ~0.5–1.5 МБ, мелкие буквы читаются.

const DB = 'sofer_day_photos';
const STORE = 'photos';
export const PHOTO_CATS = ['start', 'process', 'done', 'check', 'detail'];
const MAX_SIDE = 2400;
const QUALITY = 0.9;

let dbp = null;
function db() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('work', 'workId');
    };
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

async function shrink(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await createImageBitmap(file);
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  if (k === 1 && file.type === 'image/jpeg' && file.size < 2_500_000) return { blob: file, w: bmp.width, h: bmp.height };
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', QUALITY));
  return { blob, w: c.width, h: c.height };
}

export async function addPhoto(workId, file, cat = 'process') {
  const { blob, w, h } = await shrink(file);
  const rec = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    workId, cat, caption: '', at: Date.now(), taken: file.lastModified || Date.now(), w, h, blob,
  };
  await tx('readwrite', (s) => s.put(rec));
  return rec;
}
export async function listPhotos(workId) {
  const all = await tx('readonly', (s) => s.index('work').getAll(workId));
  return (all ?? []).sort((a, b) => a.at - b.at);
}
export async function getPhoto(id) {
  return tx('readonly', (s) => s.get(id));
}
export async function updatePhoto(id, patch) {
  const rec = await getPhoto(id);
  if (!rec) return;
  Object.assign(rec, patch);
  await tx('readwrite', (s) => s.put(rec));
  return rec;
}
export async function deletePhoto(id) {
  forget(id);
  await tx('readwrite', (s) => s.delete(id));
}
export async function deleteWorkPhotos(workId) {
  for (const p of await listPhotos(workId)) await deletePhoto(p.id);
}
/** { workId: { n, first: id } } — для превью в списках */
export async function photoSummary() {
  const out = {};
  try {
    const all = await tx('readonly', (s) => s.getAll());
    for (const p of (all ?? []).sort((a, b) => a.at - b.at)) {
      const o = (out[p.workId] ??= { n: 0, first: p.id, last: p.id });
      o.n++;
      o.last = p.id;
    }
  } catch {
    /* IndexedDB недоступна — просто без превью */
  }
  return out;
}
export async function photoCount() {
  try {
    return await tx('readonly', (s) => s.count());
  } catch {
    return 0;
  }
}

// object-URL на сеанс, чтобы не создавать заново при каждой перерисовке
const urls = new Map();
export async function photoUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const rec = await getPhoto(id);
  if (!rec) return '';
  const u = URL.createObjectURL(rec.blob);
  urls.set(id, u);
  return u;
}
function forget(id) {
  const u = urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
}
/** подставить картинки во все <img data-photo="id"> внутри el */
export async function hydrate(el) {
  for (const img of el.querySelectorAll('img[data-photo]')) {
    const u = await photoUrl(img.dataset.photo).catch(() => '');
    if (u) img.src = u;
    else img.closest('.thumb, figure')?.classList.add('empty');
  }
}

// --- для архива ---
export async function allPhotos() {
  return (await tx('readonly', (s) => s.getAll())) ?? [];
}
export async function replaceAllPhotos(list) {
  for (const id of urls.keys()) forget(id);
  await tx('readwrite', (s) => {
    s.clear();
    for (const p of list) s.put(p);
  });
}
