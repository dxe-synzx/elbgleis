import { useEffect, useState } from 'preact/hooks';
import { cloud, isSecret, newSecret, ownId, request, Room, site, type Entry } from './cloud';
import { appleMap, ios } from './applemap';
import { saveArea, tilesFor } from './extras';
import { LANGS, lang, t } from './i18n';
import { isLngLat } from './geo';
import { bounds, scene } from './map';
import { setPush } from './notify';
import type { Disruption } from './provider';
import { PRESETS, type Weights } from './rank';
import { boards, circle, experience, exportData, favs, forget, go, nearStops, now, position, pushOn, renewSync, rides, say, set, setCircle, setFavs, settings, startSync, sync, syncNow, toggleLine, usage, wipe, type Favourites } from './state';
import { download } from './plan';
import { day, Empty, here, Icon, isTime, Line, Loading, mins, money, PlaceInput, Problem, provider, time, Title, usePoll } from './ui';
import { Speed } from './trips';

export function Alerts() {
  // Eigene Linien sind die gemerkten und alles, was an gemerkten und nahen Haltestellen fährt.
  const own = new Set([...favs.value.lines, ...[...favs.value.stops, ...nearStops.value].flatMap((s) => boards.value[s.id]?.list.map((d) => d.line) ?? [])]);
  const [list, setList] = useState<Disruption[]>(), [error, setError] = useState<unknown>(), [filter, setFilter] = useState(''), [mine, setMine] = useState(own.size > 0);
  usePoll(() => { provider.disruptions().then((l) => { setList(l); setError(undefined); }).catch(setError); }, 120, []);
  useEffect(() => { scene.value = { lines: [], points: [] }; }, []);
  const f = filter.trim().toLowerCase(), at = now.value;
  const rows = (list ?? []).filter((d) => (!mine || !!f || d.lines.some((l) => own.has(l.name))) && (!f || d.lines.some((l) => l.name.toLowerCase() === f) || `${d.title} ${d.text}`.toLowerCase().includes(f)))
    .map((d) => ({ d, active: d.periods.some(([a, b]) => a <= at && at <= b), next: Math.min(...d.periods.filter(([a]) => a > at).map(([a]) => a)) }))
    .filter((x) => x.active || Number.isFinite(x.next)).sort((a, b) => +b.active - +a.active || a.next - b.next);
  return <><Title back={false}>{t('Meldungen')}</Title>
    <div class="search"><label for="filter">{t('Linie, Halt oder Straße')}</label><input id="filter" type="search" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /></div>
    <div class="chips">{own.size > 0 && <button class={mine ? 'on' : ''} aria-pressed={mine} onClick={() => setMine(true)}>{t('Für mich')}</button>}<button class={mine ? '' : 'on'} aria-pressed={!mine} onClick={() => setMine(false)}>{t('Alle')}</button>{favs.value.lines.map((l) => <button onClick={() => toggleLine(l)} aria-label={t('Linie {x} nicht mehr merken', { x: l })}>{l} <Icon name="x" /></button>)}</div>
    {!!error && <Problem error={error} />}{!list && !error && <Loading />}{list && !rows.length && <Empty>{mine && !f ? t('Keine Meldungen für deine Linien.') : t('Keine passenden Meldungen.')}</Empty>}
    <div class="alerts">{rows.map(({ d, active: on, next }) => <details class={on ? 'on' : ''}><summary><span class="lines">{d.lines.slice(0, 8).map((l) => <Line line={l.name} mode={l.mode} />)}{d.lines.length > 8 && ` +${d.lines.length - 8}`}</span><b>{d.title}</b><small>{on ? t('Aktuell') : t('Ab {x}', { x: `${day(next)} ${time(next)}` })}{!d.planned && ` · ${t('Kurzfristig')}`}</small></summary><p lang="de" dir="ltr">{d.text}</p>
      <div class="actions">{[...new Set(d.lines.map((l) => l.name))].slice(0, 6).map((l) => <button aria-pressed={favs.value.lines.includes(l)} class={favs.value.lines.includes(l) ? 'on' : ''} onClick={() => toggleLine(l)}><Icon name="bell" />{l}</button>)}</div></details>)}</div>
    <p class="source">{provider.attribution}</p></>;
}

