// The kit's account helper for Node (student/class_account.mjs): the same behaviour as the Python helper (tests/test_class_account.py): profile, settings,
// "download my data", "delete my account", sign out everywhere, records saved with saveFor, the under-18 limits, storage off, nobody signed in.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const name of Object.keys(process.env)) if (name.startsWith('CLASS_AUTH_') || name.startsWith('CLASS_STORAGE_') || name === 'AWS_LAMBDA_FUNCTION_NAME') delete process.env[name];
const work = mkdtempSync(join(tmpdir(), 'account-'));
process.env.CLASS_STORAGE_DIR = work;
const KEY = 'k'.repeat(43);
Object.assign(process.env, { CLASS_AUTH_HOST: 'https://h', CLASS_AUTH_CLIENT_ID: 'c', CLASS_AUTH_KEY: KEY });
const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(join(here, '..', 'student', f)).href);
const acc = await load('class_account.mjs');
const ca = await load('class_auth.mjs');
const storage = await load('class_storage.mjs');
const say = (m) => console.log(`  ok  ${m}`);
let offset = 0;
ca.hooks.now = () => Math.floor(Date.now() / 1000) + offset;

function session(id = 'local-visitor', name = 'Ana Visitor') {
  const body = Buffer.from(JSON.stringify({ id, email: `${id}.mail.test`, name, iat: ca.hooks.now(), exp: ca.hooks.now() + 86400 })).toString('base64url');
  return `class_session=${body}.${createHmac('sha256', KEY).update(body).digest('base64url')}`;
}
async function call(method, path, body, cookie = session()) {
  const event = { rawPath: path, rawQueryString: '', requestContext: { http: { method } }, headers: cookie ? { cookie } : {}, body: body === undefined ? '' : JSON.stringify(body) };
  const answer = await acc.handle(event);
  return [answer.statusCode, answer.body ? JSON.parse(answer.body) : {}, answer.cookies ?? []];
}

