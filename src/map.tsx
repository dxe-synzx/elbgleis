import { signal } from '@preact/signals';
// Bleibt hier: Später geladen würde es unsere eigenen Kartenregeln überschreiben.
import 'maplibre-gl/dist/maplibre-gl.css';
import type { ComponentType } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AppleMap, appleMap } from './applemap';
import type { LngLat } from './geo';
import { t } from './i18n';
import type { Mode } from './provider';
import { settings, view } from './state';

export interface MapLine { path: LngLat[]; mode: Mode }
export interface MapPoint { pos: LngLat; label: string; kind: 'vehicle' | 'end' | 'person'; mode?: Mode }
/** Was die aktuelle Ansicht zeigt. `fit` rückt den Ausschnitt nur zurecht, wenn sich der Schlüssel ändert. */
export const scene = signal<{ lines: MapLine[]; points: MapPoint[]; fit?: string }>({ lines: [], points: [] });
export const bikes = signal(false);
export const dark = () => settings.value.theme === 'dark' || (settings.value.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
type Box = [number, number, number, number];
export let bounds = (): Box => [13.6, 51, 13.85, 51.1];
export const setBounds = (f: () => Box) => { bounds = f; };

const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
/** MapLibre versteht weder var() noch color-mix(), daher den Farbwert vom Browser ausrechnen lassen. */
export function css(name: string): string {
  const el = document.body.appendChild(document.createElement('i'));
  el.style.color = `var(${name})`;
  pixel.fillStyle = getComputedStyle(el).color;
  el.remove();
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
function LazyMap() {
  const box = useRef<HTMLDivElement>(null), [Gl, setGl] = useState<ComponentType>(), [failed, setFailed] = useState(false);
  useEffect(() => {
    const load = () => import('./glmap').then((x) => { setGl(() => x.GlMap); }, () => setFailed(true));
    // Auf dem Handy hat die Startseite keine Karte: Sie lädt erst, wenn ihr Platz sichtbar wird.
    const ro = new ResizeObserver(() => { if (box.current?.clientWidth) void load(); });
    ro.observe(box.current!);
    // Danach im Hintergrund holen, damit sie beim ersten Öffnen und auch offline da ist.
    const early = setTimeout(() => void import('./glmap').catch(() => {}), 4000);
    return () => { ro.disconnect(); clearTimeout(early); };
  }, []);
  return Gl ? <Gl /> : <div ref={box} class="map">{failed && t('Keine Verbindung zur Auskunft.')}</div>;
}

export function MapView() {
  const full = view.value.tab === 'map', apple = appleMap();
  return (
    <section class={`mapbox ${full ? 'full' : ''}`} aria-label={t('Karte')}>
      {apple ? <AppleMap /> : <LazyMap />}
      {!apple && <button class={`chip float ${bikes.value ? 'on' : ''}`} aria-pressed={bikes.value} onClick={() => { bikes.value = !bikes.value; }}>MOBIbike</button>}
    </section>
  );
}
