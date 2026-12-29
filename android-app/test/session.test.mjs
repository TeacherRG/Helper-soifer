// Рабочие сессии: время по меткам, паузы, один таймер, восстановление, «что требует внимания».
import assert from 'node:assert/strict';
import { attention, owes, clockMs, dropWorkSessions, durText, endSession, isPaused, isRunning, isWriting, partsMs, pauseSession, resumeSession, sessionMs, settleSession, startSession, workMs, writtenMs } from '../src/session.js';
import { workWindow } from '../src/schedule.js';

const MIN = 60000;
const T = Date.UTC(2026, 11, 29, 8, 0, 0); // вторник, не праздник
const S = { session: null, sessions: [] };

// старт -> 20 минут -> пауза 15 минут -> ещё 10 минут -> конец: 30 минут письма, пауза не в счёт
startSession(S, 'a', T);
assert.ok(isRunning(S));
assert.equal(sessionMs(S, T + 20 * MIN), 20 * MIN);
pauseSession(S, T + 20 * MIN);
assert.ok(isPaused(S));
assert.equal(sessionMs(S, T + 35 * MIN), 20 * MIN, 'пауза не считается');
pauseSession(S, T + 30 * MIN);
assert.equal(sessionMs(S, T + 35 * MIN), 20 * MIN, 'повторная пауза ничего не меняет');
resumeSession(S, T + 35 * MIN);
resumeSession(S, T + 40 * MIN);
assert.equal(sessionMs(S, T + 45 * MIN), 30 * MIN, 'повторное «продолжить» не сдвигает отрезок');
// «перезапуск приложения»: состояние прошло через JSON — счёт тот же
const R = JSON.parse(JSON.stringify(S));
assert.equal(sessionMs(R, T + 45 * MIN), 30 * MIN);
const rec = endSession(S, T + 45 * MIN, 'до «והיה»');
assert.deepEqual({ workId: rec.workId, ms: rec.ms, note: rec.note, start: rec.start, end: rec.end }, { workId: 'a', ms: 30 * MIN, note: 'до «והיה»', start: T, end: T + 45 * MIN });
assert.equal(S.session, null);
assert.equal(S.sessions.length, 1);
assert.equal(endSession(S, T + 50 * MIN), null, 'нет сессии — нечего заканчивать');

// один таймер: старт другой работы заканчивает идущую сессию
startSession(S, 'a', T + 60 * MIN);
startSession(S, 'b', T + 70 * MIN);
assert.equal(S.session.workId, 'b');
assert.equal(S.sessions.length, 2);
assert.equal(S.sessions[1].ms, 10 * MIN);
// старт той же работы на паузе = продолжить, новая сессия не заводится
pauseSession(S, T + 80 * MIN);
const id = S.session.id;
startSession(S, 'b', T + 90 * MIN);
assert.equal(S.session.id, id);
assert.ok(isRunning(S));
assert.equal(sessionMs(S, T + 95 * MIN), 15 * MIN);
// время по работам и за период; идущая сессия входит
assert.equal(workMs(S, 'a', T + 95 * MIN), 40 * MIN);
assert.equal(workMs(S, 'b', T + 95 * MIN), 15 * MIN);
assert.equal(writtenMs(S, T, T + 24 * 60 * MIN, T + 95 * MIN), 55 * MIN);
assert.equal(writtenMs(S, T + 24 * 60 * MIN, T + 48 * 60 * MIN, T + 95 * MIN), 0);

// забытая сессия: конец рабочего дня в T+10 ч, открыли приложение наутро — счёт обрезан по концу дня
const limit = T + 10 * 60 * MIN;
assert.equal(settleSession(S, limit, T + 9 * 60 * MIN), false, 'до конца дня не трогаем');
assert.equal(settleSession(S, limit, T + 24 * 60 * MIN), true);
assert.ok(isPaused(S));
assert.equal(sessionMs(S, T + 24 * 60 * MIN), 10 * MIN + (limit - (T + 90 * MIN)));
assert.equal(settleSession(S, limit, T + 25 * 60 * MIN), false, 'второй раз не обрезается');
// короткая (случайное нажатие) в историю не попадает
endSession(S, T + 25 * 60 * MIN);
startSession(S, 'c', T + 26 * 60 * MIN);
assert.equal(endSession(S, T + 26 * 60 * MIN + 2000), null);
assert.equal(S.sessions.filter((r) => r.workId === 'c').length, 0);
dropWorkSessions(S, 'a');
assert.equal(workMs(S, 'a'), 0);

