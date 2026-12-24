#!/usr/bin/env node
// Copies the built client app to the three files that are published: web/leads.html, web/leads-app.js, web/leads-app.css.
import { copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { portalDir } from './source-hash.mjs';

const out = join(portalDir, 'dist-client');
const built = readdirSync(out, { recursive: true }).map(String).filter((f) => !f.endsWith('assets')).sort();
const want = ['client.html', 'leads-app.css', 'leads-app.js'];
if (built.join() !== want.join()) throw new Error(`the client build should make ${want.join(', ')}, not ${built.join(', ')}`);
for (const [from, to] of [['client.html', 'leads.html'], ['leads-app.js', 'leads-app.js'], ['leads-app.css', 'leads-app.css']]) copyFileSync(join(out, from), join(portalDir, '..', 'web', to));
console.log('web/leads.html, web/leads-app.js, web/leads-app.css: the client app');
