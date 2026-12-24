import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { effect, signal, type Signal } from '@preact/signals';
import type { LngLat } from './geo';
import type { Departure, Mode, Place, Route, TripQuery } from './provider';
import { PRESETS, type Weights } from './rank';
import { t } from './i18n';
import { newId, newSecret, request, Room, shareRoom } from './cloud';

const all: Record<string, Signal<any>> = {};
/** Signal, das im Browser gespeichert wird. Alle so angelegten Daten landen in Export und Löschung. */
function stored<T>(key: string, initial: T): Signal<T> {
  let value = initial;
  try {
    const raw = localStorage.getItem(`eg.${key}`);
    if (raw) {
      const old = JSON.parse(raw);
      value = initial && typeof initial === 'object' && !Array.isArray(initial) ? { ...initial, ...old } : old;
    }
  } catch { /* beschädigter Eintrag: Standardwert */ }
  const s = signal(value);
  all[key] = s;
  effect(() => {
    try { localStorage.setItem(`eg.${key}`, JSON.stringify(s.value)); } catch (e) { console.warn('Speicher voll', e); }
  });
  return s;
}

export const YELLOW = '#ffd21f';
export const settings = stored('settings', {
  lang: '', look: 0, theme: 'dark' as 'auto' | 'light' | 'dark', accent: YELLOW, scale: 1, contrast: false, cvd: false, simple: false,
  mapStyle: 'auto', speed: 'Normal' as TripQuery['speed'], maxChanges: 'Unlimited' as TripQuery['maxChanges'], stepFree: false,
  modes: ['tram', 'bus', 'sbahn', 'train', 'ferry', 'cable', 'taxi'] as Mode[], preset: 'Ausgewogen', weights: PRESETS['Ausgewogen'] as Weights,
  leaveLead: 3, exitLead: 2, history: true, experience: true, welcome: true,
});
export type Settings = typeof settings.value;
export const set = (patch: Partial<Settings>) => { settings.value = { ...settings.value, ...patch }; };
// Einmalig: Wer noch den ersten blauen Look gespeichert hat, bekommt den neuen.
if (!settings.value.look) set({ look: 1, theme: 'dark', accent: YELLOW });
export const activeWeights = () => PRESETS[settings.value.preset] ?? settings.value.weights;

export interface Favourites { stops: Place[]; lines: string[]; home?: Place; work?: Place; trips: { from: Place; to: Place }[]; updated: number }
export const favs = stored<Favourites>('favs', { stops: [], lines: [], trips: [], updated: 0 });
export const setFavs = (patch: Partial<Favourites>) => { favs.value = { ...favs.value, ...patch, updated: Date.now() }; };
export const toggleStop = (p: Place) => setFavs({ stops: favs.value.stops.some((s) => s.id === p.id) ? favs.value.stops.filter((s) => s.id !== p.id) : [...favs.value.stops, p] });
export const toggleLine = (l: string) => setFavs({ lines: favs.value.lines.includes(l) ? favs.value.lines.filter((x) => x !== l) : [...favs.value.lines, l] });

export interface Ride { at: number; from: string; to: string; planned: number; actual: number; saved: number; km: number; changes: number; lines: string[]; price: number }
export const rides = stored<Ride[]>('rides', []);
export const usage = stored<Record<string, number>>('usage', {});
export const recent = stored<Place[]>('recent', []);
export const remember = (p: Place) => {
  recent.value = [p, ...recent.value.filter((x) => x.id !== p.id)].slice(0, 8);
  if (settings.value.history) usage.value = { ...usage.value, [p.name]: (usage.value[p.name] ?? 0) + 1 };
};

/** Eigene Beobachtungen je Linie: [Anzahl, Summe Verspätung in Minuten, davon pünktlich (< 3 Min)]. */
export const experience = stored<Record<string, [number, number, number]>>('experience', {});
const observed = new Set<string>();
export function observe(list: Departure[], now = Date.now()) {
  if (!settings.value.experience) return;
  const next = { ...experience.value };
  let changed = false;
  for (const d of list) {
    const key = d.tripId + d.planned;
    // Erst kurz vor der Abfahrt ist die Prognose nah am Ergebnis.
    if (d.real === undefined || d.cancelled || Math.abs(d.real - now) > 90000 || observed.has(key)) continue;
    observed.add(key);
    const [n, sum, ok] = next[d.line] ?? [0, 0, 0], late = (d.real - d.planned) / 60000;
    next[d.line] = [n + 1, sum + late, ok + (late < 3 ? 1 : 0)];
    changed = true;
  }
  if (changed) experience.value = next;
}
export const usualDelay = (line: string) => { const e = experience.value[line]; return e && e[0] >= 5 ? Math.max(0, e[1] / e[0]) : 1; };

