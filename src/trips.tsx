import { useEffect, useRef, useState } from 'preact/hooks';
import { bikeRoute, type BikeRoute } from './extras';
import { distance } from './geo';
import { ask } from './home';
import { t } from './i18n';
import { scene } from './map';
import { calendar, download, meetingPoints, plan, refreshRoute, type Plan } from './plan';
import type { Leg, Place, Route } from './provider';
import { cost, isCancelled, isRide, legEnd, legStart, PRESETS, rank, reliability, transfers, walkMinutes } from './rank';
import { active, endShare, activeWeights, experience, favs, go, now, pinned, position, remember, say, set, setFavs, settings, usualDelay, type View } from './state';
import { Crowd, day, Delay, Empty, Icon, Line, Loading, mins, MODE, money, PlaceInput, Problem, time, Title, usePoll } from './ui';

const local = (ms: number) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
export const showRoute = (r: Route, extra: typeof scene.value.points = [], fit = r.id + (extra.length ? '+' : '')) => {
  const start = r.legs.find((l) => l.path.length)?.path[0], me = position.peek(),
    // Am eigenen Standort steht schon der blaue Punkt, die Marke würde ihn verdecken.
    first = start && me && distance(start, me) < 80 ? undefined : start, last = r.legs.findLast((l) => l.path.length)?.path.at(-1);
  scene.value = { fit, lines: r.legs.map((l) => ({ path: l.path, mode: l.mode === 'bike' ? 'bike' as const : l.mode })), points: [...(first ? [{ pos: first, label: t('Start'), kind: 'end' as const }] : []), ...(last ? [{ pos: last, label: t('Ziel'), kind: 'end' as const }] : []), ...extra] };
};

/** Zeitband: jede Etappe so breit wie ihre Dauer, damit Warten und Laufen sofort auffallen. */
export function Ribbon({ route }: { route: Route }) {
  const parts: { leg?: Leg; w: number }[] = [];
  let at = route.start;
  for (const leg of route.legs) {
    if (leg.stops.length) {
      const gap = (legStart(leg) - at) / 60000;
      if (gap >= 1) parts.push({ w: gap });
      parts.push({ leg, w: Math.max(1, (legEnd(leg) - legStart(leg)) / 60000) });
      at = legEnd(leg);
    } else {
      const last = parts.at(-1), w = Math.max(1, leg.minutes);
      if (last?.leg?.mode === leg.mode) last.w += w; else parts.push({ leg, w });
      at += leg.minutes * 60000;
    }
  }
  return <div class="ribbon" aria-hidden="true">{parts.map(({ leg, w }) => <span class={leg ? `m-${leg.mode}` : 'gap'} style={{ flexGrow: w }}>{leg && (isRide(leg) ? <b dir="ltr">{leg.line}</b> : <Icon name={MODE[leg.mode].icon} />)}</span>)}</div>;
}

const chance = (r: Route) => Math.round(reliability(r, usualDelay) * 100);

function labels(routes: Route[]): Map<string, string> {
  const out = new Map<string, string>(), ok = routes.filter((r) => !isCancelled(r));
  const best = (name: string, f: (r: Route) => number) => {
    const v = ok.map(f), min = Math.min(...v);
    if (new Set(v).size > 1) { const r = ok[v.indexOf(min)]; if (!out.has(r.id)) out.set(r.id, name); }
  };
  best('Früheste Ankunft', (r) => r.end);
  best('Wenigste Umstiege', (r) => r.changes);
  best('Kürzester Fußweg', walkMinutes);
  best('Sicherste Umstiege', (r) => -chance(r));
  best('Kürzeste Fahrt', (r) => r.end - r.start);
  return out;
}

