import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from '../api'
import { Link } from './router'
import { useConfirm, useToast } from './ui'

/**
 * The owner's moderation page, /owner/moderation (in ownerRoutes()). It talks to the backend's class_moderation helper (/moderation):
 * posts waiting for approval (under-18 apps), recent posts with Hide / Show, blocking a visitor, and the owner's extra word list.
 * Only the owner (signed in with an address given to class_moderation.configure) can use it. Rules: AGENTS.md, "Keeping posts kind".
 */
type Post = { collection: string; id: string; text: string; visitor: string; state: 'visible' | 'pending' | 'hidden'; created_at: number | null }
type Blocked = { id: string; at: number }
type Overview = { collections: string[]; under_18: boolean; pending: Post[]; recent: Post[]; words: string[]; blocked: Blocked[]; default_words: number }

const short = (id: string) => (id ? `visitor …${id.slice(-6)}` : 'signed out')
const when = (seconds: number | null) => (seconds ? new Date(seconds * 1000).toLocaleString() : '')

function problemText(error: unknown) {
  if (!(error instanceof ApiError)) return 'Something went wrong.'
  if (error.status === 401) return "Please sign in with the owner's account to moderate."
  if (error.code === 'not_enabled') return 'Moderation needs class storage. Ask your teacher to switch it on.'
  if (error.status === 404) return "Moderation is not set up in this app's backend yet (class_moderation, see AGENTS.md \"Keeping posts kind\")."
  return error.message
}

function ModerationPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const [data, setData] = useState<Overview | null>(null)
  const [problem, setProblem] = useState<{ text: string; signIn: boolean } | null>(null)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<Overview>('/moderation').then((answer) => {
      setData(answer)
      setWords(answer.words.join('\n'))
      setProblem(null)
    }, (e) => setProblem({ text: problemText(e), signIn: e instanceof ApiError && e.status === 401 }))
  }, [])
  useEffect(load, [load])

  async function act(action: string, body: Record<string, string>, done: string) {
    setBusy(true)
    try {
      await api(`/moderation/${action}`, { method: 'POST', body: JSON.stringify(body) })
      toast(done, 'success')
      load()
    } catch (e) {
      toast(problemText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function block(visitor: string) {
    if (!(await confirm({ title: 'Block this visitor?', body: 'They will not be able to post, and their posts are hidden from everyone else. You can unblock them later.', confirmLabel: 'Block', danger: true }))) return
    act('block', { visitor }, 'Visitor blocked')
  }

  async function saveWords() {
    const list = words.split('\n').map((w) => w.trim()).filter(Boolean)
    setBusy(true)
    try {
      const answer = await api<{ words: string[] }>('/moderation/words', { method: 'POST', body: JSON.stringify({ words: list }) })
      setWords(answer.words.join('\n'))
      toast('Word list saved', 'success')
    } catch (e) {
      toast(problemText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const card = (post: Post, buttons: ReactNode) => (
    <article key={`${post.collection}/${post.id}`} className="account-card">
      <p>{post.text}</p>
      <p className="muted">{[post.collection, short(post.visitor), when(post.created_at), post.state === 'hidden' ? 'hidden' : ''].filter(Boolean).join(' · ')}</p>
      <p>{buttons}</p>
    </article>
  )
  const key = (post: Post) => ({ collection: post.collection, id: post.id })

  return (
    <section aria-labelledby="moderation-title">
      <h1 id="moderation-title">Moderation</h1>
      {problem && <p className="error" role="alert">{problem.text}</p>}
      {problem?.signIn && <p><a className="button" href={`/api/auth/login?next=${encodeURIComponent('/owner/moderation')}`}>Sign in with Google</a></p>}
      {!problem && !data && <p role="status">Loading…</p>}
      {data && (
        <>
          <h2>Waiting for your approval</h2>
          {!data.under_18 && !data.pending.length && <p className="muted">Posts appear at once. On an app for people under 18 a new visitor's first post waits here.</p>}
          {data.under_18 && !data.pending.length && <p>Nothing is waiting.</p>}
          {data.pending.map((post) => card(post, <>
            <button type="button" disabled={busy} onClick={() => act('approve', key(post), 'Approved: their next posts appear at once')}>Approve</button>{' '}
            <button type="button" disabled={busy} onClick={() => act('hide', key(post), 'Hidden')}>Hide</button>{' '}
            {post.visitor && <button type="button" disabled={busy} onClick={() => block(post.visitor)}>Block visitor</button>}
          </>))}

          <h2>Recent posts</h2>
          {!data.collections.length && <p className="muted">No post collections are listed yet: add them to class_moderation.configure(post_collections=[...]) in the backend.</p>}
          {data.collections.length > 0 && !data.recent.length && <p>No posts yet.</p>}
          {data.recent.map((post) => card(post, <>
            {post.state === 'hidden'
              ? <button type="button" disabled={busy} onClick={() => act('show', key(post), 'Shown again')}>Show</button>
              : <button type="button" disabled={busy} onClick={() => act('hide', key(post), 'Hidden')}>Hide</button>}{' '}
            {post.visitor && !data.blocked.some((b) => b.id === post.visitor) && <button type="button" disabled={busy} onClick={() => block(post.visitor)}>Block visitor</button>}
          </>))}

          <h2>Blocked visitors</h2>
          {!data.blocked.length && <p>Nobody is blocked.</p>}
          {data.blocked.map((b) => (
            <p key={b.id}>{short(b.id)} <span className="muted">since {when(b.at)}</span>{' '}
              <button type="button" disabled={busy} onClick={() => act('unblock', { visitor: b.id }, 'Unblocked')}>Unblock</button>
            </p>
          ))}

          <h2>Words to refuse</h2>
          <p className="muted">A post with one of these words is refused with a polite message. The app already refuses {data.default_words} common rude words in English, Hindi and Hinglish. One word per line; end a word with * to catch longer words that start with it.</p>
          <label>Your extra words
            <textarea rows={6} value={words} onChange={(e) => setWords(e.target.value)} />
          </label>
          <p><button type="button" disabled={busy} onClick={saveWords}>Save words</button></p>
        </>
      )}
      <p><Link to="/owner">Messages</Link> · <Link to="/">Back to the app</Link></p>
    </section>
  )
}

export default ModerationPage
