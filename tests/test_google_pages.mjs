// The portal pages for Google sign-in (web/google.js on the student page, web/google_admin.js on the teacher page): the pieces that can be
// tested without a browser. What a student typed is shown as text only (no innerHTML anywhere), every element the scripts look for exists,
// and the request the form builds holds only what was asked for.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', p), 'utf8');
const say = (m) => console.log(`  ok  ${m}`);

for (const file of ['web/google.js', 'web/google_admin.js', 'web/start_panel.js']) {
  const text = read(file);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(text), `${file} must never build HTML from text`);
}
say('the Google pages build every element as text: no innerHTML, no eval');

const student = read('web/student.html');
for (const id of ['google-signin', 'google-button', 'google-error', 'google-account', 'login']) assert.ok(student.includes(`id="${id}"`), `student.html needs #${id}`);
const teacher = read('web/teacher.html');
for (const id of ['tab-google', 'google-badge']) assert.ok(teacher.includes(`id="${id}"`), `teacher.html needs #${id}`);
assert.ok(read('web/teacher.js').includes("$('tab-google').onclick"), 'the Google tab is wired');
assert.ok(read('web/student.js').includes('initGoogle('), 'the student page starts the Google sign-in');
say('every element the scripts look for exists, and both pages start the new code');

const { requestBody } = await import('../web/google.js');
const { featuresText, featureFields, featuresFromAnswer } = await import('../web/google_admin.js');
const form = (values) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };
assert.deepEqual(requestBody(form({ days: '30', slug: ' Robot-Lab ', note: ' for the fair ' })),
  { kind: 'new_site', days: 30, slug: 'robot-lab', note: 'for the fair', features: {} });
assert.deepEqual(requestBody(form({ days: '14', slug: '', note: '', 'f-backend': 'on', 'f-ai': 'on', runs: '500', usd: '1.5' })).features,
  { backend: { enabled: true, runs_limit: 500, runs_period: 'day' }, ai: { enabled: true, limit_usd: 1.5, period: 'month' } });
// a number typed for a feature that was not ticked is ignored; an empty number is ignored
assert.deepEqual(requestBody(form({ days: '7', mb: '50', usd: '' , 'f-storage': 'on' })).features, { storage: { enabled: true, data_mb: 50 } });
assert.deepEqual(requestBody(form({ days: '7', mb: '50' })).features, {});
say('the request form builds exactly what was asked: only ticked features, numbers only for those');

assert.equal(featuresText({}), 'no extra features');
assert.equal(featuresText({ backend: { enabled: true, runs_limit: 500 }, ai: { enabled: false } }), 'Backend: on, runs limit 500 · AI: off');
say('the teacher sees a request in plain words');
// "Approve with changes" has a choice per feature and a box per asked value, never a JSON box
const asked = { backend: { enabled: true, runs_limit: 500 }, ai: { enabled: false } };
const fields = featureFields(asked);
assert.ok(!fields.some((f) => /json/i.test(f.label)), 'no field asks for JSON');
const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
assert.equal(byName.f_backend.value, 'on');
assert.equal(byName.f_ai.value, 'off');
assert.equal(byName.f_storage.value, 'default', 'a feature the student did not ask for starts at the class default');
assert.equal(byName.v_backend_runs_limit.type, 'number');
assert.equal(byName.v_backend_runs_limit.value, 500);
const answer = Object.fromEntries(fields.map((f) => [f.name, String(f.value)]));
assert.deepEqual(featuresFromAnswer(answer, asked), { backend: { enabled: true, runs_limit: 500 }, ai: { enabled: false } }, 'unchanged answers give back what was asked');
assert.deepEqual(featuresFromAnswer({ ...answer, v_backend_runs_limit: '200', f_ai: 'default', f_storage: 'on' }, asked),
  { backend: { enabled: true, runs_limit: 200 }, storage: { enabled: true } }, 'edited numbers stay numbers, the default sends nothing, a new feature is just switched on');
