// Расписание напоминаний — чистые функции без Capacitor (их проверяет test/schedule.test.mjs).
// id уведомлений постоянные: 10000 + день*100 + номер — перерыв, 20000 + день — учёба, 30000 — «через 10 минут»,
// 40000 + день*100 + номер — микропауза для глаз, 50000 + k — срок заказа (накануне и в день срока). Перед каждой расстановкой все наши (кроме отложенного) снимаются,
// поэтому повторов не бывает.
import { hebrewParts, addDays, at, isErev, restReason, todayISO, toMin } from './dates.js';
import { candles } from './zmanim.js';
import { clientItems, nextCheck } from './store.js';

export const IDS = { BREAK: 10000, STUDY: 20000, SNOOZE: 30000, MICRO: 40000, DUE: 50000, RECHECK: 50600, ELUL: 50995, END: 51000 };
export const DUE_DAYS = 30;
export const DAYS_AHEAD = 14;
export const MICRO_DAYS = 7;
export const isOurs = (id) => id >= IDS.BREAK && id < IDS.END && id !== IDS.SNOOZE;

/** границы рабочего дня iso с учётом отметок «начал / пауза / закончил / не пишу»; null — день без работы */
export function workWindow(state, iso) {
  if (restReason(iso)) return null;
  const s = state.settings;
  const day = state.days?.[iso] ?? {};
  if (day.off) return null;
  if (s.breaksBy === 'session' && !day.startedAt) return null; // расписание включает начало письма
  const from = day.startedAt ?? at(iso, toMin(s.start)).getTime();
  let to = dayEnd(state, iso);
  if (day.endedAt) to = Math.min(to, day.endedAt);
  if (day.pausedAt) to = Math.min(to, day.pausedAt); // письмо на паузе или сессия закончена — перерывы ждут
  return to > from ? { from, to } : null;
}

/** конец рабочего дня: в канун Шабата и Йом Това — за N минут до зажигания свечей в выбранном городе
 *  или в фиксированное время «в пятницу до» */
export function dayEnd(state, iso) {
  const s = state.settings;
  const end = at(iso, toMin(s.end)).getTime();
  if (!isErev(iso)) return end;
  const c = s.erevMode === 'candles' && s.city ? candles(iso, s.city) : null;
  const erevEnd = c !== null ? c - (Number(s.erevBefore) || 60) * 60000 : at(iso, toMin(s.fridayEnd)).getTime();
  return Math.min(end, erevEnd);
}

export function breakTimes(state, iso) {
  if (!state.settings.breaksOn) return [];
  const w = workWindow(state, iso);
  if (!w) return [];
  const step = Math.max(15, Number(state.settings.interval) || 60) * 60000;
  const out = [];
  for (let t = w.from + step; t <= w.to - 5 * 60000; t += step) out.push(t);
  return out;
}

/** микропаузы 20–20–20: каждые microEvery минут, кроме тех, что ближе 7 минут к часовому перерыву */
export function microTimes(state, iso) {
  if (!state.settings.microOn) return [];
  const w = workWindow(state, iso);
  if (!w) return [];
  const step = Math.max(10, Number(state.settings.microEvery) || 20) * 60000;
  const breaks = breakTimes(state, iso);
  const out = [];
  for (let t = w.from + step; t <= w.to - 2 * 60000; t += step)
    if (!breaks.some((b) => Math.abs(b - t) < 7 * 60000)) out.push(t);
  return out;
}

export function nextBreak(state, now = Date.now()) {
  return breakTimes(state, todayISO(new Date(now))).find((t) => t > now) ?? null;
}

/**
 * Список уведомлений на 14 дней вперёд (микропаузы — на 7). text — тексты на выбранном языке:
 * { breakTitle, breakBody(k), studyTitle, studyBody, microTitle, microBody }.
 */
