import preact from '@preact/preset-vite';
import { defineConfig, loadEnv } from 'vite';

// Nur eigene Skripte und die Dienste, die die App wirklich abfragt. Neue Quellen hier eintragen.
const csp = (api = '') => ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  `connect-src 'self' https://webapi.vvo-online.de https://tiles.openfreemap.org https://api.open-meteo.com https://valhalla1.openstreetmap.de https://gbfs.nextbike.net ${api && new URL(api).origin}`.trim()].join('; ');

export default defineConfig(({ mode }) => {
  // Ohne Impressum soll keine öffentliche Fassung entstehen.
  const env = loadEnv(mode, process.cwd());
  if (mode === 'web' && !(env.VITE_OPERATOR && env.VITE_OPERATOR_MAIL)) throw new Error('Erst Name, Anschrift und E-Mail in .env.web.local eintragen.');
  return {
  base: './',
  plugins: [preact(), { name: 'csp', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(env.VITE_API) }, injectTo: 'head-prepend' }] }],
  server: { proxy: { '/api': 'http://localhost:8787' } },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  };
});
