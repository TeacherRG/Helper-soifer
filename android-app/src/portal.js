// Связь «Кабинета софера» с порталом изделий: публикация работы, заявки покупателей.
// Ключ софера хранится отдельно от данных приложения (в архив не попадает) — под тем же именем, что и на странице
// портала: в веб-версии портал и приложение живут на одном адресе, и вход на портале сразу виден здесь.
export const SITE_URL = 'https://teacherrg.github.io/Helper-soifer/';
export const PORTAL_API = 'https://sofer-portal.niflaot.workers.dev';
const KEY_STORE = 'sofer_portal_key_v1';
const SEEN_STORE = 'sofer_portal_seen_req_v1';
const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };

export const portalKey = () => get(KEY_STORE);
export function setPortalKey(k) {
  put(KEY_STORE, String(k || '').trim());
  cache = null;
}
/** в ключ можно вставить и всю ссылку-приглашение (…?key=XXXX) */
export function keyFrom(text) {
  const s = String(text || '').trim();
  const m = s.match(/[?&]key=([^&#\s]+)/);
  return m ? decodeURIComponent(m[1]) : s;
}
const withKey = (path) => `${PORTAL_API}${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(portalKey())}`;

let cache = null; // { at, data }
/** свои изделия и заявки: { sofer: {slug, name, page}, items, requests }; ошибка: err.code = 'key' | 'net' */
export async function portalLoad(force = false) {
  if (!portalKey()) return null;
  if (!force && cache && Date.now() - cache.at < 5 * 60000) return cache.data;
  const asked = Date.now(); // когда спросили: что опубликовано позже, в ответе ещё могло не быть
  let r;
  try {
    r = await fetch(withKey('/api/portal'), { cache: 'no-store' });
  } catch {
    throw Object.assign(new Error('net'), { code: 'net' });
  }
  if (r.status === 403) throw Object.assign(new Error('key'), { code: 'key' });
  if (!r.ok) throw Object.assign(new Error(String(r.status)), { code: 'net' });
  const d = await r.json();
  if (d.places) places = d.places;
  cache = { at: Date.now(), data: { sofer: d.sofer ?? null, items: Array.isArray(d.items) ? d.items : [], requests: d.requests ?? [], asked } };
  return cache.data;
}
export const portalCached = () => cache?.data ?? null;
let places = null;
/** бесплатные места для соферов {total, taken, left}; без ключа спрашиваем общий список. null — сервер не ответил */
export const portalPlaces = () => places;
/** заявка софера на регистрацию: её одобряет администратор портала и присылает ссылку для входа */
export async function portalApply(app) {
  let r;
  try {
    r = await fetch(`${PORTAL_API}/api/portal/applications`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(app) });
  } catch {
    throw Object.assign(new Error('net'), { code: 'net' });
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.reason || String(r.status));
  if (d.places) places = d.places;
  return d;
}
let placesAsked = 0;
export async function loadPlaces() {
  if (places || Date.now() - placesAsked < 60000) return places;
  placesAsked = Date.now();
  try {
    const r = await fetch(`${PORTAL_API}/api/portal?sofer=-`, { cache: 'no-store' });
    const d = r.ok ? await r.json() : null;
    if (d?.places && Number.isFinite(d.places.left)) places = d.places;
  } catch { /* без сети счётчик просто не показываем */ }
  return places;
}
async function call(path, method, body) {
  let r;
  try {
    // text/plain — простой запрос без предварительной проверки CORS; сервер всё равно читает JSON
    r = await fetch(withKey(path), body ? { method, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) } : { method });
  } catch {
    throw Object.assign(new Error('net'), { code: 'net' });
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.reason || String(r.status)), { code: r.status === 403 ? 'key' : 'server' });
  cache = null;
  return d;
}
export const portalSave = (item) => call('/api/portal/items', 'POST', item);
export const portalDelete = (id) => call(`/api/portal/items/${encodeURIComponent(id)}`, 'DELETE');

/**
 * состояние изделия -> статус на портале: продано или передано — «передано», отложено покупателю — «зарезервировано»,
 * проверено или готово — «готово», иначе — «на проверке»
 */
export const statusOf = (w) => (w.stages?.sold || w.stages?.given ? 'sold' : w.reserved?.at ? 'reserved' : w.stages?.checked || w.readyAt ? 'ready' : 'magia');
const PORTAL_KINDS = ['mezuzah', 'tefillin', 'megillah', 'sefer'];
/** карточка для портала из работы и того, что софер ввёл при публикации (w.portal) */
export function itemFromWork(w, p = w.portal ?? {}) {
  const item = {
    title: p.title, type: p.type, status: statusOf(w),
    klaf_batch_id: p.klaf ?? '', dio_batch_id: p.dio ?? '', magia_summary: p.summary ?? '', price: p.price || '',
    // для фильтров покупателя и отметок «что указал софер»: вид, размер, имя магиа, отмечена ли проверка
    kind: PORTAL_KINDS.includes(w.kind) ? w.kind : 'other', size: String(w.size ?? '').trim(), magiah: String(w.magiah ?? '').trim(),
    checked: w.stages?.checked ? 1 : 0,
  };
  if (p.id) item.id = p.id;
  return item;
}
/**
 * Работы, которые приложение считает опубликованными, а в списке своих изделий на портале их нет:
 * карточку сняли на странице витрины, с другого устройства или её убрал администратор.
 * Опубликованное после запроса списка (portal.at >= data.asked) не трогаем — оно в ответ ещё не попало.
 */
export function lostOnPortal(works, data) {
  if (!data || !Array.isArray(data.items)) return [];
  const ids = new Set(data.items.map((it) => it.id));
  return works.filter((w) => w.portal?.id && !ids.has(w.portal.id) && !((w.portal.at ?? 0) >= (data.asked ?? Infinity)));
}
/** новые заявки — пришедшие после последнего просмотра (отметка общая со страницей портала) */
export const newRequests = (requests) => { const s = get(SEEN_STORE); return (requests ?? []).filter((r) => String(r.created_at) > s); };
export function markRequestsSeen(requests) {
  const last = (requests ?? []).map((r) => String(r.created_at)).sort().pop();
  if (last) put(SEEN_STORE, last);
}
/** снимок для портала: не больше ~1 МБ в data-URL */
export async function photoDataUrl(blob, side = 1100) {
  const bmp = await createImageBitmap(blob);
  for (const [s, q] of [[side, 0.82], [800, 0.75], [600, 0.7]]) {
    const k = Math.min(1, s / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 1_300_000) return url;
  }
  return '';
}
