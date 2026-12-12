import type { ReactNode } from 'react'

export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'

/**
 * A message box inside the page (for a message that disappears by itself, use useToast()).
 *
 *   <Alert tone="danger" title="Could not save">{error}</Alert>
 */
export function Alert({ tone = 'info', title, children, action }: { tone?: Exclude<Tone, 'neutral'>; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`ui-alert ui-tone-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <div>
        {title && <p className="ui-alert-title">{title}</p>}
        {children && <div className="ui-alert-body">{children}</div>}
      </div>
      {action}
    </div>
  )
}

/** A small label: a status, a count, a category.  <Badge tone="success">Paid</Badge> */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`ui-badge ui-tone-${tone}`}>{children}</span>
}

/** A turning circle while something loads. `label` is read by screen readers (pass "" when the text next to it already says it). */
export function Spinner({ size = 'md', label = 'Loading' }: { size?: 'sm' | 'md' | 'lg'; label?: string }) {
  return (
    <span className={`ui-spinner ui-spinner-${size}`} role={label ? 'status' : undefined} aria-hidden={label ? undefined : true}>
      {label && <span className="shell-visually-hidden">{label}</span>}
    </span>
  )
}

/**
 * A grey shape where content will appear: it keeps the page from jumping when the data arrives.
 *
 *   {loading ? <Skeleton lines={3} /> : <NoteList notes={data} />}
 */
export function Skeleton({ lines = 1, height }: { lines?: number; height?: number | string }) {
  return (
    <div className="ui-skeleton-group" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="ui-skeleton" style={{ height: height ?? undefined, width: lines > 1 && i === lines - 1 ? '60%' : undefined }} />
      ))}
    </div>
  )
}

/**
 * What a list shows when it has nothing in it yet: say what will be here, and the one action that fills it.
 *
 *   <EmptyState title="No notes yet" action={<ButtonLink to="/new" variant="primary">Write the first note</ButtonLink>}>Your notes appear here.</EmptyState>
 */
export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="ui-empty">
      {icon && <div className="ui-empty-icon" aria-hidden="true">{icon}</div>}
      <p className="ui-empty-title">{title}</p>
      {children && <p className="ui-muted">{children}</p>}
      {action}
    </div>
  )
}
