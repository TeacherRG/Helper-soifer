// Связь с порталом: этап работы -> статус, карточка изделия, ключ из ссылки-приглашения.
import assert from 'node:assert/strict';
globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
const { itemFromWork, keyFrom, lostOnPortal, markRequestsSeen, newRequests, portalKey, setPortalKey, statusOf } = await import('../src/portal.js');

assert.equal(statusOf({ stages: { started: 1 } }), 'magia');
assert.equal(statusOf({ stages: { started: 1, checked: 2 } }), 'ready');
assert.equal(statusOf({ stages: { started: 1, checked: 2, given: 3 } }), 'sold');
assert.equal(statusOf({ stages: { started: 1, checked: 2, given: 3, sold: 4 } }), 'sold');

const w = { kind: 'mezuzah', size: '12', magiah: ' р. Леви ', stages: { started: 1, checked: 2 }, portal: { id: 'rg_1', title: 'Мезуза 12 №3', type: 'Мезуза', price: '', summary: 'Проверил р. Леви', klaf: 'к', dio: 'д' } };
assert.deepEqual(itemFromWork(w), { id: 'rg_1', title: 'Мезуза 12 №3', type: 'Мезуза', status: 'ready', klaf_batch_id: 'к', dio_batch_id: 'д', magia_summary: 'Проверил р. Леви', price: '', kind: 'mezuzah', size: '12', magiah: 'р. Леви', checked: 1 });
assert.deepEqual([itemFromWork({ kind: 'ketubah', stages: {} }, { title: 'x', type: 'y' }).kind, itemFromWork({ stages: {} }, { title: 'x', type: 'y' }).checked], ['other', 0], 'незнакомый вид — «другое»; без этапа проверки отметки нет');
assert.ok(!('photo_data' in itemFromWork(w)), 'без нового фото сервер оставляет прежнее');
assert.ok(!('id' in itemFromWork({ stages: {} }, { title: 'x', type: 'y' })), 'новое изделие — без id');

assert.equal(keyFrom('  abc123 '), 'abc123');
assert.equal(keyFrom('https://teacherrg.github.io/Helper-soifer/?key=Ab-12_x&sofer=r'), 'Ab-12_x');
setPortalKey(keyFrom('https://x/?key=K1'));
assert.equal(portalKey(), 'K1');
setPortalKey('');
assert.equal(portalKey(), '');

const reqs = [{ created_at: '2026-12-28T10:00:00Z' }, { created_at: '2026-12-27T10:00:00Z' }];
assert.equal(newRequests(reqs).length, 2);
markRequestsSeen([reqs[1]]);
assert.equal(newRequests(reqs).length, 1);
markRequestsSeen(reqs);
assert.equal(newRequests(reqs).length, 0);
// учёт и портал: карточки, которой на портале больше нет, в учёте тоже нет
const works = [
  { id: 'a', portal: { id: 'rg_1', at: 1000 } },   // на портале есть
  { id: 'b', portal: { id: 'rg_2', at: 1000 } },   // сняли на странице витрины
  { id: 'c', portal: { id: '', at: 1000 } },       // уже снята в приложении
  { id: 'd' },                                     // не публиковалась
  { id: 'e', portal: { id: 'rg_5', at: 6000 } },   // опубликована после запроса списка — в ответе её ещё нет
];
const data = { items: [{ id: 'rg_1' }, { id: 'rg_9' }], asked: 5000 };
assert.deepEqual(lostOnPortal(works, data).map((x) => x.id), ['b']);
assert.deepEqual(lostOnPortal(works, { items: [], asked: 5000 }).map((x) => x.id), ['a', 'b'], 'витрина пуста — сняты все, кроме только что опубликованной');
assert.deepEqual(lostOnPortal(works, null), [], 'списка нет (нет сети, нет ключа) — ничего не трогаем');
assert.deepEqual(lostOnPortal(works, { requests: [] }), [], 'ответ без списка изделий — ничего не трогаем');
console.log('portal: связь с порталом изделий — OK');
