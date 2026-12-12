// class_log: one JSON line per log message, so the portal's Logs page (and CloudWatch) can search them. Node built-ins only.
//
//   import * as log from './class_log.mjs';
//
//   log.info('note saved', { id: note.id });            // {"time":"...","level":"info","msg":"note saved","id":"..."}
//   log.warn('slow AI answer', { ms: 4200 });
//   log.error('could not save', { error });             // an Error also records its type and where it happened
//
// Rules: never log a secret, a password, a token or a whole request body. Fields named like a secret (password, token, secret, key,
// cookie, authorization) are replaced by "[hidden]" anyway, and every value is cut to 300 characters. debug() lines appear only when the
// environment variable LOG_LEVEL is "debug".

const HIDDEN = /pass(word)?|token|secret|api_?key|^key$|cookie|authorization|session/i;
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX = 300;

function clean(value, depth = 0) {
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') return value ?? null;
  if (value instanceof Error) return clean(value.message, depth);
  if (Array.isArray(value) && depth < 2) return value.slice(0, 20).map((v) => clean(v, depth + 1));
  if (typeof value === 'object' && depth < 2) {
    return Object.fromEntries(Object.entries(value).slice(0, 20).map(([k, v]) => [k, HIDDEN.test(k) ? '[hidden]' : clean(v, depth + 1)]));
  }
  const text = typeof value === 'string' ? value : (() => { try { return JSON.stringify(value) ?? String(value); } catch { return String(value); } })();
  return text.length <= MAX ? text : `${text.slice(0, MAX)}...`;
}

const threshold = () => LEVELS[String(process.env.LOG_LEVEL ?? 'info').trim().toLowerCase()] ?? 20;

/** The JSON text of one log line (what log() prints). Handy in tests. */
export function line(level, msg, fields = {}) {
  const record = { time: new Date().toISOString(), level, msg: clean(String(msg)) };
  for (let [key, value] of Object.entries(fields ?? {})) {
    if (key in record) key = `field_${key}`;
    if (value instanceof Error && !('error_type' in fields)) {
      record.error_type = value.name;
      const where = String(value.stack ?? '').split('\n').find((l) => /^\s+at /.test(l));
      if (where) record.where = where.trim().replace(/^at /, '').replace(/\(?file:\/\/\S*\/([^/]+:\d+):\d+\)?/, '$1');
    }
    record[key] = HIDDEN.test(key) ? '[hidden]' : clean(value);
  }
  return JSON.stringify(record);
}

export function log(level, msg, fields = {}) {
  if (!(level in LEVELS)) level = 'info';
  if (LEVELS[level] < threshold()) return;
  console.log(line(level, msg, fields));
}

export const debug = (msg, fields) => log('debug', msg, fields);
export const info = (msg, fields) => log('info', msg, fields);
export const warn = (msg, fields) => log('warn', msg, fields);
export const error = (msg, fields) => log('error', msg, fields);
