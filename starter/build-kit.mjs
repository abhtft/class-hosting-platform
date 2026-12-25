#!/usr/bin/env node
// Build the student kit into a folder:   node starter/build-kit.mjs <outDir> [--force]
//
// The kit = starter/template/ (the project skeleton)
//         + student/portal-deploy.mjs                -> portal-deploy.mjs            (single source: the same CLI the portal offers)
//         + student/class_ai.py / class_ai.mjs       -> backend/class_ai.py, variants/node-backend/class_ai.mjs
//         + student/class_storage.py / .mjs          -> backend/class_storage.py, variants/node-backend/class_storage.mjs
//         + student/class_knowledge.py / .mjs        -> backend/class_knowledge.py, variants/node-backend/class_knowledge.mjs
//         + student/class_agent.py / .mjs, class_quality.py / .mjs  -> backend/ and variants/node-backend/ (the AI patterns, see PATTERNS.md)
//         + starter/mcp/server.mjs                   -> tools/mcp.mjs
//         + starter/rules/AGENTS.md                  -> the rules, under the file names each AI editor reads (identical content)
//         + kit-manifest.json                        -> sha256 of every file, for `update` and integrity checks
//
// Nothing secret and nothing personal goes in: the kit is generic and can live in a public repository.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPortal } from './portal-url.mjs';
import { zipEntries } from './zip.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');

/** The rule files each AI editor reads. All carry the SAME rules, so it does not matter which one an editor prefers. */
export function ruleFiles(rules) {
  const description = "The class platform's rules for this project: layout, the class AI helper, limits, secrets, deploy. Use when building, changing or deploying anything here.";
  return {
    'AGENTS.md': rules, // the open standard: Codex, Cursor, Copilot, Windsurf, Antigravity and others read this
    'GEMINI.md': rules, // Gemini CLI and Antigravity
    'CLAUDE.md': `@AGENTS.md\n`, // Claude Code imports the shared rules
    '.claude/skills/class-platform/SKILL.md': `---\nname: class-platform\ndescription: ${description}\n---\n\n${rules}`,
    '.cursor/rules/class-platform.mdc': `---\ndescription: ${description}\nalwaysApply: true\n---\n\n${rules}`,
    '.github/copilot-instructions.md': rules, // GitHub Copilot
    '.windsurfrules': rules, // Windsurf
  };
}

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

