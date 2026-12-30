// Журнал дня: что сделано за день, план на следующий, отчёт при закрытии дня. Чистые функции — проверяются тестами.
// Показатели считаются раздельно: рабочее время (часы дня), чистое время письма (сессии без пауз), перерывы.
import { writtenMs } from './session.js';

const dayStart = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const nextStart = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d + 1).getTime(); };

/**
 * итоги дня -> { ms, sessions: [запись], running: идёт ли сессия сейчас, works: число изделий, done, skipped }
 * Сессия, перешедшая полночь, делится по дням: в каждый день идёт только его часть (writtenMs).
 */
export function dayStats(state, iso, now = Date.now()) {
  const from = dayStart(iso), to = nextStart(iso);
  const sessions = (state.sessions ?? []).filter((r) => r.end > from && r.start < to).sort((a, b) => a.start - b.start);
  const running = !!state.session && now >= from && now < to;
  const ids = new Set(sessions.map((r) => r.workId));
  if (running) ids.add(state.session.workId);
  const br = state.breaks?.[iso] ?? [];
  return { ms: writtenMs(state, from, to, now), sessions, running, works: ids.size, done: br.filter((b) => !b.skipped).length, skipped: br.filter((b) => b.skipped).length };
}
/** отчёт дня, который сохраняется при закрытии: числа на момент закрытия */
export function dayReport(state, iso, now = Date.now()) {
  const s = dayStats(state, iso, now);
  return { at: now, ms: s.ms, works: s.works, sessions: s.sessions.length, done: s.done, skipped: s.skipped };
}
/** план на сегодня — «план на завтра» из последнего дня до iso, если его ещё не отметили сделанным. -> { from, text } | null */
export function planFor(state, iso) {
  const days = state.days ?? {};
  const from = Object.keys(days).filter((d) => d < iso && String(days[d]?.plan ?? '').trim()).sort().pop();
  if (!from || days[iso]?.planDone === from) return null;
  return { from, text: days[from].plan.trim() };
}
/** прошлые дни с записями (отчёт, заметка или письмо), от новых к старым */
export function pastDays(state, iso, limit = 7, now = Date.now()) {
  const days = state.days ?? {};
  const set = new Set(Object.keys(days).filter((d) => d < iso && (days[d].report || String(days[d].note ?? '').trim())));
  for (const r of state.sessions ?? []) { const d = new Date(r.start); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; if (k < iso) set.add(k); }
  return [...set].sort().reverse().slice(0, limit).map((d) => {
    const s = dayStats(state, d, now);
    return { iso: d, ms: s.ms, works: s.works, done: s.done, note: String(days[d]?.note ?? '').trim(), closed: days[d]?.report?.at ?? 0 };
  });
}
