import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    // Local dev: Vite on 5173 proxies API calls to the Nest process.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    // 'static' instead of Vite's default 'assets': the app has an /assets
    // route (asset list), and a dist/assets/ directory would shadow it with
    // a 301 directory redirect from the static middleware.
    assetsDir: 'static',
    sourcemap: false,
  },
});
