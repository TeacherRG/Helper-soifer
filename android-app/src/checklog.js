// Проверка по фото: три независимых результата и история проверок. Чистые функции — проверяются тестами.
//  1. автоматический разбор программы — один из четырёх итогов (AUTO);
//  2. просмотр софера — он сам посмотрел замечания и подтвердил или отметил ошибки;
//  3. заключение магиа — записывается отдельно, со слов магиа.
// Ни один из них не заменяет другой, и ни один не называется «кашерно»: программа сверяет буквы с тикуном,
// а таги, касания и кашерность формы не проверяет.

/** итоги автоматического разбора: зелёный, оранжевый, красный, серый */
export const AUTO = ['green', 'orange', 'red', 'grey'];
/** заключения магиа */
export const MAGIAH = ['ok', 'fixed', 'fix', 'pasul'];

const count = (found, level) => (found ?? []).filter((f) => f.level === level && f.code !== 'few').length;

/**
 * итог автоматического разбора -> { level, hard, soft, layout, doubtful, why }
 *  grey   — разбор не закончен (ошибка, текст не лёг на тикун): положительного результата нет, нужно переснять;
 *  red    — есть возможное расхождение с тикуном;
 *  orange — нужна проверка глазами: сомнительные буквы, вёрстка или плохой снимок;
 *  green  — по проверенным параметрам расхождений не найдено (это не заключение о кашерности).
 * res — ответ разбора или null, если разбор не получился; quality — замечания к снимку (photoQuality).
 */
export function autoVerdict(res, quality = []) {
  if (!res) return { level: 'grey', hard: 0, soft: 0, layout: 0, doubtful: 0, why: 'failed' };
  const hard = count(res.found, 'hard'), soft = count(res.found, 'soft'), layout = count(res.found, 'layout');
  const doubtful = (res.doubtful ?? []).length;
  const base = { hard, soft, layout, doubtful };
  if (res.poor) return { level: 'grey', ...base, why: 'poor' };
  if (hard) return { level: 'red', ...base, why: 'hard' };
  if (soft || doubtful) return { level: 'orange', ...base, why: 'soft' };
  if (layout) return { level: 'orange', ...base, why: 'layout' };
  if (quality.length) return { level: 'orange', ...base, why: 'quality' };
  return { level: 'green', ...base, why: '' };
}

/**
 * качество снимка по уменьшенной серой картинке -> список замечаний: 'small' | 'dark' | 'bright' | 'flat' | 'blur'
 * px — яркости 0..255 (Uint8Array или массив) размером w×h; srcSide — длинная сторона исходного снимка.
 * Резкость — дисперсия лапласиана, делённая на дисперсию яркости: так она не зависит от освещения.
 */
export function photoQuality(px, w, h, srcSide = 0) {
  const out = [];
  if (srcSide && srcSide < 1200) out.push('small');
  const n = w * h;
  if (!n) return out;
  let sum = 0, sq = 0;
  for (let i = 0; i < n; i++) { sum += px[i]; sq += px[i] * px[i]; }
  const mean = sum / n, variance = sq / n - mean * mean;
  if (mean < 60) out.push('dark');
  else if (mean > 235) out.push('bright');
  if (variance < 144) { out.push('flat'); return out; } // текста почти не видно — о резкости судить не по чему
  let ls = 0, lq = 0, m = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 4 * px[i] - px[i - 1] - px[i + 1] - px[i - w] - px[i + w];
      ls += v; lq += v * v; m++;
    }
  if (m && (lq / m - (ls / m) ** 2) / variance < 0.2) out.push('blur');
  return out;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** новая запись о проверке: автоматический итог записан, просмотр софера и заключение магиа — пока пусто */
