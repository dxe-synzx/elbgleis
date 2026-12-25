// Verknüpft Fahrplan, Fahrrad, Wetter und Bewertung zu fertigen Vorschlägen.
import { allStops, bikeRoute, weatherAt } from './extras';
import { distance, type LngLat } from './geo';
import { retime, updateLeg } from './live';
import type { Leg, Mode, Place, Route, Trip, TripQuery, TripResult } from './provider';
import { settings, usualDelay } from './state';
import { provider } from './ui';
import { isRide, legEnd, legStart, rank, type RankContext, type Weights } from './rank';

export const query = (from: Place, to: Place, time: number, arrive = false): TripQuery => {
  const s = settings.value;
  return { from, to, time, arrive, maxChanges: s.maxChanges, speed: s.speed, stepFree: s.stepFree, modes: s.modes };
};

const simple = (mode: Mode, minutes: number, path: LngLat[], extra: Partial<Leg> = {}): Leg =>
  ({ mode, minutes, path, stops: [], line: '', direction: '', tripId: '', operator: '', infos: [], changes: [], next: [], ...extra });

/** Zwischenhalt: Weiterfahrt erst nach Ankunft + Aufenthalt. Bei gewünschter Ankunft wird vom Ziel her rückwärts gesucht. */
export async function viaTrips(from: Place, via: Place, to: Place, time: number, stay: number, arrive = false): Promise<Route[]> {
  if (arrive) {
    const second = (await provider.trips(query(via, to, time, true))).routes.filter((r) => r.end <= time + 30000).sort((x, y) => y.start - x.start).slice(0, 3);
    const chained = await Promise.all(second.map(async (b) => {
      const latest = b.start - stay * 60000, a = (await provider.trips(query(from, via, latest, true))).routes.filter((r) => r.end <= latest + 30000).sort((x, y) => y.start - x.start)[0];
      return a && join([a, b], simple('wait', Math.round((b.start - a.end) / 60000), [], { direction: via.name }));
    }));
    return chained.filter((r): r is Route => !!r);
  }
  const first = (await provider.trips(query(from, via, time))).routes.slice(0, 3);
  const chained = await Promise.all(first.map(async (a) => {
    const b = (await provider.trips(query(via, to, a.end + stay * 60000))).routes.filter((r) => r.start >= a.end + stay * 60000 - 30000).sort((x, y) => x.end - y.end)[0];
    return b && join([a, b], simple('wait', Math.round((b.start - a.end) / 60000), [], { direction: via.name }));
  }));
  return chained.filter((r): r is Route => !!r);
}
function join([a, b]: [Route, Route], between: Leg): Route {
  const sum = a.price !== undefined && b.price !== undefined ? a.price + b.price : undefined;
  return {
    id: `${a.id}+${b.id}`, legs: [...a.legs, between, ...b.legs], start: a.start, end: b.end, changes: a.changes + b.changes,
    // Getrennte Einzelfahrten; die Tageskarte ist oft günstiger.
    price: sum !== undefined && a.dayPrice !== undefined ? Math.min(sum, Math.max(a.dayPrice, b.dayPrice ?? 0)) : sum, dayPrice: a.dayPrice, zones: a.zones,
  };
}

/** Mit dem Rad zu einem gut angebundenen Halt in 0,8 bis 5 km, plus 3 Minuten zum Abstellen. */
export async function bikeAndRide(from: Place, to: Place, time: number): Promise<Route[]> {
  const far = distance(from.pos, to.pos);
  const hubs = (await allStops())
    .map((s) => ({ s, d: distance(from.pos, s.pos), n: s.lines?.split(' ').length ?? 0 }))
    .filter((x) => x.d > 800 && x.d < 5000 && distance(x.s.pos, to.pos) < far && x.n >= 3)
    .sort((a, b) => b.n / (b.d + 1500) - a.n / (a.d + 1500));
  const spread: typeof hubs = [];
  for (const h of hubs) if (spread.length < 3 && spread.every((x) => distance(x.s.pos, h.s.pos) > 500)) spread.push(h);
  const found = await Promise.allSettled(spread.map(async ({ s }) => {
    const bike = await bikeRoute(from.pos, s.pos), at = time + (bike.minutes + 3) * 60000;
    const r = (await provider.trips(query(s, to, at))).routes.filter((x) => x.start >= at - 30000)[0];
    if (!r) throw new Error('keine Weiterfahrt');
    const leg = simple('bike', bike.minutes + 3, bike.path, { direction: s.name, climb: bike.climb, elevation: bike.elevation });
    return { ...r, id: `bike~${r.id}`, legs: [leg, ...r.legs], start: r.start - (bike.minutes + 3) * 60000 };
  }));
  return found.flatMap((f) => (f.status === 'fulfilled' ? [f.value] : []));
}

