import { useEffect, useId, useRef, type ReactNode } from 'react'

/**
 * A window over the page (the browser's own <dialog>: it keeps the keyboard inside and closes on Escape).
 * For a yes/no question use useConfirm() instead; use Dialog for a small form or details.
 *
 *   const [open, setOpen] = useState(false)
 *   <Dialog open={open} onClose={() => setOpen(false)} title="Edit note" footer={<Button variant="primary" onClick={save}>Save</Button>}>
 *     <Input label="Title" ... />
 *   </Dialog>
 */
export function Dialog({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children?: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    } else if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className={`ui-dialog ui-dialog-${size}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose() // a click on the dimmed area outside the box
      }}
    >
      <div className="ui-dialog-box">
        <div className="ui-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="ui-dialog-body">{children}</div>
        {footer && <div className="ui-dialog-foot">{footer}</div>}
      </div>
    </dialog>
  )
}
