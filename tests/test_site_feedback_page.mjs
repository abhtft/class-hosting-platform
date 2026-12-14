// web/site_feedback.js: the CSV the teacher and the student download (formula-safe, Hindi-safe) and the inbox filters.
import assert from 'node:assert/strict';

const { csvCell, feedbackCsv, filterFeedback, TYPE_LABEL } = await import('../web/site_feedback.js');

assert.equal(csvCell('plain'), '"plain"');
assert.equal(csvCell('say "hi"'), '"say ""hi"""');
for (const risky of ['=HYPERLINK("x")', '+1', '-2', '@SUM(A1)', '\tx']) assert.ok(csvCell(risky).startsWith('"\''), `defused: ${risky}`);
assert.equal(csvCell(null), '""');

const items = [
  { id: 'a', slug: 'basera', student_name: 'Ravi', type: 'bug', area: 'This page (/search)', summary: 'खोज बटन काम नहीं करता', details: 'line 1\nline 2', context: { path: '/search', viewport: '390x844', lang: 'hi-IN', kit: '2.21.0' }, created_at: 1_800_000_000, done: false },
  { id: 'b', slug: 'spiti', student_name: 'Asha', type: 'idea', area: 'The whole site', summary: 'Add a map', details: '', context: null, created_at: 1_800_000_100, done: true },
  { id: 'c', slug: 'spiti', student_name: 'Asha', type: 'ux', area: 'Home', summary: '=cmd|calc', details: 'colours', created_at: 1_800_000_200, done: false },
];
const csv = feedbackCsv(items);
const lines = csv.trim().split('\r\n');
assert.equal(lines[0], '"created_at","site","student","type","area","summary","details","page","window","language","kit","status"');
assert.ok(csv.includes('"खोज बटन काम नहीं करता"'), 'Hindi text is kept as it is');
assert.ok(csv.includes('"line 1\nline 2"'), 'a line break stays inside its quoted cell');
assert.ok(csv.includes(`"'=cmd|calc"`), 'a formula-looking summary is defused');
assert.ok(lines[1].startsWith('"2027-01-15T08:00:00Z","basera","Ravi","Problem"'), lines[1]);
assert.ok(lines.at(-1).endsWith('"open"') && csv.includes('"done"'));
assert.equal(TYPE_LABEL.ux, 'Design');

assert.deepEqual(filterFeedback(items).map((i) => i.id), ['a', 'c'], 'open by default');
assert.deepEqual(filterFeedback(items, { state: 'all' }).map((i) => i.id), ['a', 'b', 'c']);
assert.deepEqual(filterFeedback(items, { state: 'done' }).map((i) => i.id), ['b']);
assert.deepEqual(filterFeedback(items, { state: 'all', slug: 'spiti', type: 'idea' }).map((i) => i.id), ['b']);
assert.deepEqual(filterFeedback(items, { state: 'all', q: 'COLOURS' }).map((i) => i.id), ['c'], 'search ignores case and reads details');
assert.deepEqual(filterFeedback(items, { state: 'all', q: '/search' }).map((i) => i.id), ['a'], 'search reads the area');

console.log('test_site_feedback_page.mjs: all passed');
