// Student kit phase 2 (docs/future/KIT_PHASE2_PLAN.md): the parts each step adds, checked on a freshly built kit.
// K1: React 19 and Vite 8 in the starter; safer installs (frontend/.npmrc); npm run check warns on an app still on React 18 and on APIs React 19 removed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'kit-phase2-'));

function check(kit) {
  const r = spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: kit, encoding: 'utf8' });
  const data = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  return data.results ?? data;
}
const find = (results, id) => results.filter((x) => x.id === id);
const edit = (kit, rel, change) => { const f = join(kit, rel); writeFileSync(f, change(readFileSync(f, 'utf8'))); };
const json = (kit, rel) => JSON.parse(readFileSync(join(kit, rel), 'utf8'));

try {
  // ---- K1 ----
  const fresh = join(work, 'fresh');
  buildKit(fresh);
  const pkg = json(fresh, 'frontend/package.json');
  assert.match(pkg.dependencies.react, /^\^19\./);
  assert.match(pkg.dependencies['react-dom'], /^\^19\./);
  assert.match(pkg.devDependencies.vite, /^\^8\./);
  assert.match(pkg.devDependencies['@vitejs/plugin-react'], /^\^6\./);
  assert.match(pkg.devDependencies.typescript, /^~5\./, 'TypeScript 7 waits one term (plan K-D4)');
  const lock = json(fresh, 'frontend/package-lock.json');
  assert.match(lock.packages['node_modules/react'].version, /^19\./, 'the lockfile matches package.json');
  assert.match(lock.packages['node_modules/vite'].version, /^8\./);
  assert.match(readFileSync(join(fresh, 'frontend', '.npmrc'), 'utf8'), /^ignore-scripts=true$/m);
  assert.ok(json(fresh, 'platform.json').managed.includes('frontend/.npmrc'), 'the install settings follow the teacher\'s kit');
  let results = check(fresh);
  assert.equal(find(results, 'react-old').length, 0);
  assert.equal(find(results, 'react-removed-api').length, 0);
  say('the starter is on React 19, Vite 8 and plugin-react 6 (TypeScript stays 5.9); site packages install without install scripts');

  const old = join(work, 'old');
  buildKit(old);
  edit(old, 'frontend/package.json', (t) => t.replace(/"react": "[^"]+"/, '"react": "^18.2.0"'));
  writeFileSync(join(old, 'frontend', 'src', 'Legacy.tsx'), "import ReactDOM from 'react-dom'\nexport function mount(el: HTMLElement) { ReactDOM.render(<p ref=\"box\">hi</p>, el) }\nLegacy.propTypes = {}\n// ReactDOM.render( in a comment is fine\n");
  results = check(old);
  assert.equal(find(results, 'react-old')[0]?.level, 'warn');
  assert.match(find(results, 'react-old')[0].fix, /react@\^19/);
  const removed = find(results, 'react-removed-api');
  assert.equal(removed.length, 3, 'render, propTypes and a string ref');
  assert.ok(removed.every((r) => r.level === 'warn' && /Legacy\.tsx/.test(r.text)));
  say('an app on React 18 gets a warning with the one command that moves it up; APIs React 19 removed are named with the fix');

  // ---- K2 ----
  const comps = join(fresh, 'frontend', 'src', 'platform', 'components');
  const index = readFileSync(join(comps, 'index.ts'), 'utf8');
  for (const name of ['Button', 'ButtonLink', 'Input', 'Textarea', 'Select', 'Checkbox', 'Switch', 'Card', 'Stack', 'Row', 'Grid', 'Alert', 'Badge', 'Spinner', 'Skeleton', 'EmptyState', 'Dialog', 'Tabs', 'Img']) {
    assert.match(index, new RegExp(`\\b${name}\\b`), `the components export ${name}`);
  }
  assert.match(readFileSync(join(fresh, 'frontend', 'src', 'platform', 'index.ts'), 'utf8'), /export \* from '\.\/components'/);
  const tokens = readFileSync(join(fresh, 'frontend', 'src', 'platform', 'tokens.css'), 'utf8');
  for (const token of ['--app-accent', '--ui-accent', '--ui-space-4', '--ui-radius', '--ui-text', '--ui-danger', '--ui-focus']) assert.ok(tokens.includes(`${token}:`), `token ${token}`);
  assert.match(readFileSync(join(fresh, 'frontend', 'src', 'platform', 'AppShell.tsx'), 'utf8'), /import '\.\/tokens\.css'[\s\S]*components\.css[\s\S]*platform\.css/, 'tokens load before the components and the shell');
  const css = readFileSync(join(comps, 'components.css'), 'utf8');
  assert.deepEqual([...new Set(css.match(/#[0-9a-f]{3,8}\b/gi) ?? [])].filter((c) => !/^#(fff|000)$/i.test(c)), [], 'components use tokens, not fixed colours (only white and black for mixing)');
  const fields = readFileSync(join(comps, 'fields.tsx'), 'utf8');
  assert.match(fields, /aria-describedby/);
  assert.match(fields, /aria-invalid/);
  assert.match(readFileSync(join(fresh, 'frontend', 'src', 'platform', 'Routes.tsx'), 'utf8'), /isDev && path === '\/_kit'/, 'the gallery exists only in npm run dev');
  assert.match(readFileSync(join(fresh, 'AGENTS.md'), 'utf8'), /Build pages from the platform's components/);
  say('design tokens and 19 accessible components ship in src/platform/ (no package); fields wire labels and errors; /_kit only in dev; the AI rules point to them');

  // ---- K3 and K4 ----
  assert.ok(json(fresh, 'platform.json').managed.includes('backend/class_schema.py'));
  assert.equal(json(fresh, 'package.json').scripts.types, 'node tools/types.mjs');
  assert.ok(json(fresh, 'platform.json').managedScripts.includes('types'));
  assert.deepEqual(json(fresh, 'backend/schemas/note.json').required, ['text']);
  assert.match(readFileSync(join(fresh, 'backend', 'app.py'), 'utf8'), /@app\.post\("\/notes", schema="note", status=201\)/);
  assert.match(readFileSync(join(fresh, 'variants', 'node-backend', 'index.mjs'), 'utf8'), /app\.post\('\/notes', \{ schema: 'note', status: 201 \}/);
  assert.match(readFileSync(join(fresh, 'frontend', 'vite.config.ts'), 'utf8'), /'@schemas': schemasDir/);
  assert.deepEqual(json(fresh, 'frontend/tsconfig.json').compilerOptions.paths, { '@schemas/*': ['../backend/schemas/*'] });
  const before = readFileSync(join(fresh, 'frontend', 'src', 'types.gen.ts'), 'utf8');
  const gen = spawnSync(process.execPath, [join('tools', 'types.mjs')], { cwd: fresh, encoding: 'utf8' });
  assert.equal(gen.status, 0, gen.stderr);
  assert.equal(readFileSync(join(fresh, 'frontend', 'src', 'types.gen.ts'), 'utf8'), before, 'the shipped types.gen.ts is what npm run types writes');
  assert.match(before, /export type Note = \{\n[\s\S]*text: string/);
  writeFileSync(join(fresh, 'backend', 'schemas', 'booking.json'), JSON.stringify({ type: 'object', required: ['day'], properties: { day: { type: 'string', format: 'date' }, seats: { type: 'integer' }, level: { enum: ['a', 'b'] }, tags: { type: 'array', items: { type: ['string', 'null'] } } } }));
  spawnSync(process.execPath, [join('tools', 'types.mjs')], { cwd: fresh, encoding: 'utf8' });
  assert.match(readFileSync(join(fresh, 'frontend', 'src', 'types.gen.ts'), 'utf8'), /export type Booking = \{\n  day: string\n  seats\?: number\n  level\?: "a" \| "b"\n  tags\?: \(string \| null\)\[\]\n\}/);
  say('backend/schemas/note.json is checked by the starter backend (Python and Node); @schemas resolves in Vite and TypeScript; npm run types writes one type per schema');

  results = check(fresh);
  assert.equal(find(results, 'schema-invalid').length, 0);
  assert.equal(find(results, 'api-route-unknown').length, 0, 'the starter calls only addresses its backend answers (helpers and /_jobs included)');
  writeFileSync(join(fresh, 'backend', 'schemas', 'broken.json'), JSON.stringify({ type: 'string', minlength: 3 }));
  writeFileSync(join(fresh, 'frontend', 'src', 'Tasks.tsx'), "import { api } from './api'\nimport { useApi, useSend } from './platform'\nexport function T() { useApi<{ a: number }>('/tasks'); useSend('POST', '/tasks/add'); api(`/notes/${1}`); api('/notes?x=1'); api(`/forms/${'x'}/entries`); return null }\n");
  results = check(fresh);
  assert.equal(find(results, 'schema-invalid')[0]?.level, 'error');
  assert.match(find(results, 'schema-invalid')[0].text, /broken\.json.*minlength/);
  const unknown = find(results, 'api-route-unknown').map((r) => r.text);
  assert.equal(unknown.length, 3, unknown.join('\n'));
  assert.ok(unknown.some((t) => t.includes('/api/tasks,')) && unknown.some((t) => t.includes('/api/tasks/add')) && unknown.some((t) => t.includes('/api/notes/*')));
  say('a schema with an unknown word stops the deploy; a page calling an address no backend route answers gets a warning naming the file');

  const pageFiles = ['data.ts', 'schema.ts', 'useForm.ts'].map((f) => readFileSync(join(fresh, 'frontend', 'src', 'platform', f), 'utf8')).join('\n');
  assert.ok(!/useActionState|\buse\(/.test(pageFiles), 'kit-managed code stays React 18 compatible');
  assert.match(readFileSync(join(fresh, 'AGENTS.md'), 'utf8'), /## Data shapes and loading data/);
  say('useApi, useSend, useForm and the schema helpers are exported from ./platform and documented in the AI rules');

  // K6: npm test
  const kit6 = join(work, 'k6');
  buildKit(kit6);
  const test = (cwd, ...a) => spawnSync(process.execPath, [join('tools', 'test.mjs'), ...a], { cwd, encoding: 'utf8' });
  assert.equal(json(kit6, 'package.json').scripts.test, 'node tools/test.mjs');
  assert.ok(json(kit6, 'platform.json').managedScripts.includes('test'));
  assert.ok(json(kit6, 'frontend/package.json').devDependencies.vitest, 'Vitest is in the starter');
  let r = test(kit6);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✔ Backend \(Python\): passed/);
  assert.match(r.stdout, /Frontend: skipped \(the frontend's packages are not installed/, 'no node_modules: a plain hint, not a crash');
  assert.ok(!existsSync(join(kit6, 'backend', '.class-storage')) && !existsSync(join(kit6, '.class-storage')), 'the tests leave no data behind');
  writeFileSync(join(kit6, 'backend', 'tests', 'test_app.py'), readFileSync(join(kit6, 'backend', 'tests', 'test_app.py'), 'utf8').replace('(200, {"ok": True})', '(200, {"ok": False})'));
  r = test(kit6, '--backend');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /✖ Backend \(Python\): failed[\s\S]*Backend \(Python\) failed\. Read the first failure/);
  say('npm test runs the Python backend examples, exits 1 with a plain sentence when one fails, and explains a missing frontend install');

  const node6 = join(work, 'k6-node');
  cpSync(kit6, node6, { recursive: true });
  for (const f of readdirSync(join(node6, 'backend'))) if (f.endsWith('.py')) rmSync(join(node6, 'backend', f));
  rmSync(join(node6, 'backend', 'tests', 'test_app.py'));
  cpSync(join(node6, 'variants', 'node-backend'), join(node6, 'backend'), { recursive: true });
  r = test(node6, '--backend');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✔ Backend \(Node\): passed/);
  const pkg6 = json(node6, 'frontend/package.json');
  delete pkg6.devDependencies.vitest;
  writeFileSync(join(node6, 'frontend', 'package.json'), JSON.stringify(pkg6));
  assert.match(test(node6, '--frontend').stdout, /Vitest is not in this app yet\. Add it once with: {2}npm --prefix frontend install -D vitest/);
  say('the Node backend examples pass with node --test; an older app without Vitest gets the one command that adds it');

  const deploySrc = readFileSync(join(kit6, 'portal-deploy.mjs'), 'utf8');
  assert.match(deploySrc, /\^\(tests\|\\\.class-storage\(-test\)\?\)\\\//, 'backend tests are never uploaded');
  assert.match(readFileSync(join(kit6, 'tools', 'ci.mjs'), 'utf8'), /Tests \(npm test; a failure is shown but does not stop the deploy yet\)[\s\S]*notice\('warning', 'Tests failed'/, 'the GitHub run (tools/ci.mjs) shows failed tests without stopping the deploy');
  assert.match(readFileSync(join(kit6, 'AGENTS.md'), 'utf8'), /add a test like the examples/);
  say('backend tests stay out of the upload; the GitHub Action shows test failures without stopping the deploy (warn first); the AI rules ask for a test per route or form');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('kit phase 2: all checks passed');
