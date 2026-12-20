#!/usr/bin/env node
// Builds src/generated/whats-new.json from portal/whats-new.md: the newest two sections of short notes written for the owner, admins and
// users, for the portal's "What's new" panel (decision D3 A: kept apart from the developer CHANGELOG.md). Run by `npm run build`; the file is
// committed with the build.
import { readFileSync, writeFileSync } from 'node:fs';

const text = readFileSync(new URL('../whats-new.md', import.meta.url), 'utf8');
const sections = [];
let current = null;
for (const line of text.replace(/\r/g, '').split('\n')) {
  const heading = line.match(/^## (.+)$/);
  if (heading) {
    if (sections.length === 2) break;
    current = { title: heading[1].trim(), items: [] };
    sections.push(current);
    continue;
  }
  const item = current && line.match(/^- (.+)$/);
  if (item && current.items.length < 12) current.items.push(item[1].replace(/`/g, '').replace(/\s+/g, ' ').trim());
}
writeFileSync(new URL('../src/generated/whats-new.json', import.meta.url), `${JSON.stringify(sections, null, 2)}\n`);
console.log(`whats-new.json: ${sections.map((s) => `${s.title} (${s.items.length})`).join(', ')}`);
