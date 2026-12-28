// Находки проверки по фото -> текст на языке приложения. Python отдаёт только коды и данные (check_photo.find),
// слова — здесь (ключи chk.f.* в i18n.js). t — функция перевода.
const q = (ws) => ws.map((w) => `«${w}»`).join(' ');

export function lineText(f, t) {
  const ls = f.lines ?? [];
  return ls.length ? t(ls.length === 1 ? 'chk.line' : 'chk.lines', { n: ls.join(', ') }) : '';
}

export function findingText(f, t) {
  const v = {
    line: lineText(f, t), word: f.word ?? '', letter: f.letter ?? '', other: f.other ?? '',
    // letters: в «broken» — число букв в эталоне, в остальных — список букв
    words: q(f.words ?? []), letters: Array.isArray(f.letters) ? f.letters.map((l) => `«${l}»`).join(t('chk.and')) : '',
    glyphs: f.glyphs, n: f.letters, count: f.count, found: f.found, need: f.need, tline: f.tikkun_line,
  };
  let key = f.code;
  if (key === 'broken') {
    if (!f.words?.length) v.words = t('chk.f.extraText');
    key = f.glyphs < f.letters ? 'broken.less' : 'broken.more';
  } else if (key === 'unsure') key = f.other ? 'unsure.like' : 'unsure.odd';
  else if (key === 'few_samples') v.letters = (f.letters ?? []).join(' ');
  return t(`chk.f.${key}`, v);
}

/** все ключи текстов находок — для проверки, что перевод есть на каждом языке */
export const FINDING_KEYS = ['broken.less', 'broken.more', 'missing', 'extra', 'wrong', 'large', 'unsure.like', 'unsure.odd', 'few',
  'stuck', 'touch', 'close', 'wide', 'line_count', 'line_start', 'poor', 'amud_unsure', 'few_samples', 'extraText'].map((k) => `chk.f.${k}`);

export const byLevel = (found, level) => found.filter((f) => f.level === level);
