// The kit's public-form helper for Node (student/class_forms.mjs): the same behaviour as the Python helper (tests/test_class_forms.py).
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const name of Object.keys(process.env)) if (name.startsWith('CLASS_AUTH_') || name.startsWith('CLASS_STORAGE_') || name === 'AWS_LAMBDA_FUNCTION_NAME') delete process.env[name];
const work = mkdtempSync(join(tmpdir(), 'forms-'));
process.env.CLASS_STORAGE_DIR = work;
const KEY = 'k'.repeat(43);
Object.assign(process.env, { CLASS_AUTH_HOST: 'https://h', CLASS_AUTH_CLIENT_ID: 'c', CLASS_AUTH_KEY: KEY });
const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => import(pathToFileURL(join(here, '..', 'student', f)).href);
const forms = await load('class_forms.mjs');
const storage = await load('class_storage.mjs');
const say = (m) => console.log(`  ok  ${m}`);

function session(id, email) {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ id, email, name: id, iat: now, exp: now + 86400 })).toString('base64url');
  return `class_session=${body}.${createHmac('sha256', KEY).update(body).digest('base64url')}`;
}
async function call(method, path, body, cookie, ip = '203.0.113.7') {
  const event = { rawPath: path, requestContext: { http: { method, sourceIp: ip } }, headers: cookie ? { cookie } : {}, body: body === undefined ? '' : JSON.stringify(body) };
  const out = await forms.handle(event);
  return [out.statusCode, out.body ? JSON.parse(out.body) : {}];
}
const OWNER = ['own', 'er', '@', 'mail.test'].join('');

