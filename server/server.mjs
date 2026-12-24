// Elbgleis-Server: liefert die Web-App aus, speichert Ende-zu-Ende-verschlüsselte Blobs und verschickt Push.
// Er kennt weder Konten noch Klartext: Raum-ID und Zugriffstoken leitet das Gerät aus einem Geheimnis ab.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as webpush from 'web-push';

const ID = /^[\w-]{8,64}$/, DAY = 86400000, MAX_BODY = 96 * 1024, MAX_DATA = 64 * 1024, MAX_ROOM = 128 * 1024, MAX_BYTES = 2 * 1024 ** 3;
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' };
const sha = (s) => createHash('sha256').update(s).digest();
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export function createApp({ file = ':memory:', push = webpush, fetchChanges = loadChanges, now = Date.now, trustProxy = process.env.TRUST_PROXY === '1', max = 10000, perDay = 100 } = {}) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS room(id TEXT PRIMARY KEY, token BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS entry(room TEXT NOT NULL REFERENCES room(id) ON DELETE CASCADE, member TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(room, member));
    CREATE TABLE IF NOT EXISTS sub(id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, lines TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS alarm(sub TEXT NOT NULL REFERENCES sub(id) ON DELETE CASCADE, at INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS vapid(pub TEXT NOT NULL, priv TEXT NOT NULL);`);
  const q = (sql) => db.prepare(sql);
  // Datenbanken aus Version 0.2.0 kennen diese Spalte noch nicht.
  if (!q("SELECT 1 FROM pragma_table_info('sub') WHERE name='updated'").get()) { db.exec('ALTER TABLE sub ADD COLUMN updated INTEGER NOT NULL DEFAULT 0'); q('UPDATE sub SET updated=?').run(now()); }
  db.exec(`PRAGMA max_page_count=${Math.floor(MAX_BYTES / q('PRAGMA page_size').get().page_size)}`);
  if (!q('SELECT 1 FROM vapid').get()) {
    const k = webpush.generateVAPIDKeys();
    q('INSERT INTO vapid VALUES(?,?)').run(k.publicKey, k.privateKey);
  }
  const vapid = q('SELECT * FROM vapid').get();
  const subject = process.env.VAPID_SUBJECT; // mailto: oder https:-Adresse des Betreibers, von Push-Diensten verlangt

  // shortcut: Zähler im Arbeitsspeicher, bei mehreren Server-Instanzen in einen gemeinsamen Speicher verlegen
  const hits = new Map(), created = new Map();
  function limit(map, key, most) {
    const n = (map.get(key) ?? 0) + 1;
    map.set(key, n);
    if (n > most) throw new HttpError(429, 'Zu viele Anfragen');
  }

  let warned = false;
  function client(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded && !trustProxy && !warned) { warned = true; console.warn('Anfragen kommen über einen Proxy. Ohne TRUST_PROXY=1 teilen sich alle Nutzer dasselbe Anfragelimit.'); }
    // Den letzten Eintrag hat der eigene Proxy angehängt, alles davor kann der Absender erfinden.
    return network((trustProxy && forwarded?.split(',').at(-1).trim()) || req.socket.remoteAddress || '');
  }

  function checkSpace(table) {
    if (q(`SELECT count(*) n FROM ${table}`).get().n >= max) throw new HttpError(507, 'Der Server ist voll');
  }
  // Je Anschluss nur wenige neue Einträge am Tag, sonst belegt einer allein den ganzen Speicher. Was lange liegt, ist knapper.
  const limitShort = (from) => limit(created, from, perDay);
  const limitLong = (from) => limit(created, `lang ${from}`, perDay / 5);

  /** Kennungen mit „w-“ sind der Hash eines Schreibschlüssels: Ändern darf dort nur, wer ihn kennt. So braucht der Server ihn nie zu speichern. */
  function checkOwner(id, write) {
    if (id.startsWith('w-') && id !== `w-${sha(write ?? '').toString('base64url')}`) throw new HttpError(403, 'Kein Zugriff');
  }

  function openRoom(id, { 'x-token': token, 'x-write': write }, change) {
    if (!ID.test(id) || !ID.test(token ?? '')) throw new HttpError(400, 'Ungültiger Raum');
    if (change) checkOwner(id, write);
    const row = q('SELECT token FROM room WHERE id=?').get(id);
    if (row && !timingSafeEqual(row.token, sha(token))) throw new HttpError(403, 'Kein Zugriff');
    return !!row;
  }

  async function api(req, url, from) {
    const [, , kind, a, b] = url.pathname.split('/');
    if (kind === 'room') {
      if (req.method === 'GET') {
        if (!openRoom(a, req.headers, false)) return [];
        return q('SELECT member, data, updated FROM entry WHERE room=? AND expires>?').all(a, now());
      }
      if (req.method === 'PUT' && ID.test(b ?? '')) {
        const { data, ttl } = await body(req);
        if (typeof data !== 'string' || !(ttl > 0)) throw new HttpError(400, 'Daten fehlen');
        if (data.length > MAX_DATA) throw new HttpError(413, 'Zu groß');
        const known = openRoom(a, req.headers, true);
        checkOwner(b, req.headers['x-write']);
        const others = q('SELECT count(*) n, total(length(data)) size FROM entry WHERE room=? AND member<>?').get(a, b);
        if (others.n >= 20 || others.size + data.length > MAX_ROOM) throw new HttpError(409, 'Raum ist voll');
        // Fahrten und Kreise haben eine „w-“-Kennung und verfallen nach höchstens 7 Tagen. Lange liegen darf nur der Geräteabgleich.
        const brief = a.startsWith('w-') || b.startsWith('w-');
        if (!known) checkSpace('room');
        if (!brief && !q('SELECT 1 FROM entry WHERE room=? AND member=?').get(a, b)) limitLong(from);
        else if (!known) limitShort(from);
        if (!known) { q('INSERT INTO room(id, token) VALUES(?,?)').run(a, sha(req.headers['x-token'])); }
        q('INSERT INTO entry VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET data=excluded.data, updated=excluded.updated, expires=excluded.expires')
          .run(a, b, data, now(), now() + Math.min(ttl, (brief ? 7 : 365) * DAY));
        return { ok: true };
      }
      if (req.method === 'DELETE') {
        if (!openRoom(a, req.headers, true)) return { ok: true };
        if (b) { checkOwner(b, req.headers['x-write']); q('DELETE FROM entry WHERE room=? AND member=?').run(a, b); }
        else q("DELETE FROM entry WHERE room=? AND substr(member, 1, 2)<>'w-'").run(a);
        q('DELETE FROM room WHERE id=? AND id NOT IN (SELECT room FROM entry)').run(a);
        return { ok: true };
      }
    }
    if (kind === 'push') {
      if (req.method === 'GET') return { key: vapid.pub, enabled: !!subject };
      if (!ID.test(a ?? '')) throw new HttpError(400, 'Ungültige Kennung');
      if (req.method === 'PUT') {
        const { subscription, lines = [], alarms = [] } = await body(req);
        const { endpoint, keys } = subscription ?? {};
        if (!allowedPush(endpoint)) throw new HttpError(400, 'Unbekannter Push-Dienst');
        if (!Array.isArray(lines) || !Array.isArray(alarms) || lines.length > 50 || alarms.length > 20) throw new HttpError(400, 'Zu viele Einträge');
        if (!q('SELECT 1 FROM sub WHERE id=?').get(a)) { checkSpace('sub'); limitLong(from); }
        q('INSERT INTO sub(id, endpoint, lines, updated) VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET endpoint=excluded.endpoint, lines=excluded.lines, updated=excluded.updated').run(a, JSON.stringify({ endpoint, keys: { p256dh: short(keys?.p256dh, 200), auth: short(keys?.auth, 200) } }), JSON.stringify(lines.map((l) => short(l, 40))), now());
        q('DELETE FROM alarm WHERE sub=?').run(a);
        for (const x of alarms) if (x?.at > now() && x.at < now() + 2 * DAY) q('INSERT INTO alarm VALUES(?,?,?,?)').run(a, x.at, short(x.title, 200), short(x.body, 400));
        return { ok: true };
      }
      if (req.method === 'DELETE') { q('DELETE FROM sub WHERE id=?').run(a); return { ok: true }; }
    }
    throw new HttpError(404, 'Nicht gefunden');
  }

  async function send(sub, title, text) {
    if (!subject) return;
    try {
      await push.sendNotification(JSON.parse(sub.endpoint), JSON.stringify({ title, body: text }), { vapidDetails: { subject, publicKey: vapid.pub, privateKey: vapid.priv }, TTL: 600, urgency: 'high', timeout: 10000 });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) q('DELETE FROM sub WHERE id=?').run(sub.id);
      else console.error('Push fehlgeschlagen:', e.statusCode ?? e.message);
    }
  }

  let sending = false;
  async function sendAlarms() {
    if (sending) return;
    sending = true;
    try { await sendDue(); } finally { sending = false; }
  }

  async function sendDue() {
    q('DELETE FROM alarm WHERE at<=?').run(now() - 5 * 60000);
    // In kleinen Gruppen, damit viele gleichzeitige Alarme nicht auf einmal im Arbeitsspeicher liegen.
    for (;;) {
      const due = q('SELECT a.rowid AS n, a.title, a.body, s.id, s.endpoint FROM alarm a JOIN sub s ON s.id=a.sub WHERE a.at<=? LIMIT 20').all(now());
      if (!due.length) return;
      for (const x of due) q('DELETE FROM alarm WHERE rowid=?').run(x.n);
      await Promise.all(due.map((x) => send(x, x.title, x.body)));
    }
  }

  async function sendDisruptions() {
    const changes = await fetchChanges();
    const first = !q('SELECT 1 FROM seen').get();
    const fresh = changes.filter((c) => !q('SELECT 1 FROM seen WHERE id=?').get(c.id));
    for (const c of fresh) q('INSERT OR IGNORE INTO seen VALUES(?)').run(c.id);
    if (first || !fresh.length) return;
    for (const { id } of q('SELECT id FROM sub').all()) {
      const sub = q('SELECT * FROM sub WHERE id=?').get(id);
      if (!sub) continue;
      const lines = JSON.parse(sub.lines);
      for (const c of fresh) {
        const hit = c.lines.filter((l) => lines.includes(l));
        if (hit.length) await send(sub, `Linie ${hit.join(', ')}: ${c.title}`, c.text);
      }
    }
  }

  function cleanup() {
    q('DELETE FROM entry WHERE expires<=?').run(now());
    q('DELETE FROM room WHERE id NOT IN (SELECT room FROM entry)').run();
    // Die App erneuert ihren Eintrag bei jeder Nutzung.
    q('DELETE FROM sub WHERE updated<=?').run(now() - 180 * DAY);
  }

  const server = createServer(async (req, res) => {
    try {
      // Außerhalb von try würde eine kaputte Adresse wie „//“ den ganzen Server beenden.
      const url = URL.parse(req.url, 'http://x');
      if (!url) throw new HttpError(400, 'Ungültige Adresse');
      if (url.pathname.startsWith('/api/')) {
        // Native Apps rufen von einem anderen Ursprung aus auf. Es gibt keine Cookies, daher ist * unkritisch.
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'content-type,x-token,x-write');
        res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,DELETE');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'OPTIONS') return res.writeHead(204).end();
        const from = client(req);
        limit(hits, from, 240);
        const out = await api(req, url, from);
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      }
      limit(hits, `datei ${client(req)}`, 1200);
      await serveStatic(url, res);
    } catch (e) {
      if (!e.status) console.error(e);
      if (res.headersSent) return res.destroy();
      // Der Rest einer abgelehnten Anfrage würde sonst die nächste auf derselben Verbindung blockieren.
      if (!req.complete) res.setHeader('Connection', 'close');
      res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.status ? e.message : 'Interner Fehler' }));
    }
  });
  // Wer Antworten anfordert und nicht abholt, hält sonst beliebig viel Speicher fest.
  server.setTimeout(30000);
  server.maxConnections = 1000;
  return { server, sendAlarms, sendDisruptions, cleanup, resetLimits: () => hits.clear(), resetDay: () => created.clear() };
}

const short = (x, n) => String(x ?? '').slice(0, n);

/** Ein IPv6-Anschluss hat Milliarden Adressen, gemeinsam ist ihnen die vordere Hälfte. */
function network(ip) {
  const v4 = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!v4.includes(':')) return v4;
  const [head, tail] = v4.split('::').map((x) => (x ? x.split(':') : []));
  return [...head, ...(tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : []), ...(tail ?? [])].slice(0, 4).join(':');
}

/** Nur echte Push-Dienste, sonst ließe sich der Server als Anfragen-Relay missbrauchen. */
function allowedPush(endpoint) {
  try {
    const u = new URL(endpoint);
    return endpoint.length <= 2048 && u.protocol === 'https:' && !u.port && /^(fcm\.googleapis\.com|[\w.-]+\.(push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com))$/.test(u.hostname);
  } catch { return false; }
}

async function body(req) {
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw new HttpError(413, 'Zu groß');
    parts.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(parts).toString()) ?? {}; } catch { throw new HttpError(400, 'Kein gültiges JSON'); }
}

async function serveStatic(url, res) {
  let path;
  try { path = normalize(join(DIST, decodeURIComponent(url.pathname))); } catch { throw new HttpError(400, 'Ungültiger Pfad'); }
  if (path !== DIST && !path.startsWith(DIST + sep)) throw new HttpError(404, 'Nicht gefunden');
  if (!extname(path)) path = join(DIST, 'index.html');
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) throw new HttpError(404, 'Nicht gefunden');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Content-Length': info.size,
    'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  });
  // Stückweise: Langsame Empfänger belegen so nur wenig Arbeitsspeicher. Bricht jemand ab, ist nichts zu tun.
  await pipeline(createReadStream(path), res).catch(() => {});
}

async function loadChanges() {
  const res = await fetch('https://webapi.vvo-online.de/rc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"shortterm":true}', signal: AbortSignal.timeout(20000) });
  const data = await res.json();
  const names = new Map(data.Lines.map((l) => [l.Id, l.Name]));
  return data.Changes.map((c) => ({ id: c.Id, title: c.Title, text: (c.Description ?? '').replace(/<h2>.*?<\/h2>/g, '').replace(/<[^>]+>/g, ' ').trim().slice(0, 300), lines: (c.LineIds ?? []).map((i) => names.get(i)).filter(Boolean) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = createApp({ file: process.env.DB_FILE ?? 'elbgleis.db' });
  const port = Number(process.env.PORT ?? 8787);
  const safe = (fn) => () => Promise.resolve().then(fn).catch((e) => console.error(e.message));
  setInterval(safe(app.sendAlarms), 5000);
  setInterval(safe(app.sendDisruptions), 5 * 60000);
  setInterval(safe(app.cleanup), 3600000);
  setInterval(app.resetLimits, 60000);
  setInterval(app.resetDay, DAY);
  safe(app.sendDisruptions)();
  app.server.listen(port, () => console.log(`Elbgleis: http://localhost:${port}${process.env.VAPID_SUBJECT ? '' : ' (Push aus: VAPID_SUBJECT fehlt)'}`));
}
