#!/usr/bin/env node
// Local test suite - no AWS needed.  Usage: node tests/run.mjs   (needs Node 22+, Python 3 + boto3)
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';
// boto3 clients are created when the Lambda modules are imported; the tests never call AWS, but a region must be set (CI has none)
process.env.AWS_DEFAULT_REGION ??= 'us-east-1';
// Local HTTP test servers bind to 127.0.0.1; ensure an outer HTTP_PROXY does not intercept loopback calls.
for (const k of ['NO_PROXY', 'no_proxy']) {
  const cur = process.env[k] || '';
  if (!cur.includes('127.0.0.1')) process.env[k] = cur ? `${cur},127.0.0.1,localhost` : '127.0.0.1,localhost';
}
const PORT = 8765;
let failures = 0;

async function step(name, fn) {
  try {
    await fn();
    console.log(`✔ ${name}`);
  } catch (e) {
    failures++;
    console.log(`✖ ${name}\n  ${e.message.split('\n').join('\n  ')}`);
  }
}

// ---- 1. Lambda unit tests ----
await step('lambda: zip validation, content types, warnings', () => {
  const r = spawnSync(python, [join(here, 'test_lambda.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('leads: lead analytics switch, notice, form checks, rate limits, teacher tab, student view, publish hook', () => {
  const r = spawnSync(python, [join(here, 'test_leads.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('a number typed into a website chat: kept as a lead before any hand-over, a refusal respected, repeats one person, a call promised; WhatsApp unchanged', () => {
  const r = spawnSync(python, [join(here, 'test_website_lead.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('leads from Meta lead ads and lead alert e-mails: signed notices, Page tokens, repeats, channel, masked alerts, template', () => {
  for (const test of ['test_leads_meta.py', 'test_template_leads_meta.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  }
});

await step('leads from phone calls: a secret address per number, answered and missed calls, repeats, five providers\' shapes, missed calls first, template', () => {
  for (const test of ['test_leads_calls.py', 'test_template_leads_calls.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  }
});

await step('lead clients and the client app: a client is a role of its own with its own Google sign-in; it sees only its own sites\' leads, owners export, staff do not, access ends at once; only leads.<domain> may call from another site', () => {
  const r0 = spawnSync('node', [join(here, 'test_lead_app.mjs')], { encoding: 'utf8' });
  assert.equal(r0.status, 0, `test_lead_app.mjs: ${r0.stderr || r0.stdout}`);
  const r = spawnSync(python, [join(here, 'test_lead_clients.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('template: the portal function may write new leads and person marks in the leads table, and nothing wider', () => {
  const r = spawnSync(python, [join(here, 'test_template_client_leads.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('lead card script: the Enquire button anywhere (data-class-enquire), its side and lift, the same backend', () => {
  const r = spawnSync('node', [join(here, 'test_lead_widget.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('contact taps and Coverage: what is counted and what is not, rate limits, nothing about the person kept, contact links in published files, the warning', () => {
  const r = spawnSync(python, [join(here, 'test_lead_taps.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('leads from a site\'s own form, the import of old enquiries, outside sites: the site from the key, a dry run by default, the same person once, only counts printed', () => {
  let r = spawnSync(python, [join(here, 'test_lead_intake.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  for (const test of ['test_leads_import.mjs', 'test_lead_fixture.mjs']) {
    r = spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}\n${r.stderr || r.stdout}`);
  }
});

await step('leads summary: off by default, status times, exact counts, site chat counters', () => {
  const r = spawnSync(python, [join(here, 'test_leads_summary.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('site chat: rules, public API, bubble, worker site kind, teacher switch, drawer card, template', () => {
  for (const test of ['test_site_chat.py', 'test_site_chat_api.py', 'test_chatwoot_site.py', 'test_client_chat.py', 'test_site_chat_switch.py', 'test_template_site_chat.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}\n${r.stderr || r.stdout}`);
  }
  for (const test of ['test_chat_widget.mjs']) {
    const r = spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}\n${r.stderr || r.stdout}`);
  }
});

await step('exports: sites status (working or not and why), short leads, leads per site, paging, privacy, audit, rate limit', () => {
  const r = spawnSync(python, [join(here, 'test_exports.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sheets: keyless Google access (fake Google, AWS and clock)', () => {
  const r = spawnSync(python, [join(here, 'test_google_sheets_auth.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('drive media: catalog, folder boundary, type, size, logs (fake Drive)', () => {
  const r = spawnSync(python, [join(here, 'test_drive_media.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('drive photos: folder proof, drive_media tool, catalog items, send path (fake Drive, Sheets, Chatwoot)', () => {
  const r = spawnSync(python, [join(here, 'test_drive_catalog.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sheets tool: arguments, columns, caps, handover, cache, daily cap, logs', () => {
  const r = spawnSync(python, [join(here, 'test_sheets_tool.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sheets ownership: one-time code, binding, cross-business refusal, schedule refuses unbound sheets', () => {
  const r = spawnSync(python, [join(here, 'test_sheet_ownership.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('chatwoot executor: the schedule tool in the budgeted agent loop (kill switch, one round, hand-over, budgets)', () => {
  const r = spawnSync(python, [join(here, 'test_chatwoot_executor.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sheet linking: a business proves it owns a Google Sheet through Studio’s admin API, the records are durable, another business is refused', () => {
  const r = spawnSync(python, [join(here, 'test_sheet_linking.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sheet wiring: unsure books go on to the schedule tool only when it is on, the test chat says what the tool did, tool test checks', () => {
  const r = spawnSync(python, [join(here, 'test_sheet_wiring.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('tool library: connections, shared tools, revisions, pause, cross-business isolation, durable cap, generic suite checks and traces', () => {
  const r = spawnSync(python, [join(here, 'test_tool_library.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('built-in tools: opening hours by the clock, save_lead with consent through the leads function, dry runs keep nothing', () => {
  const r = spawnSync(python, [join(here, 'test_builtin_tools.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('lead capture: every chat person is one lead with a level and an interest; the words are not kept; the Save lead tool names the site', () => {
  const r = spawnSync(python, [join(here, 'test_lead_capture.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('lead sync: a site\'s new leads to the workflow engine once each, contacts only in the queue message, failures never stop a lead', () => {
  const r = spawnSync(python, [join(here, 'test_lead_sync.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('lead follow-up: one morning e-mail of leads still new per site, no names or numbers; its function scans leads and publishes only', () => {
  const r = spawnSync(python, [join(here, 'test_leads_followup.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('lead analytics: P1 intent classifier, P2 aggregates + salted leads + Chatwoot sync, P4 DPDP deletion + alarm', () => {
  const r = spawnSync(python, [join(here, 'test_chatwoot_leads.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal: tokens, teacher/student login, sessions, lifecycle, sign-in hardening (origin secret, account slowdown, encrypted login)', () => {
  const r = spawnSync(python, [join(here, 'test_portal.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const signin = spawnSync(python, [join(here, 'test_teacher_signin.py')], { encoding: 'utf8' });
  assert.equal(signin.status, 0, signin.stderr || signin.stdout);
});

await step('master token: derived, hash is the id, shown only to the teacher, never in the list, not stored for old projects, revoked and changed secret refused, hourly cap', () => {
  const r = spawnSync(python, [join(here, 'test_master_token.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('playground: RS256 signing with the standard library (same as openssl), off until a GitHub App is stored and per project, connecting GitHub (one use, one account per student, no token kept), a private repo named after the site with the kit minus its PORTAL_TOKEN workflow plus the Playground workflow, resuming without a second repo, invitations, the OIDC deploy (bound repo, main only, audience, expiry, switched off), archive, hand over, delete, and the hooks on removing a person and revoking; the student card, the GitHub return page and the teacher drawer', () => {
  const r = spawnSync(python, [join(here, 'test_playground.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const page = spawnSync('node', [join(here, 'test_playground_page.mjs')], { encoding: 'utf8' });
  assert.equal(page.status, 0, page.stderr || page.stdout);
});

await step('public name for a project: claimed like a site name, the site copied to the second address, publish / leads / offline / online keep the copy in step, the backend answers on both names with one allowance, leads accept both, change and remove, refusals', () => {
  const r = spawnSync(python, [join(here, 'test_alias.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('build levels, teacher side: class and per-project lowest and highest level (own wins, inherit when empty, range always valid, students refused), the kit\'s deploy report kept and cleaned, shown in the teacher list; the drawer section', () => {
  const r = spawnSync(python, [join(here, 'test_build_levels_portal.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal deploy: session-bound upload/publish, expiry, revoke', () => {
  const r = spawnSync(python, [join(here, 'test_portal_deploy.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('daily clean-up: it may read the public name of the project it takes offline, and only read it', () => {
  const r = spawnSync(python, [join(here, 'test_template_sweeper.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('preview side: off by default, its own folder and address, never the live site, noindex and a Preview label, no lead card or chat, offline with the site, template guards', () => {
  const r = spawnSync(python, [join(here, 'test_preview.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('Claude connector: sign-in with the token on a portal page (OAuth with PKCE, only Claude return addresses, one-use codes and refresh tokens), the MCP tools, revoked and expired tokens refused, off by default, no secret in the logs; P2: read, save, publish to the preview only and undo for plain pages, every limit, a kit project left alone', () => {
  for (const file of ['test_connector.py', 'test_connector_site.py']) {
    const r = spawnSync(python, [join(here, file)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  }
});

await step('custom domains: switch, setup states, removal, cache invalidation, sweeper', () => {
  const r = spawnSync(python, [join(here, 'test_domains.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('resource requests (R1): the catalogue a student sees, the server checking every capability and number, one waiting request and five a day, the teacher e-mail without the student text, the teacher list, approve, adjust, ask for changes, deny, expiry after 14 days, conditional writes, no justification in logs', () => {
  const r = spawnSync(python, [join(here, 'test_resource_requests.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('AWS extras for one app (R2): the app stack template (catalogue types only, bounded roles, per-resource permissions), plan checks, approval bound to the plan id, a tampered change set refused, adjust and re-plan, the grant with the app role and CLASS_RES variables, a failed stack, a blocked plan (fake CloudFormation and Lambda)', () => {
  const r = spawnSync(python, [join(here, 'test_provisioning.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('granted AWS extras after approval (R3): spend from CloudWatch, app and class caps (warn at 80%, pause at 100%, lift in the new month), pause at expiry and removal 30 days later, teacher pause / resume / revoke / cap / move back to user, a busy stack and a stuck function retried, the history', () => {
  const r = spawnSync(python, [join(here, 'test_extras.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('more AWS extras (R4): table and bucket (encrypted, private, kept when removed), e-mail only from the teacher\'s SES-verified sender and off until it is set, proposals that create nothing, extras the teacher adds to a project themselves, revoking a table (fake CloudFormation, Lambda and SES)', () => {
  const r = spawnSync(python, [join(here, 'test_more_extras.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('backends: allowance, limiter, gateway, deploy flow, Python and Node handlers', () => {
  const r = spawnSync(python, [join(here, 'test_backend.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('preview backend: off unless preview sites are on, its own function with the sandbox role, the student\'s variables, its own storage key and data on one allowance, sign-in on the preview host, gateway routing by side, jobs and feedback live-only, removed with the live backend', () => {
  const r = spawnSync(python, [join(here, 'test_preview_backend.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('make live and versions: the preview keeps a private candidate, with preview sites on every live publish by token or old deploy key is refused and nobody can switch that off, Make live and Bring back only for a Google member or the teacher, the exact previewed files and backend through the live path, today\'s live site saved as version 1 first, an older version brought back as a new one, the last ten versions kept', () => {
  const r = spawnSync(python, [join(here, 'test_releases.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('save-live: the owner\'s command keeps today\'s live site of every project as a version, one call per project', () => {
  const r = spawnSync('node', [join(here, 'test_save_live.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('project tag and store list: test and hidden by default, only the owner changes it, a client needs the agreement, the public list holds card fields only, a project leaves with its site, one record read instead of the table', () => {
  const r = spawnSync(python, [join(here, 'test_store_list.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('copy to dev: the live side packs code, switches and key names and is only read, a one-time code, the dev side makes a zz- copy, ticked values only and never logged, nothing that is not the copy is touched', () => {
  const r = spawnSync(python, [join(here, 'test_copies.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('background jobs: teacher limits, the job function, start and read through the gateway, runner, failures, limits, removal', () => {
  const r = spawnSync(python, [join(here, 'test_jobs.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('backends: template IAM scoping and switches', () => {
  const r = spawnSync(python, [join(here, 'test_template_backend.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('operations: versioning, budget and alarms are in place (no email in the repo)', () => {
  for (const test of ['test_template_ops.py', 'test_platform_logs.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}\n${r.stderr || r.stdout}`);
  }
});

await step('retries: the shared helper (random growing waits, Retry-After, time limit, one log format), a search question fits in 29 s; template: standard AWS retries, background runs never retried and kept in one failure queue with an alarm', () => {
  for (const test of ['test_retrying.py', 'test_template_retries.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('class AI connector: template keeps it off by default and the management key out of reach', () => {
  const r = spawnSync(python, [join(here, 'test_template_ai.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class AI connector: capped keys, function environment, lifecycle, failures, no key exposed', () => {
  const r = spawnSync(python, [join(here, 'test_ai.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class AI with Gemini: provider switch, private-key proxy, forced model, caps, thinking-token cost, lifecycle; the shared AI router (outcomes, one deadline, jitter, fallback price) and its central list (checks, version lock, cache, API, terminal, pins) and route health (red routes last, daily counts, alarm metrics); template guards', () => {
  for (const test of ['test_ai_gemini.py', 'test_bedrock.py', 'test_ai_router.py', 'test_ai_routes.py', 'test_ai_health.py', 'test_template_gemini.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('knowledge engine and embeddings: cleaning, page-aware chunking, keyword plus vector search with confidence, evaluation metrics, speed on a big book; Google and OpenRouter embedding client, batching, cache, retries, cost, no key leaks; knowledge storage: collections and documents in S3, the rebuilt index, overlapping uploads, the warm cache; ingestion of real PDF, text, markdown and HTML files with the vendored PDF reader checked by hash; the class knowledge connector: switch, key, API, background worker, class library, every limit', () => {
  for (const test of ['test_knowledge_core.py', 'test_embeddings.py', 'test_knowledge_store.py', 'test_knowledge_migration.py', 'test_knowledge_ingest.py', 'test_knowledge.py', 'test_template_knowledge.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('traces: the format and three privacy levels (metadata, masked, full), masking of personal details, steps joined by trace id from the AI proxy and the knowledge search, the teacher settings (level, retention 30/60/90, daily limit, off), listing, reading and deleting, expiry on every item, and that a broken trace store never breaks an answer; the template gives only the two writers a prefix-limited path and the portal read and delete', () => {
  for (const test of ['test_traces.py', 'test_template_traces.py', 'test_class_trace.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('Chatwoot adapter: the runtime (the live version configuration, fenced passages, the prompt, the shelves of a tenant and no one else, the books route, the fallback and the failure codes) and the budgeted agent loop (the JSON protocol, its guardrails and budgets, the safe calculator, the agent route); the registry (tenants, agents, service keys, the account and inbox an agent may serve, the conditional writes of the table) and the Studio-facing admin API (service-key access, agents, immutable versions, tenant isolation, concurrency, secrecy) and the local command of the teacher; the signature Chatwoot sends and the loop guard (only a customer message in a pending conversation is answered), the receiver and worker on in-memory fakes (one hand-over per message, repeats only counted, no text stored, forged and old calls refused, a failed hand-over lets the retry through), the conditional writes of the DynamoDB store; the reply: the Create New Message request, the account check, every failure code, no retry, no leak of the token, and the real HTTP client against a local server (headers, body, no redirect, timeout); the template keeps it off by default, on its own table, API, secrets and worker', () => {
  for (const test of ['test_chatwoot_core.py', 'test_chatwoot_registry.py', 'test_chatwoot_runtime.py', 'test_chatwoot_agent.py', 'test_chatwoot_memory.py', 'test_chatwoot_handover.py', 'test_chatwoot_sweeper.py', 'test_chatwoot_suite.py', 'test_chatwoot_repeat.py', 'test_chatwoot_teach.py', 'test_chatwoot_admin.py', 'test_chatwoot_ctl.py', 'test_chatwoot_api.py', 'test_chatwoot_media.py', 'test_chatwoot_central.py', 'test_chatwoot_suggest.py', 'test_chatwoot_consistency.py', 'test_chatwoot_bookcheck.py', 'test_chatwoot_assist.py', 'test_chatwoot_books.py', 'test_chatwoot_connection.py', 'test_chatwoot_archive.py', 'test_chatwoot_orchestrator.py', 'test_chatwoot_topics.py', 'test_chatwoot_traces_api.py', 'test_kb_compare.py', 'test_chatwoot_http.py', 'test_template_chatwoot.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('workflow engine: off by default; a job is made once per business and key with its input only in the queue; signed engine calls (bad, old and replayed signatures refused); a repeated event ignored, status only forward, each action once; the sweeper reads only its hour buckets and runs the fallback of an overdue job once; the heartbeat; the job routes of Studio; the bridge on the laptop deletes a job only once n8n has it and its signatures match the checks of the platform and the hello flow; the template keeps it off, separate and least-privilege', () => {
  for (const test of ['test_workflow_engine.py', 'test_engine_bridge.py', 'test_template_engine.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
  for (const test of ['test_engine_flow.mjs', 'test_engine_ctl.mjs']) {
    const r = spawnSync('node', [join(here, test)], { encoding: 'utf8', env: { ...process.env, PYTHON: python } });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('traces from the student kit (Node): one answer carries one trace id to the search and the AI call, the helper own steps are sent once, an agent run sends a step per tool call and keeps its trace across approval, an unreachable trace service changes nothing; npm run traces lists and shows the own answers of a student in both views', () => {
  for (const test of ['test_class_trace.mjs', 'test_traces_cli.mjs']) {
    const r = spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('compute worker: the machine is off unless started, start and stop from the teacher page, the 15-minute watchdog stops a machine nobody asked for or past its limit, the daily start in its hour only, month minutes and cost estimate, settings validated; the template creates nothing while it is off, gives the machine no inbound access, an encrypted disk and only the worker folder, and lets only the portal and the control function start and stop that one machine', () => {
  for (const test of ['test_worker.py', 'test_template_worker.py', 'test_worker_runner.py']) {
    const r = spawnSync(python, [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('teacher installer and updater (fake AWS CLI), kit signing: try and domain install, plan/apply bound to the shown plan, feature switches; terminal prompts; verify with a sample site; saved AWS access and editor entry updates; export, import and the transfer between accounts; custom domains; teacher MCP; the npm package', () => {
  for (const test of ['test_installer.mjs', 'test_prompts.mjs', 'test_verify.mjs', 'test_credentials.mjs', 'test_tenant.mjs', 'test_data.mjs', 'test_transfer.mjs', 'test_teacher_mcp.mjs', 'test_teacher_package.mjs', 'test_signing.mjs']) {
    const r = spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('web: folder checks and zip builder (zip validated by the Lambda code)', () => {
  const r = spawnSync('node', [join(here, 'test_web.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const usage = spawnSync('node', [join(here, 'test_usage.mjs')], { encoding: 'utf8' });
  assert.equal(usage.status, 0, usage.stderr || usage.stdout);
});

await step('portal app: web/app is built from portal/, published, inside its budget', () => {
  const r = spawnSync('node', [join(here, 'test_portal_app.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal switch: every plain address opens the new portal (the classic pages only pass Google returns on, and the client app\'s back to it); the CloudFront function sends / to it', () => {
  for (const test of ['test_portal_switch.mjs', 'test_portal_function.mjs']) {
    const r = spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('business rename: the new portal shows no teacher, student or class words, and its title is the product name', () => {
  const r = spawnSync('node', [join(here, 'test_old_words.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class AI helper (Python): friendly errors, retries, offline mock, key never printed', () => {
  const r = spawnSync(python, [join(here, 'test_class_ai.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class AI helper (Node): friendly errors, retries, offline mock, key never printed', () => {
  const r = spawnSync('node', [join(here, 'test_class_ai.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit: contents, IDE rule copies, checker rules, local dev servers', () => {
  const r = spawnSync('node', [join(here, 'test_kit.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('media resource folder (M1): scan, merge, rename by hash, EXIF strip, SVG safety, Media component, check rules, git/sync exclusions', () => {
  const r = spawnSync('node', [join(here, 'test_media.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit update: platform status and update, managed files only, hash and path checks', () => {
  const r = spawnSync('node', [join(here, 'test_kit_update.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit end to end: deploy through portal-deploy.mjs, class AI on and off, Python and Node (needs network for npm)', () => {
  const r = spawnSync('node', [join(here, 'test_kit_e2e.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class storage: switch and caps, key isolation between students, exact quotas, allowance, files, lifecycle, no key exposed', () => {
  const r = spawnSync(python, [join(here, 'test_storage.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class storage template: off by default, tightly scoped IAM, private bucket, retained data table', () => {
  const r = spawnSync(python, [join(here, 'test_template_storage.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class storage helpers (Python and Node) against the real storage API: data, files, every error kind, the local folder', () => {
  for (const test of ['test_class_storage.py', 'test_class_storage.mjs']) {
    const r = test.endsWith('.py') ? spawnSync(python, [join(here, test)], { encoding: 'utf8' }) : spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('class knowledge helpers (Python and Node) against the real knowledge API: a real PDF, search, the answer pattern, every error kind, the local folder', () => {
  for (const test of ['test_class_knowledge.py', 'test_class_knowledge.mjs']) {
    const r = test.endsWith('.py') ? spawnSync(python, [join(here, test)], { encoding: 'utf8' }) : spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('AI pattern helpers (agent and quality, Python and Node): budgets, guardrails, approval, cache, feedback, evaluation', () => {
  for (const test of ['test_class_agent.py', 'test_class_agent.mjs', 'test_class_quality.py', 'test_class_quality.mjs']) {
    const r = test.endsWith('.py') ? spawnSync(python, [join(here, test)], { encoding: 'utf8' }) : spawnSync('node', [join(here, test)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${test}: ${r.stderr || r.stdout}`);
  }
});

await step('AI patterns together in a fresh kit (Python and Node dev servers): books with cache, feedback, agent with approval, npm run eval', () => {
  const r = spawnSync('node', [join(here, 'test_ai_patterns_e2e.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('project sync: the portal side (personal and team projects, content-addressed uploads, the manifest with its revision, conflicts and a race, every limit, the teacher view, restore, compact, delete) and the kit side (scan, plans, pull, push, conflicts and both ways out, a team, a damaged download, the commands) against the real portal code', () => {
  let r = spawnSync(python, [join(here, 'test_projects.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_project_sync.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('add-ons: the shipped catalogue obeys its own rules (accepted licences, exact versions, integrity, a checksum for each skill, nothing banned in a skill), the rules catch what they must, add and remove for a skill and a module, a module that brings anything unapproved changes nothing, the command from a built kit, the rules for the AI, and the lettering presets (their files and budgets, add and remove with their font packages, the heading tokens, the check warnings)', () => {
  let r = spawnSync('node', [join(here, 'test_addons.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_type_presets.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('knowledge folder sync (scan, plan, and the tool and npm run knowledge against the real portal and knowledge code)', () => {
  const r = spawnSync('node', [join(here, 'test_knowledge_sync.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class-platform-mcp package: npx from a URL, editor roots, init_project, bundled check and deploy, computer-wide token, setup for VS Code and Antigravity', () => {
  const r = spawnSync('node', [join(here, 'test_mcp_package.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit update notice: one quiet line once a day, never in CI, piped output or --json, silent offline; minimum kit version', () => {
  const r = spawnSync('node', [join(here, 'test_update_notice.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('released kits (kit versioning V2): a release is kept in kits/<version>/ with its change notes and listed in kits/index.json; npm run kit takes the newest release, --to an exact one, --dev the development kit', () => {
  const r = spawnSync('node', [join(here, 'test_kit_releases.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('kit report (kit versioning V3): a deploy records its kit version; the teacher list shows it; a bad report is ignored', () => {
  const r = spawnSync(python, [join(here, 'test_kit_portal.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit MCP server: handshake, check, status and deploy tools, confirm required, token never echoed', () => {
  const r = spawnSync('node', [join(here, 'test_mcp.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('settings registry: config/settings.json is well formed and tied to code or the template, the generated loader data and docs/SETTINGS.md are current, the loader (defaults, units, groups, the template environment variable) behaves, the CloudFormation template agrees (every parameter is a setting, same default, range, choices), and no Lambda file holds a limit of its own', () => {
  const r = spawnSync(python, [join(here, 'test_settings.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('installable starter: the manifest, three real PNG icons of the sizes it names, the links in index.html, an install script that never writes HTML from text, caches nothing and asks for no permission, and a built kit carries all of it', () => {
  const r = spawnSync('node', [join(here, 'test_installable.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('attention manager (creative freedom item 1): one floating thing at a time (messages, update bar, lead card, install offer), no install offer on a first visit, "Not now" kept 30 days, the app\'s own buttons keep floating ones away, older bars wait their turn, and install.js and app-update.js work with and without it', () => {
  const r = spawnSync('node', [join(here, 'test_attention.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('update bar (update plan U1 and U2): the script shows a refresh bar for a new version and a blocking screen under minVersion, stores nothing; the kit build stamps the page and writes version.json; the portal publish writes and signs it; publish serves it no-store; the API rule is written down; update cards (update plan step 2 to 5): version.json carries the platform version, release repository, notice choice and the version before; the teacher Home card, Version tab and kit badges and the student kit card follow the picks and change nothing', () => {
  for (const file of ['test_app_update.mjs', 'test_updates.mjs']) {
    const r = spawnSync('node', [join(here, file)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  }
});

await step('app logo (LOGO.md): the drawing rules refuse scripts, outside links, text and non-square drawings; npm run icons fetches the pinned renderer by fingerprint, draws a contact sheet and every icon at its size, updates the manifest and index.html only where needed; the check warns about placeholder and stale icons and refuses an SVG that runs a script', () => {
  const r = spawnSync('node', [join(here, 'test_icons.mjs')], { encoding: 'utf8', timeout: 600000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('logo ideas from a vector image model: off until the teacher switches them on, only on the student\'s own OpenRouter key, validated input, a daily count, and an SVG that could run a script or load from outside refused whole', () => {
  const r = spawnSync(python, [join(here, 'test_logo_ideas.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('business logo for Studio: the brief is validated, three variants ask for different ideas, a revision carries the drawing and the note, the model\'s SVG is used only when it follows the drawing rules, the cost counts against the business, plain errors at the cap or when the model fails', () => {
  const r = spawnSync(python, [join(here, 'test_chatwoot_logo.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sign-in for student apps (platform side): one shared Cognito pool with one Google registration made once, a client with its own return address per app, the Google setting read from Systems Manager and refused plainly when missing, no secret stored, a stopped run finished without a second pool, turning sign-in off and on per app', () => {
  const r = spawnSync(python, [join(here, 'test_auth.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student identity (phase 1a): the teacher’s admission rules for signing in with Google (off by default; invite, domain, request), the exact domain match and look-alike domains refused, an unverified e-mail refused, identities kept by account id, a disabled student staying disabled, and routes only the teacher can open; the owner and up to 5 admin e-mails (off by default): a password pass for each change, Google sign-in for admins and the owner e-mail, owner-only actions refused to admins, a removal ending access at the next click, and the activity record', () => {
  const r = spawnSync(python, [join(here, 'test_identity.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const s = spawnSync(python, [join(here, 'test_staff.py')], { encoding: 'utf8' });
  assert.equal(s.status, 0, s.stderr || s.stdout);
});

await step('student sign-in with Google (phase 1b): the token check using only the standard library (only RS256 from the pool’s keys; a wrong key, a changed payload, the wrong issuer, another app’s client, an access token, an expired or future token all refused), the portal’s own client in the shared pool, the code exchange, the teacher’s rules applied at once, a separate session kind, linking a token to an account once, and the attempt limit', () => {
  const r = spawnSync(python, [join(here, 'test_google_signin.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student home, requests and personal tokens (phases 2 to 4): the home with sites and class projects (green or red), requests with the student’s limits, the teacher’s accept, change or reject (a failed grant goes back to waiting and keeps the site), a join adding the site to the project, pairing a computer with a code, the personal token working for 30 days and stopping the moment it is signed out or the account is turned off, and erasing an account', () => {
  const r = spawnSync(python, [join(here, 'test_access.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('people on a project (project home, phase 2): the teacher puts e-mail addresses on a project, a person who has signed in becomes a member at once and the others at their first sign-in (an unverified address does not use an invitation), every person pairs their own computers, taking one person off stops only that person at once, a project keeps working for the people still on it, and the number of people is limited', () => {
  const r = spawnSync(python, [join(here, 'test_people.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('Google pages: the student home and the teacher’s Google tab build elements as text only, find every element they need, and the request form builds only what was asked', () => {
  const r = spawnSync('node', [join(here, 'test_google_pages.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('Inbox: one list of what waits on the teacher (oldest first, answered items out), kind chips, request badge and feedback number, first tab, reply to student feedback', () => {
  const r = spawnSync('node', [join(here, 'test_inbox_pages.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal help and feedback UI: Help page, Feedback button on all portal pages, and Teacher Feedback tab (no innerHTML, responsive)', () => {
  const r = spawnSync('node', [join(here, 'test_portal_help.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal user guide: slides for every part, no inline script or HTML strings, new names, linked from Help and both sides', () => {
  const r = spawnSync('node', [join(here, 'test_portal_guide.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal phone layout and install-as-app: viewport, 44px targets, manifest, icons, install.js matches the kit, no service worker', () => {
  const r = spawnSync('node', [join(here, 'test_portal_mobile.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('portal and app feedback backend: validation, 50-item cap, rate limit, teacher inbox, mark done, read-only app feedback, no text in logs', () => {
  const r = spawnSync(python, [join(here, 'test_feedback.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('feedback form backend: type, area, summary, details, screen details, screenshot upload forms, old shape still works, student inbox', () => {
  const r = spawnSync(python, [join(here, 'test_feedback_form.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('feedback form page: current screen, screen details, image checks, request body', () => {
  const r = spawnSync('node', [join(here, 'test_feedback_form.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('site feedback: the Feedback form on every student site (/_feedback answered by the platform, no backend needed), honeypot, rate limits, the teacher switch (on by default), teacher inbox, student list', () => {
  const r = spawnSync(python, [join(here, 'test_site_feedback.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('npm run login -- --google: the computer makes its own token and sends only a hash, shows a code, waits for the student, saves the token in .env.local and never prints it; a refusal saves nothing', () => {
  const r = spawnSync('node', [join(here, 'test_pair_cli.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('sign-in helper for the app (Python and Node): three modes, the Google flow through the platform with a pretend token service, every wrong callback signing nobody in, the signed session cookie (changed, forged, other app, expired), the place to return to never another site, and both languages reading each other’s cookie', () => {
  let r = spawnSync(python, [join(here, 'test_class_auth.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_class_auth.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('account helper for the app (Python and Node): profile, settings, download my data, delete my account, sign out everywhere (older sessions only), records saved with save_for found by export and delete, under-18 limits, storage off says so plainly, nobody signed in gets the 401', () => {
  let r = spawnSync(python, [join(here, 'test_class_account.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_class_account.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('public form helper for the app (Python and Node): a good entry is saved, a filled honeypot keeps nothing, bad, empty, long and many fields refused, five entries an hour per visitor or address, only the owner reads the entries, storage off says so plainly', () => {
  let r = spawnSync(python, [join(here, 'test_class_forms.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_class_forms.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('moderation helper for the app (Python and Node): the word filter (English, Hindi, Hinglish, look-alike signs, the owner\u2019s words) with the same answers in both languages, rude posts refused, blocked visitors refused and hidden, under-18 first posts waiting until approved, hide and show, owner-only routes on the listed collections only, only ids and times kept, storage off says so plainly', () => {
  let r = spawnSync(python, [join(here, 'test_class_moderation.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  r = spawnSync('node', [join(here, 'test_class_moderation.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('npm run signin against a fake portal: the state, on and off, the app’s return address and the address the teacher registers on Google, the platform’s plain message when Google is not set up, an unknown word refused', () => {
  const r = spawnSync('node', [join(here, 'test_signin_command.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('npm run check and the sign-in standard: a fresh kit has no login of its own, and a password field, a token in browser storage, a /signup route and password hashing are each flagged with the advice to use the platform’s sign-in', () => {
  const r = spawnSync('node', [join(here, 'test_check_signin.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('app baseline, platform side: publish adds absolute share tags, a canonical address, robots.txt and sitemap.xml only for apps with the kit’s share tags (an older site is published byte for byte, a failure never fails a publish); the public site report is validated, limited per address, saved for the Feedback tab', () => {
  const r = spawnSync(python, [join(here, 'test_site_baseline.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('app baseline, static checks: the Report page, a report-only content security policy with nothing enforced and no camera or microphone limit, the kit build writing _routes.json', () => {
  const r = spawnSync('node', [join(here, 'test_report_page.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('npm run check and the app baseline: a fresh kit has the shell, the not-found page and site.json; leaving the shell or the not-found page is an error with the way back; a broken site.json or the starter’s name only warns; an app without the appBaseline marker is not checked', () => {
  const r = spawnSync('node', [join(here, 'test_check_baseline.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class_schema: the page, the Python and the Node backend give the same problems in the same words for every shared case; unsupported schema words are refused', () => {
  const r = spawnSync('node', [join(here, 'test_class_schema.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('class_app and class_log: the Python and Node route tables answer every case the same way (params, schema 400, bad JSON, 405, 401, 503, 500 with a request code); log lines are JSON with secrets hidden', () => {
  const r = spawnSync('node', [join(here, 'test_class_app.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student kit phase 2: React 19 and Vite 8 in the starter, safe installs, and the checks for older apps; each later step adds its part', () => {
  const r = spawnSync('node', [join(here, 'test_kit_phase2.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('site template repos: deploy without a token ends green, the weekly Update kit pull request, and the rules for template copies', () => {
  const r = spawnSync('node', [join(here, 'test_site_template.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('build levels: the level table and checklist, npm run level, the gates npm run check reads, live-eval caps, and the guides every editor reads', () => {
  const r = spawnSync('node', [join(here, 'test_build_levels.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('specification: the machine-checked facts in docs/TECHNICAL_SPECIFICATION.md equal the code', () => {
  const r = spawnSync(python, [join(here, 'test_spec.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('identifiers: no account id, domain or distribution id of the maintainer in any tracked file', () => {
  const r = spawnSync(python, [join(here, 'test_no_identifiers.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('documents: every relative link in a tracked Markdown file resolves, every plan has its status header, every archived file its banner', () => {
  const r = spawnSync(python, [join(here, 'test_doc_links.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('diagrams: every Mermaid diagram in the docs has a current static PNG', () => {
  const r = spawnSync('node', [join(here, 'test_diagrams.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student downloads: published files, the card and both workflows agree', () => {
  const r = spawnSync('node', [join(here, 'test_downloads.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('release promote: one-command develop -> main release prep, changelog promotion, kit hash, next -dev bump', () => {
  const r = spawnSync('node', [join(here, 'test_promote.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('release flow: one CI run per pull request, light checks for documents and version bumps, everything for a release, the switches that differ between dev and live', () => {
  const r = spawnSync('node', [join(here, 'test_release_flow.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('night runs: the night sheet picks rows by Model and Effort, in order of Order then Priority, each built on the one before, no API key, draft PRs only', () => {
  const r = spawnSync('node', [join(here, 'test_night.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('new site and template release tools: one released kit fetched from the portal shelf (signature and hash checked), the repository made with gh, the token only on stdin to the secret, the template rebuilt by pull request and tagged', () => {
  const r = spawnSync('node', [join(here, 'test_new_site.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('security policy: the deploy adds it to built pages, skips a page it would break, honours the opt-out', () => {
  const r = spawnSync('node', [join(here, 'test_security_policy.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student CLI: portal-deploy.mjs publishes backend and frontend with a token', () => {
  const r = spawnSync('node', [join(here, 'test_portal_cli.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

await step('student CLI on the preview side: a deploy publishes the backend and the site to the preview only and never changes the live site; status says so; an older kit is refused with what to do', () => {
  const r = spawnSync('node', [join(here, 'test_portal_cli_preview.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

// ---- 2. CloudFront router function (extracted from template.yaml) ----
function loadRouter(rootDomain, previewEnabled = 'false') {
  const template = readFileSync(join(root, 'template.yaml'), 'utf8').replace(/\r\n/g, '\n');
  const body = template.split('FunctionCode: !Sub |\n')[1].split('\n  Distribution:')[0];
  const code = body.split('\n').map((l) => l.slice(8)).join('\n').replace('${RootDomain}', rootDomain).replace('${PreviewEnabled}', previewEnabled);
  return new Function(`${code}\nreturn handler;`)();
}
const route = (handler, host, uri) => {
  const r = handler({ request: { uri, headers: { host: { value: host } } } });
  return r.uri ?? `${r.statusCode}${r.headers?.location ? ' ' + r.headers.location.value : ''}`;
};

await step('router: subdomain mode (RootDomain set)', () => {
  const h = loadRouter('example.edu');
  assert.equal(route(h, 'alice.example.edu', '/'), '/sites/alice/index.html');
  assert.equal(route(h, 'alice.example.edu', '/cart/42'), '/sites/alice/index.html'); // SPA route
  assert.equal(route(h, 'alice.example.edu', '/assets/x.css'), '/sites/alice/assets/x.css');
  assert.equal(route(h, 'a.b.example.edu', '/'), '404');
  assert.equal(route(h, 'Bad_Name.example.edu', '/'), '404');
  assert.equal(route(h, 'd123.cloudfront.net', '/alice/'), '/sites/alice/index.html'); // path mode still works
});
await step('router: preview addresses only with PreviewEnabled, to previews/<slug>/, and never indexed', () => {
  const off = loadRouter('example.edu');
  assert.equal(route(off, 'alice-preview.example.edu', '/'), '404', 'off: a preview host is not a site');
  const h = loadRouter('example.edu', 'true');
  assert.equal(route(h, 'alice-preview.example.edu', '/'), '/previews/alice/index.html');
  assert.equal(route(h, 'alice-preview.example.edu', '/cart/42'), '/previews/alice/index.html'); // SPA route
  assert.equal(route(h, 'Alice-Preview.Example.edu', '/assets/x.css'), '/previews/alice/assets/x.css');
  assert.equal(route(h, 'alice.example.edu', '/'), '/sites/alice/index.html', 'the live address is unchanged');
  assert.equal(route(h, 'preview.example.edu', '/'), '/sites/preview/index.html', 'a reserved name, never a project');
  for (const host of ['a.b-preview.example.edu', '-bad-preview.example.edu', 'bad_name-preview.example.edu', 'alice-preview-preview.example.edu']) assert.equal(route(h, host, '/'), '404', host);
  const robots = h({ request: { uri: '/robots.txt', headers: { host: { value: 'alice-preview.example.edu' } } } });
  assert.equal(robots.statusCode, 200);
  assert.equal(robots.body.data, 'User-agent: *\nDisallow: /\n');
  assert.equal(route(h, 'alice.example.edu', '/robots.txt'), '/sites/alice/robots.txt', 'the live robots.txt is the site\'s own');
  const pathMode = loadRouter('', 'true');
  assert.equal(route(pathMode, 'd.cloudfront.net', '/alice/'), '/sites/alice/index.html', 'no RootDomain: no preview, path mode unchanged');
});
await step('router: path mode (RootDomain empty)', () => {
  const h = loadRouter('');
  assert.equal(route(h, 'd.cloudfront.net', '/alice/'), '/sites/alice/index.html');
  assert.equal(route(h, 'd.cloudfront.net', '/alice'), '302 /alice/');
  assert.equal(route(h, 'd.cloudfront.net', '/alice/assets/a.js'), '/sites/alice/assets/a.js');
  assert.equal(route(h, 'd.cloudfront.net', '/'), '404');
});

// ---- 2b. Portal CloudFront function (clean URLs + viewer IP for the API) ----
await step('portal function: the new portal at /, clean URLs, API viewer IP', () => {
  const template = readFileSync(join(root, 'template.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const body = template.split('FunctionCode: |\n')[1].split('\n\n  PortalDistribution:')[0];
  const code = body.split('\n').map((l) => l.slice(8)).join('\n');
  const handler = new Function(`${code}\nreturn handler;`)();
  const run = (uri) => handler({ request: { uri, headers: {} }, viewer: { ip: '203.0.113.9' } }).uri;
  const goes = (uri) => { const r = handler({ request: { uri, headers: {} }, viewer: { ip: '203.0.113.9' } }); return r.statusCode === 302 ? r.headers.location.value : null; };
  assert.equal(goes('/'), '/app/', 'the portal address opens the new portal (tests/test_portal_function.mjs checks every redirect)');
  assert.equal(goes('/teacher'), '/app/#/admin');
  assert.equal(run('/student/'), '/student.html');
  assert.equal(run('/shared.css'), '/shared.css');
  assert.equal(run('/common.js'), '/common.js');
  const api = handler({ request: { uri: '/api/teacher/login', headers: { 'x-viewer-ip': { value: '6.6.6.6' } } }, viewer: { ip: '203.0.113.9' } });
  assert.equal(api.uri, '/api/teacher/login');
  assert.equal(api.headers['x-viewer-ip'].value, '203.0.113.9', 'a client-supplied value is overwritten');
  for (const uri of ['/mcp', '/oauth/authorize', '/.well-known/oauth-protected-resource']) { // the Claude connector: path kept, real host passed on
    const c = handler({ request: { uri, headers: { host: { value: 'deploy.example.edu' }, 'x-viewer-host': { value: 'evil.example' } } }, viewer: { ip: '203.0.113.9' } });
    assert.equal(c.uri, uri);
    assert.equal(c.headers['x-viewer-host'].value, 'deploy.example.edu', 'a client-supplied host is overwritten');
  }
});

await step('backend route function: /api/* to /b/<slug>/*', () => {
  const template = readFileSync(join(root, 'template.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const after = template.split('${AWS::StackName}-backend-route')[1];
  const body = after.split('FunctionCode: !Sub |\n')[1].split('\n\n  # Upper limit')[0];
  const source = body.split('\n').map((l) => l.slice(8)).join('\n').replace('${RootDomain}', 'example.com');
  const load = (preview) => new Function(`${source.replace('${PreviewEnabled}', preview)}\nreturn handler;`)();
  const handler = load('false');
  const run = (host, uri, ip = '203.0.113.9') => handler({ request: { uri, headers: { host: { value: host } } }, viewer: { ip } });
  assert.equal(run('alice.example.com', '/api/hello').uri, '/b/alice/hello');
  assert.equal(run('alice.example.com', '/api').uri, '/b/alice/');
  assert.equal(run('alice.example.com', '/api/').uri, '/b/alice/');
  assert.equal(run('alice-2.example.com', '/api/a/b/c').uri, '/b/alice-2/a/b/c');
  assert.equal(run('ALICE.Example.com', '/api/x').uri, '/b/alice/x', 'host matching is case-insensitive');
  for (const host of ['a.b.example.com', 'example.com', 'alice.other.com', '-bad.example.com', '', 'alice-preview.example.com']) {
    assert.equal(run(host, '/api/x').statusCode, 404, host);
  }
  const forged = handler({ request: { uri: '/api/x', headers: { host: { value: 'alice.example.com' }, 'x-viewer-ip': { value: '6.6.6.6' } } }, viewer: { ip: '203.0.113.9' } });
  assert.equal(forged.headers['x-viewer-ip'].value, '203.0.113.9', 'a client-supplied viewer IP is overwritten');
  assert.equal(run('alice.example.com', '/api/x').headers['x-class-side'].value, 'live', 'a live request is marked live');
  const forgedSide = handler({ request: { uri: '/api/x', headers: { host: { value: 'alice.example.com' }, 'x-class-side': { value: 'preview' } } }, viewer: { ip: '203.0.113.9' } });
  assert.equal(forgedSide.headers['x-class-side'].value, 'live', 'a client-supplied side is overwritten');
  // With preview sites on, <slug>-preview.<root> reaches the same backend path, marked as the preview side.
  const withPreview = load('true');
  const prun = (host, uri) => withPreview({ request: { uri, headers: { host: { value: host } } }, viewer: { ip: '203.0.113.9' } });
  const p = prun('alice-preview.example.com', '/api/x');
  assert.equal(p.uri, '/b/alice/x');
  assert.equal(p.headers['x-class-side'].value, 'preview');
  assert.equal(prun('alice.example.com', '/api/x').headers['x-class-side'].value, 'live');
  for (const host of ['a.b-preview.example.com', '-bad-preview.example.com', 'alice-preview.other.com', 'alice-preview-preview.example.com']) {
    assert.equal(prun(host, '/api/x').statusCode, 404, host);
  }
});

await step('tenant api route function: strips /api, passes the viewer IP', () => {
  const code = readFileSync(join(root, 'custom-domain', 'tenant-api-route.js'), 'utf8');
  const handler = new Function(`${code}\nreturn handler;`)();
  const run = (uri, headers = {}) => handler({ request: { uri, headers }, viewer: { ip: '203.0.113.9' } });
  assert.equal(run('/api/analyse').uri, '/analyse');
  assert.equal(run('/api/a/b/c').uri, '/a/b/c');
  assert.equal(run('/api/').uri, '/');
  assert.equal(run('/api').uri, '/');
  assert.equal(run('/api/x', { 'x-viewer-ip': { value: '6.6.6.6' } }).headers['x-viewer-ip'].value, '203.0.113.9', 'a client-supplied viewer IP is overwritten');
});

await step('custom-domain function: one address per site (the bare name 301s to the canonical www name, path and query kept), no redirect without the parameter, single-page-app fallback', () => {
  const code = readFileSync(join(root, 'custom-domain', 'spa-fallback.js'), 'utf8');
  assert.ok(code.startsWith("import cf from 'cloudfront';"), 'the tenant parameters come from the cloudfront module');
  const load = (parameters) => {
    const cf = { distributionTenant: { parameters: { get: (key) => { if (!(key in parameters)) throw new Error('DistributionTenantParameterKeyNotFound'); return parameters[key]; } } } };
    return new Function('cf', `${code.replace("import cf from 'cloudfront';", '')}\nreturn handler;`)(cf);
  };
  const request = (host, uri, querystring = {}) => ({ request: { uri, querystring, headers: host ? { host: { value: host } } : {} } });
  const pair = load({ student: 'alice', canonical: 'www.alice.com' });
  const moved = pair(request('alice.com', '/shop/item', { q: { value: 'a%20b' }, tag: { value: 'x', multiValue: [{ value: 'x' }, { value: 'y' }] }, flag: { value: '' } }));
  assert.equal(moved.statusCode, 301);
  assert.equal(moved.headers.location.value, 'https://www.alice.com/shop/item?q=a%20b&tag=x&tag=y&flag');
  assert.equal(pair(request('ALICE.com', '/')).headers.location.value, 'https://www.alice.com/', 'the host is compared without case');
  assert.equal(pair(request('www.alice.com', '/shop/item')).uri, '/index.html', 'the canonical name is served (with the SPA fallback)');
  assert.equal(pair(request('www.alice.com', '/app.js')).uri, '/app.js');
  const single = load({ student: 'bob' });
  assert.equal(single(request('shop.bob.com', '/about')).uri, '/index.html', 'no canonical parameter: never redirected');
  const defaulted = load({ student: 'bob', canonical: 'none' });
  assert.equal(defaulted(request('shop.bob.com', '/about')).uri, '/index.html', 'default canonical="none": never redirected');
  const old = new Function('cf', `${code.replace("import cf from 'cloudfront';", '')}\nreturn handler;`)({ get distributionTenant() { throw new Error('distributionTenant module is not available'); } });
  assert.equal(old(request('x.com', '/a')).uri, '/index.html', 'without the tenant module the function still serves');
});

// ---- 3. End to end: real deploy.mjs -> real Lambda code -> fake AWS ----
const server = spawn(python, [join(here, 'fake_api.py'), join(root, 'lambda'), String(PORT), 'example.edu'], { stdio: 'inherit' });
const state = async () => (await fetch(`http://127.0.0.1:${PORT}/`)).json();
for (let i = 0; i < 50; i++) {
  if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}

const site = mkdtempSync(join(tmpdir(), 'student-site-'));
const deploy = (key = 'alice.s3cret') =>
  spawnSync('node', [join(root, 'student', 'deploy.mjs'), '--skip-build'], {
    cwd: site, encoding: 'utf8', env: { ...process.env, DEPLOY_API_URL: `http://127.0.0.1:${PORT}`, DEPLOY_KEY: key },
  });

try {
  mkdirSync(join(site, 'dist', 'assets'), { recursive: true });
  writeFileSync(join(site, 'dist', 'index.html'), '<script src="/assets/app.js"></script>');
  writeFileSync(join(site, 'dist', 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(site, 'dist', 'assets', 'old.css'), 'body{}');

  await step('e2e: first deploy publishes all files with correct headers', async () => {
    const r = deploy();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /https:\/\/alice\.example\.edu\//);
    const { objects, invalidations } = await state();
    assert.deepEqual(Object.keys(objects).sort(), ['sites/alice/assets/app.js', 'sites/alice/assets/old.css', 'sites/alice/index.html']);
    assert.match(objects['sites/alice/index.html'].CacheControl, /max-age=0/);
    assert.equal(objects['sites/alice/assets/app.js'].ContentType, 'text/javascript; charset=utf-8');
    assert.deepEqual(invalidations.at(-1), ['/sites/alice/*', '/alice/*']);
  });

  await step('e2e: redeploy removes files that disappeared from the build', async () => {
    rmSync(join(site, 'dist', 'assets', 'old.css'));
    const r = deploy();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!('sites/alice/assets/old.css' in (await state()).objects));
  });

  await step('e2e: wrong key is rejected and changes nothing', async () => {
    const before = JSON.stringify(await state());
    const r = deploy('alice.wrong');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Invalid or missing x-deploy-key/);
    assert.equal(JSON.stringify(await state()), before);
  });

  await step('e2e: key of an unknown student is rejected', () => {
    const r = deploy('mallory.s3cret');
    assert.notEqual(r.status, 0);
  });
} finally {
  server.kill();
  rmSync(site, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} step(s) FAILED` : '\nAll local tests passed');
process.exit(failures ? 1 : 0);
