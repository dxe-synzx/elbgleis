import { useState } from 'preact/hooks';
import { bikeStations, type BikeStation } from './extras';
import { distance } from './geo';
import { ask } from './home';
import { t } from './i18n';
import { bikes } from './map';
import { dropReminder } from './notify';
import { plan, type Plan } from './plan';
import type { Place, Route } from './provider';
import { isCancelled, isRide } from './rank';
import { activeWeights, favs, go, now, position, reminders, spot } from './state';
import { Ribbon } from './trips';
import { Delay, Icon, Problem, time, usePoll } from './ui';

const close = (a?: Place, b?: Place) => !!a && !!b && distance(a.pos, b.pos) < 400;
/** Wer zu Hause ist, will zur Arbeit, sonst nach Hause. Wo man schon ist, wird nicht vorgeschlagen. */
export function destinations(me: Place | undefined, home: Place | undefined, work: Place | undefined): ('home' | 'work')[] {
  return (['home', 'work'] as const).filter((k) => { const p = k === 'home' ? home : work; return p && !close(p, me); });
}

export function Commute() {
  const { home, work } = favs.value, me = spot.value, list = destinations(me, home, work), at = now.value;
  const [turn, setTurn] = useState(0), [found, setFound] = useState<{ key: string; plan?: Plan; error?: unknown }>();
  const which = list[turn % (list.length || 1)], to = which === 'home' ? home : which === 'work' ? work : undefined, key = me && to ? `${me.id}>${to.id}` : '';
  const load = () => {
    if (!me || !to) return;
    plan(me, to, Date.now(), false, activeWeights()).then((p) => setFound({ key, plan: p })).catch((error) => setFound((old) => (old?.key === key && old.plan ? old : { key, error })));
  };
  usePoll(load, 90, [key]);
  if (!home && !work) return <button class="hint" onClick={() => go({ tab: 'me' })}><Icon name="home" /><span><b>{t('Orte festlegen')}</b>{t('Lege Zuhause und Arbeit fest, dann steht hier immer deine nächste Fahrt.')}</span></button>;
  if (!me || !to) return null;
  const now2 = found?.key === key ? found : undefined;
  const routes = now2?.plan?.routes.filter((r) => !isCancelled(r) && r.start > at - 60000) ?? [];
  const [top, ...rest] = routes, later = rest.filter((r) => r.start > top.start).sort((a, b) => a.start - b.start).slice(0, 2);
  const open = (route: Route) => go({ tab: 'route', route, from: me, to });
  const first = top?.legs.find(isRide)?.stops[0], wait = top ? Math.floor((top.start - at) / 60000) : 0;
  return <section class="commute">
    <header><h2><Icon name={which === 'home' ? 'home' : 'work'} />{which === 'home' ? t('Nach Hause') : t('Zur Arbeit')}</h2>
      {list.length > 1 && <button class="round" aria-label={t('Ziel wechseln')} onClick={() => setTurn(turn + 1)}><Icon name="swap" /></button>}</header>
    {!now2 && <div class="ghost" role="status"><span class="sr">{t('Wird geladen')}</span></div>}
    {!!now2?.error && <Problem error={now2.error} retry={load} />}
    {top && <button class="next" onClick={() => open(top)}>
      <span class="leave"><small>{wait < 1 ? t('Losgehen') : t('Losgehen in')}</small><span>{wait < 1 ? <b>{t('jetzt')}</b> : <><b>{wait}</b> min</>}</span></span>
      <span class="when2"><b><bdi>{time(top.start)}</bdi> – <bdi>{time(top.end)}</bdi></b>{first && <Delay planned={first.dep} real={first.depReal} />}</span>
      <Ribbon route={top} />
    </button>}
    {now2?.plan && !top && <p>{t('Gerade keine Abfahrten.')}</p>}
    <div class="later">{later.map((r) => <button key={r.id} onClick={() => open(r)}><b>{time(r.start)}</b> {t('an {x}', { x: time(r.end) })}</button>)}
      <button onClick={() => void ask(which === 'home' ? 'letzte Verbindung nach Hause' : 'letzte Verbindung zur Arbeit')}><Icon name="clock" />{t('Letzte Fahrt')}</button></div>
  </section>;
}

export const Reminders = () => <>{reminders.value.filter((r) => r.at > now.value).map((r) => <div class="reminder" key={r.key}><Icon name="bell" /><span><b>{t('Erinnerung um {x}', { x: time(r.at) })}</b>{r.body}</span>
  <button class="round" aria-label={t('Entfernen')} onClick={() => void dropReminder(r.key)}><Icon name="x" /></button></div>)}</>;

/** Nächste Station mit freien Rädern in Laufweite. */
export function NearBike() {
  const [list, setList] = useState<BikeStation[]>([]), me = position.value;
  usePoll(() => { bikeStations().then(setList).catch(() => {}); }, 120, []);
  const best = me && list.filter((s) => s.bikes > 0).map((s) => ({ s, d: distance(me, s.pos) })).sort((a, b) => a.d - b.d)[0];
  if (!best || best.d > 800) return null;
  return <button class="hint" onClick={() => { bikes.value = true; go({ tab: 'map' }); }}><Icon name="bike" /><span><b>MOBIbike {best.s.name}</b>{t('{x} Räder, {y} m', { x: best.s.bikes, y: Math.round(best.d / 10) * 10 })}</span></button>;
}
