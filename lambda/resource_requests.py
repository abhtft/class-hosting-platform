"""Resource requests (phase R1 of docs/future/ADMIN_APPROVAL_PLAN.md): a student's AI editor asks for more of the platform, the teacher answers.

A request names one or more **capabilities** from the catalogue below, with optional numbers, and a justification (the goal, why it is
needed, what else was considered). It never changes anything by itself. The teacher approves it as asked, approves it with changes
(adjust: lower numbers, fewer items), asks for changes, or declines it. Approval runs the same save functions as the teacher's own
buttons (through `student_limits._setter`), so range checks and side effects are exactly the ones the teacher page has.

Two kinds of capability. A **feature** is one of the platform's existing switches (phase R1). An **aws** capability (phase R2:
`schedule`, `queue`, see capabilities.py) creates resources in the app's own stack: the request then carries a **plan** (a change set,
provisioner.py), the teacher approves that exact plan by its id, and the request goes `provisioning` until the stack is done, then
`approved` with the grant written on the token item. The first approved request marks the project as an `admin` app (category on the
token item); a project never asked for anything stays a `user` app.

Storage: one item per request in the tokens table, `rr#<token id>#<request id>`. Every change of state is one conditional write on
the item's `rev`, so two answers at once cannot both win. The justification is the student's (or their AI's) text: it is shown to
the teacher as quoted text, never put in the alert e-mail, never logged.
"""
import json
import os
import secrets
import time

import capabilities
import student_limits

PREFIX = "rr#"
MAX_ITEMS = 6
MAX_TEXT = 600
MAX_REASON = 300
PER_DAY = 5
WAIT_DAYS = 14            # a request nobody answered expires after this
KEEP_DAYS = 180           # closed requests are removed by TTL after this
NOTIFY_EVERY_SECONDS = 600
OPEN = ("awaiting_review",)
BUSY = ("provisioning",)  # approved, the app's stack is being changed; not answerable, still blocks a new request
CLOSED = ("approved", "changes_requested", "denied", "withdrawn", "expired", "failed")
PARAM_LABELS = {"everyHours": "Every (hours)", "retentionHours": "Keep messages (hours)"}

# id -> the switch that turns it on, and the numbers that may be asked for (request name -> setting key of student_limits)
CATALOGUE = {
    "backend": {"title": "Backend function", "switch": "feature.backend", "params": {"runs": "backend.runs"},
                "what": "One small Python or Node function behind the site (/api/...), with a number of runs."},
    "jobs": {"title": "Background jobs", "switch": "feature.jobs", "needs": ["backend"],
             "params": {"perDay": "jobs.perDay", "concurrent": "jobs.concurrent", "minutes": "jobs.minutes"},
             "what": "Work longer than a web request (up to 15 minutes), started by the backend."},
    "ai": {"title": "Class AI", "switch": "feature.ai", "params": {"limitUsd": student_limits.AI_CAP},
           "what": "A capped AI key for the backend; the cap is the most it can spend."},
    "storage": {"title": "Class storage", "switch": "feature.storage",
                "params": {"dataMB": "storage.dataMB", "filesMB": "storage.filesMB", "ops": "storage.ops"},
                "what": "A small private database and file area with hard caps."},
    "knowledge": {"title": "Class knowledge", "switch": "feature.knowledge", "params": {},
                  "what": "Books (PDF, text) the app answers from, with page and source."},
    "domain": {"title": "Own domain", "switch": "feature.domain", "params": {},
               "what": "The student's own domain name for the site."},
}
for _entry in CATALOGUE.values():
    _entry["kind"] = "feature"
for _cid, _entry in capabilities.AWS_CATALOGUE.items():
    CATALOGUE[_cid] = dict(_entry, kind="aws")
# Phase R4: something the catalogue does not have. Free text the teacher reads; it never creates anything. A good idea becomes a
# catalogue entry through a platform release, and is then asked for like any other.
CATALOGUE["proposal"] = {"title": "Proposal (not in the catalogue)", "kind": "proposal", "params": {},
                         "what": "Describe an AWS service the app would need that is not listed. The teacher reads it; nothing is created."}
MAX_SERVICE = 80


def _log(what, **details):
    """Structured line for the platform logs: ids and capability names only, never the justification or a reason."""
    print(json.dumps({"level": "info", "resource_requests": what, **details}))


