import { pathLength } from './geo';
import type { Leg, Route } from './provider';

/** Alle Gewichte 0..10. Kosten werden in „gefühlte Minuten“ umgerechnet, damit Kriterien vergleichbar sind. */
export interface Weights { time: number; reliable: number; changes: number; walk: number; price: number; access: number; comfort: number; weather: number }

export const PRESETS: Record<string, Weights> = {
  'Ausgewogen': { time: 5, reliable: 5, changes: 4, walk: 3, price: 1, access: 0, comfort: 2, weather: 3 },
  'Schnell': { time: 10, reliable: 2, changes: 1, walk: 1, price: 0, access: 0, comfort: 0, weather: 0 },
  'Zuverlässig': { time: 3, reliable: 10, changes: 5, walk: 1, price: 0, access: 0, comfort: 1, weather: 0 },
  'Wenig umsteigen': { time: 2, reliable: 3, changes: 10, walk: 1, price: 0, access: 0, comfort: 1, weather: 0 },
  'Wenig laufen': { time: 2, reliable: 2, changes: 2, walk: 10, price: 0, access: 0, comfort: 1, weather: 0 },
  'Günstig': { time: 2, reliable: 2, changes: 1, walk: 1, price: 10, access: 0, comfort: 0, weather: 0 },
  'Barrierefrei': { time: 2, reliable: 5, changes: 7, walk: 7, price: 0, access: 10, comfort: 3, weather: 1 },
  'Bequem': { time: 2, reliable: 4, changes: 7, walk: 5, price: 0, access: 0, comfort: 10, weather: 2 },
  'Schlechtes Wetter': { time: 3, reliable: 4, changes: 3, walk: 6, price: 0, access: 0, comfort: 2, weather: 10 },
};

export interface Transfer { at: string; buffer: number; miss: number; known: boolean }

export const legStart = (l: Leg) => l.stops[0].depReal ?? l.stops[0].dep;
export const legEnd = (l: Leg) => { const s = l.stops[l.stops.length - 1]; return s.arrReal ?? s.arr; };
export const isRide = (l: Leg) => l.mode !== 'walk' && l.mode !== 'bike' && l.mode !== 'wait' && l.stops.length > 0;

/** Puffer je Umstieg nach Abzug des Fußwegs. `delay` = übliche Verspätung der Linie in Minuten, aus eigenen Beobachtungen. */
export function transfers(route: Route, delay: (line: string) => number = () => 1): Transfer[] {
  const out: Transfer[] = [];
  let prev: Leg | undefined, walk = 0;
  for (const leg of route.legs) {
    if (!isRide(leg)) { walk += leg.minutes; continue; }
    if (prev) {
      const last = prev.stops[prev.stops.length - 1];
      const buffer = (legStart(leg) - legEnd(prev)) / 60000 - walk;
      const known = last.arrReal !== undefined && leg.stops[0].depReal !== undefined;
      const expected = known ? buffer : buffer - delay(prev.line);
      out.push({ at: last.name, buffer, known, miss: 1 / (1 + Math.exp((expected - 0.5) / 1.1)) });
    }
    prev = leg; walk = 0;
  }
  return out;
}

export const isCancelled = (r: Route) => r.legs.some((l) => l.stops.length > 0 && (l.stops[0].cancelled || l.stops[l.stops.length - 1].cancelled));
export const walkMinutes = (r: Route) => r.legs.reduce((m, l) => m + (l.mode === 'walk' ? l.minutes : 0), 0);
export const rideKm = (r: Route) => r.legs.reduce((m, l) => m + (isRide(l) ? pathLength(l.path) : 0), 0) / 1000;
export const reliability = (r: Route, delay?: (line: string) => number) =>
  isCancelled(r) ? 0 : transfers(r, delay).reduce((p, t) => p * (1 - t.miss), 1);

const crowd = { low: 0, medium: 5, high: 12 };

export interface RankContext { query: { time: number; arrive: boolean }; rain: number; delay?: (line: string) => number }

export function cost(r: Route, w: Weights, c: RankContext): number {
  const minutes = c.query.arrive ? (c.query.time - r.start) / 60000 : (r.end - c.query.time) / 60000;
  const walk = walkMinutes(r);
  const waiting = transfers(r).reduce((m, t) => m + Math.max(0, t.buffer), 0);
  const comfort = r.legs.reduce((m, l) => m + (l.stops[0]?.occupancy ? crowd[l.stops[0].occupancy] : 0), 0);
  const barrier = 3 * r.legs.filter((l) => l.stairs).length + r.legs.filter((l) => isRide(l) && !l.infos.some((i) => /rollstuhl|niederflur|behindertengerecht|barrierefrei/i.test(i))).length;
  return (isCancelled(r) ? 1e6 : 0)
    + (w.time / 5) * Math.max(0, minutes) + (w.reliable / 5) * 30 * (1 - reliability(r, c.delay)) + (w.changes / 5) * 8 * r.changes
    + (w.walk / 5) * 1.5 * walk + (w.price / 5) * 5 * (r.price ?? 0) + (w.access / 5) * 10 * barrier
    + (w.comfort / 5) * comfort + (w.weather / 5) * Math.min(3, c.rain) * (walk + waiting * 0.5);
}

export const rank = (routes: Route[], w: Weights, c: RankContext) => [...routes].sort((a, b) => cost(a, w, c) - cost(b, w, c));
