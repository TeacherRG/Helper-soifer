// Набор значков: обозначения из интерфейса заменяются значком. node test/icons.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { icon, iconFor, iconNames, leadingMark } from '../src/icons.js';

assert.ok(iconNames().length >= 60);
for (const n of iconNames()) assert.match(icon(n), /^<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"/, n);
assert.equal(icon('no-such-icon'), '');
assert.deepEqual(leadingMark('📷 Фото'), { name: 'camera', rest: 'Фото', pad: '' });
assert.equal(leadingMark('✍️ Моя работа').rest, 'Моя работа', 'селектор варианта и пробел после значка убираются');
assert.equal(leadingMark('⚙️').rest, '');
assert.equal(leadingMark('Фото 📷'), null, 'значок посреди текста не трогается');
assert.equal(leadingMark('Мезуза 12'), null);
// вкладки и быстрые действия не должны остаться с эмодзи
const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const tabs = /const TABS = \[(.*?)\];/s.exec(main)[1].match(/'[^']+'\]/g).map((x) => x.slice(1, -2));
for (const m of tabs) assert.ok(iconFor(m), `у вкладки «${m}» нет значка`);
for (const [, m] of main.matchAll(/\$\{q\('[^']+', '([^']+)'/g)) assert.ok(iconFor(m), `у быстрого действия «${m}» нет значка`);
for (const [, m] of main.matchAll(/\$\{row\('[^']+', '([^']+)'/g)) assert.ok(iconFor(m), `у инструмента «${m}» нет значка`);
console.log(`✓ значков в наборе: ${iconNames().length}; вкладки, быстрые действия и инструменты — со значками`);
