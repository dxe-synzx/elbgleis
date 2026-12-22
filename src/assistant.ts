import type { Weights } from './rank';
import { PRESETS } from './rank';

export interface Intent { from?: string; to?: string; time?: number; arrive: boolean; preset?: keyof typeof PRESETS & string; last?: boolean }

const PREFS: [RegExp, string][] = [
  [/(wenig|kaum|nicht (viel|weit)|ohne).{0,12}(lauf|geh|fu(ß|ss)weg)|kurze[rn]? fu(ß|ss)weg|less walking/i, 'Wenig laufen'],
  [/(wenig|ohne|nicht|kein).{0,14}umst(ei|ie)g|direkt(verbindung)?\b/i, 'Wenig umsteigen'],
  [/zuverl(ä|ae)ssig|sicherste|p(ü|ue)nktlich|reliable/i, 'Zuverlässig'],
  [/barrierefrei|rollstuhl|stufenlos|kinderwagen|wheelchair/i, 'Barrierefrei'],
  [/g(ü|ue)nstig|billig|cheap/i, 'Günstig'],
  [/bequem|komfort|sitzplatz|comfort/i, 'Bequem'],
  [/regen|regnet|schnee|trocken|wetter/i, 'Schlechtes Wetter'],
  [/schnell|eilig|fast(est)?\b/i, 'Schnell'],
];
const DAYS = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
const NUM: Record<string, number> = { eins: 1, ein: 1, zwei: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, 'zwölf': 12 };
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s);
const N = `\\d{1,2}|${Object.keys(NUM).join('|')}`;

function parseTime(text: string, now: number): number | undefined {
  const rel = new RegExp(`\\bin (?:(einer halben) stunde|(einer|${N}) (?:min\\w*|(stunden?))|(\\d{2,3}) min)`, 'i').exec(text);
  if (rel) {
    const n = rel[1] ? 30 : rel[4] ? +rel[4] : (rel[2].toLowerCase() === 'einer' ? 1 : num(rel[2])) * (rel[3] ? 60 : 1);
    return now + n * 60000;
  }
  const d = new Date(now);
  let dayGiven = true;
  const weekday = DAYS.findIndex((x) => new RegExp(`\\b${x}`, 'i').test(text));
  if (/\bübermorgen\b/i.test(text)) d.setDate(d.getDate() + 2);
  else if (/\bmorgen\b(?! früh um diese)/i.test(text) && !/\b(heute|jeden) morgen\b/i.test(text)) d.setDate(d.getDate() + 1);
  else if (weekday >= 0) d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
  else dayGiven = /\bheute\b/i.test(text);

  const clock = /\b(\d{1,2})[:.](\d{2})\b(?!\.)/.exec(text);
  const half = new RegExp(`\\b(halb|viertel nach|viertel vor|dreiviertel) (${N})\\b`, 'i').exec(text);
  const full = new RegExp(`\\b(?:(?:um|gegen|bis|ab) (${N})(?: uhr(?: (\\d{2}))?)?|(${N}) uhr(?: (\\d{2}))?)(?![\\wäöüß])`, 'i').exec(text);
  let h: number, m = 0;
  if (clock) { h = +clock[1]; m = +clock[2]; }
  else if (half) {
    h = num(half[2]);
    const word = half[1].toLowerCase();
    if (word === 'halb') { h -= 1; m = 30; } else if (word === 'viertel nach') m = 15; else { h -= 1; m = 45; }
  } else if (full) { h = num(full[1] ?? full[3]); m = +(full[2] ?? full[4] ?? 0); }
  else {
    if (!dayGiven || /\bheute\b/i.test(text)) return;
    d.setHours(8, 0, 0, 0);
    return d.getTime();
  }
  if (h > 24 || m > 59) return;
  if (h < 12 && /\b(abends?|nachmittags?|heute abend)\b/i.test(text)) h += 12;
  d.setHours(h, m, 0, 0);
  if (!dayGiven && d.getTime() < now - 5 * 60000) {
    // „um 8“ am Nachmittag meint 20 Uhr, sonst den nächsten Tag.
    if (h <= 9 && !clock && d.getTime() + 12 * 3600000 > now) d.setTime(d.getTime() + 12 * 3600000);
    else d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

const STOP = `(?=\\s+(?:um|gegen|bis|ab|in \\d|in einer|morgen|übermorgen|heute|am (?:${DAYS.join('|')})|mit|ohne|möglichst|und|wenn|aber|von|vom|nach|zum|zur|zu erreichen|erreichen|fahren|komme|kommen|${N} uhr)\\b|\\s+\\d{1,2}[:.]\\d{2}|[?!,.]*\\s*$|[?!,])`;
const clean = (s?: string) => s?.replace(/^(der|die|das|dem|den)\s+/i, '').trim() || undefined;

/** Versteht deutsche Alltagssätze lokal auf dem Gerät: ohne KI-Dienst und ohne dass die Anfrage es verlässt. */
export function parseIntent(text: string, now = Date.now()): Intent {
  const s = ` ${text.trim()} `;
  const home = /\b(nach hause|heim(wärts)?|nachhause)\b/i.test(s), work = /\b(zur arbeit|ins büro)\b/i.test(s);
  const to = home ? '@home' : work ? '@work'
    : clean(new RegExp(`\\s(?:zum|zur|nach|ins|in die|bis zum|bis zur|zu)\\s+(?!hause\\b|erreichen\\b|fuß)(.+?)${STOP}`, 'i').exec(s)?.[1]);
  const rawFrom = clean(new RegExp(`\\s(?:von|vom|ab)\\s+(?!hier\\b|${N}\\b)(.+?)${STOP}`, 'i').exec(s)?.[1]);
  const from = rawFrom && /^zu ?hause$/i.test(rawFrom) ? '@home' : rawFrom && /^(der )?arbeit$/i.test(rawFrom) ? '@work' : rawFrom;
  const last = /\bletzte[rn]? (bahn|bus|verbindung|zug|fahrt)\b/i.test(s);
  return {
    to, from, last, time: parseTime(s, now),
    arrive: /\b(termin|ankomm\w*|ankunft|erreichen|da sein|dort sein|spätestens|bis (um )?(\d+|halb|viertel)|losgehen|losmuss)\b/i.test(s),
    preset: PREFS.find(([re]) => re.test(s))?.[1],
  };
}

/** Ziel und Zeit in einem Satz, z. B. „morgen um 8 zum Hauptbahnhof“. Ortsvorschläge würden die Zeit verlieren. */
export const timed = (text: string) => { const i = parseIntent(text); return !!i.to && !!i.time; };
export const isSentence = (text: string) => /\s/.test(text.trim()) && (timed(text) || /\b(wie|wann|ich|zeig\w*|welche\w*|möglichst|meine?|von .+ (nach|zu[mr]?)|nach hause|zur arbeit|letzte\w*)\b|^\s*(nach|zu[mr]?|ab|von)\s/i.test(text));
export type { Weights };
