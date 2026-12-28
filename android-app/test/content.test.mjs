// Проверка программы здоровья и переводов: node test/content.test.mjs
import assert from 'node:assert/strict';
import { sessionFor, THEMES, SAFETY, MICRO } from '../src/exercises.js';
import he from '../src/i18n/exercises.he.js';
import en from '../src/i18n/exercises.en.js';

const FIELDS = ['title', 'purpose', 'start', 'steps', 'reps', 'breath', 'mistakes', 'right', 'stop', 'tip'];
assert.equal(THEMES.length, 5);
for (const th of THEMES) {
  assert.ok(th.items.length >= 7, `${th.id}: ${th.items.length} пунктов`);
  for (const it of th.items) {
    assert.ok(it.title && it.purpose && it.steps?.length && it.sec > 0, it.id);
    if (it.kind === 'ex') assert.ok(it.start && it.reps && it.breath && it.mistakes?.length && it.right, `${it.id}: неполное описание`);
    for (const [name, tr] of [['he', he], ['en', en]]) {
      const x = tr.themes[th.id].items[it.id];
      assert.ok(x, `${name}: нет ${it.id}`);
      for (const f of FIELDS) {
        if (it[f] === undefined || (Array.isArray(it[f]) && !it[f].length)) continue;
        assert.ok(x[f], `${name}: ${it.id}.${f}`);
        if (Array.isArray(it[f])) assert.equal(x[f].length, it[f].length, `${name}: ${it.id}.${f}`);
      }
    }
  }
}
for (const tr of [he, en]) assert.equal(tr.SAFETY.length, SAFETY.length);
console.log('✓ все пункты описаны полностью и переведены на иврит и английский');

// цикл: 5 тем по кругу, соседние занятия одной темы не повторяются, длительность ≈3–5 мин
let h = { done: 0, ptr: {} };
const seen = {};
for (let k = 0; k < 30; k++) {
  const s = sessionFor(h);
  assert.equal(s.theme.id, THEMES[k % 5].id);
  assert.ok(s.items.length >= 3 && s.items.length <= Math.max(3, Math.floor(s.theme.items.length / 2)));
  assert.ok(s.seconds >= 150 && s.seconds <= 300, `${s.theme.id}: ${s.seconds} с`);
  const prev = seen[s.theme.id];
  if (prev) assert.ok(!s.items.some((x) => prev.includes(x.id)), `${s.theme.id}: повтор в соседних занятиях`);
  seen[s.theme.id] = s.items.map((x) => x.id);
  h = { done: h.done + 1, ptr: { ...h.ptr, [s.theme.id]: s.nextPtr } };
}
console.log('✓ 30 занятий: темы по кругу 1→5→1, соседние занятия темы без повторов, 2,5–5 минут');
// пропуск не сдвигает тему
assert.equal(sessionFor({ done: 3, ptr: {} }).theme.id, 'back');
assert.ok(MICRO.sec === 20);
console.log('OK');
