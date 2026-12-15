#!/usr/bin/env node
// kit: keep this project's rules and tools up to date with the class platform. Your own code is never touched.
// Nothing changes by itself: a deploy never updates the kit. You choose when, with one command:
//
//   npm run kit                          which kit you have, the newest released kit, and the released kits you can choose from
//   npm run kit update                   update to your teacher's newest RELEASED kit (shows what changes, saves every replaced file first)
//   npm run kit update -- --to 2.21.0    go to exactly that released kit (also back to an older one)
//   npm run kit update -- --pin 2.21     take the newest released 2.21.x kit (a pin: patches only); KIT_PIN=2.21 in the environment does the same
//   npm run kit update -- --dry-run      only show what would change
//   npm run kit update -- --force        also replace platform files you edited yourself (they are saved in .kit-backup/ first)
//   npm run kit update -- --dev          take your teacher's newest DEVELOPMENT kit (for testers; PLATFORM_KIT_CHANNEL=dev does the same)
//   npm run trust                        pin a new signing key after your teacher moved the platform (shows both keys, asks you to confirm)
//
// `sync` is kept for repositories whose Update kit workflow still calls it: it is `update --force`. `--apply` is accepted and changes nothing
// (update writes by default now).
//
// What it can change: only the platform-managed files listed in platform.json ("managed"): the rules for your AI editor, tools/,
// the deploy workflow, portal-deploy.mjs and the class helpers. Never frontend/, your backend code, .env files or anything else.
// Safety: it downloads over HTTPS from your portal, checks the signature and the zip against the hash the portal publishes, refuses any path
// that is not a managed file, and copies every file it replaces to .kit-backup/<time>/ first.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { fingerprint, judgeManifest, refusalText, verifyBytes } from './signing.mjs';
import { compareVersions, isRelease, missingScripts, newestRelease as newestOf } from './update-notice.mjs';
import { readZip } from './zip.mjs';

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(option('--root', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const KEEP_BACKUPS = 5; // how many .kit-backup/<time> folders are kept
const sha = (data) => createHash('sha256').update(data).digest('hex');
/** The same file with Windows line endings is the same file (a checkout may convert them), so compare text files with LF. */
const lf = (data) => (data.includes(0) ? data : Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n')));
const readJson = (path, fallback = {}) => { try { return JSON.parse(readFileSync(join(root, path), 'utf8')); } catch { return fallback; } };

/** fail() ends the run by throwing, so the process exits by itself (calling process.exit() while network connections are still closing
 *  can print a scary libuv assertion on Windows with newer Node versions). */
class Stop extends Error {}
/** A kit not signed by the key this project trusts: exit code 3, so `npm run deploy` can tell it from a broken download and carry on with the current kit. */
class Refused extends Stop {}
function refuse(message) {
  console.error(`
✖ ${message}`);
  throw new Refused(message);
}
function fail(message) {
  console.error(`
✖ ${message}`);
  throw new Stop(message);
}

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

async function main() {
  const platform = readJson('platform.json');
  const portal = String(option('--portal', process.env.PLATFORM_PORTAL || platform.portal || '')).replace(/\/$/, '');
  if (!portal) fail('platform.json has no "portal" address.');
  if (!['status', 'update', 'sync', 'trust'].includes(command)) fail('Usage: npm run kit   |   npm run kit update [-- --to <version>] [--dry-run] [--force] [--dev]   |   npm run trust');

  async function download(path, { optional = false } = {}) {
    const response = await fetch(`${portal}/${path}`).catch((e) => fail(`Cannot reach ${portal} (${e.cause?.code || e.message}). Check your internet connection.`));
    if (!response.ok) { if (optional) return null; fail(`${portal}/${path} answered HTTP ${response.status}.`); }
    return Buffer.from(await response.arrayBuffer());
  }

  const rawRoot = await download('kit-version.json');
  if (command === 'trust') return trust({ rawInfo: rawRoot, signature: await fetch(`${portal}/kit-version.json.sig`).then((r) => (r.ok ? r.text() : null), () => null), download, platform });
  const rootInfo = JSON.parse(rawRoot.toString('utf8'));
  // the released kits the portal keeps (kits/index.json, kit versioning V2); an older portal has none and then only a released root kit counts
  const index = await download('kits/index.json', { optional: true }).then((raw) => { try { return raw ? JSON.parse(raw.toString('utf8')) : null; } catch { return null; } });
  const released = (Array.isArray(index?.released) ? index.released : []).map((r) => String(r?.version ?? r)).filter((v) => VERSION_RE.test(v) && isRelease(v));
  released.sort((a, b) => compareVersions(b, a));
  const newestRelease = newestOf(rootInfo, index);
  const dev = args.includes('--dev') || process.env.PLATFORM_KIT_CHANNEL === 'dev';
  const wanted = option('--to', '');
  // a pin keeps a site on one kit line: "2.21" = the newest released 2.21.x, "2.21.0" = exactly that. --to always wins (an explicit choice).
  const pinSpec = String(option('--pin', process.env.KIT_PIN || '')).trim().replace(/^v/, '');
  if (pinSpec && !/^\d+(\.\d+){0,2}$/.test(pinSpec)) fail(`A kit pin looks like 2, 2.21 or 2.21.0 (got "${pinSpec}").`);
  const pinned = pinSpec ? [...new Set([...released, ...(isRelease(rootInfo.kitVersion) ? [rootInfo.kitVersion] : [])])].filter((v) => v === pinSpec || v.startsWith(`${pinSpec}.`)).sort((a, b) => compareVersions(b, a))[0] ?? '' : '';
  const targetRelease = pinSpec ? pinned : newestRelease; // what a plain update takes
  const mine = platform.kitVersion ?? 'unknown';

  if (command === 'status') {
    if (pinSpec) console.log(pinned ? `Pinned to ${pinSpec}: a plain update takes kit ${pinned}.` : `Pinned to ${pinSpec}, but your teacher has no released kit in that line.`);
    console.log(`Your kit: ${mine}   Newest released kit: ${newestRelease || 'none yet'}${!isRelease(rootInfo.kitVersion) ? `   (development kit on the portal: ${rootInfo.kitVersion})` : ''}`);
    if (released.length) console.log(`Released kits you can choose:  ${released.join(', ')}   (npm run kit update -- --to <version>)`);
    const pin = platform.signingKey ?? '';
    const judged = judgeManifest({ rawManifest: rawRoot, signature: await fetch(`${portal}/kit-version.json.sig`).then((r) => (r.ok ? r.text() : null), () => null), pin, installedSerial: 0 });
    console.log(!pin ? 'Kit signing: not pinned yet (your next kit update pins your teacher\'s key).' : judged.ok ? `✔ Kit signing: signed by your teacher's key ${fingerprint(pin)}.` : `✖ Kit signing: ${refusalText(judged.reason)}`);
    const lacking = Object.keys(missingScripts(root, rootInfo));
    if (lacking.length) console.log(`package.json is missing kit scripts: ${lacking.join(', ')}  (run: npm run kit update)`);
    const target = dev ? rootInfo.kitVersion : targetRelease;
    if (target && compareVersions(mine, target) < 0) console.log(`A newer kit is available (${target}): run  npm run kit update`);
    else if (!lacking.length) console.log('✔ Up to date.');
    return;
  }

  // which kit to install: --to a released version, --dev the newest published, otherwise the newest release
  let base = '';
  if (wanted) {
    if (!VERSION_RE.test(wanted)) fail(`--to needs a kit version like 2.21.0 (got "${wanted}").`);
    if (wanted !== rootInfo.kitVersion) base = `kits/${wanted}/`; // the portal's own newest kit is at its root
    if (base && !released.includes(wanted)) fail(`Your teacher's portal has no released kit ${wanted}. Released kits: ${released.join(', ') || 'none yet'}.`);
  } else if (!dev) {
    if (!newestRelease) {
      console.log(`Your kit: ${mine}. Your teacher has not released a kit yet (the portal has only the development kit ${rootInfo.kitVersion}), so there is nothing to update.\nTesters: npm run kit update -- --dev`);
      return;
    }
    if (!targetRelease) fail(`Pinned to ${pinSpec}, but your teacher has no released kit in that line. Released kits: ${released.join(', ') || 'none yet'}.`);
    if (compareVersions(mine, targetRelease) > 0 && !Object.keys(missingScripts(root, rootInfo)).length) {
      console.log(`Your kit: ${mine}, newer than ${pinSpec ? `the newest released ${pinSpec} kit` : 'the newest released kit'} ${targetRelease}. Nothing to do (to go back on purpose: npm run kit update -- --to ${targetRelease}).`);
      return;
    }
    if (targetRelease !== rootInfo.kitVersion) base = `kits/${targetRelease}/`;
  }
  const rawInfo = base ? await download(`${base}kit-version.json`) : rawRoot;
  const remoteInfo = JSON.parse(rawInfo.toString('utf8'));
  if (base && remoteInfo.kitVersion !== base.split('/')[1]) fail(`The portal's ${base}kit-version.json is for kit ${remoteInfo.kitVersion}, not ${base.split('/')[1]}, so nothing was changed. Tell your teacher.`);
  const signature = await fetch(`${portal}/${base}kit-version.json.sig`).then((r) => (r.ok ? r.text() : null), () => null); // none on a platform that does not sign (yet)
  const pin = platform.signingKey ?? ''; // the public key this project trusts: set by the first signed kit, changed only by `trust`
  // going to a chosen version may go back on purpose, so its older serial is not a replay
  const judged = judgeManifest({ rawManifest: rawInfo, signature, pin, installedSerial: wanted ? 0 : platform.serial ?? 0 });
  console.log(`Your kit: ${mine}   Kit to install: ${remoteInfo.kitVersion}${base ? '' : isRelease(remoteInfo.kitVersion) ? '' : ' (development kit)'}`);
  if (!judged.ok) refuse(refusalText(judged.reason)); // before anything is downloaded or written

  const syncing = command === 'sync'; // the old workflow's name for update --force
  const apply = !args.includes('--dry-run');
  const force = syncing || args.includes('--force');
  const zip = await download(`${base}starter-kit.zip`);
  if (sha(zip) !== remoteInfo.zipSha256) fail('The downloaded kit does not match the hash the portal published, so nothing was changed. Try again; if it repeats, tell your teacher.');
  let files;
  try { files = readZip(zip); } catch (error) { fail(`The kit zip could not be read: ${error.message}`); }

  const remotePlatform = JSON.parse(files.get('platform.json')?.toString('utf8') ?? '{}');
  // A project with no pin yet takes the key that came with the kit (it always trusted its first kit), but only if this manifest really is signed by it.
  let adoptedKey = '';
  if (!pin && signature && remotePlatform.signingKey) {
    if (!verifyBytes(rawInfo, signature, remotePlatform.signingKey)) refuse(refusalText('bad-signature'));
    adoptedKey = remotePlatform.signingKey;
  }
  const managed = remotePlatform.managed ?? [];
  if (!managed.length) fail('The portal kit lists no managed files, so nothing was changed.');
  const isManaged = (path) => managed.some((m) => (m.endsWith('/') ? path.startsWith(m) : path === m));
  const installed = readJson('kit-manifest.json', { files: {} }).files ?? {};

  const plan = [];
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!isManaged(path)) continue;
    const target = join(root, path);
    if (!existsSync(target)) { plan.push({ path, data, state: path in installed ? 'deleted' : 'new' }); continue; } // a kit file you (or your editor) deleted stays deleted
    const local = readFileSync(target);
    if (sha(lf(local)) === sha(lf(data))) plan.push({ path, data, state: 'same' });
    else if (installed[path] && sha(local) !== installed[path] && !force) plan.push({ path, data, state: 'edited' });
    else plan.push({ path, data, state: 'update' });
  }
  const obsolete = Object.keys(installed).filter((p) => isManaged(p) && !files.has(p));

  // scripts: add the ones package.json lacks (never change or remove one the student has; only plain `node tools/...` commands from the portal)
  const newScripts = missingScripts(root, remoteInfo);
  const label = { new: 'new      ', update: 'changed  ', same: 'same     ', edited: force ? 'replaced (you had edited it)' : 'EDITED by you (skipped; --force replaces it)', deleted: 'deleted by you (left deleted)' };
  for (const item of plan.filter((i) => i.state !== 'same')) console.log(`  ${label[item.state].padEnd(9)} ${item.path}`);
  for (const path of obsolete) console.log(`  no longer in the kit (left alone): ${path}`);
  const toWrite = plan.filter((i) => i.state === 'new' || i.state === 'update');
  const skipped = plan.filter((i) => i.state === 'edited');
  for (const [name, script] of Object.entries(newScripts)) console.log(`  script    npm run ${name}  (${script})`);
  console.log(`${toWrite.length} file(s) to write, ${plan.filter((i) => i.state === 'same').length} already current, ${skipped.length} skipped.`);
  const changesVersion = remoteInfo.kitVersion !== platform.kitVersion;
  const notes = typeof remoteInfo.notes === 'string' ? remoteInfo.notes.trim() : '';
  if (changesVersion && notes) console.log(`\nWhat is new in kit ${remoteInfo.kitVersion}:\n${notes}\n`);
  const notesFile = option('--notes', ''); // the Update kit workflow puts these in its pull request
  if (notesFile) writeFileSync(notesFile, changesVersion && notes ? notes : '');

  if (!apply && files.has('frontend/src/platform/SiteFeedback.tsx') && existsSync(join(root, 'frontend/src/FeedbackButton.tsx')) && looksLikeOldFeedbackButton(readFileSync(join(root, 'frontend/src/FeedbackButton.tsx'), 'utf8'))) {
    console.log('  moves     frontend/src/FeedbackButton.tsx (the old one-box form becomes the platform\'s Feedback form; a copy is kept)');
  }
  if (!apply) {
    console.log(toWrite.length || changesVersion || Object.keys(newScripts).length ? '\nNothing was written (--dry-run). Run again without --dry-run to update.' : '\nNothing to do.');
    return;
  }
  if (!toWrite.length && !changesVersion && !Object.keys(newScripts).length && (pin || !adoptedKey)) {
    console.log(syncing ? `\n✔ Your kit already matches kit ${remoteInfo.kitVersion}: 0 file(s) updated.` : '\nNothing to do.');
    return;
  }
  // every file that is replaced is first copied to .kit-backup/<time>/<path>, so nothing a student or an AI editor changed is ever lost
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-');
  const backupRoot = join('.kit-backup', stamp);
  let backedUp = 0;
  let editedReplaced = 0;
  for (const item of toWrite) {
    const target = join(root, item.path);
    if (existsSync(target)) {
      if (installed[item.path] && sha(readFileSync(target)) !== installed[item.path]) editedReplaced++;
      mkdirSync(dirname(join(root, backupRoot, item.path)), { recursive: true });
      copyFileSync(target, join(root, backupRoot, item.path));
      backedUp++;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, item.data);
    installed[item.path] = sha(item.data);
  }
  // one-time moves of a STUDENT file the kit used to hand out, when it is still the kit's old version (never an app's own design)
  for (const move of starterMoves(files)) {
    mkdirSync(dirname(join(root, backupRoot, move.path)), { recursive: true });
    copyFileSync(join(root, move.path), join(root, backupRoot, move.path));
    backedUp++;
    writeFileSync(join(root, move.path), move.data);
    console.log(`  moved     ${move.path}: ${move.why}`);
  }
  if (Object.keys(newScripts).length) {
    const raw = readFileSync(join(root, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw);
    pkg.scripts = { ...(pkg.scripts ?? {}), ...newScripts };
    writeFileSync(join(root, 'package.json'), `${JSON.stringify(pkg, null, /\n(\t)/.test(raw) ? '\t' : 2)}\n`);
    console.log(`Added ${Object.keys(newScripts).length} script(s) to package.json: ${Object.keys(newScripts).join(', ')}`);
  }
  const manifest = readJson('kit-manifest.json', { files: {} });
  writeFileSync(join(root, 'kit-manifest.json'), `${JSON.stringify({ ...manifest, kitVersion: remoteInfo.kitVersion, files: installed }, null, 2)}\n`);
  writeFileSync(join(root, 'platform.json'), `${JSON.stringify({ ...platform, kitVersion: skipped.length ? platform.kitVersion : remoteInfo.kitVersion, managed, ...(pin || adoptedKey ? { signingKey: pin || adoptedKey, serial: judged.serial } : {}) }, null, 2)}\n`);
  if (backedUp) { // keep only the newest few backup folders (their names are timestamps), so repeated updates never fill the disk
    const folders = readdirSync(join(root, '.kit-backup'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    for (const old of folders.slice(0, Math.max(0, folders.length - KEEP_BACKUPS))) rmSync(join(root, '.kit-backup', old), { recursive: true, force: true });
  }
  const saved = backedUp ? ` The ${backedUp} old file(s) are saved in ${backupRoot.replace(/\\/g, '/')}/${editedReplaced ? ` (${editedReplaced} of them had been edited by you)` : ''}.` : '';
  if (!toWrite.length && !changesVersion && !Object.keys(newScripts).length) console.log(`\n✔ ${syncing ? `Your kit already matches kit ${remoteInfo.kitVersion}: 0 file(s) updated.` : 'Nothing to do: every kit file is current.'} Your project now trusts your teacher's signing key ${fingerprint(adoptedKey)}.`);
  else if (syncing) console.log(`\n✔ Your kit now matches kit ${remoteInfo.kitVersion}: ${toWrite.length} file(s) updated.${saved}`);
  else console.log(`\n✔ Updated ${toWrite.length} file(s)${skipped.length ? `; ${skipped.length} edited file(s) kept as they are (kit version stays ${platform.kitVersion}; --force replaces them)` : ` to kit ${remoteInfo.kitVersion}`}.${saved} Run: npm run check`);
}

/**
 * Student files the kit used to give out and now replaces, but only while they are still the kit's own old version (or clearly its raw
 * starter form): kit 2.21 turned the bare one-box Feedback form into the platform's styled one (src/platform/SiteFeedback.tsx), and
 * src/FeedbackButton.tsx becomes a three-line wrapper. An app that wrote its own feedback button keeps it. The old file is backed up.
 */
const OLD_FEEDBACK_BUTTON = new Set(['4e68500b85402e95fbfd3d2ce34ec12c0738a3b9f5a863041b792083bd56ef1b']); // kit 2.17.0 to 2.20.x
function looksLikeOldFeedbackButton(text) {
  if (OLD_FEEDBACK_BUTTON.has(sha(lf(Buffer.from(text))))) return true;
  return !/from\s+['"]\.\/platform['"]/.test(text) && text.includes("'/app-feedback'") && text.includes('Share a suggestion or report a problem') && text.includes('feedback-backdrop');
}
function starterMoves(files) {
  const moves = [];
  const path = 'frontend/src/FeedbackButton.tsx';
  const target = join(root, path);
  const next = files.get(path);
  if (next && files.has('frontend/src/platform/SiteFeedback.tsx') && existsSync(join(root, 'frontend/src/platform/SiteFeedback.tsx')) && existsSync(target)) {
    const local = readFileSync(target, 'utf8');
    if (sha(lf(Buffer.from(local))) !== sha(lf(next)) && looksLikeOldFeedbackButton(local)) moves.push({ path, data: next, why: 'the old one-box form is now the platform\'s Feedback form' });
  }
  return moves;
}

/** `trust`: the platform now signs with a different key (it moved to a new account). Shows both fingerprints and asks the student to confirm with the teacher. */
async function trust({ rawInfo, signature, download, platform }) {
  const published = (await download('signing-key.pub')).toString('utf8');
  if (!signature || !verifyBytes(rawInfo, signature, published)) fail('The portal does not publish a kit signed by its own key, so there is nothing to trust. Tell your teacher.');
  const now = fingerprint(published);
  const old = platform.signingKey ? fingerprint(platform.signingKey) : '';
  if (old === now) { console.log(`✔ You already trust this key (${now}). Nothing to do.`); return; }
  if (!process.stdin.isTTY) fail('Run this yourself in a terminal (npm run trust): it needs your confirmation.');
  console.log(`The key your project trusts: ${old || '(none yet)'}\nThe key your portal now signs with: ${now}\n\nOnly continue if your teacher told you the platform moved or the key changed.`);
  const answer = await new Promise((done) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); rl.question(`Type ${now.slice(0, 4)} to trust the new key: `, (a) => { rl.close(); done(a.trim().toUpperCase()); }); });
  if (answer !== now.slice(0, 4)) fail('Not confirmed. Nothing was changed.');
  writeFileSync(join(root, 'platform.json'), `${JSON.stringify({ ...platform, signingKey: published, serial: Number(JSON.parse(rawInfo.toString('utf8')).serial) || 0 }, null, 2)}\n`);
  console.log('✔ Done. Run  npm run kit update  to take the kit from the new platform.');
}

main().catch((error) => {
  if (!(error instanceof Stop)) console.error(error);
  process.exitCode = error instanceof Refused ? 3 : 1;
});
