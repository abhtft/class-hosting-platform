#!/usr/bin/env node
// Platform check: does this project fit the class platform? Run it before every push (`npm run check`); GitHub runs it first on every deploy.
//
//   npm run check               print the result (exit code 1 when something must be fixed)
//   node tools/check.mjs --json machine-readable result
//
// ✖ means "this would fail or be unsafe": fix it. ⚠ means "probably a mistake": read it. Paste the output to your AI assistant
// if you are stuck: every ✖ comes with a fix line. The platform's rules are in AGENTS.md.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(option('--root', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const asJson = args.includes('--json');

const config = (() => {
  try { return JSON.parse(readFileSync(join(root, 'platform.json'), 'utf8')); } catch { return {}; }
})();
const FRONTEND = config.frontend || 'frontend';
const BACKEND = config.backend || 'backend';
const LIMITS = { files: 500, unzippedBytes: 250 * 1024 * 1024, zippedBytes: 50 * 1024 * 1024 }; // the platform's backend limits
/** The kinds of app site.json may name (INTERVIEW.md). */
const APP_KINDS = ['coaching', 'portfolio', 'shop', 'community', 'tool', 'event', 'other'];
const SKIP = new Set(['node_modules', '.git', '.kit-backup', 'dist', 'build', 'out', '__pycache__', '.venv', '.idea', '.vscode']);
const ENTRIES = { 'index.mjs': 'node', 'index.js': 'node', 'app.py': 'python' };

const results = [];
const add = (level, id, text, fix = '') => results.push({ level, id, text, fix });
const errorsIn = (ids) => results.some((r) => r.level === 'error' && ids.includes(r.id));

// ---------- helpers ----------
function walk(dir, skip = SKIP) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path, skip));
    else if (entry.isFile()) out.push({ abs: path, rel: relative(root, path).split(sep).join('/'), size: statSync(path).size });
  }
  return out;
}

function readText(file) {
  if (file.size > 1024 * 1024) return null;
  const buffer = readFileSync(file.abs);
  return buffer.includes(0) ? null : buffer.toString('utf8');
}

/** Drop comments so a mention in a comment is not mistaken for code (keeps "://" in URLs). */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function run(commands, commandArgs) {
  for (const command of commands) {
    const r = spawnSync(command, commandArgs, { encoding: 'utf8' });
    if (r.status === 0) return { command, stdout: r.stdout, stderr: r.stderr };
  }
  return null;
}

// ---------- layout ----------
const frontendDir = join(root, FRONTEND);
const backendDir = join(root, BACKEND);
const hasFrontend = existsSync(frontendDir);
const hasBackend = existsSync(backendDir);

if (!hasFrontend && !hasBackend) {
  add('error', 'layout', `Neither ${FRONTEND}/ nor ${BACKEND}/ exists.`, `Create ${FRONTEND}/ (your site) and ${BACKEND}/ (your function) at the top of the project. See AGENTS.md.`);
}
if (hasFrontend) {
  const pkgPath = join(frontendDir, 'package.json');
  if (!existsSync(pkgPath)) {
    add('error', 'layout-frontend', `${FRONTEND}/package.json is missing.`, `Your site must be a normal npm project inside ${FRONTEND}/ with a "build" script.`);
  } else {
    let pkg = {};
    try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')); } catch { add('error', 'frontend-package-json', `${FRONTEND}/package.json is not valid JSON.`, 'Fix the JSON syntax.'); }
    if (!pkg.scripts?.build) add('error', 'frontend-build-script', `${FRONTEND}/package.json has no "build" script.`, 'Add  "build": "vite build"  (or your framework\'s build) under "scripts". The platform runs npm run build.');
    if (!existsSync(join(frontendDir, 'package-lock.json'))) add('warn', 'frontend-lockfile', `${FRONTEND}/package-lock.json is missing.`, `Run  cd ${FRONTEND} && npm install  once and commit package-lock.json so builds are repeatable.`);
  }
  if (!existsSync(join(frontendDir, 'index.html')) && !existsSync(join(frontendDir, 'public', 'index.html'))) {
    add('error', 'frontend-index', `${FRONTEND}/index.html is missing.`, 'A site needs an index.html (Vite keeps it at the top of the frontend folder).');
  }
} else if (hasBackend) {
  add('warn', 'no-frontend', `There is no ${FRONTEND}/ folder, so only the backend will be published.`, `Add ${FRONTEND}/ if you also want a website.`);
}
if (!errorsIn(['layout', 'layout-frontend', 'frontend-build-script', 'frontend-index', 'frontend-package-json']) && hasFrontend) add('ok', 'layout-ok', `${FRONTEND}/ looks right (package.json, build script, index.html).`);

// ---------- backend ----------
if (hasBackend) {
  const files = walk(backendDir, new Set(['__pycache__', '.git']));
  const top = readdirSync(backendDir);
  const found = Object.keys(ENTRIES).filter((e) => top.includes(e));
  const runtimes = new Set(found.map((e) => ENTRIES[e]));
  if (found.length === 0) add('error', 'backend-entry', `${BACKEND}/ has no entry file.`, `Add ${BACKEND}/app.py (Python 3.12) or ${BACKEND}/index.mjs (Node 22) exporting a handler.`);
  if (runtimes.size > 1) add('error', 'backend-two-entries', `${BACKEND}/ has both app.py and an index file.`, 'Keep exactly one backend language: delete app.py or index.mjs/index.js.');
  for (const file of files.filter((f) => /(^|\/)\.env(\..*)?$/.test(f.rel))) {
    add('error', 'backend-env-file', `${file.rel} must not be in the backend folder (it would be uploaded).`, 'Delete it. Secrets are set in the portal (Backend card > Environment variables), or in .env.local at the project root for local runs.');
  }
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (files.length > LIMITS.files) add('error', 'backend-too-many-files', `${BACKEND}/ has ${files.length} files; the limit is ${LIMITS.files}.`, 'Remove unused files, or bundle your dependencies (for example with esbuild) into one file.');
  if (total > LIMITS.unzippedBytes) add('error', 'backend-too-large', `${BACKEND}/ is ${(total / 1048576).toFixed(0)} MB unzipped; the limit is ${LIMITS.unzippedBytes / 1048576} MB.`, 'Remove large files or unused dependencies.');
  else {
    let zipped = 0;
    for (const file of files) zipped += file.size > 8 * 1024 * 1024 ? file.size : deflateSync(readFileSync(file.abs), { level: 6 }).length;
    if (zipped > LIMITS.zippedBytes) add('error', 'backend-zip-too-large', `${BACKEND}/ would zip to about ${(zipped / 1048576).toFixed(1)} MB; the limit is ${LIMITS.zippedBytes / 1048576} MB.`, 'Remove large files, or bundle your dependencies (for example with esbuild).');
  }

  // the AWS SDK is part of the Lambda runtime: allowed only for the AWS extras a teacher grants (queue: CLASS_RES_QUEUE_URL), with a note
  const RUNTIME_SDK = { python: ['boto3', 'botocore'], node: ['@aws-sdk/client-sqs', '@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb', '@aws-sdk/client-s3', '@aws-sdk/client-sesv2'] };
  const sdkNote = (rel, name) => add('warn', 'backend-aws-sdk', `${rel} uses "${name}", which only the published function has (the AWS runtime includes it).`,
    'It works only for an AWS extra your teacher approved (npm run requests). Import it inside the function that uses it and keep a local fallback, because your computer may not have it.');

  if (runtimes.has('python')) {
    const stdlib = run(['python', 'python3'], ['-c', 'import sys; print(" ".join(sys.stdlib_module_names))']);
    const script = [
      'import ast, json, sys',
      'out = {}',
      'for path in sys.argv[1:]:',
      '    try:',
      '        tree = ast.parse(open(path, encoding="utf-8").read())',
      '    except SyntaxError as error:',
      '        out[path] = {"syntax": f"line {error.lineno}: {error.msg}"}',
      '        continue',
      '    names = set()',
      '    for node in ast.walk(tree):',
      '        if isinstance(node, ast.Import):',
      '            names.update(a.name.split(".")[0] for a in node.names)',
      '        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:',
      '            names.add(node.module.split(".")[0])',
      '    out[path] = sorted(names)',
      'print(json.dumps(out))',
    ].join('\n');
    const pyFiles = files.filter((f) => f.rel.endsWith('.py')).map((f) => f.abs);
    const parsed = stdlib ? run([stdlib.command], ['-c', script, ...pyFiles]) : null;
    if (!stdlib || !parsed) {
      add('warn', 'backend-python-unchecked', 'Python was not found, so the backend\'s imports were not checked.', 'Install Python 3.12 (npm run doctor) to get this check.');
    } else {
      const std = new Set(stdlib.stdout.trim().split(/\s+/));
      const local = new Set(top.map((n) => n.replace(/\.py$/, '')));
      for (const [path, info] of Object.entries(JSON.parse(parsed.stdout))) {
        const rel = relative(root, path).split(sep).join('/');
        if (info.syntax) { add('error', 'backend-python-syntax', `${rel}: ${info.syntax}`, 'Fix the Python syntax error; the function would crash on load.'); continue; }
        for (const name of info) {
          if (RUNTIME_SDK.python.includes(name) && !local.has(name)) { sdkNote(rel, name); continue; }
          if (!std.has(name) && !local.has(name)) {
            add('error', 'backend-python-import', `${rel} imports "${name}", which is not part of Python and not in ${BACKEND}/.`, `The platform installs nothing: use only the standard library (urllib.request instead of requests, json instead of anything fancy), or copy the package's files into ${BACKEND}/.`);
          }
        }
      }
    }
  }
  if (runtimes.has('node')) {
    for (const file of files.filter((f) => /\.(mjs|js)$/.test(f.rel) && !f.rel.includes('/node_modules/'))) {
      const syntax = spawnSync(process.execPath, ['--check', file.abs], { encoding: 'utf8' });
      if (syntax.status !== 0) add('error', 'backend-node-syntax', `${file.rel}: ${(syntax.stderr.split('\n').find((l) => /Error/.test(l)) || 'syntax error').trim()}`, 'Fix the JavaScript syntax error; the function would crash on load.');
      const text = readText(file) ?? '';
      const specs = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] || m[2]);
      for (const spec of specs) {
        if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
        const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        if (builtinModules.includes(spec) || builtinModules.includes(name) || existsSync(join(backendDir, 'node_modules', name))) continue;
        if (RUNTIME_SDK.node.includes(name)) { sdkNote(file.rel, name); continue; }
        add('error', 'backend-node-import', `${file.rel} imports "${spec}", which is not a Node built-in and is not in ${BACKEND}/node_modules.`, `The platform runs npm install nowhere: use only Node 22 built-ins (fetch, node:fs, ...), or bundle the package into one file (npx esbuild ${BACKEND}/index.mjs --bundle --platform=node --format=esm --outfile=${BACKEND}/index.mjs) before pushing.`);
      }
    }
  }
  if (!errorsIn(['backend-entry', 'backend-two-entries', 'backend-env-file', 'backend-too-many-files', 'backend-too-large', 'backend-zip-too-large', 'backend-python-import', 'backend-python-syntax', 'backend-node-import', 'backend-node-syntax'])) {
    add('ok', 'backend-ok', `${BACKEND}/ looks right (${[...runtimes].map((r) => (r === 'python' ? 'Python 3.12' : 'Node 22')).join('')}, ${files.length} files, within limits).`);
  }
}

