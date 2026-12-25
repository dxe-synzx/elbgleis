// End-to-End gegen die echte VVO-Auskunft: node test/e2e.mjs [Ordner für Bildschirmfotos]
// Setzt `npm run build` voraus. Der Standort wird im Testbrowser auf den Postplatz gesetzt.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
process.env.VAPID_SUBJECT ??= 'mailto:test@example.org';
// Die serverlose Fassung liegt während des Tests unter dist/web.
execSync('npx vite build --mode web --outDir dist/web', { env: { ...process.env, VITE_OPERATOR: 'Test Person|Testweg 1|01067 Dresden', VITE_OPERATOR_MAIL: 'test@example.org' }, stdio: 'ignore' });
const { createApp } = await import('../server/server.mjs');
const { server } = createApp();
server.listen(0);
await once(server, 'listening');
const base = `http://localhost:${server.address().port}/`, shots = process.argv[2];
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pages = [], failedRequests = [];
const POSTPLATZ = { latitude: 51.05084, longitude: 13.73352 };

async function session(options = {}) {
  const ctx = await browser.newContext({ locale: 'de-DE', timezoneId: 'Europe/Berlin', viewport: { width: 390, height: 844 }, geolocation: POSTPLATZ, permissions: ['geolocation', 'notifications', 'clipboard-read', 'clipboard-write'], serviceWorkers: 'block', ...options });
  const page = await ctx.newPage(), errors = [];
  pages.push(page);
  page.on('requestfailed', (r) => failedRequests.push(`${r.url().slice(0, 110)} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url().slice(0, 110)}`); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.text().includes('Content Security Policy')) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  page.setDefaultTimeout(20000);
  await page.goto(base);
  return { ctx, page, errors };
}
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(2500); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const overflow = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight));
async function search(page, sentence) {
  await page.locator('#where').fill(sentence);
  await page.keyboard.press('Enter');
  await page.locator('.card').first().waitFor();
}

