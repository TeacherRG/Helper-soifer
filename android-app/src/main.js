// «Кабинет софера» — приложение для телефона: программа здоровья (пять тематических занятий по кругу),
// учёт работ (начал → проверено → отдано → продано), учёба «Кесет а-Софер» и статистика. Языки: ru / he / en.
import { addDays, at, hebrewParts, yearDate, civilDate, clock, hm, isCholHamoed, isErev, jewishDate, restReason, setCalendar, setDateLang, shortDate, todayISO, toMin, weekdayShort } from './dates.js';
import { candles, CITIES, cityById } from './zmanim.js';
import { BREAK_THEMES, LESSONS, MICRO, programThemes, programView, sessionFor, SIZES, themeAhead, themeById } from './exercises.js';
import { clientItems, DEFAULTS, exportText, importText, KINDS, load, logEvent, newWork, nextCheck, nextStage, save, STAGES, stageOf } from './store.js';
import { applyArchivePhotos, archiveName, buildArchive, readArchive, shareArchive, shareFile } from './archive.js';
import { decodeFile, labelPng, qrSvgFor, qrText, sheetPngs, startCamera, workIdFrom } from './qr.js';
import { addPhoto, deletePhoto, deleteWorkPhotos, getPhoto, hydrate, listPhotos, PHOTO_CATS, photoCount, photoSummary, photoUrl, updatePhoto } from './photos.js';
import { breakTimes, dayEnd, exactAlarms, listen, microTimes, native, nextBreak, permission, reschedule, setupChannels } from './notify.js';
import { clean, courseDone, dateOfDay, dayOn, daySlides, loadPlan, startFor, studyReminderDay, loadSlides, loadUnit, prefetch, slice, slideSrc } from './study.js';
import { letterCycleStart, letterDayOn, letterIndex, loadLetters } from './letters.js';
import qrcode from 'qrcode-generator';
import { HELP } from './help.js';
import { Share } from '@capacitor/share';
import * as photoCheck from './check.js';
import * as ktavShare from './ktavshare.js';
import * as revachim from './revachim.js';
import * as light from './light.js';
import { itemFromWork, keyFrom, lostOnPortal, markRequestsSeen, newRequests, photoDataUrl, portalDelete, loadPlaces, portalApply, portalKey, portalLoad, portalPlaces, portalSave, setPortalKey, SITE_URL, statusOf } from './portal.js';
import { PROD, SALE_COLOR, addPayment, changeDate, changeField, clearPaidFlag, handOf, handOver, isFinished, livePayments, markAt, markOn, markProd, payOf, priceNum, prodAt, prodNext, prodOf, receivedIn, reserve, saleOf, sell, undoMark, voidPayment } from './lifecycle.js';
import { DOC_TYPES, docSpec, issueDoc } from './docs.js';
import { dayReport, dayStats, pastDays, planFor } from './daylog.js';
import { iconize } from './icons.js';
import { MAGIAH, addCheck, autoVerdict, newCheck, setMagiah, setSofer } from './checklog.js';
import { renderPdf } from './docrender.js';
import { attention, owes, clockMs, dropWorkSessions, durText, endSession, isRunning, isWriting, partsMs, pauseSession, resumeSession, sessionMs, settleSession, startSession, workMs, writtenMs } from './session.js';
import { byLevel, findingText, letterName } from './checktext.js';
import { checkHelp, dir, LANGS, lang, localItem, localTheme, safety, setLang, soferTip, stopText, t } from './i18n.js';

// номер версии один на всё: package.json; сюда его подставляет сборка (npm run build)
const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
// номер релиза на GitHub (общий с программой для компьютера) — подставляется при сборке из файла VERSION
const RELEASE = typeof __RELEASE__ !== 'undefined' ? __RELEASE__ : '';
const REPO = 'TeacherRG/Helper-soifer';
let setPage = null; // подстраница настроек: 'help' | 'about'
let S = load();
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let tab = 'home';
let studyDay = null;
let studyTok = 0;
let workFilter = 'active';
let workPage = null; // открытая страница работы (id)
let workQuery = '';
let checkOpen = false; // открыт экран «Проверка по фото»
const chk = { avail: null, setup: null, outbox: 0, busy: false, stage: '', res: null, error: '', cov: null, own: 0, what: '', amud: '', msg: '', learned: new Set(), addedAll: false, queue: [], log: [], draining: false, setupList: [], full: null, verdict: null };
let workMode = localStorage.getItem('sofer_day_wmode') === 'cal' ? 'cal' : 'list';
let calMonth = null; // 'YYYY-MM'
let calDay = null; // выбранный день календаря
let photoSum = {}; // { workId: { n, first, last } }
const refreshPhotos = async () => (photoSum = await photoSummary());
let statPeriod = 'week';
let statFrom = null, statTo = null; // свой период статистики
let studyMode = localStorage.getItem('sofer_day_mode') === 'letter' ? 'letter' : 'keset';
let letterDay = null;
const URL_LANG = (() => {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    return ['ru', 'he', 'en'].includes(q) ? q : '';
  } catch {
    return '';
  }
})();
const HE_TITLE = 'חדר הסופר'; // в шапке, шрифтом СТаМ (Stam Ashkenaz CLM, www/fonts/)
const APK_URL = 'https://github.com/TeacherRG/Helper-soifer/releases/latest/download/sofer-day.apk';
const NAVIGATOR_URL = 'https://teacherrg.github.io/Helper-soifer/stam/'; // поиск разборов по букве и виду дефекта
const RELEASES_URL = 'https://github.com/TeacherRG/Helper-soifer/releases/latest';
const TABS = [['home', '🏠'], ['day', '☀️'], ['works', '✍️'], ['tools', '🧰'], ['settings', '⚙️']];
/** экраны без своей кнопки внизу: какая кнопка подсвечена */
const TAB_OF = { store: 'home', study: 'tools', stats: 'tools', gaps: 'tools', light: 'tools' };

// --- язык ------------------------------------------------------------------------------------
/** тёмная/светлая тема: 'auto' следует настройке телефона */
function applyTheme() {
  const v = S.settings.theme ?? 'auto';
  const dark = v === 'dark' || (v === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (v === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#120D09' : '#352719');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());
/** Израиль или заграница: выбрано вручную, иначе по городу и часовому поясу телефона */
function inIsrael() {
  const v = S.settings.land;
  if (v === 'il') return true;
  if (v === 'abroad') return false;
  const c = cityById(S.settings.city);
  if (c) return !!c.il;
  try {
    return ['Asia/Jerusalem', 'Asia/Tel_Aviv'].includes(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return false;
  }
}
function applyCalendar() {
  setCalendar({ israel: inIsrael(), cholOff: !!S.settings.cholOff });
}
/** кнопка языка в шапке: «🌐» и меню из трёх языков (то же, что Настройки → «Вид и язык») */
function langMenu() {
  const cur = lang();
  return `<details class="hdr-lang" data-notr><summary aria-label="${esc(t('set.lang'))}: ${esc(LANGS[cur]?.name ?? cur)}" title="${esc(t('set.lang'))}">🌐</summary><div class="lmenu" role="menu">${Object.entries(LANGS)
    .map(([id, l]) => `<button role="menuitemradio" aria-checked="${id === cur}" class="${id === cur ? 'on' : ''}" data-hlang="${id}" lang="${id}">${esc(l.name)}</button>`)
    .join('')}</div></details>`;
}
function applyLang() {
  applyTheme();
  applyFont();
  applyCalendar();
  setLang(S.settings.lang || URL_LANG); // язык из ссылки (?lang=he) — пока софер не выбрал свой в настройках
  setDateLang(LANGS[lang()].locale);
  document.documentElement.lang = lang();
  document.documentElement.dir = dir();
  document.title = lang() === 'he' ? HE_TITLE : `${t('app.title')} · ${HE_TITLE}`;
  const canon = document.getElementById('canonical');
  if (canon && URL_LANG) canon.href = `${canon.href.split('?')[0]}?lang=${URL_LANG}`; // своя каноническая у каждой языковой версии
  // название — кнопка «домой»; ивритская надпись — шрифтом СТаМ, видна всегда: из любой вкладки и подстраницы на главный экран
  $('header.top').innerHTML = `<h1 class="hdr-h"><button class="hdr-home" data-act="home" aria-label="${esc(t('tab.home'))}">${lang() === 'he' ? `<span class="ttl stam">${HE_TITLE}</span>` : `<span class="ttl">${esc(t('app.title'))}</span><span class="he">${HE_TITLE}</span>`}</button></h1>${langMenu()}<button class="hdr-help" data-act="help" aria-label="${esc(t('help.title'))}">?</button>`;
  $('nav.tabs').innerHTML = TABS.map(([id, ic]) => `<button data-tab="${id}" class="${(TAB_OF[tab] ?? tab) === id ? 'on' : ''}"><span>${ic}</span>${esc(t(`tab.${id}`))}</button>`).join('');
  setupChannels(t).catch(() => {});
}

// --- работы: подписи -------------------------------------------------------------------------
const kindName = (id) => t(`kind.${id}`);
const sizeText = (k, s) => (k.unit === 'cm' ? `${s} ${t('unit.cm')}` : t(`tef.${s}`));
const TEF_KINDS = ['rosh', 'yad', 'pair'];
const sizeLabel = (w) => (w.kind === 'tefillin' && ['rosh', 'yad', 'pair'].includes(w.size) ? t(`tef.${w.size}`) : w.size);
const workLabel = (w) => `${kindName(w.kind)}${w.size ? ` ${sizeLabel(w)}` : ''} ${t('num')}${w.num}${w.title ? ` — ${w.title}` : ''}`;

// --- сохранение и расписание -----------------------------------------------------------------
const notifText = () => ({
  breakTitle: t('n.break.title'),
  breakBody: (k) => {
    const th = localTheme(themeAhead(S.health, k, S.program));
    return t('n.break.body', { theme: `${th.icon} ${th.name}` });
  },
  studyTitle: t('n.study.title'), studyBody: t('n.study.body'),
  microTitle: t('n.micro.title'), microBody: t('n.micro.body'),
  dueTitle: t('n.due.title'),
  dueBody: (w, which) => t(`n.due.${which}`, { what: workLabel(w) }),
  recheckTitle: t('n.recheck.title'),
  recheckBody: (w, which) => t(`n.recheck.${which}`, { what: workLabel(w), client: w.client || w.buyer || '—' }),
  elulTitle: t('n.elul.title'),
  elulBody: (n, which) => t(`n.elul.${which}`, { n }),
});
let timer = null;
function commit(resched = false) {
  save(S);
  if (resched) {
    clearTimeout(timer);
    timer = setTimeout(() => reschedule(S, notifText(), studyReminderDay(S.studyStart)), 300); // после конца курса — без напоминаний
  }
}
const today = () => todayISO();
const isDone = (b) => !b.skipped;
const doneToday = () => (S.breaks[today()] ?? []).filter(isDone);

// --- диалог ----------------------------------------------------------------------------------
function dialog(html, onReady) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" class="dlg">${html}</form>`;
  return new Promise((resolve) => {
    const form = $('form', d);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      resolve({ v: e.submitter?.value ?? 'ok', form });
      d.close();
    });
    d.addEventListener('cancel', () => resolve({ v: 'cancel', form }), { once: true });
    d.showModal();
    onReady?.(form);
  });
}
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 2600);
}
const btns = (ok, okLabel, extra = '') =>
  `<div class="row end">${extra}<button value="cancel" class="ghost" formnovalidate>${esc(t('cancel'))}</button><button value="ok" class="primary">${esc(okLabel ?? ok)}</button></div>`;

// --- «Назад» ---------------------------------------------------------------------------------
// Системная кнопка Android и кнопка «Назад» браузера делают то же, что кнопки «←» и «✕» на экране.
// В истории страницы лежит одна запись-страж, пока есть куда возвращаться; на «Главной» её нет,
// и «Назад» выходит из приложения.
/** что сделает «Назад» сейчас; null — возвращаться некуда */
function backAction() {
  const dlg = $('#dlg');
  if (dlg?.open) return () => { dlg.dispatchEvent(new Event('cancel')); dlg.close(); };
  if ($('#scan')) return closeScan;
  const lampEl = $('#lamp');
  if (lampEl && !lampEl.hidden) return lampClose;
  if (onb) return null; // знакомство закрывается только своими кнопками
  if (br) return () => $('#break [data-act="br-close"]')?.click();
  if (tab === 'works' && checkOpen) return () => { checkOpen = false; render(); };
  if (tab === 'works' && workPage) return () => { workPage = null; render(); window.scrollTo(0, 0); };
  if (tab === 'settings' && setPage) return () => { setPage = null; render(); window.scrollTo(0, 0); };
  if (TAB_OF[tab]) return () => go(TAB_OF[tab]);
  if (tab !== 'home') return () => go('home');
  return null;
}
let backArmed = false;
let backSkip = 0;
function syncBack() {
  if (backSkip) return; // запись-страж ещё снимается — сверимся, когда браузер закончит
  const can = !!backAction();
  if (can && !backArmed) {
    history.pushState({ soferBack: 1 }, '');
    backArmed = true;
  } else if (!can && backArmed) {
    backArmed = false;
    backSkip++;
    history.back();
  }
}
window.addEventListener('popstate', () => {
  if (backSkip) {
    backSkip--;
    return syncBack();
  }
  if (!backArmed) return;
  backArmed = false;
  backAction()?.();
  syncBack();
});
// экраны и окна открываются из многих мест — состояние сверяется после каждого действия
for (const ev of ['click', 'change', 'close', 'visibilitychange']) document.addEventListener(ev, () => setTimeout(syncBack, 0), true);
setInterval(syncBack, 1000);

// --- вкладки ---------------------------------------------------------------------------------
function go(name) {
  if (tab === 'light' && name !== 'light') light.stop(); // датчик освещённости нужен только на своём экране
  tab = name;
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === (TAB_OF[name] ?? name)));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const main = $('#main');
  if (tab === 'home') {
    main.innerHTML = viewHome();
    hydrate(main);
  }
  else if (tab === 'store') main.innerHTML = viewStore();
  else if (tab === 'tools') main.innerHTML = viewTools();
  else if (tab === 'gaps') {
    main.innerHTML = `<div class="row"><button class="ghost" data-tab="tools">${esc(t('gp.back'))}</button></div><section class="card head"><h2>${esc(t('gp.title'))}</h2></section>${revachim.view(t, esc)}`;
    revachim.mount(main, { t, toast, rerender: () => tab === 'gaps' && render() });
  }
  else if (tab === 'light') {
    main.innerHTML = `<div class="row"><button class="ghost" data-tab="tools">${esc(t('gp.back'))}</button></div><section class="card head"><h2>${esc(t('lx.title'))}</h2></section>${light.view(t, esc)}`;
    light.mount(main, { t, esc, rerender: () => tab === 'light' && render() });
  }
  else if (tab === 'day') {
    main.innerHTML = viewDay();
    hydrate(main);
    fillDayAsync();
  } else if (tab === 'works') {
    main.innerHTML = viewWorks();
    if (checkOpen) fillCheck();
    else if (workPage) fillWorkPage(workPage);
    hydrate(main);
  } else if (tab === 'study') {
    main.innerHTML = `<p class="muted center">${esc(t('study.loading'))}</p>`;
    // быстрое листание дней: на экран попадает только последний запрошенный день
    const tok = ++studyTok;
    viewStudy()
      .then((h) => tab === 'study' && tok === studyTok && (main.innerHTML = h))
      .catch(() => tab === 'study' && tok === studyTok && (main.innerHTML = `<section class="card warn"><p>${esc(t('study.offlineLong'))}</p><button data-act="retry">${esc(t('retry'))}</button></section>`));
  } else if (tab === 'stats') main.innerHTML = viewStats();
  else {
    if (setPage === 'help') return void (main.innerHTML = viewHelp());
    if (setPage === 'project') return void (main.innerHTML = viewProject());
    if (setPage === 'about') {
      main.innerHTML = viewAbout();
      return void checkUpdate(false);
    }
    main.innerHTML = viewSettings();
    photoCount().then((n) => n && $('#photos-note') && ($('#photos-note').textContent = t('set.photosNote', { n })));
  }
}

