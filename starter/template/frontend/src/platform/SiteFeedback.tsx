import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import { useRouter } from './router'
import { useToast } from './ui'

/**
 * The site's Feedback button and form. PLATFORM file (a kit update keeps it current): do not edit it.
 *
 *   <AppShell site={site} actions={<FeedbackButton />}>      in App.tsx (src/FeedbackButton.tsx re-exports this one)
 *
 * Visitors pick a type (problem, idea, design, other), say which part of the site it is about, write a one-line summary and,
 * if they want, details. The page address, window size, language and kit version are attached when the box stays ticked.
 * The message goes to POST /api/_feedback, which the PLATFORM answers (not your backend): it works with or without a backend or
 * class storage, and the site's owner and their teacher read it in the portal. The teacher can switch the form off per project;
 * the button then disappears. A kit on a platform that does not answer /_feedback yet falls back to your backend's /app-feedback.
 *
 * The window is the browser's own <dialog>: it opens above everything (so no stylesheet can hide it in the header), keeps the
 * keyboard inside, closes on Escape, and becomes a sheet from the bottom on a phone. It speaks English or Hindi (<html lang>).
 */

declare const __KIT_VERSION__: string | undefined
const KIT = typeof __KIT_VERSION__ === 'string' ? __KIT_VERSION__ : ''

type Kind = 'bug' | 'idea' | 'ux' | 'other'
type Mode = 'platform' | 'legacy' | 'off'
const MAX_SUMMARY = 140
const MAX_DETAILS = 2000

const TEXT = {
  en: {
    button: 'Feedback',
    title: 'Send feedback',
    intro: 'Tell the people who run this site what works and what does not. It takes a minute.',
    type: 'What is it about?',
    types: { bug: 'Something is broken', idea: 'An idea', ux: 'Hard to use or looks wrong', other: 'Something else' } as Record<Kind, string>,
    area: 'Where on the site?',
    thisPage: 'This page',
    wholeSite: 'The whole site',
    signIn: 'Signing in or my account',
    elsewhere: 'Somewhere else',
    summary: 'Summary',
    summaryHint: 'One line, for example “The search button does nothing”.',
    details: 'Details (optional)',
    detailsHint: { bug: 'What did you do, what did you expect, and what happened instead?', idea: 'What would you like, and why would it help?', ux: 'What was hard, or what looked wrong?', other: 'Anything that helps us understand.' } as Record<Kind, string>,
    attach: 'Attach page details',
    attachHint: 'Sent with it:',
    privacy: 'Please do not write passwords or private details. The site’s owner and their teacher read it; it is kept for up to 6 months.',
    send: 'Send feedback',
    sending: 'Sending…',
    cancel: 'Cancel',
    close: 'Close',
    thanks: 'Thank you!',
    thanksBody: 'Your feedback was sent to the people who run this site.',
    another: 'Send more',
    toast: 'Feedback sent. Thank you!',
    needSummary: 'Write a short summary first.',
    off: 'Feedback is switched off for this site.',
    failed: 'Could not send your feedback. Please try again.',
    mail: 'You can also write to',
    count: (n: number, max: number) => `${n} / ${max}`,
  },
  hi: {
    button: 'सुझाव',
    title: 'सुझाव या समस्या भेजें',
    intro: 'इस साइट को चलाने वालों को बताइए कि क्या ठीक है और क्या नहीं। बस एक मिनट लगेगा।',
    type: 'यह किस बारे में है?',
    types: { bug: 'कुछ काम नहीं कर रहा', idea: 'एक सुझाव', ux: 'इस्तेमाल में मुश्किल या गलत दिखता है', other: 'कुछ और' } as Record<Kind, string>,
    area: 'साइट पर कहाँ?',
    thisPage: 'यह पेज',
    wholeSite: 'पूरी साइट',
    signIn: 'साइन इन या मेरा खाता',
    elsewhere: 'कहीं और',
    summary: 'सार',
    summaryHint: 'एक पंक्ति, जैसे “खोज बटन काम नहीं करता”।',
    details: 'विवरण (वैकल्पिक)',
    detailsHint: { bug: 'आपने क्या किया, क्या होना चाहिए था, और क्या हुआ?', idea: 'आप क्या चाहते हैं, और इससे क्या मदद मिलेगी?', ux: 'क्या मुश्किल था, या क्या गलत दिखा?', other: 'कुछ भी जो समझने में मदद करे।' } as Record<Kind, string>,
    attach: 'पेज की जानकारी साथ भेजें',
    attachHint: 'साथ में जाएगा:',
    privacy: 'कृपया पासवर्ड या निजी जानकारी न लिखें। इसे साइट के मालिक और उनके शिक्षक पढ़ते हैं; यह 6 महीने तक रखा जाता है।',
    send: 'भेजें',
    sending: 'भेजा जा रहा है…',
    cancel: 'रद्द करें',
    close: 'बंद करें',
    thanks: 'धन्यवाद!',
    thanksBody: 'आपका सुझाव साइट चलाने वालों को भेज दिया गया है।',
    another: 'और भेजें',
    toast: 'सुझाव भेज दिया गया। धन्यवाद!',
    needSummary: 'पहले एक छोटा सार लिखें।',
    off: 'इस साइट पर सुझाव बंद हैं।',
    failed: 'सुझाव नहीं भेजा जा सका। कृपया फिर से कोशिश करें।',
    mail: 'आप यहाँ भी लिख सकते हैं:',
    count: (n: number, max: number) => `${n} / ${max}`,
  },
}
type Words = (typeof TEXT)['en']

