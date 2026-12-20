#!/usr/bin/env node
/**
 * Refresh the site TEMPLATE repository from a released kit (teacher's laptop; needs git and the gh CLI signed in). Run it after each release
 * has been published to the portal (`node admin.mjs portal-publish` from the tag):
 *
 *   node tools/template-release.mjs [2.22.0]       open a pull request in the template with that released kit (default: the newest)
 *   node tools/template-release.mjs --tag 2.22.0   after you merged it: tag the template's main `v2.22.0`
 *   --repo owner/name   (default margdarshak-sites/class-student-template)   --portal URL   --dry-run
 *
 * The kit comes from the portal's shelf (signature and hash checked), so the template carries that release's files and the portal's signing key.
 * No token is involved and nothing here touches the portal. The tag lets you see which kit version the template holds.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghCommand } from './gh-command.mjs';
import { fetchKit, portalOfRepo, writeKit } from './kit-fetch.mjs';

const DEFAULT_REPO = 'margdarshak-sites/class-student-template';

function run(cmd, args, { cwd, allowFail = false } = {}) {
  const [file, argv] = cmd === 'gh' ? ghCommand(args) : [cmd, args];
  const r = spawnSync(file, argv, { cwd, encoding: 'utf8', shell: false });
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ')}`);
  if (r.status !== 0) return null; // allowFail: a failed command is null (gh prints its error JSON on stdout, which must not count as an answer)
  return (r.stdout ?? '').trim();
}

/** The notice at the top of the template's README, written for the version it holds. */
export function templateHeader(version) {
  return `> **This is the class site TEMPLATE (kit ${version}).** It holds the student kit and **no token**, and it never publishes (its Deploy run ends green with "Not deployed").
> To make a real website from it:
> 1. Press **Use this template** > **Create a new repository**: owner \`margdarshak-sites\`, the site's name, **Private**.
> 2. In the NEW repository: *Settings* > *Secrets and variables* > *Actions* > *New repository secret*, name \`PORTAL_TOKEN\`, value = that project's token from the portal. Never add a token here, and never paste one in a chat.
> 3. Push any change (or *Actions* > *Deploy to class hosting* > *Run workflow*). Green means the site is live.
>
> **Which kit version does a copy get?** The template's current one, shown above and by the git tag on this repository (\`v${version}\`). GitHub's button never copies tags, so to start on another released version run \`npm run kit update -- --to <version>\` in the new copy (\`npm run kit\` lists the released versions), or make the repository with \`node tools/new-site.mjs\` from the platform repository.
> **Staying current:** each copy gets an "Update kit to X.Y.Z" pull request when your teacher releases a new kit (the *Update kit* workflow, Mondays). Merge it to stay current. To go to one chosen version, run that workflow by hand and type the version; to stay on one line, add the repository variable \`KIT_PIN\` (for example \`2.21\`).
> **The template itself** is refreshed from each release by the teacher (copies do not follow it).

`;
}

export function withHeader(readme, version) {
  const body = String(readme);
  const first = body.indexOf('\n\n');
  return first < 0 ? `${body}\n\n${templateHeader(version)}` : `${body.slice(0, first + 2)}${templateHeader(version)}${body.slice(first + 2)}`;
}

export async function main(argv) {
  const flags = {}; const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dry = true;
    else if (a.startsWith('--')) flags[a.slice(2)] = argv[++i];
    else rest.push(a);
  }
  const repo = flags.repo || DEFAULT_REPO;

  if (flags.tag) { // after the pull request is merged: tag the template's main
    const version = flags.tag;
    const tag = `v${version}`;
    const text = run('gh', ['api', `repos/${repo}/contents/platform.json?ref=main`, '--jq', '.content']);
    const held = JSON.parse(Buffer.from(text, 'base64').toString('utf8')).kitVersion;
    if (held !== version) throw new Error(`The template's main holds kit ${held}, not ${version}. Merge the template pull request first.`);
    const exists = run('gh', ['api', `repos/${repo}/git/ref/tags/${tag}`, '--jq', '.object.sha'], { allowFail: true });
    if (exists) { console.log(`${repo} already has the tag ${tag}.`); return; }
    if (flags.dry) { console.log(`[dry-run] Would tag ${repo} main as ${tag}.`); return; }
    const sha = run('gh', ['api', `repos/${repo}/commits/main`, '--jq', '.sha']);
    run('gh', ['api', `repos/${repo}/git/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`]);
    console.log(`Tagged ${repo} main as ${tag}.`);
    return;
  }

  const portal = flags.portal || process.env.PLATFORM_PORTAL || portalOfRepo(repo, run);
  const kit = await fetchKit({ portal, version: rest[0] || '' });
  console.log(`Kit ${kit.version} from ${kit.portal} (signed by key ${kit.fingerprint}).`);
  if (flags.dry) { console.log(`[dry-run] Would open a pull request in ${repo} that rebuilds the template from kit ${kit.version}.`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'template-release-'));
  try {
    const work = join(dir, 'template');
    run('gh', ['repo', 'clone', repo, work, '--', '--depth', '1']);
    for (const entry of readdirSync(work)) if (entry !== '.git') rmSync(join(work, entry), { recursive: true, force: true });
    writeKit(work, kit);
    writeFileSync(join(work, 'README.md'), withHeader(readFileSync(join(work, 'README.md'), 'utf8'), kit.version));
    const branch = `template-release/${kit.version}`;
    run('git', ['checkout', '-q', '-b', branch], { cwd: work });
    run('git', ['add', '-A'], { cwd: work });
    if (!run('git', ['status', '--porcelain'], { cwd: work })) { console.log(`The template already holds kit ${kit.version}. Nothing to do.${existsSync(join(work, 'platform.json')) ? ` To tag it: node tools/template-release.mjs --tag ${kit.version}` : ''}`); return; }
    run('git', ['-c', 'user.name=class-platform', '-c', 'user.email=noreply@users.noreply.github.com', 'commit', '-q', '-m', `Template: rebuild from the released kit ${kit.version}`], { cwd: work });
    run('git', ['push', '-q', '-f', 'origin', branch], { cwd: work });
    const url = run('gh', ['pr', 'create', '--repo', repo, '--head', branch, '--base', 'main', '--title', `Template: rebuild from the released kit ${kit.version}`, '--body', `Rebuilds the template from the released kit ${kit.version} on the portal (signature and hash checked). Nothing else changes. After merging, tag it: \`node tools/template-release.mjs --tag ${kit.version}\`.`], { cwd: work });
    console.log(`Opened ${url}\nAfter you merge it:  node tools/template-release.mjs --tag ${kit.version}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => { console.error(`\n✖ ${error.message}`); process.exitCode = 1; });
}
