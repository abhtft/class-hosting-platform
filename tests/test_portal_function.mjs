// The portal's CloudFront function (template.yaml PortalFunction): the new portal at /, the old plain addresses sent there, Google's
// return address still served, and /api/ and the Claude connector untouched. Runs the function's own code from the template.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const template = readFileSync(fileURLToPath(new URL('../template.yaml', import.meta.url)), 'utf8');
const start = template.indexOf('  PortalFunction:');
const block = template.slice(start, template.indexOf('\n  PortalDistribution:', start));
const body = block.slice(block.indexOf('FunctionCode: |') + 'FunctionCode: |'.length).split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n');
const handler = new Function(`${body}\nreturn handler;`)();

const run = (uri) => handler({ request: { uri, headers: { host: { value: 'deploy.example.com' } } }, viewer: { ip: '203.0.113.9' } });
const redirect = (uri) => { const r = run(uri); assert.equal(r.statusCode, 302, uri); return r.headers.location.value; };

assert.equal(redirect('/'), '/app/');
assert.equal(redirect('/index.html'), '/app/');
assert.equal(redirect('/app'), '/app/');
assert.equal(redirect('/admin'), '/app/#/admin');
assert.equal(redirect('/admin/'), '/app/#/admin');
assert.equal(redirect('/teacher'), '/app/#/admin');
assert.equal(redirect('/workspace'), '/app/#/workspace');
assert.equal(run('/app/').uri, '/app/index.html');
assert.equal(run('/app/assets/index.js').uri, '/app/assets/index.js');
assert.equal(run('/student').uri, '/student.html'); // Google returns here; portal-switch.js passes it on to the new portal
assert.equal(run('/student.html').uri, '/student.html');
assert.equal(run('/help').uri, '/help.html');
assert.equal(run('/api/admin/tokens').headers['x-viewer-ip'].value, '203.0.113.9');
assert.equal(run('/mcp').headers['x-viewer-host'].value, 'deploy.example.com');
assert.ok(!('statusCode' in run('/report.html')));

console.log('test_portal_function.mjs: all passed');
