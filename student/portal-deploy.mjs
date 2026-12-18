#!/usr/bin/env node
// Publishes your project to the class hosting with your portal token (the one you sign in with).
//
//   node portal-deploy.mjs                 backend/ first, then frontend/
//   node portal-deploy.mjs --only frontend  (or: --only backend)
//   node portal-deploy.mjs --skip-build    deploy the frontend's existing build folder
//   node portal-deploy.mjs --frontend web --backend api    use other folder names
//   node portal-deploy.mjs status          is the saved token valid, and for how long (deploys nothing)
//   node portal-deploy.mjs logs [--errors] [--minutes 30] [--limit 50]   the newest lines your backend printed (what to read when it answers 502 or does the wrong thing)
//   node portal-deploy.mjs requests        what your teacher can switch on, and your requests for more (`npm run requests`)
//   node portal-deploy.mjs requests submit <file>   send a request drafted in infra/requests/ to your teacher; requests withdraw <id>
//   node portal-deploy.mjs login --google   pair THIS computer with your Google account (no token to copy): shows a code to type in the portal
//   node portal-deploy.mjs login           save your token for THIS project (asks for it, checks it, writes .env.local); `npm run login`
//
// Expected layout:   frontend/  your app (built with `npm run build` into dist/, build/ or out/)
//                    backend/   index.mjs (Node) or app.py (Python) at its top level
// Either folder may be missing: only the one you have is published.
//
// Your token is read from PORTAL_TOKEN (environment), .env.local or .env of the project you run this in. Never commit it. There is no
// computer-wide token: every project has its own, so two windows can never end up signed in as the same student by accident.
// No npm install needed - only Node 20+. In GitHub Actions store the token as the secret PORTAL_TOKEN.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';

// Teacher: the portal address of your class (override with PORTAL_URL).
const PORTAL_URL = (process.env.PORTAL_URL || 'https://deploy.example.edu').replace(/\/$/, '');
const BACKEND_ENTRIES = ['index.mjs', 'index.js', 'app.py'];
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|__MACOSX|\.git|__pycache__)(\/|$)|\.py[co]$/;
const READY_TIMEOUT_MS = Number(process.env.PORTAL_READY_TIMEOUT_MS || 120000);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);

/** fail() ends the run by throwing, so the process exits by itself (calling process.exit() while network connections are still closing
 *  can print a scary libuv assertion on Windows with newer Node versions). */
class Stop extends Error {}
function fail(message) {
  console.error(`
✖ ${message}`);
  throw new Stop(message);
}

let tokenSource = ''; // where the token that readToken() returned came from, so every command can say so

