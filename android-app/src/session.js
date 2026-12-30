// Рабочая сессия — письмо над одной работой: старт, паузы, конец. Чистые функции (test/session.test.mjs).
import { owes } from './lifecycle.js';
// Время считается по сохранённым меткам, а не по таймеру в памяти: закрыли приложение или перезагрузили
// телефон — счёт верный. Активная сессия одна (state.session), поэтому двух таймеров сразу не бывает.
//   state.session  = { id, workId, start, ms, seg }  — seg: начало идущего отрезка; null — пауза
//   state.sessions = [{ id, workId, start, end, ms, note? }] — законченные
// Сессия — не этап работы: «проверено / отдано / продано» она не трогает.
// Забытая сессия: если идущий отрезок перешёл за конец рабочего дня (limit), он обрезается по этому концу
// и сессия встаёт на паузу — ночь в рабочее время не попадает.
const uid = (now) => `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const isRunning = (state) => !!state.session && state.session.seg != null;
export const isPaused = (state) => !!state.session && state.session.seg == null;

/** чистое время идущей сессии, мс (без пауз) */
export function sessionMs(state, now = Date.now()) {
  const s = state.session;
  if (!s) return 0;
  return s.ms + (s.seg != null ? Math.max(0, now - s.seg) : 0);
}

/**
 * начать писать работу workId; идущая сессия над другой работой заканчивается. part — что именно пишется
 * (амуд Сефер Торы 'a37', часть тфилина 'yad' / 'r1'…'r4'); другая часть той же работы — новая сессия. -> сессия
 */
export function startSession(state, workId, now = Date.now(), part = '') {
  if (state.session?.workId === workId && (state.session.part ?? '') === part) return resumeSession(state, now);
  if (state.session) endSession(state, now);
  state.session = { id: uid(now), workId, start: now, ms: 0, seg: now, ...(part ? { part } : {}) };
  return state.session;
}
export function pauseSession(state, now = Date.now()) {
  const s = state.session;
  if (!s || s.seg == null) return s ?? null;
  s.ms += Math.max(0, now - s.seg);
  // отрезки письма — чтобы время делилось по дням точно (сессия через полночь, паузы на ночь)
  if (now > s.seg) (s.segs ??= []).push([s.seg, now]);
  s.seg = null;
  s.pausedAt = now;
  return s;
}
export function resumeSession(state, now = Date.now()) {
  const s = state.session;
  if (!s) return null;
  if (s.seg == null) {
    s.seg = now;
    delete s.pausedAt;
  }
  return s;
}
/** закончить сессию: запись уходит в state.sessions (пустые, короче 5 секунд, не сохраняются). -> запись | null */
export function endSession(state, now = Date.now(), note = '') {
  const s = state.session;
  if (!s) return null;
  pauseSession(state, now);
  state.session = null;
  if (s.ms < 5000) return null;
  const rec = { id: s.id, workId: s.workId, start: s.start, end: s.pausedAt ?? now, ms: s.ms, ...(s.part ? { part: s.part } : {}), ...(s.segs?.length ? { segs: s.segs } : {}) };
  if (note) rec.note = note;
  (state.sessions ??= []).push(rec);
  return rec;
}
/** идущий отрезок перешёл за limit (конец рабочего дня)? Тогда он обрезается и сессия ставится на паузу. -> true, если обрезано */
export function settleSession(state, limit, now = Date.now()) {
  const s = state.session;
  if (!s || s.seg == null || !(limit > 0) || now <= limit || s.seg >= limit) return false;
  if (s.overtime === limit) return false; // софер подтвердил, что пишет после конца дня
  pauseSession(state, limit);
  return true;
}

const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
/** время записи в [from, to): по отрезкам, если они есть; иначе (записи до 2.21) — пропорционально */
function recMs(r, from, to) {
  if (Array.isArray(r.segs) && r.segs.length) return r.segs.reduce((m, [a, b]) => m + overlap(a, b, from, to), 0);
  const span = Math.max(1, r.end - r.start);
  return (r.ms * overlap(r.start, r.end, from, to)) / span;
}
/** время письма за период [from, to): законченные сессии + идущая (её открытый отрезок — до now) */
export function writtenMs(state, from, to, now = Date.now(), workId = null) {
  let ms = 0;
  for (const r of state.sessions ?? []) {
    if (workId && r.workId !== workId) continue;
    ms += recMs(r, from, to);
  }
  const s = state.session;
  if (s && (!workId || s.workId === workId)) {
    if (Array.isArray(s.segs) || s.ms === 0) {
      for (const [a, b] of s.segs ?? []) ms += overlap(a, b, from, to);
      if (s.seg != null) ms += overlap(s.seg, now, from, to);
    } else if (s.start < to && now >= from) ms += sessionMs(state, now); // сессия из версии без отрезков
  }
  return Math.round(ms);
}
/** всё время письма над работой */
export const workMs = (state, workId, now = Date.now()) => writtenMs(state, 0, Infinity, now, workId);
export const workSessions = (state, workId) => (state.sessions ?? []).filter((r) => r.workId === workId);
/** работы удалили — их сессии тоже */
export function dropWorkSessions(state, workId) {
  state.sessions = (state.sessions ?? []).filter((r) => r.workId !== workId);
  if (state.session?.workId === workId) state.session = null;
}

/** 0:07:15 — для таймера; 1 ч 20 мин / 35 мин — для итогов (h, m — подписи единиц) */
export function clockMs(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}
export function durText(ms, h, m) {
  const min = Math.round(Math.max(0, ms) / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} ${h}${min % 60 ? ` ${min % 60} ${m}` : ''}` : `${min} ${m}`;
}

