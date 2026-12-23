// Export and import of everything a class has made: the student tokens and their settings, stored student data, the published sites and files, the
// teacher login and the student key map. A folder on the teacher's computer holds it. It is a backup on its own and the data step of a move between AWS
// accounts (see transfer). Nothing here deletes anything: import only adds or overwrites on the target. It is meant for an EMPTY, freshly installed
// platform: it refuses a platform that already has other students (see foreignStudents).
//
// Class knowledge (every student's books, the class library and their search indexes under knowledge/) is in the backup: it is plain files, so a restore brings the
// books back exactly. Traces are NOT: they expire by themselves after 30 to 90 days and are meant to be downloaded from the teacher page when they are worth keeping.
//
// The Chatwoot adapter's table (businesses, agents and their versions, usage, books, leads it found, teaching notes) and the lead analytics table
// are in the backup too (chatwoot.json, leads.json). Left out of the Chatwoot table: the per-message records (msg#, a few days of ids only), Studio chat's counters (chatrate#, chatday#) and
// anything already expired. The Chatwoot conversation memory table is never copied: it holds customers' words for a day and nothing else needs it.
//
// What is NOT in a backup, on purpose: the AI keys and Chatwoot secrets in Secrets Manager (a transfer copies them account to account, never
// through this folder; see transfer.mjs), student backend functions and custom domains (they live in the old account's Lambda and CloudFront;
// students publish their backend again and add one DNS record, see the transfer CSV).
//
// The folder contains student AI keys and the teacher login hash: keep it private and delete it when the move is done.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { awsCall, InstallError, repoVersion, stackOutputs } from './engine.mjs';

export const FORMAT = 1;
const BATCH = 25;
const FOLDERS = ['sites', 'archive', 'userdata', 'knowledge', 'projects', 'chatwoot-media', 'feedback', 'releases']; // the bucket's prefixes that hold a class's files, books, project source files, Chatwoot media, feedback screenshots and the kept versions of Make live (portal/ is republished, uploads/ is temporary, worker/ is rebuilt)
// the two optional tables: the stack output that names them, the CloudFormation resource to ask for when an older stack has no such output, and the file in the backup
const EXTRA_TABLES = [
  { key: 'chatwoot', output: 'ChatwootTableName', resource: 'ChatwootTable', file: 'chatwoot.json', feature: 'ChatwootEnabled', hint: 'Switch the Chatwoot adapter on first (ChatwootEnabled), then import.' },
  { key: 'leads', output: 'LeadsTableName', resource: 'LeadsTable', file: 'leads.json', feature: 'LeadsEnabled', hint: 'Switch lead analytics on first (plan --enable leads, then apply), then import.' },
];
// settings a TEACHER chooses stay; everything the PLATFORM made in the old account (functions, tenants, states) is dropped on a transfer
const BACKEND_TEACHER_KEYS = new Set(['enabled', 'runs_limit', 'runs_period', 'inflight_per_student']);
const DOMAIN_FIELDS = ['domain', 'domain_state', 'tenant_id', 'domain_removing', 'domain_alt', 'alt_state', 'alt_error'];

