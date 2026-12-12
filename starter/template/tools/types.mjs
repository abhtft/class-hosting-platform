#!/usr/bin/env node
// npm run types: writes frontend/src/types.gen.ts, one TypeScript type per schema in backend/schemas/ (note.json -> type Note).
// Run it after you add or change a schema; npm run check warns when the file is older than a schema. Node built-ins only.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = (() => { try { return JSON.parse(readFileSync(join(root, 'platform.json'), 'utf8')); } catch { return {}; } })();
const dir = join(root, config.backend || 'backend', 'schemas');
const out = join(root, config.frontend || 'frontend', 'src', 'types.gen.ts');

const pascal = (name) => name.split(/[-_]/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

export function toType(schema, indent = '') {
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (!types.length) return 'unknown';
  return types.map((t) => {
    if (t === 'string') return 'string';
    if (t === 'number' || t === 'integer') return 'number';
    if (t === 'boolean') return 'boolean';
    if (t === 'null') return 'null';
    if (t === 'array') return `${schema.items ? wrap(toType(schema.items, indent)) : 'unknown'}[]`;
    if (t === 'object') {
      const props = Object.entries(schema.properties ?? {});
      if (!props.length) return 'Record<string, unknown>';
      const inner = `${indent}  `;
      const lines = props.map(([k, child]) => `${child.description || child.title ? `${inner}/** ${(child.description || child.title).replace(/\*\//g, '')} */\n` : ''}${inner}${key(k)}${(schema.required ?? []).includes(k) ? '' : '?'}: ${toType(child, inner)}`);
      return `{\n${lines.join('\n')}\n${indent}}`;
    }
    return 'unknown';
  }).join(' | ');
}
const wrap = (t) => (/[|&]/.test(t) && !t.startsWith('{') ? `(${t})` : t);

export function generate() {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  const parts = ['// Written by `npm run types` from backend/schemas/*.json. Do not edit: change the schema, then run npm run types again.', ''];
  for (const file of files) {
    const schema = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const name = pascal(file.replace(/\.json$/, ''));
    if (schema.description || schema.title) parts.push(`/** ${(schema.description || schema.title).replace(/\*\//g, '')} */`);
    parts.push(`export type ${name} = ${toType(schema)}`, '');
  }
  return { files, text: parts.join('\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, text } = generate();
  writeFileSync(out, text);
  console.log(files.length ? `Wrote ${out.slice(root.length + 1)}: ${files.map((f) => pascal(f.replace(/\.json$/, ''))).join(', ')}` : 'There is no schema in backend/schemas/ yet: wrote an empty types.gen.ts.');
}
export const typesFile = out;
export const schemasDir = dir;
export const newest = () => (existsSync(dir) ? Math.max(0, ...readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => statSync(join(dir, f)).mtimeMs)) : 0);
