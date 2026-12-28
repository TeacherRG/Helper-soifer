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

const HOLIDAYS = { Tishri: [1, 2, 10, 15, 16, 22, 23], Nisan: [15, 16, 21, 22], Sivan: [6, 7] };

/** 'shabbat' | 'holiday' | 'tishaBeAv' | null (обычный день) */
export function restReason(iso) {
  if (weekday(iso) === 6) return 'shabbat';
  const h = hebrewParts(iso);
  if (HOLIDAYS[h.month]?.includes(h.day)) return 'holiday';
  if (h.month === 'Av' && (h.day === 9 || (h.day === 10 && weekday(iso) === 0))) return 'tishaBeAv';
  return null;
}
export const REST_NAMES = { shabbat: 'Шабат', holiday: 'праздник', tishaBeAv: '9 Ава' };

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

const civil = new Intl.DateTimeFormat('ru', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const civilShort = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const jewish = new Intl.DateTimeFormat('ru-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const civilDate = (iso) => civil.format(new Date(`${iso}T12:00:00Z`));
export const shortDate = (ts) => {
  const d = new Date(ts);
  return civilShort.format(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12)));
};
export const jewishDate = (iso) => jewish.format(new Date(`${iso}T12:00:00Z`)).replace(/\s*г\.(\s*AM)?\s*$/, '');