const text = (value) => `${JSON.stringify(value, null, 1)}\n`;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
export const secretFile = (data) => { // a temporary file for a value that must not appear on a command line
  const dir = mkdtempSync(join(tmpdir(), 'cp-secret-'));
  const file = join(dir, 'v.json');
  writeFileSync(file, data);
  try { chmodSync(file, 0o600); } catch { /* Windows */ }
  return { file, done: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* removed with the system's temp clean-up */ } } };
};

/** The physical name of one of the optional tables: the stack output when there is one, else the resource itself (older stacks have no output for it); '' when the stack has none. */
export function extraTable(ctx, found, spec) {
  if (found.outputs?.[spec.output]) return found.outputs[spec.output];
  try {
    return awsCall(ctx, ['cloudformation', 'describe-stack-resource', '--stack-name', ctx.stack, '--logical-resource-id', spec.resource], { json: true }).StackResourceDetail?.PhysicalResourceId ?? '';
  } catch { return ''; } // the switch is off, so the table does not exist
}

const SHORT_LIVED = ['msg#', 'chatrate#', 'chatday#']; // per-message ids, and Studio chat's per-visitor and per-site counters (docs/SITE_CHAT.md): all expire within a day

/** The items of the Chatwoot table worth moving: not the short-lived records above and nothing already expired (a site's link to its agent, site#, moves). `nowSeconds` is the current time in epoch seconds. */
export function keepChatwootItem(item, nowSeconds) {
  const pk = String(item.pk?.S ?? '');
  if (SHORT_LIVED.some((prefix) => pk.startsWith(prefix))) return false;
  const ttl = Number(item.ttl?.N ?? 0);
  return !ttl || ttl > nowSeconds;
}
const keepUnexpired = (item, nowSeconds) => { const ttl = Number(item.ttl?.N ?? 0); return !ttl || ttl > nowSeconds; };
const nowSeconds = (ctx) => Math.floor((Date.parse(ctx.now?.() ?? '') || Date.now()) / 1000);

/** The stack's outputs and parameters, or {status: null} when there is no such stack (the CLI reports that as an error). */
function lookup(ctx) {
  try { return stackOutputs(ctx); } catch { return { status: null, outputs: {}, parameters: {} }; }
}

export function scanAll(ctx, table) {
  return awsCall(ctx, ['dynamodb', 'scan', '--table-name', table], { json: true }).Items ?? []; // the CLI follows every page
}

/** Write items in batches of 25, retrying the ones DynamoDB sends back unprocessed. */
export function writeItems(ctx, table, items) {
  for (let i = 0; i < items.length; i += BATCH) {
    let pending = items.slice(i, i + BATCH).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; pending.length && attempt < 8; attempt += 1) {
      const file = secretFile(JSON.stringify({ [table]: pending }));
      try {
        const answer = awsCall(ctx, ['dynamodb', 'batch-write-item', '--request-items', `file://${file.file}`], { json: true });
        pending = ctx.dryRun ? [] : (answer.UnprocessedItems?.[table] ?? []);
      } finally { file.done(); }
    }
    if (pending.length) throw new InstallError(`DynamoDB did not accept ${pending.length} items of ${table} after several tries.`, 'Run the import again; it is safe to repeat.');
  }
}

/** For a move to another account: drop what only exists in the old account, and note the custom domains for the DNS file. */
export function transformForTransfer(items) {
  const domains = [];
  const signin = [];
  const out = [];
  for (const raw of items) {
    if (String(raw.pk?.S ?? '').startsWith('domain#')) continue; // custom-domain locks: they point at the old account's CloudFront
    if (String(raw.pk?.S ?? '').startsWith('authpool#')) continue; // the shared sign-in pool lives in the old account's Cognito; the new account makes its own on first use
    const item = JSON.parse(JSON.stringify(raw));
    const slug = item.slug?.S;
    if (item.auth?.M) { // an app's sign-in client is in the old pool: the student switches sign-in on again (npm run signin -- on)
      if (item.auth.M.enabled?.BOOL) signin.push(slug);
      delete item.auth;
    }
    if (item.backend?.M) {
      item.backend.M = Object.fromEntries(Object.entries(item.backend.M).filter(([k]) => BACKEND_TEACHER_KEYS.has(k)));
      if (!Object.keys(item.backend.M).length) delete item.backend;
    }
    if (item.domain?.S) domains.push({ slug, domain: item.domain.S, state: item.domain_state?.S ?? '' });
    for (const field of DOMAIN_FIELDS) delete item[field];
    out.push(item);
  }
  return { items: out, domains, signin };
}

