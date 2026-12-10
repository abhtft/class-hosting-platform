import { useState } from 'react'
import { api, ApiError } from './api'
import AgentPanel from './AgentPanel'
import AuthBar from './AuthBar'
import FeedbackButton from './FeedbackButton'
import HelpPage from './HelpPage'
import { legalRoutes } from './LegalPages'
import StudyPanel from './StudyPanel'
import { AccountLink, AppShell, Routes, accountRoutes, ownerRoutes, type Route } from './platform'
import site from './site.json'

/**
 * Starter app. The frame (header, footer, page routes, the "page not found" page, the crash screen, messages, the theme switch) comes from the
 * platform's shell in src/platform/ and the app's own details are in src/site.json. Add a page by adding a route below (and a link in site.json).
 *
 * The home page shows the two things every project needs:
 *  - calling your backend:  api('/health')          -> GET  /api/health
 *  - calling the class AI:  api('/ask', {...})      -> POST /api/ask   (the BACKEND talks to the AI; the key never reaches the browser)
 */
function Home() {
  const [status, setStatus] = useState('')
  const [prompt, setPrompt] = useState('Give me one idea for a school project.')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function checkBackend() {
    setError('')
    try {
      const result = await api<{ ok: boolean }>('/health')
      setStatus(result.ok ? 'The backend is working.' : 'The backend answered, but not as expected.')
    } catch (e) {
      setStatus('')
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
    }
  }

  async function askAi() {
    setBusy(true)
    setError('')
    setAnswer('')
    try {
      const result = await api<{ answer: string }>('/ask', { method: 'POST', body: JSON.stringify({ prompt }) })
      setAnswer(result.answer)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>{site.name}</h1>
      <p className="muted">Edit <code>frontend/src/App.tsx</code> and <code>backend/app.py</code>, then push to GitHub: it deploys by itself.</p>

      <section>
        <h2>1. Is the backend alive?</h2>
        <button onClick={checkBackend}>Check backend</button>
        {status && <p className="ok">{status}</p>}
      </section>

      <section>
        <h2>2. Ask the class AI</h2>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} maxLength={500} />
        <button onClick={askAi} disabled={busy || !prompt.trim()}>{busy ? 'Thinking…' : 'Ask'}</button>
        {answer && <p className="answer">{answer}</p>}
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <StudyPanel />
      <AgentPanel />
    </>
  )
}

// One entry per page (see docs/APP_BASELINE.md for paths that match a whole section). Any other address shows the "page not found" page.
const routes: Route[] = [
  { path: '/', title: 'Home', element: <Home /> },
  { path: '/help', title: 'Help', element: <HelpPage /> },
  ...legalRoutes(site), // About, Privacy, Terms, Contact: filled in from site.json
  ...accountRoutes(site), // Profile, Notices, Settings, My data (they work once sign-in is on: npm run signin -- on)
  ...ownerRoutes(), // /owner: the owner reads the messages sent through the Contact form (site.json "contactForm": true)
]

export default function App() {
  return (
    <AppShell
      site={site}
      actions={
        <>
          <AccountLink />
          <AuthBar />
          <FeedbackButton />
        </>
      }
    >
      <Routes routes={routes} siteName={site.name} description={site.description} />
    </AppShell>
  )
}
