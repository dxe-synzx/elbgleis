import { Capacitor, registerPlugin } from '@capacitor/core';
// Nie aus einem Promise zurückgeben: Das Plugin-Objekt beantwortet auch .then() und das await hinge für immer.
import { LocalNotifications as api } from '@capacitor/local-notifications';
import { request } from './cloud';
import { t } from './i18n';
import { moveReminder, type Alarm } from './live';
import type { Departure } from './provider';
import { active, favs, pushOn, reminders, say, type Reminder } from './state';

const native = Capacitor.isNativePlatform();
let pending: Alarm[] = [], trip: Alarm[] = [];
const id = (a: Alarm) => a.key ?? a.kind + a.title;
const fired = new Set<string>();

export async function allow(): Promise<boolean> {
  if (native) return (await api.requestPermissions()).display === 'granted';
  return 'Notification' in window && (Notification.permission === 'granted' || (await Notification.requestPermission()) === 'granted');
}

export const android = Capacitor.getPlatform() === 'android';
/** Ab Android 14 sind minutengenaue Alarme eine eigene Freigabe; ohne sie kommen sie verspätet. */
export const exactAllowed = async () => !android || (await api.checkExactNotificationSetting()).exact_alarm === 'granted';
export const askExact = async () => (await api.changeExactNotificationSetting()).exact_alarm === 'granted';

export interface Banner { key: string; channel: string; title: string; text: string; status: string; stale: string; until: number; end: number; progress: number; segments: { minutes: number; color: string }[] }
const live = registerPlugin<{ update(b: Banner): Promise<void>; stop(): Promise<void> }>('LiveTrip');
let shown = '';
/** Live-Anzeige auf dem Android-Sperrbildschirm; ohne Inhalt verschwindet sie. */
export function banner(b?: Banner) {
  const next = b ? JSON.stringify(b) : '';
  if (!android || next === shown) return;
  shown = next;
  if (b) live.update(b).catch(() => { shown = ''; }); else void live.stop();
}

export async function show(title: string, body: string) {
  say(`${title}: ${body}`);
  navigator.vibrate?.([300, 120, 300, 120, 600]);
  beep();
  if (native || !('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) await reg.showNotification(title, { body, icon: './icon.svg', tag: title });
  else new Notification(title, { body });
}

function beep() {
  try {
    const ctx = new AudioContext(), gain = ctx.createGain();
    gain.gain.value = 0.15;
    gain.connect(ctx.destination);
    [0, 0.25, 0.5].forEach((t, i) => { const o = ctx.createOscillator(); o.frequency.value = 660 + i * 110; o.connect(gain); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); });
    setTimeout(() => ctx.close(), 1500);
  } catch { /* ohne Ton */ }
}

/** Ersetzt die Alarme der Fahrt, Erinnerungen an einzelne Abfahrten bleiben. */
export function schedule(list: Alarm[]) { trip = list; return apply(); }

/** Setzt alle geplanten Alarme neu. Nativ übernimmt das Betriebssystem, im Browser der Timer und, falls aktiv, Web-Push. */
async function apply() {
  if (reminders.value.some((r) => r.at < Date.now() - 60000)) reminders.value = reminders.value.filter((r) => r.at >= Date.now() - 60000);
  const future = [...trip, ...reminders.value].filter((a) => a.at > Date.now() - 1000 && !fired.has(id(a)));
  const same = JSON.stringify(future) === JSON.stringify(pending);
  pending = future;
  if (same) return;
  if (native) {
    const old = (await api.getPending()).notifications;
    if (old.length) await api.cancel({ notifications: old });
    if (android) await api.createChannel({ id: 'alarm', name: 'Fahrtalarme', importance: 5, visibility: 0, vibration: true });
    // Ohne Freigabe öffnet das Plugin bei jedem exakten Alarm die Systemeinstellungen, daher vorher prüfen.
    const isExactNotification = await exactAllowed();
    if (future.length) await api.schedule({ notifications: future.map((a, i) => ({ id: i + 1, title: a.title, body: a.body, channelId: 'alarm', isExactNotification, schedule: { at: new Date(a.at), allowWhileIdle: true } })) });
  } else if (pushOn.value.on) await savePush().catch(() => {});
}
export const resetAlarms = () => { fired.clear(); return schedule([]); };

export async function addReminder(r: Reminder) {
  const ok = await allow();
  // Der Server nimmt je Gerät höchstens 20 Alarme an.
  reminders.value = [...reminders.value.filter((x) => x.key !== r.key), r].slice(-10);
  await apply();
  if (!ok) say(t('Mitteilungen sind aus. Alarme kommen nur, solange die App offen ist.'));
}
export async function dropReminder(key: string) { reminders.value = reminders.value.filter((r) => r.key !== key); await apply(); }
/** Zieht Erinnerungen nach, wenn sich eine Abfahrt verspätet. Geht nur, solange die App Abfahrten lädt. */
export function moveReminders(list: Departure[], text: (d: Departure, stop: string) => [string, string]) {
  const next = reminders.value.map((r) => { const d = list.find((x) => x.tripId + x.planned === r.key); return d ? moveReminder(r, d, Date.now(), text) : r; });
  if (next.some((r, i) => r.at !== reminders.value[i].at)) { reminders.value = next; void apply(); }
}
// Ohne laufende Fahrt plant nach einem Neustart sonst niemand; bei laufender Fahrt übernimmt das ihre Aktualisierung.
if (reminders.value.length && !((active.value.route?.end ?? 0) > Date.now())) setTimeout(() => void apply().catch(() => {}));

setInterval(() => {
  for (const a of pending.filter((x) => x.at <= Date.now())) {
    pending = pending.filter((x) => x !== a);
    fired.add(id(a));
    void show(a.title, a.body);
  }
}, 1000);

async function savePush() {
  const reg = await navigator.serviceWorker.ready, info = await request('push');
  if (!info.enabled) throw new Error('Push ist auf diesem Server nicht eingerichtet');
  const subscription = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: info.key }));
  await request(`push/${pushOn.value.id}`, { method: 'PUT', body: JSON.stringify({ subscription, lines: favs.value.lines, alarms: pending }) });
}

export async function setPush(on: boolean) {
  if (on) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Dieses Gerät unterstützt kein Web-Push');
    if (!(await allow())) throw new Error('Mitteilungen sind nicht erlaubt');
    await savePush();
  } else {
    await request(`push/${pushOn.value.id}`, { method: 'DELETE' });
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
  }
  pushOn.value = { ...pushOn.value, on };
}
// Der Server löscht Einträge, die sich lange nicht melden. Erst nach einer Minute, damit laufende Alarme schon wieder geplant sind.
setTimeout(() => { if (pushOn.value.on) void savePush().catch(() => {}); }, 60000);
let known = favs.value.lines;
favs.subscribe((f) => {
  if (f.lines === known) return;
  known = f.lines;
  if (pushOn.value.on) void savePush().catch(() => say('Linienalarm konnte nicht aktualisiert werden'));
});
