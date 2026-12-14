// class_moderation: keep the posts in your app kind (a guestbook, comments, a question wall). Node 22 built-ins only.
//
//   import * as moderation from './class_moderation.mjs';
//   moderation.configure({ ownerEmails: ["<the owner's Google address>"], postCollections: ['guestbook'], under18: false });
//   const answer = await moderation.handle(event);   // serves the owner's routes under /moderation (the page /owner/moderation uses them)
//   if (answer) return answer;
//
//   app.post('/guestbook', { schema: 'entry', status: 201 }, async (req) => {
//     const user = req.requireUser();
//     const state = await moderation.check(user, req.body.text);    // refuses rude words and blocked visitors (a ready 400/403)
//     await classAccount.saveFor(user, 'guestbook', newId(), { text: req.body.text, visitor: user.id, moderation: state });
//     return { state };                                              // 'visible', or 'pending' (waits for the owner on an under-18 app)
//   });
//   app.get('/guestbook', async (req) => ({ entries: await moderation.visible(await storage.items('guestbook'), req.user) }));
//
// The rules (AGENTS.md, "Keeping posts kind"):
//   * Save the author as visitor: user.id (from class_auth, never from the page) and the state from check() as moderation in every post.
//   * A post with a word from the list is refused with a polite message and not saved. The owner can add words at /owner/moderation.
//   * configure({ under18: true }): a visitor's first post waits for the owner's approval and only its author sees it until then; after one approval
//     that visitor's posts appear at once.
//   * The owner (signed in with an address given to configure) can hide or show a post, approve a waiting post, block or unblock a visitor.
//   * It keeps the least: the visitor id of a blocked or approved visitor and the time, never an e-mail or an internet address. Nothing is sent anywhere.
//
// Collections it owns (class storage names): moderation (the owner's word list and the blocked visitors), moderation-trusted (approved visitors).
import { HttpError } from './class_app.mjs';
import * as classAuth from './class_auth.mjs';
import * as storage from './class_storage.mjs';

export const SETTINGS = 'moderation';
export const TRUSTED = 'moderation-trusted';
const OWN_COLLECTIONS = [SETTINGS, TRUSTED];
const MAX_BLOCKED = 500;
const MAX_WORDS = 200;
const MAX_WORD_CHARS = 40;
const SCAN_PER_COLLECTION = 1000;
const RECENT_SHOWN = 50;
const PENDING_SHOWN = 100;
const PREVIEW_CHARS = 300;
const CACHE_MS = 30000;
const STATES = ['visible', 'pending', 'hidden'];
const TEXT_FIELDS = ['text', 'message', 'body', 'content', 'comment', 'title', 'name'];
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const COLLECTION_RE = /^[a-z0-9_-]{1,40}$/;

// A short default list (English, Hindi, Hinglish). A word ending in * also matches longer words that start with it ('fuck*' matches 'fucking').
// Matching ignores case, repeated letters and common look-alike signs (0 for o, 1 for i, 3 for e, 4 for a, 5 for s, 7 for t, @ for a, $ for s).
// Short or everyday words (bc, chod, kutta) are left out on purpose: they would refuse ordinary posts.
export const DEFAULT_WORDS = [
  'fuck*', 'motherfuck*', 'shit', 'shitty', 'bullshit', 'bitch*', 'bastard*', 'asshole*', 'cunt*', 'dick', 'dickhead*', 'slut*', 'whore*',
  'wanker*', 'retard', 'retarded',
  'chutiya*', 'chutiye', 'madarchod*', 'maderchod*', 'behenchod*', 'bhenchod*', 'bhenchot', 'bsdk', 'bhosdi*', 'bhosdike',
  'gandu*', 'gaand*', 'lund', 'lauda*', 'lavda*', 'randi*', 'harami*', 'kamina', 'kamine',
  'चूतिया', 'चुतिया', 'मादरचोद', 'बहनचोद', 'भेनचोद', 'भोसड़ी', 'भोसडी', 'भोसड़ीके', 'गांडू', 'गाँडू', 'लौड़ा', 'लंड', 'रंडी', 'हरामी', 'कमीना',
];
const config = { owners: [], collections: [], under18: false, words: [] };
const cache = { at: 0, value: null };
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

/** Thrown by check() for a post that may not be saved. In the route table it becomes the answer by itself; `.response` is a ready answer for older routes. */
export class Refused extends HttpError {
  constructor(status, kind, message) {
    super(status, message, kind);
    this.response = classAuth.jsonAnswer(status, { error: kind, message });
  }
}

/** Call once at the top of your backend. ownerEmails: who may moderate; postCollections: the class-storage collections that hold posts;
 *  under18: a new visitor's first post waits for approval; words: extra words to refuse (the owner can add more at /owner/moderation). */
