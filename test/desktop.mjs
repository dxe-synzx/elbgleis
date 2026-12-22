// Startet die gepackte Windows-App und prüft Abfahrten, Karte und Konsole: node test/desktop.mjs
import assert from 'node:assert/strict';
import { _electron } from 'playwright-core';
const app = await _electron.launch({ executablePath: process.argv[3] ?? 'release/win-unpacked/Elbgleis.exe', args: ['--user-data-dir=' + (process.env.TEMP ?? '/tmp') + '/elbgleis-test'] });
const page = await app.firstWindow(), errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.getByRole('button', { name: 'Beispiel: Postplatz' }).click();
await page.locator('.departures > li').first().waitFor({ timeout: 20000 });
await page.waitForFunction(() => window.__map?.isStyleLoaded(), undefined, { timeout: 20000 });
assert.deepEqual(errors, []);
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
console.log('ok     Desktop-App:', page.url(), await page.locator('.departures > li').count(), 'Abfahrten');
await app.close();
