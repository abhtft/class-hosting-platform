// Example tests for the page: copy one when you add a form or a component. Run them with  npm test  (or  npm test -- --frontend).
// They render to HTML text (no browser needed) and check the same schema the backend checks.
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import note from '@schemas/note.json'
import { Button, Input } from './platform/components'
import { validate } from './platform/schema'

describe('the note form', () => {
  it('refuses an empty note with the same words the backend uses', () => {
    expect(validate(note, { text: '' })).toEqual({ text: expect.stringMatching(/required|at least/i) })
    expect(validate(note, { text: 'Buy milk' })).toEqual({})
  })

  it('shows a field problem under the field, linked for screen readers', () => {
    const html = renderToString(<Input label="Note" name="text" id="note" error="Note is required." />)
    expect(html).toContain('Note is required.')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="note-error"')
  })

  it('renders a button with its text', () => {
    expect(renderToString(<Button>Save</Button>)).toContain('Save')
  })
})
