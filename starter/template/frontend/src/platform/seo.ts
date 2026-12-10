import { useEffect } from 'react'

type Meta = {
  /** The page's own title. The app's name is added after it. */
  title?: string
  siteName?: string
  description?: string
  /** True for a page that should not appear in search results (a missing page, a private page). */
  noindex?: boolean
}

function setMeta(name: string, content: string | null) {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (content === null) {
    tag?.remove()
    return
  }
  if (!tag) {
    tag = document.createElement('meta')
    tag.name = name
    document.head.appendChild(tag)
  }
  tag.content = content
}

function setProperty(property: string, content: string | undefined) {
  if (content === undefined) return
  const tag = document.head.querySelector<HTMLMetaElement>(`meta[property="${property}"]`)
  if (tag) tag.content = content // only changes tags the page already has (index.html has them), so a link preview and the page agree
}

/** Sets the browser tab title and the description for the current page. Call it once in each page, or let <Routes> do it. */
export function usePageMeta({ title, siteName, description, noindex }: Meta) {
  useEffect(() => {
    const full = title && siteName ? `${title} · ${siteName}` : title || siteName || document.title
    document.title = full
    setProperty('og:title', full)
    if (description !== undefined) {
      setMeta('description', description)
      setProperty('og:description', description)
    }
    setMeta('robots', noindex ? 'noindex' : null)
  }, [title, siteName, description, noindex])
}
