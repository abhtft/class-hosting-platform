// The Exports tab and the shared download code (web/exports.js, docs/EXPORTS.md): pages are joined, wired into the teacher page, no secrets kept in the browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
globalThis.document = { createElement: () => ({ setAttribute() {}, addEventListener() {}, append() {} }) }; // common.js builds elements only when called
const { collectExport, fileName } = await import('../web/exports.js');

const pages = [{ csv: 'a,b\r\n1,2\r\n', rows: 1, total: 3, next: 1 }, { csv: '3,4\r\n', rows: 1, total: 3, next: 2 }, { csv: '5,6\r\n', rows: 1, total: 3, next: null }];
const asked = [];
const call = async (path) => { asked.push(path); return pages[Number(new URL(path, 'https://x').searchParams.get('offset'))]; };
const seen = [];
const out = await collectExport(call, 'sites-status', { live: '0', slug: '', q: null }, (n, total) => seen.push([n, total]));
assert.equal(out.csv, 'a,b\r\n1,2\r\n3,4\r\n5,6\r\n', 'pages are joined, the header only once');
assert.equal(out.rows, 3);
assert.deepEqual(asked, ['/api/admin/exports/sites-status?live=0&offset=0', '/api/admin/exports/sites-status?live=0&offset=1', '/api/admin/exports/sites-status?live=0&offset=2'], 'empty filters are not sent; offsets follow `next`');
assert.deepEqual(seen, [[1, 3], [2, 3], [3, 3]], 'progress is reported per page');
assert.equal(fileName('leads-short', new Date('2026-12-12T10:00:00Z')), 'leads-short-2026-12-12.csv', 'no student name in a file name');

const page = read('web/exports.js');
const teacher = read('web/teacher.js');
assert.ok(page.includes("'\\ufeff'"), 'the file starts with a byte-order mark so Excel reads UTF-8');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(page), 'nothing is kept in the browser');
assert.ok(!/console\.(log|info|debug)/.test(page), 'file contents are never written to the console');
assert.ok(teacher.includes("import { createExportsTab } from './exports.js';") && teacher.includes("$('tab-exports').onclick") && teacher.includes('exportsTab.view()'), 'the Exports tab is wired in');
assert.ok(read('web/teacher.html').includes('id="tab-exports"'), 'the tab button exists');
assert.ok(read('web/leads_admin.js').includes("'leads-short'") && read('web/leads_admin.js').includes("'leads-sites'"), 'the Leads tab offers the short and per-site files');
console.log('  ok  exports page: pages joined once, filters, byte-order mark, wired into the teacher page');
console.log('test_exports_page.mjs: all passed');
