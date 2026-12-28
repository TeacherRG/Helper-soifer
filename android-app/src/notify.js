// Напоминания: ежечасный перерыв в рабочие часы и учёба дня. На телефоне — системные уведомления
// (приходят и при закрытом приложении, после перезагрузки восстанавливаются); в браузере — только пока страница открыта.
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { addDays, at, restReason, todayISO, toMin, weekday } from './dates.js';
import { isStudyDay } from './study.js';

export const native = Capacitor.isNativePlatform();
const DAYS_AHEAD = 14;
const BREAK = 10000;  // id: 10000 + день*100 + номер
const STUDY = 20000;  // id: 20000 + день
const SNOOZE = 30000;

/** моменты перерывов в день iso (по настройкам и отметкам дня: начал раньше/позже, закончил, выходной) */
export function breakTimes(state, iso) {
  const s = state.settings;
  if (!s.breaksOn || restReason(iso)) return [];
  const day = state.days[iso] ?? {};
  if (day.off) return [];
  const step = Math.max(15, Number(s.interval) || 60);
  let from = at(iso, toMin(s.start)).getTime();
  if (day.startedAt) from = day.startedAt;
  let to = at(iso, toMin(weekday(iso) === 5 ? s.fridayEnd : s.end)).getTime();
  if (day.endedAt) to = Math.min(to, day.endedAt);
  const out = [];
  for (let t = from + step * 60000; t <= to - 5 * 60000; t += step * 60000) out.push(t);
  return out;
}

export function nextBreak(state, now = Date.now()) {
  const iso = todayISO(new Date(now));
  return breakTimes(state, iso).find((t) => t > now) ?? null;
}

export async function setup(onAction) {
  if (!native) return;
  await LocalNotifications.createChannel({
    id: 'breaks', name: 'Перерывы', description: 'Ежечасный перерыв: шея, глаза, спина', importance: 4, vibration: true,
  }).catch(() => {});
  await LocalNotifications.createChannel({
    id: 'study', name: 'Учёба дня', description: '«Кесет а-Софер» — отрывок дня', importance: 3, vibration: true,
  }).catch(() => {});
  await LocalNotifications.registerActionTypes({
    types: [{ id: 'BREAK', actions: [{ id: 'open', title: 'Начать перерыв' }, { id: 'snooze', title: 'Через 10 минут' }] }],
  }).catch(() => {});
  LocalNotifications.addListener('localNotificationActionPerformed', async ({ actionId, notification }) => {
    const kind = notification?.extra?.kind;
    if (actionId === 'snooze') {
      await LocalNotifications.schedule({
        notifications: [{
          id: SNOOZE, title: 'Перерыв софера', body: 'Отложенный перерыв: шея, глаза, спина — 3 минуты',
          channelId: 'breaks', actionTypeId: 'BREAK', extra: { kind: 'break' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(Date.now() + 10 * 60000), allowWhileIdle: true },
        }],
      });
      return;
    }
    onAction(kind === 'study' ? 'study' : 'break');
  });
}

export async function permission(ask = false) {
  if (!native) {
    if (!('Notification' in window)) return 'denied';
    if (ask && Notification.permission === 'default') await Notification.requestPermission();
    return Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'prompt';
  }
  let p = await LocalNotifications.checkPermissions();
  if (ask && p.display !== 'granted') p = await LocalNotifications.requestPermissions();
  return p.display;
}

/** точные будильники (Android 12+): без них Android может сдвигать напоминание на несколько минут */
export async function exactAlarms(ask = false) {
  if (!native || Capacitor.getPlatform() !== 'android') return 'granted';
  try {
    const r = await LocalNotifications.checkExactNotificationSetting();
    if (ask && r.exact_alarm !== 'granted') await LocalNotifications.changeExactNotificationSetting();
    return r.exact_alarm;
  } catch {
    return 'granted';
  }
}

/** заново расписать напоминания на две недели вперёд */
export async function reschedule(state, breakBody) {
  if (!native) return 0;
  const pending = await LocalNotifications.getPending();
  const ours = pending.notifications.filter((n) => n.id >= BREAK && n.id < SNOOZE);
  if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
  const now = Date.now();
  const list = [];
  const today = todayISO();
  for (let d = 0; d < DAYS_AHEAD; d++) {
    const iso = addDays(today, d);
    breakTimes(state, iso).forEach((t, k) => {
      if (t <= now + 30000 || k > 98) return;
      list.push({
        id: BREAK + d * 100 + k, title: 'Перерыв софера', body: breakBody(state.breakCount + list.length),
        channelId: 'breaks', actionTypeId: 'BREAK', extra: { kind: 'break' }, smallIcon: 'ic_stat_sofer',
        schedule: { at: new Date(t), allowWhileIdle: true },
      });
    });
    if (state.settings.studyOn && isStudyDay(iso)) {
      const t = at(iso, toMin(state.settings.studyTime)).getTime();
      if (t > now + 30000)
        list.push({
          id: STUDY + d, title: 'Учёба дня', body: '«Кесет а-Софер» — отрывок на сегодня',
          channelId: 'study', extra: { kind: 'study' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(t), allowWhileIdle: true },
        });
    }
  }
  if (list.length) await LocalNotifications.schedule({ notifications: list });
  return list.length;
}
