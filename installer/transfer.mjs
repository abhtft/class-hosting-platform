// Move a class to another AWS account, in steps, with the old account untouched until the teacher decides to delete it:
//   1. install the same platform (same features, same domain) in the target account
//   2. copy the data across (backup of the source, import into the target; see data.mjs)
//   3. run the full check on the target (a throwaway student publishes a sample site)
//   4. write a CSV of every DNS change the move needs, for the teacher to apply (and to send to students who use their own domain)
// The DNS switch itself is the teacher's, at the teacher's DNS host: after it, the old account can be deleted with `destroy`. There is no live
// replication and no automatic DNS change: a short, announced pause in publishing is the safe design.
// The function is resumable: it keeps a small state file, so running it again continues where it stopped (for example after the certificate's DNS record).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportData, importData, secretFile } from './data.mjs';
import * as engine from './engine.mjs';

export const CSV_COLUMNS = ['who', 'name', 'type', 'old_value', 'new_value', 'note'];

// The old platform's settings are copied to the new one, except these: the new account has its own certificate, domain steps, custom-domain ids and
// alert address; capacity and reserved concurrency are worked out again from the new account's Lambda quota; the names of the keys, the teacher
// login, the AI secret and the Chatwoot secrets follow the new stack's name. The switches (…Enabled) and the domain are set by the install itself.
export const NOT_CARRIED = new Set(['RootDomain', 'CertificateArn', 'PortalAlias', 'SiteAlias', 'TenantDistributionId', 'ConnectionGroupId', 'RoutingEndpoint', 'AlertEmailParameter',
  'BackendInflightGlobal', 'BackendInflightPerStudent', 'BackendApiRate', 'BackendApiBurst', 'BackendWaitMs',
  'GatewayReservedConcurrency', 'StorageReservedConcurrency', 'ChatwootAdminReservedConcurrency',
  'KeysParameterName', 'TeacherParameterName', 'AuthGoogleParameterName', 'GitHubParameterName', 'AiSecretName', 'ChatwootSecretPrefix', 'BackendEnvParameterPrefix']);

/** The old platform's settings to give the new one: { carry, skipped }. `known` is the set of parameters the new template has; one it lacks is skipped and named. */
export function carriedParameters(sourceParameters, known) {
  const switches = new Set(Object.values(engine.FEATURES));
  const carry = {};
  const skipped = [];
  for (const [name, value] of Object.entries(sourceParameters ?? {})) {
    if (NOT_CARRIED.has(name) || switches.has(name)) continue;
    if (!known.has(name)) { skipped.push(name); continue; }
    carry[name] = value;
  }
  return { carry, skipped: skipped.sort() };
}

const quote = (value) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** RFC 4180 CSV (CRLF line ends, quotes doubled), with a byte order mark so spreadsheets read it as UTF-8. */
export const dnsCsv = (rows) => `﻿${[CSV_COLUMNS.join(','), ...rows.map((row) => CSV_COLUMNS.map((c) => quote(row[c])).join(','))].join('\r\n')}\r\n`;

/**
 * Every DNS change the move needs. `source` and `target` are {outputs, parameters}. `certificateRecord` is the ACM validation record of the target's
 * certificate (needed once, harmless to add before the switch). `domains` are the students' own custom domains found in the data.
 */
