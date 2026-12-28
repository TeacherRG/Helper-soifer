// «День софера» — приложение для телефона: ежечасный перерыв (шея, глаза, спина, кисти),
// учёт работ (начал → проверено → отдано → продано) и ежедневная учёба «Кесет а-Софер».
import { civilDate, clock, hm, jewishDate, restReason, REST_NAMES, shortDate, todayISO, toMin } from './dates.js';
import { GROUPS, NOTE, setFor, setSeconds } from './exercises.js';
import {
  DEFAULTS, exportText, importText, KINDS, kindName, load, newWork, nextStage, save, STAGES, stageOf, workLabel,
} from './store.js';
import { breakTimes, exactAlarms, native, nextBreak, permission, reschedule, setup } from './notify.js';
import { clean, dateOfDay, dayOn, daySlides, loadPlan, loadSlides, loadUnit, prefetch, slice, slideSrc } from './study.js';

const VERSION = '1.0.0';
let S = load();
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let tab = 'day';
let studyDay = null;
let workFilter = 'active';

// --- сохранение и расписание ---------------------------------------------------------------
let timer = null;
function commit(resched = false) {
  save(S);
  if (resched) {
    clearTimeout(timer);
    timer = setTimeout(() => reschedule(S, breakBody).catch((e) => console.warn('reschedule', e)), 300);
  }
}
const breakBody = (n) => {
  const set = setFor(n);
  return `${set.map((x) => x.group.name.toLowerCase()).join(', ')} — ${Math.ceil(setSeconds(set) / 60)} мин: ${set[0].title.toLowerCase()}…`;
};
const today = () => todayISO();
const doneToday = () => (S.breaks[today()] ?? []).filter((b) => !b.skipped);

// --- диалог ----------------------------------------------------------------------------------
function dialog(html, onReady) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" class="dlg">${html}</form>`;
  return new Promise((resolve) => {
    const form = $('form', d);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = e.submitter?.value ?? 'ok';
      resolve({ v, form });
      d.close();
    });
    d.addEventListener('cancel', () => resolve({ v: 'cancel', form }), { once: true });
    d.showModal();
    onReady?.(form);
  });
}
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

// --- вкладки ---------------------------------------------------------------------------------
function go(name) {
  tab = name;
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const main = $('#main');
  if (tab === 'day') main.innerHTML = viewDay();
  else if (tab === 'works') main.innerHTML = viewWorks();
  else if (tab === 'study') {
    main.innerHTML = '<p class="muted center">Загружаю учёбу дня…</p>';
    viewStudy().then((h) => tab === 'study' && (main.innerHTML = h));
  } else main.innerHTML = viewSettings();
  if (tab === 'day') fillDayAsync();
}

