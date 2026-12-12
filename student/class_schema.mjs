// class_schema: one description of each kind of data, used by the page AND the backend, so they never disagree. Node 22 built-ins only.
//
//   import * as classSchema from './class_schema.mjs';
//   const problems = classSchema.validate('note', data);   // {} when all is well, else { title: 'Title is required.' }
//   if (Object.keys(problems).length) return classSchema.problemResponse(problems);   // class_app.mjs does this: app.post('/notes', fn, { schema: 'note' })
//
// A schema is a small JSON file in backend/schemas/ (note.json for "note"), a subset of JSON Schema; the page checks the same file with the same
// messages (src/platform/schema.ts). The rules and messages are the same as class_schema.py (a shared test checks all three).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KNOWN = new Set(['type', 'title', 'description', 'properties', 'required', 'additionalProperties', 'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'enum', 'items', 'minItems', 'maxItems', 'default', 'examples', '$schema', '$id']);
const TYPE_WORDS = { string: 'text', number: 'a number', integer: 'a whole number', boolean: 'true or false', object: 'a group of fields', array: 'a list', null: 'empty' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const HERE = dirname(fileURLToPath(import.meta.url));
const cache = new Map();

/** The schema itself is wrong (an unsupported word, a missing file): a bug to fix, not a visitor's mistake. */
export class SchemaError extends Error {}

/** The schema in backend/schemas/<name>.json (read once). */
export function load(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(String(name))) throw new SchemaError(`A schema name uses lowercase letters, digits, - and _ (got ${JSON.stringify(name)}).`);
  if (!cache.has(name)) {
    let schema;
    try {
      schema = JSON.parse(readFileSync(join(HERE, 'schemas', `${name}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new SchemaError(`There is no backend/schemas/${name}.json.`);
      throw error;
    }
    checkSchema(schema, name);
    cache.set(name, schema);
  }
  return cache.get(name);
}

export function checkSchema(schema, at = 'schema') {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new SchemaError(`${at}: a schema is a JSON object.`);
  for (const key of Object.keys(schema)) if (!KNOWN.has(key)) throw new SchemaError(`${at}: "${key}" is not supported by the platform's schemas (see class_schema.mjs for the list).`);
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) throw new SchemaError(`${at}: additionalProperties may only be false.`);
  for (const [name, child] of Object.entries(schema.properties ?? {})) checkSchema(child, `${at}.${name}`);
  if (schema.items) checkSchema(schema.items, `${at}[]`);
}

const realDate = (y, m, d) => {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d);
};
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);
const fits = (v, t) => (t === 'number' ? ['number', 'integer'].includes(typeOf(v)) : typeOf(v) === t);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const chars = (s) => Array.from(s).length;

function check(schema, value, path, label, out) {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length && !types.some((t) => fits(value, t))) {
    out[path] = `${label} must be ${types.filter((t) => t !== 'null').map((t) => TYPE_WORDS[t]).join(' or ') || 'empty'}.`;
    return;
  }
  if (value === null) return;
  if (schema.enum && !schema.enum.some((o) => o === value)) {
    out[path] = `${label} must be one of: ${schema.enum.map(String).join(', ')}.`;
    return;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && chars(value) < schema.minLength) out[path] = `${label} must be at least ${count(schema.minLength, 'character')}.`;
    else if (schema.maxLength !== undefined && chars(value) > schema.maxLength) out[path] = `${label} must be at most ${count(schema.maxLength, 'character')}.`;
    else if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) out[path] = `${label} is not in the right form.`;
    else if (schema.format === 'email' && !EMAIL.test(value)) out[path] = `${label} must be an e-mail address.`;
    else if (schema.format === 'url' && !URL_RE.test(value)) out[path] = `${label} must be a web address starting with https://.`;
    else if (schema.format === 'date' && !(DATE.test(value) && realDate(...value.match(DATE).slice(1, 4)))) out[path] = `${label} must be a date like 2026-01-31.`;
    else if (schema.format === 'date-time' && !(DATE_TIME.test(value) && realDate(...value.match(DATE_TIME).slice(1, 4)))) out[path] = `${label} must be a date and time like 2026-01-31T14:30.`;
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) out[path] = `${label} must be a number.`;
    else if (schema.minimum !== undefined && value < schema.minimum) out[path] = `${label} must be at least ${schema.minimum}.`;
    else if (schema.maximum !== undefined && value > schema.maximum) out[path] = `${label} must be at most ${schema.maximum}.`;
    return;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out[path] = `${label} must have at least ${count(schema.minItems, 'item')}.`;
    else if (schema.maxItems !== undefined && value.length > schema.maxItems) out[path] = `${label} must have at most ${count(schema.maxItems, 'item')}.`;
    else if (schema.items) value.forEach((item, i) => check(schema.items, item, path ? `${path}.${i}` : String(i), `Item ${i + 1} of ${label.toLowerCase()}`, out));
    return;
  }
  if (typeof value === 'object') {
    const props = schema.properties ?? {};
    const required = schema.required ?? [];
    for (const name of required) {
      const v = value[name];
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) out[path ? `${path}.${name}` : name] = `${props[name]?.title ?? name} is required.`;
    }
    for (const [name, v] of Object.entries(value)) {
      const where = path ? `${path}.${name}` : name;
      if (where in out) continue;
      if (props[name]) {
        if (v === undefined || (v === '' && !required.includes(name))) continue;
        check(props[name], v, where, props[name].title ?? name, out);
      } else if (schema.additionalProperties === false) out[where] = `${name} is not an allowed field.`;
    }
  }
}

/** Every problem with value, keyed by field ("title", "tags.0"); {} means valid. schema is an object or the name of a file in backend/schemas/. */
export function validate(schema, value) {
  if (typeof schema === 'string') schema = load(schema);
  else checkSchema(schema);
  const out = {};
  check(schema, value, '', schema.title ?? 'The value', out);
  return out;
}

export const isValid = (schema, value) => Object.keys(validate(schema, value)).length === 0;

/** The answer the page's api() understands: 400 with a short message and every field's problem. */
export function problemResponse(problems) {
  const first = Object.values(problems)[0] ?? 'The data is not valid.';
  return { statusCode: 400, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'invalid', message: first, fields: problems }) };
}
