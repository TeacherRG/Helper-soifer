// «Кесет а-Софер»: у каждого нового пользователя курс начинается с дня 1; прежние пользователи идут, как шли.
import assert from 'node:assert/strict';
import { dateOfDay, dayNumber, dayOn, SOFER_START } from '../src/study.js';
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
console.log('study: свой первый день курса — OK');
