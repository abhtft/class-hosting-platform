// Static checks for phone layout and "install as app" on the portal pages (web/): viewport, mobile CSS, manifest, icons, install.js, no service worker.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

// 1. Every portal page declares a viewport so phones do not show the desktop width
for (const page of ['web/index.html', 'web/teacher.html', 'web/student.html', 'web/help.html']) {
  assert.ok(/<meta name="viewport" content="width=device-width, initial-scale=1">/.test(read(page)), `${page} needs the viewport meta`);
}
say('all four portal pages declare the phone viewport');

// 2. Phone rules live in shared.css: 44px touch targets, one scrolling tab strip, 16px inputs
const css = read('web/shared.css');
const mobile = css.slice(css.indexOf('phones: touch sizes'));
assert.ok(/@media \(max-width: 680px\)[\s\S]*min-height: 44px/.test(mobile), 'shared.css needs 44px touch targets under 680px');
assert.ok(/\.tabs \{[^}]*overflow-x: auto/.test(mobile), 'the teacher tab strip must scroll sideways on phones');
assert.ok(/input, select, textarea \{ font-size: 16px/.test(mobile), 'inputs need 16px under 680px so iOS does not zoom');
assert.ok(/\.tiles \{ grid-template-columns: repeat\(2/.test(mobile), 'summary tiles need two columns on phones');
say('shared.css has the phone block: 44px targets, scrolling tab strip, 16px inputs, two-column tiles');

// 3. Install files: manifest, icons and the install script the portal pages load
const manifest = JSON.parse(read('web/manifest.webmanifest'));
assert.equal(manifest.display, 'standalone', 'manifest display must be standalone');
assert.equal(manifest.start_url, '/', 'manifest start_url must be the portal root');
for (const icon of manifest.icons) {
  assert.ok(existsSync(join(root, 'web', icon.src.replace(/^\//, ''))), `manifest icon ${icon.src} must exist in web/`);
}
assert.ok(manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512'), 'manifest needs 192 and 512 icons');
for (const shortcut of manifest.shortcuts ?? []) {
  assert.ok(['/teacher', '/student'].includes(shortcut.url), `shortcut ${shortcut.url} must be a portal page`);
}
for (const icon of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) {
  assert.ok(existsSync(join(root, 'web', icon)), `web/${icon} is missing`);
}
say('manifest parses, uses standalone, and every icon and shortcut exists');

// The logo is the app icon and the browser tab icon: the SVG source must exist and every portal page must link it
assert.ok(existsSync(join(root, 'web', 'logo.svg')), 'web/logo.svg is missing');
for (const page of ['web/teacher.html', 'web/student.html', 'web/help.html']) {
  assert.ok(read(page).includes('href="/logo.svg"'), `${page} must link /logo.svg as its tab icon`);
}
say('the logo SVG exists and every portal page uses it as the tab icon');

// install.js in the portal must match the kit copy (guards drift between the two)
assert.equal(read('web/install.js'), read('starter/template/frontend/public/install.js'), 'web/install.js must equal the kit copy');
say('web/install.js is identical to the kit install script');

// 4. Both portal pages link the manifest and the install script
for (const page of ['web/teacher.html', 'web/student.html']) {
  const html = read(page);
  assert.ok(html.includes('<link rel="manifest" href="/manifest.webmanifest">'), `${page} needs the manifest link`);
  assert.ok(html.includes('<script src="install.js" defer></script>'), `${page} needs install.js`);
}
say('teacher and student pages link the manifest and install.js');

// 5. No service worker, and nothing stored by the install script or the portal pages (no-cache rule)
for (const file of ['web/install.js', 'web/teacher.html', 'web/student.html', 'web/index.html', 'web/help.html', 'web/shared.css']) {
  assert.ok(!/serviceWorker/.test(read(file)), `${file} must not register a service worker`);
}
assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB|caches\./.test(read('web/install.js')), 'install.js must not store anything');
say('no service worker, and install.js stores nothing');

// 6. The publish step labels the manifest as a manifest. Without this the portal served application/octet-stream (found on the live portal 2026-12-09).
assert.ok(read('admin.mjs').includes("'.webmanifest': 'application/manifest+json"), 'admin.mjs portal-publish must label .webmanifest as application/manifest+json');
say('portal-publish labels the manifest application/manifest+json');

console.log('portal mobile and install checks passed');
