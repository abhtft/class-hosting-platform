// App-wide feedback button route (separate from study.mjs's /feedback thumbs on AI answers).
//
//   POST /app-feedback  { message }  -> saves one message (1..1000 chars) to class_storage collection "feedback".
//
// No visitor identity is stored unless class_auth is active and a visitor is signed in (and then only their id).
import { randomBytes } from 'node:crypto';
import * as classAccount from './class_account.mjs';
import * as classAuth from './class_auth.mjs';
import * as storage from './class_storage.mjs';

const MAX_CHARS = 1000;
const WINDOW_MS = 600_000;
const MAX_PER_WINDOW = 5;
const recent = new Map();

function rateLimited(visitorId, now) {
  const hits = (recent.get(visitorId) || []).filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    recent.set(visitorId, hits);
    return true;
  }
  hits.push(now);
  recent.set(visitorId, hits);
  return false;
}

/** Return [status, data] for /app-feedback, or null for any other path. */
export async function route(method, path, event, body) {
  if (method !== 'POST' || path !== '/app-feedback') return null;
  const raw = body && typeof body === 'object' ? body.message : null;
  if (typeof raw !== 'string') return [400, { error: 'bad_request', message: 'Send a message of 1 to 1000 characters.' }];
  const msg = raw.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim();
  if (!msg || msg.length > MAX_CHARS) return [400, { error: 'bad_request', message: 'Send a message of 1 to 1000 characters.' }];

  const now = Date.now();
  const user = classAuth.currentUser(event);
  if (user && rateLimited(user.id, now)) {
    return [429, { error: 'too_many_requests', message: 'Too many feedback messages. Please wait a few minutes.' }];
  }

  const record = { message: msg, created_at: Math.floor(now / 1000) };
  if (user) record.visitor = user.id;
  const recordId = `${String(now).padStart(13, '0')}-${randomBytes(4).toString('hex')}`;
  try {
    await storage.put('feedback', recordId, record);
  } catch (error) {
    if (error instanceof storage.StorageError) {
      return [error.kind === 'not_enabled' ? 403 : 503, { error: error.kind, message: error.message }];
    }
    throw error;
  }
  if (user) {
    try {
      await classAccount.register(user, 'feedback', recordId); // so "delete my account" finds it
    } catch (error) {
      if (!(error instanceof storage.StorageError)) throw error; // the feedback is saved; the delete also scans the feedback collection
    }
  }
  return [201, { ok: true }];
}
