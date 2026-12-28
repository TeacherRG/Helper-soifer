// «Сетка и линейка»: пороги пробелов, ширина буквы по снимку, переводы. node test/revachim.test.mjs
import assert from 'node:assert/strict';
import { GAP, gapVerdict, letterWidth, lettersIn } from '../src/revachim.js';
import { REVACHIM } from '../src/i18n/revachim.js';

assert.deepEqual(GAP, { word: 1.5, doubt: 6, wide: 9 });
assert.equal(gapVerdict(0.4), 'word');
assert.equal(gapVerdict(1.5), 'word');
assert.equal(gapVerdict(1.51), '');
assert.equal(gapVerdict(5.99), '');
assert.equal(gapVerdict(6), 'doubt');
assert.equal(gapVerdict(8.99), 'doubt');
assert.equal(gapVerdict(9), 'wide');
assert.equal(gapVerdict(30), 'wide');
assert.equal(gapVerdict(NaN), '');
assert.equal(gapVerdict(-1), '');
assert.equal(lettersIn(90, 30), 3);
assert.equal(lettersIn(90, 0), 0);
console.log('✓ пороги: до 1,5 буквы — пробел между словами, от 6 — подозрение, от 9 — шиур паршии');

// снимок: белый лист, тёмные штрихи заданной ширины
function sheet(width, height, strokes) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x0, w] of strokes)
    for (let y = 0; y < height; y++)
      for (let x = x0; x < x0 + w && x < width; x++) data.fill(20, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return data;
}
assert.equal(letterWidth(sheet(400, 60, [[20, 30], [80, 30], [140, 34], [200, 26], [260, 30]]), 400, 60), 30, 'медиана ширин штрихов');
assert.equal(letterWidth(sheet(400, 60, []), 400, 60), 0, 'чистый лист');
assert.equal(letterWidth(sheet(400, 60, [[20, 4], [80, 200]]), 400, 60), 0, 'слишком узкие и слишком широкие штрихи не считаются');
assert.equal(letterWidth(sheet(400, 60, [[50, 40], [380, 40]]), 400, 60), 40, 'штрих, обрезанный краем кадра, не считается');
assert.equal(letterWidth(sheet(200, 5, [[50, 40]]), 200, 5), 40, 'низкий снимок: берётся последняя строка');
console.log('✓ ширина буквы — медиана тёмных отрезков от 10 до 120 px');

const keys = Object.keys(REVACHIM.ru).sort();
for (const l of ['he', 'en']) assert.deepEqual(Object.keys(REVACHIM[l]).sort(), keys, `${l}: набор строк`);
for (const l of ['ru', 'he', 'en']) {
  for (const k of keys) assert.ok(REVACHIM[l][k].trim(), `${l}: ${k}`);
  assert.ok(REVACHIM[l]['rv.res'].includes('{n}') && REVACHIM[l]['rv.res'].includes('{px}'), `${l}: rv.res`);
  assert.ok(REVACHIM[l]['rv.auto.ok'].includes('{n}'), `${l}: rv.auto.ok`);
}
console.log('✓ строки экрана переведены на иврит и английский');
console.log('OK');
