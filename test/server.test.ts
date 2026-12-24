import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
// @ts-expect-error reines JS-Modul
import { createApp } from '../server/server.mjs';
import { mkdtempSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { newId, newSecret, Room, shareRoom } from '../src/cloud';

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
  const mine = await shareRoom<string>(newSecret(), call), link = new Room<string>(mine.secret, call);
  await mine.put('position', 'echt', 60000);
  await expect(link.put('position', 'falsch', 60000)).rejects.toThrow('403');
  await expect(link.put('zweite-position', 'falsch', 60000)).rejects.toThrow('403');
  await expect(link.remove()).rejects.toThrow('403');
  await expect(link.remove('position')).rejects.toThrow('403');
  await expect((await shareRoom(mine.secret, call)).list()).resolves.toEqual([]);
  expect((await link.list()).map((e) => e.value)).toEqual(['echt']);
  await mine.put('position', 'weiter', 60000);
  await mine.remove();
  expect(await link.list()).toEqual([]);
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
