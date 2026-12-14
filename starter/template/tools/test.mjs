// npm test: run the app's own tests, backend and frontend, and say plainly what passed.
//
//   npm test                    both
//   npm test -- --backend       only the backend (Python unittest, or node --test for a Node backend)
//   npm test -- --frontend      only the frontend (Vitest)
//
// Where the tests live (the starter has examples to copy):
//   backend/tests/test_*.py      Python: unittest, call app.handler(event, None) like the platform does
//   backend/tests/*.test.mjs     Node: node:test, call handler(event) like the platform does
//   frontend/src/**/*.test.ts(x) Vitest
// Backend tests are never uploaded with the backend. Exit code 1 when a test fails, so a GitHub Action can show it.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.includes('--backend') ? 'backend' : args.includes('--frontend') ? 'frontend' : null;
let platform = {};
try { platform = JSON.parse(readFileSync(join(root, 'platform.json'), 'utf8')); } catch { /* an older app: the usual folders */ }
const BACKEND = platform.backend || 'backend';
const FRONTEND = platform.frontend || 'frontend';
const results = [];

const files = (dir, test) => {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(path, test));
    else if (test(entry.name)) out.push(path);
  }
  return out;
};

function run(label, cmd, cmdArgs, cwd, env = {}) {
  console.log(`\n▶ ${label}: ${[cmd, ...cmdArgs].join(' ')}`);
  // A shell joins the arguments with spaces, so a full path such as C:\Program Files\nodejs\node.exe would be cut at the space.
  // Only a bare command name (python) needs the shell on Windows; a full path runs directly.
  const useShell = process.platform === 'win32' && !isAbsolute(cmd);
  const r = spawnSync(cmd, cmdArgs, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, shell: useShell });
  if (r.error) return { label, state: 'skipped', note: `could not start ${cmd} (${r.error.code ?? r.error.message})` };
  return { label, state: r.status === 0 ? 'passed' : 'failed' };
}

function pythonCommand() {
  for (const cmd of ['python3', 'python', 'py']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
    if (r.status === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return cmd;
  }
  return null;
}

// ---------- backend ----------
if (only !== 'frontend') {
  const backendDir = join(root, BACKEND);
  const testsDir = join(backendDir, 'tests');
  const storage = join(root, '.class-storage-test'); // tests never touch the data npm run dev uses
  if (existsSync(join(backendDir, 'app.py'))) {
    const tests = files(testsDir, (n) => /^test_.*\.py$/.test(n));
    const python = pythonCommand();
    if (!tests.length) results.push({ label: 'Backend', state: 'none', note: `no ${BACKEND}/tests/test_*.py yet` });
    else if (!python) results.push({ label: 'Backend', state: 'skipped', note: 'Python 3 is not installed on this computer' });
    else results.push(run('Backend (Python)', python, ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'], backendDir, { CLASS_STORAGE_DIR: storage, PYTHONDONTWRITEBYTECODE: '1' }));
  } else if (existsSync(join(backendDir, 'index.mjs'))) {
    const tests = files(testsDir, (n) => /\.test\.m?js$/.test(n));
    if (!tests.length) results.push({ label: 'Backend', state: 'none', note: `no ${BACKEND}/tests/*.test.mjs yet` });
    else results.push(run('Backend (Node)', process.execPath, ['--test', ...tests], backendDir, { CLASS_STORAGE_DIR: storage }));
  }
}

// ---------- frontend ----------
if (only !== 'backend' && existsSync(join(root, FRONTEND, 'package.json'))) {
  const frontendDir = join(root, FRONTEND);
  const tests = files(join(frontendDir, 'src'), (n) => /\.test\.[jt]sx?$/.test(n));
  const pkg = JSON.parse(readFileSync(join(frontendDir, 'package.json'), 'utf8'));
  const declared = Boolean(pkg.devDependencies?.vitest || pkg.dependencies?.vitest);
  const bin = join(frontendDir, 'node_modules', 'vitest', 'vitest.mjs');
  if (!tests.length) results.push({ label: 'Frontend', state: 'none', note: `no ${FRONTEND}/src/**/*.test.ts(x) yet` });
  else if (!declared) results.push({ label: 'Frontend', state: 'skipped', note: `Vitest is not in this app yet. Add it once with:  npm --prefix ${FRONTEND} install -D vitest` });
  else if (!existsSync(bin)) results.push({ label: 'Frontend', state: 'skipped', note: `the frontend's packages are not installed. Run:  npm --prefix ${FRONTEND} install` });
  else results.push(run('Frontend (Vitest)', process.execPath, [bin, 'run'], frontendDir));
}

// ---------- summary ----------
const mark = { passed: '✔', failed: '✖', skipped: '•', none: '•' };
console.log('\nTests');
for (const r of results) console.log(`  ${mark[r.state]} ${r.label}: ${r.state === 'none' ? 'no tests' : r.state}${r.note ? ` (${r.note})` : ''}`);
if (!results.length) console.log('  • nothing to test here');
const failed = results.filter((r) => r.state === 'failed');
if (failed.length) {
  console.log(`\n${failed.map((r) => r.label).join(' and ')} failed. Read the first failure above, fix the code (or the test, if the behaviour changed on purpose), and run npm test again.`);
  process.exit(1);
}
