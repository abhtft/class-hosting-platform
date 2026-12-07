/**
 * Contact address shown when class storage is off (filled in from SPEC.md).
 * Leave empty until you add your own contact email.
 */
export const contactEmail = ''

type Props = {
  onClose?: () => void
}

/**
 * Built-in Help page: replace the placeholder text below with plain words for your visitors.
 */
export default function HelpPage({ onClose }: Props) {
  return (
    <section className="help-page" aria-labelledby="help-title">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="help-title">Help</h2>
        {onClose && (
          <button type="button" className="ghost" onClick={onClose}>
            Back to app
          </button>
        )}
      </div>

      <div className="help-block">
        <h3>What this app does</h3>
        <p className="muted">Describe what your app is for and who it helps.</p>
      </div>

      <div className="help-block">
        <h3>How to use it</h3>
        <p className="muted">Write 2 to 4 short steps showing a visitor what to do first and what happens next.</p>
      </div>

      <div className="help-block">
        <h3>What is stored and who can delete it</h3>
        <p className="muted">
          Explain what data the app keeps (for example browser storage, shared notes, or sign-in id and name) and tell visitors who to ask to remove it.
        </p>
      </div>

      <div className="help-block">
        <h3>Who to ask</h3>
        {contactEmail ? (
          <p className="muted">
            Questions or problems? Email <a href={`mailto:${contactEmail}`}>{contactEmail}</a> or use the Feedback button.
          </p>
        ) : (
          <p className="muted">
            Add your contact email in <code>SPEC.md</code> and <code>contactEmail</code> in <code>frontend/src/HelpPage.tsx</code>, or use the Feedback button.
          </p>
        )}
      </div>
    </section>
  )
}
