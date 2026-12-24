#!/usr/bin/env node
// Builds every file `node admin.mjs portal-publish` puts next to the portal pages for students, in one place so the real publish and the
// local dev portal (tests/dev_server.py) cannot differ:
//
//   starter-kit.zip, kit-version.json             the student kit and its version file (what `platform update` and the Start here card read)
//   kit-version.json.sig, signing-key.pub         the signature of kit-version.json and the public key it verifies with (when a signer is given)
//   class-platform-mcp-<version>.tgz              the MCP package, one file per version (old ones stay: editor settings point at them)
//   class-platform-mcp.tgz                        always the newest copy; only used for the one-time `setup` command
//   mcp-version.json                              { version, url, alias, sha256 }: what `setup` and the MCP `status` tool compare against
//
//   node starter/publish-files.mjs <folder> <portal url>      (signs with a throwaway key: this is the local dev portal)
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign as ecdsaSign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildKitZip } from './build-kit.mjs';
import { buildMcpPackage } from './build-mcp-package.mjs';
import { fingerprint, verifyBytes } from './template/tools/signing.mjs';
import { compareVersions } from './template/tools/update-notice.mjs';

/**
 * A signer is { publicKeyPem, sign(bytes) -> base64 signature }. The real one is kmsSigner() (the key never leaves AWS KMS); tests and the local
 * dev portal use localSigner(). Without a signer the kit is published unsigned, as before 2.1.
 */
/**
 * Every static file `portal-publish` uploads besides the built ones: the pages in web/ and the student downloads (portal-downloads.json maps the
 * published name to its source file). Returns [[published name, absolute path]]. The real publish and the local dev portal both use it.
 */
/** The client app's own address, clients.<domain>, from the stack's site address pattern; null when the platform has no domain. */
export function clientAppUrl(siteUrlPattern) {
  const found = /^https:\/\/<student>\.([a-z0-9.-]+)\/$/.exec(String(siteUrlPattern || ''));
  return found ? `https://clients.${found[1]}/` : null;
}

/** The three files of the client app, as [name under sites/clients/, source file under web/, content type]. */
export const CLIENT_APP_FILES = [
  ['index.html', 'leads.html', 'text/html; charset=utf-8'],
  ['leads-app.js', 'leads-app.js', 'text/javascript; charset=utf-8'],
  ['leads-app.css', 'leads-app.css', 'text/css; charset=utf-8'],
];

/**
 * Publish the client app to sites/clients/, where clients.<domain> is served from. Returns its address, or null when the platform has no domain
 * or a project already holds the name (`taken`): that project's files are never overwritten.
 */
export function publishClientApp({ root, outputs, aws, taken, say = console.log }) {
  const url = clientAppUrl(outputs.SiteUrlPattern);
  if (!url) return null;
  if (taken) {
    say(`Note: a project named "clients" already exists, so the client app was NOT published at ${url}. Rename or remove that project, then publish again. The app still works at the portal's /clients.`);
    return null;
  }
  for (const [name, source, type] of CLIENT_APP_FILES) {
    aws('s3', 'cp', join(root, 'web', source), `s3://${outputs.BucketName}/sites/clients/${name}`, '--content-type', type, '--cache-control', 'no-cache');
  }
  aws('cloudfront', 'create-invalidation', '--distribution-id', outputs.DistributionId, '--paths', '/sites/clients/*', '/clients/*');
  return url;
}

export function portalPageFiles(root) {
  const web = join(root, 'web');
  const downloads = JSON.parse(readFileSync(join(root, 'portal-downloads.json'), 'utf8'));
  // the new portal app, built into web/app/ by `npm run build` in portal/ and committed (docs/PORTAL_APP.md); published as app/<path>
  const app = join(web, 'app');
  const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)).map((p) => `${f}/${p}`) : [f]));
  const appFiles = existsSync(app) ? walk(app).sort().map((f) => [`app/${f}`, join(app, ...f.split('/'))]) : [];
  return [
    ...readdirSync(web).filter((f) => statSync(join(web, f)).isFile()).map((f) => [f, join(web, f)]),
    ...appFiles,
    ...Object.entries(downloads).map(([name, source]) => [name, join(root, source)]),
  ];
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * `pages` is portalPageFiles(): the signed manifest lists the sha256 of every file that is published next to it (`portalFiles`), so a changed page,
 * kit or editor package is found by `verify` (and by anything else that checks the signature) even by someone who can write the portal's files but
 * cannot use the signing key. The manifest cannot list itself or its signature.
 */
/** Where the kit being published comes from (kit versioning V1): { gitCommit, dirty, tag, release }, or null when `root` is not a git checkout
 *  (the teacher package). `release` is true only for a clean checkout of exactly the tag v<version>, with a version that is not a pre-release:
 *  anything else is a development kit, and students who sync get it all the same, so `portal-publish` says so before it uploads. */
