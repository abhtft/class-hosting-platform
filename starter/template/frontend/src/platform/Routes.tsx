import { lazy, Suspense, useEffect } from 'react'
import NotFound from './NotFound'
import { matchRoute, useRouter, type Route } from './router'
import { usePageMeta } from './seo'

function Page({ route, siteName, description }: { route: Route; siteName?: string; description?: string }) {
  usePageMeta({ title: route.title, siteName, description, noindex: route.private })
  return <>{route.element}</>
}

// /_kit: every platform component on one page, only while `npm run dev` runs (a separate file that the published app never loads)
const KitGallery = lazy(() => import('./KitGallery'))
const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV)

/** Shows the page whose path matches the address, or the "page not found" page. */
export default function Routes({ routes, siteName, description }: { routes: Route[]; siteName?: string; description?: string }) {
  const { path, setKnown } = useRouter()
  const paths = routes.map((r) => r.path)
  useEffect(() => setKnown(paths), [paths.join('|')])
  if (isDev && path === '/_kit') return <Suspense fallback={null}><KitGallery /></Suspense>
  const route = matchRoute(routes, path)
  if (!route) return <NotFound siteName={siteName} />
  return <Page key={path} route={route} siteName={siteName} description={description} />
}
