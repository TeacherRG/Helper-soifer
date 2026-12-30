// Документы изделия: карточка, лист проверки магиа, квитанция, подтверждение передачи, история проверок.
// Здесь — содержание документа (что в нём написано) и сборка PDF; рисование страниц — в docrender.js.
// У каждого документа номер, дата создания, версия и связь с изделием (его постоянный ID); выпуск документа
// записывается в работу (w.docs) и в её историю. Документы — учёт софера: это не свидетельство о кашерности
// и не фискальный документ.
import { PROD, handOf, livePayments, payOf, prodAt, prodOf, saleOf } from './lifecycle.js';

export const DOC_TYPES = ['card', 'magiah', 'receipt', 'handover', 'service'];
const CODE = { card: 'P', magiah: 'M', receipt: 'R', handover: 'H', service: 'S' };

/**
 * выпустить документ: общий счётчик в state.docSeq, версия — какой по счёту документ этого вида у изделия.
 * -> { num: 'R-2026-0007', type, at, ver }
 */
export function issueDoc(state, w, type, now = Date.now()) {
  if (!CODE[type]) throw new Error('doc-type');
  const seq = (state.docSeq = (Number(state.docSeq) || 0) + 1);
  const ver = (w.docs ?? []).filter((d) => d.type === type).length + 1;
  const doc = { num: `${CODE[type]}-${new Date(now).getFullYear()}-${String(seq).padStart(4, '0')}`, type, at: now, ver };
  (w.docs ??= []).push(doc);
  (w.history ??= []).push({ at: now, type: 'doc', doc: type, num: doc.num, ver });
  w.updated = now;
  return doc;
}

// события истории, которые можно показать покупателю: производство и проверки — без денег, имён и правок
const PUBLIC_EVENTS = new Set([...PROD.map((x) => x.id), 'photocheck', 'recheck']);

/**
 * содержание документа -> { title, meta: [строки под заголовком], blocks, footer }
 * blocks: { h } заголовок раздела · { kv: [[ключ, значение]] } · { p } абзац · { table: { head, rows, end: [номера колонок по краю] } }
 *         { lines: n } пустые строки для записи от руки · { sign: [подписи] } · { photos: true }
 * c: { t, day(ts), money(n), label, kind, size, seller: { name, contact, details }, doc, writing, parts, nextCheck, hist(h), photos }
 */
export function docSpec(type, w, c) {
  const { t } = c;
  const kv = (rows) => ({ kv: rows.filter(([, v]) => v !== '' && v != null && v !== false) });
  const pay = payOf(w);
  const sale = saleOf(w);
  const ident = [[t('doc.kind'), c.kind], [t('w.size'), c.size], [t('w.number'), String(w.num ?? '')], [t('w.title'), w.title], [t('ps.uid'), w.id]];
  const seller = [[t('doc.sofer'), c.seller?.name], [t('doc.contact'), c.seller?.contact], [t('doc.details'), c.seller?.details]];
  const meta = [`${t('doc.num', { num: c.doc.num })} · ${c.day(c.doc.at)} · ${t('doc.ver', { n: c.doc.ver })}`, `${c.label} · ID ${w.id}`];
  const out = (blocks, footer) => ({ title: t(`doc.${type}`), meta, blocks: blocks.filter((b) => b && (!b.kv || b.kv.length)), footer });

  if (type === 'card') {
    const pr = prodOf(w);
    const events = (w.history ?? []).filter((h) => PUBLIC_EVENTS.has(h.type)).sort((a, b) => a.at - b.at);
    return out([
      { h: t('ps.id') }, kv([...ident, [t('w.started'), c.day(prodAt(w, 'started'))], [t('doc.sofer'), c.seller?.name]]),
      (w.klaf || w.ink) && { h: t('ps.materials') }, kv([[t('w.klaf'), w.klaf], [t('w.ink'), w.ink]]),
      { h: t('ps.prod') }, kv([[t('life.prod'), t(`prod.${pr.id}`)], [t('ps.writing'), c.writing], [t('prod.written'), c.day(w.writtenAt)], [c.partsLabel || t('part.parts'), c.parts], [t('prod.ready'), c.day(w.readyAt)]]),
      (w.magiah || w.sentAt || w.stages?.checked) && { h: t('ps.check') }, kv([[t('w.magiah'), w.magiah], [t('prod.sent'), c.day(w.sentAt)], [t('prod.checked'), c.day(w.stages?.checked)]]),
      c.photos > 0 && { h: t('doc.photos') }, c.photos > 0 && { photos: true },
      events.length > 0 && { h: t('doc.history') },
      events.length > 0 && { table: { head: [t('pay.date'), t('doc.event')], rows: events.map((h) => [c.day(h.at), c.hist(h)]), widths: [0.28, 0.72] } },
    ], t('ps.note'));
  }
  if (type === 'magiah') {
    return out([
      // лист должен уместиться на одной странице вместе с подписью, поэтому изделие — одной строкой
      { h: t('doc.item') }, kv([[t('doc.item'), c.label], [t('ps.uid'), w.id], [t('doc.sofer'), c.seller?.name], [t('w.klaf'), w.klaf], [t('w.ink'), w.ink], [t('prod.written'), c.day(w.writtenAt)]]),
      { h: t('ps.check') }, kv([[t('w.magiah'), w.magiah || ' '], [t('prod.sent'), c.day(w.sentAt) || ' '], [t('prod.checked'), c.day(w.stages?.checked) || ' ']]),
      { h: t('doc.remarks') }, { lines: 6 },
      { h: t('doc.result') }, { lines: 2 },
      { sign: [t('doc.dateLine'), t('doc.signMagiah')] },
    ], t('doc.magiahNote'));
  }
  if (type === 'receipt') {
    const pays = livePayments(w).sort((a, b) => a.at - b.at);
    return out([
      { h: t('doc.sofer') }, kv(seller),
      { h: t('w.buyer') }, kv([[t('w.buyer'), w.buyer || w.client || ' ']]),
      { h: t('doc.item') }, kv([...ident, [t('life.sale'), sale === 'none' ? '' : t(`sale.${sale}`)], [t('sale.sold'), c.day(w.stages?.sold)]]),
      { h: t('doc.payments') },
      pays.length ? { table: { head: [t('pay.date'), t('pay.how'), t('pay.sum')], rows: pays.map((p) => [c.day(p.at), [p.how && t(`pay.how.${p.how}`), p.note].filter(Boolean).join(' · '), c.money(p.sum)]), widths: [0.3, 0.44, 0.26], end: [2] } }
        : { p: pay.state === 'paid' && w.paid ? `${t('pay.paid')}: ${c.day(w.paid)}` : t('doc.noPayments') },
      kv([[t('doc.total'), pay.total > 0 ? c.money(pay.total) : w.price], [t('doc.paid'), pay.total > 0 ? c.money(pay.got) : ''], [t('doc.left'), pay.total > 0 ? c.money(pay.left) : ''], [t('life.pay'), pay.state === 'none' ? '' : t(`pay.${pay.state}`)]]),
      { sign: [t('doc.dateLine'), t('doc.signSofer')] },
    ], t('doc.receiptNote'));
  }
  if (type === 'handover') {
    return out([
      { h: t('doc.signGiver') }, kv(seller),
      { h: t('doc.recipient') }, kv([[t('doc.recipient'), w.info?.given || w.buyer || w.client || ' '], [t('doc.handDate'), c.day(w.stages?.given) || ' ']]),
      { h: t('doc.contents') }, kv([...ident, [t('life.prod'), t(`prod.${prodOf(w).id}`)], [t('w.magiah'), w.magiah], [t('life.pay'), pay.state === 'none' ? '' : t(`pay.${pay.state}`)], [t('life.hand'), t(`hand.${handOf(w)}`)]]),
      { sign: [t('doc.signGiver'), t('doc.signTaker')] },
    ], t('doc.handNote'));
  }
  // service — история последующих проверок у заказчика
  const checks = (w.history ?? []).filter((h) => h.type === 'recheck').sort((a, b) => a.at - b.at);
  return out([
    { h: t('doc.item') }, kv([...ident, [t('doc.sofer'), c.seller?.name], [t('doc.contact'), c.seller?.contact], [t('doc.recipient'), w.info?.given || w.buyer || w.client], [t('doc.handDate'), c.day(w.stages?.given || w.stages?.sold)]]),
    { h: t('doc.rechecks') },
    checks.length ? { table: { head: ['№', t('pay.date')], rows: checks.map((h, i) => [String(i + 1), c.day(h.at)]), widths: [0.2, 0.8] } } : { p: t('doc.noRechecks') },
    kv([[t('rc.next'), c.nextCheck]]),
    { h: t('doc.newEntries') }, { lines: 6 },
  ], t('doc.note'));
}