assert.deepEqual(featuresFromAnswer({ ...answer, f_backend: 'off' }, asked).backend, { enabled: false }, 'off drops the asked values');
say('approve with changes: a choice per feature and a box per value, turned back into the features the server takes');
// the project cards (web/cards.js): filter, order, and the student's order (waiting first)
const { filterProjects, sortProjects, studentCards, waitingIds } = await import('../web/cards.js');
const site = (slug, extra = {}) => ({ slug, student_name: '', status: 'active', created_at: 100, expires_at: 9000, warn_at: 8000, regen: { state: 'none' }, ...extra });
const list = [site('b-lab', { last_deploy_at: 500 }), site('a-lab', { last_deploy_at: 900 }), site('c-lab', { status: 'expired', expires_at: 50 }), site('d-lab', { regen: { state: 'pending' }, expires_at: 7000, warn_at: 6000 })];
assert.deepEqual(sortProjects(list, 'recent').map((t) => t.slug), ['a-lab', 'b-lab', 'c-lab', 'd-lab'], 'recent first, a tie falls back to the name');
assert.deepEqual(sortProjects(list, 'name').map((t) => t.slug), ['a-lab', 'b-lab', 'c-lab', 'd-lab']);
assert.deepEqual(sortProjects(list, 'expiry').map((t) => t.slug), ['c-lab', 'd-lab', 'a-lab', 'b-lab']);
assert.deepEqual(filterProjects(list, { filter: 'active' }).map((t) => t.slug), ['b-lab', 'a-lab', 'd-lab']);
assert.deepEqual(filterProjects(list, { filter: 'ended' }).map((t) => t.slug), ['c-lab']);
assert.deepEqual(filterProjects(list, { filter: 'waiting' }).map((t) => t.slug), ['d-lab']);
const ids = (slugs) => slugs.map((slug) => ({ ...site(slug), id: `id-${slug}` }));
const withIds = ids(['a-lab', 'b-lab']);
const waitingSet = waitingIds([{ token_id: 'id-b-lab' }], [{ token_id: 'id-b-lab' }, null]);
assert.deepEqual([...waitingSet], ['id-b-lab'], 'one id per project, empty rows skipped');
assert.deepEqual(filterProjects(withIds, { filter: 'waiting', waiting: waitingSet }).map((t) => t.slug), ['b-lab'], 'a setting or extras request also counts as waiting');
assert.deepEqual(filterProjects(list, { filter: 'soon', now: 6500 }).map((t) => t.slug), ['d-lab']);
assert.deepEqual(filterProjects(list, { q: ' A-LAB ' }).map((t) => t.slug), ['a-lab']);
assert.equal(list[0].slug, 'b-lab', 'sorting never changes the list it was given');
const cards = studentCards([{ slug: 'old', created_at: 1 }, { slug: 'new', created_at: 5 }],
  [{ id: 'r1', state: 'rejected', created_at: 9 }, { id: 'r2', state: 'pending', created_at: 3 }, { id: 'r3', state: 'approving', created_at: 7 }]);
assert.deepEqual(cards.waiting.map((r) => r.id), ['r3', 'r2'], 'waiting requests first, newest first; decided ones are not cards');
assert.deepEqual(cards.projects.map((s) => s.slug), ['new', 'old']);
say('the project cards: filter (every kind of waiting request), order, and waiting requests on top');