def _error(status, message):
    import portal
    return portal.PortalError(status, message)


def _db():
    import portal
    return portal.db()


def _day():
    import portal
    return portal.DAY


def _key(token_id, request_id):
    return f"{PREFIX}{token_id}#{request_id}"


# ---------------------------------------------------------------- the catalogue as one project sees it

def _rows(item, now):
    return {row["key"]: row for row in student_limits.rows(item, now) if row["key"]}


def _is_on(item, cid, rows):
    spec = CATALOGUE[cid]
    if spec["kind"] == "aws":
        return cid in capabilities.grants(item)
    if spec["kind"] == "proposal":
        return False
    return bool(rows.get(spec["switch"], {}).get("value"))


def _param(item, cid, name, rows):
    """One number of a capability: its label, the value now, and the registry's range."""
    import platform_settings
    key = CATALOGUE[cid]["params"][name]
    if CATALOGUE[cid]["kind"] == "aws":
        current = capabilities.granted_params(item).get(cid, {}).get(name)
        return {"name": name, "label": PARAM_LABELS.get(name, name), "value": current, "minimum": platform_settings.minimum(key),
                "maximum": platform_settings.maximum(key), "integer": True, "unit": None}
    row = rows.get(key, {})
    return {"name": name, "label": row.get("label", key), "value": row.get("value"), "minimum": row.get("minimum"),
            "maximum": row.get("maximum"), "integer": row.get("integer", True), "unit": row.get("unit")}


def _offered(cid):
    """An aws capability needs provisioning on the platform; `email` also needs the teacher's verified sender."""
    if CATALOGUE[cid]["kind"] != "aws":
        return True
    if not capabilities.available():
        return False
    if cid == "email":
        import extras
        return bool(extras.email_sender())
    return True


def catalogue_view(item, now):
    """Every capability with whether it is on for this project, its numbers now, and the ranges that may be asked for. An aws capability
    is listed only when the platform has provisioning (capabilities.available)."""
    rows = _rows(item, now)
    out = []
    for cid, entry in CATALOGUE.items():
        if not _offered(cid):
            continue
        out.append({"id": cid, "title": entry["title"], "what": entry["what"], "kind": entry["kind"], "on": _is_on(item, cid, rows),
                    "needs": entry.get("needs", []), "params": [_param(item, cid, n, rows) for n in entry["params"]]})
    return out


def category(item):
    """`admin` once a request was approved for this project, else `user`."""
    return item.get("category") or "user"


# ---------------------------------------------------------------- validation (the server decides, never the client)

def _text(value, name, required):
    text = " ".join(str(value or "").split()) if not isinstance(value, (dict, list)) else ""
    if required and not text:
        raise _error(400, f"The request needs {name}.")
    if len(text) > MAX_TEXT:
        raise _error(400, f"{name.capitalize()} is too long (max {MAX_TEXT} characters).")
    return text


def _justification(body):
    j = body.get("justification")
    if not isinstance(j, dict):
        raise _error(400, "The request needs a justification: goal and why_needed.")
    return {"goal": _text(j.get("goal"), "a goal", True), "why_needed": _text(j.get("why_needed"), "why it is needed", True),
            "alternatives": _text(j.get("alternatives"), "the alternatives", False), "data_touched": _text(j.get("data_touched"), "the data it touches", False)}


