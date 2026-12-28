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

// --- сроки заказов (2.4)
{
  const { buildSchedule: bs, IDS: I, isOurs: ours } = await import('../src/schedule.js');
  const now = new Date(2027, 0, 4, 7, 0).getTime(); // понедельник
  const st = { settings: { start: '09:00', end: '18:00', fridayEnd: '13:00', interval: 60, breaksOn: false, studyOn: false, microOn: false, dueOn: true }, days: {}, works: [
    { id: 'a', due: '2027-01-06', stages: { started: 1 } },           // среда: вт и ср
    { id: 'b', due: '2027-01-10', stages: { started: 1 } },           // воскресенье: накануне Шабат — «скоро срок» в пятницу и в день срока
    { id: 'c', due: '2027-01-05', stages: { started: 1, given: 2 } }, // уже отдано — без напоминаний
    { id: 'd', due: '2027-03-30', stages: { started: 1 } },           // дальше 30 дней
  ] };
  const txt = { dueTitle: 'Срок', dueBody: (w, which) => `${w.id}:${which}` };
  const l = bs(st, txt, () => false, now);
  const got = l.map((n) => `${n.body}@${new Date(n.schedule.at).getDate()}`);
  if (JSON.stringify(got) !== JSON.stringify(['a:tomorrow@5', 'a:today@6', 'b:soon@8', 'b:today@10'])) throw new Error('сроки: ' + got);
  // больше ~450 будильников Android не примет — остаются ближайшие
  const many = { ...st, works: Array.from({ length: 400 }, (_, i) => ({ id: `m${i}`, due: '2027-01-12', stages: { started: 1 } })) };
  const big = bs(many, txt, () => false, now);
  if (big.length !== 450 || big.some((x, i) => i && x.schedule.at < big[i - 1].schedule.at)) throw new Error('будильников: ' + big.length);
  if (!l.every((n) => ours(n.id) && n.id >= I.DUE && n.extra.work)) throw new Error('id сроков');
  st.settings.dueOn = false;
  if (bs(st, txt, () => false, now).length) throw new Error('выключено — без напоминаний');
  console.log('OK: напоминания о сроках');
}

// --- Израиль / заграница, Холь а-Моэд, канун по свечам (2.6)
{
  const { setCalendar, hebrewParts, isErev, isCholHamoed, addDays: add } = await import('../src/dates.js');
  const { dayEnd } = await import('../src/schedule.js');
  const find = (month, day, from = '2027-01-01') => { for (let d = from, k = 0; k < 800; k++, d = add(d, 1)) { const h = hebrewParts(d); if (h.month === month && h.day === day) return d; } };
  const weekdayOf = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
  const notSat = (m, d) => { let x = find(m, d); while (weekdayOf(x) === 6) x = find(m, d, add(x, 30)); return x; };
  const tishri16 = notSat('Tishri', 16), tishri23 = notSat('Tishri', 23), nisan22 = notSat('Nisan', 22), sivan7 = notSat('Sivan', 7);
  setCalendar({ israel: false });
  for (const d of [tishri16, tishri23, nisan22, sivan7]) assert.equal(restReason(d), 'holiday', `заграница: ${d} — праздник`);
  setCalendar({ israel: true });
  for (const d of [tishri23, nisan22, sivan7]) assert.equal(restReason(d), null, `Израиль: ${d} — рабочий день`);
  assert.equal(restReason(tishri16), null, 'Израиль: 16 Тишрея — Холь а-Моэд, рабочий по умолчанию');
  assert.ok(isCholHamoed(tishri16));
  setCalendar({ israel: true, cholOff: true });
  assert.equal(restReason(tishri16), 'cholHamoed', 'не работаю в Холь а-Моэд');
  assert.equal(breakTimes(base(), tishri16).length, 0);
  setCalendar({ israel: false, cholOff: false });
  assert.equal(isCholHamoed(tishri16), false, 'за границей 16 Тишрея — Йом Тов, не Холь а-Моэд');
  // канун: пятница и канун праздника
  setCalendar({ israel: true });
  assert.ok(isErev('2027-01-01'), 'пятница — канун');
  const erevPesach = add(find('Nisan', 15), -1);
  if (weekdayOf(erevPesach) !== 6) assert.ok(isErev(erevPesach), 'канун Песаха');
  assert.ok(!isErev('2026-12-28'), 'понедельник — не канун');
  // свечи в Иерусалиме 1.1.2027 ≈ 16:06 (UTC+2) → конец работы за 60 мин ≈ 15:06 = 13:06 UTC
  const st = base({ erevMode: 'candles', city: 'jerusalem', erevBefore: 60 });
  const end = new Date(dayEnd(st, '2027-01-01'));
  const utcMin = end.getUTCHours() * 60 + end.getUTCMinutes();
  assert.ok(Math.abs(utcMin - (13 * 60 + 6)) <= 3, `конец работы в пятницу ${end.toISOString()}`);
  assert.equal(new Date(dayEnd(base(), '2027-01-01')).getHours(), 13, 'без города — фиксированное время');
  assert.equal(new Date(dayEnd(st, '2026-12-28')).getHours(), 18, 'будний день — обычный конец');
  setCalendar({});
  console.log('OK: Израиль/заграница, Холь а-Моэд, канун по свечам');
}

