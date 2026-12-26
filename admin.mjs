#!/usr/bin/env node
// Teacher helper - manage student deploy keys (uses your local AWS CLI credentials).
//
//   node admin.mjs add alice bob     create keys and print what to send each student
//   node admin.mjs remove bob        revoke a key (site stays online)
//   node admin.mjs list              show students and their site URLs
//   node admin.mjs owner-setup <username>     set (or reset) the web-portal owner login (teacher-setup is the old name, still accepted) (encrypted; also clears any wrong-password wait)
//   node admin.mjs teacher-migrate   move a login kept in plain text into the encrypted parameter (you sign in again once)
//   node admin.mjs portal-publish    upload web/ (the portal pages) and clear the CDN cache
//   node admin.mjs github-setup <org> <app-id> <client-id> <private-key.pem> [installation-id]
//                                    store the Playground's GitHub App (asks for the client secret, hidden; docs/PLAYGROUND.md)
//   node admin.mjs github-check      say whether the Playground's GitHub App is stored (never prints a secret)
//   node admin.mjs leads-import <file.json|file.csv> --site <name> [--status <status>] [--write]   old enquiries become leads; a dry run without --write
//   node admin.mjs save-live [list]   keep today's live site of every project as a version, right after previews are switched on (releases.py)
//   node admin.mjs ai-routes list | set <file.json> | test <priority> | reset   the central AI route list (ai_routes.py)
//
// --stack <name> or STACK_NAME selects the deployed stack (default "student-hosting"). When this folder knows two or more platforms (setup.mjs
// keeps their state), a command that changes something asks which one, and is refused where it cannot ask.
import { execFileSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STACK, chooseStack, knownStacks, stackLine } from './installer/engine.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
// Names that would clash with internal folders or subdomains you are likely to use yourself.
// Add your own (e.g. "bs") here; an existing explicit DNS record always wins over the wildcard.
const RESERVED = new Set(['sites', 'uploads', 'www', 'api', 'admin', 'mail', 'ftp', 'app', 'apps', 'static', 'assets', 'archive', 'deploy', 'bs', 'lenden', 'preview', 'previews']);
const argv = process.argv.slice(2);
const stackAt = argv.indexOf('--stack');
const stackFlag = stackAt < 0 ? undefined : argv.splice(stackAt, 2)[1] ?? '';
const [command, ...names] = argv;

const aws = (...args) => execFileSync('aws', [...args, '--output', 'json'], { encoding: 'utf8' });

// Which platform (F-setup-safety): named, or asked for when this folder knows more than one and the command changes something.
const changes = ['add', 'remove', 'owner-setup', 'teacher-setup', 'teacher-migrate', 'portal-publish', 'github-setup', 'verify-cleanup'].includes(command)
  || (command === 'leads-import' && names.includes('--write')) || (command === 'save-live' && names[0] !== 'list') || (command === 'ai-routes' && ['set', 'reset'].includes(names[0]));
async function platform() {
  if (stackFlag !== undefined) {
    if (!stackFlag || stackFlag.startsWith('-')) throw new Error('--stack needs a value. Nothing was done.');
    return stackFlag;
  }
  if (process.env.STACK_NAME) return process.env.STACK_NAME;
  const stacks = changes ? knownStacks({ repo: dirname(fileURLToPath(import.meta.url)) }) : [];
  if (stacks.length < 2) return DEFAULT_STACK;
  const ask = (question) => new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    rl.question(`${question} `, (answer) => { rl.close(); resolve(answer); });
  });
  return chooseStack({ stacks, interactive: Boolean(process.stdin.isTTY), ask, hint: `Add --stack <name> (or set STACK_NAME), for example:  node admin.mjs ${command} --stack ${stacks[0]}` });
}
const STACK = await platform().catch((e) => { console.error(`${e.message}${e.hint ? `\n  ${e.hint}` : ''}`); process.exit(1); });
if (!process.env.CLASS_PLATFORM_STACK_SHOWN) { // setup.mjs has said it already when it runs this script
  let account = '';
  try { account = JSON.parse(aws('sts', 'get-caller-identity')).Account; } catch { /* not signed in: the next call says why */ }
  console.error(stackLine({ stack: STACK, account, profile: process.env.AWS_PROFILE }));
}

