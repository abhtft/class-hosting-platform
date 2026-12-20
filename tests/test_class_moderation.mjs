// The kit's moderation helper for Node (student/class_moderation.mjs): the same behaviour as the Python helper (tests/test_class_moderation.py),
// and the same answer from the word filter for the same text in both languages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const name of Object.keys(process.env)) if (name.startsWith('CLASS_AUTH_') || name.startsWith('CLASS_STORAGE_') || name === 'AWS_LAMBDA_FUNCTION_NAME') delete process.env[name];
const work = mkdtempSync(join(tmpdir(), 'moderation-'));
process.env.CLASS_STORAGE_DIR = work;
const KEY = 'k'.repeat(43);
Object.assign(process.env, { CLASS_AUTH_HOST: 'https://h', CLASS_AUTH_CLIENT_ID: 'c', CLASS_AUTH_KEY: KEY });
const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(join(here, '..', 'student', f)).href);
const mod = await load('class_moderation.mjs');
const storage = await load('class_storage.mjs');
const { HttpError } = await load('class_app.mjs');
const say = (m) => console.log(`  ok  ${m}`);

const AT = '@';
const OWNER = `owner${AT}mail.test`;
const ANA = { id: '111', email: `ana${AT}mail.test`, name: 'Ana' };
const RAVI = { id: '222', email: `ravi${AT}mail.test`, name: 'Ravi' };
const BOSS = { id: '999', email: OWNER, name: 'Owner' };

function session(user) {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ ...user, iat: now, exp: now + 86400 })).toString('base64url');
  return `class_session=${body}.${createHmac('sha256', KEY).update(body).digest('base64url')}`;
}
async function call(method, path, body, user) {
  const event = { rawPath: path, requestContext: { http: { method } }, headers: user ? { cookie: session(user) } : {}, body: body === undefined ? '' : JSON.stringify(body) };
  const out = await mod.handle(event);
  return [out.statusCode, out.body ? JSON.parse(out.body) : {}];
}
async function refused(user, text) {
  try {
    await mod.check(user, text);
  } catch (error) {
    if (error instanceof mod.Refused) return [error.status, error.kind, JSON.parse(error.response.body).message];
    throw error;
  }
  return null;
}
const ids = (rows) => rows.map((r) => r.id);

