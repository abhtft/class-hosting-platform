// The new portal app (portal/, built into web/app/; docs/PORTAL_APP.md). No browser and no npm install needed: these checks read files.
//   - web/app/ was rebuilt after the last change to its sources (build.json holds their hash)
//   - the built page loads only files that exist, and the publish step ships them
//   - the bundle stays inside its budget
//   - house rules for the sources: no inline styles without a reason, no blue, every user-facing word in strings.ts
//   - embed mode of the classic pages (web/embed.js)
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const app = join(root, 'web', 'app');
const src = join(root, 'portal', 'src');
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

// ---- the build is current ----
const { sourceHash } = await import(pathToFileURL(join(root, 'portal', 'scripts', 'source-hash.mjs')).href);
const stamp = JSON.parse(readFileSync(join(app, 'build.json'), 'utf8'));
assert.equal(stamp.sources, sourceHash(), 'web/app/ is older than portal/ (or web/inbox.js, web/cards.js, tokens.css): run `npm run build` in portal/ and commit web/app/');

// ---- the page loads only files that exist ----
const index = readFileSync(join(app, 'index.html'), 'utf8');
const refs = [...index.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
assert.ok(refs.some((r) => r.endsWith('.js')) && refs.some((r) => r.endsWith('.css')), 'the page loads its script and style');
for (const ref of refs) assert.ok(existsSync(join(app, ref)), `${ref} is in web/app/`);
assert.ok(!/src="\/assets\//.test(index), 'paths are relative, so the app works at /app/ and under any prefix');
const built = walk(app).map((p) => relative(app, p).split('\\').join('/'));
for (const file of built.filter((f) => f.endsWith('.css'))) {
  for (const [, url] of readFileSync(join(app, file), 'utf8').matchAll(/url\(([^)]+)\)/g)) {
    if (/^(data:|#)/.test(url)) continue;
    assert.ok(existsSync(join(app, dirname(file), url.replace(/["']/g, ''))), `${file} uses ${url}, which is in web/app/`);
  }
}
assert.ok(!built.some((f) => f.endsWith('.map')), 'no source maps are published');

// ---- the publish step ships the app ----
const { portalPageFiles } = await import(pathToFileURL(join(root, 'starter', 'publish-files.mjs')).href);
const pages = new Map(portalPageFiles(root));
for (const f of built) assert.ok(pages.has(`app/${f}`), `app/${f} is published`);
assert.ok(pages.has('teacher.html') && pages.has('student.html'), 'the classic pages are still published');
const admin = readFileSync(join(root, 'admin.mjs'), 'utf8');
for (const ext of new Set(built.map((f) => f.slice(f.lastIndexOf('.'))))) assert.ok(admin.includes(`'${ext}':`), `portal-publish knows the content type of ${ext} files`);

// ---- bundle budget (decision 13): what a teacher downloads on first open (the scripts index.html loads), and everything together ----
const BUDGET_KB = { first: 650, js: 1600, css: 80 };
const kb = (files) => files.reduce((n, f) => n + statSync(join(app, f)).size, 0) / 1024;
const size = (ext) => kb(built.filter((f) => f.endsWith(ext)));
const first = kb([...index.matchAll(/(?:src|href)="\.\/([^"]+\.js)"/g)].map((m) => m[1]));
assert.ok(first > 0, 'index.html loads a script');
assert.ok(first <= BUDGET_KB.first, `the first page loads ${Math.round(first)} KB of scripts, over the ${BUDGET_KB.first} KB budget`);
assert.ok(size('.js') <= BUDGET_KB.js, `scripts are ${Math.round(size('.js'))} KB in all, over the ${BUDGET_KB.js} KB budget`);
assert.ok(size('.css') <= BUDGET_KB.css, `styles are ${Math.round(size('.css'))} KB, over the ${BUDGET_KB.css} KB budget`);

// ---- house rules for the sources ----
const sources = walk(src).filter((p) => /\.(tsx?|css)$/.test(p));
for (const file of sources) {
  const text = readFileSync(file, 'utf8');
  const name = relative(root, file);
  text.split('\n').forEach((line, i) => {
    if (/\bstyle=\{/.test(line) && !/inline-style-ok/.test(line) && !/inline-style-ok/.test(text.split('\n')[i - 1] ?? '')) {
      assert.fail(`${name}:${i + 1} uses an inline style. Use a class, or add a comment "inline-style-ok: <why>" (only for values computed at run time).`);
    }
  });
  assert.ok(!/\b(?:bg|text|border|fill|stroke|ring|from|to)-(?:blue|sky|indigo)-\d/.test(text), `${name} uses a blue colour: the portal is neutral (decision 10)`);
  assert.ok(!/#(?:2563eb|2d5bd8|3b82f6|1d4ed8|6c93ff)\b/i.test(text), `${name} uses a blue colour: the portal is neutral (decision 10)`);
}
// every word a person reads comes from strings.ts: a JSX text node of two or more words in a page is a slip
for (const file of sources.filter((p) => p.endsWith('.tsx') && !p.endsWith('StyleGuide.tsx'))) {
  const text = readFileSync(file, 'utf8');
  const stray = [...text.matchAll(/>\s*([A-Z][a-z]+(?: [a-z]+){2,}[.!?]?)\s*</g)].map((m) => m[1]);
  assert.deepEqual(stray, [], `${relative(root, file)} has words that belong in portal/src/lib/strings.ts: ${stray.join(' | ')}`);
}

// ---- embed mode of the classic pages ----
const { embedMode } = await import(pathToFileURL(join(root, 'web', 'embed.js')).href);
assert.equal(embedMode(''), null, 'no ?embed: the classic page as it was');
assert.equal(embedMode('?classic'), null);
assert.deepEqual(embedMode('?embed=library&theme=dark'), { what: 'library', id: '', section: '', theme: 'dark' });
assert.deepEqual(embedMode('?embed=drawer&id=abc123'), { what: 'drawer', id: 'abc123', section: '', theme: '' });
assert.equal(embedMode('?embed=domain,backend').what, 'domain,backend');
assert.equal(embedMode('?embed=<script>'), null, 'only plain names are accepted');
assert.equal(embedMode('?embed=x&theme=evil').theme, '', 'an unknown theme is ignored');
const teacherJs = readFileSync(join(root, 'web', 'teacher.js'), 'utf8');
const studentJs = readFileSync(join(root, 'web', 'student.js'), 'utf8');
assert.ok(teacherJs.includes('startEmbed(EMBED)') && studentJs.includes('startEmbed(EMBED)'), 'both classic pages switch into embed mode when asked');
assert.match(readFileSync(join(root, 'web', 'shared.css'), 'utf8'), /body\.embed \.topbar/, 'embed mode hides the classic header');
assert.match(readFileSync(join(root, 'web', 'shared.css'), 'utf8'), /body\.embed-drawer dialog\.drawer\[open\]/, 'only embed=drawer flattens the classic drawer inside the frame');
assert.match(readFileSync(join(root, 'web', 'shared.css'), 'utf8'), /body\.embed-drawer #toolbar,\s*body\.embed-drawer #panel/, 'embed=drawer hides the project list behind the drawer');

console.log('portal app: build current, files present and published, budget kept, house rules kept, embed mode');