const words = (): Words => (typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('hi') ? TEXT.hi : TEXT.en)

/** Is the form on for this site? GET /api/_feedback answers {enabled}. No answer from the platform (an older platform, or a site with
 *  no backend route at all) means: show the form and send to the backend's /app-feedback. Asked once per page load. */
let modeOnce: Promise<Mode> | null = null
function feedbackMode(): Promise<Mode> {
  modeOnce ??= api<{ enabled?: boolean }>('/_feedback')
    .then((answer) => (answer && answer.enabled === false ? 'off' : 'platform') as Mode)
    .catch((error) => (error instanceof ApiError && error.status === 0 ? 'platform' : 'legacy') as Mode)
  return modeOnce
}

/** What the "Attach page details" box sends: nothing a visitor typed, nothing that names them. */
function pageDetails(path: string) {
  return {
    path: path.slice(0, 120),
    title: (typeof document !== 'undefined' ? document.title : '').slice(0, 120),
    viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '',
    lang: (typeof navigator !== 'undefined' ? navigator.language : '').slice(0, 20),
    kit: KIT,
  }
}

/** Sends one message: to the platform, or (older platform) to the backend's /app-feedback as one line of text. */
export async function sendFeedback(message: { type: Kind; area: string; summary: string; details?: string; context?: Record<string, string> }, website = '') {
  const mode = await feedbackMode()
  if (mode === 'off') throw new ApiError(403, 'feedback_off', words().off)
  if (mode === 'platform') {
    await api('/_feedback', { method: 'POST', body: JSON.stringify({ ...message, website }) })
    return
  }
  const text = [`[${message.type}] ${message.area ? `${message.area}: ` : ''}${message.summary}`, message.details, message.context?.path ? `(page ${message.context.path})` : '']
    .filter(Boolean).join('\n').slice(0, 1000)
  await api('/app-feedback', { method: 'POST', body: JSON.stringify({ message: text }) })
}

const ICON = { bug: '⚠', idea: '💡', ux: '🎨', other: '💬' } as Record<Kind, string>

export function FeedbackButton({ contactEmail = '' }: { contactEmail?: string }) {
  const [mode, setMode] = useState<Mode | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    feedbackMode().then((m) => alive && setMode(m))
    return () => {
      alive = false
    }
  }, [])
  if (mode === 'off') return null
  const t = words()
  return (
    <>
      <button type="button" className="shell-fb-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12v3a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h7" />
          <path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L15 11.8l-3.5.7.7-3.5z" />
        </svg>
        <span>{t.button}</span>
      </button>
      <FeedbackDialog open={open} onClose={() => setOpen(false)} contactEmail={contactEmail} />
    </>
  )
}

