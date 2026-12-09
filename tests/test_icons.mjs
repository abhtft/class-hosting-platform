// The app's logo (starter/template/LOGO.md, tools/icons.mjs): the drawing rules, the index.html and manifest updates, the tar reader, the check's
// logo warnings, and (with the pinned renderer, fetched once by `npm pack` and checked by fingerprint) the contact sheet and every icon at its size.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const icons = await import(pathToFileURL(join(repo, 'starter', 'template', 'tools', 'icons.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'icons-'));
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');

// ---- 1. the kit carries the playbook, the tool and the script ----
const kit = join(work, 'kit');
buildKit(kit);
for (const path of ['LOGO.md', 'tools/icons.mjs', 'frontend/public/favicon.svg']) assert.ok(existsSync(join(kit, path)), `the kit is missing ${path}`);
const platform = JSON.parse(read(join(kit, 'platform.json')));
assert.ok(platform.managed.includes('LOGO.md') && platform.managedScripts.includes('icons'), 'LOGO.md and the icons script follow the teacher version');
assert.equal(JSON.parse(read(join(kit, 'package.json'))).scripts.icons, 'node tools/icons.mjs');
assert.match(read(join(kit, '.gitignore')), /^\.cache\/$/m, '.cache/ (renderer and contact sheet) stays out of git');
assert.match(read(join(kit, 'frontend', 'index.html')), /<link rel="icon" href="\/favicon\.svg"/);
assert.match(read(join(kit, 'AGENTS.md')), /## The app's logo[\s\S]*LOGO\.md[\s\S]*npm run icons -- --sheet/, 'the rules send the assistant to LOGO.md');
assert.match(read(join(kit, 'INTERVIEW.md')), /\*\*The logo\*\*[\s\S]*## Logo/, 'the interview asks the logo questions and SPEC.md has a Logo line');
const playbook = read(join(kit, 'LOGO.md'));
for (const need of ['brand/brief.json', 'brand/concepts/', 'brand/logo.svg', 'npm run icons -- --sheet', 'No `<text>`', 'two tones', 'Stop after **two** rounds', 'Never copy a real brand']) assert.ok(playbook.includes(need), `LOGO.md must say: ${need}`);
say('the kit ships LOGO.md, tools/icons.mjs, the icons script, a favicon link, and the rules and interview point to them');

// ---- 2. the drawing rules ----
const good = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g"><stop offset="0" stop-color="#0a0"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><use href="#g"/><circle cx="256" cy="256" r="100" fill="#fff"/></svg>';
assert.deepEqual(icons.lintSvg(good), { errors: [], warnings: [] });
const bad = {
  script: good.replace('<circle', '<script>alert(1)</script><circle'),
  handler: good.replace('<circle', '<circle onload="alert(1)"'),
  foreign: good.replace('<circle', '<foreignObject></foreignObject><circle'),
  picture: good.replace('<circle', '<image href="#g"/><circle'),
  outside: good.replace('<use href="#g"/>', '<use href="https://example.com/a.svg#x"/>'),
  xlink: good.replace('<use href="#g"/>', '<a xlink:href="javascript:alert(1)"/>'),
  css: good.replace('url(#g)', 'url(https://example.com/x.png)'),
  text: good.replace('<circle', '<text x="1" y="1">A</text><circle'),
  oblong: good.replace('0 0 512 512', '0 0 512 300'),
  noview: good.replace(' viewBox="0 0 512 512"', ''),
  doctype: `<!DOCTYPE svg [<!ENTITY x "y">]>${good}`,
  emptyComment: good.replace('<circle', '<!--><script>alert(1)</script><!-- --><circle'),  // HTML reads <!--> as a whole comment, so the script runs
  huge: good.replace('</svg>', `<path d="${'M1 1 L2 2 '.repeat(16000)}"/></svg>`),
};
for (const [name, svg] of Object.entries(bad)) assert.ok(icons.lintSvg(svg).errors.length > 0, `a drawing with ${name} must be refused`);
assert.ok(icons.lintSvg(good.replace('<circle', '<!-- made for the class --><circle')).errors.length === 0, 'a plain comment is fine');
assert.ok(icons.lintSvg(`<!-- logo -->\n${good}`).errors.length === 0, 'a comment before <svg> is fine');
assert.ok(icons.lintSvg(good.replace('<circle', '<!-- <script> in a comment --><circle')).errors.length > 0, 'rules read the file as written: a script tag inside a comment is refused too');
const colourful = good.replace('</svg>', ['#111', '#222', '#333', '#444', '#555', '#666'].map((c) => `<rect fill="${c}"/>`).join('') + '</svg>');
assert.ok(icons.lintSvg(colourful).warnings.some((w) => /colours/.test(w)), 'many colours is a warning');
const detailed = icons.lintSvg(good.replace('</svg>', `<path d="${'M1 1 L2 2 '.repeat(6000)}"/></svg>`));
assert.ok(!detailed.errors.length && detailed.warnings.some((w) => /KB/.test(w)), 'a drawing over 50 KB (a model\'s, often) is a warning, over 150 KB is refused');
say(`the drawing rules accept a plain drawing and refuse ${Object.keys(bad).length} kinds of unsafe or unusable drawing`);

// ---- 3. index.html and the manifest change only where needed ----
const html = read(join(kit, 'frontend', 'index.html'));
const brief = { name: 'Leaf & Notes', shortName: 'Leaf', primary: '#15803d', background: '#f0fdf4', purpose: 'Biology notes' };
const patched = icons.patchHtml(html, brief);
assert.match(patched, /<title>Leaf &amp; Notes<\/title>/);
assert.match(patched, /<meta name="theme-color" content="#15803d" \/>/);
assert.match(patched, /apple-mobile-web-app-title" content="Leaf"/);
assert.equal((patched.match(/href="\/favicon\.svg"/g) || []).length, 1, 'the favicon link is not doubled');
assert.match(patched, /href="\/favicon-32\.png" sizes="32x32"/);
assert.equal(icons.patchHtml(patched, brief), patched, 'running it twice changes nothing');
const own = html.replace('<title>My class project</title>', '<title>My own title</title>');
assert.match(icons.patchHtml(own, brief), /<title>My own title<\/title>/, 'a title the student chose is kept');
const vite = '<html><head>\r\n  <link rel="icon" type="image/svg+xml" href="/vite.svg" />\r\n</head></html>';
const fromVite = icons.patchHtml(vite, {});
assert.ok(!fromVite.includes('vite.svg') && fromVite.includes('/favicon.svg') && fromVite.includes('/apple-touch-icon.png'), 'Vite\'s placeholder icon is replaced');
const manifest = icons.patchManifest(JSON.parse(read(join(kit, 'frontend', 'public', 'manifest.webmanifest'))), brief);
assert.equal(manifest.name, 'Leaf & Notes');
assert.equal(manifest.short_name, 'Leaf');
assert.equal(manifest.description, 'Biology notes');
assert.equal(manifest.theme_color, '#15803d');
assert.deepEqual(manifest.icons.map((i) => `${i.src} ${i.purpose}`), ['/icon-192.png any', '/icon-512.png any', '/icon-512-maskable.png maskable']);
assert.equal(icons.patchManifest({ name: 'Mine', short_name: 'Mine', description: 'Mine' }, brief).name, 'Mine', 'names the student chose are kept');
say('index.html and the manifest get the logo links, colours and names; the student\'s own title and names are kept; running twice changes nothing');

// ---- 4. the tar reader (npm tarballs) ----
{
  const header = (name, size, type = '0') => {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(size.toString(8).padStart(11, '0'), 124);
    h.write(type, 156);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const pax = Buffer.from('30 path=package/ignored-long-name\n');
  const tar = Buffer.concat([header('pax', pax.length, 'x'), pad(pax), header('package/a.txt', 5), pad(Buffer.from('hello')), header('package/dir', 0, '5'), Buffer.alloc(1024)]);
  const files = icons.untar(tar);
  assert.deepEqual(Object.keys(files), ['package/a.txt']);
  assert.equal(files['package/a.txt'].toString(), 'hello');
  say('the tar reader returns regular files and skips pax headers and folders');
}

// ---- 5. the check's logo rules ----
const check = (dir) => JSON.parse(spawnSync(process.execPath, [join(dir, 'tools', 'check.mjs'), '--root', dir, '--json'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).stdout);
const ids = (result, level) => result.results.filter((r) => r.level === level).map((r) => r.id);
{
  const fresh = check(kit);
  assert.ok(ids(fresh, 'warn').includes('logo-default'), 'a fresh kit is told to make its logo');
  const unsafe = join(work, 'unsafe');
  cpSync(kit, unsafe, { recursive: true });
  writeFileSync(join(unsafe, 'frontend', 'public', 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" onload="alert(1)"/>');
  const r = check(unsafe);
  assert.ok(ids(r, 'error').includes('svg-unsafe') && !r.ok, 'an SVG that runs a script blocks the deploy');
  const noLink = join(work, 'nolink');
  cpSync(kit, noLink, { recursive: true });
  writeFileSync(join(noLink, 'frontend', 'public', 'icon-512.png'), Buffer.from('not the placeholder'));
  writeFileSync(join(noLink, 'frontend', 'public', 'icon-192.png'), Buffer.from('not the placeholder'));
  writeFileSync(join(noLink, 'frontend', 'public', 'favicon.svg'), good);
  writeFileSync(join(noLink, 'frontend', 'index.html'), read(join(noLink, 'frontend', 'index.html')).replace(/\s*<link rel="icon"[^>]*>/, ''));
  assert.ok(ids(check(noLink), 'warn').includes('logo-missing'), 'no icon link is a warning');
  say('the check warns about the placeholder logo and a missing icon link, and refuses an SVG with a script');
}

// ---- 6. the real thing: the renderer, the contact sheet and every icon ----
const pngSize = (file) => { const b = readFileSync(file); assert.equal(b.subarray(1, 4).toString(), 'PNG', `${file} is a PNG`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const project = join(work, 'project');
cpSync(kit, project, { recursive: true });
mkdirSync(join(project, 'brand', 'concepts'), { recursive: true });
writeFileSync(join(project, 'brand', 'brief.json'), JSON.stringify({ name: 'Leaf Notes', short_name: 'Leaf Notes', purpose: 'Biology notes for class 9', colors: { primary: '#15803d', background: '#f0fdf4' } }));
writeFileSync(join(project, 'brand', 'concepts', '1.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#15803d"/><path d="M256 400 C150 340 130 220 200 130 C260 170 330 230 340 300 C345 350 310 390 256 400 Z" fill="#bbf7d0"/></svg>');
writeFileSync(join(project, 'brand', 'concepts', '2.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle cx="256" cy="256" r="180" fill="#15803d"/></svg>');
writeFileSync(join(project, 'brand', 'concepts', '3.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><text>L</text></svg>');
const runIcons = (...extra) => {
  const r = spawnSync(process.execPath, [join(project, 'tools', 'icons.mjs'), '--root', project, '--json', ...extra], { encoding: 'utf8', timeout: 300000, maxBuffer: 20 * 1024 * 1024 });
  return { status: r.status, json: JSON.parse(r.stdout || '{}'), stderr: r.stderr };
};
const sheet = runIcons('--sheet');
if (/could not download/.test(sheet.json.error ?? '')) {
  // offline: the renderer cannot be fetched. Everything above still ran; say plainly what did not.
  console.log(`  SKIPPED  rendering (no internet to fetch the pinned renderer): ${sheet.json.error}`);
} else {
  assert.equal(sheet.status, 1, 'a concept with <text> makes the run fail, after drawing the others');
  assert.ok(sheet.json.lint.find((l) => l.file === 'brand/concepts/3.svg').errors.length);
  assert.deepEqual(sheet.json.rows, ['1: brand/concepts/1.svg', '2: brand/concepts/2.svg']);
  assert.deepEqual(pngSize(join(project, '.cache', 'logo', 'sheet.png')), [1480, 400], 'one 200 px row per usable drawing');
  rmSync(join(project, 'brand', 'concepts', '3.svg'));
  assert.equal(runIcons('--lint').status, 0, 'the remaining drawings pass the rules');
  const missing = runIcons();
  assert.equal(missing.status, 1, 'without brand/logo.svg nothing is made');
  cpSync(join(project, 'brand', 'concepts', '1.svg'), join(project, 'brand', 'logo.svg'));
  const made = runIcons();
  assert.equal(made.status, 0, JSON.stringify(made.json));
  const pub = join(project, 'frontend', 'public');
  for (const [name, size] of [['favicon-32.png', [32, 32]], ['icon-192.png', [192, 192]], ['icon-512.png', [512, 512]], ['icon-512-maskable.png', [512, 512]], ['apple-touch-icon.png', [180, 180]], ['og-image.png', [1200, 630]]]) assert.deepEqual(pngSize(join(pub, name)), size, name);
  assert.equal(read(join(pub, 'favicon.svg')), read(join(project, 'brand', 'logo.svg')));
  assert.equal(JSON.parse(read(join(pub, 'manifest.webmanifest'))).name, 'Leaf Notes');
  assert.match(read(join(project, 'frontend', 'index.html')), /<title>Leaf Notes<\/title>/);
  const done = check(project);
  assert.ok(ids(done, 'ok').includes('logo-ok'), JSON.stringify(done.results.filter((r) => r.level !== 'ok')));
  writeFileSync(join(project, 'brand', 'logo.svg'), read(join(project, 'brand', 'concepts', '2.svg')));
  assert.ok(ids(check(project), 'warn').includes('logo-stale'), 'a changed master with old icons is a warning');
  // a tampered renderer is refused, not run
  const cache = join(project, '.cache', 'resvg-2.6.2');
  writeFileSync(join(cache, 'index.mjs'), 'throw new Error("tampered")');
  const tampered = spawnSync(process.execPath, [join(project, 'tools', 'icons.mjs'), '--root', project, '--json'], { encoding: 'utf8', env: { ...process.env, CLASS_RESVG_DIR: cache } });
  assert.match(JSON.parse(tampered.stdout).error, /expected renderer files/);
  say('npm run icons: the pinned renderer is fetched and checked, the contact sheet has one row per usable drawing, every icon has its size, the manifest, index.html and check agree, and a tampered renderer is refused');
}

rmSync(work, { recursive: true, force: true });
console.log('test_icons.mjs: all passed');
