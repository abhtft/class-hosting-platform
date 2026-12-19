// Static checks for phase C of the app baseline: the public Report page (web/report.html + report.js), the headers policy for student sites (report-only
// content security policy, nothing enforced, nothing that could break camera or microphone use), and the kit's build writing _routes.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
const say = (m) => console.log(`  ok  ${m}`);

const html = read('web/report.html');
for (const id of ['report-form', 'report-site', 'report-reason', 'report-details', 'report-contact', 'report-send', 'report-status']) assert.ok(html.includes(`id="${id}"`), `report.html needs #${id}`);
assert.ok(html.includes('href="shared.css"') && html.includes('src="report.js"') && html.includes('name="robots" content="noindex"'));
for (const reason of ['harmful', 'copyright', 'privacy', 'scam', 'other']) assert.ok(html.includes(`value="${reason}"`), reason);
const js = read('web/report.js');
assert.ok(js.includes("'/api/site-report'") && js.includes('URLSearchParams') && js.includes("get('site')"), 'report.js posts to the route and prefills the site from ?site=');
assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(js), 'the report page keeps nothing in the browser');
say('the Report page has its form, the reasons the server accepts, posts to /api/site-report and prefills the site from the link');

const template = read('template.yaml');
const policy = template.slice(template.indexOf('StudentSitesHeadersPolicy:\n'), template.indexOf('# ---------- Student backends'));
assert.ok(policy.includes('Header: Content-Security-Policy-Report-Only'), 'the content security policy is report-only');
assert.ok(!/Header: Content-Security-Policy\s*$/m.test(policy) && !/ContentSecurityPolicy:/.test(policy), 'no content security policy is enforced');
const permissions = policy.match(/Header: Permissions-Policy\n\s+Value: (.*)/)[1];
assert.ok(!/camera|microphone|geolocation/.test(permissions), `the Permissions-Policy leaves camera, microphone and location alone: ${permissions}`);
assert.ok(policy.includes('same-origin-allow-popups') && (policy.match(/Override: false/g) ?? []).length >= 5, 'every added header lets a student\'s own header win');
say('the student sites headers policy adds a mild Permissions-Policy, COOP and a report-only content security policy, and enforces nothing new');

const vite = read('starter/template/frontend/vite.config.ts');
assert.ok(vite.includes("fileName: '_routes.json'") && vite.includes('__PORTAL_URL__'), 'the kit build writes _routes.json and passes the portal address');
const shell = read('starter/template/frontend/src/platform/AppShell.tsx');
assert.ok(shell.includes('/report.html?site=') && shell.includes('Report this site'), 'the shell links to the Report page');
say('the kit build writes _routes.json for the sitemap and the footer links to the Report page');
const panel = read('portal/src/pages/teacher/inbox/ReviewPanel.tsx');
const inboxLib = read('portal/src/lib/inbox.ts');
assert.ok(inboxLib.includes('/status`') && panel.includes('/status`'), 'the owner portal sets a report status');
assert.ok(panel.includes('/offline`') && panel.includes('danger: true') && /await ask\(/.test(panel), 'the report panel takes a site offline only after a confirm');
for (const s of ['open', 'acted', 'dismissed']) assert.ok(inboxLib.includes(`'${s}'`), `the report queue knows the ${s} state`);
say('the owner portal shows reports as a queue (open, acted on, dismissed) with a confirmed take-offline button');
console.log('report page: all checks passed');