/** The token of THIS project: PORTAL_TOKEN, then .env.local, then .env (all in the folder the command runs in). */
function readToken() {
  if (process.env.PORTAL_TOKEN) { tokenSource = 'the PORTAL_TOKEN environment variable'; return process.env.PORTAL_TOKEN.trim(); }
  for (const file of ['.env.local', '.env']) {
    if (!existsSync(file)) continue;
    const match = readFileSync(file, 'utf8').match(/^\s*PORTAL_TOKEN\s*=\s*["']?([^"'\s]+)/m);
    if (match) { tokenSource = file; return match[1]; }
  }
  return null;
}

/** Older versions saved one token for the whole computer. It is no longer read: it made two windows share one student. Returns a notice, or ''. */
export function oldTokenNotice() {
  const file = join(process.env.CLASS_PLATFORM_HOME || join(homedir(), '.class-platform'), 'token');
  return existsSync(file) ? `An old computer-wide token file exists (${file}). It is no longer used. Delete it, and run  npm run login  inside this project.` : '';
}

/** What every "no token" message says. */
const NO_TOKEN = () => `No token found in this project. Run  npm run login  here once (it asks for your token and saves it in .env.local).${oldTokenNotice() ? `\n  ${oldTokenNotice()}` : ''}`;

/** Applies one chunk of typed or pasted keys to the line being typed. Enter ends it, Backspace deletes, Ctrl+C cancels, other control keys are ignored. */
export function editLine(buffer, chunk) {
  if (chunk.startsWith('\u001b')) return { buffer, done: false, abort: false }; // arrow keys and other escape sequences
  for (const ch of chunk) {
    if (ch === '\r' || ch === '\n') return { buffer, done: true, abort: false };
    if (ch === '\u0003') return { buffer, done: false, abort: true };
    if (ch === '\u007f' || ch === '\b') buffer = buffer.slice(0, -1);
    else if (ch >= ' ') buffer += ch;
  }
  return { buffer, done: false, abort: false };
}

/** What is shown for a secret while it is typed: the first 4 characters (so "mds_" proves the paste arrived), then one * per character. */
export const maskSecret = (text) => text.slice(0, 4) + '*'.repeat(Math.max(0, text.length - 4));

/** One line from the keyboard. With `hidden` the characters are masked as they arrive (see maskSecret). Piped input works too. */
async function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    let data = '';
    for await (const chunk of process.stdin) { data += chunk; if (data.includes('\n')) break; }
    return data.split(/\r?\n/)[0].trim();
  }
  return new Promise((resolve, reject) => {
    let line = '';
    const show = () => process.stdout.write(`\r${question}${hidden ? maskSecret(line) : line}\u001b[K`);
    const finish = (error) => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error); else resolve(line.trim());
    };
    function onData(chunk) {
      const next = editLine(line, String(chunk));
      line = next.buffer;
      if (next.abort) { process.stderr.write('\n✖ Cancelled.\n'); return finish(new Stop('Cancelled.')); }
      show();
      if (next.done) finish();
    }
    process.stdin.setEncoding('utf8');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

/** What the teacher has switched on for this student, read from the portal's view of the token (never from a rules file, which goes stale).
 *  Returns one entry per feature: { id, label, on, detail }. A feature the platform does not offer at all counts as off. */
export function featureList(token) {
  const offer = (part, label, id, detail) => {
    const on = Boolean(part?.available && part?.enabled);
    return { id, label, on, detail: on ? detail : part?.available === false ? 'not installed on this platform' : 'switched off for you' };
  };
  const domain = token.custom_domain;
  const jobs = token.backend?.jobs ? { available: Boolean(token.backend.available), enabled: Boolean(token.backend.enabled && token.backend.jobs.enabled), ...token.backend.jobs } : null;
  return [
    offer(token.backend, 'Backend', 'backend', 'on'),
    offer(token.ai, 'Class AI', 'ai', token.ai?.model ? `on (${token.ai.provider || 'ai'}: ${token.ai.model})` : 'on'),
    offer(token.storage, 'Class storage', 'storage', 'on'),
    offer(token.knowledge, 'Class knowledge', 'knowledge', 'on'),
    offer(jobs, 'Background jobs', 'jobs', jobs?.minutes ? `on (up to ${jobs.minutes} minute${jobs.minutes === 1 ? '' : 's'} each, ${jobs.per_day} a day, ${jobs.concurrent} at a time)` : 'on'),
    offer(token.ai ? { available: Boolean(token.ai.available), enabled: Boolean(token.ai.enabled && token.ai.logo_ideas && token.ai.logo_ideas_offered) } : null, 'Logo ideas', 'logo_ideas', 'on (npm run icons -- --idea "...": a vector model draws one logo idea, paid from your AI allowance; LOGO.md)'),
    offer(domain, 'Custom domain', 'custom_domain', domain?.domain ? `on (${domain.domain}, ${domain.state})` : 'on, no domain set yet'),
  ];
}

/** The lines `status` prints under the token line. */
export function featureLines(token) {
  const list = featureList(token);
  return [
    'Features for you (read live from the portal):',
    ...list.map((f) => `  ${f.on ? '✔' : '✖'} ${f.label}: ${f.detail}`),
    ...(list.some((f) => !f.on) ? ['A feature that is off is switched on by the teacher, not by you. Build without it, and ask the teacher if the project needs it.'] : []),
  ];
}

/** Which class helpers does the backend folder use? Looks for the import of class_ai / class_storage / class_knowledge in the backend's own code. */
export function helpersUsed(dir) {
  const used = new Set();
  if (!existsSync(dir)) return used;
  for (const file of listFiles(dir)) {
    if (!/\.(py|mjs|js)$/.test(file) || /(^|[\\/])(class_ai|class_storage|class_knowledge|class_agent|class_quality|class_auth)\.(py|mjs)$/.test(file) || /node_modules/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (/\bclass_ai\b/.test(text)) used.add('ai');
    if (/\bclass_storage\b/.test(text)) used.add('storage');
    if (/\bclass_knowledge\b/.test(text)) used.add('knowledge');
    if (/\bclass_agent\b/.test(text)) used.add('ai'); // an agent is made of class AI calls
  }
  return used;
}

/** Warnings for a deploy: the backend uses a helper whose feature is off now (the teacher may have switched it off after the student started). */
export function featureWarnings(token, used) {
  const byId = Object.fromEntries(featureList(token).map((f) => [f.id, f]));
  const names = { ai: 'class_ai (class AI)', storage: 'class_storage (class storage)', knowledge: 'class_knowledge (class knowledge)' };
  return [...used].filter((id) => byId[id] && !byId[id].on).map((id) => `Your backend uses ${names[id]}, but it is ${byId[id].detail}. It will answer "not enabled" until your teacher switches it on. Ask your teacher, or build a version without it.`);
}

// ---------- the kit's version, for the teacher ----------
// A deploy never changes the kit (kit 2.21.0): the student updates with `npm run kit update`, or merges the weekly Update kit pull request.
// After a deploy the portal is told which kit the project has, so the teacher sees it next to the project (kit versioning V3).

/** The kit this project has: { version, released }, or null outside a kit project (a bare copy of this file). */
export function kitInfo(dir = process.cwd()) {
  try {
    const version = JSON.parse(readFileSync(join(dir, 'platform.json'), 'utf8')).kitVersion;
    return typeof version === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version) ? { version, released: /^\d+\.\d+\.\d+$/.test(version) } : null;
  } catch { return null; }
}

/** After a successful deploy, tell the portal which kit version it was made with. Best effort: never stops a deploy. */
export async function reportKit(session, dir = process.cwd()) {
  const kit = kitInfo(dir);
  if (!kit) return false;
  try {
    const res = await fetch(`${PORTAL_URL}/api/student/kit`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${session}` }, body: JSON.stringify(kit), signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch { return false; }
}

/** The project's build level (LEVELS.md) as one status line, from build-state.json; null for an older project that never asked for build levels. */
export function buildLevelLine(dir = process.cwd()) {
  const read = (name) => { try { return JSON.parse(readFileSync(join(dir, name), 'utf8')); } catch { return null; } };
  const state = read('build-state.json');
  const label = (id) => (typeof id === 'string' && id ? id[0].toUpperCase() + id.slice(1) : '');
  if (state?.level) {
    const minutes = Math.max(0, Math.round(((state.endedAt ? new Date(state.endedAt) : new Date()) - new Date(state.startedAt)) / 60000)) || 0;
    return `Build level: ${label(state.level)} (${minutes} minute${minutes === 1 ? '' : 's'}${state.endedAt ? ', finished' : ' so far'}). npm run level shows what it asks for.`;
  }
  return read('platform.json')?.buildLevels === true ? 'Build level: not chosen yet. The AI assistant asks at the start of a new app (LEVELS.md); npm run level shows the choices.' : null;
}

/** The lowest and highest build level the teacher allows, from the portal's view of the token, kept in .build-limits.json (git-ignored, not synced)
 *  for `npm run level` and `npm run check`. Only for a project that uses build levels; never a failure. Returns true when it wrote the file. */
export function saveBuildLimits(token, dir = process.cwd()) {
  try {
    const limits = token?.build_levels;
    const on = existsSync(join(dir, 'build-state.json')) || (() => { try { return JSON.parse(readFileSync(join(dir, 'platform.json'), 'utf8')).buildLevels === true; } catch { return false; } })();
    if (!on || !limits || typeof limits.floor !== 'string' || typeof limits.ceiling !== 'string') return false;
    writeFileSync(join(dir, '.build-limits.json'), `${JSON.stringify({ floor: limits.floor, ceiling: limits.ceiling }, null, 2)}\n`);
    return true;
  } catch { return false; }
}

/** After a successful deploy, tell the portal which build level it was made at (the teacher sees it in the project drawer). Best effort. */
export async function reportBuildLevel(session, dir = process.cwd()) {
  try {
    const state = JSON.parse(readFileSync(join(dir, 'build-state.json'), 'utf8'));
    if (!state?.level) return false;
    const end = state.endedAt ? new Date(state.endedAt) : new Date();
    const body = { level: state.level, editor: state.editor, minutes: Math.max(0, Math.round((end - new Date(state.startedAt)) / 60000)) || 0,
      questions: state.questions ?? 0, verified: state.verify?.tests === 'passed', finished: Boolean(state.endedAt), gates: {} };
    const res = await fetch(`${PORTAL_URL}/api/student/build-level`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${session}` }, body: JSON.stringify(body) });
    return res.ok; // api() would stop the deploy on an error; a report is never worth that
  } catch { return false; }
}

