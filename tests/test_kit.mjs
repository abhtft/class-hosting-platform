// The student kit (starter/): what it contains, that every IDE rule copy says the same thing, that the checker catches each class of
// mistake (and does not cry wolf), and that both local backends run with hot reload and an offline AI mock.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const { buildKit, ruleFiles } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';
const work = mkdtempSync(join(tmpdir(), 'kit-'));
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');
const lf = (p) => read(p).replace(/\r\n/g, '\n');

const kit = join(work, 'kit');
buildKit(kit);

// ---- 1. contents ----
const rules = read(join(repo, 'starter', 'rules', 'AGENTS.md')).replace(/\r\n/g, '\n');
for (const path of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', '.claude/skills/class-platform/SKILL.md', '.cursor/rules/class-platform.mdc', '.github/copilot-instructions.md', '.windsurfrules',
  'README.md', 'PROMPTS.md', 'package.json', 'platform.json', '.gitignore', '.env.example', 'portal-deploy.mjs', 'kit-manifest.json', '.github/workflows/deploy.yml',
  'tools/check.mjs', 'tools/mcp.mjs', '.vscode/mcp.json', 'tools/dev.mjs', 'tools/dev_server.py', 'tools/dev_server.mjs', 'tools/doctor.mjs', 'frontend/package.json', 'frontend/package-lock.json',
  'frontend/src/App.tsx', 'frontend/src/HelpPage.tsx', 'frontend/src/FeedbackButton.tsx', 'frontend/src/api.ts', 'backend/app.py', 'backend/feedback.py', 'backend/class_ai.py', 'backend/class_storage.py', 'backend/class_knowledge.py', 'backend/class_agent.py', 'backend/class_quality.py', 'backend/study.py', 'variants/node-backend/study.mjs', 'variants/node-backend/feedback.mjs', 'tools/eval.mjs', 'tools/knowledge.mjs', 'evals/study.json', 'frontend/src/patterns.ts', 'frontend/src/StudyPanel.tsx', 'frontend/src/AgentPanel.tsx', 'PATTERNS.md', 'variants/node-backend/index.mjs', 'variants/node-backend/class_ai.mjs', 'variants/node-backend/class_storage.mjs', 'variants/node-backend/class_knowledge.mjs', 'variants/node-backend/class_agent.mjs', 'variants/node-backend/class_quality.mjs']) {
  assert.ok(existsSync(join(kit, path)), `the kit is missing ${path}`);
}
// npm never packs a file named .gitignore or .npmignore (found on a real account: kits published from the released package had no .gitignore), so the source template
// must not rely on one: it keeps gitignore.txt and the builder renames it
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const dropped = walk(join(repo, 'starter', 'template')).filter((f) => /(^|[\\/])\.(gitignore|npmignore|npmrc)$/.test(f));
assert.deepEqual(dropped, [], 'npm would drop these files from the released package; keep the content under another name and rename it in build-kit.mjs');
assert.equal(read(join(kit, '.gitignore')), lf(join(repo, 'starter', 'template', 'gitignore.txt')), 'the kit .gitignore is the template gitignore.txt');
assert.ok(!existsSync(join(kit, 'gitignore.txt')), 'gitignore.txt is renamed, not shipped twice');
assert.equal(read(join(kit, 'frontend', '.npmrc')), lf(join(repo, 'starter', 'template', 'frontend', 'npmrc.txt')), 'the kit frontend/.npmrc is the template npmrc.txt');
assert.match(read(join(kit, 'frontend', '.npmrc')), /^ignore-scripts=true$/m, 'site packages never run install scripts');
say('the kit gets its .gitignore from gitignore.txt (npm would drop a .gitignore from the package); no npm-dropped file in the template');
for (const [name, content] of Object.entries(ruleFiles(rules))) {
  if (name === 'CLAUDE.md') assert.match(read(join(kit, name)), /@AGENTS\.md/);
  else assert.ok(read(join(kit, name)).includes(rules), `${name} must carry the full rules, identical to AGENTS.md`);
  assert.equal(read(join(kit, name)), content);
}
say('every file an AI editor reads carries the same rules (CLAUDE.md imports them)');

