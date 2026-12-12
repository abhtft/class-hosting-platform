/**
 * One description of each kind of data, used by the page AND the backend, so they never disagree.
 *
 * A schema is a small JSON file in backend/schemas/ (a subset of JSON Schema). The backend checks with class_schema (Python) or
 * class_schema.mjs (Node); the page checks with the same rules and the same messages here, before it sends anything:
 *
 *   import note from '@schemas/note.json'
 *   const problems = validate(note, values)        // {} when all is well, else { title: 'Title is required.' }
 *   const data = fromForm(note, new FormData(form)) // form text turned into numbers and true/false where the schema says so
 *
 * `npm run types` writes src/types.gen.ts (a TypeScript type per schema). Supported words: type, properties, required,
 * additionalProperties (false only), title, description, default, examples, minLength, maxLength, pattern, format (email, url, date, date-time),
 * minimum, maximum, enum, items, minItems, maxItems. Anything else is refused loudly, so a rule is never silently ignored.
 *
 * PLATFORM file (kept identical in behaviour to student/class_schema.py and class_schema.mjs; a shared test checks it).
 */
export type Schema = {
  type?: SchemaType | SchemaType[]
  title?: string
  description?: string
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: 'email' | 'url' | 'date' | 'date-time'
  minimum?: number
  maximum?: number
  enum?: (string | number | boolean | null)[]
  items?: Schema
  minItems?: number
  maxItems?: number
  default?: unknown
  examples?: unknown[]
  $schema?: string
  $id?: string
}
type SchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'
export type Problems = Record<string, string>
/** A schema object, or a schema file imported with  import note from '@schemas/note.json'  (TypeScript reads JSON words as plain strings). */
export type SchemaInput = Schema | object

const KNOWN = new Set(['type', 'title', 'description', 'properties', 'required', 'additionalProperties', 'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'enum', 'items', 'minItems', 'maxItems', 'default', 'examples', '$schema', '$id'])
const TYPE_WORDS: Record<SchemaType, string> = { string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', object: 'a group of fields', array: 'a list', null: 'empty' }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/

/** Throws when a schema uses a word this subset does not support (a typo or an unsupported rule should never pass silently). */
export function checkSchema(input: SchemaInput, at = 'schema'): void {
  const schema = input as Schema
  for (const key of Object.keys(schema)) {
    if (!KNOWN.has(key)) throw new Error(`${at}: "${key}" is not supported by the platform's schemas (see src/platform/schema.ts for the list).`)
  }
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) throw new Error(`${at}: additionalProperties may only be false.`)
  for (const [name, child] of Object.entries(schema.properties ?? {})) checkSchema(child, `${at}.${name}`)
  if (schema.items) checkSchema(schema.items, `${at}[]`)
}

function realDate(y: string, m: string, d: string): boolean {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
}

function typeOf(value: unknown): SchemaType {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
  return typeof value as SchemaType
}

function fits(value: unknown, type: SchemaType): boolean {
  const actual = typeOf(value)
  if (type === 'number') return actual === 'number' || actual === 'integer'
  if (type === 'object') return actual === 'object'
  return actual === type
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const chars = (text: string) => Array.from(text).length

function check(schema: Schema, value: unknown, path: string, label: string, out: Problems): void {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type]
  if (types.length && !types.some((t) => fits(value, t))) {
    out[path] = `${label} must be ${types.filter((t) => t !== 'null').map((t) => TYPE_WORDS[t]).join(' or ') || 'empty'}.`
    return
  }
  if (value === null) return
  if (schema.enum && !schema.enum.some((option) => option === value)) {
    out[path] = `${label} must be one of: ${schema.enum.map(String).join(', ')}.`
    return
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && chars(value) < schema.minLength) out[path] = `${label} must be at least ${count(schema.minLength, 'character')}.`
    else if (schema.maxLength !== undefined && chars(value) > schema.maxLength) out[path] = `${label} must be at most ${count(schema.maxLength, 'character')}.`
    else if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) out[path] = `${label} is not in the right form.`
    else if (schema.format === 'email' && !EMAIL.test(value)) out[path] = `${label} must be an e-mail address.`
    else if (schema.format === 'url' && !URL_RE.test(value)) out[path] = `${label} must be a web address starting with https://.`
    else if (schema.format === 'date' && !(DATE.test(value) && realDate(...(value.match(DATE)!.slice(1, 4) as [string, string, string])))) out[path] = `${label} must be a date like 2026-01-31.`
    else if (schema.format === 'date-time' && !(DATE_TIME.test(value) && realDate(...(value.match(DATE_TIME)!.slice(1, 4) as [string, string, string])))) out[path] = `${label} must be a date and time like 2026-01-31T14:30.`
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) out[path] = `${label} must be a number.`
    else if (schema.minimum !== undefined && value < schema.minimum) out[path] = `${label} must be at least ${schema.minimum}.`
    else if (schema.maximum !== undefined && value > schema.maximum) out[path] = `${label} must be at most ${schema.maximum}.`
    return
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out[path] = `${label} must have at least ${count(schema.minItems, 'item')}.`
    else if (schema.maxItems !== undefined && value.length > schema.maxItems) out[path] = `${label} must have at most ${count(schema.maxItems, 'item')}.`
    else if (schema.items) value.forEach((item, i) => check(schema.items!, item, path ? `${path}.${i}` : String(i), `Item ${i + 1} of ${label.toLowerCase()}`, out))
    return
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const props = schema.properties ?? {}
    for (const name of schema.required ?? []) {
      const v = record[name]
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) out[path ? `${path}.${name}` : name] = `${props[name]?.title ?? name} is required.`
    }
    for (const [name, v] of Object.entries(record)) {
      const where = path ? `${path}.${name}` : name
      if (where in out) continue
      if (props[name]) {
        if (v === undefined || (v === '' && !(schema.required ?? []).includes(name))) continue // an optional field left empty is fine
        check(props[name], v, where, props[name].title ?? name, out)
      } else if (schema.additionalProperties === false) out[where] = `${name} is not an allowed field.`
    }
  }
}

