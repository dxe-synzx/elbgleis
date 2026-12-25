import type { Weights } from './rank';
import { PRESETS } from './rank';

export interface Intent { from?: string; to?: string; via?: string; time?: number; arrive: boolean; preset?: keyof typeof PRESETS & string; last?: boolean }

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
const MONTHS = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const NUM: Record<string, number> = { eins: 1, ein: 1, zwei: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, 'zwölf': 12, zwanzig: 20 };
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s);
const N = `\\d{1,2}|${Object.keys(NUM).join('|')}`;
// \b kennt keine Umlaute: „übermorgen“ und „fünf“ brauchen eigene Wortgrenzen.
const A = '(?<![\\wäöüß])', Z = '(?![\\wäöüß])';
/** „halb 9“, „Viertel nach acht“, „5 vor 8“, „zehn nach halb 7“ */
const SPOKEN = new RegExp(`${A}(?:(?:(viertel|5|10|20|25|fünf|zehn|zwanzig)(?: min\\w*)? (vor|nach) )(halb )?|(halb|dreiviertel) )(${N})${Z}(?![:.]\\d)`, 'i');
/** „3.1.“, „24.12.2026“, „am 24.12“, „3. Januar“, aber nicht die Haltestelle „Straße des 8. Mai“ und nicht die Uhrzeit „18.30“. */
const DATE = new RegExp(`(?<![\\d:.]|des )(\\d{1,2})\\. ?(?:(\\d{1,2})\\.(\\d{4}|\\d{2}(?![\\d:.]| uhr))?(?!\\d)|(?<=${A}am \\d{1,2}\\.)(\\d{1,2})(?![\\d:.]| uhr)|(${MONTHS.join('|')})${Z}(?: (\\d{4}))?)`, 'i');

function parseTime(text: string, now: number): number | undefined {
  const has = (words: string) => new RegExp(`${A}(?:${words})${Z}`, 'i').test(text);
  const rel = new RegExp(`${A}in (?:(anderthalb|eineinhalb|einer (?:drei)?viertel|einer halben) ?stunden?|(einer|${N}) (?:min\\w*|(stunden?))|(\\d{2,3}) min)`, 'i').exec(text);
  if (rel) {
    const word = rel[1]?.toLowerCase();
    const n = word ? (word.endsWith('halb') ? 90 : word.endsWith('halben') ? 30 : word.includes('drei') ? 45 : 15) : rel[4] ? +rel[4] : (rel[2].toLowerCase() === 'einer' ? 1 : num(rel[2])) * (rel[3] ? 60 : 1);
    return now + n * 60000;
  }
  const d = new Date(now), date = DATE.exec(text), today = has('heute'), night = has('nachts?');
  const weekday = DAYS.findIndex((x) => new RegExp(`${A}${x}`, 'i').test(text));
  let dayGiven = true;
  if (date) {
    const month = date[5] ? MONTHS.indexOf(date[5].toLowerCase()) : +(date[2] ?? date[4]) - 1, year = +(date[3] ?? date[6] ?? 0);
    d.setFullYear(year ? year % 100 + 2000 : d.getFullYear(), month, +date[1]);
    if (d.getMonth() !== month || d.getDate() !== +date[1]) return;
    if (!year && d.getTime() < now) d.setFullYear(d.getFullYear() + 1);
  } else if (has('übermorgen')) d.setDate(d.getDate() + 2);
  else if (has('morgen') && !has('(?:heute|jeden|guten) morgen')) d.setDate(d.getDate() + 1);
  else if (weekday >= 0) d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || (has('(?:nächst|kommend)\\w*') ? 7 : 0)));
  else dayGiven = today;

  const rest = text.replace(DATE, ' ');
  const clock = /\b(\d{1,2})[:.](\d{2})\b(?!\.)/.exec(rest), spoken = SPOKEN.exec(rest);
  const full = new RegExp(`${A}(?:(?:um|gegen|bis|ab) (${N})(?: uhr(?: (\\d{2}))?)?|(${N}) uhr(?: (\\d{2}))?)${Z}`, 'i').exec(rest);
  const part = has('nachmittags?') ? 15 : has('mittags?') ? 12 : has('(?<!guten )abends?') ? 18 : night ? 23 : 0;
  let h: number, m = 0;
  if (clock) { h = +clock[1]; m = +clock[2]; }
  else if (spoken) {
    h = num(spoken[5]);
    const shift = spoken[1] ? (/viertel/i.test(spoken[1]) ? 15 : num(spoken[1])) * (/vor/i.test(spoken[2]) ? -1 : 1) : /drei/i.test(spoken[4]) ? -15 : 0;
    m = shift - (spoken[3] || /halb/i.test(spoken[4] ?? '') ? 30 : 0);
  } else if (full) { h = num(full[1] ?? full[3]); m = +(full[2] ?? full[4] ?? 0); }
  else if (has('mitternacht')) h = 24;
  else {
    // Nur ein Tag oder eine Tageszeit: ein üblicher Anfang. Ist er heute schon vorbei, gilt „jetzt“.
    if (!part && (!dayGiven || today)) return;
    d.setHours(part || 8, 0, 0, 0);
    if (d.getTime() > now) return d.getTime();
    if (weekday >= 0 && !date) return d.setDate(d.getDate() + 7);
    return;
  }
  if (h > 24 || m > 59) return;
  if (h < 12 && (part === 15 || part === 18 || (part === 12 && h < 4) || (night && h > 7))) h += 12;
  d.setHours(h, m, 0, 0);
  if (d.getTime() < now - 5 * 60000 && !date) {
    // „um 8“ am Nachmittag meint 20 Uhr, sonst den nächsten Tag.
    if ((!dayGiven || today) && h <= 9 && !clock && !night && !has('früh|vormittags?') && d.getTime() + 12 * 3600000 > now) d.setTime(d.getTime() + 12 * 3600000);
    else if (!dayGiven || (today && night)) d.setDate(d.getDate() + 1);
    else if (weekday >= 0) d.setDate(d.getDate() + 7);
  }
  return d.getTime();
}