// --- проверка мезуз у заказчиков (2.8)
{
  const { nextCheck, addMonthsISO } = await import('../src/store.js');
  const ts = (iso) => new Date(`${iso}T10:00:00`).getTime();
  assert.equal(addMonthsISO('2023-08-31', 42), '2027-02-28', 'конец месяца');
  const mez = { id: 'm', kind: 'mezuzah', num: 1, stages: { started: ts('2023-01-01'), given: ts('2023-07-01') } };
  assert.equal(nextCheck(mez), '2027-01-01', 'мезуза: через 3,5 года после выдачи');
  assert.equal(nextCheck({ ...mez, recheck: '300' }), '2048-07-01', 'общественная — 25 лет');
  assert.equal(nextCheck({ ...mez, recheck: 'none' }), null, 'не напоминать');
  assert.equal(nextCheck({ ...mez, lastCheck: ts('2026-12-01') }), '2030-06-01', 'от последней проверки');
  assert.equal(nextCheck({ ...mez, checkDue: '2027-03-03' }), '2027-03-03', 'дата вручную');
  assert.equal(nextCheck({ id: 't', kind: 'tefillin', stages: { given: ts('2020-01-01') } }), null, 'тфилин — по выбору');
  assert.equal(nextCheck({ ...mez, stages: { started: 1 } }), null, 'не выдана — нет проверки');
  const tx = { ...text, recheckTitle: 'R', recheckBody: (w, which) => `${w.id}:${which}` };
  const st = base();
  st.works = [{ ...mez, checkDue: '2027-01-12' }];
  const now = new Date(2026, 11, 28, 8, 0).getTime();
  const got = buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'recheck');
  assert.deepEqual(got.map((x) => `${x.body}@${new Date(x.schedule.at).getDate()}`), ['m:week@5', 'm:today@12'], 'за неделю и в день');
  assert.ok(got.every((x) => x.id >= IDS.RECHECK && x.id < IDS.END && isOurs(x.id)));
  st.works = [{ ...mez, checkDue: '2027-01-09' }]; // суббота → воскресенье 10-го
  assert.deepEqual(buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'recheck').map((x) => new Date(x.schedule.at).getDate()), [3, 10], 'Шабат переносится');
  st.settings.recheckOn = false;
  assert.equal(buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'recheck').length, 0);
  console.log('OK: проверка мезуз у заказчиков');
}

// --- Элуль (обычай Хабада)
{
  const { clientItems } = await import('../src/store.js');
  const ts = (iso) => new Date(`${iso}T10:00:00`).getTime();
  const tx = { ...text, elulTitle: 'E', elulBody: (n, w) => `${n}:${w}` };
  const st = base();
  st.works = [
    { id: 'a', kind: 'mezuzah', stages: { given: ts('2026-01-01') } },
    { id: 'b', kind: 'tefillin', stages: { sold: ts('2025-05-01') } },
    { id: 'c', kind: 'mezuzah', stages: { started: ts('2027-07-01') } },       // не выдана
    { id: 'd', kind: 'mezuzah', recheck: 'none', stages: { given: ts('2026-01-01') } },
    { id: 'e', kind: 'megillah', stages: { given: ts('2026-01-01') } },
  ];
  assert.deepEqual(clientItems(st.works).map((w) => w.id), ['a', 'b']);
  // 1 Элуля 5787 = 3.09.2027, 15 Элуля = 17.09.2027 (оба — пятница, рабочий день)
  const now = new Date(2027, 7, 20, 8, 0).getTime();
  const got = buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'elul');
  assert.deepEqual(got.map((x) => `${x.body}@${new Date(x.schedule.at).toISOString().slice(5, 10)}`), ['2:start@09-03', '2:mid@09-17']);
  assert.ok(got.every((x) => x.id >= IDS.ELUL && x.id < IDS.END));
  st.works[0].lastCheck = ts('2027-09-05'); // уже проверена в этом Элуле — её не считаем
  assert.deepEqual(buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'elul').map((x) => x.body), ['1:start', '1:mid']);
  st.settings.elulOn = false;
  assert.equal(buildSchedule(st, tx, study, now).filter((x) => x.extra?.kind === 'elul').length, 0);
  console.log('OK: Элуль');
}
