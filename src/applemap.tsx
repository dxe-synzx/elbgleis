import { effect } from '@preact/signals';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { useEffect, useRef } from 'preact/hooks';
import { allStops, bikeStations } from './extras';
import { bikes, css, dark, scene, setBounds } from './map';
import { go, position, settings } from './state';

// Inhalte gehen als JSON-Text hinüber, damit Swift sie mit festen Typen liest.
const json = (x: unknown) => ({ json: JSON.stringify(x) });
interface Bridge {
  place(o: { json: string }): Promise<void>; draw(o: { json: string }): Promise<void>; stops(o: { json: string }): Promise<void>;
  addListener(name: 'tap', fn: (e: { kind: 'stop' | 'bike'; value: string }) => void): Promise<PluginListenerHandle>;
  addListener(name: 'moved', fn: (e: { bounds: [number, number, number, number] }) => void): Promise<PluginListenerHandle>;
  addListener(name: 'bikes', fn: () => void): Promise<PluginListenerHandle>;
}
const native = registerPlugin<Bridge>('AppleMap');
export const ios = Capacitor.getPlatform() === 'ios';
export const appleMap = () => ios && settings.value.mapStyle === 'auto';

export function AppleMap() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!, fail = (e: unknown) => console.error('Apple-Karte', e);
    const place = () => { const r = el.getBoundingClientRect(); native.place(json({ x: r.x, y: r.y, width: r.width, height: r.height, round: parseFloat(getComputedStyle(el.parentElement!).borderBottomLeftRadius) || 0 })).catch(fail); };
    const ro = new ResizeObserver(place);
    ro.observe(el);
    ro.observe(document.body);
    let list: Awaited<ReturnType<typeof allStops>> = [];
    void allStops().then((l) => { list = l; return native.stops(json(l.map(({ id, name, pos }) => ({ id, name, pos })))); }).catch(fail);
    const handles = [
      native.addListener('tap', ({ kind, value }) => {
        const s = list.find((x) => x.id === value);
        if (kind === 'bike') window.open(value, '_blank', 'noopener');
        else if (s) go({ tab: 'stop', stop: { id: s.id, name: s.name, city: s.city, kind: 'stop', pos: s.pos } });
      }),
      native.addListener('bikes', () => { bikes.value = !bikes.value; }),
      native.addListener('moved', ({ bounds }) => setBounds(() => bounds)),
    ];
    const stop = effect(() => {
      const { lines, points, fit } = scene.value, on = bikes.value, me = !!position.value, isDark = dark();
      const draw = (stations: Awaited<ReturnType<typeof bikeStations>>) => native.draw(json({
        lines: lines.filter((l) => l.path.length > 1).map((l) => ({ path: l.path, color: css(`--m-${l.mode}`), walk: l.mode === 'walk' })),
        points: points.map((p) => ({ pos: p.pos, label: p.label, kind: p.kind, color: p.mode ? css(`--m-${p.mode}`) : p.kind === 'person' ? '#14733b' : '#10202b' })),
        bikes: stations.map(({ pos, name, url, bikes }) => ({ pos, name, url: url ?? '', bikes })),
        fit, me, dark: isDark, bikesOn: on, accent: settings.value.accent,
      })).catch(fail);
      if (!on) void draw([]);
      else void bikeStations().catch(() => []).then((s) => { if (bikes.peek() && scene.peek().lines === lines) return draw(s); });
    });
    return () => { stop(); ro.disconnect(); handles.forEach((h) => void h.then((x) => x.remove())); native.place(json({ x: 0, y: 0, width: 0, height: 0, round: 0 })).catch(fail); };
  }, []);
  return <div ref={box} class="map" />;
}