for (const id of ['filter', 'sort', 'search', 'new-token']) assert.ok(teacher.includes(`id="${id}"`), `teacher.html needs #${id}`);
assert.ok(read('web/teacher.js').includes("class: 'pcard new'"), 'the first teacher card makes a new project');
const home = read('web/google.js');
assert.ok(home.includes("'＋ Request a new project'"), 'a student can still ask for a new project');
for (const part of ['/token`', '/token/new`', '/open`', "'Open'", "'Show'", "'Copy'", "'New token'"]) assert.ok(home.includes(part), `the project card needs ${part}`);
for (const gone of ['Pair a computer', 'Your computers', 'Link a token', '/google/pair', '/google/devices']) assert.ok(!home.includes(gone), `the student home no longer has: ${gone}`);
assert.ok(student.includes('id="my-projects"') && read('web/student.js').includes("$('my-projects')"), 'an opened project has a way back');
assert.ok(read('web/index.html').includes('Log in as a student') && read('web/index.html').includes('Log in as a teacher'), 'the first page offers both roles');
say('a project card gives Open and the token, the pairing parts are gone, and the first page offers the two roles');
// the People section (web/people.js): what the teacher reads after adding addresses, and text only
const { addedText, inviteText } = await import('../web/people.js');
const invite = inviteText('Robot Lab', 'https://deploy.example.edu/student.html');
assert.ok(invite.includes('Robot Lab') && invite.includes('https://deploy.example.edu/student.html') && !/md[sp]_/.test(invite), 'the invite names the project and the address and holds no token');
assert.equal(addedText({ added: ['a'], invited: ['b', 'c'], already: [], refused: [] }), '1 added · 2 invited (they join when they first sign in)');
assert.equal(addedText({ added: [], invited: [], already: ['a'], refused: [{ email: 'x', reason: 'The project is full (5 people).' }] }), '1 already there · 1 not added: The project is full (5 people).');
assert.equal(addedText({ added: [], invited: [], already: [], refused: [] }), 'Nothing to add');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|eval\(/.test(read('web/people.js')), 'people.js builds every element as text');
assert.ok(read('web/teacher.js').includes('peopleSection('), 'the project panel shows the people');
say('the People section: the teacher sees what happened to each address, and the names are shown as text');
// the start-here panel on an approved card (web/start_panel.js, beta onboarding): phone or computer, shown until the first publish
const { published, startPlan, doorSteps } = await import('../web/start_panel.js');
const fresh = { id: 'x', status: 'active', last_deploy_at: null, release: { available: true, history: [], candidate: {} } };
assert.equal(published(fresh), false);
assert.equal(published({ ...fresh, last_deploy_at: 5 }), true, 'a live publish counts');
assert.equal(published({ ...fresh, release: { available: true, history: [], candidate: { site: 'v1' } } }), true, 'a preview publish counts');
assert.equal(published({ ...fresh, release: { available: true, history: [{ id: 'a' }], candidate: {} } }), true, 'a Make live counts');
assert.equal(published({ ...fresh, release: { available: false } }), false, 'no preview on this platform and no deploy: not published');
assert.deepEqual(startPlan(fresh), { kind: 'open', door: '', preview: true, connector: false }, 'a new project shows the open panel and asks phone or computer');
assert.equal(startPlan({ ...fresh, last_deploy_at: 5 }).kind, 'folded', 'after the first publish it folds to one line');
assert.equal(startPlan({ ...fresh, status: 'revoked' }).kind, 'none');
assert.equal(startPlan({ ...fresh, archived: true }).kind, 'none');
assert.equal(startPlan(fresh, { door: 'tablet' }).door, '', 'an unknown remembered door asks again');
const phoneOff = doorSteps(startPlan(fresh, { door: 'phone', connector: false }), 'https://deploy.example.edu');
assert.equal(phoneOff.ready, false, 'with the connector off the phone door says so and points to a computer');
assert.match(phoneOff.steps[0], /not switched on/);
const phone = doorSteps(startPlan(fresh, { door: 'phone', connector: true }), 'https://deploy.example.edu/');
assert.equal(phone.address, 'https://deploy.example.edu/mcp');
assert.ok(phone.steps.some((t) => /Never paste it into a chat/.test(t)), 'the token goes on the portal page, never in a chat');
assert.match(phone.steps.at(-1), /Make live/, 'with a preview, the person makes the site live');
const computer = doorSteps(startPlan(fresh, { door: 'computer' }), 'https://deploy.example.edu');
assert.ok(computer.steps.some((t) => t.includes('`npm run login`')) && computer.steps.some((t) => t.includes('`npm run deploy`')));
assert.ok(!computer.steps.some((t) => /--google/.test(t)), 'no step sends the person to pairing, which the page no longer takes');
assert.ok(!/github/i.test(computer.steps.join(' ')), 'the computer door needs no GitHub');
const noPreview = doorSteps(startPlan({ ...fresh, release: { available: false } }, { door: 'computer' }), 'https://x.example');
assert.ok(!/Make live/.test(noPreview.steps.at(-1)), 'without a preview there is no Make live step');
for (const d of [phone, computer, phoneOff]) assert.ok(!/md[sp]_/.test(JSON.stringify(d)), 'no token in any step');
assert.ok(home.includes('startPanel(s, { connector })'), 'the project card shows the panel');
say('the start-here panel: phone or computer, the connector only when it answers, Make live with a preview, folded after the first publish');
const { requestFeatures } = await import('../web/google.js');
assert.ok(!requestFeatures(null).some(([n]) => n === 'playground'), 'no class GitHub App: no Playground box');
assert.ok(!requestFeatures({ available: false }).some(([n]) => n === 'playground'));
assert.ok(requestFeatures({ available: true }).some(([n]) => n === 'playground'), 'with the App stored, the Playground stays an option');
assert.equal(requestFeatures(null).length, 6);
say('the request form offers the Playground only once the class GitHub App is stored');
const startHere = read('web/github.js');
assert.ok(startHere.indexOf("'Download the starter kit and build with your AI editor'") < startHere.indexOf("'Other ways'"), 'the starter kit comes first, the rest under Other ways');
assert.ok(!/'[ABC]\. /.test(startHere), 'no more three equal paths');
say('Start here: one recommended path, the editor command and GitHub under Other ways');
console.log('test_google_pages.mjs: passed');