/** `status`: signs in with the saved token and says how long it is valid. Deploys nothing. */
async function status() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const info = await signIn(saved);
  const { token } = info;
  console.log(`Signed in as ${info.name} (${info.slug}). Token status: ${token.status}; valid for ${info.daysLeft} more day${info.daysLeft === 1 ? '' : 's'}; ${token.can_deploy ? 'it can deploy.' : 'it CANNOT deploy right now: ask your teacher.'} Token from ${tokenSource}.`);
  for (const line of featureLines(token)) console.log(line);
  const release = token.release;
  if (release?.available) console.log(`Preview and live: a deploy publishes to the preview (${release.preview_url}); only a person signed in to the portal presses Make live.${release.preview_is_newer ? ' The preview has changes that are not live yet.' : ''}`);
  const levelLine = buildLevelLine();
  if (levelLine) console.log(levelLine);
  try { // project sync: say whether this project is saved on the platform (the editor tool reads this and asks the student once)
    const tool = await loadProjectTool();
    if (tool) {
      const state = tool.loadState(process.cwd());
      if (state.auto === true) console.log('Project files: saved on the platform after every deploy (turn off with  npm run project -- --auto off).');
      else if (state.auto === false) console.log('Project files: automatic saving is off for this project (npm run project -- --auto on turns it on).');
      else console.log('Project files: NOT saved on the platform yet. Ask the student: "Save a copy of your project files on the platform, so you can use them on other computers? (your teacher can read them; I will also save them after every deploy)". If yes, use push_project with confirm=true (or  npm run push  in a terminal); if no, use project_auto with enabled=false.');
    }
  } catch { /* a status line is never worth a failure */ }
}

/** `logs`: what your backend printed lately (newest last). `--errors` shows only errors and tracebacks. Secrets you set as variables are hidden as ***. */
async function logs() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const { session, token } = await signIn(saved);
  if (!token.backend?.available) fail('Your teacher has not switched the backend on for you, so there are no logs.');
  const query = new URLSearchParams();
  for (const name of ['minutes', 'limit']) if (option(`--${name}`)) query.set(name, option(`--${name}`));
  if (flag('--errors')) query.set('errors', '1');
  const { lines, minutes, truncated } = await api('GET', `/api/student/backend/logs${query.size ? `?${query}` : ''}`, { session });
  if (!lines.length) {
    console.log(`No ${flag('--errors') ? 'error ' : ''}log lines in the last ${minutes} minutes. ${flag('--errors') ? 'Try without --errors, or call your backend once and run this again.' : 'Call your backend once (open the page that uses it) and run this again.'}`);
    return;
  }
  for (const line of lines) console.log(`${new Date(line.t * 1000).toLocaleTimeString()}  ${line.message}`);
  if (truncated) console.log('(There were more lines than could be read; only the newest are shown. Use --minutes with a smaller number.)');
}

/** `traces`: how your app answered. `traces` lists your newest answers; `traces tr_...` shows every step of one. Only your own app, and only as your teacher allows. */
async function tracesCommand() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const { session } = await signIn(saved);
  const wanted = args[1];
  if (wanted && !/^tr_[0-9a-f]{16}$/.test(wanted)) fail('A trace reference looks like tr_0123456789abcdef (the "Reference" under an answer). Run  npm run traces  to list your newest answers.');
  const when = (ms) => new Date(ms).toLocaleString();
  if (!wanted) {
    const { traces, view } = await api('GET', `/api/student/traces?limit=${option('--limit') || 20}`, { session });
    if (!traces.length) return console.log('No answers recorded yet. Ask your app a question (it must use the class AI or the books), then run this again.');
    for (const t of traces) console.log(`${t.trace_id}  ${when(t.started)}  ${t.spans} step${t.spans === 1 ? '' : 's'}  ${t.tokens || 0} tokens${t.errors ? '  ERROR' : ''}`);
    console.log(view === 'stored' ? 'Run  npm run traces -- <reference>  to see every step, including the text that was stored.' : 'Run  npm run traces -- <reference>  to see every step (numbers only: your teacher has chosen not to show the text).');
    return;
  }
  const { trace, spans, view } = await api('GET', `/api/student/traces/${wanted}`, { session });
  console.log(`${trace.trace_id}  ${when(trace.started)}  ${trace.spans} step${trace.spans === 1 ? "" : "s"}  ${trace.tokens || 0} tokens  (${view === 'stored' ? 'as stored' : 'numbers only'})`);
  for (const span of spans) {
    console.log(`
${span.name}  [${span.status}]  ${span.source}  ${span.dur_ms} ms`);
    for (const [key, value] of Object.entries(span.attrs || {})) if (value !== null && value !== undefined) console.log(`  ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
}

/** `login`: ask for the token, check it with the portal, save it to .env.local. The token is never printed. */
async function login(given) {
  if (flag('--global')) fail('Saving one token for the whole computer was removed: it let two windows share one student by accident. Run  npm run login  inside each project instead (it saves the token in that project\'s .env.local).');
  if (!given) console.log('Paste your portal token (the one your teacher gave you) and press Enter. You will see mds_ and one * per character: the rest is hidden on purpose.');
  const token = (given ?? await ask('Token: ', { hidden: true })).replace(/^["']|["']$/g, '');
  if (!/^[\w.~-]{8,}$/.test(token)) fail('That does not look like a portal token (it starts with mds_ and has no spaces). Copy it again from your teacher or the portal.');
  // never write a secret to a file that git would pick up: .env.local must be ignored
  if (spawnSync('git', ['check-ignore', '-q', '.env.local']).status === 1) fail('.env.local is not ignored by git, so saving the token there could publish it. Add the lines  .env  and  .env.*  to .gitignore (npm run check explains), then run this again.');
  const info = await signIn(token);
  const file = '.env.local';
  const line = `PORTAL_TOKEN=${token}`;
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const replaced = /^\s*#?\s*PORTAL_TOKEN\s*=.*$/m.test(text) ? text.replace(/^\s*#?\s*PORTAL_TOKEN\s*=.*$/m, line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
  writeFileSync(file, replaced);
  console.log(`✔ Saved. Signed in as ${info.name} (${info.slug}); the token is valid for ${info.daysLeft} more day${info.daysLeft === 1 ? '' : 's'}. It is stored in .env.local, which stays on this computer.`);
  console.log('Now deploy with:  npm run deploy');
}

/** `login --google`: pair this computer with the student's Google account. The computer makes its own token and sends only a hash of it; the
 *  student types the code shown here into the portal (signed in with Google); the platform then accepts the token for this site. */
async function pairLogin() {
  const token = `mdp_${randomBytes(24).toString('base64url')}`;
  const hash = createHash('sha256').update(token).digest('hex');
  const started = await api('POST', '/api/student/pair/start', { body: { hash, device: (hostname() || 'A computer').slice(0, 40) } });
  console.log(`
To sign this computer in with your Google account:
  1. Open ${PORTAL_URL}/student.html and sign in with Google.
  2. Choose "Pair a computer" and type this code:

         ${started.code}

  The code works for ${started.minutes} minutes. Type it only if you started this here, on your own computer.
Waiting for you...`);
  const until = Date.now() + started.minutes * 60000;
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, Number(process.env.PORTAL_PAIR_POLL_MS || 3000)));
    const { state } = await api('POST', '/api/student/pair/poll', { body: { code: started.code, hash } });
    if (state === 'approved') return login(token);
    if (state === 'denied') fail('You refused this computer in the portal, so it was not signed in.');
    if (state === 'expired' || state === 'unknown') break;
  }
  fail('The code expired before it was approved. Run  npm run login -- --google  again for a new one.');
}

// ---------- API ----------
async function api(method, path, { session, body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  const res = await fetch(PORTAL_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }).catch(
    (e) => fail(`Cannot reach the portal (${e.cause?.code || e.message}). Check your internet connection.`),
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${data.error || data.message || `${method} ${path} failed`} (HTTP ${res.status})`);
  return data;
}

