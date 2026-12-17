// The new portal app (docs/PORTAL_APP.md). Builds into web/app/, which is committed: teachers never run a build.
// Relative base, so the same files work at /app/ on the portal and under any prefix.
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../web', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), '@web': web } },
  build: {
    outDir: '../web/app',
    emptyOutDir: true,
    sourcemap: false,
    // The bundle budget is checked by tests/test_portal_app.mjs; this only warns while building.
    chunkSizeWarningLimit: 600,
    rollupOptions: { output: { entryFileNames: 'assets/[name]-[hash].js', chunkFileNames: 'assets/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } },
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    // `npm run dev` talks to `python tests/dev_server.py` (port 8777) for the API and the classic pages shown inside frames
    proxy: { '/api': 'http://127.0.0.1:8777', '^/(teacher|student)\\.html': 'http://127.0.0.1:8777', '^/[\\w-]+\\.(js|css|svg|png)$': 'http://127.0.0.1:8777' },
  },
});
