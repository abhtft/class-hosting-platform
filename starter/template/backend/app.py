"""Starter backend (Python 3.12) for the class platform. Replace the routes with your own.

The contract: define handler(event, context). `event` is an API Gateway HTTP API (payload v2) event:
  event["rawPath"]                         the path AFTER /api, e.g. "/health" (the site calls /api/health)
  event["rawQueryString"]                  text after "?"
  event["requestContext"]["http"]["method"]
  event["body"], event["isBase64Encoded"]  the request body as a string
Return {"statusCode": ..., "headers": {...}, "body": "<string>"}.

Rules (see AGENTS.md): standard library only (nothing is pip-installed on the platform), at most 27 s per request (27 s while the
class AI is on; longer work is a background job, see run_job below), secrets only in the portal's "Environment variables" (never in code or a .env file inside backend/).

Run it on your computer with `npm run dev` (or `npm run dev -- --backend-only`).
"""
import base64
import json
import time

import class_app  # the route table: @app.get("/notes"), {id} parts, checked bodies, one error shape (see AGENTS.md, "Backend routes")
import class_log  # one JSON line per log message, secrets hidden (see AGENTS.md, "Backend routes")
import class_account  # profile, settings, "download my data", "delete my account" for signed-in visitors (see AGENTS.md, "The app baseline")
import class_moderation  # keep posts kind: word filter, hide, block, approval of a first post on under-18 apps (see AGENTS.md, "Keeping posts kind")
import class_forms  # a safe public form (the Contact page's message form): honeypot, limits, owner-only list (see AGENTS.md, "The app baseline")
import class_auth  # the platform's helper for "Sign in with Google" (see AGENTS.md, "Sign-in"): never write your own login
import class_storage as storage  # the platform's helper for saving data (needs the teacher to switch class storage on)
import feedback  # the app's feedback button route (POST /app-feedback)
import study  # EXAMPLE routes for the AI patterns (answer from books, feedback, an agent): read them, copy what you need, delete what you do not (see PATTERNS.md)
from class_ai import ask  # the platform's helper for the class AI: two lines are all you need


app = class_app.App()  # the route table: one decorator per route, the same error shape everywhere (see AGENTS.md, "Backend routes")


def respond(status, data):
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(data)}


def read_json(event):
    """The request body as a dict ({} when empty or not JSON). Routes on `app` get it checked as req.body instead."""
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    try:
        data = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


@app.get("/health")
def health(req):
    return {"ok": True}


@app.get("/hello")
def hello(req):
    return {"message": f"Hello, {req.query.get('name', 'world')}!"}


@app.post("/echo")
def echo(req):
    return {"youSent": req.body}


@app.post("/ask")
def ask_ai(req):
    prompt = str(req.body.get("prompt", "")).strip()
    if not prompt or len(prompt) > 500:
        raise class_app.HttpError(400, "Send a prompt of 1 to 500 characters.")
    # THE class AI call. `ask` returns the answer text, or raises AiError, which class_app turns into a 503 with a friendly message.
    return {"answer": ask(prompt, system="You are a friendly helper for a school project. Answer in at most three sentences.", max_tokens=200)}


@app.get("/notes")
def list_notes(req):  # the newest 20 notes (ids start with the time, so they come back oldest first)
    return {"notes": [row["value"] for row in storage.items("notes")][-20:]}


@app.post("/notes", schema="note", status=201)  # backend/schemas/note.json: the page checks the same file before sending; a bad body gets 400 with every field's problem
def add_note(req):
    note = {"id": f"{int(time.time() * 1000):013d}", "text": req.body["text"].strip()}
    storage.put("notes", note["id"], note)  # THE storage call: collection, id, any JSON (StorageError becomes a 503 with a friendly message)
    class_log.info("note saved", id=note["id"], request_id=req.request_id)  # one JSON line in the Logs page; never log the text a visitor wrote
    return note


def run_job(job):
    """A BACKGROUND JOB: work that takes longer than a web request (a chain of AI calls, a report). `job` is {"id", "name", "payload"}; whatever
    you return (JSON, at most 100 KB) is the result the page reads. Needs the teacher to switch jobs on; see AGENTS.md ("Work that takes longer")."""
    payload = job["payload"] if isinstance(job["payload"], dict) else {}
    if job["name"] == "count":  # the page starts it with runJob("count", { n: 1000000 }) from src/api.ts
        return {"total": sum(range(int(payload.get("n", 10)) + 1))}
    raise ValueError(f"No job called {job['name']}.")


class_forms.configure(owner_emails=[])  # who may read the messages at /owner: the Google e-mail addresses of the app's owners, in quotes
class_moderation.configure(owner_emails=[], post_collections=[], under_18=False)  # who moderates at /owner/moderation, which collections hold posts
class_account.configure(under_18=False)  # set True when people under 18 may use the app (then keep audience.under18 in src/site.json the same)


def handler(event, context):
    if "job" in event:  # a background job, not a web request
        return run_job(event["job"])
    method = event["requestContext"]["http"]["method"]
    path = event["rawPath"]

    answer = class_auth.handle(event)  # the sign-in routes: /auth/login, /auth/callback, /auth/logout, /auth/me
    if answer:
        return answer
    answer = class_forms.handle(event)  # POST /forms/<name> (the Contact form) and GET /forms/<name>/entries (the owner)
    if answer:
        return answer
    answer = class_moderation.handle(event)  # the owner's moderation routes under /moderation (the page /owner/moderation)
    if answer:
        return answer
    answer = class_account.handle(event)  # the account routes: /account/profile, /account/settings, /account/export, /account/delete, /account/signout-all
    if answer:
        return answer

    if method == "GET" and path == "/private":  # EXAMPLE of a route only a signed-in visitor may use
        try:
            user = class_auth.require_user(event)  # who is signed in; never trust a user id sent by the page
        except class_auth.SignInRequired as stop:
            return stop.response
        return respond(200, {"message": f"Hello, {user['name']}. Only you can see this."})
    # (the same with the route table: @app.get("/private", signed_in=True), then req.user in the function)

    answer = app.handle(event)  # the routes above (@app.get, @app.post ...)
    if answer:
        return answer

    fb = feedback.route(method, path, event, read_json(event))  # app-wide feedback button: POST /app-feedback
    if fb:
        return respond(*fb)

    routed = study.route(method, path, read_json(event))  # the example AI-pattern routes: /study, /feedback, /agent, /agent/approve
    if routed:
        return respond(*routed)

    return respond(404, {"error": "not_found", "message": "No such route."})