function Dashboard() {
  const list = rides.value, month = new Date(now.value).getMonth(), year = new Date(now.value).getFullYear();
  const own = list.filter((r) => { const d = new Date(r.at); return d.getMonth() === month && d.getFullYear() === year; });
  const sum = (f: (r: (typeof list)[number]) => number, l = own) => l.reduce((n, r) => n + f(r), 0);
  const top = Object.entries(usage.value).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const pairs = [...Map.groupBy(list, (r) => `${r.from} → ${r.to}`)].sort((a, b) => b[1].length - a[1].length).slice(0, 4);
  const lines = Object.entries(experience.value).filter(([, e]) => e[0] >= 5).sort((a, b) => b[1][0] - a[1][0]).slice(0, 6);
  return <section><h2>{t('Dein Monat')}</h2>
    {own.length ? <dl class="figures"><div><dt>{t('Fahrten')}</dt><dd>{own.length}</dd></div><div><dt>{t('Unterwegs')}</dt><dd>{mins(sum((r) => r.actual) / 60000)}</dd></div><div><dt>{t('Verspätung im Mittel')}</dt><dd>{(sum((r) => r.actual - r.planned) / own.length / 60000).toFixed(1)} min</dd></div><div><dt>{t('Gespart')}</dt><dd>{mins(sum((r) => r.saved))}</dd></div><div><dt>{t('Strecke')}</dt><dd>{sum((r) => r.km).toFixed(0)} km</dd></div><div><dt>{t('Einzeltickets wären')}</dt><dd>{money(sum((r) => r.price))}</dd></div></dl>
      : <Empty>{t('Nach deiner ersten begleiteten Fahrt stehen hier Fahrzeit, Verspätung und gesparte Zeit.')}</Empty>}
    {pairs.length > 0 && <><h3>{t('Häufige Strecken')}</h3><ul class="plain">{pairs.map(([n, l]) => <li>{n}<span>{l.length}× · Ø {mins(sum((r) => r.actual, l) / l.length / 60000)}</span></li>)}</ul></>}
    {top.length > 0 && <><h3>{t('Häufige Ziele')}</h3><ul class="plain">{top.map(([n, c]) => <li>{n}<span>{c}×</span></li>)}</ul></>}
    {lines.length > 0 && <><h3>{t('Pünktlichkeit deiner Linien')}</h3><ul class="bars">{lines.map(([n, e]) => <li><b>{n}</b><i style={{ '--w': `${(e[2] / e[0]) * 100}%` }} /><span>{Math.round((e[2] / e[0]) * 100)} % ({e[0]})</span></li>)}</ul><small>{t('Eigene Beobachtungen auf diesem Gerät: pünktlich heißt unter 3 Minuten Verspätung.')}</small></>}
    {list.length > 0 && <details><summary>{t('Reisehistorie')}</summary><ul class="plain">{list.toReversed().slice(0, 50).map((r) => <li>{r.from} → {r.to}<span>{day(r.at)} {time(r.at)} · {r.lines.join(', ')}</span></li>)}</ul><button onClick={() => { if (confirm(t('Reisehistorie löschen?'))) rides.value = []; }}>{t('Historie löschen')}</button></details>}
  </section>;
}

