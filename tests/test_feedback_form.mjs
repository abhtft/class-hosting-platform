// The Send feedback form's logic (web/feedback.js): which screen is current, the screen details, image checks and the request body.
import assert from 'node:assert/strict';
import { AREAS, IMAGE_TYPES, MAX_IMAGE_BYTES, TYPES, currentArea, feedbackBody, imageProblem, screenDetails } from '../web/feedback.js';

const say = (m) => console.log(`  ok  ${m}`);

assert.deepEqual(TYPES.map(([k]) => k), ['bug', 'idea', 'ux', 'other'], 'Bug first: it is the default');
assert.deepEqual(IMAGE_TYPES, ['image/png', 'image/jpeg', 'image/webp']);
assert.equal(MAX_IMAGE_BYTES, 5 * 1024 * 1024);
for (const page of ['student', 'teacher', 'help']) assert.equal(AREAS[page].at(-1)[0], 'other', `${page} areas end with Other`);
assert.equal(AREAS.student[0][1], 'Overview');
say('types Bug, Idea, UX, Other (Bug default); PNG, JPEG, WebP up to 5 MB; every page lists its screens plus Other');

// a fake page: elements with a box on screen
const el = (top, bottom, hidden = false) => ({ classList: { contains: (c) => c === 'hidden' && hidden }, getBoundingClientRect: () => ({ top, bottom }) });
const doc = (els, tab) => ({ getElementById: (id) => els[id] || null, querySelector: () => (tab ? { id: `tab-${tab}` } : null) });
const win = (scrollY, innerHeight = 900) => ({ scrollY, innerHeight, innerWidth: 1920 });
assert.equal(currentArea('teacher', doc({}, 'leads'), win(0)), 'leads', 'teacher: the selected tab');
assert.equal(currentArea('teacher', doc({}, 'nope'), win(0)), 'students', 'an unknown tab falls back to the first area');
assert.equal(currentArea('student', doc({ status: el(90, 250), deploy: el(380, 900) }), win(0)), 'status', 'at the top: the first section shown (Overview)');
assert.equal(currentArea('student', doc({ status: el(-600, -400), deploy: el(-100, 700), domain: el(700, 1200) }), win(800)), 'deploy', 'scrolled: the section filling most of the window');
assert.equal(currentArea('student', doc({ status: el(0, 0), 'google-account': el(80, 600) }), win(0)), 'google-account', 'a hidden section is skipped');
assert.equal(currentArea('student', doc({ status: el(10, 100, true) }), win(0)), 'status', 'nothing visible: the first area');
assert.equal(currentArea('help', doc({ 'teacher-help': el(-50, 800), 'student-help': el(-900, -60) }), win(1500)), 'teacher-help');
say('the Area defaults to the screen in view: the teacher tab, or the student or help section');

assert.deepEqual(screenDetails({ page: 'student', area: 'deploy', project: 'mia', win: { innerWidth: 1920, innerHeight: 945 } }),
  { screen: 'student#deploy', project: 'mia', viewport: '1920x945' });
assert.deepEqual(screenDetails({ page: 'help', area: '', project: '', win: {} }), { screen: 'help#other' }, 'no project, no window size: left out');
say('screen details are project, screen and window size (as 1920x945)');

const file = (type, size) => ({ type, size });
assert.equal(imageProblem(file('image/png', 1000)), '');
assert.equal(imageProblem(file('image/webp', MAX_IMAGE_BYTES)), '');
assert.match(imageProblem(file('image/gif', 10)), /PNG, JPEG or WebP/);
assert.match(imageProblem(file('image/jpeg', MAX_IMAGE_BYTES + 1)), /5 MB/);
assert.match(imageProblem(file('image/png', 0)), /empty/);
assert.ok(imageProblem(null));
say('images: only PNG, JPEG or WebP, not empty, at most 5 MB, checked before upload');

const ctx = { screen: 'teacher#leads', viewport: '1280x800' };
assert.deepEqual(feedbackBody({ page: 'teacher', type: 'bug', area: 'leads', summary: '  Chart empty ', details: ' none \n', includeContext: true, context: ctx, image: 'feedback/202612/' + 'a'.repeat(32) + '.png' }),
  { page: 'teacher', type: 'bug', area: 'Leads', summary: 'Chart empty', details: 'none', context: ctx, image: 'feedback/202612/' + 'a'.repeat(32) + '.png' });
assert.deepEqual(feedbackBody({ page: 'student', type: 'idea', area: 'status', summary: 'Dark mode', details: '', includeContext: false, context: ctx, image: null }),
  { page: 'student', type: 'idea', area: 'Overview', summary: 'Dark mode', details: '' }, 'unticked: no screen details; no image key');
say('the request carries the area name, trimmed text, screen details only when ticked, and the uploaded image key');

console.log('test_feedback_form.mjs: all passed');
