// Ende-zu-Ende-Verschlüsselung für Sync, Kreis und Standortfreigabe. Der Server sieht nur Chiffrat.
import { Capacitor } from '@capacitor/core';

export const API = (import.meta.env?.VITE_API ?? '') as string;
/** Abgleich, Kreis, Freigaben und Push brauchen den eigenen Server. Apps und reines Webhosting haben ohne VITE_API keinen. */
export const cloud = !!API || (!import.meta.env?.VITE_STATIC && !Capacitor.isNativePlatform() && globalThis.location?.protocol.startsWith('http'));
/** Öffentliche Adresse für geteilte Links. In den nativen Apps ist die eigene Adresse nur lokal gültig. */
export const site = () => (API ? `${API}/` : `${location.origin}${location.pathname}`);
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const newSecret = () => b64(crypto.getRandomValues(new Uint8Array(18)));
export const newId = () => b64(crypto.getRandomValues(new Uint8Array(12)));
export const isSecret = (s: string) => /^[\w-]{24}$/.test(s);
/** Link einer geteilten Fahrt: Leseschlüssel und Kennung des Raums. */
export const isShare = (s: string) => /^[\w-]{24}w-[\w-]{43}$/.test(s);

const derive = async (secret: string, use: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${use}:${secret}`)));

const writeKey = async (own: string) => b64(await derive(own, 'write'));
/** Kennung, unter der nur der Besitzer von `own` schreiben kann: Sie ist der Hash seines Schreibschlüssels, das prüft der Server. */
export const ownId = async (own: string) => `w-${b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(await writeKey(own)))))}`;

export async function request(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${API}/api/${path}`, { ...init, signal: AbortSignal.timeout(10000) });
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(`Server nicht erreichbar (${res.status})`);
  return res.json();
}

export interface Entry<T> { member: string; updated: number; value: T }

export class Room<T> {
  constructor(readonly secret: string, private base: typeof request = request, private own?: string, readonly room?: string) {}
  private async keys() {
    const [id, token, raw] = await Promise.all(['room', 'token', 'key'].map((u) => derive(this.secret, u)));
    const write = this.own && { 'x-write': await writeKey(this.own) };
    return { id: this.room ?? b64(id), headers: { 'x-token': b64(token), 'content-type': 'application/json', ...write }, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  async put(member: string, value: T, ttl: number) {
    const { id, headers, key } = await this.keys();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(member) }, key, enc.encode(JSON.stringify(value))));
    await this.base(`room/${id}/${member}`, { method: 'PUT', headers, body: JSON.stringify({ ttl, data: `${b64(iv)}.${b64(cipher)}` }) });
  }
  async list(): Promise<Entry<T>[]> {
    const { id, headers, key } = await this.keys();
    const rows: { member: string; data: string; updated: number }[] = await this.base(`room/${id}`, { headers });
    // Ein kaputter Eintrag darf die der anderen nicht verdecken.
    const all = await Promise.allSettled(rows.map(async ({ member, data, updated }) => {
      const [iv, cipher] = data.split('.').map(unb64);
      const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(member) }, key, cipher);
      return { member, updated, value: JSON.parse(new TextDecoder().decode(text)) };
    }));
    return all.flatMap((e) => (e.status === 'fulfilled' ? [e.value] : []));
  }
  async remove(member?: string) {
    const { id, headers } = await this.keys();
    await this.base(`room/${id}${member ? `/${member}` : ''}`, { method: 'DELETE', headers });
  }
}

/** Raum einer geteilten Fahrt. Der Link enthält nur Leseschlüssel und Kennung, daraus lässt sich der eigene Schlüssel zum Schreiben nicht berechnen. */
export async function shareRoom<T>(own: string, base = request) {
  return new Room<T>(b64((await derive(own, 'follow')).slice(0, 18)), base, own, await ownId(own));
}
export const shareLink = (room: Room<unknown>) => room.secret + room.room;
export const followRoom = <T>(link: string, base = request) => new Room<T>(link.slice(0, 24), base, undefined, link.slice(24));