export interface Member { name: string; text: string; at: number; pos?: [number, number]; eta?: number; favs?: Favourites['stops'] }
const WEEK = 7 * 86400000;
export async function tellCircle(patch: Partial<Member>) {
  const { secret, own, name } = circle.value;
  if (!secret) return;
  await new Room<Member>(secret, request, own).put(await ownId(own), { name: name || t('Jemand'), text: '', at: Date.now(), ...patch }, WEEK);
  // Während des Sendens verlassen: Dann kam der Eintrag vielleicht erst nach dem Löschen an.
  if (circle.value.own !== own) await forget({ secret, own });
}
const text = (x: unknown, most: number) => (typeof x === 'string' ? x.slice(0, most) : '');
/** Der Inhalt kommt von fremden Geräten: Kaputte Werte brächten sonst die Ansicht zum Absturz. */
export function readMember(v: any): Member | undefined {
  if (!isTime(v?.at)) return;
  const favs = (Array.isArray(v.favs) ? v.favs.slice(0, 100) : []).flatMap((s: any) => (text(s?.id, 80) && text(s.name, 1) && isLngLat(s.pos) ? [{ id: text(s.id, 80), name: text(s.name, 120), city: text(s.city, 80), kind: 'stop' as const, pos: s.pos }] : []));
  return { name: text(v.name, 40), text: text(v.text, 80), at: v.at, pos: isLngLat(v.pos) ? v.pos : undefined, eta: isTime(v.eta) ? v.eta : undefined, favs: favs.length ? favs : undefined };
}
function Circle() {
  const [list, setList] = useState<Entry<Member>[]>([]), [error, setError] = useState<unknown>(), [me, setMe] = useState(''), { secret, own, name, eta } = circle.value;
  useEffect(() => { void ownId(own).then(setMe); }, [own]);
  const load = () => { if (secret) new Room<Member>(secret).list().then((l) => { setList(l.flatMap((e) => { const value = readMember(e.value); return value ? [{ ...e, value }] : []; })); setError(undefined); }).catch(setError); };
  usePoll(load, 30, [secret]);
  const tell = async (patch: Partial<Member>) => { try { await tellCircle(patch); load(); say(t('An deinen Kreis gesendet')); } catch (e) { setError(e); } };
  const link = `${site()}#kreis=${secret}`;
  return <section><h2>{t('Familie und Freunde')}</h2>
    <label>{t('Dein Name')}<input value={name} maxLength={40} onChange={(e) => { circle.value = { ...circle.value, name: e.currentTarget.value.trim() }; }} /></label>
    {!secret ? <><p>{t('Ein Kreis teilt nur, was du antippst. Alles ist Ende-zu-Ende-verschlüsselt und verschwindet nach 7 Tagen.')}</p><button onClick={() => void setCircle(newSecret())}><Icon name="users" />{t('Kreis gründen')}</button></>
      : <>{!!error && <Problem error={error} retry={load} />}
        <ul class="plain">{list.map(({ member, value: m }) => <li><b>{m.name}</b><span>{m.eta && m.eta > now.value ? t('Ankunft {x}', { x: time(m.eta) }) : m.text || t('dabei')} · {time(m.at)}</span>{m.pos && <button onClick={() => { scene.value = { fit: member + m.at, lines: [], points: [{ pos: m.pos!, label: m.name, kind: 'person' }] }; go({ tab: 'map' }); }}>{t('Karte')}</button>}{m.favs && member !== me && <button onClick={() => { setFavs({ stops: [...favs.value.stops, ...m.favs!.filter((s) => !favs.value.stops.some((x) => x.id === s.id))] }); say(t('Haltestellen übernommen')); }}>{t('{x} Haltestellen übernehmen', { x: m.favs.length })}</button>}</li>)}</ul>
        <div class="actions"><button class="primary" onClick={() => tell({ text: t('Bin da') })}>{t('Bin da')}</button><button onClick={async () => { await here().catch(() => {}); if (position.value) await tell({ text: t('Mein Standort'), pos: position.value }); else say(t('Standort nicht verfügbar')); }}>{t('Standort einmal senden')}</button><button onClick={() => tell({ text: t('Teilt Haltestellen'), favs: favs.value.stops })}>{t('Haltestellen teilen')}</button></div>
        <label class="check"><input type="checkbox" checked={eta} onChange={(e) => { circle.value = { ...circle.value, eta: e.currentTarget.checked }; }} />{t('Ankunftszeit während begleiteter Fahrten mitteilen')}</label>
        <div class="actions"><button onClick={async () => { await navigator.clipboard.writeText(link); say(t('Einladungslink kopiert')); }}><Icon name="share" />{t('Einladen')}</button><button onClick={async () => { if (!confirm(t('Kreis verlassen?'))) return; setList([]); if (!(await setCircle())) say(t('Dein Eintrag wird gelöscht, sobald der Server erreichbar ist.')); }}>{t('Verlassen')}</button><button onClick={async () => {
          if (!confirm(t('Neuen Einladungslink erzeugen? Alle müssen ihn neu öffnen. Wer ihn nicht bekommt, sieht deine neuen Einträge nicht mehr.'))) return;
          setList([]); void setCircle(newSecret()); await tellCircle({}).catch(() => {});
          await navigator.clipboard.writeText(`${site()}#kreis=${circle.value.secret}`).then(() => say(t('Einladungslink kopiert'))).catch(() => {});
        }}>{t('Link erneuern')}</button></div>
        <small>{t('Jeder mit dem Einladungslink kann mitlesen, auch wenn er hier nicht steht.')}</small>
        <small>{t('Kein Notruf. Im Notfall gilt die 112.')}</small></>}
  </section>;
}