// ---------- frontend: nothing secret, nothing that only works on your laptop ----------
if (hasFrontend) {
  const sources = walk(join(frontendDir, 'src')).filter((f) => /\.(tsx?|jsx?|vue|svelte)$/.test(f.rel));
  const html = walk(frontendDir, new Set([...SKIP, 'src', 'public'])).filter((f) => f.rel.endsWith('.html'));
  for (const file of [...sources, ...html]) {
    const text = readText(file);
    if (text === null) continue;
    const code = stripComments(text);
    const ai = code.match(/(openrouter\.ai|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.mistral\.ai|api\.groq\.com)/);
    if (ai) add('error', 'frontend-direct-ai', `${file.rel} calls an AI service (${ai[1]}) from the browser.`, 'Everything in the browser is public, so a key there is stolen within hours. Call your own backend route (fetch("/api/ask")) and let backend/ call the AI with the class AI helper.');
    const local = code.match(/https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)[:/\d]*/);
    if (local) add('error', 'frontend-localhost', `${file.rel} calls ${local[0]}, which only exists on your computer.`, 'Use a relative address: fetch("/api/...").');
    const secret = code.match(/VITE_[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*/);
    if (secret) add('error', 'vite-secret', `${file.rel} reads ${secret[0]}: VITE_ variables are copied into the public website.`, 'Keep secrets in backend/ (portal Environment variables). Never use a VITE_ variable for a key, token or password.');
  }
  for (const file of readdirSync(frontendDir).filter((n) => /^\.env/.test(n)).map((n) => join(frontendDir, n))) {
    const text = readFileSync(file, 'utf8');
    const secret = text.match(/^\s*(VITE_[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*)\s*=/m);
    if (secret) add('error', 'vite-secret', `${relative(root, file).split(sep).join('/')} sets ${secret[1]}: VITE_ variables are copied into the public website.`, 'Delete it. Never use a VITE_ variable for a key, token or password.');
  }
  if (!errorsIn(['frontend-direct-ai', 'frontend-localhost', 'vite-secret'])) add('ok', 'frontend-ok', 'The site calls only relative /api addresses and holds no secrets.');
}

// ---------- the app's logo (LOGO.md): its own icons, and no SVG that can run a script ----------
if (hasFrontend) {
  const svgs = walk(frontendDir).filter((f) => f.rel.toLowerCase().endsWith('.svg'));
  for (const file of svgs) {
    const text = readText(file) ?? '';  // as written: removing comments first could let a split tag slip past
    if (/<script|<foreignObject/i.test(text) || /\son[a-z]+\s*=/i.test(text) || /javascript:/i.test(text)) {
      add('error', 'svg-unsafe', `${file.rel} contains a script, an event handler (onclick=, onload=) or <foreignObject>.`, 'An SVG on your site runs its scripts when someone opens it, on your address. Remove them: a logo or picture needs only shapes (LOGO.md, "The drawing").');
    }
  }
  const publicDir = join(frontendDir, 'public');
  const sha = (path) => (existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : '');
  // the kit's plain placeholder icons (a white square on blue): a new app gets its own (AGENTS.md, "The app's logo")
  const KIT_ICONS = new Set(['67ec8578ef4e61bb6cb41b71acfa04164818e69f29c0da0e626de19c0105d88f', '65697d9f06b1430ec0ce67673e33f697cae3165938dbd01f9858144dee101118', '2888c874a50089703710c99b48efd741972522a42a1a0ac05c07708a8f97f027']);
  const placeholders = ['icon-512.png', 'icon-192.png', 'favicon.svg'].filter((name) => KIT_ICONS.has(sha(join(publicDir, name))));
  const master = join(root, 'brand', 'logo.svg');
  const indexHtml = existsSync(join(frontendDir, 'index.html')) ? readFileSync(join(frontendDir, 'index.html'), 'utf8') : '';
  if (placeholders.length) {
    add('warn', 'logo-default', `${FRONTEND}/public/${placeholders.join(', ')} ${placeholders.length > 1 ? 'are' : 'is'} still the kit's placeholder icon, so the app has no logo of its own.`, 'Ask your AI assistant to make the logo (it follows LOGO.md: two questions at most, three ideas, you pick one), then run  npm run icons .');
  } else if (!/<link[^>]+rel=["'](shortcut )?icon["']/i.test(indexHtml)) {
    add('warn', 'logo-missing', `${FRONTEND}/index.html has no icon link, so the browser tab shows a blank page icon.`, existsSync(master) ? 'Run  npm run icons : it adds the links.' : 'Ask your AI assistant to make the logo (LOGO.md), then run  npm run icons .');
  } else if (existsSync(master) && existsSync(join(publicDir, 'favicon.svg')) && sha(master) !== sha(join(publicDir, 'favicon.svg'))) {
    add('warn', 'logo-stale', `brand/logo.svg changed after the icons were made, so the site still shows the old logo.`, 'Run  npm run icons  to make the icons again.');
  }
  const manifestFile = join(publicDir, 'manifest.webmanifest');
  if (existsSync(manifestFile)) {
    let manifest = null;
    try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); } catch { add('warn', 'manifest-json', `${FRONTEND}/public/manifest.webmanifest is not valid JSON, so phones cannot install the app.`, 'Fix the JSON syntax (or run  npm run icons , which rewrites the icon list).'); }
    for (const icon of Array.isArray(manifest?.icons) ? manifest.icons : []) {
      const src = typeof icon?.src === 'string' ? icon.src.replace(/^\//, '').split(/[?#]/)[0] : '';
      if (src && !/^[a-z]+:/i.test(src) && !existsSync(join(publicDir, src))) add('warn', 'manifest-icon-missing', `manifest.webmanifest lists ${icon.src}, which is not in ${FRONTEND}/public/.`, 'Run  npm run icons  (it writes every icon the manifest lists), or remove the line.');
    }
  }
  if (!results.some((r) => ['svg-unsafe', 'logo-default', 'logo-missing', 'logo-stale', 'manifest-json', 'manifest-icon-missing'].includes(r.id))) add('ok', 'logo-ok', 'The app has its own logo and icons.');
}

// ---------- help page and feedback button (required on projects from kit 2.17.0+, D3) ----------
if (config.helpAndFeedback === true) {
  let hfMissing = false;
  if (hasFrontend) {
    const srcDir = join(frontendDir, 'src');
    const srcFiles = walk(srcDir).filter((f) => /\.(tsx?|jsx?|vue|svelte)$/.test(f.rel));
    const hasHelpFile = srcFiles.some((f) => /(^|\/)HelpPage\.(tsx?|jsx?|vue|svelte)$/.test(f.rel));
    const hasHelpUse = srcFiles.some((f) => !/(^|\/)HelpPage\./.test(f.rel) && /\bHelpPage\b/.test(stripComments(readText(f) ?? '')));
    if (!hasHelpFile || !hasHelpUse) {
      hfMissing = true;
      add('error', 'help-page-missing', `${FRONTEND}/src/ is missing the required HelpPage component (or it is not used).`, 'Keep frontend/src/HelpPage.tsx and render <HelpPage /> from App.tsx (run  npm run addons -- add docs-and-feedback  to restore it).');
    }
    const hasFeedbackFile = srcFiles.some((f) => /(^|\/)FeedbackButton\.(tsx?|jsx?|vue|svelte)$/.test(f.rel));
    const hasFeedbackUse = srcFiles.some((f) => !/(^|\/)FeedbackButton\./.test(f.rel) && /\bFeedbackButton\b/.test(stripComments(readText(f) ?? '')));
    if (!hasFeedbackFile || !hasFeedbackUse) {
      hfMissing = true;
      add('error', 'feedback-button-missing', `${FRONTEND}/src/ is missing the required FeedbackButton component (or it is not used).`, 'Keep frontend/src/FeedbackButton.tsx and render <FeedbackButton /> from App.tsx (run  npm run addons -- add docs-and-feedback  to restore it).');
    }
    // kit 2.21: the Feedback form is a platform part (src/platform/SiteFeedback.tsx). The old bare one-box form still works but looks broken
    // on many sites (its styles lived in styles.css), so say how to switch. An app with its own designed feedback form is left alone.
    const button = srcFiles.find((f) => /(^|\/)FeedbackButton\.(tsx?|jsx?)$/.test(f.rel) && !f.rel.includes('platform/'));
    const buttonText = button ? readText(button) ?? '' : '';
    if (existsSync(join(srcDir, 'platform', 'SiteFeedback.tsx')) && buttonText.includes('Share a suggestion or report a problem') && buttonText.includes("'/app-feedback'") && !/from\s+['"]\.\/platform['"]/.test(buttonText)) {
      add('warn', 'feedback-old-form', `${FRONTEND}/src/FeedbackButton.tsx is the old one-box feedback form.`, "Replace the file with the kit's three-line version that uses the platform's Feedback form:  import { FeedbackButton } from './platform'  (see AGENTS.md, \"Help and feedback\"; npm run deploy does it by itself when the file is unchanged).");
    }
  }
  if (hasBackend) {
    const serverFiles = walk(backendDir, new Set(['__pycache__', '.git', 'node_modules'])).filter((f) => /\.(py|mjs|js)$/.test(f.rel));
    const hasRoute = serverFiles.some((f) => /['"]\/app-feedback['"]/.test(stripComments(readText(f) ?? '')));
    if (!hasRoute) {
      hfMissing = true;
      add('error', 'feedback-route-missing', `${BACKEND}/ is missing the /app-feedback route.`, 'Keep backend/feedback.py (or feedback.mjs) wired into your backend handler for POST /app-feedback.');
    }
  }
  if (!hfMissing) add('ok', 'help-feedback-ok', 'Help page and feedback button are in place.');
}

// ---------- app baseline (kit 2.20.0+): the shell every app has. A short core list blocks a deploy; the rest only warns (docs/APP_BASELINE.md) ----------
if (config.appBaseline === true && hasFrontend) {
  const srcDir = join(frontendDir, 'src');
  const srcFiles = walk(srcDir).filter((f) => /\.(tsx?|jsx?)$/.test(f.rel));
  const ownFiles = srcFiles.filter((f) => !/(^|\/)platform\//.test(f.rel));
  const uses = (name) => ownFiles.some((f) => new RegExp(`\\b${name}\\b`).test(stripComments(readText(f) ?? '')));
  let baselineOk = true;
  const SHELL_FIX = 'Keep the app inside <AppShell> (from ./platform) in App.tsx, as the starter has it. Run  npm run kit update  to restore src/platform/, or  npm run addons -- add app-baseline  for an older app.';
  if (!existsSync(join(srcDir, 'platform', 'AppShell.tsx')) || !uses('AppShell')) {
    baselineOk = false;
    add('error', 'baseline-shell', `${FRONTEND}/src/ does not use the platform's <AppShell> (header, footer, page routes, crash screen).`, SHELL_FIX);
  }
  if (!uses('Routes') && !uses('NotFound')) {
    baselineOk = false;
    add('error', 'baseline-404', 'The app has no "page not found" page: an address that does not exist would show a blank or wrong page.', 'Render your pages with <Routes routes={...} /> (it shows the not-found page by itself), or render <NotFound /> for an unknown address.');
  }
  let site = null;
  try { site = JSON.parse(readFileSync(join(srcDir, 'site.json'), 'utf8')); } catch { /* reported below */ }
  if (!site || typeof site !== 'object') {
    baselineOk = false;
    add('warn', 'baseline-site-json', `${FRONTEND}/src/site.json is missing or is not valid JSON, so the shell has no app name or links.`, 'Restore it (npm run addons -- add app-baseline) and fill in the name, description and contact email.');
  } else if (!site.name || site.name === 'My class project') {
    baselineOk = false;
    add('warn', 'baseline-site-name', `${FRONTEND}/src/site.json still has the starter's app name.`, 'Set "name" (and "description") to your app\'s own words.');
  }
  // the kind of app (kit 2.22): optional, one of seven words; it picks the interview questions now and the recipe and checks later
  if (site && typeof site === 'object' && site.kind !== undefined) {
    if (!APP_KINDS.includes(site.kind)) add('warn', 'site-kind-unknown', `"kind" in ${FRONTEND}/src/site.json is ${JSON.stringify(site.kind)}, which the kit does not know, so it is treated as "other".`, `Use one of: ${APP_KINDS.join(', ')} (INTERVIEW.md, "Extra questions by kind of app").`);
    else add('ok', 'site-kind', `Kind of app: ${site.kind}.`);
  }
  // the other core items: a description and title, the page language, a privacy page
  const indexHtml = (() => { try { return readFileSync(join(frontendDir, 'index.html'), 'utf8'); } catch { return ''; } })();
  const titleText = (indexHtml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  if (!titleText || (site && typeof site === 'object' && (typeof site.description !== 'string' || !site.description.trim()))) {
    baselineOk = false;
    add('error', 'baseline-meta', `The app needs a page title (${FRONTEND}/index.html) and a one-sentence "description" in ${FRONTEND}/src/site.json: search results and link previews show them.`, 'Fill in "description" in site.json and keep a <title> in index.html (npm run icons sets the title from the logo brief).');
  }
  if (!/<html\b[^>]*\blang\s*=\s*["'][A-Za-z-]{2,}["']/i.test(indexHtml)) {
    baselineOk = false;
    add('error', 'baseline-lang', `${FRONTEND}/index.html has no language on <html> (for example <html lang="en">): screen readers and translation need it.`, 'Add lang="en" (or "hi") to the <html> tag, and the same code in site.json "language".');
  }
  if (!ownFiles.some((f) => !/(^|\/)LegalPages\.tsx$/.test(f.rel) && /legalRoutes\s*\(|path:\s*['"]\/privacy['"]/.test(stripComments(readText(f) ?? '')))) {
    baselineOk = false;
    add('error', 'baseline-privacy', 'The app has no Privacy page (a /privacy route), so visitors cannot see what it keeps or who to ask.', 'Add  ...legalRoutes(site)  to the routes in App.tsx (src/LegalPages.tsx writes About, Privacy, Terms and Contact from site.json), or write your own /privacy route.');
  }
  // warnings: the rest of the accessibility and sharing basics
  if (!existsSync(join(frontendDir, 'public', 'og-image.png'))) add('warn', 'baseline-share-image', 'There is no share picture (public/og-image.png), so a link to the app shows no image in WhatsApp or social media.', 'Make the logo (LOGO.md) and run  npm run icons : it writes og-image.png.');
  for (const f of ownFiles) {
    const code = stripComments(readText(f) ?? '');
    if (/<img\b(?![^>]*\balt\s*=)[^>]*>/i.test(code)) add('warn', 'baseline-img-alt', `${f.rel} has an <img> with no alt text: screen readers cannot say what the picture is.`, 'Add alt="a short description", or alt="" for a picture that is only decoration.');
    if (/<(div|span)\b[^>]*\bonClick\s*=/.test(code) && !/\brole\s*=\s*["']button["']/.test(code)) add('warn', 'baseline-clickable-div', `${f.rel} makes a <div> or <span> clickable: it cannot be reached with the keyboard.`, 'Use a <button> (or a <Link> for another page) instead.');
  }
  // the account helper (kit 2.20.0+): the audience flag must agree in the page and the backend, and a visitor's records should go through save_for
  if (hasBackend) {
    const backendCode = walk(backendDir, new Set(['__pycache__', '.git']))
      .filter((f) => /\.(py|mjs|js)$/.test(f.rel) && !/(^|\/)class_[a-z]+\.(py|mjs)$/.test(f.rel))
      .map((f) => ({ rel: f.rel, code: stripComments(readText(f) ?? '') }));
    const wanted = Boolean(site?.audience?.under18);
    const found = backendCode.map((f) => f.code.match(/class_?[aA]ccount\.configure\(\s*(?:under_18\s*=\s*(True|False)|\{\s*under18\s*:\s*(true|false))/)).find(Boolean);
    if (found && (found[1] ?? found[2]).toLowerCase() === 'true' !== wanted) {
      add('warn', 'baseline-under18-mismatch', `The backend says under-18 visitors are ${wanted ? 'not ' : ''}allowed but ${FRONTEND}/src/site.json says the opposite ("audience": { "under18" }). The Privacy page and the account pages would promise the wrong thing.`, 'Make both say the same: class_account.configure(under_18=...) in the backend and audience.under18 in site.json.');
    }
    if (backendCode.some((f) => f.code.split('\n').some((line) => /\b(storage|classStorage)\.put\(/.test(line) && /\buser\b/.test(line))) && !backendCode.some((f) => /\b(save_for|saveFor)\b/.test(f.code))) {
      add('warn', 'baseline-save-for', 'The backend saves a signed-in visitor\'s data with storage.put (a line that names the user) but never with class_account.save_for, so "Download my data" and "Delete my account" would miss it.', 'Save a visitor\'s own records with class_account.save_for(user, collection, id, value) (saveFor in Node); see AGENTS.md, "The app baseline".');
    }
  }
  // speed: big pictures and a big built bundle make an app slow on a phone (warnings only)
  {
    const BIG_IMAGE = 500 * 1024;
    const bigImages = walk(frontendDir, new Set(['node_modules', 'dist', '.git']))
      .filter((f) => /\.(png|jpe?g|gif|bmp|webp)$/i.test(f.rel) && !/(^|\/)(og-image|icon-[\w-]+|apple-touch-icon)\.png$/i.test(f.rel) && !f.rel.startsWith(`${FRONTEND}/public/media/`))
      .filter((f) => f.size > BIG_IMAGE);
    if (bigImages.length) add('warn', 'baseline-big-image', `${bigImages.map((f) => f.rel).slice(0, 3).join(', ')} ${bigImages.length > 1 ? 'are' : 'is'} over 500 KB: pages with big pictures load slowly on a phone.`, 'Make the picture smaller (about 1600 pixels wide is plenty) or save it as .webp or .jpg, then run npm run check again.');
    const assets = join(frontendDir, 'dist', 'assets');
    if (existsSync(assets)) {
      const jsBytes = readdirSync(assets).filter((n) => /\.js$/.test(n)).reduce((sum, n) => sum + statSync(join(assets, n)).size, 0);
      if (jsBytes > 800 * 1024) add('warn', 'baseline-big-bundle', `The built JavaScript is ${(jsBytes / 1048576).toFixed(1)} MB: the first page will load slowly on a phone.`, 'Load big parts only when needed (React.lazy for a page or a chart) and remove packages you do not use.');
    }
  }
  if (baselineOk) add('ok', 'baseline-ok', 'The app shell, the not-found page, the privacy page, the page title, description and language are in place.');
}

// ---------- the security policy (end user plan EU16): a deploy adds it to every page unless site.json says "strictSecurity": false ----------
// The rules live in portal-deploy.mjs (one source for the deploy and this check). A page it would break is published without it, so these
// are warnings: they say what to move into the app so the policy can protect it.
if (hasFrontend && existsSync(join(frontendDir, 'src', 'site.json'))) {
  let site = {};
  try { site = JSON.parse(readFileSync(join(frontendDir, 'src', 'site.json'), 'utf8')); } catch { /* reported by the baseline check */ }
  let deploy = null;
  try {
    process.env.PORTAL_DEPLOY_NO_MAIN = '1';
    deploy = await import(pathToFileURL(join(root, 'portal-deploy.mjs')).href);
  } catch { /* reported as deploy-tool-missing */ }
  if (site?.strictSecurity === false) {
    add('warn', 'security-off', `The security policy is off for this app ("strictSecurity": false in ${FRONTEND}/src/site.json): a script someone manages to slip into a page could read what visitors type.`, 'Remove the line when the app no longer needs scripts from other sites; npm run check then says what the policy would still block.');
  } else if (deploy?.policyBlockers) {
    const pages = [join(frontendDir, 'index.html'), ...walk(join(frontendDir, 'public')).filter((f) => /\.html?$/i.test(f.rel)).map((f) => f.abs)];
    for (const page of pages.filter((p) => existsSync(p))) {
      const found = deploy.policyBlockers(readFileSync(page, 'utf8'));
      if (found.length) add('warn', 'security-blocked', `${relative(root, page).split(sep).join('/')} has ${found.slice(0, 3).join(', ')}. The security policy would block it, so a deploy leaves the policy out of the whole app until it is fixed.`, 'Load the code from the app itself (put it in src/ or install the add-on that has it), move onclick="..." into a React handler, or set "strictSecurity": false in site.json if the app really needs it.');
    }
    const srcDir = join(frontendDir, 'src');
    for (const f of walk(srcDir).filter((f) => /\.(tsx?|jsx?)$/.test(f.rel) && !/(^|\/)platform\//.test(f.rel))) {
      const code = stripComments(readText(f) ?? '');
      if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(code)) add('warn', 'security-blocked', `${f.rel} uses eval or new Function: the security policy stops them on the published site.`, 'Write the code out instead of building it from text.');
      if (/import\s*\(\s*['"`]https?:\/\/|\.src\s*=\s*['"`]https?:\/\/[^'"`]*\.m?js\b/.test(code)) add('warn', 'security-blocked', `${f.rel} loads a script from another site: the security policy stops it on the published site.`, 'Install the package from the approved add-ons (npm run addons) so it is part of the app, or set "strictSecurity": false in site.json.');
      if (/<link\b[^>]*\bhref\s*=\s*\{?\s*['"`]https?:\/\/fonts\.(googleapis|gstatic)\.com/i.test(code)) add('warn', 'security-blocked', `${f.rel} links Google Fonts: the security policy stops fonts from another site on the published site.`, 'Add a lettering preset (npm run addons) so the fonts ship with the app.');
      if (/<iframe\b[^>]*\bsrc\s*=\s*\{?\s*['"`]https?:\/\//i.test(code)) add('warn', 'security-blocked', `${f.rel} shows a frame from another site (for example a video): the security policy stops it on the published site.`, 'Link to the page instead of framing it, or set "strictSecurity": false in site.json.');
    }
    for (const f of walk(srcDir).filter((f) => /\.css$/.test(f.rel))) {
      const css = (readText(f) ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
      const remote = css.match(/@import\s+(?:url\(\s*)?['"]?((?:https?:)?\/\/[^'")\s;]+)/i);
      if (remote) add('warn', 'security-blocked', `${f.rel} imports a stylesheet from ${remote[1]}: the security policy stops it on the published site.`, /fonts\.googleapis\.com/i.test(remote[1]) ? 'Add a lettering preset (npm run addons) so the fonts ship with the app.' : 'Copy what you need into the app, or install the add-on that has it.');
    }
    if (!results.some((r) => r.id === 'security-blocked')) add('ok', 'security-ok', 'A deploy adds the security policy to every page: only the app\'s own scripts run.');
  }
}

// ---------- React 19 (kit 2.20.0+): the kit builds on React 19 and Vite 8; an older app keeps working, but should move up ----------
if (hasFrontend) {
  let pkg = {};
  try { pkg = JSON.parse(readFileSync(join(frontendDir, 'package.json'), 'utf8')); } catch { /* the build reports a broken package.json */ }
  const reactRange = pkg.dependencies?.react ?? '';
  const major = Number((reactRange.match(/(\d+)/) ?? [])[1]);
  if (reactRange && major && major < 19) {
    add('warn', 'react-old', `${FRONTEND}/package.json uses React ${major}; the kit is built and tested on React 19 and Vite 8.`, `Move up once (it keeps your code): cd ${FRONTEND} && npm install react@^19.3.1 react-dom@^19.3.1 && npm install -D @types/react@^19.3.3 @types/react-dom@^19.3.0 @vitejs/plugin-react@^6.3.1 vite@^8.4.2 , then npm run build and npm run check.`);
  }
  const REMOVED = [
    [/\bReactDOM\.(render|hydrate|unmountComponentAtNode)\s*\(/, 'ReactDOM.render / hydrate / unmountComponentAtNode', "use createRoot(...).render(...) from 'react-dom/client' (main.tsx in the kit shows it)"],
    [/\bfindDOMNode\s*\(/, 'findDOMNode', 'use a ref (useRef) on the element instead'],
    [/\.propTypes\s*=/, 'propTypes', 'describe the props with a TypeScript type instead'],
    [/\bref\s*=\s*["'][A-Za-z_]/, 'a string ref (ref="name")', 'use const box = useRef(null) and ref={box}'],
  ];
  for (const f of walk(join(frontendDir, 'src')).filter((f) => /\.(tsx?|jsx?)$/.test(f.rel))) {
    const code = stripComments(readText(f) ?? '');
    for (const [pattern, what, fix] of REMOVED) {
      if (pattern.test(code)) add('warn', 'react-removed-api', `${f.rel} uses ${what}, which React 19 removed: the page will break.`, `In ${f.rel}, ${fix}.`);
    }
  }
}

// ---------- lettering (kit 2.23.0+, docs/ADDONS.md "Lettering presets"): heading fonts, the one script line, Hindi letters and the font budget ----------
// Warnings only. A site with no preset and no Fontsource font gets no line here, so today's sites see nothing new.
if (hasFrontend) {
  const FONT_BUDGET_KB = 200;
  const srcDir = join(frontendDir, 'src');
  const srcFiles = walk(srcDir).filter((f) => /\.(tsx?|jsx?|css)$/.test(f.rel) && !/(^|\/)type-preset\.css$/.test(f.rel));
  let added = {};
  try { added = JSON.parse(readFileSync(join(root, 'addons.json'), 'utf8')).added ?? {}; } catch { /* no add-ons yet */ }
  let catalog = { addons: [] };
  try { catalog = JSON.parse(readFileSync(join(root, 'tools', 'addons', 'catalog.json'), 'utf8')); } catch { /* reported by npm run addons -- verify */ }
  const presetId = Object.keys(added).find((id) => added[id]?.kind === 'preset');
  const preset = presetId ? catalog.addons.find((e) => e.id === presetId && e.kind === 'preset') : null;
  const presetPackages = new Set((preset?.fonts ?? []).map((f) => f.package));

  // Fontsource fonts the app imports itself (each import names a package, and maybe a weight file)
  const imports = new Map(); // package -> Set of weights ('400', '700', 'wght')
  for (const f of srcFiles) {
    const code = stripComments(readText(f) ?? '');
    for (const m of code.matchAll(/['"](@fontsource(?:-variable)?\/[a-z0-9-]+)(?:\/([a-z0-9-]+)\.css)?['"]/g)) {
      if (presetPackages.has(m[1])) continue;
      const weight = (m[2] ?? '').match(/(\d{3}|wght)/)?.[1] ?? (m[1].startsWith('@fontsource-variable/') ? 'wght' : '400');
      if (!imports.has(m[1])) imports.set(m[1], new Set());
      imports.get(m[1]).add(weight);
    }
  }
  const fontFiles = (pkg) => { try { return readdirSync(join(frontendDir, 'node_modules', ...pkg.split('/'), 'files')); } catch { return null; } };

  // two families at most (the device font and the script accent do not count)
  const families = [...(preset ? preset.fonts.filter((f) => f.role === 'display').map((f) => f.family) : []), ...imports.keys()];
  if (families.length > 2) add('warn', 'type-families', `The app uses ${families.length} font families (${families.join(', ')}): more than two makes pages slower and look unplanned.`, 'Keep the preset\'s heading font and at most one more; remove the extra font imports from src/.');

  // the font budget: Latin files of every font, plus Devanagari on a Hindi page
  let kb = preset ? preset.fonts.reduce((sum, f) => sum + (Number(f.latinKb) || 0) + (Number(f.devanagariKb) || 0), 0) : 0;
  for (const [pkg, weights] of imports) {
    const files = fontFiles(pkg);
    if (!files) continue; // not installed here: npm ci first
    for (const weight of weights) {
      const pick = files.filter((name) => new RegExp(`-(latin|devanagari)-${weight}-normal\\.woff2$`).test(name));
      for (const name of pick) kb += statSync(join(frontendDir, 'node_modules', ...pkg.split('/'), 'files', name)).size / 1024;
    }
  }
  kb = Math.round(kb);
  if (kb > FONT_BUDGET_KB) add('warn', 'type-budget', `The app's fonts come to about ${kb} KB on a page (the budget is ${FONT_BUDGET_KB} KB): text shows later on a slow phone.`, 'Drop a weight or a family; a lettering preset alone always stays inside the budget.');

  // Hindi letters need a heading font that has them
  let site = {};
  try { site = JSON.parse(readFileSync(join(srcDir, 'site.json'), 'utf8')); } catch { /* the baseline check reports it */ }
  const indexHtml = existsSync(join(frontendDir, 'index.html')) ? readFileSync(join(frontendDir, 'index.html'), 'utf8') : '';
  const hindi = /<html[^>]*\blang\s*=\s*["']hi/i.test(indexHtml) || site.language === 'hi'
    || walk(srcDir).some((f) => /\.(tsx?|jsx?|json)$/.test(f.rel) && /[\u0900-\u097F]/.test(readText(f) ?? ''));
  if (hindi && preset && !preset.fonts.some((f) => f.devanagariKb > 0)) {
    add('warn', 'type-hindi', `The app has Hindi, but the lettering preset ${presetId} has no Devanagari letters: Hindi headings fall back to the phone's own font next to ${preset.fonts[0].family}.`, 'Pick a preset with a Hindi partner (npm run addons lists them): remove this one, then add the other.');
  } else if (hindi && !preset && imports.size) {
    const missing = [...imports.keys()].filter((pkg) => { const files = fontFiles(pkg); return files && !files.some((name) => name.includes('devanagari')); });
    if (missing.length === imports.size) add('warn', 'type-hindi', `The app has Hindi, but its fonts (${missing.join(', ')}) have no Devanagari letters: Hindi headings fall back to the phone's own font.`, 'Add a lettering preset with a Hindi partner (npm run addons lists them).');
  }

  // the script line: one short hero line per page, never menus, buttons, links, labels, prices or phone numbers
  const BANNED_TAGS = new Set(['button', 'a', 'Link', 'NavLink', 'input', 'label', 'select', 'option', 'textarea', 'nav', 'li', 'td', 'th', 'small']);
  for (const f of srcFiles.filter((x) => /\.(tsx|jsx)$/.test(x.rel))) {
    const code = stripComments(readText(f) ?? '');
    const uses = [...code.matchAll(/<([A-Za-z][\w.]*)\b[^<>]*?\bclassName\s*=\s*(?:"[^"]*\bui-script\b[^"]*"|'[^']*\bui-script\b[^']*'|\{[^}]*\bui-script\b[^}]*\})[^<>]*>([^<]*)/g)];
    if (uses.length > 1) add('warn', 'type-script-place', `${f.rel} marks ${uses.length} lines with ui-script: script lettering is for ONE short line per page.`, 'Keep it on the hero title or tagline only; give the rest the heading font.');
    for (const [, tag, text] of uses) {
      const words = text.replace(/\{[^}]*\}/g, ' x ').trim().split(/\s+/).filter(Boolean);
      if (BANNED_TAGS.has(tag)) add('warn', 'type-script-place', `${f.rel} puts the script font on a <${tag}>: menus, buttons, links and form labels must stay easy to read.`, 'Move class="ui-script" to the hero title or tagline.');
      else if (words.length > 6) add('warn', 'type-script-place', `${f.rel} has a ui-script line of ${words.length} words: script reads well for about 6 words at most.`, 'Shorten the line, or use the heading font for it.');
      else if (/₹|\bRs\.?\s*\d|\d[\d\s-]{7,}\d/.test(text)) add('warn', 'type-script-place', `${f.rel} shows a price or phone number in the script font: numbers must be easy to read.`, 'Keep prices and phone numbers in the body or heading font.');
    }
  }
  for (const f of srcFiles.filter((x) => /\.css$/.test(x.rel))) {
    const css = (readText(f) ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{[^}]*var\(--ui-font-accent\b[^}]*\}/g)) {
      const selector = m[1].trim();
      if (/(^|[\s,>+~(])(html|body|:root|p|button|a|nav|li|input|label|select|textarea|td|th|\*)(?=$|[\s,.:#[>+~)])/.test(selector)) {
        add('warn', 'type-script-place', `${f.rel} gives "${selector.slice(0, 60)}" the script font: it is for one short hero line, not body text, menus, buttons or forms.`, 'Use class="ui-script" on the one line instead.');
      }
    }
  }
  if (preset && !results.some((r) => r.id.startsWith('type-'))) add('ok', 'type-ok', `Lettering preset ${preset.title.replace(/^Lettering: /, '')}: headings in ${preset.fonts[0].family}, about ${kb} KB of fonts at most on a page.`);
}

// ---------- data shapes and API addresses (kit 2.20.0+, docs/KIT_PHASE2.md) ----------
// A schema in backend/schemas/ that the helpers cannot read would make every request that uses it fail, so it is an error. A page that calls
// an /api address no backend route answers is the most common AI-editor slip, so it is a warning that names the file.
{
  const SCHEMA_WORDS = new Set(['type', 'title', 'description', 'properties', 'required', 'additionalProperties', 'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'enum', 'items', 'minItems', 'maxItems', 'default', 'examples', '$schema', '$id']);
  const schemaProblem = (schema, at) => {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return `${at} is not a JSON object`;
    const bad = Object.keys(schema).find((k) => !SCHEMA_WORDS.has(k));
    if (bad) return `${at} uses "${bad}", which the platform's schemas do not support`;
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) return `${at}: additionalProperties may only be false`;
    for (const [name, child] of Object.entries(schema.properties ?? {})) { const p = schemaProblem(child, `${at}.${name}`); if (p) return p; }
    return schema.items ? schemaProblem(schema.items, `${at}[]`) : null;
  };
  const schemaDir = join(backendDir, 'schemas');
  const schemaFiles = existsSync(schemaDir) ? readdirSync(schemaDir).filter((n) => n.endsWith('.json')) : [];
  for (const name of schemaFiles) {
    let problem;
    try { problem = schemaProblem(JSON.parse(readFileSync(join(schemaDir, name), 'utf8')), name.replace(/\.json$/, '')); } catch { problem = 'it is not valid JSON'; }
    if (!/^[a-z0-9][a-z0-9_-]{0,63}\.json$/.test(name)) problem = 'its name must use lowercase letters, digits, - and _';
    if (problem) add('error', 'schema-invalid', `${BACKEND}/schemas/${name}: ${problem}, so every request that checks it would fail.`, 'Use only the words listed at the top of src/platform/schema.ts (type, properties, required, minLength, maxLength, pattern, format, minimum, maximum, enum, items ...).');
  }
  const typesFile = join(frontendDir, 'src', 'types.gen.ts');
  if (schemaFiles.length && hasFrontend) {
    const newest = Math.max(...schemaFiles.map((n) => statSync(join(schemaDir, n)).mtimeMs));
    if (!existsSync(typesFile) || statSync(typesFile).mtimeMs + 1000 < newest) add('warn', 'types-stale', `${FRONTEND}/src/types.gen.ts is missing or older than a schema in ${BACKEND}/schemas/, so the page's types may not match the data.`, 'Run  npm run types .');
  }

  if (hasFrontend && hasBackend) {
    // what the backend answers: every quoted address in its code ("/notes", "/notes/{id}", the helpers' "/forms/" prefixes)
    const known = [];
    for (const f of walk(backendDir, new Set(['__pycache__', '.git', 'node_modules', 'schemas']))) {
      if (!/\.(py|mjs|js)$/.test(f.rel) || /(^|\/)class_(app|log)\.(py|mjs)$/.test(f.rel)) continue; // the route table's own examples answer nothing
      for (const m of (readText(f) ?? '').matchAll(/["'`]\^?(\/[A-Za-z0-9_\-/{}:.$]*)/g)) known.push(m[1].replace(/\$\{[^}]*\}|\$.*$/g, ''));
    }
    known.push('/_jobs/', '/_feedback'); // background jobs and the site's Feedback form are answered by the platform itself
    const segs = (p) => p.split('/').filter(Boolean);
    const wild = (s) => /^[{:]|^\*$/.test(s);
    const answers = (call) => known.some((k) => {
      if (k.length > 1 && k.endsWith('/') && call.startsWith(k)) return true;
      const a = segs(k); const b = segs(call);
      return a.length === b.length && a.every((s, i) => s === b[i] || wild(s) || b[i] === '*');
    });
    const callRe = /\b(?:api|useApi)\s*(?:<[^()]*>)?\(\s*(['"`])(\/[^'"`]*)\1|\buseSend\s*(?:<[^()]*>)?\(\s*['"][A-Z]+['"]\s*,\s*(['"`])(\/[^'"`]*)\3/g;
    const seen = new Set();
    if (known.length > 1) for (const f of walk(join(frontendDir, 'src')).filter((x) => /\.(tsx?|jsx?)$/.test(x.rel))) {
      for (const m of stripComments(readText(f) ?? '').matchAll(callRe)) {
        const call = (m[2] ?? m[4]).split(/[?#]/)[0].replace(/\$\{[^}]*\}/g, '*');
        if (call === '/' || seen.has(`${f.rel} ${call}`) || answers(call)) continue;
        seen.add(`${f.rel} ${call}`);
        add('warn', 'api-route-unknown', `${f.rel} calls /api${call}, but no route in ${BACKEND}/ answers that address: the page would get "No such route".`, `Add the route to the backend (the same address and method), or fix the address in ${f.rel}.`);
      }
    }
  }
}

// ---------- sign-in: use the platform's, never your own ----------
// A login written by hand is the most common way a class project leaks its visitors' accounts. The platform gives every app "Sign in with Google"
// (class_auth, AGENTS.md "Sign-in"), so these are warnings that say what to use instead.
{
  const SIGNIN_FIX = `Use the platform's sign-in instead: class_auth in the backend and useUser() in the page (see AGENTS.md, "Sign-in"). Turn it on with  npm run signin -- on.`;
  const mine = (rel) => /(^|\/)class_auth\.(py|mjs)$/.test(rel);
  const pages = hasFrontend ? walk(join(frontendDir, 'src')).filter((f) => /\.(tsx?|jsx?|vue|svelte)$/.test(f.rel)) : [];
  const server = hasBackend ? walk(backendDir, new Set(['__pycache__', '.git', 'node_modules'])).filter((f) => /\.(py|mjs|js)$/.test(f.rel) && !mine(f.rel)) : [];
  for (const file of pages) {
    const code = stripComments(readText(file) ?? '');
    if (/type\s*=\s*["'{`]*\s*["'`]?password/i.test(code)) add('warn', 'own-login-form', `${file.rel} has a password field: a login of your own.`, SIGNIN_FIX);
    if (/(localStorage|sessionStorage)\.setItem\(\s*['"`][^'"`]*(token|jwt|session|auth|password)/i.test(code)) add('warn', 'token-in-browser-storage', `${file.rel} saves a token or login in the browser's storage.`, `Anything in the browser's storage can be read by any script on the page. ${SIGNIN_FIX}`);
  }
  for (const file of server) {
    const code = stripComments(readText(file) ?? '');
    if (/['"]\/(login|signin|sign-in|signup|sign-up|register)['"]/i.test(code)) add('warn', 'own-login-route', `${file.rel} has a login or sign-up route of your own.`, SIGNIN_FIX);
    if (/(bcrypt|check_password|pbkdf2|scrypt|jsonwebtoken)|jwt\.(encode|decode|sign|verify)\s*\(/i.test(code)) add('warn', 'own-password-or-token-code', `${file.rel} hashes passwords or makes tokens itself.`, SIGNIN_FIX);
  }
  if (!results.some((r) => ['own-login-form', 'token-in-browser-storage', 'own-login-route', 'own-password-or-token-code'].includes(r.id))) add('ok', 'signin-ok', 'No login of your own: sign-in, if you use it, comes from the platform.');
}

// ---------- secrets anywhere in the project ----------
const PATTERNS = [
  ['secret-token', /mds_[A-Za-z0-9_-]{16,}/, 'a portal token'],
  ['secret-key', /sk-or-v1-[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{32,}/, 'an AI API key'],
  ['secret-key', /AKIA[0-9A-Z]{16}/, 'an AWS access key'],
  ['secret-key', /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  ['secret-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
];
let secretsFound = false;
for (const file of walk(root)) {
  if (/\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|zip|pdf|lock)$/i.test(file.rel) || file.rel.endsWith('package-lock.json')) continue;
  if (file.rel === '.env.local') continue; // where `npm run login` keeps the token; the checks below refuse it if git would track it
  const text = readText(file);
  if (text === null) continue;
  for (const [id, pattern, label] of PATTERNS) {
    if (pattern.test(text)) {
      secretsFound = true;
      add('error', id, `${file.rel} contains ${label}.`, id === 'secret-token'
        ? 'Remove it from the file. The portal token only goes into the GitHub secret PORTAL_TOKEN (and `npm run login` keeps it in .env.local, which stays on your computer). If it was ever pushed, ask your teacher to regenerate it.'
        : 'Remove it from the file and revoke the key (it counts as leaked once pushed). Backend secrets go in the portal\'s Environment variables.');
    }
  }
}
if (!secretsFound) add('ok', 'secrets-ok', 'No keys or tokens found in your files.');

// ---------- media resources (resources/ and MEDIA.md) ----------
{
  const resourcesDir = join(root, 'resources');
  const catalogPath = join(resourcesDir, 'catalog.json');
  const mediaToolPath = [join(root, 'tools', 'media.mjs'), join(dirname(fileURLToPath(import.meta.url)), 'media.mjs')].find(existsSync);
  const mediaMod = mediaToolPath ? await import(pathToFileURL(mediaToolPath).href).catch(() => null) : null;
  let siteCfg = null;
  if (hasFrontend) { try { siteCfg = JSON.parse(readFileSync(join(frontendDir, 'src', 'site.json'), 'utf8')); } catch { /* reported above */ } }
  const under18 = Boolean(siteCfg?.audience?.under18);

  const usedIds = new Map(); // id -> first rel path
  if (hasFrontend) {
    const ownFrontend = walk(join(frontendDir, 'src')).filter((f) => /\.(tsx?|jsx?)$/.test(f.rel) && !/(^|\/)platform\//.test(f.rel));
    const htmlFiles = walk(frontendDir, new Set([...SKIP, 'src', 'public'])).filter((f) => f.rel.endsWith('.html'));
    for (const f of [...ownFrontend, ...htmlFiles]) {
      const code = stripComments(readText(f) ?? '');
      const rawMedia = code.match(/['"`]\/media\/[^'"`\s]+['"`]/);
      if (rawMedia) {
        add('error', 'media-raw-path', `${f.rel} uses a raw ${rawMedia[0]} path instead of <Media id="..." /> or media('...').`, 'Use <Media id="..." /> (or media("...") from ./platform) so alt text, sizes and EXIF-stripped files stay in sync with resources/catalog.json.');
      }
      if (!f.rel.endsWith('.html')) {
        for (const m of code.matchAll(/<Media\b[^>]*\bid\s*=\s*["']([^"']+)["']|\bmedia\(\s*["']([^"']+)["']\s*\)/g)) {
          const id = m[1] ?? m[2];
          if (id && !usedIds.has(id)) usedIds.set(id, f.rel);
        }
      }
    }
  }

  let catalog = null;
  if (existsSync(catalogPath)) {
    try {
      catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    } catch {
      add('error', 'media-catalog-invalid', 'resources/catalog.json is not valid JSON.', 'Fix the JSON syntax in resources/catalog.json or run  npm run media  after repairing it.');
    }
    if (catalog && mediaMod) {
      const schemaErrors = mediaMod.validateCatalog(catalog);
      if (schemaErrors.length) {
        add('error', 'media-catalog-invalid', `resources/catalog.json failed the schema: ${schemaErrors[0]}`, 'Fix resources/catalog.json so every item matches tools/media/catalog.schema.json (see MEDIA.md).');
      }
    }
  } else if (existsSync(resourcesDir) && mediaMod && mediaMod.scanResources(root).files.length > 0) {
    add('warn', 'media-unscanned', 'resources/ has files, but resources/catalog.json does not exist yet.', 'Run  npm run media  to scan your files and create resources/catalog.json.');
  }

  const items = Array.isArray(catalog?.items) ? catalog.items : [];
  const byId = new Map(items.filter((i) => i && typeof i.id === 'string').map((i) => [i.id, i]));
  for (const [id, rel] of usedIds) {
    const item = byId.get(id);
    if (!item) {
      add('error', 'media-unknown-id', `${rel} uses media id "${id}", which is not in resources/catalog.json.`, 'Use an id from resources/catalog.json, or add the file to resources/ and run  npm run media .');
    } else if (item.status !== 'ready' || item.publish !== true) {
      add('warn', 'media-not-published', `${rel} uses "${id}", which is not published yet (status "${item.status}", publish ${item.publish}).`, 'Approve it in resources/catalog.json (status: "ready", publish: true) and run  npm run media .');
    }
  }

  if (existsSync(resourcesDir) && mediaMod) {
    const scan = mediaMod.scanResources(root);
    for (const u of scan.unsafe) {
      add('error', u.svgUnsafe ? 'media-svg-unsafe' : 'media-unsafe-file', `resources/${u.file}: ${u.reason}.`, 'Remove this file from resources/ (or fix the SVG so it has no scripts, <image>, or outside links).');
    }
    if (scan.totalBytes > mediaMod.MAX_FOLDER_BYTES) {
      add('warn', 'media-folder-large', `resources/ is ${(scan.totalBytes / 1048576).toFixed(1)} MB (over ${mediaMod.MAX_FOLDER_BYTES / 1048576} MB).`, 'Keep media compact so project sync and repository clones stay fast.');
    }
    const diskByPath = new Map(scan.files.map((f) => [f.file, f]));
    const unsafeByPath = new Set(scan.unsafe.map((u) => u.file));
    const catalogPaths = new Set(items.map((i) => i?.file).filter(Boolean));
    const unscanned = scan.files.filter((f) => !catalogPaths.has(f.file));
    if (unscanned.length) {
      add('warn', 'media-unscanned', `${unscanned.length} file(s) in resources/ have no catalog entry yet (${unscanned.slice(0, 3).map((f) => f.file).join(', ')}).`, 'Run  npm run media  to add them to resources/catalog.json.');
    }
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (!item.file || (!diskByPath.has(item.file) && !unsafeByPath.has(item.file))) {
        add('warn', 'media-file-missing', `resources/catalog.json lists "${item.id}" (${item.file}), which is missing from resources/.`, 'Restore the file, or run  npm run media -- --prune  to remove missing entries.');
      }
      if (item.kind === 'image' && item.status === 'ready' && item.publish === true && !item.decorative && !String(item.alt ?? '').trim()) {
        add('error', 'media-alt-missing', `Media "${item.id}" is ready to publish with no alt text.`, 'Add a short description in "alt" in resources/catalog.json (or set "decorative": true if it is purely decoration).');
      }
      if (item.people === 'children' && item.consent !== 'yes' && item.publish === true) {
        add('error', 'media-children-consent', `Media "${item.id}" shows children without recorded consent ("consent": "yes").`, 'Get parent/guardian consent and set "consent": "yes", or set "publish": false (or move it to resources/private/).');
      } else if (under18 && item.publish === true && (item.status === 'ready' || (item.people && item.people !== 'none')) && item.people !== 'none' && item.consent !== 'yes') {
        add('error', 'media-under18-consent', `This app may have under-18 visitors (site.json) and media "${item.id}" has people (${item.people || 'unreviewed'}) without consent.`, 'Set "people": "none" if no one is pictured, or get consent ("consent": "yes"), or set "publish": false.');
      }
      if (item.source === 'stock' && !String(item.licence ?? '').trim()) {
        add('warn', 'media-stock-licence', `Stock media "${item.id}" has no licence recorded.`, 'Record the licence (for example "CC0" or "Unsplash") in resources/catalog.json.');
      }
      const bytes = diskByPath.get(item.file)?.bytes ?? item.bytes ?? 0;
      if (item.kind !== 'video' && bytes > mediaMod.MAX_FILE_BYTES) {
        add('error', 'media-too-large', `Media "${item.id}" (${item.file}) is ${(bytes / 1048576).toFixed(1)} MB; the limit is ${mediaMod.MAX_FILE_BYTES / 1048576} MB.`, 'Shrink or compress the file under 5 MB (or move it to resources/private/ if it is reference only).');
      } else if (item.kind === 'image' && bytes > mediaMod.BIG_IMAGE_BYTES) {
        add('warn', 'media-big-image', `Media "${item.id}" (${item.file}) is ${Math.round(bytes / 1024)} KB (over 500 KB): big pictures load slowly on phones.`, 'Resize to about 1600 px wide or save as .webp / .jpg.');
      } else if (item.kind === 'video' && bytes > mediaMod.BIG_VIDEO_BYTES) {
        add('warn', 'media-big-video', `Video "${item.id}" (${item.file}) is ${(bytes / 1048576).toFixed(1)} MB (over 20 MB).`, 'Host large videos on YouTube or Vimeo and link to them instead (project sync also skips files over 5 MB).');
      } else if (item.kind === 'video' && bytes > mediaMod.MAX_FILE_BYTES) {
        add('warn', 'media-video-sync-limit', `Video "${item.id}" (${item.file}) is ${(bytes / 1048576).toFixed(1)} MB (over 5 MB): project sync (npm run push) will skip it.`, 'Keep videos under 5 MB or embed a YouTube link.');
      }
    }
    if (items.length && !results.some((r) => r.id.startsWith('media-') && r.level === 'error')) {
      add('ok', 'media-ok', `Media catalog (${items.length} item${items.length === 1 ? '' : 's'}) looks right.`);
    }
  }
}

// ---------- git hygiene ----------
const gitignore = join(root, '.gitignore');
if (!existsSync(gitignore)) {
  add('error', 'gitignore-missing', '.gitignore is missing.', 'Create a file named .gitignore in the project folder with at least these lines (your AI editor can do it): .env  .env.*  *.local  node_modules/  dist/  __pycache__/  .kit-backup/ . It keeps secrets and build output out of GitHub.');
} else {
  const lines = readFileSync(gitignore, 'utf8').split(/\r?\n/).map((l) => l.trim());
  if (!lines.some((l) => ['.env', '.env*', '.env.*', '*.local'].includes(l))) add('error', 'gitignore-env', '.gitignore does not exclude .env files.', 'Add the lines  .env  and  .env.*  (and  *.local ) to .gitignore.');
}
const tracked = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
if (tracked.status === 0) {
  const list = tracked.stdout.split(/\r?\n/).filter(Boolean);
  for (const name of list.filter((n) => /(^|\/)\.env(\.[^/]*)?$/.test(n) && !n.endsWith('.env.example') || /\.local$/.test(n))) {
    add('error', 'env-committed', `${name} is tracked by git, so it goes to GitHub.`, `Run  git rm --cached ${name}  and commit. If it held a key or token, treat it as leaked: revoke it.`);
  }
  if (list.some((n) => /^knowledge\//.test(n))) add('warn', 'knowledge-committed', 'Books in knowledge/ are tracked by git, so they go to GitHub.', 'If the repository is public, anyone can download them (and many books are copyrighted). Run  git rm -r --cached knowledge  and commit; keep the line  knowledge/  in .gitignore. The books are uploaded from your computer by  npm run knowledge  (it also runs on  npm run deploy ).');
  if (list.some((n) => /^resources\/private\//.test(n))) add('warn', 'media-private-committed', 'Files in resources/private/ are tracked by git.', 'Run  git rm -r --cached resources/private  and commit; keep  resources/private/  in .gitignore.');
  if (list.some((n) => new RegExp(`^${FRONTEND}/public/media/`).test(n))) add('warn', 'media-generated-committed', `Generated files in ${FRONTEND}/public/media/ are tracked by git.`, `Run  git rm -r --cached ${FRONTEND}/public/media  and commit; prebuild generates them from resources/.`);
  if (list.some((n) => /(^|\/)node_modules\//.test(n))) add('warn', 'node-modules-committed', 'node_modules is tracked by git.', 'Run  git rm -r --cached frontend/node_modules  and commit; the build installs packages itself.');
}

// ---------- deploy wiring and tools ----------
const workflows = existsSync(join(root, '.github', 'workflows')) ? readdirSync(join(root, '.github', 'workflows')).filter((n) => /\.ya?ml$/.test(n)) : [];
// a workflow deploys when it runs portal-deploy.mjs itself (older kits) or tools/ci.mjs, which runs it (kit 2.21.0)
const wired = workflows.some((n) => /portal-deploy\.mjs|tools\/ci\.mjs/.test(readFileSync(join(root, '.github', 'workflows', n), 'utf8')));
if (!wired) add('warn', 'workflow-missing', 'No GitHub workflow runs portal-deploy.mjs (or tools/ci.mjs), so pushing will not deploy.', 'Restore .github/workflows/deploy.yml from the kit.');
else if (!existsSync(join(root, 'portal-deploy.mjs'))) add('warn', 'deploy-tool-missing', 'portal-deploy.mjs is missing, so the workflow will fail.', 'Restore portal-deploy.mjs from the kit (it sits at the top of the project).');
else add('ok', 'workflow-ok', 'The deploy workflow is in place (add the PORTAL_TOKEN secret on GitHub once).');
if (Number(process.versions.node.split('.')[0]) < 22) add('warn', 'node-version', `You are running Node ${process.versions.node}; the platform uses Node 22.`, 'Install Node 22 (npm run doctor).');

// ---------- baseline score: how many of the nine baseline items are in place (shown in the report) ----------
let baselineScore = null;
if (config.appBaseline === true && hasFrontend) {
  const failing = new Set(results.filter((r) => r.level !== 'ok').map((r) => r.id));
  const items = [['baseline-shell'], ['baseline-404'], ['baseline-meta'], ['baseline-lang'], ['baseline-privacy'], ['baseline-site-name', 'baseline-site-json'], ['baseline-share-image'], ['baseline-img-alt', 'baseline-clickable-div'], ['baseline-big-image', 'baseline-big-bundle']];
  baselineScore = { points: items.filter((ids) => !ids.some((id) => failing.has(id))).length, of: items.length };
  add('ok', 'baseline-score', `App baseline score: ${baselineScore.points} of ${baselineScore.of}.`);
}

// ---------- build level (LEVELS.md): what the chosen level still asks for (skipped with --no-level, which `npm run level -- verify` uses) ----------
if (!args.includes('--no-level')) {
  try {
    const { evaluateGates, readState } = await import('./level.mjs');
    const gates = evaluateGates(root);
    for (const g of gates) add(g.level, g.id, g.text, g.fix);
    const state = readState(root);
    if (state && !gates.some((g) => g.level !== 'ok')) add('ok', 'level-ok', `Build level ${state.level}: everything it asks for is in place.`);
  } catch { /* no level.mjs next to this check (the copy bundled in the editor package): nothing to add */ }
}

// ---------- report ----------
const errors = results.filter((r) => r.level === 'error');
const warnings = results.filter((r) => r.level === 'warn');
if (asJson) {
  console.log(JSON.stringify({ ok: errors.length === 0, errors: errors.length, warnings: warnings.length, ...(baselineScore ? { baselineScore } : {}), results }, null, 2));
} else {
  console.log('Platform check');
  for (const r of results) {
    const icon = { ok: '✔', warn: '⚠', error: '✖' }[r.level];
    console.log(`${icon} ${r.level === 'ok' ? '' : `[${r.id}] `}${r.text}${r.fix ? `\n    fix: ${r.fix}` : ''}`);
  }
  console.log(errors.length ? `\n${errors.length} problem(s) to fix${warnings.length ? `, ${warnings.length} warning(s)` : ''}. Fix the ✖ items and run: npm run check\nStuck? Paste this whole output to your AI assistant.` : `\nAll good${warnings.length ? ` (${warnings.length} warning(s) above)` : ''}. Push to GitHub to deploy.`);
}
process.exitCode = errors.length ? 1 : 0;
if (!asJson) await import('./update-notice.mjs').then((m) => m.updateNotice(root)).catch(() => {}); // one quiet line when a newer kit exists (terminal only)
