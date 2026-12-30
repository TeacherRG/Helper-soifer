// Журнал дня: итоги, план на завтра, отчёт. node test/daylog.test.mjs
import assert from 'node:assert/strict';
import { dayReport, dayStats, pastDays, planFor } from '../src/daylog.js';

const MIN = 60000;
const at = (iso, h, m = 0) => { const [y, mo, d] = iso.split('-').map(Number); return new Date(y, mo - 1, d, h, m).getTime(); };
const D1 = '2026-12-28', D2 = '2026-12-29', D3 = '2026-12-30';
const S = {
  session: null,
  sessions: [
    { id: 'a', workId: 'w1', start: at(D2, 9), end: at(D2, 10), ms: 50 * MIN },                 // час с десятиминутной паузой
    { id: 'b', workId: 'w2', start: at(D2, 11), end: at(D2, 11, 30), ms: 30 * MIN, note: 'до «והיה»' },
    { id: 'c', workId: 'w1', start: at(D2, 23, 30), end: at(D3, 0, 30), ms: 60 * MIN },          // через полночь
    { id: 'd', workId: 'w1', start: at(D1, 9), end: at(D1, 9, 20), ms: 20 * MIN },
  ],
  breaks: { [D2]: [{ at: 1, theme: 'neck' }, { at: 2, skipped: true }, { at: 3, theme: 'eyes' }] },
  days: { [D1]: { plan: 'дописать шма\nотнести магиа', note: 'клаф хороший', report: { at: at(D1, 18) } }, [D2]: {} },
};
const s2 = dayStats(S, D2, at(D3, 12));
assert.equal(s2.sessions.length, 3);
assert.equal(s2.ms, (50 + 30 + 30) * MIN, 'пауза не в счёт; от сессии через полночь в день идёт только его половина');
assert.deepEqual([s2.works, s2.done, s2.skipped, s2.running], [2, 2, 1, false], 'пропущенный перерыв не считается сделанным');
assert.equal(dayStats(S, D3, at(D3, 12)).ms, 30 * MIN, 'вторая половина — в следующий день');
// идущая сессия считается в сегодняшний день
const live = { ...S, session: { id: 'x', workId: 'w3', start: at(D3, 10), ms: 0, seg: at(D3, 10) } };
const s3 = dayStats(live, D3, at(D3, 10, 40));
assert.deepEqual([s3.running, s3.works, s3.ms], [true, 2, 70 * MIN]);
assert.equal(dayStats(live, D2, at(D3, 10, 40)).running, false, 'идущая сессия не относится ко вчерашнему дню');
const rep = dayReport(S, D2, at(D2, 18));
assert.deepEqual([rep.at, rep.works, rep.sessions, rep.done, rep.skipped], [at(D2, 18), 2, 3, 2, 1]);
console.log('✓ итоги дня: чистое время письма, изделия, перерывы — раздельно');

// план на завтра показывается на следующий рабочий день, пока не отмечен
assert.deepEqual(planFor(S, D2), { from: D1, text: 'дописать шма\nотнести магиа' });
assert.deepEqual(planFor(S, D3)?.from, D1, 'день без плана не прячет прошлый план');
assert.equal(planFor(S, D1), null);
S.days[D2].planDone = D1;
assert.equal(planFor(S, D2), null, 'отмеченный план больше не показывается');
S.days[D2].plan = 'начать тфилин';
assert.equal(planFor(S, D3).text, 'начать тфилин');
const past = pastDays(S, D3, 7, at(D3, 12));
assert.deepEqual(past.map((d) => d.iso), [D2, D1], 'прошлые дни — от новых к старым');
assert.deepEqual([past[1].ms, past[1].note, past[1].closed], [20 * MIN, 'клаф хороший', at(D1, 18)]);
console.log('✓ план на завтра и прошлые дни');
