import { effect, signal } from '@preact/signals';
import type { FeatureCollection } from 'geojson';
import { GeoJSONSource, LngLatBounds, Map as GLMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'preact/hooks';
import { AppleMap, appleMap } from './applemap';
import { allStops, bikeStations } from './extras';
import type { LngLat } from './geo';
import { t } from './i18n';
import type { Mode } from './provider';
import { go, position, settings, view } from './state';

setWorkerUrl(workerUrl);

export interface MapLine { path: LngLat[]; mode: Mode }
export interface MapPoint { pos: LngLat; label: string; kind: 'vehicle' | 'end' | 'person'; mode?: Mode }
/** Was die aktuelle Ansicht zeigt. `fit` rückt den Ausschnitt nur zurecht, wenn sich der Schlüssel ändert. */
export const scene = signal<{ lines: MapLine[]; points: MapPoint[]; fit?: string }>({ lines: [], points: [] });
export const bikes = signal(false);
export const dark = () => settings.value.theme === 'dark' || (settings.value.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
type Box = [number, number, number, number];
export let bounds = (): Box => [13.6, 51, 13.85, 51.1];
export const setBounds = (b: Box) => { bounds = () => b; };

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
const none: FeatureCollection = { type: 'FeatureCollection', features: [] };
const point = (pos: LngLat, properties: object) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: pos }, properties });

function GlMap() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let map: GLMap;
    const styleUrl = () => `https://tiles.openfreemap.org/styles/${settings.value.mapStyle === 'auto' ? (dark() ? 'dark' : 'positron') : settings.value.mapStyle}`;
    try {
      map = new GLMap({ container: box.current!, style: styleUrl(), center: [13.738, 51.05], zoom: 12.5, attributionControl: { compact: true } });
    } catch (e) {
      box.current!.textContent = t('Die Karte wird auf diesem Gerät nicht unterstützt.');
      console.error(e);
      return;
    }
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    bounds = () => { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; };
    let ready = false, markers: Marker[] = [], me: Marker | undefined, fitted: string | undefined, current = styleUrl();

    const setup = async () => {
      for (const id of ['lines', 'stops', 'bikes']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: none });
      const text = { 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.1] as [number, number], 'text-anchor': 'top' as const, 'text-optional': true };
      const halo = { 'text-color': css('--ink'), 'text-halo-color': css('--bg'), 'text-halo-width': 1.6 };
      if (!map.getLayer('stops')) {
        map.addLayer({ id: 'casing', type: 'line', source: 'lines', filter: ['!=', ['get', 'mode'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': css('--bg'), 'line-width': 9 } });
        map.addLayer({ id: 'lines', type: 'line', source: 'lines', filter: ['!=', ['get', 'mode'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
        map.addLayer({ id: 'walk', type: 'line', source: 'lines', filter: ['==', ['get', 'mode'], 'walk'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-dasharray': [0.1, 2] } });
        map.addLayer({ id: 'stops', type: 'circle', source: 'stops', minzoom: 12, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 7], 'circle-color': css('--bg'), 'circle-stroke-color': css('--accent'), 'circle-stroke-width': 2 } });
        map.addLayer({ id: 'stop-names', type: 'symbol', source: 'stops', minzoom: 14.2, layout: { 'text-field': ['get', 'name'], ...text }, paint: halo });
        map.addLayer({ id: 'bikes', type: 'circle', source: 'bikes', paint: { 'circle-radius': 9, 'circle-color': ['case', ['>', ['get', 'bikes'], 0], css('--good'), css('--muted')] } });
        map.addLayer({ id: 'bike-count', type: 'symbol', source: 'bikes', layout: { 'text-field': ['to-string', ['get', 'bikes']], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-allow-overlap': true }, paint: { 'text-color': css('--bg') } });
      }
      ready = true;
      draw();
      const stops = await allStops().catch(() => []);
      (map.getSource('stops') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: stops.map((s) => point(s.pos, { id: s.id, name: s.name, city: s.city, lines: s.lines })) });
      void drawBikes();
    };
    const drawBikes = async () => {
      if (!ready) return;
      const list = bikes.peek() ? await bikeStations().catch(() => []) : [];
      (map.getSource('bikes') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: list.map((b) => point(b.pos, { name: b.name, bikes: b.bikes, url: b.url })) });
    };
    const draw = () => {
      const { lines, points, fit } = scene.peek();
      if (!ready) return;
      (map.getSource('lines') as GeoJSONSource).setData({ type: 'FeatureCollection', features: lines.filter((l) => l.path.length > 1).map((l) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.path }, properties: { mode: l.mode, color: css(`--m-${l.mode}`) } })) });
      markers.forEach((m) => m.remove());
      markers = points.map((p) => {
        const el = document.createElement('div');
        el.className = `marker ${p.kind} ${p.mode ? `m-${p.mode}` : ''}`;
        el.textContent = p.label;
        return new Marker({ element: el, anchor: p.kind === 'end' ? 'bottom' : 'center' }).setLngLat(p.pos).addTo(map);
      });
      const all = [...lines.flatMap((l) => l.path), ...points.map((p) => p.pos)];
      if (fit && fit !== fitted && all.length && box.current!.clientWidth) {
        fitted = fit;
        map.fitBounds(all.reduce((b, p) => b.extend(p), new LngLatBounds(all[0], all[0])), { padding: Math.min(60, box.current!.clientHeight / 6), maxZoom: 16, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700 });
      }
      if (!fit) fitted = undefined;
    };
    // Ohne Netz beim Start käme die Karte sonst nie zurück.
    let retry: ReturnType<typeof setTimeout> | undefined;
    map.on('error', () => { if (!ready && !retry) retry = setTimeout(() => { retry = undefined; if (!ready) map.setStyle(styleUrl()); }, 5000); });
    map.on('style.load', () => void setup());
    map.on('click', 'stops', (e) => {
      const f = e.features?.[0];
      if (f) go({ tab: 'stop', stop: { ...(f.properties as { id: string; name: string; city: string; lines: string }), kind: 'stop', pos: (f.geometry as any).coordinates } });
    });
    for (const id of ['stops', 'bikes']) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    }
    map.on('click', 'bikes', (e) => { const url = e.features?.[0].properties.url; if (url) window.open(url, '_blank', 'noopener'); });
    const stop = [
      effect(() => { scene.value; draw(); }),
      effect(() => { bikes.value; void drawBikes(); }),
      effect(() => { settings.value; const next = styleUrl(); if (next !== current) { current = next; ready = false; map.setStyle(next); } }),
      effect(() => {
        if (!position.value) return;
        if (!me) { const el = document.createElement('div'); el.className = 'marker me'; me = new Marker({ element: el }).setLngLat(position.value).addTo(map); } else me.setLngLat(position.value);
      }),
    ];
    // Auf dem Handy ist die Karte zeitweise ausgeblendet und muss danach neu messen.
    const ro = new ResizeObserver(() => { map.resize(); draw(); });
    ro.observe(box.current!);
    (window as any).__map = map;
    return () => { stop.forEach((s) => s()); ro.disconnect(); clearTimeout(retry); map.remove(); };
  }, []);
  return <div ref={box} class="map" />;
}

export function MapView() {
  const full = view.value.tab === 'map', apple = appleMap();
  return (
    <section class={`mapbox ${full ? 'full' : ''}`} aria-label={t('Karte')}>
      {apple ? <AppleMap /> : <GlMap />}
      {!apple && <button class={`chip float ${bikes.value ? 'on' : ''}`} aria-pressed={bikes.value} onClick={() => { bikes.value = !bikes.value; }}>MOBIbike</button>}
    </section>
  );
}
