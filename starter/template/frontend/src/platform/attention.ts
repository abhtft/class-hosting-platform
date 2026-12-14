/*
 * The attention manager: at most one floating thing on the screen at a time. PLATFORM file (a kit update keeps it current): do not edit it.
 *
 * Floating things are the "new version" bar, the platform's lead card pill, the install offer and the app's messages (toasts). Each one asks
 * for the screen; the manager shows the most important one and the rest wait their turn:
 *
 *   messages (toast) 40  >  new version bar (update) 30  >  lead card (lead) 20  >  install offer (install) 10
 *
 * AppShell loads it, so every app built on the platform has it. The plain scripts in public/ (install.js, app-update.js) and the platform's lead
 * card use it through window.classAttention when it is there, and behave as before when it is not. Older copies of install.js and
 * app-update.js that do not know about it are still kept to one at a time: their bars are recognised and wait their turn.
 *
 * The install offer is never shown on the first visit: it waits for a second visit on this device, or for a moment the app marks with
 * <InstallOffer>. "Not now" is remembered for 30 days on this device. Stored on the device only (localStorage "class-attention"):
 * the number of visits, whether the visitor did something the app marked, and the "Not now" dates. Nothing is sent anywhere.
 */

export type AttentionRequest = { priority?: number; show: () => void; hide: () => void }

export interface ClassAttention {
  version: 1
  /** Ask for the screen. `show` runs when it is this one's turn, `hide` when something more important comes. Asking again replaces it. */
  request(name: string, options: AttentionRequest): void
  /** Done (closed, installed, sent): give the screen to the next one. */
  release(name: string): void
  /** "Not now": release and do not ask again on this device for `days` (30 by default). */
  notNow(name: string, days?: number): void
  snoozed(name: string): boolean
  /** The name of what is on the screen now, or null. */
  holder(): string | null
  /** Visits on this device, counting this one (a visit is one browser tab session). */
  visits(): number
  /** True once the visitor did something the app marked with <InstallOffer>. */
  engaged(): boolean
  markEngaged(): void
  /** The app placed its own button for this in the page (<InstallOffer> is 'install', <InquiryCta> is 'inquiry'). */
  setInline(name: string, on: boolean): void
  inline(name: string): boolean
  reducedMotion(): boolean
}

export const PRIORITY: Record<string, number> = { toast: 40, update: 30, lead: 20, install: 10 }
export const NOT_NOW_DAYS = 30
const KEY = 'class-attention'
const VISIT_KEY = 'class-attention-visit'
const DAY = 86_400_000

