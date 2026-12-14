#!/usr/bin/env node
// The visit test: opens the built app in a real browser, the way a visitor does, and says how it feels to use (phase 1 of the student app
// quality plan). `npm run check` reads the files; this one looks at the pages.
//
//   npm run check:visit                       build the app, open each page on a phone (390 x 844) and a computer (1280 x 800), in light and
//                                             dark, and report: speed (Lighthouse), accessibility (axe), sideways scrolling on a phone, and
//                                             bars or pop-ups that cover each other. Ends with a visitor score (0-100) and the three fixes
//                                             that would help visitors most.
//   npm run check:visit -- --no-build         use the dist/ folder as it is (the deploy already built it)
//   npm run check:visit -- --url https://...  visit the published site instead of a local build
//   npm run check:visit -- --routes /,/help   choose the pages (default: the home page and the first pages of the header, up to 5)
//   npm run check:visit -- --quick            the home page only (what the GitHub deploy runs)
//   npm run check:visit -- --no-lighthouse    skip the speed measurement (faster)
//   npm run check:visit -- --out report.json  also save the full report there (it is always saved in .cache/visit/report.json)
//   add --json for a machine-readable result.
//
// It only warns: it always ends with exit code 0, so it never stops a deploy (a later kit turns the floor on, once results are clean).
//
// The browser and the test tools (Playwright, axe-core, Lighthouse; all open source) are not shipped in the kit (they are large). The first
// run installs one pinned version of each, with install scripts off, into .cache/visit/ (git and project sync ignore that folder), and
// downloads the browser Playwright uses. Nothing is added to the project's own packages. CLASS_VISIT_CHROME=/path/to/chrome uses a browser
// that is already installed instead of downloading one.
import { spawnSync } from 'node:child_process';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGzip } from 'node:zlib';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(option('--root', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const asJson = args.includes('--json');
const quick = args.includes('--quick');
const remoteUrl = option('--url', '');
const noBuild = args.includes('--no-build') || Boolean(remoteUrl);
const withLighthouse = !args.includes('--no-lighthouse');
const config = (() => { try { return JSON.parse(readFileSync(join(root, 'platform.json'), 'utf8')); } catch { return {}; } })();
const FRONTEND = config.frontend || 'frontend';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** The tools, pinned. A kit update moves them together. */
export const TOOLS = { playwright: '1.66.0', '@axe-core/playwright': '4.14.1', lighthouse: '13.8.0', 'chrome-launcher': '1.2.3' };

/** What a visitor notices, as numbers (web.dev Core Web Vitals; TBT is the lab stand-in for INP). */
export const LIMITS = { lcpMs: 2500, cls: 0.1, tbtMs: 200, accessibility: 90 };

export const VIEWS = [
  { name: 'phone', width: 390, height: 844, mobile: true },
  { name: 'computer', width: 1280, height: 800, mobile: false },
];

const log = (...line) => { if (!asJson) console.log(...line); };

// ---------- pages to visit ----------
/** The home page, then the header links and the "routes" list of site.json: public pages only (no sign-in areas, no patterns), up to `max`. */
export function pickRoutes(site, max = 5) {
  const wanted = ['/', ...(site?.nav ?? []).map((l) => l?.path), ...(site?.routes ?? [])];
  const ok = (p) => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !/[*:]/.test(p) && !/^\/(owner|account|admin)(\/|$)/.test(p);
  return wanted.filter((p, i) => ok(p) && wanted.indexOf(p) === i).slice(0, max);
}

// ---------- the local server (dist/ as the platform serves it: compressed, every unknown path answers index.html) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
const COMPRESS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml']);

export function serve(dir) {
  const base = resolve(dir);
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = normalize(join(base, path));
    if (!file.startsWith(base + sep) && file !== base) { res.writeHead(403).end(); return; }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      const index = join(file, 'index.html');
      file = existsSync(index) ? index : extname(path) ? '' : join(base, 'index.html');
    }
    if (!file || !existsSync(file)) { res.writeHead(404).end('not found'); return; }
    const ext = extname(file).toLowerCase();
    const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000' };
    if (COMPRESS.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding' });
      createReadStream(file).pipe(createGzip()).pipe(res);
    } else {
      res.writeHead(200, { ...headers, 'content-length': statSync(file).size });
      createReadStream(file).pipe(res);
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

// ---------- the tools (installed once into .cache/visit) ----------
const toolDir = process.env.CLASS_VISIT_DIR || join(root, '.cache', 'visit');

function toolsReady() {
  return Object.entries(TOOLS).every(([name, version]) => {
    try { return JSON.parse(readFileSync(join(toolDir, 'node_modules', name, 'package.json'), 'utf8')).version === version; } catch { return false; }
  });
}

function installTools() {
  mkdirSync(toolDir, { recursive: true });
  writeFileSync(join(toolDir, 'package.json'), JSON.stringify({ private: true, description: 'npm run check:visit tools (made again when needed)' }, null, 2));
  log('Installing the visit test tools once (Playwright, axe-core, Lighthouse) into .cache/visit/ ...');
  const specs = Object.entries(TOOLS).map(([name, version]) => `${name}@${version}`);
  const result = spawnSync(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', '--loglevel=error', ...specs],
    { cwd: toolDir, stdio: asJson ? 'pipe' : 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error('the visit test tools could not be installed (is this computer online?)');
}

/** import() a package from the tool folder (ESM or CommonJS, whatever its package.json points at). */
async function load(name) {
  const dir = join(toolDir, 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const dot = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.'];
  const pick = (e) => (typeof e === 'string' ? e : e && (pick(e.import) || pick(e.default) || pick(e.node) || pick(e.require)));
  const entry = pick(dot) || pkg.main || 'index.js';
  return import(pathToFileURL(join(dir, entry)).href);
}

/** The browser: CLASS_VISIT_CHROME, else Playwright's own Chromium (downloaded once). */
async function browserPath(playwright) {
  if (process.env.CLASS_VISIT_CHROME) return process.env.CLASS_VISIT_CHROME;
  let path = '';
  try { path = playwright.chromium.executablePath(); } catch { /* not known yet */ }
  if (path && existsSync(path)) return path;
  log('Downloading the browser once (about 150 MB) ...');
  spawnSync(process.execPath, [join(toolDir, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'], { cwd: toolDir, stdio: asJson ? 'pipe' : 'inherit' });
  try { path = playwright.chromium.executablePath(); } catch { path = ''; }
  if (!path || !existsSync(path)) throw new Error('the browser could not be downloaded (offline, or downloads are switched off here). Set CLASS_VISIT_CHROME to a Chrome or Chromium that is installed.');
  return path;
}

// ---------- what the page shows (runs inside the page) ----------
/* eslint-disable no-undef */
function measureLayout() {
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
    const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05 && r.width > 0 && r.height > 0;
  };
  // every element, also inside open shadow roots (the platform's lead card draws there)
  const everything = [];
  const collect = (node) => {
    for (const el of node.querySelectorAll('*')) { everything.push(el); if (el.shadowRoot) collect(el.shadowRoot); }
  };
  collect(document.body);
  const parentOf = (el) => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // sideways scrolling: the page is wider than the screen
  const scrollWidth = document.documentElement.scrollWidth;
  const wide = [];
  if (scrollWidth > vw + 1) {
    for (const el of everything) {
      const r = el.getBoundingClientRect();
      const up = parentOf(el);
      if (r.right > vw + 1 && r.width > 0 && visible(el) && !(up && up !== document.body && up.getBoundingClientRect().right > vw + 1)) wide.push(`${describe(el)} (${Math.round(r.right - vw)}px too wide)`);
      if (wide.length >= 3) break;
    }
  }
  // fixed and sticky things (bars, buttons, pop-ups) that cover each other; a full-screen layer (a dialog's backdrop) is left out
  const pinned = [];
  for (const el of everything) {
    const pos = getComputedStyle(el).position;
    if (pos !== 'fixed' && pos !== 'sticky') continue;
    if (!visible(el)) continue;
    let up = parentOf(el);
    let inside = false;
    while (up && up !== document.body) { const p = getComputedStyle(up).position; if (p === 'fixed' || p === 'sticky') { inside = true; break; } up = parentOf(up); }
    if (inside) continue;
    const r = el.getBoundingClientRect();
    if (r.width * r.height >= 0.9 * vw * vh) continue;
    if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
    pinned.push({ el, r, pos });
  }
  const overlaps = [];
  for (let i = 0; i < pinned.length; i++) {
    for (let j = i + 1; j < pinned.length; j++) {
      const a = pinned[i].r;
      const b = pinned[j].r;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 2) overlaps.push(`${describe(pinned[i].el)} and ${describe(pinned[j].el)}`);
    }
  }
  // how much of a phone screen the pinned things take (a visitor reads what is left)
  const coveredShare = pinned.filter((p) => p.pos === 'fixed').reduce((sum, p) => sum + (Math.max(0, Math.min(p.r.right, vw) - Math.max(p.r.left, 0)) * Math.max(0, Math.min(p.r.bottom, vh) - Math.max(p.r.top, 0))), 0) / (vw * vh);
  return { scrollWidth, width: vw, wide, overlaps, pinned: pinned.map((p) => describe(p.el)), coveredShare: Math.round(coveredShare * 100) / 100 };
}

/** Lets install.js show its bar, as a phone browser would once the app can be installed (headless browsers never send this event). */
function offerInstall() {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = () => Promise.resolve();
  event.userChoice = Promise.resolve({ outcome: 'dismissed' });
  window.dispatchEvent(event);
}
/* eslint-enable no-undef */

// ---------- plain fixes for the accessibility rules students meet most ----------
export const AXE_FIXES = {
  'color-contrast': 'Make the text darker or the background lighter (contrast 4.5:1 for body text, 3:1 for large text); check both light and dark.',
  'label-content-name-mismatch': 'Start the aria-label with the words the button shows (a voice user says what they see), or remove the aria-label.',
  'image-alt': 'Give the picture an alt text that says what it shows, or alt="" when it is only decoration.',
  'button-name': 'Give the button words: visible text, or an aria-label for an icon-only button.',
  'link-name': 'Give the link words that say where it goes (not only an icon).',
  label: 'Give the field a <label> (or aria-label) that says what to type.',
  'select-name': 'Give the choice list a <label> that says what it chooses.',
  'target-size': 'Make the button or link at least 24 x 24 px, or leave space around it.',
  'heading-order': 'Use headings in order (h1, then h2, then h3) without skipping a level.',
  'page-has-heading-one': 'Give each page one main heading (h1).',
  'landmark-one-main': 'Wrap the page content in <main> (the kit shell does this; keep it).',
  region: 'Put all content inside the page landmarks (header, main, footer).',
  'document-title': 'Give the page a <title> that says what it is.',
  'html-has-lang': 'Set the page language: <html lang="en"> (or the app\'s language).',
  'meta-viewport': 'Do not stop zooming: remove maximum-scale or user-scalable=no from the viewport tag.',
  'duplicate-id-aria': 'Give each element an id of its own.',
  'frame-title': 'Give the embedded frame (iframe) a title that says what it shows.',
  'video-caption': 'Add captions to the video, or make it decoration only (muted, no sound needed).',
  'aria-allowed-attr': 'Remove the aria- attribute that this kind of element cannot have.',
  'nested-interactive': 'Do not put a button or link inside another button or link.',
  list: 'Put only <li> items directly inside <ul> or <ol>.',
};

// ---------- scoring ----------
const IMPACT = { critical: 12, serious: 8, moderate: 3, minor: 1 };

/** One page's scores (0-100) from what was measured. Missing parts are left out of the total. */
export function scorePage(page) {
  const axePenalty = page.axe.reduce((sum, v) => sum + (IMPACT[v.impact] ?? 2), 0);
  const a11yParts = [Math.max(0, 100 - axePenalty)];
  if (page.lighthouse?.accessibility != null) a11yParts.push(page.lighthouse.accessibility);
  const layoutPenalty = page.views.reduce((sum, v) => sum + (v.wide.length ? 30 : 0) + Math.min(40, v.overlaps.length * 20) + (v.coveredShare > 0.25 ? 15 : 0), 0);
  const parts = {
    performance: page.lighthouse?.performance ?? null,
    accessibility: Math.round(Math.min(...a11yParts)),
    bestPractices: page.lighthouse?.bestPractices ?? null,
    seo: page.lighthouse?.seo ?? null,
    layout: Math.max(0, 100 - layoutPenalty),
  };
  const weights = { performance: 0.3, accessibility: 0.3, bestPractices: 0.1, seo: 0.1, layout: 0.2 };
  let total = 0;
  let used = 0;
  for (const [key, weight] of Object.entries(weights)) if (parts[key] != null) { total += parts[key] * weight; used += weight; }
  return { ...parts, visitor: Math.round(total / used) };
}

/** Plain-words findings, most harmful first. */
export function findings(pages) {
  const out = [];
  for (const page of pages) {
    const where = page.route;
    for (const view of page.views) {
      if (view.error) out.push({ key: `error:${view.view}:${view.scheme}`, weight: 50, where, text: `The ${view.view} (${view.scheme}) visit failed: ${view.error}`, fix: 'Open this page with npm run dev and look at the browser console.' });
      if (view.wide.length) out.push({ key: `wide:${view.view}`, weight: 40, where, text: `On a phone the page scrolls sideways (${view.wide[0]}).`, fix: 'Give that element max-width: 100% (pictures, tables, long words: overflow-wrap: anywhere), or let it wrap.' });
      for (const pair of view.overlaps) out.push({ key: `overlap:${view.view}:${pair}`, weight: 35, where, text: `On a ${view.view}, ${pair} cover each other.`, fix: 'Move one of them, or let the attention manager (kit 2.22) show one at a time.' });
      if (view.coveredShare > 0.25) out.push({ key: `covered:${view.view}`, weight: 20, where, text: `On a ${view.view}, pinned bars cover ${Math.round(view.coveredShare * 100)}% of the screen.`, fix: 'Keep pinned bars small; a visitor reads what is left.' });
    }
    for (const v of page.axe) out.push({ key: `axe:${v.id}`, weight: (IMPACT[v.impact] ?? 2) * 3, where, text: `${v.help}: ${v.example || 'see the report'} (${v.count} on the page${v.schemes ? `, ${v.schemes}` : ''})`, fix: v.fix });
    const lh = page.lighthouse;
    if (lh?.lcpMs > LIMITS.lcpMs) out.push({ key: 'lcp', weight: 30, where, text: `The main content appears after ${(lh.lcpMs / 1000).toFixed(1)} s on a slow phone (aim for ${LIMITS.lcpMs / 1000} s).`, fix: lh.lcpHint || 'Make the first picture or video smaller (WebP or AVIF, a poster image for video) and load less script before it.' });
    if (lh?.cls > LIMITS.cls) out.push({ key: 'cls', weight: 25, where, text: `Things jump around while the page loads (layout shift ${lh.cls.toFixed(2)}, aim for ${LIMITS.cls}).`, fix: 'Give pictures, videos and banners a fixed width and height (or aspect-ratio) so space is kept for them.' });
    if (lh?.tbtMs > LIMITS.tbtMs) out.push({ key: 'tbt', weight: 20, where, text: `The page is slow to answer taps while it starts (${Math.round(lh.tbtMs)} ms blocked, aim for ${LIMITS.tbtMs} ms).`, fix: 'Load less JavaScript at first: split big pages with lazy(), and drop libraries the page does not need.' });
  }
  // the same problem on many pages counts once, with the pages listed
  const merged = new Map();
  for (const f of out) {
    const known = merged.get(f.key);
    if (!known) merged.set(f.key, { ...f, pages: [f.where] });
    else if (!known.pages.includes(f.where)) known.pages.push(f.where);
  }
  return [...merged.values()].sort((a, b) => b.weight * b.pages.length - a.weight * a.pages.length);
}

// ---------- one visit ----------
async function visitPage(browser, AxeBuilder, base, route) {
  const views = [];
  const axeSeen = new Map();
  for (const view of VIEWS) {
    for (const scheme of ['light', 'dark']) {
      if (quick && view.name === 'computer' && scheme === 'dark') continue;
      const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, isMobile: view.mobile, hasTouch: view.mobile, deviceScaleFactor: view.mobile ? 2 : 1, colorScheme: scheme });
      // a returning visitor: the attention manager offers the install only from the second visit, and the test should see the offer too
      await context.addInitScript(() => { try { localStorage.setItem('class-attention', JSON.stringify({ visits: 2 })); } catch { /* storage off */ } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
      const result = { view: view.name, scheme, wide: [], overlaps: [], pinned: [], coveredShare: 0, errors };
      try {
        await page.goto(base + route, { waitUntil: 'networkidle', timeout: 30000 });
        await page.evaluate(offerInstall);
        await page.waitForTimeout(600);
        Object.assign(result, await page.evaluate(measureLayout));
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
        for (const v of axe.violations) {
          const seen = axeSeen.get(v.id);
          const label = `${view.name} ${scheme}`;
          if (seen) { seen.count = Math.max(seen.count, v.nodes.length); if (!seen.where.includes(label)) seen.where.push(label); }
          else axeSeen.set(v.id, { id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, where: [label], example: v.nodes[0]?.target?.join(' ') ?? '', fix: AXE_FIXES[v.id] || `See ${v.helpUrl}` });
        }
      } catch (error) {
        result.error = String(error.message || error).split('\n')[0];
      }
      views.push(result);
      await context.close();
    }
  }
  const all = VIEWS.length * 2 - (quick ? 1 : 0);
  const axe = [...axeSeen.values()].map((v) => ({ ...v, schemes: v.where.length === all ? '' : `only ${v.where.join(', ')}` }));
  return { route, views, axe };
}

async function runLighthouse(lighthouse, chromeLauncher, chromePath, url) {
  const chrome = await chromeLauncher.launch({ chromePath, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
  try {
    const result = await lighthouse(url, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] });
    const lhr = result.lhr;
    const score = (id) => (lhr.categories[id]?.score == null ? null : Math.round(lhr.categories[id].score * 100));
    const num = (id) => lhr.audits[id]?.numericValue ?? null;
    const lcpEl = lhr.audits['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.snippet;
    return {
      performance: score('performance'), accessibility: score('accessibility'), bestPractices: score('best-practices'), seo: score('seo'),
      lcpMs: num('largest-contentful-paint'), cls: num('cumulative-layout-shift'), tbtMs: num('total-blocking-time'), fcpMs: num('first-contentful-paint'),
      bytes: num('total-byte-weight'), lcpHint: lcpEl ? `The slowest part is ${lcpEl.slice(0, 120)}: make it lighter or load it first.` : '',
    };
  } finally {
    await chrome.kill();
  }
}

// ---------- the run ----------
function build() {
  const dir = join(root, FRONTEND);
  if (!existsSync(join(dir, 'node_modules'))) {
    if (existsSync(join(dir, 'dist', 'index.html'))) { log('ℹ The frontend packages are not installed, so the last build (dist/) is used.'); return; }
    throw new Error(`the frontend packages are not installed: run npm install in ${FRONTEND}/ first.`);
  }
  log('Building the app (npm run build) ...');
  const result = spawnSync(npm, ['run', 'build'], { cwd: dir, stdio: asJson ? 'pipe' : 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error('the build failed, so there is nothing to visit. npm run build shows why.');
}

function printReport(report) {
  const bar = (n) => (n == null ? '  -' : String(n).padStart(3));
  log('');
  log(`Visitor score ${report.score}/100  (speed${bar(report.parts.performance)}, accessibility${bar(report.parts.accessibility)}, layout${bar(report.parts.layout)}, good practice${bar(report.parts.bestPractices)}, search${bar(report.parts.seo)})`);
  for (const page of report.pages) {
    const lh = page.lighthouse;
    const speed = lh ? `  LCP ${(lh.lcpMs / 1000).toFixed(1)} s, CLS ${lh.cls.toFixed(2)}, TBT ${Math.round(lh.tbtMs)} ms` : '';
    log(`  ${page.route.padEnd(18)} ${String(page.scores.visitor).padStart(3)}/100${speed}`);
  }
  if (!report.top.length) { log('\n✔ Nothing a visitor would trip over was found.'); return; }
  log('\nThe fixes that would help visitors most:');
  report.top.forEach((f, i) => {
    log(`  ${i + 1}. ${f.text}${f.pages.length > 1 ? ` (${f.pages.length} pages)` : f.pages[0] !== '/' ? ` (${f.pages[0]})` : ''}`);
    log(`     Fix: ${f.fix}`);
  });
  if (report.more) log(`  ... and ${report.more} more in .cache/visit/report.json`);
  if (report.notes.length) log(`\nℹ ${report.notes.join('\nℹ ')}`);
}

/** On GitHub: a short table on the run's summary page. */
function writeSummary(report) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const cell = (n) => (n == null ? '-' : String(n));
  const lines = [`### Visit test: visitor score ${cell(report.score)}/100`, '',
    '| Page | Score | Speed | Accessibility | Layout | LCP | CLS | TBT |', '|---|---|---|---|---|---|---|---|',
    ...report.pages.map((p) => { const lh = p.lighthouse; return `| ${p.route} | ${p.scores.visitor} | ${cell(p.scores.performance)} | ${p.scores.accessibility} | ${p.scores.layout} | ${lh ? `${(lh.lcpMs / 1000).toFixed(1)} s` : '-'} | ${lh ? lh.cls.toFixed(2) : '-'} | ${lh ? `${Math.round(lh.tbtMs)} ms` : '-'} |`; }),
    '', ...(report.top.length ? ['**The fixes that would help visitors most**', '', ...report.top.map((f, i) => `${i + 1}. ${f.text} Fix: ${f.fix}`)] : ['Nothing a visitor would trip over was found.']),
    ...(report.notes.length ? ['', ...report.notes.map((n) => `> ${n}`)] : []), ''];
  try { appendFileSync(file, lines.join('\n')); } catch { /* the summary is a nicety */ }
}

async function main() {
  const started = Date.now();
  const site = (() => { try { return JSON.parse(readFileSync(join(root, FRONTEND, 'src', 'site.json'), 'utf8')); } catch { return {}; } })();
  const requested = option('--routes', '');
  const routes = requested ? requested.split(',').map((r) => r.trim()).filter(Boolean) : pickRoutes(site, quick ? 1 : 5);
  const notes = [];
  if (!noBuild) build();
  const dist = ['dist', 'build', 'out'].map((d) => join(root, FRONTEND, d)).find((d) => existsSync(join(d, 'index.html')));
  if (!remoteUrl && !dist) throw new Error('there is no built app (dist/index.html). Run npm run build first.');
  if (!toolsReady()) installTools();
  const pw = await load('playwright');
  const playwright = pw.chromium ? pw : pw.default;
  const axeModule = await load('@axe-core/playwright');
  const AxeBuilder = axeModule.AxeBuilder ?? axeModule.default?.AxeBuilder ?? axeModule.default;
  const chromePath = await browserPath(playwright);
  const server = remoteUrl ? null : await serve(dist);
  const base = (remoteUrl || server.url).replace(/\/$/, '');
  if (!remoteUrl) notes.push('This was the local build: the platform adds the get-in-touch card and the security header when it publishes, so a published visit (--url) can differ.');
  const browser = await playwright.chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] });
  const pages = [];
  try {
    for (const route of routes) {
      log(`Visiting ${route} ...`);
      pages.push(await visitPage(browser, AxeBuilder, base, route));
    }
  } finally {
    await browser.close();
  }
  if (withLighthouse) {
    try {
      const lighthouse = (await load('lighthouse')).default;
      const launcherModule = await load('chrome-launcher');
      const chromeLauncher = launcherModule.launch ? launcherModule : launcherModule.default;
      for (const page of pages) {
        log(`Measuring speed of ${page.route} (a mid-range phone on a slow connection) ...`);
        try { page.lighthouse = await runLighthouse(lighthouse, chromeLauncher, chromePath, base + page.route); } catch (error) { notes.push(`Speed of ${page.route} not measured: ${String(error.message || error).split('\n')[0]}`); }
      }
    } catch (error) {
      notes.push(`Speed not measured: ${String(error.message || error).split('\n')[0]}`);
    }
  }
  server?.close();
  for (const page of pages) page.scores = scorePage(page);
  const avg = (key) => { const v = pages.map((p) => p.scores[key]).filter((n) => n != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  const parts = { performance: avg('performance'), accessibility: avg('accessibility'), bestPractices: avg('bestPractices'), seo: avg('seo'), layout: avg('layout') };
  const all = findings(pages);
  const report = {
    version: 1, at: new Date().toISOString(), target: remoteUrl || 'local build', routes, seconds: Math.round((Date.now() - started) / 1000),
    score: avg('visitor'), parts, limits: LIMITS, top: all.slice(0, 3), more: Math.max(0, all.length - 3), findings: all, pages, notes,
  };
  mkdirSync(toolDir, { recursive: true });
  writeFileSync(join(toolDir, 'report.json'), JSON.stringify(report, null, 2));
  const out = option('--out', '');
  if (out) writeFileSync(resolve(out), JSON.stringify(report, null, 2));
  writeSummary(report);
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = String(error?.message || error);
    if (asJson) console.log(JSON.stringify({ version: 1, error: message }));
    else console.log(`⚠ The visit test did not run: ${message}`);
  }).finally(() => { process.exitCode = 0; });
}