function RouteCard({ route: r, tag, top, onOpen }: { route: Route; tag?: string; top?: boolean; onOpen(): void }) {
  const c = chance(r), walk = walkMinutes(r), first = r.legs.find(isRide), dead = isCancelled(r), wait = Math.floor((r.start - now.value) / 60000);
  return (
    <button class={`card ${top ? 'top' : ''} ${dead ? 'cancelled' : ''}`} onClick={onOpen}>
      <span class="cardhead"><strong><bdi>{time(r.start)}</bdi> – <bdi>{time(r.end)}</bdi></strong><span>{mins((r.end - r.start) / 60000)}</span></span>
      {(top || tag || dead || (wait >= 0 && wait < 60)) && <span class="tags">{dead ? <span class="tag bad">{t('Fällt aus')}</span> : <>{top && <span class="tag best">{t('Empfehlung')}</span>}{wait >= 0 && wait < 60 && <span class="tag">{wait ? t('Los in {x} min', { x: wait }) : t('Jetzt losgehen')}</span>}{tag && <span class="tag">{t(tag)}</span>}</>}</span>}
      <Ribbon route={r} />
      <span class="facts">
        {first && <Delay planned={first.stops[0].dep} real={first.stops[0].depReal} cancelled={first.stops[0].cancelled} />}
        <span>{r.changes === 0 ? t('direkt') : t('{x}× umsteigen', { x: r.changes })}</span>
        {walk > 0 && <span>{t('{x} min zu Fuß', { x: walk })}</span>}
        {r.changes > 0 && !dead && <span class={c < 60 ? 'bad' : ''}>{t('Anschluss ≈ {x} %', { x: c })}</span>}
        <span>{r.price !== undefined ? money(r.price) : t('Preis unbekannt')}</span>
      </span>
      <span class="sr">{r.legs.filter(isRide).map((l) => `${t(MODE[l.mode].name)} ${l.line} ${t('Richtung')} ${l.direction}`).join(', ')}</span>
    </button>
  );
}

function explain(p: Plan): string {
  const ok = p.routes.filter((r) => !isCancelled(r));
  if (!ok.length) return t('Alle gefundenen Verbindungen fallen aus. Versuche es später oder von einem anderen Halt.');
  const [a, ...rest] = ok, out: string[] = [];
  const quick = Math.min(...ok.map((r) => r.end)), gain = rest.length ? Math.round((rest.reduce((m, r) => m + r.end, 0) / rest.length - a.end) / 60000) : 0;
  if (a.end === quick && gain > 1) out.push(t('Die Empfehlung ist im Schnitt {x} min früher da als die anderen.', { x: gain }));
  else if (a.end > quick) out.push(t('Die Empfehlung ist {x} min später da als die schnellste, passt aber besser zu „{y}“.', { x: Math.round((a.end - quick) / 60000), y: t(settings.value.preset) }));
  const risky = transfers(a, usualDelay).filter((x) => x.miss > 0.3).sort((x, y) => y.miss - x.miss)[0];
  if (risky) out.push(t('Knapp: Umstieg {x} mit {y} min Puffer.', { x: risky.at, y: Math.max(0, Math.floor(risky.buffer)) }));
  if (p.context.rain > 0.2) out.push(t('Es wird Regen erwartet ({x} mm). Bei „Schlechtes Wetter“ zählen Fußwege stärker.', { x: p.context.rain.toFixed(1) }));
  if (p.context.query.arrive) out.push(t('Losgehen um {x}.', { x: time(a.start) }));
  return out.join(' ');
}

