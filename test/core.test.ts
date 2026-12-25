import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isSentence, parseIntent } from '../src/assistant';
import { distance, gkToWgs, wgsToGk } from '../src/geo';
import { alarms, closestTrip, liveState, moveReminder, retime, segments, updateLeg, vehiclePosition } from '../src/live';
import type { Route } from '../src/provider';
import { cost, isRide, legEnd, legStart, PRESETS, rank, reliability, transfers, walkMinutes } from '../src/rank';
import { parseDepartures, parseDisruptions, parsePoint, parseRoutes, parseTrip, vvo } from '../src/vvo';

const load = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}.json`, import.meta.url), 'utf8'));
const MIN = 60000;
const via = () => parseRoutes(load('via'));
const ctx = (r: Route) => ({ query: { time: r.start, arrive: false }, rain: 0 });

describe('Koordinaten', () => {
  it('trifft die Lage aus dem offiziellen Haltestellenverzeichnis', () => {
    const stops: any[] = JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url), 'utf8'));
    const official = stops.find((s) => s[0] === '33000001')!;
    expect(distance(gkToWgs(5659315, 4621020), [official[4], official[3]])).toBeLessThan(120);
  });
  it('ist umkehrbar', () => {
    const gk = wgsToGk(gkToWgs(5657517, 4621643));
    expect(Math.hypot(gk.north - 5657517, gk.east - 4621643)).toBeLessThan(1);
  });
});

describe('VVO-Antworten', () => {
  it('nimmt nie die nächste Fahrt der Linie, wenn die Bahn zu früh ist', async () => {
    const plan = new Date(2026, 0, 5, 8, 0).getTime(), asked: number[] = [];
    const answer = (hits: (ago: number) => boolean) => vi.stubGlobal('fetch', async (_: string, o: RequestInit) => {
      const ago = (plan - Date.parse(JSON.parse(o.body as string).time)) / 60000; asked.push(ago);
      return Response.json({ Status: { Code: 'Ok' }, Stops: [{ Id: '1', Name: 'A', Latitude: 5657432, Longitude: 4614149, Time: `/Date(${plan + (hits(ago) ? 0 : 15 * 60000)}-0000)/` }] });
    });
    answer((ago) => ago >= 1);
    expect((await vvo.trip('x', '1', plan)).stops[0].dep).toBe(plan);
    expect(asked).toEqual([0, 1]);
    answer(() => false);
    await expect(vvo.trip('x', '1', plan)).rejects.toThrow('Fahrt nicht gefunden');
    vi.unstubAllGlobals();
  });
  it('liest Orte', () => {
    expect(parsePoint('27013000||Leipzig|Hauptbahnhof|5690108|4526668|0||')).toMatchObject({ id: '27013000', city: 'Leipzig', kind: 'stop' });
    expect(parsePoint('streetID:1|a||Teplitzer Straße 50|5655784|4623486|0||')).toMatchObject({ kind: 'address', city: 'Dresden' });
  });
  it('liest Abfahrten und erfindet keine Echtzeit', () => {
    const raw = load('dm'), list = parseDepartures(raw);
    expect(list).toHaveLength(raw.Departures.length);
    expect(list.filter((d) => d.real === undefined)).toHaveLength(raw.Departures.filter((d: any) => !d.RealTime).length);
    expect(parseDepartures({ Departures: [{ ...raw.Departures[0], State: 'Cancelled' }] })[0].cancelled).toBe(true);
  });
  it('liest Verbindungen, entfernt Dubletten', () => {
    const routes = via();
    expect(new Set(routes.map((r) => r.id)).size).toBe(routes.length);
    for (const r of routes) {
      expect(r.end).toBeGreaterThan(r.start);
      expect(r.price).toBe(3.6);
      expect(r.legs.filter(isRide).every((l) => l.path.length > 1)).toBe(true);
    }
  });
  it('sucht neu, wenn prevnext nichts Neues liefert', async () => {
    const all = load('via'), first = { ...all, Routes: all.Routes.slice(0, 1) }, calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { calls.push(url.split('/').at(-1)!); return Response.json(calls.length < 3 ? first : all); });
    const place = parsePoint('33000028|||Hauptbahnhof|5657517|4621643|0||');
    const r = await vvo.trips({ from: place, to: place, time: 0, arrive: false, maxChanges: 'Unlimited', speed: 'Normal', stepFree: false, modes: ['tram'] });
    const more = await r.more('later');
    vi.unstubAllGlobals();
    expect(calls).toEqual(['trips', 'prevnext', 'trips']);
    expect(more.length).toBe(via().length - 1);
  });
  it('verträgt Treppen als eigene Etappen und wertet sie als Barriere', () => {
    const [r] = parseRoutes(load('stairs'));
    expect(r.legs.some((l) => l.stairs && l.mode === 'walk')).toBe(true);
    expect(r.legs.filter(isRide).length).toBe(r.changes + 1);
    const flat = { ...r, legs: r.legs.map((l) => ({ ...l, stairs: undefined })) };
    expect(cost(r, PRESETS.Barrierefrei, ctx(r))).toBeGreaterThan(cost(flat, PRESETS.Barrierefrei, ctx(r)));
  });
  it('liest Meldungen ohne HTML', () => {
    const list = parseDisruptions(load('rc'));
    expect(list.length).toBeGreaterThan(10);
    expect(list.every((d) => !/<\w+>/.test(d.text))).toBe(true);
    expect(list.some((d) => d.lines.length > 0)).toBe(true);
  });
});

/** Verschiebt die Ankunft der ersten Fahrt, als käme eine Verspätung herein. */
function delayFirst(r: Route, minutes: number): Route {
  const first = r.legs.findIndex(isRide);
  return retime({ ...r, legs: r.legs.map((l, i) => i !== first ? l : { ...l, stops: l.stops.map((s) => ({ ...s, arrReal: s.arr + minutes * MIN, depReal: s.dep + minutes * MIN })) }) });
}

describe('Umstiege und Bewertung', () => {
  it('zieht den Fußweg vom Puffer ab', () => {
    const r = via()[0], rides = r.legs.filter(isRide), t = transfers(r);
    expect(t).toHaveLength(rides.length - 1);
    const walk = r.legs.slice(r.legs.indexOf(rides[0]) + 1, r.legs.indexOf(rides[1])).reduce((m, l) => m + l.minutes, 0);
    expect(t[0].buffer).toBeCloseTo((legStart(rides[1]) - legEnd(rides[0])) / MIN - walk);
  });
  it('senkt die Zuverlässigkeit bei Verspätung und meldet verpasste Anschlüsse', () => {
    const r = via()[0], late = delayFirst(r, 30);
    expect(reliability(late)).toBeLessThan(reliability(r));
    expect(liveState(late, r.start).problem?.kind).toBe('missed');
  });
  it('sortiert je Kriterium und stellt Ausfälle ans Ende', () => {
    const routes = via(), c = ctx(routes[0]);
    const least = rank(routes, PRESETS['Wenig umsteigen'], c)[0];
    expect(least.changes).toBe(Math.min(...routes.map((r) => r.changes)));
    const w = { ...PRESETS['Wenig laufen'], time: 0, reliable: 0, changes: 0, comfort: 0 };
    expect(walkMinutes(rank(routes, w, c)[0])).toBe(Math.min(...routes.map(walkMinutes)));
    const dead = structuredClone(least);
    dead.legs.find(isRide)!.stops[0].cancelled = true;
    expect(rank([dead, ...routes.filter((r) => r !== least)], PRESETS.Schnell, c).at(-1)).toBe(dead);
  });
  it('wertet Fußwege bei Regen schlechter', () => {
    const r = via()[0], w = PRESETS['Schlechtes Wetter'];
    expect(cost(r, w, { ...ctx(r), rain: 2 })).toBeGreaterThan(cost(r, w, ctx(r)));
  });
});

describe('Live-Fahrt', () => {
  const trip = () => parseTrip(load('trip'));
  it('berechnet die Position nur mit Echtzeit', () => {
    const t = trip(), i = t.stops.findIndex((s, n) => s.arrReal && t.stops[n + 1]?.arrReal && t.stops[n + 1].arrReal! > s.depReal!);
    const now = (t.stops[i].depReal! + t.stops[i + 1].arrReal!) / 2, pos = vehiclePosition(t, now)!;
    const gap = distance(t.stops[i].pos, t.stops[i + 1].pos);
    expect(distance(pos, t.stops[i].pos)).toBeLessThan(gap + 200);
    expect(closestTrip([{ trip: t }], pos, now)).toBeDefined();
    expect(closestTrip([{ trip: t }], [12.3, 51.3], now)).toBeUndefined();
    t.stops.forEach((s) => { s.arrReal = s.depReal = undefined; });
    expect(vehiclePosition(t, now)).toBeUndefined();
  });
  it('führt durch alle Phasen', () => {
    const r = via()[0], ride = r.legs.find(isRide)!;
    expect(liveState(r, r.start - 5 * MIN).phase).toBe('before');
    const s = liveState(r, legStart(ride) + 1000);
    expect(s).toMatchObject({ phase: 'ride', stopsLeft: ride.stops.length - 1 });
    expect(liveState(r, r.end + 1).phase).toBe('done');
    const parts = segments(r);
    expect(parts.some((x) => x.mode === ride.mode)).toBe(true);
    expect(Math.abs(parts.reduce((m, x) => m + x.minutes, 0) - (r.end - r.start) / MIN)).toBeLessThanOrEqual(1);
  });
  it('übernimmt neue Zeiten und verschiebt die Ankunft', () => {
    const r = via()[0], i = r.legs.findLastIndex(isRide), leg = r.legs[i];
    const late = updateLeg(leg, { path: [], stops: leg.stops.map((s) => ({ ...s, arrReal: s.arr + 4 * MIN, depReal: s.dep + 4 * MIN })) });
    const next = retime({ ...r, legs: r.legs.with(i, late) });
    expect(next.end - legEnd(late)).toBe(r.end - legEnd(leg));
    expect(legEnd(late)).toBe(leg.stops.at(-1)!.arr + 4 * MIN);
  });
  it('plant Alarme für Losgehen, Umsteigen und Aussteigen', () => {
    const r = via()[0], list = alarms(r, { leave: 5, exit: 2 }, (k) => [k, '']);
    expect(list.map((a) => a.kind)).toEqual(['leave', ...Array(r.changes).fill('change'), 'exit']);
    expect(list[0].at).toBe(r.start - 5 * MIN);
    expect(list.map((a) => a.at)).toEqual(list.map((a) => a.at).toSorted((a, b) => a - b));
  });
});

describe('Erinnerung', () => {
  const [d] = parseDepartures(load('dm')), r = { at: d.planned - 5 * MIN, before: 5 * MIN, title: 'Los', body: 'alt', stop: 'Postplatz' };
  const text = (x: typeof d, stop: string): [string, string] => [x.cancelled ? 'Ausfall' : 'Los', `${x.real ?? x.planned} ${stop}`];
  it('zieht Zeit und Text bei Verspätung nach', () => {
    const real = d.planned + 7 * MIN;
    expect(moveReminder(r, { ...d, real, cancelled: false }, 0, text)).toMatchObject({ at: real - 5 * MIN, title: 'Los', body: `${real} Postplatz` });
  });
  it('meldet einen Ausfall sofort und nur einmal', () => {
    const dead = moveReminder(r, { ...d, cancelled: true }, 1000, text);
    expect(dead).toMatchObject({ at: 3000, title: 'Ausfall' });
    expect(moveReminder(dead, { ...d, cancelled: true }, 60000, text)).toBe(dead);
  });
});

describe('Assistent', () => {
  const now = new Date(2026, 11, 22, 14, 0).getTime(); // Dienstag
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  it.each([
    ['Wie komme ich morgen um 8 Uhr zum Hauptbahnhof?', { to: 'Hauptbahnhof', time: at(23, 8), arrive: false }],
    ['Wann muss ich losgehen, um meinen Termin um 10 Uhr zu erreichen?', { to: undefined, time: at(23, 10), arrive: true }],
    ['Meine Bahn ist ausgefallen. Wie komme ich jetzt nach Hause?', { to: '@home', time: undefined }],
    ['Ich möchte möglichst wenig laufen.', { to: undefined, preset: 'Wenig laufen' }],
    ['Zeige mir die schnellste Verbindung.', { preset: 'Schnell' }],
    ['Welche Route ist am zuverlässigsten?', { preset: 'Zuverlässig' }],
    ['von Postplatz nach Bahnhof Neustadt um halb 9 abends', { from: 'Postplatz', to: 'Bahnhof Neustadt', time: at(22, 20, 30) }],
    ['Freitag 17:45 vom Zoo zur Frauenkirche', { from: 'Zoo', to: 'Frauenkirche', time: at(25, 17, 45) }],
    ['in 20 Minuten zur Arbeit ohne Umsteigen', { to: '@work', time: now + 20 * MIN, preset: 'Wenig umsteigen' }],
    ['letzte Bahn nach Hause', { to: '@home', last: true }],
    ['nach Leipzig Hauptbahnhof bis 18 Uhr', { to: 'Leipzig Hauptbahnhof', time: at(22, 18), arrive: true }],
  ])('%s', (text, want) => {
    expect(parseIntent(text, now)).toMatchObject(want);
    expect(isSentence(text) || !/^(wie|ich|von|nach)/i.test(text)).toBe(true);
  });
  it.each([
    ['übermorgen um 9 zum Hauptbahnhof', { to: 'Hauptbahnhof', time: at(24, 9) }],
    ['morgen Abend nach Pirna', { to: 'Pirna', time: at(23, 18) }],
    ['heute Abend nach Hause', { to: '@home', time: at(22, 18) }],
    ['heute Nacht um 1 nach Hause', { to: '@home', time: at(23, 1) }],
    ['um Mitternacht nach Hause', { to: '@home', time: at(23, 0) }],
    ['nach Pirna am 3. Januar um 10', { to: 'Pirna', time: at(34, 10) }],
    ['am 24.12. um 18.30 nach Meißen', { to: 'Meißen', time: at(24, 18, 30) }],
    ['am 24.12 nach Meißen', { to: 'Meißen', time: at(24, 8) }],
    ['Dienstag um 18 Uhr nach Pirna', { to: 'Pirna', time: at(22, 18) }],
    ['nach Pirna nächsten Dienstag um 18 Uhr', { to: 'Pirna', time: at(29, 18) }],
    ['um fünf vor 8 zum Postplatz', { to: 'Postplatz', time: at(22, 19, 55) }],
    ['Viertel nach acht zum Postplatz', { to: 'Postplatz', time: at(22, 20, 15) }],
    ['ab halb 9 nach Pirna', { from: undefined, to: 'Pirna', time: at(22, 20, 30) }],
    ['in anderthalb Stunden nach Pirna', { to: 'Pirna', time: at(22, 15, 30) }],
    ['Ich muss um 9 am Hauptbahnhof sein', { to: 'Hauptbahnhof', time: at(22, 21), arrive: true }],
    ['morgen um 8 zur Teplitzer Straße 50', { to: 'Teplitzer Straße 50', time: at(23, 8) }],
    ['morgen um 8 zur Straße des 17. Juni', { to: 'Straße des 17. Juni', time: at(23, 8) }],
    ['nach Pirna barrierefrei', { to: 'Pirna', preset: 'Barrierefrei' }],
    ['nach Schneeberg', { to: 'Schneeberg', preset: undefined }],
    ['nach Heiligenborn', { to: 'Heiligenborn', preset: undefined }],
    ['von Pirna über den Hauptbahnhof nach Meißen', { from: 'Pirna', via: 'Hauptbahnhof', to: 'Meißen' }],
    ['nach Pirna spätestens um 18 Uhr', { to: 'Pirna', time: at(22, 18), arrive: true }],
    ['Tomorrow at 8 to the main station', { to: 'Hauptbahnhof', time: at(23, 8), arrive: false }],
    ['from Postplatz to Albertplatz at 6:30 pm', { from: 'Postplatz', to: 'Albertplatz', time: at(22, 18, 30) }],
    ['I need to be at Albertplatz tomorrow by 10', { to: 'Albertplatz', time: at(23, 10), arrive: true }],
    ['to the airport by 5 pm with fewer changes', { to: 'Flughafen', time: at(22, 17), arrive: true, preset: 'Wenig umsteigen' }],
    ['day after tomorrow at noon to Pirna', { to: 'Pirna', time: at(24, 12) }],
    ['at quarter past eight to Postplatz', { to: 'Postplatz', time: at(22, 20, 15) }],
    ['on January 3rd at 10 to Pirna', { to: 'Pirna', time: at(34, 10) }],
    ['from Pirna to Meißen via the main station', { from: 'Pirna', via: 'Hauptbahnhof', to: 'Meißen' }],
    ['last tram home', { to: '@home', last: true }],
    ['home from work', { from: '@work', to: '@home' }],
  ])('versteht „%s“', (text, want) => expect(parseIntent(text, now)).toMatchObject(want));
  it('erkennt echte Haltestellen, ohne aus Namen Wünsche oder Zeiten zu lesen', () => {
    const names = [...new Set((JSON.parse(readFileSync(new URL('../public/stops.json', import.meta.url), 'utf8')) as string[][]).map((s) => s[1]))];
    const read = names.map((n) => ({ n, i: parseIntent(`morgen um 8 nach ${n}`, now) }));
    expect(read.filter(({ i }) => i.preset || i.time !== at(23, 8)).map(({ n }) => n)).toEqual(['Abzw Abend (SV)']);
    // Übrig bleiben Namen, die selbst „nach“ oder „zur“ enthalten, etwa „Abzweig nach Reick“.
    expect(read.filter(({ n, i }) => i.to !== n.replace(/\.$/, '')).length / names.length).toBeLessThan(0.02);
  });
  it('hält Ortsnamen nicht für Sätze', () => {
    for (const s of ['Morgen um 8 zum hauptbahnhof', 'heute 18:30 nach Pirna']) expect(isSentence(s)).toBe(true);
    for (const s of ['How do I get to Albertplatz?', 'fastest way to Pirna', 'take me home']) expect(isSentence(s)).toBe(true);
    for (const s of ['Hotel am Terrassenufer', 'The Westin Bellevue', 'Hauptbahnhof', 'Bahnhof Neustadt', 'Teplitzer Straße 50', 'Am Hauptbahnhof 8', 'Weg zum Bahnhof 8']) expect(isSentence(s)).toBe(false);
  });
});