async function putZip(uploadUrl, zip) {
  const put = await fetch(uploadUrl, { method: 'PUT', body: zip }).catch((e) => fail(`Upload failed (${e.cause?.code || e.message}).`));
  if (!put.ok) fail(`Upload failed (HTTP ${put.status}).`);
}

async function signIn(token) {
  const res = await fetch(`${PORTAL_URL}/api/student/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
    .catch((e) => fail(`Cannot reach the portal (${e.cause?.code || e.message}). Check your internet connection.`));
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403 || res.status === 404) fail('The portal does not accept this token. It may be mistyped, expired or replaced by a newer one. Run  npm run login  and paste the current token (ask your teacher if you are unsure), or  npm run login -- --google  if you sign in with Google.');
  if (!res.ok) fail(`${data.error || data.message || 'Sign-in failed'} (HTTP ${res.status})`);
  const daysLeft = Math.ceil((data.token.expires_at - Date.now() / 1000) / 86400);
  saveBuildLimits(data.token);
  return { ...data, name: data.token.student_name || data.token.slug, slug: data.token.slug, daysLeft };
}

// ---------- ZIP (deflate, UTF-8 names) so students need no extra tools ----------
function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : entry.isFile() ? [path] : [];
  });
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipFiles(root, files, overrides = new Map()) {
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1;
  const parts = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(relative(root, file).split(sep).join('/'));
    const data = overrides.get(file) ?? readFileSync(file);
    const packed = deflateRawSync(data);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// ---------- the security policy for the app's pages (end user plan EU16) ----------
// A built page gets one <meta http-equiv="Content-Security-Policy"> right after its charset line: the browser then runs only the app's own
// scripts, so an injected script cannot steal a visitor's sign-in or data. Only an app with the baseline (frontend/src/site.json) gets it,
// "strictSecurity": false in site.json turns it off, and a page the policy would break (an inline script, a script or stylesheet from another
// site, an onclick="..." attribute, a frame from another site) is published without it and named in a warning. The platform adds the lead
// card's address to script-src when the teacher switches the card on (lambda/leads.py). Since kit 2.23.0 no stylesheet from another site is allowed,
// Google Fonts included: fonts ship with the app (the lettering presets in npm run addons). tools/check.mjs imports policyBlockers from here, so the deploy and the check agree.
export const SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https:; base-uri 'self'; form-action 'self' https:; object-src 'none'";
const CSP_META_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/i;

/** What in this page the policy would block, in plain words (empty: safe to add it). */
export function policyBlockers(html) {
  const found = [];
  const body = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? '').toLowerCase();
    if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue; // data blocks (JSON) are not run
    const src = attrs.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i)?.[1];
    if (!src) { if (m[2].trim()) found.push('an inline <script>'); }
    else if (/^(https?:)?\/\//i.test(src)) found.push(`a script from ${src}`);
  }
  for (const m of body.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel\s*=\s*["']?stylesheet/i.test(m[0])) continue;
    const href = m[0].match(/\bhref\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? '';
    if (/^(https?:)?\/\//i.test(href)) found.push(`a stylesheet from ${href}`); // Google Fonts too since kit 2.23.0: fonts come from the lettering presets (npm run addons)
  }
  for (const m of body.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) if (/^(https?:)?\/\//i.test(m[1])) found.push(`a frame from ${m[1]}`);
  if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(body)) found.push('an on...="" attribute (inline JavaScript)');
  if (/\b(href|src|action)\s*=\s*["']?\s*javascript:/i.test(body)) found.push('a javascript: link');
  return found;
}

/** The page with the policy right after its charset line (a page that already has its own policy is left as it is). */
export function withPolicy(html) {
  if (CSP_META_RE.test(html)) return html;
  const tag = `<meta http-equiv="Content-Security-Policy" content="${SECURITY_POLICY}" />`;
  const anchor = html.match(/<meta\b[^>]*\bcharset\s*=[^>]*>/i) ?? html.match(/<head\b[^>]*>/i); // after the charset line, which must come first
  return anchor ? html.replace(anchor[0], `${anchor[0]}\n    ${tag}`) : html;
}

/** The pages to publish with the policy added: a Map of file -> new bytes, or none (and a warning) when the app opted out or a page would break. */
export function securityOverrides(project, dir, files) {
  let site;
  try { site = JSON.parse(readFileSync(join(project, 'src', 'site.json'), 'utf8')); } catch { return new Map(); } // no baseline: unchanged
  if (site?.strictSecurity === false) {
    console.log('▶ Security policy: off ("strictSecurity": false in site.json)');
    return new Map();
  }
  const pages = files.filter((f) => /\.html?$/i.test(f));
  const blocked = pages.map((f) => [f, policyBlockers(readFileSync(f, 'utf8'))]).filter(([, b]) => b.length);
  if (blocked.length) {
    const [file, what] = blocked[0];
    console.warn(`\n⚠ The security policy was NOT added this time: ${relative(dir, file).split(sep).join('/')} has ${what.slice(0, 3).join(', ')}, which it would block.`);
    console.warn('  Move that code into the app (src/), or set "strictSecurity": false in src/site.json to say you know. npm run check lists what it found.\n');
    return new Map();
  }
  const out = new Map(pages.map((f) => [f, Buffer.from(withPolicy(readFileSync(f, 'utf8')))]));
  console.log(`▶ Security policy: added to ${out.size} page${out.size === 1 ? '' : 's'} (only the app's own scripts run)`);
  return out;
}

// ---------- frontend ----------
function buildFrontend(project) {
  const pkgPath = join(project, 'package.json');
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {};
  if (!pkg.scripts?.build) return;
  // The root's prebuild (`node tools/media.mjs --build`) does not run when the build starts inside frontend/, and Media.tsx imports
  // src/media.gen.json, which it writes. A copy that never ran it (an older app brought up to date) would fail with "Could not resolve".
  const media = join(process.cwd(), 'tools', 'media.mjs');
  if (existsSync(media)) {
    console.log('▶ node tools/media.mjs --build (media catalog for the build)');
    const made = spawnSync(process.execPath, [media, '--build'], { cwd: process.cwd(), stdio: 'inherit' });
    if (made.status !== 0) fail('The media step failed - run "npm run media" to see why, fix it and try again.');
  }
  console.log(`▶ npm run build (in ${project}/)`);
  const result = spawnSync('npm run build', { cwd: project, stdio: 'inherit', shell: true });
  if (result.status !== 0) fail('Build failed - fix the errors above and try again.');
}

async function deployFrontend(session, project, side = 'live') {
  const preview = side === 'preview'; // the project's preview address (the live site changes only with Make live in the portal)
  if (!flag('--skip-build')) buildFrontend(project);
  // Which folder is published: the build output (dist/, build/ or out/ inside the frontend folder). A plain site with no build step
  // (index.html directly in a frontend/ folder) works too, but the repo root itself is never published as-is: it holds backend/, .git, .env ...
  const isRepoRoot = relative(process.cwd(), project) === '';
  const dir = ['dist', 'build', 'out'].map((d) => join(project, d)).find((d) => existsSync(join(d, 'index.html')))
    || (!isRepoRoot && existsSync(join(project, 'index.html')) ? project : null);
  if (!dir) fail(`No build folder with index.html found in ${project}/ (looked in dist/, build/, out/). Make sure "npm run build" creates one.`);
  const hidden = (f) => /(^|\/)(\.env(\..*)?|node_modules)(\/|$)/.test(relative(dir, f).split(sep).join('/'));
  const files = listFiles(dir).filter((f) => !JUNK.test(relative(dir, f).split(sep).join('/')) && !hidden(f));
  const zip = zipFiles(dir, files, dir === project ? new Map() : securityOverrides(project, dir, files)); // a plain site (no build folder) is published as written
  console.log(`▶ Frontend: packed ${files.length} files from ${dir}/ (${(zip.length / 1024).toFixed(0)} KB)`);
  const base = preview ? '/api/student/preview' : '/api/student';
  const { uploadUrl, maxBytes } = await api('POST', `${base}/upload-url`, { session });
  if (zip.length > maxBytes) fail(`The frontend is too large (${(zip.length / 1048576).toFixed(1)} MB, limit ${maxBytes / 1048576} MB).`);
  await putZip(uploadUrl, zip);
  console.log(`▶ Frontend: publishing${preview ? ' to the preview' : ''}...`);
  const result = await api('POST', `${base}/publish`, { session });
  if (result.warning) console.warn(`\n⚠ ${result.warning}`);
  console.log(`✔ Frontend ${preview ? 'preview' : 'live'} at ${result.url}  (${result.files} files, may take ~30s to refresh everywhere)`);
}

// ---------- backend ----------
async function deployBackend(session, dir, side = 'live') {
  const preview = side === 'preview';
  const entry = BACKEND_ENTRIES.filter((e) => existsSync(join(dir, e)));
  if (entry.length === 0) fail(`No entry file in ${dir}/. Add index.mjs (Node 22) or app.py (Python 3.12) at its top level.`);
  if (entry.some((e) => e.endsWith('.py')) && entry.some((e) => !e.endsWith('.py'))) fail(`Include only one entry file in ${dir}/: index.mjs or app.py, not both.`);
  const files = listFiles(dir).filter((f) => { const rel = relative(dir, f).split(sep).join('/'); return !JUNK.test(rel) && !/^(tests|\.class-storage(-test)?)\//.test(rel); }); // the app's own tests (npm test) stay on the computer
  const secrets = files.filter((f) => /(^|[\\/])\.env(\..*)?$/.test(f));
  if (secrets.length) fail(`Remove ${secrets.slice(0, 3).join(', ')} from ${dir}/. Secrets are set as environment variables on the portal (Backend card), not shipped in the code.`);
  const zip = zipFiles(dir, files);
  console.log(`▶ Backend: packed ${files.length} files from ${dir}/ (${(zip.length / 1024).toFixed(0)} KB)`);
  const base = preview ? '/api/student/backend/preview' : '/api/student/backend';
  const { uploadUrl, maxBytes } = await api('POST', `${base}/upload-url`, { session });
  if (zip.length > maxBytes) fail(`The backend is too large (${(zip.length / 1048576).toFixed(1)} MB, limit ${maxBytes / 1048576} MB). Bundle your dependencies (for example with esbuild).`);
  await putZip(uploadUrl, zip);
  console.log(`▶ Backend: publishing${preview ? ' to the preview' : ''}...`);
  let { token } = await api('POST', `${base}/publish`, { session });
  const state = (t) => (preview ? t.backend.preview || {} : t.backend); // the preview side's backend has its own state
  const started = Date.now();
  while (state(token).state === 'creating') {
    if (Date.now() - started > READY_TIMEOUT_MS) fail('The backend is still being created after waiting. Check the Backend card on the portal.');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    ({ token } = await api('GET', base, { session }));
  }
  if (state(token).state !== 'ready') fail(`The ${preview ? 'preview ' : ''}backend did not start: ${state(token).error || state(token).state}`);
  console.log(`✔ ${preview ? 'Preview backend' : 'Backend'} ready (${state(token).runtime}). Your ${preview ? 'preview ' : ''}site calls it at /api/<route>.`);
}

// ---------- books: the knowledge/ folder (tools/knowledge.mjs does the work) ----------
async function loadKnowledgeTool() {
  const tool = join(process.cwd(), 'tools', 'knowledge.mjs');
  return existsSync(tool) ? import(pathToFileURL(tool).href) : null;
}

/** `knowledge`: sync the knowledge/ folder with your book shelves, or show their state (`knowledge status`). */
async function knowledgeCommand() {
  const tool = await loadKnowledgeTool();
  if (!tool) fail('tools/knowledge.mjs is missing. Run  npm run kit update  to restore the kit files.');
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const { session, token } = await signIn(saved);
  if (!(token.knowledge?.available && token.knowledge?.enabled)) fail(`Class knowledge is ${featureList(token).find((f) => f.id === 'knowledge').detail}. Ask your teacher to switch it on for you.`);
  if (args[1] === 'status') {
    for (const line of tool.statusLines(await tool.status({ portalUrl: PORTAL_URL, session, root: process.cwd(), allShelves: flag('--all') }))) console.log(line);
    return;
  }
  const result = await tool.sync({ portalUrl: PORTAL_URL, session, root: process.cwd(), dryRun: flag('--dry-run'), prune: flag('--prune'), retry: flag('--retry'), wait: flag('--wait') });
  if (result.skipped) console.log(`There is no ${tool.FOLDER}/ folder here. Create ${tool.FOLDER}/<shelf>/ (for example ${tool.FOLDER}/notes/) and put your books in it.`);
  if (result.problems.length) process.exitCode = 1;
}

/** After a deploy: sync knowledge/ when it exists. It never stops or fails the deploy (a problem is a warning), and it does not wait for the books to be read. */
async function syncBooksAfterDeploy(session, token) {
  if (flag('--no-knowledge') || !existsSync('knowledge')) return;
  if (!(token.knowledge?.available && token.knowledge?.enabled)) {
    console.warn(`⚠ Your project has a knowledge/ folder, but class knowledge is ${featureList(token).find((f) => f.id === 'knowledge').detail}, so the books were NOT uploaded. Ask your teacher to switch it on.`);
    return;
  }
  try {
    const tool = await loadKnowledgeTool();
    if (!tool) return;
    await tool.sync({ portalUrl: PORTAL_URL, session, root: process.cwd() });
  } catch (error) {
    console.warn(`⚠ The books in knowledge/ were not synced (${error.message}). Run  npm run knowledge  to try again.`);
  }
}

// ---------- project sync: pull, push, project (tools/project.mjs does the work) ----------
async function loadProjectTool() {
  const tool = join(process.cwd(), 'tools', 'project.mjs');
  return existsSync(tool) ? import(pathToFileURL(tool).href) : null;
}

/** After a deploy: save the project's files on the platform when the student has said yes (once, by `push`, the editor tool, or the question below). It never stops or fails the deploy. */
async function syncProjectAfterDeploy(session) {
  if (flag('--no-project-sync')) return;
  const tool = await loadProjectTool();
  if (!tool) return;
  try {
    const state = tool.loadState(process.cwd());
    if (state.auto === false) return;
    if (state.auto !== true) {
      if (!process.stdin.isTTY) {
        console.log('Tip: your project files are not saved on the platform yet. Run  npm run push  once (or tell your AI editor "save my project") to keep a copy that you can use on other computers; after that every deploy saves it for you.');
        return;
      }
      const answer = (await ask('\nSave a copy of your project files on the platform, now and after every deploy? You can use them on other computers, and your teacher can read them. [Y/n] ')).trim().toLowerCase();
      if (answer === 'n' || answer === 'no') { tool.setAuto(process.cwd(), false); console.log('OK, not saved. Change your mind later with  npm run project -- --auto on'); return; }
      tool.setAuto(process.cwd(), true);
    }
    const keep = (message) => { if (/^(Pushed|Nothing to push|Nothing from|\s+CONFLICT)/.test(message)) console.log(message); };
    const result = await tool.push({ portalUrl: PORTAL_URL, session, root: process.cwd(), log: keep, warn: () => {} });
    if (result.conflicts.length) console.warn('⚠ Your project files were not saved: a teammate changed the same file(s). Run  npm run pull  and then  npm run push.');
    else if (result.pushed) console.log('✔ Project files saved on the platform.');
  } catch (error) {
    console.warn(`⚠ Your project files were not saved (${error.message}). Run  npm run push  to try again. Your deploy is not affected.`);
  }
}

/** `pull`, `push` and `project`: keep the project's source files on the platform (a second computer, or a team). */
async function projectCommand(name) {
  const tool = join(process.cwd(), 'tools', 'project.mjs');
  if (!existsSync(tool)) fail('tools/project.mjs is missing. Run  npm run kit update  to restore the kit files.');
  const { pull, push, status, setAuto, Stop: ToolStop } = await import(pathToFileURL(tool).href);
  if (name === 'project' && option('--auto')) {
    if (!['on', 'off'].includes(option('--auto'))) fail('--auto is on or off.');
    setAuto(process.cwd(), option('--auto') === 'on');
    console.log(option('--auto') === 'on' ? 'Your project files will be saved on the platform after every deploy (and by  npm run push).' : 'Your project files will not be saved automatically any more. You can still use  npm run push.');
    return;
  }
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const { session } = await signIn(saved);
  const common = { portalUrl: PORTAL_URL, session, root: process.cwd(), project: option('--project'), dryRun: flag('--dry-run') };
  try {
    if (name === 'pull') {
      const result = await pull({ ...common, theirs: flag('--theirs') });
      if (result.conflicts.length) process.exitCode = 1;
    } else if (name === 'push') {
      const result = await push({ ...common, mine: flag('--mine'), remember: flag('--remember') });
      if (result.conflicts.length) process.exitCode = 1;
    } else {
      await status(common);
    }
  } catch (error) {
    if (!(error instanceof ToolStop)) throw error;
    fail(error.message);
  }
}

/** `signin`: Google sign-in for the visitors of your app. `npm run signin` shows the state, `-- on` turns it on, `-- off` turns it off. */
async function signinCommand() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const word = args[1];
  if (word && !['on', 'off', 'status'].includes(word)) fail('Use:  npm run signin  (shows the state),  npm run signin -- on,  or  npm run signin -- off');
  const { session } = await signIn(saved);
  const state = word === 'on' || word === 'off'
    ? await api('POST', '/api/student/sign-in', { session, body: { enabled: word === 'on' } })
    : await api('GET', '/api/student/sign-in', { session });
  if (state.enabled) {
    console.log('✔ Sign-in with Google is ON for your app.');
    console.log(`  Visitors come back to: ${state.callback}`);
    console.log('  Your backend already has the sign-in routes (/api/auth/login, /api/auth/me, /api/auth/logout). Deploy once so the page and backend are current:  npm run deploy');
  } else {
    console.log('Sign-in with Google is OFF for your app.' + (word === 'off' ? ' Visitors can no longer sign in.' : ' Turn it on with:  npm run signin -- on'));
  }
  if (state.google_return_address) {
    console.log(`
For your teacher (once for the whole class): the Google client must list this return address:
  ${state.google_return_address}`);
  }
}

/** `requests`: ask the teacher for more of the platform (docs/future/ADMIN_APPROVAL_PLAN.md). Lists what can be asked for and your
 *  requests; `submit <file>` sends a draft from infra/requests/ (the editor's draft_resource_request writes it); `withdraw <id>` takes one back. */
async function requestsCommand() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const { session } = await signIn(saved);
  const word = args[1];
  if (word === 'submit') {
    const file = args[2];
    if (!file || !existsSync(file)) fail('Say which draft to send:  npm run requests -- submit infra/requests/<file>.json');
    let draft;
    try { draft = JSON.parse(readFileSync(file, 'utf8')); } catch { fail(`${file} is not valid JSON.`); }
    if (draft.sent_at) fail(`${file} was already sent (request ${draft.request_id}). Draft a new one for a new request.`);
    const { request } = await api('POST', '/api/student/resource-requests', { session, body: { items: draft.items, justification: draft.justification, drafted_by: draft.drafted_by === 'ai' ? 'ai' : 'student' } });
    writeFileSync(file, `${JSON.stringify({ ...draft, request_id: request.id, sent_at: new Date().toISOString() }, null, 2)}\n`);
    console.log(`✔ Sent to your teacher (request ${request.id}). Nothing changes until they answer; they get an e-mail. Keep building the rest of the app.`);
    console.log('  Check the answer with:  npm run requests');
    return;
  }
  if (word === 'withdraw') {
    if (!/^[0-9a-f]{16}$/.test(args[2] || '')) fail('Say which request:  npm run requests -- withdraw <id>');
    await api('POST', `/api/student/resource-requests/${args[2]}/withdraw`, { session, body: {} });
    console.log(`✔ Request ${args[2]} withdrawn.`);
    return;
  }
  if (word && word !== '--json') fail('Use:  npm run requests,  npm run requests -- submit <file>,  or  npm run requests -- withdraw <id>');
  const data = await api('GET', '/api/student/resource-requests', { session });
  if (flag('--json')) { console.log(JSON.stringify(data, null, 2)); return; }
  console.log(`App category: ${data.category}${data.category === 'admin' ? ' (your teacher approved extras for it)' : ''}`);
  console.log('What your teacher can switch on or raise (ids for a request):');
  for (const c of data.capabilities) {
    const numbers = c.params.map((p) => `${p.name} ${p.value ?? '-'} (${p.minimum} to ${p.maximum})`).join(', ');
    console.log(`  ${c.on ? 'ON ' : 'off'}  ${c.id}: ${c.title}. ${c.what}${numbers ? ` Numbers: ${numbers}.` : ''}`);
  }
  const extras = data.extras || { grants: [] };
  if (extras.grants.length) {
    console.log(`AWS extras your teacher granted (this month about $${extras.spend.usd.toFixed(2)} of a $${extras.spend.cap_usd.toFixed(2)} cap):`);
    for (const g of extras.grants) console.log(`  ${g.paused ? 'PAUSED' : 'on    '}  ${g.capability}: ${g.title}${g.paused ? ` (${g.paused_text}; the resource and its data are kept, your code gets "access denied" until it is resumed)` : ''}`);
  }
  if (!data.requests.length) { console.log('No requests yet.'); return; }
  console.log('Your requests (newest first):');
  for (const r of data.requests) {
    const items = r.items.map((i) => `${i.capability}${Object.keys(i.params).length ? ` ${JSON.stringify(i.params)}` : ''}`).join(', ');
    const answer = r.answer.reason ? ` Teacher: "${r.answer.reason}"` : '';
    const changed = r.answer.adjusted ? ' (your teacher changed it: approved as shown, not as asked)' : '';
    const failed = r.state === 'failed' && r.error ? ` AWS could not create it: ${r.error}` : '';
    const busy = r.state === 'provisioning' ? ' (approved; AWS is creating it, look again in a minute)' : '';
    console.log(`  ${r.id}  ${r.state.replace('_', ' ')}${busy}${changed}: ${items}.${answer}${failed}`);
  }
}

/** `logo-idea "<what it shows>" [--colors #aabbcc,#ddeeff] [--out brand/concepts/4.svg]`: one logo idea drawn by the class's vector image model,
 *  saved as an SVG for LOGO.md step 3 (only when the teacher switched logo ideas on; each idea is paid from the AI allowance). */
async function logoIdeaCommand() {
  const saved = readToken();
  if (!saved) fail(NO_TOKEN());
  const prompt = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !['--colors', '--out'].includes(all[i - 1])).join(' ').trim();
  if (!prompt) fail('Say what the logo should show:  npm run icons -- --idea "a leaf on an open notebook"');
  const colors = (option('--colors', '') || '').split(',').map((c) => c.trim()).filter(Boolean);
  const out = option('--out', join('brand', 'concepts', 'idea.svg'));
  if (!/\.svg$/i.test(out) || out.split(/[\\/]/).includes('..') || /^([a-z]:)?[\\/]/i.test(out)) fail('--out must be an .svg file inside the project.');
  const { session } = await signIn(saved);
  console.log('Asking the image model for a logo idea (about 10 to 20 seconds) ...');
  const answer = await api('POST', '/api/student/logo-ideas', { session, body: { prompt, colors } });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, answer.svg);
  console.log(`✔ Saved ${out} (${answer.model}; ${answer.ideas_left_today} more today).`);
  console.log('  Run  npm run icons -- --sheet  and LOOK at it next to your own ideas (LOGO.md step 4). A model\'s drawing is often too detailed for 16 px: simplify it by hand if it wins.');
}

