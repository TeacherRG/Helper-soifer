// Паспорт работы 2.2: старые работы переносятся без потерь, история строится из дат этапов
import assert from 'node:assert/strict';
import { exportText, importText, logEvent, newWork, nextStage, stageOf } from '../src/store.js';
const old = { v: 1, settings: {}, works: [
  { id: 'a', kind: 'mezuzah', size: '12 см', num: 7, client: 'Давид', note: 'алеф', stages: { started: 1000, checked: 2000 }, info: { checked: 'р. Леви' } },
  { id: 'b', kind: 'tefillin', num: 3, stages: { started: 500 } },
], breaks: {}, days: {}, studyDone: {} };
const s = importText(JSON.stringify(old));
const [a, b] = s.works;
assert.equal(s.works.length, 2);
assert.deepEqual([a.id, a.num, a.size, a.client, a.note], ['a', 7, '12 см', 'Давид', 'алеф'], 'старые поля на месте');
assert.equal(a.magiah, 'р. Леви', 'магиа из отметки «проверено»');
assert.deepEqual(a.history.map((h) => [h.type, h.at]), [['started', 1000], ['checked', 2000]]);
assert.equal(a.updated, 2000);
assert.deepEqual([b.size, b.title, b.price, b.paid, b.due], ['', '', '', 0, '']);
const w = newWork(s, { kind: 'mezuzah', size: '12 см' });
assert.equal(w.num, 8, 'следующий номер');
assert.equal(w.history[0].type, 'started');
logEvent(w, 'photo', { n: 2 });
const again = importText(exportText(s));
assert.equal(again.works.length, 3);
assert.deepEqual(again.works[0].history.map((h) => h.type), ['started', 'photo'], 'история не перестраивается повторно');
console.log('OK: паспорт работ и перенос старых данных');

// следующий этап — после текущего: пропущенный ранний этап не возвращается кнопкой на проданной работе
assert.equal(nextStage({ stages: {} }).id, 'started');
assert.equal(nextStage({ stages: { started: 1 } }).id, 'checked');
assert.equal(nextStage({ stages: { started: 1, checked: 2 } }).id, 'given');
assert.equal(nextStage({ stages: { started: 1, checked: 2, given: 3 } }).id, 'sold');
assert.equal(nextStage({ stages: { started: 1, checked: 2, given: 3, sold: 4 } }), null);
assert.equal(nextStage({ stages: { started: 1, sold: 4 } }), null, 'продано без отметки проверки — дальше ничего');
assert.equal(nextStage({ stages: { started: 1, given: 3 } }).id, 'sold', 'отдано без проверки — дальше «продано»');
assert.equal(stageOf({ stages: { started: 1, given: 3 } }).id, 'given');
console.log('✓ этапы: следующий этап идёт после текущего');
