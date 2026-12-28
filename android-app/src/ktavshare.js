// Общая база почерков: снимки 4 настроечных мезуз уходят на сервер портала вместе с выбранным ктавом —
// по ним проект собирает базу разных почерков (Ари, Бейт Йосеф, Хабад, Велиш). Софер видит это на экране
// настройки до первого снимка. Имени, телефона и ключа портала при снимке нет — только ктав, случайная метка
// установки и номер мезузы. Без сети снимок ждёт в телефоне (IndexedDB) и уходит при следующем открытии.
import { PORTAL_API } from './portal.js';

export const KTAVS = ['ari', 'beit-yosef', 'chabad', 'velish'];
const KTAV_STORE = 'sofer_day_ktav';
const SET_STORE = 'sofer_day_ktav_set';
const DB = 'sofer_day_ktav_out';
const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export const chosenKtav = () => (KTAVS.includes(get(KTAV_STORE)) ? get(KTAV_STORE) : '');
/** выбор ктава — согласие на отправку; «— выберите —» отменяет его: неотправленные снимки удаляются */
export function chooseKtav(k) {
  put(KTAV_STORE, KTAVS.includes(k) ? k : '');
  if (!chosenKtav()) return tx('readwrite', (s) => s.clear()).catch(() => {});
}
/** случайная метка этой установки: снимки одного софера в базе — один набор, но кто он, не видно */
function setId() {
  let s = get(SET_STORE);
  if (!/^[a-f0-9]{16}$/.test(s)) {
    s = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
    put(SET_STORE, s);
  }
  return s;
}

let dbp = null;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('out', { keyPath: 'id', autoIncrement: true });
  r.onsuccess = () => res(r.result);
  r.onerror = () => {
    dbp = null; // в следующий раз попробуем открыть снова
    rej(r.error);
  };
}));
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('out', mode);
    const out = fn(t.objectStore('out'));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error ?? new Error('abort')); // например, не хватило места под снимок
  });
}
export const pendingCount = () => tx('readonly', (s) => s.count()).catch(() => 0);

/** jpeg — Uint8Array снимка, n — номер мезузы в настройке */
export async function share(jpeg, n) {
  const ktav = chosenKtav();
  if (!ktav) return;
  await tx('readwrite', (s) => s.add({ ktav, n, set: setId(), jpeg, at: Date.now() }));
  return flush();
}

const SEND_TIMEOUT = 90000; // зависшая связь не должна держать очередь до перезапуска
let flushing = null;
let again = false;
/** отправить всё, что ждёт (и то, что добавилось за время отправки); -> сколько осталось */
export function flush() {
  if (flushing) {
    again = true; // новый снимок пришёл во время отправки — после неё пройдём очередь ещё раз
    return flushing;
  }
  return (flushing = (async () => {
    try {
      do {
        again = false;
        if (!chosenKtav()) break; // согласия нет — ничего не отправляем
        const all = await tx('readonly', (s) => s.getAll());
        for (const it of all) {
          let r;
          const ctl = typeof AbortController === 'function' ? new AbortController() : null;
          const stop = ctl && setTimeout(() => ctl.abort(), SEND_TIMEOUT);
          try {
            r = await fetch(`${PORTAL_API}/api/ktav/photos?ktav=${it.ktav}&set=${it.set}&n=${it.n}`, {
              method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: it.jpeg, signal: ctl?.signal,
            });
          } catch {
            again = false;
            break; // нет сети, сервер недоступен или связь зависла — попробуем в другой раз
          } finally {
            clearTimeout(stop);
          }
          // принят, уже был, или сервер его никогда не примет — из очереди убираем; иначе ждём
          if (r.ok || r.status === 400 || r.status === 413) await tx('readwrite', (s) => s.delete(it.id));
          else {
            again = false;
            break;
          }
        }
      } while (again);
    } catch {}
    flushing = null;
    return pendingCount();
  })());
}
