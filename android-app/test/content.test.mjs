// Проверка программы здоровья и переводов: node test/content.test.mjs
import assert from 'node:assert/strict';
import { sessionFor, THEMES, BREAK_THEMES, LESSONS, SAFETY, MICRO } from '../src/exercises.js';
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

// в перерывах только упражнения: тема «Рабочее место» (одни рекомендации) в занятия не входит
assert.deepEqual(BREAK_THEMES.map((t) => t.id), ['neck', 'eyes', 'back', 'hands']);
assert.ok(BREAK_THEMES.every((t) => t.items.every((x) => x.kind === 'ex')));
assert.equal(LESSONS[0].theme.id, 'work');
assert.equal(LESSONS.reduce((n, x) => n + x.items.length, 0), THEMES.flatMap((t) => t.items).filter((x) => x.kind === 'lesson').length);
// цикл: 4 темы по кругу, соседние занятия одной темы не повторяются, длительность ≈3–5 мин
let h = { done: 0, ptr: {} };
const seen = {};
for (let k = 0; k < 30; k++) {
  const s = sessionFor(h);
  assert.equal(s.theme.id, BREAK_THEMES[k % 4].id);
  assert.ok(s.items.every((x) => x.kind === 'ex'), 'в занятии только упражнения');
  assert.ok(s.items.length >= 3 && s.items.length <= Math.max(3, Math.floor(s.theme.items.length / 2)));
  assert.ok(s.seconds >= 150 && s.seconds <= 300, `${s.theme.id}: ${s.seconds} с`);
  const prev = seen[s.theme.id];
  if (prev) assert.ok(!s.items.some((x) => prev.includes(x.id)), `${s.theme.id}: повтор в соседних занятиях`);
  seen[s.theme.id] = s.items.map((x) => x.id);
  h = { done: h.done + 1, ptr: { ...h.ptr, [s.theme.id]: s.nextPtr } };
}
console.log('✓ 30 занятий: темы по кругу 1→4→1, соседние занятия темы без повторов, 2,5–5 минут');
// пропуск не сдвигает тему
assert.equal(sessionFor({ done: 2, ptr: {} }).theme.id, 'back');
assert.ok(MICRO.sec === 20);
console.log('OK');

// --- своя программа (2.5)
{
  const { programThemes, programView } = await import('../src/exercises.js');
  const P = { order: ['eyes', 'hands'], off: ['work'], items: { eyes: ['eyes_blink', 'eyes_202020'] }, itemOff: ['eyes_nearfar'], size: 'short' };
  const ids = programThemes(P).map((t) => t.id);
  assert.deepEqual(ids, ['eyes', 'hands', 'neck', 'back'], 'порядок и выключенная тема');
  const eyes = programThemes(P)[0].items.map((i) => i.id);
  assert.deepEqual(eyes.slice(0, 2), ['eyes_blink', 'eyes_202020'], 'свой порядок пунктов');
  assert.ok(!eyes.includes('eyes_nearfar'), 'выключенный пункт');
  const seq = [];
  const h = { done: 0, ptr: {} };
  for (let k = 0; k < 8; k++) {
    const s = sessionFor(h, P);
    seq.push(s.theme.id);
    assert.ok(s.items.length >= 2 && s.items.length <= 3, 'короткое занятие');
    assert.equal(s.total, 4);
    h.done++;
    h.ptr[s.theme.id] = s.nextPtr;
  }
  assert.deepEqual(seq, ['eyes', 'hands', 'neck', 'back', 'eyes', 'hands', 'neck', 'back']);
  assert.equal(sessionFor({ done: 0 }, { size: 'long' }).items.length >= 5, true, 'длинное занятие');
  assert.deepEqual(programThemes({ off: THEMES.map((t) => t.id) }).length, 4, 'всё выключено — программа по умолчанию');
  assert.equal(programView(P).length, 4);
  assert.equal(programView(P)[0].theme.id, 'eyes');
  assert.equal(programView(P).find((v) => v.theme.id === 'work'), undefined, 'рекомендаций в программе нет');
  assert.ok(programView({}).every((v) => v.items.every((x) => x.item.kind === 'ex')));
  console.log('OK: своя программа упражнений');
}

// упражнения со снаряжением выключены по умолчанию
{
  const { programThemes } = await import('../src/exercises.js');
  const hands = (p) => programThemes(p).find((t) => t.id === 'hands').items.map((i) => i.id);
  assert.ok(!hands({}).includes('hands_wext') && !hands({}).includes('hands_squeeze'), 'со снаряжением — выключены');
  assert.ok(hands({ itemOn: ['hands_wext'] }).includes('hands_wext'), 'включены вручную');
  assert.ok(!hands({ itemOn: ['hands_wext'], itemOff: ['hands_wext'] }).includes('hands_wext'));
  for (let k = 0; k < 40; k++) assert.ok(!sessionFor({ done: k, ptr: {} }).items.some((i) => i.optional), 'без настроек снаряжение не попадает');
  console.log('OK: упражнения со снаряжением');
}