export function buildDnsRows({ domain, source, target, certificateRecord = null, domains = [], agents = [] }) {
  const rows = [];
  if (!domain) {
    rows.push({ who: 'teacher', name: '(no domain)', type: '', old_value: source.outputs.PortalUrl ?? '', new_value: target.outputs.PortalUrl ?? '',
      note: 'No custom domain: there is no DNS to change. Give your students the new portal address and have them sign in again; their tokens still work.' });
    return [...rows, ...agentRows(source, target, agents)];
  }
  if (certificateRecord) {
    rows.push({ who: 'teacher', name: certificateRecord.name, type: certificateRecord.type, old_value: '', new_value: certificateRecord.value,
      note: 'Step 1, do this first (any time before the switch): lets AWS issue the new account\'s certificate. Keep it in place afterwards.' });
  }
  rows.push({ who: 'teacher', name: `deploy.${domain}`, type: 'CNAME', old_value: source.outputs.PortalDistributionDomain ?? '', new_value: target.outputs.PortalDistributionDomain ?? '',
    note: 'Step 2, the switch: the portal address. Change it when the check on the new account has passed, then run the transfer with --finish: that moves the name to the new account.' });
  rows.push({ who: 'teacher', name: `*.${domain}`, type: 'CNAME', old_value: source.outputs.DistributionDomain ?? '', new_value: target.outputs.DistributionDomain ?? '',
    note: 'Step 2, the switch: all student sites. Change it at the same time as the portal record. The old platform keeps answering until --finish has moved the name.' });
  for (const d of domains) {
    rows.push({ who: `student ${d.slug}`, name: d.domain, type: 'CNAME', old_value: source.parameters.RoutingEndpoint ?? '', new_value: '',
      note: 'This student\'s own domain. Custom domains are not moved automatically in this release: switch it on again for this student in the new account, then give the student the new value to put here.' });
  }
  return [...rows, ...agentRows(source, target, agents)];
}

/** The after-the-move list, one line each, from the state (names only). Empty parts are left out. */
export function todoLines(state = {}, skipped = []) {
  const list = (names) => names.join(', ');
  const f = state.followUps ?? {};
  const waiting = state.backends?.saved ?? [];
  const lines = [];
  if (f.backends?.length) lines.push(`Students publish their backend again on the new platform (${f.backends.length}): ${list(f.backends)}.${waiting.length ? ` The settings they set come back by themselves on that publish for: ${list(waiting)}.` : ''}`);
  if (state.signin?.length) lines.push(`Apps that had sign-in: each student runs \`npm run signin -- on\` once (${state.signin.length}): ${list(state.signin)}. Add the new portal's return address in Google's console first.`);
  if (f.pages?.length) lines.push(`Sites whose pages carry the old lead card or Studio chat address: publish again, or switch the card or chat off and on in the drawer (${f.pages.length}): ${list(f.pages)}.`);
  if (f.agents?.length) lines.push(`Chatwoot bots: change ${f.agents.length} webhook address${f.agents.length === 1 ? '' : 'es'} in the businesses' Chatwoot (rows in the DNS file).`);
  if (state.previewOff) lines.push('Preview addresses are off on the new platform, so publishing there changes a live site directly. Before anyone publishes: `plan --enable preview` and apply (docs/PREVIEW.md).');
  if (skipped.length) lines.push(`Settings the new platform does not have, skipped: ${list(skipped)}.`);
  if (state.secrets?.kept?.length) lines.push(`Already in the new account and left as they were: ${list(state.secrets.kept)}.`);
  return lines;
}

/** One row per Chatwoot agent: its bot address is on the platform's own API, which is new in the new account. Not DNS: a setting in that business's Chatwoot. */
function agentRows(source, target, agents) {
  const from = source.outputs?.ChatwootWebhookUrl;
  if (!from || !agents.length) return [];
  const to = target.outputs?.ChatwootWebhookUrl ?? '';
  return agents.map(({ business, agent }) => ({ who: `business ${business}`, name: agent, type: 'Chatwoot bot', old_value: `${from}/${agent}`, new_value: to ? `${to}/${agent}` : '',
    note: 'Not DNS: in this business\'s Chatwoot, change the agent bot\'s webhook address to the new one (same day as the switch). Its Studio follows by itself.' }));
}

/** The names one platform keeps its secrets under, from its stack's parameters. A stack made by an older template lacks some of them: it used the
 *  first platform's names then (they were fixed in the code), so those are the fallback. */
export function secretNames(parameters) {
  const legacy = engine.stackNames(engine.DEFAULT_STACK);
  const pick = (k) => parameters?.[k] || legacy[k];
  return { aiSecret: pick('AiSecretName'), chatwootPrefix: pick('ChatwootSecretPrefix'), googleParam: pick('AuthGoogleParameterName'), githubParam: pick('GitHubParameterName') };
}

const exists = (ctx, args) => { try { engine.awsCall(ctx, args, { json: true }); return true; } catch { return false; } };