export function Trips({ init }: { init: Extract<View, { tab: 'trips' }> }) {
  const [from, setFrom] = useState(init.from), [to, setTo] = useState(init.to), [via, setVia] = useState(init.via), [stay, setStay] = useState(15);
  const [when, setWhen] = useState(init.time), [arrive, setArrive] = useState(!!init.arrive), [bike, setBike] = useState(false), [more, setMore] = useState(!!init.via);
  const [result, setResult] = useState<Plan & { byTime?: boolean }>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false), [note, setNote] = useState(init.note), [text, setText] = useState('');
  const run = useRef(0), w = activeWeights(), s = settings.value;
  useEffect(() => { setFrom(init.from); setTo(init.to); setVia(init.via); if (init.via) setMore(true); setWhen(init.time); setArrive(!!init.arrive); setNote(init.note); }, [init]);

  const search = async () => {
    if (!from || !to) return;
    const n = ++run.current;
    setBusy(true); setError(undefined);
    try {
      const p = await plan(from, to, when ?? Date.now(), arrive, activeWeights(), { via, stay, bike });
      if (n !== run.current) return;
      setResult(p); setNote(undefined);
      remember(to);
      if (p.routes[0]) showRoute(p.routes[0]);
    } catch (e) { if (n === run.current) { setError(e); setResult(undefined); } }
    if (n === run.current) setBusy(false);
  };
  useEffect(() => { void search(); }, [from?.id, to?.id, via?.id, stay, when, arrive, bike, s.maxChanges, s.speed, s.stepFree, s.modes.join()]);
  useEffect(() => { if (result) setResult({ ...result, byTime: false, routes: rank(result.routes, w, result.context) }); }, [s.preset, JSON.stringify(s.weights)]);

  // Verspätungen ändern sich, während man die Liste liest. Zwischenhalt und Rad lösen viele Anfragen aus und bleiben deshalb stehen.
  usePoll(() => {
    if (!result || !from || !to || busy || via || bike || (when ?? 0) > Date.now() + 90 * 60000) return;
    const n = run.current;
    void plan(from, to, when ?? Date.now(), arrive, activeWeights()).then((p) => {
      if (n !== run.current) return;
      setResult((old) => {
        if (!old) return old;
        const all = [...new Map([...old.routes, ...p.routes].map((r) => [r.id, r])).values()].filter((r) => when || r.start > Date.now() - 60000);
        return { ...old, context: p.context, routes: old.byTime ? all.sort((a, b) => a.start - b.start) : rank(all, activeWeights(), p.context) };
      });
    }).catch(() => {});
  }, 60, [!result, from?.id, to?.id, via?.id, when, arrive, bike]);

  const extend = async (dir: 'earlier' | 'later') => {
    setBusy(true);
    try {
      const add = await result!.more!(dir), all = [...new Map([...result!.routes, ...add].map((r) => [r.id, r])).values()];
      if (all.length === result!.routes.length) say(t('Keine weiteren Verbindungen gefunden.'));
      setResult({ ...result!, byTime: true, routes: all.sort((a, b) => a.start - b.start) });
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const open = (route: Route) => {
    // Zeitersparnis gegenüber dem ersten Vorschlag ohne eigene Bewertung (früheste Abfahrt).
    const usual = [...result!.routes].filter((r) => !isCancelled(r)).sort((a, b) => a.start - b.start)[0];
    history.replaceState({ tab: 'trips', from, to, via, time: when, arrive }, '');
    go({ tab: 'route', route, from: from!, to: to!, saved: usual ? Math.max(0, (usual.end - route.end) / 60000) : 0 });
  };
  const tags = labels(result?.routes ?? []);
  const known = from && to && favs.value.trips.some((x) => x.from.id === from.id && x.to.id === to.id);
  return (
    <>
      <Title actions={from && to && <button class={`round ${known ? 'on' : ''}`} aria-pressed={!!known} aria-label={t('Strecke merken')} onClick={() => setFavs({ trips: known ? favs.value.trips.filter((x) => x.from.id !== from.id || x.to.id !== to.id) : [...favs.value.trips, { from, to }] })}><Icon name="star" /></button>}>{t('Verbindung')}</Title>
      <form class="search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <div class="ends"><PlaceInput id="from" label={t('Von')} value={from} onPick={setFrom} /><PlaceInput id="to" label={t('Nach')} value={to} onPick={setTo} />
          <button type="button" class="round swap" aria-label={t('Start und Ziel tauschen')} onClick={() => { setFrom(to); setTo(from); }}><Icon name="swap" /></button></div>
        <div class="whenrow">
          <button type="button" class={!when ? 'on' : ''} aria-pressed={!when} onClick={() => { setWhen(undefined); setArrive(false); }}>{t('Jetzt')}</button>
          <select aria-label={t('Abfahrt oder Ankunft')} value={arrive ? 'an' : 'ab'} onChange={(e) => { setArrive(e.currentTarget.value === 'an'); if (!when) setWhen(Date.now()); }}><option value="ab">{t('Abfahrt')}</option><option value="an">{t('Ankunft')}</option></select>
          <input type="datetime-local" aria-label={t('Datum und Uhrzeit')} value={local(when ?? now.value)} onChange={(e) => { const v = new Date(e.currentTarget.value).getTime(); if (v) setWhen(v); }} />
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>{t('Optionen')}</button>
        </div>
        {more && <div class="options">
          <PlaceInput id="via" label={t('Zwischenhalt')} value={via} onPick={setVia} />
          {via && <label>{t('Aufenthalt in Minuten')}<input type="number" min={0} max={600} value={stay} onChange={(e) => setStay(Math.max(0, +e.currentTarget.value))} /></label>}
          <label>{t('Umstiege')}<select value={s.maxChanges} onChange={(e) => set({ maxChanges: e.currentTarget.value as typeof s.maxChanges })}><option value="Unlimited">{t('beliebig')}</option><option value="Two">{t('höchstens 2')}</option><option value="One">{t('höchstens 1')}</option><option value="None">{t('nur direkt')}</option></select></label>
          <label>{t('Gehtempo')}<Speed /></label>
          <label class="check"><input type="checkbox" checked={s.stepFree} onChange={(e) => set({ stepFree: e.currentTarget.checked })} />{t('Stufenfrei (Rollstuhl, Kinderwagen)')}</label>
          <label class="check"><input type="checkbox" checked={bike} onChange={(e) => setBike(e.currentTarget.checked)} />{t('Mit dem Rad zur Haltestelle')}</label>
          <fieldset><legend>{t('Verkehrsmittel')}</legend>{(['tram', 'bus', 'sbahn', 'train', 'ferry', 'cable', 'taxi'] as const).map((m) => <label class="check"><input type="checkbox" checked={s.modes.includes(m)} onChange={(e) => { const next = e.currentTarget.checked ? [...s.modes, m] : s.modes.filter((x) => x !== m); if (next.length) set({ modes: next }); else e.currentTarget.checked = true; }} />{t(MODE[m].name)}</label>)}</fieldset>
        </div>}
      </form>
      {!settings.value.simple && <div class="chips" role="group" aria-label={t('Wichtig ist mir')}>{[...Object.keys(PRESETS), 'Eigene'].map((p) => <button class={s.preset === p ? 'on' : ''} aria-pressed={s.preset === p} onClick={() => set({ preset: p })}>{t(p)}</button>)}</div>}
      {note && <p class="notice" role="status">{note}</p>}
      {!!error && <Problem error={error} retry={search} />}
      {busy && !result && <Loading />}
      {result && bike && !result.routes.some((r) => r.legs[0].mode === 'bike') && <p class="notice">{t('Gerade kein passender Weg mit dem Rad zur Haltestelle gefunden.')}</p>}
      {result && from && to && <div aria-busy={busy}>
        {result.routes.length > 0 ? <p class="explain" role="status">{explain(result)}{result.context.temp !== undefined && <span class="sr"> {Math.round(result.context.temp)} °C</span>}</p> : <Empty>{t('Keine Verbindung gefunden. Weniger Einschränkungen in den Optionen helfen oft.')}</Empty>}
        {result.more && <button class="center" disabled={busy} onClick={() => extend('earlier')}>{t('Früher')}</button>}
        <div class="cards">{result.routes.slice(0, settings.value.simple ? 3 : undefined).map((r) => <RouteCard key={r.id} route={r} tag={tags.get(r.id)} top={r === [...result.routes].sort((a, b) => cost(a, w, result.context) - cost(b, w, result.context))[0]} onOpen={() => open(r)} />)}</div>
        {result.more && <button class="center" disabled={busy} onClick={() => extend('later')}>{t('Später')}</button>}
        {distance(from.pos, to.pos) < 30000 && <button class="center" onClick={() => go({ tab: 'bike', from, to })}><Icon name="bike" />{t('Nur mit dem Rad')}</button>}
        <form class="followup" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void ask(text, { from, to, via, time: when, arrive }); setText(''); }}><label class="sr" for="follow">{t('Nachfragen')}</label><input id="follow" value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={t('Nachfragen, z. B. „möglichst wenig laufen“')} /><button>{t('Anwenden')}</button></form>
      </div>}
      {!from && !to && favs.value.trips.length > 0 && <section class="saved"><h2>{t('Gemerkte Strecken')}</h2>{favs.value.trips.map((x) => <button class="row" onClick={() => { setFrom(x.from); setTo(x.to); }}><b>{x.from.name} → {x.to.name}</b></button>)}</section>}
    </>
  );
}

