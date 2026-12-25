import { along, distance, nearestIndex, type LngLat } from './geo';
import type { Departure, Leg, Route, StopTime, Trip } from './provider';
import { isRide, legEnd, legStart, transfers, isCancelled } from './rank';

const arrival = (s: StopTime) => s.arrReal ?? s.arr;
const departure = (s: StopTime) => s.depReal ?? s.dep;

/** Position aus gemeldeten Echtzeiten berechnet, nie aus reinem Fahrplan. Es ist keine GPS-Position. */
export function vehiclePosition(trip: Trip, now: number): LngLat | undefined {
  const { stops, path } = trip;
  if (path.length < 2 || now < departure(stops[0]) || now > arrival(stops[stops.length - 1])) return;
  let from = 0;
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    const start = nearestIndex(path, a.pos, from);
    if (now <= arrival(b)) {
      if (a.depReal === undefined || b.arrReal === undefined) return;
      if (now <= departure(a)) return path[start];
      const end = nearestIndex(path, b.pos, start);
      const share = (now - departure(a)) / Math.max(1, arrival(b) - departure(a));
      return end > start ? along(path.slice(start, end + 1), share) : a.pos;
    }
    from = start;
  }
}

/** Übernimmt frische Echtzeiten aus dem Fahrtverlauf in die Verbindung. */
export function updateLeg(leg: Leg, trip: Trip): Leg {
  return {
    ...leg,
    stops: leg.stops.map((s) => {
      const t = trip.stops.find((x) => x.id === s.id && Math.abs(x.dep - s.dep) < 20 * 60000);
      if (!t) return s;
      return { ...s, arrReal: t.arrReal ?? s.arrReal, depReal: t.depReal ?? s.depReal, platform: t.platform ?? s.platform, cancelled: t.cancelled, occupancy: t.occupancy ?? s.occupancy };
    }),
  };
}

export function retime(route: Route): Route {
  const rides = route.legs.filter(isRide);
  if (!rides.length) return route;
  const first = route.legs.indexOf(rides[0]), last = route.legs.indexOf(rides[rides.length - 1]);
  const sum = (legs: Leg[]) => legs.reduce((m, l) => m + l.minutes, 0) * 60000;
  return { ...route, start: legStart(rides[0]) - sum(route.legs.slice(0, first)), end: legEnd(rides[rides.length - 1]) + sum(route.legs.slice(last + 1)) };
}

export interface LiveState {
  phase: 'before' | 'walk' | 'ride' | 'done';
  leg?: Leg; nextStop?: StopTime; stopsLeft: number; minutesLeft: number; until?: number;
  problem?: { kind: 'missed' | 'tight' | 'cancelled'; at: string; stop?: StopTime };
}

export function liveState(route: Route, now: number): LiveState {
  const minutesLeft = Math.max(0, Math.ceil((route.end - now) / 60000));
  const rides = route.legs.filter(isRide);
  const base = { stopsLeft: 0, minutesLeft, problem: findProblem(route, now) };
  if (now >= route.end) return { ...base, phase: 'done' };
  if (now < route.start) return { ...base, phase: 'before', leg: route.legs[0], until: route.start };
  for (const leg of rides) {
    if (now < legStart(leg)) return { ...base, phase: 'walk', leg, nextStop: leg.stops[0], until: legStart(leg) };
    if (now < legEnd(leg)) {
      const ahead = leg.stops.slice(1).filter((s) => arrival(s) > now);
      return { ...base, phase: 'ride', leg, nextStop: ahead[0], stopsLeft: ahead.length, until: legEnd(leg) };
    }
  }
  return { ...base, phase: 'walk', leg: route.legs[route.legs.length - 1], until: route.end };
}

function findProblem(route: Route, now: number): LiveState['problem'] {
  const rides = route.legs.filter(isRide);
  if (isCancelled(route)) {
    const leg = rides.find((l) => l.stops[0].cancelled || l.stops[l.stops.length - 1].cancelled)!;
    if (legEnd(leg) > now) return { kind: 'cancelled', at: leg.stops[0].name, stop: leg.stops[0] };
  }
  const list = transfers(route);
  for (let i = 0; i < list.length; i++) {
    if (legStart(rides[i + 1]) < now) continue;
    if (list[i].buffer < 0) return { kind: 'missed', at: list[i].at, stop: rides[i].stops[rides[i].stops.length - 1] };
    if (list[i].buffer < 2) return { kind: 'tight', at: list[i].at };
  }
}

/** Abschnitte der Fahrt in Minuten; Warte- und Fußzeiten dazwischen zählen als Weg. */
export function segments(route: Route): { minutes: number; mode: Leg['mode'] }[] {
  const out: { minutes: number; mode: Leg['mode'] }[] = [];
  let at = route.start;
  const add = (until: number, mode: Leg['mode']) => { const minutes = Math.round((until - at) / 60000); if (minutes > 0) { out.push({ minutes, mode }); at += minutes * 60000; } };
  for (const leg of route.legs.filter(isRide)) { add(legStart(leg), 'walk'); add(legEnd(leg), leg.mode); }
  add(route.end, 'walk');
  return out;
}

export interface Alarm { at: number; kind: 'leave' | 'exit' | 'change'; title: string; body: string; key?: string }

/** Titel/Texte kommen als Funktion herein, damit sie übersetzt werden können. */
export function alarms(route: Route, lead: { leave: number; exit: number }, text: (kind: Alarm['kind'], leg: Leg, next?: Leg) => [string, string]): Alarm[] {
  const rides = route.legs.filter(isRide);
  if (!rides.length) return [];
  const make = (kind: Alarm['kind'], at: number, leg: Leg, next?: Leg): Alarm => {
    const [title, body] = text(kind, leg, next);
    return { kind, at, title, body };
  };
  return [
    make('leave', route.start - lead.leave * 60000, rides[0]),
    ...rides.map((leg, i) => make(rides[i + 1] ? 'change' : 'exit',
      // Bei sehr kurzen Etappen nicht schon vor dem Einstieg wecken.
      Math.max(legStart(leg) + 15000, legEnd(leg) - lead.exit * 60000), leg, rides[i + 1])),
  ];
}

/** Zieht eine Erinnerung mit ihrer Abfahrt nach. Fällt die aus, kommt sofort eine Meldung statt „Jetzt losgehen“. */
export function moveReminder<T extends { at: number; before: number; title: string; body: string; stop?: string }>(r: T, d: Departure, now: number, text: (d: Departure, stop: string) => [string, string]): T {
  const [title, body] = r.stop ? text(d, r.stop) : [r.title, r.body];
  // Zwei Sekunden Vorlauf: Alarme in der Vergangenheit nimmt Android nicht an.
  if (d.cancelled) return title === r.title ? r : { ...r, title, body, at: now + 2000 };
  return { ...r, title, body, at: (d.real ?? d.planned) - r.before };
}

/** „In welcher Bahn sitze ich?“: die Fahrt, deren berechnete Position dem Standort am nächsten ist. */
export function closestTrip<T extends { trip: Trip }>(candidates: T[], pos: LngLat, now: number, maxMetres = 250): T | undefined {
  return candidates
    .map((c) => ({ c, p: vehiclePosition(c.trip, now) }))
    .flatMap(({ c, p }) => (p ? [{ c, d: distance(p, pos) }] : []))
    .filter((x) => x.d <= maxMetres)
    .sort((a, b) => a.d - b.d)[0]?.c;
}