export function exportData(ctx, folder, { say = () => {} } = {}) {
  const found = lookup(ctx);
  if (!found.status) throw new InstallError(`There is no stack "${ctx.stack}" in this account.`, 'Check the profile and stack name.');
  if (existsSync(folder) && readdirSync(folder).length) throw new InstallError(`${folder} is not empty.`, 'Choose a new or empty folder, so an old backup is never mixed with a new one.');
  const o = found.outputs;
  if (!ctx.dryRun) {
    mkdirSync(folder, { recursive: true });
    try { chmodSync(folder, 0o700); } catch { /* Windows */ }
  }
  say('Reading the student tokens and settings...');
  const tokens = scanAll(ctx, o.TokensTableName);
  const stored = o.StudentDataTableName ? scanAll(ctx, o.StudentDataTableName) : [];
  const now = nowSeconds(ctx);
  const extra = {};
  for (const spec of EXTRA_TABLES) {
    const table = extraTable(ctx, found, spec);
    if (!table) continue;
    say(`Reading the ${spec.key === 'chatwoot' ? 'Chatwoot businesses, agents and their data' : 'leads'}...`);
    extra[spec.key] = scanAll(ctx, table).filter((item) => (spec.key === 'chatwoot' ? keepChatwootItem(item, now) : keepUnexpired(item, now)));
  }
  say('Copying the published sites and files...');
  for (const prefix of FOLDERS) awsCall(ctx, ['s3', 'sync', `s3://${o.BucketName}/${prefix}`, join(folder, 's3', prefix), '--only-show-errors']);
  say('Reading the teacher login and the key map...');
  const ssm = {};
  for (const [name, param] of [['keys', o.KeysParameterName], ['teacher', o.TeacherParameterName]]) {
    if (!param) continue;
    ssm[name] = ctx.dryRun ? '' : awsCall(ctx, ['ssm', 'get-parameter', '--name', param, '--query', 'Parameter.Value', '--output', 'text']).trim();
  }
  if (o.TeacherSecureParameterName && !ctx.dryRun) { // the encrypted teacher login (F-teacher-signin): read decrypted, like the plain one it replaces
    try {
      ssm.teacherSecure = awsCall(ctx, ['ssm', 'get-parameter', '--name', o.TeacherSecureParameterName, '--with-decryption', '--query', 'Parameter.Value', '--output', 'text']).trim();
    } catch (e) { if (!/ParameterNotFound/.test(e.message)) throw e; } // not migrated yet: the plain one holds the login
  }
  const manifest = { format: FORMAT, createdAt: ctx.now(), platformVersion: repoVersion(ctx), stack: ctx.stack, account: awsCall(ctx, ['sts', 'get-caller-identity'], { json: true }).Account ?? '',
    domain: found.parameters.RootDomain || '', features: Object.entries(found.parameters).filter(([k, v]) => /Enabled$/.test(k) && v === 'true').map(([k]) => k),
    counts: { tokens: tokens.length, storedItems: stored.length, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [`${k}Items`, v.length])) },
    hasStudentData: Boolean(o.StudentDataTableName), tables: Object.keys(extra), folders: FOLDERS };
  if (!ctx.dryRun) {
    writeFileSync(join(folder, 'tokens.json'), text(tokens));
    writeFileSync(join(folder, 'studentdata.json'), text(stored));
    writeFileSync(join(folder, 'ssm.json'), text(ssm));
    for (const spec of EXTRA_TABLES) if (extra[spec.key]) writeFileSync(join(folder, spec.file), text(extra[spec.key]));
    writeFileSync(join(folder, 'manifest.json'), text(manifest));
  }
  return { ok: true, folder, counts: manifest.counts, manifest,
    message: `Backed up ${tokens.length} token records, ${stored.length} stored student items${extra.chatwoot ? `, ${extra.chatwoot.length} Chatwoot items` : ''}${extra.leads ? `, ${extra.leads.length} leads` : ''}, the published files and their kept versions, the class knowledge (books and the class library), the project source files and the teacher login to ${folder}. Traces are not included (download them from the Traces tab if you want to keep them). It holds student AI keys and the teacher login hash: keep it private and delete it when you no longer need it.` };
}

/** Students already in the target that the backup does not contain, and those among them that use the same site name as a student in the backup.
 *  A platform that was only installed and verified holds just the revoked throwaway students of `verify`, which never count. */
export function foreignStudents(ctx, table, backupItems) {
  const isStudent = (item) => String(item.pk?.S ?? '').startsWith('tok#') && !String(item.slug?.S ?? '').startsWith('zz-verify-');
  const backupPks = new Set(backupItems.filter(isStudent).map((item) => item.pk.S));
  const bySlug = new Map(backupItems.filter(isStudent).map((item) => [item.slug?.S, item.pk.S]));
  const foreign = scanAll(ctx, table).filter((item) => isStudent(item) && !backupPks.has(item.pk.S));
  return { foreign, clashes: foreign.filter((item) => bySlug.has(item.slug?.S)) };
}

