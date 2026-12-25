import { gkToWgs, wgsToGk, type LngLat } from './geo';
import type { Departure, Disruption, Leg, Mode, Occupancy, Place, Provider, Route, StopTime, Trip, TripQuery } from './provider';

const BASE = 'https://webapi.vvo-online.de/';

const MODES: Record<string, Mode> = {
  Tram: 'tram', Bus: 'bus', CityBus: 'bus', IntercityBus: 'bus', PlusBus: 'bus', RegionalBus: 'bus',
  SuburbanRailway: 'sbahn', RapidTransit: 'sbahn', Train: 'train', Cableway: 'cable', OverheadRailway: 'cable',
  Ferry: 'ferry', HailedSharedTaxi: 'taxi', Footpath: 'walk', StayForConnection: 'walk',
};
const QUERY_MODES: Partial<Record<Mode, string[]>> = {
  tram: ['Tram'], bus: ['CityBus', 'IntercityBus', 'PlusBus'], sbahn: ['SuburbanRailway'], train: ['Train'],
  ferry: ['Ferry'], cable: ['Cableway'], taxi: ['HailedSharedTaxi'],
};
/** Wege im Gebäude meldet der VVO als eigene Etappen, z. B. MobilityStairsUp. */
const INDOOR: [RegExp, string][] = [[/Stairs/, 'Treppe'], [/Escalator/, 'Rolltreppe'], [/Elevator|Lift/, 'Aufzug'], [/Ramp/, 'Rampe']];
const indoor = (type: string) => INDOOR.find(([re]) => re.test(type))?.[1];

const OCC: Record<string, Occupancy> = { ManySeats: 'low', FewSeats: 'medium', StandingOnly: 'high', Full: 'high' };

const mode = (m: string): Mode => MODES[m] ?? 'other';
const date = (s?: string) => (s ? Number(/\d+/.exec(s)![0]) : undefined);
const euro = (s?: string) => (s ? Number(s.replace(',', '.')) : undefined);
const plain = (html: string) => html.replace(/<h2>.*?<\/h2>/g, '').replace(/<li>/g, '\n• ').replace(/<(br|\/p|\/div)[^>]*>/g, '\n')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n\s*\n+/g, '\n').trim();

async function post(path: string, body: object): Promise<any> {
  const res = await fetch(BASE + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'json', ...body }), signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`VVO antwortet mit HTTP ${res.status}`);
  const data = await res.json();
  if (data.Status?.Code !== 'Ok') throw new Error(data.Status?.Message || data.Status?.Code || 'VVO: unbekannte Antwort');
  return data;
}

export function parsePoint(raw: string): Place {
  const [id, kind, city, name, north, east] = raw.split('|');
  return {
    id, name, city: city.replace(/[()]/g, '') || 'Dresden', pos: gkToWgs(+north, +east),
    kind: kind === 'p' ? 'poi' : kind === 'a' || kind === 'c' ? 'address' : 'stop',
  };
}

export function parsePath(raw?: string): LngLat[] {
  const n = (raw ?? '').split('|').slice(1).filter(Boolean).map(Number);
  const path: LngLat[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) path.push(gkToWgs(n[i], n[i + 1]));
  return path;
}

export function parseDepartures(data: any): Departure[] {
  return (data.Departures ?? []).map((d: any) => ({
    tripId: d.Id, line: d.LineName, mode: mode(d.Mot), direction: d.Direction,
    planned: date(d.ScheduledTime)!, real: date(d.RealTime), platform: d.Platform?.Name,
    occupancy: OCC[d.Occupancy], cancelled: d.State === 'Cancelled', reasons: d.CancelReasons ?? [], changes: d.RouteChanges ?? [],
  }));
}

function routeStop(s: any): StopTime {
  return {
    id: s.DataId, name: s.Name, pos: gkToWgs(s.Latitude, s.Longitude), platform: s.Platform?.Name,
    arr: date(s.ArrivalTime)!, dep: date(s.DepartureTime)!, arrReal: date(s.ArrivalRealTime), depReal: date(s.DepartureRealTime),
    cancelled: s.DepartureState === 'Cancelled' || s.ArrivalState === 'Cancelled', occupancy: OCC[s.Occupancy],
  };
}

export function parseRoute(r: any): Route {
  const legs: Leg[] = r.PartialRoutes.map((p: any) => ({
    mode: p.RegularStops?.length ? mode(p.Mot.Type) : 'walk', stairs: /Stairs|Escalator/.test(p.Mot.Type) || undefined, minutes: p.Duration ?? 0, path: parsePath(r.MapData?.[p.MapDataIndex]),
    stops: (p.RegularStops ?? []).map(routeStop), line: p.Mot.Name ?? '', direction: indoor(p.Mot.Type) ?? p.Mot.Direction ?? '',
    tripId: p.Mot.StatelessId ?? '', operator: p.Mot.TransportationCompany ?? '', infos: p.Infos ?? [],
    changes: p.Mot.Changes ?? [], next: (p.NextDepartureTimes ?? []).map(date),
  }));
  const timed = legs.filter((l) => l.stops.length);
  if (!timed.length) throw new Error('Verbindung ohne Zeiten');
  const pre = legs.slice(0, legs.indexOf(timed[0])).reduce((m, l) => m + l.minutes, 0);
  const last = timed[timed.length - 1];
  const post = legs.slice(legs.indexOf(last) + 1).reduce((m, l) => m + l.minutes, 0);
  const a = timed[0].stops[0], b = last.stops[last.stops.length - 1];
  const start = (a.depReal ?? a.dep) - pre * 60000, end = (b.arrReal ?? b.arr) + post * 60000;
  const rides = legs.filter((l) => l.mode !== 'walk');
  return {
    id: [a.dep, b.arr, ...rides.map((l) => l.tripId + l.stops[0].dep)].join('~'), legs, start, end,
    changes: Math.max(0, rides.length - 1), price: euro(r.Price), dayPrice: euro(r.PriceDayTicket), zones: r.FareZoneNames || undefined,
  };
}

