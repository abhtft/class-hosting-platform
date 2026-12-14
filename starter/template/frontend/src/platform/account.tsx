import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, ApiError } from '../api'
import { Link } from './router'
import { saveTheme, type Theme } from './theme'
import { useConfirm, useToast } from './ui'
import type { Route } from './router'
import type { SiteConfig } from './types'

/**
 * The account pages every app with sign-in gets: Profile, Settings and My data (download it, delete the account, sign out everywhere), plus a
 * public page, /account/delete-info, that tells anyone (signed in or not) how to have their data deleted. App stores ask for that page.
 * They talk to the backend's class_account helper (/account/...), which only ever works with the signed-in visitor.
 *
 *   ...accountRoutes(site)   // in the routes of App.tsx
 *   <AccountLink />          // in the header actions: shows "Account" when someone is signed in, and applies their saved theme
 *
 * What they keep is described on the Privacy page from site.json ("dataKept"). Rules: AGENTS.md, "The app baseline".
 */
type Me = { user: { id: string; name: string; email: string } | null; sign_in: 'on' | 'local' | 'off' }
type Profile = { name: string; bio: string; public: boolean }
type Settings = { theme: Theme; language: string }

function useMe() {
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    api<Me>('/auth/me').then(setMe, () => setMe({ user: null, sign_in: 'off' }))
  }, [])
  return me
}

function signInAddress() {
  return `/api/auth/login?next=${encodeURIComponent(window.location.pathname)}`
}

/** Shows "Account" in the header for a signed-in visitor, and applies the theme they saved on the server (once per page load). */
export function AccountLink() {
  const me = useMe()
  const user = me?.user
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!user) return
    api<{ unread: number }>('/account/notices').then((answer) => setUnread(answer.unread), () => undefined)
    api<{ settings: Settings }>('/account/settings').then((answer) => {
      if (['light', 'dark', 'system'].includes(answer.settings.theme)) saveTheme(answer.settings.theme)
    }, () => undefined) // class storage may be off: the theme then stays on this device
  }, [user?.id])
  if (!user) return null
  return <Link to="/account" aria-label={unread ? `Account, ${unread} new notice${unread === 1 ? '' : 's'}` : 'Account'}>{unread ? `Account (${unread})` : 'Account'}</Link>
}

function Tabs({ here }: { here: string }) {
  const items = [['/account', 'Profile'], ['/account/notices', 'Notices'], ['/account/settings', 'Settings'], ['/account/data', 'My data']]
  return (
    <nav aria-label="Account">
      <ul className="shell-links">
        {items.map(([path, label]) => (
          <li key={path}><Link to={path} aria-current={path === here ? 'page' : undefined}>{label}</Link></li>
        ))}
      </ul>
    </nav>
  )
}

/** The frame of an account page: waits for "who am I", asks the visitor to sign in, and says plainly when the app keeps nothing on a server. */
function AccountPage({ here, title, children }: { here: string; title: string; children: (user: NonNullable<Me['user']>) => ReactNode }) {
  const me = useMe()
  if (!me) return <p role="status">Loading…</p>
  if (!me.user) {
    return (
      <>
        <h1>{title}</h1>
        <p>{me.sign_in === 'off' ? 'Sign-in is not switched on for this app, so there is no account.' : 'Please sign in to see your account.'}</p>
        {me.sign_in !== 'off' && <p><a className="button" href={signInAddress()}>Sign in with Google</a></p>}
      </>
    )
  }
  return (
    <>
      <h1>{title}</h1>
      <Tabs here={here} />
      {children(me.user)}
    </>
  )
}

function message(error: unknown) {
  if (error instanceof ApiError && error.code === 'not_enabled') return 'This app cannot keep your details yet: its owner has to switch on class storage.'
  return error instanceof ApiError ? error.message : 'Something went wrong.'
}

function ProfilePage({ under18 }: { under18: boolean }) {
  return (
    <AccountPage here="/account" title="Your profile">
      {(user) => <ProfileForm email={user.email} fallbackName={user.name} under18={under18} />}
    </AccountPage>
  )
}