// --- «День» ----------------------------------------------------------------------------------
function viewDay() {
  const iso = today();
  const rest = restReason(iso);
  const day = S.days[iso] ?? {};
  const times = breakTimes(S, iso);
  const nb = nextBreak(S);
  const done = doneToday().length;
  const counts = Object.fromEntries(STAGES.map((st) => [st.id, 0]));
  for (const w of S.works) counts[stageOf(w)?.id ?? 'started']++;
  let breaks;
  if (!S.settings.breaksOn) breaks = '<p class="muted">Напоминания о перерывах выключены (Настройки).</p>';
  else if (rest) breaks = `<p class="big">Сегодня ${REST_NAMES[rest]} — без работы и напоминаний.</p>`;
  else if (day.off) breaks = '<p class="big">Сегодня — без напоминаний.</p>';
  else
    breaks = `
      <p class="big">${nb ? `Следующий перерыв в <b>${clock(nb)}</b> <span class="muted">(через ${Math.max(1, Math.round((nb - Date.now()) / 60000))} мин)</span>` : 'На сегодня перерывов больше нет.'}</p>
      <p class="muted">Сделано перерывов: <b>${done}</b> из ${times.length} · каждые ${S.settings.interval} мин,
        ${hm(day.startedAt ? new Date(day.startedAt).getHours() * 60 + new Date(day.startedAt).getMinutes() : toMin(S.settings.start))}–${day.endedAt ? clock(day.endedAt) : new Date().getDay() === 5 ? S.settings.fridayEnd : S.settings.end}</p>`;
  return `
    <section class="card head">
      <h2>${esc(civilDate(iso))}</h2>
      <p class="he-date">${esc(jewishDate(iso))}</p>
    </section>
    <div id="warn"></div>
    <section class="card">
      <h3>⏱ Перерыв на зарядку</h3>
      ${breaks}
      <div class="row">
        <button class="primary" data-act="break">Перерыв сейчас</button>
        ${rest || !S.settings.breaksOn ? '' : day.off
          ? '<button data-act="day-on">Вернуть напоминания</button>'
          : `<button data-act="day-start">Начинаю писать</button>
             <button data-act="day-end">Закончил на сегодня</button>
             <button class="ghost" data-act="day-off">Сегодня не пишу</button>`}
      </div>
    </section>
    <section class="card" data-go="study">
      <h3>📖 Учёба дня</h3>
      <div id="study-sum"><p class="muted">…</p></div>
    </section>
    <section class="card">
      <h3>✍️ Работы</h3>
      <div class="stages">${STAGES.map((st) => `<button class="stage" style="--c:${st.color}" data-filter="${st.id}"><b>${counts[st.id]}</b>${st.name}</button>`).join('')}</div>
      <div class="row">
        <button class="primary" data-act="start-mezuzah">+ Начал мезузу</button>
        <button data-act="new-work">+ Другая работа</button>
      </div>
    </section>`;
}
async function fillDayAsync() {
  const warn = $('#warn');
  const p = await permission();
  const ex = await exactAlarms();
  if (warn && tab === 'day') {
    warn.innerHTML =
      (p !== 'granted' && (native || p !== 'denied')
        ? `<section class="card warn"><p>${native ? 'Чтобы перерыв и учёба напоминали о себе, разрешите уведомления.' : 'В браузере напоминание приходит, только пока страница открыта.'}</p><button class="primary" data-act="perm">Разрешить уведомления</button></section>`
        : '') +
      (p === 'granted' && ex !== 'granted'
        ? '<section class="card warn"><p>Без «точных будильников» Android может сдвигать напоминание на несколько минут.</p><button data-act="exact">Разрешить точное время</button></section>'
        : '');
  }
  const box = $('#study-sum');
  if (!box) return;
  const plan = await loadPlan();
  if (!plan) return void (box.innerHTML = '<p class="muted">Нет связи с niflaot.app — учёба загрузится, когда появится интернет.</p>');
  const n = Math.min(dayOn(), plan.days.length);
  const entry = plan.days[n - 1];
  const u = plan.units.find((x) => x.id === entry.u);
  const isDone = (S.studyDone[n] ?? 0) > 0;
  const read = Object.values(S.studyDone).filter((t) => t > 0).length;
  if ($('#study-sum'))
    $('#study-sum').innerHTML = `
      <p class="big">${isDone ? '✅ ' : ''}День ${n} из ${plan.days.length}</p>
      <p class="he">${esc(u?.where ?? '')} — ${esc(u?.title ?? '')}</p>
      <div class="bar"><i style="width:${Math.round((100 * read) / plan.days.length)}%"></i></div>
      <p class="muted">Прочитано дней: ${read} · ${isDone ? 'сегодняшний отрывок прочитан' : 'нажмите, чтобы открыть'}</p>`;
  prefetch(plan, n).catch(() => {});
}