try {
  assert.equal(await acc.handle({ rawPath: '/health', requestContext: { http: { method: 'GET' } } }), null);
  let [status, data] = await call('GET', '/account/profile', undefined, null);
  assert.ok(status === 401 && data.error === 'sign_in_required');
  assert.equal((await call('GET', '/account/profile', undefined, 'class_session=not.real'))[0], 401);
  say('other paths are left alone; nobody signed in, or a bad session, gets the 401');

  [status, data] = await call('GET', '/account/profile');
  assert.deepEqual(data.profile, { name: 'Ana Visitor', bio: '', public: false });
  assert.deepEqual(data.limits, { bio: true, public: true });
  [status, data] = await call('PUT', '/account/profile', { name: '  Ana  ', bio: 'I like robots', public: true });
  assert.deepEqual(data.profile, { name: 'Ana', bio: 'I like robots', public: true });
  assert.equal((await call('PUT', '/account/profile', { name: '   ' }))[0], 400);
  [status, data] = await call('PUT', '/account/profile', { name: 'x'.repeat(200), bio: 'y'.repeat(900), public: 'yes' });
  assert.ok(data.profile.name.length === 60 && data.profile.bio.length === 280 && data.profile.public === false);
  say('the profile: defaults from sign-in, text cleaned and limited, public needs a real true');

  assert.deepEqual((await call('GET', '/account/settings'))[1].settings, { theme: 'system', language: '' });
  assert.equal((await call('PUT', '/account/settings', { theme: 'dark', language: 'hi' }))[0], 200);
  assert.deepEqual((await call('GET', '/account/settings'))[1].settings, { theme: 'dark', language: 'hi' });
  for (const bad of [{ theme: 'neon' }, { theme: 'dark', language: 'not a code' }, { theme: 5 }]) assert.equal((await call('PUT', '/account/settings', bad))[0], 400);
  say('settings: theme and language are validated and kept');

  const other = session('someone-else', 'Other');
  await call('PUT', '/account/profile', { name: 'Other Person' }, other);
  assert.notEqual((await call('GET', '/account/profile'))[1].profile.name, 'Other Person');
  assert.equal((await call('GET', '/account/profile', undefined, other))[1].profile.name, 'Other Person');
  say('each visitor reads and writes only their own data');

  const user = { id: 'local-visitor', email: 'local-visitor.mail.test', name: 'Ana Visitor' };
  await acc.saveFor(user, 'notes', 'n1', { text: 'first' });
  await acc.saveFor(user, 'notes', 'n2', { text: 'second' });
  await acc.saveFor(user, 'notes', 'n1', { text: 'first again' });
  await acc.saveFor({ id: 'someone-else', email: '', name: '' }, 'notes', 'n9', { text: 'not mine' });
  await assert.rejects(acc.saveFor(user, 'account-profile', 'x', {}), storage.StorageError);
  const exported = (await call('GET', '/account/export'))[1];
  assert.deepEqual(exported.records.map((r) => [r.collection, r.id, r.value.text]), [['notes', 'n1', 'first again'], ['notes', 'n2', 'second']]);
  assert.equal(exported.settings.theme, 'dark');
  assert.ok(!JSON.stringify(exported).includes('not mine'));
  await acc.forgetFor(user, 'notes', 'n2');
  assert.deepEqual((await call('GET', '/account/export'))[1].records.map((r) => r.id), ['n1']);
  say('export returns this visitor\'s profile, settings and saveFor records, and nobody else\'s');

  assert.deepEqual((await call('GET', '/account/notices'))[1], { notices: [], unread: 0 });
  assert.ok((await acc.notify('local-visitor', '  Your answer was marked.\u0000 ')) === true && (await acc.notify('local-visitor', '   ')) === false && (await acc.notify('', 'x')) === false);
  await acc.notify('local-visitor', 'Second');
  [status, data] = await call('GET', '/account/notices');
  assert.ok(data.unread === 2 && data.notices.map((n) => n.text).join('|') === 'Second|Your answer was marked.');
  assert.equal((await call('GET', '/account/notices', undefined, other))[1].unread, 0);
  assert.equal((await call('POST', '/account/notices/read', {}))[1].unread, 0);
  for (let i = 0; i < 60; i++) await acc.notify('local-visitor', `n${i}`);
  assert.equal((await call('GET', '/account/notices'))[1].notices.length, 50);
  say('notices: listed newest first, counted unread, marked read, private, capped at 50');

  const old = session();
  offset += 100;
  let [s, , cookies] = await call('POST', '/account/signout-all', {}, old);
  assert.ok(s === 200 && cookies[0].includes('Max-Age=0'));
  assert.equal((await call('GET', '/account/profile', undefined, old))[0], 401);
  assert.equal((await call('GET', '/account/settings', undefined, other))[0], 200);
  offset += 5;
  const fresh = session();
  assert.equal((await call('GET', '/account/settings', undefined, fresh))[1].settings.theme, 'dark');
  say('sign out everywhere ends older sessions of this visitor only; a new sign-in works and settings stay');

  assert.equal((await call('POST', '/account/delete', {}, fresh))[0], 400);
  assert.equal((await call('POST', '/account/delete', { confirm: 'yes' }, fresh))[0], 400);
  const me = { id: 'local-visitor', email: 'local-visitor.mail.test', name: 'Ana Visitor' };
  await acc.register(me, 'feedback', 'f-registered');
  await storage.put('feedback', 'f-registered', { message: 'registered', visitor: 'local-visitor' });
  await storage.put('feedback', 'f-old', { message: 'older, never registered', visitor: 'local-visitor' });
  await storage.put('feedback', 'f-other', { message: 'someone else', visitor: 'someone-else' });
  await storage.put('feedback', 'f-anon', { message: 'no visitor' });
  await storage.put('forms-contact', 'e-old', { fields: { text: 'hi' }, visitor: 'local-visitor' });
  await storage.put('forms-quiz', 'q-old', { fields: { text: 'not scanned' }, visitor: 'local-visitor' });
  [status, data, cookies] = await call('POST', '/account/delete', { confirm: true }, fresh);
  assert.ok(status === 200 && data.removed === 4 && cookies[0].includes('Max-Age=0'), JSON.stringify(data));
  assert.equal(data.leads, null, 'a session e-mail the platform cannot use: the leads step is skipped softly, the account is still deleted');
  for (const c of [acc.PROFILE, acc.SETTINGS, acc.OWNED, acc.NOTICES]) assert.equal(await storage.get(c, 'local-visitor'), null, c);
  assert.equal(await storage.get('notes', 'n1'), null);
  assert.deepEqual(await storage.get('notes', 'n9'), { text: 'not mine' });
  for (const id of ['f-registered', 'f-old']) assert.equal(await storage.get('feedback', id), null, id);
  assert.equal(await storage.get('forms-contact', 'e-old'), null);
  assert.ok((await storage.get('feedback', 'f-other')) && (await storage.get('feedback', 'f-anon')), 'other visitors\' and anonymous feedback stay');
  assert.ok(await storage.get('forms-quiz', 'q-old'), 'a collection that is not scanned is left alone');
  say('delete my account needs confirm: true and removes only this visitor\'s data, registered and older feedback and contact entries included');

  acc.configure({ scanCollections: ['forms-quiz'] });
  const body = Buffer.from(JSON.stringify({ id: 'local-visitor', email: `ana${'@'}example.test`, name: 'Ana', iat: ca.hooks.now(), exp: ca.hooks.now() + 86400 })).toString('base64url');
  const withMail = `class_session=${body}.${createHmac('sha256', KEY).update(body).digest('base64url')}`;
  [status, data] = await call('POST', '/account/delete', { confirm: true }, withMail);
  assert.ok(status === 200 && data.removed === 1 && data.leads === 0, JSON.stringify(data));
  assert.equal(await storage.get('forms-quiz', 'q-old'), null);
  acc.configure();
  say('scanCollections chooses where to look; on your computer there are no leads to delete (leads: 0)');

  acc.configure({ under18: true });
  [, data] = await call('PUT', '/account/profile', { name: 'Kid', bio: 'secret', public: true }, session('kid', 'Kid'));
  assert.deepEqual(data.profile, { name: 'Kid', bio: '', public: false });
  assert.deepEqual((await call('GET', '/account/profile', undefined, session('kid', 'Kid')))[1].limits, { bio: false, public: false });
  acc.configure({ under18: false });
  say('an app for people under 18 keeps no bio and no public profile');

  process.env.AWS_LAMBDA_FUNCTION_NAME = 'sd-ana';
  delete process.env.CLASS_STORAGE_DIR;
  [status, data] = await call('GET', '/account/profile', undefined, session('u1', 'U'));
  assert.ok(status === 403 && data.error === 'not_enabled');
  assert.equal((await call('GET', '/account/profile', undefined, session('u1', 'U')))[0], 403, 'a storage problem never locks anyone out');
  say('with class storage off the routes say so plainly (403 not_enabled)');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('test_class_account.mjs: the account helper (Node) passes');
