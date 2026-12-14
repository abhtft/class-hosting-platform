// The teacher's student view on the portal pages (docs/archive/notes/TEACHER-STUDENT-VIEW-PLAN.md): what can be checked without a browser.
// The session must never be put in a URL, must only travel to this origin, and the preview page must hide the sign-in and Google parts.
// The live behaviour (popup, handoff, upload) is checked by hand on the test bed, see docs/RUNBOOK.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

const teacherHtml = read('web/teacher.html');
const teacher = read('web/teacher.js');
const studentHtml = read('web/student.html');
const student = read('web/student.js');
const css = read('web/shared.css');

// 1. The teacher page has the buttons (on each card and in the project panel) and the handoff; the old Student view tab is gone
assert.ok(!teacherHtml.includes('id="tab-preview"') && !teacher.includes("'tab-preview'"), 'the Student view tab is removed: every card has its own button');
assert.ok((teacher.match(/studentViewButton\(t\)/g) || []).length >= 2, 'the Student view button is on the project card and in the project panel');
assert.ok(teacher.includes('`/api/admin/tokens/${t.id}/student-session`'), 'the teacher asks the server for a student session for one project');
assert.ok(teacher.includes("window.open('about:blank', '_blank')"), 'the tab is opened inside the click, so the popup is not blocked');
assert.ok(teacher.includes('Allow pop-ups for this site to open the student view.'), 'a blocked popup gets a clear message');
assert.ok(teacher.includes("event.origin !== location.origin || event.data?.type !== 'student-preview-ready'"), 'the teacher answers only its own origin');
assert.ok(teacher.includes("found.win.postMessage({ type: 'student-preview-session', session: found.session, token: found.token }, location.origin)"), 'the session goes only to this origin');
assert.ok(teacher.includes("disabled: revoked"), 'a revoked project shows the button disabled');
say('the teacher page opens the student view in a new tab, hands the session over by message, and disables it for revoked projects');

// 2. The session never goes in a URL or in the page text
assert.ok(!/student\.html\?[^'`"]*session/.test(teacher), 'no session in a URL from the teacher page');
assert.ok(!/location\.search[^;]*session|searchParams[^;]*session/.test(student), 'the student page never reads the session from the URL');
assert.ok(student.includes("new URLSearchParams(location.search).has('preview')"), 'the preview is only a flag in the URL, the session is not');
say('the session is never in a URL: the new tab receives it by message');

// 3. The student page accepts the handoff only from the teacher's tab and this origin
assert.ok(student.includes("event.origin !== location.origin || event.source !== window.opener || event.data?.type !== 'student-preview-session'"), 'the student page trusts only its opener on this origin');
assert.ok(student.includes("window.opener.postMessage({ type: 'student-preview-ready' }, location.origin)"), 'the student page says it is ready to its opener only');
assert.ok(studentHtml.includes('id="preview-banner"'), 'student.html needs the preview banner');
assert.ok(student.includes("`Teacher preview of ${token.student_name || token.slug}. Changes here change the real project.`"), 'the banner says the changes are real');
assert.ok(student.includes("t.can_request_regen && !previewMode ?"), 'the teacher preview does not show Ask for more time');
assert.ok(student.includes("if (previewMode && !(await ask({ title: 'Publish to the live site?'"), 'a preview upload asks first');
const [previewBoot, normalBoot] = student.slice(student.indexOf('if (previewMode) {')).split('} else {');
assert.ok(!previewBoot.includes('initGoogle('), 'the Google part is not started in the preview');
assert.ok(normalBoot.includes('initGoogle('), 'the normal student page still starts the Google part');
assert.ok(student.includes("$('logout').textContent = 'End preview'"), 'Sign out becomes End preview in the preview');
assert.ok(css.includes('.preview-mode #login-form'), 'the preview hides the sign-in form');
say('the preview page: banner, handoff from the teacher only, no regeneration, confirmed uploads, no Google part, End preview');

// 4. Nothing builds HTML from text in the changed files
for (const [file, text] of [['web/teacher.js', teacher], ['web/student.js', student]]) {
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(text), `${file} must never build HTML from text`);
}
say('the changed scripts build every element as text: no innerHTML, no eval');

// 5. Every element the new code looks up exists
for (const id of ['tab-students', 'panel', 'tab-requests']) assert.ok(teacherHtml.includes(`id="${id}"`), `teacher.html needs #${id}`);
for (const id of ['preview-banner', 'status', 'logout', 'login-error', 'login-form', 'google-signin', 'title']) assert.ok(studentHtml.includes(`id="${id}"`), `student.html needs #${id}`);
say('every element the student view code looks up exists');

console.log('test_student_view_pages.mjs: all passed');