export const MAX_ALARMS = 450;
export function buildSchedule(state, text, isStudyDay, now = Date.now()) {
  const list = [];
  const today = todayISO(new Date(now));
  let k = 0;
  for (let d = 0; d < DAYS_AHEAD; d++) {
    const iso = addDays(today, d);
    breakTimes(state, iso).forEach((t, i) => {
      if (t <= now + 30000 || i > 98) return;
      list.push({
        id: IDS.BREAK + d * 100 + i, title: text.breakTitle, body: text.breakBody(k++),
        channelId: 'breaks', actionTypeId: 'BREAK', extra: { kind: 'break' }, smallIcon: 'ic_stat_sofer',
        schedule: { at: new Date(t), allowWhileIdle: true },
      });
    });
    if (d < MICRO_DAYS)
      microTimes(state, iso).forEach((t, i) => {
        if (t <= now + 30000 || i > 98) return;
        list.push({
          id: IDS.MICRO + d * 100 + i, title: text.microTitle, body: text.microBody,
          channelId: 'eyes', extra: { kind: 'micro' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
      });
    if (state.settings.studyOn && isStudyDay(iso)) {
      const t = at(iso, toMin(state.settings.studyTime)).getTime();
      if (t > now + 30000)
        list.push({
          id: IDS.STUDY + d, title: text.studyTitle, body: text.studyBody,
          channelId: 'study', extra: { kind: 'study' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
    }
  }
  // сроки заказов: накануне и в сам день, в начале рабочего дня (в Шабат и праздник — не напоминать)
  if (state.settings.dueOn !== false && text.dueTitle) {
    let n = 0;
    const when = toMin(state.settings.start || '09:00');
    const soon = state.works
      .filter((w) => w.due && !w.stages?.given && !w.stages?.sold && w.due >= today && w.due <= addDays(today, DUE_DAYS))
      .sort((a, b) => (a.due < b.due ? -1 : 1));
    for (const w of soon) {
      // «завтра срок» выпал на Шабат или праздник — напоминаем в ближайший рабочий день перед ним («скоро срок»)
      let eve = addDays(w.due, -1);
      let early = 'tomorrow';
      for (let k = 0; k < 4 && restReason(eve); k++) (eve = addDays(eve, -1)), (early = 'soon');
      for (const [iso, which] of [[eve, early], [w.due, 'today']]) {
        if (restReason(iso) || n >= 590) continue;
        const t = at(iso, when).getTime();
        if (t <= now + 30000) continue;
        list.push({
          id: IDS.DUE + n++, title: text.dueTitle, body: text.dueBody(w, which),
          channelId: 'study', extra: { kind: 'due', work: w.id }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
      }
    }
  }
  // проверка мезуз у заказчиков: за неделю и в сам день (если выпало на Шабат — в ближайший рабочий день после)
  if (state.settings.recheckOn !== false && text.recheckTitle) {
    let n = 0;
    const when = toMin(state.settings.start || '09:00');
    const due = state.works.map((w) => ({ w, d: nextCheck(w) })).filter((x) => x.d && x.d >= addDays(today, -7) && x.d <= addDays(today, DUE_DAYS));
    for (const { w, d } of due)
      for (const [base, which] of [[addDays(d, -7), 'week'], [d, 'today']]) {
        let iso = base;
        for (let k = 0; k < 4 && restReason(iso); k++) iso = addDays(iso, 1);
        if (restReason(iso) || n >= 390) continue;
        const t = at(iso, when).getTime();
        if (t <= now + 30000) continue;
        list.push({
          id: IDS.RECHECK + n++, title: text.recheckTitle, body: text.recheckBody(w, which),
          channelId: 'study', extra: { kind: 'recheck', work: w.id }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
      }
  }
  // Элуль: по обычаю Хабада каждый год проверяют тфилин и мезузы — напомнить в первый рабочий день месяца и в середине
  if (state.settings.elulOn !== false && text.elulTitle) {
    const when = toMin(state.settings.start || '09:00');
    let k = 0;
    for (let i = 0; i <= DUE_DAYS + 30 && k < 2; i++) {
      const iso = addDays(today, i);
      const h = hebrewParts(iso);
      if (h.month !== 'Elul' || (h.day !== 1 && h.day !== 15)) continue;
      let d = iso;
      for (let j = 0; j < 4 && restReason(d); j++) d = addDays(d, 1);
      const elulStart = at(addDays(iso, 1 - h.day), 0).getTime();
      const n = clientItems(state.works, elulStart).length;
      const t = at(d, when).getTime();
      if (n && t > now + 30000)
        list.push({
          id: IDS.ELUL + k, title: text.elulTitle, body: text.elulBody(n, h.day === 1 ? 'start' : 'mid'),
          channelId: 'study', extra: { kind: 'elul' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
      k++;
    }
  }
  // Android держит не больше ~500 будильников на приложение: лишние молча не ставятся — оставляем ближайшие
  if (list.length > MAX_ALARMS) {
    list.sort((x, y) => x.schedule.at - y.schedule.at);
    list.length = MAX_ALARMS;
  }
  return list;
}
