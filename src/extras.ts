// Ergänzende offene Quellen. Fällt eine aus, bleibt die Fahrplanauskunft davon unberührt.
import { distance, type LngLat } from './geo';
import type { Place } from './provider';

async function json(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

let weather: Promise<{ time: number[]; rain: number[]; temp: number[] }> | undefined, loaded = 0;
/** Open-Meteo (CC BY 4.0, nur nicht-kommerziell kostenlos). */
export async function weatherAt(time: number, [lon, lat]: LngLat = [13.74, 51.05]): Promise<{ rain: number; temp: number } | undefined> {
  if (!weather || Date.now() - loaded > 30 * 60000) {
    loaded = Date.now();
    weather = json(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(1)}&longitude=${lon.toFixed(1)}&hourly=precipitation,temperature_2m&timeformat=unixtime&forecast_days=7`)
      .then((d) => ({ time: d.hourly.time, rain: d.hourly.precipitation, temp: d.hourly.temperature_2m }));
    weather.catch(() => { weather = undefined; });
  }
  const w = await weather.catch(() => undefined);
  const i = w ? w.time.findIndex((t) => t * 1000 <= time && time < t * 1000 + 3600000) : -1;
  return i < 0 ? undefined : { rain: w!.rain[i], temp: w!.temp[i] };
}

export interface BikeStation { name: string; pos: LngLat; bikes: number; url?: string }
/** MOBIbike/nextbike, GBFS, CC0. */
export async function bikeStations(): Promise<BikeStation[]> {
  const base = 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_dx/de/';
  const [info, status] = await Promise.all([json(`${base}station_information.json`), json(`${base}station_status.json`)]);
  const count = new Map(status.data.stations.map((s: any) => [s.station_id, s.is_renting ? s.num_bikes_available : 0]));
  return info.data.stations.map((s: any) => ({ name: s.name, pos: [s.lon, s.lat], bikes: count.get(s.station_id) ?? 0, url: /^https:\/\//.test(s.rental_uris?.web) ? s.rental_uris.web : undefined }));
}

export interface BikeRoute { path: LngLat[]; minutes: number; km: number; elevation: number[]; climb: number; steepest: number }

export function decode(shape: string): LngLat[] {
  const out: LngLat[] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 0, result = 0, b;
    do { b = shape.charCodeAt(i++) - 63; result |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < shape.length) { lat += next(); lon += next(); out.push([lon / 1e6, lat / 1e6]); }
  return out;
}

/** Valhalla-Server des FOSSGIS e. V. (faire Nutzung). */
export async function bikeRoute(a: LngLat, b: LngLat): Promise<BikeRoute> {
  const step = 30, body = { locations: [a, b].map(([lon, lat]) => ({ lat, lon })), costing: 'bicycle', elevation_interval: step, directions_type: 'none' };
  const leg = (await json(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(body))}`)).trip.legs[0];
  const e: number[] = leg.elevation ?? [];
  // Über ~90 m geglättet, sonst zählt das Rauschen des Höhenmodells als Steigung.
  const smooth = e.map((_, i) => { const w = e.slice(Math.max(0, i - 1), i + 2); return w.reduce((x, y) => x + y, 0) / w.length; });
  let climb = 0, steepest = 0;
  for (let i = 1; i < smooth.length; i++) climb += Math.max(0, smooth[i] - smooth[i - 1]);
  for (let i = 3; i < smooth.length; i++) steepest = Math.max(steepest, ((smooth[i] - smooth[i - 3]) / (3 * step)) * 100);
  return { path: decode(leg.shape), minutes: Math.ceil(leg.summary.time / 60), km: leg.summary.length, elevation: smooth, climb: Math.round(climb), steepest: Math.round(steepest) };
}

let stops: Promise<Place[]> | undefined;
/** Haltestellenverzeichnis des VVO, liegt der App bei und funktioniert offline. */
export const allStops = () => (stops ??= json('./stops.json').then((list: [string, string, string, number, number, string][]) =>
  list.map(([id, name, city, lat, lon, lines]) => ({ id, name, city, kind: 'stop' as const, pos: [lon, lat] as LngLat, lines }))));

const fold = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').replace(/strasse|str\./g, 'str').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export async function findStops(query: string, near?: LngLat): Promise<Place[]> {
  const words = fold(query).split(/[\s,]+/).filter(Boolean);
  if (!words.length) return [];
  const score = (p: Place) => {
    const name = fold(p.name), text = `${name} ${fold(p.city)}`;
    if (!words.every((w) => text.includes(w))) return 0;
    return (name === words.join(' ') ? 100 : 0) + (name.startsWith(words[0]) ? 30 : 0) + (p.city === 'Dresden' ? 20 : 0)
      + Math.min(20, p.lines?.split(' ').length ?? 0) - (near ? Math.min(20, distance(near, p.pos) / 1000) : 0) + 21;
  };
  return (await allStops()).map((p) => [score(p), p] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, 6).map(([, p]) => p);
}

/** Lädt Kartenkacheln eines Ausschnitts. Grenzen von OpenFreeMap: 3000 Kacheln, höchstens 4 parallel, nur auf Knopfdruck. */
export function tilesFor([w, s, e, n]: [number, number, number, number], maxZoom = 14): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let z = 6; z <= maxZoom; z++) {
    const k = 2 ** z, x = (lon: number) => Math.floor(((lon + 180) / 360) * k);
    const y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * k);
    for (let i = x(w); i <= x(e); i++) for (let j = y(n); j <= y(s); j++) out.push([z, i, j]);
  }
  return out;
}
export async function saveArea(bounds: [number, number, number, number], progress: (done: number, total: number) => void) {
  const list = tilesFor(bounds);
  if (list.length > 3000) throw new Error('Ausschnitt zu groß, bitte näher heranzoomen');
  const { tiles } = await json('https://tiles.openfreemap.org/planet'), cache = await caches.open('eg-area');
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < list.length) {
      const [z, x, y] = list[next++], url = tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y);
      if (!(await cache.match(url))) await cache.add(url);
      progress(++done, list.length);
    }
  }));
}