/** Every problem with `value`, keyed by field ("title", "tags.0"); an empty object means it is valid. Messages are safe to show. */
export function validate(input: SchemaInput, value: unknown): Problems {
  const schema = input as Schema
  checkSchema(schema)
  const out: Problems = {}
  check(schema, value, '', schema.title ?? 'The value', out)
  return out
}

/** True when `value` has no problems. */
export const isValid = (schema: SchemaInput, value: unknown) => Object.keys(validate(schema, value)).length === 0

/**
 * Turns a form's text into the types the schema asks for: "42" -> 42 for number fields, "on" -> true for boolean (checkbox) fields;
 * a number field left empty is left out. Unknown fields are kept as text (validate() then reports them if additionalProperties is false).
 */
export function fromForm(input: SchemaInput, form: FormData | Record<string, string>): Record<string, unknown> {
  const schema = input as Schema
  const entries = form instanceof FormData ? Array.from(form.entries()).filter((e): e is [string, string] => typeof e[1] === 'string') : Object.entries(form)
  const out: Record<string, unknown> = {}
  const props = schema.properties ?? {}
  for (const [name, raw] of entries) {
    const types = props[name]?.type === undefined ? [] : Array.isArray(props[name].type) ? (props[name].type as SchemaType[]) : [props[name].type as SchemaType]
    if (types.includes('boolean')) out[name] = raw === 'on' || raw === 'true'
    else if (types.includes('number') || types.includes('integer')) {
      if (raw.trim() !== '') out[name] = Number(raw)
    } else out[name] = raw
  }
  for (const [name, child] of Object.entries(props)) {
    const t = Array.isArray(child.type) ? child.type : [child.type]
    if (t.includes('boolean') && !(name in out)) out[name] = false // an unticked checkbox sends nothing
  }
  return out
}
