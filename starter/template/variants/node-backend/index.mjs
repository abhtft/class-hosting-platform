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
import { AiError, ask } from './class_ai.mjs'; // the platform's helper for the class AI: two lines are all you need
import * as storage from './class_storage.mjs'; // the platform's helper for saving data (needs the teacher to switch class storage on)
import * as classAccount from './class_account.mjs'; // profile, settings, "download my data", "delete my account" for signed-in visitors (see AGENTS.md, "The app baseline")
import * as classSchema from './class_schema.mjs'; // one description of each kind of data (backend/schemas/*.json), the same rules the page checks (see AGENTS.md, "Data shapes")
import * as classForms from './class_forms.mjs'; // a safe public form (the Contact page's message form): honeypot, limits, owner-only list (see AGENTS.md, "The app baseline")
import * as classAuth from './class_auth.mjs'; // the platform's helper for "Sign in with Google" (see AGENTS.md, "Sign-in"): never write your own login
import * as feedback from './feedback.mjs'; // the app's feedback button route (POST /app-feedback)
import * as study from './study.mjs'; // EXAMPLE routes for the AI patterns (answer from books, feedback, an agent): read them, copy what you need, delete what you do not (see PATTERNS.md)

classForms.configure({ ownerEmails: [] }); // who may read the messages at /owner: the Google e-mail addresses of the app's owners, in quotes
classAccount.configure({ under18: false }); // set true when people under 18 may use the app (then keep audience.under18 in src/site.json the same)

const json = (statusCode, data) => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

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
  const account = await classAccount.handle(event); // the account routes: /account/profile, /account/settings, /account/export, /account/delete, /account/signout-all
  if (account) return account;

  if (method === 'GET' && path === '/private') { // EXAMPLE of a route only a signed-in visitor may use
    const user = classAuth.currentUser(event); // who is signed in; never trust a user id sent by the page
    if (!user) return new classAuth.SignInRequired().response;
    return json(200, { message: `Hello, ${user.name}. Only you can see this.` });
  }

  if (method === 'GET' && path === '/health') return json(200, { ok: true });

  if (method === 'GET' && path === '/hello') {
    const name = new URLSearchParams(event.rawQueryString || '').get('name') || 'world';
    return json(200, { message: `Hello, ${name}!` });
  }

  if (method === 'POST' && path === '/echo') return json(200, { youSent: readJson(event) });

  if (method === 'POST' && path === '/ask') {
    const prompt = String(readJson(event).prompt ?? '').trim();
    if (!prompt || prompt.length > 500) return json(400, { error: 'bad_request', message: 'Send a prompt of 1 to 500 characters.' });
    try {
      // THE class AI call. `ask` returns the answer text, or throws AiError with a friendly message.
      const answer = await ask(prompt, { system: 'You are a friendly helper for a school project. Answer in at most three sentences.', maxTokens: 200 });
      return json(200, { answer });
    } catch (error) {
      if (error instanceof AiError) return json(503, { error: error.kind, message: error.message });
      throw error;
    }
  }

  if (path === '/notes' && (method === 'GET' || method === 'POST')) {
    try {
      if (method === 'GET') return json(200, { notes: (await storage.items('notes')).map((row) => row.value).slice(-20) }); // ids start with the time: oldest first
      const body = readJson(event);
      const problems = classSchema.validate('note', body); // backend/schemas/note.json: the page checks the same file before sending
      if (Object.keys(problems).length) return classSchema.problemResponse(problems); // 400 with every field's problem, in words the page can show
      const note = { id: String(Date.now()).padStart(13, '0'), text: body.text.trim() };
      await storage.put('notes', note.id, note); // THE storage call: collection, id, any JSON
      return json(201, note);
    } catch (error) {
      if (error instanceof storage.StorageError) return json(503, { error: error.kind, message: error.message }); // not switched on, full, allowance used...
      throw error;
    }
  }

  const fb = await feedback.route(method, path, event, readJson(event)); // app-wide feedback button: POST /app-feedback
  if (fb) return json(...fb);

  const routed = await study.route(method, path, readJson(event)); // the example AI-pattern routes: /study, /feedback, /agent, /agent/approve
  if (routed) return json(...routed);

  return json(404, { error: 'not_found', message: 'No such route.' });
};
