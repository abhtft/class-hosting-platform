import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import ModerationPage from './moderation'
import { Link, type Route } from './router'
import { useToast } from './ui'

/**
 * A safe public form and the owner's list of what came in. They talk to the backend's class_forms helper (/forms/<name>).
 *
 *   <ContactForm />                       the Contact page shows it when site.json has "contactForm": true
 *   ...ownerRoutes()                      /owner: the owner (signed in with the address given to class_forms.configure) reads the messages,
 *                                         and /owner/moderation: approve, hide and block posts (the backend's class_moderation, moderation.tsx)
 *
 * The hidden "website" field is a honeypot for bots. Rules: AGENTS.md, "The app baseline".
 */
type Entry = { fields: Record<string, string>; created_at: number; visitor?: string }

function message(error: unknown) {
  if (error instanceof ApiError && error.code === 'not_enabled') return 'This form cannot keep messages yet: the owner has to switch on class storage.'
  return error instanceof ApiError ? error.message : 'Something went wrong.'
}

export function ContactForm({ name = 'contact' }: { name?: string }) {
  const toast = useToast()
  const [values, setValues] = useState({ name: '', reply: '', message: '' })
  const [trap, setTrap] = useState('')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function send(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setProblem('')
    try {
      await api(`/forms/${name}`, { method: 'POST', body: JSON.stringify({ fields: values, website: trap }) })
      setSent(true)
      toast('Message sent', 'success')
    } catch (e) {
      setProblem(message(e))
    } finally {
      setBusy(false)
    }
  }

  if (sent) return <p role="status">Thank you. Your message was sent.</p>
  return (
    <form onSubmit={send} className="account-form">
      <label>Your name
        <input value={values.name} maxLength={80} onChange={(e) => setValues({ ...values, name: e.target.value })} />
      </label>
      <label>How can we answer you? (an e-mail address or a phone number, optional)
        <input value={values.reply} maxLength={120} onChange={(e) => setValues({ ...values, reply: e.target.value })} />
      </label>
      <label>Your message
        <textarea value={values.message} rows={5} maxLength={1500} required onChange={(e) => setValues({ ...values, message: e.target.value })} />
      </label>
      <div className="shell-visually-hidden" aria-hidden="true">
        <label>Leave this empty
          <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </label>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <button type="submit" disabled={busy || !values.message.trim()}>{busy ? 'Sending…' : 'Send'}</button>
    </form>
  )
}

function OwnerPage({ name }: { name: string }) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    api<{ entries: Entry[] }>(`/forms/${name}/entries`).then((answer) => setEntries(answer.entries), (e) => {
      setProblem(e instanceof ApiError && e.status === 401 ? 'Please sign in with the owner\'s account to read the messages.' : message(e))
    })
  }, [name])
  return (
    <section aria-labelledby="owner-title">
      <h1 id="owner-title">Messages</h1>
      {problem && <p className="error" role="alert">{problem}</p>}
      {problem && <p><a className="button" href={`/api/auth/login?next=${encodeURIComponent('/owner')}`}>Sign in with Google</a></p>}
      {!problem && !entries && <p role="status">Loading…</p>}
      {entries && !entries.length && <p>No messages yet.</p>}
      {entries?.map((entry) => (
        <article key={entry.created_at + JSON.stringify(entry.fields)} className="account-card">
          <p className="muted">{new Date(entry.created_at * 1000).toLocaleString()}</p>
          {Object.entries(entry.fields).filter(([, value]) => value).map(([key, value]) => (
            <p key={key}><strong>{key}:</strong> {value}</p>
          ))}
        </article>
      ))}
      <p><Link to="/owner/moderation">Moderation</Link> · <Link to="/">Back to the app</Link></p>
    </section>
  )
}

/** The owner's pages: the messages of one form (default: the contact form) and moderation. Private: search engines skip them.
 *  Link to them yourself, for example from the footer. */
export function ownerRoutes(name = 'contact'): Route[] {
  return [
    { path: '/owner', title: 'Messages', private: true, element: <OwnerPage name={name} /> },
    { path: '/owner/moderation', title: 'Moderation', private: true, element: <ModerationPage /> },
  ]
}
