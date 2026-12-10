#!/usr/bin/env node
// The app's logo and icons (see LOGO.md). One master drawing, brand/logo.svg, becomes every icon the site needs.
//
//   npm run icons                        brand/logo.svg -> frontend/public: favicon.svg, favicon-32.png, icon-192.png, icon-512.png,
//                                        icon-512-maskable.png, apple-touch-icon.png, og-image.png; updates manifest.webmanifest and index.html
//   npm run icons -- --sheet [a.svg ...] a contact sheet of the logo ideas (default: brand/concepts/*.svg) at every size, light and dark,
//                                        as a phone's round mask and in two tones: .cache/logo/sheet.png. LOOK at it.
//   npm run icons -- --lint [a.svg ...]  only check the drawings against the rules (safe, square, no text, few colours); writes nothing
//   npm run icons -- --idea "a leaf on a notebook"   one more idea from the class's vector image model, when the teacher switched
//                                        "Logo ideas" on (npm run deploy -- status shows it; paid from your AI allowance): brand/concepts/idea-N.svg
//   add --json for a machine-readable result.
//
// The drawing is turned into pictures by resvg (an open-source SVG renderer, MPL-2.0) compiled to WebAssembly. It is not shipped in the kit (it is
// 2.5 MB): the first run fetches one pinned version with `npm pack` (scripts off), checks its fingerprint, and keeps it in .cache/ (git and project
// sync ignore that folder). Nothing is installed into the project. Offline with no copy yet: the SVG favicon still works; run this again online.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(option('--root', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const asJson = args.includes('--json');
const config = (() => { try { return JSON.parse(readFileSync(join(root, 'platform.json'), 'utf8')); } catch { return {}; } })();
const FRONTEND = config.frontend || 'frontend';
const rel = (p) => relative(root, p).split(sep).join('/');

