#!/usr/bin/env node
// The workflow engine's setup on the AWS side (docs/WORKFLOW_ENGINE.md). Uses the AWS CLI with your usual profile; nothing here runs on its own.
//
//   node tools/engine_ctl.mjs secret --stack <stack> [--engine laptop] [--rotate] [--profile p]
//       Makes the engine's signing secret workflow-engine/<stack>/<engine> in Secrets Manager (a random 64-character value) and prints it once,
//       for ENGINE_SECRET in engine/.env. --rotate gives the existing secret a new value (then update engine/.env and restart the bridge).
//       Secrets Manager charges about 0.40 USD a month for one secret.
//   node tools/engine_ctl.mjs bridge-user --stack <stack> [--profile p]
//       Makes the IAM user <stack>-engine-bridge, attaches only the stack's EngineBridgePolicy (receive, delete and extend messages on the job queue)
//       and prints one access key for AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in engine/.env. Run it again with --new-key to replace a lost key.
//   node tools/engine_ctl.mjs env --stack <stack> [--profile p]
//       Prints the platform lines of engine/.env from the stack's outputs (queue address, engine address, region).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const command = args[0];
const option = (name, fallback = '') => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function secretName(stack, engine) {
  if (!/^[A-Za-z][A-Za-z0-9-]{0,127}$/.test(stack)) throw new Error('--stack is the CloudFormation stack name');
  if (!NAME.test(engine)) throw new Error('--engine is a short name: lowercase letters, digits and -');
  return `workflow-engine/${stack}/${engine}`;
}

export function newSecretValue() {
  return JSON.stringify({ secret: randomBytes(32).toString('hex') });
}

function aws(...rest) {
  const profile = option('profile');
  const out = execFileSync('aws', [...rest, ...(profile ? ['--profile', profile] : []), '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out.trim() ? JSON.parse(out) : {};
}

function outputs(stack) {
  const found = aws('cloudformation', 'describe-stacks', '--stack-name', stack).Stacks[0].Outputs || [];
  return Object.fromEntries(found.map((o) => [o.OutputKey, o.OutputValue]));
}

function main() {
  const stack = option('stack');
  if (!stack) throw new Error('Give --stack <stack name> (the dev stack first: zz- names)');
  if (command === 'secret') {
    const engine = option('engine', 'laptop');
    const id = secretName(stack, engine);
    const value = newSecretValue();
    if (flag('rotate')) aws('secretsmanager', 'put-secret-value', '--secret-id', id, '--secret-string', value);
    else aws('secretsmanager', 'create-secret', '--name', id, '--description', 'Workflow engine signing secret (docs/WORKFLOW_ENGINE.md)', '--secret-string', value);
    console.log(`Saved ${id}. Put this line in engine/.env on the engine machine (it is not shown again):\n\nENGINE_SECRET=${JSON.parse(value).secret}\n`);
    return;
  }
  if (command === 'bridge-user') {
    const policy = outputs(stack).EngineBridgePolicyArn;
    if (!policy) throw new Error('The stack has no EngineBridgePolicyArn output: apply it with WorkflowEngineEnabled=true first');
    const user = `${stack}-engine-bridge`;
    if (!flag('new-key')) {
      aws('iam', 'create-user', '--user-name', user, '--tags', 'Key=purpose,Value=workflow-engine-bridge');
      aws('iam', 'attach-user-policy', '--user-name', user, '--policy-arn', policy);
    }
    const key = aws('iam', 'create-access-key', '--user-name', user).AccessKey;
    console.log(`User ${user} can only take jobs from the engine queue. Put these lines in engine/.env (the secret is not shown again):\n\nAWS_ACCESS_KEY_ID=${key.AccessKeyId}\nAWS_SECRET_ACCESS_KEY=${key.SecretAccessKey}\n`);
    return;
  }
  if (command === 'env') {
    const out = outputs(stack);
    if (!out.EngineJobsQueueUrl) throw new Error('The stack has no engine outputs: apply it with WorkflowEngineEnabled=true first');
    const region = out.EngineJobsQueueUrl.split('.')[1];
    console.log(`JOBS_QUEUE_URL=${out.EngineJobsQueueUrl}\nPLATFORM_ENGINE_URL=${out.EngineApiUrl}\nAWS_REGION=${region}`);
    return;
  }
  throw new Error('Commands: secret, bridge-user, env (see the top of tools/engine_ctl.mjs)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error.message); process.exit(1); }
}
