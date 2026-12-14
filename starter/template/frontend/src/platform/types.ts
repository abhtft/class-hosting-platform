/** What an app says about itself. It lives in the student's own file `src/site.json`; the shell reads it. */
export type NavLink = { label: string; path: string }

/** The kind of app (INTERVIEW.md). It tells the AI which questions, sections and checks fit; it changes nothing on the page by itself. */
export type AppKind = 'coaching' | 'portfolio' | 'shop' | 'community' | 'tool' | 'event' | 'other'

export type SiteConfig = {
  /** The app's name: shown in the header, the page title and the footer. */
  name: string
  /** One line under the name (optional). */
  tagline?: string
  /** One or two sentences for search results and link previews. */
  description?: string
  /** The page language, for example "en" or "hi". */
  language?: string
  /** The kind of app: one of the AppKind words (default "other"), set from SPEC.md. A plain string here, so an unknown word only warns in npm run check and never breaks the build. */
  kind?: string
  /** Who runs the app, in plain words (for example "the Robot Club, class 9B"). Used on the About, Privacy and Terms pages. */
  owner?: string
  /** The school or institute the app is made at (optional). */
  institute?: string
  /** What the app keeps about its visitors, one short sentence each (for example "Your name and e-mail, if you sign in with Google"). Empty means nothing personal. */
  dataKept?: string[]
  /** Where people can reach the owner (an e-mail address). Shown on the Contact page and in the footer. */
  contactEmail?: string
  /** True to show a message form on the Contact page (needs class storage; the backend's class_forms keeps the messages). */
  contactForm?: boolean
  /** Who may use the app. Set `under18` to true when people under 18 may use it: the shell then keeps what it stores to the least. */
  audience?: { under18?: boolean }
  /** "default" shows the header; "none" hides it (the footer links stay, so the baseline pages stay reachable). */
  header?: string
  /** The header links, in order. */
  nav?: NavLink[]
  /** Extra footer links (the shell already adds Help and the baseline pages). */
  footer?: NavLink[]
}
