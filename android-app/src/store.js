// Всё хранится в телефоне (localStorage WebView). Резервная копия — текстом (Настройки → Резерв).
// Формат v:1. Новые версии только ДОБАВЛЯЮТ поля (health, micro, settings.lang, microOn…): старые записи и копии
// читаются как есть, а старая версия приложения просто не видит новых полей — миграция обратима.
import { ensurePayments } from './lifecycle.js';
import { upgradeChecks } from './checklog.js';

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
  dueOn: true,         // напоминать о сроках заказов
  font: 'normal',      // размер шрифта: normal | large | xl
  recheckOn: true,     // напоминать о проверке мезуз у заказчиков
  elulOn: true,        // в Элуль — проверка у всех заказчиков (обычай Хабада)
  theme: 'auto',       // 'auto' — как в телефоне; 'light' | 'dark'
  land: 'auto',        // праздники: 'il' — Израиль, 'abroad' — за границей, 'auto' — по часовому поясу
  city: '',            // город для времени зажигания свечей ('' — не выбран)
  erevMode: 'fixed',   // конец работы в канун Шабата и Йом Това: 'fixed' — «Пятница до», 'candles' — от свечей
  erevBefore: 60,      // за сколько минут до зажигания свечей закончить работу
  cholOff: false,      // не работаю в Холь а-Моэд
  checkOn: true,       // показывать чек-лист перед первой сессией письма за день
  checkEach: false,    // …и перед первой сессией каждой новой работы
  docName: '',         // данные софера для документов: имя,
  docContact: '',      // телефон или почта,
  docDetails: '',      // реквизиты
  breaksBy: 'session', // перерывы считать: 'session' — от начала письма (без сессии их нет), 'clock' — по часам рабочего дня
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
    program: {},        // своя программа упражнений: порядок тем и пунктов, выключенные, длина занятия
    checklist: {},      // чек-лист перед письмом: { off: [id…], custom: [{ id, text }] }
    onboarded: 0,       // первый запуск пройден (время); 0 — показать знакомство
    studyStart: '',     // первый день «Кесет а-Софер» у этого пользователя ('YYYY-MM-DD'); '' — ставится при первом запуске
    session: null,      // идущая рабочая сессия { id, workId, start, ms, seg } (см. session.js)
    sessions: [],       // законченные сессии [{ id, workId, start, end, ms, note? }]
    docSeq: 0,          // сквозной счётчик выпущенных документов (docs.js)
  };
}

/** общее начало курса в версиях до 2.20 (= SOFER_START в study.js) */
export const STUDY_COMMON_START = '2026-12-14';

function upgrade(s) {
  const b = blank();
  const out = { ...b, ...s, settings: { ...DEFAULTS, ...s.settings } };
  out.health = { done: 0, ptr: {}, ...(s.health ?? {}) };
  out.health.ptr = { ...(out.health.ptr ?? {}) };
  for (const k of ['works', 'sessions']) if (!Array.isArray(out[k])) out[k] = [];
  out.docSeq = Number(out.docSeq) || 0;
  if (!out.session || typeof out.session !== 'object' || !out.session.workId) out.session = null;
  // сессия удалённой работы или с испорченным счётом — не восстанавливаем (иначе «призрак» в статистике и NaN)
  if (out.session && (!Number.isFinite(out.session.ms) || !Number.isFinite(out.session.start) || !s.works?.some?.((w) => w?.id === out.session.workId))) out.session = null;
  out.sessions = out.sessions.filter((r) => r && Number.isFinite(r.ms) && Number.isFinite(r.start) && Number.isFinite(r.end));
  out.works = out.works.filter((w) => w && typeof w === 'object').map(upgradeWork);
  if (s.onboarded === undefined) out.onboarded = 1; // данные из прежних версий — знакомство не показываем
  if (s.studyStart === undefined) out.studyStart = STUDY_COMMON_START; // прежние версии — курс идёт, как шёл
  if (!/^\d{4}-\d\d-\d\d$/.test(out.studyStart)) out.studyStart = '';
  for (const k of ['breaks', 'days', 'studyDone', 'micro', 'lettersDone', 'program', 'checklist']) if (!out[k] || typeof out[k] !== 'object') out[k] = {};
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
  { id: 'started', color: '#987044' },
  { id: 'checked', color: '#2D5F8A', ask: true },
  { id: 'given', color: '#5E4A8A', ask: true },
  { id: 'sold', color: '#315B4B', ask: true },
];
/** текущий этап работы — последний отмеченный */
export function stageOf(w) {
  let s = null;
  for (const st of STAGES) if (w.stages?.[st.id]) s = st;
  return s;
}
/**
 * следующий этап — первый неотмеченный ПОСЛЕ текущего: у проданной работы, которой забыли отметить проверку,
 * дальше ничего нет (а не кнопка «Проверено» на проданной работе)
 */
