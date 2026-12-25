import { Capacitor } from '@capacitor/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import alert from 'lucide-static/icons/triangle-alert.svg?raw';
import bell from 'lucide-static/icons/bell.svg?raw';
import bike from 'lucide-static/icons/bike.svg?raw';
import bus from 'lucide-static/icons/bus-front.svg?raw';
import cable from 'lucide-static/icons/cable-car.svg?raw';
import car from 'lucide-static/icons/car-taxi-front.svg?raw';
import clock from 'lucide-static/icons/clock.svg?raw';
import ferry from 'lucide-static/icons/ship.svg?raw';
import foot from 'lucide-static/icons/footprints.svg?raw';
import home from 'lucide-static/icons/house.svg?raw';
import left from 'lucide-static/icons/arrow-left.svg?raw';
import locateIcon from 'lucide-static/icons/locate-fixed.svg?raw';
import map from 'lucide-static/icons/map.svg?raw';
import mic from 'lucide-static/icons/mic.svg?raw';
import pin from 'lucide-static/icons/map-pin.svg?raw';
import route from 'lucide-static/icons/route.svg?raw';
import search from 'lucide-static/icons/search.svg?raw';
import share from 'lucide-static/icons/share-2.svg?raw';
import star from 'lucide-static/icons/star.svg?raw';
import swap from 'lucide-static/icons/arrow-up-down.svg?raw';
import train from 'lucide-static/icons/train-front.svg?raw';
import tram from 'lucide-static/icons/tram-front.svg?raw';
import user from 'lucide-static/icons/circle-user-round.svg?raw';
import users from 'lucide-static/icons/users.svg?raw';
import work from 'lucide-static/icons/briefcase.svg?raw';
import x from 'lucide-static/icons/x.svg?raw';
import { findStops } from './extras';
import { isSentence, timed } from './assistant';
import { t, locale } from './i18n';
import type { Mode, Occupancy, Place } from './provider';
import { locate, position, recent, say } from './state';
import { vvo } from './vvo';

export const provider = vvo;
// WebView und Electron kennen die Schnittstelle, haben aber keinen Erkennungsdienst dahinter.
const canListen = !Capacitor.isNativePlatform() && location.protocol.startsWith('http') && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
const icons = { alert, bell, bike, bus, cable, car, clock, ferry, foot, home, left, locate: locateIcon, map, mic, pin, route, search, share, star, swap, train, tram, user, users, work, x };
export type IconName = keyof typeof icons;
export const Icon = ({ name }: { name: IconName }) => <span class="icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icons[name] }} />;

export const MODE: Record<Mode, { icon: IconName; name: string }> = {
  tram: { icon: 'tram', name: 'Straßenbahn' }, bus: { icon: 'bus', name: 'Bus' }, sbahn: { icon: 'train', name: 'S-Bahn' }, train: { icon: 'train', name: 'Zug' },
  ferry: { icon: 'ferry', name: 'Fähre' }, cable: { icon: 'cable', name: 'Bergbahn' }, taxi: { icon: 'car', name: 'Ruftaxi' },
  walk: { icon: 'foot', name: 'Fußweg' }, bike: { icon: 'bike', name: 'Fahrrad' }, wait: { icon: 'clock', name: 'Aufenthalt' }, other: { icon: 'route', name: 'Fahrt' },
};
export const Line = ({ line, mode }: { line: string; mode: Mode }) => (
  <span class={`line m-${mode}`}><Icon name={MODE[mode].icon} /><span class="sr">{t(MODE[mode].name)} </span><b dir="ltr">{line}</b></span>
);