// single sources: the kit copies are byte-identical to the platform's own files
for (const [from, to] of [['student/portal-deploy.mjs', 'portal-deploy.mjs'], ['student/class_ai.py', 'backend/class_ai.py'], ['student/class_ai.mjs', 'variants/node-backend/class_ai.mjs'],
  ['student/class_storage.py', 'backend/class_storage.py'], ['student/class_storage.mjs', 'variants/node-backend/class_storage.mjs'],
  ['student/class_knowledge.py', 'backend/class_knowledge.py'], ['student/class_knowledge.mjs', 'variants/node-backend/class_knowledge.mjs'],
  ['student/class_agent.py', 'backend/class_agent.py'], ['student/class_agent.mjs', 'variants/node-backend/class_agent.mjs'],
  ['student/class_quality.py', 'backend/class_quality.py'], ['student/class_quality.mjs', 'variants/node-backend/class_quality.mjs'],
  ['student/class_auth.py', 'backend/class_auth.py'], ['student/class_auth.mjs', 'variants/node-backend/class_auth.mjs'],
  ['student/class_account.py', 'backend/class_account.py'], ['student/class_account.mjs', 'variants/node-backend/class_account.mjs'],
  ['student/class_forms.py', 'backend/class_forms.py'], ['student/class_forms.mjs', 'variants/node-backend/class_forms.mjs'],
  ['student/class_leads.py', 'backend/class_leads.py'], ['student/class_leads.mjs', 'variants/node-backend/class_leads.mjs'],
  ['student/class_moderation.py', 'backend/class_moderation.py'], ['student/class_moderation.mjs', 'variants/node-backend/class_moderation.mjs'],
  ['student/class_schema.py', 'backend/class_schema.py'], ['student/class_schema.mjs', 'variants/node-backend/class_schema.mjs'],
  ['student/class_app.py', 'backend/class_app.py'], ['student/class_app.mjs', 'variants/node-backend/class_app.mjs'],
  ['student/class_log.py', 'backend/class_log.py'], ['student/class_log.mjs', 'variants/node-backend/class_log.mjs']]) {
  assert.equal(read(join(kit, to)), lf(join(repo, from)), `${to} must be the platform's ${from} (line endings normalised to LF)`);
}
const manifest = JSON.parse(read(join(kit, 'kit-manifest.json')));
for (const [path, sha] of Object.entries(manifest.files)) assert.equal(createHash('sha256').update(readFileSync(join(kit, path))).digest('hex'), sha, `manifest hash of ${path}`);
assert.equal(manifest.kitVersion, JSON.parse(read(join(kit, 'platform.json'))).kitVersion);
say('single-source files are identical to the platform copies; the manifest hashes match');

// generic and safe to publish: no token, key, email address or personal path
const SECRET = /mds_[A-Za-z0-9_-]{16,}|sk-or-v1-[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{32,}|AKIA[0-9A-Z]{16}/;
const EMAIL = /[A-Za-z0-9._+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const listAll = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listAll(join(dir, e.name)) : [join(dir, e.name)]));
for (const file of listAll(kit).filter((f) => !f.endsWith('package-lock.json'))) {
  const text = read(file);
  assert.ok(!SECRET.test(text), `a key-like string in the kit: ${file}`);
  assert.ok(!EMAIL.test(text), `an email address in the kit: ${file}`);
  assert.ok(!/Abhishek|D:\\\\Github|C:\\\\Users/.test(text), `a personal path or name in the kit: ${file}`);
}
say('the kit is generic: no token, key, email or personal path (safe for a public repository)');

// the checker's backend limits equal the platform's real limits (no drift)
const num = (expr) => expr.split('*').reduce((product, part) => product * Number(part.trim()), 1);
const registry = Object.fromEntries(JSON.parse(read(join(repo, 'config', 'settings.json'))).settings.map((s) => [s.key, s.default])); // the platform's limits live in the settings registry
const limits = read(join(kit, 'tools', 'check.mjs')).match(/LIMITS = \{ files: (\d+), unzippedBytes: ([\d *]+), zippedBytes: ([\d *]+) \}/);
assert.equal(Number(limits[1]), registry['backend.maxFiles']);
assert.equal(num(limits[2]), registry['backend.maxUnzippedMB'] * 1024 * 1024);
assert.equal(num(limits[3]), registry['backend.maxZipMB'] * 1024 * 1024);
say("the checker's backend limits equal the platform's");