def _items(raw, item, now, allowed=None):
    """Checked items: known capabilities, each once, known numbers inside the registry's range. `allowed` limits the ids (an adjustment
    may only keep or shrink what the student asked for)."""
    if not isinstance(raw, list) or not raw:
        raise _error(400, "Name at least one capability from the catalogue.")
    if len(raw) > MAX_ITEMS:
        raise _error(400, f"At most {MAX_ITEMS} capabilities in one request.")
    rows = _rows(item, now)
    seen, out = set(), []
    for entry in raw:
        if not isinstance(entry, dict):
            raise _error(400, "Each item is {capability, params}.")
        cid = entry.get("capability")
        if cid not in CATALOGUE:
            raise _error(400, f"Unknown capability {str(cid)[:40]!r}. Use an id from the catalogue: {', '.join(CATALOGUE)}.")
        if allowed is not None and cid not in allowed:
            raise _error(400, f"{cid} was not in the request. An adjustment can only keep or lower what was asked for.")
        if cid in seen:
            raise _error(400, f"{cid} is named twice.")
        seen.add(cid)
        spec, params = CATALOGUE[cid], entry.get("params") or {}
        if spec["kind"] == "proposal":
            p = entry.get("proposal")
            if not isinstance(p, dict):
                raise _error(400, "A proposal is {capability: \"proposal\", proposal: {service, what}}.")
            service, what = _text(p.get("service"), "the service's name", True), _text(p.get("what"), "what it would do", True)
            if len(service) > MAX_SERVICE:
                raise _error(400, f"The service's name is too long (max {MAX_SERVICE} characters).")
            out.append({"capability": cid, "params": {}, "proposal": {"service": service, "what": what}, "est_monthly_micro": None})
            continue
        if not isinstance(params, dict):
            raise _error(400, "params must be an object.")
        clean = {}
        for name, value in params.items():
            if name not in spec["params"]:
                raise _error(400, f"{cid} has no number called {str(name)[:40]!r}. It has: {', '.join(spec['params']) or 'none'}.")
            clean[name] = student_limits._checked_number(spec["params"][name], value)
        if spec["kind"] == "aws" and not capabilities.available():
            raise _error(400, f"{cid} is not offered on this platform yet. Your teacher must update the platform first.")
        if not _offered(cid):
            raise _error(400, f"{cid} is not offered yet: your teacher has not set up a sender address. Ask without it, or send a proposal.")
        if _is_on(item, cid, rows) and not clean:
            raise _error(400, f"{spec['title']} is already on. Ask for a number to change, or leave it out.")
        out.append({"capability": cid, "params": {k: student_limits._to_store(spec["params"][k], v) for k, v in clean.items()},
                    "est_monthly_micro": _estimate(cid, clean, rows)})
    asked = {i["capability"] for i in out}
    for it in out:
        for need in CATALOGUE[it["capability"]].get("needs", []):
            if need not in asked and not _is_on(item, need, rows):
                raise _error(400, f"{it['capability']} needs {CATALOGUE[need]['title']}, which is off. Ask for it in the same request.")
    return out


def _wanted(item, items):
    """The app stack's whole content after these items: what is granted now, with the request's aws items on top. None when the
    items hold no aws capability (no plan is needed)."""
    aws = {i["capability"]: i["params"] for i in items if CATALOGUE[i["capability"]]["kind"] == "aws"}
    if not aws:
        return None
    wanted = capabilities.granted_params(item)
    for cid, params in aws.items():
        wanted[cid] = {**wanted.get(cid, {}), **params}
    return wanted


def _estimate(cid, params, rows):
    """The most it can cost a month in micro-dollars (DynamoDB takes no floats), where the platform can say: for class AI, the cap.
    The other features run on the platform's shared resources inside their own limits, so there is no separate figure (None)."""
    if cid != "ai":
        return None
    value = params.get("limitUsd", rows.get(student_limits.AI_CAP, {}).get("value"))
    return round(float(value) * 1_000_000) if value is not None else None


def _usd(micro):
    return None if micro is None else round(micro / 1_000_000, 2)


# ---------------------------------------------------------------- the student's side

def _own(token_id):
    return _db().list_prefix(f"{PREFIX}{token_id}#")


def _expire_old(entries, now):
    """Requests nobody answered within WAIT_DAYS become `expired`, and plans and stacks in progress move on (written when read, so no
    timer is needed: the teacher's list and the student's status both advance them)."""
    out = []
    for e in entries:
        if e["state"] in OPEN and e["created_at"] < now - WAIT_DAYS * _day():
            _transition(e, "expired", now, by="platform")
            e = _db().get(e["pk"])
        else:
            e = advance(e, now)
        out.append(e)
    return out


def _save_fields(entry, now, **fields):
    """Store a change that is not a change of state (a plan that moved on). Same conditional write on rev."""
    fresh = dict(entry, updated_at=now, rev=entry["rev"] + 1, **fields)
    return fresh if _db().replace_if(fresh, "rev", entry["rev"]) else _db().get(entry["pk"])


