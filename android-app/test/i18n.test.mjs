// Полнота словарей: node test/i18n.test.mjs
// Подпись, которой нет в словаре, показывается на экране служебным ключом («onb.t.home») — такое должно ловиться здесь.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { keysOf, LANGS } from '../src/i18n.js';
import { HELP } from '../src/help.js';

const langs = Object.keys(LANGS);
const dict = Object.fromEntries(langs.map((l) => [l, new Set(keysOf(l))]));
const src = new URL('../src/', import.meta.url);
const files = readdirSync(src).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, src), 'utf8')]);

// 1. каждый ключ, написанный в коде целиком — t('a.b'), — есть во всех трёх языках
const used = new Map();
for (const [f, text] of files) for (const m of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.]+)'/g)) used.set(m[1], f);
assert.ok(used.size > 300, `ключей в коде найдено подозрительно мало: ${used.size}`);
for (const l of langs) {
  const missing = [...used].filter(([k]) => !dict[l].has(k)).map(([k, f]) => `${k} (${f})`);
  assert.deepEqual(missing, [], `${l}: в словаре нет ключей`);
}
console.log(`✓ ${used.size} ключей из кода есть в словарях ${langs.join(', ')}`);

// 2. ключи, которые собираются на ходу: вкладки и шаг «Что где» в знакомстве
const main = files.find(([f]) => f === 'main.js')[1];
const tabs = [...main.match(/const TABS = \[(.+?)\];/)[1].matchAll(/\['(\w+)'/g)].map((m) => m[1]);
assert.deepEqual(tabs, ['home', 'day', 'works', 'tools', 'settings']);
const sections = [...main.match(/const SECTIONS = \[([\s\S]+?)\n\];/)[1].matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
const stages = ['started', 'checked', 'given', 'sold'];
// состояние изделия: ключи собираются из названий шагов и состояний (lifecycle.js)
const { PROD, SALE, PAY_HOW } = await import('../src/lifecycle.js');
const life = [...PROD.map((x) => `prod.${x.id}`), ...PROD.filter((x) => x.ask).map((x) => `ask.${x.id}`), ...SALE.map((x) => `sale.${x}`), ...PAY_HOW.map((x) => `pay.how.${x}`),
  ...['none', 'unpaid', 'part', 'paid'].map((x) => `pay.${x}`), 'hand.not', 'hand.given', ...['prod', 'sale', 'pay', 'hand'].map((x) => `life.${x}`),
  ...['id', 'materials', 'prod', 'check', 'sale', 'pay', 'hand', 'service'].map((x) => `ps.${x}`), ...['overdue', 'due', 'dueToday', 'unpaid', 'hand', 'check', 'give', 'magiah', 'sell'].map((x) => `att.${x}`),
  ...['ready', 'magia', 'reserved', 'sold'].map((x) => `pt.st.${x}`), ...['price', 'buyer', 'client', 'magiah', 'due'].map((x) => `w.${x}`),
  ...(await import('../src/docs.js')).DOC_TYPES.map((x) => `doc.${x}`)];
for (const l of langs) {
  for (const id of tabs) for (const k of [`tab.${id}`, `onb.t.${id}`]) assert.ok(dict[l].has(k), `${l}: нет подписи ${k}`);
  for (const id of sections) assert.ok(dict[l].has(`sec.${id}`), `${l}: нет раздела настроек sec.${id}`);
  for (const id of stages) assert.ok(dict[l].has(`stage.${id}`), `${l}: нет этапа stage.${id}`);
  for (const k of life) assert.ok(dict[l].has(k), `${l}: нет подписи состояния ${k}`);
}
console.log('✓ вкладки, знакомство, разделы настроек и этапы подписаны на всех языках');

// 3. переводы не отстают от русского оригинала
for (const l of langs.filter((x) => x !== 'ru')) {
  const lost = [...dict.ru].filter((k) => !dict[l].has(k));
  assert.deepEqual(lost, [], `${l}: нет перевода`);
}
console.log('✓ у каждого русского ключа есть иврит и английский');

// 4. помощь описывает нынешние вкладки, одинаково на всех языках
const shape = (l) => HELP[l].tabs.map(([, items]) => items.length);
for (const l of langs) {
  assert.deepEqual(shape(l), shape('ru'), `${l}: разделы помощи расходятся с русскими`);
  assert.equal(HELP[l].faq.length, HELP.ru.faq.length, `${l}: вопросы помощи`);
}
assert.ok(HELP.ru.tabs.some(([name]) => name.includes('Главная')) && HELP.ru.tabs.some(([name]) => name.includes('Инструменты')));
const worksHelp = HELP.ru.tabs.find(([name]) => name.includes('Работы'))[1].join(' ');
assert.ok(!/Сканировать QR|Проверка по фото|Лист наклеек/.test(worksHelp), 'проверка, сканер и наклейки — в «Инструментах», не в «Работах»');
console.log('✓ помощь совпадает с экранами');