export function configure({ ownerEmails = [], postCollections = [], under18 = false, words = [] } = {}) {
  config.owners = ownerEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  const collections = postCollections.map((c) => String(c).trim()).filter(Boolean);
  for (const name of collections) {
    if (!COLLECTION_RE.test(name) || OWN_COLLECTIONS.includes(name) || name.startsWith('account-')) throw new Error(`class_moderation: '${name}' cannot be a post collection.`);
  }
  config.collections = collections;
  config.under18 = Boolean(under18);
  config.words = cleanWords(words);
  cache.at = 0;
  cache.value = null;
}

const answer = classAuth.jsonAnswer;
const now = () => Math.floor(Date.now() / 1000);

// ---------- the word filter ----------
function norm(text) {
  let out = (typeof text === 'string' ? text : '').normalize('NFKC').toLowerCase();
  out = [...out].map((ch) => LEET[ch] ?? ch).join('');
  out = out.replace(/[^\p{L}\p{M}]+/gu, ' ');
  return out.replace(/(.)\1+/gu, '$1'); // 'fuuuck' -> 'fuck'; the list is normalised the same way
}

/** [normalised word, matches longer words] for a list entry such as 'Spoiler*'. */
function key(word) {
  const text = String(word).trim().toLowerCase().slice(0, MAX_WORD_CHARS);
  return [norm(text.replace(/\*+$/, '')).trim(), text.endsWith('*')];
}

/** The owner's words as they typed them (lower case, trimmed), without blanks, phrases or repeats. */
function cleanWords(words) {
  const seen = new Set();
  const out = [];
  for (const word of words || []) {
    const [core, star] = key(word);
    if (!core || core.includes(' ') || seen.has(`${core}|${star}`)) continue;
    seen.add(`${core}|${star}`);
    out.push(String(word).trim().toLowerCase().slice(0, MAX_WORD_CHARS));
  }
  return out;
}

/** The listed words found in the text (default list + configure words + the owner's list). Empty when the text is fine. */
export function rudeWords(text, extra = []) {
  const exact = new Set();
  const prefixes = [];
  for (const word of [...DEFAULT_WORDS, ...config.words, ...extra]) {
    const [core, star] = key(word);
    if (core && !core.includes(' ')) (star ? prefixes.push(core) : exact.add(core));
  }
  const found = [];
  for (const token of norm(text).split(' ').filter(Boolean)) {
    if ((exact.has(token) || prefixes.some((p) => token.startsWith(p))) && !found.includes(token)) found.push(token);
  }
  return found;
}

