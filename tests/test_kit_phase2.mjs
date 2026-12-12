// Student kit phase 2 (docs/future/KIT_PHASE2_PLAN.md): the parts each step adds, checked on a freshly built kit.
// K1: React 19 and Vite 8 in the starter; safer installs (frontend/.npmrc); npm run check warns on an app still on React 18 and on APIs React 19 removed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('kit phase 2: all checks passed');
