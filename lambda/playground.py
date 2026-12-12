"""Playground: one click from an approved project to a ready GitHub repo (docs/PLAYGROUND.md, plan in docs/future/PLAYGROUND_PLAN.md).

An add-on. Nothing here changes how a token, the kit or the kit's own GitHub workflow work; a project without the Playground is untouched.

What it does:
  * The teacher switches the Playground on for a project (or grants it with a student's request: feature "playground").
  * A student connects their GitHub account once (the platform's GitHub App sign-in; only the login and the numeric id are kept).
  * The student presses Playground: the platform makes a private repo in the class org named after the site, puts the teacher's current kit
    in it (one commit), BINDS the repo to the project, and invites every person on the project who has connected GitHub (write, not admin).
  * The repo's own workflow (.github/workflows/playground-deploy.yml, written only into Playground repos) asks GitHub for a short-lived
    OIDC token, trades it here for a short-lived deploy token (mdg_...), and runs the kit's unchanged portal-deploy.mjs with it.
    No token is ever stored in GitHub.

Records in the one tokens table:
  site item  playground: {enabled, state, step, repo_id, full_name, html_url, branch, error, created_at, updated_at, people: {login: invited|in}}
             states: off -> creating -> ready | failed;  ready -> archived | released;  any -> (deleted: the field is reset, enabled stays)
  usr#<sub>  github_login, github_id, github_at  (the student's connected GitHub account)
  ghstate#<state>  a GitHub sign-in in progress: the account, short-lived
  ghrepo#<repo id> which site a repo deploys to (the numeric id survives a rename; a re-created name gets a new id, so it cannot be hijacked)
  ghc#<cid>  a deploy token made from a GitHub OIDC token: only its hash, the site, the repo, the end time
  ghlock#<site id>  one creation at a time per project (short-lived)
  ghrate#<hour>  repos made in this clock hour, for the class-wide cap
"""
import base64
import io
import json
import re
import secrets
import urllib.request
import zipfile

import github_app
import identity
import platform_settings
import portal
from github_app import GitHubError
from portal import PortalError, db

REPOS_PER_HOUR = platform_settings.value("playground.reposPerHour")
DEPLOY_MINUTES = platform_settings.value("playground.deployTokenMinutes")
REPO_PREFIX = platform_settings.value("playground.repoPrefix")
AUTO_ON = platform_settings.value("playground.autoOn") == "true"
EDITORS_SHOWN = platform_settings.value("playground.editors")
SIGN_IN_MINUTES = 10  # a GitHub sign-in started on the student page must be finished within this time
LOCK_SECONDS = 120  # a creation that died half way frees the project after this long; the next press resumes from the step stored
KIT_MAX_BYTES = 20 * 1024 * 1024  # the kit zip is about 1 MB; anything far larger is refused rather than unpacked
NAME_TRIES = 9  # robot-club, robot-club-2 ... robot-club-9

ISSUER = "https://token.actions.githubusercontent.com"
JWKS_PATH = "/.well-known/jwks"
DEPLOY_PREFIX = "mdg_"
STATE_RE = re.compile(r"^[A-Za-z0-9_-]{20,64}$")
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{4,100}$")
WORKFLOW_PATH = ".github/workflows/playground-deploy.yml"
KIT_WORKFLOW = ".github/workflows/deploy.yml"  # the kit's own workflow needs a PORTAL_TOKEN secret: a Playground repo leaves it out (kit sync leaves it out too)
EDITOR_NAMES = ("claude", "codespaces", "githubdev")


def log(what, **details):
    """One structured line per event. Never pass a token, a code or an e-mail address."""
    print(json.dumps({"playground": what, **details}))


# ---------- is it set up? ----------
def portal_url():
    return (identity.get_rules().get("portal_url") or "").rstrip("/")


def available():
    """The teacher stored the GitHub App and the portal knows its own address (set when Google sign-in was turned on)."""
    return bool(github_app.parameter_name() and github_app.config() and portal_url())


def state_of(item):
    return dict(item.get("playground") or {})


def editors(full_name):
    """The editor links the teacher chose to offer (setting playground.editors); an empty or unreadable list offers all three."""
    every = {"claude": "https://claude.ai/code", "codespaces": f"https://codespaces.new/{full_name}", "githubdev": f"https://github.dev/{full_name}"}
    chosen = [n.strip() for n in str(EDITORS_SHOWN or "").split(",") if n.strip() in every]
    return {n: every[n] for n in (chosen or every)}


