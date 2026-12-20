// Student media resource folder, Phase M1 (starter/template/tools/media.mjs, check.mjs, MEDIA.md, Media.tsx):
// scan, magic-byte type, pure-Node image dimensions, catalog schema, rename/edit/delete merge, duplicate hash warning,
// EXIF/XMP/GPS stripping (JPEG, PNG, WebP), SVG safety lint, unsafe files, check rules (children/under18 consent,
// alt text, unknown id, raw /media/ path, stock licence, size caps), private/ exclusions in git and project sync.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const media = await import(pathToFileURL(join(repo, 'starter', 'template', 'tools', 'media.mjs')).href);
const projectSync = await import(pathToFileURL(join(repo, 'starter', 'template', 'tools', 'project.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'media-'));
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');

// ---- helpers to construct minimal valid binary images with metadata ----
function makePng(width, height, extraChunks = []) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    // dummy CRC (pure-Node parsers don't verify CRC)
    out.writeUInt32BE(0x12345678, 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const idat = chunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]));
  const iend = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, chunk('IHDR', ihdr), ...extraChunks.map(([t, d]) => chunk(t, d)), idat, iend]);
}

function makeJpeg(width, height, extraSegments = []) {
  const seg = (marker, payload) => {
    const out = Buffer.alloc(4 + payload.length);
    out[0] = 0xff; out[1] = marker;
    out.writeUInt16BE(payload.length + 2, 2);
    payload.copy(out, 4);
    return out;
  };
  const app0 = seg(0xe0, Buffer.from('JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00', 'latin1'));
  const sof0 = Buffer.alloc(11);
  sof0[0] = 8; sof0.writeUInt16BE(height, 1); sof0.writeUInt16BE(width, 3); sof0[5] = 3;
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xff, 0xd9]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    ...extraSegments.map(([m, p]) => seg(m, p)),
    seg(0xc0, sof0),
    sos,
  ]);
}

function makeGif(width, height) {
  const b = Buffer.alloc(14);
  b.write('GIF89a', 0, 'ascii');
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  b[13] = 0x3b;
  return b;
}

function makeWebpVp8x(width, height, { exif = false, xmp = false } = {}) {
  const chunks = [];
  const vp8x = Buffer.alloc(10);
  vp8x[0] = (exif ? 0x08 : 0) | (xmp ? 0x04 : 0);
  const w1 = width - 1; const h1 = height - 1;
  vp8x[4] = w1 & 0xff; vp8x[5] = (w1 >> 8) & 0xff; vp8x[6] = (w1 >> 16) & 0xff;
  vp8x[7] = h1 & 0xff; vp8x[8] = (h1 >> 8) & 0xff; vp8x[9] = (h1 >> 16) & 0xff;
  const pushChunk = (id, payload) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, 'ascii');
    head.writeUInt32LE(payload.length, 4);
    chunks.push(head, payload);
    if (payload.length & 1) chunks.push(Buffer.alloc(1));
  };
  pushChunk('VP8X', vp8x);
  pushChunk('VP8L', Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00]));
  if (exif) pushChunk('EXIF', Buffer.from('Exif\0\0GPS-SECRET-COORDS'));
  if (xmp) pushChunk('XMP ', Buffer.from('<x:xmpmeta>SECRET</x:xmpmeta>'));
  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'ascii');
  return Buffer.concat([riff, body]);
}