// ---------- the renderer: one pinned version, checked by fingerprint ----------
export const RESVG = {
  spec: '@resvg/resvg-wasm@2.6.2',
  integrity: 'sha512-FqALmHI8D4o6lk/LRWDnhw95z5eO+eAa6ORjVg09YRR7BkcM6oPHU9uyC0gtQG5vpFLvgpeU4+zEAz2H8APHNw==', // npm's dist.integrity of the tarball
  files: {
    'index_bg.wasm': '22bf6e9f9a100d972da0411a69c5ba504367fc1fa87b3b64e3f35e53926d2d70',
    'index.mjs': '10170d02d816f02ec76f9bc095b01d9becf536e7b1e12e5aa616652c84b237a1',
  },
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** The files of a .tar (npm tarballs are plain ustar, sometimes with pax headers, which are skipped). */
export function untar(buffer) {
  const out = {};
  for (let at = 0; at + 512 <= buffer.length;) {
    const header = buffer.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (from, to) => header.subarray(from, to).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(text(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = text(345, 500);
    const name = prefix ? `${prefix}/${text(0, 100)}` : text(0, 100);
    if (type === '0') out[name] = buffer.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function fetchRenderer(dir) {
  const temp = mkdtempSync(join(tmpdir(), 'resvg-'));
  try {
    const r = spawnSync(`npm pack ${RESVG.spec} --ignore-scripts --silent --pack-destination "${temp}"`, { cwd: temp, shell: true, encoding: 'utf8', timeout: 120000 });
    const tgz = readdirSync(temp).find((f) => f.endsWith('.tgz'));
    if (r.status !== 0 || !tgz) throw new Error(`could not download the SVG renderer (${RESVG.spec}): ${(r.stderr || r.stdout || '').trim().split('\n').pop() || 'no answer'}. Are you online?`);
    const data = readFileSync(join(temp, tgz));
    if (`sha512-${createHash('sha512').update(data).digest('base64')}` !== RESVG.integrity) throw new Error('the downloaded SVG renderer does not match its fingerprint, so it was not used. Try again later, or tell your teacher.');
    const files = untar(gunzipSync(data));
    mkdirSync(dir, { recursive: true });
    for (const name of Object.keys(RESVG.files)) writeFileSync(join(dir, name), files[`package/${name}`]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

let resvg = null;
/** Load the renderer: CLASS_RESVG_DIR (a folder with the two files), else .cache/resvg-<version>/, fetched once. Every file is checked by hash before use. */
export async function loadRenderer() {
  if (resvg) return resvg;
  const dir = process.env.CLASS_RESVG_DIR || join(root, '.cache', `resvg-${RESVG.spec.split('@').pop()}`);
  const good = () => Object.entries(RESVG.files).every(([name, hash]) => existsSync(join(dir, name)) && sha256(readFileSync(join(dir, name))) === hash);
  if (!good()) {
    if (process.env.CLASS_RESVG_DIR) throw new Error(`CLASS_RESVG_DIR (${dir}) does not hold the expected renderer files.`);
    if (!asJson) console.log(`Fetching the SVG renderer once (${RESVG.spec}, about 1 MB) into ${rel(dir)}/ ...`);
    fetchRenderer(dir);
    if (!good()) throw new Error('the SVG renderer files do not match their fingerprints, so they were not used.');
  }
  const mod = await import(pathToFileURL(join(dir, 'index.mjs')).href);
  await mod.initWasm(readFileSync(join(dir, 'index_bg.wasm')));
  resvg = mod;
  return mod;
}

/** Render an SVG string to PNG. width = output width in pixels. */
export async function renderPng(svg, width) {
  const { Resvg } = await loadRenderer();
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render();
  return { png: Buffer.from(image.asPng()), pixels: image.pixels, width: image.width, height: image.height };
}

// ---------- the rules a logo drawing must follow (LOGO.md, "The drawing") ----------
export const MAX_SVG_BYTES = 150 * 1024;
export const GOOD_SVG_BYTES = 50 * 1024;
/** The text after any comments at its start (a plain loop: a regex for this can backtrack for a very long time). */
function skipLeadingComments(text) {
  let rest = text.trimStart();
  while (rest.startsWith('<!--')) {
    const end = rest.indexOf('-->', 4);
    if (end < 0) return rest;
    rest = rest.slice(end + 3).trimStart();
  }
  return rest;
}
/** Problems in one SVG drawing: errors (refused) and warnings (probably a mistake). */
export function lintSvg(text) {
  const errors = [];
  const warnings = [];
  // Every rule reads the file as written: comments are not removed first, so nothing hidden around or inside a comment can slip past a rule.
  const body = text;
  const kb = Math.round(Buffer.byteLength(text) / 1024);
  if (Buffer.byteLength(text) > MAX_SVG_BYTES) errors.push(`it is ${kb} KB; a logo stays under ${GOOD_SVG_BYTES / 1024} KB and may never pass ${MAX_SVG_BYTES / 1024} KB (simplify the paths, round numbers to 1 decimal)`);
  else if (Buffer.byteLength(text) > GOOD_SVG_BYTES) warnings.push(`it is ${kb} KB; a logo is usually under ${GOOD_SVG_BYTES / 1024} KB (too much detail for small icons?)`);
  if (!/^<svg[\s>]/.test(skipLeadingComments(body.replace(/^\s*<\?xml[^>]*>/, '')))) errors.push('it must start with <svg ...> (no DOCTYPE, nothing before it)');
  const view = body.match(/<svg[^>]*\sviewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/);
  if (!view) errors.push('the <svg> has no viewBox; use viewBox="0 0 512 512"');
  else if (Math.abs(Number(view[3]) - Number(view[4])) > 0.01) errors.push(`the viewBox is ${view[3]} x ${view[4]}; an icon must be square (viewBox="0 0 512 512")`);
  if (/<script|<foreignObject|<iframe|<embed|<object/i.test(body)) errors.push('it contains <script>, <foreignObject> or embedded content: not allowed in a logo (a script in an SVG runs when the file is opened)');
  if (/\son[a-z]+\s*=/i.test(body)) errors.push('it has an event handler (onclick=, onload= ...): not allowed');
  if (/javascript:/i.test(body)) errors.push('it contains "javascript:": not allowed');
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) errors.push('it has a DOCTYPE or ENTITY: not allowed');
  if (/<image[\s>]/i.test(body)) errors.push('it embeds a picture (<image>); a logo is drawn with shapes and paths only');
  for (const m of body.matchAll(/(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) if (!m[1].startsWith('#')) errors.push(`it links to "${m[1].slice(0, 60)}"; only links inside the file (href="#id") are allowed`);
  if (/url\(\s*["']?(?!#)/i.test(body) || /@import/i.test(body)) errors.push('it loads something from outside (url(...) or @import); only url(#id) is allowed');
  if (/<text[\s>]/i.test(body)) errors.push('it uses <text>: fonts are not available where icons are drawn, so the letters would vanish. Draw letters as <path> shapes, and put the app name in the page next to the logo');
  const colours = new Set([...body.matchAll(/(?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)/gi)].map((m) => m[1].toLowerCase()).filter((c) => !['none', 'currentcolor', 'transparent', 'inherit'].includes(c) && !c.startsWith('url')));
  if (colours.size > 5) warnings.push(`it uses ${colours.size} colours; a logo reads best with 2 or 3`);
  if ((body.match(/<path/gi) || []).length > 40) warnings.push('it has more than 40 paths; small icons need a simple drawing');
  return { errors, warnings };
}

// ---------- helpers ----------
const dataUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const pngUri = (png) => `data:image/png;base64,${png.toString('base64')}`;
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A drawing that fills its whole square (opaque corners) already has its own background: it is used as it is for the opaque icons. */
async function fullBleed(svg) {
  const { pixels, width } = await renderPng(svg, 64);
  const alpha = (x, y) => pixels[(y * width + x) * 4 + 3];
  return [alpha(2, 2), alpha(61, 2), alpha(2, 61), alpha(61, 61)].every((a) => a === 255);
}

/** The logo placed on a square of colour `bg`, scaled to `scale` of the side (opaque icons: iPhone, Android's round mask). */
const onBackground = (svg, bg, scale, side = 512) => {
  const size = side * scale;
  const at = (side - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}"><rect width="${side}" height="${side}" fill="${bg}"/><image x="${at}" y="${at}" width="${size}" height="${size}" href="${dataUri(svg)}"/></svg>`;
};

// seven-segment digits for the row numbers on the contact sheet (the renderer has no fonts)
const SEGMENTS = { a: [0, 0, 24, 5], b: [19, 0, 5, 22], c: [19, 20, 5, 22], d: [0, 37, 24, 5], e: [0, 20, 5, 22], f: [0, 0, 5, 22], g: [0, 18.5, 24, 5] };
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
const digit = (n, x, y, colour) => [...DIGITS[n]].map((s) => { const [dx, dy, w, h] = SEGMENTS[s]; return `<rect x="${x + dx}" y="${y + dy}" width="${w}" height="${h}" fill="${colour}"/>`; }).join('');

/** One contact sheet: a row per drawing. Each row: number | light: 16 px and 32 px (enlarged, pixels kept), 64, 160 | the same on dark | round mask | two tones (black and white). */
export async function contactSheet(drawings, bg = '#ffffff') {
  const ROW = 200;
  const width = 1480;
  const parts = [];
  for (const [index, { svg }] of drawings.entries()) {
    const y = index * ROW;
    const p16 = (await renderPng(svg, 16)).png;
    const p32 = (await renderPng(svg, 32)).png;
    const cells = (x0) => [
      `<image x="${x0 + 10}" y="${y + 68}" width="64" height="64" image-rendering="optimizeSpeed" href="${pngUri(p16)}"/>`,
      `<image x="${x0 + 94}" y="${y + 68}" width="64" height="64" image-rendering="optimizeSpeed" href="${pngUri(p32)}"/>`,
      `<image x="${x0 + 178}" y="${y + 68}" width="64" height="64" href="${dataUri(svg)}"/>`,
      `<image x="${x0 + 262}" y="${y + 20}" width="160" height="160" href="${dataUri(svg)}"/>`,
    ].join('');
    const scale = (await fullBleed(svg)) ? 160 : 112; // as the real maskable icon: a see-through drawing is put on the background at 70%
    parts.push(
      `<rect x="0" y="${y}" width="${width}" height="${ROW}" fill="${index % 2 ? '#f3f4f6' : '#e5e7eb'}"/>`,
      digit((index + 1) % 10, 22, y + 79, '#111827'),
      `<rect x="70" y="${y + 8}" width="440" height="${ROW - 16}" rx="12" fill="#ffffff"/>${cells(80)}`,
      `<rect x="520" y="${y + 8}" width="440" height="${ROW - 16}" rx="12" fill="#111827"/>${cells(530)}`,
      `<clipPath id="round${index}"><circle cx="1070" cy="${y + 100}" r="80"/></clipPath><g clip-path="url(#round${index})"><rect x="990" y="${y + 20}" width="160" height="160" fill="${bg}"/><image x="${1070 - scale / 2}" y="${y + 100 - scale / 2}" width="${scale}" height="${scale}" href="${dataUri(svg)}"/></g>`,
      `<rect x="1170" y="${y + 8}" width="300" height="${ROW - 16}" rx="12" fill="#9ca3af"/><g filter="url(#silhouette)"><image x="1240" y="${y + 20}" width="160" height="160" href="${dataUri(svg)}"/></g>`,
    );
  }
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${drawings.length * ROW}" viewBox="0 0 ${width} ${drawings.length * ROW}">
<filter id="silhouette" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0"/><feComponentTransfer><feFuncR type="discrete" tableValues="0 1"/><feFuncG type="discrete" tableValues="0 1"/><feFuncB type="discrete" tableValues="0 1"/></feComponentTransfer></filter>${parts.join('\n')}</svg>`;
  return (await renderPng(sheet, width)).png;
}

/** brand/brief.json, if the assistant wrote one (LOGO.md step 1). Only the fields the icons need are read. */
function readBrief() {
  try {
    const b = JSON.parse(readFileSync(join(root, 'brand', 'brief.json'), 'utf8'));
    const colours = b.colors ?? b.colours ?? {};
    return {
      name: typeof b.name === 'string' ? b.name.trim().slice(0, 45) : '',
      shortName: typeof b.short_name === 'string' ? b.short_name.trim().slice(0, 12) : '',
      primary: isHex(colours.primary) ? colours.primary : '',
      background: isHex(colours.background) ? colours.background : '',
      purpose: typeof b.purpose === 'string' ? b.purpose.trim().slice(0, 200) : '',
    };
  } catch {
    return { name: '', shortName: '', primary: '', background: '', purpose: '' };
  }
}

/** Put the icon links, colour and names into index.html. Only adds what is missing and replaces the kit's placeholders; the rest is left alone. */
export function patchHtml(html, { name, shortName, primary }) {
  // Vite's own placeholder icon is replaced, not kept next to ours
  let out = html.replace(/[ \t]*<link[^>]+rel=["']icon["'][^>]+href=["']\/vite\.svg["'][^>]*>\r?\n?/i, '');
  const wanted = [
    ['/favicon.svg', '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />'],
    ['/favicon-32.png', '<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />'],
    ['/apple-touch-icon.png', '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />'],
  ];
  for (const [href, tag] of wanted) {
    if (new RegExp(`<link[^>]+href=["']${href.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}["']`, 'i').test(out)) continue;
    const icons = [...out.matchAll(/^([ \t]*)<link[^>]+rel=["'](?:shortcut )?icon["'][^>]*>[ \t]*(?=\r?$)/gim)];
    const anchor = icons.at(-1) ?? out.match(/^([ \t]*)<link[^>]+rel=["']manifest["'][^>]*>[ \t]*(?=\r?$)/im);
    if (anchor && icons.length) out = `${out.slice(0, anchor.index + anchor[0].length)}\n${anchor[1]}${tag}${out.slice(anchor.index + anchor[0].length)}`;
    else if (anchor) out = `${out.slice(0, anchor.index)}${anchor[1]}${tag}\n${out.slice(anchor.index)}`;
    else out = out.replace(/([ \t]*)<\/head>/i, `    ${tag}\n$1</head>`);
  }
  if (primary) out = out.replace(/(<meta\s+name=["']theme-color["']\s+content=["'])[^"']*(["'])/i, `$1${primary}$2`);
  if (name) out = out.replace(/<title>\s*My class project\s*<\/title>/i, `<title>${esc(name)}</title>`);
  if (shortName || name) out = out.replace(/(<meta\s+name=["']apple-mobile-web-app-title["']\s+content=["'])My class(["'])/i, `$1${esc(shortName || name)}$2`);
  return out;
}

/** The manifest's names, colours and icon list. */
export function patchManifest(manifest, { name, shortName, primary, background, purpose }) {
  const out = { ...manifest };
  if (purpose && (!out.description || /^A class project\./.test(out.description))) out.description = purpose;
  if (name && (!out.name || out.name === 'My class project')) out.name = name;
  if ((shortName || name) && (!out.short_name || out.short_name === 'My class')) out.short_name = shortName || name.slice(0, 12);
  if (primary) out.theme_color = primary;
  if (background) out.background_color = background;
  out.icons = [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];
  return out;
}

// ---------- commands ----------
function svgFiles(list, fallbackDir) {
  const given = list.filter((a) => a.toLowerCase().endsWith('.svg')).map((a) => resolve(root, a));
  if (given.length) return given;
  const dir = join(root, ...fallbackDir);
  if (existsSync(dir)) {
    const found = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.svg')).sort().map((f) => join(dir, f));
    if (found.length) return found;
  }
  return existsSync(join(root, 'brand', 'logo.svg')) ? [join(root, 'brand', 'logo.svg')] : [];
}

function lintFiles(files) {
  return files.map((file) => ({ file: rel(file), ...(existsSync(file) ? lintSvg(readFileSync(file, 'utf8')) : { errors: ['the file does not exist'], warnings: [] }) }));
}

async function main() {
  const report = { ok: true, lint: [], wrote: [], notes: [] };
  const finish = () => {
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      for (const l of report.lint) {
        for (const e of l.errors) console.log(`✖ ${l.file}: ${e}`);
        for (const w of l.warnings) console.log(`⚠ ${l.file}: ${w}`);
        if (!l.errors.length && !l.warnings.length) console.log(`✔ ${l.file} follows the drawing rules`);
      }
      for (const w of report.wrote) console.log(`✔ wrote ${w}`);
      for (const n of report.notes) console.log(n);
    }
    process.exitCode = report.ok ? 0 : 1;
  };

  if (args.includes('--idea')) {
    const deploy = join(root, 'portal-deploy.mjs');
    if (!existsSync(deploy)) { report.ok = false; report.notes.push('portal-deploy.mjs is missing, so the portal cannot be asked. Restore it from the kit.'); return finish(); }
    const dir = join(root, 'brand', 'concepts');
    let n = 1;
    while (existsSync(join(dir, `idea-${n}.svg`))) n++;
    const out = `brand/concepts/idea-${n}.svg`;
    const words = args.filter((a, i) => i > args.indexOf('--idea') && !a.startsWith('--') && !['--root', '--colors'].includes(args[i - 1])).join(' ');
    const colours = option('--colors', '');
    const r = spawnSync(process.execPath, [deploy, 'logo-idea', words, '--out', out, ...(colours ? ['--colors', colours] : [])], { cwd: root, encoding: 'utf8', timeout: 90000 });
    if (!asJson) process.stdout.write(r.stdout || '');
    if (r.status !== 0 || !existsSync(join(root, out))) { report.ok = false; report.notes.push((r.stderr || r.stdout || 'The idea could not be made.').trim()); return finish(); }
    report.lint = lintFiles([join(root, out)]);
    report.idea = out;
    report.ok = !report.lint[0].errors.length;
    return finish();
  }

  if (args.includes('--lint')) {
    const files = svgFiles(args, ['brand', 'concepts']);
    if (!files.length) { report.ok = false; report.notes.push('No drawings found. Put the ideas in brand/concepts/*.svg and the chosen one in brand/logo.svg (LOGO.md).'); return finish(); }
    report.lint = lintFiles(files);
    report.ok = report.lint.every((l) => !l.errors.length);
    return finish();
  }

  if (args.includes('--sheet')) {
    const files = svgFiles(args, ['brand', 'concepts']).slice(0, 6);
    if (!files.length) { report.ok = false; report.notes.push('No drawings found. Put 3 ideas in brand/concepts/ (1.svg, 2.svg, 3.svg) as LOGO.md describes, then run this again.'); return finish(); }
    report.lint = lintFiles(files);
    const usable = files.filter((_, i) => !report.lint[i].errors.length);
    if (!usable.length) { report.ok = false; report.notes.push('No drawing passed the rules, so there is no sheet. Fix the ✖ items first.'); return finish(); }
    const png = await contactSheet(usable.map((f) => ({ file: f, svg: readFileSync(f, 'utf8') })), readBrief().background || '#ffffff');
    const out = join(root, '.cache', 'logo', 'sheet.png');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, png);
    report.sheet = rel(out);
    report.rows = usable.map((f, i) => `${i + 1}: ${rel(f)}`);
    report.wrote.push(`${rel(out)}  (open it and look: LOGO.md step 4)`);
    report.notes.push(`Rows: ${report.rows.join(', ')}`,
      'Each row, left to right: on white 16 px and 32 px (enlarged, real pixels), 64 px, large | the same on dark | inside a phone\'s round mask | in two tones (black and white only: does it still read?).');
    report.ok = report.lint.every((l) => !l.errors.length);
    return finish();
  }

  // the default: build every icon from brand/logo.svg
  const master = join(root, 'brand', 'logo.svg');
  if (!existsSync(master)) { report.ok = false; report.notes.push('brand/logo.svg does not exist yet. Follow LOGO.md: write 3 ideas to brand/concepts/, run  npm run icons -- --sheet , choose one, save it as brand/logo.svg.'); return finish(); }
  const svg = readFileSync(master, 'utf8');
  report.lint = lintFiles([master]);
  if (report.lint[0].errors.length) { report.ok = false; report.notes.push('Nothing written: fix the ✖ items in brand/logo.svg first.'); return finish(); }
  const brief = readBrief();
  const bg = brief.background || '#ffffff';
  const publicDir = join(root, FRONTEND, 'public');
  mkdirSync(publicDir, { recursive: true });
  const bleed = await fullBleed(svg);
  const outputs = [
    ['favicon.svg', Buffer.from(svg)],
    ['favicon-32.png', (await renderPng(svg, 32)).png],
    ['icon-192.png', (await renderPng(svg, 192)).png],
    ['icon-512.png', (await renderPng(svg, 512)).png],
    ['icon-512-maskable.png', (await renderPng(onBackground(svg, bg, bleed ? 1 : 0.7), 512)).png], // Android's round mask keeps the middle 80%
    ['apple-touch-icon.png', (await renderPng(onBackground(svg, bg, bleed ? 1 : 0.8), 180)).png], // iPhone: opaque, square
    ['og-image.png', (await renderPng(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${bg}"/><image x="435" y="150" width="330" height="330" href="${dataUri(svg)}"/></svg>`, 1200)).png],
  ];
  for (const [name, data] of outputs) { writeFileSync(join(publicDir, name), data); report.wrote.push(`${FRONTEND}/public/${name}`); }

  const manifestFile = join(publicDir, 'manifest.webmanifest');
  if (existsSync(manifestFile)) {
    try {
      writeFileSync(manifestFile, `${JSON.stringify(patchManifest(JSON.parse(readFileSync(manifestFile, 'utf8')), brief), null, 2)}\n`);
      report.wrote.push(`${FRONTEND}/public/manifest.webmanifest (names, colours, icons)`);
    } catch { report.notes.push(`⚠ ${FRONTEND}/public/manifest.webmanifest is not valid JSON, so it was not updated.`); }
  } else report.notes.push('No manifest.webmanifest: the "Install as an app" add-on adds one (npm run addons -- add installable-app).');
  const htmlFile = join(root, FRONTEND, 'index.html');
  if (existsSync(htmlFile)) {
    const before = readFileSync(htmlFile, 'utf8');
    const after = patchHtml(before, brief);
    if (after !== before) { writeFileSync(htmlFile, after); report.wrote.push(`${FRONTEND}/index.html (icon links${brief.primary ? ', theme colour' : ''}${brief.name ? ', title' : ''})`); }
  }
  report.notes.push(bleed ? 'The drawing fills its square, so it is used as it is for the iPhone and round-mask icons.' : `The drawing has a see-through background, so the iPhone and round-mask icons put it on ${bg} (brand/brief.json colors.background).`,
    'Check the result: npm run dev, then look at the browser tab. Publish as usual (npm run deploy).');
  return finish();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (asJson) console.log(JSON.stringify({ ok: false, error: error.message }));
    else console.log(`✖ ${error.message}`);
    process.exitCode = 1;
  });
}
