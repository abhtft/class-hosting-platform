import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api'

/**
 * Loading data from your backend, with the three states every screen needs (loading, error, data), done the same way everywhere.
 *
 *   const notes = useApi<{ notes: Note[] }>('/notes')
 *   if (notes.loading) return <Skeleton lines={3} />
 *   if (notes.error) return <Alert tone="danger" title="Could not load the notes" action={<Button onClick={notes.reload}>Try again</Button>}>{notes.error}</Alert>
 *   if (!notes.data?.notes.length) return <EmptyState title="No notes yet" />
 *   return <NoteList notes={notes.data.notes} />
 *
 * Sending data (a form, a delete) with useSend: it keeps `busy`, the error and each field's problem from the backend, and reloads what changed:
 *
 *   const save = useSend<Note>('POST', '/notes', { reload: ['/notes'] })
 *   await save.send({ text })          // returns the answer, or undefined after a problem (save.error / save.fields say what)
 *
 * Answers are kept for a short while (30 s) per address, so going back to a page shows the last data at once and then refreshes it.
 * PLATFORM file: do not edit it.
 */
type Entry = { data: unknown; at: number }
const cache = new Map<string, Entry>()
const listeners = new Map<string, Set<() => void>>()
const FRESH_MS = 30_000

function message(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong.'
}

/** Mark addresses as changed: every useApi showing one of them loads it again. Call it after you change data some other way. */
export function reloadApi(...paths: string[]) {
  for (const path of paths) {
    for (const key of [...cache.keys()]) if (key === path || key.startsWith(`${path}?`)) cache.delete(key)
    for (const [key, set] of listeners) if (key === path || key.startsWith(`${path}?`)) set.forEach((fn) => fn())
  }
}

export type ApiState<T> = { data: T | undefined; error: string; loading: boolean; reload: () => void }

/**
 * GET `path` (relative to /api) and keep it up to date. Pass null to wait (for example until you know an id).
 * `loading` is true only while there is nothing to show yet; a refresh keeps the old data on screen.
 */
export function useApi<T>(path: string | null): ApiState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: string; loading: boolean }>(() => {
    const hit = path ? cache.get(path) : undefined
    return { data: hit?.data as T | undefined, error: '', loading: Boolean(path) && !hit }
  })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    if (!path) return
    let set = listeners.get(path)
    if (!set) listeners.set(path, (set = new Set()))
    set.add(reload)
    return () => {
      set?.delete(reload)
    }
  }, [path, reload])

  useEffect(() => {
    if (!path) {
      setState({ data: undefined, error: '', loading: false })
      return
    }
    let live = true
    const hit = cache.get(path)
    if (hit && tick === 0 && Date.now() - hit.at < FRESH_MS) {
      setState({ data: hit.data as T, error: '', loading: false })
      return
    }
    setState((now) => ({ data: hit ? (hit.data as T) : now.data, error: '', loading: !hit && now.data === undefined }))
    api<T>(path).then(
      (data) => {
        cache.set(path, { data, at: Date.now() })
        if (live) setState({ data, error: '', loading: false })
      },
      (error) => {
        if (live) setState((now) => ({ data: now.data, error: message(error), loading: false }))
      },
    )
    return () => {
      live = false
    }
  }, [path, tick])

  return { ...state, reload }
}

export type SendState<T> = {
  send: (body?: unknown) => Promise<T | undefined>
  busy: boolean
  error: string
  /** One message per form field from the backend's schema check, for example { text: 'Note is required.' }. */
  fields: Record<string, string>
  reset: () => void
}

/** POST, PUT, PATCH or DELETE to `path`; `reload` lists the addresses to load again after it worked. */
export function useSend<T = unknown>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, options: { reload?: string[] } = {}): SendState<T> {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const reloadRef = useRef(options.reload)
  reloadRef.current = options.reload
  const send = useCallback(
    async (body?: unknown) => {
      setBusy(true)
      setError('')
      setFields({})
      try {
        const answer = await api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
        if (reloadRef.current?.length) reloadApi(...reloadRef.current)
        return answer
      } catch (e) {
        setError(message(e))
        const f = (e as { fields?: unknown })?.fields
        if (f && typeof f === 'object') setFields(f as Record<string, string>)
        return undefined
      } finally {
        setBusy(false)
      }
    },
    [method, path],
  )
  const reset = useCallback(() => {
    setError('')
    setFields({})
  }, [])
  return { send, busy, error, fields, reset }
}