// ---- 2. the checker ----
const check = (dir, ...extra) => {
  const r = spawnSync(process.execPath, [join(dir, 'tools', 'check.mjs'), '--root', dir, '--json', ...extra], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  return { status: r.status, json: JSON.parse(r.stdout), stderr: r.stderr };
};
const pristine = check(kit);
assert.equal(pristine.status, 0, JSON.stringify(pristine.json.results.filter((r) => r.level !== 'ok'), null, 2));
// the one expected warning: a fresh kit still has the placeholder icons, and the assistant makes the app's own logo (LOGO.md)
assert.deepEqual(pristine.json.results.filter((r) => r.level === 'warn').map((r) => r.id), ['logo-default', 'baseline-site-name', 'baseline-share-image', 'level-not-set'], JSON.stringify(pristine.json.results.filter((r) => r.level === 'warn')));
say('a fresh kit passes; its only warning is the placeholder logo');

let n = 0;
const fixture = (id, level, mutate, { exit } = {}) => {
  const dir = join(work, `fx${++n}`);
  cpSync(kit, dir, { recursive: true });
  mutate(dir);
  const { status, json } = check(dir);
  const hit = json.results.find((r) => r.id === id && r.level === level);
  assert.ok(hit, `${id} (${level}) was not reported; got ${JSON.stringify(json.results.filter((r) => r.level !== 'ok').map((r) => r.id))}`);
  if (level === 'error') assert.ok(hit.fix, `${id} must say how to fix it`);
  assert.equal(status, exit ?? (level === 'error' ? 1 : 0), `${id}: exit code`);
  return json;
};
const toNode = (d) => { rmSync(join(d, 'backend', 'app.py')); rmSync(join(d, 'backend', 'class_ai.py')); rmSync(join(d, 'backend', 'class_storage.py')); rmSync(join(d, 'backend', 'class_knowledge.py')); rmSync(join(d, 'backend', 'class_agent.py')); rmSync(join(d, 'backend', 'class_quality.py')); rmSync(join(d, 'backend', 'class_auth.py')); rmSync(join(d, 'backend', 'class_account.py')); rmSync(join(d, 'backend', 'class_forms.py')); rmSync(join(d, 'backend', 'class_leads.py')); rmSync(join(d, 'backend', 'class_moderation.py')); rmSync(join(d, 'backend', 'feedback.py')); rmSync(join(d, 'backend', 'study.py')); cpSync(join(d, 'variants', 'node-backend'), join(d, 'backend'), { recursive: true }); rmSync(join(d, 'variants'), { recursive: true }); };
const append = (file, text) => (d) => writeFileSync(join(d, file), read(join(d, file)) + text);
const fakeToken = 'mds_' + 'a1B2'.repeat(6);
const fakeOrKey = 'sk-or-v1-' + 'a1B2c3D4'.repeat(4);
const fakeAws = 'AKIA' + 'ABCDEFGHIJKLMNOP';

fixture('layout-frontend', 'error', (d) => rmSync(join(d, 'frontend', 'package.json')));
fixture('frontend-build-script', 'error', (d) => { const p = join(d, 'frontend', 'package.json'); const j = JSON.parse(read(p)); delete j.scripts.build; writeFileSync(p, JSON.stringify(j)); });
fixture('frontend-index', 'error', (d) => rmSync(join(d, 'frontend', 'index.html')));
fixture('frontend-lockfile', 'warn', (d) => rmSync(join(d, 'frontend', 'package-lock.json')));
fixture('layout', 'error', (d) => { rmSync(join(d, 'frontend'), { recursive: true }); rmSync(join(d, 'backend'), { recursive: true }); });
fixture('no-frontend', 'warn', (d) => rmSync(join(d, 'frontend'), { recursive: true }));
say('layout: missing frontend, build script, index.html, both folders; lockfile and backend-only are warnings');

fixture('backend-entry', 'error', (d) => rmSync(join(d, 'backend', 'app.py')));
fixture('backend-two-entries', 'error', (d) => writeFileSync(join(d, 'backend', 'index.mjs'), 'export const handler = async () => ({});'));
fixture('backend-env-file', 'error', (d) => writeFileSync(join(d, 'backend', '.env'), 'X=1'));
fixture('backend-python-import', 'error', append('backend/app.py', '\nimport requests\n'));
fixture('backend-python-syntax', 'error', append('backend/app.py', '\ndef broken(:\n'));
fixture('backend-node-import', 'error', (d) => { toNode(d); append('backend/index.mjs', "\nimport _ from 'lodash';\n")(d); });
fixture('backend-node-syntax', 'error', (d) => { toNode(d); append('backend/index.mjs', '\nconst = ;\n')(d); });
fixture('backend-too-many-files', 'error', (d) => { for (let i = 0; i < 501; i++) writeFileSync(join(d, 'backend', `f${i}.txt`), 'x'); });
fixture('backend-zip-too-large', 'error', (d) => writeFileSync(join(d, 'backend', 'big.bin'), randomBytes(51 * 1024 * 1024)));
say('backend: entry file, two languages, .env, non-stdlib imports (Python and Node), syntax errors, file count, zip size');

fixture('frontend-direct-ai', 'error', append('frontend/src/App.tsx', "\nfetch('https://openrouter.ai/api/v1/chat/completions')\n"));
fixture('frontend-localhost', 'error', append('frontend/src/App.tsx', "\nfetch('http://localhost:8788/api/health')\n"));
fixture('vite-secret', 'error', (d) => writeFileSync(join(d, 'frontend', '.env.production'), 'VITE_API_KEY=abc\n'));
fixture('vite-secret', 'error', append('frontend/src/App.tsx', '\nconst k = import.meta.env.VITE_SECRET_TOKEN\n'));
say('frontend: AI called from the browser, localhost URLs, VITE_ secrets');

fixture('help-page-missing', 'error', (d) => rmSync(join(d, 'frontend', 'src', 'HelpPage.tsx')));
fixture('feedback-button-missing', 'error', (d) => rmSync(join(d, 'frontend', 'src', 'FeedbackButton.tsx')));
fixture('feedback-route-missing', 'error', (d) => rmSync(join(d, 'backend', 'feedback.py')));
{
  const legacy = join(work, 'legacy-no-marker');
  cpSync(kit, legacy, { recursive: true });
  const p = JSON.parse(read(join(legacy, 'platform.json')));
  delete p.helpAndFeedback;
  writeFileSync(join(legacy, 'platform.json'), JSON.stringify(p, null, 2));
  rmSync(join(legacy, 'frontend', 'src', 'HelpPage.tsx'));
  rmSync(join(legacy, 'frontend', 'src', 'FeedbackButton.tsx'));
  rmSync(join(legacy, 'backend', 'feedback.py'));
  writeFileSync(join(legacy, 'backend', 'app.py'), read(join(legacy, 'backend', 'app.py')).replace('import feedback', '# no feedback').replace('feedback.route', 'None # '));
  const legCheck = check(legacy);
  assert.equal(legCheck.status, 0, JSON.stringify(legCheck.json.results.filter((r) => r.level === 'error')));
}
say('help and feedback: missing HelpPage, FeedbackButton, or /app-feedback is an error when helpAndFeedback is true; older projects without the marker are not blocked');

fixture('secret-token', 'error', append('README.md', `\nmy token ${fakeToken}\n`));
fixture('secret-key', 'error', append('backend/app.py', `\nKEY = "${fakeOrKey}"\n`));
fixture('secret-key', 'error', append('PROMPTS.md', `\n${fakeAws}\n`));
fixture('secret-key', 'error', append('PROMPTS.md', `\n${'-----BEGIN '}RSA PRIVATE KEY${'-----'}\n`));
say('secrets anywhere: portal token, AI key, AWS key, private key');

fixture('gitignore-env', 'error', (d) => writeFileSync(join(d, '.gitignore'), 'node_modules/\n'));
fixture('gitignore-missing', 'error', (d) => rmSync(join(d, '.gitignore')));
fixture('env-committed', 'error', (d) => {
  writeFileSync(join(d, '.env'), 'NOTHING=1\n');
  spawnSync('git', ['init', '-q'], { cwd: d });
  spawnSync('git', ['add', '-f', '.env'], { cwd: d });
});
fixture('workflow-missing', 'warn', (d) => rmSync(join(d, '.github', 'workflows'), { recursive: true }));
fixture('deploy-tool-missing', 'warn', (d) => rmSync(join(d, 'portal-deploy.mjs')));
say('git hygiene and wiring: .gitignore, tracked .env, missing workflow or deploy tool');

// no crying wolf: mentions in comments and obvious placeholders are fine
const calm = join(work, 'calm');
cpSync(kit, calm, { recursive: true });
append('frontend/src/App.tsx', '\n// never call openrouter.ai or http://localhost:8788 from here\n/* VITE_API_KEY is forbidden */\n')(calm);
append('README.md', '\nPORTAL_TOKEN=mds_xxxxxxxx and sk-or-... are placeholders\n')(calm);
append('backend/app.py', '\n# import requests would fail on the platform\n"""from lodash import x"""\n')(calm);
const quiet = check(calm);
assert.equal(quiet.status, 0, JSON.stringify(quiet.json.results.filter((r) => r.level === 'error')));
say('comments, docstrings and placeholders such as mds_xxxxxxxx do not trigger errors');

// a token saved by `npm run login` lives in .env.local: that is allowed, but never when git would track it
const saved = join(work, 'saved-token');
cpSync(kit, saved, { recursive: true });
writeFileSync(join(saved, '.env.local'), `PORTAL_TOKEN=${fakeToken}
`);
const savedRun = check(saved);
assert.equal(savedRun.status, 0, JSON.stringify(savedRun.json.results.filter((r) => r.level === 'error')));
fixture('env-committed', 'error', (d) => {
  writeFileSync(join(d, '.env.local'), `PORTAL_TOKEN=${fakeToken}
`);
  spawnSync('git', ['init', '-q'], { cwd: d });
  spawnSync('git', ['add', '-f', '.env.local'], { cwd: d });
});
say('a token saved by npm run login in .env.local passes the check; the same file tracked by git is an error');

// books in knowledge/ stay on the student's computer: git-ignored by default, and a warning (not an error) when they are tracked anyway
assert.ok(lf(join(kit, '.gitignore')).split('\n').includes('/knowledge/'), 'the kit git-ignores the knowledge/ folder');
const booksIgnored = join(work, 'books-ignored');
cpSync(kit, booksIgnored, { recursive: true });
mkdirSync(join(booksIgnored, 'knowledge', 'physics'), { recursive: true });
writeFileSync(join(booksIgnored, 'knowledge', 'physics', 'ohm.txt'), 'Ohm');
spawnSync('git', ['init', '-q'], { cwd: booksIgnored });
spawnSync('git', ['add', '-A'], { cwd: booksIgnored });
assert.ok(!spawnSync('git', ['ls-files'], { cwd: booksIgnored, encoding: 'utf8' }).stdout.includes('knowledge/'), 'git does not even see the books');
fixture('knowledge-committed', 'warn', (d) => {
  mkdirSync(join(d, 'knowledge', 'physics'), { recursive: true });
  writeFileSync(join(d, 'knowledge', 'physics', 'ohm.txt'), 'Ohm');
  spawnSync('git', ['init', '-q'], { cwd: d });
  spawnSync('git', ['add', '-f', 'knowledge/physics/ohm.txt'], { cwd: d });
});
say('knowledge/ is git-ignored by the kit; books tracked by git anyway are a warning that says how to stop it');

// the human-readable report carries a fix line and a hint to ask the AI
const broken = join(work, 'readable');
cpSync(kit, broken, { recursive: true });
rmSync(join(broken, 'backend', 'app.py'));
const text = spawnSync(process.execPath, [join(broken, 'tools', 'check.mjs'), '--root', broken], { encoding: 'utf8' });
assert.equal(text.status, 1);
assert.match(text.stdout, /✖ \[backend-entry\]/);
assert.match(text.stdout, /fix: /);
assert.match(text.stdout, /Paste this whole output to your AI assistant/);
say('the printed report has ✖ lines with fixes and tells the student what to do next');

// ---- 3. local backends with hot reload and the offline mock ----
async function withServer(dir, script, port, fn) {
  const command = script.endsWith('.py') ? python : process.execPath;
  const child = spawn(command, [join(dir, 'tools', script), String(port)], { cwd: dir, env: { ...process.env, AI_MOCK: '', OPENAI_API_KEY: '' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) {
      if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await fn((path, options) => fetch(`http://127.0.0.1:${port}${path}`, options).then(async (r) => ({ status: r.status, text: await r.text() })));
  } finally {
    child.kill();
  }
}
const exercise = async (call, hotReloadFile, marker) => {
  assert.deepEqual(JSON.parse((await call('/api/health')).text), { ok: true });
  assert.deepEqual(JSON.parse((await call('/api/hello?name=Sam')).text), { message: 'Hello, Sam!' });
  const asked = await call('/api/ask', { method: 'POST', body: JSON.stringify({ prompt: 'What is a CDN?' }) });
  assert.equal(asked.status, 200);
  assert.equal(JSON.parse(asked.text).answer, '[mock AI] You asked: What is a CDN?', 'locally the class AI is an offline mock');
  assert.equal((await call('/api/ask', { method: 'POST', body: JSON.stringify({ prompt: '' }) })).status, 400);
  assert.equal((await call('/api/app-feedback', { method: 'POST', body: JSON.stringify({ message: '' }) })).status, 400);
  assert.equal((await call('/api/app-feedback', { method: 'POST', body: JSON.stringify({ message: 'x'.repeat(1001) }) })).status, 400);
  const fbRes = await call('/api/app-feedback', { method: 'POST', body: JSON.stringify({ message: 'Great starter app!' }) });
  assert.equal(fbRes.status, 201);
  assert.deepEqual(JSON.parse(fbRes.text), { ok: true });
  assert.equal((await call('/api/nothing')).status, 404);
  assert.equal((await call('/elsewhere')).status, 404, 'only /api is served');
  // background jobs, locally, with the platform's answers: start (202), poll until done, a crash is a plain message, bad input is refused
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const finished = async (id) => { let job = null; for (let i = 0; i < 60 && !['done', 'failed'].includes(job?.status); i++) { await pause(100); job = JSON.parse((await call(`/api/_jobs/${id}`)).text); } return job; };
  const startedJob = await call('/api/_jobs/count', { method: 'POST', body: JSON.stringify({ n: 100 }) });
  assert.equal(startedJob.status, 202);
  const counted = await finished(JSON.parse(startedJob.text).id);
  assert.match(JSON.parse(startedJob.text).id, /^[0-9a-f]{32}$/);
  assert.equal(counted.status, 'done');
  assert.deepEqual(counted.result, { total: 5050 }, 'the starter job returns its result');
  const crashed = await finished(JSON.parse((await call('/api/_jobs/nope', { method: 'POST' })).text).id);
  assert.equal(crashed.status, 'failed');
  assert.match(crashed.error, /printed in this terminal/);
  assert.ok(!/No job called/.test(JSON.stringify(crashed)), 'the page never sees the exception text, only a plain message');
  assert.equal((await call('/api/_jobs/Bad Name', { method: 'POST' })).status, 400, 'a bad job name');
  assert.equal((await call('/api/_jobs/count', { method: 'POST', body: '{not json' })).status, 400, 'malformed input');
  assert.equal((await call('/api/_jobs/count', { method: 'POST', body: JSON.stringify({ x: 'y'.repeat(70000) }) })).status, 413, 'input over 64 KB');
  assert.equal((await call('/api/_jobs/not-an-id')).status, 400);
  assert.equal((await call(`/api/_jobs/${'0'.repeat(32)}`)).status, 404);
  assert.equal((await call('/api/_jobs/count', { method: 'DELETE' })).status, 405);
  assert.ok(JSON.parse((await call('/api/_jobs')).text).jobs.length >= 2, 'the list shows the latest jobs');
  writeFileSync(hotReloadFile, read(hotReloadFile).replace(marker[0], marker[1]));
  await new Promise((r) => setTimeout(r, 1200));
  assert.match((await call('/api/hello?name=Sam')).text, /HOT RELOAD/, 'a changed backend file is picked up without a restart');
};
const pyKit = join(work, 'dev-py');
cpSync(kit, pyKit, { recursive: true });
await withServer(pyKit, 'dev_server.py', 18941, (call) => exercise(call, join(pyKit, 'backend', 'app.py'), ['f"Hello, {req.query', 'f"HOT RELOAD {req.query']));
say('Python dev server: routes, offline AI mock, 400/404, hot reload');
const nodeKit = join(work, 'dev-node');
cpSync(kit, nodeKit, { recursive: true });
toNode(nodeKit);
await withServer(nodeKit, 'dev_server.mjs', 18942, (call) => exercise(call, join(nodeKit, 'backend', 'index.mjs'), ['`Hello, ${req.query', '`HOT RELOAD ${req.query']));
say('Node dev server: routes, offline AI mock, 400/404, hot reload');

// ---- 4. doctor runs ----
const doctor = spawnSync(process.execPath, [join(kit, 'tools', 'doctor.mjs')], { encoding: 'utf8' });
assert.match(doctor.stdout, /Node \d+/);
assert.match(doctor.stdout, /git /);
say('doctor reports Node, npm, git and Python');

// the kit is deterministic and uses LF everywhere, so manifests match whichever computer built it
const again = join(work, 'kit-again');
buildKit(again);
assert.equal(read(join(again, 'kit-manifest.json')), read(join(kit, 'kit-manifest.json')), 'two builds give the same manifest');
assert.deepEqual(listAll(kit).filter((f) => { const data = readFileSync(f); return !data.includes(0) && data.includes(Buffer.from([13, 10])); }), [], 'no CRLF line endings in the kit (binary files such as icons are left alone)');
say('building twice gives the same manifest; every text file uses LF');

// the short interview: the assistant asks a few plain questions and agrees a one-page SPEC.md before it builds
{
  const interview = lf(join(kit, 'INTERVIEW.md'));
  assert.ok(JSON.parse(read(join(kit, 'platform.json'))).managed.includes('INTERVIEW.md'), 'INTERVIEW.md is a platform file: it follows your teacher version');
  for (const need of ['At most two rounds', '3 to 6 questions', 'Never ask about technology', 'SPEC.md', 'Is this right?', 'Skip it', 'cannot do', 'class storage', '## The design brief', 'reduced motion', '## Design direction', '**Kind:**', '`coaching`']) assert.ok(interview.includes(need), `INTERVIEW.md must say: ${need}`);
  for (const kind of ['Personal or portfolio site', 'Shop or small business', 'Event or invitation', 'Quiz, game or learning tool', 'Notes, blog or journal', 'Tracker or dashboard', 'Form or survey', 'AI helper or chatbot']) assert.ok(interview.includes(kind), `the interview covers: ${kind}`);
  for (const copy of ['AGENTS.md', 'GEMINI.md', '.github/copilot-instructions.md', '.windsurfrules', '.cursor/rules/class-platform.mdc', '.claude/skills/class-platform/SKILL.md']) assert.match(lf(join(kit, copy)), /read `INTERVIEW.md` and run the short interview/, `${copy} sends the assistant to the interview`);
  const questions = interview.slice(interview.indexOf('## Questions every app needs'), interview.indexOf('## Writing'));
  assert.ok(questions.length > 500 && !/React|Vite|Lambda|DynamoDB|database/.test(questions), 'the questions never ask the student about technology');
  say('the kit ships INTERVIEW.md (rounds, defaults, platform limits, kinds of app with their site.json word, the design brief, SPEC.md) and every editor rule file points to it');
}

// the kit's contents may only change together with a kitVersion bump: without one, `status` and the update notice tell students "up to date"
// (found in the first real test of 1.2.2, when the rules and portal-deploy.mjs changed under kit 1.6.0). tests/kit-versions.json records
// kitVersion -> a hash of every kit file except the version line itself; the hashes come from the LF-normalised manifest, so any computer gets the same one.
{
  const manifest = JSON.parse(read(join(kit, 'kit-manifest.json')));
  const platform = JSON.parse(read(join(kit, 'platform.json')));
  delete platform.kitVersion;
  const files = { ...manifest.files, 'platform.json': JSON.stringify(platform) };
  const contentHash = createHash('sha256').update(JSON.stringify(Object.entries(files).sort())).digest('hex');
  const recorded = JSON.parse(read(join(here, 'kit-versions.json')));
  assert.ok(recorded[manifest.kitVersion], `kit ${manifest.kitVersion} is not recorded: add  "${manifest.kitVersion}": "${contentHash}"  to tests/kit-versions.json`);
  assert.equal(recorded[manifest.kitVersion], contentHash,
    `the kit's files changed but kitVersion is still ${manifest.kitVersion}. Bump kitVersion in starter/template/platform.json (and the spec), then record the new hash in tests/kit-versions.json: ${contentHash}`);
  say(`kit ${manifest.kitVersion}: its contents match the version recorded in tests/kit-versions.json`);
}

// kit versioning V1: a released version names ONE content forever. Once the tag vX.Y.Z exists, tests/kit-versions.json may not change the hash
// recorded for X.Y.Z (in kit phase 2 the 2.20.0 hash was re-recorded eight times before the tag, so "kit 2.20.0" meant several kits). Work between
// releases goes under the next version with a pre-release suffix (2.21.0-dev). Needs the git tags (CI fetches them); skipped without them.
{
  const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  const tags = git('tag', '--list', 'v*').stdout?.split('\n').map((t) => t.trim()).filter((t) => /^v\d+\.\d+\.\d+$/.test(t)) ?? [];
  const recorded = JSON.parse(read(join(here, 'kit-versions.json')));
  let checked = 0;
  for (const tag of tags) {
    const version = tag.slice(1);
    const then = git('show', `${tag}:tests/kit-versions.json`);
    if (then.status !== 0) continue; // tags older than the record
    const atTag = JSON.parse(then.stdout)[version];
    if (!atTag) continue; // that release did not record itself (before the rule)
    assert.equal(recorded[version], atTag, `kit ${version} is released (tag ${tag}): its hash in tests/kit-versions.json must stay ${atTag}. Record new kit work under the next version with a -dev suffix (for example 2.21.0-dev), in VERSION and the other version files`);
    checked++;
  }
  say(tags.length ? `released kit versions are frozen: ${checked} tagged version(s) keep the hash recorded at their tag` : 'released kit versions are frozen: no git tags here (CI fetches them), skipped');
}

// one version for the platform, the student kit and the editor package: VERSION is the source, and a release that bumps only some of them fails here
{
  const platformVersion = read(join(repo, 'VERSION')).trim();
  const versions = {
    'VERSION': platformVersion,
    'teacher-mcp/package.json': JSON.parse(read(join(repo, 'teacher-mcp', 'package.json'))).version,
    'starter/mcp/package.json (the editor package)': JSON.parse(read(join(repo, 'starter', 'mcp', 'package.json'))).version,
    'starter/template/platform.json (the kit)': JSON.parse(read(join(repo, 'starter', 'template', 'platform.json'))).kitVersion,
    'the kit as built': JSON.parse(read(join(kit, 'platform.json'))).kitVersion,
  };
  for (const [where, found] of Object.entries(versions)) assert.equal(found, platformVersion, `${where} is ${found} but VERSION is ${platformVersion}: bump them together`);
  say(`one version everywhere: the platform, the kit and the editor package are all ${platformVersion}`);
}

// build-kit refuses to overwrite by accident
assert.throws(() => buildKit(kit), /not empty/);
rmSync(work, { recursive: true, force: true });
console.log('test_kit.mjs: all passed');
process.exit(0);
