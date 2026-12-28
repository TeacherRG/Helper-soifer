// «Кесет а-Софер»: у каждого нового пользователя курс начинается с дня 1; прежние пользователи идут, как шли.
import assert from 'node:assert/strict';
import { courseDone, dateOfDay, dayNumber, dayOn, SOFER_START, startFor, studyReminderDay } from '../src/study.js';
import { letterCycleStart } from '../src/letters.js';
import { setCalendar } from '../src/dates.js';
import { importText, exportText, STUDY_COMMON_START } from '../src/store.js';

assert.equal(STUDY_COMMON_START, SOFER_START);
// новый пользователь поставил приложение во вторник 5.1.2027 — это его день 1
assert.equal(dayOn('2027-01-05', '2027-01-05'), 1);
assert.equal(dayOn('2027-01-06', '2027-01-05'), 2);
assert.equal(dateOfDay(1, '2027-01-05'), '2027-01-05');
assert.equal(dateOfDay(3, '2027-01-05'), '2027-01-07');
// поставил в Шабат 9.1.2027 — день 1 наступает в первый учебный день после него, Шабат курс не двигает
assert.equal(dayOn('2027-01-09', '2027-01-09'), 1);
assert.equal(dayNumber('2027-01-09', '2027-01-09'), 0);
assert.equal(dateOfDay(1, '2027-01-09'), '2027-01-10');
assert.equal(dayOn('2027-01-11', '2027-01-09'), 2);
// тот же день по общему расписанию — далеко не первый
assert.ok(dayOn('2027-01-05') > 15);
// данные прежних версий: курс от общего начала; новый пользователь — пусто, ставится при первом запуске
const old = importText(JSON.stringify({ app: 'sofer-day', v: 1, works: [], studyDone: { 1: 5, 2: 6 } }));
assert.equal(old.studyStart, SOFER_START);
const fresh = importText(JSON.stringify({ v: 1, works: [], studyStart: '' }));
assert.equal(fresh.studyStart, '');
const mine = importText(exportText({ ...fresh, studyStart: '2027-01-05' }));
assert.equal(mine.studyStart, '2027-01-05', 'свой первый день переживает архив');
assert.equal(importText(JSON.stringify({ v: 1, works: [], studyStart: 'мусор' })).studyStart, '');
// курс кончается: после 77 учебных дней — «пройден», и напоминаний больше нет
const day78 = dateOfDay(78, '2027-01-05');
assert.ok(!courseDone(dateOfDay(77, '2027-01-05'), '2027-01-05'));
assert.ok(courseDone(day78, '2027-01-05'));
assert.ok(studyReminderDay('2027-01-05')(dateOfDay(77, '2027-01-05')));
assert.ok(!studyReminderDay('2027-01-05')(day78));
// смена календаря не сдвигает «сегодняшнюю» порцию: новый первый день даёт тот же номер
for (const n of [1, 5, 40]) assert.equal(dayOn('2027-04-20', startFor(n, '2027-04-20')), n);
setCalendar({ israel: true, cholOff: true });
assert.equal(dayOn('2027-04-20', startFor(12, '2027-04-20')), 12, 'с выходными в Холь а-Моэд');
setCalendar({ israel: true, cholOff: false });
// «Буква дня»: второй круг начинается с первого дня нового круга
const L = { start: '2027-01-03', count: 3 };
assert.equal(letterCycleStart(L, '2027-01-03'), '2027-01-03');
assert.equal(letterCycleStart(L, '2027-01-06'), '2027-01-06', 'день 4 — первый день второго круга');
assert.equal(letterCycleStart(L, '2027-01-07'), '2027-01-06');
console.log('study: свой первый день курса — OK');