// --- перерыв ---------------------------------------------------------------------------------
let br = null;
function openBreak() {
  const set = setFor(S.breakCount);
  br = { set, i: 0, left: set[0].sec, running: false, t: null, started: Date.now() };
  $('#break').hidden = false;
  drawBreak();
}
function drawBreak() {
  const { set, i, left, running } = br;
  const x = set[i];
  $('#break').innerHTML = `
    <div class="br">
      <div class="br-top">
        <span>Перерыв софера · ${i + 1} из ${set.length}</span>
        <button class="ghost light" data-act="br-close">✕</button>
      </div>
      <div class="br-steps">${set.map((s, k) => `<span class="${k < i ? 'done' : k === i ? 'on' : ''}">${s.group.icon} ${s.group.name}</span>`).join('')}</div>
      <h2>${x.group.icon} ${esc(x.group.name)}: ${esc(x.title)}</h2>
      <p class="br-text">${esc(x.text)}</p>
      <div class="br-clock ${left === 0 ? 'zero' : ''}">${left}</div>
      <div class="row center">
        ${left > 0 ? `<button class="primary light" data-act="br-run">${running ? 'Пауза' : left === x.sec ? 'Старт' : 'Дальше считать'}</button>` : ''}
        <button class="light" data-act="br-next">${i === set.length - 1 ? 'Готово ✓' : 'Следующее →'}</button>
      </div>
      <p class="br-note">${esc(NOTE)}</p>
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
  }
  drawBreak();
}
function finishBreak(completed) {
  clearInterval(br?.t);
  if (br && completed) {
    const iso = today();
    (S.breaks[iso] ??= []).push({ at: Date.now(), set: S.breakCount % 12, secs: Math.round((Date.now() - br.started) / 1000) });
    S.breakCount++;
    commit(true);
    toast('Перерыв записан. Хорошей работы!');
  }
  br = null;
  $('#break').hidden = true;
  render();
}

// --- «Работы» --------------------------------------------------------------------------------
function viewWorks() {
  const counts = { all: S.works.length, active: 0 };
  for (const st of STAGES) counts[st.id] = 0;
  for (const w of S.works) {
    const st = stageOf(w)?.id ?? 'started';
    counts[st]++;
    if (st !== 'sold') counts.active++;
  }
  const filters = [['active', 'Не продано'], ...STAGES.map((s) => [s.id, s.name]), ['all', 'Все']];
  const list = S.works.filter((w) => {
    const st = stageOf(w)?.id ?? 'started';
    return workFilter === 'all' || (workFilter === 'active' ? st !== 'sold' : st === workFilter);
  });
  return `
    <div class="chips">${filters.map(([id, name]) => `<button class="chip ${workFilter === id ? 'on' : ''}" data-filter="${id}">${name} <b>${counts[id]}</b></button>`).join('')}</div>
    <div class="row"><button class="primary" data-act="start-mezuzah">+ Начал мезузу</button><button data-act="new-work">+ Другая работа</button></div>
    ${list.length ? list.map(workCard).join('') : '<p class="muted center">Здесь пока пусто.</p>'}`;
}
function workCard(w) {
  const nx = nextStage(w);
  return `
    <section class="card work" data-work="${w.id}">
      <div class="work-h"><b>${esc(workLabel(w))}</b>${w.client ? `<span class="muted"> · ${esc(w.client)}</span>` : ''}</div>
      <ol class="line">${STAGES.map((st) => `<li class="${w.stages[st.id] ? 'on' : ''}" style="--c:${st.color}"><span>${st.name}</span><small>${w.stages[st.id] ? shortDate(w.stages[st.id]) : '—'}</small>${w.info?.[st.id] ? `<small class="info">${esc(w.info[st.id])}</small>` : ''}</li>`).join('')}</ol>
      ${w.note ? `<p class="muted">${esc(w.note)}</p>` : ''}
      <div class="row">
        ${nx ? `<button class="primary" style="background:${nx.color}" data-advance="${w.id}">✓ ${nx.verb}</button>` : '<span class="muted">Готово: продано.</span>'}
        <button class="ghost" data-edit="${w.id}">Изменить</button>
      </div>
    </section>`;
}
async function workForm(kindId) {
  const kind = KINDS.find((k) => k.id === kindId) ?? KINDS[0];
  const r = await dialog(
    `<h3>Новая работа</h3>
     <label>Что пишу</label>
     <div class="chips" id="kinds">${KINDS.map((k) => `<button type="button" class="chip ${k.id === kind.id ? 'on' : ''}" data-kind="${k.id}">${k.name}</button>`).join('')}</div>
     <label>Размер / вид</label>
     <div class="chips" id="sizes"></div>
     <input name="size" placeholder="например, 12 см">
     <label>Название, пометка</label><input name="title" placeholder="необязательно">
     <label>Заказчик</label><input name="client" placeholder="необязательно">
     <label>Заметка</label><textarea name="note" rows="2" placeholder="клаф, дио, особенности"></textarea>
     <input type="hidden" name="kind" value="${kind.id}">
     <div class="row end"><button value="cancel" class="ghost" formnovalidate>Отмена</button><button value="ok" class="primary">Начал</button></div>`,
    (form) => {
      const sizes = () => {
        const k = KINDS.find((x) => x.id === form.kind.value);
        $('#sizes', form).innerHTML = k.sizes.map((s) => `<button type="button" class="chip" data-size="${s}">${s}</button>`).join('');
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
  commit();
  toast(`Начал: ${workLabel(w)}`);
  render();
}
async function quickMezuzah() {
  const last = S.works.find((w) => w.kind === 'mezuzah');
  const w = newWork(S, { kind: 'mezuzah', size: last?.size ?? '' });
  commit();
  toast(`Начал: ${workLabel(w)}`);
  render();
}
async function advance(id) {
  const w = S.works.find((x) => x.id === id);
  const st = w && nextStage(w);
  if (!st) return;
  let info = '';
  if (st.ask) {
    const r = await dialog(
      `<h3>${esc(workLabel(w))}: ${st.name}</h3>
       <label>${esc(st.ask)}</label><input name="info" autocomplete="off">
       <div class="row end"><button value="cancel" class="ghost" formnovalidate>Отмена</button><button value="ok" class="primary">${st.verb}</button></div>`,
      (f) => f.info.focus(),
    );
    if (r.v !== 'ok') return;
    info = r.form.info.value.trim();
  }
  w.stages[st.id] = Date.now();
  if (info) (w.info ??= {})[st.id] = info;
  commit();
  toast(`${st.verb}: ${workLabel(w)}`);
  render();
}
const dateInput = (ts) => (ts ? todayISO(new Date(ts)) : '');
async function editWork(id) {
  const w = S.works.find((x) => x.id === id);
  if (!w) return;
  const r = await dialog(
    `<h3>${esc(workLabel(w))}</h3>
     <label>Что</label><select name="kind">${KINDS.map((k) => `<option value="${k.id}" ${k.id === w.kind ? 'selected' : ''}>${k.name}</option>`).join('')}</select>
     <label>Размер / вид</label><input name="size" value="${esc(w.size)}">
     <label>Номер</label><input name="num" type="number" min="1" value="${w.num}">
     <label>Название, пометка</label><input name="title" value="${esc(w.title)}">
     <label>Заказчик</label><input name="client" value="${esc(w.client)}">
     <label>Заметка</label><textarea name="note" rows="2">${esc(w.note)}</textarea>
     ${STAGES.map((st) => `<label>${st.name}</label><div class="row tight"><input type="date" name="d_${st.id}" value="${dateInput(w.stages[st.id])}">${st.ask ? `<input name="i_${st.id}" placeholder="${esc(st.ask)}" value="${esc(w.info?.[st.id] ?? '')}">` : ''}</div>`).join('')}
     <div class="row end"><button value="delete" class="ghost danger" formnovalidate>Удалить</button><button value="cancel" class="ghost" formnovalidate>Отмена</button><button value="ok" class="primary">Сохранить</button></div>`,
  );
  if (r.v === 'delete') {
    const c = await dialog(`<h3>Удалить «${esc(workLabel(w))}»?</h3><div class="row end"><button value="cancel" class="ghost">Нет</button><button value="ok" class="primary danger-bg">Удалить</button></div>`);
    if (c.v === 'ok') {
      S.works = S.works.filter((x) => x !== w);
      commit();
      render();
    }
    return;
  }
  if (r.v !== 'ok') return;
  const f = r.form;
  Object.assign(w, { kind: f.kind.value, size: f.size.value.trim(), num: Number(f.num.value) || w.num, title: f.title.value.trim(), client: f.client.value.trim(), note: f.note.value.trim() });
  w.info ??= {};
  for (const st of STAGES) {
    const v = f[`d_${st.id}`].value;
    const old = w.stages[st.id];
    if (!v) delete w.stages[st.id];
    else if (v !== dateInput(old)) {
      const [y, m, d] = v.split('-').map(Number);
      w.stages[st.id] = new Date(y, m - 1, d, 12).getTime();
    }
    if (st.ask) {
      const i = f[`i_${st.id}`].value.trim();
      if (i) w.info[st.id] = i;
      else delete w.info[st.id];
    }
  }
  if (!w.stages.started) w.stages.started = Date.now();
  commit();
  render();
}

// --- «Учёба» ---------------------------------------------------------------------------------
async function viewStudy() {
  const plan = await loadPlan();
  if (!plan) return '<section class="card warn"><p>Нет связи с niflaot.app. Учёба загрузится, когда появится интернет; прочитанные дни потом открываются и без него.</p><button data-act="retry">Ещё раз</button></section>';
  const total = plan.days.length;
  const todayN = Math.min(dayOn(), total);
  const n = Math.min(Math.max(1, studyDay ?? todayN), total);
  const entry = plan.days[n - 1];
  const [unit, slides] = await Promise.all([loadUnit(entry.u), loadSlides(entry.u)]);
  const date = dateOfDay(n);
  const isDone = (S.studyDone[n] ?? 0) > 0;
  const sections = unit ? slice(unit, entry) : [];
  const sl = daySlides(slides, unit, entry);
  return `
    <nav class="dnav">
      <button ${n <= 1 ? 'disabled' : ''} data-day="${n - 1}">‹</button>
      <div><b>День ${n} из ${total}</b><small>${esc(civilDate(date))} · ${esc(jewishDate(date))}</small>
        ${n !== todayN ? `<button class="link" data-day="${todayN}">к сегодняшнему</button>` : ''}</div>
      <button ${n >= total ? 'disabled' : ''} data-day="${n + 1}">›</button>
    </nav>
    ${unit ? `
    <section class="card">
      <p class="kicker">${unit.src === 'sah' ? 'Форма букв · Шулхан арух а-Рав' : '«Кесет а-Софер»'}</p>
      <h2 class="he">${esc(unit.where)}</h2>
      <p class="he sub">${esc(unit.title)}</p>
    </section>
    ${sl.length ? `<div class="slides">${sl.map((s) => `<figure><img src="${slideSrc(entry.u, s.img)}" width="${s.w}" height="${s.h}" loading="lazy" alt=""><figcaption><b>${esc(s.title)}</b><span>${esc(s.text)}</span></figcaption></figure>`).join('')}</div>` : ''}
    <section class="card text he" lang="he" dir="rtl">
      ${sections.map((s) => `<h4>${esc(s.letter)}${s.title ? ` · ${esc(s.title)}` : ''}</h4>${s.parts.map((p) => `<p>${clean(p)}</p>`).join('')}`).join('')}
    </section>
    <div class="row center"><button class="${isDone ? '' : 'primary'} wide" data-read="${n}">${isDone ? '✅ Прочитано — снять отметку' : 'Я прочитал(а)'}</button></div>`
    : '<section class="card warn"><p>Текст этого дня не загрузился — нет связи.</p><button data-act="retry">Ещё раз</button></section>'}
    <p class="credit">Текст: «Кесет а-Софер» р. Шломо Ганцфрида (Унгвар, 1871; Sefaria). Форма букв: Шулхан арух а-Рав, Орах хаим 36 © «Кеhот», CC BY-NC.
      План, слайды и пояснения — проект «Нифлаот» (niflaot.app). Раввином не проверено: в вопросах галахи — к раву.</p>`;
}

// --- «Настройки» -----------------------------------------------------------------------------
function viewSettings() {
  const s = S.settings;
  const sumBreaks = Object.values(S.breaks).flat().filter((b) => !b.skipped).length;
  return `
    <section class="card">
      <h3>Рабочий день</h3>
      <label class="sw"><input type="checkbox" name="breaksOn" ${s.breaksOn ? 'checked' : ''}> Напоминать о перерыве</label>
      <div class="grid2">
        <label>Начало<input type="time" name="start" value="${s.start}"></label>
        <label>Конец<input type="time" name="end" value="${s.end}"></label>
        <label>Пятница до<input type="time" name="fridayEnd" value="${s.fridayEnd}"></label>
        <label>Перерыв каждые, мин<input type="number" name="interval" min="15" max="180" step="5" value="${s.interval}"></label>
      </div>
      <p class="muted">В Шабат, праздники и 9 Ава напоминаний нет.</p>
    </section>
    <section class="card">
      <h3>Учёба</h3>
      <label class="sw"><input type="checkbox" name="studyOn" ${s.studyOn ? 'checked' : ''}> Напоминать об отрывке дня</label>
      <label>Время<input type="time" name="studyTime" value="${s.studyTime}"></label>
    </section>
    <section class="card">
      <h3>Упражнения перерыва</h3>
      ${GROUPS.map((g) => `<details><summary>${g.icon} ${g.name} — ${g.items.length}</summary><ul>${g.items.map((x) => `<li><b>${esc(x.title)}.</b> ${esc(x.text)}</li>`).join('')}</ul></details>`).join('')}
      <p class="muted">${esc(NOTE)}</p>
    </section>
    <section class="card">
      <h3>Резервная копия</h3>
      <p class="muted">Всё хранится только в этом телефоне: ${S.works.length} работ, ${sumBreaks} перерывов, ${Object.values(S.studyDone).filter((t) => t > 0).length} дней учёбы. Скопируйте текст копии и сохраните (например, отправьте себе), чтобы перенести на новый телефон.</p>
      <div class="row"><button data-act="export">Скопировать копию</button><button data-act="import">Восстановить из копии</button></div>
    </section>
    <p class="credit">«День софера» ${VERSION} · часть «Помощника софера». Учёба — из проекта «Нифлаот».</p>`;
}
function onSettingChange(e) {
  const el = e.target;
  if (!el.name || !(el.name in DEFAULTS)) return;
  const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.min(180, Math.max(15, Number(el.value) || 60)) : el.value;
  if (el.type === 'time' && !v) return;
  S.settings[el.name] = v;
  commit(true);
  toast('Сохранено');
}

// --- события ---------------------------------------------------------------------------------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button, [data-go]');
  if (!b) return;
  const d = b.dataset;
  if (d.tab) return go(d.tab);
  if (d.filter) {
    workFilter = d.filter;
    return go('works');
  }
  if (d.advance) return advance(d.advance);
  if (d.edit) return editWork(d.edit);
  if (d.day) {
    studyDay = Number(d.day);
    return render();
  }
  if (d.read) {
    const n = Number(d.read);
    const on = !((S.studyDone[n] ?? 0) > 0);
    S.studyDone[n] = on ? Date.now() : -Date.now();
    commit();
    if (on) toast('Прочитано. Ихье шкойах!');
    return render();
  }
  if (d.go && !e.target.closest('button')) return go(d.go);
  const iso = today();
  const day = (S.days[iso] ??= {});
  switch (d.act) {
    case 'break': return openBreak();
    case 'br-close': return finishBreak(br && br.i > 0);
    case 'br-run':
      br.running = !br.running;
      clearInterval(br.t);
      if (br.running) br.t = setInterval(tickBreak, 1000);
      return drawBreak();
    case 'br-next':
      clearInterval(br.t);
      if (br.i === br.set.length - 1) return finishBreak(true);
      br.i++;
      br.left = br.set[br.i].sec;
      br.running = false;
      return drawBreak();
    case 'day-start':
      Object.assign(day, { startedAt: Date.now(), off: false });
      delete day.endedAt;
      commit(true);
      toast(`Перерывы — каждые ${S.settings.interval} мин, с ${clock(Date.now())}`);
      return render();
    case 'day-end':
      day.endedAt = Date.now();
      commit(true);
      toast('На сегодня напоминаний больше нет');
      return render();
    case 'day-off':
      day.off = true;
      commit(true);
      return render();
    case 'day-on':
      day.off = false;
      delete day.endedAt;
      commit(true);
      return render();
    case 'start-mezuzah': return quickMezuzah();
    case 'new-work': return workForm('mezuzah');
    case 'perm':
      await permission(true);
      commit(true);
      return render();
    case 'exact':
      await exactAlarms(true);
      return render();
    case 'retry': return render();
    case 'export': {
      const text = exportText(S);
      try {
        await navigator.clipboard.writeText(text);
        toast('Копия скопирована — вставьте её в заметку или сообщение себе');
      } catch {
        await dialog(`<h3>Резервная копия</h3><textarea rows="8" readonly>${esc(text)}</textarea><div class="row end"><button value="ok" class="primary">Готово</button></div>`, (f) => f.querySelector('textarea').select());
      }
      return;
    }
    case 'import': {
      const r = await dialog(`<h3>Восстановить из копии</h3><p class="muted">Вставьте текст копии. Нынешние данные в телефоне заменятся.</p><textarea name="t" rows="8"></textarea><div class="row end"><button value="cancel" class="ghost" formnovalidate>Отмена</button><button value="ok" class="primary">Восстановить</button></div>`);
      if (r.v !== 'ok') return;
      try {
        S = importText(r.form.t.value.trim());
        commit(true);
        toast('Восстановлено');
        render();
      } catch (err) {
        toast(err.message || 'Не получилось прочитать копию');
      }
      return;
    }
  }
});
document.addEventListener('change', (e) => tab === 'settings' && onSettingChange(e));

// В браузере (без телефона) — проверка перерыва, пока страница открыта.
let lastCheck = Date.now();
setInterval(() => {
  const now = Date.now();
  const due = breakTimes(S, today()).find((t) => t > lastCheck && t <= now);
  lastCheck = now;
  if (due && !native && !br) {
    if (window.Notification?.permission === 'granted') new Notification('Перерыв софера', { body: breakBody(S.breakCount) });
    openBreak();
  }
  if (tab === 'day' && !$('#dlg').open) render();
}, 30000);

async function start() {
  await setup((what) => (what === 'study' ? ((studyDay = null), go('study')) : openBreak())).catch((e) => console.warn(e));
  if (S.settings.breaksOn || S.settings.studyOn) {
    const p = await permission(!S.asked);
    if (!S.asked) {
      S.asked = true;
      save(S);
    }
    if (p === 'granted') commit(true);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') (commit(true), render());
  });
  const h = location.hash.slice(1);
  go(['day', 'works', 'study', 'settings'].includes(h) ? h : 'day');
}
start();
