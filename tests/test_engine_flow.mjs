// The hello flow (engine/flows/hello.json): its Code node accepts exactly what the bridge signs (engine/bridge/bridge.py) and refuses anything else.
// Python makes the signed bodies the bridge would send; the flow's own JavaScript, taken from the file, checks them.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const flow = JSON.parse(readFileSync(join(root, 'engine/flows/hello.json'), 'utf8'));
const code = flow.nodes.find((n) => n.type === 'n8n-nodes-base.code').parameters.jsCode;
const webhook = flow.nodes.find((n) => n.type === 'n8n-nodes-base.webhook').parameters;
assert.equal(webhook.path, 'hello', 'the webhook path is the job type');
const SECRET = 'n'.repeat(40);

const python = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(root, 'engine/bridge'))})
import bridge
sent = []
b = bridge.Bridge({"N8N_URL": "http://n8n:5678", "N8N_SIGNING_SECRET": ${JSON.stringify(SECRET)}, "PLATFORM_ENGINE_URL": "https://x", "ENGINE_SECRET": "e" * 40},
                  send=lambda m, u, body, h: (sent.append({"body": body, "sig": h.get("x-signature")}) or (500, "")), clock=lambda: 0)
bridge.log = lambda *a, **k: None
inputs = [{"name": "Asha"}, {"name": "आशा 😀", "note": "line\\nbreak\\ttab \\x7f \\x01", "quote": "\\"q\\" \\\\"}, {"price": 100.0, "rate": 0.5, "n": [1, 2.0, -3.25]}]
for i, data in enumerate(inputs):
    b.handle({"Body": json.dumps({"job_id": "j_" + "a" * 24, "type": "hello", "input": data, "deadline_epoch": 9999999999}), "ReceiptHandle": "r"})
print(json.dumps(sent))
`;
const run = spawnSync(process.env.PYTHON || 'python3', ['-c', python], { encoding: 'utf8' });
assert.equal(run.status, 0, run.stderr);
const sent = JSON.parse(run.stdout);
assert.equal(sent.length, 3);

function check(body, signature, secret = SECRET) {
  const item = { json: { body: JSON.parse(body), headers: { 'x-signature': signature } } };
  const step = new Function('require', '$input', '$env', code);
  return step(require, { first: () => item }, { N8N_SIGNING_SECRET: secret });
}

for (const { body, sig } of sent) {
  const out = check(body, sig);
  assert.equal(out[0].json.job_id, 'j_' + 'a'.repeat(24));
}
console.log('  ok  the flow accepts the bridge\'s signature, with Indian scripts, emoji, control characters and whole-number prices');
assert.throws(() => check(sent[0].body, sent[0].sig, 'w'.repeat(40)), /Bad signature/);
assert.throws(() => check(sent[0].body, ''), /Bad signature/);
const changed = JSON.stringify({ ...JSON.parse(sent[0].body), input: { name: 'Mallory' } });
assert.throws(() => check(changed, sent[0].sig), /Bad signature/);
console.log('  ok  a missing, wrong or reused signature is refused');
const report = flow.nodes.find((n) => n.type === 'n8n-nodes-base.httpRequest').parameters;
assert.match(report.url, /^=http:\/\/bridge:8080\/events\//, 'results go back through the bridge, never straight to the platform');
console.log('test_engine_flow.mjs: the hello flow checks the bridge\'s signature and reports through the bridge');

// The lead_sync starter flow (engine/flows/lead_sync.json): the same signature check, its own path, a step for the business, and the report through the bridge.
const leadFlow = JSON.parse(readFileSync(join(root, 'engine/flows/lead_sync.json'), 'utf8'));
assert.notEqual(leadFlow.id, flow.id, 'its own workflow id, so importing it does not replace the hello flow');
assert.equal(leadFlow.nodes.find((n) => n.type === 'n8n-nodes-base.webhook').parameters.path, 'lead_sync', 'the webhook path is the job type');
assert.equal(leadFlow.nodes.find((n) => n.type === 'n8n-nodes-base.code').parameters.jsCode, code, 'the same signature check as the hello flow');
const leadReport = leadFlow.nodes.find((n) => n.type === 'n8n-nodes-base.httpRequest').parameters;
assert.match(leadReport.url, /^=http:\/\/bridge:8080\/events\//, 'results go back through the bridge');
assert.doesNotMatch(leadReport.jsonBody, /phone|email|\.name/, 'the owner note names the site, never the contact');
const order = ['Job from the bridge', 'Check signature', 'Your step: sheet, CRM or message'];
order.forEach((name, i) => {
  const next = leadFlow.connections[name].main[0][0].node;
  assert.equal(next, i + 1 < order.length ? order[i + 1] : leadFlow.nodes.find((n) => n.type === 'n8n-nodes-base.httpRequest').name);
});
console.log('test_engine_flow.mjs: the lead_sync flow checks the signature, leaves a step for the business and reports through the bridge');
