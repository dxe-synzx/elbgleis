import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
// @ts-expect-error reines JS-Modul
import { createApp } from '../server/server.mjs';
import { newId, newSecret, Room } from '../src/cloud';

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
