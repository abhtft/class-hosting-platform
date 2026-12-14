import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { attention } from './attention'

/**
 * Small messages and confirmations, the same everywhere in the app.
 *
 *   const toast = useToast();      toast('Saved'); toast('Could not save', 'error')
 *   const confirm = useConfirm();  if (await confirm({ title: 'Delete this note?', confirmLabel: 'Delete', danger: true })) { ... }
 *
 * Use a confirmation before anything that cannot be undone (deleting, signing everyone out).
 */
type ToastKind = 'info' | 'success' | 'error'
type Toast = { id: number; message: string; kind: ToastKind }
type ConfirmOptions = { title: string; body?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
type Ui = { toast: (message: string, kind?: ToastKind) => void; confirm: (options: ConfirmOptions) => Promise<boolean> }

const UiContext = createContext<Ui | null>(null)

export function useToast() {
  const ui = useContext(UiContext)
  if (!ui) throw new Error('useToast needs the app to be inside <AppShell>.')
  return ui.toast
}

export function useConfirm() {
  const ui = useContext(UiContext)
  if (!ui) throw new Error('useConfirm needs the app to be inside <AppShell>.')
  return ui.confirm
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [asking, setAsking] = useState<{ options: ConfirmOptions; resolve: (answer: boolean) => void } | null>(null)
  const nextId = useRef(1)

  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = nextId.current++
    setToasts((list) => [...list.slice(-3), { id, message, kind }])
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), kind === 'error' ? 8000 : 4500)
  }, [])

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setAsking({ options, resolve })
      }),
    [],
  )

  const answer = useCallback(
    (value: boolean) => {
      asking?.resolve(value)
      setAsking(null)
    },
    [asking],
  )

  // Messages are the most important floating thing: while one shows, the install offer, the lead card pill and the update bar wait (attention.ts).
  const showing = toasts.length > 0
  useEffect(() => {
    const manager = attention()
    if (!manager) return
    if (showing) manager.request('toast', { show: () => {}, hide: () => {} })
    else manager.release('toast')
  }, [showing])

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm])
  return (
    <UiContext.Provider value={value}>
      {children}
      <div className="shell-toasts" aria-live="polite">
        {toasts.map((t) => (
          <p key={t.id} className={`shell-toast shell-toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.message}
          </p>
        ))}
      </div>
      {asking && <ConfirmDialog options={asking.options} onAnswer={answer} />}
    </UiContext.Provider>
  )
}

function ConfirmDialog({ options, onAnswer }: { options: ConfirmOptions; onAnswer: (value: boolean) => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const before = useRef<Element | null>(null)

  useEffect(() => {
    before.current = document.activeElement
    cancelRef.current?.focus() // the safe choice has the focus
    return () => {
      if (before.current instanceof HTMLElement) before.current.focus()
    }
  }, [])

  function onKey(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onAnswer(false)
    } else if (event.key === 'Tab') {
      // keep the focus inside the dialog
      const first = cancelRef.current
      const last = confirmRef.current
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
  }

  return (
    <div className="shell-backdrop" onKeyDown={onKey}>
      <div className="shell-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={options.body ? 'confirm-body' : undefined}>
        <h2 id="confirm-title">{options.title}</h2>
        {options.body && <p id="confirm-body">{options.body}</p>}
        <div className="ui-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" ref={cancelRef} className="ui-button ui-button-secondary" onClick={() => onAnswer(false)}>
            {options.cancelLabel ?? 'Cancel'}
          </button>
          <button type="button" ref={confirmRef} className={`ui-button ${options.danger ? 'ui-button-danger' : 'ui-button-primary'}`} onClick={() => onAnswer(true)}>
            {options.confirmLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  )
}
