// class_app: a small route table for the backend, so every route answers the same way. Node built-ins only.
//
//   import { App, HttpError, reply } from './class_app.mjs';
//
//   const app = new App();
//   app.get('/health', () => ({ ok: true }));                               // an object or array: 200 with JSON
//   app.post('/notes', { schema: 'note', status: 201 }, async (req) => {    // the body is checked against backend/schemas/note.json first
//     return { id: '1', text: req.body.text };                              // 201 with JSON
//   });
//   app.get('/notes/{id}', (req) => { throw new HttpError(404, 'No note with that id.'); });   // {id}: req.params.id
//   app.get('/me', { signedIn: true }, (req) => req.user);                  // 401 "Please sign in first." unless signed in
//
//   // in handler(event):
//   const answer = await app.handle(event);                                 // null when no route has that address, so older routes can follow
//   if (answer) return answer;
//
// What a handler gets (req): method, path, params (from {name} parts), query (first value of each), body (the JSON object sent, {} when none),
// user (set when signedIn: true), await req.currentUser() (the signed-in visitor or null), requestId, event (the raw event).
//
// What a handler returns: an object or array (200 JSON, or the route's status), reply(status, data, headers), undefined (204), or a full
// { statusCode, ... } answer, which is passed through unchanged.
//
// Errors answer the same way everywhere: { error: '<kind>', message: '<words a visitor can read>' }.
//   throw new HttpError(403, 'Only the owner can do that.')   -> 403, error "forbidden"
//   the body is not JSON                                        -> 400, error "bad_json"
//   the body breaks the schema                                  -> 400, error "invalid", with "fields" (see class_schema)
//   class storage or the class AI is not available             -> 503 with their own kind and message
//   the address exists, the method does not                     -> 405, error "method_not_allowed"
//   any other error                                             -> 500, error "server_error", logged with class_log (with the request id)
// Every answer carries an x-request-id header: the same id is in the log line, so a visitor's report can be found in the Logs page.
import { randomUUID } from 'node:crypto';
import * as classAuth from './class_auth.mjs';
import * as classSchema from './class_schema.mjs';
import * as log from './class_log.mjs';

const KINDS = { 400: 'bad_request', 401: 'sign_in_required', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed', 409: 'conflict',
  413: 'too_large', 422: 'invalid', 429: 'too_many_requests', 500: 'server_error', 503: 'unavailable' };
const SLOW_MS = 3000;
const PART = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

/** Throw it in a handler to answer with an error: new HttpError(404, 'No note with that id.'). kind defaults from the status. */
export class HttpError extends Error {
  constructor(status, message, kind, fields) {
    super(message);
    this.status = Number(status);
    this.kind = kind || KINDS[this.status] || 'error';
    this.fields = fields;
  }
}

class Reply {
  constructor(status, data, headers) { Object.assign(this, { status: Number(status), data, headers: { ...(headers ?? {}) } }); }
}

/** A handler's answer with its own status (and headers): return reply(201, note). */
export const reply = (status, data, headers) => new Reply(status, data, headers);

export function jsonResponse(status, data, headers = {}) {
  return { statusCode: Number(status), headers: { 'content-type': 'application/json', ...headers }, body: data === undefined || data === null ? '' : JSON.stringify(data) };
}

export function errorResponse(status, kind, message, fields, headers = {}) {
  return jsonResponse(status, fields ? { error: kind, message, fields } : { error: kind, message }, headers);
}

const firstValues = (qs) => { const out = {}; for (const [k, v] of new URLSearchParams(qs || '')) if (!(k in out)) out[k] = v; return out; };
const split = (path) => String(path).split('/').filter(Boolean);