def advance(entry, now):
    """One step for a request with AWS work: a plan being created becomes ready (or failed); a stack being changed becomes done (the
    grant is written, the functions are pointed at the app role, the request is approved) or failed. Safe to call repeatedly."""
    import provisioner
    plan = entry.get("plan")
    if not plan:
        return entry
    if entry["state"] in OPEN and plan.get("status") == "creating":
        fresh = provisioner.read_plan(plan)
        return _save_fields(entry, now, plan=fresh) if fresh != plan else entry
    if entry["state"] in BUSY:
        state, detail = provisioner.stack_state(plan["stack"])
        if state == "working":
            return entry
        if state == "failed":
            _transition(entry, "failed", now, by="platform", error=detail)
            _log("provision_failed", token_id=entry["token_id"], request_id=entry["id"])
            return _db().get(entry["pk"])
        _finish(entry, detail, now)
        return _db().get(entry["pk"])
    return entry


OUTPUTS_OF = {"queue": ("QueueUrl", "QueueArn"), "schedule": ("ScheduleName",), "table": ("TableName", "TableArn"),
              "bucket": ("BucketName",), "email": ("EmailFrom",)}


def _finish(entry, outputs, now):
    """The stack is done: record the grants (with the outputs each needs), point the functions at the app role, close the request."""
    import portal
    import provisioner
    item = portal.get_token(entry["token_id"])
    grants = capabilities.grants(item)
    asked = {i["capability"] for i in entry["items"]}
    for cid, params in (entry["plan"].get("wanted") or {}).items():
        before = grants.get(cid) or {}
        grants[cid] = {"params": params, "outputs": {k: outputs[k] for k in OUTPUTS_OF.get(cid, ()) if k in outputs},
                       "granted_at": now if cid in asked else before.get("granted_at", now),
                       "request_id": entry["id"] if cid in asked else before.get("request_id", entry["id"])}
        if before.get("paused"):  # a pause (teacher, cap, expiry) outlives a change of numbers
            grants[cid].update(paused=before["paused"], paused_at=before.get("paused_at", now))
    item = portal.db().update(item["pk"], {"grants": grants, "category": "admin",
                                           "app_stack": {"stack": entry["plan"]["stack"], "outputs": outputs, "updated_at": now}})
    try:
        provisioner.apply(item)
        applied = True
    except Exception as error:  # the grant stands; the next publish (or the next look) sets the role and variables
        _log("apply_later", token_id=entry["token_id"], error=type(error).__name__)
        applied = False
    _transition(entry, "approved", now, by="platform", functions_updated=applied)
    _log("provisioned", token_id=entry["token_id"], request_id=entry["id"])
    import extras
    for cid in sorted(asked & set(entry["plan"].get("wanted") or {})):
        extras.audit("granted", item, now, by="teacher", capability=cid, request_id=entry["id"])


def student_view(entry):
    """What the student (and their editor) sees of a request: their own text, the state, the teacher's answer."""
    review = entry.get("review") or {}
    return {"id": entry["id"], "state": entry["state"], "created_at": entry["created_at"], "updated_at": entry["updated_at"],
            "error": entry.get("error", "") if entry["state"] == "failed" else "",
            "items": _shown_items(entry["items"]), "justification": entry["justification"], "drafted_by": entry["drafted_by"],
            "answer": {"reason": review.get("reason", ""), "at": review.get("at"),
                       "adjusted": bool(review.get("adjusted_from")), "asked_items": _shown_items(review["adjusted_from"]) if review.get("adjusted_from") else None}}


def _shown_items(items):
    out = []
    for it in items:
        spec = CATALOGUE.get(it["capability"], {"params": {}, "title": it["capability"]})
        out.append({"capability": it["capability"], "title": spec["title"], "est_monthly_usd": _usd(it.get("est_monthly_micro")),
                    "params": {k: student_limits._from_store(spec["params"].get(k, ""), v) for k, v in (it.get("params") or {}).items()},
                    "proposal": it.get("proposal")})
    return out


def student_list(item, now):
    entries = sorted(_expire_old(_own(item["id"]), now), key=lambda e: -e["created_at"])
    item = _db().get(item["pk"]) or item  # a request that just finished changed the grants and the category
    import extras
    return {"category": category(item), "capabilities": catalogue_view(item, now), "requests": [student_view(e) for e in entries[:20]],
            "extras": extras.student_view(item, now)}