/** Prüft Zeitpunkte, die von anderen Geräten kommen. */
export const isTime = (ms: unknown): ms is number => typeof ms === 'number' && Math.abs(ms) <= 864e13;
export const time = (ms: number) => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(ms);
export const day = (ms: number) => new Date(ms).toDateString() === new Date().toDateString() ? t('Heute') : new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'numeric' }).format(ms);
/** Uhrzeit, mit Tag davor, wenn sie nicht heute ist. */
export const moment = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString() ? time(ms) : `${day(ms)} ${time(ms)}`);
export const mins = (m: number) => { const n = Math.round(m); return n >= 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${n} min`; };
export const money = (n: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(n);

export function Delay({ planned, real, cancelled }: { planned: number; real?: number; cancelled?: boolean }) {
  if (cancelled) return <span class="delay bad">{t('Fällt aus')}</span>;
  if (real === undefined) return <span class="delay none">{t('Fahrplan')}</span>;
  const m = Math.round((real - planned) / 60000);
  return <span class={`delay ${m >= 3 ? 'bad' : m >= 1 ? 'warn' : 'good'}`}><i />{m === 0 ? t('pünktlich') : <bdi>{m > 0 ? '+' : '−'}{Math.abs(m)} min</bdi>}</span>;
}
export const occupancyText: Record<Occupancy, string> = { low: 'Viele Plätze frei', medium: 'Wenige Plätze frei', high: 'Nur Stehplätze' };
export const Crowd = ({ value }: { value?: Occupancy }) => value ? <span class={`crowd ${value}`} title={t(occupancyText[value])}><i /><i /><i /><span class="sr">{t(occupancyText[value])}</span></span> : null;

export const Empty = ({ children }: { children: ComponentChildren }) => <p class="empty">{children}</p>;
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div class="notice bad" role="alert"><Icon name="alert" /><div><b>{t('Das hat nicht geklappt.')}</b><br />{error instanceof Error && error.name !== 'TypeError' ? error.message : t('Keine Verbindung zur Auskunft.')}</div>{retry && <button onClick={retry}>{t('Erneut')}</button>}</div>;
}
export const Loading = () => <div class="loading" role="status"><span class="sr">{t('Wird geladen')}</span><i /><i /><i /></div>;
export const Title = ({ children, back = true, actions }: { children: ComponentChildren; back?: boolean; actions?: ComponentChildren }) => (
  <header class="title">{back && <button class="round" aria-label={t('Zurück')} onClick={() => history.back()}><Icon name="left" /></button>}<h1>{children}</h1>{actions}</header>
);

/** Wiederholt eine Abfrage, solange die Seite sichtbar ist. */
export function usePoll(fn: () => void, seconds: number, deps: unknown[]) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ref.current();
    const id = setInterval(() => { if (!document.hidden) ref.current(); }, seconds * 1000);
    const wake = () => { if (!document.hidden) ref.current(); };
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', wake); };
  }, deps);
}

export async function here(): Promise<Place> {
  const pos = await locate(), list = await provider.near(pos);
  if (!list.length) throw new Error(t('Hier gibt es keine Auskunft.'));
  // Der erste Treffer ist die eigene Position, Haltestellen folgen danach.
  return { ...list[0], pos, name: list[0].name };
}

export async function find(query: string): Promise<Place[]> {
  const [local, remote] = await Promise.allSettled([findStops(query, position.value), provider.search(query)]);
  const list = [...(local.status === 'fulfilled' ? local.value : []), ...(remote.status === 'fulfilled' ? remote.value : [])];
  if (!list.length && remote.status === 'rejected') throw remote.reason;
  const hasNumber = /\d/.test(query);
  const unique = [...new Map(list.map((p) => [p.id, p])).values()];
  return hasNumber ? unique.sort((a, b) => +(b.kind === 'address') - +(a.kind === 'address')) : unique;
}

/** Außerhalb Dresdens gehört der Ort dazu, sonst sehen gleiche Straßennamen gleich aus. */
const full = (p?: Place) => !p ? '' : p.city && p.city !== 'Dresden' && !p.name.includes(p.city) ? `${p.name}, ${p.city}` : p.name;

export function PlaceInput({ id, label, value, onPick, onSentence, big }: { id: string; label: string; value?: Place; onPick(p?: Place): void; onSentence?(s: string): void; big?: boolean }) {
  const [text, setText] = useState(full(value)), [open, setOpen] = useState(false), [list, setList] = useState<Place[]>([]), [index, setIndex] = useState(-1), [note, setNote] = useState('');
  const run = useRef(0);
  // Beim Tippen verschwindet der gewählte Ort, die neue Eingabe muss stehen bleiben.
  useEffect(() => { if (value || !open) setText(full(value)); }, [value?.id]);
  useEffect(() => {
    const n = ++run.current, q = text.trim();
    setIndex(-1); setNote('');
    if (!open || q === full(value)) return;
    if (onSentence && timed(q)) { setList([]); return; }
    if (q.length < 2) { setList(recent.value); return; }
    void findStops(q, position.value).then((l) => { if (n === run.current) setList(l); }).catch(() => {});
    const timer = setTimeout(() => find(q).then((l) => { if (n === run.current) { setList(l); if (!l.length) setNote(t('Nichts gefunden.')); } }).catch(() => { if (n === run.current) setNote(t('Offline: nur Haltestellen durchsuchbar.')); }), 250);
    return () => clearTimeout(timer);
  }, [text, open]);
  const sentence = !!onSentence && isSentence(text);
  const pick = (p: Place) => { setText(full(p)); setOpen(false); onPick(p); };
  const ask = () => { setOpen(false); onSentence!(text); };
  // Die Liste kann noch zur vorigen Eingabe gehören, deshalb liest Enter das Feld und sucht selbst.
  const enter = async (input: HTMLInputElement) => {
    const q = input.value.trim(), same = () => input.isConnected && input.value.trim() === q;
    if (onSentence && isSentence(q)) { setOpen(false); onSentence(q); return; }
    if (q.length < 2 || q === full(value)) return;
    try { const [p] = await find(q); if (!same()) return; if (p) pick(p); else setNote(t('Nichts gefunden.')); } catch { if (same()) setNote(t('Offline: nur Haltestellen durchsuchbar.')); }
  };
  const locateMe = async () => { setOpen(false); setText(t('Standort wird gesucht …')); try { pick(await here()); } catch { setText(''); say(t('Standort nicht verfügbar')); } };
  const listen = () => {
    const Rec = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    const r = new Rec();
    r.lang = locale();
    r.onresult = (e: any) => { const s = e.results[0][0].transcript; setText(s); if (isSentence(s)) onSentence!(s); else setOpen(true); };
    r.onerror = () => say(t('Spracheingabe nicht verfügbar'));
    r.start();
  };
  return (
    <div class={`place ${big ? 'big' : ''}`} onFocusOut={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <label class={big ? 'sr' : ''} for={id}>{label}</label>
      <div class="field">
        {big && <Icon name="search" />}
        <input id={id} type="text" autocomplete="off" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={index >= 0 ? `${id}-${index}` : undefined}
          placeholder={big ? label : t('Haltestelle, Adresse oder Ort')} value={text}
          onFocus={(e) => { setOpen(true); setList(recent.value); e.currentTarget.select(); }}
          onInput={(e) => { setText(e.currentTarget.value); setOpen(true); if (value) onPick(undefined); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(-1, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
            if (e.key === 'Escape') setOpen(false);
            if (e.key === 'Enter') { e.preventDefault(); if (index >= 0) pick(list[index]); else void enter(e.currentTarget); }
          }} />
        {onSentence && canListen && <button type="button" class="round" aria-label={t('Sprechen')} onClick={listen}><Icon name="mic" /></button>}
        <button type="button" class="round" aria-label={t('Mein Standort')} onClick={locateMe}><Icon name="locate" /></button>
      </div>
      {open && (list.length > 0 || note || sentence) && (
        <ul class="suggest" id={`${id}-list`} role="listbox">
          {sentence && <li role="option" aria-selected={false}><button type="button" onClick={ask}><Icon name="route" /><span><b>{t('Verbindung suchen')}</b><small>{text}</small></span></button></li>}
          {list.map((p, i) => <li role="option" id={`${id}-${i}`} aria-selected={i === index}><button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}><Icon name={p.kind === 'stop' ? 'tram' : 'pin'} /><span><b>{p.name}</b><small>{p.city}{p.lines && ` · ${p.lines.split(' ').slice(0, 9).join(', ')}`}</small></span></button></li>)}
          {note && <li class="note">{note}</li>}
        </ul>
      )}
    </div>
  );
}