assert.equal(clockMs(3723000), '1:02:03');
assert.equal(durText(35 * MIN, 'ч', 'мин'), '35 мин');
assert.equal(durText(80 * MIN, 'ч', 'мин'), '1 ч 20 мин');
assert.equal(durText(120 * MIN, 'ч', 'мин'), '2 ч');

// пауза сессии останавливает напоминания о перерывах: окно рабочего дня кончается на паузе
const st = { settings: { start: '09:00', end: '18:00', fridayEnd: '13:00', breaksOn: true, interval: 60 }, days: {} };
const iso = '2026-12-29';
const full = workWindow(st, iso);
st.days[iso] = { pausedAt: full.from + 90 * MIN };
assert.equal(workWindow(st, iso).to, full.from + 90 * MIN);
delete st.days[iso].pausedAt;
assert.equal(workWindow(st, iso).to, full.to);

// «перерывы от начала письма»: без сессии расписания нет, старт письма его включает, будущие дни пусты
const { breakTimes } = await import('../src/schedule.js');
st.settings.breaksBy = 'session';
assert.equal(workWindow(st, iso), null);
assert.equal(breakTimes(st, iso).length, 0);
st.days[iso] = { startedAt: full.from + 30 * MIN };
assert.equal(breakTimes(st, iso)[0], full.from + 90 * MIN);
assert.equal(breakTimes(st, '2026-12-30').length, 0);
st.settings.breaksBy = 'clock';
assert.ok(breakTimes(st, '2026-12-30').length > 0);

// что требует внимания
const diff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const W = (id, stages, extra = {}) => ({ id, stages: { started: 1, ...stages }, updated: 1, ...extra });
const works = [
  W('writing', {}), W('sold', { checked: 1, given: 1, sold: 1 }), W('pay', { checked: 1, given: 1 }), W('give', { checked: 1 }),
  W('check', {}, { writtenAt: 5 }), W('late', {}, { due: '2026-12-20' }), W('soon', {}, { due: '2027-01-02' }), W('far', {}, { due: '2027-03-01' }),
];
assert.deepEqual(attention(works, iso, diff).map((x) => [x.work.id, x.why]), [['late', 'overdue'], ['soon', 'due'], ['check', 'check']]);
assert.deepEqual(attention(works, iso, diff, 7, 10).map((x) => x.why), ['overdue', 'due', 'check', 'give', 'sell']);
// «оплачено» — отметка, а не этап: проданная без оплаты остаётся в списке, оплаченная — нет
const money = [W('debt', { checked: 1, given: 1, sold: 1 }, { price: '450' }), W('paid', { checked: 1, given: 1, sold: 1 }, { price: '450', paid: 9 }),
  W('free', { checked: 1, given: 1, sold: 1 }), W('lent', { checked: 1, given: 1 }, { price: '450', paid: 9 }), W('chk', {}, { writtenAt: 5 })];
