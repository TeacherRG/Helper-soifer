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
console.log('portal-worker: OK');