try {
  // ---- 1. kit contents and rules ----
  const kit = join(work, 'kit');
  buildKit(kit);
  for (const p of ['resources/catalog.json', 'resources/README.md', 'tools/media.mjs', 'tools/media/catalog.schema.json', 'MEDIA.md', 'frontend/src/platform/Media.tsx', 'frontend/src/media.gen.json', '.syncignore']) {
    assert.ok(existsSync(join(kit, p)), `kit missing ${p}`);
  }
  const platform = JSON.parse(read(join(kit, 'platform.json')));
  assert.ok(platform.managed.includes('MEDIA.md'));
  for (const s of ['media', 'predev', 'prebuild']) assert.ok(platform.managedScripts.includes(s), `managedScripts missing ${s}`);
  const rootPkg = JSON.parse(read(join(kit, 'package.json')));
  assert.equal(rootPkg.scripts.media, 'node tools/media.mjs');
  assert.equal(rootPkg.scripts.predev, 'node tools/media.mjs --build');
  assert.equal(rootPkg.scripts.prebuild, 'node tools/media.mjs --build');
  const fePkg = JSON.parse(read(join(kit, 'frontend', 'package.json')));
  assert.equal(fePkg.scripts.predev, 'node ../tools/media.mjs --build');
  assert.equal(fePkg.scripts.prebuild, 'node ../tools/media.mjs --build');
  assert.match(read(join(kit, '.gitignore')), /^frontend\/public\/media\/$/m);
  // A copy brought up from an older kit keeps its own frontend/package.json (no prebuild) and may have no media.gen.json: the deploy
  // builds inside frontend/, so portal-deploy runs the media step itself before `npm run build`.
  const deploySrc = read(join(kit, 'portal-deploy.mjs'));
  const fn = deploySrc.slice(deploySrc.indexOf('function buildFrontend'), deploySrc.indexOf('async function deployFrontend'));
  assert.ok(fn.indexOf("'media.mjs'") > 0 && fn.indexOf("'--build'") > fn.indexOf("'media.mjs'") && fn.indexOf("'--build'") < fn.indexOf('npm run build\''), 'portal-deploy runs tools/media.mjs --build before npm run build');
  const bare = join(work, 'bare-media');
  mkdirSync(join(bare, 'frontend', 'src'), { recursive: true });
  const made = spawnSync(process.execPath, [join(kit, 'tools', 'media.mjs'), '--build', '--root', bare], { cwd: bare, encoding: 'utf8' });
  assert.equal(made.status, 0, `media --build without resources/ must succeed: ${made.stderr}`);
  assert.deepEqual(JSON.parse(read(join(bare, 'frontend', 'src', 'media.gen.json'))), {}, 'and writes an empty catalog the build can import');
  assert.match(read(join(kit, '.gitignore')), /^resources\/private\/$/m);
  assert.match(read(join(kit, '.syncignore')), /^resources\/private\/$/m);
  assert.match(read(join(kit, 'AGENTS.md')), /## The student's media \(`?resources\/`?\)/);
  assert.match(read(join(kit, 'INTERVIEW.md')), /resources\/[\s\S]*## Media/);
  assert.match(read(join(kit, 'PROMPTS.md')), /resources\//);
  assert.match(read(join(kit, 'frontend', 'src', 'platform', 'index.ts')), /export \{ Media, media/);
  say('kit ships resources/, tools/media.mjs, schema, Media.tsx, predev/prebuild, gitignore, syncignore, rules, interview and prompts');

  // ---- 2. magic bytes, dimensions, EXIF/XMP/GPS stripping, SVG safety ----
  const jpgWithExif = makeJpeg(1600, 900, [
    [0xe1, Buffer.from('Exif\0\0GPSLatitude=28.6139,GPSLongitude=77.2090')],
    [0xfe, Buffer.from('Camera comment secret')],
  ]);
  const pngWithMeta = makePng(800, 600, [
    ['eXIf', Buffer.from('MM\0*GPS-DATA')],
    ['tEXt', Buffer.from('Software\0MyPhone')],
    ['iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<xmp/>')],
  ]);
  const webpWithMeta = makeWebpVp8x(1024, 768, { exif: true, xmp: true });
  const gif = makeGif(320, 240);
  const svgGood = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><rect width="640" height="480" fill="#0a0"/></svg>');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

  assert.deepEqual(media.imageDimensions(jpgWithExif, 'image/jpeg'), { width: 1600, height: 900 });
  assert.deepEqual(media.imageDimensions(pngWithMeta, 'image/png'), { width: 800, height: 600 });
  assert.deepEqual(media.imageDimensions(webpWithMeta, 'image/webp'), { width: 1024, height: 768 });
  assert.deepEqual(media.imageDimensions(gif, 'image/gif'), { width: 320, height: 240 });
  assert.deepEqual(media.imageDimensions(svgGood, 'image/svg+xml'), { width: 640, height: 480 });

  const cleanJpg = media.stripImageMetadata(jpgWithExif, 'image/jpeg');
  assert.ok(!cleanJpg.includes(Buffer.from('GPSLatitude')), 'JPEG EXIF/GPS stripped');
  assert.ok(!cleanJpg.includes(Buffer.from('Camera comment')), 'JPEG COM stripped');
  assert.deepEqual(media.imageDimensions(cleanJpg, 'image/jpeg'), { width: 1600, height: 900 }, 'JPEG remains readable');

  const cleanPng = media.stripImageMetadata(pngWithMeta, 'image/png');
  assert.ok(!cleanPng.includes(Buffer.from('eXIf')) && !cleanPng.includes(Buffer.from('tEXt')) && !cleanPng.includes(Buffer.from('iTXt')));
  assert.deepEqual(media.imageDimensions(cleanPng, 'image/png'), { width: 800, height: 600 }, 'PNG remains readable');

  const cleanWebp = media.stripImageMetadata(webpWithMeta, 'image/webp');
  assert.ok(!cleanWebp.includes(Buffer.from('GPS-SECRET-COORDS')) && !cleanWebp.includes(Buffer.from('<x:xmpmeta>')));
  assert.deepEqual(media.imageDimensions(cleanWebp, 'image/webp'), { width: 1024, height: 768 }, 'WebP remains readable');

  assert.equal(media.lintMediaSvg(svgGood.toString()).ok, true);
  for (const bad of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.example">x</a></svg>',
  ]) {
    assert.equal(media.lintMediaSvg(bad).ok, false, `unsafe SVG refused: ${bad}`);
  }
  assert.equal(media.detectType(Buffer.from('MZ\x90\x00'), 'photo.jpg').ok, false, 'disguised exe refused');
  assert.equal(media.detectType(Buffer.from('<html><script>x</script></html>'), 'pic.png').ok, false, 'disguised html refused');
  say('pure-Node dimensions, EXIF/XMP/GPS stripping (JPEG/PNG/WebP), SVG safety lint, disguised file refusal');

  // ---- 3. scan, merge keeps human fields, rename by hash, duplicate hash, missing & prune ----
  const proj = join(work, 'proj');
  cpSync(kit, proj, { recursive: true });
  mkdirSync(join(proj, 'resources', 'images'), { recursive: true });
  mkdirSync(join(proj, 'resources', 'docs'), { recursive: true });
  mkdirSync(join(proj, 'resources', 'private'), { recursive: true });
  writeFileSync(join(proj, 'resources', 'images', 'classroom.jpg'), jpgWithExif);
  writeFileSync(join(proj, 'resources', 'images', 'kids.png'), pngWithMeta);
  writeFileSync(join(proj, 'resources', 'images', 'stock.webp'), webpWithMeta);
  writeFileSync(join(proj, 'resources', 'docs', 'brochure.pdf'), pdf);
  writeFileSync(join(proj, 'resources', 'private', 'id-card.jpg'), jpgWithExif); // must never be scanned, published or synced

  // dry-run writes nothing
  const dry = spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--dry-run', '--json'], { cwd: proj, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).added.length, 4);
  assert.equal(JSON.parse(read(join(proj, 'resources', 'catalog.json'))).items.length, 0, '--dry-run changes nothing');

  // real scan
  const scan1 = spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--json'], { cwd: proj, encoding: 'utf8' });
  assert.equal(scan1.status, 0, scan1.stderr);
  const cat1 = JSON.parse(read(join(proj, 'resources', 'catalog.json')));
  assert.equal(cat1.items.length, 4);
  assert.ok(cat1.items.every((i) => i.status === 'new' && i.publish === true));
  assert.equal(cat1.items.find((i) => i.id === 'classroom').width, 1600);
  assert.equal(cat1.items.find((i) => i.id === 'brochure').kind, 'doc');
  assert.ok(!cat1.items.some((i) => i.file.includes('private')), 'resources/private/ is never scanned');
  assert.equal(JSON.parse(read(join(proj, 'frontend', 'src', 'media.gen.json'))).classroom, undefined, 'new items are not built yet');

  // project sync ignores resources/private/ and frontend/public/media/
  mkdirSync(join(proj, 'frontend', 'public', 'media'), { recursive: true });
  writeFileSync(join(proj, 'frontend', 'public', 'media', 'stale.jpg'), 'x');
  const syncedFiles = [...projectSync.scan(proj).files.keys()];
  assert.ok(syncedFiles.includes('resources/images/classroom.jpg'), 'project sync includes resources/images/');
  assert.ok(!syncedFiles.some((p) => p.startsWith('resources/private/')), 'project sync skips resources/private/');
  assert.ok(!syncedFiles.some((p) => p.startsWith('frontend/public/media/')), 'project sync skips frontend/public/media/');

  // approve classroom + brochure, mark kids (no consent) and stock (no licence)
  for (const item of cat1.items) {
    if (item.id === 'classroom') {
      item.title = 'Our classroom';
      item.description = 'Wide photo of desks';
      item.alt = 'Empty classroom with rows of desks';
      item.use_when = 'Home hero';
      item.use_on = ['home'];
      item.people = 'none';
      item.source = 'own';
      item.status = 'ready';
    } else if (item.id === 'kids') {
      item.alt = 'Students working together';
      item.people = 'children';
      item.status = 'ready';
    } else if (item.id === 'stock') {
      item.alt = 'Laptop on desk';
      item.people = 'none';
      item.source = 'stock';
      item.status = 'ready';
    } else if (item.id === 'brochure') {
      item.title = 'Course brochure';
      item.people = 'none';
      item.status = 'ready';
    }
  }
  writeFileSync(join(proj, 'resources', 'catalog.json'), JSON.stringify(cat1, null, 2));

  // check catches children without consent, warns stock without licence
  const checkJson = (dir) => {
    const r = spawnSync(process.execPath, [join(dir, 'tools', 'check.mjs'), '--root', dir, '--json'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    return { status: r.status, results: JSON.parse(r.stdout).results };
  };
  let chk = checkJson(proj);
  assert.equal(chk.status, 1);
  assert.ok(chk.results.some((r) => r.id === 'media-children-consent' && r.level === 'error'));
  assert.ok(chk.results.some((r) => r.id === 'media-stock-licence' && r.level === 'warn'));

  // grant consent on kids, add licence on stock, run prebuild
  const cat2 = JSON.parse(read(join(proj, 'resources', 'catalog.json')));
  cat2.items.find((i) => i.id === 'kids').consent = 'yes';
  cat2.items.find((i) => i.id === 'stock').licence = 'CC0';
  writeFileSync(join(proj, 'resources', 'catalog.json'), JSON.stringify(cat2, null, 2));
  assert.equal(spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--build'], { cwd: proj, encoding: 'utf8' }).status, 0);

  // published copies have EXIF/GPS stripped, originals keep it, stale file removed
  const pubClassroom = readFileSync(join(proj, 'frontend', 'public', 'media', 'classroom.jpg'));
  assert.ok(!pubClassroom.includes(Buffer.from('GPSLatitude')), 'published JPEG has no GPS/EXIF');
  assert.ok(readFileSync(join(proj, 'resources', 'images', 'classroom.jpg')).includes(Buffer.from('GPSLatitude')), 'original JPEG untouched');
  assert.ok(!existsSync(join(proj, 'frontend', 'public', 'media', 'stale.jpg')), 'stale file removed on build');
  const gen = JSON.parse(read(join(proj, 'frontend', 'src', 'media.gen.json')));
  assert.equal(gen.classroom.src, '/media/classroom.jpg');
  assert.equal(gen.classroom.alt, 'Empty classroom with rows of desks');
  assert.equal(gen.brochure.kind, 'doc');
  assert.equal(checkJson(proj).status, 0, 'check passes once consent and licence are set');

  // rename in Explorer -> matched by sha256, human fields kept
  const renamedBytes = readFileSync(join(proj, 'resources', 'images', 'classroom.jpg'));
  rmSync(join(proj, 'resources', 'images', 'classroom.jpg'));
  writeFileSync(join(proj, 'resources', 'images', 'main-hall.jpg'), renamedBytes);
  const scanRename = spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--json'], { cwd: proj, encoding: 'utf8' });
  const renameJson = JSON.parse(scanRename.stdout);
  assert.deepEqual(renameJson.renamed, [{ id: 'classroom', from: 'images/classroom.jpg', to: 'images/main-hall.jpg' }]);
  assert.equal(JSON.parse(read(join(proj, 'resources', 'catalog.json'))).items.find((i) => i.id === 'classroom').alt, 'Empty classroom with rows of desks');

  // duplicate by hash -> warned
  writeFileSync(join(proj, 'resources', 'images', 'main-hall-copy.jpg'), renamedBytes);
  const dupRun = spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--json'], { cwd: proj, encoding: 'utf8' });
  assert.equal(JSON.parse(dupRun.stdout).duplicates.length, 1);
  rmSync(join(proj, 'resources', 'images', 'main-hall-copy.jpg'));
  // prune asks first (non-TTY without --yes refuses), then --yes removes copy entry
  assert.equal(spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--prune'], { cwd: proj, encoding: 'utf8' }).status, 1);
  const pruned = spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--prune', '--yes', '--json'], { cwd: proj, encoding: 'utf8' });
  assert.equal(pruned.status, 0);
  assert.equal(JSON.parse(pruned.stdout).removed.length, 1);

  // delete a file -> reported missing, kept until --prune
  rmSync(join(proj, 'resources', 'docs', 'brochure.pdf'));
  const scanMiss = JSON.parse(spawnSync(process.execPath, [join(proj, 'tools', 'media.mjs'), '--json'], { cwd: proj, encoding: 'utf8' }).stdout);
  assert.equal(scanMiss.missing.length, 1);
  assert.ok(JSON.parse(read(join(proj, 'resources', 'catalog.json'))).items.some((i) => i.id === 'brochure'));
  assert.ok(checkJson(proj).results.some((r) => r.id === 'media-file-missing' && r.level === 'warn'));
  say('scan, merge, rename by sha256, duplicate hash, missing & prune, EXIF stripping and build all work');

  // ---- 4. check.mjs rules ----
  const fx = (name, mutate) => {
    const d = join(work, `fx-${name}`);
    cpSync(proj, d, { recursive: true });
    mutate(d);
    return checkJson(d);
  };
  // unknown id & raw /media/ path
  assert.ok(fx('unknown-id', (d) => writeFileSync(join(d, 'frontend', 'src', 'Gallery.tsx'), 'import { Media } from "./platform"\nexport function G() { return <Media id="does-not-exist" /> }\n')).results.some((r) => r.id === 'media-unknown-id' && r.level === 'error'));
  assert.ok(fx('raw-path', (d) => writeFileSync(join(d, 'frontend', 'src', 'Gallery.tsx'), 'export function G() { return <img src="/media/classroom.jpg" alt="x" /> }\n')).results.some((r) => r.id === 'media-raw-path' && r.level === 'error'));
  // empty alt on ready+publish (unless decorative)
  assert.ok(fx('no-alt', (d) => { const c = JSON.parse(read(join(d, 'resources', 'catalog.json'))); c.items.find((i) => i.id === 'classroom').alt = ''; writeFileSync(join(d, 'resources', 'catalog.json'), JSON.stringify(c)); }).results.some((r) => r.id === 'media-alt-missing' && r.level === 'error'));
  assert.equal(fx('decorative', (d) => { const c = JSON.parse(read(join(d, 'resources', 'catalog.json'))); const it = c.items.find((i) => i.id === 'classroom'); it.alt = ''; it.decorative = true; writeFileSync(join(d, 'resources', 'catalog.json'), JSON.stringify(c)); }).results.some((r) => r.id === 'media-alt-missing'), false);
  // under18 audience requires consent for adults too
  assert.ok(fx('under18', (d) => {
    const s = JSON.parse(read(join(d, 'frontend', 'src', 'site.json'))); s.audience = { under18: true }; writeFileSync(join(d, 'frontend', 'src', 'site.json'), JSON.stringify(s));
    const c = JSON.parse(read(join(d, 'resources', 'catalog.json'))); c.items.find((i) => i.id === 'classroom').people = 'adults'; writeFileSync(join(d, 'resources', 'catalog.json'), JSON.stringify(c));
  }).results.some((r) => r.id === 'media-under18-consent' && r.level === 'error'));
  // unsafe SVG and unsafe extension
  assert.ok(fx('bad-svg', (d) => writeFileSync(join(d, 'resources', 'images', 'bad.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')).results.some((r) => r.id === 'media-svg-unsafe' && r.level === 'error'));
  assert.ok(fx('bad-exe', (d) => writeFileSync(join(d, 'resources', 'tool.exe'), 'MZ')).results.some((r) => r.id === 'media-unsafe-file' && r.level === 'error'));
  // size checks: >500 KB image warns (once, not doubled by baseline-big-image), >5 MB error
  const bigImg = fx('big-img', (d) => {
    const big = makePng(1200, 800, [['IDAT', Buffer.alloc(600 * 1024, 1)]]);
    writeFileSync(join(d, 'resources', 'images', 'big.png'), big);
    spawnSync(process.execPath, [join(d, 'tools', 'media.mjs')], { cwd: d });
    const c = JSON.parse(read(join(d, 'resources', 'catalog.json')));
    const b = c.items.find((i) => i.id === 'big'); b.alt = 'Big'; b.people = 'none'; b.status = 'ready';
    writeFileSync(join(d, 'resources', 'catalog.json'), JSON.stringify(c));
    spawnSync(process.execPath, [join(d, 'tools', 'media.mjs'), '--build'], { cwd: d });
  });
  assert.ok(bigImg.results.some((r) => r.id === 'media-big-image' && r.level === 'warn'));
  assert.equal(bigImg.results.some((r) => r.id === 'baseline-big-image'), false, 'public/media does not double-warn');
  assert.ok(fx('too-large', (d) => {
    writeFileSync(join(d, 'resources', 'docs', 'huge.pdf'), Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024 + 100)]));
    spawnSync(process.execPath, [join(d, 'tools', 'media.mjs')], { cwd: d });
  }).results.some((r) => r.id === 'media-too-large' && r.level === 'error'));
  // invalid catalog JSON
  assert.ok(fx('bad-json', (d) => writeFileSync(join(d, 'resources', 'catalog.json'), '{not json')).results.some((r) => r.id === 'media-catalog-invalid' && r.level === 'error'));
  say('check.mjs catches unknown id, raw /media/ path, missing alt, under18/children consent, unsafe SVG/exe, size caps, and invalid catalog');

  console.log('test_media.mjs: all passed');
} finally {
  rmSync(work, { recursive: true, force: true });
}
