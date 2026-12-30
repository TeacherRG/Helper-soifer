// Сервер портала на базе в памяти: заявка софера → одобрение → вход по ключу; счётчик мест.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const DB = {
  prepare(q) {
    const st = sql.prepare(q);
    const api = (args) => ({
      first: async () => st.get(...args) ?? null,
      all: async () => ({ results: st.all(...args) }),
      run: async () => { const r = st.run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      bind: (...a) => api(a),
    });
    return api([]);
  },
};
const env = { DB, ADMIN_KEY: 'ADMIN', PAGE_URL: 'https://example.org/p/' };
let ip = 1;
const call = async (method, path, body, key) => {
  const r = await worker.fetch(new Request('https://w.test' + path, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.0.0.${ip}`, ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  }), env);
  return { status: r.status, d: await r.json() };
};

let r = await call('GET', '/api/portal');
assert.deepEqual(r.d.places, { total: 50, taken: 0, left: 50 });

r = await call('POST', '/api/portal/applications', { name: '  Иван   Петров ', contact: '+972501234567', about: 'Пишу мезузы 10 лет', lang: 'ru' });
assert.equal(r.status, 201); const id = r.d.id; assert.equal(id, 1);
assert.equal((await call('POST', '/api/portal/applications', { name: 'X' })).status, 400, 'контакт обязателен');
await call('POST', '/api/portal/applications', { name: 'A', contact: 'a@b.c' });
await call('POST', '/api/portal/applications', { name: 'B', contact: 'b@b.c' });
assert.equal((await call('POST', '/api/portal/applications', { name: 'C', contact: 'c@b.c' })).status, 429, 'не больше трёх заявок с одного адреса в день');
ip = 2;

assert.equal((await call('GET', '/api/admin/applications')).status, 401);
assert.equal((await call('GET', '/api/admin/applications', null, 'WRONG')).status, 403);
r = await call('GET', '/api/admin/applications', null, 'ADMIN');
assert.equal(r.d.applications.length, 3); assert.equal(r.d.applications.find((a) => a.id === id).name, 'Иван Петров');

assert.equal((await call('POST', `/api/admin/applications/${id}/approve`, { slug: 'Плохой' }, 'ADMIN')).status, 400);
r = await call('POST', `/api/admin/applications/${id}/approve`, { slug: 'ivan-petrov' }, 'ADMIN');
assert.equal(r.status, 201); assert.equal(r.d.name, 'Иван Петров'); assert.match(r.d.owner_link, /\?key=/);
assert.deepEqual(r.d.places, { total: 50, taken: 1, left: 49 });
const key = r.d.key;
assert.equal((await call('POST', `/api/admin/applications/${id}/approve`, { slug: 'ivan-2' }, 'ADMIN')).status, 409, 'дважды не одобрить');
assert.equal((await call('POST', '/api/admin/applications/2/approve', { slug: 'ivan-petrov' }, 'ADMIN')).status, 409, 'slug занят');
assert.equal((await call('POST', '/api/admin/applications/2/reject', {}, 'ADMIN')).status, 200);
assert.equal((await call('POST', '/api/admin/applications/2/reject', {}, 'ADMIN')).status, 404);
assert.equal((await call('POST', '/api/admin/applications/99/approve', { slug: 'x-y' }, 'ADMIN')).status, 404);

r = await call('GET', '/api/portal', null, key);
assert.equal(r.d.owner, true); assert.equal(r.d.sofer.slug, 'ivan-petrov'); assert.equal(r.d.places.left, 49);
r = await call('POST', '/api/portal/items', { title: 'Мезуза 12', type: 'Мезуза', status: 'ready' }, key);
assert.equal(r.status, 200);
r = await call('GET', '/api/portal');
assert.equal(r.d.items.length, 1); assert.equal(r.d.sofers[0].slug, 'ivan-petrov');
r = await call('GET', '/api/admin/applications', null, 'ADMIN');
assert.deepEqual(r.d.applications.map((a) => a.status).sort(), ['approved', 'new', 'rejected']);

// общая база почерков: снимок настроечной мезузы с ктавом -> R2 + строка в D1; админ видит счётчики и снимок
const R2 = new Map();
env.KTAV = { put: async (k, v) => R2.set(k, v), get: async (k) => (R2.has(k) ? { body: R2.get(k) } : null), delete: async (k) => R2.delete(k) };
const jpg = (x) => { const b = new Uint8Array(5000); b.set([0xff, 0xd8, 0xff, x]); b.set([0xff, 0xd9], 4990); return b; };
const up = async (q, body) => {
  const headers = { 'Content-Type': 'image/jpeg', 'CF-Connecting-IP': '10.0.9.9', ...(body ? { 'Content-Length': String(body.length) } : {}) };
  const res = await worker.fetch(new Request('https://w.test/api/ktav/photos?' + q, { method: 'POST', body, headers }), env);
  return { status: res.status, d: await res.json() };
};
r = await up('ktav=chabad&set=abcdef0123&n=1', jpg(1));
assert.equal(r.status, 201); const pid = r.d.id;
assert.equal(R2.size, 1); assert.ok([...R2.keys()][0].startsWith('chabad/'));
assert.equal((await up('ktav=chabad&set=abcdef0123&n=1', jpg(1))).d.duplicate, true, 'тот же снимок второй раз не хранится');
assert.equal(R2.size, 1);
assert.equal((await up('ktav=xxx&set=abcdef0123&n=2', jpg(2))).status, 400, 'неизвестный ктав');
assert.equal((await up('ktav=ari&set=abcdef0123&n=2', new Uint8Array(5000))).status, 400, 'не JPEG');
const cut = jpg(7).slice(0, 3000); // обрезанный JPEG (без маркера конца)
assert.equal((await up('ktav=ari&set=abcdef0123&n=2', cut)).status, 400, 'обрезанный JPEG');
assert.equal((await up('ktav=ari&set=abcdef0123&n=2.5', jpg(2))).status, 400, 'номер снимка — целый');
const noLen = await worker.fetch(new Request('https://w.test/api/ktav/photos?ktav=ari&set=abcdef0123&n=2', { method: 'POST', body: new ReadableStream({ start(c) { c.enqueue(jpg(2)); c.close(); } }), duplex: 'half', headers: { 'CF-Connecting-IP': '10.0.9.9' } }), env);
assert.equal(noLen.status, 411, 'без Content-Length');
assert.equal((await up('ktav=ari&set=abcdef0123&n=2', jpg(2))).status, 201);
r = await call('GET', '/api/admin/ktav', null, 'ADMIN');
assert.deepEqual(r.d.counts.map((c) => `${c.ktav}:${c.photos}:${c.sofers}`).sort(), ['ari:1:1', 'chabad:1:1']);
assert.equal((await call('GET', '/api/admin/ktav')).status, 401);
const viaQuery = await worker.fetch(new Request('https://w.test/api/admin/ktav?key=ADMIN'), env);
assert.equal(viaQuery.status, 401, 'ключ администратора — только в заголовке');
const ph = await worker.fetch(new Request(`https://w.test/api/admin/ktav/${pid}`, { headers: { Authorization: 'Bearer ADMIN' } }), env);
assert.equal(ph.headers.get('Content-Type'), 'image/jpeg');
assert.equal(ph.headers.get('X-Content-Type-Options'), 'nosniff');
for (let i = 3; i <= 12; i++) await up(`ktav=velish&set=abcdef0123&n=${i % 20 || 1}`, jpg(i));
assert.equal((await up('ktav=velish&set=abcdef0123&n=4', jpg(99))).status, 429, 'не больше 12 снимков с адреса в день');
// база сломалась после записи в хранилище — снимок из хранилища убирается
const before = R2.size;
const prep = DB.prepare;
DB.prepare = (q) => (q.startsWith('INSERT INTO ktav_photos') ? { bind: () => ({ run: async () => { throw new Error('d1'); } }) } : prep.call(DB, q));
const bad = await worker.fetch(new Request('https://w.test/api/ktav/photos?ktav=ari&set=ffffffffff&n=1', { method: 'POST', body: jpg(77), headers: { 'CF-Connecting-IP': '10.0.1.1', 'Content-Length': '5000' } }), env);
DB.prepare = prep;
assert.equal(bad.status, 500);
assert.equal(R2.size, before, 'сирота в хранилище не остаётся');
delete env.KTAV;
assert.equal((await up('ktav=ari&set=abcdef0123&n=3', jpg(50))).status, 503);

// бесплатные места — правило сервера: 50 заняты → регистрация только с явным подтверждением
let n = (await call('GET', '/api/portal')).d.places.taken;
for (; n < 50; n++) assert.equal((await call('POST', '/api/admin/sofers', { slug: `s-${n}`, name: `С ${n}` }, 'ADMIN')).status, 201);
r = await call('GET', '/api/portal');
assert.deepEqual(r.d.places, { total: 50, taken: 50, left: 0 });
r = await call('POST', '/api/admin/sofers', { slug: 'extra', name: 'Сверх' }, 'ADMIN');
assert.equal(r.status, 409); assert.equal(r.d.places_full, true, 'мест нет — сервер отказывает');
r = await call('POST', '/api/admin/applications/3/approve', { slug: 'third' }, 'ADMIN');
assert.equal(r.status, 409); assert.equal(r.d.places_full, true);
assert.equal((await call('GET', '/api/admin/applications', null, 'ADMIN')).d.applications.find((a) => a.id === 3).status, 'new', 'заявка осталась неразобранной');
r = await call('POST', '/api/admin/applications/3/approve', { slug: 'third', beyond_free: true }, 'ADMIN');
assert.equal(r.status, 201); assert.equal(r.d.free, false, 'сверх бесплатных мест — с пометкой');
assert.equal((await call('POST', '/api/admin/sofers', { slug: 'extra', name: 'Сверх', beyond_free: 'yes' }, 'ADMIN')).status, 409, 'подтверждение — только true');

// --- витрина: профиль, фильтры, просмотры, вопросы, статистика ---------------------------------
ip = 40;
r = await call('POST', '/api/portal/items', { title: 'Мезуза 15 Ари', type: 'Мезуза', status: 'ready', kind: 'mezuzah', size: '15', magiah: 'р. Леви', checked: true, klaf_batch_id: 'К-7', dio_batch_id: 'Д-2' }, key);
assert.equal(r.status, 200); const itemId = r.d.id;
assert.deepEqual([r.d.kind, r.d.size, r.d.magiah, r.d.checked], ['mezuzah', '15', 'р. Леви', 1]);
assert.equal((await call('POST', '/api/portal/items', { title: 'X', type: 'Y', kind: 'kosher' }, key)).d.kind, '', 'неизвестный вид не записывается');
assert.equal((await call('POST', '/api/portal/profile', { city: 'Бней-Брак' })).status, 403, 'профиль меняет только софер по ключу');
r = await call('POST', '/api/portal/profile', { city: '  Бней-Брак ', country: 'Израиль', about: 'Пишу мезузы и тфилин', verified: 1 }, key);
assert.deepEqual(r.d, { city: 'Бней-Брак', country: 'Израиль', about: 'Пишу мезузы и тфилин', verified: 0 }, 'подтверждение софер себе не ставит');
r = await call('GET', '/api/portal');
let it = r.d.items.find((x) => x.id === itemId);
assert.deepEqual([it.kind, it.size, it.magiah, it.checked, it.sofer_city, it.sofer_country, it.sofer_verified], ['mezuzah', '15', 'р. Леви', 1, 'Бней-Брак', 'Израиль', 0]);
assert.equal(it.views, undefined, 'просмотры покупателю не показываются');
const old = r.d.items.find((x) => x.title === 'Мезуза 12');
assert.deepEqual([old.kind, old.size, old.checked], ['', '', 0], 'изделие без новых сведений отдаётся как раньше');
assert.deepEqual([r.d.sofers[0].city, r.d.sofers[0].verified], ['Бней-Брак', 0]);
assert.equal((await call('POST', '/api/admin/sofers/ivan-petrov/verified', { verified: true })).status, 401);
assert.equal((await call('POST', '/api/admin/sofers/ivan-petrov/verified', { verified: true }, 'ADMIN')).d.verified, true);
assert.equal((await call('POST', '/api/admin/sofers/no-such/verified', { verified: true }, 'ADMIN')).status, 404);
r = await call('GET', '/api/portal?sofer=ivan-petrov');
assert.equal(r.d.items.find((x) => x.id === itemId).sofer_verified, 1);
assert.equal((await call('POST', '/api/portal/profile', { city: 'Иерусалим', country: 'Израиль', about: '' }, key)).d.verified, 1, 'правка профиля не снимает подтверждение');
assert.equal((await call('GET', '/api/admin/sofers', null, 'ADMIN')).d.sofers.find((x) => x.slug === 'ivan-petrov').verified, 1);

// просмотры: один адрес — раз в день
assert.equal((await call('POST', `/api/portal/items/${itemId}/view`)).d.counted, true);
assert.equal((await call('POST', `/api/portal/items/${itemId}/view`)).d.counted, false);
ip = 41; assert.equal((await call('POST', `/api/portal/items/${itemId}/view`)).d.counted, true);
ip = 42; await call('POST', `/api/portal/items/${itemId}/view`); ip = 43; await call('POST', `/api/portal/items/${itemId}/view`);
assert.equal((await call('POST', '/api/portal/items/nope/view')).status, 404);
// правка изделия не обнуляет счётчик
await call('POST', '/api/portal/items', { id: itemId, title: 'Мезуза 15 Ари', type: 'Мезуза', status: 'ready', kind: 'mezuzah', size: '15' }, key);
r = await call('GET', '/api/portal', null, key);
assert.equal(r.d.items.find((x) => x.id === itemId).views, 4);

// вопрос и заявка, отметка «отвечено», статистика
assert.equal((await call('POST', '/api/portal/requests', { item_id: itemId, buyer_name: 'Дан', contact: 'dan@x.y', kind: 'question' })).status, 400, 'вопрос без текста не принимается');
r = await call('POST', '/api/portal/requests', { item_id: itemId, buyer_name: 'Дан', contact: 'dan@x.y', kind: 'question', comment: 'Какой ктав?' });
assert.deepEqual([r.status, r.d.kind], [200, 'question']); const qId = r.d.id;
r = await call('POST', '/api/portal/requests', { item_id: itemId, buyer_name: 'Рут', contact: '+972500000000' });
assert.equal(r.d.kind, 'order'); const oId = r.d.id;
r = await call('GET', '/api/portal', null, key);
assert.deepEqual(r.d.requests.filter((x) => x.item_id === itemId).map((x) => [x.kind, x.answered_ts]).sort(), [['order', 0], ['question', 0]]);
assert.deepEqual([r.d.stats.views, r.d.stats.unanswered, r.d.stats.questions, r.d.stats.conversion, r.d.stats.response_hours], [4, 2, 1, 50, null]);
assert.deepEqual(r.d.stats.popular[0], { id: itemId, title: 'Мезуза 15 Ари', views: 4, requests: 2 });
assert.equal((await call('POST', `/api/portal/requests/${qId}/answered`, {})).status, 403);
assert.equal((await call('POST', '/api/portal/requests/req_nope/answered', {}, key)).status, 404);
r = await call('POST', `/api/portal/requests/${qId}/answered`, {}, key);
assert.ok(r.d.answered_ts > 0);
r = await call('GET', '/api/portal', null, key);
assert.equal(r.d.stats.unanswered, 1); assert.ok(r.d.stats.response_hours !== null && r.d.stats.response_hours >= 0);
assert.equal((await call('POST', `/api/portal/requests/${qId}/answered`, { answered: false }, key)).d.answered_ts, 0, 'отметку можно снять');
assert.equal((await call('GET', '/api/portal')).d.stats, undefined, 'статистика — только соферу');
// снятое изделие уносит свои сведения и счётчик
assert.equal((await call('DELETE', `/api/portal/items/${itemId}`, null, key)).status, 200);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM item_extra WHERE item_id = ?').get(itemId).n, 0);
// схему можно применить повторно на рабочей базе
sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
console.log('portal-worker: OK');