const outputs = Object.fromEntries(
  JSON.parse(aws('cloudformation', 'describe-stacks', '--stack-name', STACK)).Stacks[0].Outputs.map((o) => [
    o.OutputKey,
    o.OutputValue,
  ]),
);
const param = outputs.KeysParameterName;
const siteUrl = (name) => outputs.SiteUrlPattern.replace('<student>', name);

const keys = JSON.parse(JSON.parse(aws('ssm', 'get-parameter', '--name', param)).Parameter.Value || '{}');
const save = () => aws('ssm', 'put-parameter', '--name', param, '--type', 'String', '--overwrite', '--value', JSON.stringify(keys));

// Site names already taken by web-portal tokens (their folders share sites/<name>/ with CLI students).
function portalSlugs() {
  if (!outputs.TokensTableName) return new Set();
  const scan = JSON.parse(aws('dynamodb', 'scan', '--table-name', outputs.TokensTableName, '--filter-expression', 'begins_with(pk, :p)',
    '--expression-attribute-values', '{":p":{"S":"slug#"}}', '--projection-expression', 'pk'));
  return new Set(scan.Items.map((item) => item.pk.S.slice('slug#'.length)));
}

if (command === 'add') {
  const taken = portalSlugs();
  for (const name of names) {
    if (taken.has(name)) {
      console.error(`Skipping "${name}": a web-portal token already uses this site name.`);
      continue;
    }
    if (!NAME_RE.test(name) || RESERVED.has(name)) {
      console.error(`Skipping "${name}": use 1-30 lowercase letters, digits or "-" and not a reserved name.`);
      continue;
    }
    if (keys[name]) {
      console.log(`${name} already has a key (remove it first to rotate).`);
      continue;
    }
    keys[name] = randomBytes(12).toString('base64url');
    console.log(`\n--- send to ${name} ---\nDEPLOY_KEY=${name}.${keys[name]}\nSite: ${siteUrl(name)}`);
  }
  save();
} else if (command === 'remove') {
  for (const name of names) delete keys[name];
  save();
  console.log(`Removed: ${names.join(', ')} (takes effect within a minute)`);
} else if (command === 'list') {
  for (const name of Object.keys(keys).sort()) console.log(`${name.padEnd(20)} ${siteUrl(name)}`);
  console.log(`\n${Object.keys(keys).length} students, parameter uses ${JSON.stringify(keys).length}/4096 bytes`);
} else if (command === 'portal-publish') {
  const root = dirname(fileURLToPath(import.meta.url));
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.yml': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json; charset=utf-8', '.zip': 'application/zip', '.tgz': 'application/gzip', '.sig': 'text/plain; charset=utf-8', '.pub': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
  // Pages from web/, plus the student downloads (portal-downloads.json maps published name -> source file, so each has one source of truth).
  const { buildPublishFiles, changeNotes, clientAppUrl, kmsSigner, platformInfo, portalPageFiles, publishClientApp, sourceInfo } = await import('./starter/publish-files.mjs');
  // The student kit (zip + version file) and the MCP package (one tarball per version, the newest alias, mcp-version.json), all built fresh from
  // starter/ by the same code the local dev portal uses. The signed version file lists the sha256 of every file published (pages included).
  const kitTemp = mkdtempSync(join(tmpdir(), 'kit-publish-'));
  // Plain addresses of the classic pages always open the new portal (web/portal-switch.js, docs/PORTAL_APP.md "Classic pages")
  const pages = portalPageFiles(root);
  const uploads = [...pages];
  // The kit is signed with the platform's KMS key (created by the stack; the platform's functions cannot use it). A stack without the key (installed
  // before 2.1) publishes unsigned until `upgrade` adds it.
  const signer = outputs.KitSigningKeyId ? kmsSigner(aws, outputs.KitSigningKeyId) : null;
  if (!signer) console.log('Note: this stack has no kit signing key yet, so the kit is published unsigned. Run the upgrade to add it.');
  // Kit versioning V1: record the commit, and say plainly when this is not a tagged release (every student syncs to whatever is published here).
  const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
  const source = sourceInfo(root, version);
  if (source && !source.release) console.log(`Note: publishing a DEVELOPMENT kit (${version}, commit ${source.gitCommit.slice(0, 7)}${source.dirty ? ', with uncommitted changes' : ''}${source.tag ? '' : ', not a tagged release'}). Students are not offered it (they keep the newest release); testers can take it. For a release: check out the tag v<version> first.`);
  // Kit versioning V2: the released kits already on the portal (kits/index.json), so this publish adds to the list instead of replacing it
  const previousIndex = await fetch(`${String(outputs.PortalUrl).replace(/\/$/, '')}/kits/index.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null).catch(() => null);
  const notes = changeNotes(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version);
  // Update cards in the portals (update plan, step 2): which platform version this is, where its releases are, the teacher's notice choice
  // (PORTAL_UPDATE_NOTICES from the installer) and the version published before, read from the version.json already on the portal.
  const previousFile = await fetch(`${String(outputs.PortalUrl).replace(/\/$/, '')}/version.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null).catch(() => null);
  let releaseRepo = '';
  try { releaseRepo = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8')).repo || ''; } catch { /* a git checkout has no release stamp */ }
  let remote = '';
  try { remote = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
  const platform = platformInfo({ version, releaseRepo, remote, previousFile, notices: process.env.PORTAL_UPDATE_NOTICES || '' });
  const built = buildPublishFiles(kitTemp, outputs.PortalUrl, { signer, pages, forceRefresh: Boolean(process.env.PORTAL_FORCE_REFRESH), source, notes, previousIndex: previousIndex ?? { released: [] }, platform });
  if (built.release) console.log(`Kit ${version} is a release: kept in kits/${version}/ and listed in kits/index.json. Students are offered it with npm run kit update.`);
  else console.log(`Students are not offered this development kit: they keep the newest release until they choose to update (testers: npm run kit update -- --dev).`);
  for (const name of built.files) uploads.push([name, join(kitTemp, name)]);
  // The client app at clients.<domain> (docs/LEADS.md). A project that already holds the name keeps it. client-app.json tells the start
  // page's "I am a client" door where to go; without it the door stays on the portal.
  const slugRow = () => JSON.parse(aws('dynamodb', 'get-item', '--table-name', outputs.TokensTableName, '--key', JSON.stringify({ pk: { S: 'slug#clients' } })) || '{}').Item;
  const clientTaken = Boolean(clientAppUrl(outputs.SiteUrlPattern)) && (Boolean(keys.clients) || Boolean(outputs.TokensTableName && slugRow()));
  const clientUrl = publishClientApp({ root, outputs, aws, taken: clientTaken });
  if (clientUrl) {
    writeFileSync(join(kitTemp, 'client-app.json'), JSON.stringify({ url: clientUrl }));
    uploads.push(['client-app.json', join(kitTemp, 'client-app.json')]);
    console.log(`Client app: ${clientUrl}`);
  }
  const kit = { version: built.kitVersion };
  const files = uploads.map(([name]) => name);
  for (const [file, path] of uploads) {
    // Explicit content types: the AWS CLI guesses from the Windows registry, which can label .js as text/plain.
    aws('s3', 'cp', path, `s3://${outputs.BucketName}/portal/${file}`, '--content-type', TYPES[extname(file)] ?? 'application/octet-stream', '--cache-control', 'no-cache');
  }
  const listed = JSON.parse(aws('s3api', 'list-objects-v2', '--bucket', outputs.BucketName, '--prefix', 'portal/', '--query', 'Contents[].Key') || 'null') ?? [];
  // every older class-platform-mcp-<version>.tgz stays (editors' settings point at the exact version), and so does every released kit in kits/
  for (const key of listed.filter((k) => !files.includes(k.slice('portal/'.length)) && !/^portal\/class-platform-mcp-[\w.-]+\.tgz$/.test(k) && !k.startsWith('portal/kits/'))) aws('s3', 'rm', `s3://${outputs.BucketName}/${key}`);
  aws('cloudfront', 'create-invalidation', '--distribution-id', outputs.PortalDistributionId, '--paths', '/*');
  rmSync(kitTemp, { recursive: true, force: true });
  // The compute worker's runner (platform-owned code; the machine downloads it at every start). Only when the stack has the worker.
  if (outputs.WorkerInstanceId) aws('s3', 'cp', join(root, 'worker', 'runner.py'), `s3://${outputs.BucketName}/worker/runner.py`, '--content-type', 'text/x-python', '--cache-control', 'no-cache');
  console.log(`Published ${files.length} files (including the ${built.signed ? 'signed ' : ''}student kit ${kit.version} and class-platform-mcp ${built.mcpVersion}). Portal: ${outputs.PortalUrl}`);
} else if (command === 'verify-cleanup') {
  // Remove what `setup.mjs verify` left behind: the throwaway student's token rows and its sample site (live, preview and kept versions). Only names that verify itself makes.
  const slug = names[0] ?? '';
  if (!/^zz-verify-[a-z0-9]{1,10}$/.test(slug)) {
    console.error('verify-cleanup only removes the throwaway student that verify creates (zz-verify-...).');
    process.exit(1);
  }
  const key = (pk) => JSON.stringify({ pk: { S: pk } });
  const row = JSON.parse(aws('dynamodb', 'get-item', '--table-name', outputs.TokensTableName, '--key', key(`slug#${slug}`)));
  const token = row.Item?.token?.S;
  if (token) aws('dynamodb', 'delete-item', '--table-name', outputs.TokensTableName, '--key', key(`tok#${token}`));
  if (row.Item) aws('dynamodb', 'delete-item', '--table-name', outputs.TokensTableName, '--key', key(`slug#${slug}`));
  for (const prefix of ['sites', 'archive', 'previews', 'archive/_previews', 'releases']) aws('s3', 'rm', `s3://${outputs.BucketName}/${prefix}/${slug}/`, '--recursive');
  console.log(`Removed the throwaway student ${slug}.`);
} else if (command === 'owner-setup' || command === 'teacher-setup') { // owner-setup is the name shown since the rename; teacher-setup keeps working
  const username = names[0];
  if (!username || !/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    console.error('Usage: node admin.mjs owner-setup <username>   (3-40 letters, digits, . _ -)');
    process.exit(1);
  }
  const password = process.env.TEACHER_PASSWORD || (await askHidden('New owner password (min 10 chars): '));
  if (password.length < 10) {
    console.error('Password must be at least 10 characters.');
    process.exit(1);
  }
  // Must match scrypt_hash() in lambda/portal.py. Re-running keeps the signing secret of the encrypted record, so sessions survive a password
  // change; a login moved from the plain parameter gets a new secret (everyone signs in again once). reset_at clears every wrong-password wait.
  const salt = randomBytes(16);
  const hashed = { username, salt: salt.toString('base64url'), hash: scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64url') };
  if (!outputs.TeacherSecureParameterName) { // a platform from before the encrypted login: keep its old place until it is updated
    const existing = readPlainTeacher();
    aws('ssm', 'put-parameter', '--name', outputs.TeacherParameterName, '--type', 'String', '--overwrite', '--value', JSON.stringify({ ...hashed, secret: existing.secret || randomBytes(32).toString('base64url') }));
    console.log(`Teacher login saved for "${username}" (takes effect within a minute). Update the platform (plan, then apply) and run teacher-migrate to encrypt it.`);
  } else {
    const existing = readSecureTeacher();
    writeSecureTeacher({ ...hashed, secret: existing?.secret || randomBytes(32).toString('base64url'), reset_at: Math.floor(Date.now() / 1000) });
    emptyPlainTeacher();
    console.log(`Teacher login saved for "${username}", encrypted (takes effect within a minute). Any wrong-password wait is cleared.`);
  }
} else if (command === 'teacher-migrate') {
  // Move a login kept in the plain parameter into the encrypted one, with a new signing secret (decision 10: sign in again once), then empty the
  // plain one. Safe to repeat.
  if (!outputs.TeacherSecureParameterName) {
    console.error('This platform is from before the encrypted teacher login. Update it first (plan, then apply), then run this again.');
    process.exit(1);
  }
  const secure = readSecureTeacher();
  const plain = readPlainTeacher();
  if (secure?.hash) {
    if (plain.hash) emptyPlainTeacher();
    console.log(`The teacher login is already encrypted in ${outputs.TeacherSecureParameterName}.${plain.hash ? ' The old plain copy is now empty.' : ''}`);
  } else if (!plain.hash) {
    console.error('There is no teacher login to move. Set one: node admin.mjs owner-setup <username>');
    process.exit(1);
  } else {
    writeSecureTeacher({ username: plain.username, salt: plain.salt, hash: plain.hash, secret: randomBytes(32).toString('base64url'), reset_at: Math.floor(Date.now() / 1000) });
    const check = readSecureTeacher();
    if (check?.hash !== plain.hash) {
      console.error('The encrypted copy could not be read back, so the plain one was kept. Nothing else changed.');
      process.exit(1);
    }
    emptyPlainTeacher();
    console.log(`Moved the teacher login of "${plain.username}" into ${outputs.TeacherSecureParameterName} (encrypted) and emptied the plain one.`);
    console.log('Within a minute every teacher session ends: sign in again with the same username and password.');
  }
} else if (command === 'github-setup') {
  // The Playground's GitHub App, stored as one SecureString. The key file and the secret never go on a command line: the value is written to a
  // private temporary file, handed to the AWS CLI as file://, and deleted.
  const [org, appId, clientId, keyFile, installationId] = names;
  if (!org || !/^[A-Za-z0-9-]{1,39}$/.test(org) || !/^\d+$/.test(appId || '') || !/^[A-Za-z0-9.]{4,64}$/.test(clientId || '') || !keyFile || (installationId && !/^\d+$/.test(installationId))) {
    console.error('Usage: node admin.mjs github-setup <org> <app-id> <client-id> <private-key.pem> [installation-id]\n(see docs/PLAYGROUND.md, "Set it up")');
    process.exit(1);
  }
  if (!outputs.GitHubParameterName) {
    console.error('This stack has no GitHubParameterName output yet. Update the platform first (plan, then apply), then run this again.');
    process.exit(1);
  }
  const privateKey = readFileSync(keyFile, 'utf8');
  if (!/^-----BEGIN (RSA )?PRIVATE KEY-----/.test(privateKey.trim())) {
    console.error(`${keyFile} is not a PEM private key. Use the .pem file GitHub downloaded when you made the App's private key.`);
    process.exit(1);
  }
  const clientSecret = process.env.GITHUB_CLIENT_SECRET || (await askHidden('The App\'s client secret: '));
  if (!clientSecret || clientSecret.length < 20) {
    console.error('That does not look like a client secret. Make one on the App\'s settings page (Client secrets, Generate a new client secret).');
    process.exit(1);
  }
  const value = { org, app_id: appId, client_id: clientId, client_secret: clientSecret, private_key: privateKey };
  if (installationId) value.installation_id = Number(installationId);
  const dir = mkdtempSync(join(tmpdir(), 'gh-app-'));
  const file = join(dir, 'value.json');
  try {
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    aws('ssm', 'put-parameter', '--name', outputs.GitHubParameterName, '--type', 'SecureString', '--overwrite', '--value', `file://${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Saved the Playground's GitHub App for the organisation ${org} in ${outputs.GitHubParameterName} (takes effect within 5 minutes).`);
  console.log('Next: the teacher page, Playground tab, shows whether the platform can reach it. Then switch the Playground on per project.');
} else if (command === 'github-check') {
  if (!outputs.GitHubParameterName) {
    console.log('This stack has no GitHubParameterName output yet: update the platform first (plan, then apply).');
    process.exit(1);
  }
  try {
    const stored = JSON.parse(JSON.parse(aws('ssm', 'get-parameter', '--name', outputs.GitHubParameterName, '--with-decryption')).Parameter.Value || '{}');
    const missing = ['org', 'app_id', 'client_id', 'client_secret', 'private_key'].filter((k) => !stored[k]);
    console.log(missing.length ? `Stored, but missing: ${missing.join(', ')}. Run github-setup again.` : `Stored for the organisation ${stored.org} (app ${stored.app_id}). No secret is printed.`);
  } catch {
    console.log(`Nothing stored in ${outputs.GitHubParameterName} yet. Run: node admin.mjs github-setup <org> <app-id> <client-id> <private-key.pem>`);
  }
} else if (command === 'ai-routes') {
  // The central AI route list, through the deploy function's direct call (ai_routes.admin_command). Names only: no key is sent or printed.
  if (!outputs.DeployFunctionName) {
    console.log('This stack has no DeployFunctionName output yet: update the platform first (plan, then apply).');
    process.exit(1);
  }
  const call = (ask) => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-routes-'));
    try {
      const out = join(dir, 'out.json');
      aws('lambda', 'invoke', '--function-name', outputs.DeployFunctionName, '--cli-binary-format', 'raw-in-base64-out', '--payload', JSON.stringify({ ai_routes: ask }), out);
      return JSON.parse(readFileSync(out, 'utf8'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const show = (r) => {
    if (!r.ok) { console.error(`Refused (${r.status}): ${r.error}`); process.exit(1); }
    if (r.lists) {
      console.log(`Version ${r.version}${r.saved ? '' : ' (built-in list, nothing saved yet)'}`);
      for (const [use, rows] of Object.entries(r.lists)) {
        console.log(`  ${use}:`);
        rows.forEach((x, i) => {
          const h = (r.health?.routes ?? {})[`${x.provider}:${x.model}`];
          const health = h ? `  [${h.state}; today ${h.answers_today} answers, ${h.failures_today} failures, ${h.fallbacks_today} as fallback]` : '';
          console.log(`    ${i === 0 ? 'Priority 1' : `Fallback ${i}`}: ${x.provider}:${x.model}${x.keys ? ` (keys ${x.keys.join(', ')})` : ''}${health}`);
        });
      }
      if (r.health && r.health.final_failures_today !== null) console.log(`  Calls no route could answer today (${r.health.day}, UTC): ${r.health.final_failures_today}`);
    } else {
      console.log(`${r.route}: ${r.answered ? `answered in ${r.ms} ms (key ${r.via}, ${r.cost_micro} micro-dollars)` : `failed ${r.status_code} in ${r.ms} ms: ${r.error}`}`);
    }
  };
  const [action, arg] = names;
  if (action === 'list') show(call({ action: 'list' }));
  else if (action === 'reset') show(call({ action: 'reset', version: call({ action: 'list' }).version }));
  else if (action === 'test') show(call({ action: 'test', priority: Number(arg) }));
  else if (action === 'set' && arg) {
    const lists = JSON.parse(readFileSync(arg, 'utf8'));
    show(call({ action: 'set', version: call({ action: 'list' }).version, lists: lists.lists ?? lists }));
  } else console.log('Usage: node admin.mjs ai-routes list | set <file.json> | test <priority> | reset');
} else if (command === 'leads-import') {
  // Old enquiries of one site become leads (lead_intake.py, docs/LEADS.md "Import old enquiries"). A dry run unless --write is given. Only counts are
  // printed. The rows travel in a private temporary file, so no name or number is ever part of a command line.
  const { readRows, importPlan, reportLines, STATUSES } = await import('./installer/leads-import.mjs');
  const args = [...names];
  const flag = (name) => { const at = args.indexOf(`--${name}`); return at < 0 ? undefined : args.splice(at, 2)[1]; };
  const site = flag('site'), status = flag('status');
  const write = args.includes('--write');
  const files = args.filter((a) => a !== '--write');
  if (files.length !== 1 || files[0].startsWith('--') || !/^[a-z0-9][a-z0-9-]{0,29}$/.test(site ?? '') || (status !== undefined && !STATUSES.includes(status))) {
    console.log(`Usage: node admin.mjs leads-import <file.json|file.csv> --site <name> [--status <${STATUSES.join('|')}>] [--write]`);
    process.exit(1);
  }
  if (!outputs.LeadsFunctionName) {
    console.log('This stack has no LeadsFunctionName output: lead analytics is off, or the platform is older than this command (plan, then apply).');
    process.exit(1);
  }
  let rows;
  try { rows = readRows(files[0], readFileSync(files[0], 'utf8'), status); } catch (e) { console.error(`The file could not be read: ${e.code ?? e.message}`); process.exit(1); }
  const call = (part) => {
    const dir = mkdtempSync(join(tmpdir(), 'leads-import-'));
    try {
      const out = join(dir, 'out.json'), ask = join(dir, 'ask.json');
      writeFileSync(ask, JSON.stringify({ kind: 'leads_import', site, rows: part, write }), { mode: 0o600 });
      aws('lambda', 'invoke', '--function-name', outputs.LeadsFunctionName, '--cli-binary-format', 'raw-in-base64-out', '--payload', `file://${ask}`, out);
      const answer = JSON.parse(readFileSync(out, 'utf8'));
      return answer.ok ? answer : { ok: false, error: answer.error ?? 'The platform could not do it. Its log has the reason.' };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const result = importPlan(rows, call);
  for (const line of reportLines(result, { site, write })) console.log(line);
  if (result.error) process.exit(1);
} else if (command === 'save-live') {
  // Keep today's live site of every project as a version (releases.py, docs/PREVIEW.md), once, right after previews are switched on. One project per
  // call; nothing is published or changed on any live site, and running it again only does what is left.
  if (!outputs.DeployFunctionName) {
    console.log('This stack has no DeployFunctionName output yet: update the platform first (plan, then apply).');
    process.exit(1);
  }
  const call = (ask) => {
    const dir = mkdtempSync(join(tmpdir(), 'save-live-'));
    try {
      const out = join(dir, 'out.json');
      aws('lambda', 'invoke', '--function-name', outputs.DeployFunctionName, '--cli-binary-format', 'raw-in-base64-out', '--payload', JSON.stringify({ releases: ask }), out);
      const answer = JSON.parse(readFileSync(out, 'utf8'));
      if (answer.errorMessage) return { ok: false, error: /timed out/i.test(answer.errorMessage) ? 'It took too long. Run the command again.' : 'The platform could not do it. Its log has the reason.' };
      return typeof answer.ok === 'boolean' ? answer : { ok: false, error: 'This platform is older than this command. Update it first (plan, then apply).' };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const list = call({ action: 'list' });
  if (!list.ok) { console.error(list.error); process.exit(1); }
  if (!list.waiting.length) console.log(`Nothing to save: every live site of the ${list.projects} projects is already kept as a version.`);
  else if (names[0] === 'list') console.log(`${list.waiting.length} live site(s) not saved yet:\n  ${list.waiting.join('\n  ')}\nSave them: node setup.mjs save-live`);
  else {
    const failed = [];
    for (const slug of list.waiting) {
      const r = call({ action: 'save', slug });
      if (r.ok) console.log(`  ${slug}: ${r.version ? `saved as version ${r.version}` : 'nothing published, nothing to save'}`);
      else { failed.push(slug); console.log(`  ${slug}: NOT saved. ${r.error}`); }
    }
    console.log(`${list.waiting.length - failed.length} of ${list.waiting.length} done.${failed.length ? ` Run it again for: ${failed.join(', ')}. Until then these projects save it on their first Make live.` : ''}`);
    if (failed.length) process.exit(1);
  }
} else {
  console.log('Usage: node admin.mjs add <name...> | remove <name...> | list | owner-setup <username> | teacher-migrate | portal-publish | verify-cleanup <zz-verify-name> | github-setup <org> <app-id> <client-id> <key.pem> [installation-id] | github-check | ai-routes list|set <file>|test <n>|reset | save-live [list] | leads-import <file> --site <name> [--status <status>] [--write]');
}

function readPlainTeacher() {
  return JSON.parse(JSON.parse(aws('ssm', 'get-parameter', '--name', outputs.TeacherParameterName)).Parameter.Value || '{}');
}

/** The encrypted login, or null when it does not exist yet. */
function readSecureTeacher() {
  try {
    return JSON.parse(JSON.parse(aws('ssm', 'get-parameter', '--name', outputs.TeacherSecureParameterName, '--with-decryption')).Parameter.Value || '{}');
  } catch (error) {
    if (/ParameterNotFound/.test(String(error.stderr || error.message))) return null;
    throw error;
  }
}

/** The value goes through a private temporary file, never the command line. */
function writeSecureTeacher(account) {
  const dir = mkdtempSync(join(tmpdir(), 'teacher-'));
  const file = join(dir, 'value.json');
  try {
    writeFileSync(file, JSON.stringify(account), { mode: 0o600 });
    aws('ssm', 'put-parameter', '--name', outputs.TeacherSecureParameterName, '--type', 'SecureString', '--overwrite', '--value', `file://${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function emptyPlainTeacher() {
  aws('ssm', 'put-parameter', '--name', outputs.TeacherParameterName, '--type', 'String', '--overwrite', '--value', '{}');
}

function askHidden(prompt) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => rl.output.write(text.startsWith(prompt) ? text : '');
    rl.question(prompt, (answer) => {
      rl.close();
      console.log();
      resolve(answer);
    });
  });
}
