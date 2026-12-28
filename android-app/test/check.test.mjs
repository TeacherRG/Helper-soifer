// Тексты проверки по фото: каждый код находки переводится на все три языка, подстановки заполняются.
import assert from 'node:assert/strict';
import { byLevel, FINDING_KEYS, findingText, lineText } from '../src/checktext.js';
import { ABOUT, CHECK, HELP } from '../src/i18n/check.js';

const tr = (l) => (key, vars) => {
  let s = CHECK[l][key];
  assert.ok(s, `${l}: нет строки ${key}`);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars && vars[k] !== undefined ? String(vars[k]) : m));
  return s;
};
// по одной находке каждого вида — в том виде, в каком их отдаёт check_photo.find()
const SAMPLES = [
  { code: 'broken', lines: [3, 4], words: ['אנכי'], glyphs: 3, letters: 4 },
  { code: 'broken', lines: [3], words: [], glyphs: 5, letters: 4 },
  { code: 'missing', lines: [1], word: 'אנכי', letter: 'נ' },
  { code: 'extra', lines: [2] },
  { code: 'wrong', lines: [1], word: 'אחד', letter: 'ד', other: 'ר' },
  { code: 'large', lines: [1], word: 'אחד', letter: 'ד' },
  { code: 'unsure', lines: [8], word: 'ולעבדו', letter: 'ד', other: 'ר' },
  { code: 'unsure', lines: [8], word: 'ולעבדו', letter: 'ד', other: null },
  { code: 'few', letter: 'ף', count: 2, lines: [5, 9] },
  { code: 'stuck', lines: [14], word: 'והאדמה', letters: ['ד', 'מ'] },
  { code: 'touch', lines: [15], word: 'מעל', letters: ['ע', 'ל'] },
  { code: 'close', lines: [6], words: ['על', 'מזזות'] },
  { code: 'wide', lines: [6], words: ['ביתך'] },
  { code: 'line_count', found: 21, need: 22 },
  { code: 'line_start', tikkun_line: 7, word: 'והיה', lines: [6] },
  { code: 'poor' }, { code: 'amud_unsure' }, { code: 'few_samples', letters: ['ף', 'ץ'] },
];
for (const l of ['ru', 'he', 'en']) {
  for (const k of FINDING_KEYS) assert.ok(CHECK[l][k], `${l}: нет строки ${k}`);
  assert.deepEqual(Object.keys(CHECK[l]).sort(), Object.keys(CHECK.ru).sort(), `${l}: набор строк не тот, что в русском`);
  for (const f of SAMPLES) {
    const s = findingText(f, tr(l));
    assert.ok(s.length > 10, `${l}: ${f.code}`);
    assert.ok(!/[{}]|undefined|null/.test(s), `${l}: ${f.code}: незаполненная подстановка — ${s}`);
    for (const w of [f.word, f.letter, f.other, ...(f.words ?? [])].filter(Boolean)) assert.ok(s.includes(w), `${l}: ${f.code}: нет «${w}» — ${s}`);
  }
  assert.equal(HELP[l].length, HELP.ru.length, `${l}: разделов помощи не столько, сколько в русской`);
  HELP[l].forEach((s, i) => {
    assert.ok(s.title && s.items.length === HELP.ru[i].items.length, `${l}: помощь, раздел ${i + 1}`);
    s.items.forEach((p) => assert.ok(p.length > 30));
  });
  assert.equal(ABOUT[l].length, ABOUT.ru.length);
}
assert.equal(lineText({ lines: [3] }, tr('ru')), 'строка 3');
assert.equal(lineText({ lines: [3, 4] }, tr('ru')), 'строки 3, 4');
assert.equal(findingText(SAMPLES[4], tr('ru')), 'строка 1, слово «אחד»: на месте «ד» написано похожее на «ר».');
assert.equal(byLevel([{ level: 'hard' }, { level: 'soft' }, { level: 'hard' }], 'hard').length, 2);
console.log('check: тексты проверки по фото на трёх языках — OK');
