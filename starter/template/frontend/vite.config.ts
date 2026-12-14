import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import platform from '../platform.json' with { type: 'json' }
import site from './src/site.json' with { type: 'json' }

// `npm run dev` (from the project root) starts this site on :3000 and the local backend on :8788. Vite forwards /api to the backend,
// so the browser sees ONE address, exactly like on the platform: always call a RELATIVE /api/... (no CORS, nothing to configure).

/**
 * Writes `_routes.json` next to index.html: the pages the app has, from src/site.json (the header and footer links, the standard pages and
 * the optional "routes" list). The platform reads it at publish to write sitemap.xml. List every public page that is not in the header:
 * add its path to "routes" in site.json. A page that needs a sign-in, or a path with a star, does not belong in it.
 */
function routesFile(): Plugin {
  return {
    name: 'routes-file',
    generateBundle() {
      const standard = ['/', '/help', '/about', '/privacy', '/terms', '/contact']
      const own = site as { nav?: { path: string }[]; footer?: { path: string }[]; routes?: string[] }
      const wanted = [...standard, ...(own.nav ?? []).map((l) => l.path), ...(own.footer ?? []).map((l) => l.path), ...(own.routes ?? [])]
      const routes = wanted.filter((p, i) => typeof p === 'string' && p.startsWith('/') && !p.includes('*') && wanted.indexOf(p) === i)
      this.emitFile({ type: 'asset', fileName: '_routes.json', source: JSON.stringify({ routes }) })
    },
  }
}

/**
 * The "new version" bar: stamps each build with its time (YYYYMMDDHHMMSS), writes `version.json` next to index.html and adds the stamp and
 * the bar's script (public/app-update.js) to the page. `FORCE_REFRESH=1 npm run deploy` also sets "minVersion", which makes every copy of the
 * app that is still open on an older version show a "This app was updated" screen (for a security fix or a breaking change only).
 */
// vite.config.ts runs in Node, but the kit has no @types/node (tsc checks this file too): declare just the bit of `process` we read
declare const process: { env: Record<string, string | undefined> }

function appUpdate(): Plugin {
  const version = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
  return {
    name: 'app-update',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { name: 'app-version', content: version }, injectTo: 'head' },
      { tag: 'script', attrs: { src: '/app-update.js', defer: true }, injectTo: 'body' },
    ],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version, minVersion: process.env.FORCE_REFRESH ? version : '' }) })
    },
  }
}

// '@schemas/note.json' is backend/schemas/note.json: one description of each kind of data, checked by the page and the backend (AGENTS.md, "Data shapes")
const schemasDir = decodeURIComponent(new URL('../backend/schemas', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

export default defineConfig({
  plugins: [react(), routesFile(), appUpdate()],
  resolve: { alias: { '@schemas': schemasDir } },
  // the portal's address (from platform.json), for the footer's "Report this site" link; the kit version, sent with feedback
  define: {
    __PORTAL_URL__: JSON.stringify((platform as { portal?: string }).portal ?? ''),
    __KIT_VERSION__: JSON.stringify((platform as { kitVersion?: string }).kitVersion ?? ''),
  },
  build: {
    outDir: 'dist', // the platform publishes dist/ (build/ and out/ also work)
    emptyOutDir: true,
  },
  server: {
    port: 3000,
    fs: { allow: ['.', schemasDir] }, // the dev server may read the schemas next to the backend
    proxy: {
      '/api': 'http://127.0.0.1:8788',
    },
  },
})
