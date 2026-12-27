import react from '@vitejs/plugin-react';
import { rmSync } from 'node:fs';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  // Relative URLs so the same build also works inside a native (Capacitor) shell.
  base: './',
  plugins: [
    react(),
    {
      name: 'packs-come-from-the-server',
      apply: 'build',
      closeBundle() {
        if (loadEnv(mode, '.').VITE_SERVER_URL) rmSync('dist/packs', { recursive: true, force: true });
      },
    },
  ],
  // MapLibre's worker is an ES module that imports a shared chunk.
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 },
  test: { include: ['src/**/*.test.ts'] },
  // `npm run dev` in server/ answers these.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
}));