// --- что требует внимания --------------------------------------------------------------------
/** работа ещё пишется: начата, письмо не отмечено законченным, не проверена, не отдана и не продана */
export const isWriting = (w) => !!w.stages?.started && !w.writtenAt && !w.sentAt && !w.readyAt && !w.stages.checked && !w.stages.given && !w.stages.sold;
/** есть ли за работу долг: цена назначена, работа ушла (отдана или продана), а деньги не отмечены */
export { owes };
/**
 * 2–3 дела для главного экрана, по срочности: просрочено, срок близко (soonDays), продано, но не оплачено,
 * ждёт проверки (письмо закончено), ждёт передачи (проверено), отдано и ждёт продажи.
 * «Оплачено» — отдельная отметка, а не этап: проданная работа без оплаты остаётся в списке, пока деньги не
 * отмечены, а отданная и уже оплаченная ждёт только отметки «Продано».
 * Продано, оплачено, но не передано — 'hand'; передано на проверку — 'magiah'.
 * -> [{ work, why: 'overdue'|'due'|'unpaid'|'hand'|'check'|'give'|'magiah'|'sell', days? }]
 */
export function attention(works, todayIso, dayDiff, soonDays = 7, limit = 3) {
  const out = [];
  for (const w of works) {
    const st = w.stages ?? {};
    if (st.sold) {
      if (owes(w)) out.push({ work: w, why: 'unpaid', rank: 1.9 });
      else if (!st.given) out.push({ work: w, why: 'hand', rank: 2.1 }); // продано и оплачено, но ещё у софера
      continue;
    }
    if (w.due && !st.given) {
      const d = dayDiff(w.due, todayIso);
      if (d < 0) { out.push({ work: w, why: 'overdue', days: -d, rank: 0 }); continue; }
      if (d <= soonDays) { out.push({ work: w, why: 'due', days: d, rank: 1 + d / 100 }); continue; }
    }
    if (st.given) out.push(owes(w) ? { work: w, why: 'unpaid', rank: 1.9 } : { work: w, why: 'sell', rank: 4 });
    else if (st.checked || w.readyAt) out.push({ work: w, why: 'give', rank: 3 });
    else if (w.sentAt) out.push({ work: w, why: 'magiah', rank: 3.5 }); // у магиа: ждём, не торопим
    else if (w.writtenAt) out.push({ work: w, why: 'check', rank: 2 });
  }
  return out.sort((a, b) => a.rank - b.rank || (b.work.updated ?? 0) - (a.work.updated ?? 0)).slice(0, limit).map(({ rank, ...x }) => x);
}

/** сколько написано по частям работы: { part: мс } (идущая сессия тоже считается) */
export function partsMs(state, workId, now = Date.now()) {
  const out = {};
  for (const r of state.sessions ?? []) if (r.workId === workId && r.part) out[r.part] = (out[r.part] ?? 0) + r.ms;
  const s = state.session;
  if (s?.workId === workId && s.part) out[s.part] = (out[s.part] ?? 0) + sessionMs(state, now);
  return out;
}
