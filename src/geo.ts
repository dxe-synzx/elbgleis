export type LngLat = [number, number];
/** Prüft Koordinaten, die von anderen Geräten kommen. */
export const isLngLat = (p: unknown): p is LngLat => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const rad = Math.PI / 180;

/** Gauß-Krüger Zone 4 (Bessel/DHDN), das Koordinatensystem des VVO, nach WGS84. */
export function gkToWgs(north: number, east: number): LngLat {
  const a = 6377397.155, f = 1 / 299.1528128, e2 = 2 * f - f * f, ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = north / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu)
    + ((21 * e1 ** 2) / 16) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = Math.tan(p) ** 2, C = ep2 * c * c;
  const N = a / Math.sqrt(1 - e2 * s * s), R = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5;
  const D = (east - 4500000) / N;
  const lat = p - ((N * Math.tan(p)) / R) * (D ** 2 / 2 - ((5 + 3 * t + 10 * C - 4 * C * C - 9 * ep2) * D ** 4) / 24);
  const lon = 12 * rad + (D - ((1 + 2 * t + C) * D ** 3) / 6 + ((5 - 2 * C + 28 * t) * D ** 5) / 120) / c;
  // Helmert-Transformation DHDN -> WGS84
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const x = n * Math.cos(lat) * Math.cos(lon), y = n * Math.cos(lat) * Math.sin(lon), z = n * (1 - e2) * Math.sin(lat);
  const as = rad / 3600, rx = 0.202 * as, ry = 0.045 * as, rz = -2.455 * as, m = 1 + 6.7e-6;
  const X = 598.1 + m * (x - rz * y + ry * z), Y = 73.7 + m * (rz * x + y - rx * z), Z = 418.2 + m * (-ry * x + rx * y + z);
  const A = 6378137, F = 1 / 298.257223563, E2 = 2 * F - F * F, r = Math.hypot(X, Y);
  let la = Math.atan2(Z, r * (1 - E2));
  for (let i = 0; i < 4; i++) la = Math.atan2(Z + (E2 * A * Math.sin(la)) / Math.sqrt(1 - E2 * Math.sin(la) ** 2), r);
  return [Math.atan2(Y, X) / rad, la / rad];
}

/** Umkehrung per Fixpunkt-Iteration: genau genug (< 1 m) und ohne zweite Formel. */
export function wgsToGk([lon, lat]: LngLat): { north: number; east: number } {
  let north = 5657000, east = 4621000;
  for (let i = 0; i < 12; i++) {
    const [lo, la] = gkToWgs(north, east);
    north += (lat - la) * 111250;
    east += (lon - lo) * 111320 * Math.cos(lat * rad);
  }
  return { north, east };
}

export function distance(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

export const pathLength = (p: LngLat[]) => p.slice(1).reduce((sum, q, i) => sum + distance(p[i], q), 0);

/** Index des Punkts auf der Linie, der `to` am nächsten liegt, ab `from` gesucht. */
export function nearestIndex(path: LngLat[], to: LngLat, from = 0): number {
  let best = from, min = Infinity;
  for (let i = from; i < path.length; i++) {
    const d = distance(path[i], to);
    if (d < min) { min = d; best = i; }
  }
  return best;
}

export function along(path: LngLat[], share: number): LngLat {
  let rest = pathLength(path) * Math.min(1, Math.max(0, share));
  for (let i = 1; i < path.length; i++) {
    const d = distance(path[i - 1], path[i]);
    if (rest <= d && d > 0) {
      const f = rest / d;
      return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f];
    }
    rest -= d;
  }
  return path[path.length - 1];
}
