import { useEffect, useState } from 'preact/hooks';
import { parseIntent } from './assistant';
import { Commute, NearBike, Reminders } from './commute';
import { weatherAt } from './extras';
import { distance } from './geo';
import { lang, t } from './i18n';
import { closestTrip, vehiclePosition } from './live';
import { scene } from './map';
import { addReminder, dropReminder, moveReminders } from './notify';
import type { Departure, Place, Trip } from './provider';
import { active, boards, favs, go, locate, mayLocate, nearStops, now, observe, online, pinned, position, reminders, say, set, settings, spot, toggleLine, toggleStop, usualDelay, experience } from './state';
import { Crowd, Delay, Empty, find, here, Icon, Line, Loading, PlaceInput, moment, Problem, provider, time, Title, usePoll } from './ui';

async function resolve(name: string | undefined): Promise<Place | undefined> {
  if (!name) return;
  if (name === '@home' || name === '@work') {
    const p = name === '@home' ? favs.value.home : favs.value.work;
    if (!p) throw new Error(name === '@home' ? t('Lege unter „Ich“ zuerst dein Zuhause fest.') : t('Lege unter „Ich“ zuerst deine Arbeit fest.'));
    return p;
  }
  const hit = (await find(name))[0];
  if (!hit) throw new Error(t('„{x}“ wurde nicht gefunden.', { x: name }));
  return hit;
}

/** Führt einen Satz aus. `previous` liefert Start und Ziel für Anschlussfragen wie „möglichst wenig laufen“. */
export async function ask(sentence: string, previous?: { from?: Place; to?: Place; via?: Place; time?: number; arrive?: boolean }) {
  try {
    const i = parseIntent(sentence);
    if (i.preset) set({ preset: i.preset, stepFree: i.preset === 'Barrierefrei' || settings.value.stepFree });
    const to = (await resolve(i.to)) ?? previous?.to;
    const from = (await resolve(i.from)) ?? previous?.from ?? (to ? await here().catch(() => undefined) : undefined);
    const via = (await resolve(i.via)) ?? previous?.via;
    let when = i.time ?? previous?.time, arrive = i.time ? i.arrive : previous?.arrive ?? false;
    if (i.last) { const d = new Date(i.time ?? Date.now()); if (i.time || d.getHours() >= 3) d.setDate(d.getDate() + 1); d.setHours(1, 30, 0, 0); when = d.getTime(); arrive = true; }
    const note = !to ? t('Wohin soll es gehen? Den Rest habe ich übernommen.') : !from ? t('Von wo aus? Den Rest habe ich übernommen.') : i.last ? t('Letzte Verbindungen mit Ankunft bis 01:30 Uhr.') : undefined;
    go({ tab: 'trips', from, to, via, time: when, arrive, note }, !!previous);
  } catch (e) { say((e as Error).message); }
}

export async function quick(which: 'home' | 'work') {
  const to = favs.value[which];
  if (!to) { go({ tab: 'me' }); say(which === 'home' ? t('Lege hier dein Zuhause fest.') : t('Lege hier deine Arbeit fest.')); return; }
  const from = await here().catch(() => undefined);
  go({ tab: 'trips', from, to, note: from ? undefined : t('Von wo aus? Dein Standort ist nicht verfügbar.') });
}

const reminderText = (d: Departure, stop: string): [string, string] => [d.cancelled ? t('Fahrt fällt aus') : t('Jetzt losgehen'), t('Linie {x} fährt um {y} ab {z}', { x: d.line, y: time(d.real ?? d.planned), z: stop })];

export function useBoard(stop: Place, seconds = 30) {
  const [error, setError] = useState<unknown>();
  const load = () => provider.departures(stop.id).then((list) => {
    observe(list);
    moveReminders(list, reminderText);
    const keep = Object.entries({ ...boards.value, [stop.id]: { at: Date.now(), list } }).sort((a, b) => b[1].at - a[1].at).slice(0, 12);
    boards.value = Object.fromEntries(keep);
    setError(undefined);
  }).catch(setError);
  usePoll(load, seconds, [stop.id]);
  return { board: boards.value[stop.id], error, load };
}

