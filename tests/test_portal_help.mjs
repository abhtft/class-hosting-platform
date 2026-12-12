// Static checks for the portal Help page (web/help.html + help.js), the Feedback button (web/common.js), and the Teacher Feedback tab.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

// 1. Text-only DOM construction: no innerHTML, outerHTML, insertAdjacentHTML, document.write, or eval
for (const file of ['web/common.js', 'web/feedback.js', 'web/help.js', 'web/student.js', 'web/teacher.js', 'web/google.js']) {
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
assert.ok(studentJs.includes("feedbackButton({ page: 'student'"), 'student.js mounts feedbackButton');
assert.ok(googleJs.includes("href: 'help.html'") && googleJs.includes("feedbackButton({ page: 'student' })"), 'google.js home header includes Help and Feedback');
say('student portal (both token view and Google home) shows Help and Feedback');

// 4. Teacher portal: Help link, Feedback button, and Feedback tab
const teacherHtml = read('web/teacher.html');
const teacherJs = read('web/teacher.js');
for (const id of ['teacher-feedback', 'tab-feedback', 'feedback-badge']) {
  assert.ok(teacherHtml.includes(`id="${id}"`), `teacher.html needs #${id}`);
}
assert.ok(teacherHtml.includes('href="help.html"'), 'teacher.html needs Help link');
assert.ok(/feedbackButton\(\{\s*page: 'teacher'/.test(teacherJs) && teacherJs.includes("onInbox: () => $('tab-feedback').click()"), 'teacher.js mounts feedbackButton with an Inbox that opens the Feedback tab');
assert.ok(teacherJs.includes("$('tab-feedback').onclick"), 'teacher.js wires the Feedback tab');
assert.ok(teacherJs.includes('/api/admin/feedback'), 'teacher.js loads and marks portal/app feedback');
say('teacher portal has Help, Feedback button, and Feedback tab');

// 5. Responsive layout rules (375 px phone width without horizontal overflow)
const css = read('web/shared.css');
assert.match(css, /\.tabs\s*\{[^}]*flex-wrap:\s*wrap/, '.tabs wraps on narrow screens');
assert.match(css, /\.topbar \.actions\s*\{[^}]*flex-wrap:\s*wrap/, '.topbar .actions wraps on narrow screens');
assert.match(css, /\.feedback-item/, 'shared.css defines .feedback-item');
say('shared.css supports narrow screens cleanly');

// 6. the structured Send feedback form (web/feedback.js), re-exported by common.js so every page keeps its import
const commonJs = read('web/common.js');
const formJs = read('web/feedback.js');
assert.ok(commonJs.includes("export { feedbackButton } from './feedback.js';"), 'common.js re-exports feedbackButton');
for (const text of ['Send feedback', 'Include current screen details', 'Submit feedback', 'Screenshot or image', "'/api/student/feedback/upload'", "'/api/feedback/upload'", "'/api/student/feedback'", "'/api/admin/feedback'"]) {
  assert.ok(formJs.includes(text), `feedback.js has ${text}`);
}
assert.ok(/addEventListener\('paste'/.test(formJs) && /addEventListener\('drop'/.test(formJs) && formJs.includes("type: 'file'"), 'a screenshot can be chosen, dropped or pasted');
assert.match(css, /\.fb-dialog/, 'shared.css styles the feedback form');
assert.match(css, /\.fb-grid \{ grid-template-columns: 1fr; \}/, 'type and area stack on a phone');
say('the Send feedback form has type, area, summary, details, screenshot, screen details and the Inbox');

console.log('test_portal_help.mjs: all passed');