export const Speed = () => <select value={settings.value.speed} onChange={(e) => set({ speed: e.currentTarget.value as typeof settings.value.speed })}>{([['VerySlow', 'sehr langsam'], ['Slow', 'langsam'], ['Normal', 'normal'], ['Fast', 'zügig'], ['VeryFast', 'sehr zügig']] as const).map(([v, n]) => <option value={v}>{t(n)}</option>)}</select>;

export function describe(r: Route): string {
  return r.legs.map((l) => isRide(l) ? `${time(legStart(l))} ${l.stops[0].name}: ${l.line} → ${l.direction}\n${time(legEnd(l))} ${l.stops.at(-1)!.name}` : `${t(MODE[l.mode].name)} ${l.minutes} min`).join('\n');
}

export function Legs({ route, live }: { route: Route; live?: boolean }) {
  const list = transfers(route, usualDelay);
  let ride = -1;
  return <ol class="legs">{route.legs.map((l) => {
    if (!isRide(l)) return <li class={`leg m-${l.mode} soft`}><Icon name={MODE[l.mode].icon} /><div><b>{t(MODE[l.mode].name)}</b> {l.minutes > 0 && mins(l.minutes)}{l.direction && ` · ${t(l.direction)}`}{l.elevation && <><small>{t('{x} Höhenmeter bergauf', { x: l.climb ?? 0 })}</small><Profile elevation={l.elevation} /></>}</div></li>;
    ride++;
    const a = l.stops[0], b = l.stops.at(-1)!, tr = ride > 0 ? list[ride - 1] : undefined, next = l.next.filter((n) => n > a.dep).slice(0, 2);
    return <>
      {tr && <li class={`transfer ${tr.miss > 0.5 ? 'bad' : tr.miss > 0.2 ? 'warn' : ''}`}>{tr.buffer < 0 ? t('Anschluss wird voraussichtlich verpasst') : t('{x} min Puffer beim Umstieg', { x: Math.floor(tr.buffer) })}{!tr.known && ` · ${t('ohne Echtzeit')}`}{next.length > 0 && ` · ${t('Plan B: {x}', { x: next.map(time).join(', ') })}`}</li>}
      <li class={`leg m-${l.mode} ${a.cancelled ? 'cancelled' : ''}`}>
        <Line line={l.line} mode={l.mode} />
        <div>
          <p class="point"><bdi><b>{time(a.depReal ?? a.dep)}</b></bdi> <b>{a.name}</b>{a.platform && <span>{t(l.mode === 'train' || l.mode === 'sbahn' ? 'Gleis {x}' : 'Steig {x}', { x: a.platform })}</span>}<Delay planned={a.dep} real={a.depReal} cancelled={a.cancelled} /></p>
          <p class="toward">{t('Richtung')} {l.direction}<Crowd value={a.occupancy} /></p>
          <details><summary>{t('{x} Halte, {y}', { x: l.stops.length - 1, y: mins((legEnd(l) - legStart(l)) / 60000) })}</summary>
            <ol class="stops">{l.stops.slice(1, -1).map((s) => <li class={`${live && (s.depReal ?? s.dep) < now.value ? 'past' : ''} ${s.cancelled ? 'cancelled' : ''}`}><bdi>{time(s.depReal ?? s.dep)}</bdi><span>{s.name}</span></li>)}</ol>
            {l.infos.length > 0 && <ul class="infos">{l.infos.map((i) => <li>{i}</li>)}</ul>}{l.operator && <small>{l.operator}</small>}
          </details>
          <p class="point"><bdi><b>{time(b.arrReal ?? b.arr)}</b></bdi> <b>{b.name}</b><Delay planned={b.arr} real={b.arrReal} cancelled={b.cancelled} /></p>
        </div>
      </li></>;
  })}</ol>;
}

