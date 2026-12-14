import { useEffect, useState, type ReactNode } from 'react'
import { attention, type ClassAttention } from './attention'
import { Button, ButtonLink, type ButtonVariant } from './components'
import { useRouter } from './router'

/*
 * Two buttons an app places in its own pages, instead of something floating over them. PLATFORM file: do not edit it.
 *
 *   <InstallOffer />   an "install this app" card, right after something worth coming back for (a saved result, a booking, a finished quiz)
 *   <InquiryCta />     a button that opens the class platform's enquiry card where it fits the page (a course page, a price list)
 */

type InstallState = 'prompt' | 'ios' | 'installed' | 'none'
type LeadPrefill = { interest?: string }

declare global {
  interface Window {
    classAttention?: ClassAttention
    /** Set by public/install.js. */
    classInstall?: { state: () => InstallState; install: () => Promise<string> }
    /** Set by the platform's lead card when the teacher has it switched on for this site. */
    classLead?: { open: (prefill?: LeadPrefill) => void }
  }
}

const installState = (): InstallState => (typeof window === 'undefined' ? 'none' : (window.classInstall?.state() ?? 'none'))
const leadReady = () => typeof window !== 'undefined' && typeof window.classLead?.open === 'function'

const IPHONE_STEPS = [
  'Tap the Share button at the bottom of Safari (the square with an arrow).',
  'Scroll down and tap "Add to Home Screen".',
  'Tap "Add". The icon opens the app full screen.',
]

/**
 * Offers to install the app, inside the page. Place it where a visitor has just done something worth coming back for:
 *
 *   {saved && <InstallOffer text="Your scores stay one tap away." />}
 *
 * It shows only when the browser can install the app (or on iPhone and iPad, with the three home-screen steps), and never when the app is
 * already installed. While it is on the page the floating install button stays away; once it has been placed, the floating offer may
 * come on later pages too. "Not now" hides both for 30 days on this device. Needs public/install.js (it is in the starter).
 */
export function InstallOffer({ title = 'Keep this app on your device', text, className = '' }: { title?: string; text?: ReactNode; className?: string }) {
  const [state, setState] = useState<InstallState>(installState)
  const [later, setLater] = useState(() => attention()?.snoozed('install') ?? false)
  const [steps, setSteps] = useState(false)

  useEffect(() => {
    const manager = attention()
    manager?.markEngaged()
    manager?.setInline('install', true)
    const update = () => setState(installState())
    update() // install.js may have changed its state between the first render and now
    window.addEventListener('class-install-change', update)
    return () => {
      window.removeEventListener('class-install-change', update)
      manager?.setInline('install', false)
    }
  }, [])

  if (later || (state !== 'prompt' && state !== 'ios')) return null
  const install = () => {
    if (state === 'ios') setSteps((open) => !open)
    else void window.classInstall?.install()
  }
  const notNow = () => {
    attention()?.notNow('install')
    setLater(true)
  }
  return (
    <section className={`ui-card shell-install-offer ${className}`.trim()} aria-label={title}>
      <p className="ui-card-title">{title}</p>
      {text && <p className="ui-muted shell-install-text">{text}</p>}
      {steps && (
        <ol className="shell-install-steps">
          {IPHONE_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <div className="shell-install-actions">
        <Button variant="primary" onClick={install} aria-expanded={state === 'ios' ? steps : undefined}>
          {state === 'ios' ? 'Add to Home Screen' : 'Install app'}
        </Button>
        <Button variant="ghost" onClick={notNow}>
          Not now
        </Button>
      </div>
    </section>
  )
}

/**
 * A button that opens the class platform's enquiry card, placed where it fits the page:
 *
 *   <InquiryCta interest="Class 10 maths batch">Ask about this batch</InquiryCta>
 *
 * While it is on the page the floating "Enquire" button is hidden; the teacher's own timing (after some seconds, on scroll or when leaving)
 * still applies. When the teacher has the enquiry card switched off it links to the contact page instead (`fallbackTo`, "" for nothing).
 */
export function InquiryCta({
  children = 'Ask a question',
  interest,
  fallbackTo = '/contact',
  variant = 'primary',
  className = '',
}: {
  children?: ReactNode
  interest?: string
  fallbackTo?: string
  variant?: ButtonVariant
  className?: string
}) {
  const [ready, setReady] = useState(leadReady)
  const { known } = useRouter()

  useEffect(() => {
    const manager = attention()
    manager?.setInline('inquiry', true)
    const update = () => setReady(leadReady())
    update()
    window.addEventListener('class-lead-ready', update)
    return () => {
      window.removeEventListener('class-lead-ready', update)
      manager?.setInline('inquiry', false)
    }
  }, [])

  if (ready) {
    return (
      <Button variant={variant} className={className} onClick={() => window.classLead?.open(interest ? { interest } : undefined)}>
        {children}
      </Button>
    )
  }
  if (fallbackTo && known.includes(fallbackTo)) {
    return (
      <ButtonLink to={fallbackTo} variant={variant} className={className}>
        {children}
      </ButtonLink>
    )
  }
  return null
}