def submit(item, body, now, by_teacher=False):
    """Student: send a request. Nothing changes until the teacher answers.

    by_teacher (phase R4): the teacher adds an extra to a project themselves (their own `admin` app, or a student's), through the
    same request, plan and approval, so it is checked and recorded the same way. No e-mail; the reason may be short."""
    if item.get("revoked"):
        raise _error(409, "This project is revoked, so nothing can be requested.")
    items = _items(body.get("items"), item, now)
    if by_teacher:
        goal = _text((body.get("justification") or {}).get("goal") or "Added by the teacher", "a goal", True)
        body = dict(body, justification={"goal": goal, "why_needed": "The teacher added it."})
    justification = _justification(body)
    drafted_by = "teacher" if by_teacher else body.get("drafted_by") if body.get("drafted_by") in ("ai", "student") else "student"
    mine = _expire_old(_own(item["id"]), now)
    if any(e["state"] in OPEN + BUSY for e in mine):
        raise _error(409, "A request is already waiting for your teacher. Wait for the answer, or withdraw it first.")
    if sum(1 for e in mine if e["created_at"] >= now - _day()) >= PER_DAY:
        raise _error(429, f"At most {PER_DAY} requests a day. Try again tomorrow.")
    request_id = secrets.token_hex(8)
    wanted = _wanted(item, items)
    plan = None
    if wanted is not None:
        import provisioner
        plan = provisioner.start_plan(item["slug"], wanted, request_id, paused=capabilities.paused_ids(item))
    entry = {"pk": _key(item["id"], request_id), "id": request_id, "token_id": item["id"], "slug": item["slug"],
             "student_name": item.get("student_name", ""), "kind": "capabilities", "state": "awaiting_review", "rev": 1,
             "created_at": now, "updated_at": now, "items": items, "justification": justification, "drafted_by": drafted_by,
             "history": [{"at": now, "from": None, "to": "awaiting_review", "by": "teacher" if by_teacher else "student"}]}
    if plan:
        entry["plan"] = plan
    _db().put(entry, if_absent=True)
    _log("submitted", token_id=item["id"], request_id=request_id, capabilities=[i["capability"] for i in items], drafted_by=drafted_by)
    if not by_teacher:
        notify_teacher(item, items, now)
    return entry


def withdraw(item, request_id, now):
    entry = _find(item["id"], request_id)
    if entry["state"] not in OPEN:
        raise _error(409, "This request was already answered.")
    if not _transition(entry, "withdrawn", now, by="student"):
        raise _error(409, "This request changed just now. Look again.")
    _log("withdrawn", token_id=item["id"], request_id=request_id)
    return _db().get(entry["pk"])


# ---------------------------------------------------------------- state changes

def _find(token_id, request_id):
    import re
    entry = _db().get(_key(token_id, request_id)) if re.fullmatch(r"[0-9a-f]{16}", request_id or "") else None
    if not entry:
        raise _error(404, "There is no such request.")
    return entry


def _transition(entry, to, now, by, **fields):
    """One conditional write: only if nobody changed the request since it was read. Returns True when it was written."""
    fresh = dict(entry, state=to, updated_at=now, rev=entry["rev"] + 1,
                 history=(entry.get("history") or []) + [{"at": now, "from": entry["state"], "to": to, "by": by}], **fields)
    if to in CLOSED:
        fresh["ttl"] = now + KEEP_DAYS * _day()
    return _db().replace_if(fresh, "rev", entry["rev"])


# ---------------------------------------------------------------- the teacher's side

def teacher_view(entry, item, now):
    rows = _rows(item, now) if item else {}
    shown = []
    for it in entry["items"]:
        spec = CATALOGUE[it["capability"]]
        params = []
        for name, key in spec["params"].items():
            info = _param(item or {}, it["capability"], name, rows)
            asked = it["params"].get(name)
            params.append({"name": name, "label": info["label"], "current": info["value"],
                           "asked": student_limits._from_store(key, asked) if asked is not None else None,
                           "minimum": info["minimum"], "maximum": info["maximum"], "integer": info["integer"], "unit": info["unit"]})
        shown.append({"capability": it["capability"], "title": spec["title"], "what": spec["what"], "kind": spec["kind"], "proposal": it.get("proposal"),
                      "on": _is_on(item or {}, it["capability"], rows), "est_monthly_usd": _usd(it.get("est_monthly_micro")), "params": params})
    review = entry.get("review") or {}
    plan = entry.get("plan")
    plan_view = None if not plan else {
        "status": plan.get("status"), "plan_id": plan.get("plan_id"), "stack": plan.get("stack"), "kind": plan.get("kind"),
        "changes": plan.get("items") or [], "problems": plan.get("problems") or [], "permissions": plan.get("permissions") or [],
        "error": plan.get("error", ""), "no_change": bool(plan.get("no_change"))}
    return {"id": entry["id"], "token_id": entry["token_id"], "slug": entry["slug"], "student_name": entry.get("student_name", ""),
            "state": entry["state"], "created_at": entry["created_at"], "updated_at": entry["updated_at"], "drafted_by": entry["drafted_by"],
            "justification": entry["justification"], "items": shown, "category": category(item) if item else "user", "plan": plan_view,
            "error": entry.get("error", ""),
            "review": {"reason": review.get("reason", ""), "at": review.get("at"), "adjusted": bool(review.get("adjusted_from"))}}