export function RouteView({ v }: { v: Extract<View, { tab: 'route' }> }) {
  const { from, to } = v, [r, setR] = useState(v.route), title = `${from.name} → ${to.name}`;
  useEffect(() => showRoute(r), [r.id]);
  usePoll(() => { if (r.end > Date.now()) void refreshRoute(r).then((x) => setR(x.route)).catch(() => {}); }, 30, [r.id]);
  const known = r.legs.filter(isRide).map((l) => experience.value[l.line]).filter((e) => e?.[0] >= 5), pinnedNow = pinned.value.some((p) => p.route.id === r.id);
  const share = async () => { const text = `${title}\n${day(r.start)}\n${describe(r)}`; if (navigator.share) await navigator.share({ title, text }).catch(() => {}); else { await navigator.clipboard.writeText(text); say(t('Kopiert')); } };
  return (
    <>
      <Title>{to.name}</Title>
      <p class="lead"><strong><bdi>{time(r.start)}</bdi> – <bdi>{time(r.end)}</bdi></strong> {day(r.start)} · {mins((r.end - r.start) / 60000)}</p>
      <Ribbon route={r} />
      {isCancelled(r) && <p class="notice bad" role="alert"><Icon name="alert" /><span>{t('Fahrt fällt aus')}</span></p>}
      <button class="primary wide" onClick={() => { void endShare(); active.value = { route: r, from, to, saved: v.saved ?? 0 }; go({ tab: 'live' }); }}><Icon name="route" />{t('Fahrt begleiten')}</button>
      <div class="actions">
        <button aria-pressed={pinnedNow} onClick={() => { pinned.value = pinnedNow ? pinned.value.filter((p) => p.route.id !== r.id) : [...pinned.value, { route: r, from, to }].slice(-10); }}><Icon name="star" />{pinnedNow ? t('Gemerkt') : t('Offline merken')}</button>
        <button onClick={share}><Icon name="share" />{t('Teilen')}</button>
        <button onClick={() => download('verbindung.ics', 'text/calendar', calendar(r, from.name, to.name, describe(r)))}>{t('Kalender')}</button>
      </div>
      <Legs route={r} />
      <section class="ticket"><h2>{t('Ticket')}</h2>
        {r.price !== undefined ? <p><b>{money(r.price)}</b> {t('Einzelfahrt')}{r.zones && ` · ${r.zones}`}{r.dayPrice !== undefined && <><br />{t('Tageskarte {x}, lohnt sich ab {y} Fahrten.', { x: money(r.dayPrice), y: Math.ceil(r.dayPrice / r.price) })}</>}</p> : <p>{t('Für diese Verbindung liefert die Auskunft keinen Preis. Außerhalb des VVO gelten andere Tarife.')}</p>}
        <p><a href="https://www.vvo-online.de/de/tarif-tickets/index.cshtml" target="_blank" rel="noopener">{t('Tickets beim VVO')}</a> <a href="https://www.dvb.de/de-de/tickets" target="_blank" rel="noopener">{t('Tickets bei der DVB')}</a></p>
        <small>{t('Alle Angaben ohne Gewähr. Es gilt der Tarif des Verbunds.')}</small></section>
      {known.length > 0 && <p class="source">{t('Erfahrung aus deinen Beobachtungen: {x} % dieser Linien fuhren pünktlich ab.', { x: Math.round((known.reduce((n, e) => n + e[2] / e[0], 0) / known.length) * 100) })}</p>}
    </>
  );
}