export function sourceInfo(root, version, git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()) {
  let gitCommit;
  try { gitCommit = git('rev-parse', 'HEAD'); } catch { return null; }
  if (!/^[0-9a-f]{40}$/.test(gitCommit)) return null;
  let dirty = false;
  try { dirty = git('status', '--porcelain', '--untracked-files=no').length > 0; } catch { dirty = true; }
  let tags = [];
  try { tags = git('tag', '--points-at', 'HEAD').split('\n').map((t) => t.trim()).filter(Boolean); } catch { /* no tags known */ }
  const tag = tags.includes(`v${version}`) ? `v${version}` : '';
  return { gitCommit, dirty, tag, release: Boolean(tag) && !dirty && !String(version).includes('-') };
}

/** The change notes for one kit version: the CHANGELOG.md section headed `## <version>` (or `## Unreleased (<version>)`), at most 4000 characters.
 *  They go inside the signed kit-version.json, so what a student reads before updating is what the teacher published. '' when there is none. */
export function changeNotes(changelog, version) {
  const lines = String(changelog || '').replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l === `## ${version}` || l === `## Unreleased (${version})`);
  if (at < 0) return '';
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  const text = lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
  return text.length > 4000 ? `${text.slice(0, 3990).replace(/\s+\S*$/, '')} ...` : text;
}

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** "owner/repo" from a GitHub remote address (https or ssh, with or without .git); '' for anything else. */
export function repoFromRemote(remote) {
  const m = String(remote || '').trim().match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  const repo = m ? `${m[1]}/${m[2]}` : '';
  return REPO_RE.test(repo) ? repo : '';
}

/**
 * The platform fields of version.json (update plan, step 2), so the portals can show the update card (web/updates.js):
 *   platform  the VERSION this publish runs        repo      where its releases are ("owner/repo"; '' when nobody knows)
 *   notices   the teacher's install-time choice     previous  the platform version published before this one ('' when none)
 * `releaseRepo` comes from the package's release.json, `remote` from the git checkout's origin; the version.json already on the portal fills
 * what this copy cannot know. `notices` is 'true' or 'false' from the installer (PORTAL_UPDATE_NOTICES), else the earlier choice, else true.
 */
export function platformInfo({ version, releaseRepo = '', remote = '', previousFile = null, notices = '' }) {
  if (!VERSION_RE.test(String(version || ''))) return null;
  const before = previousFile && typeof previousFile === 'object' ? previousFile : {};
  const earlier = VERSION_RE.test(String(before.platform || '')) ? before.platform : '';
  const repo = [releaseRepo, repoFromRemote(remote), before.repo].find((r) => typeof r === 'string' && REPO_RE.test(r)) || '';
  const choice = notices === 'true' ? true : notices === 'false' ? false : typeof before.notices === 'boolean' ? before.notices : true;
  const previous = earlier && earlier !== version ? earlier : VERSION_RE.test(String(before.previous || '')) && before.previous !== version ? before.previous : '';
  return { version, repo, notices: choice, previous };
}

/** kits/index.json after this publish (kit versioning V2): every released kit the portal keeps, newest first. Only a release is added. */
export function releaseIndex(previous, version, release, now) {
  const kept = (Array.isArray(previous?.released) ? previous.released : []).filter((r) => r && typeof r.version === 'string' && r.version !== version);
  const released = release ? [{ version, publishedAt: now }, ...kept] : kept;
  released.sort((a, b) => (a.version === b.version ? 0 : compareVersions(b.version, a.version)));
  return { released };
}

