// Всё хранится в телефоне (localStorage WebView). Резервная копия — текстом (Настройки → Резерв).
const KEY = 'sofer_day_v1';

export const DEFAULTS = {
  start: '09:00',      // начало рабочего дня
  end: '18:00',        // конец
  fridayEnd: '13:00',  // в пятницу — короче (перед Шабатом)
  interval: 60,        // перерыв каждые … минут
  breaksOn: true,
  studyOn: true,
  studyTime: '08:30',  // напоминание об учёбе
};

function blank() {
  return {
    v: 1,
    settings: { ...DEFAULTS },
    works: [],          // работы: мезузы, тфилин…
    breaks: {},         // { 'YYYY-MM-DD': [{ at, set, skipped? }] }
    days: {},           // { 'YYYY-MM-DD': { startedAt?, endedAt?, off? } }
    studyDone: {},      // { <день курса>: время }
    breakCount: 0,      // сколько перерывов всего — для смены упражнений
  };
}

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && s.v === 1) return { ...blank(), ...s, settings: { ...DEFAULTS, ...s.settings } };
  } catch {}
  return blank();
}
export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}
export function exportText(state) {
  return JSON.stringify({ app: 'sofer-day', ...state });
}
export function importText(text) {
  const s = JSON.parse(text);
  if (!s || s.v !== 1 || !Array.isArray(s.works)) throw new Error('Это не резервная копия «Дня софера»');
  delete s.app;
  return { ...blank(), ...s, settings: { ...DEFAULTS, ...s.settings } };
}

// --- работы ---------------------------------------------------------------------------------
export const KINDS = [
  { id: 'mezuzah', name: 'Мезуза', sizes: ['10 см', '12 см', '15 см', '20 см'] },
  { id: 'tefillin', name: 'Тфилин', sizes: ['рош', 'яд', 'пара'] },
  { id: 'megillah', name: 'Мегила', sizes: [] },
  { id: 'sefer', name: 'Сефер Тора', sizes: [] },
  { id: 'other', name: 'Другое', sizes: [] },
];
export const STAGES = [
  { id: 'started', name: 'Начал', verb: 'Начал', color: '#B4530A' },
  { id: 'checked', name: 'Проверено', verb: 'Проверено', color: '#1F6FB2', ask: 'Кто проверил (магиах, программа)?' },
  { id: 'given', name: 'Отдано', verb: 'Отдано', color: '#6B4BB0', ask: 'Кому отдано?' },
  { id: 'sold', name: 'Продано', verb: 'Продано', color: '#2E7D32', ask: 'Цена (необязательно)' },
];
export const kindName = (id) => KINDS.find((k) => k.id === id)?.name ?? 'Работа';
/** текущий этап работы — последний отмеченный */
export function stageOf(w) {
  let s = null;
  for (const st of STAGES) if (w.stages?.[st.id]) s = st;
  return s;
}
export const nextStage = (w) => STAGES.find((st) => !w.stages?.[st.id]) ?? null;

export function newWork(state, { kind, size, title, client, note }) {
  const n = state.works.filter((w) => w.kind === kind).length + 1;
  const w = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind, size: size || '', num: n,
    title: title || '', client: client || '', note: note || '',
    stages: { started: Date.now() }, info: {},
  };
  state.works.unshift(w);
  return w;
}
export const workLabel = (w) =>
  `${kindName(w.kind)}${w.size ? ` ${w.size}` : ''} №${w.num}${w.title ? ` — ${w.title}` : ''}`;
