// class_account: profile, settings, "download my data" and "delete my account" for the visitors of your app. Node 22 built-ins only.
//
//   import * as classAccount from './class_account.mjs';
//   const answer = await classAccount.handle(event);        // serves /account/profile, /account/settings, /account/export, /account/delete, /account/signout-all
//   if (answer) return answer;
//   const user = await classAccount.currentUser(event);     // like classAuth.currentUser, but a session ended by "sign out everywhere" is refused
//   await classAccount.saveFor(user, 'notes', 'n1', { text: 'hi' }); // saves under YOUR collection AND remembers it belongs to this visitor
//   await classAccount.notify(user.id, 'Your answer was marked.');     // a short in-app notice the visitor sees in the app's Notices page
//   await classAccount.register(user, 'feedback', recordId);          // a record saved another way (feedback, a form entry) that is still theirs
//
// "Delete my account" removes the visitor's records, their profile, settings and notices, the feedback and form entries they sent while signed in
// (the ones registered, plus a scan of scanCollections for older ones), and this site's lead-card entries with their e-mail. Everyone, signed in or
// not, can read how at /account/delete-info (the page app stores link to).
//
// Rules (AGENTS.md, "The app baseline"): save a visitor's own records with saveFor() so "download my data" and "delete my account" find them; the visitor
// always comes from the signed-in session, never from the page; class storage must be switched on to keep anything on the server (else the routes answer
// not_enabled and the page says nothing is kept); call configure({ under18: true }) when people under 18 may use the app (no bio, never a public profile).
// Collections it owns: account-profile, account-settings, account-owned, account-notices.
import * as classAuth from './class_auth.mjs';
import * as storage from './class_storage.mjs';

export const PROFILE = 'account-profile';
export const SETTINGS = 'account-settings';
export const OWNED = 'account-owned';
export const NOTICES = 'account-notices';
const OWN_COLLECTIONS = [PROFILE, SETTINGS, OWNED, NOTICES];
const MAX_OWNED = 500;
const MAX_NOTICES = 50;
const THEMES = ['system', 'light', 'dark'];
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const SCAN_DEFAULT = ['feedback', 'forms-contact']; // where the starter keeps feedback and contact-form entries
const SCAN_MAX_PER_COLLECTION = 1000;
const config = { under18: false, scan: SCAN_DEFAULT };
const floors = new Map(); // user id -> { at, value }: "sign out everywhere" is read at most every 30 seconds per visitor

/** What the app said in configure(): people under 18 may use it. class_forms asks before it sends a contact entry on. */
export const isUnder18 = () => config.under18;

/**
 * Call once at the top of your backend. under18: true when people under 18 may use the app (it then keeps the least).
 * scanCollections: collections where records carry { visitor: <id> } (feedback, form entries). "Delete my account" also removes this visitor's
 * records there, up to 1000 records read per collection. Records saved with saveFor() or register() are always found.
 */
export function configure({ under18 = false, scanCollections = SCAN_DEFAULT } = {}) {
  config.under18 = Boolean(under18);
  config.scan = (Array.isArray(scanCollections) ? scanCollections : []).filter((c) => typeof c === 'string' && !OWN_COLLECTIONS.includes(c));
}