export function buildPublishFiles(dir, portalUrl, { signer = null, pages = [], now = () => Math.floor(Date.now() / 1000), forceRefresh = false, source = null, notes = '', previousIndex = null, platform = null } = {}) {
  const base = String(portalUrl).replace(/\/$/, '');
  mkdirSync(dir, { recursive: true });
  const kit = buildKitZip(join(dir, 'starter-kit.zip'), { portalUrl: base, signingKey: signer?.publicKeyPem ?? '' });
  const pinned = `class-platform-mcp-${buildMcpPackageVersion()}.tgz`;
  const pack = buildMcpPackage(join(dir, pinned), { portalUrl: base });
  copyFileSync(join(dir, pinned), join(dir, 'class-platform-mcp.tgz'));
  writeFileSync(join(dir, 'mcp-version.json'), `${JSON.stringify({ version: pack.version, url: `${base}/${pinned}`, alias: `${base}/class-platform-mcp.tgz`, sha256: pack.sha256, kitVersion: pack.kitVersion }, null, 2)}\n`);
  if (signer) writeFileSync(join(dir, 'signing-key.pub'), signer.publicKeyPem);
  // the portal's own "new version" check (web/app-update.js): the stamp is the publish time; forceRefresh sets minVersion (PORTAL_FORCE_REFRESH=1 in admin.mjs)
  const stamp = new Date(now() * 1000).toISOString().replace(/\D/g, '').slice(0, 14);
  // platform (update plan, step 2): the platform version this publish runs, where its releases are, the teacher's notice choice and the version
  // before it, so the portals can show an update card without guessing (web/updates.js). Only these four fields, all checked by platformInfo().
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: stamp, minVersion: forceRefresh ? stamp : '', ...(platform ? { platform: platform.version, repo: platform.repo, notices: platform.notices, previous: platform.previous } : {}) }));
  const listed = [...pages.map(([name, path]) => [name, path]), ...['starter-kit.zip', 'version.json', pinned, 'class-platform-mcp.tgz', 'mcp-version.json', ...(signer ? ['signing-key.pub'] : [])].map((name) => [name, join(dir, name)])];
  const portalFiles = Object.fromEntries(listed.map(([name, path]) => [name, sha256(readFileSync(path))]).sort(([a], [b]) => (a < b ? -1 : 1)));
  // serial: every publish has a higher one than the one before (a teacher's rollback included), so a replayed old manifest is told apart from a rollback
  const signed = signer ? { serial: now(), keyId: fingerprint(signer.publicKeyPem) } : {};
  // source (kit versioning V1): which commit this kit was built from and whether it is a tagged release, so "kit 2.21.0" always names one content
  const origin = source ? { source: { gitCommit: source.gitCommit, dirty: Boolean(source.dirty), tag: source.tag || '', release: Boolean(source.release) } } : {};
  const manifest = Buffer.from(`${JSON.stringify({ kit: 'class-platform-starter', kitVersion: kit.version, ...signed, minKit: kit.minKit, scripts: kit.scripts, managed: kit.managed, zipSha256: kit.sha256, files: kit.files, ...origin, ...(notes ? { notes } : {}), portalFiles }, null, 2)}\n`);
  writeFileSync(join(dir, 'kit-version.json'), manifest);
  if (signer) { // the signature covers these exact bytes; it is checked here too, so a wrong key or a broken signer is never published
    const signature = signer.sign(manifest);
    if (!verifyBytes(manifest, signature, signer.publicKeyPem)) throw new Error('The kit signature does not verify with the signing key, so nothing was published.');
    writeFileSync(join(dir, 'kit-version.json.sig'), `${signature}\n`);
  }
  const files = ['starter-kit.zip', 'version.json', 'kit-version.json', ...(signer ? ['kit-version.json.sig', 'signing-key.pub'] : []), pinned, 'class-platform-mcp.tgz', 'mcp-version.json'];
  // kit versioning V2: a clean tagged release is also kept in kits/<version>/ (the same signed bytes), and kits/index.json lists every release kept,
  // so a student can take the newest RELEASE (not a development kit) or go to an exact one (npm run kit update -- --to <version>)
  const release = Boolean(source?.release);
  if (release || previousIndex) {
    if (release) {
      const folder = join(dir, 'kits', kit.version);
      mkdirSync(folder, { recursive: true });
      for (const name of ['starter-kit.zip', 'kit-version.json', ...(signer ? ['kit-version.json.sig'] : [])]) {
        copyFileSync(join(dir, name), join(folder, name));
        files.push(`kits/${kit.version}/${name}`);
      }
    }
    mkdirSync(join(dir, 'kits'), { recursive: true });
    writeFileSync(join(dir, 'kits', 'index.json'), `${JSON.stringify(releaseIndex(previousIndex, kit.version, release, now()), null, 2)}\n`);
    files.push('kits/index.json');
  }
  return { files, kitVersion: kit.version, mcpVersion: pack.version, signed: Boolean(signer), portalFiles, release };
}

const pemOf = (der) => `-----BEGIN PUBLIC KEY-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`;

/** Signs with the platform's AWS KMS key through the AWS CLI. `aws` is (...args) => stdout text and carries the teacher's profile. */
export function kmsSigner(aws, keyId) {
  const publicKeyPem = pemOf(Buffer.from(JSON.parse(aws('kms', 'get-public-key', '--key-id', keyId)).PublicKey, 'base64'));
  return {
    publicKeyPem,
    sign(bytes) { // KMS signs a digest (a raw message may be at most 4096 bytes; the manifest is longer)
      const dir = mkdtempSync(join(tmpdir(), 'kit-sign-'));
      try {
        writeFileSync(join(dir, 'digest'), createHash('sha256').update(bytes).digest());
        return JSON.parse(aws('kms', 'sign', '--key-id', keyId, '--message', `fileb://${join(dir, 'digest').replace(/\\/g, '/')}`, '--message-type', 'DIGEST', '--signing-algorithm', 'ECDSA_SHA_256')).Signature;
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
  };
}

/** A throwaway key in memory: for tests and the local dev portal, never for a real platform. */
export function localSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    sign: (bytes) => ecdsaSign('sha256', bytes, privateKey).toString('base64'),
  };
}

// the package's version is the one in starter/mcp/package.json (read here so the file name is known before it is built)
function buildMcpPackageVersion() {
  return JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), 'mcp', 'package.json'), 'utf8')).version;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, url] = process.argv.slice(2);
  if (!dir || !url) {
    console.error('Usage: node starter/publish-files.mjs <folder> <portal url>');
    process.exitCode = 1;
  } else {
    const done = buildPublishFiles(resolve(dir), url, { signer: localSigner(), pages: portalPageFiles(resolve(dirname(fileURLToPath(import.meta.url)), '..')) }); // the dev portal signs with a throwaway key, so every local test exercises the signed path
    console.log(`kit ${done.kitVersion}, class-platform-mcp ${done.mcpVersion}: ${done.files.join(', ')}`);
  }
}
