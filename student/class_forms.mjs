// class_forms: a safe public form for your app (a contact form, a sign-up list, a question box). Node 22 built-ins only.
//
//   import * as classForms from './class_forms.mjs';
//   classForms.configure({ ownerEmails: ["<the owner's Google address>"] }); // who may read the entries (they must be signed in with that address)
//   const answer = await classForms.handle(event);                   // serves  POST /forms/<name>  and  GET /forms/<name>/entries
//   if (answer) return answer;
//
// From the page:  fetch('/api/forms/contact', { method: 'POST', body: JSON.stringify({ fields: { name, message }, website: '' }) })
// `website` is the hidden "honeypot" field: people leave it empty, many bots fill it in; a filled one is answered "ok" and thrown away.
//
// What it does for you (AGENTS.md, "The app baseline"): a form name is 1 to 30 letters, digits and hyphens; up to 12 fields of up to 2000 characters, 6000 in all; at most
// 5 entries an hour from one visitor (signed in, or the same internet address); the entry is saved in the class-storage collection "forms-<name>" with the time, and
// the visitor's id only when signed in. An entry of the form named "contact" with a phone number or an e-mail address also becomes a lead in the team's list of
// enquiries when the lead card is on for this site (class_leads; not for an app that says people under 18 use it). Reading the entries is for the owner only. Class storage must be switched on (else 403 not_enabled).
import { createHash, randomBytes } from 'node:crypto';
import * as classAuth from './class_auth.mjs';
import * as storage from './class_storage.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
const FIELD_RE = /^[a-z][a-z0-9_]{0,29}$/;
const MAX_FIELDS = 12;
const MAX_FIELD_CHARS = 2000;
const MAX_TOTAL_CHARS = 6000;
const MAX_PER_HOUR = 5;
const config = { owners: [] };
const recent = new Map();

/** Call once at the top of your backend. ownerEmails: the people who may read the entries. */
export function configure({ ownerEmails = [] } = {}) {
  config.owners = ownerEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
}

const answer = classAuth.jsonAnswer;
// eslint-disable-next-line no-control-regex
const clean = (value) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim() : '');

function whoIs(event, user) {
  if (user) return `u:${user.id}`;
  const ip = event.requestContext?.http?.sourceIp || 'unknown';
  return `ip:${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`;
}

function limited(who) {
  const now = Date.now();
  const hits = (recent.get(who) || []).filter((t) => now - t < 3600000);
  if (hits.length >= MAX_PER_HOUR) { recent.set(who, hits); return true; }
  hits.push(now);
  recent.set(who, hits);
  if (recent.size > 5000) for (const [key, list] of recent) if (!list.length || now - list[list.length - 1] > 3600000) recent.delete(key);
  return false;
}

// A signed-in visitor's entry is theirs: "delete my account" finds it. Never fails the form (the delete also scans for older entries).
async function registerEntry(user, collection, entryId) {
  try {
    const classAccount = await import('./class_account.mjs');
    await classAccount.register(user, collection, entryId);
  } catch {
    // an app without class_account, or a full list: the entry is still saved
  }
}

// A contact entry also reaches the team's list of enquiries (class_leads). An extra: the entry is already saved, and a failure is only logged.
async function sendLead(event, fields) {
  try {
    const under18 = await import('./class_account.mjs').then((m) => m.isUnder18?.() ?? false, () => false);
    if (under18) return; // an app for people under 18 keeps the least: their messages stay in the app
    const classLeads = await import('./class_leads.mjs');
    const reply = fields.reply || '';
    const referer = Object.entries(event.headers || {}).find(([k]) => k.toLowerCase() === 'referer')?.[1];
    const page = URL.canParse(String(referer)) ? new URL(referer) : null;
    await classLeads.save({
      ...Object.fromEntries(page?.searchParams ?? []),
      name: fields.name, phone: fields.phone || (reply.includes('@') ? '' : reply), email: fields.email || (reply.includes('@') ? reply : ''),
      interest: fields.interest, message: fields.message, page: page?.pathname,
    });
  } catch (error) {
    console.log(`class_forms: lead not sent (${error?.name ?? 'error'})`);
  }
}

/** Serve the form routes. Resolves to an answer for /forms/..., or null for every other path. */
export async function handle(event) {
  const path = event.rawPath || '';
  if (!path.startsWith('/forms/')) return null;
  const method = event.requestContext?.http?.method ?? 'GET';
  const parts = path.split('/').slice(2);
  const name = parts[0] || '';
  if (!NAME_RE.test(name)) return answer(404, { error: 'not_found', message: 'No such form.' });
  const collection = `forms-${name}`;
  const user = classAuth.currentUser(event);
  try {
    if (method === 'POST' && parts.length === 1) {
      let raw = event.body || '';
      if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
      if (clean(body.website)) return answer(200, { ok: true }); // a bot filled the hidden field: pretend it worked, keep nothing
      const fields = body.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || !Object.keys(fields).length || Object.keys(fields).length > MAX_FIELDS) {
        return answer(400, { error: 'bad_request', message: 'Fill in the form (up to 12 fields).' });
      }
      const cleaned = {};
      for (const [key, value] of Object.entries(fields)) {
        const text = clean(value);
        if (!FIELD_RE.test(key) || text.length > MAX_FIELD_CHARS) return answer(400, { error: 'bad_request', message: 'A field is missing a name or is too long (2000 characters at most).' });
        cleaned[key] = text;
      }
      const total = Object.values(cleaned).reduce((sum, v) => sum + v.length, 0);
      if (!total || total > MAX_TOTAL_CHARS) return answer(400, { error: 'bad_request', message: 'Write something, and keep the whole form under 6000 characters.' });
      if (limited(whoIs(event, user))) return answer(429, { error: 'too_many_requests', message: 'Too many messages from you for now. Please try again in an hour.' });
      const record = { fields: cleaned, created_at: Math.floor(Date.now() / 1000), ...(user ? { visitor: user.id } : {}) };
      const entryId = `${String(Date.now()).padStart(13, '0')}-${randomBytes(4).toString('hex')}`;
      await storage.put(collection, entryId, record);
      if (user) await registerEntry(user, collection, entryId);
      if (name === 'contact') await sendLead(event, cleaned);
      return answer(201, { ok: true });
    }
    if (method === 'GET' && parts.length === 2 && parts[1] === 'entries') {
      if (!user) return new classAuth.SignInRequired().response;
      if (!config.owners.length || !config.owners.includes(user.email.toLowerCase())) return answer(403, { error: 'forbidden', message: 'Only the owner of this app can read the entries.' });
      const rows = [];
      let after;
      for (let i = 0; i < 10; i++) { // up to 1000 entries are read; the newest 100 are shown
        const page = await storage.items(collection, { limit: 100, after });
        rows.push(...page);
        if (page.length < 100) break;
        after = page[page.length - 1].id;
      }
      return answer(200, { entries: rows.slice(-100).map((r) => r.value).reverse() });
    }
  } catch (error) {
    if (error instanceof storage.StorageError) return answer(error.kind === 'not_enabled' ? 403 : 503, { error: error.kind, message: error.message });
    throw error;
  }
  return answer(404, { error: 'not_found', message: 'No such form route.' });
}