function FeedbackDialog({ open, onClose, contactEmail }: { open: boolean; onClose: () => void; contactEmail: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const summaryRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const toast = useToast()
  const { path } = useRouter()
  const t = words()
  const [type, setType] = useState<Kind>('bug')
  const [area, setArea] = useState('page')
  const [summary, setSummary] = useState('')
  const [details, setDetails] = useState('')
  const [attach, setAttach] = useState(true)
  const [trap, setTrap] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      window.setTimeout(() => summaryRef.current?.focus(), 0)
    } else if (!open && dialog.open) dialog.close()
  }, [open])

  const areaText = area === 'page' ? `${t.thisPage} (${path})` : area === 'site' ? t.wholeSite : area === 'account' ? t.signIn : t.elsewhere

  function close() {
    if (sent) {
      setSent(false)
      setSummary('')
      setDetails('')
      setType('bug')
      setArea('page')
    }
    setProblem('')
    onClose()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const clean = summary.trim()
    if (!clean) {
      setProblem(t.needSummary)
      summaryRef.current?.focus()
      return
    }
    setBusy(true)
    setProblem('')
    try {
      await sendFeedback({ type, area: areaText.slice(0, 40), summary: clean, details: details.trim() || undefined, context: attach ? pageDetails(path) : undefined }, trap)
      setSent(true)
      toast(t.toast, 'success')
    } catch (error) {
      setProblem(error instanceof ApiError ? (error.code === 'feedback_off' ? t.off : error.message) : t.failed)
    } finally {
      setBusy(false)
    }
  }

  const ctx = pageDetails(path)
  return (
    <dialog
      ref={ref}
      className="shell-fb"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === ref.current) close() // a click on the dimmed area outside the box
      }}
    >
      <div className="shell-fb-box">
        <div className="shell-fb-head">
          <h2 id={`${id}-title`}>{sent ? t.thanks : t.title}</h2>
          <button type="button" className="shell-fb-x" onClick={close} aria-label={t.close}>
            ✕
          </button>
        </div>

        {sent ? (
          <div className="shell-fb-done" role="status">
            <div className="shell-fb-tick" aria-hidden="true">✓</div>
            <p id={`${id}-intro`}>{t.thanksBody}</p>
            <div className="shell-fb-foot">
              <button type="button" className="ui-button" onClick={() => { setSent(false); setSummary(''); setDetails('') }}>
                {t.another}
              </button>
              <button type="button" className="ui-button ui-button-primary" onClick={close}>
                {t.close}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="shell-fb-form">
            <p id={`${id}-intro`} className="shell-fb-intro">{t.intro}</p>

            <fieldset className="shell-fb-types">
              <legend>{t.type}</legend>
              {(['bug', 'idea', 'ux', 'other'] as Kind[]).map((kind) => (
                <label key={kind} className={`shell-fb-type${type === kind ? ' is-on' : ''}`}>
                  <input type="radio" name={`${id}-type`} value={kind} checked={type === kind} onChange={() => setType(kind)} />
                  <span aria-hidden="true">{ICON[kind]}</span>
                  <span>{t.types[kind]}</span>
                </label>
              ))}
            </fieldset>

            <div className="ui-field">
              <label className="ui-label" htmlFor={`${id}-area`}>{t.area}</label>
              <select id={`${id}-area`} className="ui-input" value={area} onChange={(e) => setArea(e.target.value)}>
                <option value="page">{t.thisPage} ({path})</option>
                <option value="site">{t.wholeSite}</option>
                <option value="account">{t.signIn}</option>
                <option value="other">{t.elsewhere}</option>
              </select>
            </div>

            <div className="ui-field">
              <label className="ui-label" htmlFor={`${id}-summary`}>{t.summary} <span className="shell-fb-req" aria-hidden="true">*</span></label>
              <input
                ref={summaryRef}
                id={`${id}-summary`}
                className="ui-input"
                value={summary}
                maxLength={MAX_SUMMARY}
                required
                aria-required="true"
                aria-invalid={problem === t.needSummary || undefined}
                aria-describedby={`${id}-summary-hint`}
                autoComplete="off"
                onChange={(e) => setSummary(e.target.value)}
              />
              <p id={`${id}-summary-hint`} className="ui-hint shell-fb-hintrow">
                <span>{t.summaryHint}</span>
                <span aria-live="polite">{t.count(summary.length, MAX_SUMMARY)}</span>
              </p>
            </div>

            <div className="ui-field">
              <label className="ui-label" htmlFor={`${id}-details`}>{t.details}</label>
              <textarea
                id={`${id}-details`}
                className="ui-input"
                rows={4}
                value={details}
                maxLength={MAX_DETAILS}
                placeholder={t.detailsHint[type]}
                onChange={(e) => setDetails(e.target.value)}
              />
              <p className="ui-hint shell-fb-hintrow">
                <span />
                <span>{t.count(details.length, MAX_DETAILS)}</span>
              </p>
            </div>

            <div className="shell-fb-attach">
              <label>
                <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
                <span>{t.attach}</span>
              </label>
              {attach && (
                <p className="ui-hint">
                  {t.attachHint} {[ctx.path, ctx.viewport.replace('x', '×'), ctx.lang, ctx.kit && `kit ${ctx.kit}`].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>

            <div className="shell-visually-hidden" aria-hidden="true">
              <label>
                Leave this empty
                <input tabIndex={-1} autoComplete="off" name="website" value={trap} onChange={(e) => setTrap(e.target.value)} />
              </label>
            </div>

            {problem && (
              <div className="ui-alert ui-tone-danger" role="alert">
                <div>
                  <p className="ui-alert-body" style={{ margin: 0 }}>{problem}</p>
                  {contactEmail && problem !== t.needSummary && (
                    <p className="ui-hint" style={{ margin: 0 }}>
                      {t.mail} <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
                    </p>
                  )}
                </div>
              </div>
            )}

            <p className="ui-hint shell-fb-privacy">{t.privacy}</p>

            <div className="shell-fb-foot">
              <button type="button" className="ui-button" onClick={close}>
                {t.cancel}
              </button>
              <button type="submit" className="ui-button ui-button-primary" disabled={busy} aria-busy={busy || undefined}>
                {busy ? t.sending : t.send}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  )
}