def repo_prefix():
    """The teacher's optional name prefix: lowercase letters, digits and dashes, at most 12. Anything else is ignored rather than trusted."""
    value = str(REPO_PREFIX or "").strip()
    return value if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,11}", value) else ""


def view(item):
    """What the teacher's list and the student's card show. Never a token."""
    p = state_of(item)
    out = {"available": bool(github_app.parameter_name()), "enabled": bool(p.get("enabled")), "state": p.get("state") or "off",
           "repo": p.get("full_name") or "", "url": p.get("html_url") or "", "error": p.get("error") or "", "step": p.get("step") or "",
           "people": dict(p.get("people") or {}), "updated_at": p.get("updated_at"),
           # how many people on the project signed in with Google: only they can connect GitHub and make the repo (0 for a token-only project)
           "google_people": len(set(item.get("members") or {}) | ({item["owner_sub"]} if item.get("owner_sub") else set()))}
    if out["repo"] and out["state"] == "ready":
        out["editors"] = editors(out["repo"])
        out["invitation_url"] = f"{out['url']}/invitations" if out["url"] else ""
    return out


def set_enabled(item, enabled, now):
    """The teacher's switch (also used when a student's request is granted with the playground feature). Switching it off stops new
    deploys from the repo at once; the repo itself is kept."""
    if not isinstance(enabled, bool):
        raise PortalError(400, "enabled must be true or false.")
    p = state_of(item)
    p.update(enabled=enabled, updated_at=now)
    return db().update(item["pk"], {"playground": p})


# ---------- the student's GitHub account ----------
def redirect_uri():
    return portal_url() + "/github.html"


def start_sign_in(user, now):
    if not available():
        raise PortalError(503, "The Playground is not set up on this platform yet. Ask your teacher.")
    state = secrets.token_urlsafe(24)
    db().put({"pk": "ghstate#" + state, "sub": user["sub"], "created_at": now, "ttl": now + SIGN_IN_MINUTES * 60})
    return {"url": github_app.authorize_url(state, redirect_uri())}


def finish_sign_in(user, body, now):
    state, code = str(body.get("state") or ""), str(body.get("code") or "")
    if not STATE_RE.match(state) or not CODE_RE.match(code):
        raise PortalError(400, "The GitHub sign-in could not be finished. Start again.")
    record = db().get("ghstate#" + state)
    if record:
        db().delete(record["pk"])  # one use only, whatever happens next
    if not record or record["sub"] != user["sub"] or now - record["created_at"] > SIGN_IN_MINUTES * 60:
        raise PortalError(400, "The GitHub sign-in could not be finished. Start again.")
    try:
        who = github_app.user_from_code(code, redirect_uri())
    except GitHubError as e:
        raise PortalError(502 if e.status in (0, 502) else 400, str(e))
    for other in identity.list_users():  # one GitHub account belongs to one student here
        if other["sub"] != user["sub"] and other.get("github_id") == who["id"]:
            raise PortalError(409, "This GitHub account is already connected to another student. Ask your teacher.")
    db().update(identity.USER_PREFIX + user["sub"], {"github_login": who["login"], "github_id": who["id"], "github_at": now})
    log("github_connected", user_id=user["sub"], github_id=who["id"])
    return {"login": who["login"]}


def disconnect(user, now):
    """Forget the student's GitHub account, and take it off the repos of their projects (best effort: GitHub may be unreachable)."""
    login = user.get("github_login")
    if login:
        for site in db().list_prefix("tok#"):
            if login in (state_of(site).get("people") or {}):
                _remove_login(site, login)
    db().update(identity.USER_PREFIX + user["sub"], {"github_login": None, "github_id": None, "github_at": now})
    log("github_disconnected", user_id=user["sub"])
    return {"login": None}


def account_view(user):
    return {"available": available(), "login": user.get("github_login") or None, "org": github_app.org() if available() else ""}


# ---------- making the repo ----------
def _member_logins(site):
    subs = set(site.get("members") or {}) | ({site["owner_sub"]} if site.get("owner_sub") else set())
    out = {}
    for sub in sorted(subs):
        u = identity.get_user(sub) if isinstance(sub, str) and identity.SUB_RE.match(sub) else None
        if u and u.get("github_login") and u.get("status") != "disabled":
            out[u["github_login"]] = sub
    return out


def _save(site, **fields):
    p = state_of(db().get(site["pk"]) or site)
    p.update(fields)
    return db().update(site["pk"], {"playground": p})