function ProfileForm({ email, fallbackName, under18 }: { email: string; fallbackName: string; under18: boolean }) {
  const toast = useToast()
  const [profile, setProfile] = useState<Profile>({ name: fallbackName, bio: '', public: false })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api<{ profile: Profile }>('/account/profile').then((answer) => setProfile(answer.profile), (e) => setProblem(message(e)))
  }, [])
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setProblem('')
    try {
      const answer = await api<{ profile: Profile }>('/account/profile', { method: 'PUT', body: JSON.stringify(profile) })
      setProfile(answer.profile)
      toast('Profile saved', 'success')
    } catch (e) {
      setProblem(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={save} className="account-form">
      <p className="muted">Signed in as {email || 'your Google account'}.</p>
      <label>Name shown in the app
        <input value={profile.name} maxLength={60} required onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
      </label>
      {!under18 && (
        <>
          <label>About you (optional)
            <textarea value={profile.bio} maxLength={280} rows={3} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} />
          </label>
          <label className="account-check">
            <input type="checkbox" checked={profile.public} onChange={(e) => setProfile({ ...profile, public: e.target.checked })} /> Let other people see my name and this text
          </label>
        </>
      )}
      {under18 && <p className="muted">This app keeps only your name.</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      <button type="submit" disabled={busy || !profile.name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  )
}

type Notice = { id: string; text: string; at: number; read: boolean }

function NoticesPage() {
  return (
    <AccountPage here="/account/notices" title="Notices">
      {() => <NoticesList />}
    </AccountPage>
  )
}

function NoticesList() {
  const [notices, setNotices] = useState<Notice[] | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    api<{ notices: Notice[] }>('/account/notices')
      .then(async (answer) => {
        setNotices(answer.notices)
        if (answer.notices.some((n) => !n.read)) await api('/account/notices/read', { method: 'POST', body: '{}' }) // seeing the page marks them read
      })
      .catch((e) => setProblem(message(e)))
  }, [])
  if (problem) return <p className="error" role="alert">{problem}</p>
  if (!notices) return <p role="status">Loading…</p>
  if (!notices.length) return <p>No notices.</p>
  return (
    <ul className="account-notices">
      {notices.map((n) => (
        <li key={n.id} className="account-card">
          <p>{n.text}</p>
          <p className="muted">{new Date(n.at * 1000).toLocaleString()}{n.read ? '' : ' · new'}</p>
        </li>
      ))}
    </ul>
  )
}

function SettingsPage() {
  return (
    <AccountPage here="/account/settings" title="Settings">
      {() => <SettingsForm />}
    </AccountPage>
  )
}

function SettingsForm() {
  const toast = useToast()
  const [settings, setSettings] = useState<Settings>({ theme: 'system', language: '' })
  const [problem, setProblem] = useState('')
  useEffect(() => {
    api<{ settings: Settings }>('/account/settings').then((answer) => setSettings(answer.settings), (e) => setProblem(message(e)))
  }, [])
  async function save(next: Settings) {
    setSettings(next)
    saveTheme(next.theme) // at once on this device; the server keeps it for the next device
    setProblem('')
    try {
      await api('/account/settings', { method: 'PUT', body: JSON.stringify(next) })
      toast('Settings saved', 'success')
    } catch (e) {
      setProblem(message(e))
    }
  }
  const signOutEverywhere = useSignOutEverywhere()
  return (
    <div className="account-form">
      <label>Colour theme
        <select value={settings.theme} onChange={(e) => void save({ ...settings, theme: e.target.value as Theme })}>
          <option value="system">Match my device</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      {problem && <p className="error" role="alert">{problem}</p>}
      <h2>Devices</h2>
      <p className="muted">Signed in on a shared computer? End every session of yours, on every device.</p>
      <button type="button" className="ghost" onClick={() => void signOutEverywhere()}>Sign out everywhere</button>
    </div>
  )
}

