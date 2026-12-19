// The owner's Inbox (web/inbox.js, shared with the new portal's Inbox screen): what can be checked without a browser.
// The merge, the order, the filter and the counts are pure functions; the page wiring is checked by reading the files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INBOX_KINDS, filterInbox, inboxCounts, inboxItems } from '../web/inbox.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

// A sample class: one of each kind waiting, plus items that are already answered and must not show.
const sample = {
  regen: [
    { id: 't1', slug: 'asha', student_name: 'Asha', regen: { state: 'pending', requested_at: 500, note: 'exam week' } },
    { id: 't2', slug: 'ben', student_name: 'Ben', regen: { state: 'none' } },
  ],
  limits: [{ token_id: 't3', slug: 'chen', student_name: 'Chen', label: 'AI cap', kind: 'number', request: { id: 'l1', value: 5, created_at: 300 } }],
  extras: [{ id: 'x1', token_id: 't4', slug: 'dev', student_name: '', created_at: 400, items: [] }],
  access: [
    { id: 'a1', kind: 'new_site', state: 'pending', requester: { name: 'Esha' }, requested: { days: 30 }, created_at: 100 },
    { id: 'a2', kind: 'join_project', state: 'accepted', requester: { name: 'Fay' }, requested: { project: 'robots' }, created_at: 50 },
  ],
  feedback: [
    { id: 'f1', kind: 'student', slug: 'gita', student_name: 'Gita', summary: 'Button is hidden', created_at: 200, done: false },
    { id: 'f2', kind: 'portal', sender: 'visitor', summary: 'Nice', created_at: 10, done: true },
  ],
};

// 1. The merge: answered items are left out, the rest is one list, oldest first (S5 A, S7 A)
const rows = inboxItems(sample);
assert.deepEqual(rows.map((r) => r.key), ['project:a1', 'feedback:f1', 'setting:l1', 'extras:x1', 'time:t1']);
assert.deepEqual(rows.map((r) => r.kind), ['project', 'feedback', 'setting', 'extras', 'time']);
assert.equal(rows[0].who, 'Esha');
assert.equal(rows[3].who, 'dev', 'a student without a name shows the site name');
assert.equal(rows[4].source, sample.regen[0], 'each row keeps its original item, so the page draws the same row and buttons');
assert.deepEqual(inboxItems({}), [], 'nothing loaded is an empty Inbox');
assert.deepEqual(inboxItems({ regen: [null], limits: [{}], access: [{}], feedback: [null] }), [], 'broken or partial items are skipped');
say('the Inbox merges the five lists, leaves answered items out, and puts the oldest first');

// 2. Same time: the order is still stable
const tie = inboxItems({ extras: [{ id: 'b', created_at: 1 }, { id: 'a', created_at: 1 }] });
assert.deepEqual(tie.map((r) => r.key), ['extras:a', 'extras:b']);
say('items sent at the same second keep a stable order');

// 3. The filter chips and the counts: the badge counts requests only, feedback has its own number (S6 A)
assert.deepEqual(INBOX_KINDS.map((k) => k.label), ['More time', 'Settings', 'Extras', 'New projects', 'Make live', 'Feedback']);
assert.equal(filterInbox(rows, 'all').length, 5);
assert.equal(filterInbox(rows).length, 5);
assert.deepEqual(filterInbox(rows, 'feedback').map((r) => r.key), ['feedback:f1']);
assert.deepEqual(filterInbox(rows, 'time').map((r) => r.key), ['time:t1']);
const counts = inboxCounts(rows);
assert.equal(counts.requests, 4);
assert.equal(counts.feedback, 1);
assert.equal(counts.all, 5);
assert.deepEqual(counts.byKind, { time: 1, setting: 1, extras: 1, project: 1, live: 0, feedback: 1 });
assert.deepEqual(inboxCounts([]), { requests: 0, feedback: 0, all: 0, byKind: { time: 0, setting: 0, extras: 0, project: 0, live: 0, feedback: 0 } });
say('the chips filter by kind; the badge counts requests only and feedback is a separate number');

// 3b. A student's Make live waiting for the teacher (dev and prod plan step 4): one row per project with a request, counted as a request
const live = inboxItems({ live: [{ id: 'p1', slug: 'zz-shop', student_name: 'Shop', release: { request: { at: 7, parts: ['site'] } } }, { id: 'p2', slug: 'zz-calm', release: { request: null } }, { id: 'p3', slug: 'zz-old' }] });
assert.deepEqual(live.map((r) => [r.key, r.kind, r.who, r.what, r.at]), [['live:p1', 'live', 'Shop', 'Make live', 7]]);
assert.equal(inboxCounts(live).requests, 1, 'a waiting Make live counts on the badge');
const inboxLib = read('portal/src/lib/inbox.ts');
assert.ok(read('portal/src/lib/teacher-data.ts').includes('live: d.tokens'), 'the owner portal feeds its projects list to the Inbox');
assert.ok(inboxLib.includes('`/api/admin/tokens/${id}/live/approve`') && inboxLib.includes('`/api/admin/tokens/${id}/live/decline`'), 'the row approves or declines through the owner routes');
say('a student\u2019s Make live that waits for approval shows in the Inbox as a request');

// 4. The new portal's Inbox (the classic teacher page is gone): each row answers with the same routes the classic rows used
const rowsTsx = read('portal/src/pages/teacher/inbox/InboxRows.tsx');
for (const route of ['/access-requests/${id}/decide', '/feedback/${id}/done', '/feedback/${id}/status']) assert.ok(inboxLib.includes(route), `the Inbox answers through ${route}`);
assert.ok(rowsTsx.includes("actions.includes('reply')"), 'a row shows Reply when it can be answered');
say('the Inbox answers each kind with the same routes as before');

// 5. Replying to a student's feedback (S3 B): a button for student items only, and the student sees the reply
assert.ok(inboxLib.includes("s.kind === 'student' ? ['reply', 'done'] : ['done']"), 'only student feedback gets a Reply button');
assert.ok(inboxLib.includes('`/api/admin/feedback/${id}/reply`'), 'the owner portal sends the reply to the reply route');
assert.ok(read('portal/src/components/shell/FeedbackDialog.tsx').includes('x.reply.text'), 'the user sees the reply in their own feedback list');
assert.ok(read('lambda/portal.py').includes('r"/api/admin/feedback/([^/]+)/reply"'), 'portal.py routes the reply');
say('the owner can reply to a user’s feedback and the user sees it in their list');

// 6. Text only: no HTML is built from text in the new code
for (const file of ['web/inbox.js', 'web/feedback.js']) {
  const src = read(file);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|eval\(/.test(src), `${file} must not build HTML from text`);
}
say('the Inbox builds its rows with the DOM helper only');

console.log('test_inbox_pages.mjs: all passed');
