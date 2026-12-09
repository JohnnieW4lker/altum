import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = `http://127.0.0.1:${process.env.ALTUM_PORT ?? 7420}`;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@altum/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)) },
  },
  server: { proxy: { '/api': { target, ws: true, changeOrigin: false } } },
  build: { outDir: 'dist', emptyOutDir: true },
});
