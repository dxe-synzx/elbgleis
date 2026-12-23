import preact from '@preact/preset-vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Ohne Impressum soll keine öffentliche Fassung entstehen.
  const env = loadEnv(mode, process.cwd());
  if (mode === 'web' && !(env.VITE_OPERATOR && env.VITE_OPERATOR_MAIL)) throw new Error('Erst Name, Anschrift und E-Mail in .env.web.local eintragen.');
  return {
  base: './',
  plugins: [preact()],
  server: { proxy: { '/api': 'http://localhost:8787' } },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  };
});
