import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

/**
 * Form fields with the label, a hint and the error message already wired for screen readers.
 * Give each one a `label`; pass `error` (a string) to show what is wrong under the field.
 *
 *   <Input label="E-mail" name="email" type="email" required error={errors.email} />
 *   <Textarea label="Message" name="message" rows={4} hint="At most 500 characters." />
 *   <Select label="Class" name="class" options={['9A', '9B']} />
 *   <Checkbox label="Remember me" name="remember" />
 *   <Switch label="Dark mode" checked={dark} onChange={(e) => setDark(e.target.checked)} />
 */
type FieldExtras = { label: ReactNode; hint?: ReactNode; error?: string | null; className?: string }

function useFieldIds(id: string | undefined, hint: unknown, error: unknown) {
  const auto = useId()
  const fieldId = id ?? auto
  const hintId = hint ? `${fieldId}-hint` : undefined
  const errorId = error ? `${fieldId}-error` : undefined
  return { fieldId, hintId, errorId, describedBy: [hintId, errorId].filter(Boolean).join(' ') || undefined }
}

function Frame({ fieldId, label, hint, hintId, error, errorId, required, className, children }: { fieldId: string; label: ReactNode; hint?: ReactNode; hintId?: string; error?: string | null; errorId?: string; required?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={`ui-field ${error ? 'ui-field-invalid' : ''} ${className ?? ''}`.trim()}>
      <label htmlFor={fieldId} className="ui-label">
        {label}
        {required && <span className="ui-required" aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && <p id={hintId} className="ui-hint">{hint}</p>}
      {error && <p id={errorId} className="ui-error">{error}</p>}
    </div>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & FieldExtras>(function Input({ label, hint, error, className, id, ...rest }, ref) {
  const ids = useFieldIds(id, hint, error)
  return (
    <Frame fieldId={ids.fieldId} label={label} hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} required={rest.required} className={className}>
      <input ref={ref} id={ids.fieldId} className="ui-input" aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest} />
    </Frame>
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & FieldExtras>(function Textarea({ label, hint, error, className, id, rows = 4, ...rest }, ref) {
  const ids = useFieldIds(id, hint, error)
  return (
    <Frame fieldId={ids.fieldId} label={label} hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} required={rest.required} className={className}>
      <textarea ref={ref} id={ids.fieldId} rows={rows} className="ui-input" aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest} />
    </Frame>
  )
})

type Option = string | { value: string; label: string }
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & FieldExtras & { options: Option[]; placeholder?: string }>(function Select({ label, hint, error, className, id, options, placeholder, ...rest }, ref) {
  const ids = useFieldIds(id, hint, error)
  return (
    <Frame fieldId={ids.fieldId} label={label} hint={hint} hintId={ids.hintId} error={error} errorId={ids.errorId} required={rest.required} className={className}>
      <select ref={ref} id={ids.fieldId} className="ui-input" aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    </Frame>
  )
})

type CheckProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & FieldExtras
function CheckLike({ label, hint, error, className, id, kind, ...rest }: CheckProps & { kind: 'checkbox' | 'switch' }) {
  const ids = useFieldIds(id, hint, error)
  return (
    <div className={`ui-field ui-check ${kind === 'switch' ? 'ui-switch' : ''} ${className ?? ''}`.trim()}>
      <input id={ids.fieldId} type="checkbox" role={kind === 'switch' ? 'switch' : undefined} aria-invalid={error ? true : undefined} aria-describedby={ids.describedBy} {...rest} />
      <label htmlFor={ids.fieldId}>{label}</label>
      {hint && <p id={ids.hintId} className="ui-hint">{hint}</p>}
      {error && <p id={ids.errorId} className="ui-error">{error}</p>}
    </div>
  )
}
export function Checkbox(props: CheckProps) {
  return <CheckLike {...props} kind="checkbox" />
}
export function Switch(props: CheckProps) {
  return <CheckLike {...props} kind="switch" />
}