const minutes = (d: Departure) => Math.floor(((d.real ?? d.planned) - now.value) / 60000);
const When = ({ d }: { d: Departure }) => { const m = minutes(d), at = d.real ?? d.planned; return <span class={`when ${d.cancelled ? 'gone' : m < 1 ? 'soon' : ''}`}>{m < 1 ? t('jetzt') : m < 60 ? <><b>{m}</b> min</> : <b class={new Date(at).toDateString() !== new Date().toDateString() ? 'far' : ''}>{moment(at)}</b>}</span>; };

/** Luftlinie mal 1,3 als grobe Gehstrecke, in Minuten; 0 heißt unbekannt oder zu weit. */
const walkTo = (stop: Place) => { const m = position.value ? distance(position.value, stop.pos) * 1.3 : 0; return m < 5000 ? m / walkSpeed[settings.value.speed] : 0; };

function BoardCard({ stop }: { stop: Place }) {
  const { board, error } = useBoard(stop, 45);
  const list = board?.list.filter((d) => (d.real ?? d.planned) > now.value - 30000), walk = walkTo(stop), changes = new Set(list?.flatMap((d) => d.changes)).size;
  // Je Linie und Richtung nur die nächste Fahrt mit ihrer Folgefahrt: so passt ein Knoten auf einen Blick.
  const groups = [...Map.groupBy(list ?? [], (d) => d.line + d.direction).values()]
    .sort((a, b) => +favs.value.lines.includes(b[0].line) - +favs.value.lines.includes(a[0].line)).slice(0, settings.value.simple ? 3 : 5);
  return (
    <section class="board">
      <button class="boardhead" onClick={() => go({ tab: 'stop', stop })}>
        <h2>{stop.name}{stop.city && stop.city !== 'Dresden' && <small>{stop.city}</small>}</h2>{position.value && <span>{walk > 0 && <><Icon name="foot" />{Math.max(1, Math.ceil(walk))} min · </>}{t('{x} m entfernt', { x: Math.round(distance(position.value, stop.pos) / 10) * 10 })}</span>}
      </button>
      {changes > 0 && <button class="warnline" onClick={() => go({ tab: 'alerts' })}><Icon name="alert" />{t('Meldungen für Linien an diesem Halt: {x}', { x: changes })}</button>}
      {!board && !error && <Loading />}
      {!!error && (!board ? <Problem error={error} /> : <p class="stale">{t('Offline, Stand {x}', { x: time(board.at) })}</p>)}
      {board && !groups.length && <Empty>{t('Gerade keine Abfahrten.')}</Empty>}
      <ul>{groups.map(([d, next]) => (
        <li key={d.tripId + d.planned} class={`${d.cancelled ? 'cancelled' : ''} ${walk > 1 && minutes(d) < walk ? 'late' : ''}`}><Line line={d.line} mode={d.mode} /><span class="dir">{d.direction}<small><Delay planned={d.planned} real={d.real} cancelled={d.cancelled} />{walk > 1 && !d.cancelled && minutes(d) >= walk && minutes(d) - walk < 10 && <span class="go">{t('Los in {x} min', { x: Math.floor(minutes(d) - walk) })}</span>}{next && <span>{t('danach {x}', { x: moment(next.real ?? next.planned) })}</span>}</small></span><When d={d} /></li>
      ))}</ul>
    </section>
  );
}

/** Zeigt neuen Nutzern, dass ganze Sätze gehen. Nur in Sprachen, die die App versteht. */
const EXAMPLES: Record<string, string> = { de: 'Morgen um 8 zum Hauptbahnhof', en: 'Tomorrow at 8 to the main station' };

/** Zwei Schienen, die in die Seite laufen: nur Schmuck. */
const Rails = () => <svg class="rails" viewBox="0 0 220 260" aria-hidden="true"><path d="M214 -10C190 90 60 90 40 270M240 -10C216 104 86 100 66 270" /><path class="ties" d="M227 -10C203 97 73 95 53 270" /></svg>;

