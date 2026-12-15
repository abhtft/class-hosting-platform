// tools/new-site.mjs and tools/template-release.mjs (maintainer tools): fetch ONE released kit from a (fake) portal shelf, verify it, and drive
// git and gh (a fake gh records what it was asked). The project's token must reach only `gh secret set` on stdin, never a command line.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const load = (p) => import(pathToFileURL(join(repo, p)).href);
const { buildKit } = await load('starter/build-kit.mjs');
const { buildPublishFiles, localSigner } = await load('starter/publish-files.mjs');
const { fetchKit, writeKit } = await load('tools/kit-fetch.mjs');
const { withHeader } = await load('tools/template-release.mjs');
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');
const work = mkdtempSync(join(tmpdir(), 'new-site-'));
const servers = [];
const TOKEN = 'tok_0123456789abcdefXYZ';

try {
  // a portal shelf with two released kits (2.0.0 and 2.1.0) and a development kit at its root
  const signer = localSigner();
  const pub = buildPublishFiles(join(work, 'pub'), 'https://portal.example.test', { signer, now: () => 5000, source: { gitCommit: 'abc', dirty: false, tag: 'vX', release: true }, notes: 'notes' });
  const realVersion = pub.kitVersion;
  const base = JSON.parse(read(join(work, 'pub', 'kit-version.json')));
  const zip = readFileSync(join(work, 'pub', 'starter-kit.zip'));
  const manifest = (kitVersion, serial) => { const bytes = Buffer.from(`${JSON.stringify({ ...base, kitVersion, serial }, null, 2)}\n`); return { bytes, sig: Buffer.from(`${signer.sign(bytes)}\n`) }; };
  const at = (prefix, m) => ({ [`${prefix}/kit-version.json`]: m.bytes, [`${prefix}/kit-version.json.sig`]: m.sig, [`${prefix}/starter-kit.zip`]: zip });
  const serve = (map) => new Promise((resolve) => {
    const s = createServer((req, res) => { const body = map[req.url]; res.writeHead(body ? 200 : 404); res.end(body ?? ''); });
    servers.push(s);
    s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`));
  });
  const portal = await serve({
    ...at('', manifest('9.0.0-dev', 9000)), '/signing-key.pub': Buffer.from(signer.publicKeyPem),
    '/kits/index.json': Buffer.from(JSON.stringify({ released: [{ version: '2.0.0' }, { version: '2.1.0' }] })),
    ...at('/kits/2.0.0', manifest('2.0.0', 2000)), ...at('/kits/2.1.0', manifest('2.1.0', 2100)),
  });

  // ---- fetchKit / writeKit ----
  let kit = await fetchKit({ portal });
  assert.equal(kit.version, '2.1.0', 'no version = the newest RELEASE, never the development kit at the root');
  kit = await fetchKit({ portal, version: '2.0.0' });
  assert.equal(kit.version, '2.0.0');
  assert.equal(kit.serial, 2000);
  await assert.rejects(fetchKit({ portal, version: '3.0.0' }), /no released kit 3\.0\.0\. Released kits: 2\.1\.0, 2\.0\.0/);
  await assert.rejects(fetchKit({ portal, version: 'two' }), /looks like 2\.21\.0/);
  const unsignedPortal = await serve({ ...at('', manifest('2.0.0', 1)), '/kits/index.json': Buffer.from('{}') });
  await assert.rejects(fetchKit({ portal: unsignedPortal }), /does not sign its kit/);
  const otherKey = localSigner();
  const wrongKeyPortal = await serve({ ...at('', manifest('2.0.0', 1)), '/signing-key.pub': Buffer.from(otherKey.publicKeyPem) });
  await assert.rejects(fetchKit({ portal: wrongKeyPortal }), /not signed by the portal's own key/);
  const badHash = await serve({ ...at('', manifest('2.0.0', 1)), '/kits/2.0.0/starter-kit.zip': Buffer.from('x'), '/signing-key.pub': Buffer.from(signer.publicKeyPem), '/starter-kit.zip': Buffer.from('tampered') });
  await assert.rejects(fetchKit({ portal: badHash }), /does not match the hash/);
  say('fetchKit: newest release by default, an exact release on request; a development root, an unknown version, an unsigned portal, a wrong key and a tampered zip are all refused');

  const out = join(work, 'out');
  writeKit(out, kit);
  const pf = JSON.parse(read(join(out, 'platform.json')));
  assert.equal(pf.signingKey, kit.publicKey, 'the site trusts the portal key from its first commit');
  assert.equal(pf.serial, 2000);
  assert.ok(existsSync(join(out, 'AGENTS.md')) && existsSync(join(out, 'tools', 'platform.mjs')));
  assert.throws(() => writeKit(join(work, 'evil'), { ...kit, files: new Map([['../x', Buffer.from('x')]]) }), /unsafe path/);
  say('writeKit: writes the kit with the portal key pinned; an unsafe path is refused');

  // ---- new-site.mjs with a fake gh ----
  const bin = join(work, 'bin');
  mkdirSync(bin);
  const ghLog = join(work, 'gh.log');
  const secretLog = join(work, 'secret.in');
  const tplRepo = join(work, 'tpl');
  buildKit(tplRepo, { portalUrl: portal });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$@" >> '${ghLog.replace(/\\/g, '/')}'
if [ "$1" = secret ]; then cat > '${secretLog.replace(/\\/g, '/')}'; fi
if [ "$1" = repo ] && [ "$2" = clone ]; then cp -a '${tplRepo.replace(/\\/g, "/")}/.' "$4/"; (cd "$4" && git init -q -b main && git add -A && git -c user.name=t -c user.email=tester commit -q -m old && git init -q --bare -b main '${join(work, 'remote.git').replace(/\\/g, '/')}' && git remote add origin '${join(work, 'remote.git').replace(/\\/g, '/')}'); fi
if [ "$1" = pr ]; then echo https://github.com/x/y/pull/1; fi
if [ "$1" = api ] && echo "$2" | grep -q contents/platform.json; then printf '%s' '{"portal":"${portal}","kitVersion":"2.0.0"}' | base64 | tr -d '\\n'; fi
if [ "$1" = api ] && echo "$2" | grep -q 'git/ref/tags'; then echo '{"message":"Not Found","status":"404"}'; exit 1; fi
if [ "$1" = api ] && echo "$2" | grep -q 'commits/main'; then echo abc123; fi
exit 0
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
  // the fake portal lives in THIS process, so the child must not block it: run asynchronously
  const node = (script, args, input = '') => new Promise((resolve) => {
    const child = spawn(process.execPath, [join(repo, 'tools', script), ...args], { env });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(input);
  });

  let r = await node('new-site.mjs', ['Bad_Name', '--portal', portal]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lowercase letters, digits and hyphens/);
  r = await node('new-site.mjs', ['shop1', '--portal', portal, '--kit', '2.0.0', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Kit 2\.0\.0 from .*\[dry-run\] Would create the private repository margdarshak-sites\/shop1 from kit 2\.0\.0/s);
  assert.ok(!existsSync(ghLog), '--dry-run runs no gh command');
  r = await node('new-site.mjs', ['shop1', '--portal', portal, '--kit', '2.0.0'], 'short\n');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /does not look like a project token/);
  assert.ok(!existsSync(ghLog), 'a bad token creates nothing');
  r = await node('new-site.mjs', ['shop1', '--portal', portal, '--kit', '2.0.0'], `${TOKEN}\n`);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const log = read(ghLog);
  assert.match(log, /repo create margdarshak-sites\/shop1 --private --source=\. --remote=origin --push/);
  assert.match(log, /secret set PORTAL_TOKEN --repo margdarshak-sites\/shop1/);
  assert.match(log, /actions\/permissions\/workflow/);
  assert.equal(read(secretLog), TOKEN, 'the token reached gh secret set on stdin');
  assert.ok(!log.includes(TOKEN) && !r.stdout.includes(TOKEN) && !r.stderr.includes(TOKEN), 'the token is on no command line and in no output');
  rmSync(ghLog);
  r = await node('new-site.mjs', ['shop2', '--owner', 'acme', '--portal', portal, '--no-secret']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!read(ghLog).includes('secret set'), '--no-secret asks for nothing and sets nothing');
  assert.match(r.stdout, /Kit 2\.1\.0 from/, 'default = newest release');
  assert.match(r.stdout, /Add the repository secret PORTAL_TOKEN in acme\/shop2/);
  say('new-site: validates the name, dry-run creates nothing, a bad token creates nothing, the token goes only to gh secret set on stdin, --no-secret skips it');

  // ---- template-release.mjs ----
  rmSync(ghLog);
  r = await node('template-release.mjs', ['2.1.0', '--repo', 'o/tpl']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Opened https:\/\/github\.com\/x\/y\/pull\/1/);
  assert.match(read(ghLog), /pr create --repo o\/tpl --head template-release\/2\.1\.0 --base main --title Template: rebuild from the released kit 2\.1\.0/);
  assert.match(r.stdout, /--tag 2\.1\.0/);
  const header = withHeader('# My class project\n\nA website.\n', '2.1.0');
  assert.match(header, /^# My class project\n\n> \*\*This is the class site TEMPLATE \(kit 2\.1\.0\)\.\*\*/);
  assert.match(header, /`v2\.1\.0`/);
  assert.match(header, /\nA website\.\n$/);
  // --tag: refuses while main holds another kit; tags (a missing tag answers an error JSON on stdout, which is not "the tag exists")
  rmSync(ghLog);
  r = await node('template-release.mjs', ['--tag', '2.1.0', '--repo', 'o/tpl']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /main holds kit 2\.0\.0, not 2\.1\.0/);
  r = await node('template-release.mjs', ['--tag', '2.0.0', '--repo', 'o/tpl']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(read(ghLog), /api repos\/o\/tpl\/git\/refs -f ref=refs\/tags\/v2\.0\.0 -f sha=abc123/);
  assert.match(r.stdout, /Tagged o\/tpl main as v2\.0\.0/);
  say('template-release: opens a pull request that rebuilds the template from the chosen release; the README header names the version and the tag');

  console.log('test_new_site.mjs: all passed');
} finally {
  for (const s of servers) s.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
