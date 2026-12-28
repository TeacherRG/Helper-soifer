// Ежедневная учёба: «Кесет а-Софер» — те же план, тексты и слайды, что в «Курсе сойфера» проекта «Нифлаот»
// (niflaot.app/#/sofer). План — 77 учебных дней, порция ≈ 240 слов, без Шабата и праздников.
// С 2.20 у каждого свой первый день: новый пользователь начинает курс с дня 1 в день установки (S.studyStart);
// у тех, кто ставил приложение раньше, курс идёт, как шёл, — от общего начала SOFER_START (14.12.2026).
// Тексты берутся с niflaot.app и хранятся в телефоне: прочитанный раз день открывается и без интернета.
import { addDays, restReason, todayISO } from './dates.js';

export const SITE = 'https://niflaot.app/';
export const SLIDES = 'https://files.niflaot.app/';
export const SOFER_START = '2026-12-14';

const CACHE = 'sofer_day_cache:';
async function get(path) {
  const key = CACHE + path;
  try {
    const r = await fetch(SITE + path, { cache: 'no-cache' });
    if (r.ok) {
      const j = await r.json();
      try {
        localStorage.setItem(key, JSON.stringify(j));
      } catch {}
      return j;
    }
  } catch {}
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
const memo = new Map();
const once = (path) => {
  if (!memo.has(path)) memo.set(path, get(path).then((x) => (x ? x : (memo.delete(path), null))));
  return memo.get(path);
};
let planDays = 77; // длина курса — уточняется, когда план загружен
export const loadPlan = () => once('sofer/plan.json').then((p) => ((planDays = p?.days?.length || planDays), p));
/** курс у этого пользователя уже пройден к дате iso */
export const courseDone = (iso, start) => !!start && dayOn(iso, start) > planDays;
/** напоминать об учёбе в этот день: учебный день и курс ещё идёт */
export const studyReminderDay = (start) => (iso) => isStudyDay(iso) && (!start || dayNumber(iso, start) <= planDays);
/** первый день курса, при котором дата iso — день n (чтобы смена календаря не сдвигала «сегодняшнюю» порцию) */
export function startFor(n, iso = todayISO()) {
  let d = iso;
  while (!isStudyDay(d)) d = addDays(d, 1);
  for (let k = 1; k < n; ) {
    d = addDays(d, -1);
    if (isStudyDay(d)) k++;
  }
  return d;
}
export const loadUnit = (id) => once(`sofer/text/${id}.json`);
export const loadSlides = (id) => once(`sofer/slides/${id}/slides.json`).then((x) => x?.slides ?? null);
export const slideSrc = (unit, img) => `${SLIDES}sofer-${unit}/${img}`;

export const isStudyDay = (iso) => !restReason(iso);

/** start — первый день курса у этого пользователя (S.studyStart); день 1 — первый учебный день с него */
export function dayNumber(iso, start = SOFER_START) {
  if (iso < start || !isStudyDay(iso)) return 0;
  let n = 0;
  for (let d = start; d <= iso; d = addDays(d, 1)) if (isStudyDay(d)) n++;
  return n;
}
export function dateOfDay(n, start = SOFER_START) {
  let d = start;
  for (let k = 0; ; d = addDays(d, 1)) if (isStudyDay(d) && ++k === n) return d;
}
/** день курса для даты: этот день, а в день отдыха — следующий учебный; до начала — день 1 */
export function dayOn(iso = todayISO(), start = SOFER_START) {
  if (iso < start) return 1;
  let d = iso;
  while (!isStudyDay(d)) d = addDays(d, 1);
  return dayNumber(d, start);
}

/** разделы (сеифы) симана, которые приходятся на день, — каждый только со своими частями */
export function slice(unit, day) {
  const key = (n, p) => n * 1000 + p;
  const a = key(...day.a);
  const b = key(...day.b);
  return unit.sections
    .map((s) => ({ ...s, parts: s.parts.filter((_, p) => key(s.n, p) >= a && key(s.n, p) <= b) }))
    .filter((s) => s.parts.length);
}

/** слайды дня: те, чьи сеифы (hl) попадают в порцию; титульный — в первый день симана, итоговый — в последний */
export function daySlides(slides, unit, day) {
  if (!slides?.length || !unit) return [];
  const first = unit.sections[0];
  const last = unit.sections[unit.sections.length - 1];
  const starts = day.a[0] === first.n && day.a[1] === 0;
  const ends = day.b[0] === last.n && day.b[1] >= last.parts.length - 1;
  const lo = day.a[0];
  const hi = day.b[0];
  return slides.filter((s, i) => {
    if (!s.hl) return i === 0 ? starts : ends;
    return s.hl[0] <= hi && s.hl[1] >= lo;
  });
}

/** текст сеифа: оставляем только простое оформление (b, i, small, br) */
export function clean(html) {
  return String(html)
    .replace(/<(\/?)(b|i|small|br|strong|em)\b[^>]*>/gi, '\u0001$1$2\u0002')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\u0001/g, '<')
    .replace(/\u0002/g, '>');
}

/** заранее скачать ближайшие дни, чтобы учёба открывалась и без интернета */
export async function prefetch(plan, fromDay, count = 10, withSlides = true) {
  if (!plan) return;
  const units = new Set();
  for (let n = fromDay; n < fromDay + count && n <= plan.days.length; n++) units.add(plan.days[n - 1].u);
  for (const u of units) await Promise.all([loadUnit(u), withSlides ? loadSlides(u) : null]);
}
