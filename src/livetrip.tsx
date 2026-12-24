import { effect, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { cloud, followRoom, newSecret, shareLink, shareRoom, site } from './cloud';
import { isLngLat, type LngLat } from './geo';
import { t } from './i18n';
import { alarms, liveState, retime, segments, updateLeg, vehiclePosition } from './live';
import { css, scene, type MapPoint } from './map';
import { allow, android, askExact, banner, exactAllowed, resetAlarms, schedule } from './notify';
import { context, query } from './plan';
import type { Leg, Place, Route, Trip } from './provider';
import { isCancelled, isRide, legEnd, legStart, rank, rideKm } from './rank';
import { active, activeWeights, circle, endShare, forget, go, now, position, rides, say, settings } from './state';
import { Empty, here, Icon, Line, Loading, mins, Problem, isTime, provider, time, Title, usePoll } from './ui';
import { Legs, Ribbon, showRoute } from './trips';

const trips = signal<Record<number, Trip>>({}), checked = signal(0);
export interface Shared { name: string; to: string; eta: number; pos?: LngLat; state: string }
export const follow = (link: string) => `${site()}#folge=${link}`;

const alarmText = (kind: 'leave' | 'change' | 'exit', leg: Leg, next?: Leg): [string, string] => {
  const last = leg.stops.at(-1)!.name;
  if (kind === 'leave') return [t('Jetzt losgehen'), t('Linie {x} fährt um {y} ab {z}', { x: leg.line, y: time(legStart(leg)), z: leg.stops[0].name })];
  if (kind === 'exit') return [t('Gleich aussteigen'), last];
  return [t('Gleich umsteigen'), t('{x}: weiter mit {y} um {z}', { x: last, y: next!.line, z: time(legStart(next!)) })];
};

/** Läuft unabhängig von der sichtbaren Ansicht, solange eine Fahrt aktiv ist. */
export async function refreshLive() {
  const { route } = active.value;
  if (!route || Date.now() > route.end + 60000) return;
  const updates = await Promise.allSettled(route.legs.map((l) => (isRide(l) && legEnd(l) > Date.now() - 60000 && legStart(l) < Date.now() + 90 * 60000 ? provider.trip(l.tripId, l.stops[0].id, l.stops[0].dep) : undefined)));
  if (active.value.route?.id !== route.id) return;
  const fresh: Record<number, Trip> = {};
  const legs = route.legs.map((l, i) => { const u = updates[i]; if (u.status !== 'fulfilled' || !u.value) return l; fresh[i] = u.value; return updateLeg(l, u.value); });
  const next = retime({ ...route, legs }), before = liveState(route, Date.now()).problem?.kind, after = liveState(next, Date.now()).problem;
  trips.value = fresh;
  if (Object.keys(fresh).length && updates.every((u) => u.status === 'fulfilled')) checked.value = Date.now();
  active.value = { ...active.value, route: next };
  await schedule([
    ...(after && after.kind !== before ? [{ kind: 'change' as const, at: Date.now(), title: problemText(after.kind), body: after.at }] : []),
    ...alarms(next, { leave: settings.value.leaveLead, exit: settings.value.exitLead }, alarmText),
  ]);
}
const problemText = (k: 'missed' | 'tight' | 'cancelled') => t({ missed: 'Anschluss wird verpasst', tight: 'Knapper Umstieg', cancelled: 'Fahrt fällt aus' }[k]);

// Erst eine Stunde vor dem Start: Die Anzeige hält das Gerät wach, um Echtzeiten zu laden.
if (android) effect(() => {
  const { route } = active.value, at = now.value;
  if (!route || at > route.end || route.start - at > 3600000) return banner();
  const s = liveState(route, at), leg = s.leg && isRide(s.leg) ? s.leg : undefined, first = route.legs.find(isRide);
  const board = (l: Leg) => [t('Linie {x} fährt um {y} ab {z}', { x: l.line, y: time(legStart(l)), z: l.stops[0].name }), l.stops[0].platform && t('Steig {x}', { x: l.stops[0].platform })].filter(Boolean).join(', ');
  const [title, text] = s.phase === 'before' ? [t('Losgehen um {x}', { x: time(route.start) }), first ? board(first) : active.value.to?.name ?? '']
    : s.phase === 'ride' && leg ? [`${t('Nächster Halt')}: ${s.nextStop?.name}`, `${s.stopsLeft === 1 ? t('Hier aussteigen') : t('Noch {x} Halte bis {y}', { x: s.stopsLeft, y: leg.stops.at(-1)!.name })} · ${time(legEnd(leg))}`]
      : leg ? [`${t('Abfahrt')} ${time(legStart(leg))}`, board(leg)] : [t('Zu Fuß zum Ziel'), active.value.to?.name ?? ''];
  const stale = checked.value ? t('Offline, Stand {x}', { x: time(checked.value) }) : t('ohne Echtzeit');
  banner({
    key: route.id, channel: t('Laufende Fahrt'), title: s.problem ? problemText(s.problem.kind) : title, text: s.problem ? `${s.problem.at} · ${title}` : text,
    status: checked.value >= at - 3 * 60000 ? t('Ankunft {x}', { x: time(route.end) }) : stale, stale,
    until: s.until ?? route.end, end: route.end, progress: Math.max(0, Math.floor((at - route.start) / 60000)),
    segments: segments(route).map((x) => ({ minutes: x.minutes, color: css(`--m-${x.mode}`) })),
  });
});

/** Danach endet eine geteilte Fahrt von selbst, auch wenn niemand „Fahrt abschließen“ tippt. */
const GRACE = 10 * 60000;
export async function publish() {
  const { route, share, to } = active.value;
  if (!route || !share) return;
  if (Date.now() > route.end + GRACE) return endShare();
  const s = liveState(route, Date.now());
  const info: Shared = { name: circle.value.name || t('Jemand'), to: to?.name ?? '', eta: route.end, pos: position.value, state: s.phase };
  await (await shareRoom<Shared>(share)).put('position', info, 2 * 3600000);
  // Während des Sendens beendet: Dann kam die Meldung vielleicht erst nach dem Löschen an.
  if (active.value.share !== share) await forget({ own: share });
}

async function finish() {
  const { route, from, to, saved } = active.value;
  await endShare();
  await resetAlarms();
  if (route && settings.value.history && Date.now() >= route.end - 120000) {
    const last = route.legs.filter(isRide).at(-1);
    rides.value = [...rides.value, { at: route.start, from: from?.name ?? '', to: to?.name ?? '', planned: (last ? route.end - (legEnd(last) - last.stops.at(-1)!.arr) : route.end) - route.start, actual: route.end - route.start, saved, km: rideKm(route), changes: route.changes, lines: route.legs.filter(isRide).map((l) => l.line), price: route.price ?? 0 }].slice(-1000);
  }
  active.value = { route: undefined, from: undefined, to: undefined, share: undefined, saved: 0 };
  trips.value = {};
  checked.value = 0;
}

function Alternatives({ from, to, onPick }: { from: Place; to: Place; onPick(r: Route): void }) {
  const [list, setList] = useState<Route[]>(), [error, setError] = useState<unknown>();
  useEffect(() => {
    const at = Date.now();
    Promise.all([provider.trips(query(from, to, at)), context(at, false)]).then(([r, c]) => setList(rank(r.routes.filter((x) => !isCancelled(x) && x.start > at - 60000), activeWeights(), c).slice(0, 3))).catch(setError);
  }, [from.id, to.id]);
  if (error) return <Problem error={error} />;
  if (!list) return <Loading />;
  if (!list.length) return <Empty>{t('Keine Alternative gefunden.')}</Empty>;
  return <div class="cards">{list.map((r) => <button class="card" onClick={() => onPick(r)}><span class="cardhead"><strong><bdi>{time(r.start)}</bdi> – <bdi>{time(r.end)}</bdi></strong><span>{mins((r.end - r.start) / 60000)}</span></span><Ribbon route={r} /></button>)}</div>;
}

export function Live() {
  const { route, from, to, share } = active.value, [alt, setAlt] = useState<Place>(), [allowed, setAllowed] = useState<boolean>(), [exact, setExact] = useState(true);
  usePoll(() => { void refreshLive().catch(() => {}); }, 20, [route?.id]);
  useEffect(() => { void allow().then(setAllowed); void exactAllowed().then(setExact).catch(() => {}); return () => { void wake?.then((w) => w?.release()); }; }, []);
  const [wake] = useState(() => navigator.wakeLock?.request('screen').catch(() => undefined));
  const s = route && liveState(route, now.value), second = Math.floor(now.value / 2000);
  useEffect(() => {
    if (!route || !s) return;
    const points: MapPoint[] = Object.entries(trips.value).flatMap(([i, trip]) => { const pos = vehiclePosition(trip, now.value), l = route.legs[+i]; return pos ? [{ pos, label: l.line, kind: 'vehicle' as const, mode: l.mode }] : []; });
    showRoute(route, points);
  }, [route, second]);
  if (!route || !s || !to || !from) return <><Title>{t('Live-Fahrt')}</Title><Empty>{t('Keine laufende Fahrt. Suche eine Verbindung und tippe auf „Fahrt begleiten“.')}</Empty></>;

  const left = s.until ? Math.max(0, Math.ceil((s.until - now.value) / 60000)) : 0;
  const missed = async () => { const p = await here().catch(() => undefined); const l = route.legs.filter(isRide).find((x) => legEnd(x) > now.value) ?? route.legs.findLast(isRide)!; setAlt(p ?? { id: l.stops[0].id, name: l.stops[0].name, city: '', kind: 'stop', pos: l.stops[0].pos }); };
  const replace = async (r: Route) => { await resetAlarms(); active.value = { ...active.value, route: r }; trips.value = {}; setAlt(undefined); void refreshLive(); };
  const startShare = async () => {
    if (!confirm(t('Dein Live-Standort wird verschlüsselt geteilt, bis du die Fahrt oder die Freigabe beendest, längstens bis 10 Minuten nach der Ankunft. Jeder mit dem Link kann ihn sehen. Teilen?'))) return;
    const own = newSecret(), room = await shareRoom(own);
    active.value = { ...active.value, share: own };
    await here().catch(() => {});
    try { await room.list(); await publish(); } catch { active.value = { ...active.value, share: undefined }; void forget({ own }); say(t('Der Server für Freigaben ist nicht erreichbar.')); return; }
    const url = follow(shareLink(room));
    if (navigator.share) await navigator.share({ title: t('Meine Fahrt'), url }).catch(() => {}); else { await navigator.clipboard.writeText(url); say(t('Link kopiert')); }
  };
  const end = async () => { await finish(); go({ tab: 'home' }, true); };
  return (
    <>
      <Title>{to.name}</Title>
      <section class={`now ${s.phase} ${s.leg ? `m-${s.leg.mode}` : ''}`} aria-live="polite">
        {s.phase === 'before' && <><p>{t('Losgehen in')}</p><strong>{mins(left)}</strong><p>{t('um {x} ab {y}', { x: time(route.start), y: from.name })}</p></>}
        {s.phase === 'walk' && (s.nextStop && s.leg ? <><p>{t('Abfahrt in')}</p><strong>{mins(left)}</strong><p><Line line={s.leg.line} mode={s.leg.mode} /> {s.nextStop.name}{s.nextStop.platform && `, ${t('Steig {x}', { x: s.nextStop.platform })}`}</p></> : <><p>{t('Zu Fuß zum Ziel')}</p><strong>{mins(s.minutesLeft)}</strong><p>{to.name}</p></>)}
        {s.phase === 'ride' && s.leg && <><p><Line line={s.leg.line} mode={s.leg.mode} /> {t('Nächster Halt')}</p><strong>{s.nextStop?.name}</strong><p>{s.stopsLeft === 1 ? t('Hier aussteigen') : t('Noch {x} Halte bis {y}', { x: s.stopsLeft, y: s.leg.stops.at(-1)!.name })} · {mins(left)}</p></>}
        {s.phase === 'done' && <><p>{t('Angekommen')}</p><strong>{to.name}</strong></>}
        {s.phase !== 'done' && <p class="eta">{t('Ankunft {x}, noch {y}', { x: time(route.end), y: mins(s.minutesLeft) })}</p>}
        {s.phase !== 'done' && s.phase !== 'before' && <i class="bar" style={{ '--p': `${Math.round(((now.value - route.start) / (route.end - route.start)) * 100)}%` }} />}
      </section>
      {s.phase === 'done' && <button class="primary wide" onClick={end}>{t('Fahrt abschließen')}</button>}
      {s.problem && <div class={`notice ${s.problem.kind === 'tight' ? 'warn' : 'bad'}`} role="alert"><Icon name="alert" /><div><b>{problemText(s.problem.kind)}</b><br />{s.problem.at}</div>{s.problem.stop && <button onClick={() => { const x = s.problem!.stop!; setAlt({ id: x.id, name: x.name, city: '', kind: 'stop', pos: x.pos }); }}>{t('Alternativen')}</button>}</div>}
      {allowed === false && <p class="notice warn">{t('Mitteilungen sind aus. Alarme kommen nur, solange die App offen ist.')}</p>}
      {!exact && <div class="notice warn"><span>{t('Android darf Alarme noch verschieben. Erlaube genaue Alarme, damit der Ausstiegsalarm pünktlich kommt.')}</span><button onClick={async () => { const ok = await askExact(); setExact(ok); if (ok) { await resetAlarms(); void refreshLive(); } }}>{t('Erlauben')}</button></div>}
      {alt && <section><h2>{t('Weiter ab {x}', { x: alt.name })}</h2><Alternatives from={alt} to={to} onPick={replace} /></section>}
      {s.phase !== 'done' && <div class="actions">
        <button onClick={missed}>{t('Bahn verpasst')}</button>
        {share ? <button class="on" onClick={endShare}><Icon name="share" />{t('Freigabe beenden')}</button> : cloud && <button onClick={startShare}><Icon name="share" />{t('Standort teilen')}</button>}
        <button onClick={() => { if (confirm(t('Fahrt beenden?'))) void end(); }}><Icon name="x" />{t('Beenden')}</button>
      </div>}
      <Legs route={route} live />
      <p class="source">{t('Fahrzeugpositionen sind aus Echtzeitmeldungen berechnet, kein GPS. Ohne Echtzeit wird keine Position gezeigt.')}</p>
    </>
  );
}

const text = (x: unknown, most: number) => (typeof x === 'string' ? x.slice(0, most) : '');
/** Der Inhalt kommt von einem fremden Gerät: Kaputte Werte brächten sonst die Ansicht zum Absturz. */
export const readShared = (v: any): Shared | null => (isTime(v?.eta) ? { name: text(v.name, 40), to: text(v.to, 120), eta: v.eta, pos: isLngLat(v.pos) ? v.pos : undefined, state: text(v.state, 20) } : null);

export function Follow({ secret }: { secret: string }) {
  const [info, setInfo] = useState<Shared | null>(), [error, setError] = useState<unknown>(), [at, setAt] = useState(0);
  usePoll(() => { followRoom(secret).list().then((l) => { setInfo(readShared(l[0]?.value)); setAt(l[0]?.updated ?? 0); setError(undefined); }).catch(setError); }, 15, [secret]);
  useEffect(() => { if (info?.pos) scene.value = { fit: secret, lines: [], points: [{ pos: info.pos, label: info.name, kind: 'person' }] }; }, [info]);
  return <><Title>{t('Geteilte Fahrt')}</Title>{!!error && <Problem error={error} />}{info === undefined && !error && <Loading />}{info === null && <Empty>{t('Diese Freigabe ist beendet.')}</Empty>}
    {info && <section class="now"><p>{t('{x} ist unterwegs nach', { x: info.name })}</p><strong>{info.to}</strong><p>{t('Ankunft {x}', { x: time(info.eta) })} · {t('Stand {x}', { x: time(at) })}</p></section>}</>;
}
