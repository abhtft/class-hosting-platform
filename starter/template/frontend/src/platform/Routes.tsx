import { useEffect } from 'react'
import NotFound from './NotFound'
import { matchRoute, useRouter, type Route } from './router'
import { usePageMeta } from './seo'

function Page({ route, siteName, description }: { route: Route; siteName?: string; description?: string }) {
  usePageMeta({ title: route.title, siteName, description, noindex: route.private })
  return <>{route.element}</>
}

/** Shows the page whose path matches the address, or the "page not found" page. */
export default function Routes({ routes, siteName, description }: { routes: Route[]; siteName?: string; description?: string }) {
  const { path, setKnown } = useRouter()
  const paths = routes.map((r) => r.path)
  useEffect(() => setKnown(paths), [paths.join('|')])
  const route = matchRoute(routes, path)
  if (!route) return <NotFound siteName={siteName} />
  return <Page key={path} route={route} siteName={siteName} description={description} />
}
