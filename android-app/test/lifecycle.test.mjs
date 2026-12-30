// Жизненный цикл изделия: производство, продажа, оплата и передача — независимо. node test/lifecycle.test.mjs
import assert from 'node:assert/strict';
import { addPayment, changeDate, changeField, clearPaidFlag, ensurePayments, handOf, handOver, isFinished, markProd, owes, payOf, prodNext, prodOf, receivedIn,
  reserve, saleOf, sell, undoMark, voidPayment } from '../src/lifecycle.js';
import { exportText, importText, newWork } from '../src/store.js';
import { statusOf } from '../src/portal.js';

const T = 1_800_000_000_000;
const DAY = 864e5;
const W = (extra = {}) => ({ id: 'w', kind: 'mezuzah', stages: { started: T }, history: [], info: {}, price: '', paid: 0, ...extra });

// производство: пять шагов, пропуск шага не возвращает назад
let w = W();
assert.deepEqual([prodOf(w).id, prodNext(w).id], ['started', 'written']);
markProd(w, 'written', '', T + 1);
markProd(w, 'sent', 'р. Леви', T + 2);
assert.equal(w.magiah, 'р. Леви', 'кому передано на проверку — магиа в паспорте');
assert.deepEqual([prodOf(w).id, prodNext(w).id, isFinished(w)], ['sent', 'checked', false]);
markProd(w, 'checked', 'р. Леви', T + 3);
markProd(w, 'ready', '', T + 4);
assert.deepEqual([prodOf(w).id, prodNext(w), isFinished(w)], ['ready', null, true]);
assert.equal(markProd(w, 'ready', '', T + 5), false, 'повторная отметка ничего не меняет');
const skip = W();
markProd(skip, 'checked', 'сам', T + 1);
assert.deepEqual([prodOf(skip).id, prodNext(skip).id], ['checked', 'ready'], 'проверено без «письмо завершено» — дальше «готово»');
console.log('✓ производство: начато → письмо завершено → на проверке → проверено → готово');

// продано, но не оплачено и не передано — три разных состояния
w = W({ price: '1000' });
assert.deepEqual([saleOf(w), payOf(w).state, handOf(w)], ['none', 'unpaid', 'not']);
w.portal = { id: 'p1' };
assert.equal(saleOf(w), 'listed');
reserve(w, 'Коэн', T + 10);
assert.equal(saleOf(w), 'reserved');
sell(w, { price: '1000', buyer: 'Коэн' }, T + 20);
assert.deepEqual([saleOf(w), payOf(w).state, handOf(w), owes(w)], ['sold', 'unpaid', 'not', true]);
assert.equal(w.reserved, undefined, 'продажа закрывает резерв');
addPayment(w, { sum: 400, how: 'cash' }, T + 30);
assert.deepEqual(payOf(w), { total: 1000, got: 400, left: 600, state: 'part' });
assert.equal(w.paid, 0, 'частичная оплата — прежняя отметка «оплачено» не ставится');
assert.equal(owes(w), true);
handOver(w, 'Коэн', T + 40);
assert.deepEqual([saleOf(w), payOf(w).state, handOf(w)], ['sold', 'part', 'given'], 'передано раньше полной оплаты');
const last = addPayment(w, {}, T + 50);
assert.equal(last.sum, 600, 'платёж без суммы — остаток');
assert.deepEqual([payOf(w).state, payOf(w).left, owes(w), w.paid], ['paid', 0, false, T + 50]);
assert.equal(addPayment(w, {}, T + 60), null, 'оплачено полностью — записывать нечего');
console.log('✓ продажа, оплата и передача не зависят друг от друга');