export function Home() {
  const [busy, setBusy] = useState(false), [sky, setSky] = useState<{ rain: number; temp: number }>(), near = nearStops.value, hour = new Date(now.value).getHours();
  const nearby = async () => {
    setBusy(true);
    try {
      const pos = await locate(), list = await provider.near(pos);
      if (list[0]) spot.value = { ...list[0], pos };
      nearStops.value = list.filter((p) => p.kind === 'stop').slice(0, 3);
    }
    catch { if (online.value) say(t('Standort nicht verfügbar')); else if (!near.length) say(t('Keine Verbindung zur Auskunft.')); }
    setBusy(false);
  };
  useEffect(() => {
    scene.value = { lines: [], points: [] };
    void weatherAt(Date.now()).then(setSky);
    void mayLocate().then((ok) => { if (ok) void nearby(); }).catch(() => {});
  }, []);
  const shown = [...favs.value.stops, ...near.filter((n) => !favs.value.stops.some((f) => f.id === n.id))];
  return (
    <>
      <div class="hero">
        <Rails />
        <p class="hello">{hour < 5 || hour > 21 ? t('Gute Nacht') : hour < 11 ? t('Guten Morgen') : hour < 18 ? t('Guten Tag') : t('Guten Abend')}{sky && <span><bdi>{Math.round(sky.temp)} °C</bdi>{sky.rain > 0.2 && ` · ${t('Regen')}`}</span>}</p>
        <h1>{t('Wohin?')}</h1>
        <PlaceInput id="where" big label={t('Ziel oder ganzer Satz')} onPick={async (to) => { if (to) go({ tab: 'trips', to, from: await here().catch(() => undefined) }); }} onSentence={(s) => void ask(s)} />
        {!shown.length && EXAMPLES[lang()] && <button class="example" onClick={() => void ask(EXAMPLES[lang()])}>„{EXAMPLES[lang()]}“</button>}
        <div class="quick">
          <button onClick={() => quick('home')}><Icon name="home" />{t('Nach Hause')}</button>
          <button onClick={() => quick('work')}><Icon name="work" />{t('Zur Arbeit')}</button>
          {!settings.value.simple && <button onClick={() => go({ tab: 'meet' })}><Icon name="users" />{t('Treffpunkt')}</button>}
        </div>
      </div>
      {active.value.route && active.value.route.end > now.value - 600000 && <button class="resume" onClick={() => go({ tab: 'live' })}><Icon name="route" /><span><b>{t('Laufende Fahrt')}</b>{active.value.to?.name} · {t('an {x}', { x: time(active.value.route.end) })}</span></button>}
      <Reminders />
      {!settings.value.simple && <Commute />}
      {!shown.length && <div class="start"><h2>{t('Abfahrten in deiner Nähe')}</h2><p>{t('Erlaube den Standort oder suche eine Haltestelle und tippe auf den Stern. Dann stehen ihre Abfahrten immer hier.')}</p>
        <button class="primary" disabled={busy} onClick={nearby}><Icon name="locate" />{t('Haltestellen in der Nähe')}</button>
        <button onClick={() => go({ tab: 'stop', stop: { id: '33000037', name: 'Postplatz', city: 'Dresden', kind: 'stop', pos: [13.7336, 51.0506] } })}>{t('Beispiel: Postplatz')}</button></div>}
      <div class="boards">{shown.map((s) => <BoardCard key={s.id} stop={s} />)}</div>
      {!settings.value.simple && <NearBike />}
      {pinned.value.length > 0 && <section class="saved"><h2>{t('Gemerkte Verbindungen')}</h2>{pinned.value.map((p) => (
        <div class="row" key={p.route.id}><button class="grow" onClick={() => go({ tab: 'route', ...p })}><b>{p.from.name} → {p.to.name}</b><small>{time(p.route.start)} – {time(p.route.end)}</small></button>
          <button class="round" aria-label={t('Entfernen')} onClick={() => { pinned.value = pinned.value.filter((x) => x !== p); }}><Icon name="x" /></button></div>))}</section>}
      {shown.length > 0 && !position.value && <button class="center" disabled={busy} onClick={nearby}><Icon name="locate" />{t('Haltestellen in der Nähe')}</button>}
    </>
  );
}

const walkSpeed = { VerySlow: 35, Slow: 50, Normal: 70, Fast: 85, VeryFast: 100 };

