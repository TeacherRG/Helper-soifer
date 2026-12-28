// Напоминания на телефоне: системные уведомления (приходят и при закрытом приложении, после перезагрузки
// восстанавливаются плагином). В браузере — только пока страница открыта (см. main.js).
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { buildSchedule, IDS, isOurs } from './schedule.js';

export { breakTimes, dayEnd, microTimes, nextBreak } from './schedule.js';
export const native = Capacitor.isNativePlatform();

/** каналы и кнопки уведомлений; названия — на языке приложения (Android обновляет их при повторном вызове) */
export async function setupChannels(t) {
  if (!native) return;
  const ch = (id, importance) =>
    LocalNotifications.createChannel({ id, name: t(`ch.${id}`), description: t(`ch.${id}.d`), importance, vibration: true }).catch(() => {});
  await ch('breaks', 4);
  await ch('study', 3);
  await ch('eyes', 3);
  await LocalNotifications.registerActionTypes({
    types: [{ id: 'BREAK', actions: [{ id: 'open', title: t('n.open') }, { id: 'snooze', title: t('n.snooze') }] }],
  }).catch(() => {});
}

let listening = false;
export function listen(onAction, snoozeText) {
  if (!native || listening) return;
  listening = true;
  LocalNotifications.addListener('localNotificationActionPerformed', async ({ actionId, notification }) => {
    const kind = notification?.extra?.kind;
    if (actionId === 'snooze') {
      const s = snoozeText();
      await LocalNotifications.schedule({
        notifications: [{
          id: IDS.SNOOZE, title: s.title, body: s.body, channelId: 'breaks', actionTypeId: 'BREAK',
          extra: { kind: 'break' }, smallIcon: 'ic_stat_sofer',
          schedule: { at: new Date(Date.now() + 10 * 60000), allowWhileIdle: true },
        }],
      });
      return;
    }
    onAction(['study', 'micro', 'due', 'recheck', 'elul'].includes(kind) ? kind : 'break', notification?.extra);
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

// Расстановки идут строго одна за другой: две одновременные могли бы снять и поставить уведомления вперемешку.
let chain = Promise.resolve(0);
export function reschedule(state, text, isStudyDay) {
  if (!native) return Promise.resolve(0);
  chain = chain.then(async () => {
    const pending = await LocalNotifications.getPending();
    const ours = pending.notifications.filter((n) => isOurs(n.id));
    if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
    const list = buildSchedule(state, text, isStudyDay);
    if (list.length) await LocalNotifications.schedule({ notifications: list });
    return list.length;
  }).catch((e) => (console.warn('reschedule', e), 0));
  return chain;
}
