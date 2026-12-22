import dicts from './i18n.json';
import { settings } from './state';

export const LANGS: Record<string, string> = { de: 'Deutsch', en: 'English', cs: 'Čeština', pl: 'Polski', tr: 'Türkçe', uk: 'Українська', ar: 'العربية' };
export const lang = () => settings.value.lang || (typeof navigator === 'undefined' ? 'de' : navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in LANGS)) || 'de';
export const locale = () => ({ de: 'de-DE', en: 'en-GB', cs: 'cs-CZ', pl: 'pl-PL', tr: 'tr-TR', uk: 'uk-UA', ar: 'ar-u-nu-latn' })[lang()] ?? 'de-DE';

/** Der deutsche Text ist der Schlüssel. {x} wird ersetzt; ohne Übersetzung bleibt Deutsch stehen. */
export function t(text: string, values: Record<string, string | number> = {}): string {
  const found = (dicts as Record<string, Record<string, string>>)[lang()]?.[text] ?? text;
  return found.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
}
