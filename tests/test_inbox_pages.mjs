// The teacher's Inbox (web/inbox.js and the Inbox tab on web/teacher.html): what can be checked without a browser.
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
assert.ok(read('web/teacher.js').includes('live: tokens,'), 'the page feeds its projects list to the Inbox');
assert.ok(read('web/teacher.js').includes('`/api/admin/tokens/${t.id}/live/approve`') && read('web/teacher.js').includes('`/api/admin/tokens/${t.id}/live/decline`'), 'the row approves or declines through the teacher routes');
say('a student\u2019s Make live that waits for approval shows in the Inbox as a request');

// 4. The page: the Inbox is the first tab, the old Requests and Feedback tabs stay (S4 B, S8 A)
const html = read('web/teacher.html');
const tabs = [...html.matchAll(/role="tab" id="tab-([a-z]+)"/g)].map((m) => m[1]);
assert.equal(tabs[0], 'inbox', 'the Inbox is the first tab');
assert.equal(tabs[1], 'students', 'Projects follows the Inbox');
assert.ok(tabs.includes('requests') && tabs.includes('feedback'), 'the Requests and Feedback tabs stay');
assert.ok(html.includes('id="inbox-badge"') && html.includes('id="inbox-feedback"'), 'the Inbox tab has the request badge and the feedback number');
const teacher = read('web/teacher.js');
assert.ok(teacher.includes("if (inboxCounts(inboxRows()).all) tab = 'inbox';"), 'the page opens on the Inbox at the first load only when something waits');
for (const reuse of ["return requestRow(s)", "return limitRow(s)", "return resourceRow(s, act)", "return googleTab.row(s)", "return liveRow(s)", "reportRow(s) : feedbackRow(s)"]) {
  assert.ok(teacher.includes(reuse), `the Inbox reuses the existing row: ${reuse}`);
}
assert.ok(read('web/google_admin.js').includes('return { load, view, openRequests, count, waiting, row: requestRow };'), 'the Google tab shares its waiting list and row');
say('the Inbox tab comes first, keeps the old tabs, and reuses each tab’s own row and buttons');

// 5. Replying to a student's feedback (S3 B): a button for student items only, and the student sees the reply
assert.ok(teacher.includes("item.kind === 'student' ? h('button'"), 'only student feedback gets a Reply button');
assert.ok(teacher.includes('`/api/admin/feedback/${item.id}/reply`'), 'the teacher page sends the reply to the reply route');
assert.ok(read('web/feedback.js').includes("x.reply ? h('p', { class: 'fb-reply small' }, h('strong', {}, 'Teacher’s reply: '), x.reply.text) : null"), 'the student sees the reply in their own feedback list');
assert.ok(read('lambda/portal.py').includes('r"/api/admin/feedback/([^/]+)/reply"'), 'portal.py routes the reply');
say('the teacher can reply to a student’s feedback and the student sees it in their list');

// 6. Text only: no HTML is built from text in the new code
for (const file of ['web/inbox.js', 'web/teacher.js', 'web/feedback.js']) {
  const src = read(file);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|eval\(/.test(src), `${file} must not build HTML from text`);
}
say('the Inbox builds its rows with the DOM helper only');

console.log('test_inbox_pages.mjs: all passed');
