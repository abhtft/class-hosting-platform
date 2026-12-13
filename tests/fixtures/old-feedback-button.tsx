import { FormEvent, useState } from 'react'
import { api, ApiError } from './api'
import { contactEmail } from './HelpPage'

/**
 * App-wide feedback button: sends a short message to the backend (`POST /api/app-feedback`).
 * If class storage is off (`not_enabled`), shows a plain notice and a mailto: fallback when `contactEmail` is set.
 */
export default function FeedbackButton() {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [storageOff, setStorageOff] = useState(false)

  function resetAndClose() {
    setOpen(false)
    setMessage('')
    setSent(false)
    setError('')
    setStorageOff(false)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const trimmed = message.trim()
    if (!trimmed) {
      setError('Write a short message first.')
      return
    }
    setBusy(true)
    setError('')
    setStorageOff(false)
    try {
      await api<{ ok: boolean }>('/app-feedback', { method: 'POST', body: JSON.stringify({ message: trimmed }) })
      setSent(true)
      setMessage('')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_enabled') {
        setStorageOff(true)
        setError('Feedback is not switched on for this app yet.')
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not send feedback. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="ghost" onClick={() => setOpen((v) => !v)}>
        Feedback
      </button>

      {open && (
        <div className="feedback-backdrop" role="dialog" aria-modal="true" aria-label="Send feedback">
          <section className="feedback-box">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>Send feedback</h2>
              <button type="button" className="ghost" onClick={resetAndClose}>Close</button>
            </div>
            {sent ? (
              <p className="ok">Thank you — your feedback was sent.</p>
            ) : (
              <form onSubmit={submit} className="stack">
                <label htmlFor="app-feedback-text" className="small muted">
                  Message (up to 1000 characters)
                </label>
                <textarea
                  id="app-feedback-text"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  maxLength={1000}
                  placeholder="Share a suggestion or report a problem…"
                  required
                />
                {error && (
                  <div className="stack" role="alert">
                    <p className="error" style={{ margin: 0 }}>{error}</p>
                    {storageOff && (
                      contactEmail ? (
                        <p className="small muted" style={{ margin: 0 }}>
                          You can email <a href={`mailto:${contactEmail}`}>{contactEmail}</a> instead.
                        </p>
                      ) : (
                        <p className="small muted" style={{ margin: 0 }}>
                          Ask the app&apos;s owner to turn on Class storage or add a contact email in <code>HelpPage.tsx</code>.
                        </p>
                      )
                    )}
                  </div>
                )}
                <div className="row">
                  <button type="submit" disabled={busy || !message.trim()}>
                    {busy ? 'Sending…' : 'Send'}
                  </button>
                  <button type="button" className="ghost" onClick={resetAndClose}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  )
}
