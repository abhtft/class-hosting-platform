// The client app (src/client/, client.html): a build of its own, so it carries none of the portal's screens. One script and one style with
// fixed names, because a business's "leads" site is published by hand as three files (docs/LEADS.md).
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)), '@web': fileURLToPath(new URL('../web', import.meta.url)) } },
  build: {
    outDir: 'dist-client',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: fileURLToPath(new URL('./client.html', import.meta.url)),
      output: { entryFileNames: 'leads-app.js', chunkFileNames: 'leads-app-[name].js', assetFileNames: 'leads-app[extname]', codeSplitting: false },
    },
  },
});