export const active = stored<{ route?: Route; from?: Place; to?: Place; saved: number; share?: string }>('active', { saved: 0 });
export const pinned = stored<{ route: Route; from: Place; to: Place }[]>('pinned', []);
export const boards = stored<Record<string, { at: number; list: Departure[] }>>('boards', {});
/** Zuletzt gefundene Haltestellen in der Nähe, damit ihre Abfahrten auch offline zu sehen sind. */
export const nearStops = stored<Place[]>('near', []);
export interface Reminder { key: string; kind: 'leave'; at: number; title: string; body: string; before: number }
/** Erinnerungen an einzelne Abfahrten. `before` ist der Abstand zur Abfahrt, damit sie bei Verspätung mitwandern. */
export const reminders = stored<Reminder[]>('reminders', []);
export const circle = stored<{ secret?: string; me: string; name: string; eta: boolean }>('circle', { me: newId(), name: '', eta: false });
export const sync = stored<{ secret?: string }>('sync', {});
export const pushOn = stored<{ id: string; on: boolean }>('push', { id: newId(), on: false });

export const now = signal(Date.now());
setInterval(() => { now.value = Date.now(); }, 1000);
export const online = signal(typeof navigator === 'undefined' || navigator.onLine);
if (typeof window !== 'undefined') for (const e of ['online', 'offline']) window.addEventListener(e, () => { online.value = navigator.onLine; });
export const position = signal<LngLat | undefined>(undefined);
/** Eigene Position als Startpunkt der Auskunft. */
export const spot = signal<Place | undefined>(undefined);
export const toast = signal('');
export function say(text: string) { toast.value = text; setTimeout(() => { if (toast.value === text) toast.value = ''; }, 5000); }

const ios = Capacitor.getPlatform() === 'ios';
export async function locate(): Promise<LngLat> {
  // Im WebView fragt iOS bei jedem App-Start ein zweites Mal („localhost“), über die Systemschnittstelle nur einmal.
  if (ios) {
    const { coords } = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 });
    return position.value = [coords.longitude, coords.latitude];
  }
  return new Promise((ok, fail) => navigator.geolocation
    ? navigator.geolocation.getCurrentPosition((p) => ok(position.value = [p.coords.longitude, p.coords.latitude]), fail, { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 })
    : fail(new Error('Kein Standort')));
}

export const mayLocate = async () => ios ? (await Geolocation.checkPermissions()).location === 'granted' : (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';

export type View =
  | { tab: 'home' | 'alerts' | 'me' | 'map' | 'legal' } | { tab: 'trips'; from?: Place; to?: Place; time?: number; arrive?: boolean; note?: string }
  | { tab: 'stop'; stop: Place } | { tab: 'route'; route: Route; from: Place; to: Place; saved?: number } | { tab: 'live' }
  | { tab: 'bike'; from: Place; to: Place } | { tab: 'meet' } | { tab: 'follow'; secret: string };
export const view = signal<View>({ tab: 'home' });
export function go(v: View, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](v, '');
  view.value = v;
  document.querySelector('main')?.scrollTo(0, 0);
}
if (typeof window !== 'undefined') window.addEventListener('popstate', (e) => { view.value = e.state?.tab ? e.state : { tab: 'home' }; });

export const exportData = () => JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, s]) => [k, s.value])), null, 2);

export async function wipe() {
  const { share } = active.value, remote = await Promise.allSettled([
    sync.value.secret && new Room(sync.value.secret).remove(),
    circle.value.secret && new Room(circle.value.secret).remove(circle.value.me),
    share && shareRoom(share).then((r) => r.remove()),
    pushOn.value.on && request(`push/${pushOn.value.id}`, { method: 'DELETE' }),
  ]);
  // Auch ohne Server: Ohne Abo kommt auf diesem Gerät nichts mehr an.
  if (pushOn.value.on) await navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager.getSubscription()).then((p) => p?.unsubscribe()).catch(() => {});
  for (const k of Object.keys(localStorage)) if (k.startsWith('eg.')) localStorage.removeItem(k);
  if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
  if (remote.some((r) => r.status === 'rejected')) alert(t('Auf diesem Gerät ist alles gelöscht. Der Server war nicht erreichbar, dort verfallen die restlichen Daten spätestens nach einem Jahr.'));
  location.href = location.pathname;
}

/** Abgleich „neuester Stand gewinnt“: Favoriten werden als Ganzes übernommen. */
export async function syncNow() {
  const secret = sync.value.secret;
  if (!secret) return;
  const room = new Room<Favourites>(secret), remote = (await room.list())[0]?.value;
  if (remote && remote.updated > favs.value.updated) favs.value = remote;
  else if (!remote || remote.updated < favs.value.updated) await room.put('favourites', favs.value, 365 * 86400000);
}
export const startSync = async (secret = newSecret()) => { sync.value = { secret }; await syncNow(); };