try {
  mod.configure({ ownerEmails: [OWNER], postCollections: ['guestbook'] });
  // ---------- word filter, and the same answers as Python ----------
  const rude = ['what the fuuuck', 'a55hole', 'you are a chutiyapa', 'Bhenchod yaar', 'तू हरामी है', 'shit!', 'fucking hell'];
  const kind = ['hello friends', 'the dickens novel', 'bc I said so', 'chod do yaar', '2021 was good', 'Scunthorpe', 'assess the class', 'नमस्ते दोस्तों'];
  for (const text of rude) assert.ok(mod.rudeWords(text).length, text);
  for (const text of kind) assert.deepEqual(mod.rudeWords(text), [], text);
  const python = process.env.PYTHON || 'python3';
  const script = `import json,sys; sys.path.insert(0, ${JSON.stringify(join(here, '..', 'student'))}); import class_moderation as m; print(json.dumps([m.rude_words(t) for t in json.loads(sys.stdin.read())]))`;
  // -X utf8: on Windows Python reads stdin in the ANSI code page by default, which garbles the Devanagari words
  const r = spawnSync(python, ['-X', 'utf8', '-c', script], { input: JSON.stringify([...rude, ...kind]), encoding: 'utf8', env: { ...process.env, CLASS_STORAGE_DIR: work } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [...rude, ...kind].map((t) => mod.rudeWords(t)));
  say('the default list catches English, Hindi and Hinglish words, repeated letters and look-alike digits, leaves ordinary words alone, and Python agrees word for word');
  mod.configure({ ownerEmails: [OWNER], postCollections: ['guestbook'], words: ['Spoiler*', '  ', 'a b'] });
  assert.ok(mod.rudeWords('big SPOILERS here').length && !mod.rudeWords('a b c').length);
  say('configure({ words }) adds words; * matches longer words; blank and two-word entries are dropped');

  // ---------- check on save ----------
  assert.deepEqual(await refused(ANA, 'you shit'), [400, 'rude_words', 'Please write this again without rude words.']);
  assert.ok(new mod.Refused(400, 'x', 'y') instanceof HttpError);
  assert.equal(await mod.check(ANA, 'Lovely site!'), 'visible');
  assert.equal(await mod.check(null, 'hi'), 'visible');
  say('a post with a listed word is refused (400, polite message); a kind post is visible at once on an ordinary app');

  // ---------- owner routes need the owner ----------
  assert.equal(await mod.handle({ rawPath: '/health', requestContext: { http: { method: 'GET' } } }), null);
  assert.equal(await mod.handle({ rawPath: '/moderations', requestContext: { http: { method: 'GET' } } }), null);
  assert.equal((await call('GET', '/moderation'))[0], 401);
  assert.equal((await call('GET', '/moderation', undefined, ANA))[0], 403);
  let [status, data] = await call('GET', '/moderation', undefined, BOSS);
  assert.ok(status === 200 && data.collections[0] === 'guestbook' && data.pending.length === 0 && data.default_words === mod.DEFAULT_WORDS.length);
  assert.equal((await call('DELETE', '/moderation/hide', {}, BOSS))[0], 405);
  assert.equal((await call('POST', '/moderation/nope', {}, BOSS))[0], 404);
  say('other paths are left alone; the routes need sign-in (401) and the owner\'s address (403); a wrong method is 405');

  // ---------- posts, hide, show, block ----------
  await storage.put('guestbook', '0001', { text: 'Hello from Ana', visitor: ANA.id, moderation: await mod.check(ANA, 'Hello from Ana'), created_at: 1 });
  await storage.put('guestbook', '0002', { text: 'Ravi was here', visitor: RAVI.id, moderation: 'visible', created_at: 2 });
  await storage.put('guestbook', '0003', { message: 'old post without a state', visitor: RAVI.id });
  await storage.put('notes', 'n1', { text: 'not a post' });
  assert.equal((await mod.visible(await storage.items('guestbook'))).length, 3);
  assert.equal((await call('POST', '/moderation/hide', { collection: 'notes', id: 'n1' }, BOSS))[0], 404);
  assert.equal((await call('POST', '/moderation/hide', { collection: 'guestbook', id: '../x' }, BOSS))[0], 404);
  assert.equal((await call('POST', '/moderation/hide', { collection: 'guestbook', id: '0404' }, BOSS))[0], 404);
  assert.equal((await storage.get('notes', 'n1')).text, 'not a post');
  assert.equal((await call('POST', '/moderation/hide', { collection: 'guestbook', id: '0002' }, ANA))[0], 403);
  say('only the configured post collections can be touched, a bad or missing id is a 404, and a visitor cannot hide');
  assert.deepEqual(await call('POST', '/moderation/hide', { collection: 'guestbook', id: '0002' }, BOSS), [200, { ok: true, state: 'hidden' }]);
  assert.equal((await storage.get('guestbook', '0002')).moderation, 'hidden');
  assert.deepEqual(ids(await mod.visible(await storage.items('guestbook'), RAVI)), ['0001', '0003']);
  assert.equal((await mod.visible(await storage.items('guestbook'), BOSS)).length, 3);
  assert.equal((await call('POST', '/moderation/show', { collection: 'guestbook', id: '0002' }, BOSS))[1].state, 'visible');
  say('hide keeps the post but nobody but the owner sees it; show brings it back');
  assert.equal((await call('POST', '/moderation/block', { visitor: '' }, BOSS))[0], 400);
  assert.deepEqual(await call('POST', '/moderation/block', { visitor: RAVI.id }, BOSS), [200, { ok: true, blocked: 1 }]);
  assert.equal((await call('POST', '/moderation/block', { visitor: RAVI.id }, BOSS))[1].blocked, 1);
  assert.deepEqual((await refused(RAVI, 'Hello again')).slice(0, 2), [403, 'blocked']);
  assert.deepEqual(ids(await mod.visible(await storage.items('guestbook'))), ['0001']);
  assert.equal(await mod.check(BOSS, 'the owner can still post'), 'visible');
  const saved = await storage.get('moderation', 'settings');
  assert.ok(saved.blocked[0].id === RAVI.id && Object.keys(saved.blocked[0]).sort().join() === 'at,id' && !JSON.stringify(saved).includes(AT));
  say('a blocked visitor cannot post (403) and their posts disappear for others; only the id and the time are kept, never an e-mail');
  assert.equal((await call('POST', '/moderation/unblock', { visitor: RAVI.id }, BOSS))[1].blocked, 0);
  assert.equal(await mod.check(RAVI, 'back'), 'visible');
  say('unblock lets the visitor post again and shows their posts');

  // ---------- the owner's words ----------
  assert.equal((await call('POST', '/moderation/words', { words: 'x' }, BOSS))[0], 400);
  assert.equal((await call('POST', '/moderation/words', { words: Array(201).fill('w') }, BOSS))[0], 400);
  [status, data] = await call('POST', '/moderation/words', { words: ['Pineapple', 'pineapple', 'tomato*', ''] }, BOSS);
  assert.ok(status === 200 && data.words.join() === 'pineapple,tomato*');
  assert.equal((await refused(ANA, 'I like PINEAPPLE'))[1], 'rude_words');
  assert.equal((await refused(ANA, 'tomatoes are fine'))[1], 'rude_words');
  await call('POST', '/moderation/words', { words: [] }, BOSS);
  assert.equal(await mod.check(ANA, 'I like pineapple'), 'visible');
  say('the owner\'s word list is saved, used at once by check() and can be emptied again');

  // ---------- under-18 apps ----------
  mod.configure({ ownerEmails: [OWNER], postCollections: ['guestbook'], under18: true });
  assert.equal(await mod.check(ANA, 'first post'), 'pending');
  assert.equal(await mod.check(null, 'signed out'), 'pending');
  assert.equal(await mod.check(BOSS, 'hi'), 'visible');
  await storage.put('guestbook', '0004', { text: 'first post', visitor: ANA.id, moderation: 'pending', created_at: 4 });
  assert.ok(ids(await mod.visible(await storage.items('guestbook'), ANA)).includes('0004'));
  assert.ok(!ids(await mod.visible(await storage.items('guestbook'), RAVI)).includes('0004'));
  assert.ok(!ids(await mod.visible(await storage.items('guestbook'))).includes('0004'));
  [status, data] = await call('GET', '/moderation', undefined, BOSS);
  assert.ok(data.under_18 === true && ids(data.pending).join() === '0004' && data.pending[0].text === 'first post');
  assert.ok(data.recent[0].id === '0002' && data.recent.some((p) => p.text === 'old post without a state'));
  say('under 18: a new visitor\'s first post waits, only its author sees it, and the owner\'s list shows it as pending');
  assert.equal((await call('POST', '/moderation/approve', { collection: 'guestbook', id: '0004' }, BOSS))[1].state, 'visible');
  assert.ok(ids(await mod.visible(await storage.items('guestbook'), RAVI)).includes('0004'));
  assert.equal(await mod.check(ANA, 'second post'), 'visible');
  assert.equal(await mod.check(RAVI, 'my first'), 'pending');
  assert.deepEqual(Object.keys(await storage.get('moderation-trusted', ANA.id)), ['at']);
  say('approving the post shows it to everyone, and that visitor\'s later posts appear at once (only the id and time are kept)');

  // ---------- configure guards ----------
  for (const bad of [['account-owned'], ['moderation'], ['Bad Name']]) assert.throws(() => mod.configure({ ownerEmails: [OWNER], postCollections: bad }));
  mod.configure({ ownerEmails: [], postCollections: ['guestbook'] });
  assert.equal((await call('GET', '/moderation', undefined, BOSS))[0], 403);
  say('the helper\'s own and the account helper\'s collections cannot be post collections; with no owner nobody can moderate');

  // ---------- storage off ----------
  mod.configure({ ownerEmails: [OWNER], postCollections: ['guestbook'] });
  process.env.AWS_LAMBDA_FUNCTION_NAME = 'sd-ana';
  [status, data] = await call('GET', '/moderation', undefined, BOSS);
  assert.ok(status === 403 && data.error === 'not_enabled', JSON.stringify(data));
  await assert.rejects(mod.check(ANA, 'hi'), (e) => e instanceof storage.StorageError && e.kind === 'not_enabled');
  delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  say('storage off: the owner\'s page says so plainly (403 not_enabled) and check() rejects with StorageError, which the route table answers');
  console.log('class_moderation (Node): all good');
} finally {
  rmSync(work, { recursive: true, force: true });
}