/**
 * Copy the secrets the class needs from the old account to the new one: every Chatwoot agent's connection, the AI keys, the Google sign-in client and
 * the Playground's GitHub App. A value is read from the old account's answer and written through a private temporary file that is deleted at once:
 * it is never on a command line, in the backup folder, in a message or in the report. One that already exists in the new account is left as it is.
 * Returns the names only: { copied, kept }.
 */
export function copySecrets(source, target, from, to, { say = () => {} } = {}) {
  const copied = [];
  const kept = [];
  const secretPairs = [];
  if (!source.dryRun) {
    const listed = engine.awsCall(source, ['secretsmanager', 'list-secrets', '--filters', `Key=name,Values=${from.chatwootPrefix}`], { json: true }).SecretList ?? [];
    for (const { Name } of listed) if (Name?.startsWith(from.chatwootPrefix)) secretPairs.push([Name, to.chatwootPrefix + Name.slice(from.chatwootPrefix.length)]);
  }
  if (exists(source, ['secretsmanager', 'describe-secret', '--secret-id', from.aiSecret])) secretPairs.push([from.aiSecret, to.aiSecret]);
  for (const [oldName, newName] of secretPairs) {
    if (exists(target, ['secretsmanager', 'describe-secret', '--secret-id', newName])) { kept.push(newName); continue; }
    if (target.dryRun) { target.would.push(`aws secretsmanager create-secret --name ${newName} (value copied from ${oldName}, hidden)`); copied.push(newName); continue; }
    const value = engine.awsCall(source, ['secretsmanager', 'get-secret-value', '--secret-id', oldName, '--query', 'SecretString'], { json: true });
    if (typeof value !== 'string') continue; // a binary secret: the platform never makes one
    const file = secretFile(value);
    try { engine.awsCall(target, ['secretsmanager', 'create-secret', '--name', newName, '--secret-string', `file://${file.file}`]); } finally { file.done(); }
    copied.push(newName);
  }
  for (const [oldName, newName] of [[from.googleParam, to.googleParam], [from.githubParam, to.githubParam]]) {
    if (!oldName || !newName || !exists(source, ['ssm', 'get-parameter', '--name', oldName])) continue;
    if (exists(target, ['ssm', 'get-parameter', '--name', newName])) { kept.push(newName); continue; }
    if (target.dryRun) { target.would.push(`aws ssm put-parameter --name ${newName} --type SecureString (value copied from ${oldName}, hidden)`); copied.push(newName); continue; }
    const value = engine.awsCall(source, ['ssm', 'get-parameter', '--name', oldName, '--with-decryption', '--query', 'Parameter.Value'], { json: true });
    const file = secretFile(JSON.stringify({ Name: newName, Type: 'SecureString', Overwrite: false, Value: String(value) }));
    try { engine.awsCall(target, ['ssm', 'put-parameter', '--cli-input-json', `file://${file.file}`]); } finally { file.done(); }
    copied.push(newName);
  }
  if (copied.length || kept.length) say(`Secrets: ${copied.length} copied, ${kept.length} already in the new account and left as they are.`);
  return { copied, kept };
}

// What the platform itself puts on a student backend (lambda/ai.py, storage.py, knowledge.py, auth.py, capabilities.py: their env_for). The new platform
// sets these again on the first publish; only what the student set is kept. AWS's own names (AWS_*, LAMBDA_*, TZ) are never a student's.
export const PLATFORM_ENV_NAMES = new Set(['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AI_MODEL', 'CLASS_STORAGE_URL', 'CLASS_STORAGE_KEY', 'CLASS_KNOWLEDGE_URL', 'CLASS_KNOWLEDGE_KEY',
  'CLASS_AUTH_HOST', 'CLASS_AUTH_CLIENT_ID', 'CLASS_AUTH_ISSUER', 'CLASS_AUTH_REDIRECT', 'CLASS_AUTH_HOME', 'CLASS_AUTH_KEY', 'CLASS_AUTH_DAYS',
  'CLASS_RES_QUEUE_URL', 'CLASS_RES_SCHEDULE', 'CLASS_RES_TABLE', 'CLASS_RES_BUCKET', 'CLASS_RES_EMAIL_FROM']);
