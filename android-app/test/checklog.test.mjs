// Проверка по фото: четыре автоматических итога, раздельные результаты, история. node test/checklog.test.mjs
import assert from 'node:assert/strict';
import { addCheck, autoVerdict, lastCheck, newCheck, photoQuality, setMagiah, setSofer, upgradeChecks } from '../src/checklog.js';

const res = (found = [], extra = {}) => ({ kind: 'mezuzah', letters: 713, ok: 713, lines: 22, poor: false, doubtful: [], found, ...extra });
const f = (level, code = 'x') => ({ level, code });

assert.equal(autoVerdict(res()).level, 'green');
assert.equal(autoVerdict(res([f('soft', 'few'), f('gap'), f('warning')])).level, 'green', 'справка о базе и интервалы — не замечания к буквам');
assert.equal(autoVerdict(res([f('soft', 'unsure')])).level, 'orange');
assert.equal(autoVerdict(res([], { doubtful: [{}] })).level, 'orange');
assert.equal(autoVerdict(res([f('layout')])).why, 'layout');
assert.deepEqual([autoVerdict(res(), ['blur']).level, autoVerdict(res(), ['blur']).why], ['orange', 'quality'], 'плохой снимок не даёт зелёного итога');
assert.equal(autoVerdict(res([f('hard', 'wrong'), f('soft')])).level, 'red');
assert.deepEqual([autoVerdict(null).level, autoVerdict(null).why], ['grey', 'failed'], 'разбор не получился — положительного результата нет');
assert.equal(autoVerdict(res([f('hard')], { poor: true })).level, 'grey', 'текст не лёг на тикун — итог серый, а не красный и не зелёный');
console.log('✓ четыре итога автоматического разбора');

// качество снимка
const W = 64, H = 64;
const img = (fn) => Uint8Array.from({ length: W * H }, (_, i) => fn(i % W, Math.floor(i / W)));
const sharp = img((x, y) => ((x >> 1) + (y >> 1)) % 2 ? 40 : 220);          // резкие штрихи
const soft = img((x, y) => 130 + 60 * Math.sin(x / 9) * Math.cos(y / 9));     // те же перепады, но размытые
assert.deepEqual(photoQuality(sharp, W, H, 2000), []);
assert.deepEqual(photoQuality(soft, W, H, 2000), ['blur']);
assert.deepEqual(photoQuality(sharp.map((v) => v / 6), W, H, 2000), ['dark']);
assert.deepEqual(photoQuality(img(() => 250), W, H, 2000), ['bright', 'flat']);
assert.deepEqual(photoQuality(sharp, W, H, 800), ['small']);
console.log('✓ качество снимка: мелкий, тёмный, засвеченный, без контраста, нерезкий');

// история: каждая проверка — новая запись, три результата раздельно
const w = { id: 'w1' };
const c1 = addCheck(w, newCheck(res([f('hard', 'wrong')]), { at: 1000, algo: '2.33.0', ktav: 'ari' }));
assert.deepEqual([c1.auto.level, c1.auto.hard, c1.sofer, c1.magiah, c1.prev, c1.algo, c1.ktav], ['red', 1, null, null, null, '2.33.0', 'ari']);
assert.equal(w.photoCheck, undefined, 'автоматический итог сам не ставит отметку софера');
setSofer(w, c1.id, { at: 1100, errors: 1, total: 1 });
assert.deepEqual(w.photoCheck, { at: 1100, errors: 1 });
const c2 = addCheck(w, newCheck(res(), { at: 2000, algo: '2.33.0', ktav: 'ari' }));
assert.equal(c2.prev, c1.id, 'повторная проверка ссылается на предыдущую');
assert.deepEqual([w.checks.length, w.checks[0].auto.level, w.checks[0].sofer.errors], [2, 'red', 1], 'прошлая запись не переписана');
assert.equal(w.photoCheck.errors, 1, 'пока софер не посмотрел новую проверку, отметка остаётся прежней');
setSofer(w, c2.id, { at: 2100, errors: 0, total: 0 });
assert.deepEqual(w.photoCheck, { at: 2100, errors: 0 });
assert.equal(setMagiah(w, c2.id, { result: 'kosher' }), null, 'неизвестное заключение не записывается');
setMagiah(w, c2.id, { at: 3000, by: ' р. Леви ', result: 'ok', note: '' });
assert.deepEqual(lastCheck(w).magiah, { at: 3000, by: 'р. Леви', result: 'ok', note: '' });
assert.deepEqual([c2.auto.level, c2.sofer.errors], ['green', 0], 'заключение магиа не меняет два других результата');
console.log('✓ история проверок и раздельные результаты');

// данные из хранилища
const old = upgradeChecks({ photoCheck: { at: 500, errors: 2 } });
assert.deepEqual([old.checks.length, old.checks[0].auto, old.checks[0].sofer], [1, null, { at: 500, errors: 2, total: 0 }], 'прежняя отметка стала первой записью истории');
const bad = upgradeChecks({ checks: [null, { at: 0 }, { at: 10, auto: { level: 'kosher', hard: -3 }, magiah: { at: 5, result: 'nope' } }] });
assert.deepEqual([bad.checks.length, bad.checks[0].auto.level, bad.checks[0].auto.hard, bad.checks[0].magiah], [1, 'grey', 0, null]);
const again = upgradeChecks(JSON.parse(JSON.stringify(w)));
assert.deepEqual(again.checks, w.checks, 'повторное чтение ничего не меняет');
console.log('✓ чтение сохранённых проверок');
