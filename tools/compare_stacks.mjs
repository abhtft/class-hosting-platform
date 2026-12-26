#!/usr/bin/env node
/**
 * The switches that differ between two platforms. A release carries code, never switches, so run this before promoting: a feature tested on dev
 * may be off on live. Reads only; it changes nothing and prints switches (on or off), never addresses, names or ids.
 *
 *   node tools/compare_stacks.mjs [--live student-hosting] [--dev student-hosting-dev] [--profile default] [--dev-profile <p>]
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** [{ name, live, dev }] for every *Enabled parameter whose value differs; one that a stack does not have yet is "missing". */
export function switchDifferences(live, dev) {
  const names = [...new Set([...Object.keys(live), ...Object.keys(dev)])].filter((n) => n.endsWith('Enabled')).sort();
  const say = (v) => (v === undefined ? 'missing' : v === 'true' ? 'on' : 'off');
  return names.map((name) => ({ name, live: say(live[name]), dev: say(dev[name]) })).filter((d) => d.live !== d.dev);
}

function parametersOf(stack, profile) {
  const out = execFileSync('aws', ['cloudformation', 'describe-stacks', '--stack-name', stack, '--profile', profile, '--query', 'Stacks[0].Parameters', '--output', 'json'], { encoding: 'utf8' });
  return Object.fromEntries((JSON.parse(out) ?? []).map((p) => [p.ParameterKey, p.ParameterValue]));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
  const profile = option('--profile', 'default');
  const [live, dev] = [option('--live', 'student-hosting'), option('--dev', 'student-hosting-dev')];
  const differences = switchDifferences(parametersOf(live, profile), parametersOf(dev, option('--dev-profile', profile)));
  if (!differences.length) console.log('Every switch is the same on both platforms.');
  else {
    console.log(`${'Switch'.padEnd(26)}${'live'.padEnd(10)}dev`);
    for (const d of differences) console.log(`${d.name.padEnd(26)}${d.live.padEnd(10)}${d.dev}`);
    console.log('\nDecide each one before promoting. A switch goes on with: node setup.mjs plan --enable <feature>, then apply.');
  }
}