// ---------- main ----------
async function main() {
  if (args[0] === 'login') return flag('--google') ? pairLogin() : login(option('--token'));
  if (args[0] === 'status') return status();
  if (args[0] === 'logs') return logs();
  if (args[0] === 'signin') return signinCommand();
  if (args[0] === 'requests') return requestsCommand();
  if (args[0] === 'logo-idea') return logoIdeaCommand();
  if (args[0] === 'knowledge') return knowledgeCommand();
  if (args[0] === 'traces') return tracesCommand();
  if (['pull', 'push', 'project'].includes(args[0])) return projectCommand(args[0]);
  const only = option('--only');
  if (only && !['frontend', 'backend'].includes(only)) fail('--only must be "frontend" or "backend".');
  const frontendDir = option('--frontend', 'frontend');
  const backendDir = option('--backend', 'backend');
  let doBackend = only !== 'frontend' && (existsSync(backendDir) || only === 'backend');
  const doFrontend = only !== 'backend' && (existsSync(frontendDir) || only === 'frontend');
  if (only === 'backend' && !existsSync(backendDir)) fail(`The folder ${backendDir}/ does not exist here.`);
  if (only === 'frontend' && !existsSync(frontendDir)) fail(`The folder ${frontendDir}/ does not exist here.`);
  if (!doBackend && !doFrontend) fail(`Nothing to deploy: no ${frontendDir}/ or ${backendDir}/ folder here. Run this from the root of your project.`);

  let saved = readToken();
  if (!saved) {
    if (!process.stdin.isTTY) fail(`${NO_TOKEN()}\n  In GitHub Actions add the token as a repository secret named PORTAL_TOKEN.`);
    console.log('No token saved yet, so let us do that now.');
    await login();
    saved = readToken();
  }
  const { session, token, daysLeft } = await signIn(saved);
  if (!token.can_deploy) fail(`Your token cannot deploy right now (status: ${token.status}). Ask your teacher, or request regeneration on the portal.`);
  console.log(`▶ Signed in as ${token.student_name || token.slug} (${token.slug}). Token valid for ${daysLeft} more day${daysLeft === 1 ? '' : 's'} (token from ${tokenSource}).`);
  const kit = kitInfo();
  if (kit) console.log(`▶ Kit ${kit.version}${kit.released ? '' : ' (a development kit)'}. A deploy uses it as it is; to update it: npm run kit update`);
  if (daysLeft <= 3) console.warn('⚠ Your token expires soon. Request regeneration on the portal so deploys keep working.');
  // a backend the teacher has not switched on for this student: publish the website anyway, instead of stopping at the portal's refusal and losing the whole deploy
  if (doBackend && token.backend && !(token.backend.available && token.backend.enabled)) {
    const why = featureList(token).find((f) => f.id === 'backend').detail;
    if (only === 'backend') fail(`Your backend cannot be published: it is ${why}. Ask your teacher to switch it on.`);
    if (!doFrontend) fail(`Nothing to publish: the backend is ${why} and there is no ${frontendDir}/ folder. Ask your teacher to switch the backend on.`);
    console.warn(`⚠ The backend is ${why}, so ${backendDir}/ was NOT published; only your website is. Ask your teacher to switch the backend on if your project needs it.`);
    doBackend = false;
  }
  if (doBackend) for (const warning of featureWarnings(token, helpersUsed(backendDir))) console.warn(`⚠ ${warning}`);

  // The preview side (kit 2.23.0): where the platform offers it, a deploy goes to the project's preview address, never to the live site.
  // The first such deploy switches "preview first" on, which this token can't switch off: from then on only a person signed in to the portal
  // (Make live) or the teacher changes the live site. Platforms without it publish live as before.
  const side = token.release?.available ? 'preview' : 'live';
  if (side === 'preview' && !token.release.preview_first) {
    await api('POST', '/api/student/release-mode', { session, body: { preview_first: true } });
    console.log('▶ This project now publishes to its preview first. Only the portal changes the live site (Make live), and this command cannot change that back.');
  }
  if (doBackend) await deployBackend(session, backendDir, side);
  if (doFrontend) await deployFrontend(session, frontendDir, side);
  if (side === 'preview' && (doFrontend || doBackend)) console.log(`✔ The live site has NOT changed. To make this preview live: open ${PORTAL_URL}/student.html, sign in with Google and press Make live (or ask your teacher).`);
  if (doFrontend || doBackend) await reportBuildLevel(session);
  if (doFrontend || doBackend) await reportKit(session);
  if (!only) await syncBooksAfterDeploy(session, token);
  await syncProjectAfterDeploy(session);
  // inside the student kit: one quiet line when a newer kit exists (a terminal only; this file also runs alone, so it is optional)
  const notice = join(process.cwd(), 'tools', 'update-notice.mjs');
  if (existsSync(notice)) await import(pathToFileURL(notice).href).then((m) => m.updateNotice(process.cwd())).catch(() => {});
}

// (tests import editLine and maskSecret without starting a deploy)
if (!process.env.PORTAL_DEPLOY_NO_MAIN) {
  main().catch((error) => {
    if (!(error instanceof Stop)) console.error(error);
    process.exitCode = 1;
  });
}
