import { Link } from './router'
import { usePageMeta } from './seo'

/** The page for an address the app does not have. It asks search engines to leave it out. */
export default function NotFound({ siteName }: { siteName?: string }) {
  usePageMeta({ title: 'Page not found', siteName, noindex: true })
  return (
    <section className="shell-notfound" aria-labelledby="notfound-title">
      <h1 id="notfound-title">Page not found</h1>
      <p>There is nothing at this address. It may have been moved, or the link may have a typo.</p>
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </section>
  )
}