export function Profile({ elevation }: { elevation: number[] }) {
  if (elevation.length < 2) return null;
  const lo = Math.min(...elevation), hi = Math.max(...elevation), span = Math.max(20, hi - lo);
  const pts = elevation.map((e, i) => `${(i / (elevation.length - 1)) * 300},${70 - ((e - lo) / span) * 60}`).join(' ');
  return <figure class="profile"><svg viewBox="0 0 300 72" preserveAspectRatio="none" role="img" aria-label={t('Höhenprofil von {x} bis {y} m', { x: Math.round(lo), y: Math.round(hi) })}><polygon points={`0,72 ${pts} 300,72`} /></svg><figcaption>{Math.round(lo)}–{Math.round(hi)} m</figcaption></figure>;
}

export function Bike({ from, to }: { from: Place; to: Place }) {
  const [r, setR] = useState<BikeRoute>(), [error, setError] = useState<unknown>();
  useEffect(() => { bikeRoute(from.pos, to.pos).then((x) => { setR(x); scene.value = { fit: `bike${from.id}${to.id}`, lines: [{ path: x.path, mode: 'bike' }], points: [{ pos: from.pos, label: t('Start'), kind: 'end' }, { pos: to.pos, label: t('Ziel'), kind: 'end' }] }; }).catch(setError); }, [from.id, to.id]);
  return <><Title>{t('Mit dem Rad')}</Title><p class="lead">{from.name} → {to.name}</p>{!!error && <Problem error={error} />}{!r && !error && <Loading />}
    {r && <><dl class="figures"><div><dt>{t('Fahrzeit')}</dt><dd>{mins(r.minutes)}</dd></div><div><dt>{t('Strecke')}</dt><dd>{r.km.toFixed(1)} km</dd></div><div><dt>{t('Bergauf')}</dt><dd>{r.climb} m</dd></div><div><dt>{t('Steilste Stelle')}</dt><dd>{r.steepest} %</dd></div></dl><Profile elevation={r.elevation} /><p class="source">{t('Radroute: Valhalla/FOSSGIS, Daten © OpenStreetMap-Mitwirkende')}</p></>}</>;
}

