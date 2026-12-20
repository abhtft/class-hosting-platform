#!/usr/bin/env node
/**
 * Make a new student site repository from ONE released kit version (teacher's laptop; needs git and the gh CLI signed in):
 *
 *   node tools/new-site.mjs <name>                      newest released kit
 *   node tools/new-site.mjs <name> --kit 2.21.0         exactly that released kit
 *   node tools/new-site.mjs <name> --owner margdarshak-sites --portal https://deploy.example.com
 *   node tools/new-site.mjs <name> --no-secret          do not ask for the project's token (add the PORTAL_TOKEN secret yourself)
 *   node tools/new-site.mjs <name> --dry-run            only show what would happen; nothing is created
 *
 * What it does: takes the kit from the portal's shelf (kits/<version>/, signature and hash checked), writes it into a fresh folder, makes the
 * private repository `<owner>/<name>`, pushes it, asks for that project's token (hidden; it goes straight into the repository secret
 * PORTAL_TOKEN and is never printed, saved or put on a command line) and lets Actions open pull requests (for the Monday Update kit).
 * GitHub's "Use this template" button cannot do this: it copies only the template's current files, never an older version.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghCommand } from './gh-command.mjs';
import { fetchKit, portalOfRepo, writeKit } from './kit-fetch.mjs';

const DEFAULT_OWNER = 'margdarshak-sites';
const TEMPLATE = 'margdarshak-sites/class-student-template';

export function parseArgs(argv) {
  const flags = {}; const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [key, inline] = a.slice(2).split('=');
      if (['no-secret', 'dry-run', 'help'].includes(key)) flags[key] = true;
      else flags[key] = inline ?? argv[++i];
    } else rest.push(a);
  }
  return { name: rest[0] ?? '', flags };
}

function run(cmd, args, { cwd, input, allowFail = false } = {}) {
  const [file, argv] = cmd === 'gh' ? ghCommand(args) : [cmd, args];
  const r = spawnSync(file, argv, { cwd, input, encoding: 'utf8', shell: false });
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ')}`);
  return (r.stdout ?? '').trim();
}

/** The project's token: from a hidden prompt on a terminal, or one line on stdin (never from the command line). */
export async function readSecret(prompt, stdin = process.stdin, out = process.stderr) {
  if (!stdin.isTTY) {
    const chunks = [];
    for await (const chunk of stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0].trim();
  }
  out.write(prompt);
  stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
  return new Promise((done) => {
    let value = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); out.write('\n'); return done(value.trim()); }
        if (c === '\u0003') { stdin.setRawMode(false); process.exit(130); }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1); else value += c;
      }
    };
    stdin.on('data', onData);
  });
}

export async function main(argv, { stdin = process.stdin } = {}) {
  const { name, flags } = parseArgs(argv);
  if (flags.help || !name) { console.log(`Usage: node tools/new-site.mjs <name> [--kit 2.21.0] [--owner ${DEFAULT_OWNER}] [--portal URL] [--no-secret] [--dry-run]`); return; }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(name)) throw new Error('A site name uses lowercase letters, digits and hyphens (up to 40), like "shop1".');
  const owner = flags.owner || DEFAULT_OWNER;
  const repo = `${owner}/${name}`;
  const portal = flags.portal || process.env.PLATFORM_PORTAL || portalOfRepo(TEMPLATE, run);
  const kit = await fetchKit({ portal, version: flags.kit || '' });
  console.log(`Kit ${kit.version} from ${kit.portal} (signed by key ${kit.fingerprint}; released kits: ${kit.released.join(', ')}).`);
  if (flags['dry-run']) { console.log(`[dry-run] Would create the private repository ${repo} from kit ${kit.version}${flags['no-secret'] ? '' : ', ask for its token and set PORTAL_TOKEN'}. Nothing was created.`); return; }
  let token = '';
  if (!flags['no-secret']) {
    token = await readSecret(`Token of the project for ${name} (hidden, goes only into the PORTAL_TOKEN secret): `, stdin);
    if (!token || /\s/.test(token) || token.length < 16) throw new Error('That does not look like a project token. Nothing was created.');
  }
  const dir = mkdtempSync(join(tmpdir(), `new-site-${name}-`));
  try {
    writeKit(dir, kit);
    run('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    run('git', ['add', '-A'], { cwd: dir });
    run('git', ['-c', 'user.name=class-platform', '-c', 'user.email=noreply@users.noreply.github.com', 'commit', '-q', '-m', `New site from kit ${kit.version}`], { cwd: dir });
    run('gh', ['repo', 'create', repo, '--private', '--source=.', '--remote=origin', '--push'], { cwd: dir });
    console.log(`Created and pushed ${repo} (kit ${kit.version}).`);
    if (token) { run('gh', ['secret', 'set', 'PORTAL_TOKEN', '--repo', repo], { input: token }); console.log('Set the PORTAL_TOKEN secret.'); }
    const perms = run('gh', ['api', '-X', 'PUT', `repos/${repo}/actions/permissions/workflow`, '-f', 'default_workflow_permissions=write', '-F', 'can_approve_pull_request_reviews=true'], { allowFail: true });
    console.log(perms === '' ? 'Actions may open pull requests (for the Monday Update kit).' : 'Could not let Actions open pull requests: tick Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests" yourself.');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  console.log(`\nDone. ${token ? 'Push any change (or run the Deploy workflow) to publish the site.' : `Add the repository secret PORTAL_TOKEN in ${repo} (Settings > Secrets and variables > Actions), then push.`}\nTo stay on this kit line, add the repository variable KIT_PIN (for example ${kit.version.split('.').slice(0, 2).join('.')}).`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => { console.error(`\n✖ ${error.message}`); process.exitCode = 1; });
}
