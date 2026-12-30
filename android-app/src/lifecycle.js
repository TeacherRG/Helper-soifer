// Жизненный цикл изделия: три независимых процесса вместо одной цепочки этапов.
//   производство — начато → письмо завершено → передано на проверку → проверено → готово;
//   продажа      — не выставлено → выставлено → зарезервировано → продано / отменено;
//   расчёт       — не оплачено → частично → оплачено; отдельно: не передано → передано покупателю.
// Изделие может быть продано, но не оплачено и не передано — каждое состояние читается отдельно.
// Хранение прежнее и только дополняется (см. store.js): stages.started/checked/given/sold и writtenAt остались,
// добавились sentAt, readyAt, reserved, cancelled и payments. Старая версия приложения читает такие данные как раньше.

export const priceNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(/[^\d.,-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round(n * 100) / 100;

// --- производство ----------------------------------------------------------------------------
export const PROD = [
  { id: 'started', color: '#B4530A' },
  { id: 'written', color: '#A16207' },
  { id: 'sent', color: '#0F766E', ask: true },
  { id: 'checked', color: '#1F6FB2', ask: true },
  { id: 'ready', color: '#2E7D32' },
];
const PROD_GET = {
  started: (w) => w.stages?.started, written: (w) => w.writtenAt, sent: (w) => w.sentAt, checked: (w) => w.stages?.checked, ready: (w) => w.readyAt,
};
/** когда отмечен шаг производства (мс) или 0 */
export const prodAt = (w, id) => Number(PROD_GET[id]?.(w)) || 0;
export function setProd(w, id, ts) {
  w.stages ??= {};
  const put = (obj, key) => (ts ? (obj[key] = ts) : delete obj[key]);
  if (id === 'started') put(w.stages, 'started');
  else if (id === 'checked') put(w.stages, 'checked');
  else put(w, { written: 'writtenAt', sent: 'sentAt', ready: 'readyAt' }[id]);
}
/** текущий шаг производства — последний отмеченный (пропущенные ранние шаги не мешают) */
export function prodOf(w) {
  let cur = PROD[0];
  for (const st of PROD) if (prodAt(w, st.id)) cur = st;
  return cur;
}
/** следующий шаг производства или null, когда изделие готово */
export function prodNext(w) {
  const i = PROD.indexOf(prodOf(w));
  return PROD.slice(i + 1).find((st) => !prodAt(w, st.id)) ?? null;
}
/** проверено или готово: изделие можно передавать и продавать как законченное */
export const isFinished = (w) => !!(prodAt(w, 'checked') || prodAt(w, 'ready'));

// --- продажа ---------------------------------------------------------------------------------
export const SALE = ['none', 'listed', 'reserved', 'sold', 'cancelled'];
export const SALE_COLOR = { none: '#6B7280', listed: '#1F6FB2', reserved: '#B4530A', sold: '#2E7D32', cancelled: '#9B1C1C' };
/** коммерческое состояние: продано важнее резерва, резерв — витрины; «отменено» держится до следующего действия */
export function saleOf(w) {
  if (w.stages?.sold) return 'sold';
  if (w.reserved?.at) return 'reserved';
  if (w.portal?.id) return 'listed';
  if (w.cancelled?.at) return 'cancelled';
  return 'none';
}

// --- оплата ----------------------------------------------------------------------------------
export const PAY_HOW = ['cash', 'transfer', 'card', 'other'];
/** действующие платежи (отменённые остаются в записи, но в сумму не входят) */
export const livePayments = (w) => (Array.isArray(w.payments) ? w.payments.filter((p) => p && !p.void && Number.isFinite(p.sum)) : []);
/**
 * расчёт по изделию -> { total, got, left, state: 'none'|'unpaid'|'part'|'paid' }
 * 'none' — цена не назначена и денег не отмечено. Старая отметка «Оплачено» без списка платежей — оплачено целиком.
 */
export function payOf(w) {
  const total = priceNum(w.price);
  const list = livePayments(w);
  const legacy = !Array.isArray(w.payments) && !!w.paid;
  const got = legacy ? total : round2(list.reduce((n, p) => n + p.sum, 0));
  const left = Math.max(0, round2(total - got));
  let state;
  if (total > 0) state = got <= 0 ? 'unpaid' : left > 0 ? 'part' : 'paid';
  else state = got > 0 || w.paid ? 'paid' : String(w.price ?? '').trim() ? 'unpaid' : 'none';
  return { total, got, left, state };
}
/** прежнее поле paid (время полной оплаты) держим в согласии с платежами — его читают старые версии и статистика */
function syncPaid(w, now) {
  const { state } = payOf({ ...w, paid: 0 });
  if (state === 'paid') w.paid ||= livePayments(w).reduce((m, p) => Math.max(m, p.at), 0) || now;
  else w.paid = 0;
}
const newId = (now) => `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** старая отметка «Оплачено» превращается в один платёж на всю цену — дальше считаем только по списку */
export function ensurePayments(w) {
  if (Array.isArray(w.payments)) return w.payments;
  w.payments = [];
  if (w.paid && priceNum(w.price) > 0) w.payments.push({ id: newId(w.paid), at: w.paid, sum: priceNum(w.price), how: '', note: '', old: true });
  return w.payments;
}
/** записать платёж; sum не задан — остаток целиком. -> платёж или null, если записывать нечего */
export function addPayment(w, { sum, at, how = '', note = '' } = {}, now = Date.now()) {
  const flagOnly = priceNum(w.price) <= 0 && !(Number(sum) > 0);
  ensurePayments(w);
  if (flagOnly) { // цены нет — остаётся простая отметка «оплачено»
    if (w.paid) return null;
    w.paid = at || now;
    const h = { at: now, type: 'payment', sum: 0, ...(how ? { how } : {}), ...(note ? { info: note } : {}) };
    (w.history ??= []).push(h);
    return h;
  }
  const amount = round2(Number(sum) > 0 ? Number(sum) : payOf({ ...w, paid: 0 }).left);
  if (!(amount > 0)) return null;
  const p = { id: newId(now), at: at || now, sum: amount, how, note };
  w.payments.push(p);
  syncPaid(w, now);
  (w.history ??= []).push({ at: now, type: 'payment', sum: amount, pay: p.id, ...(how ? { how } : {}), ...(note ? { info: note } : {}), ...(p.at !== now ? { on: p.at } : {}) });
  return p;
}
/** отменить платёж: запись не удаляется, а помечается отменённой — с причиной и временем */
export function voidPayment(w, id, why = '', now = Date.now()) {
  const p = ensurePayments(w).find((x) => x.id === id && !x.void);
  if (!p) return false;
  p.void = { at: now, why };
  syncPaid(w, now);
  (w.history ??= []).push({ at: now, type: 'payvoid', sum: p.sum, pay: p.id, was: p.at, ...(why ? { why } : {}) });
  return true;
}
/** снять простую отметку «оплачено» у работы без цены */
export function clearPaidFlag(w, why = '', now = Date.now()) {
  if (!w.paid || livePayments(w).length) return false;
  const was = w.paid;
  w.paid = 0;
  (w.history ??= []).push({ at: now, type: 'payvoid', sum: 0, was, ...(why ? { why } : {}) });
  return true;
}
/** цена изменилась — пересчитать отметку полной оплаты */
export const repay = (w, now = Date.now()) => { if (Array.isArray(w.payments) && (w.payments.length || priceNum(w.price) > 0)) syncPaid(w, now); };
/** есть ли долг: цена назначена, изделие ушло (продано или передано), а оплачено не всё */
export const owes = (w) => { const p = payOf(w); return p.total > 0 && p.left > 0 && !!(w.stages?.sold || w.stages?.given); };
/** деньги, полученные за период: платежи по датам; старая отметка — вся цена в день отметки */
export function receivedIn(works, from, to) {
  let n = 0;
  for (const w of works) {
    if (Array.isArray(w.payments)) for (const p of livePayments(w)) n += p.at >= from && p.at < to ? p.sum : 0;
    else if (w.paid >= from && w.paid < to) n += priceNum(w.price);
  }
  return round2(n);
}

// --- передача --------------------------------------------------------------------------------
export const handOf = (w) => (w.stages?.given ? 'given' : 'not');

// --- история: прежние значения не стираются --------------------------------------------------
// Каждое действие дописывает запись; отмена шага и правка даты — тоже записи, с прежним значением и причиной.
const log = (w, now, type, extra) => { (w.history ??= []).push({ at: now, type, ...extra }); w.updated = now; };
const FIELD_GET = { sold: (w) => w.stages?.sold, given: (w) => w.stages?.given, reserved: (w) => w.reserved?.at };
/** время отметки по её имени: шаг производства, 'sold', 'given' или 'reserved' */
export const markAt = (w, what) => (PROD_GET[what] ? prodAt(w, what) : Number(FIELD_GET[what]?.(w)) || 0);
function setMark(w, what, ts) {
  if (PROD_GET[what]) return setProd(w, what, ts);
  w.stages ??= {};
  if (what === 'reserved') return ts ? (w.reserved = { ...(w.reserved ?? {}), at: ts }) : delete w.reserved;
  return ts ? (w.stages[what] = ts) : delete w.stages[what];
}
/** отметить шаг производства (info — кому передано или кто проверил) */
export function markProd(w, id, info = '', now = Date.now()) {
  if (prodAt(w, id)) return false;
  setProd(w, id, now);
  if (info) {
    if (id === 'checked' || id === 'sent') w.magiah ||= info;
    if (id === 'checked') (w.info ??= {}).checked = info;
  }
  log(w, now, id, info ? { info } : {});
  return true;
}
/** резерв: за кем изделие отложено */
export function reserve(w, forWhom = '', now = Date.now()) {
  if (w.stages?.sold) return false;
  w.reserved = { at: now, for: forWhom };
  delete w.cancelled;
  log(w, now, 'reserved', forWhom ? { info: forWhom } : {});
  return true;
}
/** продажа: цена и покупатель идут в паспорт; оплата и передача отмечаются отдельно */
export function sell(w, { price, buyer } = {}, now = Date.now()) {
  if (w.stages?.sold) return false;
  if (price !== undefined) w.price = String(price).trim();
  if (buyer !== undefined) w.buyer = String(buyer).trim();
  (w.stages ??= {}).sold = now;
  const info = [w.price, w.buyer].filter(Boolean).join(', ');
  if (info) (w.info ??= {}).sold = info;
  const wasReserved = w.reserved;
  delete w.reserved;
  delete w.cancelled;
  repay(w, now);
  log(w, now, 'sold', { ...(info ? { info } : {}), ...(wasReserved?.at ? { reserved: wasReserved.at } : {}) });
  return true;
}
/** передача покупателю или заказчику */
export function handOver(w, to = '', now = Date.now()) {
  if (w.stages?.given) return false;
  (w.stages ??= {}).given = now;
  if (to) (w.info ??= {}).given = to;
  log(w, now, 'given', to ? { info: to } : {});
  return true;
}
/**
 * отменить отметку (шаг производства, резерв, продажу, передачу): значение убирается из состояния,
 * а в истории остаётся запись с прежней датой и причиной. Отмена продажи или резерва ставит «Отменено».
 */
export function undoMark(w, what, why = '', now = Date.now()) {
  const was = markAt(w, what);
  if (!was) return false;
  const whom = what === 'reserved' ? w.reserved?.for : w.info?.[what];
  setMark(w, what, 0);
  if (what === 'sold' || what === 'reserved') w.cancelled = { at: now, what, why };
  if (w.info && what in w.info) delete w.info[what];
  log(w, now, 'undo', { what, was, ...(whom ? { info: whom } : {}), ...(why ? { why } : {}) });
  return true;
}
/** поправить дату отметки: прежняя дата остаётся в истории */
export function changeDate(w, what, ts, now = Date.now()) {
  const was = markAt(w, what);
  if (!ts || !was || ts === was) return false;
  setMark(w, what, ts);
  log(w, now, 'date', { what, was, to: ts });
  return true;
}
/** отметка задним числом (из окна «Изменить»): дата — названная, время записи — сейчас */
export function markOn(w, what, ts, now = Date.now()) {
  if (!ts || markAt(w, what)) return false;
  setMark(w, what, ts);
  if (what === 'sold') { delete w.reserved; delete w.cancelled; repay(w, now); }
  log(w, now, what, { on: ts });
  return true;
}
/** поля паспорта, правка которых записывается в историю с прежним значением */
export const TRACKED = ['price', 'buyer', 'client', 'magiah', 'due'];
export function changeField(w, key, value, now = Date.now()) {
  const was = String(w[key] ?? '');
  const to = String(value ?? '');
  if (was === to) return false;
  w[key] = to;
  if (TRACKED.includes(key) && was) log(w, now, 'field', { what: key, from: was, to });
  if (key === 'price') repay(w, now);
  return true;
}
