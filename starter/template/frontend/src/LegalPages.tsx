import { ContactForm, Link, type Route, type SiteConfig } from './platform'

/**
 * The standard pages every app needs: About, Privacy, Terms and Contact. The words come from `src/site.json` (owner, institute, dataKept, contactEmail,
 * audience), so most apps only fill in that file. These pages are YOURS: rewrite any sentence so it is true for your app.
 *
 * Keep them honest. Say what the app really keeps (see "What the app keeps" in site.json) and who to ask to remove it. These templates are plain
 * explanations, not legal advice: the teacher or institute remains responsible for the app.
 */
const who = (site: SiteConfig) => site.owner?.trim() || 'the students who made this app'
const where = (site: SiteConfig) => (site.institute?.trim() ? ` as a project at ${site.institute.trim()}` : '')
const contact = (site: SiteConfig) =>
  site.contactEmail ? <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a> : <>the person who gave you this link</>

function About({ site }: { site: SiteConfig }) {
  return (
    <section aria-labelledby="about-title">
      <h1 id="about-title">About {site.name}</h1>
      {site.tagline && <p className="muted">{site.tagline}</p>}
      <p>{site.description || 'A project built in class.'}</p>
      <p>
        It is made by {who(site)}
        {where(site)}. Questions or ideas? See the <Link to="/contact">contact page</Link>.
      </p>
    </section>
  )
}

function Privacy({ site }: { site: SiteConfig }) {
  const kept = site.dataKept ?? []
  return (
    <section aria-labelledby="privacy-title">
      <h1 id="privacy-title">Privacy</h1>
      <h2>Who runs this app</h2>
      <p>
        {site.name} is run by {who(site)}
        {where(site)}.
      </p>
      <h2>What the app keeps</h2>
      {kept.length ? (
        <ul>
          {kept.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p>This app does not keep personal information about you on a server.</p>
      )}
      {site.contactForm && <p>If you send a message through the contact form, your name, your message and the way to answer you are kept so the owner can reply (and your account id, if you are signed in). They may also reach the team’s list of enquiries, so somebody can call or write to you.</p>}
      <ul>
        <li>Your colour theme choice is kept in your own browser and never leaves it.</li>
        <li>If you press Feedback or Report this problem, the message you write is kept so the owner can read it. Do not put private details in it.</li>
      </ul>
      <h2>Asking us to remove your information</h2>
      <p>
        If you have an account, you can delete it and what the app kept about you yourself: see{' '}
        <Link to="/account/delete-info">how to delete your data</Link>. Otherwise write to {contact(site)} and say what you want removed. We will
        remove it and tell you when it is done.
      </p>
      {site.audience?.under18 && (
        <>
          <h2>If you are under 18</h2>
          <p>
            This app may be used by people under 18, so it keeps as little as possible. If you are under 18, ask a parent or guardian before you give
            your name, e-mail or any other personal detail, and ask them to write to us if something should be removed.
          </p>
        </>
      )}
      <p className="muted small">
        This page explains in plain words what the app does. It is not a legal document.
      </p>
    </section>
  )
}

function Terms({ site }: { site: SiteConfig }) {
  return (
    <section aria-labelledby="terms-title">
      <h1 id="terms-title">Terms of use</h1>
      <p>
        {site.name} is a project made by {who(site)}
        {where(site)}. By using it you agree to these simple terms.
      </p>
      <ul>
        <li>The app is offered as it is, without any promise that it is always available or free of mistakes.</li>
        <li>It may change or be switched off at any time.</li>
        <li>Be kind: do not use it to harm, cheat or bother other people, and do not try to break it.</li>
        <li>What you send to the app (for example a message) is yours; you let the owner read and use it to run the app.</li>
      </ul>
      <p>
        Questions? Write to {contact(site)}. See also the <Link to="/privacy">privacy page</Link>.
      </p>
    </section>
  )
}

function Contact({ site }: { site: SiteConfig }) {
  return (
    <section aria-labelledby="contact-title">
      <h1 id="contact-title">Contact</h1>
      {site.contactEmail ? (
        <p>
          Write to <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>. You can also use the Feedback button at the top of any page.
        </p>
      ) : (
        <p>
          The owner has not added a contact e-mail yet. For now, use the Feedback button at the top of any page. (Owner: add <code>contactEmail</code> in{' '}
          <code>src/site.json</code>.)
        </p>
      )}
      {site.contactForm && (
        <>
          <h2>Send a message</h2>
          <ContactForm />
        </>
      )}
    </section>
  )
}

/** The four standard pages as routes: `routes = [..., ...legalRoutes(site)]`. */
export function legalRoutes(site: SiteConfig): Route[] {
  return [
    { path: '/about', title: 'About', element: <About site={site} /> },
    { path: '/privacy', title: 'Privacy', element: <Privacy site={site} /> },
    { path: '/terms', title: 'Terms of use', element: <Terms site={site} /> },
    { path: '/contact', title: 'Contact', element: <Contact site={site} /> },
  ]
}
