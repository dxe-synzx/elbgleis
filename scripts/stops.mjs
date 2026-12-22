// Erzeugt public/stops.json aus dem offenen Haltestellenverzeichnis des VVO (kein CORS, daher beim Build).
import { writeFileSync } from 'node:fs';
const res = await fetch('https://www.vvo-online.de/open_data/VVO_STOPS.JSON');
if (!res.ok) throw new Error(`VVO_STOPS: HTTP ${res.status}`);
const stops = (await res.json())
  .filter((s) => s.id && +s.x && +s.y)
  .map((s) => [s.id, s.name, s.place, +(+s.y).toFixed(5), +(+s.x).toFixed(5), [...new Set(s.Lines.map((l) => l.LineNr))].join(' ')]);
if (stops.length < 3000) throw new Error(`Nur ${stops.length} Haltestellen, Datei bleibt unverändert`);
writeFileSync(new URL('../public/stops.json', import.meta.url), JSON.stringify(stops));
console.log(stops.length, 'Haltestellen');
