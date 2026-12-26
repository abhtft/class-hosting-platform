#!/usr/bin/env node
/**
 * Promote `develop` to `main` as a release in one command:
 *
 *   node tools/promote.mjs                  # release current X.Y.Z-dev -> X.Y.Z, tag it, and open the bump of develop to X.(Y+1).0-dev
 *   node tools/promote.mjs 2.22.0           # explicit release version
 *   node tools/promote.mjs 2.22.0 --next 2.22.1-dev
 *   node tools/promote.mjs --open-only      # stop after opening the PR into main (do not wait/merge/tag)
 *   node tools/promote.mjs --finish 2.22.0  # after an already-merged release PR: tag main and bump develop
 *   node tools/promote.mjs --merge-bump     # also merge the bump at once (when there is no live apply to log)
 *   node tools/promote.mjs --dry-run        # show what would change without committing or pushing
 *
 * The bump pull request stays open on purpose: the deploy log line of the live apply goes into it, so a release needs two pull requests, not four.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildKit } from '../starter/build-kit.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = resolve(here, '..');

export const RELEASE_RE = /^\d+\.\d+\.\d+$/;
export const DEV_RE = /^\d+\.\d+\.\d+-dev$/;

export function stripDev(version) {
  const v = String(version ?? '').trim();
  if (!DEV_RE.test(v)) throw new Error(`Expected a -dev version (like 2.22.0-dev), got "${v}".`);
  return v.slice(0, -'-dev'.length);
}

export function nextMinorDev(version) {
  const v = String(version ?? '').trim();
  if (!RELEASE_RE.test(v)) throw new Error(`Expected X.Y.Z release version, got "${v}".`);
  const [major, minor] = v.split('.').map(Number);
  return `${major}.${minor + 1}.0-dev`;
}

export function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { rest.push(a); continue; }
    const key = a.slice(2);
    if (['dry-run', 'open-only', 'no-wait', 'no-test', 'merge-bump', 'help'].includes(key)) flags[key] = true;
    else flags[key] = argv[++i];
  }
  return { version: rest[0], flags };
}

/** Match tests/test_kit.mjs: SHA-256 of the LF-normalised kit files without kitVersion. */
export function computeKitHash(repo) {
  const work = mkdtempSync(join(tmpdir(), 'promote-kit-'));
  try {
    const out = join(work, 'kit');
    buildKit(out);
    const manifest = JSON.parse(readFileSync(join(out, 'kit-manifest.json'), 'utf8'));
    const platform = JSON.parse(readFileSync(join(out, 'platform.json'), 'utf8'));
    delete platform.kitVersion;
    const files = { ...manifest.files, 'platform.json': JSON.stringify(platform) };
    return createHash('sha256').update(JSON.stringify(Object.entries(files).sort())).digest('hex');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Write JSON preserving LF line endings. */
function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function updateJsonField(path, key, value) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  data[key] = value;
  writeJson(path, data);
}

/** Update the machine-checked spec-facts block in docs/TECHNICAL_SPECIFICATION.md. */
export function updateSpecFactsVersion(specText, version) {
  const updated = specText
    .replace(/"kitVersion":\s*"[^"]+"/, `"kitVersion": "${version}"`)
    .replace(/"mcpPackage":\s*\{\s*"version":\s*"[^"]+"\s*\}/, `"mcpPackage": { "version": "${version}" }`);
  if (!updated.includes(`"kitVersion": "${version}"`) || !updated.includes(`"mcpPackage": { "version": "${version}" }`)) {
    throw new Error('Could not update kitVersion / mcpPackage.version in docs/TECHNICAL_SPECIFICATION.md');
  }
  return updated;
}

/** Promote `## Unreleased (...)` to `## <version>`, ensuring release notes are non-empty. */
export function promoteChangelog(changelog, version) {
  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  const lines = changelog.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^## Unreleased\b/.test(l));
  if (idx === -1) {
    if (lines.some((l) => l.trim() === `## ${version}`)) return changelog;
    throw new Error(`CHANGELOG.md has no "## Unreleased" heading to promote to ## ${version}.`);
  }
  let nextHeading = lines.slice(idx + 1).findIndex((l) => /^## /.test(l));
  nextHeading = nextHeading === -1 ? lines.length : idx + 1 + nextHeading;
  const body = lines.slice(idx + 1, nextHeading).join('\n').trim();
  const out = [...lines];
  out[idx] = `## ${version}`;
  if (!body) out.splice(idx + 1, 0, '', `Release ${version}.`);
  return out.join(eol);
}

/** Prepend `## Unreleased (<nextVersion>)` above the just-released `## <version>`. */
export function addUnreleasedChangelog(changelog, version, nextVersion) {
  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  if (new RegExp(`^## Unreleased\\s*\\(${nextVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`, 'm').test(changelog)) {
    return changelog;
  }
  const marker = `## ${version}`;
  if (!changelog.includes(marker)) {
    throw new Error(`CHANGELOG.md is missing "## ${version}" while preparing ${nextVersion}.`);
  }
  return changelog.replace(marker, `## Unreleased (${nextVersion})${eol}${eol}${marker}`);
}

/** Update VERSION, the three manifests, spec-facts, kit-versions.json, and CHANGELOG.md. */
export function applyVersionFiles(repo, { version, contentHash, mode = 'release', releasedVersion = '' }) {
  const versionFile = join(repo, 'VERSION');
  const teacherPkg = join(repo, 'teacher-mcp', 'package.json');
  const mcpPkg = join(repo, 'starter', 'mcp', 'package.json');
  const platformJson = join(repo, 'starter', 'template', 'platform.json');
  const specFile = join(repo, 'docs', 'TECHNICAL_SPECIFICATION.md');
  const kitVersionsFile = join(repo, 'tests', 'kit-versions.json');
  const changelogFile = join(repo, 'CHANGELOG.md');

  writeFileSync(versionFile, `${version}\n`);
  updateJsonField(teacherPkg, 'version', version);
  updateJsonField(mcpPkg, 'version', version);
  updateJsonField(platformJson, 'kitVersion', version);
  writeFileSync(specFile, updateSpecFactsVersion(readFileSync(specFile, 'utf8'), version));

  const kitVersions = JSON.parse(readFileSync(kitVersionsFile, 'utf8'));
  kitVersions[version] = contentHash;
  writeJson(kitVersionsFile, kitVersions);

  const changelog = readFileSync(changelogFile, 'utf8');
  const nextChangelog = mode === 'release'
    ? promoteChangelog(changelog, version)
    : addUnreleasedChangelog(changelog, releasedVersion, version);
  writeFileSync(changelogFile, nextChangelog);
}

function run(cmd, args, { cwd, allowFail = false } = {}) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    if (allowFail) return null;
    const msg = String(e.stderr || e.stdout || e.message).trim();
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${msg}`);
  }
}

function runVisible(cmd, args, { cwd }) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

function usage() {
  console.log([
    'Promote develop -> main as a clean release, tag it, and start the next -dev cycle:',
    '',
    '  node tools/promote.mjs                  release current X.Y.Z-dev -> X.Y.Z, tag it, open the bump of develop',
    '  node tools/promote.mjs 2.22.0           release as 2.22.0 and bump develop to 2.23.0-dev',
    '  node tools/promote.mjs 2.22.0 --next 2.22.1-dev',
    '  node tools/promote.mjs --open-only      only create the release PR into main',
    '  node tools/promote.mjs --finish 2.22.0  after PR merges: push tag v2.22.0 and bump develop',
    '  node tools/promote.mjs --no-wait        create PR without waiting for CI / auto-merging',
    '  node tools/promote.mjs --no-test        skip local fast checks before pushing',
    '  node tools/promote.mjs --merge-bump     merge the bump at once instead of leaving it open for the deploy log line',
    '  node tools/promote.mjs --dry-run        print actions without changing git or GitHub',
  ].join('\n'));
}

function findOpenPr(repo, head, base) {
  const out = run('gh', ['pr', 'list', '--head', head, '--base', base, '--state', 'open', '--json', 'number,url'], { cwd: repo });
  const prs = JSON.parse(out || '[]');
  return prs[0] ?? null;
}

/**
 * 'pending', 'failed' or 'passed' for a pull request's checks. The `test` job only appears once the `scope` job is done (.github/workflows/ci.yml),
 * so "nothing is running" is not enough: without a finished `test` the answer is still pending. A skipped job is fine, except `test`.
 */
export function checksState(rollup) {
  const checks = (rollup ?? []).map((c) => ({ name: c.name ?? c.context, result: (c.conclusion || c.state || '').toUpperCase() }));
  if (checks.some((c) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(c.result))) return 'failed';
  const done = checks.every((c) => ['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(c.result));
  return done && checks.some((c) => c.name === 'test' && c.result === 'SUCCESS') ? 'passed' : 'pending';
}

function waitAndMergePr(repo, prNumber, branch, base) {
  console.log(`Waiting for CI checks on PR #${prNumber} (${branch} -> ${base})...`);
  let state = 'pending';
  for (let i = 0; i < 180 && state === 'pending'; i += 1) { // at most 30 minutes
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
    const out = run('gh', ['pr', 'view', String(prNumber), '--json', 'statusCheckRollup'], { cwd: repo, allowFail: true });
    if (out) state = checksState(JSON.parse(out).statusCheckRollup);
  }
  if (state !== 'passed') throw new Error(`The checks of PR #${prNumber} ${state === 'failed' ? 'failed' : 'did not finish in 30 minutes'}. Nothing was merged.`);
  console.log(`Merging PR #${prNumber} into ${base}...`);
  runVisible('gh', ['pr', 'merge', String(prNumber), '--merge', '--delete-branch'], { cwd: repo });
}

function finishRelease(repo, version, nextDev, { mergeBump = false, dryRun = false } = {}) {
  const tag = `v${version}`;
  if (dryRun) {
    console.log(`[dry-run] Would tag ${tag} on origin/main and open/merge bump PR (${nextDev}) into develop.`);
    return;
  }
  runVisible('git', ['checkout', 'main'], { cwd: repo });
  runVisible('git', ['pull', 'origin', 'main'], { cwd: repo });
  const hasTag = run('git', ['tag', '-l', tag], { cwd: repo });
  if (!hasTag) {
    runVisible('git', ['tag', '-a', tag, '-m', `Release ${version}`], { cwd: repo });
  }
  runVisible('git', ['push', 'origin', tag], { cwd: repo });

  const bumpBranch = `chore/bump-${nextDev}`;
  runVisible('git', ['checkout', 'develop'], { cwd: repo });
  runVisible('git', ['pull', 'origin', 'develop'], { cwd: repo });
  runVisible('git', ['checkout', '-B', bumpBranch], { cwd: repo });
  run('git', ['merge', 'origin/main', '--no-edit'], { cwd: repo, allowFail: true });
  // Ensure version files cleanly point to nextDev even if merge had markers
  const unmerged = run('git', ['diff', '--name-only', '--diff-filter=U'], { cwd: repo });
  if (unmerged) {
    for (const f of unmerged.split(/\r?\n/).filter(Boolean)) runVisible('git', ['checkout', '--theirs', f], { cwd: repo });
  }
  const contentHash = computeKitHash(repo);
  applyVersionFiles(repo, { version: nextDev, contentHash, mode: 'dev', releasedVersion: version });
  runVisible('git', ['add', 'VERSION', 'teacher-mcp/package.json', 'starter/mcp/package.json', 'starter/template/platform.json', 'docs/TECHNICAL_SPECIFICATION.md', 'tests/kit-versions.json', 'CHANGELOG.md'], { cwd: repo });
  const dirty = run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repo });
  if (dirty) runVisible('git', ['commit', '-m', `chore(release): bump develop to ${nextDev} after ${tag}`], { cwd: repo });
  runVisible('git', ['push', '-f', '-u', 'origin', bumpBranch], { cwd: repo });

  let pr = findOpenPr(repo, bumpBranch, 'develop');
  if (!pr) {
    const url = run('gh', ['pr', 'create', '--base', 'develop', '--head', bumpBranch, '--title', `chore: bump develop to ${nextDev} after ${tag}`, '--body', `Syncs \`main\` (${tag}) back into \`develop\` and starts \`${nextDev}\`.`], { cwd: repo });
    pr = findOpenPr(repo, bumpBranch, 'develop') ?? { number: url.split('/').pop(), url };
  }
  if (mergeBump) waitAndMergePr(repo, pr.number, bumpBranch, 'develop');
  else console.log(`Opened develop bump PR: ${pr.url}\nAfter the live apply, add its line to docs/DEPLOY-LOG.md on the branch ${bumpBranch}, push, and merge that one pull request.`);

  runVisible('git', ['checkout', 'develop'], { cwd: repo });
  runVisible('git', ['pull', 'origin', 'develop'], { cwd: repo });
  console.log(`\nRelease ${tag} promoted.${mergeBump ? ` develop is at ${nextDev}.` : ''}`);
  console.log(`Next on laptop: publish the release kit (git switch --detach ${tag}; node admin.mjs portal-publish; git switch develop), then refresh the site template: node tools/template-release.mjs ${version}, merge its pull request, node tools/template-release.mjs --tag ${version}.`);
  console.log(`Next on laptop (when ready for prod):\n  git checkout main && git pull\n  node setup.mjs plan --profile default > plan-prod.txt\n  node setup.mjs apply <plan-id> --profile default`);
}

