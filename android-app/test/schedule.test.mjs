// Проверка расписания напоминаний: node test/schedule.test.mjs
import assert from 'node:assert/strict';
import { breakTimes, buildSchedule, IDS, isOurs, microTimes } from '../src/schedule.js';
import { restReason } from '../src/dates.js';

const base = (over = {}) => ({
  settings: { start: '09:00', end: '18:00', fridayEnd: '13:00', interval: 60, breaksOn: true, studyOn: true, studyTime: '08:30', microOn: false, microEvery: 20, ...over },
  days: {},
});
const text = { breakTitle: 'B', breakBody: (k) => `b${k}`, studyTitle: 'S', studyBody: 's', microTitle: 'M', microBody: 'm' };
const study = (iso) => !restReason(iso);
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

ok('обычный день: 10:00…17:00 — 8 перерывов', () => {
  const t = breakTimes(base(), '2026-12-28'); // понедельник
  assert.equal(t.length, 8);
  assert.equal(new Date(t[0]).getHours(), 10);
  assert.equal(new Date(t.at(-1)).getHours(), 17);
});
ok('пятница до 13:00 — 3 перерыва', () => assert.equal(breakTimes(base(), '2027-01-01').length, 3));
ok('Шабат — ни одного', () => assert.equal(breakTimes(base(), '2027-01-02').length, 0));
ok('Йом Кипур 5788 (11.10.2027) — ни одного', () => assert.equal(breakTimes(base(), '2027-10-11').length, 0));
ok('«Начинаю писать» в 11:20 — первый перерыв в 12:20', () => {
  const s = base();
  s.days['2026-12-28'] = { startedAt: new Date(2026, 11, 28, 11, 20).getTime() };
  const t = breakTimes(s, '2026-12-28');
  assert.equal(new Date(t[0]).getHours() * 60 + new Date(t[0]).getMinutes(), 12 * 60 + 20);
});
ok('«Сегодня не пишу» — ни одного', () => {
  const s = base();
  s.days['2026-12-28'] = { off: true };
  assert.equal(breakTimes(s, '2026-12-28').length, 0);
});
ok('микропаузы не ближе 7 минут к часовому перерыву', () => {
  const s = base({ microOn: true });
  const b = breakTimes(s, '2026-12-28');
  const m = microTimes(s, '2026-12-28');
  assert.ok(m.length >= 15);
  for (const x of m) assert.ok(b.every((y) => Math.abs(x - y) >= 7 * 60000));
});
ok('расписание: id уникальны, все «наши», меньше 500, без Шабата', () => {
  const s = base({ microOn: true });
  const now = new Date(2026, 11, 27, 7, 0).getTime(); // воскресенье утром
  const list = buildSchedule(s, text, study, now);
  const ids = list.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(isOurs));
  assert.ok(list.length < 500, `всего ${list.length}`);
  assert.ok(list.every((x) => new Date(x.schedule.at).getDay() !== 6));
  assert.ok(list.every((x) => x.schedule.at.getTime() > now));
  assert.ok(!ids.includes(IDS.SNOOZE));
  console.log('   уведомлений на 2 недели:', list.length);
});
ok('повторная расстановка даёт те же id (нет дублей)', () => {
  const s = base();
  const now = new Date(2026, 11, 28, 9, 30).getTime();
  const a = buildSchedule(s, text, study, now).map((x) => x.id);
  const b = buildSchedule(s, text, study, now + 1000).map((x) => x.id);
  assert.deepEqual(a, b);
});
ok('перерывы выключены — только учёба', () => {
  const list = buildSchedule(base({ breaksOn: false }), text, study, new Date(2026, 11, 27, 7).getTime());
  assert.ok(list.every((x) => x.channelId === 'study'));
});
console.log(`OK: ${n} проверок`);