const NAMES: Record<keyof Weights, string> = { time: 'Frühe Ankunft', reliable: 'Sichere Anschlüsse', changes: 'Wenig umsteigen', walk: 'Wenig laufen', price: 'Niedriger Preis', access: 'Barrierefrei', comfort: 'Freie Plätze', weather: 'Schutz vor Regen' };
const Check = ({ k, children }: { k: 'contrast' | 'cvd' | 'simple' | 'stepFree' | 'history' | 'experience'; children: string }) => <label class="check"><input type="checkbox" checked={settings.value[k]} onChange={(e) => set({ [k]: e.currentTarget.checked })} />{children}</label>;

export function Me() {
  const s = settings.value, [progress, setProgress] = useState(''), [code, setCode] = useState('');
  useEffect(() => { scene.value = { lines: [], points: [] }; }, []);
  const attempt = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) say(ok); } catch (e) { say(e instanceof Error && e.name !== 'TypeError' ? e.message : t('Der Server ist nicht erreichbar.')); } };
  return <div class="me"><Title back={false}>{t('Ich')}</Title>
    <Dashboard />
    <section><h2>{t('Deine Orte')}</h2><PlaceInput id="home" label={t('Zuhause')} value={favs.value.home} onPick={(home) => setFavs({ home })} /><PlaceInput id="work" label={t('Arbeit')} value={favs.value.work} onPick={(work) => setFavs({ work })} /></section>
    {cloud && <Circle />}
    <section><h2>{t('Darstellung')}</h2>
      <label>{t('Sprache')}<select value={lang()} onChange={(e) => set({ lang: e.currentTarget.value })}>{Object.entries(LANGS).map(([k, n]) => <option value={k}>{n}</option>)}</select></label>
      <label>{t('Erscheinungsbild')}<select value={s.theme} onChange={(e) => set({ theme: e.currentTarget.value as typeof s.theme })}><option value="auto">{t('Automatisch')}</option><option value="light">{t('Hell')}</option><option value="dark">{t('Dunkel')}</option></select></label>
      <label>{t('Schriftgröße')}<select value={s.scale} onChange={(e) => set({ scale: +e.currentTarget.value })}>{[[1, 'normal'], [1.15, 'groß'], [1.3, 'sehr groß'], [1.5, 'riesig']].map(([v, n]) => <option value={v}>{t(String(n))}</option>)}</select></label>
      <label>{t('Kartenstil')}<select value={s.mapStyle} onChange={(e) => set({ mapStyle: e.currentTarget.value })}><option value="auto">{ios ? 'Apple Maps' : t('Automatisch')}</option><option value="positron">{t('Ruhig')}</option><option value="bright">{t('Kräftig')}</option><option value="liberty">{t('Detailreich')}</option><option value="dark">{t('Dunkel')}</option></select></label>
      <label>{t('Farbe')}<input type="color" value={s.accent} onChange={(e) => set({ accent: e.currentTarget.value })} /></label>
      <Check k="simple">{t('Einfach und groß')}</Check><Check k="contrast">{t('Hoher Kontrast')}</Check><Check k="cvd">{t('Farben für Farbsehschwäche')}</Check></section>
    <section><h2>{t('Unterwegs')}</h2><label>{t('Gehtempo')}<Speed /></label><Check k="stepFree">{t('Stufenfrei (Rollstuhl, Kinderwagen)')}</Check>
      <p><small>{t('Ob ein Aufzug gerade fährt, ist hier nicht bekannt.')} <a href="https://www.bahnhof.de" target="_blank" rel="noopener">{t('Aufzüge an Bahnhöfen prüfen')}</a></small></p>
      <label>{t('Ans Losgehen erinnern, Minuten vorher')}<input type="number" min={0} max={60} value={s.leaveLead} onChange={(e) => set({ leaveLead: Math.max(0, +e.currentTarget.value) })} /></label>
      <label>{t('Ausstiegsalarm, Minuten vorher')}<input type="number" min={1} max={15} value={s.exitLead} onChange={(e) => set({ exitLead: Math.max(1, +e.currentTarget.value) })} /></label>
      {cloud && <label class="check"><input type="checkbox" checked={pushOn.value.on} onChange={(e) => { const box = e.currentTarget, on = box.checked; void attempt(() => setPush(on)).then(() => { box.checked = pushOn.value.on; }); }} />{t('Push für Alarme und gemerkte Linien')}</label>}</section>
    <section><h2>{t('Eigene Gewichtung')}</h2><p>{t('Gilt, wenn bei der Suche „Eigene“ gewählt ist.')}</p>{(Object.keys(NAMES) as (keyof Weights)[]).map((k) => <label class="range">{t(NAMES[k])}<input type="range" min={0} max={10} value={s.weights[k]} onChange={(e) => set({ preset: 'Eigene', weights: { ...s.weights, [k]: +e.currentTarget.value } })} /><output>{s.weights[k]}</output></label>)}<button onClick={() => set({ weights: PRESETS['Ausgewogen'] })}>{t('Zurücksetzen')}</button></section>
    <section><h2>{t('Offline-Karte')}</h2><p>{t('Speichert den gerade sichtbaren Kartenausschnitt. Abfahrten zeigen offline den letzten geladenen Stand.')}</p>{appleMap() && <p class="notice warn">{t('Offline-Karten gibt es nur mit einem anderen Kartenstil als Apple Maps.')}</p>}
      <div class="actions"><button onClick={() => go({ tab: 'map' })}><Icon name="map" />{t('Ausschnitt wählen')}</button><button disabled={!!progress || appleMap()} onClick={() => void attempt(async () => { const b = bounds(), n = tilesFor(b).length; if (n <= 3000 && !confirm(t('{x} Kacheln laden?', { x: n }))) return; try { await saveArea(b, (d, all) => setProgress(`${d} / ${all}`)); say(t('Gebiet ist offline verfügbar')); } finally { setProgress(''); } })}>{progress || t('Ausschnitt speichern')}</button><button onClick={async () => { await caches.delete('eg-area'); say(t('Offline-Karten gelöscht')); }}>{t('Löschen')}</button></div></section>
    {cloud && <section><h2>{t('Geräte abgleichen')}</h2><p>{t('Ohne E-Mail und Passwort: Ein geheimer Code verbindet deine Geräte. Der Server sieht nur verschlüsselte Daten.')}</p>
      {sync.value.secret ? <><p><code dir="ltr">{sync.value.secret}</code></p><div class="actions"><button onClick={async () => { await navigator.clipboard.writeText(sync.value.secret!); say(t('Kopiert')); }}>{t('Code kopieren')}</button><button onClick={() => attempt(syncNow, t('Abgeglichen'))}>{t('Jetzt abgleichen')}</button><button onClick={() => { sync.value = { secret: undefined }; }}>{t('Trennen')}</button><button onClick={() => { if (confirm(t('Neuen Code erzeugen? Deine anderen Geräte gleichen erst wieder ab, wenn du ihn dort eingibst.'))) void attempt(renewSync, t('Abgeglichen')); }}>{t('Neuen Code erzeugen')}</button></div><small>{t('Trennen gilt nur für dieses Gerät. Ist ein anderes verloren, erzeuge einen neuen Code.')}</small></>
        : <><button onClick={() => attempt(() => startSync().catch((e) => { sync.value = { secret: undefined }; throw e; }), t('Abgeglichen'))}>{t('Neuen Code erzeugen')}</button><form class="followup" onSubmit={(e) => { e.preventDefault(); if (!isSecret(code.trim())) { say(t('Der Code hat 24 Zeichen.')); return; } void attempt(() => startSync(code.trim()), t('Abgeglichen')); }}><label class="sr" for="code">{t('Code eines anderen Geräts')}</label><input id="code" value={code} onInput={(e) => setCode(e.currentTarget.value)} placeholder={t('Code eines anderen Geräts')} /><button>{t('Verbinden')}</button></form></>}</section>}
    <section><h2>{t('Deine Daten')}</h2><Check k="history">{t('Reisehistorie auf diesem Gerät führen')}</Check><Check k="experience">{t('Pünktlichkeit auf diesem Gerät beobachten')}</Check>
      <div class="actions"><button onClick={() => download('elbgleis-daten.json', 'application/json', exportData())}>{t('Daten exportieren')}</button><button class="danger" onClick={() => { if (confirm(cloud ? t('Alle Daten auf diesem Gerät und auf dem Server endgültig löschen?') : t('Alle Daten auf diesem Gerät endgültig löschen?'))) void attempt(wipe); }}>{t('Alles löschen')}</button></div></section>
    <section class="source"><h2>{t('Quellen')}</h2><p>{provider.attribution}. {t('Inoffizielles Projekt ohne Verbindung zu VVO oder DVB.')}</p><button onClick={() => go({ tab: 'legal' })}>{t('Impressum und Datenschutz')}</button><p><a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenMapTiles, © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (ODbL) · Valhalla/FOSSGIS · <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0) · nextbike (CC0)</p></section>
  </div>;
}