export const parseRoutes = (data: any): Route[] => [...new Map<string, Route>((data.Routes ?? []).map((r: any) => {
  const route = parseRoute(r);
  return [route.id, route];
})).values()];

export function parseTrip(data: any): Trip {
  return {
    path: (data.MapData ?? []).flatMap(parsePath),
    stops: data.Stops.map((s: any) => {
      const planned = date(s.Time)!, real = date(s.RealTime);
      return {
        id: s.Id, name: s.Name, pos: gkToWgs(s.Latitude, s.Longitude), platform: s.Platform?.Name,
        arr: planned, dep: planned, arrReal: real, depReal: real, cancelled: s.State === 'Cancelled', occupancy: OCC[s.Occupancy],
      };
    }),
  };
}

export function parseDisruptions(data: any): Disruption[] {
  const lines = new Map<string, { name: string; mode: Mode }>(data.Lines.map((l: any) => [l.Id, { name: l.Name, mode: mode(l.Mot) }]));
  return data.Changes.map((c: any) => ({
    id: c.Id, title: c.Title, text: plain(c.Description ?? ''), planned: c.Type === 'Scheduled',
    lines: (c.LineIds ?? []).flatMap((id: string) => lines.get(id) ?? []),
    periods: (c.ValidityPeriods ?? []).map((p: any) => [date(p.Begin)!, date(p.End) ?? Infinity]),
  }));
}

export const vvo: Provider = {
  name: 'VVO',
  attribution: 'Fahrplan- und Echtzeitdaten: Verkehrsverbund Oberelbe (VVO)',

  async search(query) {
    const data = await post('tr/pointfinder', { query, limit: 12, stopsOnly: false, dvb: true });
    return (data.Points ?? []).map(parsePoint);
  },

  async near(pos) {
    const { north, east } = wgsToGk(pos);
    const data = await post('tr/pointfinder', { query: `coord:${Math.round(east)}:${Math.round(north)}`, limit: 0, assignedStops: true });
    return (data.Points ?? []).map(parsePoint);
  },

  async departures(stopId, time) {
    return parseDepartures(await post('dm', { stopid: stopId, limit: 40, shorttermchanges: true, ...(time && { time: new Date(time).toISOString() }) }));
  },

  async trips(q: TripQuery) {
    const body = {
      origin: q.from.id, destination: q.to.id, time: new Date(q.time).toISOString(), isarrivaltime: q.arrive, shorttermchanges: true,
      mobilitySettings: { mobilityRestriction: q.stepFree ? 'High' : 'None' },
      standardSettings: {
        maxChanges: q.maxChanges, walkingSpeed: q.speed, footpathToStop: 15, includeAlternativeStops: true,
        mot: q.modes.flatMap((m) => QUERY_MODES[m] ?? []),
      },
    };
    let { SessionId: sessionId, ...first } = await post('tr/trips', body);
    const seen = new Map(parseRoutes(first).map((r) => [r.id, r]));
    return {
      routes: [...seen.values()],
      async more(direction) {
        const previous = direction === 'earlier';
        const data = await post('tr/prevnext', { ...body, sessionId, previous, numberprev: previous ? 3 : 0, numbernext: previous ? 0 : 3 });
        sessionId = data.SessionId ?? sessionId;
        const fresh = (list: Route[]) => list.filter((r) => !seen.has(r.id));
        let routes = fresh(parseRoutes(data));
        // prevnext liefert für manche Strecken nur Bekanntes, obwohl es weitere Fahrten gibt: dann neu suchen.
        if (!routes.length && seen.size) {
          const known = [...seen.values()];
          const time = previous ? Math.min(...known.map((r) => r.end)) - 60000 : Math.max(...known.map((r) => r.start)) + 60000;
          routes = fresh(parseRoutes(await post('tr/trips', { ...body, time: new Date(time).toISOString(), isarrivaltime: previous })));
        }
        routes.forEach((r) => seen.set(r.id, r));
        return routes;
      },
    };
  },

  async trip(tripId, stopId, plannedDeparture) {
    // Ist eine Bahn etwas zu früh, liefert die Auskunft zur Planzeit schon die nächste Fahrt der Linie. Deshalb prüfen und notfalls kurz davor fragen.
    for (const early of [0, 1, 3]) {
      const trip = parseTrip(await post('dm/trip', { tripid: tripId, stopid: stopId, time: new Date(plannedDeparture - early * 60000).toISOString(), mapdata: true }));
      if (trip.stops.some((s) => s.id === stopId && Math.abs(s.dep - plannedDeparture) < 60000)) return trip;
    }
    throw new Error('Fahrt nicht gefunden');
  },

  async disruptions() {
    return parseDisruptions(await post('rc', { shortterm: true }));
  },
};
