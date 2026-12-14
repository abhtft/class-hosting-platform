import type { ReactNode } from 'react'
import ErrorBoundary from './ErrorBoundary'
import { Link, Router, useRouter } from './router'
import { useTheme, type Theme } from './theme'
import { UiProvider } from './ui'
import './attention' // one floating thing at a time: the install offer, the update bar, the lead card and messages
import type { NavLink, SiteConfig } from './types'
import './tokens.css'
import './components/components.css'
import './platform.css'

// The portal's address, set in vite.config.ts from platform.json. An app without that setting simply has no Report link.
declare const __PORTAL_URL__: string | undefined
function reportLink(): string | null {
  const portal = typeof __PORTAL_URL__ === 'string' ? __PORTAL_URL__.replace(/\/+$/, '') : ''
  const host = window.location.hostname
  if (!portal.startsWith('https://') || portal.includes('example.edu') || host === 'localhost' || host === '127.0.0.1') return null
  return `${portal}/report.html?site=${encodeURIComponent(host)}`
}

/** The links every app can have in its footer. A link shows only when the app has that page (it is in the routes). */
export const BASELINE_FOOTER: NavLink[] = [
  { label: 'Help', path: '/help' },
  { label: 'About', path: '/about' },
  { label: 'Privacy', path: '/privacy' },
  { label: 'Terms', path: '/terms' },
  { label: 'Contact', path: '/contact' },
]

function ThemeSwitch() {
  const { theme, setTheme } = useTheme()
  return (
    <label className="shell-theme">
      <span className="shell-visually-hidden">Colour theme</span>
      <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
        <option value="system">Match my device</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  )
}

function Nav({ links, label }: { links: NavLink[]; label: string }) {
  const { path } = useRouter()
  if (!links.length) return null
  return (
    <nav aria-label={label}>
      <ul className="shell-links">
        {links.map((link) => (
          <li key={link.path + link.label}>
            <Link to={link.path} aria-current={path === link.path ? 'page' : undefined}>
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Frame({ site, actions, children }: { site: SiteConfig; actions?: ReactNode; children: ReactNode }) {
  const { known } = useRouter()
  const report = reportLink()
  const footerLinks = [...BASELINE_FOOTER.filter((link) => known.includes(link.path)), ...(site.footer ?? [])]
  return (
    <>
      <a className="shell-skip" href="#main" onClick={() => document.getElementById('main')?.focus()}>
        Skip to the content
      </a>
      {site.header !== 'none' && (
        <header className="shell-header">
          <Link to="/" className="shell-brand">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>{site.name}</span>
          </Link>
          <Nav links={site.nav ?? []} label="Main" />
          <div className="shell-actions">
            {actions}
            <ThemeSwitch />
          </div>
        </header>
      )}
      <main id="main" tabIndex={-1}>
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
      <footer className="shell-footer">
        <Nav links={footerLinks} label="Footer" />
        <p className="muted small">
          {report && (
            <>
              <a href={report} rel="noopener noreferrer">Report this site</a>
              {' · '}
            </>
          )}
          {site.name}
          {site.contactEmail ? (
            <>
              {' · '}
              <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
            </>
          ) : null}
        </p>
      </footer>
    </>
  )
}

/**
 * The frame around every page: a skip link, the header, the page content, the footer, plus the router, messages and the crash screen.
 * It reads the app's own details from `src/site.json`. Put your pages inside it, usually with <Routes>:
 *
 *   <AppShell site={site} actions={<FeedbackButton />}>
 *     <Routes routes={routes} siteName={site.name} description={site.description} />
 *   </AppShell>
 */
export default function AppShell({ site, actions, children }: { site: SiteConfig; actions?: ReactNode; children: ReactNode }) {
  return (
    <Router>
      <UiProvider>
        <Frame site={site} actions={actions}>
          {children}
        </Frame>
      </UiProvider>
    </Router>
  )
}
