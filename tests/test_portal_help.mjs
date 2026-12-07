// Static checks for the portal Help page (web/help.html + help.js), the Feedback button (web/common.js), and the Teacher Feedback tab.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

// 1. Text-only DOM construction: no innerHTML, outerHTML, insertAdjacentHTML, document.write, or eval
for (const file of ['web/common.js', 'web/help.js', 'web/student.js', 'web/teacher.js', 'web/google.js']) {
  const text = read(file);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(text), `${file} must never build HTML from text`);
}
say('all portal scripts build elements safely without innerHTML or eval');

// 2. Help page structure and links
const helpHtml = read('web/help.html');
const helpJs = read('web/help.js');
for (const id of ['how-it-works', 'student-help', 'teacher-help', 'feedback-slot']) {
  assert.ok(helpHtml.includes(`id="${id}"`), `help.html needs #${id}`);
}
assert.ok(helpHtml.includes('href="student.html"') && helpHtml.includes('href="teacher.html"'), 'help.html links back to both portals');
assert.ok(helpHtml.includes('href="shared.css"') && helpHtml.includes('src="help.js"'), 'help.html loads shared.css and help.js');
assert.ok(helpJs.includes("feedbackButton({ page: 'help' })"), 'help.js mounts feedbackButton for help');
say('help.html has all sections, portal links, and mounts the Feedback button');

// 3. Student portal: Help link and Feedback button (token view + Google home)
const studentHtml = read('web/student.html');
const studentJs = read('web/student.js');
const googleJs = read('web/google.js');
assert.ok(studentHtml.includes('href="help.html"') && studentHtml.includes('id="student-feedback"'), 'student.html needs Help link and #student-feedback');
assert.ok(studentJs.includes("feedbackButton({ page: 'student' })"), 'student.js mounts feedbackButton');
assert.ok(googleJs.includes("href: 'help.html'") && googleJs.includes("feedbackButton({ page: 'student' })"), 'google.js home header includes Help and Feedback');
say('student portal (both token view and Google home) shows Help and Feedback');

// 4. Teacher portal: Help link, Feedback button, and Feedback tab
const teacherHtml = read('web/teacher.html');
const teacherJs = read('web/teacher.js');
for (const id of ['teacher-feedback', 'tab-feedback', 'feedback-badge']) {
  assert.ok(teacherHtml.includes(`id="${id}"`), `teacher.html needs #${id}`);
}
assert.ok(teacherHtml.includes('href="help.html"'), 'teacher.html needs Help link');
assert.ok(teacherJs.includes("feedbackButton({ page: 'teacher' })"), 'teacher.js mounts feedbackButton');
assert.ok(teacherJs.includes("$('tab-feedback').onclick"), 'teacher.js wires the Feedback tab');
assert.ok(teacherJs.includes('/api/admin/feedback'), 'teacher.js loads and marks portal/app feedback');
say('teacher portal has Help, Feedback button, and Feedback tab');

// 5. Responsive layout rules (375 px phone width without horizontal overflow)
const css = read('web/shared.css');
assert.match(css, /\.tabs\s*\{[^}]*flex-wrap:\s*wrap/, '.tabs wraps on narrow screens');
assert.match(css, /\.topbar \.actions\s*\{[^}]*flex-wrap:\s*wrap/, '.topbar .actions wraps on narrow screens');
assert.match(css, /\.feedback-item/, 'shared.css defines .feedback-item');
say('shared.css supports narrow screens cleanly');

// 6. common.js feedbackButton sends only page and message
const commonJs = read('web/common.js');
assert.ok(commonJs.includes('export function feedbackButton'), 'common.js exports feedbackButton');
assert.ok(commonJs.includes("type: 'textarea'") && commonJs.includes('maxlength: 1000'), 'feedbackButton uses a 1000-char textarea');
assert.ok(commonJs.includes("body: { page, message }"), 'feedbackButton sends only page and message');
say('common.js feedbackButton validated');

console.log('test_portal_help.mjs: all passed');