const WISH = 'barrierefrei|stufenlos|günstig|billig|bequem|schnell|direkt|pünktlich|zuverlässig|trocken|bei (?:regen|schnee|schlechtem)';
const STOP = `(?=\\s+(?:um|gegen|bis|ab|in (?:\\d+|einer|anderthalb|eineinhalb|${N})|morgen|übermorgen|heute|(?:(?:am|nächsten|kommenden|diesen) )?(?:${DAYS.join('|')})|am (?:abend|nachmittag|mittag|vormittag)|abends|nachmittags|mittags|nachts|${WISH}|mit|ohne|möglichst|spätestens|und|wenn|aber|von|vom|über|nach|zum|zur|zu erreichen|erreichen|fahren|komme|kommen|(?:${N}) uhr)${Z}|\\s+\\d{1,2}[:.]\\d{2}|[?!,.]*\\s*$|[?!,])`;
const clean = (s?: string) => s?.replace(/^(der|die|das|dem|den)\s+/i, '').trim() || undefined;

const EN_NUM = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const EN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const H = '(\\d{1,2})', MON = `(${EN_MONTHS.join('|')})`;
const half = (h: string, part: string) => (+h % 12) + (part.toLowerCase().startsWith('p') ? 12 : 0);
/** Englische Wendungen und ihr deutsches Gegenstück; die Reihenfolge zählt. */
const ENGLISH: [RegExp, string | ((...m: string[]) => string)][] = [
  [new RegExp(`\\b(${EN_NUM.join('|')})\\b(?= (?:o'?clock|am|pm|min|hour|past|to )|$|[?!,.])|(?<=\\b(?:at|by|past|to|around|in) )(${EN_NUM.join('|')})\\b`, 'gi'), (w) => String(EN_NUM.indexOf(w.toLowerCase()) + 1)],
  // „8 pm“, „8:30 a.m.“
  [new RegExp(`\\b${H}(?:[:.](\\d{2}))? ?([ap])\\.?m\\b\\.?`, 'gi'), (_, h, m, p) => `${half(h, p)}:${m ?? '00'}`],
  [new RegExp(`\\bhalf past ${H}\\b`, 'gi'), (_, h) => `halb ${(+h % 12) + 1}`],
  [new RegExp(`\\b(?:a )?(quarter|5|10|20|25) (past|to) ${H}\\b`, 'gi'), (_, n, way, h) => `${/quarter/i.test(n) ? 'viertel' : n} ${/past/i.test(way) ? 'nach' : 'vor'} ${h}`],
  [/ ?\bo'?clock\b/gi, ' uhr'],
  [/\bin half an hour\b/gi, 'in einer halben stunde'], [/\bin an hour\b/gi, 'in einer stunde'], [/\bin an hour and a half\b/gi, 'in anderthalb stunden'],
  [/\bin (\d+) hours?\b/gi, 'in $1 stunden'], [/\bin (\d+) min\w*/gi, 'in $1 minuten'],
  [/\b(?:the )?day after tomorrow\b/gi, 'übermorgen'], [/\btomorrow\b/gi, 'morgen'], [/\btonight\b/gi, 'heute abend'], [/\btoday\b/gi, 'heute'], [/\b(?:right )?now\b/gi, ' '],
  [/\b(?:(?:in the|this) )?morning\b/gi, 'früh'], [/\b(?:(?:in the|this) )?afternoon\b/gi, 'nachmittag'], [/\b(?:(?:in the|this) )?evening\b/gi, 'abend'], [/\bat night\b/gi, 'nachts'],
  [/\b(?:at )?(?:noon|midday)\b/gi, 'um 12:00'], [/\b(?:at )?midnight\b/gi, 'um mitternacht'],
  [new RegExp(`\\b(?:on )?(next )?(${EN_DAYS.join('|')})\\b`, 'gi'), (_, next, d) => `${next ? 'nächsten' : 'am'} ${DAYS[EN_DAYS.indexOf(d.toLowerCase())]}`],
  [new RegExp(`\\b(?:on )?(?:the )?${H}(?:st|nd|rd|th)? (?:of )?${MON}\\b`, 'gi'), (_, d, m) => `am ${d}. ${MONTHS[EN_MONTHS.indexOf(m.toLowerCase())]}`],
  [new RegExp(`\\b(?:on )?${MON} (?:the )?${H}(?:st|nd|rd|th)?\\b(?!:)`, 'gi'), (_, m, d) => `am ${d}. ${MONTHS[EN_MONTHS.indexOf(m.toLowerCase())]}`],
  [/\blast (tram|bus|train|connection|ride)\b/gi, 'letzte bahn'],
  [/\b(?:few(?:er|est)? changes|no changes|without changing|direct(?:ly)?)\b/gi, 'ohne umsteigen'], [/\b(?:step[- ]free|(?:with a |by )?(?:wheelchair|stroller|pram))\b/gi, 'barrierefrei'],
  // „I need to be at the zoo by 9“: Der Ort ist das Ziel, die Zeit die Ankunft.
  [/\b(?:to )?be (?:at|in) (?:the )?(.+?)(?= (?:at|by|um|am|morgen|übermorgen|heute|viertel|halb)\b|[?!.]*$)(.*)$/gi, (_, place, rest) => `${rest} am ${place} sein`],
  [/\b(?:need|have|want|like|going|got|trying) to (?:get|go|travel|come|be|arrive)?\b/gi, ' '],
  [/\bby (?=\d|um|viertel|halb)/gi, 'spätestens um '], [/\b(?:at|around|after) (?=\d|viertel|halb)/gi, 'um '],
  [/\bfrom home\b/gi, 'von zu hause'], [/\bfrom work\b/gi, 'von der arbeit'], [/\bto work\b/gi, 'zur arbeit'], [/\b(?:to |go |get )?(?:back )?home\b/gi, 'nach hause'],
  [/\bvia (?:the )?/gi, 'über '], [/\bfrom (?:the )?/gi, 'von '], [/\bto (?:the )?/gi, 'nach '],
  [/\b(?:main|central) (?:train )?station\b/gi, 'Hauptbahnhof'], [/\bairport\b/gi, 'Flughafen'], [/\bplease\b/gi, ' '],
];
/** Übersetzt englische Sätze in die deutsche Form, die der Rest versteht. Deutsche Sätze und Ortsnamen bleiben, wie sie sind. */
function german(text: string): string {
  if (!/\b(to|from|home|last (tram|bus|train)|be (at|in)|tomorrow|tonight)\b/i.test(text) || /(?<![\wäöüß])(nach|zum|zur|von|vom|um|ab|bis|ich|wie|über|morgen|übermorgen|heute)(?![\wäöüß])/i.test(text)) return text;
  return ENGLISH.reduce((s, [re, to]) => s.replace(re, to as string), text.trim()).replace(/\s+/g, ' ').trim();
}

/** Versteht deutsche und englische Alltagssätze lokal auf dem Gerät: ohne KI-Dienst und ohne dass die Anfrage es verlässt. */
export function parseIntent(text: string, now = Date.now()): Intent {
  const s = ` ${german(text).trim()} `;
  // „Viertel nach acht“ ist kein Ziel „acht“: Zeitangaben für die Ortssuche durch einfache ersetzen.
  const p = s.replace(DATE, ' heute ').replace(SPOKEN, ' um 8 ').replace(/\s+/g, ' ').replace(/ am heute /i, ' heute ');
  const home = /\b(nach hause|heim(wärts)?|nachhause|zu ?hause (sein|ankommen))\b/i.test(p), work = /\b(zur arbeit|ins büro|(auf arbeit|im büro) sein)\b/i.test(p);
  // „um 9 am Hauptbahnhof sein“: Der Ort vor „sein“ ist das Ziel, die Zeit die Ankunft.
  const there = clean(new RegExp(`.*\\s(?:am|im|in|an der|in der|auf dem|beim)\\s+(.+?)\\s+(?:sein|ankommen)${Z}`, 'i').exec(p)?.[1]);
  const to = home ? '@home' : work ? '@work'
    : clean(new RegExp(`\\s(?:zum|zur|nach|ins|in die|bis zum|bis zur|zu)\\s+(?!hause\\b|erreichen\\b|fuß)(.+?)${STOP}`, 'i').exec(p)?.[1]) ?? there;
  const rawFrom = clean(new RegExp(`\\s(?:von|vom|ab)\\s+(?!hier\\b|um\\b|heute\\b|morgen\\b|(?:${N})${Z})(.+?)${STOP}`, 'i').exec(p)?.[1]);
  const from = rawFrom && /^zu ?hause$/i.test(rawFrom) ? '@home' : rawFrom && /^(der )?arbeit$/i.test(rawFrom) ? '@work' : rawFrom;
  const via = clean(new RegExp(`\\süber\\s+(.+?)${STOP}`, 'i').exec(p)?.[1]);
  const last = /\bletzte[rn]? (bahn|bus|verbindung|zug|fahrt)\b/i.test(s);
  // Ortsnamen sind keine Wünsche: „Schneeberg“ heißt nicht Schnee, „Heiligenborn“ nicht eilig.
  const wish = [to, rawFrom, via].reduce<string>((x, place) => (place ? x.replace(place, ' ') : x), p);
  return {
    to, from, via, last, time: parseTime(s, now),
    arrive: (!!there && to === there) || /\b(termin|ankomm\w*|ankunft|erreichen|da sein|dort sein|(hause|arbeit|büro) sein|spätestens|bis (um )?(\d+|halb|viertel)|losgehen|losmuss)\b/i.test(s),
    preset: PREFS.find(([re]) => re.test(wish))?.[1],
  };
}

/** Ziel und Zeit in einem Satz, z. B. „morgen um 8 zum Hauptbahnhof“. Ortsvorschläge würden die Zeit verlieren. */
export const timed = (text: string) => { const i = parseIntent(text); return !!i.to && !!i.time; };
export const isSentence = (text: string) => /\s/.test(text.trim()) && (timed(text) || SENTENCE.test(text) || (german(text) !== text && !!parseIntent(text).to));
const SENTENCE = /\b(wie|wann|ich|zeig\w*|welche\w*|möglichst|meine?|von .+ (nach|zu[mr]?)|nach hause|zur arbeit|letzte\w*)\b|^\s*(nach|zu[mr]?|ab|von)\s/i;
export type { Weights };
