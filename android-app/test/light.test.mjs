// «Свет на столе»: пороги освещённости, сглаживание показаний, равномерность по точкам, переводы.
// node test/light.test.mjs
import assert from 'node:assert/strict';
import { EVEN_MIN, evenness, LUX, luxVerdict, median, scalePos, shown, steady, verdictLevel } from '../src/light.js';
import { LIGHT } from '../src/i18n/light.js';

assert.deepEqual(LUX, { low: 500, ok: 750, high: 1500, glare: 2000 });
for (const [lux, v] of [[0, 'dark'], [499.9, 'dark'], [500, 'dim'], [749, 'dim'], [750, 'ok'], [1000, 'ok'], [1500, 'ok'], [1501, 'bright'], [2000, 'bright'], [2001, 'glare'], [40000, 'glare']])
  assert.equal(luxVerdict(lux), v, `${lux} лк`);
for (const bad of [NaN, -1, undefined, null, Infinity]) assert.equal(luxVerdict(bad), '');
assert.deepEqual(['dark', 'dim', 'ok', 'bright', 'glare', ''].map(verdictLevel), ['bad', 'warn', 'good', 'warn', 'bad', '']);
console.log('✓ пороги: до 500 лк — мало, 750–1500 — норма, выше 2000 — слишком ярко');

assert.equal(median([3, 1, 2]), 2);
assert.equal(median([4, 1, 3, 2]), 2.5);
assert.ok(Number.isNaN(median([])));
const samples = [{ t: 0, lux: 50 }, { t: 1000, lux: 800 }, { t: 1200, lux: 5000 }, { t: 1400, lux: 820 }, { t: 1600, lux: 810 }];
assert.equal(steady(samples, 2000), 815); // отсчёт старше полутора секунд не в счёт, одиночный всплеск не сбивает
assert.ok(Number.isNaN(steady(samples, 9000)));
assert.equal(shown(86.4), 86);
assert.equal(shown(934), 930);
assert.equal(shown(NaN), null);
assert.equal(scalePos(1250), 50);
assert.equal(scalePos(99999), 100);
assert.equal(scalePos(NaN), 0);
console.log('✓ показание: медиана за полторы секунды, округление, место на шкале');

assert.equal(evenness([900]), null);
assert.equal(EVEN_MIN, 0.7);
assert.deepEqual(evenness([1000, 800, 900]), { min: 800, max: 1000, ratio: 0.8, ok: true });
assert.equal(evenness([1000, 700]).ok, true);
assert.equal(evenness([1000, 690]).ok, false);
assert.equal(evenness([0, 0]).ok, true);
assert.equal(evenness([1000, NaN, 500]).ratio, 0.5);
console.log('✓ равномерность: самая тёмная точка не темнее 70 % самой светлой');

const keys = Object.keys(LIGHT.ru);
for (const l of ['he', 'en']) {
  assert.deepEqual(Object.keys(LIGHT[l]).sort(), [...keys].sort(), `переводы ${l}`);
  for (const k of keys) {
    assert.ok(LIGHT[l][k].trim(), `${l}: ${k}`);
    const vars = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    assert.equal(vars(LIGHT[l][k]), vars(LIGHT.ru[k]), `${l}: подстановки в ${k}`);
  }
}
for (const v of ['dark', 'dim', 'ok', 'bright', 'glare']) assert.ok(LIGHT.ru[`lx.v.${v}`] && LIGHT.ru[`lx.a.${v}`], v);
console.log(`✓ переводы: ${keys.length} строк на трёх языках`);