// история не стирается: отмена платежа, отмена продажи, правка даты и цены
assert.equal(voidPayment(w, last.id, 'ошибся суммой', T + 70), true);
assert.equal(w.payments.length, 2, 'отменённый платёж остаётся в записи');
assert.deepEqual([payOf(w).state, payOf(w).got, w.paid], ['part', 400, 0]);
assert.equal(voidPayment(w, last.id, '', T + 71), false, 'дважды не отменяется');
const soldAt = w.stages.sold;
undoMark(w, 'sold', 'покупатель передумал', T + 80);
assert.equal(saleOf(w), 'listed', 'изделие на витрине — снова «выставлено»');
delete w.portal;
assert.equal(saleOf(w), 'cancelled');
const undo = w.history.at(-1);
assert.deepEqual([undo.type, undo.what, undo.was, undo.why], ['undo', 'sold', soldAt, 'покупатель передумал']);
reserve(w, 'Леви', T + 90);
assert.deepEqual([saleOf(w), w.cancelled], ['reserved', undefined], 'новое действие снимает «отменено»');
changeDate(w, 'given', T + 45, T + 100);
assert.deepEqual([w.stages.given, w.history.at(-1).was, w.history.at(-1).to], [T + 45, T + 40, T + 45]);
assert.equal(changeDate(w, 'given', T + 45, T + 101), false);
changeField(w, 'price', '1200', T + 110);
assert.deepEqual([w.history.at(-1).type, w.history.at(-1).from, w.history.at(-1).to], ['field', '1000', '1200']);
assert.deepEqual([payOf(w).left, payOf(w).state], [800, 'part']);
const types = w.history.map((h) => h.type);
for (const x of ['reserved', 'sold', 'payment', 'given', 'payvoid', 'undo', 'date', 'field']) assert.ok(types.includes(x), `в истории нет ${x}`);
assert.ok(w.history.every((h, i, a) => !i || h.at >= a[i - 1].at), 'история только дописывается');
console.log('✓ история: отмены и правки остаются записями с прежним значением и причиной');

// старые данные: отметка «Оплачено» без списка платежей
const old = W({ price: '450 ₪', paid: T + 5, stages: { started: T, sold: T + 4 } });
assert.deepEqual([payOf(old).state, payOf(old).got, owes(old)], ['paid', 450, false]);
assert.equal(receivedIn([old], T, T + DAY), 450);
ensurePayments(old);
assert.deepEqual([old.payments.length, old.payments[0].sum, old.payments[0].at, payOf(old).state], [1, 450, T + 5, 'paid']);
assert.equal(receivedIn([old, w], T, T + DAY), 850, 'получено за период — по датам платежей, отменённые не в счёт');
const free = W({ paid: 0 });
assert.equal(payOf(free).state, 'none', 'без цены и отметки расчёта нет');
addPayment(free, {}, T + 1);
assert.deepEqual([payOf(free).state, free.paid], ['paid', T + 1], 'без цены остаётся простая отметка');
clearPaidFlag(free, '', T + 2);
assert.equal(payOf(free).state, 'none');
console.log('✓ прежняя отметка «Оплачено» читается как полная оплата');

// резервная копия: новые поля проходят туда и обратно, работы из старых версий получают пустые
const S = importText(JSON.stringify({ v: 1, settings: {}, works: [{ id: 'a', kind: 'mezuzah', num: 1, stages: { started: 1, sold: 3 }, price: '100', paid: 5 }] }));
assert.deepEqual([payOf(S.works[0]).state, saleOf(S.works[0]), S.works[0].sentAt, S.works[0].readyAt], ['paid', 'sold', 0, 0]);
const n = newWork(S, { kind: 'tefillin' });
reserve(n, 'Адам', T);
addPayment(Object.assign(n, { price: '900' }), { sum: 300 }, T + 1);
const back = importText(exportText(S)).works.find((x) => x.id === n.id);
assert.deepEqual([saleOf(back), back.reserved.for, payOf(back).left], ['reserved', 'Адам', 600]);
console.log('✓ резервная копия хранит резерв и платежи');

// портал: продано или передано — «передано», резерв — «зарезервировано», проверено — «готово»
assert.equal(statusOf(W()), 'magia');
assert.equal(statusOf(W({ readyAt: 5 })), 'ready');
assert.equal(statusOf(W({ stages: { started: 1, checked: 2 }, reserved: { at: 3 } })), 'reserved');
assert.equal(statusOf(W({ stages: { started: 1, checked: 2, given: 3 } })), 'sold');
assert.equal(statusOf(W({ stages: { started: 1, sold: 3 } })), 'sold');
console.log('✓ статус на портале следует состоянию изделия');
