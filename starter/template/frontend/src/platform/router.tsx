import { createContext, useCallback, useContext, useEffect, useMemo, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react'

/**
 * A very small router for a static site: it uses the browser's History API, so every page has its own address and the Back button works.
 * The platform serves your index.html for any address without a file ending (so a reload on /help still works).
 */
type RouterState = {
  path: string
  navigate: (to: string, options?: { replace?: boolean }) => void
  /** The paths of the pages the app has (<Routes> reports them), so the footer only links to pages that exist. */
  known: string[]
  setKnown: (paths: string[]) => void
}
const RouterContext = createContext<RouterState | null>(null)

/** "/help/" and "/help" are the same page; the query and the hash are not part of the path. */
export function cleanPath(path: string): string {
  const only = path.split(/[?#]/)[0] || '/'
  const trimmed = only.length > 1 ? only.replace(/\/+$/, '') : only
  return trimmed.startsWith('/') ? trimmed || '/' : `/${trimmed}`
}

export function Router({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(() => cleanPath(window.location.pathname))
  const [known, setKnownState] = useState<string[]>([])
  const setKnown = useCallback((paths: string[]) => setKnownState((now) => (now.join('|') === paths.join('|') ? now : paths)), [])

  useEffect(() => {
    const onPop = () => setPath(cleanPath(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    if (options?.replace) window.history.replaceState(null, '', to)
    else window.history.pushState(null, '', to)
    setPath(cleanPath(to))
    window.scrollTo(0, 0)
    // a new page starts at the top of its content, for keyboard and screen reader users too
    window.setTimeout(() => document.getElementById('main')?.focus({ preventScroll: true }), 0)
  }, [])

  const value = useMemo(() => ({ path, navigate, known, setKnown }), [path, navigate, known, setKnown])
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>
}

export function useRouter(): RouterState {
  const state = useContext(RouterContext)
  if (!state) throw new Error('useRouter needs the app to be inside <AppShell>.')
  return state
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

/** A link to another page of this app. A link to another site, or a plain click with a modifier key, is left to the browser. */
export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const { navigate } = useRouter()
  const external = /^[a-z][a-z0-9+.-]*:/i.test(to) || to.startsWith('//')
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (event.defaultPrevented || external || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target === '_blank') return
    event.preventDefault()
    navigate(to)
  }
  return <a href={to} onClick={handle} {...rest}>{children}</a>
}

export type Route = {
  /** "/", "/about", or a path ending in a slash and a star (for example the word post as a section) to match everything below it. */
  path: string
  /** The page title (the app's name is added). */
  title?: string
  /** True for a page that belongs to one visitor (their account): search engines are told to skip it. */
  private?: boolean
  element: ReactNode
}

export function matchRoute(routes: Route[], path: string): Route | undefined {
  const here = cleanPath(path)
  return routes.find((route) => {
    const want = cleanPath(route.path.replace(/\/\*$/, ''))
    return route.path.endsWith('/*') ? here === want || here.startsWith(`${want}/`) : here === want
  })
}
