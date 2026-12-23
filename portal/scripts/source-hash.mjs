// One hash of everything the built portal (web/app/) is made from. `npm run build` writes it to web/app/build.json and
// tests/test_portal_app.mjs recomputes it, so a change to the portal's sources without a rebuild fails the tests.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const portalDir = fileURLToPath(new URL('..', import.meta.url));
const repo = join(portalDir, '..');

/** Files outside portal/ that are bundled into the app. */
const SHARED = ['web/inbox.js', 'web/cards.js', 'web/updates.js', 'web/check.js', 'web/zip.js', 'web/backend-check.js', 'starter/template/frontend/src/platform/tokens.css'];
const TOP = ['index.html', 'client.html', 'vite.config.ts', 'vite.client.config.ts', 'tsconfig.json', 'package.json', 'package-lock.json', 'whats-new.md'];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function sourceFiles() {
  const src = walk(join(portalDir, 'src')).filter((p) => !/\.test\.tsx?$/.test(p));
  return [...TOP.map((f) => join(portalDir, f)), ...src, ...SHARED.map((f) => join(repo, f))]
    .map((p) => relative(repo, p).split('\\').join('/'))
    .sort();
}

export function sourceHash() {
  const hash = createHash('sha256');
  for (const file of sourceFiles()) {
    // line endings are normalised, so a Windows checkout (autocrlf) gives the same hash
    hash.update(`${file}\n`).update(readFileSync(join(repo, file), 'utf8').replace(/\r\n/g, '\n')).update('\n');
  }
  return hash.digest('hex');
}