type Saved = { visits: number; engaged: boolean; notNow: Record<string, number> }
type Entry = AttentionRequest & { name: string; priority: number; order: number }

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Builds a manager for one window. Exported for the tests; the app uses the one AppShell installs on window.classAttention. */
export function createAttention(win: any): ClassAttention {
  const storage = (kind: 'localStorage' | 'sessionStorage') => {
    try {
      return win[kind] ?? null
    } catch {
      return null // a browser with storage switched off throws on access
    }
  }
  const local = storage('localStorage')
  const session = storage('sessionStorage')
  const now = () => (typeof win.Date?.now === 'function' ? win.Date.now() : Date.now())

  const load = (): Saved => {
    try {
      const data = JSON.parse(local?.getItem(KEY) ?? 'null')
      if (data && typeof data === 'object') {
        return { visits: Number(data.visits) || 0, engaged: data.engaged === true, notNow: data.notNow && typeof data.notNow === 'object' ? data.notNow : {} }
      }
    } catch {
      /* unreadable: start again */
    }
    return { visits: 0, engaged: false, notNow: {} }
  }
  let saved = load()
  const save = () => {
    try {
      local?.setItem(KEY, JSON.stringify(saved))
    } catch {
      /* full or switched off: it only means the offer may come back sooner */
    }
  }

  // one visit per tab session
  try {
    if (session && !session.getItem(VISIT_KEY)) {
      session.setItem(VISIT_KEY, '1')
      saved.visits += 1
      save()
    }
  } catch {
    /* no session storage: visits are not counted, so the install offer waits for a marked moment */
  }

  const entries = new Map<string, Entry>()
  const inlineNames = new Set<string>()
  let current: Entry | null = null
  let order = 0

  const snoozed = (name: string) => {
    const until = Number(saved.notNow[name]) || 0
    return until > now()
  }
  const hasOwnInstallButton = () => {
    try {
      return Boolean(win.document?.querySelector?.('[data-class-install]'))
    } catch {
      return false
    }
  }
  const eligible = (entry: Entry) => {
    if (snoozed(entry.name)) return false
    if (entry.name === 'install') {
      if (inlineNames.has('install') || hasOwnInstallButton()) return false
      return saved.visits >= 2 || saved.engaged
    }
    return true
  }
  const call = (fn: () => void) => {
    try {
      fn()
    } catch {
      /* one broken script must not stop the others */
    }
  }
  const changed = () => {
    try {
      win.dispatchEvent?.(new win.Event('class-attention-change'))
    } catch {
      /* no events in this window */
    }
  }
  const settle = () => {
    let best: Entry | null = null
    for (const entry of entries.values()) {
      if (!eligible(entry)) continue
      if (!best || entry.priority > best.priority || (entry.priority === best.priority && entry.order < best.order)) best = entry
    }
    if (best === current) return
    const before = current
    current = best
    if (before) call(before.hide)
    if (best) call(best.show)
  }

  const api: ClassAttention = {
    version: 1,
    request(name, options) {
      const old = entries.get(name)
      const entry: Entry = { ...options, name, priority: options.priority ?? PRIORITY[name] ?? 0, order: old?.order ?? order++ }
      if (old && current === old) {
        current = entry // the same thing asked again: keep it on screen with its new callbacks
        entries.set(name, entry)
        settle()
        if (current === entry) call(entry.show)
        return
      }
      entries.set(name, entry)
      settle()
      if (current !== entry) call(entry.hide) // not its turn (or not allowed yet): make sure it is out of sight
    },
    release(name) {
      const entry = entries.get(name)
      if (!entry) return
      entries.delete(name)
      if (current === entry) {
        current = null
        call(entry.hide)
      }
      settle()
    },
    notNow(name, days = NOT_NOW_DAYS) {
      saved.notNow[name] = now() + days * DAY
      save()
      api.release(name)
      changed()
    },
    snoozed,
    holder: () => current?.name ?? null,
    visits: () => saved.visits,
    engaged: () => saved.engaged,
    markEngaged() {
      if (saved.engaged) return
      saved.engaged = true
      save()
      settle()
      changed()
    },
    setInline(name, on) {
      if (on === inlineNames.has(name)) return
      if (on) inlineNames.add(name)
      else inlineNames.delete(name)
      if (current && !eligible(current)) {
        const was = current
        current = null
        call(was.hide)
      }
      settle()
      changed()
    },
    inline: (name) => inlineNames.has(name),
    reducedMotion() {
      try {
        return Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      } catch {
        return false
      }
    },
  }
  return api
}

/** Bars from older copies of install.js and app-update.js (they do not call the manager): recognised by their class or id, and made to wait. */
const LEGACY: Array<{ selector: string; name: string; skip?: (el: Element) => boolean }> = [
  { selector: '.install-bar:not([data-attention])', name: 'install' },
  // the full-screen "This app was updated" notice is a blocking screen, not a floating bar: it is never held back
  { selector: '#app-update-bar:not([data-attention])', name: 'update', skip: (el) => el.getAttribute('role') === 'alertdialog' },
]

function adoptLegacy(win: any, manager: ClassAttention) {
  const doc = win.document
  if (!doc?.body || typeof doc.querySelectorAll !== 'function') return
  const adopted = new Map<Element, string>()
  const scan = () => {
    for (const { selector, name, skip } of LEGACY) {
      for (const el of Array.from(doc.querySelectorAll(selector) as ArrayLike<Element>)) {
        if (adopted.has(el) || skip?.(el)) continue
        adopted.set(el, name)
        manager.request(name, {
          show: () => el.removeAttribute('data-attention-wait'),
          hide: () => el.setAttribute('data-attention-wait', ''),
        })
      }
    }
    for (const [el, name] of adopted) {
      if (!el.isConnected) {
        adopted.delete(el)
        manager.release(name)
      }
    }
  }
  scan()
  if (typeof win.MutationObserver === 'function') new win.MutationObserver(scan).observe(doc.body, { childList: true })
}

/** Puts the manager on window.classAttention once (AppShell imports this file). A manager already there (another copy) is kept. */
export function installAttention(win: any = typeof window === 'undefined' ? undefined : window): ClassAttention | null {
  if (!win) return null
  if (win.classAttention?.version === 1) return win.classAttention as ClassAttention
  const manager = createAttention(win)
  win.classAttention = manager
  adoptLegacy(win, manager)
  try {
    win.dispatchEvent?.(new win.Event('class-attention-ready'))
  } catch {
    /* no events in this window */
  }
  return manager
}

/** The manager in this page, or null (tests and server rendering). */
export function attention(): ClassAttention | null {
  return typeof window === 'undefined' ? null : ((window as any).classAttention ?? null)
}

installAttention()
