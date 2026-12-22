import { Capacitor, registerPlugin } from '@capacitor/core';
// Nie aus einem Promise zurückgeben: Das Plugin-Objekt beantwortet auch .then() und das await hinge für immer.
import { LocalNotifications as api } from '@capacitor/local-notifications';
import { request } from './cloud';
import type { Alarm } from './live';
import { favs, pushOn, say } from './state';

const native = Capacitor.isNativePlatform();
let pending: Alarm[] = [];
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

/** Ersetzt alle geplanten Alarme. Nativ übernimmt das Betriebssystem, im Browser der Timer und, falls aktiv, Web-Push. */
export async function schedule(list: Alarm[]) {
  const future = list.filter((a) => a.at > Date.now() - 1000 && !fired.has(a.kind + a.title));
  const same = JSON.stringify(future) === JSON.stringify(pending);
  pending = future;
  if (same) return;
  if (native) {
    const old = (await api.getPending()).notifications;
    if (old.length) await api.cancel({ notifications: old });
    if (android) await api.createChannel({ id: 'alarm', name: 'Fahrtalarme', importance: 5, visibility: 1, vibration: true });
    // Ohne Freigabe öffnet das Plugin bei jedem exakten Alarm die Systemeinstellungen, daher vorher prüfen.
    const isExactNotification = await exactAllowed();
    if (future.length) await api.schedule({ notifications: future.map((a, i) => ({ id: i + 1, title: a.title, body: a.body, channelId: 'alarm', isExactNotification, schedule: { at: new Date(a.at), allowWhileIdle: true } })) });
  } else if (pushOn.value.on) await savePush().catch(() => {});
}
export const resetAlarms = () => { fired.clear(); return schedule([]); };

setInterval(() => {
  for (const a of pending.filter((x) => x.at <= Date.now())) {
    pending = pending.filter((x) => x !== a);
    fired.add(a.kind + a.title);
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
let known = favs.value.lines;
favs.subscribe((f) => {
  if (f.lines === known) return;
  known = f.lines;
  if (pushOn.value.on) void savePush().catch(() => say('Linienalarm konnte nicht aktualisiert werden'));
});
