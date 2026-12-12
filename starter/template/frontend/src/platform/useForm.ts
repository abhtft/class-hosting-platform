import { useCallback, useState, type FormEvent } from 'react'
import { fromForm, validate, type SchemaInput } from './schema'

/**
 * A form checked with the same schema as the backend: on submit it reads the fields, turns them into the schema's types, shows each
 * problem under its field, moves the keyboard to the first wrong field, and calls `onValid` only with data that passes.
 *
 *   import note from '@schemas/note.json'
 *   const save = useSend('POST', '/notes', { reload: ['/notes'] })
 *   const form = useForm(note, async (data, done) => { if (await save.send(data)) done() })
 *
 *   <form onSubmit={form.onSubmit} noValidate>
 *     <Input label="Note" name="text" error={form.errors.text ?? save.fields.text} />
 *     <Button type="submit" variant="primary" loading={save.busy}>Save</Button>
 *   </form>
 *
 * `done()` clears the form after a successful save. PLATFORM file: do not edit it.
 */
export function useForm<T = Record<string, unknown>>(schema: SchemaInput, onValid: (data: T, done: () => void) => void | Promise<void>) {
  const [errors, setErrors] = useState<Record<string, string>>({})
  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const form = event.currentTarget
      const data = fromForm(schema, new FormData(form))
      const problems = validate(schema, data)
      setErrors(problems)
      const first = Object.keys(problems)[0]
      if (first !== undefined) {
        const field = form.elements.namedItem(first.split('.')[0])
        if (field instanceof HTMLElement) field.focus()
        return
      }
      await onValid(data as T, () => {
        form.reset()
        setErrors({})
      })
    },
    [schema, onValid],
  )
  return { errors, setErrors, onSubmit }
}
