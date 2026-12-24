import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
// @ts-expect-error reines JS-Modul
import { createApp } from '../server/server.mjs';
import { mkdtempSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { followRoom, newId, newSecret, ownId, Room, shareLink, shareRoom } from '../src/cloud';

let base = '', time = 1e12, changes: any[] = [{ id: 'alt', title: 'Alt', text: '', lines: ['7'] }];
const sendNotification = vi.fn(async (_sub: any, _payload: string) => {});
process.env.VAPID_SUBJECT = 'mailto:test@example.org';
const app = createApp({ push: { sendNotification }, now: () => time, fetchChanges: async () => changes });
const call = async (path: string, init?: RequestInit) => {
  const r = await fetch(`${base}/api/${path}`, init);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
beforeAll(() => new Promise<void>((ok) => app.server.listen(0, () => { base = `http://localhost:${(app.server.address() as AddressInfo).port}`; ok(); })));
afterAll(() => app.server.close());

it('teilt verschlüsselt, ohne dass der Server Klartext sieht', async () => {
  const secret = newSecret(), room = new Room<{ name: string }>(secret, call), bodies: string[] = [];
  const spy = new Room<{ name: string }>(secret, (p, i) => { bodies.push(String(i?.body)); return call(p, i); });
  const me = newId();
  await spy.put(me, { name: 'Geheimer Ort' }, 60000);
  expect(bodies.join()).not.toContain('Geheimer');
  expect((await room.list())[0]).toMatchObject({ member: me, value: { name: 'Geheimer Ort' } });
  expect(await new Room(newSecret(), call).list()).toEqual([]);
  time += 60001;
  expect(await room.list()).toEqual([]);
  await room.put(me, { name: 'x' }, 60000);
  await room.remove();
  expect(await room.list()).toEqual([]);
});

it('verweigert fremde Token und kaputte Eingaben', async () => {
  const init = (token: string, body: string) => ({ method: 'PUT', headers: { 'x-token': token }, body });
  await call('room/raum-12345/member-1', init('token-richtig', '{"data":"a","ttl":1000}'));
  await expect(call('room/raum-12345', { headers: { 'x-token': 'token-falsch' } })).rejects.toThrow('403');
  await expect(call('room/raum-12345/member-1', init('token-richtig', 'kaputt'))).rejects.toThrow('400');
  await expect(call('room/raum-12345/member-1', init('token-richtig', JSON.stringify({ data: 'x'.repeat(300000), ttl: 1 })))).rejects.toThrow();
  const raw = await fetch(`${base}/..%2f..%2fpackage.json`);
  expect(raw.status).toBe(404);
});

it('sendet fällige Alarme und nur neue Meldungen gemerkter Linien', async () => {
  const id = newId(), put = (endpoint: string) => call(`push/${id}`, { method: 'PUT', body: JSON.stringify({ subscription: { endpoint }, lines: ['7'], alarms: [{ at: time + 1000, title: 'Aussteigen', body: 'Postplatz' }] }) });
  await expect(put('http://127.0.0.1/x')).rejects.toThrow('400');
  await put('https://fcm.googleapis.com/x');
  await app.sendAlarms();
  expect(sendNotification).not.toHaveBeenCalled();
  time += 1500;
  await app.sendAlarms(); await app.sendAlarms();
  expect(sendNotification).toHaveBeenCalledTimes(1);
  await app.sendDisruptions();
  expect(sendNotification).toHaveBeenCalledTimes(1);
  changes = [...changes, { id: 'neu', title: 'Unfall', text: '', lines: ['7'] }, { id: 'egal', title: 'x', text: '', lines: ['99'] }];
  await app.sendDisruptions(); await app.sendDisruptions();
  expect(sendNotification).toHaveBeenCalledTimes(2);
  expect(sendNotification.mock.calls[1][1]).toContain('Unfall');
});

const serve = async (options: object) => {
  const { server, ...rest } = createApp({ now: () => time, fetchChanges: async () => [], ...options });
  await new Promise<void>((ok) => server.listen(0, ok));
  const { port } = server.address() as AddressInfo;
  return { ...rest, port, close: () => server.close(), api: (path: string, init?: RequestInit) => fetch(`http://localhost:${port}/api/${path}`, init) as Promise<Response> };
};
const sub = JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/x' } });

it('übersteht eine kaputte Adresse', async () => {
  const port = (app.server.address() as AddressInfo).port;
  const line = await new Promise<string>((ok, fail) => {
    const s = connect(port, 'localhost', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    s.on('data', (d) => ok(String(d).split('\r\n')[0])).on('error', fail);
  });
  expect(line).toContain('400');
  expect(await call('push')).toMatchObject({ enabled: true });
});

it('lässt mit dem Link einer geteilten Fahrt nur lesen', async () => {
  const mine = await shareRoom<string>(newSecret(), call), link = followRoom<string>(shareLink(mine), call), fake = new Room<string>(link.secret, call, newSecret(), link.room);
  await mine.put('position', 'echt', 60000);
  await expect(link.put('position', 'falsch', 60000)).rejects.toThrow('403');
  await expect(link.put('zweite-position', 'falsch', 60000)).rejects.toThrow('403');
  await expect(link.remove()).rejects.toThrow('403');
  await expect(link.remove('position')).rejects.toThrow('403');
  expect((await link.list()).map((e) => e.value)).toEqual(['echt']);
  await mine.put('position', 'weiter', 60000);
  await mine.remove();
  expect(await link.list()).toEqual([]);
  // Auch nach dem Ende darf niemand mit dem Link den Raum neu anlegen.
  await expect(link.put('position', 'falsch', 60000)).rejects.toThrow('403');
  await expect(fake.put('position', 'falsch', 60000)).rejects.toThrow('403');
  await mine.put('position', 'zurück', 60000);
  expect((await link.list()).map((e) => e.value)).toEqual(['zurück']);
});

it('schützt Kreis-Einträge vor anderen Mitgliedern', async () => {
  const secret = newSecret(), [ada, bob] = [newSecret(), newSecret()], id = await ownId(ada);
  const a = new Room<string>(secret, call, ada), b = new Room<string>(secret, call, bob);
  await a.put(id, 'Ada', 60000);
  await b.put(await ownId(bob), 'Bob', 60000);
  await expect(b.put(id, 'falsch', 60000)).rejects.toThrow('403');
  await expect(b.remove(id)).rejects.toThrow('403');
  await b.remove();
  // Unlesbares eines Mitglieds verdeckt die Einträge der anderen nicht.
  let path = '', headers: any;
  await new Room(secret, async (p, i) => { path = p; headers = i?.headers; }).put('stoerung', 1, 1000);
  await call(path, { method: 'PUT', headers, body: '{"data":"kaputt","ttl":60000}' });
  expect((await a.list()).map((e) => e.value).sort()).toEqual(['Ada', 'Bob']);
  await a.remove(id);
  expect((await b.list()).map((e) => e.value)).toEqual(['Bob']);
});

it('begrenzt Größe und neue Einträge je Anschluss', async () => {
  const s = await serve({ trustProxy: true, perDay: 10 });
  const room = (id: string, ip: string, size = 1, member = 'member-1') => s.api(`room/${id}/${member}`, { method: 'PUT', headers: { 'x-token': 'token-richtig', 'x-forwarded-for': ip }, body: JSON.stringify({ data: 'x'.repeat(size), ttl: 1000 }) }).then((r: Response) => r.status);
  expect([await room('raum-00001', '2001:db8:1:2::1'), await room('raum-00002', '2001:db8:1:2:ffff::9'), await room('raum-00003', '2001:db8:1:2:3:4:5:6')]).toEqual([200, 200, 429]);
  expect([await room('raum-00001', '2001:db8:1:2::1'), await room('raum-00003', '2001:db8:1:3::1'), await room('raum-00004', '::ffff:10.0.0.1')]).toEqual([200, 200, 200]);
  expect([await room('raum-00001', '10.0.0.2', 65537), await room('raum-00001', '10.0.0.2', 65000), await room('raum-00001', '10.0.0.2', 65000, 'member-2'), await room('raum-00001', '10.0.0.2', 65000, 'member-3')]).toEqual([413, 200, 200, 409]);
  // Unter einer „w-“-Kennung verfällt alles nach höchstens 7 Tagen, auch wenn jemand ein Jahr verlangt.
  const key = await ownId(newSecret()), write = 'schluessel', own = `w-${createHash('sha256').update(write).digest('base64url')}`;
  const put = (path: string) => s.api(`room/${path}`, { method: 'PUT', headers: { 'x-token': 'token-richtig', 'x-write': write, 'x-forwarded-for': '10.0.0.3' }, body: JSON.stringify({ data: 'x', ttl: 365 * 86400000 }) }).then((r: Response) => r.status);
  expect([await put(`${key}/member-1`), await put(`${own}/member-1`)]).toEqual([403, 200]);
  time += 8 * 86400000;
  expect(await (await s.api(`room/${own}`, { headers: { 'x-token': 'token-richtig' } })).json()).toEqual([]);
  s.resetDay();
  expect(await room('raum-00005', '2001:db8:1:2::1')).toBe(200);
  s.close();
});

it('speichert vom Push-Abo nur das Nötige und sendet in kleinen Gruppen', async () => {
  let open = 0, most = 0;
  const seen: any[] = [], s = await serve({ push: { sendNotification: async (x: any) => { seen.push(x); most = Math.max(most, ++open); await new Promise((ok) => setTimeout(ok, 5)); open--; } } });
  const put = (id: string, endpoint: string) => s.api(`push/${id}`, { method: 'PUT', body: JSON.stringify({ subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' }, ballast: 'x'.repeat(5000) }, alarms: Array(20).fill({ at: time + 1000, title: 'x', body: 'y' }) }) }).then((r: Response) => r.status);
  for (const bad of ['https://storage.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evil-fcm.googleapis.com/x', `https://fcm.googleapis.com/${'x'.repeat(2048)}`]) expect(await put('geraet-00', bad)).toBe(400);
  for (const [i, host] of ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-par02p.notify.windows.com'].entries()) expect(await put(`geraet-0${i + 1}`, `https://${host}/x`)).toBe(200);
  time += 1500;
  await Promise.all([s.sendAlarms(), s.sendAlarms()]);
  expect([seen.length, most]).toEqual([80, 20]);
  expect(seen[0]).toEqual({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } });
  s.close();
});

it('begrenzt Räume und Push-Einträge und räumt alte auf', async () => {
  const s = await serve({ max: 1 });
  const room = (id: string) => s.api(`room/${id}/member-1`, { method: 'PUT', headers: { 'x-token': 'token-richtig' }, body: '{"data":"a","ttl":1000}' }).then((r: Response) => r.status);
  const push = (id: string) => s.api(`push/${id}`, { method: 'PUT', body: sub }).then((r: Response) => r.status);
  expect([await room('raum-00001'), await room('raum-00002'), await room('raum-00001')]).toEqual([200, 507, 200]);
  expect([await push('geraet-01'), await push('geraet-02'), await push('geraet-01')]).toEqual([200, 507, 200]);
  time += 179 * 86400000; s.cleanup();
  expect(await push('geraet-02')).toBe(507);
  time += 86400000; s.cleanup();
  expect([await push('geraet-02'), await room('raum-00002')]).toEqual([200, 200]);
  s.close();
});

it('zählt Anfragen nur hinter dem eigenen Proxy nach dessen Adresse', async () => {
  for (const trustProxy of [true, false]) {
    const s = await serve({ trustProxy }), ask = (ip: string) => s.api('push', { headers: { 'x-forwarded-for': ip } }).then((r: Response) => r.status);
    for (let i = 0; i < 240; i++) await ask(`erfunden-${i}, 10.0.0.1`);
    expect(await ask('erfunden, 10.0.0.1')).toBe(429);
    expect(await ask('10.0.0.2')).toBe(trustProxy ? 200 : 429);
    s.close();
  }
});

it('übernimmt eine Datenbank aus Version 0.2.0', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'elbgleis-')), 'alt.db'), db = new DatabaseSync(file);
  db.exec("CREATE TABLE room(id TEXT PRIMARY KEY, token BLOB NOT NULL); CREATE TABLE sub(id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, lines TEXT NOT NULL DEFAULT '[]'); INSERT INTO sub VALUES('geraet-alt','{}','[]')");
  db.close();
  const s = await serve({ file, max: 1 });
  s.cleanup();
  expect((await s.api('push/geraet-neu', { method: 'PUT', body: sub })).status).toBe(507);
  expect((await s.api('push/geraet-alt', { method: 'PUT', body: sub })).status).toBe(200);
  s.close();
});