export function Stop({ stop }: { stop: Place }) {
  const { board, error, load } = useBoard(stop, 20);
  const [only, setOnly] = useState(''), [detail, setDetail] = useState<Departure>(), [onboard, setOnboard] = useState('');
  useEffect(() => { scene.value = { lines: [], points: [{ pos: stop.pos, label: stop.name, kind: 'end' }], fit: stop.id }; return () => setDetail(undefined); }, [stop.id]);
  const fav = favs.value.stops.some((s) => s.id === stop.id);
  const upcoming = board?.list.filter((d) => (d.real ?? d.planned) > now.value - 30000) ?? [];
  const lines = [...new Map(upcoming.map((d) => [d.line, d])).values()].sort((a, b) => a.line.localeCompare(b.line, 'de', { numeric: true }));
  const list = upcoming.filter((d) => !only || d.line === only);
  const walk = walkTo(stop);
  const changes = new Set(upcoming.flatMap((d) => d.changes));

  /** Rate, in welchem Fahrzeug man sitzt: Vergleich des Standorts mit den berechneten Positionen. */
  const findMe = async () => {
    setOnboard(t('Suche dein Fahrzeug …'));
    try {
      const pos = await locate(), at = Date.now(), past = await provider.departures(stop.id, at - 12 * 60000);
      const cand = past.filter((d) => d.real !== undefined && !d.cancelled && d.real < at + 60000).slice(-10);
      const trips = await Promise.allSettled(cand.map(async (d) => ({ d, trip: await provider.trip(d.tripId, stop.id, d.planned) })));
      const hit = closestTrip(trips.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : [])), pos, at);
      if (hit) { setDetail(hit.d); setOnboard(t('Vermutlich sitzt du in Linie {x} Richtung {y}.', { x: hit.d.line, y: hit.d.direction })); } else setOnboard(t('Kein Fahrzeug in deiner Nähe gefunden.'));
    } catch { setOnboard(t('Standort nicht verfügbar')); }
  };
  return (
    <>
      <Title actions={<button class={`round ${fav ? 'on' : ''}`} aria-pressed={fav} aria-label={t('Favorit')} onClick={() => toggleStop(stop)}><Icon name="star" /></button>}>{stop.name}</Title>
      <div class="actions"><button onClick={() => go({ tab: 'trips', from: stop })}>{t('Von hier')}</button><button onClick={() => go({ tab: 'trips', to: stop })}>{t('Hierher')}</button><button onClick={findMe}>{t('In welchem Fahrzeug sitze ich?')}</button></div>
      {onboard && <p class="notice" role="status">{onboard}</p>}
      {changes.size > 0 && <button class="notice warn" onClick={() => go({ tab: 'alerts' })}><Icon name="alert" /><span>{t('Meldungen für Linien an diesem Halt: {x}', { x: changes.size })}</span></button>}
      {lines.length > 1 && <div class="chips" role="group" aria-label={t('Linien')}>{lines.map((d) => <button class={only === d.line ? 'on' : ''} aria-pressed={only === d.line} onClick={() => setOnly(only === d.line ? '' : d.line)}><Line line={d.line} mode={d.mode} /></button>)}</div>}
      {!board && !error && <Loading />}
      {!!error && (!board || online.value ? <Problem error={error} retry={load} /> : null)}
      {board && now.value - board.at > 60000 && <p class="stale">{t('Offline, Stand {x}', { x: time(board.at) })}</p>}
      {board && !list.length && <Empty>{t('Gerade keine Abfahrten.')}</Empty>}
      <ul class="departures">{list.map((d) => {
        const open = detail?.tripId === d.tripId && detail.planned === d.planned, late = walk > 1 && minutes(d) < walk;
        return <li key={d.tripId + d.planned} class={`${d.cancelled ? 'cancelled' : ''} ${late ? 'late' : ''}`}>
          <button aria-expanded={open} onClick={() => setDetail(open ? undefined : d)}>
            <Line line={d.line} mode={d.mode} />
            <span class="dir">{d.direction}<small><bdi>{time(d.planned)}</bdi><Delay planned={d.planned} real={d.real} cancelled={d.cancelled} />{d.platform && <span>{t(d.mode === 'train' || d.mode === 'sbahn' ? 'Gleis {x}' : 'Steig {x}', { x: d.platform })}</span>}<Crowd value={d.occupancy} />{walk > 1 && !d.cancelled && <span>{late ? t('zu Fuß knapp') : minutes(d) - walk < 60 ? t('Los in {x} min', { x: Math.floor(minutes(d) - walk) }) : t('erreichbar')}</span>}</small></span>
            <When d={d} />
          </button>
          {open && <TripDetail stop={stop} d={d} />}
        </li>;
      })}</ul>
      <p class="source">{provider.attribution}{board && ` · ${t('Stand {x}', { x: time(board.at) })}`}</p>
    </>
  );
}

