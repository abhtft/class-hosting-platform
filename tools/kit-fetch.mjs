// Shared by tools/new-site.mjs and tools/template-release.mjs (maintainer tools, run on the teacher's laptop): fetch ONE released student kit
// from the portal's shelf (kits/<version>/), check its signature and hash exactly as a student's `npm run kit` does, and write it to a folder.
// Nothing here changes the portal or any repository.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { readZip } from '../starter/zip.mjs';
import { fingerprint, verifyBytes } from '../starter/template/tools/signing.mjs';
import { compareVersions, isRelease } from '../starter/template/tools/update-notice.mjs';

export const RELEASE_RE = /^\d+\.\d+\.\d+$/;
const sha = (data) => createHash('sha256').update(data).digest('hex');

/** The released kit `version` ('' = the newest release) from `portal`, verified. Throws an Error with a plain message. */
export async function fetchKit({ portal, version = '', fetchImpl = fetch }) {
  portal = String(portal || '').replace(/\/$/, '');
  if (!/^https?:\/\//.test(portal)) throw new Error('The portal address is missing (--portal https://...).');
  if (version && !RELEASE_RE.test(version)) throw new Error(`A kit version looks like 2.21.0 (got "${version}").`);
  const get = async (path, { optional = false } = {}) => {
    const response = await fetchImpl(`${portal}/${path}`).catch((e) => { throw new Error(`Cannot reach ${portal} (${e.cause?.code || e.message}).`); });
    if (!response.ok) { if (optional) return null; throw new Error(`${portal}/${path} answered HTTP ${response.status}.`); }
    return Buffer.from(await response.arrayBuffer());
  };
  const rootRaw = await get('kit-version.json');
  const rootVersion = JSON.parse(rootRaw.toString('utf8')).kitVersion;
  const indexRaw = await get('kits/index.json', { optional: true });
  let listed = [];
  try { listed = (JSON.parse(indexRaw?.toString('utf8') ?? '{}').released ?? []).map((r) => String(r?.version ?? r)); } catch { /* an unreadable list is an empty list */ }
  const released = [...new Set([...listed, ...(isRelease(rootVersion) ? [rootVersion] : [])])].filter((v) => RELEASE_RE.test(v)).sort((a, b) => compareVersions(b, a));
  const wanted = version || released[0];
  if (!wanted) throw new Error('The portal has no released kit yet (only a development kit). Publish a release first.');
  if (!released.includes(wanted)) throw new Error(`The portal has no released kit ${wanted}. Released kits: ${released.join(', ') || 'none'}.`);
  const base = wanted === rootVersion ? '' : `kits/${wanted}/`;
  const raw = base ? await get(`${base}kit-version.json`) : rootRaw;
  const info = JSON.parse(raw.toString('utf8'));
  if (info.kitVersion !== wanted) throw new Error(`The portal's ${base}kit-version.json is for kit ${info.kitVersion}, not ${wanted}.`);
  const signature = (await get(`${base}kit-version.json.sig`, { optional: true }))?.toString('utf8');
  const publicKey = (await get('signing-key.pub', { optional: true }))?.toString('utf8');
  if (!signature || !publicKey) throw new Error('The portal does not sign its kit, so it is not safe to start a site from it.');
  if (!verifyBytes(raw, signature, publicKey)) throw new Error('The kit is not signed by the portal\'s own key. Nothing was written.');
  const zip = await get(`${base}starter-kit.zip`);
  if (sha(zip) !== info.zipSha256) throw new Error('The downloaded kit does not match the hash the portal published. Try again.');
  return { version: wanted, files: readZip(zip), serial: Number(info.serial) || 0, notes: String(info.notes ?? ''), publicKey, fingerprint: fingerprint(publicKey), released, portal };
}

/**
 * Write the kit into `dir`. With `pin` (the default) platform.json also records the portal's signing key and serial, so a site made from it
 * trusts your portal from its first commit (the same pin `npm run kit` writes at the first update).
 */
export function writeKit(dir, kit, { pin = true } = {}) {
  const root = resolve(dir);
  for (const [path, data] of kit.files) {
    const target = resolve(root, path);
    if (isAbsolute(path) || path.includes('..') || !(target === root || target.startsWith(root + sep))) throw new Error(`The kit has an unsafe path: ${path}`);
    mkdirSync(dirname(target), { recursive: true });
    let bytes = data;
    if (pin && path === 'platform.json') bytes = Buffer.from(`${JSON.stringify({ ...JSON.parse(data.toString('utf8')), signingKey: kit.publicKey, serial: kit.serial }, null, 2)}\n`);
    writeFileSync(target, bytes);
  }
}

/** The portal address a template repository was built for (its platform.json), read with the gh CLI. */
export function portalOfRepo(repo, run) {
  const text = run('gh', ['api', `repos/${repo}/contents/platform.json`, '--jq', '.content']);
  return String(JSON.parse(Buffer.from(text, 'base64').toString('utf8')).portal ?? '');
}