// --- главный экран: текущая задача, перерыв, срочное, быстрые действия -------------------------
/** полосы-напоминания над экраном: канун Шабата, новая версия, установка приложения, давний архив */
function strips(iso) {
  return `${erevStrip(iso)}
    ${native && localStorage.getItem('sofer_day_upd') ? `<section class="dl-strip"><span>🔄 ${esc(t('about.newVer', { v: localStorage.getItem('sofer_day_upd') }))}</span><button class="primary small" data-act="about">${esc(t('about.open'))}</button></section>` : ''}
    ${!native && !localStorage.getItem('sofer_day_dl_hide') ? `<section class="dl-strip"><span>📲 ${esc(t('dl.short'))}</span><button class="primary small" data-act="dl-show">${esc(t('dl.get'))}</button><button class="ghost small" data-act="dl-hide" aria-label="${esc(t('dl.hide'))}">✕</button></section>` : ''}
    ${archiveDue() ? `<section class="dl-strip warn"><span>💾 ${esc(S.lastArchive ? t('day.archiveOld', { n: Math.floor((Date.now() - S.lastArchive) / 864e5) }) : t('day.archiveNone'))}</span><button class="primary small" data-act="archive">${esc(t('day.archiveBtn'))}</button></section>` : ''}`;
}
// Пришло время перерыва, а страница открыта: вместо окна на весь экран — полоса. Софер может дописывать слово
// или Имя, поэтому начинает перерыв он сам.
let dueNow = null; // { kind: 'break' | 'micro', at }
function dueStrip() {
  if (!dueNow || br) return '';
  if (Date.now() - dueNow.at > 20 * 60000) { dueNow = null; return ''; }
  return `<section class="dl-strip due"><span>⏱ ${esc(t(dueNow.kind === 'micro' ? 'due.micro' : 'due.break'))}</span><button class="primary small" data-act="due-start">${esc(t('due.start'))}</button><button class="ghost small" data-act="due-later">${esc(t('due.later'))}</button></section>`;
}
/** состояние дня одной строкой: рабочий день, выходной, Шабат, день закончен */
function dayStateLine(iso, day, rest) {
  if (rest) return t('day.rest', { what: t(`rest.${rest}`) });
  if (day.off) return t('hs.off');
  if (day.endedAt) return t('hs.done', { time: clock(day.endedAt) });
  const from = at(iso, toMin(S.settings.start)).getTime(); // часы рабочего дня из настроек; конец — с учётом кануна Шабата
  const to = dayEnd(S, iso);
  const now = Date.now();
  return now < from ? t('hs.before', { time: clock(from) }) : now >= to ? t('hs.after', { time: clock(to) }) : t('hs.work', { time: clock(to) });
}
function planCard(iso) {
  const p = planFor(S, iso);
  if (!p) return '';
  return `<section class="card plan"><div class="card-h"><h3>${esc(t('plan.today'))}</h3><span class="muted small">${esc(t('plan.from', { date: shortDate(at(p.from, 12).getTime()) }))}</span></div>
    <p class="pre">${esc(p.text)}</p><div class="row"><button class="small" data-act="plan-done">✓ ${esc(t('plan.done'))}</button></div></section>`;
}
/** ближайший перерыв: время, сколько осталось и полоса от прошлого перерыва (или начала письма) до следующего */
function breakStrip(iso, day, rest) {
  if (!S.settings.breaksOn || rest || day.off || day.endedAt) return '';
  const nb = nextBreak(S);
  if (!nb) {
    const waiting = S.settings.breaksBy === 'session' && dayEnd(S, iso) > Date.now();
    return !isRunning(S) && (waiting || day.pausedAt) ? `<section class="card brk"><p class="muted">⏱ ${esc(t(S.session ? 'hb.paused' : 'hb.wait'))}</p></section>` : '';
  }
  const now = Date.now();
  const prev = Math.max(...breakTimes(S, iso).filter((x) => x <= now), day.startedAt ?? 0, nb - S.settings.interval * 60000);
  const pct = Math.max(0, Math.min(100, Math.round((100 * (now - prev)) / Math.max(1, nb - prev))));
  return `<section class="card brk" data-tab="day">
    <div class="brk-h"><span>⏱ ${esc(t('hb.next'))}</span><b>${clock(nb)}</b><small id="nb-in" data-nb="${nb}">${esc(t('day.inMin', { min: Math.max(1, Math.round((nb - now) / 60000)) }))}</small></div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div></section>`;
}
function quickActions() {
  const fresh = portal.data ? newRequests(portal.data.requests).length : 0;
  const q = (attr, ic, name, note = '') => `<button class="quick ${note ? 'hot' : ''}" ${attr}><span class="tile-ic">${ic}</span><b>${esc(name)}</b>${note ? `<small>${esc(note)}</small>` : ''}</button>`;
  return `<section class="card"><h3>${esc(t('q.title'))}</h3><div class="quicks">
    ${q('data-act="start-mezuzah"', '✍️', t('q.mezuzah'))}
    ${q('data-act="new-work"', '➕', t('q.work'))}
    ${q('data-act="chk-open"', '🔍', t('q.check'))}
    ${q('data-tab="works"', '🗂', t('q.works'))}
    ${q('data-tab="store"', '🏪', t('q.store'), fresh ? t('q.reqs', { n: fresh }) : '')}
    ${q('data-act="day-report"', '📋', t('q.report'))}
  </div></section>`;
}
function viewHome() {
  const iso = today();
  const day = S.days[iso] ?? {};
  const rest = restReason(iso);
  return `<section class="card head compact"><b>${esc(civilDate(iso))}</b><span class="he-date">${esc(jewishDate(iso))}</span><span class="day-state">${esc(dayStateLine(iso, day, rest))}</span></section>
    ${strips(iso)}${dueStrip()}${planCard(iso)}
    ${dayWorkCard(iso, rest, day)}
    ${breakStrip(iso, day, rest)}
    ${dayAttentionCard(iso)}
    ${quickActions()}`;
}
function viewStore() {
  return `<h2 class="pg-h">🏪 ${esc(t('home.store'))}</h2>${dayPortalCard()}`;
}
function viewTools() {
  const row = (attr, ic, name, sub) => `<button class="tool" ${attr}><span class="tile-ic">${ic}</span><span><b>${esc(name)}</b><small>${esc(sub)}</small></span></button>`;
  return `<h2 class="pg-h">🧰 ${esc(t('home.tools'))}</h2>
    <div class="tools">
      ${row('data-act="chk-open"', '🔍', t('tools.check'), t('tools.checkSub'))}
      ${row('data-tab="gaps"', '📏', t('gp.open').replace(/^\P{L}+/u, ''), t('tools.gapsSub'))}
      ${row('data-act="lamp"', '💡', t('tools.lamp'), t('tools.lampSub'))}
      ${row('data-tab="light"', '🔆', t('tools.light'), t('tools.lightSub'))}
      <a class="tool" href="${NAVIGATOR_URL}" target="_blank" rel="noopener"><span class="tile-ic">א</span><span><b>${esc(t('tools.forum'))}</b><small>${esc(t('tools.forumSub'))}</small></span></a>
      ${row('data-tab="study"', '📖', t('tab.study'), t('tools.studySub'))}
      ${row('data-tab="stats"', '📊', t('tab.stats'), t('tools.statsSub'))}
      ${row('data-act="scan"', '📷', t('qr.scan').replace(/^\P{L}+/u, ''), t('tools.scanSub'))}
      ${row('data-act="qr-sheet"', '🏷', t('qr.sheet').replace(/^\P{L}+/u, ''), t('tools.sheetSub'))}
    </div>`;
}
// «Светящийся экран»: белый экран на всё окно — положить пергамент и посмотреть на просвет
const lamp = { lock: null, warm: false };
function lampOpen() {
  let el = $('#lamp');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lamp';
    document.body.append(el);
  }
  el.className = lamp.warm ? 'warm' : '';
  el.innerHTML = `<div class="lamp-bar"><button data-act="lamp-close">✕ ${esc(t('rv.close'))}</button><button data-act="lamp-tone">${esc(t('lamp.tone'))}</button></div><p class="lamp-hint">${esc(t('lamp.hint'))}</p>`;
  el.hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
  navigator.wakeLock?.request('screen').then((l) => (lamp.lock = l)).catch(() => {});
  setTimeout(() => $('#lamp .lamp-hint')?.remove(), 6000);
}
function lampTone() {
  lamp.warm = !lamp.warm;
  $('#lamp').className = lamp.warm ? 'warm' : '';
}
function lampClose() {
  const el = $('#lamp');
  if (el) el.hidden = true;
  lamp.lock?.release().catch(() => {});
  lamp.lock = null;
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

// --- «День» ----------------------------------------------------------------------------------
const inRange = (ts, from, to) => ts && ts >= from && ts < to;
function stageEvents(from, to) {
  const c = Object.fromEntries(STAGES.map((st) => [st.id, 0]));
  for (const w of S.works) for (const st of STAGES) if (inRange(w.stages?.[st.id], from, to)) c[st.id]++;
  return c;
}
const money = (n) => (Math.round(n * 100) / 100).toLocaleString(LANGS[lang()]?.locale);
const byUpdated = (a, b) => (b.updated ?? 0) - (a.updated ?? 0);
function thumb(w, cls = 'thumb') {
  const ps = photoSum[w.id];
  return ps ? `<span class="${cls}"><img data-photo="${ps.last}" alt=""></span>` : `<span class="${cls} none">${esc(kindName(w.kind).slice(0, 1))}</span>`;
}
// напомнить об архиве: есть работы, и архива не было 14 дней (или ни разу — через неделю в приложении)
function archiveDue() {
  if (!S.works.length) return false;
  if (S.lastArchive) return Date.now() - S.lastArchive > 14 * 864e5;
  return S.firstDay && S.firstDay <= addDays(today(), -7);
}
let archiving = false;
async function saveArchive() {
  if (archiving) return;
  archiving = true;
  toast(t('set.archiving'));
  try {
    const { bytes, photos } = await buildArchive(S);
    const ok = await shareArchive(bytes, archiveName(today()), t('set.archive'));
    if (ok) {
      S.lastArchive = Date.now();
      commit();
      toast(t('set.archiveDone', { n: photos, mb: (bytes.length / 1048576).toFixed(1) }));
      render();
    }
  } catch {
    toast(t('set.archiveErr'));
  } finally {
    archiving = false;
  }
}
async function loadArchive(file) {
  let a;
  try {
    a = await readArchive(file);
  } catch {
    return toast(t('set.archiveBad'));
  }
  const c = await dialog(`<h3>${esc(t('set.archiveLoad'))}</h3><p>${esc(t('set.archiveQ', { date: a.created ? shortDate(a.created) : '—', w: a.state.works.length, p: a.photos.length }))}</p><div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary">${esc(t('set.restore'))}</button></div>`);
  if (c.v !== 'ok') return;
  try {
    await applyArchivePhotos(a.photos);
  } catch {
    return toast(t('set.archiveErr'));
  }
  S = a.state;
  S.lastArchive = a.created ?? Date.now();
  workPage = null;
  await refreshPhotos();
  applyLang();
  commit(true);
  toast(t('set.archiveRestored', { w: S.works.length, p: a.photos.length }));
  render();
}
// --- календарь: канун Шабата и Йом Това -------------------------------------------------------
const cityName = (c) => c?.[lang()] ?? c?.ru ?? '';
function erevStrip(iso) {
  if (restReason(iso)) return '';
  const chol = isCholHamoed(iso) ? `<section class="dl-strip"><span>🌿 ${esc(t('cal.chol'))}</span></section>` : '';
  if (!isErev(iso)) return chol;
  const c = cityById(S.settings.city);
  const cl = c ? candles(iso, c) : null;
  const what = t(new Date(at(iso, 12)).getDay() === 5 ? 'cal.erevShabbat' : 'cal.erevYt');
  const line = cl !== null && cl !== undefined
    ? t('cal.candlesLine', { what, city: cityName(c), time: clock(cl), end: clock(dayEnd(S, iso)) })
    : t('cal.erevFixed', { what, end: clock(dayEnd(S, iso)) });
  return chol + `<section class="dl-strip erev"><span>🕯 ${esc(line)}</span>${c ? '' : `<button class="ghost small" data-sec="calendar">${esc(t('cal.pickCity'))}</button>`}</section>`;
}

// --- чек-лист перед письмом ------------------------------------------------------------------
const CHECK_IDS = ['hands', 'tikkun', 'klaf', 'ink', 'lishma', 'shem', 'mikveh'];
const LISHMA = { mezuzah: 'מזוזה', tefillin: 'תפילין', megillah: 'מגילת אסתר', sefer: 'ספר תורה' };
function checklistItems() {
  const off = new Set(S.checklist.off ?? []);
  return [...CHECK_IDS.filter((id) => !off.has(id)).map((id) => ({ id, text: t(`chk.${id}`), note: t(`chk.${id}.note`) })), ...(S.checklist.custom ?? [])];
}
function lishmaLines() {
  const kinds = [...new Set(S.works.filter((w) => !w.stages.checked && !w.stages.given && !w.stages.sold).map((w) => w.kind).filter((k) => LISHMA[k]))];
  return (kinds.length ? kinds : ['tefillin', 'mezuzah']).map((k) => `הריני כותב לשם קדושת ${LISHMA[k]}`);
}
async function openChecklist() {
  const items = checklistItems();
  if (!items.length) return;
  const iso = today();
  const prev = new Set(S.days[iso]?.check?.ids ?? []);
  const r = await dialog(`<h3>📋 ${esc(t('chk.title'))}</h3>
    <ul class="chk">${items.map((it) => `<li><label><input type="checkbox" name="c" value="${esc(it.id)}" ${prev.has(it.id) ? 'checked' : ''}><span><b>${esc(it.text)}</b>${it.note ? `<small>${esc(it.note)}</small>` : ''}
      ${it.id === 'lishma' ? lishmaLines().map((x) => `<q class="heq" dir="rtl" lang="he">${x}</q>`).join('') : ''}
      ${it.id === 'shem' ? '<q class="heq" dir="rtl" lang="he">הריני כותב לשם קדושת השם</q>' : ''}</span></label></li>`).join('')}</ul>
    <p class="muted small">${esc(t('chk.rabbi'))}</p>
    <div class="row end"><button value="skip" class="ghost" formnovalidate>${esc(t('chk.skip'))}</button><button value="ok" class="primary">${esc(t('chk.ready'))}</button></div>`);
  if (r.v !== 'ok') return;
  const ids = [...r.form.querySelectorAll('input[name=c]:checked')].map((x) => x.value);
  (S.days[iso] ??= {}).check = { at: Date.now(), ids, n: ids.length, of: items.length };
  commit();
  toast(ids.length === items.length ? t('chk.allOk') : t('chk.partial', { n: items.length - ids.length }));
}
async function checklistAdd() {
  const inp = $('#chk-new');
  const text = inp?.value.trim();
  if (!text) return inp?.focus();
  (S.checklist.custom ??= []).push({ id: `u${Date.now().toString(36)}`, text });
  commit();
  render();
  toast(t('saved'));
}

function viewDay() {
  const iso = today();
  const rest = restReason(iso);
  const day = S.days[iso] ?? {};
  const times = breakTimes(S, iso);
  const nb = nextBreak(S);
  const done = doneToday();
  const sess = sessionFor(S.health, S.program);
  const nextTh = localTheme(sess.theme);
  const byTheme = Object.fromEntries(BREAK_THEMES.map((th) => [th.id, done.filter((b) => b.theme === th.id).length]));
  // состояние перерывов отдельно от темы следующего занятия
  let state;
  const planned = S.settings.breaksOn && !rest && !day.off && nb;
  const waiting = S.settings.breaksBy === 'session' && dayEnd(S, iso) > Date.now() && !day.endedAt; // ждём начала письма
  if (!S.settings.breaksOn) state = `<p class="muted">${esc(t('day.breaksOff'))}</p>`;
  else if (rest) state = `<p class="big">${esc(t('day.rest', { what: t(`rest.${rest}`) }))}</p>`;
  else if (day.off) state = `<p class="big">${esc(t('day.off'))}</p>`;
  else if (!nb && !isRunning(S) && (waiting || day.pausedAt)) state = `<p class="big">${esc(t(S.session ? 'day.breaksPaused' : 'day.breaksWait'))}</p>`;
  else if (nb)
    state = `<div class="nextbr"><small>${esc(t('day.nextBreak'))}</small><b>${clock(nb)}</b><span id="nb-in" data-nb="${nb}">${esc(t('day.inMin', { min: Math.max(1, Math.round((nb - Date.now()) / 60000)) }))}</span></div>
      <p class="muted">${esc(t('day.every', { n: S.settings.interval, from: day.startedAt ? clock(day.startedAt) : S.settings.start, to: day.endedAt ? clock(day.endedAt) : clock(dayEnd(S, iso)) }))}</p>`;
  else state = `<p class="big">${esc(t('day.noMore'))}</p>`;
  const mFrom = at(iso.slice(0, 8) + '01', 0).getTime();
  const mEv = stageEvents(mFrom, Date.now() + 1);
  const mBreaks = Object.entries(S.breaks).filter(([d]) => d >= iso.slice(0, 8) + '01').reduce((n, [, a]) => n + a.filter(isDone).length, 0);
  const mWritten = writtenMs(S, mFrom, Date.now() + 1);
  return `
    <section class="card head compact">
      <b>${esc(civilDate(iso))}</b><span class="he-date">${esc(jewishDate(iso))}</span>
    </section>
    <div id="warn"></div>
    ${strips(iso)}${dueStrip()}${planCard(iso)}
    ${dayWorkCard(iso, rest, day)}
    <section class="card health">
      <div class="card-h"><h3>⏱ ${esc(t('day.health'))}</h3><span class="muted small">${esc(t('day.breaksDone', { n: done.length }))}${times.length ? ` / ${times.length}` : ''}</span></div>
      ${state}
      <p class="next-th" style="--c:${nextTh.color}">${esc(t(planned || day.pausedAt || waiting ? 'day.nextTheme' : 'day.nextThemeLater', { n: sess.number }))} <b>${nextTh.icon} ${esc(nextTh.name)}</b></p>
      <div class="themes">${programThemes(S.program).map((th) => {
        const L = localTheme(th);
        return `<span class="th ${byTheme[th.id] ? 'on' : ''}" style="--c:${th.color}" title="${esc(L.name)}">${th.icon}<small>${esc(L.short)}</small>${byTheme[th.id] ? `<i>${byTheme[th.id] > 1 ? byTheme[th.id] : '✓'}</i>` : ''}</span>`;
      }).join('')}</div>
      <p class="muted small">👁 ${esc(t('day.eyeTip'))}${S.micro[iso] ? ` · ${esc(t('day.micro', { n: S.micro[iso] }))}` : ''}</p>
      <div class="row">
        <button class="primary" data-act="break">${esc(t('day.breakNow'))}</button>
        <button data-act="micro">${esc(t('day.microBtn'))}</button>
      </div>
    </section>
    ${dayJournalCard(iso, day)}
    <section class="card" data-go="study">
      <h3>📖 ${esc(t('day.study'))}</h3>
      <div id="study-sum"><p class="muted">…</p></div>
    </section>
    <section class="card month">
      <div class="card-h"><h3>📊 ${esc(t('day.month'))}</h3><button class="link" data-act="stats-month">${esc(t('day.openStats'))}</button></div>
      <div class="mrow"><div><b>${mEv.started}</b><span>${esc(t('day.mStarted'))}</span></div><div><b>${mEv.checked}</b><span>${esc(t('day.mDone'))}</span></div><div><b>${mBreaks}</b><span>${esc(t('day.mBreaks'))}</span></div></div>
      ${mWritten >= 60000 ? `<p class="muted small center">✍️ ${esc(t('day.mWritten', { time: dur(mWritten) }))}</p>` : ''}
    </section>`;
}

// --- «Моя работа» на главном экране и рабочая сессия -----------------------------------------
const dur = (ms) => durText(ms, t('unit.h'), t('prog.min'));
const sessWork = () => (S.session ? S.works.find((w) => w.id === S.session.workId) ?? null : null);
/** работы, которые ещё пишутся: сначала та, над которой работали последней */
function writingWorks() {
  const last = {};
  for (const r of S.sessions) last[r.workId] = Math.max(last[r.workId] ?? 0, r.end);
  return S.works.filter(isWriting).sort((a, b) => (last[b.id] ?? b.updated ?? 0) - (last[a.id] ?? a.updated ?? 0));
}
const startRow = (primary) => `<div class="row starts">
    <button class="${primary ? 'primary big' : ''}" data-act="start-mezuzah">${esc(t('w.startMezuzah'))}</button>
    <button data-act="start-tefillin">${esc(t('w.startTefillin'))}</button>
    <button data-act="new-work">${esc(t('w.other'))}</button>
  </div>`;
function checklistLine(day) {
  if (S.settings.checkOn === false && !day.check) return '';
  return `<p class="chk-line">${day.check ? `✅ ${esc(t('chk.doneAt', { time: clock(day.check.at), n: day.check.n, m: day.check.of }))} <button class="link" data-act="checklist">${esc(t('chk.again'))}</button>` : `<button class="link" data-act="checklist">📋 ${esc(t('chk.title'))} →</button>`}</p>`;
}
function workHead(w, sub) {
  const st = prodOf(w);
  return `<div class="work-h cur" data-open="${w.id}">${thumb(w, 'thumb big')}<span class="wl-t"><b>${esc(workLabel(w))}</b><small>${esc(sub)}</small></span><em style="--c:${st.color}">${esc(t(`prod.${st.id}`))}</em></div>`;
}
const otherWorks = (list) => `<ul class="wlist">${list.map((w) => `<li>${thumb(w)}<span class="wl-t" data-open="${w.id}"><b>${esc(workLabel(w))}</b></span><button class="small" data-sess="${w.id}">${esc(t('ses.write'))}</button></li>`).join('')}</ul>`;
function dayWorkCard(iso, rest, day) {
  const from = at(iso, 0).getTime();
  const todayMs = writtenMs(S, from, from + 864e5);
  const todayLine = todayMs >= 60000 ? `<p class="muted small">${esc(t('ses.today', { time: dur(todayMs) }))}</p>` : '';
  const cur = sessWork();
  if (S.session && cur) {
    const run = isRunning(S);
    const others = writingWorks().filter((w) => w.id !== cur.id).slice(0, 2);
    return `<section class="card mywork ${run ? 'run' : 'paused'}">
      <h3>✍️ ${esc(t('ses.current'))}</h3>
      ${workHead(cur, t('ses.startedOn', { date: shortDate(cur.stages.started) }))}
      ${hasParts(cur) && S.session.part ? `<p class="part-now">${esc(t('part.now', { part: partLabel(S.session.part) }))} <button class="link" data-act="sess-part">${esc(t('part.change'))}</button></p>` : ''}
      <div class="sess-clock"><small>${esc(t(run ? 'ses.writing' : 'ses.paused'))}</small><b id="sess-time">${clockMs(sessionMs(S))}</b>${workMs(S, cur.id) - sessionMs(S) >= 60000 ? `<span>${esc(t('ses.total', { time: dur(workMs(S, cur.id)) }))}</span>` : ''}</div>
      <button class="primary big wide" data-act="${run ? 'sess-pause' : 'sess-resume'}">${esc(t(run ? 'ses.pause' : 'ses.resume'))}</button>
      <div class="row acts">
        <label class="btn small">📷 ${esc(t('ses.photo'))}<input type="file" accept="image/*" capture="environment" data-sessphoto hidden></label>
        <button class="small" data-act="sess-note">📝 ${esc(t('ses.note'))}</button>
        <button class="small" data-act="sess-end">■ ${esc(t('ses.end'))}</button>
        <button class="small" data-act="sess-open">🗂 ${esc(t('ses.card'))}</button>
      </div>
      ${todayLine}${checklistLine(day)}
      <p class="day-links"><button class="link" data-act="day-end">${esc(t('day.end'))}</button></p>
      ${others.length ? `<p class="muted small">${esc(t('ses.switch'))}</p>${otherWorks(others)}` : ''}
    </section>`;
  }
  if (rest) return `<section class="card mywork"><h3>✍️ ${esc(t('ses.myDay'))}</h3><p class="big">${esc(t('day.rest', { what: t(`rest.${rest}`) }))}</p></section>`;
  if (day.off || day.endedAt)
    return `<section class="card mywork"><h3>✍️ ${esc(t('ses.myDay'))}</h3>
      <p class="big">${esc(t(day.off ? 'ses.dayOff' : 'ses.dayDone'))}</p>${todayLine}
      <div class="row"><button class="primary" data-act="day-on">${esc(t('ses.back'))}</button>${day.report ? `<button data-act="day-report">📋 ${esc(t('cl.report'))}</button>` : ''}</div></section>`;
  const mine = writingWorks();
  const dayLinks = `<p class="day-links"><button class="link" data-act="day-end">${esc(t('day.end'))}</button><button class="link" data-act="day-off">${esc(t('day.offBtn'))}</button></p>`;
  if (!mine.length)
    return `<section class="card mywork">
      <h3>✍️ ${esc(t('ses.myDay'))}</h3>
      <p class="muted">${esc(t('ses.nothing'))}</p>
      ${startRow(true)}${todayLine}${checklistLine(day)}${dayLinks}</section>`;
  const [w, ...more] = mine;
  return `<section class="card mywork">
    <h3>✍️ ${esc(t('ses.current'))}</h3>
    ${workHead(w, `${t('ses.startedOn', { date: shortDate(w.stages.started) })}${workMs(S, w.id) >= 60000 ? ` · ${t('ses.total', { time: dur(workMs(S, w.id)) })}` : ''}`)}
    <button class="primary big wide" data-sess="${w.id}">${esc(t('ses.resume'))}</button>
    ${more.length ? otherWorks(more.slice(0, 2)) : ''}
    ${more.length > 2 ? `<button class="link" data-filter="writing">${esc(t('day.allWorks', { n: mine.length }))} →</button>` : ''}
    <p class="muted small">${esc(t('ses.orNew'))}</p>
    ${startRow(false)}${todayLine}${checklistLine(day)}${dayLinks}</section>`;
}
// --- журнал дня, план и закрытие дня ---------------------------------------------------------
const reportRows = (s) => `<table class="kv">
    <tr><td>${esc(t('jr.written'))}</td><td>${esc(dur(s.ms))}</td></tr>
    <tr><td>${esc(t('jr.items'))}</td><td>${s.works}</td></tr>
    <tr><td>${esc(t('jr.breaks'))}</td><td>${esc(t('jr.breaksV', { n: s.done, s: s.skipped }))}</td></tr></table>`;
function sessionsList(s) {
  const name = (id) => { const w = S.works.find((x) => x.id === id); return w ? workLabel(w) : '—'; };
  const rows = s.sessions.map((r) => `<li><small>${clock(r.start)}–${clock(r.end)}</small> ${esc(name(r.workId))} · ${esc(dur(r.ms))}${r.part ? ` · ${esc(partLabel(r.part))}` : ''}${r.note ? ` — ${esc(r.note)}` : ''}</li>`);
  if (s.running) rows.push(`<li><small>${clock(S.session.start)}–…</small> ${esc(name(S.session.workId))} · ${esc(dur(sessionMs(S)))} · <b class="ok">${esc(t('jr.running'))}</b></li>`);
  return rows.length ? `<h4>${esc(t('jr.sessions'))}</h4><ul class="hist">${rows.join('')}</ul>` : `<p class="muted">${esc(t('jr.none'))}</p>`;
}
function dayJournalCard(iso, day) {
  const s = dayStats(S, iso);
  const past = pastDays(S, iso);
  return `<section class="card journal">
    <div class="card-h"><h3>📋 ${esc(t('jr.title'))}</h3>${day.endedAt ? `<span class="muted small">${esc(t('cl.closedAt', { time: clock(day.endedAt) }))}</span>` : ''}</div>
    ${reportRows(s)}
    ${sessionsList(s)}
    ${day.note ? `<h4>${esc(t('jr.note'))}</h4><p class="pre">${esc(day.note)}</p>` : ''}
    ${day.plan ? `<h4>${esc(t('jr.plan'))}</h4><p class="pre">${esc(day.plan)}</p>` : ''}
    <div class="row"><button data-act="day-note">📝 ${esc(t('jr.edit'))}</button>${day.endedAt || day.off ? '' : `<button data-act="day-end">${esc(t('day.end'))}</button>`}</div>
    ${past.length ? `<details><summary>${esc(t('jr.past'))}</summary><ul class="hist">${past.map((d) => `<li><small>${esc(shortDate(at(d.iso, 12).getTime()))}</small> ${esc(t('jr.pastRow', { time: dur(d.ms), n: d.works, b: d.done }))}${d.note ? `<br><span class="muted">${esc(d.note)}</span>` : ''}</li>`).join('')}</ul></details>` : ''}
  </section>`;
}
const noteFields = (day) => `<label>${esc(t('cl.note'))}<textarea name="note" rows="2">${esc(day.note ?? '')}</textarea></label>
     <label>${esc(t('cl.plan'))}<textarea name="plan" rows="2">${esc(day.plan ?? '')}</textarea></label>`;
async function dayNote() {
  const day = (S.days[today()] ??= {});
  const r = await dialog(`<h3>📝 ${esc(t('jr.edit'))}</h3>${noteFields(day)}${btns(t('save'))}`, (f) => f.note.focus());
  if (r.v !== 'ok') return;
  day.note = r.form.note.value.trim();
  day.plan = r.form.plan.value.trim();
  commit();
  toast(t('jr.saved'));
  render();
}
/**
 * «Закончить день»: итог (письмо, изделия, перерывы), идущая сессия, незаконченные дела, заметка и план на завтра.
 * Необязательные поля не мешают закрыть день. Отчёт сохраняется в S.days[день].report.
 */
async function closeDay() {
  const iso = today();
  const day = (S.days[iso] ??= {});
  const s = dayStats(S, iso);
  const cur = sessWork();
  const left = attention(S.works, iso, dayDiff, 7, 5);
  const why = (x) => (x.why === 'overdue' ? t('att.overdue', { n: x.days }) : x.why === 'due' ? (x.days ? t('att.due', { n: x.days }) : t('att.dueToday')) : t(`att.${x.why}`));
  const r = await dialog(
    `<h3>${esc(t('cl.title'))}</h3>
     <h4>${esc(t('cl.sum'))}</h4>${reportRows(s)}
     ${S.session && cur ? `<p class="warn-t">${esc(t('cl.session', { work: workLabel(cur), time: dur(sessionMs(S)) }))}</p>` : ''}
     <h4>${esc(t('cl.open'))}</h4>
     ${left.length ? `<ul class="hist">${left.map((x) => `<li>${esc(workLabel(x.work))} — ${esc(why(x))}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('cl.openNone'))}</p>`}
     ${noteFields(day)}
     ${btns(t('cl.ok'))}`,
  );
  if (r.v !== 'ok') return;
  closeSession('');
  delete day.pausedAt;
  day.endedAt = Date.now();
  day.note = r.form.note.value.trim();
  day.plan = r.form.plan.value.trim();
  day.report = dayReport(S, iso);
  commit(true);
  toast(t('cl.saved'));
  render();
}
async function showDayReport() {
  const iso = today();
  const day = S.days[iso] ?? {};
  const s = dayStats(S, iso);
  await dialog(`<h3>📋 ${esc(t('cl.report'))}</h3><p class="muted">${esc(civilDate(iso))}${day.endedAt ? ` · ${esc(t('cl.closedAt', { time: clock(day.endedAt) }))}` : ''}</p>
    ${reportRows(s)}${sessionsList(s)}
    ${day.note ? `<h4>${esc(t('jr.note'))}</h4><p class="pre">${esc(day.note)}</p>` : ''}${day.plan ? `<h4>${esc(t('jr.plan'))}</h4><p class="pre">${esc(day.plan)}</p>` : ''}
    <div class="row end"><button value="cancel" class="primary">${esc(t('hs.ok'))}</button></div>`);
}
function dayAttentionCard(iso) {
  const items = attention(S.works, iso, dayDiff);
  const all = S.works.filter((w) => !w.stages.sold).length;
  const why = (x) => (x.why === 'overdue' ? t('att.overdue', { n: x.days }) : x.why === 'due' ? (x.days ? t('att.due', { n: x.days }) : t('att.dueToday')) : t(`att.${x.why}`));
  return `<section class="card">
    <div class="card-h"><h3>📌 ${esc(t('att.title'))}</h3>${all ? `<button class="link" data-filter="active">${esc(t('day.allWorks', { n: all }))} →</button>` : ''}</div>
    ${items.length ? `<ul class="wlist">${items.map((x) => `<li data-open="${x.work.id}">${thumb(x.work)}<span class="wl-t"><b>${esc(workLabel(x.work))}</b><small class="${x.why === 'overdue' ? 'warn-t' : ''}">${esc(why(x))}</small></span></li>`).join('')}</ul>` : `<p class="muted">${esc(t('att.none'))}</p>`}
  </section>`;
}
// --- портал изделий: ключ софера, публикация работы, заявки покупателей --------------------
const portal = { data: null, err: '', busy: false };
const sameSite = () => location.origin === new URL(SITE_URL).origin;
/** ссылка на портал; ключ в адресе нужен только из приложения — в веб-версии портал видит его сам */
const portalLink = (q = {}) => {
  const u = new URL(SITE_URL);
  if (portalKey() && !sameSite() && !q.item) u.searchParams.set('key', portalKey());
  for (const [k, v] of Object.entries(q)) if (v) u.searchParams.set(k, v);
  u.searchParams.set('lang', document.documentElement.lang || 'ru'); // портал открывается на языке приложения
  return u.toString();
};
const ext = () => (sameSite() ? '' : 'target="_blank" rel="noopener"');
async function loadPortal(force = false) {
  if (!portalKey() || portal.busy) return;
  portal.busy = true;
  try {
    portal.data = await portalLoad(force);
    portal.err = '';
    portalReconcile();
    portalPhotoCatchUp();
  } catch (e) {
    portal.err = e.code === 'key' ? 'key' : 'net';
    if (e.code === 'key') portal.data = null;
  }
  portal.busy = false;
  if (!portal.err) portalDropSold(true);
  const typing = document.activeElement?.matches?.('input, textarea, select');
  if (!document.querySelector('dialog[open]') && !typing && !br && (tab === 'day' || tab === 'home' || tab === 'store' || tab === 'settings' || (tab === 'works' && workPage))) render();
}
/** ссылка на свою витрину (как у покупателя) — на языке приложения */
const storeLink = () => {
  const page = portal.data?.sofer?.page;
  if (!page) return '';
  const u = new URL(page);
  u.searchParams.set('lang', document.documentElement.lang || 'ru');
  return u.toString();
};
/** главный экран: витрина и кабинет в одно касание; без ключа — короткое приглашение подключиться */
function dayPortalCard() {
  if (!portalKey()) {
    return `<section class="card portal-card">
      <div class="card-h"><h3>🏪 ${esc(t('pt.title'))}</h3></div>
      <p class="muted">${esc(t('pt.dayOff'))}</p>
      <div class="row"><button class="primary" data-act="portal-setup">${esc(t('pt.setup'))}</button><a class="btn" href="${esc(portalLink())}" ${ext()}>${esc(t('pt.look'))}</a></div>
    </section>`;
  }
  const d = portal.data;
  const n = d?.items?.length ?? 0;
  return `<section class="card portal-card">
    <div class="card-h"><h3>🏪 ${esc(t('pt.title'))}</h3>${d ? `<span class="muted small">${esc(t('pt.dayOn', { n }))}</span>` : ''}</div>
    ${portal.err ? `<p class="warn-t">${esc(t(portal.err === 'key' ? 'pt.errKey' : 'pt.errNet'))}</p>` : `<p class="muted small">${esc(t('pt.dayHelp'))}</p>`}
    ${d?.stats ? `<p class="small ${d.stats.unanswered ? 'warn-t' : 'muted'}">${esc(t('pt.stats', { v: d.stats.views, r: d.stats.requests, u: d.stats.unanswered }))}</p>` : ''}
    <div class="row">
      ${storeLink() ? `<a class="btn primary" href="${esc(storeLink())}" ${ext()}>${esc(t('pt.store'))}</a>` : ''}
      ${d ? `<button data-act="portal-req">${esc(t('pt.reqBtn'))}${d.requests.length ? ` (${newRequests(d.requests).length || d.requests.length})` : ''}</button>` : ''}
    </div>
    ${portalAttention()}
  </section>`;
}
function portalAttention() {
  const reqs = portal.data?.requests ?? [];
  if (!reqs.length) return '';
  const fresh = newRequests(reqs).length;
  return `<p class="portal-line"><button class="link ${fresh ? 'hot' : ''}" data-act="portal-req">${esc(t(fresh ? 'pt.reqNew' : 'pt.reqAll', { n: fresh || reqs.length }))} →</button></p>`;
}
const contactHtml = (c) => {
  const s = String(c || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return `<a href="mailto:${esc(s)}">${esc(s)}</a>`;
  const tel = s.replace(/[^\d+]/g, '');
  return /^\+?\d{7,15}$/.test(tel) ? `<a href="tel:${esc(tel)}">${esc(s)}</a>` : esc(s);
};
async function portalRequests() {
  const reqs = portal.data?.requests ?? [];
  const fresh = new Set(newRequests(reqs).map((r) => r.id));
  markRequestsSeen(reqs);
  await dialog(`<h3>🏷 ${esc(t('pt.requests'))}</h3>
    ${reqs.length ? `<ul class="preq">${reqs.slice(0, 30).map((r) => `<li class="${fresh.has(r.id) ? 'new' : ''}"><b>${esc(r.buyer_name)}</b> · ${contactHtml(r.contact)}<small>${esc(shortDate(Date.parse(r.created_at) || Date.now()))} · ${esc(t('pt.reqItem', { title: r.item_title }))}</small>${r.comment ? `<q>${esc(r.comment)}</q>` : ''}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('pt.reqNone'))}</p>`}
    <div class="row end"><button value="ok" class="primary">${esc(t('close'))}</button></div>`);
  render();
}
function portalSettingsCard() {
  const d = portal.data;
  const links = `<p class="day-links"><a href="${esc(SITE_URL)}" ${ext()}>${esc(t('pt.asBuyer'))}</a><a href="${NAVIGATOR_URL}" ${ext()}>${esc(t('pt.nav'))}</a></p>`;
  if (!portalKey())
    return `<section class="card" id="portal">
      <h3>🏷 ${esc(t('pt.title'))}</h3>
      <p class="muted">${esc(t('pt.about'))}</p>
      <label>${esc(t('pt.keyLabel'))}<input id="pkey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(t('pt.keyPh'))}"></label>
      <div class="row"><button class="primary" data-act="portal-connect">${esc(t('pt.connect'))}</button></div>
      <p class="muted small">${esc(t('pt.noKeyHelp'))}</p>
      <div class="row"><span class="muted">${esc(t('pt.noKeyYet'))}</span><button data-act="portal-apply">${esc(t('pt.apply'))}</button></div><p class="small">🎁 ${esc(t('terms.offer'))} ${placesText()}</p>${links}
    </section>`;
  const state = d?.sofer ? `<p class="big">✅ ${esc(t('pt.connected', { name: d.sofer.name }))}</p><p class="muted">${esc(t('pt.items', { n: d.items.length }))}</p>`
    : portal.err ? `<p class="big warn-t">${esc(t(portal.err === 'key' ? 'pt.errKey' : 'pt.errNet'))}</p>` : `<p class="muted">${esc(t('pt.checking'))}</p>`;
  return `<section class="card" id="portal">
    <h3>🏷 ${esc(t('pt.title'))}</h3>
    ${state}
    ${d?.sofer?.page ? `<p class="muted small">${esc(t('pt.myPage'))}</p><p class="plink"><a href="${esc(d.sofer.page)}" ${ext()}>${esc(d.sofer.page)}</a> <button class="small" data-copy="${esc(d.sofer.page)}">${esc(t('pt.copy'))}</button></p>` : ''}
    <div class="row">
      ${d?.sofer ? `<a class="btn primary" href="${esc(storeLink())}" ${ext()}>${esc(t('pt.store'))}</a><button data-act="portal-req">${esc(t('pt.requests'))}${d.requests.length ? ` (${d.requests.length})` : ''}</button>` : ''}
      <button class="ghost" data-act="portal-disconnect">${esc(t('pt.disconnect'))}</button>
    </div>${d?.sofer ? `<p class="muted small">${esc(t('pt.webManage'))} <a href="${esc(portalLink())}" ${ext()}>${esc(t('pt.cab'))}</a></p>` : ''}${links}
  </section>`;
}
async function portalApplyDialog() {
  const r = await dialog(`<h3>🏷 ${esc(t('pt.applyTitle'))}</h3>
    <p class="muted small">${esc(t('pt.applyHelp'))}</p>
    <p class="small">🎁 ${esc(t('terms.offer'))} ${placesText()}</p>
    <label>${esc(t('pt.applyName'))}<input name="name" required maxlength="80" autocomplete="name"></label>
    <label>${esc(t('pt.applyContact'))}<input name="contact" required maxlength="120"></label>
    <label>${esc(t('pt.applyAbout'))}<textarea name="about" rows="3" maxlength="1000"></textarea></label>
    ${btns(t('pt.applySend'))}`);
  if (r.v !== 'ok') return;
  const f = r.form;
  try {
    await portalApply({ name: f.name.value.trim(), contact: f.contact.value.trim(), about: f.about.value.trim(), lang: document.documentElement.lang });
    await dialog(`<h3>✅ ${esc(t('pt.applyDone'))}</h3><div class="row end"><button value="ok" class="primary">${esc(t('close'))}</button></div>`);
    render();
  } catch (e) {
    toast(t('pt.fail', { why: portalWhy(e) }));
  }
}
async function portalConnect() {
  const key = keyFrom($('#pkey')?.value);
  if (!key) return $('#pkey')?.focus();
  setPortalKey(key);
  portal.data = null;
  portal.err = '';
  render();
  await loadPortal(true);
  render();
}
/**
 * Портал — источник правды о том, что опубликовано. Карточки, которой там больше нет (сняли на странице витрины
 * или с другого устройства), в учёте тоже нет: иначе работа вечно «опубликована», а кнопки ведут в никуда.
 * То, что софер вводил при публикации (название, цена), остаётся — для повторной публикации.
 */
function portalReconcile() {
  const lost = lostOnPortal(S.works, portal.data);
  if (!lost.length) return;
  for (const w of lost) {
    w.portal = { ...w.portal, id: '', gone: Date.now() };
    logEvent(w, 'unportal', { info: t('pt.goneHist') });
  }
  commit();
  toast(t('pt.goneToast', { n: lost.length }));
}
/**
 * Проданная работа уходит с витрины сама: покупателю незачем видеть то, что уже продано. Срабатывает при отметке
 * «Продано» и при каждой сверке с порталом — так уходят и карточки, проданные до этого правила.
 * quiet — фоновая сверка: о неудаче (нет сети) не сообщаем, попробуем в следующий раз.
 */
async function portalDropSold(quiet) {
  if (portal.dropping || !portalKey()) return;
  const sold = S.works.filter((w) => w.stages?.sold && w.portal?.id);
  if (!sold.length) return;
  portal.dropping = true;
  let n = 0;
  let fail = null;
  for (const w of sold) {
    try {
      await portalDelete(w.portal.id).catch((e) => { if (!/нет|404/.test(e.message)) throw e; }); // уже снято — тоже годится
      w.portal = { ...w.portal, id: '' };
      delete w.portal.gone;
      logEvent(w, 'unportal', { info: t('pt.soldHist') });
      n++;
    } catch (e) {
      fail = e;
      break;
    }
  }
  portal.dropping = false;
  if (n) {
    commit();
    toast(t('pt.soldOff', { n }));
    if (!document.querySelector('dialog[open]')) render();
    loadPortal(true);
  }
  if (fail && !quiet) toast(t('pt.fail', { why: portalWhy(fail) }));
}
function portalDisconnect() {
  setPortalKey('');
  portal.data = null;
  portal.err = '';
  render();
}
function portalWorkCard(w) {
  if (!portalKey())
    return `<section class="card"><h3>🏷 ${esc(t('pt.title'))}</h3><p class="muted">${esc(t('pt.workNo'))}</p><div class="row"><button data-sec="portal">${esc(t('pt.workSetup'))}</button></div></section>`;
  const p = w.portal;
  return `<section class="card"><h3>🏷 ${esc(t('pt.title'))}</h3>
    ${p?.id ? `<p>✅ ${esc(t('pt.published', { date: shortDate(p.at), status: t(`pt.st.${statusOf(w)}`) }))}</p>
      <div class="row"><button data-act="portal-remove">${esc(t('pt.remove'))}</button></div>
      <p class="day-links"><a href="${esc(portalLink({ item: p.id }))}" ${ext()}>${esc(t('pt.view'))}</a><button class="link" data-act="portal-publish">${esc(t('pt.editCard'))}</button></p>`
      : w.stages?.sold ? `<p class="muted">${esc(t('pt.soldNote'))}</p>`
      : `${p?.gone ? `<p class="warn-t">${esc(t('pt.gone', { date: shortDate(p.gone) }))}</p>` : ''}<p class="muted">${esc(t('pt.statusNow', { status: t(`pt.st.${statusOf(w)}`) }))}</p><div class="row"><button class="primary" data-act="portal-publish">${esc(t('pt.publish'))}</button></div>`}
  </section>`;
}
/** «Осталось мест: N из 50» — пока сервер не ответил, строки нет; ответ придёт — экран перерисуется */
function placesText() {
  const p = portalPlaces();
  if (!p) {
    loadPlaces().then((x) => { if (x && !document.querySelector('dialog[open]') && !document.activeElement?.matches?.('input, textarea, select') && tab === 'settings') render(); });
    return '';
  }
  return `<b style="color:var(--accent)">${esc(t(p.left > 0 ? 'terms.left' : 'terms.full', p))}</b>`;
}
const portalWhy = (e) => (e.code === 'key' ? t('pt.errKey') : e.code === 'net' ? t('pt.errNet') : e.message);
async function portalPublish() {
  const w = S.works.find((x) => x.id === workPage);
  if (!w) return;
  const p = w.portal ?? {};
  const photos = await listPhotos(w.id).catch(() => []);
  const def = { title: `${kindName(w.kind)}${w.size ? ` ${sizeLabel(w)}` : ''}${w.title ? ` — ${w.title}` : ''}`, type: kindName(w.kind), price: '', klaf: w.klaf, dio: w.ink, summary: w.magiah ? t('pt.checkedBy', { name: w.magiah }) : '' };
  const v = (k) => esc(p[k] ?? def[k] ?? '');
  const r = await dialog(`<h3>🏷 ${esc(t('pt.pubTitle'))}</h3>
    <label>${esc(t('pt.fTitle'))}<input name="title" required maxlength="120" value="${v('title')}"></label>
    <label>${esc(t('pt.fType'))}<input name="type" required maxlength="80" value="${v('type')}"></label>
    <label>${esc(t('pt.fPrice'))}<input name="price" maxlength="80" placeholder="${esc(t('pt.pricePh'))}" value="${v('price')}"></label>
    <div class="grid2"><label>${esc(t('w.klaf'))}<input name="klaf" maxlength="80" value="${v('klaf')}"></label><label>${esc(t('w.ink'))}<input name="dio" maxlength="80" value="${v('dio')}"></label></div>
    <label>${esc(t('pt.fSummary'))}<input name="summary" maxlength="500" placeholder="${esc(t('pt.summaryPh'))}" value="${v('summary')}"></label>
    ${photos.length ? `<label class="sw"><input type="checkbox" name="photo" ${p.noPhoto ? '' : 'checked'}> ${esc(t('pt.fPhoto'))}</label>` : ''}
    <div class="row"><label class="btn small">📷 ${esc(t(photos.length ? 'pt.photoOther' : 'pt.photoPick'))}<input type="file" name="pfile" accept="image/*" hidden></label> <span class="muted small" id="pt-ph"></span></div>
    <p class="muted small">${esc(t('pt.statusNow', { status: t(`pt.st.${statusOf(w)}`) }))}</p>
    <p class="muted small">${esc(t('pt.privacy'))}</p>
    ${btns(t(p.id ? 'pt.update' : 'pt.publish'))}`, (f) => f.pfile.addEventListener('change', () => (f.querySelector('#pt-ph').textContent = f.pfile.files.length ? `✓ ${f.pfile.files[0].name}` : '')));
  if (r.v !== 'ok') return;
  const f = r.form;
  const np = { ...p, noPhoto: !f.pfile.files[0] && !!photos.length && !f.photo.checked, title: f.title.value.trim(), type: f.type.value.trim(), price: f.price.value.trim(), klaf: f.klaf.value.trim(), dio: f.dio.value.trim(), summary: f.summary.value.trim() };
  const item = itemFromWork(w, np);
  toast(t('pt.sending'));
  try {
    // снимок, выбранный прямо здесь, важнее снимков работы; он же остаётся в работе как «готово»
    const picked = f.pfile.files[0];
    const src = picked ?? (f.photo?.checked ? (photos.find((x) => x.cat === 'done') ?? photos[photos.length - 1]).blob : null);
    let photoBad = false;
    if (src) {
      const url = await photoDataUrl(src).catch(() => '');
      if (url) item.photo_data = url;
      else photoBad = true;
    }
    const saved = await portalSave(item);
    if (picked && !photoBad) await addPhoto(w.id, picked, 'done').then(refreshPhotos).catch(() => {});
    w.portal = { ...np, id: saved.id, at: Date.now() };
    delete w.portal.gone;
    delete w.cancelled; // снова выставлено — «Отменено» больше не показываем (запись об отмене осталась в истории)
    if (!p.id) logEvent(w, 'portal');
    w.updated = Date.now();
    commit();
    render();
    toast(t(photoBad ? 'pt.doneNoPhoto' : 'pt.done'));
    loadPortal(true);
  } catch (e) {
    toast(t('pt.fail', { why: portalWhy(e) }));
  }
}
async function portalRemove() {
  const w = S.works.find((x) => x.id === workPage);
  if (!w?.portal?.id) return;
  const c = await dialog(`<h3>${esc(t('pt.removeQ', { what: w.portal.title }))}</h3>${btns(t('pt.remove'))}`);
  if (c.v !== 'ok') return;
  try {
    await portalDelete(w.portal.id).catch((e) => { if (!/нет|404/.test(e.message)) throw e; }); // уже снято на портале — тоже годится
    w.portal = { ...w.portal, id: '' };
    logEvent(w, 'unportal');
    commit();
    render();
    toast(t('pt.removed'));
    loadPortal(true);
  } catch (e) {
    toast(t('pt.fail', { why: portalWhy(e) }));
  }
}
/** у опубликованной работы появилось фото — оно само уходит на витрину (если софер не снял галочку «Приложить фото») */
const photoSent = new Set(); // id работ, чьё фото уже отправлялось в этом сеансе, — чтобы не слать по кругу
/**
 * Перед тем как самим что-то слать на портал, сверяемся со свежим списком: сервер создаёт карточку заново,
 * если прежней уже нет, — и снятая софером работа вернулась бы на витрину сама, каждый раз новой копией.
 * -> true, если карточка работы на портале есть; ошибку сети отдаёт наружу.
 */
async function portalStillThere(w) {
  portal.data = await portalLoad(true);
  portal.err = '';
  portalReconcile();
  return !!w.portal?.id;
}
/** ответ сервера на автоматическую отправку: если карточка всё же пересоздана, запоминаем её новый id */
function portalKeepId(w, saved) {
  if (!saved?.id || !w.portal?.id || saved.id === w.portal.id) return;
  w.portal = { ...w.portal, id: saved.id, at: Date.now() };
  commit();
}
async function portalPhotoSync(w, quiet = false) {
  if (!w?.portal?.id || w.portal.noPhoto || !portalKey()) return;
  const photos = await listPhotos(w.id).catch(() => []);
  if (!photos.length) return;
  photoSent.add(w.id);
  const best = photos.find((x) => x.cat === 'done') ?? photos[photos.length - 1];
  const url = await photoDataUrl(best.blob).catch(() => '');
  if (!url) return;
  try {
    if (!(await portalStillThere(w))) return void render();
    portalKeepId(w, await portalSave({ ...itemFromWork(w), photo_data: url }));
    if (!quiet) toast(t('pt.photoSynced'));
    loadPortal(true);
  } catch (e) {
    if (!quiet) toast(t('pt.fail', { why: portalWhy(e) }));
  }
}
/** карточки на витрине без фото, у которых в кабинете фото есть, — догоняем (раз за сеанс на работу) */
function portalPhotoCatchUp() {
  for (const it of portal.data?.items ?? []) {
    if (it.photo_data) continue;
    const w = S.works.find((x) => x.portal?.id === it.id);
    if (w && !photoSent.has(w.id)) portalPhotoSync(w, true);
  }
}
/** этап работы изменился — статус опубликованной карточки меняется вместе с ним */
async function portalSync(w) {
  if (!w.portal?.id || !portalKey()) return;
  if (w.stages?.sold) return portalDropSold(false);
  try {
    if (!(await portalStillThere(w))) return void render();
    portalKeepId(w, await portalSave(itemFromWork(w)));
    toast(t('pt.synced'));
    loadPortal(true);
  } catch (e) {
    toast(t('pt.fail', { why: portalWhy(e) }));
  }
}


  const w = S.works.find((x) => x.id === workPage);
// --- что именно пишется: амуд Сефер Торы, часть тфилина ---------------------------------------
const TEF_PARTS = ['yad', 'r1', 'r2', 'r3', 'r4']; // шель яд; шель рош — 4 паршиот по порядку
const TORAH_AMUDIM = 245;
const hasParts = (w) => w?.kind === 'sefer' || w?.kind === 'tefillin';
const tefParts = (w) => (w.size === 'yad' ? ['yad'] : w.size === 'rosh' ? TEF_PARTS.slice(1) : TEF_PARTS);
const amudOf = (part) => Number(/^a(\d+)$/.exec(part || '')?.[1] || 0);
const partLabel = (part) => (!part ? '' : amudOf(part) ? t('part.amud', { n: amudOf(part) }) : t(`part.${part}`));
/** 1,2,3,5,7,8 -> «1–3, 5, 7–8» */
function ranges(nums) {
  const out = [];
  for (const n of [...new Set(nums)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}
/** спросить, что сейчас пишется; -> часть ('a37', 'yad', 'r1'…), '' — у работы нет частей, null — отказ */
async function askPart(w) {
  if (!hasParts(w)) return '';
  if (w.kind === 'tefillin') {
    const opts = tefParts(w);
    if (opts.length === 1) return opts[0];
    const ms = partsMs(S, w.id);
    const pre = opts.includes(w.part) ? w.part : opts.find((o) => !ms[o]) ?? opts[0];
    const r = await dialog(`<h3>${esc(t('part.askTef'))}</h3><p class="muted small">${esc(workLabel(w))}</p>
      <div class="opts col">${opts.map((o) => `<label class="opt"><input type="radio" name="part" value="${o}" ${o === pre ? 'checked' : ''}> <span>${esc(t(`part.${o}`))}${ms[o] ? ` <small class="muted">· ${esc(dur(ms[o]))}</small>` : ''}</span></label>`).join('')}</div>
      ${btns(t('ses.write'))}`);
    return r.v === 'ok' ? r.form.part.value : null;
  }
  // по умолчанию — амуд, над которым работали последним
  const recent = [...(S.sessions ?? [])].reverse().find((x) => x.workId === w.id && amudOf(x.part));
  const last = amudOf(w.part) || amudOf(recent?.part);
  const r = await dialog(`<h3>${esc(t('part.askAmud'))}</h3><p class="muted small">${esc(workLabel(w))}</p>
    <label>${esc(t('part.amudN'))}<input type="number" name="amud" inputmode="numeric" min="1" max="${TORAH_AMUDIM}" required value="${last || 1}"></label>
    ${last && last < TORAH_AMUDIM ? `<p><button type="button" class="link" data-amud-next="${last + 1}">${esc(t('part.next', { n: last + 1 }))}</button></p>` : ''}
    ${btns(t('ses.write'))}`, (f) => {
    const b = f.querySelector('[data-amud-next]');
    if (b) b.onclick = () => { f.amud.value = b.dataset.amudNext; };
  });
  if (r.v !== 'ok') return null;
  const n = Math.round(Number(r.form.amud.value));
  return n >= 1 && n <= TORAH_AMUDIM ? `a${n}` : null;
}
/** что написано по частям — строка для паспорта работы */
function partsSummary(w) {
  const ms = partsMs(S, w.id);
  const keys = Object.keys(ms);
  if (!keys.length) return '';
  if (w.kind === 'sefer') {
    const nums = keys.map(amudOf).filter(Boolean);
    return t('part.sumTorah', { n: nums.length, of: TORAH_AMUDIM, list: ranges(nums) });
  }
  return TEF_PARTS.filter((p) => ms[p]).map((p) => `${t(`part.${p}`)} — ${dur(ms[p])}`).join(' · ');
}
async function sessChangePart() {
  const w = sessWork();
  const p = await askPart(w);
  if (!p || p === S.session?.part) return;
  const run = isRunning(S);
  closeSession('');
  startSession(S, w.id, Date.now(), p);
  if (!run) pauseSession(S);
  w.part = p;
  commit(true);
  render();
}

/** закончить идущую сессию и записать её в историю работы; -> запись или null */
function closeSession(note) {
  const w = sessWork();
  const rec = endSession(S, Date.now(), note);
  if (rec && w) {
    logEvent(w, 'session', { ms: rec.ms, ...(rec.part ? { part: rec.part } : {}), ...(note ? { info: note } : {}) });
    w.updated = Date.now();
  }
  return rec;
}
/** начать или продолжить писать работу id (одна сессия за раз; перед первой сессией дня — чек-лист) */
async function startWriting(id) {
  const w = S.works.find((x) => x.id === id);
  if (!w) return;
  const cur = sessWork();
  if (cur && cur.id !== id && sessionMs(S) >= 60000) {
    const c = await dialog(`<h3>${esc(t('ses.switchQ', { a: workLabel(cur), b: workLabel(w) }))}</h3><p class="muted">${esc(t('ses.switchNote', { time: dur(sessionMs(S)) }))}</p>${btns(t('ses.switchOk'))}`);
    if (c.v !== 'ok') return;
  }
  // Сефер Тора, тфилин: какой амуд, какая часть (продолжение идущей сессии той же работы — без вопроса)
  let part = S.session?.workId === id ? S.session.part ?? '' : '';
  if (hasParts(w) && S.session?.workId !== id) {
    part = await askPart(w);
    if (part === null) return;
    w.part = part;
  }
  const day = (S.days[today()] ??= {});
  const fresh = S.settings.checkEach && !S.sessions.some((r) => r.workId === id) && S.session?.workId !== id;
  if (S.settings.checkOn !== false && ((!day.check && !S.session) || fresh)) await openChecklist();
  if (cur && cur.id !== id) closeSession('');
  startSession(S, id, Date.now(), part);
  Object.assign(day, { startedAt: Date.now(), off: false });
  delete day.endedAt;
  delete day.pausedAt;
  commit(true);
  if (tab !== 'day' && tab !== 'home') go('home'); // идущая работа — на «Главной»
  else render();
  toast(t('ses.startToast', { what: workLabel(w) }));
}
function addWorkNote(w, text) {
  const line = `${shortDate(Date.now())}: ${text}`;
  w.note = w.note ? `${w.note}\n${line}` : line;
  w.updated = Date.now();
}
function sessPause() {
  pauseSession(S);
  (S.days[today()] ??= {}).pausedAt = Date.now();
  commit(true);
  render();
}
function sessResume() {
  resumeSession(S);
  const day = (S.days[today()] ??= {});
  Object.assign(day, { startedAt: Date.now(), off: false });
  delete day.pausedAt;
  delete day.endedAt;
  commit(true);
  render();
}
async function sessNote() {
  const w = sessWork();
  if (!w) return;
  const r = await dialog(`<h3>📝 ${esc(t('ses.noteTitle'))}</h3><p class="muted small">${esc(workLabel(w))}</p><textarea name="note" rows="3" placeholder="${esc(t('ses.notePh'))}"></textarea>${btns(t('save'))}`, (f) => f.note.focus());
  const text = r.v === 'ok' ? r.form.note.value.trim() : '';
  if (!text) return;
  addWorkNote(w, text);
  commit();
  toast(t('saved'));
}
async function sessEnd() {
  const w = sessWork();
  if (!w) return;
  const r = await dialog(`<h3>■ ${esc(t('ses.endTitle'))}</h3>
    <p>${esc(workLabel(w))} · <b>${esc(dur(sessionMs(S)))}</b></p>
    <label>${esc(t('ses.note'))}<textarea name="note" rows="2" placeholder="${esc(t('ses.notePh'))}"></textarea></label>
    <label class="btn small">📷 ${esc(t('ses.photo'))}<input type="file" name="photo" accept="image/*" capture="environment" hidden></label> <span class="muted small" id="ses-ph"></span>
    <p class="lbl">${esc(t('ses.next'))}</p>
    <label class="sw"><input type="radio" name="next" value="later" checked> ${esc(t('ses.nextLater'))}</label>
    <label class="sw"><input type="radio" name="next" value="written"> ${esc(t('ses.nextWritten'))}</label>
    <p class="muted small">${esc(t('ses.notStage'))}</p>
    ${btns(t('ses.endOk'))}`, (f) => f.photo.addEventListener('change', () => (f.querySelector('#ses-ph').textContent = f.photo.files.length ? '✓' : '')));
  if (r.v !== 'ok') return;
  const note = r.form.note.value.trim();
  const file = r.form.photo.files[0];
  const ms = sessionMs(S);
  closeSession(note);
  if (note) addWorkNote(w, note);
  if (r.form.next.value === 'written') {
    w.writtenAt = Date.now();
    logEvent(w, 'written');
  }
  (S.days[today()] ??= {}).pausedAt = Date.now();
  commit(true);
  if (file) await sessPhotoTo(w, file);
  render();
  toast(t('ses.endToast', { time: dur(ms) }));
}
async function sessPhotoTo(w, file) {
  try {
    await addPhoto(w.id, file, 'process');
    logEvent(w, 'photo', { n: 1 });
    w.updated = Date.now();
    commit();
    await refreshPhotos();
    return true;
  } catch {
    toast(t('ses.photoFail'));
    return false;
  }
}
async function sessPhoto(file) {
  const w = sessWork();
  if (!w || !file) return;
  toast(t('w.adding'));
  if (await sessPhotoTo(w, file)) {
    render();
    toast(t('w.photoAdded'));
    portalPhotoSync(w);
  }
}
/** забытая сессия: отрезок, ушедший за конец рабочего дня, обрезается по нему, и письмо встаёт на паузу */
/**
 * Сессия идёт дольше конца рабочего дня. Если день уже сменился — сессию забыли: отрезок обрезается по концу дня.
 * Если тот же день — софер, возможно, ещё пишет: спрашиваем один раз («да» — считаем дальше, «нет» — обрезаем).
 */
let settleAsking = false;
async function settleNow() {
  const s = S.session;
  if (!s || s.seg == null || settleAsking) return;
  const iso = todayISO(new Date(s.seg));
  // начали писать уже после конца рабочего дня — предел: полночь
  const end = dayEnd(S, iso);
  const limit = s.seg < end ? end : at(addDays(iso, 1), 0).getTime();
  if (Date.now() <= limit || s.overtime === limit) return;
  if (today() === iso && limit === end) {
    settleAsking = true;
    const r = await dialog(`<h3>${esc(t('ses.overQ', { time: clock(limit) }))}</h3><p class="muted">${esc(workLabel(sessWork() ?? {}))}</p>
      <div class="row end"><button value="cut" class="ghost">${esc(t('ses.overCut', { time: clock(limit) }))}</button><button value="ok" class="primary">${esc(t('ses.overYes'))}</button></div>`);
    settleAsking = false;
    if (S.session !== s) return;
    if (r.v === 'ok') {
      s.overtime = limit;
      return commit(true);
    }
  }
  if (!settleSession(S, limit)) return;
  (S.days[iso] ??= {}).pausedAt = limit;
  commit(true);
  render();
}
setInterval(() => {
  const el = $('#sess-time');
  if (el && isRunning(S)) el.textContent = clockMs(sessionMs(S));
  const nb = $('#nb-in');
  if (!nb) return;
  const left = Number(nb.dataset.nb) - Date.now();
  if (left <= 0) {
    if (!document.querySelector('dialog[open]')) render(); // время перерыва пришло — показать следующий
  } else {
    const txt = t('day.inMin', { min: Math.max(1, Math.round(left / 60000)) });
    if (nb.textContent !== txt) nb.textContent = txt;
  }
}, 1000);

async function fillDayAsync() {
  const warn = $('#warn');
  const p = await permission();
  const ex = await exactAlarms();
  if (warn && tab === 'day')
    warn.innerHTML =
      (p !== 'granted' && (native || p !== 'denied')
        ? `<section class="card warn"><p>${esc(t(native ? 'warn.perm' : 'warn.web'))}</p><button class="primary" data-act="perm">${esc(t('warn.permBtn'))}</button></section>`
        : '') +
      (p === 'granted' && ex !== 'granted' ? `<section class="card warn"><p>${esc(t('warn.exact'))}</p><button data-act="exact">${esc(t('warn.exactBtn'))}</button></section>` : '');
  const box = $('#study-sum');
  if (!box) return;
  const plan = await loadPlan();
  if (!$('#study-sum')) return;
  if (!plan) return void ($('#study-sum').innerHTML = `<p class="muted">${esc(t('study.offline'))}</p>`);
  if (courseDone(today(), S.studyStart)) $('#study-sum').innerHTML = `<p class="study-line"><span class="ok">🎉 ${esc(t('study.doneTitle'))}</span></p><p class="link-line">${esc(t('study.restart'))} →</p>`;
  else studySum(plan);
  const L = await loadLetters();
  if (L && $('#study-sum')) {
    const ln = letterDayOn(L);
    const e = L.days[ln - 1];
    $('#study-sum').insertAdjacentHTML('beforeend', `<p class="letter-line" data-letter="1"><span class="mini-letter" lang="he">${e.letter}</span><span>${letterRead(L, ln) ? '✅ ' : ''}${esc(t('let.ofDay'))}: <span class="he" lang="he">${esc(e.title)}</span></span></p>`);
  }
}
function studySum(plan) {
  const n = Math.min(dayOn(today(), S.studyStart || today()), plan.days.length);
  const u = plan.units.find((x) => x.id === plan.days[n - 1].u);
  const read = Object.values(S.studyDone).filter((x) => x > 0).length;
  const ok = (S.studyDone[n] ?? 0) > 0;
  $('#study-sum').innerHTML = `
    <p class="study-line"><span class="${ok ? 'ok' : 'todo'}">${esc(t(ok ? 'day.read' : 'day.notRead'))}</span> ${esc(t('study.dayOf', { n, m: plan.days.length }))} · ${esc(t('study.kicker'))}</p>
    <p class="he big" lang="he">${esc(u?.where ?? '')} — ${esc(u?.title ?? '')}</p>
    <div class="bar"><i style="width:${Math.round((100 * read) / plan.days.length)}%"></i></div>
    <p class="link-line">${esc(t('day.continue'))}</p>`;
  prefetch(plan, n, 10, lang() === 'ru').catch(() => {});
}
/** «Буква дня» прочитана в этом круге (от א до ת за год): отметки прошлого круга не считаются */
const letterRead = (L, n) => (S.lettersDone[n] ?? 0) > at(letterCycleStart(L), 0).getTime();

// --- перерыв ---------------------------------------------------------------------------------
let br = null;
function openBreak() {
  if (br) return;
  br = { mode: 'session', sess: sessionFor(S.health, S.program), phase: 'intro', i: 0, left: 0, running: false, t: null, started: Date.now(), doneIds: [] };
  $('#break').hidden = false;
  drawBreak();
}
function openMicro() {
  if (br) return;
  br = { mode: 'micro', sess: { items: [MICRO] }, phase: 'ex', i: 0, left: MICRO.sec, running: false, t: null, started: Date.now(), doneIds: [] };
  $('#break').hidden = false;
  drawBreak();
}
const list = (arr) => (arr?.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
function drawBreak() {
  const el = $('#break');
  const close = `<button class="ghost light" data-act="br-close" aria-label="${esc(t('close'))}">✕</button>`;
  const safe = `<div class="br-note">${safety().map((x) => `<p>${esc(x)}</p>`).join('')}</div>`;
  if (br.mode === 'session' && br.phase === 'intro') {
    const th = localTheme(br.sess.theme);
    el.innerHTML = `<div class="br">
      <div class="br-top"><span>${esc(t('br.session', { n: br.sess.number, k: br.sess.index + 1, m: br.sess.total }))}</span>${close}</div>
      <h2 class="br-theme">${th.icon} ${esc(th.name)}</h2>
      <p class="br-benefit">${esc(th.benefit)}</p>
      <p class="br-text">${esc(th.why)}</p>
      <h4>${esc(t('br.plan', { min: Math.max(1, Math.round(br.sess.seconds / 60)) }))}</h4>
      <ol class="br-plan">${br.sess.items.map((x) => `<li>${esc(localItem(x, br.sess.theme.id).title)} <small>· ${x.sec} ${esc(t('unit.sec'))}</small></li>`).join('')}</ol>
      <div class="row center"><button class="primary light" data-act="br-begin">${esc(t('br.begin'))}</button><button class="light" data-act="br-skip">${esc(t('br.skip'))}</button></div>
      <p class="br-tip">✍️ ${esc(soferTip())}</p>
      ${safe}
    </div>`;
    return;
  }
  if (br.phase === 'done') {
    const th = localTheme(br.sess.theme);
    el.innerHTML = `<div class="br br-done">
      <div class="br-top"><span>${th.icon} ${esc(th.name)}</span><span></span></div>
      <div class="br-big">✓</div>
      <h2>${esc(t('br.doneTitle'))}</h2>
      <p class="br-text">${esc(t('br.doneText'))}</p>
      <ul class="br-plan">${br.sess.items.map((x) => `<li>${br.doneIds.includes(x.id) ? '✓' : '·'} ${esc(localItem(x, br.sess.theme.id).title)}</li>`).join('')}</ul>
      <div class="row center"><button class="primary light" data-act="br-save">${esc(t('br.save'))}</button></div>
    </div>`;
    return;
  }
  const items = br.sess.items;
  const themeId = br.mode === 'micro' ? 'eyes' : br.sess.theme.id;
  const x = br.mode === 'micro' ? localItem(MICRO, 'micro') : localItem(items[br.i], themeId);
  const th = br.mode === 'micro' ? null : localTheme(br.sess.theme);
  const left = items.length - br.i - 1;
  const img = x.img || `${x.id}.webp`;
  // раскрытые блоки остаются раскрытыми при перерисовке (старт/пауза/конец таймера) того же упражнения
  const keep = br.openI === `${br.mode}:${br.i}` ? new Set([...el.querySelectorAll('details[data-k][open]')].map((d) => d.dataset.k)) : new Set();
  br.openI = `${br.mode}:${br.i}`;
  const acc = (k, title, body, cls = '') => `<details class="br-acc ${cls}" data-k="${k}" ${keep.has(k) ? 'open data-user="1"' : ''}><summary>${esc(title)}</summary><div>${body}</div></details>`;
  el.innerHTML = `<div class="br">
    <div class="br-top"><span>${th ? `${th.icon} ${esc(th.name)} · ${esc(t('br.of', { i: br.i + 1, m: items.length }))}` : '👁 ' + esc(t('br.micro'))}</span>${close}</div>
    ${th ? `<div class="br-prog"><i style="width:${Math.round((100 * br.i) / items.length)}%"></i></div><p class="br-left">${esc(left ? t('br.left', { n: left }) : t('br.last'))}</p>` : ''}
    <p class="br-kind">${esc(t(x.kind === 'lesson' ? 'br.lesson' : 'br.exercise'))}</p>
    <h2>${esc(x.title)}</h2>
    <p class="br-benefit">${esc(x.purpose)}</p>
    <figure class="ex-img"><img src="img/ex/${esc(img)}" alt="" onerror="const d=document.querySelector('#break details[data-k=how]');if(d&&!d.dataset.user)d.open=true;this.parentNode.remove()"></figure>
    <div class="br-facts">
      <span>⏱ ${x.sec} ${esc(t('unit.sec'))}</span>
      ${x.reps ? `<span>🔁 ${esc(x.reps)}</span>` : ''}
    </div>
    ${acc('how', `📋 ${t(x.kind === 'lesson' ? 'br.check' : 'br.steps')}`, `
      ${x.start ? `<p class="br-sub"><b>${esc(t('br.start'))}:</b> ${esc(x.start)}</p>` : ''}
      <ol class="br-steps">${x.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      ${x.breath ? `<p class="br-sub">🌬 ${esc(x.breath)}</p>` : ''}`)}
    ${x.right || x.mistakes?.length ? acc('quality', `✅ ${t('br.quality')}`, `
      ${x.right ? `<div class="br-box ok"><b>${esc(t('br.right'))}</b><p>${esc(x.right)}</p></div>` : ''}
      ${x.mistakes?.length ? `<div class="br-box warnb"><b>${esc(t('br.mistakes'))}</b>${list(x.mistakes)}</div>` : ''}`) : ''}
    ${x.tip ? acc('tip', `✍️ ${t('br.tipT')}`, `<p class="br-sub">${esc(x.tip)}</p>`) : ''}
    ${acc('safe', `⚠️ ${t('br.safety')}`, `${x.kind !== 'lesson' ? `<div class="br-box stop"><b>${esc(t('br.stop'))}</b><p>${esc(x.stop || stopText())}</p></div>` : ''}${safe}`, 'stop')}
    <div class="br-ctl">
      <div class="br-clock ${br.left === 0 ? 'zero' : ''}">${br.left}</div>
      ${br.left > 0 ? `<button class="primary light" data-act="br-run">${esc(t(br.running ? 'br.pause' : br.left === x.sec ? 'br.go' : 'br.resume'))}</button>` : ''}
      <button class="light" data-act="br-next">${esc(t(br.i === items.length - 1 ? (br.mode === 'micro' ? 'br.ready' : 'br.finish') : 'br.nextEx'))}</button>
    </div>
  </div>`;
}
function beep() {
  try {
    navigator.vibrate?.(250);
    const a = new (window.AudioContext || window.webkitAudioContext)();
    const o = a.createOscillator();
    const g = a.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.5);
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + 0.5);
  } catch {}
}
function tickBreak() {
  if (!br?.running) return;
  br.left = Math.max(0, br.left - 1);
  if (br.left === 0) {
    br.running = false;
    clearInterval(br.t);
    beep();
    return redrawKeepScroll();
  }
  const c = $('#break .br-clock');
  if (c) c.textContent = br.left;
}
function redrawKeepScroll() {
  const el = $('#break');
  const y = el.scrollTop;
  drawBreak();
  el.scrollTop = y;
}
function closeBreak() {
  clearInterval(br?.t);
  br = null;
  $('#break').hidden = true;
  render();
}
/** запись занятия: завершённое двигает программу вперёд, пропущенное — нет */
function logSession(completed) {
  const s = br.sess;
  const rec = {
    at: Date.now(), theme: s.theme.id, n: s.number, items: [...br.doneIds],
    secs: Math.round((Date.now() - br.started) / 1000),
  };
  if (completed) {
    rec.done = true;
    S.health.done++;
    S.health.ptr[s.theme.id] = s.nextPtr;
    S.breakCount++;
  } else rec.skipped = true;
  (S.breaks[today()] ??= []).push(rec);
  commit(true);
}
function startItem() {
  const x = br.mode === 'micro' ? MICRO : br.sess.items[br.i];
  br.left = x.sec;
  br.running = false;
}

// --- «Работы» --------------------------------------------------------------------------------
const fold = (x) => String(x ?? '').toLocaleLowerCase();
function matches(w, q) {
  if (!q) return true;
  const hay = fold([workLabel(w), w.num, w.size, kindName(w.kind), w.title, w.client, w.buyer, w.magiah, w.note, w.klaf, w.ink, w.price, ...Object.values(w.info ?? {})].join(' '));
  return fold(q).split(/\s+/).filter(Boolean).every((part) => hay.includes(part.replace(/^№/, '')));
}
// Отбор в списке — по состоянию изделия: производство, продажа и долг считаются отдельно, поэтому одна работа
// может попасть в «Продано» и в «Долг» сразу.
const atSofer = (w) => !w.stages.sold && !w.stages.given;
const WORK_FILTERS = {
  active: (w) => !w.stages.sold,
  writing: (w) => atSofer(w) && !isFinished(w) && !w.sentAt,
  oncheck: (w) => atSofer(w) && !isFinished(w) && !!w.sentAt,
  ready: (w) => atSofer(w) && isFinished(w),
  sold: (w) => !!w.stages.sold,
  debt: owes,
  all: () => true,
};
const FILTER_NAME = { active: 'w.notSold', writing: 'w.fWriting', oncheck: 'w.fCheck', ready: 'w.fReady', sold: 'w.fSold', debt: 'w.fDebt', all: 'w.all' };
function worksList() {
  const pick = WORK_FILTERS[workFilter] ?? WORK_FILTERS.active;
  const shown = S.works.filter((w) => (workQuery || pick(w)) && matches(w, workQuery));
  return (workQuery ? `<p class="muted">${esc(t('w.found', { n: shown.length }))}</p>` : '') +
    (shown.length ? shown.map(workCard).join('') : `<p class="muted center">${esc(t(workQuery ? 'w.nothing' : 'w.empty'))}</p>`);
}
function viewWorks() {
  if (checkOpen) return viewCheck();
  if (workPage && S.works.some((w) => w.id === workPage)) return viewWorkPage(workPage);
  workPage = null;
  if (!WORK_FILTERS[workFilter]) workFilter = 'active';
  const counts = Object.fromEntries(Object.entries(WORK_FILTERS).map(([id, f]) => [id, S.works.filter(f).length]));
  // пустые отборы не показываем (кроме выбранного, «Не продано» и «Все») — полоса не растягивается впустую
  const filters = Object.keys(WORK_FILTERS).filter((id) => counts[id] || id === workFilter || id === 'active' || id === 'all').map((id) => [id, t(FILTER_NAME[id])]);
  const seg = `<div class="seg">${[['list', t('w.modeList')], ['cal', t('w.modeCal')]].map(([id, name]) => `<button class="${workMode === id ? 'on' : ''}" data-wmode="${id}">${esc(name)}</button>`).join('')}</div>`;
  if (workMode === 'cal') return seg + viewCalendar();
  return seg + `
    <input type="search" id="wsearch" class="search" value="${esc(workQuery)}" placeholder="${esc(t('w.search'))}" aria-label="${esc(t('w.search'))}" autocomplete="off" enterkeyhint="search">
    <div class="chips">${filters.map(([id, name]) => `<button class="chip ${!workQuery && workFilter === id ? 'on' : ''}" data-filter="${id}">${esc(name)} <b>${counts[id]}</b></button>`).join('')}</div>
    <div class="row"><button class="primary" data-act="start-mezuzah">${esc(t('w.startMezuzah'))}</button><button data-act="start-tefillin">${esc(t('w.startTefillin'))}</button><button data-act="new-work">${esc(t('w.other'))}</button></div>
    <div id="wlist">${worksList()}</div>`;
}

// --- проверка по фото ------------------------------------------------------------------------
const covChips = (cov) => `<div class="cov">${cov.map((c) => `<span class="${c.level}"><b>${c.letter}</b>${c.n}</span>`).join('')}</div>`;
function viewCheck() {
  const r = chk.res;
  let h = `<div class="row"><button class="ghost" data-act="chk-back">${esc(t('fc.back'))}</button><button class="ghost" data-act="chk-help">❓ ${esc(t('help.title'))}</button></div>
    <p class="beta-strip">🧪 ${esc(t('fc.beta'))}</p>
    <section class="card head"><h2>${esc(t('fc.title'))}</h2></section>`;
  if (chk.avail === false) return `${h}<section class="card"><p>${esc(t('fc.none'))}</p></section>`;
  const setupOpen = chk.setup !== null && chk.setup < photoCheck.SETUP_N; // свой почерк ещё не выучен
  const setupLeft = setupOpen && !chkSkip();
  if (setupLeft) {
    const n = photoCheck.SETUP_N;
    h += `<section class="card">
      <h3>${esc(t('fc.setup.title'))}</h3>
      <p>${esc(t('fc.setup.why'))}</p>
      <p class="muted">${esc(t('fc.setup.intro', { n }))}</p>
      <label>${esc(t('fc.ktav'))}<select data-ktav ${chk.busy || chk.setup > 0 ? 'disabled' : ''}><option value="">${esc(t('fc.ktav.pick'))}</option>${ktavShare.KTAVS.map((k) => `<option value="${k}" ${ktavShare.chosenKtav() === k ? 'selected' : ''}>${esc(t(`fc.ktav.${k}`))}</option>`).join('')}</select></label>
      <p class="muted small">${esc(t('fc.share.note'))}${chk.setup > 0 ? ` ${esc(t('fc.ktav.locked'))}` : ''}</p>
      <p><b>${esc(t('fc.setup.progress', { done: chk.setup, n }))}</b></p>
      <progress class="setup-bar" max="${n}" value="${chk.setup}"></progress>
      ${setupListHtml()}
      ${ktavShare.chosenKtav() ? `<div class="row"><label class="btn ${chk.busy ? '' : 'primary'}">${esc(t(chk.busy ? 'fc.setup.more' : 'fc.setup.pickMany'))}<input type="file" accept="image/*" multiple data-setupphoto hidden></label></div>
      <p class="muted small">${esc(t('fc.setup.many', { n }))}</p>` : `<p class="warn-t">${esc(t('fc.ktav.need'))}</p>`}
      ${chk.log.map((l) => `<p class="${l.ok ? 'chk-ok' : 'warn-t'}">${esc(l.text)}</p>`).join('')}
      ${chk.busy ? `<p class="chk-wait"><i class="spin"></i> ${esc(t(`fc.stage.${chk.stage || 'python'}`))}</p>` : ''}
      ${chk.queue.length ? `<p class="muted">${esc(t('fc.setup.queue', { n: chk.queue.length }))}</p>` : ''}
      ${chk.error ? `<p class="warn-t">${esc(chk.error)}</p>` : ''}
      ${chk.msg ? `<p class="chk-ok">${esc(chk.msg)}</p>` : ''}
      ${chk.outbox ? `<p class="muted small">${esc(t('fc.share.wait', { n: chk.outbox }))}</p>` : ''}
      ${chk.busy ? '' : `<p class="muted small">${esc(t('fc.skip.note'))}</p><div class="row"><button data-act="chk-skip">${esc(t('fc.skip.btn'))}</button></div>`}
    </section>`;
  } else h += `<section class="card">
      <p class="muted">${esc(t('fc.intro'))}</p>
      ${setupOpen ? `<p class="note-t">${esc(t('fc.skip.on'))} <button class="small" data-act="chk-setup" ${chk.busy ? 'disabled' : ''}>${esc(t('fc.skip.back'))}</button></p>` : ''}
      <label>${esc(t('fc.what'))}<select data-chkwhat ${chk.busy ? 'disabled' : ''}>${[['', 'auto'], ['mezuzah', 'mezuzah'], ['amud', 'amud']].map(([v, k]) => `<option value="${v}" ${chk.what === v ? 'selected' : ''}>${esc(t(`fc.what.${k}`))}</option>`).join('')}</select></label>
      ${chk.what === 'amud' ? `<input type="number" inputmode="numeric" min="1" max="245" data-chkamud value="${esc(chk.amud)}" placeholder="1–${AMUDIM}">` : ''}
      <div class="row"><label class="btn primary ${chk.busy ? 'off' : ''}">${esc(t(r ? 'fc.again' : 'fc.pick'))}<input type="file" accept="image/*" data-checkphoto hidden ${chk.busy ? 'disabled' : ''}></label></div>
      ${chk.busy ? `<p class="chk-wait"><i class="spin"></i> ${esc(t(`fc.stage.${chk.stage || 'python'}`))}</p>` : ''}
      ${chk.failed && !chk.busy ? autoBanner(null) : ''}
      ${chk.error ? `<p class="warn-t">${esc(chk.error)}</p>` : ''}
      ${chk.failed && !chk.busy && chk.file ? `<div class="row"><button data-act="chk-retry">${esc(t('ac.retry'))}</button></div>` : ''}
      ${!r && chk.msg ? `<p class="chk-ok">${esc(chk.msg)}</p>` : ''}
      ${chk.outbox ? `<p class="muted small">${esc(t('fc.share.wait', { n: chk.outbox }))}</p>` : ''}
    </section>`;
  if (r && !setupLeft) {
    // буква с вопросом — строкой «название · картинка · что не так»: софер сразу видит саму букву, а не читает описание
    const pool = [...r.doubtful];
    const lang = document.documentElement.lang || 'ru';
    const pic = (f) => {
      if (!['wrong', 'unsure', 'large'].includes(f.code)) return null;
      const k = pool.findIndex((d) => d.line === f.lines?.[0] && d.word === f.word && d.letter === f.letter);
      return k < 0 ? null : pool.splice(k, 1)[0];
    };
    const li = (level) => byLevel(r.found, level).map((f) => {
      const d = pic(f);
      if (!d) return `<li>${esc(findingText(f, t))}</li>`;
      return `<li class="chk-pic"><span class="cp-name"><b>${esc(letterName(d.letter, lang))}</b><i class="heb">${d.letter}</i></span><img src="${d.url}" alt="">
        <span class="cp-what"><b>${esc(t(`fc.pic.${d.large ? 'large' : f.code}`))}</b><small>${esc(t('fc.line', { n: d.line }))}, «${esc(d.word)}»</small></span>
        <button class="small" data-chklearn="${d.i}" ${chk.learned.has(d.i) || chk.busy ? 'disabled' : ''}>${esc(t(chk.learned.has(d.i) ? 'fc.remembered' : 'fc.right'))}</button></li>`;
    }).join('');
    const block = (level, cls, title) => {
      const n = byLevel(r.found, level).length;
      return n ? `<section class="card ${cls}"><h3>${esc(t(title, { n }))}</h3><ul class="chk-list">${li(level)}</ul></section>` : '';
    };
    const blocks = `${block('hard', 'chk-hard', 'fc.hard')}${block('soft', 'chk-soft', 'fc.soft')}${block('layout', 'chk-soft', 'fc.layout')}${block('gap', '', 'fc.gap')}`;
    h += `<section class="card">
        <h3>${esc(r.kind === 'mezuzah' ? t('fc.res.mezuzah') : t('fc.res.amud', { n: r.amud }))}</h3>
        <p>${esc(sumText(r))}</p>
        ${byLevel(r.found, 'warning').map((f) => `<p class="warn-t">${esc(findingText(f, t))}</p>`).join('')}
        ${autoBanner(r)}
        <p class="muted small">${esc(t('fc.notKosher'))}</p>
        ${chk.full ? '' : `<div class="row"><button data-act="chk-full" ${chk.busy ? 'disabled' : ''}>📄 ${esc(t('fc.full.btn'))}</button></div>`}
        <h4>${esc(t('sc.title'))}</h4>
        ${verdictHtml() || `<p class="muted">${esc(t(reviewItems().length ? 'sc.none' : 'sc.noneClean'))}</p>`}
        <div class="row">${reviewItems().length ? `<button class="${chk.verdict ? '' : 'primary'}" data-act="rv-open" ${chk.busy ? 'disabled' : ''}>${esc(t(chk.verdict ? 'rv.again' : 'rv.open', { n: reviewItems().length }))}</button>` : chk.verdict || r.poor ? '' : `<button class="primary" data-act="rv-confirm" ${chk.busy ? 'disabled' : ''}>${esc(t('rv.confirmClean'))}</button>`}</div>
        <h4>${esc(t('mc.title'))}</h4>
        <p class="muted small">${esc(t('mc.where'))}</p>
        ${recordHtml()}
      </section>
      ${blocks}
      ${chk.full ? fullReportHtml(lang) : ''}
      <section class="card"><h3>${esc(t('fc.marks'))}</h3><p class="muted small">${esc(t('fc.marksNote'))}</p>
        <figure class="viewer" id="chk-fig"><canvas id="chk-canvas"></canvas></figure></section>
      <section class="card"><h3>${esc(t('fc.learn'))}</h3><p class="muted">${esc(t('fc.learnNote'))}</p>
        ${pool.length ? `<p>${esc(t('fc.doubt'))}</p><div class="doubt">${pool.map((d) => `<div><img src="${d.url}" alt=""><b class="heb">${d.letter}</b><small>${esc(t('fc.line', { n: d.line }))}, «${esc(d.word)}»${d.large ? `, ${esc(t('fc.large'))}` : ''}</small>
          <button data-chklearn="${d.i}" ${chk.learned.has(d.i) || chk.busy ? 'disabled' : ''}>${esc(t(chk.learned.has(d.i) ? 'fc.remembered' : 'fc.right'))}</button></div>`).join('')}</div>` : ''}
        <p>${esc(t('fc.addOk', { n: r.n_ok }))}</p>
        <div class="row"><button data-act="chk-addok" ${chk.addedAll || chk.busy ? 'disabled' : ''}>${esc(t('fc.addOkBtn'))}</button>
          ${chk.learned.size || chk.addedAll ? `<button class="ghost" data-act="chk-forget" ${chk.busy ? 'disabled' : ''}>${esc(t('fc.forgetBtn'))}</button>` : ''}</div>
        ${chk.msg ? `<p class="muted">${esc(chk.msg)}</p>` : ''}
      </section>`;
  }
  // «не хватает» — только буквы, чья сверка действительно ненадёжна (меньше MIN_SAMPLES в check_photo.py);
  // редкие в мезузе буквы (ז ס צ ך ף ץ) до 30 образцов добираются десятками мезуз — это не недостаток базы
  const low = chk.cov?.coverage.filter((c) => c.n < COV_MIN).map((c) => c.letter) ?? [];
  const some = chk.cov?.coverage.filter((c) => c.n >= COV_MIN && c.n < chk.cov.target).map((c) => c.letter) ?? [];
  h += `<section class="card"><h3>${esc(t('fc.base'))}</h3>
      ${chk.cov ? `<p class="muted">${esc(t('fc.baseNote', { total: chk.cov.total, target: chk.cov.target, min: COV_MIN }))} ${esc(low.length ? t('fc.baseLow', { letters: low.join(' ') }) : some.length ? '' : t('fc.baseFull'))}${some.length ? ` ${esc(t('fc.baseSome', { letters: some.join(' '), target: chk.cov.target }))}` : ''}</p>${covChips(chk.cov.coverage)}`
        : `<div class="row"><button data-act="chk-base" ${chk.busy ? 'disabled' : ''}>${esc(t('fc.baseLoad'))}</button></div>`}
      ${setupLeft ? '' : setupListHtml()}
      ${chk.own ? `<p class="muted">${esc(t('fc.own', { n: chk.own }))}</p><p class="muted small">${esc(t('fc.setup.again'))}</p><div class="row"><button class="ghost danger" data-act="chk-clear" ${chk.busy ? 'disabled' : ''}>${esc(t('fc.ownClear'))}</button></div>` : ''}
    </section>`;
  return h;
}
/** счёт букв: сколько в эталоне, сколько из них нашлось на снимке и сколько подтверждено */
const sumText = (r) => `${t('fc.sum', { letters: r.letters, seen: r.seen, ok: r.ok, lines: r.lines })}${r.seen < r.letters ? ` ${t('fc.sumMissing', { n: r.letters - r.seen })}` : ''}`;
/** итог программы одной строкой: [вид, текст]; вид: bad — есть возможные ошибки, soft — только «проверьте глазами», good — чисто */
function chkStatus(r) {
  if (r.poor) return null; // о ненадёжном разборе уже сказано предупреждением
  const hard = byLevel(r.found, 'hard').length, soft = byLevel(r.found, 'soft').length;
  if (hard) return ['bad', t('fc.st.hard', { n: hard })];
  if (soft) return ['soft', t('fc.st.soft', { n: soft })];
  return r.ok === r.letters ? ['good', t('fc.allOk')] : null;
}
const statusHtml = (r) => { const st = chkStatus(r); return st ? `<p class="${st[0] === 'bad' ? 'warn-t' : st[0] === 'soft' ? 'note-t' : 'chk-ok'}"><b>${esc(st[1])}</b></p>` : ''; };
// --- просмотр замечаний на весь экран: софер сам подтверждает каждое — «всё в порядке» или «это ошибка» ---------
/** замечания, требующие ответа софера: [{ f — находка, d — вырезка буквы или null }] */
function reviewItems() {
  const r = chk.res;
  if (!r) return [];
  if (r._rv) return r._rv;
  const pool = [...r.doubtful];
  const out = [];
  for (const f of r.found) {
    if (!['hard', 'soft'].includes(f.level)) continue;
    if (f.code === 'few') {
      // «мало образцов буквы» — одно замечание на несколько букв, а не подтверждена каждая: показываем их по одной
      for (let k = 0; k < pool.length;) {
        const d = pool[k];
        if (d.letter !== f.letter || !f.lines.includes(d.line)) { k++; continue; }
        pool.splice(k, 1);
        out.push({ f: { level: 'soft', code: 'unsure', lines: [d.line], word: d.word, letter: d.letter, other: null }, d });
      }
      continue;
    }
    const k = ['wrong', 'unsure', 'large'].includes(f.code) ? pool.findIndex((d) => d.line === f.lines?.[0] && d.word === f.word && d.letter === f.letter) : -1;
    out.push({ f, d: k < 0 ? null : pool.splice(k, 1)[0] });
  }
  return (r._rv = out);
}
const rv = { open: false, pos: 0, ans: [] };
function rvEl() {
  let el = $('#review');
  if (!el) {
    el = document.createElement('div');
    el.id = 'review';
    document.body.append(el);
  }
  return el;
}
function rvOpen() {
  Object.assign(rv, { open: true, pos: 0, ans: chk.verdict?.ans?.slice() ?? [] });
  document.body.classList.add('rv-on');
  rvRender();
}
function rvClose() {
  rv.open = false;
  document.body.classList.remove('rv-on');
  $('#review')?.remove();
  render();
}
function rvRender() {
  const items = reviewItems();
  const lang = document.documentElement.lang || 'ru';
  const el = rvEl();
  if (rv.pos >= items.length) {
    const errs = items.filter((_, i) => rv.ans[i] === 'err');
    el.innerHTML = `<div class="rv-top"><b>${esc(t('rv.sumTitle'))}</b></div>
      <div class="rv-body">
        <p class="rv-big ${errs.length ? 'bad' : 'good'}">${esc(errs.length ? t('rv.sumErr', { n: errs.length }) : t('rv.sumOk'))}</p>
        <p class="muted">${esc(t('rv.sumNote', { n: items.length, ok: items.length - errs.length }))}</p>
        ${errs.length ? `<ul class="chk-list">${errs.map((it) => rvLine(it, lang)).join('')}</ul>` : ''}
      </div>
      <div class="rv-btns"><button data-act="rv-prev">‹ ${esc(t('rv.prev'))}</button><button class="primary" data-act="rv-done">${esc(t('rv.done'))}</button></div>`;
    return;
  }
  const it = items[rv.pos];
  const a = rv.ans[rv.pos];
  el.innerHTML = `<div class="rv-top"><button class="ghost" data-act="rv-close">✕ ${esc(t('rv.close'))}</button><b>${rv.pos + 1} / ${items.length}</b></div>
    <div class="rv-body">
      ${it.d ? `<p class="muted">${esc(t('rv.place', { line: it.d.line }))} <bdi>«${esc(it.d.word)}»</bdi> ${esc(t('rv.must'))}</p>
        <p class="rv-name"><b>${esc(letterName(it.d.letter, lang))}</b> <bdi class="heb">${it.d.letter}</bdi></p>
        <p class="muted">${esc(t('rv.written'))}</p>
        <img class="rv-img" src="${it.d.url}" alt="">
        <p class="rv-what">${esc(t('rv.ask', { name: letterName(it.d.letter, lang) }))}</p>
        <p class="muted small">${esc(t(`fc.pic.${it.d.large ? 'large' : it.f.code}`))}</p>
        ${it.d.box ? `<canvas class="rv-ctx" id="rv-ctx"></canvas><p class="muted small">${esc(t('rv.ctx'))}</p>` : ''}`
        : `<p class="rv-text">${esc(findingText(it.f, t))}</p>${it.f.lines?.length ? `<canvas class="rv-ctx" id="rv-ctx"></canvas>` : ''}`}
    </div>
    <div class="rv-btns">
      <button data-act="rv-prev" ${rv.pos ? '' : 'disabled'}>‹</button>
      <button class="rv-ok ${a === 'ok' ? 'on' : ''}" data-act="rv-ok">✓ ${esc(it.d ? t('rv.yes', { name: letterName(it.d.letter, lang) }) : t('rv.ok'))}</button>
      <button class="rv-err ${a === 'err' ? 'on' : ''}" data-act="rv-err">✗ ${esc(it.d ? t('rv.no') : t('rv.err'))}</button>
    </div>`;
  rvContext(it);
}
/** буква в своём слове (или вся строка — для замечания без вырезки): кусок размеченного снимка с рамкой */
function rvContext(it) {
  const c = $('#rv-ctx');
  const r = chk.res;
  if (!c || !r) return;
  const img = new Image();
  img.onload = () => {
    let x0, y0, x1, y1, box = it.d?.box;
    if (box) {
      const h = box[3] - box[1];
      [x0, y0, x1, y1] = [box[0] - h * 4, box[1] - h * 0.9, box[2] + h * 4, box[3] + h * 0.9];
    } else {
      const lh = r.h / Math.max(1, r.lines);
      const n = it.f.lines[0];
      [x0, y0, x1, y1] = [0, (n - 1.4) * lh, r.w, (n + 0.4) * lh];
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(r.w, x1); y1 = Math.min(r.h, y1);
    c.width = Math.round(x1 - x0);
    c.height = Math.round(y1 - y0);
    const x = c.getContext('2d');
    x.drawImage(img, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    if (box) {
      x.strokeStyle = MARK_COLOR[it.f.code === 'wrong' ? 'bad' : 'unsure'];
      x.lineWidth = 3;
      x.strokeRect(box[0] - x0 - 3, box[1] - y0 - 3, box[2] - box[0] + 6, box[3] - box[1] + 6);
    }
  };
  img.src = r.imageUrl;
}
const rvLine = (it, lang) => (it.d
  ? `<li class="chk-pic"><span class="cp-name"><b>${esc(letterName(it.d.letter, lang))}</b><i class="heb">${it.d.letter}</i></span><img src="${it.d.url}" alt=""><span class="cp-what"><b>${esc(t('rv.isErr'))}</b><small>${esc(t('fc.line', { n: it.d.line }))}, «${esc(it.d.word)}»</small></span></li>`
  : `<li>${esc(findingText(it.f, t))}</li>`);
function rvAnswer(a) {
  rv.ans[rv.pos] = a;
  rv.pos++;
  rvRender();
}
/** итог автоматического разбора — одной из четырёх плашек; res = null — разбор не получился */
function autoBanner(res) {
  const v = autoVerdict(res, chk.quality ?? []);
  const q = (chk.quality ?? []).map((x) => t(`pq.${x}`)).join(', ');
  const n = v.why === 'hard' ? v.hard : v.why === 'soft' ? v.soft || v.doubtful : v.layout;
  return `<div class="auto-v ${v.level}" id="chk-auto"><small>${esc(t('ac.title'))}</small><b>${esc(t(`ac.${v.level}`))}</b>
    <p>${esc(t(`ac.note.${v.why || 'green'}`, { n }))}</p>${q ? `<p class="small">${esc(t('pq.is', { q }))}</p>` : ''}</div>`;
}
/** просмотр окончен: итог запоминается. Буквы образцами почерка сами не становятся — только по отдельной кнопке */
async function rvDone() {
  const items = reviewItems();
  const ans = items.map((_, i) => rv.ans[i] ?? 'ok');
  chk.verdict = { at: Date.now(), ans, errors: ans.filter((a) => a === 'err').length, total: items.length };
  rvClose();
  // при повторном просмотре софер мог назвать ошибкой букву, которую уже добавил в образцы почерка: её нужно убрать.
  // Убрать можно только всё добавленное из этой проверки разом — убираем и возвращаем остальное.
  const errIds = new Set(items.filter((it, i) => ans[i] === 'err' && it.d).map((it) => it.d.i));
  if ([...errIds].some((i) => chk.learned.has(i))) {
    const keep = [...chk.learned].filter((i) => !errIds.has(i));
    const all = chk.addedAll;
    await chkForget(chk.res.tag);
    if (all && !chk.error) await chkLearn('ok');
    if (keep.length && !chk.error) await chkLearn(keep);
  }
  const w = chk.rec && S.works.find((x) => x.id === chk.rec.workId);
  if (w && setSofer(w, chk.rec.id, chk.verdict)) {
    logEvent(w, 'photocheck', { n: chk.verdict.errors });
    w.updated = Date.now();
    commit();
  }
  chk.msg = '';
  render();
  $('#chk-verdict')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
/** буквы, которые софер при просмотре назвал правильными и которые ещё не добавлены в образцы */
const rvGood = () => (chk.verdict ? reviewItems().filter((it, i) => chk.verdict.ans[i] === 'ok' && it.d && !chk.learned.has(it.d.i)).map((it) => it.d.i) : []);
/** просмотр софера — в карточке результата, отдельно от итога программы */
function verdictHtml() {
  const v = chk.verdict;
  if (!v) return '';
  const lang = document.documentElement.lang || 'ru';
  const errs = reviewItems().filter((_, i) => v.ans[i] === 'err');
  const good = rvGood();
  return `<div class="verdict ${v.errors ? 'bad' : 'good'}" id="chk-verdict">
    <p class="rv-big ${v.errors ? 'bad' : 'good'}">${esc(v.errors ? t('rv.sumErr', { n: v.errors }) : t('rv.sumOk'))}</p>
    <p class="muted small">${esc(t('rv.by', { date: shortDate(v.at) }))}</p>
    ${errs.length ? `<ul class="chk-list">${errs.map((it) => rvLine(it, lang)).join('')}</ul>` : ''}
    ${good.length ? `<div class="row"><button class="small" data-act="rv-learn" ${chk.busy ? 'disabled' : ''}>${esc(t('sc.learn', { n: good.length }))}</button></div><p class="muted small">${esc(t('sc.learnNote'))}</p>` : ''}
  </div>`;
}
/** запись проверки в изделие: кнопка или отметка, что уже записано */
function recordHtml() {
  const w = chk.rec && S.works.find((x) => x.id === chk.rec.workId);
  return w ? `<p class="chk-ok">${esc(t('ck.recorded', { work: workLabel(w) }))} <button class="link" data-open="${w.id}">${esc(t('ses.card'))} →</button></p>`
    : `<div class="row"><button class="${chk.verdict ? 'primary' : ''}" data-act="rv-mark" ${chk.busy ? 'disabled' : ''}>${esc(t('ck.rec'))}</button></div>`;
}
/**
 * Запись проверки в изделие: всегда новая запись истории — итог программы, версия, ктав. Просмотр софера
 * дописывается в эту же запись, заключение магиа — в карточке изделия. Этап «проверено магиа» не трогается.
 */
async function rvMark() {
  if (!chk.res || chk.rec) return;
  const kind = chk.res.kind === 'mezuzah' ? 'mezuzah' : null;
  const list = S.works.filter((w) => !w.stages.given && !w.cancelled && (!kind || w.kind === kind));
  if (!list.length) return toast(t('rv.noWorks'));
  const r = await dialog(`<h3>${esc(t('ck.recQ'))}</h3><label><select name="w">${list.map((w) => `<option value="${w.id}">${esc(workLabel(w))}</option>`).join('')}</select></label><p class="muted small">${esc(t('ck.recNote'))}</p>${btns(t('ck.rec'))}`);
  if (r.v !== 'ok') return;
  const w = S.works.find((x) => x.id === r.form.w.value);
  if (!w) return;
  const rec = addCheck(w, newCheck(chk.res, { algo: VERSION, ktav: ktavShare.chosenKtav(), quality: chk.quality ?? [] }));
  logEvent(w, 'autocheck', { res: rec.auto.level });
  if (chk.verdict && setSofer(w, rec.id, chk.verdict)) logEvent(w, 'photocheck', { n: chk.verdict.errors });
  w.updated = Date.now();
  chk.rec = { workId: w.id, id: rec.id };
  commit();
  render();
  toast(t('ck.toast'));
}
/** история проверок по фото в карточке изделия: программа, софер и магиа — тремя раздельными строками */
function checkRow(c, n, w) {
  const a = c.auto;
  const meta = [shortDate(c.at), c.prev ? t('ck.re') : '', c.algo ? t('ck.algo', { v: c.algo }) : '', c.ktav ? t(`fc.ktav.${c.ktav}`) : ''].filter(Boolean).join(' · ');
  const q = a?.quality?.length ? ` · ${t('pq.is', { q: a.quality.map((x) => t(`pq.${x}`)).join(', ') })}` : '';
  const mg = c.magiah;
  return `<div class="ck" data-check="${c.id}">
    <p class="ck-h"><b>${esc(t('ck.n', { n }))}</b> <small>${esc(meta)}</small></p>
    <table class="kv">
      <tr><td>${esc(t('ck.auto'))}</td><td>${a ? `<i class="dot ${a.level}"></i>${esc(t(`ac.${a.level}`))}${a.level === 'red' || a.level === 'orange' ? `<br><small>${esc(t('ck.counts', { hard: a.hard, soft: a.soft || (a.hard ? 0 : a.doubtful) }))}${esc(q)}</small>` : q ? `<br><small>${esc(q.slice(3))}</small>` : ''}` : `<span class="muted">${esc(t('ck.autoNone'))}</span>`}</td></tr>
      <tr><td>${esc(t('ck.sofer'))}</td><td>${c.sofer ? `${esc(c.sofer.errors ? t('ck.soferErr', { n: c.sofer.errors }) : t('ck.soferOk'))}<br><small>${esc(shortDate(c.sofer.at))}</small>` : `<span class="muted">${esc(t('ck.soferNone'))}</span>`}</td></tr>
      <tr><td>${esc(t('ck.magiah'))}</td><td>${mg ? `${esc(t(`mc.r.${mg.result}`))}<br><small>${esc([mg.by, shortDate(mg.at)].filter(Boolean).join(' · '))}${mg.note ? ` — ${esc(mg.note)}` : ''}</small>` : `<span class="muted">${esc(t('mc.none'))}</span>`}</td></tr>
    </table>
    <div class="row"><button class="small" data-magiah="${c.id}">${esc(t(mg ? 'mc.change' : 'mc.add'))}</button></div></div>`;
}
function checksCard(w) {
  const list = w.checks ?? [];
  if (!list.length) return '';
  const rows = list.map((c, i) => checkRow(c, i + 1, w)).reverse();
  return `<section class="card checks"><h3>🔍 ${esc(t('ck.title'))}</h3>
    ${rows[0]}
    ${rows.length > 1 ? `<details><summary>${esc(t('ck.older', { n: rows.length - 1 }))}</summary>${rows.slice(1).join('')}</details>` : ''}
    <p class="muted small">${esc(t('fc.notKosher'))}</p></section>`;
}
async function magiahDialog(workId, checkId) {
  const w = S.works.find((x) => x.id === workId);
  const c = w?.checks?.find((x) => x.id === checkId);
  if (!c) return;
  const m = c.magiah;
  const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const r = await dialog(`<h3>${esc(t('mc.title'))}</h3>
    <label>${esc(t('mc.result'))}<select name="result">${MAGIAH.map((x) => `<option value="${x}" ${m?.result === x ? 'selected' : ''}>${esc(t(`mc.r.${x}`))}</option>`).join('')}</select></label>
    <label>${esc(t('mc.by'))}<input name="by" value="${esc(m?.by ?? w.magiah ?? '')}"></label>
    <label>${esc(t('mc.date'))}<input type="date" name="on" value="${iso(m?.at ?? Date.now())}" max="${iso(Date.now())}"></label>
    <label>${esc(t('mc.note'))}<textarea name="note" rows="2">${esc(m?.note ?? '')}</textarea></label>
    <p class="muted small">${esc(t('mc.hint'))}</p>${btns(t('save'))}`);
  if (r.v !== 'ok') return;
  const f = r.form;
  const at = f.on.value ? noonOf(f.on.value) : Date.now();
  if (!setMagiah(w, c.id, { at, by: f.by.value, result: f.result.value, note: f.note.value })) return;
  logEvent(w, 'magiahcheck', { res: f.result.value, ...(f.by.value.trim() ? { info: f.by.value.trim() } : {}) });
  w.updated = Date.now();
  commit();
  render();
}
/** полный отчёт: каждая буква алфавита — названием и листом всех её вырезок, чтобы софер увидел разбор глазами */
// готовый HTML: буква — в <bdi>, иначе число после неё встаёт не на своё место
const fullTitle = (l, lang) => (l.letter ? `${esc(letterName(l.letter, lang))} <bdi>${l.letter}</bdi>` : esc(t('fc.full.extra')));
const fullMeta = (l) => [l.unsure && t('fc.full.unsure', { n: l.unsure }), l.bad && t('fc.full.bad', { n: l.bad })].filter(Boolean).join(' · ');
function fullReportHtml(lang) {
  const f = chk.full;
  return `<section class="card" id="chk-full"><h3>📄 ${esc(t('fc.full.title'))}</h3>
    <p class="muted small">${esc(t('fc.full.note'))}</p>
    ${f.missing ? `<p class="warn-t">${esc(t('fc.full.missing', { n: f.missing }))}</p>` : ''}
    <div class="row"><button data-act="chk-full-save" ${chk.busy ? 'disabled' : ''}>💾 ${esc(t('fc.full.save'))}</button></div>
    ${f.letters.map((l) => `<div class="sheet"><h4>${fullTitle(l, lang)} — ${l.n}${fullMeta(l) ? ` <small>${esc(fullMeta(l))}</small>` : ''}</h4><img src="${l.url}" alt="" loading="lazy"></div>`).join('')}
  </section>`;
}
const b64of = (u8) => { let o = ''; for (let i = 0; i < u8.length; i += 0x8000) o += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(o); };
/** отчёт отдельным документом: один файл HTML с картинками внутри — открывается в любом браузере, печатается */
async function saveFullReport() {
  const f = chk.full, r = chk.res;
  if (!f || !r) return;
  const lang = document.documentElement.lang || 'ru';
  const head = r.kind === 'mezuzah' ? t('fc.res.mezuzah') : t('fc.res.amud', { n: r.amud });
  const html = `<!doctype html><html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t('fc.full.doc'))}</title><style>body{font:16px/1.45 system-ui,sans-serif;max-width:780px;margin:0 auto;padding:16px;color:#2b2118}h1{font-size:22px}h2{font-size:18px;margin:22px 0 6px;break-after:avoid}h2 small{font-weight:400;color:#b4530a}img{max-width:100%;border:1px solid #ddd;border-radius:8px}p.m{color:#6b5d4f;font-size:14px}</style>
<h1>${esc(t('fc.full.doc'))}</h1><p>${esc(head)} · ${esc(new Date().toLocaleDateString(lang))}</p><p>${esc(sumText(r))}</p>
${byLevel(r.found, 'warning').map((f) => `<p><b>${esc(findingText(f, t))}</b></p>`).join('')}${chkStatus(r) ? `<p><b>${esc(chkStatus(r)[1])}</b></p>` : ''}
${[['hard', 'fc.hard'], ['soft', 'fc.soft'], ['layout', 'fc.layout'], ['gap', 'fc.gap']].map(([lv, title]) => { const fs = byLevel(r.found, lv); return fs.length ? `<h2>${esc(t(title, { n: fs.length }))}</h2><ul>${fs.map((f) => `<li>${esc(findingText(f, t))}</li>`).join('')}</ul>` : ''; }).join('')}
<h2>${esc(t('rv.sumTitle'))}</h2>
${chk.verdict ? `<p><b>${esc(chk.verdict.errors ? t('rv.sumErr', { n: chk.verdict.errors }) : t('rv.sumOk'))}</b> — ${esc(t('rv.by', { date: shortDate(chk.verdict.at) }))}</p>${chk.verdict.errors ? `<ul>${reviewItems().filter((_, i) => chk.verdict.ans[i] === 'err').map((it) => `<li>${esc(findingText(it.f, t))}</li>`).join('')}</ul>` : ''}` : `<p>${esc(t('fc.rep.noVerdict'))}</p>`}
<h2>${esc(t('fc.full.title'))}</h2>
<p class="m">${esc(t('fc.full.note'))}</p>${f.missing ? `<p>${esc(t('fc.full.missing', { n: f.missing }))}</p>` : ''}
${f.letters.map((l) => `<h2>${fullTitle(l, lang)} — ${l.n}${fullMeta(l) ? ` <small>${esc(fullMeta(l))}</small>` : ''}</h2><img src="data:image/jpeg;base64,${b64of(l.jpg)}" alt="">`).join('\n')}
<p class="m">${esc(t('fc.notKosher'))}</p></html>`;
  try {
    const name = `check-report-${today()}-${new Date().toTimeString().slice(0, 5).replace(':', '')}.html`; // две проверки за день — два файла
    toast(t((await shareFile(new TextEncoder().encode(html), name, t('fc.full.doc'), 'text/html')) ? 'fc.full.saved' : 'fc.full.notSaved'));
  } catch {
    toast(t('fc.full.saveFail'));
  }
}
const dropFull = () => { chk.full?.letters.forEach((l) => URL.revokeObjectURL(l.url)); chk.full = null; };
const COV_MIN = 5; // как MIN_SAMPLES в check_photo.py
const AMUDIM = 245; // амудим в эталоне свитка (reference.json)
const MARK_COLOR = { ok: '#2F7D55', unsure: '#C97A12', bad: '#B3372B' };
function fillCheck() {
  const r = chk.res;
  const c = $('#chk-canvas');
  if (!r || !c) return;
  const img = new Image();
  img.onload = () => {
    c.width = r.w;
    c.height = r.h;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, r.w, r.h);
    for (const [x0, y0, x1, y1, v] of r.marks) {
      x.strokeStyle = MARK_COLOR[v];
      x.lineWidth = v === 'ok' ? 2 : 5;
      const pad = v === 'ok' ? 1 : 4;
      x.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
    }
  };
  img.src = r.imageUrl;
  $('#chk-fig').onclick = (e) => e.currentTarget.classList.toggle('zoom');
}
// «Попробовать без настройки»: проверка сразу по встроенной базе почерка; свой почерк можно выучить позже
const SKIP_KEY = 'sofer_check_skip_setup';
const chkSkip = () => { try { return localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; } };
const setChkSkip = (on) => { try { on ? localStorage.setItem(SKIP_KEY, '1') : localStorage.removeItem(SKIP_KEY); } catch {} };
async function refreshSetup() {
  try {
    chk.setupList = await photoCheck.setupList();
    chk.setup = chk.setupList.length;
  } catch {
    chk.setup ??= 0;
  }
}
/** выученные настроечные мезузы: ошибочный снимок можно убрать и снять другой */
const setupListHtml = () => (chk.setupList.length ? `<ul class="setup-list">${chk.setupList.map((m, i) => `<li>✅ ${esc(t('fc.setup.item', { k: i + 1, n: m.n }))} <button class="ghost small" data-chkforget="${esc(m.tag)}" ${chk.busy ? 'disabled' : ''}>${esc(t('fc.setup.remove'))}</button></li>`).join('')}</ul>` : '');
async function chkForgetSetup(tag) {
  const i = chk.setupList.findIndex((m) => m.tag === tag);
  if (i < 0 || chk.busy) return;
  const c = await dialog(`<h3>${esc(t('fc.setup.removeQ', { k: i + 1 }))}</h3><p class="muted">${esc(t('fc.setup.removeNote'))}</p>${btns(t('fc.setup.remove'))}`);
  if (c.v !== 'ok') return;
  chk.log = [];
  return chkForget(tag);
}
async function chkBusy(fn) {
  chk.busy = true;
  chk.error = '';
  chk.stage = 'python';
  render();
  // счётчик рядом с колёсиком: видно, что разбор идёт, а не завис
  const t0 = Date.now();
  const show = () => {
    const p = $('.chk-wait');
    if (!p) return;
    const sec = Math.round((Date.now() - t0) / 1000);
    p.lastChild.textContent = ` ${t(`fc.stage.${chk.stage}`)}${sec >= 5 ? ` · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : ''}`;
  };
  const tick = setInterval(show, 1000);
  try {
    await fn((stage) => {
      chk.stage = stage;
      show();
    });
  } catch (e) {
    const m = String(e?.message ?? e);
    chk.error = m === 'timeout' ? t('fc.error.slow') : m === 'worker' || /no check|NoneType/.test(m) ? t('fc.error.gone') : /not an image/.test(m) ? t('fc.error.image') : /IndexError|ValueError|ZeroDivision|empty|zero-size/.test(m) ? t('fc.error.text') : t('fc.error', { e: m });
  }
  clearInterval(tick);
  chk.busy = false;
  chk.own = await photoCheck.learnedCount().catch(() => 0);
  await refreshSetup();
  if (checkOpen && tab === 'works') render();
}
async function openCheck() {
  checkOpen = true;
  workPage = null;
  go('works');
  if (chk.avail === null) {
    chk.avail = await photoCheck.available();
    chk.own = await photoCheck.learnedCount().catch(() => 0);
    await refreshSetup();
    chk.outbox = await ktavShare.pendingCount();
    if (checkOpen) render();
  }
  shareFlush();
}
// снимки настроечных мезуз, которые ещё не дошли до общей базы почерков
async function shareFlush() {
  const before = chk.outbox;
  chk.outbox = await ktavShare.flush();
  if (chk.outbox !== before && checkOpen && tab === 'works' && !chk.busy) render();
}
function runCheck(file) {
  const what = chk.what === 'amud' ? String(parseInt(chk.amud, 10) || '') : chk.what;
  if (chk.what === 'amud' && !(what >= 1 && what <= AMUDIM)) {
    chk.error = t('fc.error.amud', { n: AMUDIM }); // пустой номер молча превращался в «определить само», чужой — в непонятную ошибку
    return render();
  }
  if (chk.res) {
    URL.revokeObjectURL(chk.res.imageUrl);
    chk.res.doubtful.forEach((d) => URL.revokeObjectURL(d.url));
  }
  dropFull();
  Object.assign(chk, { res: null, msg: '', learned: new Set(), addedAll: false, verdict: null, rec: null, quality: [], failed: false, file });
  return chkBusy(async (stage) => {
    chk.quality = await photoCheck.quality(file).catch(() => []);
    try {
      chk.res = await photoCheck.checkPhoto(file, what, stage);
    } catch (e) {
      chk.failed = true; // разбор не получился: серый итог и предложение повторить
      throw e;
    }
    chk.cov = await photoCheck.start();
    chk.cov = { ...chk.cov, ...(await photoCheck.coverageNow()) };
  });
}
// Настройка почерка: снимки можно выбрать все сразу или добавлять, пока идёт разбор, — они встают в очередь
// и разбираются по одному (два разбора разом телефону не по памяти).
async function queueSetup(files) {
  chk.queue.push(...files);
  if (chk.draining) return void (checkOpen && tab === 'works' && render());
  chk.draining = true;
  chk.log = [];
  try {
    while (chk.queue.length && (chk.setup ?? 0) < photoCheck.SETUP_N) {
      const file = chk.queue.shift();
      await runSetup(file);
      const slow = chk.error === t('fc.error.slow');
      if (chk.error) chk.log.push({ ok: false, text: chk.queue.length || chk.log.length ? `${file.name}: ${chk.error}` : chk.error });
      else if (chk.msg) chk.log.push({ ok: true, text: chk.msg });
      chk.error = chk.msg = '';
      if (slow) break; // телефону не хватает памяти — остальные снимки ждать по три минуты незачем
    }
  } finally {
    chk.draining = false;
    chk.queue = [];
    if ((chk.setup ?? 0) >= photoCheck.SETUP_N) {
      chk.msg = chk.log.filter((l) => l.ok).pop()?.text ?? '';
      chk.log = [];
    }
    if (checkOpen && tab === 'works') render();
  }
}
function runSetup(file) {
  if (chk.res) {
    URL.revokeObjectURL(chk.res.imageUrl);
    chk.res.doubtful.forEach((d) => URL.revokeObjectURL(d.url));
  }
  dropFull();
  Object.assign(chk, { res: null, msg: '', learned: new Set(), addedAll: false });
  const k = (chk.setup ?? 0) + 1;
  return chkBusy(async (stage) => {
    const r = await photoCheck.setupPhoto(file, stage);
    if (!r.ok) {
      chk.error = t(`fc.setup.why.${r.why}`, { n: r.n });
      return;
    }
    // в общую базу почерков — снимок, уменьшенный так же, как для проверки (в фоне: ждать сети не нужно)
    photoCheck.jpegBytes(file, photoCheck.SHARE_SIDE).then((b) => ktavShare.share(b, k)).then((n) => {
      chk.outbox = n ?? chk.outbox;
      if (checkOpen && tab === 'works' && !chk.busy) render();
    }).catch(() => {});
    chk.cov = { coverage: r.coverage, target: r.target, total: r.total };
    chk.msg = k >= photoCheck.SETUP_N ? `${t('fc.setup.added', { k, n: r.added })} ${t('fc.setup.done')}` : t('fc.setup.added', { k, n: r.added });
  });
}
const chkLearn = (which) => chkBusy(async (stage) => {
  stage('data');
  const r = await photoCheck.learn(which, chk.res.tag);
  chk.cov = { coverage: r.coverage, target: r.target, total: r.total };
  if (which === 'ok') chk.addedAll = true;
  else which.forEach((i) => chk.learned.add(i));
  chk.msg = t('fc.added', { n: r.added });
});
const chkForget = (tag) => chkBusy(async (stage) => {
  stage('data');
  const r = await photoCheck.forget(tag);
  if (r.coverage) chk.cov = { coverage: r.coverage, target: r.target, total: r.total };
  chk.learned = new Set();
  chk.addedAll = false;
  chk.msg = t('fc.forgotten', { n: r.forgotten });
});

const overdue = (w) => w.due && !w.stages.sold && !w.stages.given && w.due < today();
/** плашки состояния: производство всегда, продажа, оплата и передача — когда есть что показать */
function lifeChips(w) {
  const pr = prodOf(w);
  const sale = saleOf(w);
  const pay = payOf(w);
  const chip = (text, color, cls = '') => `<i class="lchip ${cls}" style="--c:${color}">${esc(text)}</i>`;
  return `<div class="lchips">${chip(t(`prod.${pr.id}`), pr.color)}${sale !== 'none' ? chip(t(`sale.${sale}`), SALE_COLOR[sale]) : ''}${
    pay.state === 'paid' || pay.state === 'part' || owes(w) ? chip(pay.state === 'part' ? `${t('pay.part')} · ${t('pay.left', { n: money(pay.left) })}` : t(`pay.${pay.state}`), pay.state === 'paid' ? '#315B4B' : '#8A5A0B', pay.state === 'paid' ? '' : 'hollow') : ''}${
    handOf(w) === 'given' ? chip(t('hand.given'), '#5E4A8A') : ''}</div>`;
}
function workCard(w) {
  const nx = atSofer(w) ? prodNext(w) : null;
  const ps = photoSum[w.id];
  const meta = [w.client && `${t('w.client')}: ${w.client}`, w.due && `${t('w.due')}: ${shortDate(at(w.due, 12).getTime())}`].filter(Boolean);
  return `
    <section class="card work">
      <div class="work-h" data-open="${w.id}">${thumb(w)}<span class="wl-t"><b>${esc(workLabel(w))}</b>${meta.length ? `<small>${esc(meta.join(' · '))}</small>` : ''}</span>
        <span class="badges">${ps ? `<i class="badge">${esc(t('w.photoN', { n: ps.n }))}</i>` : ''}${w.photoCheck ? `<i class="badge ${w.photoCheck.errors ? 'late' : 'paid'}">${esc(t(w.photoCheck.errors ? 'w.pcErr' : 'w.pcOk', { n: w.photoCheck.errors }))}</i>` : ''}${overdue(w) ? `<i class="badge late">${esc(t('w.overdue'))}</i>` : ''}</span></div>
      ${lifeChips(w)}
      ${w.note ? `<p class="muted">${esc(w.note)}</p>` : ''}
      <div class="row">
        ${nx ? `<button class="primary" style="background:${nx.color}" data-advance="${w.id}">✓ ${esc(t(`prod.${nx.id}`))}</button>` : ''}
        ${owes(w) ? `<button data-life="pay" data-id="${w.id}">${esc(t('life.payAdd'))}</button>` : ''}
        <button class="ghost" data-open="${w.id}">${esc(t('w.open'))}</button>
      </div>
    </section>`;
}
// --- календарь заказов ----------------------------------------------------------------------
const dayDiff = (a, b) => Math.round((at(a, 12) - at(b, 12)) / 864e5);
const isoOf = (ts) => todayISO(new Date(ts));
const monthTitle = (ym) => new Intl.DateTimeFormat(LANGS[lang()]?.locale, { month: 'long', year: 'numeric' }).format(at(`${ym}-01`, 12));
const heMonth = (iso) => jewishDate(iso).replace(/^\S+\s+/, '');
function dueText(w) {
  const d = dayDiff(w.due, today());
  return d < 0 ? t('cal.late', { n: -d }) : d === 0 ? t('cal.today') : d === 1 ? t('cal.tomorrow') : t('cal.inDays', { n: d });
}
function eventsOn(iso) {
  const out = [];
  for (const w of S.works) {
    for (const st of STAGES) if (w.stages[st.id] && isoOf(w.stages[st.id]) === iso) out.push({ w, st });
    if (w.due === iso) out.push({ w, due: true });
  }
  return out;
}
function agendaRow(w, right, cls = '') {
  const st = stageOf(w) ?? STAGES[0];
  return `<li data-open="${w.id}">${thumb(w)}<span class="wl-t"><b>${esc(workLabel(w))}</b><small>${esc([w.client, t(`stage.${st.id}`)].filter(Boolean).join(' · '))}</small></span><em class="due ${cls}">${esc(right)}</em></li>`;
}
function recheckMsg(w) {
  return t(hebrewParts(today()).month === 'Elul' ? 'rc.textElul' : 'rc.text', { client: w.client || w.buyer || '', what: kindName(w.kind), year: w.stages.given || w.stages.sold ? new Date(w.stages.given || w.stages.sold).getFullYear() : '' }).replace(/^,\s*/, '');
}
async function shareMsg(text) {
  try {
    if (native) return void (await Share.share({ text }));
    if (navigator.share) return void (await navigator.share({ text }));
  } catch (e) {
    if (e?.name === 'AbortError' || /cancel/i.test(String(e?.message))) return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast(t('rc.copied'));
  } catch {
    await dialog(`<p>${esc(text)}</p>`);
  }
}
function viewCalendar() {
  const iso = today();
  const ym = calMonth ?? iso.slice(0, 7);
  const open = S.works.filter((w) => !w.stages.given && !w.stages.sold);
  const dues = open.filter((w) => w.due).sort((a, b) => (a.due < b.due ? -1 : 1));
  const late = dues.filter((w) => w.due < iso);
  const soon = dues.filter((w) => w.due >= iso && w.due <= addDays(iso, 30));
  const toCheck = S.works.filter((w) => !w.stages.checked && !w.stages.given && !w.stages.sold);
  const toGive = S.works.filter((w) => (isFinished(w) || w.stages.sold) && !w.stages.given);
  const checks = S.settings.recheckOn === false ? [] : S.works.map((w) => ({ w, d: nextCheck(w) })).filter((x) => x.d && x.d <= addDays(iso, 60)).sort((a, b) => (a.d < b.d ? -1 : 1));
  const h = hebrewParts(iso);
  const elul = S.settings.elulOn !== false && h.month === 'Elul' ? clientItems(S.works, at(addDays(iso, 1 - h.day), 0).getTime()) : [];
  const block = (title, arr, row) => (arr.length ? `<h4>${esc(title)} <span class="muted">${arr.length}</span></h4><ul class="wlist">${arr.slice(0, 8).map(row).join('')}</ul>` : '');
  // сетка месяца, неделя с воскресенья
  const first = `${ym}-01`;
  const start = addDays(first, -new Date(at(first, 12)).getDay());
  const [yy, mm] = ym.split('-').map(Number);
  const last = addDays(mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, '0')}-01`, -1);
  const cells = [];
  for (let d = start; d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const sel = calDay && calDay.startsWith(ym) ? calDay : ym === iso.slice(0, 7) ? iso : null;
  const selEv = sel ? eventsOn(sel) : [];
  const [pg, ng] = dir() === 'rtl' ? ['›', '‹'] : ['‹', '›'];
  return `
    <section class="card">
      <h3>🗓 ${esc(t('cal.agenda'))}</h3>
      ${block(t('cal.lateT'), late, (w) => agendaRow(w, dueText(w), 'late'))}
      ${block(t('cal.soonT'), soon, (w) => agendaRow(w, dueText(w), w.due <= addDays(iso, 2) ? 'near' : ''))}
      ${block(t('cal.toCheck'), toCheck, (w) => agendaRow(w, t('cal.since', { n: dayDiff(iso, isoOf(w.stages.started)) })))}
      ${block(t('cal.toGive'), toGive, (w) => agendaRow(w, t('cal.since', { n: dayDiff(iso, isoOf(w.stages.sold || w.stages.checked || w.readyAt)) })))}
      ${elul.length ? `<h4>🕯 ${esc(t('rc.elulT'))} <span class="muted">${elul.length}</span></h4><p class="muted small">${esc(t('rc.elulNote'))}</p><ul class="wlist">${elul.map((w) => agendaRow(w, String(new Date(w.stages.given || w.stages.sold).getFullYear()))).join('')}</ul>` : ''}
      ${checks.length ? `<h4>${esc(t('rc.calT'))} <span class="muted">${checks.length}</span></h4><ul class="wlist">${checks.slice(0, 12).map(({ w, d }) => agendaRow(w, d < iso ? t('cal.late', { n: dayDiff(iso, d) }) : yearDate(d), d < iso ? 'late' : '')).join('')}</ul>` : ''}
      ${late.length + soon.length + toCheck.length + toGive.length + checks.length + elul.length ? '' : `<p class="muted">${esc(t('cal.empty'))}</p>`}
      <p class="muted small">${esc(t('cal.dueHint'))}</p>
    </section>
    <section class="card cal">
      <nav class="dnav"><button data-cal="${addDays(first, -1).slice(0, 7)}">${pg}</button><div><b>${esc(monthTitle(ym))}</b><small>${esc(heMonth(first))} — ${esc(heMonth(last))}</small></div><button data-cal="${addDays(last, 1).slice(0, 7)}">${ng}</button></nav>
      <div class="cal-grid">
        ${cells.slice(0, 7).map((d) => `<span class="cal-wd">${esc(weekdayShort(d))}</span>`).join('')}
        ${cells.map((d) => {
          const ev = eventsOn(d);
          const due = ev.filter((e) => e.due);
          const lateDue = due.some((e) => !e.w.stages.given && !e.w.stages.sold && d < iso);
          const cls = [d.slice(0, 7) !== ym && 'out', d === iso && 'today', d === sel && 'sel', restReason(d) && 'rest', due.length && 'has-due', lateDue && 'late'].filter(Boolean).join(' ');
          return `<button class="cal-d ${cls}" data-calday="${d}"><b>${Number(d.slice(8))}</b><span class="dots">${ev.filter((e) => e.st).slice(0, 4).map((e) => `<i style="--c:${e.st.color}"></i>`).join('')}</span></button>`;
        }).join('')}
      </div>
      <div class="legend">${STAGES.map((st) => `<span style="--c:${st.color}">${esc(t(`stage.${st.id}`))}</span>`).join('')}<span class="due-l">${esc(t('w.due'))}</span></div>
    </section>
    ${sel ? `<section class="card"><h3>${esc(civilDate(sel))}</h3><p class="muted">${esc(jewishDate(sel))}${restReason(sel) ? ` · ${esc(t(`rest.${restReason(sel)}`))}` : isCholHamoed(sel) ? ` · ${esc(t('rest.cholHamoed'))}` : ''}</p>
      ${isErev(sel) && cityById(S.settings.city) && !restReason(sel) ? `<p>🕯 ${esc(t('set.candlesAt', { time: clock(candles(sel, S.settings.city)) }))} · ${esc(t('set.workUntil', { time: clock(dayEnd(S, sel)) }))}</p>` : ''}
      ${selEv.length ? `<ul class="wlist">${selEv.map((e) => `<li data-open="${e.w.id}">${thumb(e.w)}<span class="wl-t"><b>${esc(workLabel(e.w))}</b><small>${esc(e.due ? `${t('w.due')}${e.w.client ? ` · ${e.w.client}` : ''}` : t(`stage.${e.st.id}`) + (e.w.info?.[e.st.id] ? ` — ${e.w.info[e.st.id]}` : ''))}</small></span>${e.due ? `<em class="due">${esc(t('w.due'))}</em>` : `<em style="--c:${e.st.color}">${esc(t(`stage.${e.st.id}`))}</em>`}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('cal.nothing'))}</p>`}
    </section>` : ''}`;
}

// --- QR-коды ---------------------------------------------------------------------------------
const qrItem = (w) => ({ text: qrText(w), title: workLabel(w), sub: [w.client, w.stages.started && shortDate(w.stages.started)].filter(Boolean).join(' · ') });
async function showQr(id) {
  const w = S.works.find((x) => x.id === id);
  if (!w) return;
  const r = await dialog(
    `<h3>${esc(t('qr.title'))}</h3>
     <div class="qr-big">${qrSvgFor(qrText(w))}</div>
     <p class="center"><b>${esc(workLabel(w))}</b></p>
     <p class="muted small">${esc(t('qr.note'))}</p>
     <div class="row end"><button value="cancel" class="ghost">${esc(t('done'))}</button><button value="ok" class="primary">${esc(t('qr.save'))}</button></div>`,
  );
  if (r.v !== 'ok') return;
  try {
    await shareFile(await labelPng(qrItem(w), dir()), `qr-${w.kind}-${w.num}.png`, workLabel(w), 'image/png');
  } catch {
    toast(t('qr.err'));
  }
}
async function qrSheet() {
  const list = S.works.filter((w) => !w.stages.sold);
  if (!list.length) return toast(t('w.empty'));
  const r = await dialog(`<h3>${esc(t('qr.sheet'))}</h3><p>${esc(t('qr.sheetQ', { n: list.length, p: Math.ceil(list.length / 12) }))}</p><div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary">${esc(t('qr.save'))}</button></div>`);
  if (r.v !== 'ok') return;
  try {
    const pages = await sheetPngs(list.map(qrItem), dir(), `${t('app.title')} · ${civilDate(today())}`);
    for (let i = 0; i < pages.length; i++) await shareFile(pages[i], `qr-sheet-${today()}${pages.length > 1 ? `-${i + 1}` : ''}.png`, t('qr.sheet'), 'image/png');
  } catch {
    toast(t('qr.err'));
  }
}
let stopScan = null;
function closeScan() {
  stopScan?.();
  stopScan = null;
  $('#scan')?.remove();
}
let lastBad = '';
function foundCode(text) {
  const id = workIdFrom(text);
  if (!id) {
    if (text !== lastBad) toast(t('qr.notOurs'));
    lastBad = text;
    return;
  }
  closeScan();
  if (S.works.some((w) => w.id === id)) return openWork(id);
  toast(t('qr.notHere'));
}
async function openScanner() {
  closeScan();
  document.body.insertAdjacentHTML('beforeend', `<div id="scan"><video muted playsinline></video><div class="scan-frame"></div>
    <div class="scan-bar"><p id="scan-msg">${esc(t('qr.aim'))}</p>
    <div class="row"><label class="btn">${esc(t('qr.photo'))}<input type="file" accept="image/*" capture="environment" data-qrphoto hidden></label><button class="ghost light" data-act="scan-close">✕</button></div></div></div>`);
  try {
    let done = false;
    stopScan = await startCamera($('#scan video'), (code) => {
      if (done) return;
      if (workIdFrom(code)) done = true;
      foundCode(code);
    });
  } catch {
    if ($('#scan-msg')) $('#scan-msg').textContent = t('qr.noCamera');
  }
}
async function scanPhoto(file) {
  try {
    const code = await decodeFile(file);
    if (code) return foundCode(code);
  } catch {}
  if ($('#scan-msg')) $('#scan-msg').textContent = t('qr.notFound');
  else toast(t('qr.notFound'));
}
const defaultCat = (w) => (w.stages.sold || w.stages.given ? 'done' : w.stages.checked ? 'check' : photoSum[w.id] ? 'process' : 'start');
const MARKS = [...PROD.map((x) => x.id), 'sold', 'given'];
const markName = (what) => t(PROD.some((x) => x.id === what) ? `prod.${what}` : what === 'given' ? 'hand.given' : `sale.${what}`);
function histText(h) {
  const why = h.why ? ` — ${t('h.why', { why: h.why })}` : '';
  const info = h.info ? ` — ${h.info}` : '';
  const on = h.on ? ` (${shortDate(h.on)})` : '';
  switch (h.type) {
    case 'started': case 'written': case 'sent': case 'checked': case 'ready': case 'sold': case 'reserved': case 'given':
      return `${markName(h.type)}${info}${on}`;
    case 'payment':
      return h.sum ? `${t('h.payment', { n: money(h.sum) })}${h.how ? ` · ${t(`pay.how.${h.how}`)}` : ''}${info}${h.on ? ` · ${t('h.on', { date: shortDate(h.on) })}` : ''}` : t('h.paymentFlag');
    case 'payvoid': return `${h.sum ? t('h.payvoid', { n: money(h.sum) }) : t('h.payvoidFlag')}${why}`;
    case 'undo': return `${t('h.undo', { what: markName(h.what), date: shortDate(h.was) })}${info}${why}`;
    case 'date': return t('h.date', { what: markName(h.what), from: shortDate(h.was), to: shortDate(h.to) });
    case 'field': {
      const show = (v) => (!v ? '—' : h.what === 'due' ? shortDate(at(v, 12).getTime()) : v);
      return t('h.field', { what: t(`w.${h.what}`), from: show(h.from), to: show(h.to) });
    }
    case 'doc': return t('h.doc', { name: t(`doc.${h.doc}`), num: h.num, n: h.ver });
    case 'photo': return t('h.photo', { n: h.n ?? 1 });
    case 'photocheck': return t(h.n ? 'h.photocheckErr' : 'h.photocheckOk', { n: h.n });
    case 'autocheck': return t('h.autocheck', { res: t(`ac.${h.res}`) });
    case 'magiahcheck': return `${t('h.magiahcheck', { res: t(`mc.r.${h.res}`) })}${info}`;
    case 'session': return `${t('h.session', { time: dur(h.ms ?? 0) })}${h.part ? ` — ${partLabel(h.part)}` : ''}${info}`;
    default: return `${t(`h.${h.type}`)}${h.type === 'unportal' ? info : ''}`;
  }
}
/**
 * «Состояние изделия»: производство, продажа, оплата и передача — четыре строки, у каждой своё состояние и свои
 * действия. Продать можно и неоплаченное, и непереданное; отмена спрашивает причину и остаётся в истории.
 */
function lifeBlock(w) {
  const pr = prodOf(w);
  const nx = prodNext(w);
  const sale = saleOf(w);
  const pay = payOf(w);
  const given = w.stages.given;
  const btn = (act, text, cls = '', arg = '') => `<button class="${cls}" data-life="${act}" data-id="${w.id}"${arg ? ` data-arg="${arg}"` : ''}>${esc(text)}</button>`;
  const undo = (what) => btn('undo', t('life.undo'), 'link', what);
  const line = (key, state, color, note, acts) => `
    <div class="life-row" data-row="${key}">
      <span class="life-k">${esc(t(`life.${key}`))}</span>
      <span class="life-v"><b style="--c:${color}">${esc(state)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span>
      <span class="life-a">${acts}</span>
    </div>`;
  const prodNote = [shortDate(prodAt(w, pr.id)), (pr.id === 'sent' || pr.id === 'checked') && w.magiah].filter(Boolean).join(' · ');
  const saleNote =
    sale === 'sold' ? [shortDate(w.stages.sold), w.buyer].filter(Boolean).join(' · ')
    : sale === 'reserved' ? [shortDate(w.reserved.at), w.reserved.for && t('life.for', { name: w.reserved.for })].filter(Boolean).join(' · ')
    : sale === 'listed' ? t('life.listedNote')
    : sale === 'cancelled' ? [shortDate(w.cancelled.at), w.cancelled.why && t('life.cancelWhy', { why: w.cancelled.why })].filter(Boolean).join(' · ')
    : '';
  const payNote = pay.total > 0 ? [t('pay.got', { got: money(pay.got), total: money(pay.total) }), pay.left > 0 && pay.got > 0 && t('pay.left', { n: money(pay.left) })].filter(Boolean).join(' · ') : pay.state === 'paid' && w.paid ? shortDate(w.paid) : '';
  return `
    <h3>${esc(t('life.title'))}</h3>
    <div class="life">
      ${line('prod', t(`prod.${pr.id}`), pr.color, prodNote, `${nx ? btn('prod', `✓ ${t(`prod.${nx.id}`)}`, 'primary') : ''}${pr.id !== 'started' ? undo(pr.id) : ''}`)}
      <ol class="line">${PROD.map((x) => `<li class="${prodAt(w, x.id) ? 'on' : ''}" style="--c:${x.color}"><span>${esc(t(`prod.${x.id}`))}</span><small>${prodAt(w, x.id) ? shortDate(prodAt(w, x.id)) : '—'}</small></li>`).join('')}</ol>
      ${line('sale', t(`sale.${sale}`), SALE_COLOR[sale], saleNote,
        sale === 'sold' ? undo('sold') : `${btn('sell', `✓ ${t('life.sell')}`, 'primary')}${sale === 'reserved' ? undo('reserved') : btn('reserve', t('life.reserve'))}`)}
      ${line('pay', t(`pay.${pay.state}`), pay.state === 'paid' ? '#315B4B' : pay.state === 'none' ? '#7D7468' : '#8A5A0B', payNote,
        pay.state === 'paid' ? (pay.total > 0 ? '' : btn('payclear', t('life.undo'), 'link')) : btn('pay', t('life.payAdd'), pay.state === 'none' ? '' : 'primary'))}
      ${line('hand', t(`hand.${given ? 'given' : 'not'}`), given ? '#5E4A8A' : '#7D7468', given ? [shortDate(given), w.info?.given].filter(Boolean).join(' · ') : '',
        given ? undo('given') : btn('hand', `✓ ${t('life.handOver')}`, sale === 'sold' ? 'primary' : ''))}
    </div>`;
}
/** паспорт изделия по разделам: идентификация, материалы, производство, проверка, продажа, оплата, передача, обслуживание */
function passport(w) {
  const row = (k, v, raw = false) => (v ? `<tr><td>${esc(t(k))}</td><td>${raw ? v : esc(v)}</td></tr>` : '');
  const day = (ts) => (ts ? civilDate(todayISO(new Date(ts))) : '');
  const part = (key, rows) => (rows ? `<tr class="kv-h"><th colspan="2">${esc(t(`ps.${key}`))}</th></tr>${rows}` : '');
  const pay = payOf(w);
  const sale = saleOf(w);
  const sessions = S.sessions.filter((r) => r.workId === w.id).length + (S.session?.workId === w.id ? 1 : 0);
  const pays = Array.isArray(w.payments) ? [...w.payments].sort((a, b) => a.at - b.at) : [];
  const payRows = pays.map((p) => `<tr class="${p.void ? 'void' : ''}"><td>${esc(shortDate(p.at))}${p.how ? ` · ${esc(t(`pay.how.${p.how}`))}` : ''}${p.note ? `<br><small class="muted">${esc(p.note)}</small>` : ''}${
    p.void ? `<br><small class="muted">${esc(t('pay.voided'))} ${esc(shortDate(p.void.at))}${p.void.why ? ` — ${esc(p.void.why)}` : ''}</small>` : ''}</td><td><span class="sum">${esc(money(p.sum))}</span>${
    p.void ? '' : `<br><button class="link" data-life="void" data-id="${w.id}" data-arg="${esc(p.id)}">${esc(t('pay.void'))}</button>`}</td></tr>`).join('');
  return `<table class="kv">
    ${part('id', row('w.number', String(w.num)) + row('w.what', kindName(w.kind)) + row('w.size', w.size) + row('w.title', w.title) + row('w.started', day(w.stages.started)) + row('ps.uid', `<code>${esc(w.id)}</code>`, true))}
    ${part('materials', row('w.klaf', w.klaf) + row('w.ink', w.ink))}
    ${part('prod', (workMs(S, w.id) >= 60000 ? row('ps.writing', t('ps.sessions', { time: dur(workMs(S, w.id)), n: sessions })) : '') + row('prod.written', day(w.writtenAt))
      + (hasParts(w) && partsSummary(w) ? row(w.kind === 'sefer' ? 'part.amudim' : 'part.parts', partsSummary(w)) : '')
      + (w.due ? row('w.due', `${esc(civilDate(w.due))}${overdue(w) ? ` · <b class="warn-t">${esc(t('w.overdue'))}</b>` : ''}`, true) : '') + row('prod.ready', day(w.readyAt)))}
    ${part('check', row('w.magiah', w.magiah) + row('prod.sent', day(w.sentAt)) + row('prod.checked', day(w.stages.checked))
      + (w.photoCheck ? row('ps.photoCheck', t(w.photoCheck.errors ? 'w.pcErr' : 'w.pcOk', { n: w.photoCheck.errors })) : ''))}
    ${part('sale', (sale !== 'none' ? row('life.sale', t(`sale.${sale}`)) : '') + row('w.client', w.client) + row('w.buyer', w.buyer) + row('ps.reservedFor', w.reserved?.for) + row('w.price', w.price) + row('sale.sold', day(w.stages.sold)))}
    ${part('pay', pay.state === 'none' ? '' : row('life.pay', `<b class="${pay.state === 'paid' ? 'ok' : 'warn-t'}">${esc(t(`pay.${pay.state}`))}</b>${pay.total > 0 && pay.left > 0 ? ` · ${esc(t('pay.left', { n: money(pay.left) }))}` : ''}`, true) + payRows)}
    ${part('hand', (w.stages.given ? row('hand.given', day(w.stages.given)) + row('ps.receiver', w.info?.given) : '') + row('w.phone', w.phone))}
    ${part('service', nextCheck(w) ? row('rc.next', `${esc(yearDate(nextCheck(w)))}${nextCheck(w) < today() ? ` · <b class="warn-t">${esc(t('rc.overdue'))}</b>` : ''}${w.lastCheck ? `<br><small class="muted">${esc(t('rc.last', { d: shortDate(w.lastCheck) }))}</small>` : ''}`, true) : '')}
    ${row('w.note', w.note)}
  </table>`;
}
// --- документы изделия -----------------------------------------------------------------------
const DOC_ICON = { card: '🪪', magiah: '🔍', receipt: '🧾', handover: '🤝', service: '🗓' };
const DOC_PHOTOS = 6;
function docsCard(w) {
  const issued = [...(w.docs ?? [])].sort((a, b) => b.at - a.at);
  return `<section class="card">
    <h3>📄 ${esc(t('doc.title'))}</h3>
    <p class="muted small">${esc(t('doc.intro'))}</p>
    <div class="doc-btns">${DOC_TYPES.map((d) => `<button data-doc="${d}"><span>${DOC_ICON[d]}</span>${esc(t(`doc.${d}`))}</button>`).join('')}</div>
    ${issued.length ? `<h4>${esc(t('doc.issued'))}</h4><ul class="hist">${issued.map((d) => `<li><small>${esc(shortDate(d.at))}</small> ${esc(t(`doc.${d.type}`))} · ${esc(t('doc.num', { num: d.num }))} · ${esc(t('doc.ver', { n: d.ver }))}</li>`).join('')}</ul>` : ''}
  </section>`;
}
/** документ пишется на выбранном языке: на время сборки язык приложения переключается и возвращается обратно */
async function inLang(code, fn) {
  const was = lang();
  setLang(code);
  setDateLang(LANGS[lang()].locale);
  try {
    return await fn();
  } finally {
    setLang(was);
    setDateLang(LANGS[lang()].locale);
  }
}
async function makeDoc(id, type) {
  const w = S.works.find((x) => x.id === id);
  if (!w || !DOC_TYPES.includes(type)) return;
  const st = S.settings;
  const photos = type === 'card' ? await listPhotos(w.id).catch(() => []) : [];
  const r = await dialog(
    `<h3>${DOC_ICON[type]} ${esc(t(`doc.${type}`))}</h3>
     <p class="muted">${esc(workLabel(w))}</p>
     ${type === 'card' ? `<p class="muted small">${esc(t('doc.cardWho'))}</p>` : ''}
     <label>${esc(t('doc.lang'))}</label><select name="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === lang() ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
     ${photos.length ? `<label class="sw"><input type="checkbox" name="photos" checked> ${esc(t('doc.withPhotos', { n: DOC_PHOTOS }))}</label>` : ''}
     <details ${st.docName ? '' : 'open'}><summary>${esc(t('doc.seller'))}</summary>
       <label>${esc(t('doc.sName'))}<input name="sname" autocomplete="name" value="${esc(st.docName || portal.data?.sofer?.name || '')}"></label>
       <label>${esc(t('doc.sContact'))}<input name="scontact" autocomplete="off" value="${esc(st.docContact)}"></label>
       <label>${esc(t('doc.sDetails'))}<textarea name="sdetails" rows="2">${esc(st.docDetails)}</textarea></label>
       <p class="muted small">${esc(t('doc.sNote'))}</p></details>
     ${btns(t('doc.make'))}`,
  );
  if (r.v !== 'ok') return;
  const f = r.form;
  Object.assign(st, { docName: f.sname.value.trim(), docContact: f.scontact.value.trim(), docDetails: f.sdetails.value.trim() });
  const withPhotos = !!f.photos?.checked;
  const code = f.lang.value;
  toast(t('doc.busy'));
  try {
    // сначала готовая работа, потом остальные — самые новые; в документ идёт не больше шести снимков
    const picked = withPhotos ? [...photos].sort((a, b) => (b.cat === 'done') - (a.cat === 'done') || (b.at ?? 0) - (a.at ?? 0)).slice(0, DOC_PHOTOS) : [];
    const urls = (await Promise.all(picked.map((ph) => photoUrl(ph.id).catch(() => '')))).filter(Boolean);
    const doc = issueDoc(S, w, type);
    const { bytes, title } = await inLang(code, async () => {
      const sessions = S.sessions.filter((x) => x.workId === w.id).length + (S.session?.workId === w.id ? 1 : 0);
      const day = (ts) => (ts ? yearDate(todayISO(new Date(ts))) : '');
      const spec = docSpec(type, w, {
        t, day, money, label: workLabel(w), kind: kindName(w.kind), size: w.size ? sizeLabel(w) : '', doc,
        seller: { name: st.docName, contact: st.docContact, details: st.docDetails },
        writing: workMs(S, w.id) >= 60000 ? t('ps.sessions', { time: dur(workMs(S, w.id)), n: sessions }) : '',
        parts: hasParts(w) ? partsSummary(w) : '', partsLabel: t(w.kind === 'sefer' ? 'part.amudim' : 'part.parts'),
        nextCheck: nextCheck(w) ? yearDate(nextCheck(w)) : '', hist: histText, photos: urls.length,
      });
      return {
        title: spec.title,
        bytes: await renderPdf(spec, { dir: dir(), qr: qrText(w), photos: urls, page: (n, of) => t('doc.page', { n, of }),
          info: { title: `${spec.title} ${doc.num}`, author: st.docName, subject: `${workLabel(w)} · ID ${w.id}`, at: doc.at } }),
      };
    });
    commit();
    render();
    toast(t('doc.done', { num: doc.num }));
    await shareFile(bytes, `${doc.num}.pdf`, title, 'application/pdf');
  } catch (e) {
    console.warn(e);
    toast(t('doc.err'));
    render();
  }
}
function viewWorkPage(id) {
  const w = S.works.find((x) => x.id === id);
  const hist = [...(w.history ?? [])].sort((a, b) => b.at - a.at);
  return `
    <button class="ghost back" data-act="wp-back">${esc(t('w.back'))}</button>
    <section class="card work">
      <div class="work-h">${thumb(w, 'thumb big')}<span class="wl-t"><b>${esc(workLabel(w))}</b>${w.client || w.buyer ? `<small>${esc(w.buyer || w.client)}</small>` : ''}</span></div>
      ${lifeBlock(w)}
      <div class="row">
        <button data-edit="${w.id}">${esc(t('w.edit'))}</button>
        ${!isFinished(w) && atSofer(w) && !(S.session?.workId === w.id && isRunning(S)) ? `<button data-sess="${w.id}">✍️ ${esc(t('ses.write'))}</button>` : ''}
      </div>
    </section>
    <section class="card">
      <h3>📷 ${esc(t('w.photos'))} <span class="muted" id="pcount"></span></h3>
      <div id="pgrid" class="pgrid"></div>
      <label class="lbl">${esc(t('w.photoCat'))}</label>
      <select id="pcat">${PHOTO_CATS.map((c) => `<option value="${c}" ${c === defaultCat(w) ? 'selected' : ''}>${esc(t(`pc.${c}`))}</option>`).join('')}</select>
      <div class="row">
        <label class="btn primary">${esc(t('w.camera'))}<input type="file" accept="image/*" capture="environment" data-addphoto hidden></label>
        <label class="btn">${esc(t('w.gallery'))}<input type="file" accept="image/*" multiple data-addphoto hidden></label>
      </div>
      <p class="muted small">${esc(t('w.photosNote'))}</p>
    </section>
    <section class="card">
      <h3>${esc(t('w.passport'))}</h3>
      ${passport(w)}
      <p class="muted small">${esc(t('ps.note'))}</p>
      <div class="row"><button data-qr="${w.id}">${esc(t('qr.btn'))}</button><button class="ghost" data-edit="${w.id}">${esc(t('w.edit'))}</button></div>
      ${(w.stages.given || w.stages.sold) && ['mezuzah', 'tefillin'].includes(w.kind) ? `<div class="row"><button data-act="rechecked">✓ ${esc(t('rc.done'))}</button><button data-act="rc-msg">💬 ${esc(t('rc.msg'))}</button></div>` : ''}
    </section>
    ${checksCard(w)}
    ${docsCard(w)}
    ${portalWorkCard(w)}
    <section class="card">
      <h3>${esc(t('w.history'))}</h3>
      ${hist.length ? `<ul class="hist">${hist.map((h) => `<li><small>${esc(shortDate(h.at))}</small> ${esc(histText(h))}</li>`).join('')}</ul>` : `<p class="muted">—</p>`}
    </section>`;
}
async function fillWorkPage(id) {
  const box = $('#pgrid');
  if (!box) return;
  let ps = [];
  try {
    ps = await listPhotos(id);
  } catch {
    box.innerHTML = `<p class="muted">${esc(t('w.photoErr'))}</p>`;
    return;
  }
  if (workPage !== id || !$('#pgrid')) return;
  $('#pcount').textContent = ps.length ? `(${ps.length})` : '';
  $('#pgrid').innerHTML = ps.length
    ? ps.map((p) => `<figure data-photo-open="${p.id}"><img data-photo="${p.id}" alt=""><figcaption>${esc(t(`pc.${p.cat}`))}<small>${esc(shortDate(p.at))}${p.caption ? ` · ${esc(p.caption)}` : ''}</small></figcaption></figure>`).join('')
    : `<p class="muted">${esc(t('w.noPhotos'))}</p>`;
  hydrate($('#pgrid'));
}
function openWork(id) {
  workPage = id;
  checkOpen = false; // из «Проверки по фото» — в карточку изделия
  tab = 'works';
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'works'));
  render();
  window.scrollTo(0, 0);
}
async function addPhotos(files) {
  const w = S.works.find((x) => x.id === workPage);
  if (!w || !files.length) return;
  const cat = $('#pcat')?.value ?? defaultCat(w);
  toast(t('w.adding'));
  let n = 0;
  for (const f of files) {
    try {
      await addPhoto(w.id, f, cat);
      n++;
    } catch {
      toast(t('w.photoErr'));
    }
  }
  if (!n) return;
  logEvent(w, 'photo', { n });
  w.updated = Date.now();
  commit();
  await refreshPhotos();
  toast(t('w.photoAdded'));
  portalPhotoSync(w);
  render();
}
async function viewPhoto(id) {
  const p = await getPhoto(id);
  if (!p) return;
  const url = await photoUrl(id);
  const r = await dialog(
    `<figure class="viewer"><img src="${url}" alt="" data-zoom></figure>
     <p class="muted small">${esc(t('w.taken', { date: shortDate(p.taken || p.at) }))} · ${p.w}×${p.h} · ${esc(t('w.zoom'))}</p>
     <label>${esc(t('w.photoCatOne'))}</label><select name="cat">${PHOTO_CATS.map((c) => `<option value="${c}" ${c === p.cat ? 'selected' : ''}>${esc(t(`pc.${c}`))}</option>`).join('')}</select>
     <label>${esc(t('w.caption'))}</label><input name="caption" value="${esc(p.caption)}">
     ${btns(t('save'), null, `<button value="delete" class="ghost danger" formnovalidate>${esc(t('chk.del'))}</button>`)}`,
    (f) => f.querySelector('[data-zoom]').addEventListener('click', (e) => e.target.closest('figure').classList.toggle('zoom')),
  );
  if (r.v === 'delete') {
    const c = await dialog(`<h3>${esc(t('w.photoDel'))}</h3><div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary danger-bg">${esc(t('chk.del'))}</button></div>`);
    if (c.v === 'ok') {
      await deletePhoto(id);
      await refreshPhotos();
      render();
    }
    return;
  }
  if (r.v !== 'ok') return;
  await updatePhoto(id, { cat: r.form.cat.value, caption: r.form.caption.value.trim() });
  render();
}
async function workForm(kindId, thenWrite = false) {
  const kind = KINDS.find((k) => k.id === kindId) ?? KINDS[0];
  const r = await dialog(
    `<h3>${esc(t('w.new'))}</h3>
     <label>${esc(t('w.what'))}</label>
     <div class="chips wrap">${KINDS.map((k) => `<button type="button" class="chip ${k.id === kind.id ? 'on' : ''}" data-kind="${k.id}">${esc(kindName(k.id))}</button>`).join('')}</div>
     <label>${esc(t('w.size'))}</label>
     <div class="chips wrap" id="sizes"></div>
     <input name="size" placeholder="${esc(t('w.sizePh'))}">
     <label>${esc(t('w.title'))}</label><input name="title" placeholder="${esc(t('optional'))}">
     <label>${esc(t('w.client'))}</label><input name="client" placeholder="${esc(t('optional'))}">
     <label>${esc(t('w.due'))}</label><input type="date" name="due">
     <label>${esc(t('w.note'))}</label><textarea name="note" rows="2" placeholder="${esc(t('w.notePh'))}"></textarea>
     <input type="hidden" name="kind" value="${kind.id}">
     ${btns(t(thenWrite ? 'ses.startWrite' : 'stage.started'))}`,
    (form) => {
      const sizes = () => {
        const k = KINDS.find((x) => x.id === form.kind.value);
        $('#sizes', form).innerHTML = k.sizes.map((s) => `<button type="button" class="chip" data-size="${esc(sizeText(k, s))}">${esc(sizeText(k, s))}</button>`).join('');
      };
      sizes();
      form.addEventListener('click', (e) => {
        const b = e.target.closest('button[type=button]');
        if (!b) return;
        if (b.dataset.kind) {
          form.kind.value = b.dataset.kind;
          form.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === b));
          sizes();
        } else if (b.dataset.size) {
          form.size.value = b.dataset.size;
          form.querySelectorAll('[data-size]').forEach((x) => x.classList.toggle('on', x === b));
        }
      });
    },
  );
  if (r.v !== 'ok') return;
  const f = r.form;
  const w = newWork(S, { kind: f.kind.value, size: f.size.value.trim(), title: f.title.value.trim(), client: f.client.value.trim(), note: f.note.value.trim() });
  w.due = f.due.value;
  commit(!!w.due);
  if (thenWrite) return startWriting(w.id);
  toast(`${t('stage.started')}: ${workLabel(w)}`);
  render();
}
/** «Начать мезузу / тфилин»: одно касание по размеру — запись со следующим номером создана, письмо началось */
async function quickStart(kindId) {
  const kind = KINDS.find((k) => k.id === kindId);
  const tef = kindId === 'tefillin'; // у тфилина выбирают не размер, а что пишется: рош, яд или пара
  const last = S.works.find((w) => w.kind === kindId);
  const num = S.works.filter((w) => w.kind === kindId).reduce((m, w) => Math.max(m, w.num || 0), 0) + 1;
  const r = await dialog(`<h3>${esc(kindName(kindId))} ${esc(t('num'))}${num}</h3><p class="muted">${esc(t(tef ? 'ses.pickTef' : 'ses.pickSize'))}</p>
    <div class="sizes">${kind.sizes.map((s) => `<button value="size:${s}" class="${s === last?.size ? 'primary' : ''}">${esc(tef && TEF_KINDS.includes(s) ? t(`ses.tef.${s}`) : sizeText(kind, s))}</button>`).join('')}</div>
    <div class="row end"><button value="cancel" class="ghost" formnovalidate>${esc(t('cancel'))}</button>${tef ? '' : `<button value="size:" class="ghost">${esc(t('ses.noSize'))}</button>`}</div>`);
  if (!r.v.startsWith('size:')) return;
  const w = newWork(S, { kind: kindId, size: r.v.slice(5) });
  commit();
  workPage = null;
  checkOpen = false;
  return startWriting(w.id);
}
const quickTefillin = () => quickStart('tefillin');
const quickMezuzah = () => quickStart('mezuzah');
// --- состояние изделия: действия -------------------------------------------------------------
/** одно изменение состояния: сохранить, перерисовать и, если статус для портала стал другим, обновить карточку там */
function lifeDo(w, change, text) {
  const was = statusOf(w);
  if (change() === false) return false;
  w.updated = Date.now();
  commit(true);
  if (text) toast(text);
  render();
  if (statusOf(w) !== was) portalSync(w);
  return true;
}
const noonOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };
/** следующий (или названный) шаг производства */
async function lifeProd(id, step) {
  const w = S.works.find((x) => x.id === id);
  const st = w && PROD.find((x) => x.id === (step || prodNext(w)?.id));
  if (!st || prodAt(w, st.id)) return;
  const name = t(`prod.${st.id}`);
  let info = '';
  if (st.ask) {
    const r = await dialog(
      `<h3>${esc(workLabel(w))}: ${esc(name)}</h3>
       <label>${esc(t(`ask.${st.id}`))}</label><input name="info" autocomplete="off" value="${esc(w.magiah)}">
       ${btns(name)}`,
      (f) => f.info.focus(),
    );
    if (r.v !== 'ok') return;
    info = r.form.info.value.trim();
  }
  lifeDo(w, () => markProd(w, st.id, info), t('life.done', { what: name, work: workLabel(w) }));
}
async function lifeReserve(w) {
  const r = await dialog(
    `<h3>${esc(workLabel(w))}: ${esc(t('sale.reserved'))}</h3>
     <label>${esc(t('life.reserveFor'))}</label><input name="who" autocomplete="off" value="${esc(w.buyer || w.client)}">
     ${btns(t('life.reserve'))}`,
    (f) => f.who.focus(),
  );
  if (r.v !== 'ok') return;
  lifeDo(w, () => reserve(w, r.form.who.value.trim()), t('life.done', { what: t('sale.reserved'), work: workLabel(w) }));
}
/** продажа — цена и покупатель; деньги, полученные сразу, записываются платежом, передача отмечается отдельно */
async function lifeSell(w) {
  const r = await dialog(
    `<h3>${esc(workLabel(w))}: ${esc(t('sale.sold'))}</h3>
     <label>${esc(t('w.price'))}<input name="price" inputmode="decimal" autocomplete="off" value="${esc(w.price)}"></label>
     <label>${esc(t('w.buyer'))}<input name="buyer" autocomplete="off" value="${esc(w.buyer || w.reserved?.for || w.client)}"></label>
     ${payOf(w).state === 'paid' ? '' : `<label>${esc(t('pay.now'))}<input name="got" inputmode="decimal" autocomplete="off"></label>`}
     <p class="muted small">${esc(t('life.sellNote'))}</p>
     ${btns(t('life.sell'))}`,
    (f) => f.price.focus(),
  );
  if (r.v !== 'ok') return;
  const f = r.form;
  lifeDo(w, () => {
    changeField(w, 'price', f.price.value.trim());
    changeField(w, 'buyer', f.buyer.value.trim());
    sell(w);
    const got = priceNum(f.got?.value);
    if (got > 0) addPayment(w, { sum: got });
  }, t('life.done', { what: t('sale.sold'), work: workLabel(w) }));
}
async function lifePay(w) {
  const pay = payOf(w);
  if (pay.state === 'paid') return toast(t('pay.nothing'));
  const priced = pay.total > 0;
  const r = await dialog(
    `<h3>${esc(workLabel(w))}: ${esc(t('life.payAdd'))}</h3>
     ${priced ? `<p class="muted">${esc(t('pay.got', { got: money(pay.got), total: money(pay.total) }))} · ${esc(t('pay.left', { n: money(pay.left) }))}</p>` : `<p class="muted">${esc(t('pay.noPrice'))}</p>`}
     <label>${esc(t('pay.sum'))}<input name="sum" inputmode="decimal" autocomplete="off" value="${priced ? pay.left : ''}" ${priced ? 'required' : ''}></label>
     <label>${esc(t('pay.date'))}<input type="date" name="date" value="${today()}" max="${today()}" required></label>
     <label>${esc(t('pay.how'))}</label><select name="how"><option value=""></option>${['cash', 'transfer', 'card', 'other'].map((h) => `<option value="${h}">${esc(t(`pay.how.${h}`))}</option>`).join('')}</select>
     <label>${esc(t('pay.note'))}<input name="note" autocomplete="off"></label>
     ${btns(t('life.payAdd'))}`,
    (f) => f.sum.select(),
  );
  if (r.v !== 'ok') return;
  const f = r.form;
  const sum = priceNum(f.sum.value);
  if (priced && !(sum > 0)) return;
  const at = f.date.value && f.date.value !== today() ? noonOf(f.date.value) : 0;
  let saved = null;
  lifeDo(w, () => (saved = addPayment(w, { sum, at, how: f.how.value, note: f.note.value.trim() })) !== null, null);
  if (saved) toast(saved.sum ? t('pay.saved', { n: money(saved.sum) }) : t('pay.paid'));
}
async function lifeHand(w) {
  const r = await dialog(
    `<h3>${esc(workLabel(w))}: ${esc(t('hand.given'))}</h3>
     <label>${esc(t('life.handTo'))}</label><input name="who" autocomplete="off" value="${esc(w.buyer || w.reserved?.for || w.client)}">
     ${btns(t('life.handOver'))}`,
    (f) => f.who.focus(),
  );
  if (r.v !== 'ok') return;
  lifeDo(w, () => handOver(w, r.form.who.value.trim()), t('life.done', { what: t('hand.given'), work: workLabel(w) }));
}
/** вопрос «почему?» перед отменой: отметка уходит, запись о ней и причина остаются в истории */
async function askWhy(title, note) {
  const r = await dialog(
    `<h3>${esc(title)}</h3>
     <label>${esc(t('life.why'))}</label><input name="why" autocomplete="off">
     <p class="muted small">${esc(note)}</p>
     ${btns(t('life.undo'))}`,
    (f) => f.why.focus(),
  );
  return r.v === 'ok' ? r.form.why.value.trim() : null;
}
async function lifeUndo(w, what) {
  if (!MARKS.includes(what) && what !== 'reserved') return;
  if (what === 'started' || !markAt(w, what)) return;
  const why = await askWhy(`${workLabel(w)}: ${t('life.undoQ', { what: markName(what) })}`, t('life.undoNote'));
  if (why === null) return;
  lifeDo(w, () => undoMark(w, what, why), t('life.undone', { what: markName(what) }));
}
async function lifeVoid(w, payId) {
  const p = livePayments(w).find((x) => x.id === payId);
  if (!p) return;
  const why = await askWhy(`${workLabel(w)}: ${t('pay.voidQ', { n: money(p.sum), date: shortDate(p.at) })}`, t('pay.voidNote'));
  if (why === null) return;
  lifeDo(w, () => voidPayment(w, payId, why), t('life.undone', { what: t('h.payment', { n: money(p.sum) }) }));
}
async function lifePayClear(w) {
  const why = await askWhy(`${workLabel(w)}: ${t('pay.clear')}?`, t('life.undoNote'));
  if (why === null) return;
  lifeDo(w, () => clearPaidFlag(w, why), t('life.undone', { what: t('pay.paid') }));
}
function lifeAct(act, id, arg) {
  const w = S.works.find((x) => x.id === id);
  if (!w) return;
  switch (act) {
    case 'prod': return lifeProd(id, arg);
    case 'reserve': return lifeReserve(w);
    case 'sell': return lifeSell(w);
    case 'pay': return lifePay(w);
    case 'payclear': return lifePayClear(w);
    case 'hand': return lifeHand(w);
    case 'undo': return lifeUndo(w, arg);
    case 'void': return lifeVoid(w, arg);
  }
}
const dateInput = (ts) => (ts ? todayISO(new Date(ts)) : '');
async function editWork(id) {
  const w = S.works.find((x) => x.id === id);
  if (!w) return;
  const r = await dialog(
    `<h3>${esc(workLabel(w))}</h3>
     <label>${esc(t('w.what'))}</label><select name="kind">${KINDS.map((k) => `<option value="${k.id}" ${k.id === w.kind ? 'selected' : ''}>${esc(kindName(k.id))}</option>`).join('')}</select>
     <label>${esc(t('w.size'))}</label><input name="size" value="${esc(w.size)}">
     <label>${esc(t('w.number'))}</label><input name="num" type="number" min="1" value="${w.num}">
     <label>${esc(t('w.title'))}</label><input name="title" value="${esc(w.title)}">
     <label>${esc(t('w.client'))}</label><input name="client" value="${esc(w.client)}">
     <label>${esc(t('w.buyer'))}</label><input name="buyer" value="${esc(w.buyer)}">
     <label>${esc(t('w.magiah'))}</label><input name="magiah" value="${esc(w.magiah)}">
     <label>${esc(t('w.price'))}</label><input name="price" inputmode="decimal" value="${esc(w.price)}">
     <label>${esc(t('w.klaf'))}</label><input name="klaf" value="${esc(w.klaf)}">
     <label>${esc(t('w.ink'))}</label><input name="ink" value="${esc(w.ink)}">
     <label>${esc(t('w.due'))}</label><input type="date" name="due" value="${esc(w.due)}">
     <label>${esc(t('w.phone'))}</label><input name="phone" type="tel" value="${esc(w.phone)}">
     <label>${esc(t('rc.every'))}</label><select name="recheck">${[['', t('rc.auto')], ['42', t('rc.42')], ['12', t('rc.12')], ['84', t('rc.84')], ['300', t('rc.300')], ['none', t('rc.none')]].map(([v, l]) => `<option value="${v}" ${(w.recheck || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
     <label>${esc(t('rc.dueManual'))}</label><input type="date" name="checkDue" value="${esc(w.checkDue)}">
     <label>${esc(t('w.note'))}</label><textarea name="note" rows="2">${esc(w.note)}</textarea>
     <h4>${esc(t('ed.dates'))}</h4><p class="muted small">${esc(t('ed.datesNote'))}</p>
     ${MARKS.map((m) => `<label>${esc(markName(m))}</label><input type="date" name="d_${m}" value="${dateInput(markAt(w, m))}" max="${today()}">`).join('')}
     ${btns(t('save'), null, `<button value="delete" class="ghost danger" formnovalidate>${esc(t('chk.del'))}</button>`)}`,
  );
  if (r.v === 'delete') {
    const listed = !!(w.portal?.id && portalKey());
    const c = await dialog(`<h3>${esc(t('w.delQ', { what: workLabel(w) }))}</h3>${listed ? `<p class="muted">${esc(t('pt.delAlso'))}</p>` : ''}<div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary danger-bg">${esc(t('chk.del'))}</button></div>`);
    if (c.v === 'ok') {
      // сначала — сессия этой работы (если шла: перерывы по сессии останавливаются), потом сохранение с напоминаниями
      if (S.session?.workId === w.id && isRunning(S)) (S.days[today()] ??= {}).pausedAt = Date.now();
      dropWorkSessions(S, w.id);
      S.works = S.works.filter((x) => x !== w);
      commit(true);
      deleteWorkPhotos(w.id).then(refreshPhotos).catch(() => {});
      workPage = null;
      render();
      // удалённая работа не должна оставаться на витрине: оттуда её потом было бы не убрать из приложения
      if (listed) {
        portalDelete(w.portal.id)
          .catch((e) => { if (!/нет|404/.test(e.message)) toast(t('pt.delFail', { why: portalWhy(e) })); })
          .then(() => loadPortal(true));
      }
    }
    return;
  }
  if (r.v !== 'ok') return;
  const f = r.form;
  const wasStatus = statusOf(w);
  Object.assign(w, {
    kind: f.kind.value, size: f.size.value.trim(), num: Number(f.num.value) || w.num, title: f.title.value.trim(), note: f.note.value.trim(),
    klaf: f.klaf.value.trim(), ink: f.ink.value.trim(), phone: f.phone.value.trim(), recheck: f.recheck.value, checkDue: f.checkDue.value,
  });
  // цена, люди и срок: прежнее значение остаётся в истории
  for (const k of ['client', 'buyer', 'magiah', 'price', 'due']) changeField(w, k, k === 'due' ? f.due.value : f[k].value.trim());
  // даты отметок: новая дата — запись «дата изменена», пустое поле — отмена отметки, дата без отметки — отметка задним числом
  for (const m of MARKS) {
    const v = f[`d_${m}`].value;
    const was = markAt(w, m);
    if (!v) { if (was && m !== 'started') undoMark(w, m, ''); }
    else if (v !== dateInput(was)) was ? changeDate(w, m, noonOf(v)) : markOn(w, m, noonOf(v));
  }
  if (!w.stages.started) w.stages.started = Date.now();
  w.updated = Date.now();
  commit(true); // срок мог измениться — переставить напоминания
  render();
  if (statusOf(w) !== wasStatus) portalSync(w); // даты этапов правили вручную — статус на портале меняется вместе с ними
}

// --- «Учёба» ---------------------------------------------------------------------------------
async function viewStudy() {
  const sw = `<div class="seg">${[['keset', t('study.tabKeset')], ['letter', t('study.tabLetter')]].map(([id, name]) => `<button class="${studyMode === id ? 'on' : ''}" data-mode="${id}">${esc(name)}</button>`).join('')}</div>`;
  return sw + (studyMode === 'letter' ? await viewLetter() : await viewKeset());
}
async function viewLetter() {
  const d = await loadLetters();
  if (!d) return `<section class="card warn"><p>${esc(t('let.none'))}</p></section>`;
  const todayN = letterDayOn(d);
  const n = Math.min(Math.max(1, letterDay ?? todayN), d.count);
  const e = d.days[n - 1];
  const ok = letterRead(d, n);
  const idx = letterIndex(d);
  const [pg, ng] = dir() === 'rtl' ? ['›', '‹'] : ['‹', '›'];
  const since = at(letterCycleStart(d), 0).getTime();
  const read = Object.values(S.lettersDone).filter((x) => x > since).length;
  return `
    <nav class="dnav">
      <button ${n <= 1 ? 'disabled' : ''} data-lday="${n - 1}" aria-label="${esc(t('study.prev'))}">${pg}</button>
      <div><b>${esc(t('study.dayOf', { n, m: d.count }))}</b>${n === todayN ? `<small>${esc(t('let.today'))}</small>` : `<button class="link" data-lday="${todayN}">${esc(t('let.toToday'))}</button>`}</div>
      <button ${n >= d.count ? 'disabled' : ''} data-lday="${n + 1}" aria-label="${esc(t('study.next'))}">${ng}</button>
    </nav>
    <div class="abc" dir="rtl">${idx.map((x) => `<button class="${x.letter === e.letter ? 'on' : ''}" data-lday="${x.day}" title="${esc(x.label)}">${x.letter}</button>`).join('')}</div>
    <section class="card letter">
      <div class="big-letter" lang="he">${e.letter}</div>
      <p class="kicker center">${esc(e.label)}</p>
      <h2 class="he" lang="he" dir="rtl">${esc(e.title)}</h2>
    </section>
    <a class="navlink" href="${NAVIGATOR_URL}#l=${encodeURIComponent(e.letter)}" target="_blank" rel="noopener"><b>${esc(t('let.nav', { letter: e.letter }))}</b><small>${esc(t('let.navHint'))}</small></a>
    <div class="photos">${e.imgs.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" loading="lazy" alt="${esc(e.title)}" onerror="this.closest('a').classList.add('broken')"></a>`).join('')}</div>
    <p class="muted center">${esc(t('let.tapPhoto'))}</p>
    <section class="card text he" lang="he" dir="rtl">${e.text.map((p) => `<p>${esc(p)}</p>`).join('')}</section>
    <div class="row center"><button class="${ok ? '' : 'primary'} wide" data-lread="${n}">${esc(t(ok ? 'study.unmark' : 'study.mark'))}</button></div>
    <p class="muted center">${esc(t('let.read', { n: read }))}</p>
    <p class="credit">${esc(t('let.credit', { date: e.date }))} <a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(t('let.open'))}</a> · <a href="${esc(d.source.url)}" target="_blank" rel="noopener">hebrewstam.blogspot.com</a></p>`;
}
async function viewKeset() {
  const plan = await loadPlan();
  if (!plan) return `<section class="card warn"><p>${esc(t('study.offlineLong'))}</p><button data-act="retry">${esc(t('retry'))}</button></section>`;
  const total = plan.days.length;
  const finished = studyDay == null && dayOn(today(), S.studyStart || today()) > total;
  if (finished) {
    const read = Object.values(S.studyDone).filter((x) => x > 0).length;
    return `<section class="card head"><h2>🎉 ${esc(t('study.doneTitle'))}</h2><p>${esc(t('study.doneText', { n: read, m: total }))}</p>
      <div class="row"><button class="primary" data-act="study-restart">${esc(t('study.restart'))}</button><button data-day="1">${esc(t('study.review'))}</button></div></section>
      <p class="credit">${esc(t('study.credit'))}</p>`;
  }
  const todayN = Math.min(dayOn(today(), S.studyStart || today()), total);
  const n = Math.min(Math.max(1, studyDay ?? todayN), total);
  const entry = plan.days[n - 1];
  // слайды к «Кесет а-Софер» пока только по-русски: на иврите и английском не показываем, пока нет перевода
  const [unit, slides] = await Promise.all([loadUnit(entry.u), lang() === 'ru' ? loadSlides(entry.u) : null]);
  const date = dateOfDay(n, S.studyStart || today());
  const ok = (S.studyDone[n] ?? 0) > 0;
  const sections = unit ? slice(unit, entry) : [];
  const sl = daySlides(slides, unit, entry);
  const [pg, ng] = dir() === 'rtl' ? ['›', '‹'] : ['‹', '›'];
  return `
    <nav class="dnav">
      <button ${n <= 1 ? 'disabled' : ''} data-day="${n - 1}" aria-label="${esc(t('study.prev'))}">${pg}</button>
      <div><b>${esc(t('study.dayOf', { n, m: total }))}</b><small>${esc(civilDate(date))} · ${esc(jewishDate(date))}</small>
        ${n !== todayN ? `<button class="link" data-day="${todayN}">${esc(t('study.toToday'))}</button>` : ''}</div>
      <button ${n >= total ? 'disabled' : ''} data-day="${n + 1}" aria-label="${esc(t('study.next'))}">${ng}</button>
    </nav>
    ${unit ? `
    <section class="card">
      <p class="kicker">${esc(t(unit.src === 'sah' ? 'study.kickerSah' : 'study.kicker'))}</p>
      <h2 class="he" lang="he">${esc(unit.where)}</h2>
      <p class="he sub" lang="he">${esc(unit.title)}</p>
    </section>
    ${sl.length ? `<div class="slides" dir="ltr">${sl.map((s) => `<figure><img src="${slideSrc(entry.u, s.img)}" width="${s.w}" height="${s.h}" loading="lazy" alt=""><figcaption lang="ru"><b>${esc(s.title)}</b><span>${esc(s.text)}</span></figcaption></figure>`).join('')}</div>` : ''}
    <section class="card text he" lang="he" dir="rtl">
      ${sections.map((s) => `<h4>${esc(s.letter)}${s.title ? ` · ${esc(s.title)}` : ''}</h4>${s.parts.map((p) => `<p>${clean(p)}</p>`).join('')}`).join('')}
    </section>
    <div class="row center"><button class="${ok ? '' : 'primary'} wide" data-read="${n}">${esc(t(ok ? 'study.unmark' : 'study.mark'))}</button></div>`
    : `<section class="card warn"><p>${esc(t('study.noText'))}</p><button data-act="retry">${esc(t('retry'))}</button></section>`}
    <p class="credit">${esc(t('study.credit'))}</p>`;
}

// --- «Статистика» ----------------------------------------------------------------------------
function periodFrom(p) {
  const iso = today();
  if (p === 'today') return iso;
  if (p === 'week') return addDays(iso, -new Date().getDay()); // неделя — с воскресенья
  if (p === 'month') return `${iso.slice(0, 8)}01`;
  if (p === 'custom') return statFrom ?? `${iso.slice(0, 8)}01`;
  return `${iso.slice(0, 5)}01-01`;
}
/** [первый день, последний день] периода; свой период может кончаться в прошлом */
function periodRange(p) {
  const from = periodFrom(p);
  let to = p === 'custom' ? statTo ?? today() : today();
  if (to < from) to = from;
  return [from, to];
}
const days1 = (ms) => (ms / 86400000).toFixed(1).replace(/\.0$/, '');
function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
}
function viewStats() {
  const [fromIso, toIso] = periodRange(statPeriod);
  const from = at(fromIso, 0).getTime();
  const to = Math.min(Date.now() + 1, at(addDays(toIso, 1), 0).getTime());
  const ev = stageEvents(from, to);
  const byKind = {};
  for (const w of S.works) if (inRange(w.stages?.started, from, to)) byKind[w.kind] = (byKind[w.kind] ?? 0) + 1;
  const soldKind = {};
  for (const w of S.works) if (inRange(w.stages?.sold, from, to)) soldKind[w.kind] = (soldKind[w.kind] ?? 0) + 1;
  const toCheck = avg(S.works.filter((w) => w.stages.started && inRange(w.stages.checked, from, to)).map((w) => w.stages.checked - w.stages.started));
  const toSold = avg(S.works.filter((w) => w.stages.started && inRange(w.stages.sold, from, to)).map((w) => w.stages.sold - w.stages.started));
  const revenue = S.works.filter((w) => inRange(w.stages?.sold, from, to)).reduce((n, w) => n + priceNum(w.price), 0);
  const received = receivedIn(S.works, from, to); // по датам платежей, частичные тоже
  const unpaidNow = S.works.filter(owes).reduce((n, w) => n + payOf(w).left, 0);
  const now = { started: 0, checked: 0, given: 0 };
  for (const w of S.works) {
    const st = stageOf(w)?.id ?? 'started';
    if (st in now) now[st]++;
  }
  // здоровье
  const recs = Object.entries(S.breaks).filter(([d]) => d >= fromIso && d <= toIso).flatMap(([, a]) => a);
  const done = recs.filter(isDone);
  const skipped = recs.filter((b) => b.skipped);
  const mins = Math.round(done.reduce((s, b) => s + (b.secs || 0), 0) / 60);
  const thDone = Object.fromEntries(BREAK_THEMES.map((th) => [th.id, done.filter((b) => b.theme === th.id).length]));
  const thSkip = Object.fromEntries(BREAK_THEMES.map((th) => [th.id, skipped.filter((b) => b.theme === th.id).length]));
  const worst = BREAK_THEMES.filter((th) => thSkip[th.id]).sort((a, b) => thSkip[b.id] - thSkip[a.id])[0];
  const micro = Object.entries(S.micro).filter(([d]) => d >= fromIso && d <= toIso).reduce((s, [, n]) => s + n, 0);
  let planned = 0;
  // «по расписанию» — только с первого дня в приложении: дни до установки не дают ложных «невыполненных»
  for (let d = fromIso < S.firstDay ? S.firstDay : fromIso; d <= toIso && d <= today(); d = addDays(d, 1)) planned += breakTimes(S, d).filter((x) => x <= Date.now()).length;
  const read = Object.values(S.studyDone).filter((x) => inRange(x, from, to)).length;
  const readAll = Object.values(S.studyDone).filter((x) => x > 0).length;
  const lettersRead = Object.values(S.lettersDone).filter((x) => inRange(x, from, to)).length;
  const checkDays = Object.entries(S.days).filter(([d, v]) => v.check && d >= fromIso && d <= toIso).length;
  // неделя по дням
  let week = '';
  if (statPeriod === 'week') {
    const rows = [];
    for (let k = 0; k < 7; k++) {
      const d = addDays(fromIso, k);
      const e = stageEvents(at(d, 0).getTime(), at(addDays(d, 1), 0).getTime());
      rows.push({ d, e, b: (S.breaks[d] ?? []).filter(isDone).length });
    }
    const max = Math.max(1, ...rows.map((r) => r.e.started + r.e.checked + r.e.given + r.e.sold));
    week = `<section class="card"><h3>${esc(t('st.byDay'))}</h3><div class="wk">${rows.map((r) => `
      <div class="wk-d ${r.d === today() ? 'today' : ''}">
        <div class="wk-bar">${STAGES.map((st) => r.e[st.id] ? `<i style="--c:${st.color};height:${(100 * r.e[st.id]) / max}%" title="${esc(t(`stage.${st.id}`))}: ${r.e[st.id]}"></i>` : '').join('')}</div>
        <small>${esc(weekdayShort(r.d))}</small><small class="muted">⏱${r.b}</small></div>`).join('')}</div>
      <div class="legend">${STAGES.map((st) => `<span style="--c:${st.color}">${esc(t(`stage.${st.id}`))}</span>`).join('')}</div></section>`;
  }
  const num = (v) => (v === null ? '—' : v);
  const kinds = (o) => Object.keys(o).length ? Object.entries(o).map(([k, n]) => `${esc(kindName(k))}: ${n}`).join(' · ') : '—';
  return `
    <div class="chips wrap">${['today', 'week', 'month', 'year', 'custom'].map((p) => `<button class="chip ${statPeriod === p ? 'on' : ''}" data-period="${p}">${esc(t(`st.${p}`))}</button>`).join('')}</div>
    ${statPeriod === 'custom' ? `<div class="grid2 range"><label>${esc(t('st.from'))}<input type="date" data-range="from" value="${fromIso}" max="${today()}"></label><label>${esc(t('st.to'))}<input type="date" data-range="to" value="${toIso}" max="${today()}"></label></div>
    <div class="chips">${[7, 30, 90, 365].map((n) => `<button class="chip" data-last="${n}">${esc(t('st.lastN', { n }))}</button>`).join('')}</div>
    <p class="muted">${esc(t('st.range', { from: civilDate(fromIso), to: civilDate(toIso), n: dayDiff(toIso, fromIso) + 1 }))}</p>` : `<p class="muted">${esc(t('st.since', { date: civilDate(fromIso) }))}</p>`}
    <section class="card">
      <h3>✍️ ${esc(t('st.works'))}</h3>
      <div class="stages">${STAGES.map((st) => `<div class="stage" style="--c:${st.color}"><b>${ev[st.id]}</b>${esc(t(`stage.${st.id}`))}</div>`).join('')}</div>
      <p class="muted">${esc(t('st.eventsNote'))}</p>
      <table class="kv">
        <tr><td>${esc(t('st.startedKinds'))}</td><td>${kinds(byKind)}</td></tr>
        <tr><td>${esc(t('st.soldKinds'))}</td><td>${kinds(soldKind)}</td></tr>
        <tr><td>${esc(t('st.revenue'))}</td><td>${revenue ? money(revenue) : '—'}</td></tr>
        <tr><td>${esc(t('st.received'))}</td><td>${received ? money(received) : '—'}</td></tr>
        <tr><td>${esc(t('st.unpaid'))}</td><td>${unpaidNow ? money(unpaidNow) : '—'}</td></tr>
        <tr><td>${esc(t('st.toCheck'))}</td><td>${toCheck === null ? '—' : esc(t('st.days', { n: days1(toCheck) }))}</td></tr>
        <tr><td>${esc(t('st.toSold'))}</td><td>${toSold === null ? '—' : esc(t('st.days', { n: days1(toSold) }))}</td></tr>
      </table>
      <h4>${esc(t('st.now'))}</h4>
      <table class="kv">
        <tr><td>${esc(t('st.nowStarted'))}</td><td>${now.started}</td></tr>
        <tr><td>${esc(t('st.nowChecked'))}</td><td>${now.checked}</td></tr>
        <tr><td>${esc(t('st.nowGiven'))}</td><td>${now.given}</td></tr>
        ${writtenMs(S, from, to) >= 60000 ? `<tr><td>✍️ ${esc(t('st.written'))}</td><td>${esc(dur(writtenMs(S, from, to)))}</td></tr>` : ''}
      </table>
    </section>
    ${week}
    <section class="card">
      <h3>⏱ ${esc(t('st.health'))}</h3>
      <table class="kv">
        <tr><td>${esc(t('st.breaksDone'))}</td><td>${done.length}${planned ? ` ${esc(t('st.ofPlanned', { n: planned }))}` : ''}</td></tr>
        <tr><td>${esc(t('st.skipped'))}</td><td>${skipped.length}</td></tr>
        <tr><td>${esc(t('st.minutes'))}</td><td>${num(done.length ? mins : null)}</td></tr>
        ${S.settings.microOn || micro ? `<tr><td>${esc(t('st.micro'))}</td><td>${micro}</td></tr>` : ''}
      </table>
      <div class="thstat">${BREAK_THEMES.map((th) => {
        const L = localTheme(th);
        return `<div style="--c:${th.color}"><span>${th.icon} ${esc(L.name)}</span><b>${thDone[th.id]}</b>${thSkip[th.id] ? `<small>${esc(t('st.skippedN', { n: thSkip[th.id] }))}</small>` : ''}</div>`;
      }).join('')}</div>
      <p class="muted">${worst ? esc(t('st.worst', { theme: localTheme(worst).name })) : esc(t('st.noSkips'))}</p>
    </section>
    <section class="card">
      <h3>📖 ${esc(t('st.study'))}</h3>
      <table class="kv">
        <tr><td>${esc(t('st.readPeriod'))}</td><td>${read}</td></tr>
        <tr><td>${esc(t('st.readAll'))}</td><td>${readAll}</td></tr>
        <tr><td>${esc(t('st.letters'))}</td><td>${lettersRead}</td></tr>
        <tr><td>${esc(t('st.checkDays'))}</td><td>${checkDays}</td></tr>
      </table>
    </section>
    <p class="credit">${esc(t('st.later'))}</p>`;
}

// --- «Настройки» -----------------------------------------------------------------------------
function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function downloadCard() {
  return `<section class="card download" id="download">
    <h3>📲 ${esc(t('dl.title'))}</h3>
    <p>${esc(t('dl.text'))}</p>
    <div class="dl-row">
      <div class="qr" aria-label="QR">${qrSvg(APK_URL)}</div>
      <div>
        <a class="btn primary" href="${APK_URL}">${esc(t('dl.apk'))}</a>
        <p class="muted">${esc(t('dl.qr'))}</p>
        <a class="link" href="${RELEASES_URL}" target="_blank" rel="noopener">${esc(t('dl.releases'))}</a>
      </div>
    </div>
    <ol class="muted">${['dl.s1', 'dl.s2', 'dl.s3'].map((k) => `<li>${esc(t(k))}</li>`).join('')}</ol>
    <p class="muted">${esc(t('dl.web'))}</p>
  </section>`;
}
const fmtSec = (n) => (n >= 60 ? `${Math.round(n / 6) / 10} ${t('prog.min')}` : `${n} ${t('prog.sec')}`).replace('.', lang() === 'en' ? '.' : ',');
/** сохранить полный порядок, чтобы перестановки не зависели от будущих новых пунктов */
function programSnapshot() {
  const v = programView(S.program);
  S.program.order = v.map((x) => x.theme.id);
  S.program.items = Object.fromEntries(v.map((x) => [x.theme.id, x.items.map((i) => i.item.id)]));
  return v;
}
function programMove(spec) {
  const parts = spec.split(':');
  const dirn = Number(parts.at(-1));
  programSnapshot();
  const arr = parts[0] === 't' ? S.program.order : S.program.items[parts[1]];
  const id = parts[0] === 't' ? parts[1] : parts[2];
  const k = arr.indexOf(id);
  const n = k + dirn;
  if (k < 0 || n < 0 || n >= arr.length) return;
  [arr[k], arr[n]] = [arr[n], arr[k]];
  commit(true);
  render();
  // кнопку не терять из виду после перерисовки
  document.querySelector(`[data-pmove="${spec}"]`)?.closest('details')?.setAttribute('open', '');
  document.querySelector(`[data-pmove="${spec}"]`)?.focus();
}
function programToggle(spec, on) {
  const [kind, th, item] = spec.split(':');
  const key = kind === 't' ? 'off' : 'itemOff';
  const id = kind === 't' ? th : item;
  const set = new Set(S.program[key] ?? []);
  on ? set.delete(id) : set.add(id);
  S.program[key] = [...set];
  if (kind === 'i') {
    // упражнения со снаряжением включаются явно
    const yes = new Set(S.program.itemOn ?? []);
    on ? yes.add(id) : yes.delete(id);
    S.program.itemOn = [...yes];
  }
  if (programThemes(S.program) === BREAK_THEMES && (S.program.off?.length || S.program.itemOff?.length)) toast(t('prog.allOff'));
  else toast(t('saved'));
  commit(true);
  render();
  if (kind === 'i') document.querySelector(`[data-pon="${spec}"]`)?.closest('details')?.setAttribute('open', '');
}
async function programReset() {
  const r = await dialog(`<h3>${esc(t('prog.reset'))}</h3><p>${esc(t('prog.resetQ'))}</p><div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary">${esc(t('prog.reset'))}</button></div>`);
  if (r.v !== 'ok') return;
  S.program = {};
  commit(true);
  render();
  toast(t('saved'));
}
// --- помощь и «О программе» ------------------------------------------------------------------
function openPage(name) {
  setPage = name;
  if (tab !== 'settings') go('settings');
  else render();
  window.scrollTo(0, 0);
}
const H = () => HELP[lang()] ?? HELP.ru;
function viewHelp() {
  const h = H();
  return `
    <button class="ghost back" data-act="page-back">${dir() === 'rtl' ? '→' : '←'} ${esc(t('set.title'))}</button>
    <h2 class="page-h">❓ ${esc(t('help.title'))}</h2>
    <nav class="card toc" aria-label="${esc(t('help.toc'))}"><h3>${esc(t('help.toc'))}</h3><ol>
      <li><button class="link" data-hjump="h-screens">${esc(t('help.screens'))}</button><small>${h.tabs.map(([x]) => esc(x.replace(/^\S+\s/, ''))).join(' · ')}</small></li>
      <li><button class="link" data-hjump="h-check">${esc(t('fc.open'))}</button></li>
      <li><button class="link" data-hjump="h-workplace">${esc(t('set.workplace'))}</button></li>
      <li><button class="link" data-hjump="h-faq">${esc(t('help.faq'))}</button></li>
      <li><button class="link" data-act="project">${esc(t('project.title'))} →</button></li>
      <li><button class="link" data-act="about">${esc(t('about.title'))} →</button></li>
    </ol></nav>
    <section class="card" id="h-screens"><h3>${esc(t('help.screens'))}</h3>
      ${h.tabs.map(([title, lines], i) => `<details class="hlp" ${i ? '' : 'open'}><summary>${esc(title)}</summary><ul>${lines.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`).join('')}
    </section>
    <section class="card" id="h-check"><h3>${esc(t('fc.open'))}</h3>
      ${checkHelp().map((s) => `<details class="hlp"><summary>${esc(s.title)}</summary>${s.items.map((x) => `<p>${esc(x)}</p>`).join('')}</details>`).join('')}
      <p class="muted small">${esc(t('fc.archiveNote'))}</p>
    </section>
    <section class="card" id="h-workplace"><h3>🪶 ${esc(t('set.workplace'))}</h3>
      <p class="muted small">${esc(t('help.workplaceNote'))}</p>
      ${LESSONS.flatMap(({ theme, items }) => items.map((it) => {
        const x = localItem(it, theme.id);
        return `<details class="hlp"><summary>${esc(x.title)}</summary><p class="muted">${esc(x.purpose)}</p><ol>${x.steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol>${x.right ? `<p><b>${esc(t('br.right'))}</b> ${esc(x.right)}</p>` : ''}${x.mistakes?.length ? `<p><b>${esc(t('br.mistakes'))}</b></p>${list(x.mistakes)}` : ''}${x.tip ? `<p class="muted">✍️ ${esc(x.tip)}</p>` : ''}</details>`;
      })).join('')}
    </section>
    <section class="card" id="h-faq"><h3>${esc(t('help.faq'))}</h3>
      ${h.faq.map(([q, a]) => `<details class="hlp"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
    </section>
    <div class="row center"><button data-act="onb-again">🧭 ${esc(t('onb.again'))}</button><button data-act="project">✡️ ${esc(t('project.title'))}</button><button data-act="about">ℹ️ ${esc(t('about.title'))}</button></div>`;
}
/** «О проекте»: из чего состоит проект и кто его автор */
const CONTACT = 'kosherletter@gmail.com';
function viewProject() {
  const p = H().project;
  const site = 'https://teacherrg.github.io/Helper-soifer/';
  return `
    <button class="ghost back" data-act="page-back">${dir() === 'rtl' ? '→' : '←'} ${esc(t('set.title'))}</button>
    <h2 class="page-h">✡️ ${esc(t('project.title'))}</h2>
    <section class="card"><p>${esc(p.intro)}</p>
      <ul class="proj">${p.parts.map(([name, what]) => `<li><b>${esc(name)}</b> — ${esc(what)}</li>`).join('')}</ul>
      <p><a href="${site}?lang=${lang()}" target="_blank" rel="noopener">${esc(p.link)} ↗</a></p></section>
    <section class="card author"><h3>✍️ ${esc(p.authorTitle)}</h3>${p.author.map((x) => `<p>${esc(x)}</p>`).join('')}<p class="motto">${esc(p.motto)}</p></section>
    <section class="card"><h3>✉️ ${esc(p.contactTitle)}</h3><p>${esc(p.contact)}</p><p><a class="mail" href="mailto:${CONTACT}?subject=${encodeURIComponent(t('app.title') + ' ' + VERSION)}" dir="ltr">${CONTACT}</a></p></section>
    <p class="credit"><bdi lang="he" dir="rtl">© חדר הסופר 5787</bdi></p>
    <div class="row center"><button data-act="help">❓ ${esc(t('help.title'))}</button><button data-act="about">ℹ️ ${esc(t('about.title'))}</button></div>`;
}
function viewAbout() {
  const a = H().about;
  return `
    <button class="ghost back" data-act="page-back">${dir() === 'rtl' ? '→' : '←'} ${esc(t('set.title'))}</button>
    <section class="card about-h"><img src="icons/icon-192.png" alt="" width="72" height="72" onerror="this.remove()"><div><h2>${esc(t('app.title'))}</h2><p class="muted">${esc(t('about.version', { v: VERSION, r: RELEASE || '—' }))}</p></div></section>
    <section class="card"><p>${esc(a.what)}</p><p>${esc(t('fc.about'))}</p><p><b>🎁 ${esc(t('terms.offer'))}</b> ${placesText()}</p></section>
    <section class="card" id="upd"><h3>🔄 ${esc(t('about.updates'))}</h3><p class="muted" id="upd-msg">${esc(t(native ? 'about.updNative' : 'about.updWeb'))}</p>
      <div class="row"><button class="primary" data-act="update">${esc(t('about.check'))}</button></div></section>
    <section class="card"><h3>📚 ${esc(t('about.sources'))}</h3><ul>${[...a.sources, t('fc.aboutLibs')].map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>
    <section class="card" id="terms"><h3>📜 ${esc(t('terms.title'))}</h3><p><b>${esc(t('terms.offer'))}</b> ${placesText()}</p><ul>${t('terms.items').split('|').map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>
    <section class="card"><h3>🔒 ${esc(t('about.privacy'))}</h3><p>${esc(a.privacy)}</p></section>
    <section class="card warn"><p>${esc(a.disclaimer)}</p></section>
    <p class="credit"><a href="https://github.com/${REPO}" target="_blank" rel="noopener">github.com/${REPO}</a> · <a href="https://teacherrg.github.io/Helper-soifer/" target="_blank" rel="noopener">teacherrg.github.io/Helper-soifer</a><br><bdi lang="he" dir="rtl">© חדר הסופר 5787</bdi></p>`;
}
const verNum = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
const newer = (a, b) => {
  const x = verNum(a), y = verNum(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};
/** последний релиз на GitHub; manual — по кнопке (показывает и «уже последняя») */
async function checkUpdate(manual) {
  const box = $('#upd-msg');
  const last = Number(localStorage.getItem('sofer_day_upd_at') || 0);
  if (!manual && Date.now() - last < 6 * 3600e3 && !localStorage.getItem('sofer_day_upd')) return;
  if (box && manual) box.textContent = t('about.checking');
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const tag = String(j.tag_name || '').replace(/^v/, '');
    localStorage.setItem('sofer_day_upd_at', String(Date.now()));
    localStorage.setItem('sofer_day_upd', RELEASE && newer(tag, RELEASE) ? tag : '');
    const b = $('#upd-msg');
    if (!b) return;
    if (RELEASE && newer(tag, RELEASE)) {
      b.innerHTML = `<b>${esc(t('about.newVer', { v: tag }))}</b> ${esc(t(native ? 'about.newNative' : 'about.newWeb'))}`;
      if (native) b.insertAdjacentHTML('afterend', `<div class="row"><a class="btn primary" href="https://github.com/${REPO}/releases/latest/download/sofer-day.apk" target="_blank" rel="noopener">⬇️ ${esc(t('about.download'))}</a></div>`);
    } else b.textContent = t('about.latest', { v: RELEASE || tag });
  } catch {
    const b = $('#upd-msg');
    if (b && manual) b.textContent = t('about.offline');
  }
}

// --- первый запуск ---------------------------------------------------------------------------
let onb = null;
function openOnboarding() {
  onb = { step: 0 };
  let el = $('#onb');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', '<div id="onb"></div>');
    el = $('#onb');
  }
  el.hidden = false;
  drawOnb();
}
const ONB_STEPS = 5;
function drawOnb() {
  const s = S.settings;
  const st = onb.step;
  const opt = (name, v, label, cur) => `<label class="opt ${cur === v ? 'on' : ''}"><input type="radio" name="${name}" value="${v}" ${cur === v ? 'checked' : ''}>${label}</label>`;
  let body = '';
  if (st === 0)
    body = `<div class="onb-hero">✍️</div><h2>${esc(t('onb.hello'))}</h2><p>${esc(t('onb.helloText'))}</p>
      <h4>${esc(t('set.lang'))}</h4><div class="opts">${opt('lang', '', esc(t('set.langAuto')), s.lang || '')}${Object.entries(LANGS).map(([id, l]) => opt('lang', id, esc(l.name), s.lang)).join('')}</div>
      <h4>${esc(t('set.font'))}</h4><div class="opts row3">${FONTS.map((v) => opt('font', v, `<span class="fs-${v}">${esc(t(`set.font.${v}`))}</span>`, s.font ?? 'normal')).join('')}</div>`;
  else if (st === 1)
    body = `<div class="onb-hero">🕯</div><h2>${esc(t('onb.where'))}</h2><p>${esc(t('onb.whereText'))}</p>
      <div class="opts">${opt('land', 'il', esc(t('set.land.il')), inIsrael() ? 'il' : 'abroad')}${opt('land', 'abroad', esc(t('set.land.abroad')), inIsrael() ? 'il' : 'abroad')}</div>
      <label>${esc(t('set.city'))}<select name="city"><option value="">${esc(t('set.cityNone'))}</option>${CITIES.filter((c) => !!c.il === inIsrael()).map((c) => `<option value="${c.id}" ${s.city === c.id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('')}</select></label>
      ${s.city ? `<p class="erev-ok">✓ ${esc(t('onb.cityOk'))}</p>` : ''}`;
  else if (st === 2)
    body = `<div class="onb-hero">⏱</div><h2>${esc(t('onb.hours'))}</h2><p>${esc(t('onb.hoursText'))}</p>
      <div class="grid2"><label>${esc(t('set.start'))}<input type="time" name="start" value="${s.start}"></label><label>${esc(t('set.end'))}<input type="time" name="end" value="${s.end}"></label></div>
      <label>${esc(t('set.interval'))}<select name="interval">${[30, 45, 60, 90].map((n) => `<option value="${n}" ${Number(s.interval) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${s.city ? `<label>${esc(t('set.erevBefore'))}<select name="erevBefore">${[30, 45, 60, 90, 120, 180].map((n) => `<option value="${n}" ${Number(s.erevBefore) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>` : `<label>${esc(t('set.friday'))}<input type="time" name="fridayEnd" value="${s.fridayEnd}"></label>`}`;
  else if (st === 3)
    body = `<div class="onb-hero">🔔</div><h2>${esc(t('onb.notif'))}</h2><p>${esc(t(native ? 'onb.notifText' : 'onb.notifWeb'))}</p>
      <div class="row center"><button class="primary" data-onb="perm">${esc(t('onb.allow'))}</button></div><p class="muted center" id="onb-perm"></p>`;
  else
    body = `<div class="onb-hero">🧭</div><h2>${esc(t('onb.tour'))}</h2>
      <ul class="tour">${TABS.map(([id, ic]) => `<li><span>${ic}</span><div><b>${esc(t(`tab.${id}`))}</b><small>${esc(t(`onb.t.${id}`))}</small></div></li>`).join('')}</ul>
      <p class="muted">${esc(t('onb.helpHint'))}</p>`;
  $('#onb').innerHTML = `<div class="onb">
    <div class="onb-top"><span class="dots">${Array.from({ length: ONB_STEPS }, (_, i) => `<i class="${i === st ? 'on' : i < st ? 'done' : ''}"></i>`).join('')}</span><button class="ghost light small" data-onb="skip">${esc(t('onb.skip'))}</button></div>
    <div class="onb-body">${body}</div>
    <div class="onb-ctl">${st ? `<button class="light" data-onb="back">${esc(t('onb.back'))}</button>` : '<span></span>'}<button class="primary light" data-onb="${st === ONB_STEPS - 1 ? 'done' : 'next'}">${esc(t(st === ONB_STEPS - 1 ? 'onb.start' : 'onb.next'))}</button></div>
  </div>`;
}
async function onbAction(a) {
  if (a === 'next') onb.step = Math.min(ONB_STEPS - 1, onb.step + 1);
  else if (a === 'back') onb.step = Math.max(0, onb.step - 1);
  else if (a === 'perm') {
    const p = await permission(true);
    S.asked = true;
    if (p === 'granted') await exactAlarms(true).catch(() => {});
    const m = $('#onb-perm');
    if (m) m.textContent = t(p === 'granted' ? 'onb.permOk' : 'onb.permNo');
    return;
  } else if (a === 'skip' || a === 'done') {
    S.onboarded = Date.now();
    commit(true);
    $('#onb').hidden = true;
    onb = null;
    render();
    if (a === 'done') toast(t('onb.ready'));
    return;
  }
  drawOnb();
}
function onbChange(el) {
  const s = S.settings;
  if (el.name === 'lang') {
    s.lang = el.value;
    applyLang();
  } else if (el.name === 'font') {
    s.font = el.value;
    applyFont();
  } else if (el.name === 'land') {
    s.land = el.value;
    if (s.city && !!cityById(s.city)?.il !== (el.value === 'il')) s.city = '';
    applyCalendar();
  } else if (el.name === 'city') {
    s.city = el.value;
    s.erevMode = el.value ? 'candles' : 'fixed';
    applyCalendar();
  } else if (el.name === 'interval' || el.name === 'erevBefore') s[el.name] = Number(el.value);
  else if (['start', 'end', 'fridayEnd'].includes(el.name) && el.value) s[el.name] = el.value;
  else return;
  save(S);
  drawOnb();
}

/** ближайший канун: свечи и конец работы — для проверки настройки */
function nextErevInfo() {
  for (let d = today(), k = 0; k < 14; k++, d = addDays(d, 1)) {
    if (!isErev(d) || restReason(d)) continue;
    const c = cityById(S.settings.city);
    const cl = c ? candles(d, c) : null;
    return `<p class="erev-info">🕯 ${esc(civilDate(d))}: ${cl ? esc(t('set.candlesAt', { time: clock(cl) })) + ' · ' : ''}${esc(t('set.workUntil', { time: clock(dayEnd(S, d)) }))}</p>`;
  }
  return '';
}
function viewSettings() {
  const s = S.settings;
  const sumBreaks = Object.values(S.breaks).flat().filter(isDone).length;
  const C = {
    download: `${native ? '' : downloadCard()}`,
    lang: `<section class="card">
      <h3>${esc(t('set.lang'))}</h3>
      <select name="lang">
        <option value="" ${!s.lang ? 'selected' : ''}>${esc(t('set.langAuto'))}</option>
        ${Object.entries(LANGS).map(([id, l]) => `<option value="${id}" ${s.lang === id ? 'selected' : ''}>${l.name}</option>`).join('')}
      </select>
    </section>`,
    theme: `<section class="card">
      <h3>🌓 ${esc(t('set.theme'))}</h3>
      <div class="seg three">${['auto', 'light', 'dark'].map((v) => `<label class="${(s.theme ?? 'auto') === v ? 'on' : ''}"><input type="radio" name="theme" value="${v}" ${(s.theme ?? 'auto') === v ? 'checked' : ''} hidden>${esc(t(`set.theme.${v}`))}</label>`).join('')}</div>
    </section>`,
    day: `<section class="card">
      <h3>${esc(t('set.day'))}</h3>
      <label class="sw"><input type="checkbox" name="breaksOn" ${s.breaksOn ? 'checked' : ''}> ${esc(t('set.breaksOn'))}</label>
      <div class="grid2">
        <label>${esc(t('set.start'))}<input type="time" name="start" value="${s.start}"></label>
        <label>${esc(t('set.end'))}<input type="time" name="end" value="${s.end}"></label>
        <label>${esc(t('set.interval'))}<input type="number" name="interval" min="15" max="180" step="5" value="${s.interval}"></label>
      </div>
      <label>${esc(t('set.breaksBy'))}<select name="breaksBy">${['session', 'clock'].map((v) => `<option value="${v}" ${(s.breaksBy ?? 'session') === v ? 'selected' : ''}>${esc(t(`set.breaksBy.${v}`))}</option>`).join('')}</select></label>
      <p class="muted small">${esc(t('set.breaksByNote'))}</p>
      <p class="muted">${esc(t('set.restNote'))}</p>
    </section>`,
    calendar: `<section class="card" id="calendar">
      <h3>🕯 ${esc(t('set.cal'))}</h3>
      <label>${esc(t('set.land'))}<select name="land">${['auto', 'il', 'abroad'].map((v) => `<option value="${v}" ${(s.land ?? 'auto') === v ? 'selected' : ''}>${esc(t(`set.land.${v}`))}</option>`).join('')}</select></label>
      <p class="muted small">${esc(t(inIsrael() ? 'set.landIl' : 'set.landAbroad'))}</p>
      <label>${esc(t('set.city'))}<select name="city"><option value="">${esc(t('set.cityNone'))}</option>
        <optgroup label="${esc(t('set.cityIl'))}">${CITIES.filter((c) => c.il).map((c) => `<option value="${c.id}" ${s.city === c.id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('')}</optgroup>
        <optgroup label="${esc(t('set.cityAbroad'))}">${CITIES.filter((c) => !c.il).map((c) => `<option value="${c.id}" ${s.city === c.id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('')}</optgroup>
      </select></label>
      <label>${esc(t('set.erev'))}<select name="erevMode"><option value="fixed" ${s.erevMode !== 'candles' ? 'selected' : ''}>${esc(t('set.erev.fixed'))}</option><option value="candles" ${s.erevMode === 'candles' ? 'selected' : ''} ${s.city ? '' : 'disabled'}>${esc(t('set.erev.candles'))}</option></select></label>
      ${s.erevMode === 'candles' && s.city
        ? `<label>${esc(t('set.erevBefore'))}<select name="erevBefore">${[30, 45, 60, 90, 120, 180].map((n) => `<option value="${n}" ${Number(s.erevBefore) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`
        : `<label>${esc(t('set.friday'))}<input type="time" name="fridayEnd" value="${s.fridayEnd}"></label>`}
      ${nextErevInfo()}
      <label class="sw"><input type="checkbox" name="cholOff" ${s.cholOff ? 'checked' : ''}> ${esc(t('set.cholOff'))}</label>
      <p class="muted small">${esc(t('set.cholNote'))}</p>
    </section>`,
    checklist: `<section class="card" id="checklist">
      <h3>📋 ${esc(t('chk.title'))}</h3>
      <label class="sw"><input type="checkbox" name="checkOn" ${s.checkOn !== false ? 'checked' : ''}> ${esc(t('set.checkOn'))}</label>
      ${s.checkOn !== false ? `<label class="sw"><input type="checkbox" name="checkEach" ${s.checkEach ? 'checked' : ''}> ${esc(t('set.checkEach'))}</label>` : ''}
      <ul class="chk set">${CHECK_IDS.map((id) => `<li><label class="sw"><input type="checkbox" data-chk-off="${id}" ${(S.checklist.off ?? []).includes(id) ? '' : 'checked'}> <span><b>${esc(t(`chk.${id}`))}</b><small>${esc(t(`chk.${id}.note`))}</small></span></label></li>`).join('')}
        ${(S.checklist.custom ?? []).map((x) => `<li><span class="sw"><span>✍️ <b>${esc(x.text)}</b></span></span><button class="ghost small" data-chk-del="${x.id}" aria-label="${esc(t('chk.del'))}">✕</button></li>`).join('')}</ul>
      <div class="row"><input id="chk-new" placeholder="${esc(t('chk.addPh'))}" maxlength="120"><button data-act="chk-add">${esc(t('chk.add'))}</button></div>
    </section>`,
    micro: `<section class="card">
      <h3>👁 ${esc(t('set.micro'))}</h3>
      <label class="sw"><input type="checkbox" name="microOn" ${s.microOn ? 'checked' : ''}> ${esc(t('set.microOn'))}</label>
      <label>${esc(t('set.microEvery'))}<select name="microEvery">${[20, 30, 40].map((n) => `<option value="${n}" ${Number(s.microEvery) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <p class="muted">${esc(t('set.microNote'))}</p>
    </section>`,
    portal: portalSettingsCard(),
    study: `<section class="card">
      <h3>${esc(t('set.study'))}</h3>
      <label class="sw"><input type="checkbox" name="studyOn" ${s.studyOn ? 'checked' : ''}> ${esc(t('set.studyOn'))}</label>
      <label>${esc(t('set.time'))}<input type="time" name="studyTime" value="${s.studyTime}"></label>
    </section>`,
    due: `<section class="card">
      <h3>🗓 ${esc(t('set.due'))}</h3>
      <label class="sw"><input type="checkbox" name="dueOn" ${s.dueOn !== false ? 'checked' : ''}> ${esc(t('set.dueOn'))}</label>
      <p class="muted small">${esc(t('set.dueNote'))}</p>
      <label class="sw"><input type="checkbox" name="recheckOn" ${s.recheckOn !== false ? 'checked' : ''}> ${esc(t('set.recheckOn'))}</label>
      <label class="sw"><input type="checkbox" name="elulOn" ${s.elulOn !== false ? 'checked' : ''}> ${esc(t('set.elulOn'))}</label>
      <p class="muted small">${esc(t('set.recheckNote'))}</p>
    </section>`,
    program: `<section class="card" id="program">
      <h3>${esc(t('set.program'))}</h3>
      <p class="muted">${esc(t('prog.note'))}</p>
      <label>${esc(t('prog.size'))}<select data-psize>${Object.keys(SIZES).map((k) => `<option value="${k}" ${(S.program.size ?? 'normal') === k ? 'selected' : ''}>${esc(t(`prog.${k}`))}</option>`).join('')}</select></label>
      <ol class="prog">${programView(S.program).map((v, ti, all) => {
        const L = localTheme(v.theme);
        const nOn = v.items.filter((x) => x.on).length;
        return `<li class="${v.on ? '' : 'off'}" style="--c:${v.theme.color}">
          <div class="prog-h"><label class="sw"><input type="checkbox" data-pon="t:${v.theme.id}" ${v.on ? 'checked' : ''}> ${v.theme.icon} <b>${esc(L.name)}</b></label>
          <span class="mv"><button class="ghost" data-pmove="t:${v.theme.id}:-1" ${ti ? '' : 'disabled'} aria-label="${esc(t('prog.up'))}">▲</button><button class="ghost" data-pmove="t:${v.theme.id}:1" ${ti < all.length - 1 ? '' : 'disabled'} aria-label="${esc(t('prog.down'))}">▼</button></span></div>
          <details><summary>${esc(t('prog.items', { n: nOn, m: v.items.length }))}</summary><p class="muted small">${esc(L.why)}</p>
          ${v.items.some((x) => x.item.optional) ? `<div class="gear"><img src="img/ex/hands_gear.webp" alt="" onerror="this.remove()"><p class="muted small">${esc(t('prog.gear'))}</p></div>` : ''}
          <ol class="prog-i">${v.items.map((x, ii) => {
            const X = localItem(x.item, v.theme.id);
            return `<li class="${x.on ? '' : 'off'}"><label class="sw"><input type="checkbox" data-pon="i:${v.theme.id}:${x.item.id}" ${x.on ? 'checked' : ''}> <span><b>${esc(X.title)}${x.item.optional ? ` <i class="need">${esc(t(`prog.need.${x.item.need}`))}</i>` : ''}</b><small>${esc(X.purpose)} · ${fmtSec(x.item.sec)}</small></span></label>
              <span class="mv"><button class="ghost" data-pmove="i:${v.theme.id}:${x.item.id}:-1" ${ii ? '' : 'disabled'} aria-label="${esc(t('prog.up'))}">▲</button><button class="ghost" data-pmove="i:${v.theme.id}:${x.item.id}:1" ${ii < v.items.length - 1 ? '' : 'disabled'} aria-label="${esc(t('prog.down'))}">▼</button></span></li>`;
          }).join('')}</ol></details></li>`;
      }).join('')}</ol>
      <p class="muted small">${esc(t('prog.hint'))}</p>
      <div class="row"><button class="ghost" data-act="prog-reset">${esc(t('prog.reset'))}</button></div>
      <div class="muted">${safety().map((x) => `<p>${esc(x)}</p>`).join('')}</div>
    </section>`,
    archive: `<section class="card" id="archive">
      <h3>💾 ${esc(t('set.archive'))}</h3>
      <p class="muted">${esc(t('set.archiveNote'))}</p>
      <p class="${S.lastArchive ? 'muted' : 'warn-t'}">${esc(S.lastArchive ? t('set.archiveLast', { date: shortDate(S.lastArchive) }) : t('set.archiveNever'))}</p>
      <div class="row">
        <button class="primary" data-act="archive">${esc(t('set.archiveSave'))}</button>
        <label class="btn">${esc(t('set.archiveLoad'))}<input type="file" accept="application/zip,.zip" data-archive hidden></label>
      </div>
    </section>`,
    backup: `<section class="card">
      <h3>${esc(t('set.backup'))}</h3>
      <p class="muted">${esc(t('set.backupNote', { w: S.works.length, b: sumBreaks, s: Object.values(S.studyDone).filter((x) => x > 0).length }))}</p>
      <p class="muted" id="photos-note"></p>
      <div class="row"><button data-act="export">${esc(t('set.export'))}</button><button data-act="import">${esc(t('set.import'))}</button></div>
    </section>`,
    font: `<section class="card">
      <h3>🔠 ${esc(t('set.font'))}</h3>
      <div class="seg three">${FONTS.map((v) => `<label class="${(s.font ?? 'normal') === v ? 'on' : ''}"><input type="radio" name="font" value="${v}" ${(s.font ?? 'normal') === v ? 'checked' : ''} hidden><span class="fs-${v}">${esc(t(`set.font.${v}`))}</span></label>`).join('')}</div>
      <p class="muted small">${esc(t('set.fontNote'))}</p>
    </section>`
  };
  const sec = SECTIONS.find((x) => setPage === `sec:${x.id}`);
  if (sec)
    return `
    <button class="ghost back" data-act="page-back">${dir() === 'rtl' ? '→' : '←'} ${esc(t('set.title'))}</button>
    <h2 class="page-h">${sec.icon} ${esc(t(`sec.${sec.id}`))}</h2>
    ${sec.cards.map((k) => C[k]).join('\n')}`;
  return `
    ${C.download}
    <ul class="secs card">
      ${SECTIONS.map((x) => `<li><button data-sec="${x.id}"><span class="ic">${x.icon}</span><span class="tx"><b>${esc(t(`sec.${x.id}`))}</b><small class="${x.id === 'data' && !S.lastArchive ? 'warn-t' : ''}">${esc(secSummary(x.id))}</small></span><span class="go">${dir() === 'rtl' ? '‹' : '›'}</span></button></li>`).join('')}
    </ul>
    <ul class="secs card">
      <li><button data-act="help"><span class="ic">❓</span><span class="tx"><b>${esc(t('help.title'))}</b><small>${esc(t('sec.helpSum'))}</small></span><span class="go">${dir() === 'rtl' ? '‹' : '›'}</span></button></li>
      <li><button data-act="project"><span class="ic">✡️</span><span class="tx"><b>${esc(t('project.title'))}</b><small>${esc(t('project.sum'))}</small></span><span class="go">${dir() === 'rtl' ? '‹' : '›'}</span></button></li>
      <li><button data-act="about"><span class="ic">ℹ️</span><span class="tx"><b>${esc(t('about.title'))}</b><small>${esc(t('about.version', { v: VERSION, r: RELEASE || '—' }))}</small></span><span class="go">${dir() === 'rtl' ? '‹' : '›'}</span></button></li>
      <li><button data-act="onb-again"><span class="ic">🧭</span><span class="tx"><b>${esc(t('onb.again'))}</b><small>${esc(t('sec.onbSum'))}</small></span><span class="go">${dir() === 'rtl' ? '‹' : '›'}</span></button></li>
    </ul>
    <p class="credit">${esc(t('set.about', { v: VERSION }))}</p>`;
}
const FONTS = ['normal', 'large', 'xl'];
// разделы настроек: какие карточки в каком разделе
const SECTIONS = [
  { id: 'look', icon: '🎨', cards: ['lang', 'font', 'theme'] },
  { id: 'day', icon: '⏱', cards: ['day', 'micro'] },
  { id: 'calendar', icon: '🕯', cards: ['calendar'] },
  { id: 'health', icon: '💪', cards: ['program'] },
  { id: 'works', icon: '✍️', cards: ['due', 'checklist'] },
  { id: 'portal', icon: '🏷', cards: ['portal'] },
  { id: 'study', icon: '📖', cards: ['study'] },
  { id: 'data', icon: '💾', cards: ['archive', 'backup'] },
];
function secSummary(id) {
  const s = S.settings;
  const on = (v) => t(v ? 'sec.on' : 'sec.off');
  switch (id) {
    case 'look': return [s.lang ? LANGS[s.lang]?.name : t('set.langAuto'), `🔠 ${t(`set.font.${s.font ?? 'normal'}`)}`, `${{ auto: '🌓', light: '☀️', dark: '🌙' }[s.theme ?? 'auto']} ${t(`set.theme.${s.theme ?? 'auto'}`)}`].join(' · ');
    case 'day': return s.breaksOn ? t('sec.daySum', { a: s.start, b: s.end, n: s.interval }) : t('sec.breaksOff');
    case 'calendar': return [t(inIsrael() ? 'set.land.il' : 'set.land.abroad').split(' — ')[0], cityById(s.city) ? cityName(cityById(s.city)) : null].filter(Boolean).join(' · ');
    case 'health': {
      return t('sec.healthSum', { n: programView(S.program).filter((x) => x.on).length, size: t(`prog.${S.program?.size ?? 'normal'}`).split(' — ')[0] });
    }
    case 'works': return `${t('set.due')}: ${on(s.dueOn !== false)} · ${t('sec.recheck')}: ${on(s.recheckOn !== false)} · ${t('chk.title')}: ${on(s.checkOn !== false)}`;
    case 'portal': return portal.data?.sofer ? t('pt.sumOn', { name: portal.data.sofer.name, n: portal.data.items.length }) : t('pt.sumOff');
    case 'study': return s.studyOn ? t('sec.studySum', { time: s.studyTime }) : t('sec.off');
    case 'data': return S.lastArchive ? t('set.archiveLast', { date: shortDate(S.lastArchive) }) : t('set.archiveNever');
  }
  return '';
}
function applyFont() {
  const v = S.settings.font ?? 'normal';
  if (v === 'normal') delete document.documentElement.dataset.font;
  else document.documentElement.dataset.font = v;
}
function onSettingChange(e) {
  const el = e.target;
  if (!el.name || !(el.name in DEFAULTS)) return;
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.name === 'interval') v = Math.min(180, Math.max(15, Number(v) || 60));
  if (el.name === 'microEvery') v = Number(v) || 20;
  if (el.name === 'erevBefore') v = Number(v) || 60;
  if (el.type === 'time' && !v) return;
  S.settings[el.name] = v;
  if (el.name === 'lang') applyLang();
  if (el.name === 'theme') applyTheme();
  if (el.name === 'font') applyFont();
  if (['land', 'city', 'cholOff'].includes(el.name)) {
    // календарь меняет, какие дни учебные: «сегодняшняя» порция курса остаётся той же
    const n = S.studyStart ? dayOn(today(), S.studyStart) : 0;
    applyCalendar();
    if (n) S.studyStart = startFor(n);
  }
  commit(true);
  if (['lang', 'theme', 'font', 'land', 'city', 'erevMode', 'erevBefore', 'fridayEnd', 'cholOff', 'checkOn', 'breaksBy'].includes(el.name)) render();
  toast(t('saved'));
}

// --- события ---------------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  const open = document.querySelector('details.hdr-lang[open]');
  if (open && !open.contains(e.target)) open.removeAttribute('open');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelector('details.hdr-lang[open]')?.removeAttribute('open');
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button, [data-letter], [data-go], [data-edit], [data-open], [data-photo-open], [data-calday]');
  if (!b) return;
  const d = b.dataset;
  if (d.onb) return onbAction(d.onb);
  if (d.sec) return openPage(`sec:${d.sec}`);
  if (d.tab) {
    if (d.tab === 'works') (workPage = null), (checkOpen = false);
    if (d.tab === 'settings') setPage = null;
    return go(d.tab);
  }
  if (d.open) return openWork(d.open);
  if (d.qr) return showQr(d.qr);
  if (d.wmode) {
    workMode = d.wmode;
    localStorage.setItem('sofer_day_wmode', workMode);
    return render();
  }
  if (d.cal) {
    calMonth = d.cal;
    calDay = null;
    return render();
  }
  if (d.calday) {
    calDay = d.calday;
    if (d.calday.slice(0, 7) !== (calMonth ?? today().slice(0, 7))) calMonth = d.calday.slice(0, 7);
    return render();
  }
  if (d.photoOpen) return viewPhoto(d.photoOpen);
  if (d.sess) return startWriting(d.sess);
  if (d.copy) return navigator.clipboard?.writeText(d.copy).then(() => toast(t('pt.copied'))).catch(() => {});
  if (d.chklearn) return chkLearn([Number(d.chklearn)]);
  if (d.chkforget) return chkForgetSetup(d.chkforget);
  if (d.filter) {
    workFilter = d.filter;
    workQuery = '';
    workPage = null;
    return go('works');
  }
  if (d.period) {
    statPeriod = d.period;
    return render();
  }
  if (d.last) {
    statTo = today();
    statFrom = addDays(statTo, -(Number(d.last) - 1));
    return render();
  }
  if (d.pmove) return programMove(d.pmove);
  if (d.chkDel) {
    S.checklist.custom = (S.checklist.custom ?? []).filter((x) => x.id !== d.chkDel);
    commit();
    return render();
  }
  if (d.act === 'prog-reset') return programReset();
  if (d.advance) return lifeProd(d.advance);
  if (d.life) return lifeAct(d.life, d.id || workPage, d.arg);
  if (d.doc) return makeDoc(workPage, d.doc);
  if (d.magiah) return magiahDialog(workPage, d.magiah);
  if (d.edit) return editWork(d.edit);
  if (d.mode) {
    studyMode = d.mode;
    localStorage.setItem('sofer_day_mode', studyMode);
    return render();
  }
  if (d.lday) {
    letterDay = Number(d.lday);
    render();
    return window.scrollTo(0, 0);
  }
  if (d.hlang) {
    b.closest('details')?.removeAttribute('open');
    if (d.hlang !== lang() || !S.settings.lang) {
      S.settings.lang = d.hlang;
      applyLang();
      commit(true);
      render();
    }
    return;
  }
  if (d.hjump) {
    const el = document.getElementById(d.hjump);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (d.lread) {
    const n = Number(d.lread);
    const L = await loadLetters();
    const on = !(L ? letterRead(L, n) : (S.lettersDone[n] ?? 0) > 0);
    S.lettersDone[n] = on ? Date.now() : -Date.now();
    commit();
    if (on) toast(t('study.readToast'));
    return render();
  }
  if (d.letter) {
    studyMode = 'letter';
    localStorage.setItem('sofer_day_mode', studyMode);
    letterDay = null;
    e.stopPropagation();
    return go('study');
  }
  if (d.day) {
    studyDay = Number(d.day);
    return render();
  }
  if (d.read) {
    const n = Number(d.read);
    const on = !((S.studyDone[n] ?? 0) > 0);
    S.studyDone[n] = on ? Date.now() : -Date.now();
    commit();
    if (on) toast(t('study.readToast'));
    return render();
  }
  if (d.go) return go(d.go);
  const iso = today();
  switch (d.act) {
    case 'break': return openBreak();
    case 'br-begin':
      br.phase = 'ex';
      br.i = 0;
      startItem();
      return drawBreak();
    case 'br-skip':
      logSession(false);
      toast(t('br.skippedToast'));
      return closeBreak();
    case 'br-close':
      if (br.mode === 'session' && br.phase === 'ex') {
        logSession(false);
        toast(t('br.skippedToast'));
      } else if (br.phase === 'done') logSession(true);
      return closeBreak();
    case 'br-run':
      br.running = !br.running;
      clearInterval(br.t);
      if (br.running) br.t = setInterval(tickBreak, 1000);
      return redrawKeepScroll();
    case 'br-next': {
      clearInterval(br.t);
      const items = br.sess.items;
      br.doneIds.push(items[br.i].id);
      if (br.i === items.length - 1) {
        if (br.mode === 'micro') {
          S.micro[iso] = (S.micro[iso] ?? 0) + 1;
          commit();
          toast(t('br.microToast'));
          return closeBreak();
        }
        br.phase = 'done';
        return drawBreak();
      }
      br.i++;
      startItem();
      drawBreak();
      $('#break').scrollTop = 0;
      return;
    }
    case 'br-save':
      logSession(true);
      toast(t('br.savedToast'));
      return closeBreak();
  }
  const day = (S.days[iso] ??= {});
  switch (d.act) {
    case 'portal-req': return portalRequests();
    case 'portal-setup': return openPage('sec:portal');
    case 'pt-hide': localStorage.setItem('sofer_day_pt_hide', '1'); return render();
    case 'portal-connect': return portalConnect();
    case 'portal-apply': return portalApplyDialog();
    case 'portal-disconnect': return portalDisconnect();
    case 'portal-publish': return portalPublish();
    case 'portal-remove': return portalRemove();
    case 'sess-pause': return sessPause();
    case 'sess-resume': return sessResume();
    case 'sess-note': return sessNote();
    case 'sess-part': return sessChangePart();
    case 'sess-end': return sessEnd();
    case 'day-end': return closeDay();
    case 'day-note': return dayNote();
    case 'day-report': return showDayReport();
    case 'plan-done': {
      const p = planFor(S, today());
      if (p) (S.days[today()] ??= {}).planDone = p.from;
      commit();
      return render();
    }
    case 'due-start': {
      const k = dueNow?.kind;
      dueNow = null;
      return k === 'micro' ? openMicro() : openBreak();
    }
    case 'due-later':
      dueNow = null;
      return render();
    case 'day-off':
      closeSession('');
      delete day.pausedAt;
      day.off = true;
      commit(true);
      return render();
    case 'day-on':
      day.off = false;
      delete day.endedAt;
      delete day.pausedAt;
      if (S.settings.breaksBy === 'session' && day.startedAt && !isRunning(S)) day.pausedAt = Date.now(); // перерывы ждут письма
      commit(true);
      return render();
    case 'start-mezuzah': return quickMezuzah();
    case 'new-work': return workForm('other', tab === 'day' || tab === 'home');
    case 'sess-open': return S.session && openWork(S.session.workId);
    case 'perm':
      await permission(true);
      commit(true);
      return render();
    case 'exact':
      await exactAlarms(true);
      return render();
    case 'retry': return render();
    case 'study-restart': {
      const c = await dialog(`<h3>${esc(t('study.restartQ'))}</h3>${btns(t('study.restart'))}`);
      if (c.v !== 'ok') return;
      S.studyStart = today();
      S.studyDone = {};
      studyDay = null;
      commit(true);
      return render();
    }
    case 'micro': return openMicro();
    case 'archive': return saveArchive();
    case 'help': return openPage('help');
    case 'about': return openPage('about');
    case 'project': return openPage('project');
    case 'page-back': return openPage(null);
    case 'update': return checkUpdate(true);
    case 'onb-again': return openOnboarding();
    case 'checklist': return openChecklist().then(render);
    case 'chk-add': return checklistAdd();
    case 'scan': return openScanner();
    case 'chk-open': return openCheck();
    case 'lamp': return lampOpen();
    case 'lamp-close': return lampClose();
    case 'lamp-tone': return lampTone();
    case 'chk-help':
      checkOpen = false;
      return openPage('help');
    case 'home':
      closeScan();
      workPage = null;
      checkOpen = false;
      setPage = null;
      return go('home');
    case 'chk-back':
      checkOpen = false;
      return render();
    case 'chk-full': return chkBusy(async (stage) => {
      stage('report');
      chk.full = await photoCheck.fullReport();
    }).then(() => $('#chk-full')?.scrollIntoView({ behavior: 'smooth' }));
    case 'chk-full-save': return saveFullReport();
    case 'rv-open': return rvOpen();
    case 'rv-close': return rvClose();
    case 'rv-ok': return rvAnswer('ok');
    case 'rv-err': return rvAnswer('err');
    case 'rv-prev': rv.pos = Math.max(0, rv.pos - 1); return rvRender();
    case 'rv-done': return rvDone();
    case 'rv-confirm': rv.ans = []; return rvDone();
    case 'rv-mark': return rvMark();
    case 'rv-learn': { const good = rvGood(); return good.length ? chkLearn(good) : null; }
    case 'chk-retry': return chk.file && runCheck(chk.file);
    case 'chk-addok': return chkLearn('ok');
    case 'chk-forget': return chkForget(chk.res.tag);
    case 'chk-base': return chkBusy(async (stage) => (chk.cov = await photoCheck.start(stage)));
    case 'chk-skip': setChkSkip(true); chk.error = chk.msg = ''; chk.log = []; return render();
    case 'chk-setup': setChkSkip(false); chk.error = chk.msg = ''; return render();
    case 'chk-clear': {
      const c = await dialog(`<h3>${esc(t('fc.ownClearQ', { n: chk.own }))}</h3><div class="row end"><button value="cancel" class="ghost">${esc(t('no'))}</button><button value="ok" class="primary danger-bg">${esc(t('delete'))}</button></div>`);
      return c.v === 'ok' ? chkForget() : null;
    }
    case 'scan-close': return closeScan();
    case 'qr-sheet': return qrSheet();
    case 'start-tefillin': return quickTefillin();
    case 'wp-back':
      workPage = null;
      render();
      return window.scrollTo(0, 0);
    case 'rechecked': {
      const w = S.works.find((x) => x.id === workPage);
      if (!w) return;
      w.lastCheck = Date.now();
      w.checkDue = '';
      logEvent(w, 'recheck');
      w.updated = Date.now();
      commit(true);
      toast(t('rc.saved', { d: nextCheck(w) ? yearDate(nextCheck(w)) : '—' }));
      return render();
    }
    case 'rc-msg': {
      const w = S.works.find((x) => x.id === workPage);
      return w && shareMsg(recheckMsg(w));
    }
    case 'stats-month':
      statPeriod = 'month';
      return go('stats');
    case 'dl-hide':
      localStorage.setItem('sofer_day_dl_hide', '1');
      return render();
    case 'dl-show':
      go('settings');
      return $('#download')?.scrollIntoView();
    case 'export': {
      const text = exportText(S);
      try {
        await navigator.clipboard.writeText(text);
        toast(t('set.exported'));
      } catch {
        await dialog(`<h3>${esc(t('set.backup'))}</h3><textarea rows="8" readonly>${esc(text)}</textarea><div class="row end"><button value="ok" class="primary">${esc(t('done'))}</button></div>`, (f) => f.querySelector('textarea').select());
      }
      return;
    }
    case 'import': {
      const r = await dialog(`<h3>${esc(t('set.import'))}</h3><p class="muted">${esc(t('set.importNote'))}</p><textarea name="t" rows="8"></textarea>${btns(t('set.restore'))}`);
      if (r.v !== 'ok') return;
      try {
        S = importText(r.form.t.value.trim());
        applyLang();
        commit(true);
        toast(t('set.restored'));
        render();
      } catch {
        toast(t('set.badBackup'));
      }
      return;
    }
  }
});
// Выбор файла: пока открыта камера или галерея, приложение уходит в фон, а по возвращении экран перерисовывается —
// кнопка, на которую нажали, уже не на странице, и её «change» до document не всплывает. Поэтому слушаем и саму кнопку.
document.addEventListener('click', (e) => {
  const i = e.target;
  if (!i.matches?.('input[type=file]') || i.closest('dialog') || i.dataset.direct) return;
  i.dataset.direct = '1';
  i.addEventListener('change', (ev) => !i.isConnected && onChange(ev));
}, true);
document.addEventListener('change', onChange);
function onChange(e) {
  if (e.target.closest('#onb')) return onbChange(e.target);
  if (e.target.matches('input[data-range]')) {
    if (!e.target.value) return;
    if (e.target.dataset.range === 'from') statFrom = e.target.value;
    else statTo = e.target.value;
    if (statFrom && statTo && statTo < statFrom) [statFrom, statTo] = [statTo, statFrom];
    return render();
  }
  if (e.target.matches('input[data-chk-off]')) {
    const off = new Set(S.checklist.off ?? []);
    e.target.checked ? off.delete(e.target.dataset.chkOff) : off.add(e.target.dataset.chkOff);
    S.checklist.off = [...off];
    commit();
    return toast(t('saved'));
  }
  if (e.target.matches('input[data-pon]')) return programToggle(e.target.dataset.pon, e.target.checked);
  if (e.target.matches('select[data-psize]')) {
    S.program.size = e.target.value;
    commit();
    toast(t('saved'));
    return render();
  }
  if (e.target.matches('input[data-qrphoto]')) {
    const f = e.target.files[0];
    e.target.value = '';
    return f && scanPhoto(f);
  }
  if (e.target.matches('input[data-archive]')) {
    const f = e.target.files[0];
    e.target.value = '';
    return f && loadArchive(f);
  }
  if (e.target.matches('input[data-sessphoto]')) {
    const f = e.target.files[0];
    e.target.value = '';
    return sessPhoto(f);
  }
  if (e.target.matches('input[data-setupphoto]')) {
    const files = [...e.target.files];
    e.target.value = '';
    return files.length && queueSetup(files);
  }
  if (e.target.matches('input[data-checkphoto]')) {
    const f = e.target.files[0];
    e.target.value = '';
    return f && runCheck(f);
  }
  if (e.target.matches('[data-chkwhat]')) {
    chk.what = e.target.value;
    return render();
  }
  if (e.target.matches('[data-chkamud]')) return void (chk.amud = e.target.value);
  if (e.target.matches('select[data-ktav]')) {
    Promise.resolve(ktavShare.chooseKtav(e.target.value)).then(() => ktavShare.pendingCount()).then((n) => {
      chk.outbox = n;
      render();
    });
    return render();
  }
  if (e.target.matches('input[data-addphoto]')) {
    const files = [...e.target.files];
    e.target.value = '';
    return addPhotos(files);
  }
  if (tab === 'settings') onSettingChange(e);
}
document.addEventListener('input', (e) => {
  if (e.target.id !== 'wsearch') return;
  workQuery = e.target.value.trim();
  $('#wlist').innerHTML = worksList();
  document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('on', !workQuery && b.dataset.filter === workFilter));
  hydrate($('#wlist'));
});

// В браузере (без телефона) — перерыв и микропауза, пока страница открыта.
let lastCheck = Date.now();
setInterval(() => {
  const now = Date.now();
  const iso = today();
  const due = (arr) => arr.find((x) => x > lastCheck && x <= now);
  const b = due(breakTimes(S, iso));
  const m = due(microTimes(S, iso));
  lastCheck = now;
  if (!native && !br) {
    if (b) {
      if (window.Notification?.permission === 'granted') new Notification(t('n.break.title'), { body: notifText().breakBody(0) });
      dueNow = { kind: 'break', at: now }; // окно перерыва само не открывается: софер начинает его, когда допишет
    } else if (m && dueNow?.kind !== 'break') dueNow = { kind: 'micro', at: now };
  }
  if ((tab === 'day' || tab === 'home') && !$('#dlg').open && !br && !document.activeElement?.matches?.('input, textarea, select')) render();
}, 30000);

/** адрес из QR-кода (#w=<id>): открыть работу, если она есть на этом устройстве */
function openFromHash() {
  const qid = workIdFrom(location.hash);
  if (!qid) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (S.works.some((w) => w.id === qid)) openWork(qid);
  else {
    go('home');
    dialog(`<h3>${esc(t('qr.title'))}</h3><p>${esc(t('qr.openInApp'))}</p><div class="row end"><button value="ok" class="primary">${esc(t('done'))}</button></div>`);
  }
  return true;
}
async function start() {
  if (!native && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!S.firstDay) {
    const dates = [today(), ...Object.keys(S.breaks), ...S.works.map((w) => w.stages?.started && todayISO(new Date(w.stages.started))).filter(Boolean)];
    S.firstDay = dates.sort()[0];
    save(S);
  }
  // новый пользователь начинает «Кесет а-Софер» с первого дня — сегодня
  if (!S.studyStart) {
    S.studyStart = today();
    save(S);
  }
  settleNow();
  loadPortal();
  await refreshPhotos();
  applyLang();
  listen(
    (what, extra) => (what === 'study' ? ((studyDay = null), go('study')) : what === 'micro' ? openMicro() : what === 'due' || what === 'recheck' || what === 'elul' ? (extra?.work ? openWork(extra.work) : ((workMode = 'cal'), (workPage = null), go('works'))) : openBreak()),
    () => ({ title: t('n.break.title'), body: t('n.snoozed') }),
  );
  setTimeout(() => ktavShare.flush().catch(() => {}), 5000); // снимки для общей базы почерков, не дошедшие раньше
  if (native) checkUpdate(false); // раз в 6 часов, тихо: найденная версия покажется полосой на главном экране
  if (!S.onboarded) openOnboarding();
  else if (S.settings.breaksOn || S.settings.studyOn) {
    const p = await permission(!S.asked);
    if (!S.asked) {
      S.asked = true;
      save(S);
    }
    if (p === 'granted') commit(true);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    settleNow();
    loadPortal();
    commit(true);
    // экран проверки не перерисовываем: приложение возвращается из камеры, и выбранный снимок потерялся бы
    if (!(checkOpen && tab === 'works') && tab !== 'gaps' && tab !== 'light') render();
  });
  window.addEventListener('hashchange', () => openFromHash());
  if (openFromHash()) return;
  const h = location.hash.slice(1);
  go(TABS.some(([id]) => id === h) ? h : 'home');
}
iconize();
start();