export function buildKit(out, { force = false, portalUrl = '', signingKey = '' } = {}) {
  out = resolve(out);
  if (existsSync(out) && readdirSync(out).length) {
    if (!force) throw new Error(`${out} is not empty. Use --force to replace its contents.`);
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'template'), out, { recursive: true });
  // npm never packs a file named .gitignore, so the template keeps it as gitignore.txt: a kit built from the released teacher package would otherwise lack it
  renameSync(join(out, 'gitignore.txt'), join(out, '.gitignore'));
  // the same for .npmrc (npm never packs it): safer installs for the site's packages (no install scripts, exact versions)
  renameSync(join(out, 'frontend', 'npmrc.txt'), join(out, 'frontend', '.npmrc'));

  const copy = (from, to) => {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    cpSync(join(repo, from), join(out, to));
  };
  copy('student/portal-deploy.mjs', 'portal-deploy.mjs');
  copy('student/class_ai.py', 'backend/class_ai.py');
  copy('student/class_ai.mjs', 'variants/node-backend/class_ai.mjs');
  copy('student/class_storage.py', 'backend/class_storage.py');
  copy('student/class_storage.mjs', 'variants/node-backend/class_storage.mjs');
  copy('student/class_knowledge.py', 'backend/class_knowledge.py');
  copy('student/class_knowledge.mjs', 'variants/node-backend/class_knowledge.mjs');
  copy('student/class_agent.py', 'backend/class_agent.py');
  copy('student/class_agent.mjs', 'variants/node-backend/class_agent.mjs');
  copy('student/class_quality.py', 'backend/class_quality.py');
  copy('student/class_quality.mjs', 'variants/node-backend/class_quality.mjs');
  copy('student/class_auth.py', 'backend/class_auth.py'); // sign-in for the app's visitors (docs/AUTH_PLAN.md)
  copy('student/class_auth.mjs', 'variants/node-backend/class_auth.mjs');
  copy('student/class_account.py', 'backend/class_account.py'); // profile, settings, my data, delete my account (docs/APP_BASELINE.md)
  copy('student/class_account.mjs', 'variants/node-backend/class_account.mjs');
  copy('student/class_forms.py', 'backend/class_forms.py'); // a safe public form: honeypot, limits, owner-only list (docs/APP_BASELINE.md)
  copy('student/class_forms.mjs', 'variants/node-backend/class_forms.mjs');
  copy('student/class_leads.py', 'backend/class_leads.py'); // an entry of the app's own form becomes a lead (docs/LEADS.md)
  copy('student/class_leads.mjs', 'variants/node-backend/class_leads.mjs');
  copy('student/class_moderation.py', 'backend/class_moderation.py'); // keep posts kind: word filter, hide, block, under-18 approval (docs/APP_BASELINE.md)
  copy('student/class_moderation.mjs', 'variants/node-backend/class_moderation.mjs');
  copy('student/class_schema.py', 'backend/class_schema.py'); // one description per kind of data, checked the same way by the page (docs/KIT_PHASE2.md)
  copy('student/class_schema.mjs', 'variants/node-backend/class_schema.mjs');
  copy('student/class_app.py', 'backend/class_app.py'); // a route table: decorators, {id} params, the same error shape everywhere (docs/KIT_PHASE2.md)
  copy('student/class_app.mjs', 'variants/node-backend/class_app.mjs');
  copy('student/class_log.py', 'backend/class_log.py'); // one JSON line per log message, secrets hidden
  copy('student/class_log.mjs', 'variants/node-backend/class_log.mjs');
  copy('starter/mcp/server.mjs', 'tools/mcp.mjs'); // the MCP server: one source, also the entry of the class-platform-mcp package
  mkdirSync(join(out, 'tools'), { recursive: true });
  cpSync(join(here, 'zip.mjs'), join(out, 'tools', 'zip.mjs')); // `platform update` reads the kit zip with it

  const rules = readFileSync(join(here, 'rules', 'AGENTS.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const [name, content] of Object.entries(ruleFiles(rules))) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), content);
  }

  // Text files always get LF line endings, so the kit (and its manifest hashes) is identical whichever computer built it.
  for (const file of listFiles(out)) {
    const data = readFileSync(file);
    if (data.includes(0)) continue; // binary
    const text = data.toString('utf8');
    const fixed = applyPortal(text.replace(/\r\n/g, '\n'), portalUrl); // the real portal address replaces the source placeholder
    if (fixed !== text) writeFileSync(file, fixed);
  }

  const platformFile = join(out, 'platform.json');
  // the public key that signs this platform's kit updates: a new project pins it (see tools/signing.mjs); the source tree has none
  if (signingKey) writeFileSync(platformFile, `${JSON.stringify({ ...JSON.parse(readFileSync(platformFile, 'utf8')), signingKey }, null, 2)}
`);
  const platform = JSON.parse(readFileSync(platformFile, 'utf8'));
  const files = Object.fromEntries(listFiles(out).map((f) => [relative(out, f).split(sep).join('/'), createHash('sha256').update(readFileSync(f)).digest('hex')]).sort());
  writeFileSync(join(out, 'kit-manifest.json'), `${JSON.stringify({ kit: platform.kit, kitVersion: platform.kitVersion, files }, null, 2)}\n`);
  // what the portal publishes next to the zip (kit-version.json): the oldest kit it still fully supports, and the package.json scripts the kit owns
  const pkgScripts = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).scripts ?? {};
  const scripts = Object.fromEntries((platform.managedScripts ?? []).filter((name) => name in pkgScripts).map((name) => [name, pkgScripts[name]]));
  // the hash of every file the kit OWNS (platform.json "managed"): published in kit-version.json so a project can tell, without downloading anything, whether its copies match
  const owned = (path) => (platform.managed ?? []).some((m) => (m.endsWith('/') ? path.startsWith(m) : path === m));
  const managed = Object.fromEntries(Object.entries(files).filter(([path]) => owned(path)));
  return { out, version: platform.kitVersion, minKit: platform.minKit ?? '0', scripts, managed, files: Object.keys(files).length + 1 };
}

/** Build the kit and write it as ONE zip file (deterministic: the same kit always gives the same bytes). Returns {version, sha256, files}. */
export function buildKitZip(zipFile, { portalUrl = '', signingKey = '' } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'kit-zip-'));
  try {
    const kit = join(temp, 'kit');
    const { version, minKit, scripts, managed } = buildKit(kit, { portalUrl, signingKey });
    const entries = listFiles(kit).map((f) => ({ name: relative(kit, f).split(sep).join('/'), data: readFileSync(f) }));
    const zip = zipEntries(entries);
    mkdirSync(dirname(resolve(zipFile)), { recursive: true });
    writeFileSync(zipFile, zip);
    return { version, minKit, scripts, managed, sha256: createHash('sha256').update(zip).digest('hex'), files: entries.length };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const zipAt = process.argv.indexOf('--zip');
  const target = zipAt >= 0 ? null : process.argv[2];
  if (!target && zipAt < 0) {
    console.error('Usage: node starter/build-kit.mjs <outDir> [--force]   |   node starter/build-kit.mjs --zip <file.zip>');
    process.exit(1);
  }
  try {
    if (zipAt >= 0) {
      const result = buildKitZip(process.argv[zipAt + 1]);
      console.log(`Kit ${result.version} zipped (${result.files} files, sha256 ${result.sha256.slice(0, 12)}...)`);
    } else {
      const result = buildKit(target, { force: process.argv.includes('--force') });
      console.log(`Kit ${result.version} built in ${result.out} (${result.files} files)`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