const now = () => Math.floor(Date.now() / 1000);
// eslint-disable-next-line no-control-regex
const clean = (text, limit) => (typeof text === 'string' ? text : '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, limit);

function readBody(event) {
  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try {
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

// ---------- "sign out everywhere" ----------
/** The earliest start time a session may have. 0 (no limit) when nothing was set or storage cannot be read: a storage problem never locks anyone out. */
async function floorOf(userId) {
  const cached = floors.get(userId);
  if (cached && Date.now() - cached.at < 30000) return cached.value;
  let value = 0;
  try {
    value = Number((await storage.get(SETTINGS, userId, {}))?.valid_after) || 0;
  } catch {
    value = 0;
  }
  floors.set(userId, { at: Date.now(), value });
  return value;
}
classAuth.setSessionFloor(floorOf);

/** The signed-in visitor, or null (a session ended by "sign out everywhere" is refused). */
export function currentUser(event) {
  return classAuth.currentUserChecked(event);
}

// ---------- the visitor's records ----------
async function owned(userId) {
  const record = (await storage.get(OWNED, userId, {})) || {};
  return (record.items || []).filter((pair) => Array.isArray(pair) && pair.length === 2);
}

/** Remember that a record saved another way (feedback, a form entry) belongs to this visitor, so "download my data" and "delete my account" find it. */
export async function register(user, collection, id) {
  if (OWN_COLLECTIONS.includes(collection)) throw new storage.StorageError('bad_request', 'That collection belongs to the account helper.');
  const pairs = await owned(user.id);
  if (!pairs.some(([c, i]) => c === collection && i === id)) {
    if (pairs.length >= MAX_OWNED) throw new storage.StorageError('quota_exceeded', 'This account has too many saved records.');
    await storage.put(OWNED, user.id, { items: [...pairs, [collection, id]] });
  }
}

/** Save a record that belongs to this visitor and remember it, so their data can be downloaded and deleted. */
export async function saveFor(user, collection, id, value) {
  await register(user, collection, id);
  return storage.put(collection, id, value);
}

/** Delete one of this visitor's records and take it off their list. */
export async function forgetFor(user, collection, id) {
  await storage.del(collection, id);
  const pairs = (await owned(user.id)).filter(([c, i]) => !(c === collection && i === id));
  await storage.put(OWNED, user.id, { items: pairs });
}

// ---------- notices (a short message the app leaves for a visitor; no e-mail is sent) ----------
/** Leave a short notice (1 to 200 characters) for a visitor. The newest 50 are kept. Nothing is sent anywhere else. */
export async function notify(userId, text) {
  const body = clean(text, 200);
  if (!body || !userId) return false;
  const record = (await storage.get(NOTICES, userId, {})) || {};
  const items = (record.items || []).filter((n) => n && typeof n === 'object');
  items.push({ id: String(Date.now()).padStart(13, '0'), text: body, at: now(), read: false });
  await storage.put(NOTICES, userId, { items: items.slice(-MAX_NOTICES) });
  return true;
}

async function noticesView(userId) {
  const items = (((await storage.get(NOTICES, userId, {})) || {}).items || []).filter((n) => n && typeof n === 'object');
  return { notices: [...items].reverse(), unread: items.filter((n) => !n.read).length };
}

// ---------- the routes ----------
async function profileView(user) {
  const saved = (await storage.get(PROFILE, user.id, {})) || {};
  return { name: saved.name || user.name, bio: config.under18 ? '' : saved.bio || '', public: config.under18 ? false : Boolean(saved.public) };
}

async function exportData(user) {
  const records = [];
  for (const [collection, id] of await owned(user.id)) records.push({ collection, id, value: await storage.get(collection, id) });
  return {
    exported_at: now(),
    account: { id: user.id, email: user.email, name: user.name },
    profile: await storage.get(PROFILE, user.id),
    settings: await storage.get(SETTINGS, user.id),
    notices: await storage.get(NOTICES, user.id),
    records,
  };
}

// Older feedback and form entries carry { visitor: <id> } but were never registered: find them, at most 1000 records read per collection.
async function scan(user, skip) {
  let removed = 0;
  for (const collection of config.scan) {
    let after;
    let seen = 0;
    while (seen < SCAN_MAX_PER_COLLECTION) {
      let page;
      try {
        page = await storage.items(collection, { limit: 100, after });
      } catch (error) {
        if (error && error.kind === 'not_found') break;
        throw error;
      }
      for (const row of page) {
        const value = row.value;
        if (value && typeof value === 'object' && value.visitor === user.id && !skip.has(`${collection}\n${row.id}`)) {
          if (await storage.del(collection, row.id)) removed++;
        }
      }
      seen += page.length;
      if (page.length < 100) break;
      after = page[page.length - 1].id;
    }
  }
  return removed;
}

// This site's lead-card entries with the visitor's e-mail. null when the platform could not do it (an older platform, storage off).
async function forgetLeads(user) {
  if (!user.email) return 0;
  try {
    return Number(((await storage.forgetVisitorLeads(user.email)) || {}).deleted) || 0;
  } catch (error) {
    if (error instanceof storage.StorageError) return null;
    throw error;
  }
}

// Everything the app keeps about this visitor. The account's own records go last, so a retry after a storage problem still finds the list.
async function deleteAll(user) {
  let removed = 0;
  const pairs = await owned(user.id);
  for (const [collection, id] of pairs) if (await storage.del(collection, id)) removed++;
  removed += await scan(user, new Set(pairs.map(([c, i]) => `${c}\n${i}`)));
  const leads = await forgetLeads(user);
  for (const collection of OWN_COLLECTIONS) await storage.del(collection, user.id);
  floors.delete(user.id);
  return { removed, leads };
}

/** Serve the account routes. Resolves to an answer for /account/..., or null for every other path. */
export async function handle(event) {
  const path = event.rawPath || '';
  if (!path.startsWith('/account/')) return null;
  const method = event.requestContext?.http?.method ?? 'GET';
  const user = await currentUser(event);
  if (!user) return new classAuth.SignInRequired().response;
  const answer = classAuth.jsonAnswer;
  try {
    if (path === '/account/profile' && method === 'GET') return answer(200, { profile: await profileView(user), limits: { bio: !config.under18, public: !config.under18 } });
    if (path === '/account/profile' && method === 'PUT') {
      const body = readBody(event);
      const name = clean(body.name, 60);
      if (!name) return answer(400, { error: 'bad_request', message: 'Write the name you want to show (1 to 60 characters).' });
      const record = { name, bio: config.under18 ? '' : clean(body.bio, 280), public: config.under18 ? false : body.public === true };
      await storage.put(PROFILE, user.id, record);
      return answer(200, { profile: record });
    }
    if (path === '/account/settings' && method === 'GET') {
      const saved = (await storage.get(SETTINGS, user.id, {})) || {};
      return answer(200, { settings: { theme: saved.theme || 'system', language: saved.language || '' } });
    }
    if (path === '/account/settings' && method === 'PUT') {
      const body = readBody(event);
      const theme = body.theme ?? 'system';
      const language = clean(body.language, 8);
      if (!THEMES.includes(theme) || (language && !LANGUAGE_RE.test(language))) return answer(400, { error: 'bad_request', message: 'Choose a theme: system, light or dark, and a language code such as en or hi.' });
      const saved = (await storage.get(SETTINGS, user.id, {})) || {};
      await storage.put(SETTINGS, user.id, { ...saved, theme, language }); // valid_after (sign out everywhere) is kept
      return answer(200, { settings: { theme, language } });
    }
    if (path === '/account/notices' && method === 'GET') return answer(200, await noticesView(user.id));
    if (path === '/account/notices/read' && method === 'POST') {
      const record = (await storage.get(NOTICES, user.id, {})) || {};
      const items = (record.items || []).map((n) => (n && typeof n === 'object' ? { ...n, read: true } : n));
      await storage.put(NOTICES, user.id, { items });
      return answer(200, await noticesView(user.id));
    }
    if (path === '/account/export' && method === 'GET') return answer(200, await exportData(user));
    if (path === '/account/delete' && method === 'POST') {
      if (readBody(event).confirm !== true) return answer(400, { error: 'bad_request', message: 'Send confirm: true to delete the account.' });
      return answer(200, { ok: true, ...(await deleteAll(user)) }, [classAuth.logoutCookie()]);
    }
    if (path === '/account/signout-all' && method === 'POST') {
      const saved = (await storage.get(SETTINGS, user.id, {})) || {};
      await storage.put(SETTINGS, user.id, { ...saved, valid_after: now() + 1 });
      floors.delete(user.id);
      return answer(200, { ok: true }, [classAuth.logoutCookie()]);
    }
  } catch (error) {
    if (error instanceof storage.StorageError) return answer(error.kind === 'not_enabled' ? 403 : 503, { error: error.kind, message: error.message });
    throw error;
  }
  return answer(404, { error: 'not_found', message: 'No such account route.' });
}