function TripDetail({ stop, d }: { stop: Place; d: Departure }) {
  const [trip, setTrip] = useState<Trip>(), [error, setError] = useState<unknown>();
  usePoll(() => { provider.trip(d.tripId, stop.id, d.planned).then((x) => { setTrip(x); setError(undefined); }).catch(setError); }, 20, [d.tripId, d.planned]);
  const pos = trip && vehiclePosition(trip, now.value), second = Math.floor(now.value / 2000);
  useEffect(() => {
    if (trip) scene.value = { lines: [{ path: trip.path, mode: d.mode }], points: [{ pos: stop.pos, label: stop.name, kind: 'end' }, ...(pos ? [{ pos, label: d.line, kind: 'vehicle' as const, mode: d.mode }] : [])], fit: d.tripId };
  }, [trip, second]);
  const e = experience.value[d.line], followed = favs.value.lines.includes(d.line), walk = walkTo(stop);
  const key = d.tripId + d.planned, reminder = reminders.value.find((r) => r.key === key), before = ((walk > 1 ? Math.ceil(walk) : 0) + settings.value.leaveLead) * 60000, leaves = d.real ?? d.planned;
  if (error && !trip) return <Problem error={error} />;
  if (!trip) return <Loading />;
  return <div class="detail">
    {d.reasons.length > 0 && <p class="notice bad">{d.reasons.join(', ')}</p>}
    <p>{pos ? t('Position auf der Karte aus Echtzeitmeldungen berechnet, kein GPS.') : t('Für diese Fahrt ist gerade keine Position bekannt.')}</p>
    {e && e[0] >= 5 && <p>{t('Deine Beobachtung: {x} % pünktlich, im Mittel +{y} min ({n} Fahrten).', { x: Math.round((e[2] / e[0]) * 100), y: usualDelay(d.line).toFixed(1), n: e[0] })}</p>}
    <div class="actions">
    {reminder ? <button class="on" aria-pressed onClick={() => void dropReminder(key)}><Icon name="clock" />{t('Erinnerung um {x}', { x: time(reminder.at) })}</button>
      : !d.cancelled && leaves - before > now.value + 30000 && <button aria-pressed={false} onClick={() => void addReminder({ key, kind: 'leave', at: leaves - before, before, stop: stop.name, title: reminderText(d, stop.name)[0], body: reminderText(d, stop.name)[1] })}><Icon name="clock" />{t('Ans Losgehen erinnern')}</button>}
    <button aria-pressed={followed} onClick={() => toggleLine(d.line)}><Icon name="bell" />{followed ? t('Linie {x} nicht mehr merken', { x: d.line }) : t('Linie {x} merken', { x: d.line })}</button>
    </div>
    <ol class="stops">{trip.stops.slice(Math.max(0, trip.stops.findIndex((s) => (s.depReal ?? s.dep) > now.value || s.id === stop.id) - 1)).map((s) => { const at = s.depReal ?? s.dep; return <li class={`${at < now.value ? 'past' : ''} ${s.id === stop.id ? 'here' : ''} ${s.cancelled ? 'cancelled' : ''}`}><bdi>{time(at)}</bdi><button onClick={() => go({ tab: 'stop', stop: { id: s.id, name: s.name, city: '', kind: 'stop', pos: s.pos } })}>{s.name}</button></li>; })}</ol>
  </div>;
}
