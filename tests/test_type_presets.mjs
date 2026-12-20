// Lettering presets (F-lettering): the six presets in the add-on catalogue, the rules for a preset, and add / remove / verify on a project with a pretend npm.
//   node tests/test_type_presets.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const kitTools = join(repo, 'starter', 'template', 'tools');
const addons = await import(pathToFileURL(join(kitTools, 'addons.mjs')).href);
const catalogDir = join(kitTools, 'addons');
const catalog = JSON.parse(readFileSync(join(catalogDir, 'catalog.json'), 'utf8'));
const readReal = (path) => (existsSync(join(catalogDir, path)) ? readFileSync(join(catalogDir, path)) : null);
const clone = (value) => JSON.parse(JSON.stringify(value));
const say = (m) => console.log(`  ok  ${m}`);
const work = mkdtempSync(join(tmpdir(), 'type-presets-'));
const presets = catalog.addons.filter((e) => e.kind === 'preset');

// ---------- the six presets ----------
{
  assert.deepEqual(addons.validateCatalog(catalog, readReal), []);
  assert.deepEqual(presets.map((e) => e.id), ['type-classic', 'type-modern', 'type-warm', 'type-celebration', 'type-friendly', 'type-hindi-first']);
  const kinds = new Set(presets.flatMap((e) => e.fits));
  for (const k of ['coaching', 'portfolio', 'shop', 'community', 'tool', 'event']) assert.ok(kinds.has(k), `some preset fits ${k}`);
  for (const e of presets) {
    assert.equal(e.license, 'OFL-1.1');
    assert.ok(addons.presetBudgetKb(e) <= addons.FONT_BUDGET_KB, `${e.id} stays inside the font budget`);
    const css = readReal(e.file.from).toString('utf8');
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/@import|https?:/.test(body), `${e.id}: nothing from another site`);
    assert.match(body, /--ui-font-display:/);
    assert.equal(/--ui-font-accent:/.test(body), e.fonts.some((f) => f.role === 'accent'), `${e.id}: an accent token only with an accent font`);
    assert.match(body, /font-family: '[^']+ Fallback';[\s\S]*?size-adjust: [\d.]+%;[\s\S]*?ascent-override/, `${e.id}: a size-matched fallback face`);
    assert.ok([...body.matchAll(/^\s+font-display: (\w+)/gm)].every((m) => m[1] === 'swap'), `${e.id}: every font swaps in`);
    for (const [, url] of body.matchAll(/url\('([^']+)'\)/g)) {
      const pkg = url.match(/^\.\.\/node_modules\/(@fontsource(?:-variable)?\/[a-z0-9-]+)\//)[1];
      assert.ok(e.fonts.some((f) => f.package === pkg), `${e.id}: ${url} is one of its own fonts`);
    }
    // a Devanagari file has a Devanagari-only range, so it downloads only on a page with Hindi letters
    for (const face of body.split('@font-face').filter((f) => /devanagari-\d+-normal/.test(f))) assert.match(face, /unicode-range: U\+0900-097F,U\+1CD0-1CF9,U\+A830-A839,U\+A8E0-A8FF;/);
    assert.equal(addons.presetHasHindi(e), e.id !== 'type-modern', `${e.id}: Hindi headings`);
  }
  const warm = presets.find((e) => e.id === 'type-warm');
  assert.equal(addons.presetBudgetKb(warm), Math.max(...presets.map((e) => addons.presetBudgetKb(e))), 'warm and handmade is the heaviest preset');
  say(`six presets, every kind of app covered, OFL fonts from the project's own packages only, swap and size-matched fallbacks, Devanagari only on Hindi pages, heaviest ${addons.presetBudgetKb(warm)} KB of ${addons.FONT_BUDGET_KB}`);
}