export async function context(time: number, arrive: boolean): Promise<RankContext & { temp?: number }> {
  const w = await weatherAt(time);
  return { query: { time, arrive }, rain: w?.rain ?? 0, temp: w?.temp, delay: usualDelay };
}

/** Holt frische Echtzeiten für die Etappen der nächsten 90 Minuten. `trips` enthält die Fahrtverläufe je Etappe, `complete` meldet, ob alle geantwortet haben. */
export async function refreshRoute(route: Route): Promise<{ route: Route; trips: Record<number, Trip>; complete: boolean }> {
  const updates = await Promise.allSettled(route.legs.map((l) => (isRide(l) && legEnd(l) > Date.now() - 60000 && legStart(l) < Date.now() + 90 * 60000 ? provider.trip(l.tripId, l.stops[0].id, l.stops[0].dep) : undefined)));
  const trips: Record<number, Trip> = {};
  const legs = route.legs.map((l, i) => { const u = updates[i]; if (u.status !== 'fulfilled' || !u.value) return l; trips[i] = u.value; return updateLeg(l, u.value); });
  return { route: retime({ ...route, legs }), trips, complete: updates.every((u) => u.status === 'fulfilled') };
}

export interface Plan { routes: Route[]; more?: TripResult['more']; context: RankContext & { temp?: number } }
export async function plan(from: Place, to: Place, time: number, arrive: boolean, w: Weights, options: { via?: Place; stay?: number; bike?: boolean } = {}): Promise<Plan> {
  const ctx = context(time, arrive);
  if (options.via) return { context: await ctx, routes: rank(await viaTrips(from, options.via, to, time, options.stay ?? 0, arrive), w, await ctx) };
  const [main, extra] = await Promise.all([provider.trips(query(from, to, time, arrive)), options.bike && !arrive ? bikeAndRide(from, to, time) : []]);
  return { context: await ctx, more: main.more, routes: rank([...main.routes, ...extra], w, await ctx) };
}

/** Fairer Treffpunkt: der gut angebundene Halt, bei dem die längere der beiden Fahrten am kürzesten ist. */
export async function meetingPoints(a: Place, b: Place, time: number) {
  const mid: LngLat = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2], reach = Math.max(1500, distance(a.pos, b.pos) * 0.6);
  const hubs: { s: Place; score: number }[] = [];
  for (const x of (await allStops()).map((s) => ({ s, score: (s.lines?.split(' ').length ?? 0) / (distance(s.pos, mid) + 800), d: distance(s.pos, mid) })).filter((x) => x.d < reach).sort((p, q) => q.score - p.score))
    if (hubs.length < 5 && hubs.every((h) => distance(h.s.pos, x.s.pos) > 500)) hubs.push(x);
  const out = await Promise.allSettled(hubs.map(async ({ s }) => {
    const [ra, rb] = await Promise.all([a, b].map(async (p) => (await provider.trips(query(p, s, time))).routes.sort((x, y) => x.end - y.end)[0]));
    if (!ra || !rb) throw new Error('nicht erreichbar');
    return { stop: s, a: ra, b: rb, at: Math.max(ra.end, rb.end) };
  }));
  return out.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : [])).sort((x, y) => x.at - y.at);
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const esc = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
export function calendar(r: Route, from: string, to: string, text: string): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Elbgleis//DE', 'BEGIN:VEVENT', `UID:${stamp(r.start)}-${stamp(r.end)}@elbgleis`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(r.start)}`, `DTEND:${stamp(r.end)}`, `SUMMARY:${esc(`${from} → ${to}`)}`, `DESCRIPTION:${esc(text)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Losgehen', 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
export function download(name: string, type: string, content: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
