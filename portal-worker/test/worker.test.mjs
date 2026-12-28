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
env.KTAV = { put: async (k, v) => R2.set(k, v), get: async (k) => (R2.has(k) ? { body: R2.get(k) } : null) };
const jpg = (x) => { const b = new Uint8Array(5000); b[0] = 0xff; b[1] = 0xd8; b[2] = x; return b; };
const up = async (q, body) => {
  const res = await worker.fetch(new Request('https://w.test/api/ktav/photos?' + q, { method: 'POST', body, headers: { 'Content-Type': 'image/jpeg', 'CF-Connecting-IP': '10.0.9.9' } }), env);
  return { status: res.status, d: await res.json() };
};
r = await up('ktav=chabad&set=abcdef0123&n=1', jpg(1));
assert.equal(r.status, 201); const pid = r.d.id;
assert.equal(R2.size, 1); assert.ok([...R2.keys()][0].startsWith('chabad/'));
assert.equal((await up('ktav=chabad&set=abcdef0123&n=1', jpg(1))).d.duplicate, true, 'тот же снимок второй раз не хранится');
assert.equal(R2.size, 1);
assert.equal((await up('ktav=xxx&set=abcdef0123&n=2', jpg(2))).status, 400, 'неизвестный ктав');
assert.equal((await up('ktav=ari&set=abcdef0123&n=2', new Uint8Array(5000))).status, 400, 'не JPEG');
assert.equal((await up('ktav=ari&set=abcdef0123&n=2', jpg(2))).status, 201);
r = await call('GET', '/api/admin/ktav', null, 'ADMIN');
assert.deepEqual(r.d.counts.map((c) => `${c.ktav}:${c.photos}:${c.sofers}`).sort(), ['ari:1:1', 'chabad:1:1']);
assert.equal((await call('GET', '/api/admin/ktav')).status, 401);
const ph = await worker.fetch(new Request(`https://w.test/api/admin/ktav/${pid}`, { headers: { Authorization: 'Bearer ADMIN' } }), env);
assert.equal(ph.headers.get('Content-Type'), 'image/jpeg');
for (let i = 3; i <= 12; i++) await up(`ktav=velish&set=abcdef0123&n=${i % 20 || 1}`, jpg(i));
assert.equal((await up('ktav=velish&set=abcdef0123&n=4', jpg(99))).status, 429, 'не больше 12 снимков с адреса в день');
delete env.KTAV;
assert.equal((await up('ktav=ari&set=abcdef0123&n=3', jpg(50))).status, 503);
console.log('portal-worker: OK');