def teacher_list(now):
    """Waiting requests oldest first, then the 20 most recently answered."""
    import portal
    tokens = {i["id"]: i for i in portal.db().list_prefix("tok#")}
    entries = _expire_old(portal.db().list_prefix(PREFIX), now)
    waiting = sorted((e for e in entries if e["state"] in OPEN + BUSY and not (tokens.get(e["token_id"]) or {}).get("revoked")), key=lambda e: e["created_at"])
    recent = sorted((e for e in entries if e["state"] in CLOSED), key=lambda e: -e["updated_at"])[:20]
    return {"waiting": [teacher_view(e, tokens.get(e["token_id"]), now) for e in waiting],
            "recent": [teacher_view(e, tokens.get(e["token_id"]), now) for e in recent]}


def _open_for_teacher(item, request_id):
    if item.get("revoked"):
        raise _error(409, "This project is revoked.")
    entry = _find(item["id"], request_id)
    if entry["state"] not in OPEN:
        raise _error(409, "This request was already answered.")
    return entry


def approve(item, request_id, body, now):
    """Teacher: approve as asked, or with changes (`items`: the same capabilities or fewer, other numbers).

    Features run their own save functions (the switch first if it is off, then each number). AWS capabilities need the plan: the body
    must carry the `plan_id` the teacher was shown, and the change set runs only if CloudFormation still holds exactly that plan. An
    adjustment that changes the AWS part makes a new plan instead and returns ("replanned", item): the teacher looks at it and approves
    again. Returns ("approved" | "provisioning" | "replanned", item)."""
    import portal
    import provisioner
    entry = _open_for_teacher(item, request_id)
    items = entry.get("adjusted_items") or entry["items"]
    adjusted_from = entry["items"] if entry.get("adjusted_items") else None
    if isinstance(body.get("items"), list):  # a kept proposal keeps its text (the page sends only ids and numbers)
        texts = {i["capability"]: i.get("proposal") for i in entry["items"] if i.get("proposal")}
        body = dict(body, items=[dict(r, proposal=r.get("proposal") or texts.get(r.get("capability"))) if isinstance(r, dict) and r.get("capability") in texts else r
                                 for r in body["items"]])
    if body.get("items") is not None:
        new_items = _items(body["items"], item, now, allowed={i["capability"] for i in entry["items"]})
        if new_items != items:
            adjusted_from, items = entry["items"], new_items
            wanted = _wanted(item, items)
            old_wanted = (entry.get("plan") or {}).get("wanted")
            if wanted is not None and wanted != old_wanted:
                attempt = int((entry.get("plan") or {}).get("attempt", 1)) + 1
                plan = dict(provisioner.start_plan(item["slug"], wanted, request_id, attempt=attempt, paused=capabilities.paused_ids(item)), attempt=attempt)
                if not _save_fields(entry, now, plan=plan, adjusted_items=items).get("plan", {}).get("change_set_id") == plan["change_set_id"]:
                    raise _error(409, "This request changed just now. Look again.")
                _log("replanned", token_id=item["id"], request_id=request_id)
                return "replanned", portal.get_token(item["id"])
            if wanted is None and entry.get("plan"):
                entry = _save_fields(entry, now, plan=None, adjusted_items=items)
    wanted = _wanted(item, items)
    plan = entry.get("plan") if wanted is not None else None
    executed = None
    if plan and plan.get("status") == "ready" and provisioner.is_stale(plan):
        # the app's stack changed after this plan was made (a pause, a resume, another grant): make a new one to look at
        attempt = int(plan.get("attempt", 1)) + 1
        fresh = dict(provisioner.start_plan(item["slug"], wanted, request_id, attempt=attempt, paused=capabilities.paused_ids(item)), attempt=attempt)
        if _save_fields(entry, now, plan=fresh, adjusted_items=items if adjusted_from else None).get("plan", {}).get("change_set_id") != fresh["change_set_id"]:
            raise _error(409, "This request changed just now. Look again.")
        _log("replanned_stale", token_id=item["id"], request_id=request_id)
        return "replanned", portal.get_token(item["id"])
    if plan:
        plan = provisioner.read_plan(plan)
        executed = provisioner.execute(plan, body.get("plan_id"))
    for it in sorted(items, key=lambda i: len(CATALOGUE[i["capability"]].get("needs", []))):  # backend before what needs it
        spec = CATALOGUE[it["capability"]]
        if spec["kind"] != "feature":
            continue
        current = portal.get_token(item["id"])
        if not _rows(current, now).get(spec["switch"], {}).get("value"):
            student_limits._setter(current, spec["switch"], True, now)()
        for name, stored in it["params"].items():
            key = spec["params"][name]
            student_limits._setter(portal.get_token(item["id"]), key, student_limits._from_store(key, stored), now)()
    review = {"decision": "adjusted" if adjusted_from else "approved", "by": "teacher", "at": now,
              "reason": str(body.get("reason") or "").strip()[:MAX_REASON]}
    if adjusted_from:
        review["adjusted_from"] = adjusted_from
    busy = executed is not None and not executed.get("no_change")
    fields = {"items": items, "review": review}
    if executed is not None:
        fields["plan"] = executed
    if not _transition(entry, "provisioning" if busy else "approved", now, by="teacher", **fields):
        raise _error(409, "This request changed just now. Look again.")
    if not busy and any(CATALOGUE[i["capability"]]["kind"] != "proposal" for i in items):
        portal.db().update(item["pk"], {"category": "admin"})
    if any(CATALOGUE[i["capability"]]["kind"] == "proposal" for i in items):
        import extras
        extras.audit("proposal_noted", item, now, by="teacher", request_id=request_id)
    _log("approved", token_id=item["id"], request_id=request_id, adjusted=bool(adjusted_from), provisioning=busy,
         capabilities=[i["capability"] for i in items])
    return ("provisioning" if busy else "approved"), portal.get_token(item["id"])


