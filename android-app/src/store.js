// Всё хранится в телефоне (localStorage WebView). Резервная копия — текстом (Настройки → Резерв).
// Формат v:1. Новые версии только ДОБАВЛЯЮТ поля (health, micro, settings.lang, microOn…): старые записи и копии
// читаются как есть, а старая версия приложения просто не видит новых полей — миграция обратима.
const KEY = 'sofer_day_v1';
const PREV = 'sofer_day_v1_prev'; // копия перед последним сохранением — на случай сбоя записи

export const DEFAULTS = {
  start: '09:00',      // начало рабочего дня
  end: '18:00',        // конец
  fridayEnd: '13:00',  // в пятницу — короче (перед Шабатом)
  interval: 60,        // перерыв каждые … минут
  breaksOn: true,
  studyOn: true,
  studyTime: '08:30',  // напоминание об учёбе
  microOn: false,      // микропаузы для глаз 20–20–20
  microEvery: 20,
  lang: '',            // '' — язык телефона; 'ru' | 'he' | 'en'
};

function blank() {
  return {
    v: 1,
    settings: { ...DEFAULTS },
    works: [],          // работы: мезузы, тфилин…
    breaks: {},         // { 'YYYY-MM-DD': [{ at, theme, n, items, secs, done } | { …, skipped: true } | старые { at, set, secs }] }
    days: {},           // { 'YYYY-MM-DD': { startedAt?, endedAt?, off? } }
    studyDone: {},      // { <день курса>: время (снятая отметка — отрицательное) }
    breakCount: 0,      // всего перерывов (с версии 1.0)
    health: { done: 0, ptr: {} }, // программа здоровья: завершённые занятия и позиция в каждой теме
    micro: {},          // { 'YYYY-MM-DD': число микропауз }
    lettersDone: {},    // «Буква дня»: { <день>: время }
  };
}

function upgrade(s) {
  const b = blank();
  const out = { ...b, ...s, settings: { ...DEFAULTS, ...s.settings } };
  out.health = { done: 0, ptr: {}, ...(s.health ?? {}) };
  out.health.ptr = { ...(out.health.ptr ?? {}) };
  for (const k of ['works']) if (!Array.isArray(out[k])) out[k] = [];
  for (const k of ['breaks', 'days', 'studyDone', 'micro', 'lettersDone']) if (!out[k] || typeof out[k] !== 'object') out[k] = {};
  return out;
}

export function load() {
  for (const key of [KEY, PREV]) {
    try {
      const s = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (s && s.v === 1) return upgrade(s);
    } catch {}
  }
  return blank();
}
export function save(state) {
  const cur = localStorage.getItem(KEY);
  try {
    if (cur) localStorage.setItem(PREV, cur);
  } catch {}
  localStorage.setItem(KEY, JSON.stringify(state));
}
export function exportText(state) {
  return JSON.stringify({ app: 'sofer-day', ...state });
}
export function importText(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 1 || !Array.isArray(s.works)) throw new Error('bad-backup');
  delete s.app;
  return upgrade(s);
}

// --- работы ---------------------------------------------------------------------------------
// Названия видов и этапов — в переводах (kind.<id>, stage.<id>); здесь только ключи и порядок.
export const KINDS = [
  { id: 'mezuzah', sizes: ['10', '12', '15', '20'], unit: 'cm' },
  { id: 'tefillin', sizes: ['rosh', 'yad', 'pair'], unit: 'tef' },
  { id: 'megillah', sizes: [] },
  { id: 'sefer', sizes: [] },
  { id: 'other', sizes: [] },
];
export const STAGES = [
  { id: 'started', color: '#B4530A' },
  { id: 'checked', color: '#1F6FB2', ask: true },
  { id: 'given', color: '#6B4BB0', ask: true },
  { id: 'sold', color: '#2E7D32', ask: true },
];
/** текущий этап работы — последний отмеченный */
export function stageOf(w) {
  let s = null;
  for (const st of STAGES) if (w.stages?.[st.id]) s = st;
  return s;
}
export const nextStage = (w) => STAGES.find((st) => !w.stages?.[st.id]) ?? null;

export function newWork(state, { kind, size, title, client, note }) {
  const n = state.works.filter((w) => w.kind === kind).reduce((m, w) => Math.max(m, w.num || 0), 0) + 1;
  const w = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind, size: size || '', num: n,
    title: title || '', client: client || '', note: note || '',
    stages: { started: Date.now() }, info: {},
  };
  state.works.unshift(w);
  return w;
}
