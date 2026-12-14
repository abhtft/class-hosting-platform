// Starter backend (Node 22) for the class platform. Replace the routes with your own.
//
// The contract: export `handler(event, context)`. `event` is an API Gateway HTTP API (payload v2) event:
//   event.rawPath                  the path AFTER /api, e.g. "/health" (the site calls /api/health)
//   event.rawQueryString           text after "?"
//   event.requestContext.http.method
//   event.body, event.isBase64Encoded
// Return { statusCode, headers, body } where body is a string.
//
// Rules (see AGENTS.md): Node 22 built-ins only (nothing is npm-installed on the platform; bundle a package into one file if you
// really need it), at most 10 s per request (25 s while the class AI is on; longer work is a background job, see runJob below), secrets only in the portal's "Environment variables"
// (never in code or a .env file inside backend/).
//
// Run it on your computer with `npm run dev` (or `npm run dev -- --backend-only`).
import { ask } from './class_ai.mjs'; // the platform's helper for the class AI: two lines are all you need
import * as storage from './class_storage.mjs'; // the platform's helper for saving data (needs the teacher to switch class storage on)
import * as classAccount from './class_account.mjs'; // profile, settings, "download my data", "delete my account" for signed-in visitors (see AGENTS.md, "The app baseline")
import { App, HttpError } from './class_app.mjs'; // the route table: app.get('/notes'), {id} parts, checked bodies, one error shape (see AGENTS.md, "Backend routes")
import * as log from './class_log.mjs'; // one JSON line per log message, secrets hidden (see AGENTS.md, "Backend routes")
import * as classModeration from './class_moderation.mjs'; // keep posts kind: word filter, hide, block, approval of a first post on under-18 apps (see AGENTS.md, "Keeping posts kind")
import * as classForms from './class_forms.mjs'; // a safe public form (the Contact page's message form): honeypot, limits, owner-only list (see AGENTS.md, "The app baseline")
import * as classAuth from './class_auth.mjs'; // the platform's helper for "Sign in with Google" (see AGENTS.md, "Sign-in"): never write your own login
import * as feedback from './feedback.mjs'; // the app's feedback button route (POST /app-feedback)
import * as study from './study.mjs'; // EXAMPLE routes for the AI patterns (answer from books, feedback, an agent): read them, copy what you need, delete what you do not (see PATTERNS.md)

classForms.configure({ ownerEmails: [] }); // who may read the messages at /owner: the Google e-mail addresses of the app's owners, in quotes
classModeration.configure({ ownerEmails: [], postCollections: [], under18: false }); // who moderates at /owner/moderation, which collections hold posts
classAccount.configure({ under18: false }); // set true when people under 18 may use the app (then keep audience.under18 in src/site.json the same)

const json = (statusCode, data) => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

/** The request body as an object ({} when empty or not JSON). Routes on `app` get it checked as req.body instead. */
function readJson(event) {
  let raw = event.body || '';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try {
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

const app = new App(); // the route table: one line per route, the same error shape everywhere (see AGENTS.md, "Backend routes")

app.get('/health', () => ({ ok: true }));

app.get('/hello', (req) => ({ message: `Hello, ${req.query.name || 'world'}!` }));

app.post('/echo', (req) => ({ youSent: req.body }));

app.post('/ask', async (req) => {
  const prompt = String(req.body.prompt ?? '').trim();
  if (!prompt || prompt.length > 500) throw new HttpError(400, 'Send a prompt of 1 to 500 characters.');
  // THE class AI call. `ask` returns the answer text, or throws AiError, which class_app turns into a 503 with a friendly message.
  return { answer: await ask(prompt, { system: 'You are a friendly helper for a school project. Answer in at most three sentences.', maxTokens: 200 }) };
});

// the newest 20 notes (ids start with the time, so they come back oldest first)
app.get('/notes', async () => ({ notes: (await storage.items('notes')).map((row) => row.value).slice(-20) }));

// backend/schemas/note.json: the page checks the same file before sending; a bad body gets 400 with every field's problem
app.post('/notes', { schema: 'note', status: 201 }, async (req) => {
  const note = { id: String(Date.now()).padStart(13, '0'), text: req.body.text.trim() };
  await storage.put('notes', note.id, note); // THE storage call: collection, id, any JSON (StorageError becomes a 503 with a friendly message)
  log.info('note saved', { id: note.id, request_id: req.requestId }); // one JSON line in the Logs page; never log the text a visitor wrote
  return note;
});

/** A BACKGROUND JOB: work that takes longer than a web request (a chain of AI calls, a report). `job` is { id, name, payload }; whatever you return
 *  (JSON, at most 100 KB) is the result the page reads. Needs the teacher to switch jobs on; see AGENTS.md ("Work that takes longer"). */
async function runJob(job) {
  const payload = job.payload && typeof job.payload === 'object' && !Array.isArray(job.payload) ? job.payload : {};
  if (job.name === 'count') { // the page starts it with runJob('count', { n: 1000000 }) from src/api.ts
    let total = 0;
    for (let i = 0; i <= Number(payload.n ?? 10); i++) total += i;
    return { total };
  }
  throw new Error(`No job called ${job.name}.`);
}

export const handler = async (event) => {
  if (event.job) return runJob(event.job); // a background job, not a web request
  const { method } = event.requestContext.http;
  const path = event.rawPath;

  const answer = await classAuth.handle(event); // the sign-in routes: /auth/login, /auth/callback, /auth/logout, /auth/me
  if (answer) return answer;
  const form = await classForms.handle(event); // POST /forms/<name> (the Contact form) and GET /forms/<name>/entries (the owner)
  if (form) return form;
  const moderated = await classModeration.handle(event); // the owner's moderation routes under /moderation (the page /owner/moderation)
  if (moderated) return moderated;
  const account = await classAccount.handle(event); // the account routes: /account/profile, /account/settings, /account/export, /account/delete, /account/signout-all
  if (account) return account;

  if (method === 'GET' && path === '/private') { // EXAMPLE of a route only a signed-in visitor may use
    const user = classAuth.currentUser(event); // who is signed in; never trust a user id sent by the page
    if (!user) return new classAuth.SignInRequired().response;
    return json(200, { message: `Hello, ${user.name}. Only you can see this.` });
  }
  // (the same with the route table: app.get('/private', { signedIn: true }, (req) => ...), then req.user in the function)

  const mine = await app.handle(event); // the routes above (app.get, app.post ...)
  if (mine) return mine;

  const fb = await feedback.route(method, path, event, readJson(event)); // app-wide feedback button: POST /app-feedback
  if (fb) return json(...fb);

  const routed = await study.route(method, path, readJson(event)); // the example AI-pattern routes: /study, /feedback, /agent, /agent/approve
  if (routed) return json(...routed);

  return json(404, { error: 'not_found', message: 'No such route.' });
};
