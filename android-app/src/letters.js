// «Буква дня»: каждый учебный день — разбор одной буквы с фото и псаком из блога «פורום לנושאי סת"ם»
// (hebrewstam.blogspot.com, с разрешения автора). От א до ת за год (303 учебных дня), потом по кругу.
// Тексты лежат в приложении (www/data/letters.json, tools/build_letters.py), фото — по ссылке на blogger.
import { addDays, todayISO } from './dates.js';
import { isStudyDay } from './study.js';

let data = null;
export function loadLetters() {
  return (data ??= fetch('data/letters.json').then((r) => (r.ok ? r.json() : null)).catch(() => ((data = null), null)));
}

/** номер дня (1…count) для даты: учебные дни от start, по кругу; в день отдыха — следующий учебный */
export function letterDayOn(d, iso = todayISO()) {
  if (!d?.count) return 1;
  let x = iso < d.start ? d.start : iso;
  while (!isStudyDay(x)) x = addDays(x, 1);
  let n = 0;
  for (let y = d.start; y <= x; y = addDays(y, 1)) if (isStudyDay(y)) n++;
  return ((n - 1) % d.count) + 1;
}

/** первый день текущего круга (дата): отметки «прочитано» до неё относятся к прошлому году */
export function letterCycleStart(d, iso = todayISO()) {
  if (!d?.count) return d?.start ?? iso;
  let x = iso < d.start ? d.start : iso;
  while (!isStudyDay(x)) x = addDays(x, 1);
  let n = 0;
  for (let y = d.start; y <= x; y = addDays(y, 1)) if (isStudyDay(y)) n++;
  const first = Math.floor((n - 1) / d.count) * d.count + 1; // номер первого учебного дня этого круга
  let k = 0;
  for (let y = d.start; ; y = addDays(y, 1)) if (isStudyDay(y) && ++k === first) return y;
}

/** первый день каждой буквы — для перехода по алфавиту */
export function letterIndex(d) {
  const out = [];
  d?.days.forEach((e, i) => {
    if (!out.length || out[out.length - 1].letter !== e.letter) out.push({ letter: e.letter, label: e.label, day: i + 1 });
  });
  return out;
}