function useSignOutEverywhere() {
  const confirm = useConfirm()
  const toast = useToast()
  return async () => {
    if (!(await confirm({ title: 'Sign out everywhere?', body: 'You will be signed out on all your devices, including this one.', confirmLabel: 'Sign out everywhere', danger: true }))) return
    try {
      await api('/account/signout-all', { method: 'POST', body: '{}' })
      window.location.assign('/')
    } catch (e) {
      toast(message(e), 'error')
    }
  }
}

function DataPage() {
  return (
    <AccountPage here="/account/data" title="My data">
      {() => <DataPanel />}
    </AccountPage>
  )
}

function DataPanel() {
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    try {
      const data = await api<unknown>('/account/export')
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'my-data.json'
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast(message(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    const sure = await confirm({
      title: 'Delete your account?',
      body: 'Your profile, settings and everything you saved in this app are removed for good. This cannot be undone.',
      confirmLabel: 'Delete my account',
      danger: true,
    })
    if (!sure) return
    try {
      await api('/account/delete', { method: 'POST', body: JSON.stringify({ confirm: true }) })
      window.location.assign('/')
    } catch (e) {
      toast(message(e), 'error')
    }
  }
  return (
    <div className="account-form">
      <h2>Download</h2>
      <p className="muted">A file with your profile, your settings and what you saved in this app.</p>
      <button type="button" onClick={() => void download()} disabled={busy}>{busy ? 'Preparing…' : 'Download my data'}</button>
      <h2>Delete</h2>
      <p className="muted">
        Removes your account and what the app kept about you, including feedback and messages you sent while signed in.{' '}
        <Link to="/account/delete-info">What is deleted</Link>
      </p>
      <button type="button" className="shell-danger" onClick={() => void remove()}>Delete my account</button>
    </div>
  )
}

/** How to have your data deleted: public, works signed out, and its address can be given to an app store. Words come from site.json. */
export function DeleteInfoPage({ site }: { site: SiteConfig }) {
  const owner = site.owner?.trim() || 'the people who made this app'
  const write = site.contactEmail ? (
    <a href={`mailto:${site.contactEmail}?subject=${encodeURIComponent(`Delete my data from ${site.name}`)}`}>{site.contactEmail}</a>
  ) : (
    <>the person who gave you this link</>
  )
  return (
    <section aria-labelledby="delete-info-title">
      <h1 id="delete-info-title">Delete your data from {site.name}</h1>
      <p>{site.name} is made by {owner}. You can have what it keeps about you deleted at any time.</p>
      <h2>If you have an account</h2>
      <ol>
        <li>
          Open <Link to="/account/data">My data</Link> and sign in with the same Google account you used here.
        </li>
        <li>
          Press <strong>Delete my account</strong> and confirm.
        </li>
      </ol>
      <p>This removes at once, for good:</p>
      <ul>
        <li>your profile, your settings and your notices;</li>
        <li>everything you saved in the app;</li>
        <li>feedback and form messages you sent while signed in;</li>
        <li>if this site shows a get-in-touch card, any request you left there with the same e-mail address.</li>
      </ul>
      <p className="muted">You can download a copy of your data first, on the same page.</p>
      <h2>If you cannot sign in, or never made an account</h2>
      <p>
        Write to {write}. Say which app it is and what you want removed. The owner removes it and tells you when it is done. Messages you sent
        without signing in carry no name, so describe them (roughly when, and what they said).
      </p>
      {site.audience?.under18 && (
        <p>If you are under 18, a parent or guardian can ask for this for you, in the same way.</p>
      )}
    </section>
  )
}

/** The account pages. The first four are private: search engines skip them, and they are not in the sitemap. */
export function accountRoutes(site: SiteConfig): Route[] {
  const under18 = Boolean(site.audience?.under18)
  return [
    { path: '/account/delete-info', title: 'Delete your data', element: <DeleteInfoPage site={site} /> },
    { path: '/account', title: 'Your profile', private: true, element: <ProfilePage under18={under18} /> },
    { path: '/account/notices', title: 'Notices', private: true, element: <NoticesPage /> },
    { path: '/account/settings', title: 'Settings', private: true, element: <SettingsPage /> },
    { path: '/account/data', title: 'My data', private: true, element: <DataPage /> },
  ]
}
