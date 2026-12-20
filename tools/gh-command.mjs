/**
 * How the maintainer tools start the gh CLI. CLASS_GH_SCRIPT (tests only) names a Node script to run INSTEAD of gh: a fake on PATH is not
 * enough on Windows, where spawn without a shell finds the real gh.exe and ignores a script file. A set but missing script is an error,
 * never a quiet fall back to the real gh.
 */
import { existsSync } from 'node:fs';

export function ghCommand(args, env = process.env) {
  const script = env.CLASS_GH_SCRIPT;
  if (script === undefined) return ['gh', args];
  if (!existsSync(script)) throw new Error(`CLASS_GH_SCRIPT names no file: "${script}". Unset it to use the real gh.`);
  return [process.execPath, [script, ...args]];
}