def answer(item, request_id, body, now, to):
    """Teacher: `changes_requested` (needs a reason: what to change) or `denied` (reason optional). Nothing is changed."""
    entry = _open_for_teacher(item, request_id)
    reason = str(body.get("reason") or "").strip()[:MAX_REASON]
    if to == "changes_requested" and not reason:
        raise _error(400, "Say what should change (the student and their AI read it).")
    review = {"decision": to, "by": "teacher", "at": now, "reason": reason}
    if not _transition(entry, to, now, by="teacher", review=review):
        raise _error(409, "This request changed just now. Look again.")
    _log(to, token_id=item["id"], request_id=request_id)
    return item


# ---------------------------------------------------------------- telling the teacher

def notify_teacher(item, items, now):
    """E-mail through the alert topic, at most one every 10 minutes for the whole class (the Requests tab always shows them all).
    Only the project's address and capability names go in the mail: the student's text stays on the teacher page. Best effort."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return False
    bucket = int(now) // NOTIFY_EVERY_SECONDS
    if _db().counter_add(f"rrnotify#{bucket}", 1, limit=1, ttl=int(now) + 2 * NOTIFY_EVERY_SECONDS, now=now) is None:
        return False
    try:
        import boto3
        names = ", ".join(CATALOGUE[i["capability"]]["title"] for i in items)
        boto3.client("sns").publish(
            TopicArn=topic, Subject="A student asks for more of the platform"[:99],
            Message=(f"Project {item['slug']} asks for: {names}.\n\nOpen the teacher page, Requests tab, to read why and to approve, "
                     f"adjust, ask for changes or decline. Requests in the next {NOTIFY_EVERY_SECONDS // 60} minutes are not e-mailed "
                     f"separately.\nSent {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(now))}."))
        return True
    except Exception as error:  # an e-mail must never fail the request
        _log("notify_failed", error=type(error).__name__)
        return False
