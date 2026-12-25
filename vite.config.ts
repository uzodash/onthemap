import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs so the same build also works inside a native (Capacitor) shell.
  base: './',
  plugins: [react()],
  // MapLibre's worker is an ES module that imports a shared chunk.
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 },
});
