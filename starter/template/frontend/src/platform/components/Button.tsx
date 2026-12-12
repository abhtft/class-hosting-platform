import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link } from '../router'
import { Spinner } from './feedback'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** primary (the one main action on a screen), secondary (default), ghost (quiet), danger (delete, sign out everywhere). */
  variant?: ButtonVariant
  size?: ButtonSize
  /** Shows a spinner, keeps the width, and blocks a second click while the work runs. */
  loading?: boolean
  /** An icon before the text (for example a lucide-react icon from the Icons add-on). */
  icon?: ReactNode
  /** Take the full width (handy on phones and in forms). */
  block?: boolean
}

export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', block = false, extra = '') =>
  ['ui-button', `ui-button-${variant}`, size !== 'md' ? `ui-button-${size}` : '', block ? 'ui-block' : '', extra].filter(Boolean).join(' ')

/**
 * A button that looks the same everywhere in the app.
 *
 *   <Button variant="primary" onClick={save} loading={saving}>Save</Button>
 *   <Button variant="danger" onClick={remove}>Delete</Button>
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, block = false, className = '', type = 'button', disabled, children, ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, block, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Spinner size="sm" label="" /> : icon}
      {children}
    </button>
  )
})

/**
 * A link to another page of the app that looks like a button.
 *
 *   <ButtonLink to="/notes/new" variant="primary">New note</ButtonLink>
 */
export function ButtonLink({ to, variant = 'secondary', size = 'md', block = false, className = '', children }: { to: string; variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string; children: ReactNode }) {
  return (
    <Link to={to} className={buttonClass(variant, size, block, className)}>
      {children}
    </Link>
  )
}