assert.deepEqual(attention(money, iso, diff, 7, 10).map((x) => [x.work.id, x.why]), [['debt', 'unpaid'], ['chk', 'check'], ['lent', 'sell']]);
assert.deepEqual(money.map(owes), [true, false, false, false, false]);
assert.equal(owes(W('g', { checked: 1, given: 1 }, { price: '450' })), true, 'отдано с ценой и без оплаты — тоже долг');
assert.ok(!isWriting(W('x', { given: 1 })) && !isWriting(W('y', { sold: 1 })), 'отданная или проданная работа не «пишется»');
assert.equal(attention(works, iso, diff)[0].days, 9);
assert.ok(isWriting(works[0]) && !isWriting(works[4]) && !isWriting(works[3]));
// перенос данных: архив из версии без сессий открывается, ничего не теряя; архив с сессией переживает сохранение
const { importText, exportText } = await import('../src/store.js');
const old = importText(JSON.stringify({ app: 'sofer-day', v: 1, settings: {}, works: [{ id: 'x', kind: 'mezuzah', num: 3, stages: { started: 5, checked: 9 } }], breaks: { '2026-12-01': [{ at: 1 }] }, days: {} }));
assert.equal(old.session, null);
assert.deepEqual(old.sessions, []);
assert.equal(old.works[0].num, 3);
assert.equal(old.works[0].stages.checked, 9);
assert.equal(old.breaks['2026-12-01'].length, 1);
startSession(old, 'x', T);
pauseSession(old, T + 12 * MIN);
const back = importText(exportText(old));
assert.equal(sessionMs(back, T + 60 * MIN), 12 * MIN);
endSession(back, T + 60 * MIN);
assert.equal(importText(exportText(back)).sessions[0].ms, 12 * MIN);
assert.equal(importText(JSON.stringify({ v: 1, works: [], session: 'мусор', sessions: 7 })).session, null);
// части работы: амуд Сефер Торы, часть тфилина — другая часть той же работы начинает новую сессию
{
  const st = { session: null, sessions: [] };
  startSession(st, 'torah', T, 'a37');
  pauseSession(st, T + 20 * MIN);
  assert.equal(startSession(st, 'torah', T + 30 * MIN, 'a37').id, st.session.id, 'тот же амуд — та же сессия');
  startSession(st, 'torah', T + 50 * MIN, 'a38');
  assert.equal(st.sessions.length, 1);
  assert.equal(st.sessions[0].part, 'a37');
  assert.equal(st.sessions[0].ms, 40 * MIN);
  assert.deepEqual(partsMs(st, 'torah', T + 60 * MIN), { a37: 40 * MIN, a38: 10 * MIN });
  endSession(st, T + 60 * MIN);
  startSession(st, 'tef', T + 70 * MIN);
  endSession(st, T + 80 * MIN);
  assert.equal(st.sessions[2].part, undefined, 'без части — как раньше');
  assert.equal(workMs(st, 'torah'), 50 * MIN);
  const { importText: imp, exportText: exp } = await import('../src/store.js');
  assert.equal(imp(exp({ ...imp('{"v":1,"works":[]}'), ...st })).sessions[1].part, 'a38', 'часть переживает архив');
}
// сессия через полночь: время делится по дням точно (по отрезкам), и пока идёт, и после конца
{
  const H = 60 * MIN;
  const d0 = new Date(2027, 0, 4).getTime(); // полночь 4.1
  const st = { session: null, sessions: [] };
  startSession(st, 'w', d0 - 14 * H); // 3.1 10:00
  pauseSession(st, d0 - 6 * H); // 18:00 — 8 ч
  resumeSession(st, d0 + 9 * H); // 4.1 09:00
  const now = d0 + 9.5 * H;
  assert.equal(writtenMs(st, d0, d0 + 24 * H, now), 0.5 * H, 'сегодня — полчаса');
  assert.equal(writtenMs(st, d0 - 24 * H, d0, now), 8 * H, 'вчера — 8 часов');
  endSession(st, now);
  assert.equal(writtenMs(st, d0, d0 + 24 * H), 0.5 * H);
  assert.equal(writtenMs(st, d0 - 24 * H, d0), 8 * H);
  // «пишу после конца дня» — отрезок не обрезается
  const s2 = { session: null, sessions: [] };
  startSession(s2, 'w', d0 + 17 * H);
  s2.session.overtime = d0 + 18 * H;
  assert.equal(settleSession(s2, d0 + 18 * H, d0 + 19 * H), false);
  assert.equal(sessionMs(s2, d0 + 19 * H), 2 * H);
  // сессия удалённой работы и испорченный счёт не восстанавливаются из сохранения
  const { importText: imp } = await import('../src/store.js');
  assert.equal(imp(JSON.stringify({ v: 1, works: [], session: { workId: 'gone', start: 1, ms: 5, seg: null } })).session, null);
  assert.equal(imp(JSON.stringify({ v: 1, works: [{ id: 'x', kind: 'other', stages: {} }], session: { workId: 'x', start: 1, seg: 2 } })).session, null);
  assert.equal(imp(JSON.stringify({ v: 1, works: [{ id: 'x', kind: 'other', stages: {} }], session: { workId: 'x', start: 1, ms: 0, seg: 2 } })).session.workId, 'x');
}
console.log('session: рабочие сессии и дела дня — OK');