const only = process.argv[3];
const tests = {
  async 'Abfahrten, Favorit und Fahrtverlauf'() {
    const { page, errors } = await session();
    await page.locator('.board li').first().waitFor();
    await shot(page, 'start');
    // Enter direkt nach dem Tippen, noch bevor Vorschläge da sind.
    await search(page, 'Bahnhof Neustadt');
    assert.match(await page.locator('.search input').nth(1).inputValue(), /Neustadt/);
    await page.goBack();
    await page.getByRole('combobox').fill('Postplatz');
    // Die Vorschläge liegen über der Tafel: erst abwarten, dann schließen.
    await page.locator('#where-list button').first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#where-list').waitFor({ state: 'detached' });
    await page.locator('.boardhead', { hasText: 'Postplatz' }).first().click();
    await page.locator('.departures > li').first().waitFor();
    assert.ok(await overflow(page) <= 0, 'Seite scrollt als Ganzes');
    assert.ok(await page.locator('.departures > li').count() > 5);
    await page.getByRole('button', { name: 'Favorit' }).click();
    await page.locator('.departures > li > button').nth(2).click();
    await page.locator('.detail .stops li').first().waitFor();
    await page.getByRole('button', { name: /Linie .+ merken/ }).click();
    await shot(page, 'halt');
    await page.reload();
    const saved = await page.evaluate(() => JSON.parse(localStorage['eg.favs']));
    assert.equal(saved.stops[0].name, 'Postplatz');
    assert.equal(saved.lines.length, 1);
    return errors;
  },
  async 'Pendeln, Erinnerung, Rad in der Nähe und Schnellaktion'() {
    const { page, errors } = await session();
    await page.getByRole('button', { name: /Orte festlegen/ }).click();
    await page.getByLabel('Zuhause').fill('Bahnhof Neustadt');
    await page.locator('#home-list button').first().click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.locator('.commute .next .ribbon').waitFor();
    assert.match(await page.locator('.commute').innerText(), /Nach Hause[^]*Losgehen[^]*\d\d:\d\d – \d\d:\d\d/);
    await page.getByRole('button', { name: /MOBIbike .*Räder/ }).waitFor();
    await shot(page, 'pendeln');
    await page.locator('.boardhead').first().click();
    // Weit genug in der Zukunft, damit Fußweg und Vorlauf noch passen.
    await page.locator('.departures > li:not(.cancelled) > button').last().click();
    await page.getByRole('button', { name: 'Ans Losgehen erinnern' }).click();
    const [r] = await page.evaluate(() => JSON.parse(localStorage['eg.reminders']));
    assert.ok(r.at > Date.now() && r.before > 0, JSON.stringify(r));
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.locator('.reminder').getByRole('button', { name: 'Entfernen' }).click();
    assert.equal(await page.locator('.reminder').count(), 0);
    await page.evaluate(() => { location.hash = '#home'; });
    await page.locator('.card').first().waitFor();
    assert.match(await page.locator('#to').inputValue(), /Neustadt/);
    return errors;
  },
  async 'Satz mit Uhrzeit vorn, Ort sichtbar, Feld überschreiben'() {
    const { page, errors } = await session();
    const where = page.getByRole('combobox', { name: 'Ziel oder ganzer Satz' });
    await where.fill('Morgen um 8 zum hauptbahnhof');
    await page.waitForTimeout(2000);
    assert.deepEqual(await page.locator('.suggest li b').allTextContents(), ['Verbindung suchen']);
    await page.locator('.suggest li button').click();
    await page.locator('.card').first().waitFor();
    assert.equal(await page.locator('#to').inputValue(), 'Hauptbahnhof');
    const d = new Date(); d.setDate(d.getDate() + 1);
    assert.equal(await page.locator('input[type=datetime-local]').inputValue(), `${d.toLocaleDateString('sv')}T08:00`);
    await page.locator('#to').click();
    await page.keyboard.type('Pirna, Bahnhof');
    assert.equal(await page.locator('#to').inputValue(), 'Pirna, Bahnhof');
    await page.locator('#to-list li', { hasText: 'Pirna' }).first().click();
    assert.match(await page.locator('#to').inputValue(), /, Pirna$/);
    return errors;
  },
  async 'Satz, Bewertung, Live-Fahrt und Freigabe'() {
    const { ctx, page, errors } = await session();
    await search(page, 'Wie komme ich zum Bahnhof Neustadt?');
    await shot(page, 'verbindung');
    const n = await page.locator('.card').count();
    await page.getByRole('button', { name: 'Später' }).click();
    await page.waitForFunction((x) => document.querySelectorAll('.card').length > x, n);
    await page.getByLabel('Nachfragen').fill('möglichst wenig laufen');
    await page.getByRole('button', { name: 'Anwenden' }).click();
    await page.locator('.chips [aria-pressed=true]', { hasText: 'Wenig laufen' }).waitFor();
    await page.locator('.card').first().click();
    await page.locator('.leg').first().waitFor();
    await shot(page, 'route');
    await page.getByRole('button', { name: 'Fahrt begleiten' }).click();
    await page.locator('.now strong').waitFor();
    await page.getByRole('button', { name: 'Standort teilen' }).click();
    await page.getByRole('button', { name: 'Freigabe beenden' }).first().waitFor();
    await page.getByText('Dein Live-Standort wird geteilt.').waitFor();
    // Der Link trägt nur den Leseschlüssel, abgeleitet wie in shareRoom().
    const own = await page.evaluate(() => JSON.parse(localStorage['eg.active']).share);
    const sha = (x) => createHash('sha256').update(x).digest();
    const secret = `${sha(`follow:${own}`).subarray(0, 18).toString('base64url')}w-${sha(sha(`write:${own}`).toString('base64url')).toString('base64url')}`;
    const friend = await ctx.newPage();
    await friend.goto(`${base}#folge=${secret}`);
    await friend.locator('.now strong', { hasText: 'Neustadt' }).waitFor();
    await shot(page, 'live');
    await page.getByRole('button', { name: 'Bahn verpasst' }).click();
    await page.locator('section .card').first().waitFor();
    await page.getByRole('button', { name: 'Beenden', exact: true }).click();
    await friend.reload();
    await friend.goto(`${base}?neu#folge=${secret}`);
    await friend.getByText('Diese Freigabe ist beendet.').waitFor();
    // Vergessene Fahrt: Die Freigabe endet von selbst, auch nach einem Neustart der App.
    await page.locator('.commute, .boards').first().waitFor();
    await search(page, 'nach Albertplatz');
    await page.locator('.card').first().click();
    await page.getByRole('button', { name: 'Fahrt begleiten' }).click();
    await page.getByRole('button', { name: 'Standort teilen' }).click();
    await page.getByText('Dein Live-Standort wird geteilt.').waitFor();
    await page.evaluate(() => { const a = JSON.parse(localStorage['eg.active']); a.route.end = Date.now() - 11 * 60000; localStorage['eg.active'] = JSON.stringify(a); });
    await page.reload();
    await page.waitForFunction(() => !JSON.parse(localStorage['eg.active']).share && !JSON.parse(localStorage['eg.stale']).length, undefined, { timeout: 45000 });
    return errors;
  },
  async 'Zwischenhalt, Rad zur Haltestelle, Radroute'() {
    const { page, errors } = await session();
    await search(page, 'nach Pirna Bahnhof');
    await page.getByRole('button', { name: 'Optionen' }).click();
    await page.getByLabel('Mit dem Rad zur Haltestelle').check();
    await page.locator('.ribbon .m-bike').first().waitFor();
    await page.getByLabel('Mit dem Rad zur Haltestelle').uncheck();
    await page.getByLabel('Zwischenhalt').fill('Hauptbahnhof');
    await page.locator('#via-list button').first().click();
    await page.locator('.ribbon .m-wait').first().waitFor();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await search(page, 'nach Albertplatz');
    await page.getByRole('button', { name: 'Nur mit dem Rad' }).click();
    await page.locator('.profile').waitFor();
    await shot(page, 'rad');
    return errors;
  },
  async 'Meldungen, Einstellungen, Sync und Kreis über zwei Geräte'() {
    const a = await session(), b = await session();
    await a.page.getByRole('button', { name: 'Meldungen', exact: true }).click();
    await a.page.locator('.alerts details').first().waitFor();
    // Voreingestellt sind die eigenen Linien, „Alle“ zeigt mindestens so viele.
    const own = await a.page.locator('.alerts details').count();
    await a.page.getByRole('button', { name: 'Alle', exact: true }).click();
    assert.ok(await a.page.locator('.alerts details').count() >= own && own > 0);
    await shot(a.page, 'meldungen');
    await a.page.evaluate(() => { const f = JSON.parse(localStorage['eg.favs']); f.lines = ['7']; f.updated = Date.now(); localStorage['eg.favs'] = JSON.stringify(f); });
    await a.page.reload();
    await a.page.getByRole('button', { name: 'Ich', exact: true }).click();
    await a.page.getByRole('button', { name: 'Neuen Code erzeugen' }).click();
    const code = await a.page.locator('code').textContent();
    await a.page.getByText('Abgeglichen').waitFor();
    await b.page.getByRole('button', { name: 'Ich', exact: true }).click();
    await b.page.getByLabel('Code eines anderen Geräts').fill(code);
    await b.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
    await b.page.waitForFunction(() => JSON.parse(localStorage['eg.favs']).lines[0] === '7');
    await a.page.getByLabel('Dein Name').fill('Ada');
    await a.page.getByRole('button', { name: 'Kreis gründen' }).click();
    await a.page.getByRole('button', { name: 'Bin da' }).click();
    const secret = await a.page.evaluate(() => JSON.parse(localStorage['eg.circle']).secret);
    await b.page.goto(`${base}?b#kreis=${secret}`);
    await b.page.locator('.plain li', { hasText: 'Ada' }).waitFor();
    // Nach dem Erneuern sieht nur noch jemand mit dem neuen Link die Einträge.
    await a.page.getByRole('button', { name: 'Link erneuern' }).click();
    await a.page.waitForFunction((x) => { const c = JSON.parse(localStorage['eg.circle']); return c.secret && c.secret !== x && !JSON.parse(localStorage['eg.stale']).length; }, secret);
    await b.page.reload();
    await b.page.getByRole('button', { name: 'Ich', exact: true }).click();
    await b.page.locator('.plain li', { hasText: 'Jemand' }).waitFor();
    assert.equal(await b.page.locator('.plain li', { hasText: 'Ada' }).count(), 0);
    const old = await a.page.locator('code').textContent();
    await a.page.getByRole('button', { name: 'Neuen Code erzeugen' }).click();
    await a.page.waitForFunction((x) => document.querySelector('code')?.textContent !== x, old);
    await shot(a.page, 'ich');
    return [...a.errors, ...b.errors];
  },
  async 'Offline: App startet, Suche und letzter Stand bleiben'() {
    const { ctx, page, errors } = await session({ serviceWorkers: 'allow' });
    await page.locator('.board li').first().waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => (await (await caches.open('eg-shell-1')).keys()).length > 4);
    await page.locator('.boardhead').first().click();
    await page.locator('.departures > li').first().waitFor();
    await page.getByRole('button', { name: 'Karte', exact: true }).click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Ich', exact: true }).click();
    await page.getByRole('button', { name: 'Ausschnitt speichern' }).click();
    await page.getByText('Gebiet ist offline verfügbar').waitFor();
    assert.ok(await page.evaluate(async () => (await (await caches.open('eg-area')).keys()).length) >= 9);
    await ctx.setOffline(true);
    await page.reload();
    await page.getByText('Offline. Du siehst gespeicherte Daten.').waitFor();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.locator('.board li').first().waitFor();
    await page.getByText(/Offline, Stand/).first().waitFor();
    await page.getByRole('combobox').fill('Schillerpl');
    await page.locator('.suggest', { hasText: 'Schillerplatz' }).waitFor();
    await shot(page, 'offline');
    return errors;
  },
  async 'Schwaches Netz: App startet aus dem Speicher statt zu hängen'() {
    const { page, errors } = await session({ serviceWorkers: 'allow' });
    // Eigener Server, der irgendwann nicht mehr antwortet, wie ein Funkloch in der Bahn.
    const app = createApp().server, [handle] = app.listeners('request');
    let dead = false;
    app.removeAllListeners('request').on('request', (req, res) => { if (!dead) handle(req, res); });
    await once(app.listen(0), 'listening');
    await page.goto(`http://localhost:${app.address().port}/`);
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated' && (await (await caches.open('eg-shell-1')).keys()).length > 4);
    dead = true;
    const start = Date.now();
    await page.reload({ waitUntil: 'commit' });
    await page.getByRole('heading', { name: 'Wohin?' }).waitFor();
    // Allein rund 3,5 s; neben den anderen Abläufen auch mal 10.
    assert.ok(Date.now() - start < 15000, `Start dauert ${Date.now() - start} ms`);
    app.closeAllConnections();
    app.close();
    return errors;
  },
  async 'Karte füllt auf dem Handy den Bildschirm'() {
    const { page, errors } = await session();
    await page.locator('.nav-map').click();
    await page.locator('.map canvas').waitFor();
    const [map, canvas] = await page.evaluate(() => ['.map', '.map canvas'].map((x) => document.querySelector(x).getBoundingClientRect().height));
    assert.ok(map > 500 && Math.abs(canvas - map) < 1, `Karte ${map} px, Zeichenfläche ${canvas} px`);
    return errors;
  },
  async 'Englischer Satz, Beispiel und Zwischenhalt mit Ankunft'() {
    const { page, errors } = await session({ locale: 'en-GB', permissions: [], geolocation: undefined });
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
    await page.getByRole('button', { name: /Tomorrow at 8 to the main station/ }).click();
    assert.equal(await page.locator('#to').inputValue(), 'Hauptbahnhof');
    assert.equal(await page.locator('input[type=datetime-local]').inputValue(), `${day(1)}T08:00`);
    await page.locator('.nav-home').click();
    await search(page, 'from Pirna Bahnhof to Bahnhof Neustadt via Postplatz tomorrow by 10 am');
    assert.match(await page.locator('#via').inputValue(), /Postplatz/);
    await page.locator('.ribbon .m-wait').first().waitFor();
    // Zwischenhalt und Ankunft zusammen: keine Verbindung darf nach der gewünschten Zeit ankommen.
    const ends = await page.locator('.card .cardhead bdi:last-of-type').allTextContents();
    assert.ok(ends.length && ends.every((x) => x > '07:00' && x <= '10:00'), ends.join());
    await shot(page, 'englisch');
    return errors;
  },
  async 'Verbindungen und geöffnete Route halten sich aktuell'() {
    const { page, errors } = await session();
    await page.clock.install();
    await page.reload();
    await search(page, 'nach Bahnhof Neustadt');
    const ms = (x) => Number(/\d+/.exec(x)[0]), at = (x, min) => `/Date(${ms(x) + min * 60000}-0000)/`;
    await page.route('**/tr/trips', async (r) => { const res = await r.fetch(), d = await res.json(); for (const x of d.Routes) for (const p of x.PartialRoutes) for (const s of p.RegularStops ?? []) { s.DepartureRealTime = at(s.DepartureTime, 7); s.ArrivalRealTime = at(s.ArrivalTime, 7); } await r.fulfill({ response: res, json: d }); });
    await page.route('**/dm/trip', async (r) => { const res = await r.fetch(), d = await res.json(); for (const s of d.Stops) s.RealTime = at(s.Time, 9); await r.fulfill({ response: res, json: d }); });
    await page.clock.runFor(61000);
    await page.locator('.card .delay', { hasText: '+7 min' }).first().waitFor();
    await page.locator('.card').first().click();
    await page.locator('.legs .delay', { hasText: '+9 min' }).first().waitFor();
    return errors;
  },
  async 'Barrierefreiheit, Arabisch, große Schrift ohne Überlauf'() {
    const { page, errors } = await session();
    for (const s of [{ lang: 'ar', look: 1, theme: 'light' }, { lang: 'de', simple: true, scale: 1.5 }, { lang: 'uk', scale: 1.3 }, { lang: 'de', contrast: true, cvd: true, theme: 'dark' }]) {
      await page.evaluate((x) => { localStorage['eg.settings'] = JSON.stringify(x); }, s);
      await page.reload();
      for (const tab of ['.nav-home', '.nav-trips', '.nav-alerts', '.nav-me']) {
        await page.locator(tab).click();
        await page.waitForTimeout(500);
        assert.ok((await overflow(page)) <= 0, `Überlauf bei ${JSON.stringify(s)} ${tab}`);
        const wide = await page.evaluate(() => { const m = document.querySelector('main'); return m.scrollWidth - m.clientWidth; });
        const culprit = await page.evaluate(() => { const m = document.querySelector('main').getBoundingClientRect(); return [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > m.right + 1 && !e.closest('.chips')).map((e) => e.outerHTML.slice(0, 160)).slice(0, 2); });
        assert.ok(wide <= 1, `${culprit} main ragt ${wide}px hinaus: ${JSON.stringify(s)} ${tab}`);
        const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, input, select, a')].filter((e) => !(e.textContent.trim() || e.ariaLabel || e.labels?.length || e.title)).map((e) => e.outerHTML.slice(0, 120)));
        assert.deepEqual(unnamed, []);
      }
      await page.locator('.nav-home').click();
      await shot(page, `a11y-${s.lang}${s.scale ?? ''}${s.theme ?? ''}`);
    }
    return errors;
  },
  // Ersetzt nur die Swift-Seite: Geprüft wird, was die App der Apple-Karte schickt und wie sie auf Antippen reagiert.
  async 'Apple-Karte bekommt Rahmen, Route und Haltestellen'() {
    const { page, errors, ctx } = await session();
    await ctx.addInitScript(() => {
      window.sent = {}; window.on = {};
      const method = (name, rtype) => ({ name, rtype });
      window.CapacitorCustomPlatform = { name: 'ios', plugins: {} };
      window.Capacitor = {
        PluginHeaders: [{ name: 'AppleMap', methods: [method('place', 'promise'), method('draw', 'promise'), method('stops', 'promise'), method('addListener', 'callback'), method('removeListener', 'none')] }],
        nativePromise: async (_, name, { json }) => { window.sent[name] = JSON.parse(json); },
        nativeCallback: async (_, name, options, fn) => { if (name === 'addListener') window.on[options.eventName] = fn; return '1'; },
      };
    });
    await page.reload();
    await search(page, 'Wie komme ich zum Bahnhof Neustadt?');
    await page.locator('.card').first().click();
    await page.waitForFunction(() => window.sent.draw?.lines.length && window.sent.place?.width && window.sent.stops?.length > 3000);
    const { sent, box } = await page.evaluate(() => { const r = document.querySelector('.map').getBoundingClientRect(); return { sent: window.sent, box: { x: r.x, y: r.y, width: r.width, height: r.height, round: 28 } }; });
    assert.deepEqual(sent.place, box);
    assert.ok(sent.draw.fit && sent.draw.dark && sent.draw.points.length >= 1);
    for (const l of sent.draw.lines) { assert.match(l.color, /^#[0-9a-f]{6}$/); assert.ok(l.path[0][0] > 13 && l.path[0][1] > 50); }
    await page.evaluate(() => window.on.tap({ kind: 'stop', value: window.sent.stops.find((s) => s.name === 'Albertplatz').id }));
    await page.getByRole('heading', { name: 'Albertplatz' }).waitFor();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForFunction(() => window.sent.place.width === 0);
    return errors;
  },
  async 'Web-App ohne Server: keine toten Knöpfe, Impressum erreichbar'() {
    const { page, errors } = await session();
    const calls = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) calls.push(r.url()); });
    await page.goto(`${base}web/index.html`);
    await search(page, 'Wie komme ich zum Bahnhof Neustadt?');
    await page.locator('.card').first().click();
    await page.getByRole('button', { name: 'Fahrt begleiten' }).click();
    await page.getByRole('button', { name: 'Bahn verpasst' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Standort teilen' }).count(), 0);
    await page.getByRole('button', { name: 'Ich', exact: true }).click();
    for (const h of ['Familie und Freunde', 'Geräte abgleichen']) assert.equal(await page.getByRole('heading', { name: h }).count(), 0, h);
    await page.getByRole('button', { name: 'Impressum und Datenschutz' }).click();
    await page.getByText('Testweg 1').waitFor();
    await shot(page, 'impressum');
    await page.goto(`${base}web/index.html?x#rechtliches`);
    await page.getByRole('heading', { name: 'Impressum', exact: true }).waitFor();
    assert.deepEqual(calls, []);
    return errors;
  },
  async 'Alles löschen: auch auf dem Server, und lokal selbst ohne Server'() {
    const { ctx, page, errors } = await session();
    const said = [], calls = [];
    page.on('dialog', (d) => said.push(d.message()));
    page.on('request', (r) => { if (r.method() === 'DELETE') calls.push(r.url()); });
    const wipe = async () => {
      await page.evaluate(() => { localStorage['eg.push'] = JSON.stringify({ id: 'geraet-test', on: true }); localStorage['eg.sync'] = JSON.stringify({ secret: 'A'.repeat(24) }); });
      await page.reload();
      await page.getByRole('button', { name: 'Ich', exact: true }).click();
      await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Alles löschen' }).click()]);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage['eg.sync'] ?? '{}').secret), undefined);
      assert.notEqual(await page.evaluate(() => JSON.parse(localStorage['eg.push'] ?? '{}').on), true);
    };
    await wipe();
    assert.ok(calls.some((u) => u.endsWith('/api/push/geraet-test')) && calls.some((u) => u.includes('/api/room/')), calls.join());
    assert.equal(said.length, 1, said.join());
    await ctx.route('**/api/**', (r) => r.abort());
    await wipe();
    assert.match(said.at(-1), /Server war nicht erreichbar/);
    return errors;
  },
  async 'Nichts liegt unter der Statusleiste'() {
    const { ctx, page, errors } = await session();
    await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
    await search(page, 'Wie komme ich zum Bahnhof Neustadt?');
    const top = () => page.locator('.title h1').evaluate((e) => e.getBoundingClientRect().top);
    assert.ok(await top() >= 59, `Überschrift bei ${await top()}`);
    await page.locator('main').evaluate((e) => e.scrollTo(0, 300));
    assert.ok(await top() >= 59, `Überschrift nach dem Scrollen bei ${await top()}`);
    await shot(page, 'statusleiste');
    return errors;
  },
  async 'Treffpunkt und Desktop-Layout mit Kartenebenen'() {
    const { page, errors } = await session({ viewport: { width: 1280, height: 800 } });
    await page.getByRole('button', { name: 'Treffpunkt' }).click();
    for (const [label, q] of [['Person A startet bei', 'Schillerplatz'], ['Person B startet bei', 'Bahnhof Neustadt']]) {
      await page.getByLabel(label).fill(q);
      await page.locator('.suggest li button').first().click();
    }
    await page.locator('.card').first().waitFor();
    await page.getByRole('button', { name: 'MOBIbike' }).click();
    await page.waitForFunction(() => window.__map?.isStyleLoaded() && window.__map.getSource('lines'));
    await shot(page, 'desktop');
    await page.getByRole('button', { name: /^A · / }).first().click();
    await page.locator('.legs').waitFor();
    const tops = await page.evaluate(() => ['nav', 'main', '.mapbox'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.height]; }));
    assert.deepEqual(tops, [[0, 800], [0, 800], [0, 800]]);
    return errors;
  },
};
let failed = 0;
await Promise.all(Object.entries(tests).filter(([n]) => !only || new RegExp(only).test(n)).map(async ([name, fn]) => {
  try { assert.deepEqual(await fn(), [], 'Fehler auf der Seite'); console.log('ok    ', name); } catch (e) { failed++; console.log('FEHLER', name, '\n   ', String(e.message).split('\n').slice(0, 9).join('\n    ')); }
}));
if (failed) {
  console.log([...new Set(failedRequests)].filter((x) => !/ERR_ABORTED|INTERNET_DISCONNECTED/.test(x)).slice(0, 12).join('\n'));
  if (shots) await Promise.all(pages.map((p, i) => p.screenshot({ path: `${shots}/fehler-${i}.png` }).catch(() => {})));
}
await browser.close();
rmSync('dist/web', { recursive: true, force: true });
server.close();
server.closeAllConnections();
process.exitCode = failed ? 1 : 0;
