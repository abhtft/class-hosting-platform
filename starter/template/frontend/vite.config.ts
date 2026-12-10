import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import platform from '../platform.json'
import site from './src/site.json'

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

export default defineConfig({
  plugins: [react(), routesFile()],
  // the portal's address (from platform.json), for the footer's "Report this site" link
  define: { __PORTAL_URL__: JSON.stringify((platform as { portal?: string }).portal ?? '') },
  build: {
    outDir: 'dist', // the platform publishes dist/ (build/ and out/ also work)
    emptyOutDir: true,
  },
  server: {
    port: 3000,
    proxy: {
      '/api': 'http://127.0.0.1:8788',
    },
  },
})
