#!/usr/bin/env node
// Writes web/app/build.json after `vite build`: the hash of the sources the build was made from (see source-hash.mjs).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { portalDir, sourceFiles, sourceHash } from './source-hash.mjs';

const stamp = { sources: sourceHash(), files: sourceFiles().length, note: 'Made by `npm run build` in portal/. Do not edit: rebuild instead.' };
writeFileSync(join(portalDir, '..', 'web', 'app', 'build.json'), `${JSON.stringify(stamp, null, 2)}\n`);
console.log(`web/app/build.json: ${stamp.sources.slice(0, 12)} (${stamp.files} source files)`);