// ---------- the owner's settings (word list and blocked visitors), read at most every 30 seconds ----------
async function settings(fresh = false) {
  if (!fresh && cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  const raw = (await storage.get(SETTINGS, 'settings', {})) || {};
  const value = {
    words: (raw.words || []).filter((w) => typeof w === 'string'),
    blocked: (raw.blocked || []).filter((b) => b && typeof b === 'object' && typeof b.id === 'string'),
  };
  cache.at = Date.now();
  cache.value = value;
  return value;
}

async function saveSettings(value) {
  await storage.put(SETTINGS, 'settings', value);
  cache.at = Date.now();
  cache.value = value;
}

export async function isBlocked(userId) {
  return Boolean(userId) && (await settings()).blocked.some((b) => b.id === String(userId));
}

export function isOwner(user) {
  return Boolean(user) && config.owners.length > 0 && config.owners.includes(String(user.email ?? '').toLowerCase());
}

// ---------- for the student's own routes ----------
/** Call before saving a post. Resolves to the state to save with it: 'visible', or 'pending' when it waits for the owner (under-18 apps).
 *  Throws Refused for a blocked visitor (403) or a post with a listed word (400): nothing is saved then. */
export async function check(user, text) {
  if (user && !isOwner(user) && (await isBlocked(user.id))) throw new Refused(403, 'blocked', "You can't post here. Ask the owner of this app if you think this is a mistake.");
  if (rudeWords(text, (await settings()).words).length) throw new Refused(400, 'rude_words', 'Please write this again without rude words.');
  if (!config.under18 || isOwner(user)) return 'visible';
  if (user && (await storage.get(TRUSTED, user.id, null))) return 'visible';
  return 'pending';
}

/** Keep only what this viewer may see from storage.items(...) rows (or plain values): no hidden posts, no posts by blocked visitors,
 *  and waiting posts only for their own author. The owner sees everything. */
export async function visible(rows, viewer = null) {
  if (isOwner(viewer)) return [...rows];
  const blocked = new Set((await settings()).blocked.map((b) => b.id));
  const me = viewer ? String(viewer.id) : null;
  return rows.filter((row) => {
    const value = row && typeof row.value === 'object' && row.value !== null && 'value' in row ? row.value : row;
    if (!value || typeof value !== 'object') return false;
    const state = value.moderation ?? 'visible';
    const author = value.visitor;
    if (state === 'hidden' || (author && blocked.has(String(author)))) return false;
    if (state === 'pending' && (!me || String(author) !== me)) return false;
    return true;
  });
}

// ---------- the owner's routes ----------
function body(event) {
  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try {
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function preview(value) {
  for (const field of TEXT_FIELDS) if (typeof value[field] === 'string' && value[field].trim()) return value[field].trim().slice(0, PREVIEW_CHARS);
  const rest = Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'visitor' && k !== 'moderation'));
  return JSON.stringify(rest).slice(0, PREVIEW_CHARS);
}

async function posts() {
  const out = [];
  for (const collection of config.collections) {
    const rows = [];
    let after;
    while (rows.length < SCAN_PER_COLLECTION) {
      const page = await storage.items(collection, { limit: 100, after });
      rows.push(...page);
      if (page.length < 100) break;
      after = page[page.length - 1].id;
    }
    for (const row of rows.slice(0, SCAN_PER_COLLECTION)) {
      const value = row.value;
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      out.push({
        collection, id: row.id, text: preview(value), visitor: String(value.visitor ?? ''),
        state: STATES.includes(value.moderation) ? value.moderation : 'visible', created_at: value.created_at ?? null,
      });
    }
  }
  return out;
}

async function overview() {
  const all = await posts();
  const time = (p) => (typeof p.created_at === 'number' ? p.created_at : 0);
  all.sort((a, b) => time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const saved = await settings(true);
  return {
    collections: [...config.collections], under_18: config.under18,
    pending: all.filter((p) => p.state === 'pending').slice(0, PENDING_SHOWN),
    recent: [...all].reverse().filter((p) => p.state !== 'pending').slice(0, RECENT_SHOWN),
    words: saved.words, blocked: saved.blocked, default_words: DEFAULT_WORDS.length,
  };
}

async function setState(data, state) {
  const collection = String(data.collection ?? '');
  const key = String(data.id ?? '');
  const missing = answer(404, { error: 'not_found', message: 'No such post.' });
  if (!config.collections.includes(collection) || !ID_RE.test(key)) return [null, missing];
  const value = await storage.get(collection, key, null);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [null, missing];
  value.moderation = state;
  await storage.put(collection, key, value);
  return [value, null];
}

/** Serve the owner's routes under /moderation. Resolves to an answer, or null for every other path. */
export async function handle(event) {
  const path = event.rawPath || '';
  if (path !== '/moderation' && !path.startsWith('/moderation/')) return null;
  const method = event.requestContext?.http?.method ?? 'GET';
  const user = await classAuth.currentUserChecked(event);
  if (!user) return new classAuth.SignInRequired().response;
  if (!isOwner(user)) return answer(403, { error: 'forbidden', message: 'Only the owner of this app can moderate it.' });
  const action = path.startsWith('/moderation/') ? path.slice('/moderation/'.length) : '';
  try {
    if (method === 'GET' && action === '') return answer(200, await overview());
    if (method !== 'POST') return answer(405, { error: 'method_not_allowed', message: 'Use POST for this.' });
    const data = body(event);
    if (['hide', 'show', 'approve'].includes(action)) {
      const [value, problem] = await setState(data, action === 'hide' ? 'hidden' : 'visible');
      if (problem) return problem;
      const author = String(value.visitor ?? '');
      if (action === 'approve' && author && ID_RE.test(author)) await storage.put(TRUSTED, author, { at: now() });
      return answer(200, { ok: true, state: value.moderation });
    }
    if (action === 'block' || action === 'unblock') {
      const visitor = String(data.visitor ?? '');
      if (!ID_RE.test(visitor)) return answer(400, { error: 'bad_request', message: 'Say which visitor.' });
      const saved = await settings(true);
      const blocked = saved.blocked.filter((b) => b.id !== visitor);
      if (action === 'block') {
        if (blocked.length >= MAX_BLOCKED) return answer(400, { error: 'too_many', message: `At most ${MAX_BLOCKED} visitors can be blocked.` });
        blocked.push({ id: visitor, at: now() });
      }
      await saveSettings({ words: saved.words, blocked });
      return answer(200, { ok: true, blocked: blocked.length });
    }
    if (action === 'words') {
      if (!Array.isArray(data.words) || data.words.length > MAX_WORDS) return answer(400, { error: 'bad_request', message: `Send a list of up to ${MAX_WORDS} words.` });
      const saved = await settings(true);
      const clean = cleanWords(data.words);
      await saveSettings({ words: clean, blocked: saved.blocked });
      return answer(200, { ok: true, words: clean });
    }
  } catch (error) {
    if (error instanceof storage.StorageError) return answer(error.kind === 'not_enabled' ? 403 : 503, { error: error.kind, message: error.message });
    throw error;
  }
  return answer(404, { error: 'not_found', message: 'No such moderation route.' });
}
