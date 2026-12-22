import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import dicts from '../src/i18n.json';

const src = new URL('../src/', import.meta.url);
const code = readdirSync(src).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(new URL(f, src), 'utf8')).join('\n');
const used = new Set([...code.matchAll(/\bt\(\s*'([^']+)'/g), ...code.matchAll(/\bt\([^'()]*\? '([^']*)' : '[^']*'/g), ...code.matchAll(/\bt\([^'()]*\? '[^']*' : '([^']*)'/g)].map((m) => m[1]));

it.each(Object.entries(dicts))('%s ist vollständig und behält alle Platzhalter', (_, dict: Record<string, string>) => {
  expect(used.size).toBeGreaterThan(250);
  expect([...used].filter((k) => !dict[k])).toEqual([]);
  const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  expect(Object.entries(dict).filter(([k, v]) => holes(k) !== holes(v))).toEqual([]);
});