const AWS_ENV = /^(AWS_|LAMBDA_|_)|^TZ$/;

/** The old platform's web addresses and the new one's, output by output (only https addresses that changed), longest first: [[old origin, new origin]].
 *  Addresses on the class's own domain move with it, so they are never rewritten. */
export function addressPairs(fromOutputs, toOutputs, domain = '') {
  const moves = (a) => { if (!domain) return false; const host = new URL(a).hostname; return host === domain || host.endsWith(`.${domain}`); };
  const origin = (v) => (typeof v === 'string' ? /^https:\/\/[^/?#\s"']+/.exec(v)?.[0] ?? '' : '');
  const pairs = new Map();
  for (const [key, value] of Object.entries(fromOutputs ?? {})) {
    const a = origin(value);
    const b = origin(toOutputs?.[key]);
    if (a && b && a !== b && !moves(a)) pairs.set(a, b);
  }
  return [...pairs].sort((x, y) => y[0].length - x[0].length);
}

/** A backend's own settings: what the student set (the platform's and AWS's names left out), with the old platform's addresses changed to the new ones. */
export function studentEnv(variables, pairs = []) {
  const kept = {};
  let rewritten = 0;
  for (const [name, value] of Object.entries(variables ?? {})) {
    if (PLATFORM_ENV_NAMES.has(name) || AWS_ENV.test(name) || typeof value !== 'string') continue;
    let out = value;
    for (const [from, to] of pairs) out = out.split(from).join(to);
    if (out !== value) rewritten += 1;
    kept[name] = out;
  }
  return { kept, rewritten };
}

/**
 * Keep each student backend's own settings for its first publish on the new platform (lambda/backends.py reads, applies and deletes them). The old
 * function's settings are read from the old account and written to ONE SecureString per site in the new one, <prefix>/<site>, through a private
 * temporary file deleted at once: never on a command line, in the backup, a message or the report. `items` are the old platform's token records.
 * Returns the site names and how many values had an old platform address changed: { saved, rewritten }.
 */
export function saveBackendEnv(source, target, items, prefix, pairs, { say = () => {} } = {}) {
  const saved = [];
  let rewritten = 0;
  for (const item of items ?? []) {
    const slug = item.slug?.S;
    const fn = item.backend?.M?.function_name?.S;
    if (!slug || !fn) continue;
    const name = `${String(prefix).replace(/\/+$/, '')}/${slug}`;
    if (target.dryRun) { target.would.push(`aws ssm put-parameter --name ${name} --type SecureString (the backend's own settings, hidden)`); saved.push(slug); continue; }
    let variables;
    try { variables = engine.awsCall(source, ['lambda', 'get-function-configuration', '--function-name', fn, '--query', 'Environment.Variables'], { json: true }); } catch { continue; } // no such function any more: nothing to keep
    const { kept, rewritten: changed } = studentEnv(variables, pairs);
    if (!Object.keys(kept).length) continue;
    // Intelligent-Tiering: a standard parameter (free) unless the settings are over 4 KB of text
    const file = secretFile(JSON.stringify({ Name: name, Type: 'SecureString', Tier: 'Intelligent-Tiering', Overwrite: true, Value: JSON.stringify(kept) }));
    try { engine.awsCall(target, ['ssm', 'put-parameter', '--cli-input-json', `file://${file.file}`]); } finally { file.done(); }
    saved.push(slug);
    rewritten += changed;
  }
  if (saved.length) say(`Student backends: the settings of ${saved.length} kept for their first publish on the new platform.`);
  return { saved, rewritten };
}

/**
 * What the teacher and students do after the move, from the old platform's records (names only, never a value). `tokens` and `chatwoot` are the
 * backup's tokens.json and chatwoot.json (DynamoDB items). Returns { backends, pages, agents }: sites whose backend must be published again, sites
 * whose pages carry the old address of the lead card or Studio chat (publish again, or switch the card or chat off and on, to write the new one), and
 * every Chatwoot agent with its business (its bot address changes).
 */
export function followUps(tokens = [], chatwoot = []) {
  const on = (item, key) => item[key]?.M?.enabled?.BOOL === true;
  const backends = [];
  const pages = [];
  for (const item of tokens) {
    const slug = item.slug?.S;
    if (!slug || !String(item.pk?.S ?? '').startsWith('tok#')) continue;
    if (item.backend?.M?.function_name?.S) backends.push(slug);
    if (on(item, 'leads') || on(item, 'site_chat')) pages.push(slug);
  }
  const agents = chatwoot.map((item) => ({ pk: String(item.pk?.S ?? ''), business: item.tenant_id?.S ?? '' }))
    .filter(({ pk }) => /^agent#[^#]+$/.test(pk)).map(({ pk, business }) => ({ business, agent: pk.slice('agent#'.length) }))
    .sort((a, b) => a.business.localeCompare(b.business) || a.agent.localeCompare(b.agent));
  return { backends: [...new Set(backends)].sort(), pages: [...new Set(pages)].sort(), agents };
}

const statePath = (dir) => join(dir, 'transfer.json');
const readState = (dir) => { try { return JSON.parse(readFileSync(statePath(dir), 'utf8')); } catch { return null; } };
const writeState = (dir, state) => { mkdirSync(dir, { recursive: true }); writeFileSync(statePath(dir), `${JSON.stringify(state, null, 2)}\n`); };

/**
 * source, target: engine contexts for the two accounts (their own profile and runner). `confirm` holds the two account numbers the teacher typed;
 * they must equal the real ones. `login` is the teacher login for the full check on the target (the same login works there: it is copied).
 */
export async function transfer({ source, target, confirm, login = null, csvPath, say = () => {}, keepFolder = '', stateFolder, finish = false }) {
  const sourceFound = engine.preflight(source);
  const targetFound = engine.preflight(target);
  if (sourceFound.account === targetFound.account) throw new engine.InstallError('The source and the target are the same AWS account.', 'Use two different profiles.');
  if (confirm?.source !== sourceFound.account || confirm?.target !== targetFound.account) {
    throw new engine.InstallError('The account numbers typed do not match the two accounts.', `Source is ${sourceFound.account} and target is ${targetFound.account}. Nothing was changed.`);
  }
  if (!sourceFound.stackStatus || !sourceFound.stackStatus.endsWith('_COMPLETE')) throw new engine.InstallError(`There is no working platform "${source.stack}" in the source account.`);
  const dir = stateFolder ?? join(engine.stateDir(source), 'transfer');
  const state = readState(dir) ?? { phase: 'start', source: sourceFound.account, target: targetFound.account };
  if (state.source !== sourceFound.account || state.target !== targetFound.account) throw new engine.InstallError('A transfer between other accounts is already in progress here.', `Remove ${statePath(dir)} to start a new one.`);
  const targetCtx = { ...target, stateDir: join(dir, 'target-install'), progress: say };
  const sourceInfo = engine.stackOutputs(source);
  const domain = sourceInfo.parameters.RootDomain || '';
  const features = Object.entries(engine.FEATURES).filter(([f, p]) => (f !== 'preview' || Boolean(domain)) && sourceInfo.parameters[p] === 'true').map(([f]) => f);
  state.previewOff = false;
  const { carry, skipped } = carriedParameters(sourceInfo.parameters, engine.templateParameterNames(target.repo));
  const result = { ok: true, steps: [], source: sourceFound.account, target: targetFound.account, skippedSettings: skipped };

  // 1. the target platform
  if (state.phase === 'start' || state.phase === 'installing') {
    say('Installing the platform in the target account...');
    writeState(dir, { ...state, phase: 'installing' });
    const installed = await engine.install(targetCtx, { features, domain, updateNotices: true, carry, deferSiteAlias: Boolean(domain) });
    if (installed.needs === 'certificate') {
      const rows = buildDnsRows({ domain, source: sourceInfo, target: { outputs: {}, parameters: {} }, certificateRecord: installed.record });
      return { ...result, needs: 'certificate', rows, message: 'The target account needs one DNS record to issue the certificate for your domain. Add it (it is in the DNS file), wait a few minutes, then run the transfer again: it continues from here.' };
    }
    if (installed.needs === 'dns') say('The new platform exists. Your domain is attached to it only at the switch (step 2 in the DNS file), because DNS still points at the old one.');
    state.phase = 'installed';
    writeState(dir, state);
    result.steps.push('target installed');
  }

  // 2. the data
  let domains = state.domains ?? [];
  if (state.phase === 'installed') {
    const folder = keepFolder || mkdtempSync(join(tmpdir(), 'class-transfer-'));
    try {
      say('Copying the data out of the source account...');
      if (!existsSync(join(folder, 'manifest.json'))) exportData({ ...source, progress: say }, folder, { say });
      say('Writing it into the target account...');
      const imported = importData({ ...targetCtx }, folder, { forTransfer: true, say });
      domains = imported.domains;
      state.signin = imported.signin ?? [];
      say('Copying the secrets (Chatwoot agents, AI keys, Google sign-in, GitHub App)...');
      const targetParams = engine.stackOutputs(targetCtx).parameters;
      state.secrets = copySecrets(source, targetCtx, secretNames(sourceInfo.parameters), secretNames(targetParams), { say });
      say('Keeping the student backends\' own settings for their first publish on the new platform...');
      const backup = (file) => (existsSync(join(folder, file)) ? JSON.parse(readFileSync(join(folder, file), 'utf8')) : []);
      const oldItems = backup('tokens.json');
      state.followUps = followUps(oldItems, backup('chatwoot.json'));
      const prefix = targetParams.BackendEnvParameterPrefix || engine.stackNames(targetCtx.stack).BackendEnvParameterPrefix;
      state.backends = saveBackendEnv(source, targetCtx, oldItems, prefix, addressPairs(sourceInfo.outputs, engine.stackOutputs(targetCtx).outputs, domain), { say });
    } finally {
      if (!keepFolder) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* removed with the system's temp clean-up */ } }
    }
    state.phase = 'copied';
    state.domains = domains;
    writeState(dir, state);
    result.steps.push('data copied');
  }

  // 3. the full check on the target
  const targetInfo = engine.stackOutputs(targetCtx);
  let verified = null;
  if (state.phase === 'copied' || state.phase === 'verified') {
    // with a domain the install stops before publishing: put the pages and the kit there, so the new platform can be opened and checked
    if (domain) engine.adminScript(targetCtx, ['portal-publish'], { env: engine.publishEnv({ updateNotices: true }) });
    say('Checking the new platform (a throwaway student publishes a sample site)...');
    const siteHost = targetInfo.outputs.DistributionDomain;
    verified = await engine.verifyInstall(targetCtx, { login, siteBase: domain && siteHost ? `https://${siteHost}` : '' });
    state.phase = 'verified';
    state.verified = verified.ok;
    writeState(dir, state);
    result.steps.push(verified.ok ? 'target verified' : 'target check had failures');
  }

  // after the DNS switch the teacher runs the transfer once more with finish: the new platform takes over the domain
  if (finish && domain && (state.phase === 'verified' || state.phase === 'done')) {
    say('Attaching your domain to the new platform...');
    await engine.finishDomain(targetCtx);
    state.phase = 'done';
    writeState(dir, state);
    result.steps.push('domain attached to the new platform');
  }

  // 4. the DNS file
  const rows = buildDnsRows({ domain, source: sourceInfo, target: targetInfo, domains, agents: state.followUps?.agents ?? [] });
  if (csvPath) { writeFileSync(csvPath, dnsCsv(rows)); result.csvPath = csvPath; }
  const todo = todoLines(state, skipped);
  return { ...result, rows, domains, verified, todo, portalUrl: targetInfo.outputs.PortalUrl,
    message: `The class is copied to account ${targetFound.account}${verified ? (verified.ok ? ' and the new platform passed its check' : ' but the check on it had failures (see above)') : ''}. The old account is untouched. ${csvPath ? `The DNS changes are in ${csvPath}. ` : ''}Apply them at your DNS host, wait for them to spread, check the new portal, and only then delete the old platform with destroy.${todo.length ? `\nAfter the move:\n${todo.map((line) => `- ${line}`).join('\n')}` : ''}` };
}
