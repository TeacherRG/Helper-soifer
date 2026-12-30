// Документы изделия: номер, версия, содержание и файл PDF. node test/docs.test.mjs
import assert from 'node:assert/strict';
import { DOC_TYPES, docSpec, issueDoc, pdfFromJpegs } from '../src/docs.js';
import { addPayment, handOver, markProd, sell, voidPayment } from '../src/lifecycle.js';
import { exportText, importText } from '../src/store.js';

const T = Date.UTC(2026, 11, 30, 10);
const S = importText(JSON.stringify({ v: 1, settings: {}, works: [{ id: 'abc123', kind: 'mezuzah', size: '12', num: 7, client: 'Коэн', price: '1000', klaf: 'клаф-5', stages: { started: T - 9 * 864e5 } }] }));
const w = S.works[0];
markProd(w, 'written', '', T - 5 * 864e5);
markProd(w, 'checked', 'р. Гольд', T - 3 * 864e5);
sell(w, { buyer: 'Леви' }, T - 2 * 864e5);
addPayment(w, { sum: 400, how: 'cash' }, T - 2 * 864e5);
const bad = addPayment(w, { sum: 100 }, T - 864e5);
voidPayment(w, bad.id, 'ошибка', T - 864e5 + 1);
handOver(w, 'Леви', T - 864e5);
w.history.push({ at: T - 100, type: 'recheck' });

// номер, версия, связь с изделием
const d1 = issueDoc(S, w, 'receipt', T);
const d2 = issueDoc(S, w, 'card', T + 1);
const d3 = issueDoc(S, w, 'receipt', T + 2);
assert.deepEqual([d1.num, d2.num, d3.num], ['R-2026-0001', 'P-2026-0002', 'R-2026-0003'], 'сквозная нумерация');
assert.deepEqual([d1.ver, d2.ver, d3.ver], [1, 1, 2], 'повторный выпуск — следующая версия');
assert.equal(w.docs.length, 3);
assert.deepEqual(w.history.filter((h) => h.type === 'doc').map((h) => [h.doc, h.num, h.ver]), [['receipt', 'R-2026-0001', 1], ['card', 'P-2026-0002', 1], ['receipt', 'R-2026-0003', 2]]);
assert.throws(() => issueDoc(S, w, 'nope', T));
const back = importText(exportText(S));
assert.deepEqual([back.docSeq, back.works[0].docs.length], [3, 3], 'счётчик и список документов — в резервной копии');
console.log('✓ у документа есть номер, дата, версия и запись в истории изделия');

// содержание
const t = (k, v) => (v ? `${k}(${Object.values(v).join(',')})` : k);
const ctx = (doc) => ({ t, day: (ts) => (ts ? `D${Math.round((ts - T) / 864e5)}` : ''), money: (n) => `${n}₪`, label: 'Мезуза 12 №7', kind: 'Мезуза', size: '12', doc,
  seller: { name: 'Софер', contact: '+972', details: '' }, writing: '', parts: '', nextCheck: 'июнь 2030', hist: (h) => `ev:${h.type}`, photos: 2 });
const flat = (spec) => JSON.stringify(spec);
for (const type of DOC_TYPES) {
  const spec = docSpec(type, w, ctx({ num: 'X-1', at: T, ver: 1 }));
  assert.equal(spec.title, `doc.${type}`);
  assert.ok(spec.meta[0].includes('X-1') && spec.meta[1].includes('abc123'), `${type}: номер документа и ID изделия в шапке`);
  assert.ok(spec.footer, `${type}: сноска о назначении документа`);
  assert.ok(spec.blocks.length >= 4 && spec.blocks.every((b) => b && Object.keys(b).length), `${type}: пустых блоков нет`);
  assert.ok(spec.blocks.every((b) => !b.kv || b.kv.every(([k, v]) => k && v !== '' && v != null)), `${type}: пустых строк нет`);
}
const card = flat(docSpec('card', w, ctx(d2)));
for (const secret of ['Коэн', 'Леви', '1000', '400₪', 'ev:payment', 'ev:sold', 'ev:field', 'ev:doc']) assert.ok(!card.includes(secret), `в карточке изделия нет личного и денег: ${secret}`);
for (const shown of ['ev:started', 'ev:written', 'ev:checked', 'ev:recheck', 'р. Гольд', 'клаф-5', 'abc123', '"photos":true']) assert.ok(card.includes(shown), `в карточке есть ${shown}`);
const receipt = docSpec('receipt', w, ctx(d3));
const table = receipt.blocks.find((b) => b.table).table;
assert.deepEqual(table.rows, [['D-2', 'pay.how.cash', '400₪']], 'в квитанции только действующие платежи');
const totals = Object.fromEntries(receipt.blocks.filter((b) => b.kv).flatMap((b) => b.kv));
assert.deepEqual([totals['doc.total'], totals['doc.paid'], totals['doc.left'], totals['life.pay']], ['1000₪', '400₪', '600₪', 'pay.part']);
assert.equal(totals['w.buyer'], 'Леви');
const hand = flat(docSpec('handover', w, ctx(d1)));
assert.ok(hand.includes('Леви') && hand.includes('D-1') && hand.includes('doc.signTaker'));
const magiah = docSpec('magiah', w, ctx(d1));
assert.ok(magiah.blocks.some((b) => b.lines >= 6) && magiah.blocks.some((b) => b.sign?.includes('doc.signMagiah')), 'в листе магиа — место для замечаний и подписи');
const service = flat(docSpec('service', w, ctx(d1)));
assert.ok(service.includes('июнь 2030') && service.includes('"rows":[["1","D0"]]'));
console.log('✓ содержание пяти документов; карточка изделия не раскрывает покупателя и деньги');

// PDF: заголовок, страницы, таблица ссылок
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const pdf = pdfFromJpegs([{ jpeg, w: 1240, h: 1754 }, { jpeg, w: 1240, h: 1754 }], { title: 'Квитанция R-1', author: 'סופר', at: T });
const txt = Buffer.from(pdf).toString('latin1');
assert.ok(txt.startsWith('%PDF-1.4') && txt.trimEnd().endsWith('%%EOF'));
assert.equal((txt.match(/\/Type \/Page /g) ?? []).length, 2);
assert.ok(txt.includes('/Count 2') && txt.includes('/Filter /DCTDecode') && txt.includes('/CreationDate (D:20261230100000Z)'));
const xref = Number(/startxref\n(\d+)/.exec(txt)[1]);
assert.equal(txt.slice(xref, xref + 4), 'xref', 'startxref указывает на таблицу');
const offs = [...txt.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
assert.equal(offs.length, 9);
offs.forEach((o, i) => assert.ok(txt.slice(o).startsWith(`${i + 1} 0 obj`), `объект ${i + 1} стоит по своему адресу`));
assert.ok(txt.includes('<FEFF041A0432')), 'название — в UTF-16';
console.log('✓ PDF: два листа A4, ссылки на объекты верны');
