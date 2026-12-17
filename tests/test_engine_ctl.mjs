// tools/engine_ctl.mjs: the engine secret's name matches the template's, and a new secret is long, random and in the shape the engine function reads.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { secretName, newSecretValue } from '../tools/engine_ctl.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(secretName('zz-dev', 'laptop'), 'workflow-engine/zz-dev/laptop');
assert.ok(readFileSync(join(root, 'template.yaml'), 'utf8').includes("secret:workflow-engine/${AWS::StackName}/${WorkflowEngineName}-??????"), 'the template reads the same name');
assert.throws(() => secretName('zz-dev', 'Bad Name'));
assert.throws(() => secretName('', 'laptop'));
const one = JSON.parse(newSecretValue());
const two = JSON.parse(newSecretValue());
assert.ok(one.secret.length >= 32 && one.secret !== two.secret, 'long and random');
const check = spawnSync(process.env.PYTHON || 'python3', ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(join(root, 'lambda'))}); import workflow_engine as we; print(we.parse_secret(sys.argv[1], 'laptop')['engine'])`, newSecretValue()],
  { encoding: 'utf8', env: { ...process.env, CHATWOOT_TABLE: 't', AWS_DEFAULT_REGION: 'us-east-1' } });
assert.equal(check.stdout.trim(), 'laptop', check.stderr);
const bare = spawnSync('node', [join(root, 'tools/engine_ctl.mjs')], { encoding: 'utf8' });
assert.notEqual(bare.status, 0, 'no stack, no AWS call');
console.log('test_engine_ctl.mjs: the secret name matches the template and a new secret has the shape the engine reads');
