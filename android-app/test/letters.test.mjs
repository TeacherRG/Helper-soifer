// «Буква дня»: данные на месте, порядок от א до ת, все 27 форм, у каждого дня фото, текст и ссылка
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { letterDayOn, letterIndex } from '../src/letters.js';
const d = JSON.parse(readFileSync(new URL('../www/data/letters.json', import.meta.url)));
const ABC = 'אבגדהוזחטיכךלמםנןסעפףצץקרשת';
assert.equal(d.count, d.days.length);
assert.ok(d.count >= 290, 'дней на год');
assert.equal(letterIndex(d).map((x) => x.letter).join(''), ABC, 'порядок и все буквы');
for (const e of d.days) {
  assert.ok(e.imgs.length && e.imgs.every((u) => u.startsWith('https://blogger.googleusercontent.com/')), e.title);
  assert.ok(e.text.join('').length >= 40 && e.link.startsWith('https://hebrewstam.blogspot.com/'), e.title);
}
assert.equal(letterDayOn(d, d.start), 1);
assert.equal(letterDayOn(d, '2027-01-02'), letterDayOn(d, '2027-01-03'), 'Шабат показывает следующий учебный день');
const seen = new Set();
for (let i = 0, x = d.start; i < 400; i++) { const dt = new Date(x); dt.setDate(dt.getDate() + 1); x = dt.toISOString().slice(0, 10); seen.add(letterDayOn(d, x)); }
assert.equal(seen.size, d.count, 'за год с хвостом проходятся все дни, потом по кругу');
console.log('OK: буква дня —', d.count, 'дней');