export async function main(argv, repo = DEFAULT_REPO) {
  const { version: rawVersion, flags } = parseArgs(argv);
  if (flags.help) { usage(); return; }

  const branch = run('git', ['branch', '--show-current'], { cwd: repo }) || 'HEAD';
  const dirty = run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repo });
  if (!flags['dry-run'] && dirty) throw new Error('Working tree has uncommitted changes to tracked files. Commit or stash them first.');

  const currentVersion = readFileSync(join(repo, 'VERSION'), 'utf8').trim();
  const targetVersion = flags.finish ?? rawVersion ?? stripDev(currentVersion);
  if (!RELEASE_RE.test(targetVersion)) throw new Error(`Release version must be X.Y.Z (got "${targetVersion}").`);
  const nextDev = flags.next ?? nextMinorDev(targetVersion);
  if (!DEV_RE.test(nextDev)) throw new Error(`--next version must end in -dev (got "${nextDev}").`);

  if (!flags['dry-run']) {
    run('gh', ['auth', 'status'], { cwd: repo });
    runVisible('git', ['fetch', 'origin', '--tags'], { cwd: repo });
  }

  if (flags.finish) {
    finishRelease(repo, targetVersion, nextDev, { mergeBump: Boolean(flags['merge-bump']), dryRun: Boolean(flags['dry-run']) });
    return;
  }

  if (!flags['dry-run']) {
    if (branch !== 'develop') throw new Error(`Switch to "develop" first (currently on "${branch}").`);
    const behind = Number(run('git', ['rev-list', '--count', 'HEAD..origin/develop'], { cwd: repo, allowFail: true }) || '0');
    if (behind > 0) throw new Error(`Local "develop" is ${behind} commit(s) behind origin/develop. Run "git pull origin develop" first.`);
  }

  const releaseBranch = `release/${targetVersion}`;
  if (!flags['dry-run'] && run('git', ['tag', '-l', `v${targetVersion}`], { cwd: repo })) {
    throw new Error(`Tag v${targetVersion} already exists. Pick the next version number or use --finish ${targetVersion}.`);
  }
  const contentHash = computeKitHash(repo);

  if (flags['dry-run']) {
    console.log(`[dry-run] Release: ${currentVersion} -> ${targetVersion} (branch ${releaseBranch} -> main, from ${branch}${dirty ? ', dirty tree' : ''})`);
    console.log(`[dry-run] Kit hash: ${contentHash}`);
    console.log(`[dry-run] Next develop version: ${nextDev}`);
    return;
  }

  runVisible('git', ['checkout', '-B', releaseBranch], { cwd: repo });
  applyVersionFiles(repo, { version: targetVersion, contentHash, mode: 'release' });

  if (!flags['no-test']) {
    const py = run('python', ['--version'], { cwd: repo, allowFail: true }) ? 'python' : 'python3';
    runVisible(process.execPath, [join(repo, 'tests', 'test_kit.mjs')], { cwd: repo });
    runVisible(py, [join(repo, 'tests', 'test_spec.py')], { cwd: repo });
    runVisible(py, [join(repo, 'tests', 'test_doc_links.py')], { cwd: repo });
  }

  runVisible('git', ['add', 'VERSION', 'teacher-mcp/package.json', 'starter/mcp/package.json', 'starter/template/platform.json', 'docs/TECHNICAL_SPECIFICATION.md', 'tests/kit-versions.json', 'CHANGELOG.md'], { cwd: repo });
  const stagedChanges = run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repo });
  if (stagedChanges) runVisible('git', ['commit', '-m', `chore(release): prepare ${targetVersion}`], { cwd: repo });
  runVisible('git', ['push', '-f', '-u', 'origin', releaseBranch], { cwd: repo });

  let pr = findOpenPr(repo, releaseBranch, 'main');
  if (!pr) {
    const url = run('gh', ['pr', 'create', '--base', 'main', '--head', releaseBranch, '--title', `Release ${targetVersion}`, '--body', `Promotes verified \`develop\` changes to \`main\` as release \`${targetVersion}\`.`], { cwd: repo });
    pr = findOpenPr(repo, releaseBranch, 'main') ?? { number: url.split('/').pop(), url };
  }
  console.log(`Release PR: ${pr.url}`);
  if (flags['open-only'] || flags['no-wait']) return;

  waitAndMergePr(repo, pr.number, releaseBranch, 'main');
  finishRelease(repo, targetVersion, nextDev, { mergeBump: Boolean(flags['merge-bump']) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`\nError: ${e.message}`);
    process.exitCode = 1;
  }
}