def _lock(site, now):
    key = "ghlock#" + site["id"]
    if db().put({"pk": key, "created_at": now, "ttl": now + LOCK_SECONDS}, if_absent=True):
        return key
    held = db().get(key)
    if held and now - held.get("created_at", 0) > LOCK_SECONDS:  # a creation that died half way
        db().delete(key)
        if db().put({"pk": key, "created_at": now, "ttl": now + LOCK_SECONDS}, if_absent=True):
            return key
    raise PortalError(409, "Your playground is being made right now. Wait a moment.")


def _count_repo(now):
    hour = now // 3600
    if db().counter_add(f"ghrate#{hour}", 1, limit=REPOS_PER_HOUR, ttl=(hour + 2) * 3600, now=now) is None:
        raise PortalError(429, "Many playgrounds were made in the last hour. Try again later.")


def _bound_site(repo_id):
    bound = db().get(f"ghrepo#{repo_id}")
    return bound["site_id"] if bound else None


def _make_repo(site, now):
    """Find or make the repo. A name taken in the org by a repo that is not this project's is never used: the next free name is."""
    org = github_app.org()
    base = repo_prefix() + site["slug"]
    for n in range(1, NAME_TRIES + 1):
        name = base if n == 1 else f"{base}-{n}"
        try:
            found = github_app.app("GET", f"/repos/{org}/{name}", accept=(200,), now=now)
        except GitHubError as e:
            if e.status != 404:
                raise
            found = None
        if found:
            if _bound_site(found["id"]) == site["id"]:
                return found
            continue
        _count_repo(now)
        try:
            made = github_app.app("POST", f"/orgs/{org}/repos", {
                "name": name, "private": True, "auto_init": True, "has_wiki": False, "has_projects": False,
                "description": f"Class project {site['slug']}, made by the class platform's Playground"}, accept=(201,), now=now)
        except GitHubError as e:
            if e.status == 422:  # made by someone else a moment ago: try the next name
                continue
            raise
        db().put({"pk": f"ghrepo#{made['id']}", "site_id": site["id"], "full_name": made["full_name"], "bound_at": now})
        log("repo_made", site_id=site["id"], slug=site["slug"], repo=made["full_name"], repo_id=made["id"])
        return made
    raise PortalError(409, f"The names {base} to {base}-{NAME_TRIES} are all taken in the class GitHub organisation. Ask your teacher.")


def fetch_kit(url=None):
    """The teacher's current kit, as the portal serves it to students: {path: bytes}. Tests replace this function."""
    url = url or portal_url() + "/starter-kit.zip"
    if not url.startswith("https://"):
        raise PortalError(503, "The portal's address is not known. Ask your teacher to check the Google tab.")
    with urllib.request.urlopen(url, timeout=github_app.TIMEOUT_SECONDS) as response:  # noqa: S310 (the portal's own https address)
        data = response.read(KIT_MAX_BYTES + 1)
    if len(data) > KIT_MAX_BYTES:
        raise PortalError(502, "The starter kit is larger than expected.")
    return read_zip(data)