export function nextStage(w) {
  const cur = stageOf(w);
  const from = cur ? STAGES.indexOf(cur) + 1 : 0;
  return STAGES.slice(from).find((st) => !w.stages?.[st.id]) ?? null;
}

// Паспорт работы (2.2): заказчик, покупатель, магиа, цена, оплата, клаф, дьо, срок, история.
// Старые поля (client, info.checked/given/sold) остаются: из них берутся значения по умолчанию.
export const WORK_FIELDS = ['client', 'buyer', 'magiah', 'price', 'klaf', 'ink', 'due'];
export function logEvent(w, type, extra = {}) {
  (w.history ??= []).push({ at: Date.now(), type, ...extra });
}
export function newWork(state, { kind, size, title, client, note }) {
  const n = state.works.filter((w) => w.kind === kind).reduce((m, w) => Math.max(m, w.num || 0), 0) + 1;
  const w = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind, size: size || '', num: n,
    title: title || '', client: client || '', note: note || '',
    buyer: '', magiah: '', price: '', paid: 0, klaf: '', ink: '', due: '', writtenAt: 0, sentAt: 0, readyAt: 0,
    stages: { started: Date.now() }, info: {}, history: [], updated: Date.now(),
  };
  logEvent(w, 'started');
  state.works.unshift(w);
  return w;
}
/** работа из старых версий: пустые новые поля и история из дат этапов */
function upgradeWork(w) {
  for (const k of ['buyer', 'magiah', 'price', 'klaf', 'ink', 'due', 'title', 'client', 'note', 'size', 'phone', 'recheck', 'checkDue']) if (typeof w[k] !== 'string') w[k] = w[k] == null ? '' : String(w[k]);
  w.paid = Number(w.paid) || 0;
  // жизненный цикл 2.30 (lifecycle.js): шаги производства, резерв, отмена, платежи — только новые поля
  for (const k of ['writtenAt', 'sentAt', 'readyAt']) w[k] = Number(w[k]) || 0;
  for (const k of ['reserved', 'cancelled']) if (!w[k] || typeof w[k] !== 'object' || !Number.isFinite(w[k].at)) delete w[k];
  if (w.payments !== undefined && !Array.isArray(w.payments)) delete w.payments;
  if (Array.isArray(w.payments)) w.payments = w.payments.filter((p) => p && Number.isFinite(p.sum) && Number.isFinite(p.at));
  if (!Array.isArray(w.docs)) delete w.docs; // выпущенные документы: [{ num, type, at, ver }]
  upgradeChecks(w); // история проверок по фото; прежняя отметка без истории — первой записью
  ensurePayments(w); // прежняя отметка «Оплачено» с ценой — один платёж на всю сумму; поле paid остаётся
  w.stages ??= {};
  w.info ??= {};
  if (!w.magiah && w.info.checked) w.magiah = w.info.checked;
  if (!Array.isArray(w.history)) {
    w.history = STAGES.filter((st) => w.stages[st.id]).map((st) => ({ at: w.stages[st.id], type: st.id, ...(w.info[st.id] ? { info: w.info[st.id] } : {}) }));
  }
  w.updated ??= Math.max(0, ...Object.values(w.stages).filter(Number.isFinite));
  return w;
}

// --- проверка у заказчика -------------------------------------------------------------------
// Шулхан Арух, Йоре Деа 291:1: мезузу частного дома проверяют дважды в семь лет (каждые 3,5 года),
// общественную — дважды в пятьдесят лет. Тфилин по умолчанию не напоминаем: выбирается вручную.
export const RECHECK = { '42': 42, '12': 12, '84': 84, '300': 300 }; // месяцев
export const recheckMonths = (w) => {
  const v = w.recheck || (w.kind === 'mezuzah' ? '42' : 'none');
  return RECHECK[v] ?? 0;
};
const isoOfTs = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function addMonthsISO(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(y, m - 1 + months, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** дата следующей проверки у заказчика (YYYY-MM-DD) или null: от выдачи или последней проверки */
export function nextCheck(w) {
  const months = recheckMonths(w);
  if (!months) return null;
  if (w.checkDue) return w.checkDue;
  const base = w.lastCheck || w.stages?.given || w.stages?.sold;
  return base ? addMonthsISO(isoOfTs(base), months) : null;
}
/** выданные заказчику мезузы и тфилин, не проверенные с даты since (ms) — список для Элуля */
export const clientItems = (works, since = 0) =>
  works.filter((w) => (w.kind === 'mezuzah' || w.kind === 'tefillin') && (w.stages?.given || w.stages?.sold) && w.recheck !== 'none' && !(w.lastCheck && w.lastCheck >= since));