export function newCheck(res, { at = Date.now(), algo = '', ktav = '', quality = [] } = {}) {
  const v = autoVerdict(res, quality);
  return {
    id: uid(), at, algo, ktav, kind: res?.kind ?? '',
    auto: { level: v.level, why: v.why, hard: v.hard, soft: v.soft, layout: v.layout, doubtful: v.doubtful, letters: res?.letters ?? 0, ok: res?.ok ?? 0, lines: res?.lines ?? 0, quality: [...quality] },
    sofer: null, magiah: null, prev: null,
  };
}
/** записать проверку в изделие: всегда новой записью, со ссылкой на предыдущую; прошлые не меняются */
export function addCheck(work, rec) {
  const list = (work.checks ??= []);
  rec.prev = list.length ? list[list.length - 1].id : null;
  list.push(rec);
  syncLegacy(work);
  return rec;
}
const find = (work, id) => (work.checks ?? []).find((c) => c.id === id) ?? null;
/** просмотр софера: сколько замечаний он посмотрел и сколько из них назвал ошибкой */
export function setSofer(work, id, { at = Date.now(), errors = 0, total = 0 } = {}) {
  const c = find(work, id);
  if (!c) return null;
  c.sofer = { at, errors: Math.max(0, errors | 0), total: Math.max(0, total | 0) };
  syncLegacy(work);
  return c;
}
/** заключение магиа — отдельно от программы и от софера */
export function setMagiah(work, id, { at = Date.now(), by = '', result = 'ok', note = '' } = {}) {
  const c = find(work, id);
  if (!c || !MAGIAH.includes(result)) return null;
  c.magiah = { at, by: String(by).trim(), result, note: String(note).trim() };
  return c;
}
export const lastCheck = (work) => (work.checks?.length ? work.checks[work.checks.length - 1] : null);
/** значок в списке работ держится на прежнем поле photoCheck: последний просмотр софера */
function syncLegacy(work) {
  const c = [...(work.checks ?? [])].reverse().find((x) => x.sofer);
  if (c) work.photoCheck = { at: c.sofer.at, errors: c.sofer.errors };
}
/** данные из хранилища: привести записи к виду; прежняя отметка photoCheck без истории становится первой записью */
export function upgradeChecks(work) {
  const lvl = (x) => (AUTO.includes(x) ? x : 'grey');
  const num = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.floor(Number(x)) : 0);
  let list = Array.isArray(work.checks) ? work.checks.filter((c) => c && typeof c === 'object' && Number(c.at) > 0) : [];
  list = list.map((c) => ({
    id: String(c.id || uid()), at: Number(c.at), algo: String(c.algo ?? ''), ktav: String(c.ktav ?? ''), kind: String(c.kind ?? ''),
    auto: c.auto && typeof c.auto === 'object'
      ? { level: lvl(c.auto.level), why: String(c.auto.why ?? ''), hard: num(c.auto.hard), soft: num(c.auto.soft), layout: num(c.auto.layout), doubtful: num(c.auto.doubtful), letters: num(c.auto.letters), ok: num(c.auto.ok), lines: num(c.auto.lines), quality: Array.isArray(c.auto.quality) ? c.auto.quality.map(String) : [] }
      : null,
    sofer: c.sofer && Number(c.sofer.at) > 0 ? { at: Number(c.sofer.at), errors: num(c.sofer.errors), total: num(c.sofer.total) } : null,
    magiah: c.magiah && Number(c.magiah.at) > 0 && MAGIAH.includes(c.magiah.result) ? { at: Number(c.magiah.at), by: String(c.magiah.by ?? ''), result: c.magiah.result, note: String(c.magiah.note ?? '') } : null,
    prev: c.prev ? String(c.prev) : null,
  }));
  if (!list.length && work.photoCheck && Number(work.photoCheck.at) > 0)
    list.push({ id: uid(), at: Number(work.photoCheck.at), algo: '', ktav: '', kind: '', auto: null, sofer: { at: Number(work.photoCheck.at), errors: num(work.photoCheck.errors), total: 0 }, magiah: null, prev: null });
  work.checks = list;
  return work;
}