def read_zip(data):
    files = {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for info in archive.infolist():
            name = info.filename.replace("\\", "/")
            if info.is_dir() or name.startswith("/") or ".." in name.split("/") or name.startswith(".git/"):
                continue
            files[name] = archive.read(info)
    if "AGENTS.md" not in files or "portal-deploy.mjs" not in files:
        raise PortalError(502, "The starter kit does not look right (no AGENTS.md or portal-deploy.mjs).")
    return files


def workflow(portal):
    return f"""# Made by the class platform's Playground. It publishes this repository to your class site on every push to main.
# It signs in with GitHub's own short-lived identity token, so there is NO token to set up and no PORTAL_TOKEN secret.
# Your teacher's platform knows which project this repository belongs to.
# If a run fails, open it under the Actions tab, copy the red message and paste it to your AI assistant.
name: Deploy to class hosting (Playground)

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  id-token: write

concurrency:
  group: deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: actions/setup-python@v5
        with:
          python-version: '3.12'
      - name: Platform check
        run: node tools/check.mjs
      - name: Install frontend packages
        run: |
          if [ -f frontend/package-lock.json ]; then (cd frontend && npm ci)
          else (cd frontend && npm install); fi
      - name: Tests (npm test; a failure is shown but does not stop the deploy yet)
        if: hashFiles('tools/test.mjs') != ''
        continue-on-error: true
        run: node tools/test.mjs
      - name: Sign in to the class platform with GitHub
        env:
          PORTAL: {portal}
        run: |
          python3 - <<'PY'
          import json, os, urllib.parse, urllib.request, urllib.error
          portal = os.environ["PORTAL"]
          ask = urllib.request.Request(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=" + urllib.parse.quote(portal, safe=""),
                                       headers={{"Authorization": "bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]}})
          id_token = json.load(urllib.request.urlopen(ask, timeout=30))["value"]
          print("::add-mask::" + id_token)
          trade = urllib.request.Request(portal + "/api/student/github-deploy", data=json.dumps({{"id_token": id_token}}).encode(),
                                         headers={{"content-type": "application/json"}}, method="POST")
          try:
              answer = json.load(urllib.request.urlopen(trade, timeout=30))
          except urllib.error.HTTPError as e:
              try:
                  reason = json.load(e).get("error") or ""
              except Exception:
                  reason = ""
              print("::error::" + (reason or f"The class platform did not accept this repository (HTTP {{e.code}}). Ask your teacher."))
              raise SystemExit(1)
          token = answer["token"]
          print("::add-mask::" + token)
          with open(os.environ["GITHUB_ENV"], "a") as env:
              env.write("PORTAL_TOKEN=" + token + "\\n")
          print("Signed in for " + answer.get("site", "your project") + ".")
          PY
      - name: Deploy
        run: node portal-deploy.mjs
"""


def devcontainer():
    """Codespaces opens the repo ready to run: Node 22 and Python 3.12, the frontend's packages installed, the kit's two dev ports."""
    return json.dumps({
        "name": "Class project",
        "image": "mcr.microsoft.com/devcontainers/javascript-node:22",
        "features": {"ghcr.io/devcontainers/features/python:1": {"version": "3.12"}},
        "postCreateCommand": "cd frontend && npm install",
        "forwardPorts": [3000, 8788],
    }, indent=2) + "\n"


def start_here(site, site_url, note):
    quoted = "\n".join("> " + line for line in note.splitlines()) if note else "> (nothing written)"
    return f"""# Your playground

This repository was made for your class project **{site['slug']}** by your teacher's class platform.

- Your site: {site_url}
- Every change that reaches the `main` branch publishes itself (watch it under the **Actions** tab). There is no token to set up.

## Start building

1. Open this repository in an AI editor: Claude Code on the web (claude.ai/code), a GitHub Codespace (the green **Code** button, then
   **Codespaces**), or any editor on your own computer.
2. Tell the AI: *"Read AGENTS.md and INTERVIEW.md, then help me plan my app."* It asks a few questions and writes `SPEC.md` with you.
3. Let it build. Try it with `npm run dev`. When you are happy, merge the change into `main`: your site updates by itself.

If a deploy fails, open the red run under **Actions**, copy the message and paste it to your AI assistant.

## What you told your teacher

{quoted}
"""


def _request_note(site):
    for r in db().list_prefix("req#"):
        if r.get("site_id") == site["id"] and r.get("kind") == "new_site":
            return r.get("note") or ""
    return ""


def _is_text(data):
    if b"\x00" in data:
        return False
    try:
        data.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def _commit_files(site, repo, site_url, now):
    """One commit on top of GitHub's first commit: the kit (without its PORTAL_TOKEN workflow), the Playground workflow, a dev container and PLAYGROUND.md."""
    full, branch = repo["full_name"], repo.get("default_branch") or "main"
    files = {k: v for k, v in fetch_kit().items() if k != KIT_WORKFLOW}
    files[WORKFLOW_PATH] = workflow(portal_url()).encode()
    files[".devcontainer/devcontainer.json"] = devcontainer().encode()
    files["PLAYGROUND.md"] = start_here(site, site_url(portal.public_slug(site)), _request_note(site)).encode()
    head = github_app.app("GET", f"/repos/{full}/git/ref/heads/{branch}", accept=(200,), now=now)["object"]["sha"]
    base_tree = github_app.app("GET", f"/repos/{full}/git/commits/{head}", accept=(200,), now=now)["tree"]["sha"]
    tree = []
    for path in sorted(files):
        data = files[path]
        entry = {"path": path, "mode": "100644", "type": "blob"}
        if _is_text(data):
            entry["content"] = data.decode("utf-8")
        else:
            entry["sha"] = github_app.app("POST", f"/repos/{full}/git/blobs", {"content": base64.b64encode(data).decode(), "encoding": "base64"},
                                          accept=(201,), now=now)["sha"]
        tree.append(entry)
    new_tree = github_app.app("POST", f"/repos/{full}/git/trees", {"base_tree": base_tree, "tree": tree}, accept=(201,), now=now)["sha"]
    commit = github_app.app("POST", f"/repos/{full}/git/commits", {"message": "Start from the class kit (made by the Playground)", "tree": new_tree,
                                                                   "parents": [head]}, accept=(201,), now=now)["sha"]
    github_app.app("PATCH", f"/repos/{full}/git/refs/heads/{branch}", {"sha": commit, "force": False}, accept=(200,), now=now)
    log("files_committed", site_id=site["id"], repo=full, files=len(tree))
    return commit


def _invite(site, now):
    """Every person on the project who has connected GitHub gets write access (an invitation they accept once). Returns the people map."""
    p = state_of(db().get(site["pk"]))
    people = dict(p.get("people") or {})
    for login in _member_logins(site):
        if people.get(login) == "in":
            continue
        answer_status = _put_collaborator(p["full_name"], login, now)
        people[login] = "in" if answer_status == 204 else "invited"
        log("person_invited", site_id=site["id"], repo=p["full_name"], github_login=login, state=people[login])
    return people


def _put_collaborator(full, login, now):
    """GitHub answers 201 with the invitation when it invited the person, and 204 with nothing when they already have access."""
    answer = github_app.app("PUT", f"/repos/{full}/collaborators/{login}", {"permission": "push"}, accept=(201, 204), now=now)
    return 201 if isinstance(answer, dict) and answer.get("id") else 204


def _is_collaborator(full, login, now):
    try:
        github_app.app("GET", f"/repos/{full}/collaborators/{login}", accept=(204,), now=now)
        return True
    except GitHubError as e:
        if e.status == 404:
            return False
        raise


def create(site, user, site_url, now):
    """The student's Playground button: make (or finish making) the repo, then make sure this student is invited. Safe to press again."""
    if not available():
        raise PortalError(503, "The Playground is not set up on this platform yet. Ask your teacher.")
    p = state_of(site)
    if not p.get("enabled"):
        raise PortalError(403, "Your teacher has not switched the Playground on for this project.")
    if portal.status_of(site, now) != "active":
        raise PortalError(409, "This project is not active, so a playground cannot be made now.")
    if p.get("state") in ("archived", "released"):
        raise PortalError(409, "This project's playground was archived or handed over. Ask your teacher.")
    if not user.get("github_login"):
        raise PortalError(409, "Connect your GitHub account first.")
    key = _lock(site, now)
    was_ready = p.get("state") == "ready"
    try:
        if not was_ready:
            site = _save(site, state="creating", step="repo", error="", created_at=p.get("created_at") or now, updated_at=now, by=user["sub"])
            repo = _make_repo(site, now)
            site = _save(site, step="files", repo_id=repo["id"], full_name=repo["full_name"], html_url=repo.get("html_url") or "",
                         branch=repo.get("default_branch") or "main", updated_at=now)
            if not state_of(site).get("files_commit"):
                site = _save(site, files_commit=_commit_files(site, repo, site_url, now), updated_at=now)
            site = _save(site, step="people", updated_at=now)
        people = _invite(site, now)
        site = _save(site, state="ready", step="", people=people, error="", updated_at=now)
    except (GitHubError, PortalError) as e:
        # A ready repo stays ready (it keeps deploying); only the invitation failed. Anything earlier is "failed" and the next press resumes.
        site = _save(site, state="ready" if was_ready else "failed", error=str(e)[:300], updated_at=now)
        log("create_failed", level="warning", site_id=site["id"], step=state_of(site).get("step"), status=getattr(e, "status", 0))
    finally:
        db().delete(key)
    return view(db().get(site["pk"]))


def refresh_person(site, user, now):
    """The card asks whether this student has accepted the invitation yet. One GitHub call, only while they are 'invited'."""
    p = state_of(site)
    login = user.get("github_login")
    if p.get("state") != "ready" or not login or (p.get("people") or {}).get(login) != "invited":
        return view(site)
    try:
        if _is_collaborator(p["full_name"], login, now):
            site = _save(site, people={**p["people"], login: "in"}, updated_at=now)
    except GitHubError:
        pass  # the card says "invited" a little longer
    return view(site)


def check_access(site, user, now):
    """The card's "Check my access" button: is the repo still there, under the same name, and can this student's GitHub account reach it?
    Fixes what it can (a renamed repo, a lost invitation) and otherwise says plainly what to do. Returns the view plus `access`."""
    p = state_of(site)
    login = user.get("github_login")
    if p.get("state") != "ready" or not p.get("repo_id"):
        raise PortalError(409, "This project has no playground repo yet. Press Make my playground first.")
    if not login:
        raise PortalError(409, "Connect your GitHub account first.")
    org = github_app.org()
    try:
        # by id, so a repo renamed or moved on GitHub is still found (its name here is then corrected)
        repo = github_app.app("GET", f"/repositories/{p['repo_id']}", accept=(200,), now=now)
    except GitHubError as e:
        if e.status != 404:
            return {**view(site), "access": "unknown", "message": "GitHub did not answer. Try again in a minute."}
        msg = (f"GitHub has no repo {p.get('full_name')} any more: it was deleted, or moved out of {org}. "
               "Nothing to fix on your side: ask your teacher to restore it on GitHub, or to delete this playground so a new one can be made.")
        site = _save(site, error=msg[:300], updated_at=now)
        log("access_checked", site_id=site["id"], github_login=login, result="repo_missing")
        return {**view(site), "access": "repo_missing", "message": msg}
    if repo.get("full_name") and repo["full_name"] != p.get("full_name"):
        log("repo_renamed", site_id=site["id"], old=p.get("full_name"), new=repo["full_name"])
        site = _save(site, full_name=repo["full_name"], html_url=repo.get("html_url") or p.get("html_url"), updated_at=now)
        p = state_of(site)
    full = p["full_name"]
    try:
        if _is_collaborator(full, login, now):
            site = _save(site, people={**(p.get("people") or {}), login: "in"}, error="", updated_at=now)
            result, msg = "ok", (f"Your access is fine: GitHub says {login} can open {full}. The repo is private, so it opens only when you are "
                                 f"signed in to GitHub as {login}; if a page says Not Found, sign out of GitHub in that browser and sign in as "
                                 f"{login}. A normal Claude chat cannot open a private repo: use Claude Code (claude.ai/code), signed in with GitHub "
                                 f"as {login}.")
        else:
            state = "invited" if _put_collaborator(full, login, now) == 201 else "in"
            site = _save(site, people={**(p.get("people") or {}), login: state}, error="", updated_at=now)
            result = "reinvited" if state == "invited" else "ok"
            msg = (f"{login} had no access to {full}, so GitHub sent a new invitation. Accept it, then open the repo again."
                   if state == "invited" else f"{login} now has access to {full}.")
    except GitHubError as e:
        log("access_check_failed", level="warning", site_id=site["id"], status=e.status)
        return {**view(site), "access": "unknown", "message": "GitHub did not let the platform check or fix your access. Ask your teacher."}
    log("access_checked", site_id=site["id"], github_login=login, result=result)
    return {**view(site), "access": result, "message": msg}


def _remove_login(site, login):
    p = state_of(site)
    full = p.get("full_name")
    if not full:
        return
    try:
        github_app.app("DELETE", f"/repos/{full}/collaborators/{login}", accept=(204, 404))
        for inv in github_app.app("GET", f"/repos/{full}/invitations", accept=(200,)) or []:
            if isinstance(inv, dict) and (inv.get("invitee") or {}).get("login", "").lower() == login.lower():
                github_app.app("DELETE", f"/repos/{full}/invitations/{inv['id']}", accept=(204, 404))
        log("person_removed", site_id=site["id"], repo=full, github_login=login)
    except GitHubError as e:
        log("person_remove_failed", level="warning", site_id=site["id"], repo=full, status=e.status)
    people = {k: v for k, v in (p.get("people") or {}).items() if k != login}
    db().update(site["pk"], {"playground": {**p, "people": people}})


# ---------- hooks from the rest of the platform (best effort: they never stop the action that calls them) ----------
def on_person_removed(site, sub):
    """A person was taken off a project (access.remove_person) or their account was erased: take their GitHub account off the repo."""
    try:
        site = db().get(site["pk"]) or site
        if not state_of(site).get("full_name") or not github_app.parameter_name():
            return
        user = identity.get_user(sub) if isinstance(sub, str) and identity.SUB_RE.match(sub) else None
        login = (user or {}).get("github_login")
        if login and login in (state_of(site).get("people") or {}):
            _remove_login(site, login)
    except Exception as e:  # noqa: BLE001 (never break the removal itself)
        log("hook_failed", level="warning", hook="person_removed", type=type(e).__name__)


def on_closed(site, now):
    """A project was revoked or went offline: unbind the repo (deploys stop at once) and archive it on GitHub (read-only, never deleted)."""
    try:
        p = state_of(db().get(site["pk"]) or site)
        if p.get("state") != "ready":
            return
        archive(site, now)
    except Exception as e:  # noqa: BLE001
        log("hook_failed", level="warning", hook="closed", type=type(e).__name__)


# ---------- the teacher's controls ----------
def _need_repo(site):
    p = state_of(site)
    if not p.get("full_name"):
        raise PortalError(409, "This project has no playground repo.")
    return p


def _unbind(p):
    if p.get("repo_id"):
        db().delete(f"ghrepo#{p['repo_id']}")


def archive(site, now):
    p = _need_repo(site)
    github_app.app("PATCH", f"/repos/{p['full_name']}", {"archived": True}, accept=(200,), now=now)
    _unbind(p)
    log("repo_archived", site_id=site["id"], repo=p["full_name"])
    return _save(site, state="archived", updated_at=now)


def unarchive(site, now):
    p = _need_repo(site)
    if p.get("state") != "archived":
        raise PortalError(409, "This playground is not archived.")
    if site.get("revoked"):
        raise PortalError(409, "This project is revoked.")
    github_app.app("PATCH", f"/repos/{p['full_name']}", {"archived": False}, accept=(200,), now=now)
    db().put({"pk": f"ghrepo#{p['repo_id']}", "site_id": site["id"], "full_name": p["full_name"], "bound_at": now})
    log("repo_unarchived", site_id=site["id"], repo=p["full_name"])
    return _save(site, state="ready", updated_at=now)


def release(site, now):
    """Hand over: the repo stops deploying to this project and the platform stops looking after it. GitHub does not let an App move a repo,
    so the teacher transfers it to the student in GitHub (Settings, Danger zone, Transfer); the answer carries that link."""
    p = _need_repo(site)
    _unbind(p)
    log("repo_released", site_id=site["id"], repo=p["full_name"])
    return _save(site, state="released", updated_at=now)


def delete(site, body, now):
    p = _need_repo(site)
    if str(body.get("confirm") or "").strip() != site["slug"]:
        raise PortalError(400, f"Type the project name ({site['slug']}) to confirm.")
    github_app.app("DELETE", f"/repos/{p['full_name']}", accept=(204, 404), now=now)
    _unbind(p)
    log("repo_deleted", site_id=site["id"], repo=p["full_name"])
    return db().update(site["pk"], {"playground": {"enabled": bool(p.get("enabled")), "state": "off", "updated_at": now}})


def admin_overview():
    sites = [s for s in db().list_prefix("tok#") if state_of(s).get("full_name") or state_of(s).get("enabled")]
    return {"available": available(), "configured": bool(github_app.parameter_name()), "org": github_app.org() if available() else "",
            "portal_url": portal_url(), "callback_url": redirect_uri() if portal_url() else "",
            "projects": [{"id": s["id"], "slug": s["slug"], **view(s)} for s in sorted(sites, key=lambda s: s["slug"])]}


def admin_route(site, action, method, body, now, site_url):
    """/api/admin/tokens/{id}/playground[/archive|/unarchive|/release|/delete] (POST)."""
    if method != "POST":
        return None
    try:
        if action == "":
            site = set_enabled(site, body.get("enabled"), now)
        elif action == "archive":
            site = archive(site, now)
        elif action == "unarchive":
            site = unarchive(site, now)
        elif action == "release":
            site = release(site, now)
            p = state_of(site)
            return 200, {"token": portal.view(site, now, site_url), "transfer_url": f"{p.get('html_url')}/settings" if p.get("html_url") else ""}
        elif action == "delete":
            site = delete(site, body, now)
        else:
            return None
    except GitHubError as e:
        raise PortalError(502 if e.status in (0, 429) or e.status >= 500 else 409, str(e))
    return 200, {"token": portal.view(site, now, site_url)}


# ---------- the student's routes (behind a Google session; access.student_route sends them here) ----------
def student_route(method, path, body, user, level, now, site_url):
    if path == "/api/student/google/github" and method == "GET":
        return 200, account_view(user)
    if level != "member":
        raise PortalError(403, "Your teacher has not given this account access yet.")
    if path == "/api/student/google/github/start" and method == "POST":
        return 200, start_sign_in(user, now)
    if path == "/api/student/google/github/finish" and method == "POST":
        return 200, finish_sign_in(user, body, now)
    if path == "/api/student/google/github/disconnect" and method == "POST":
        return 200, disconnect(user, now)
    found = re.fullmatch(r"/api/student/google/sites/([0-9a-f]{64})/playground(/check)?", path)
    if found and (method in ("GET", "POST") if not found.group(2) else method == "POST"):
        import access
        site = db().get("tok#" + found.group(1))
        if not site or not access.is_member(site, user["sub"]):
            raise PortalError(404, "No such project.")
        if found.group(2):
            return 200, {"playground": check_access(site, user, now), "github": account_view(user)}
        if method == "GET":
            return 200, {"playground": refresh_person(site, user, now), "github": account_view(user)}
        return 200, {"playground": create(site, user, site_url, now), "github": account_view(user)}
    return None


# ---------- deploying from a Playground repo ----------
def deploy_token(body, now, fetch=None):
    """POST /api/student/github-deploy {id_token}: a GitHub Actions OIDC token for a bound repo's main branch -> a short-lived deploy token."""
    import jwtcheck
    if not available():
        raise PortalError(503, "The Playground is not set up on this platform.")
    try:
        keys = jwtcheck.fetch_jwks(ISSUER, now, fetch, path=JWKS_PATH)
        claims = jwtcheck.verify_oidc(body.get("id_token"), ISSUER, portal_url(), keys, now)
    except jwtcheck.TokenError as e:
        log("deploy_refused", level="warning", reason="token", detail=str(e))
        raise PortalError(401, f"GitHub's sign-in was not accepted: {e}")
    repo_id, owner, ref = str(claims.get("repository_id") or ""), str(claims.get("repository_owner") or ""), str(claims.get("ref") or "")
    site_id = _bound_site(repo_id) if repo_id.isdigit() else None
    site = db().get("tok#" + site_id) if site_id else None
    p = state_of(site) if site else {}
    if not site or owner.lower() != github_app.org().lower() or str(p.get("repo_id")) != repo_id:
        log("deploy_refused", level="warning", reason="not_bound", repo=str(claims.get("repository") or "")[:100])
        raise PortalError(403, "This repository is not a playground of this platform.")
    if ref != f"refs/heads/{p.get('branch') or 'main'}":
        log("deploy_refused", level="warning", reason="branch", site_id=site_id, ref=ref[:100])
        raise PortalError(403, f"Only the {p.get('branch') or 'main'} branch publishes. Merge your change into it.")
    if site.get("revoked") or not p.get("enabled") or p.get("state") != "ready":
        log("deploy_refused", level="warning", reason="switched_off", site_id=site_id)
        raise PortalError(403, "The Playground is switched off for this project. Ask your teacher.")
    token = DEPLOY_PREFIX + secrets.token_urlsafe(24)
    digest = portal.token_hash(token)
    cid = digest[:32]
    expires = now + DEPLOY_MINUTES * 60
    db().put({"pk": "ghc#" + cid, "hash": digest, "cid": cid, "site_id": site_id, "repo_id": repo_id, "subject": "g" + cid, "created_at": now,
              "expires_at": expires, "ttl": expires + 3600, "run": str(claims.get("run_id") or "")[:30], "sha": str(claims.get("sha") or "")[:40]})
    log("deploy_signed_in", site_id=site_id, slug=site["slug"], repo=p.get("full_name"), run=str(claims.get("run_id") or "")[:30])
    return {"token": token, "expires_at": expires, "site": site["slug"]}


def deploy_login(digest, now):
    """A deploy token presented at /api/student/login. (cred, site), or None when it is not one. Anything wrong is a plain 401."""
    cred = db().get("ghc#" + digest[:32])
    if not cred or cred["hash"] != digest:
        return None
    if now >= cred["expires_at"] or not deploy_ok(cred["cid"], cred["site_id"], now):
        raise PortalError(401, "This deploy sign-in has ended. Run the workflow again.")
    return cred, db().get("tok#" + cred["site_id"])


def deploy_ok(cid, site_id, now):
    """Checked on every request of a session that came from a deploy token: unbinding or switching off stops it at once."""
    cred = db().get("ghc#" + cid) if re.fullmatch(r"[0-9a-f]{32}", str(cid)) else None
    if not cred or cred["site_id"] != site_id or now >= cred["expires_at"]:
        return False
    site = db().get("tok#" + site_id)
    p = state_of(site) if site else {}
    return bool(site and p.get("enabled") and p.get("state") == "ready" and str(p.get("repo_id")) == cred["repo_id"]
                and _bound_site(cred["repo_id"]) == site_id)

