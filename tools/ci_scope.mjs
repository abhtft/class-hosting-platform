#!/usr/bin/env node
/**
 * How much of CI a pull request needs (.github/workflows/ci.yml, docs/ENVIRONMENTS.md section 3).
 *
 *   node tools/ci_scope.mjs --base <branch> --from <sha> --to <sha>   prints test=full|light, portal=, visit= for $GITHUB_OUTPUT
 *   node tools/ci_scope.mjs --run-light                               runs the light checks
 *
 * Light is only for documents and for the version numbers after a release. Anything this file does not know gets the full suite, and a
 * release pull request (into main) always gets everything.
 */
import { execFile, execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

// Markdown inside starter/, student/, teacher-package/ and tools/ ships in the kit, the package or a prompt, so it counts as code.
const DOCUMENT = /^(docs\/.+\.(md|png|svg|jpg)|study-guide\/.+\.md|\.github\/[^/]+\.md|[^/]+\.md)$/;
const VERSION_FILES = new Set(['VERSION', 'teacher-mcp/package.json', 'starter/mcp/package.json', 'starter/template/platform.json', 'tests/kit-versions.json']);
const PORTAL = /^(portal|web|lambda|sitechat|tests)\//;
const VISIT = /^(starter|sitechat)\/|^lambda\/lead_widget\.js$/;
const EVERYTHING = { test: 'full', portal: true, visit: true };

// The checks that read documents or version numbers. The full suite (tests/run.mjs) holds all of them too.
export const LIGHT_TESTS = ['test_spec.py', 'test_no_identifiers.py', 'test_doc_links.py', 'test_settings.py', 'test_template_ai.py', 'test_template_ops.py',
  'test_diagrams.mjs', 'test_night.mjs', 'test_app_update.mjs', 'test_kit.mjs', 'test_promote.mjs', 'test_release_flow.mjs'];

export function scopeOf(files, base) {
  if (base === 'main' || !files.length || files.some((f) => f.startsWith('.github/workflows/') || f === 'tools/ci_scope.mjs')) return { ...EVERYTHING };
  const bump = files.includes('VERSION'); // the version files change together, and only together are they a version bump
  if (files.every((f) => DOCUMENT.test(f) || (bump && VERSION_FILES.has(f)))) return { test: 'light', portal: false, visit: false };
  return { test: 'full', portal: files.some((f) => PORTAL.test(f)), visit: files.some((f) => VISIT.test(f)) };
}

async function runLight() {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  // They do not depend on each other, so they run side by side
  const results = await Promise.all(LIGHT_TESTS.map((name) => new Promise((done) => {
    execFile(name.endsWith('.py') ? python : process.execPath, [join(repo, 'tests', name)], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => done({ name, error, output: `${stdout}${stderr}` }));
  })));
  for (const r of results) console.log(r.error ? `FAIL ${r.name}\n${r.output || r.error.message}` : `ok   ${r.name}`);
  const failed = results.filter((r) => r.error).length;
  console.log(failed ? `${failed} light check(s) failed` : 'All light checks passed');
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => { const at = args.indexOf(name); return at < 0 ? '' : args[at + 1] ?? ''; };
  if (args.includes('--run-light')) process.exitCode = await runLight();
  else {
    const [from, to] = [option('--from'), option('--to')];
    // No range (a run started by hand) means no file list, which is the full run. --no-renames also lists the old name of a moved file.
    const files = from && to ? execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${from}...${to}`], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean) : [];
    const scope = scopeOf(files, option('--base'));
    console.log(Object.entries(scope).map(([k, v]) => `${k}=${v}`).join('\n'));
    console.error(`${files.length} changed file(s): ${JSON.stringify(scope)}`);
  }
}