try {
  assert.equal(await forms.handle({ rawPath: '/health', requestContext: { http: { method: 'GET' } } }), null);
  assert.equal((await call('POST', '/forms/Bad_Name', { fields: { a: 'b' } }))[0], 404);
  say('other paths are left alone and a bad form name is a 404');

  assert.equal((await call('POST', '/forms/contact', { fields: { name: 'Ana', message: 'Hello\u0000 there' } }))[0], 201);
  let rows = await storage.items('forms-contact');
  assert.ok(rows.length === 1 && rows[0].value.fields.message === 'Hello  there' && !('visitor' in rows[0].value));
  say('a good entry is saved with the time and no visitor id when nobody is signed in');

  assert.equal((await call('POST', '/forms/contact', { fields: { message: 'buy now' }, website: 'http://spam' }, undefined, '198.51.100.1'))[0], 200);
  assert.equal((await storage.items('forms-contact')).length, 1);
  say('a filled honeypot gets an ok and keeps nothing');

  const bads = [{}, { fields: {} }, { fields: { a: '' } }, { fields: { Bad: 'x' } }, { fields: { a: 'x'.repeat(2001) } }, { fields: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, 'x'])) }, { fields: [1] },
    { fields: Object.fromEntries([...'abcdefg'].map((k) => [k, 'x'.repeat(1500)])) }];
  for (const bad of bads) assert.equal((await call('POST', '/forms/contact', bad, undefined, '198.51.100.2'))[0], 400);
  say('missing, empty, badly named, too long, too many and too big forms are refused');

  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call('POST', '/forms/contact', { fields: { message: `m${i}` } }, undefined, '198.51.100.3'))[0]);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 429, 429]);
  assert.equal((await call('POST', '/forms/contact', { fields: { message: 'other' } }, undefined, '198.51.100.4'))[0], 201);
  const cookie = session('u1', 'u1.mail.test');
  const own = [];
  for (let i = 0; i < 6; i++) own.push((await call('POST', '/forms/contact', { fields: { message: 'x' } }, cookie, '198.51.100.3'))[0]);
  assert.deepEqual(own, [201, 201, 201, 201, 201, 429]);
  const mine = (await storage.items('forms-contact', { limit: 100 })).filter((r) => r.value.visitor === 'u1').map((r) => r.id);
  assert.equal(mine.length, 5);
  const owned = ((await storage.get('account-owned', 'u1', {})) || {}).items || [];
  assert.deepEqual(owned.map(([, id]) => id).sort(), [...mine].sort(), 'a signed-in entry is registered, so "delete my account" finds it');
  say('five entries an hour per visitor or address; the signed-in id is kept and the entry is registered as theirs');

  assert.equal((await call('GET', '/forms/contact/entries'))[0], 401);
  assert.equal((await call('GET', '/forms/contact/entries', undefined, cookie))[0], 403);
  forms.configure({ ownerEmails: [OWNER.toUpperCase()] });
  assert.equal((await call('GET', '/forms/contact/entries', undefined, cookie))[0], 403);
  const [status, data] = await call('GET', '/forms/contact/entries', undefined, session('o1', OWNER));
  assert.ok(status === 200 && data.entries.length >= 12 && data.entries[0].created_at >= data.entries.at(-1).created_at);
  forms.configure();
  assert.equal((await call('GET', '/forms/contact/entries', undefined, session('o1', OWNER)))[0], 403);
  say('only the owner reads the entries, newest first');

  // ---- a contact entry also becomes a lead (class_leads), and nothing about that can fail the form ----
  const account = await load('class_account.mjs');
  const leads = await load('class_leads.mjs');
  const file = join(work, 'leads.jsonl');
  const lines = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const before = lines().length;
  const PHONE = ['98', '7654', '3210'].join('');
  const mail = ['ana', 'mail.test'].join('@');
  const out = await forms.handle({ rawPath: '/forms/contact', requestContext: { http: { method: 'POST', sourceIp: '198.51.100.20' } },
    headers: { Referer: 'https://ana.example.com/fees?utm_campaign=diwali&x=1' }, body: JSON.stringify({ fields: { name: 'Ana', reply: PHONE, message: 'Call me' } }) });
  assert.equal(out.statusCode, 201);
  assert.deepEqual(lines().slice(before), [{ name: 'Ana', phone: PHONE, page: '/fees', note: 'Call me', utm_campaign: 'diwali' }]);
  assert.equal((await call('POST', '/forms/contact', { fields: { reply: mail, message: 'Hi' } }, undefined, '198.51.100.21'))[0], 201);
  assert.deepEqual(lines().at(-1), { email: mail, note: 'Hi' });
  const count = lines().length;
  assert.equal((await call('POST', '/forms/contact', { fields: { message: 'no way to answer' } }, undefined, '198.51.100.21'))[0], 201);
  assert.equal((await call('POST', '/forms/survey', { fields: { phone: PHONE } }, undefined, '198.51.100.21'))[0], 201);
  account.configure({ under18: true });
  assert.equal((await call('POST', '/forms/contact', { fields: { reply: PHONE, message: 'I am 12' } }, undefined, '198.51.100.21'))[0], 201);
  account.configure();
  assert.equal(lines().length, count, 'no contact, another form, or an app for under 18: nothing is sent');
  assert.deepEqual(await leads.save({ name: 'Ana' }), { saved: false, outcome: 'contact' });
  const realFetch = globalThis.fetch;
  Object.assign(process.env, { CLASS_STORAGE_URL: 'https://storage.test', CLASS_STORAGE_KEY: 'k' });
  const asked = [];
  const answers = { '/v1/leads': () => new Response(JSON.stringify({ saved: false, outcome: 'off' })) };
  globalThis.fetch = async (url, init) => { const path = new URL(url).pathname; asked.push([init.method, path, init.body]); return (answers[path] ?? (() => new Response('{}')))(); };
  assert.deepEqual(await leads.save({ phone: PHONE, message: 'x' }), { saved: false, outcome: 'off' });
  assert.deepEqual(asked, [['POST', '/v1/leads', JSON.stringify({ phone: PHONE, note: 'x' })]]);
  answers['/v1/leads'] = () => { throw new Error('down'); };
  assert.deepEqual(await leads.save({ phone: PHONE }), { saved: false, outcome: 'unavailable' });
  assert.equal((await call('POST', '/forms/contact', { fields: { reply: PHONE, message: 'x' } }, undefined, '198.51.100.22'))[0], 201);
  globalThis.fetch = realFetch;
  delete process.env.CLASS_STORAGE_URL;
  delete process.env.CLASS_STORAGE_KEY;
  say('a contact entry with a number or an e-mail also becomes a lead; other forms and under-18 apps do not; a failure never fails the form');

  process.env.AWS_LAMBDA_FUNCTION_NAME = 'sd-ana';
  delete process.env.CLASS_STORAGE_DIR;
  const [s, d] = await call('POST', '/forms/contact', { fields: { message: 'x' } }, undefined, '198.51.100.9');
  assert.ok(s === 403 && d.error === 'not_enabled');
  say('with class storage off the form says so plainly (403 not_enabled)');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('test_class_forms.mjs: the form helper (Node) passes');
