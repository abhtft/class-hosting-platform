// The MCP server in the kit (tools/mcp.mjs), driven the way an AI editor drives it: JSON-RPC lines on stdin/stdout. It runs against the
// whole dev portal (real portal, gateway and Lambda code on in-memory AWS). Only the backend is deployed here, so no npm install is needed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';
const say = (m) => console.log(`  ok  ${m}`);

const PORT = 8797;
const URL = `http://127.0.0.1:${PORT}`;
const portal = spawn(python, [join(here, 'dev_server.py'), String(PORT)], { env: { ...process.env, AWS_DEFAULT_REGION: 'us-east-1' } });
let out = '';
portal.stdout.on('data', (d) => (out += d));
portal.stderr.on('data', (d) => (out += d));
const work = mkdtempSync(join(tmpdir(), 'kit-mcp-'));

/** A minimal MCP client: starts the server, sends requests, waits for the answer with the same id. */
function client(root, env = {}) {
  const child = spawn(process.execPath, [join(root, 'tools', 'mcp.mjs'), '--root', root], {
    cwd: tmpdir(), // like an editor: the working directory is NOT the project, --root says where it is
    env: { ...process.env, PORTAL_URL: URL, PLATFORM_PORTAL: URL, CLASS_PLATFORM_HOME: join(work, 'no-home'), PORTAL_TOKEN: '', PORTAL_READY_TIMEOUT_MS: '60000', PLATFORM_KIT_CHANNEL: 'dev', ...env },
  });
  const lines = [];
  const waiting = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      lines.push(line);
      const message = JSON.parse(line); // every stdout line must be a JSON-RPC message, or the editor would reject the server
      waiting.get(message.id)?.(message);
    }
  });
  let next = 0;
  const call = (method, params) => new Promise((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  return {
    call,
    notify: (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`),
    tool: async (name, args = {}) => (await call('tools/call', { name, arguments: args })).result,
    lines,
    close: () => child.kill(),
  };
}

try {
  for (let i = 0; i < 300 && !out.includes('Backend demo:'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(out.includes('Backend demo:'), `the dev portal did not start within 30 s:\n${out}`);
  const token = out.match(/Alice\s+(mds_\S+)/)[1];

  const kit = join(work, 'kit');
  buildKit(kit, { portalUrl: URL }); // built like the portal builds it, so the kit matches what the portal publishes
  // The dev portal builds its kit files on the first request, which takes longer than the kit check waits (2 s). A real portal
  // is always ready, so warm it up here: the status check below then reads the version the way a student's would.
  const warm = await fetch(`${URL}/kit-version.json`, { signal: AbortSignal.timeout(120000) });
  assert.equal(warm.status, 200, 'the dev portal serves its kit version');
  const vscode = JSON.parse(readFileSync(join(kit, '.vscode', 'mcp.json'), 'utf8'));
  assert.equal(vscode.servers['class-platform'].type, 'stdio');
  assert.ok(vscode.servers['class-platform'].args.some((a) => a.endsWith('tools/mcp.mjs')));
  assert.doesNotMatch(JSON.stringify(vscode), /mds_|PORTAL_TOKEN/, 'the editor settings must not carry the token');
  say('the kit ships a VS Code .vscode/mcp.json that starts tools/mcp.mjs and holds no token');

  const printed = spawnSync(process.execPath, [join(kit, 'tools', 'mcp.mjs'), '--root', kit, '--print-config'], { encoding: 'utf8' });
  assert.equal(printed.status, 0);
  const between = printed.stdout.split('----- copy from the next line -----\n')[1].split('\n----- up to the previous line -----')[0];
  const snippet = JSON.parse(between).mcpServers; // the part to paste is a complete, valid file with the mcpServers wrapper
  assert.equal(snippet['class-platform'].command, 'node');
  assert.equal(snippet['class-platform'].args[0], join(kit, 'tools', 'mcp.mjs'));
  const only = spawnSync(process.execPath, [join(kit, 'tools', 'mcp.mjs'), '--root', kit, '--print-config', '--json'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(only.stdout).mcpServers, snippet, '--json prints nothing but the file content');
  say('--print-config gives a complete Antigravity file (mcpServers wrapper, absolute paths) between clear markers, and --json prints only the JSON');

  const mcp = client(kit);
  const init = await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);
  assert.equal(init.result.serverInfo.name, 'class-platform');
  mcp.notify('notifications/initialized');
  const tools = (await mcp.call('tools/list')).result.tools;
  assert.deepEqual(tools.map((t) => t.name), ['init_project', 'check_project', 'deploy', 'status', 'logs', 'project_status', 'pull_project', 'push_project', 'project_auto', 'list_addons', 'add_addon', 'remove_addon', 'make_icons', 'media_status', 'media_scan', 'check_capabilities', 'draft_resource_request', 'submit_resource_request', 'request_status', 'build_level', 'update_kit']);
  assert.deepEqual(tools.find((t) => t.name === 'update_kit').inputSchema.required, ['confirm']);
  assert.deepEqual(tools.find((t) => t.name === 'deploy').inputSchema.required, ['confirm']);
  for (const name of ['pull_project', 'push_project']) assert.match(tools.find((t) => t.name === name).description, /ask the student first[\s\S]*confirm=true/i, `${name} asks before it acts`);
  assert.equal((await mcp.call('nope')).error.code, -32601);
  assert.equal((await mcp.call('tools/call', { name: 'nope' })).error.code, -32602);
  assert.deepEqual((await mcp.call('ping')).result, {});
  say('handshake, tool list (check_project, deploy, status), unknown method and tool answered with JSON-RPC errors');

  // build levels: the table with the editor's row, the checklist, a refusal without the student's yes, and a set that writes the state
  const table = await mcp.tool('build_level', { action: 'table', editor: 'cursor' });
  assert.equal(table.isError, false, table.content[0].text);
  assert.match(table.content[0].text, /Cursor[\s\S]*LOW[\s\S]*CRITICAL/);
  const suggestion = await mcp.tool('build_level', { action: 'suggest', answers: ['data', 'signin'] });
  assert.match(suggestion.content[0].text, /Suggested level: High/);
  const levelRefused = await mcp.tool('build_level', { action: 'set', level: 'medium', editor: 'cursor' });
  assert.equal(levelRefused.isError, true);
  assert.match(levelRefused.content[0].text, /confirm=true/);
  assert.equal(existsSync(join(kit, 'build-state.json')), false, 'nothing is written without the student\'s yes');
  const tooLow = await mcp.tool('build_level', { action: 'set', level: 'low', editor: 'cursor', answers: ['data', 'signin'], confirm: true });
  assert.equal(tooLow.isError, true);
  assert.match(tooLow.content[0].text, /at least High/);
  const chosen = await mcp.tool('build_level', { action: 'set', level: 'medium', editor: 'cursor', answers: ['data'], confirm: true });
  assert.equal(chosen.isError, false, chosen.content[0].text);
  assert.match((await mcp.tool('build_level', { action: 'show' })).content[0].text, /Build level: Medium/);
  assert.equal((await mcp.tool('build_level', { action: 'approve', what: 'plan' })).isError, true, 'approve needs the student\'s yes too');
  assert.equal((await mcp.tool('build_level', { action: 'log', kind: 'note', text: 'hello' })).isError, false);
  rmSync(join(kit, 'build-state.json'));
  rmSync(join(kit, 'BUILD_LOG.md'));
  say('build_level: the table, the checklist, set and approve refuse without confirm=true, the minimum holds, and show reads the state');

  const checked = await mcp.tool('check_project');
  assert.equal(checked.isError, false, checked.content[0].text);
  say('check_project passes on a fresh kit');

  // media_status & media_scan on a fresh kit
  const mStatus = await mcp.tool('media_status');
  assert.equal(mStatus.isError, false, mStatus.content[0].text);
  assert.match(mStatus.content[0].text, /0 in catalog/);
  const mScan = await mcp.tool('media_scan', { dry_run: true });
  assert.equal(mScan.isError, false, mScan.content[0].text);
  assert.match(mScan.content[0].text, /Dry run: nothing was written/);
  say('media_status and media_scan work through the MCP server');

  // no token yet: a clear instruction, never a hang waiting for typing
  const noToken = await mcp.tool('status');
  assert.equal(noToken.isError, true);
  assert.match(noToken.content[0].text, /npm run login/);
  say('status without a token tells the student to run npm run login');

  // the student runs `npm run login` (here: the same file it would write)
  writeFileSync(join(kit, '.env.local'), `PORTAL_TOKEN=${token}\n`);
  const status = await mcp.tool('status');
  assert.equal(status.isError, false, status.content[0].text);
  assert.match(status.content[0].text, /Signed in as .*alice/i);
  assert.match(status.content[0].text, /Project files: NOT saved on the platform yet\. Ask the student/, 'status tells the AI to ask the student once about saving the project');
  assert.match(status.content[0].text, /Kit \d+\.\d+\.\d+(-[\w.]+)?: up to date\./, 'status also says whether the kit is current');
  say('status reads the saved token and reports who is signed in and for how long');

  // deploy needs a yes from the student
  const unconfirmed = await mcp.tool('deploy', { only: 'backend' });
  assert.equal(unconfirmed.isError, true);
  assert.match(unconfirmed.content[0].text, /Not published.*confirm=true/s);
  assert.equal((await fetch(`${URL}/b/alice/health`)).status === 200, false, 'nothing was deployed without confirmation');
  const wrongOnly = await mcp.tool('deploy', { confirm: true, only: 'everything' });
  assert.equal(wrongOnly.isError, true);
  say('deploy without confirm=true publishes nothing');

  // project sync through the editor: look freely, change only after a yes
  const looked = await mcp.tool('project_status');
  assert.equal(looked.isError, false, looked.content[0].text);
  assert.match(looked.content[0].text, /personal {2}\(only yours\)/);
  for (const name of ['push_project', 'pull_project']) {
    const refusedWithoutYes = await mcp.tool(name, {});
    assert.equal(refusedWithoutYes.isError, true);
    assert.match(refusedWithoutYes.content[0].text, /Ask the student whether to/);
  }
  const dry = await mcp.tool('push_project', { dry_run: true });
  assert.equal(dry.isError, false, dry.content[0].text);
  assert.match(dry.content[0].text, /would send/);
  const pushed = await mcp.tool('push_project', { confirm: true });
  assert.equal(pushed.isError, false, pushed.content[0].text);
  assert.match(pushed.content[0].text, /Pushed \d+ changes?\. The project is now at revision 1/);
  const pulled = await mcp.tool('pull_project', { confirm: true });
  assert.equal(pulled.isError, false, pulled.content[0].text);
  assert.match(pulled.content[0].text, /Nothing to pull/);
  say('project_status reads freely; push_project and pull_project do nothing without a yes, a dry run only lists, and with a yes they push and pull through the portal');

  // a project that fails the check is not deployed
  appendFileSync(join(kit, 'backend', 'app.py'), '\nimport requests\n');
  const refused = await mcp.tool('deploy', { confirm: true, only: 'backend' });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /check found problems.*backend-python-import/s);
  assert.equal((await fetch(`${URL}/b/alice/health`)).status === 200, false, 'a failing check stops the deploy before anything is uploaded');
  const fixed = readFileSync(join(kit, 'backend', 'app.py'), 'utf8').replace('\nimport requests\n', '');
  writeFileSync(join(kit, 'backend', 'app.py'), fixed);
  say('a project that fails the check is refused with the check\'s own explanation');

  const deployed = await mcp.tool('deploy', { confirm: true, only: 'backend' });
  assert.equal(deployed.isError, false, deployed.content[0].text);
  assert.match(deployed.content[0].text, /Backend ready \(python3\.12\)/);
  assert.equal((await fetch(`${URL}/b/alice/health`)).status, 200);
  say('deploy with confirm=true checks, then publishes the backend through the same portal-deploy.mjs');

  // the yes given to push_project also turns on saving after every deploy; project_auto turns it off and on
  assert.match(deployed.content[0].text, /Project files saved on the platform|Nothing to push/, 'a deploy saves the project files after the first yes');
  assert.match((await mcp.tool('status')).content[0].text, /Project files: saved on the platform after every deploy/);
  appendFileSync(join(kit, 'README.md'), '\nA note written after the first save.\n');
  const again = await mcp.tool('deploy', { confirm: true, only: 'backend' });
  assert.match(again.content[0].text, /Pushed \d+ changes?\./, 'a changed file is saved by the next deploy without anyone asking');
  assert.equal((await mcp.tool('project_auto', { enabled: true })).isError, true, 'turning it on needs a yes');
  assert.equal((await mcp.tool('project_auto', { enabled: false })).isError, false);
  assert.match((await mcp.tool('status')).content[0].text, /automatic saving is off for this project/);
  appendFileSync(join(kit, 'README.md'), '\nAnother note.\n');
  const quiet = await mcp.tool('deploy', { confirm: true, only: 'backend' });
  assert.doesNotMatch(quiet.content[0].text, /Pushed|Project files saved/, 'with it off a deploy saves nothing');
  assert.equal((await mcp.tool('project_auto', { enabled: true, confirm: true })).isError, false);
  say('after the first yes every deploy saves the project files by itself; project_auto turns that off (no question) and on (needs a yes), and status says which');

  const everything = JSON.stringify(mcp.lines);
  assert.ok(!everything.includes(token), 'the token must never appear in anything the server says');
  say('the token appears nowhere in the server\'s output');

  // an out-of-date kit: status says so, update_kit needs a yes, then it updates only the kit's own files
  const { readFileSync: rf, writeFileSync: wf } = await import('node:fs');
  const platformPath = join(kit, 'platform.json');
  const wasVersion = JSON.parse(rf(platformPath, 'utf8')).kitVersion;
  wf(platformPath, JSON.stringify({ ...JSON.parse(rf(platformPath, 'utf8')), kitVersion: '1.0.0' }, null, 2));
  const doctor = join(kit, 'tools', 'doctor.mjs');
  const pristine = rf(doctor, 'utf8');
  const manifestPath = join(kit, 'kit-manifest.json');
  const older = '// an older doctor\n';
  wf(doctor, older);
  const manifest = JSON.parse(rf(manifestPath, 'utf8'));
  manifest.files['tools/doctor.mjs'] = (await import('node:crypto')).createHash('sha256').update(older).digest('hex');
  wf(manifestPath, JSON.stringify(manifest, null, 2));
  wf(join(kit, 'backend', 'app.py'), `${rf(join(kit, 'backend', 'app.py'), 'utf8')}\n# my own change
`);
  // status only SAYS a newer kit is out (the kit changes when the student says so, never by itself); update_kit needs a yes,
  // keeps a copy of what it replaced and never touches the student's code. (The dev portal has only a development kit, so this client takes the dev channel.)
  const old = await mcp.tool('status');
  assert.equal(old.isError, false, old.content[0].text);
  assert.doesNotMatch(old.content[0].text, /Bringing it in line/, 'status never changes the kit');
  assert.match(old.content[0].text, /newer class kit is available.*update_kit/s);
  assert.match(old.content[0].text, /Signed in as .*alice/i);
  assert.equal(rf(doctor, 'utf8'), older, 'status wrote nothing');
  const notYet = await mcp.tool('update_kit', {});
  assert.equal(notYet.isError, true);
  assert.match(notYet.content[0].text, /Not updated.*confirm=true/s);
  assert.equal(rf(doctor, 'utf8'), older, 'without a yes nothing changes');
  const updated = await mcp.tool('update_kit', { confirm: true });
  assert.equal(updated.isError, false, updated.content[0].text);
  assert.match(updated.content[0].text, /Updated .* file\(s\).*Restart this tool server/s);
  assert.equal(rf(doctor, 'utf8'), pristine, "the kit's own file is back to the portal's version");
  assert.match(rf(join(kit, 'backend', 'app.py'), 'utf8'), /# my own change/, "the student's code is never touched");
  assert.equal(JSON.parse(rf(platformPath, 'utf8')).kitVersion, wasVersion);
  const { readdirSync: ls } = await import('node:fs');
  const backups = ls(join(kit, '.kit-backup'));
  assert.equal(backups.length, 1, `one backup folder per update: ${JSON.stringify(backups)}`);
  assert.equal(rf(join(kit, '.kit-backup', backups[0], 'tools', 'doctor.mjs'), 'utf8'), older, 'the replaced file was saved first');
  const second = await mcp.tool('status');
  assert.match(second.content[0].text, /up to date/);
  say('status only reports a newer kit; update_kit needs a yes, saves the old copy and leaves the student code alone');

  // asking the teacher for more: list, draft (a file, nothing sent), send only with a yes, then the state
  const caps = await mcp.tool('check_capabilities');
  assert.equal(caps.isError, false, caps.content[0].text);
  assert.match(caps.content[0].text, /App category: user/);
  assert.match(caps.content[0].text, /storage: Platform storage/);
  const draft = await mcp.tool('draft_resource_request', { items: [{ capability: 'knowledge' }], justification: { goal: 'Answer questions from the class textbook', why_needed: 'The app must quote the book with its page' } });
  assert.equal(draft.isError, false, draft.content[0].text);
  const draftFile = draft.content[0].text.match(/Draft written to (\S+\.json)/)[1];
  assert.ok(draftFile.includes(join('infra', 'requests')), draftFile);
  assert.equal(JSON.parse(rf(draftFile, 'utf8')).drafted_by, 'ai');
  const noYes = await mcp.tool('submit_resource_request', { file: draftFile, confirm: false });
  assert.equal(noYes.isError, true);
  assert.match(noYes.content[0].text, /Not sent/);
  const outside = await mcp.tool('submit_resource_request', { file: join(kit, 'package.json'), confirm: true });
  assert.equal(outside.isError, true, 'only a draft in infra/requests/ can be sent');
  const sentReq = await mcp.tool('submit_resource_request', { file: draftFile, confirm: true });
  assert.equal(sentReq.isError, false, sentReq.content[0].text);
  assert.match(sentReq.content[0].text, /Sent to your teacher/);
  assert.ok(JSON.parse(rf(draftFile, 'utf8')).sent_at, 'the draft records that it was sent');
  const twice = await mcp.tool('submit_resource_request', { file: draftFile, confirm: true });
  assert.equal(twice.isError, true, 'a sent draft is not sent twice');
  const state = await mcp.tool('request_status');
  assert.match(state.content[0].text, /awaiting review: knowledge/);
  say('requests: check_capabilities lists the catalogue, a draft is only a file, sending needs a yes and a file in infra/requests/, request_status shows it waiting');

  mcp.close();
  // a rejected token is explained, not dumped
  const stale = client(kit, { PORTAL_TOKEN: 'mds_thisTokenWasReplaced12345' });
  await stale.call('initialize', { protocolVersion: '2025-06-18' });
  const rejected = await stale.tool('status');
  assert.equal(rejected.isError, true);
  assert.match(rejected.content[0].text, /does not accept this token.*npm run login/s);
  assert.ok(!stale.lines.join('').includes('mds_thisTokenWasReplaced12345'));
  stale.close();
  say('a replaced or expired token gets the npm run login instruction, and is not echoed');

  console.log('mcp: all passed');
} finally {
  portal.kill();
  rmSync(work, { recursive: true, force: true });
}
