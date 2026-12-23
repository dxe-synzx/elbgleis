import { expect, it } from 'vitest';
// @ts-expect-error reines JS-Modul
import gate from '../server/zugang.js';

const CODE = 'a'.repeat(24), env = (ZUGANGSCODES?: string) => ({ ZUGANGSCODES, ASSETS: { fetch: async () => new Response('App') } });
const get = (path: string, e: object, code?: string) => gate.fetch(new Request(`https://x.test${path}`, { headers: code === undefined ? {} : { cookie: `a=1; zugang=${code}` } }), e) as Promise<Response>;
const login = (code: string, e: object) => gate.fetch(new Request('https://x.test/anmelden', { method: 'POST', body: new URLSearchParams({ code }) }), e) as Promise<Response>;

it('lässt nur gültige Codes durch und bleibt ohne Einrichtung zu', async () => {
  const on = env(`Anna ${CODE}\r\nBen ${'b'.repeat(24)}, Cem ${'c'.repeat(24)}`);
  for (const path of ['/', '/index.html', '/assets/index.js', '/sw.js', '/stops.json', '/_worker.js']) {
    const res = await get(path, on);
    expect([res.status, await res.text()].join()).not.toContain('App');
    expect(res.status).toBe(401);
  }
  expect(await (await get('/', on, CODE)).text()).toBe('App');
  for (const c of ['b', 'c']) expect((await get('/', on, c.repeat(24))).status).toBe(200);
  expect((await get('/icon.svg', on)).status).toBe(200);
  for (const bad of ['', 'Anna', 'undefined', `${CODE}x`]) expect((await get('/', on, bad)).status).toBe(401);
  for (const e of [env(), env(''), env('Anna kurz')]) for (const c of ['', 'undefined', 'kurz']) {
    expect((await get('/', e, c)).status).toBe(401);
    expect((await login(c, e)).status).toBe(401);
  }
  expect((await get('/', env(`Ben ${'b'.repeat(24)}`), CODE)).status).toBe(401);
});

it('merkt sich die Anmeldung in einem geschützten Cookie', async () => {
  const res = await login(` ${CODE} `, env(`Anna ${CODE}`));
  expect([res.status, res.headers.get('location')]).toEqual([303, '/']);
  expect(res.headers.get('set-cookie')).toMatch(/^zugang=a{24};.*HttpOnly; Secure; SameSite=Lax$/);
  expect((await login('falsch', env(`Anna ${CODE}`))).headers.get('set-cookie')).toBeNull();
});
