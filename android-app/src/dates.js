// Даты. Учебные и рабочие дни — как в проекте «Нифлаот» (src/core/restDays.ts):
// без Шабата, праздников диаспоры и 9 Ава. Еврейский календарь — встроенный в браузер (Intl).
const heb = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function hebrewParts(iso) {
  const parts = heb.formatToParts(new Date(`${iso}T12:00:00Z`));
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return { year: Number(get('year')), month: get('month'), day: Number(get('day')) };
}

export const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Праздники: в Израиле один день (Симхат Тора — в Шмини Ацерет), за границей — два.
const HOLIDAYS_ABROAD = { Tishri: [1, 2, 10, 15, 16, 22, 23], Nisan: [15, 16, 21, 22], Sivan: [6, 7] };
const HOLIDAYS_IL = { Tishri: [1, 2, 10, 15, 22], Nisan: [15, 21], Sivan: [6] };
// Холь а-Моэд: в Израиле Суккот 16–21 Тишрея, Песах 16–20 Нисана; за границей — с 17-го.
const CHOL = (il) => ({ Tishri: [il ? 16 : 17, 21], Nisan: [il ? 16 : 17, 20] });
const cal = { israel: false, cholOff: false };
/** настройки календаря: israel — праздники Израиля, cholOff — не работаю в Холь а-Моэд */
export function setCalendar(opts = {}) {
  cal.israel = !!opts.israel;
  cal.cholOff = !!opts.cholOff;
}
export const calendarIsIsrael = () => cal.israel;
/** Холь а-Моэд (без учёта настройки «не работаю») */
export function isCholHamoed(iso) {
  const h = hebrewParts(iso);
  const r = CHOL(cal.israel)[h.month];
  return !!r && h.day >= r[0] && h.day <= r[1] && weekday(iso) !== 6;
}
/** праздник с запретом работы (Йом Тов) */
export function isYomTov(iso) {
  const h = hebrewParts(iso);
  return !!(cal.israel ? HOLIDAYS_IL : HOLIDAYS_ABROAD)[h.month]?.includes(h.day);
}
/** канун Шабата или Йом Това — работа кончается до зажигания свечей */
export function isErev(iso) {
  if (weekday(iso) === 6 || isYomTov(iso)) return false;
  const next = addDays(iso, 1);
  return weekday(next) === 6 || isYomTov(next);
}

/** 'shabbat' | 'holiday' | 'tishaBeAv' | 'cholHamoed' | null (обычный день) */
export function restReason(iso) {
  if (weekday(iso) === 6) return 'shabbat';
  if (isYomTov(iso)) return 'holiday';
  const h = hebrewParts(iso);
  if (h.month === 'Av' && (h.day === 9 || (h.day === 10 && weekday(iso) === 0))) return 'tishaBeAv';
  if (cal.cholOff && isCholHamoed(iso)) return 'cholHamoed';
  return null;
}



const pad = (n) => String(n).padStart(2, '0');
/** сегодняшняя дата по местному времени, YYYY-MM-DD */
export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
/** момент времени: дата YYYY-MM-DD + минуты от полуночи, местное время */
export function at(iso, minutes) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60, 0, 0);
}
export const hm = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const toMin = (s) => {
  const [h, m] = String(s || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const clock = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Форматы дат — на языке приложения (ru / he / en); еврейский календарь — встроенный (Intl).
let loc = 'ru';
const cache = new Map();
const F = (key, locale, opts) => {
  const k = `${key}:${locale}`;
  if (!cache.has(k)) cache.set(k, new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...opts }));
  return cache.get(k);
};
export const setDateLang = (l) => (loc = l);
const noon = (iso) => new Date(`${iso}T12:00:00Z`);
const tsNoon = (ts) => {
  const d = new Date(ts);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12));
};
export const civilDate = (iso) => F('civil', loc, { weekday: 'long', day: 'numeric', month: 'long' }).format(noon(iso));
export const yearDate = (iso) => F('year', loc, { day: 'numeric', month: 'long', year: 'numeric' }).format(noon(iso));
export const shortDate = (ts) => F('short', loc, { day: 'numeric', month: 'short' }).format(tsNoon(ts));
export const weekdayShort = (iso) => F('wd', loc, { weekday: 'short' }).format(noon(iso));
export const jewishDate = (iso) =>
  F('jew', `${loc}-u-ca-hebrew`, { day: 'numeric', month: 'long', year: 'numeric' })
    .format(noon(iso))
    .replace(/\s*(г\.)?\s*(AM)?\s*$/, '');