/** The JSON object sent with the request: {} when there is none. Throws HttpError 400 when it is not a JSON object. */
export function readBody(event) {
  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  if (!raw.trim()) return {};
  let data;
  try { data = JSON.parse(raw); } catch { throw new HttpError(400, 'The request body is not valid JSON.', 'bad_json'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Send a JSON object ({...}).', 'bad_json');
  return data;
}

export class App {
  constructor() { this.routes = []; }

  /** app.route('GET', '/notes', handler) or app.route('POST', '/notes', { schema, status, signedIn }, handler). */
  route(method, path, options, handler) {
    if (typeof options === 'function') [options, handler] = [{}, options];
    const parts = split(path);
    for (const part of parts) if (part.includes('{') && !PART.test(part)) throw new Error(`Route ${path}: a variable part is a whole part like {id}, not ${part}.`);
    if (options?.schema) classSchema.load(options.schema); // a missing or wrong schema fails at start, not on the first visitor
    this.routes.push({ method: method.toUpperCase(), parts, handler, options: { status: 200, signedIn: false, ...options } });
    return this;
  }

  get(path, options, handler) { return this.route('GET', path, options, handler); }
  post(path, options, handler) { return this.route('POST', path, options, handler); }
  put(path, options, handler) { return this.route('PUT', path, options, handler); }
  patch(path, options, handler) { return this.route('PATCH', path, options, handler); }
  delete(path, options, handler) { return this.route('DELETE', path, options, handler); }

  /** { route, params } for this method and path; { allowed } when only the method is wrong; null when no route has the address. */
  match(method, path) {
    const wanted = split(path);
    const allowed = new Set();
    for (const route of this.routes) {
      if (route.parts.length !== wanted.length) continue;
      const params = {};
      const same = route.parts.every((part, i) => {
        const name = PART.exec(part);
        if (name) { params[name[1]] = decodeURIComponent(wanted[i]); return true; }
        return part === wanted[i];
      });
      if (!same) continue;
      if (route.method === method || (method === 'HEAD' && route.method === 'GET')) return { route, params };
      allowed.add(route.method);
    }
    return allowed.size ? { allowed: [...allowed].sort() } : null;
  }

  /** The answer for this request, or null when no route has its address (so other routes can answer). */
  async handle(event) {
    const method = String(event.requestContext?.http?.method ?? 'GET').toUpperCase();
    const path = event.rawPath || '/';
    const found = this.match(method, path);
    if (!found) return null;
    const requestId = String(event.requestContext?.requestId || randomUUID());
    const headers = { 'x-request-id': requestId };
    if (found.allowed) {
      return errorResponse(405, 'method_not_allowed', `${path} does not answer ${method}. It answers ${found.allowed.join(', ')}.`, undefined, { ...headers, allow: found.allowed.join(', ') });
    }
    const started = Date.now();
    const req = {
      event, method, path, params: found.params, requestId, body: {}, user: null,
      query: firstValues(event.rawQueryString),
      currentUser: () => classAuth.currentUserChecked(event),
      requireUser: async () => { const user = await classAuth.currentUserChecked(event); if (!user) throw new HttpError(401, 'Please sign in first.'); return user; },
    };
    let answer;
    try {
      answer = await this.#run(found.route, req, headers);
    } catch (error) {
      answer = this.#failure(error, req, headers);
    }
    answer.headers = { 'x-request-id': requestId, ...(answer.headers ?? {}) };
    const ms = Date.now() - started;
    if (ms >= SLOW_MS) log.warn('slow request', { method, path, status: answer.statusCode, ms, request_id: requestId });
    return answer;
  }

  async #run(route, req, headers) {
    if (route.options.signedIn) req.user = await req.requireUser();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) req.body = readBody(req.event);
    if (route.options.schema) {
      const problems = classSchema.validate(route.options.schema, req.body);
      if (Object.keys(problems).length) throw new HttpError(400, Object.values(problems)[0], 'invalid', problems);
    }
    const result = await route.handler(req);
    if (result instanceof Reply) return jsonResponse(result.status, result.data, { ...headers, ...result.headers });
    if (result && typeof result === 'object' && !Array.isArray(result) && 'statusCode' in result) return result;
    if (result === undefined) return { statusCode: 204, headers, body: '' };
    return jsonResponse(route.options.status, result, headers);
  }

  #failure(error, req, headers) {
    if (error instanceof HttpError) return errorResponse(error.status, error.kind, error.message, error.fields, headers);
    if (error instanceof classAuth.SignInRequired) return error.response;
    if ((error?.name === 'StorageError' || error?.name === 'AiError' || ['StorageError', 'AiError'].includes(error?.constructor?.name)) && error.kind) {
      return errorResponse(503, error.kind, error.message, undefined, headers);
    }
    log.error('request failed', { method: req.method, path: req.path, request_id: req.requestId, error });
    return errorResponse(500, 'server_error', `Something went wrong on our side. If it keeps happening, report code ${req.requestId.slice(0, 8)}.`, undefined, headers);
  }
}