export function Meet() {
  const [a, setA] = useState<Place>(), [b, setB] = useState<Place>(), [list, setList] = useState<Awaited<ReturnType<typeof meetingPoints>>>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!a || !b) return;
    setBusy(true); setError(undefined);
    meetingPoints(a, b, Date.now()).then((l) => { setList(l); if (l[0]) scene.value = { fit: a.id + b.id, lines: [...l[0].a.legs, ...l[0].b.legs].map((x) => ({ path: x.path, mode: x.mode })), points: [{ pos: a.pos, label: 'A', kind: 'end' }, { pos: b.pos, label: 'B', kind: 'end' }, { pos: l[0].stop.pos, label: l[0].stop.name, kind: 'end' }] }; }).catch(setError).finally(() => setBusy(false));
  }, [a?.id, b?.id]);
  return <><Title>{t('Treffpunkt')}</Title><p>{t('Zwei Startpunkte eingeben. Vorgeschlagen werden Haltestellen, die beide möglichst früh erreichen.')}</p>
    <div class="search"><PlaceInput id="ma" label={t('Person A startet bei')} value={a} onPick={setA} /><PlaceInput id="mb" label={t('Person B startet bei')} value={b} onPick={setB} /></div>
    {!!error && <Problem error={error} />}{busy && <Loading />}{!busy && list?.length === 0 && <Empty>{t('Kein gemeinsamer Treffpunkt gefunden.')}</Empty>}
    <div class="cards">{!busy && list?.map((m) => <div class="card"><span class="cardhead"><strong>{m.stop.name}</strong><span>{t('beide da um {x}', { x: time(m.at) })}</span></span><span class="facts"><button onClick={() => go({ tab: 'route', route: m.a, from: a!, to: m.stop })}>A · {mins((m.a.end - m.a.start) / 60000)}</button><button onClick={() => go({ tab: 'route', route: m.b, from: b!, to: m.stop })}>B · {mins((m.b.end - m.b.start) / 60000)}</button></span></div>)}</div></>;
}