// ---------- the rules for a preset ----------
{
  const problems = (change, read = readReal) => { const c = clone(catalog); change(c.addons.find((e) => e.id === 'type-warm'), c); return addons.validateCatalog(c, read); };
  const withCss = (text) => (path) => (path === 'files/type/warm.css' ? Buffer.from(text) : readReal(path));
  const fixHash = (text) => (e) => { e.file.sha256 = addons.fileHashOf(Buffer.from(text)); };
  const cases = [
    [problems((e) => { e.fonts[1].role = 'display'; }), /exactly one font with role "display"/],
    [problems((e) => { e.fonts[0].package = 'some-font'; }), /not a Fontsource package/],
    [problems((e) => { e.fonts[0].version = '^5.3.1'; }), /exact/],
    [problems((e) => { e.packages = e.packages.slice(1); }), /package list must include/],
    [problems((e) => { e.packages[0].license = 'GPL-3.0'; }), /not accepted/],
    [problems((e) => { e.fonts[2].devanagariKb = 190; }), /budget is 200 KB/],
    [problems((e) => { e.fits = ['wedding']; }), /fits must list kinds/],
    [problems((e) => { e.file.sha256 = '0'.repeat(64); }), /checksum of files\/type\/warm.css does not match/],
    [problems((e) => { e.file.from = 'files/other.css'; }), /files\/type\/<name>.css/],
    [problems((e) => { e.howto = 'Load it from https://fonts.example/x and use it everywhere on the page.'; }), /web link/],
  ];
  const evil = [
    ["@import url('x.css');\n:root { --ui-font-display: x; }\n", /may not import anything/],
    ["@font-face { src: url('../node_modules/@fontsource/roboto/files/roboto-latin-400-normal.woff2'); }\n:root { --ui-font-display: x; }\n", /not a font file of the preset's own packages/],
    ["@font-face { src: url('../node_modules/@fontsource/kalam/files/../../evil/x.woff2'); }\n:root { --ui-font-display: x; }\n", /not a font file/],
    ['@font-face { src: url(../x.woff2); }\n:root { --ui-font-display: x; }\n', /must be quoted/],
    [':root { --ui-font: x; }\n', /must set --ui-font-display/],
  ];
  for (const [text, what] of evil) cases.push([problems(fixHash(text), withCss(text)), what]);
  for (const [found, what] of cases) assert.ok(found.some((p) => what.test(p)), `${what} -> ${found.join(' | ')}`);
  say('the rules catch: two heading fonts, a font from outside Fontsource, a loose version, a missing or unaccepted package, a preset over 200 KB, an unknown kind, a changed or misplaced CSS file, an @import, a file of another package or outside it, an unquoted url, no heading token, a link in the guide');
}

// ---------- add, verify, remove on a project ----------
const integrity = (n) => `sha512-${Buffer.alloc(64, n).toString('base64')}`;
const MAIN = "import React from 'react'\nimport ReactDOM from 'react-dom/client'\nimport App from './App'\nimport './styles.css'\n\nReactDOM.createRoot(document.getElementById('root')!).render(<App />)\n";
function makeProject(name, main = MAIN) {
  const root = join(work, name);
  mkdirSync(join(root, 'tools'), { recursive: true });
  cpSync(catalogDir, join(root, 'tools', 'addons'), { recursive: true });
  writeFileSync(join(root, 'platform.json'), JSON.stringify({ frontend: 'frontend' }));
  mkdirSync(join(root, 'frontend', 'src'), { recursive: true });
  writeFileSync(join(root, 'frontend', 'src', 'main.tsx'), main);
  writeFileSync(join(root, 'frontend', 'package.json'), JSON.stringify({ name: 'frontend', dependencies: { react: '^19.0.0' } }, null, 2));
  writeFileSync(join(root, 'frontend', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/react': { version: '19.0.0', integrity: integrity(1) } } }, null, 2));
  return root;
}
const readJson = (root, path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
/** A pretend npm: "install a@1 b@2" puts each in package.json and its approved entry in the lock file; `extra` adds a package nobody approved. */
function fakeNpm(root, { extra = {} } = {}) {
  const calls = [];
  const approved = catalog.addons.flatMap((e) => e.packages ?? []);
  return {
    calls,
    install(cwd, spec) {
      calls.push(['install', spec]);
      const pkg = readJson(root, 'frontend/package.json');
      const lock = readJson(root, 'frontend/package-lock.json');
      for (const one of spec.split(' ')) {
        const at = one.lastIndexOf('@');
        const [name, version] = [one.slice(0, at), one.slice(at + 1)];
        pkg.dependencies[name] = version;
        const p = approved.find((x) => x.name === name && x.version === version);
        lock.packages[`node_modules/${name}`] = { version, integrity: p.integrity, license: p.license };
      }
      Object.assign(lock.packages, extra);
      writeFileSync(join(cwd, 'package.json'), JSON.stringify(pkg, null, 2));
      writeFileSync(join(cwd, 'package-lock.json'), JSON.stringify(lock, null, 2));
      return { ok: true, out: '' };
    },
    uninstall(cwd, names) {
      calls.push(['uninstall', names]);
      const pkg = readJson(root, 'frontend/package.json');
      for (const name of names.split(' ')) delete pkg.dependencies[name];
      writeFileSync(join(cwd, 'package.json'), JSON.stringify(pkg, null, 2));
      return { ok: true, out: '' };
    },
    restore() { calls.push(['restore']); return { ok: true, out: '' }; },
  };
}

{
  const root = makeProject('warm');
  const npm = fakeNpm(root);
  const result = addons.add(root, 'type-warm', { npm });
  assert.equal(result.ok, true, result.message);
  const at = (name) => [name, '5.3.1'].join('@');
  assert.deepEqual(npm.calls, [['install', ['@fontsource/dm-serif-display', '@fontsource/dancing-script', '@fontsource/kalam'].map(at).join(' ')]]);
  const deps = readJson(root, 'frontend/package.json').dependencies;
  for (const name of ['@fontsource/dm-serif-display', '@fontsource/dancing-script', '@fontsource/kalam']) assert.equal(deps[name], '5.3.1', `${name} exactly`);
  assert.equal(readFileSync(join(root, 'frontend', 'src', 'type-preset.css'), 'utf8'), readReal('files/type/warm.css').toString('utf8'));
  const main = readFileSync(join(root, 'frontend', 'src', 'main.tsx'), 'utf8');
  assert.ok(main.includes("import './type-preset.css'\nimport './styles.css'"), 'the preset is imported just before the student\'s own styles');
  const record = readJson(root, 'addons.json').added['type-warm'];
  assert.equal(record.kind, 'preset');
  assert.deepEqual(record.packages.map((p) => p.name), ['@fontsource/dm-serif-display', '@fontsource/dancing-script', '@fontsource/kalam']);
  assert.match(readFileSync(join(root, 'skills', 'type-warm.md'), 'utf8'), /class="ui-script"/);
  assert.equal(addons.verify(root).ok, true, addons.verify(root).lines.join('\n'));
  assert.equal(addons.add(root, 'type-warm', { npm }).ok, true, 'adding twice is harmless');

  // one preset per site
  const second = addons.add(root, 'type-classic', { npm });
  assert.equal(second.ok, false);
  assert.match(second.message, /already has the lettering preset type-warm/);
  assert.equal(npm.calls.length, 1, 'the refusal touched nothing');

  // verify notices a changed font version and a removed import
  const pkg = readJson(root, 'frontend/package.json');
  pkg.dependencies['@fontsource/kalam'] = '5.2.0';
  writeFileSync(join(root, 'frontend', 'package.json'), JSON.stringify(pkg, null, 2));
  assert.ok(addons.verify(root).lines.some((l) => /@fontsource\/kalam is 5.2.0 but 5.3.1/.test(l)));
  pkg.dependencies['@fontsource/kalam'] = '5.3.1';
  writeFileSync(join(root, 'frontend', 'package.json'), JSON.stringify(pkg, null, 2));

  const removed = addons.remove(root, 'type-warm', { npm });
  assert.equal(removed.ok, true, removed.message);
  assert.deepEqual(npm.calls.at(-1), ['uninstall', '@fontsource/dm-serif-display @fontsource/dancing-script @fontsource/kalam']);
  assert.equal(readFileSync(join(root, 'frontend', 'src', 'main.tsx'), 'utf8'), MAIN, 'removal gives back the exact main.tsx');
  assert.ok(!existsSync(join(root, 'frontend', 'src', 'type-preset.css')));
  assert.ok(!existsSync(join(root, 'addons.json')));
  say('a preset: its three fonts at exact versions, its CSS and one import line before styles.css; verify passes and then notices a changed font; one preset per site; removal gives back the exact main.tsx');
}

{
  // a package nobody approved: nothing is kept
  const root = makeProject('unapproved');
  const npm = fakeNpm(root, { extra: { 'node_modules/left-pad': { version: '1.3.0', integrity: integrity(9) } } });
  const result = addons.add(root, 'type-classic', { npm });
  assert.equal(result.ok, false);
  assert.match(result.message, /left-pad.1\.3\.0 is not on the teacher's approved list/);
  assert.deepEqual(readJson(root, 'frontend/package.json').dependencies, { react: '^19.0.0' });
  assert.equal(readFileSync(join(root, 'frontend', 'src', 'main.tsx'), 'utf8'), MAIN);
  assert.ok(!existsSync(join(root, 'frontend', 'src', 'type-preset.css')) && !existsSync(join(root, 'addons.json')));

  // a main.tsx with no styles.css import: refused, and the fonts are taken out again
  const own = makeProject('own-main', "import App from './App'\nimport './index.css'\n");
  const npm2 = fakeNpm(own);
  const refused = addons.add(own, 'type-friendly', { npm: npm2 });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /place to add it was not found[\s\S]*font packages were taken out again/);
  assert.deepEqual(readJson(own, 'frontend/package.json').dependencies, { react: '^19.0.0' });
  assert.deepEqual(npm2.calls.at(-1), ['restore']);
  assert.ok(!existsSync(join(own, 'frontend', 'src', 'type-preset.css')) && !existsSync(join(own, 'skills')));
  say('a preset that brings an unapproved package, or a main.tsx without styles.css, leaves the project exactly as it was');
}

{
  // the Inter module and the Clean and modern preset share a package: removing the preset keeps it
  const root = makeProject('inter');
  const npm = fakeNpm(root);
  assert.equal(addons.add(root, 'font-inter', { npm }).ok, true);
  assert.equal(addons.add(root, 'type-modern', { npm }).ok, true);
  const removed = addons.remove(root, 'type-modern', { npm });
  assert.equal(removed.ok, true);
  assert.ok(!npm.calls.some(([what, names]) => what === 'uninstall' && names.includes('inter')), 'Inter stays for the module');
  assert.equal(readJson(root, 'frontend/package.json').dependencies['@fontsource-variable/inter'], '5.3.0');
  say('a font another add-on still uses stays when the preset goes');
}

// ---------- a site without a preset looks as before; the preset carries its own heading rules ----------
{
  const tokens = readFileSync(join(repo, 'starter', 'template', 'frontend', 'src', 'platform', 'tokens.css'), 'utf8');
  assert.ok(!/--ui-font-display|--ui-font-accent|ui-script/.test(tokens), 'tokens.css (shared with the teacher portal) is untouched by the presets');
  for (const entry of presets) {
    const css = readFileSync(join(catalogDir, entry.file.from), 'utf8');
    assert.match(css, /:where\(h1, h2, h3\) \{ font-family: var\(--ui-font-display\);/, `${entry.id} sets its headings itself`);
    assert.match(css, /\.ui-script\b[^{]*\{[^}]*font-family: var\(--ui-font-(accent|display)\)/, `${entry.id} styles the script line itself`);
  }
  say('the heading and script-line rules live in each preset file, so a site without a preset and the teacher portal look as before');
}

// ---------- npm run check: the lettering warnings ----------
{
  const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
  const check = (kit) => {
    const r = spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: kit, encoding: 'utf8' });
    const json = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
    return { results: json.results ?? json, status: r.status };
  };
  const typeLines = (results) => results.filter((x) => x.id.startsWith('type-'));

  const clean = join(work, 'kit-clean');
  buildKit(clean);
  assert.deepEqual(typeLines(check(clean).results), [], 'a site with no preset and no font of its own gets no lettering line');

  const usePreset = (kit, id) => {
    const e = catalog.addons.find((x) => x.id === id);
    writeFileSync(join(kit, 'addons.json'), JSON.stringify({ added: { [id]: { kind: 'preset', guide: `skills/${id}.md`, packages: e.fonts.map((f) => ({ name: f.package, version: f.version })) } } }));
  };
  // a good site: the warm preset, one script line on the hero title
  const good = join(work, 'kit-good');
  buildKit(good);
  usePreset(good, 'type-warm');
  writeFileSync(join(good, 'frontend', 'src', 'Hero.tsx'), 'export function Hero() {\n  return <section><h1 className="hero ui-script">Fresh from our oven</h1><p>Cakes and breads, baked every morning.</p></section>\n}\n');
  let { results, status } = check(good);
  assert.deepEqual(typeLines(results).map((x) => x.id), ['type-ok'], JSON.stringify(typeLines(results)));
  assert.match(typeLines(results)[0].text, /Warm and handmade: headings in DM Serif Display, about 155 KB/);

  // a site that breaks each rule
  const bad = join(work, 'kit-bad');
  buildKit(bad);
  usePreset(bad, 'type-modern');
  writeFileSync(join(bad, 'frontend', 'src', 'Menu.tsx'), [
    'export function Menu() {',
    '  return <nav>',
    '    <a className="ui-script" href="/shop">Shop</a>',
    '    <h2 className="ui-script">Everything you could ever want for a birthday party</h2>',
    '    <p className="ui-script">Call 98765 43210</p>',
    '  </nav>',
    '}',
  ].join('\n'));
  writeFileSync(join(bad, 'frontend', 'src', 'Home.tsx'), "import '@fontsource/roboto/400.css'\nimport '@fontsource/lora/700.css'\nexport const title = 'नमस्ते'\n");
  appendFileSync(join(bad, 'frontend', 'src', 'styles.css'), "\nbody, p { font-family: var(--ui-font-accent); }\n@import url('https://fonts.googleapis.com/css2?family=Lobster');\n");
  const files = join(bad, 'frontend', 'node_modules', '@fontsource', 'roboto', 'files');
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, 'roboto-latin-400-normal.woff2'), Buffer.alloc(170 * 1024));
  ({ results, status } = check(bad));
  const lines = typeLines(results);
  const texts = lines.map((x) => x.text).join('\n');
  assert.ok(lines.every((x) => x.level === 'warn'), 'lettering lines are warnings');
  assert.equal(status, 0, 'they never stop a deploy');
  for (const needle of [
    /uses 3 font families \(Inter Variable, @fontsource\/roboto, @fontsource\/lora\)/,
    /about 217 KB on a page \(the budget is 200 KB\)/,
    /has Hindi, but the lettering preset type-modern has no Devanagari letters/,
    /Menu\.tsx marks 3 lines with ui-script/,
    /puts the script font on a <a>/,
    /a ui-script line of 9 words/,
    /price or phone number in the script font/,
    /styles\.css gives "body, p" the script font/,
  ]) assert.match(texts, needle);
  assert.ok(!lines.some((x) => x.id === 'type-ok'));
  const blocked = results.filter((x) => x.id === 'security-blocked').map((x) => `${x.text} ${x.fix}`).join('\n');
  assert.match(blocked, /styles\.css imports a stylesheet from https:\/\/fonts\.googleapis\.com\/css2\?family=Lobster[\s\S]*Add a lettering preset/, 'Google Fonts is now named as something the policy stops');
  say('npm run check: nothing new for a site without fonts; a good preset site gets one ok line; more than two families, over 200 KB, Hindi without Devanagari, script on a link, too many or too long script lines, a phone number in script and script on body text each warn without stopping a deploy; a Google Fonts import is named as blocked by the policy');
}

rmSync(work, { recursive: true, force: true });
console.log('lettering presets: all checks passed');