export function importData(ctx, folder, { forTransfer = false, merge = false, say = () => {} } = {}) {
  if (!existsSync(join(folder, 'manifest.json'))) throw new InstallError(`${folder} is not a backup made by export (no manifest.json).`);
  const manifest = readJson(join(folder, 'manifest.json'));
  if (manifest.format !== FORMAT) throw new InstallError(`This backup has format ${manifest.format}; this version reads format ${FORMAT}.`, 'Use the same or a newer release.');
  const found = lookup(ctx);
  if (!found.status) throw new InstallError(`There is no stack "${ctx.stack}" in the target account.`, 'Install the platform there first.');
  const o = found.outputs;
  if (manifest.hasStudentData && !o.StudentDataTableName && readJson(join(folder, 'studentdata.json')).length) {
    throw new InstallError('The backup holds stored student data, but class storage is not switched on in the target.', 'Switch it on first (plan --enable storage, then apply), then import.');
  }
  // the optional tables: a backup made before they were part of it simply has no such file
  const extra = [];
  for (const spec of EXTRA_TABLES) {
    if (!existsSync(join(folder, spec.file))) continue;
    const rows = readJson(join(folder, spec.file));
    if (!rows.length) continue;
    const table = extraTable(ctx, found, spec);
    if (!table) throw new InstallError(`The backup holds ${rows.length} ${spec.key === 'chatwoot' ? 'Chatwoot' : 'lead'} items, but that switch is off in the target.`, spec.hint);
    extra.push({ spec, table, rows });
  }
  let items = readJson(join(folder, 'tokens.json'));
  let domains = [];
  let signin = [];
  // One platform holds one class. Importing a different class into a live platform would replace its teacher login and could overwrite the sites of
  // students who share a name, so it is refused unless the teacher asks for a merge, and a clash of names is refused even then.
  let keepTeacherLogin = false;
  if (!forTransfer && !ctx.dryRun) {
    const { foreign, clashes } = foreignStudents(ctx, o.TokensTableName, items);
    const names = (list) => `${list.slice(0, 5).map((i) => i.slug?.S ?? '?').join(', ')}${list.length > 5 ? ', ...' : ''}`;
    if (clashes.length) throw new InstallError(`The platform "${ctx.stack}" already has students that use the same site name as students in this backup (${names(clashes)}). Importing would overwrite their sites.`, 'Nothing was changed. Import into a freshly installed platform instead.');
    if (foreign.length && !merge) throw new InstallError(`The platform "${ctx.stack}" already has ${foreign.length} student${foreign.length === 1 ? '' : 's'} that ${foreign.length === 1 ? 'is' : 'are'} not in this backup (${names(foreign)}). Importing would replace its teacher login and mix two classes.`, 'Nothing was changed. Import into a freshly installed platform. If you really want both classes in one platform, add --merge (the existing teacher login is then kept).');
    keepTeacherLogin = foreign.length > 0;
  }
  if (forTransfer) ({ items, domains, signin } = transformForTransfer(items));
  say(`Writing ${items.length} token records...`);
  writeItems(ctx, o.TokensTableName, items);
  const stored = readJson(join(folder, 'studentdata.json'));
  if (stored.length && o.StudentDataTableName) { say(`Writing ${stored.length} stored student items...`); writeItems(ctx, o.StudentDataTableName, stored); }
  const extraCounts = {};
  for (const { spec, table, rows } of extra) { say(`Writing ${rows.length} ${spec.key === 'chatwoot' ? 'Chatwoot' : 'lead'} items...`); writeItems(ctx, table, rows); extraCounts[`${spec.key}Items`] = rows.length; }
  say('Copying the published sites and files...');
  for (const prefix of FOLDERS) {
    if (ctx.dryRun || existsSync(join(folder, 's3', prefix))) awsCall(ctx, ['s3', 'sync', join(folder, 's3', prefix), `s3://${o.BucketName}/${prefix}`, '--only-show-errors']);
  }
  const ssm = readJson(join(folder, 'ssm.json'));
  if (keepTeacherLogin) say('Keeping the teacher login and the key map of this platform (a merge never replaces them).');
  // The teacher login goes into the encrypted parameter when the target has one (an older backup's plain login is encrypted on the way in), else
  // into the plain one as before. A login carries its own signing secret, so sessions from the old platform never work on the new one anyway.
  const hasLogin = (value) => { try { return Boolean(JSON.parse(value || '{}').hash); } catch { return false; } };
  const login = hasLogin(ssm.teacherSecure) ? ssm.teacherSecure : ssm.teacher;
  const writes = keepTeacherLogin ? [] : [[o.KeysParameterName, ssm.keys, 'String'],
    ...(o.TeacherSecureParameterName && hasLogin(login) ? [[o.TeacherSecureParameterName, login, 'SecureString']] : [[o.TeacherParameterName, ssm.teacher, 'String']])];
  for (const [param, value, type] of writes) {
    if (!value || !param) continue;
    const file = secretFile(JSON.stringify({ Name: param, Type: type, Overwrite: true, Value: value }));
    try { awsCall(ctx, ['ssm', 'put-parameter', '--cli-input-json', `file://${file.file}`]); } finally { file.done(); }
  }
  if (o.DistributionId) awsCall(ctx, ['cloudfront', 'create-invalidation', '--distribution-id', o.DistributionId, '--paths', '/*']);
  const booksNote = manifest.features?.includes('KnowledgeEnabled') && found.parameters.KnowledgeEnabled !== 'true' ? ' The backup holds class knowledge (books), but it is not switched on in this platform: run plan --enable knowledge, then apply, and the books are used again.' : '';
  return { ok: true, counts: { tokens: items.length, storedItems: stored.length, ...extraCounts }, domains, signin,
    message: `Imported ${items.length} token records and ${stored.length} stored student items, the published files and their kept versions, the class knowledge and the teacher login into ${ctx.stack}.${booksNote}${domains.length ? ` ${domains.length} student custom domain${domains.length === 1 ? '' : 's'} must be added again (see the DNS file).` : ''}` };
}