// --- PDF: страницы-картинки ------------------------------------------------------------------
// Страница рисуется на холсте (так русский, иврит и смешанный текст выводит сам браузер, без вшитых шрифтов),
// а в PDF кладётся JPEG во весь лист A4. Текст в таком файле не выделяется — зато он одинаков на любом устройстве.
const enc = (s) => new TextEncoder().encode(s);
/** текст для PDF в UTF-16BE (название и автор — на любом языке) */
const pdfText = (s) => `<FEFF${[...String(s)].flatMap((ch) => { const u = ch.codePointAt(0); return u > 0xffff ? [0xd800 + ((u - 0x10000) >> 10), 0xdc00 + ((u - 0x10000) & 0x3ff)] : [u]; }).map((u) => u.toString(16).padStart(4, '0').toUpperCase()).join('')}>`;
const pdfDate = (ts) => { const d = new Date(ts); const p = (n, l = 2) => String(n).padStart(l, '0'); return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`; };
/**
 * pages: [{ jpeg: Uint8Array, w, h }] (размер картинки в точках экрана) -> Uint8Array файла PDF, лист A4
 * info: { title, author, subject, at }
 */
export function pdfFromJpegs(pages, info = {}) {
  const A4 = [595.28, 841.89];
  const parts = [];
  const offsets = [];
  let size = 0;
  const push = (chunk) => { const b = typeof chunk === 'string' ? enc(chunk) : chunk; parts.push(b); size += b.length; };
  const obj = (n, body, stream) => {
    offsets[n] = size;
    push(`${n} 0 obj\n${body}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const n = pages.length;
  const pageObj = (i) => 4 + i * 3; // страница, её содержимое, её картинка
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${pdfText(info.title ?? '')} /Author ${pdfText(info.author ?? '')} /Subject ${pdfText(info.subject ?? '')} /Creator ${pdfText('Helper-soifer')} /CreationDate (${pdfDate(info.at ?? Date.now())}) >>`);
  pages.forEach((pg, i) => {
    const k = pageObj(i);
    const draw = enc(`q ${A4[0]} 0 0 ${A4[1]} 0 0 cm /Im0 Do Q`);
    obj(k, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] /Resources << /XObject << /Im0 ${k + 2} 0 R >> >> /Contents ${k + 1} 0 R >>`);
    obj(k + 1, `<< /Length ${draw.length} >>`, draw);
    obj(k + 2, `<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>`, pg.jpeg);
  });
  const total = 3 + n * 3;
  const xref = size;
  push(`xref\n0 ${total + 1}\n0000000000 65535 f \n${Array.from({ length: total }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}
