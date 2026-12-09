"""Resource requests (phase R1 of docs/future/ADMIN_APPROVAL_PLAN.md): a student's AI editor asks for more of the platform, the teacher answers.

A request names one or more **capabilities** from the catalogue below, with optional numbers, and a justification (the goal, why it is
needed, what else was considered). It never changes anything by itself. The teacher approves it as asked, approves it with changes
(adjust: lower numbers, fewer items), asks for changes, or declines it. Approval runs the same save functions as the teacher's own
buttons (through `student_limits._setter`), so range checks and side effects are exactly the ones the teacher page has.

In R1 the catalogue holds only the platform's existing features; later phases add capabilities that create AWS resources per app.
The first approved request marks the project as an `admin` app (category on the token item); a project never asked for anything
stays a `user` app.

Storage: one item per request in the tokens table, `rr#<token id>#<request id>`. Every change of state is one conditional write on
the item's `rev`, so two answers at once cannot both win. The justification is the student's (or their AI's) text: it is shown to
the teacher as quoted text, never put in the alert e-mail, never logged.
"""
import json
import os
import secrets
import time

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
CLOSED = ("approved", "changes_requested", "denied", "withdrawn", "expired")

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


def catalogue_view(item, now):
    """Every capability with whether it is on for this project, its numbers now, and the ranges that may be asked for."""
    rows = _rows(item, now)
    out = []
    for cid, entry in CATALOGUE.items():
        switch = rows.get(entry["switch"], {})
        params = []
        for name, key in entry["params"].items():
            row = rows.get(key, {})
            params.append({"name": name, "label": row.get("label", key), "value": row.get("value"),
                           "minimum": row.get("minimum"), "maximum": row.get("maximum"), "integer": row.get("integer", True), "unit": row.get("unit")})
        out.append({"id": cid, "title": entry["title"], "what": entry["what"], "on": bool(switch.get("value")),
                    "needs": entry.get("needs", []), "params": params})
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
        if not isinstance(params, dict):
            raise _error(400, "params must be an object.")
        clean = {}
        for name, value in params.items():
            if name not in spec["params"]:
                raise _error(400, f"{cid} has no number called {str(name)[:40]!r}. It has: {', '.join(spec['params']) or 'none'}.")
            clean[name] = student_limits._checked_number(spec["params"][name], value)
        switch_on = bool(rows.get(spec["switch"], {}).get("value"))
        if switch_on and not clean:
            raise _error(400, f"{spec['title']} is already on. Ask for a number to change, or leave it out.")
        out.append({"capability": cid, "params": {k: student_limits._to_store(spec["params"][k], v) for k, v in clean.items()},
                    "est_monthly_micro": _estimate(cid, clean, rows)})
    return out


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
    """Requests nobody answered within WAIT_DAYS become `expired` (written when read, so no timer is needed)."""
    out = []
    for e in entries:
        if e["state"] in OPEN and e["created_at"] < now - WAIT_DAYS * _day():
            _transition(e, "expired", now, by="platform")
            e = _db().get(e["pk"])
        out.append(e)
    return out


def student_view(entry):
    """What the student (and their editor) sees of a request: their own text, the state, the teacher's answer."""
    review = entry.get("review") or {}
    return {"id": entry["id"], "state": entry["state"], "created_at": entry["created_at"], "updated_at": entry["updated_at"],
            "items": _shown_items(entry["items"]), "justification": entry["justification"], "drafted_by": entry["drafted_by"],
            "answer": {"reason": review.get("reason", ""), "at": review.get("at"),
                       "adjusted": bool(review.get("adjusted_from")), "asked_items": _shown_items(review["adjusted_from"]) if review.get("adjusted_from") else None}}


def _shown_items(items):
    out = []
    for it in items:
        spec = CATALOGUE.get(it["capability"], {"params": {}, "title": it["capability"]})
        out.append({"capability": it["capability"], "title": spec["title"], "est_monthly_usd": _usd(it.get("est_monthly_micro")),
                    "params": {k: student_limits._from_store(spec["params"].get(k, ""), v) for k, v in (it.get("params") or {}).items()}})
    return out


def student_list(item, now):
    entries = sorted(_expire_old(_own(item["id"]), now), key=lambda e: -e["created_at"])
    return {"category": category(item), "capabilities": catalogue_view(item, now), "requests": [student_view(e) for e in entries[:20]]}


def submit(item, body, now):
    """Student: send a request. Nothing changes until the teacher answers."""
    if item.get("revoked"):
        raise _error(409, "This project is revoked, so nothing can be requested.")
    items = _items(body.get("items"), item, now)
    justification = _justification(body)
    drafted_by = body.get("drafted_by") if body.get("drafted_by") in ("ai", "student") else "student"
    mine = _expire_old(_own(item["id"]), now)
    if any(e["state"] in OPEN for e in mine):
        raise _error(409, "A request is already waiting for your teacher. Wait for the answer, or withdraw it first.")
    if sum(1 for e in mine if e["created_at"] >= now - _day()) >= PER_DAY:
        raise _error(429, f"At most {PER_DAY} requests a day. Try again tomorrow.")
    request_id = secrets.token_hex(8)
    entry = {"pk": _key(item["id"], request_id), "id": request_id, "token_id": item["id"], "slug": item["slug"],
             "student_name": item.get("student_name", ""), "kind": "capabilities", "state": "awaiting_review", "rev": 1,
             "created_at": now, "updated_at": now, "items": items, "justification": justification, "drafted_by": drafted_by,
             "history": [{"at": now, "from": None, "to": "awaiting_review", "by": "student"}]}
    _db().put(entry, if_absent=True)
    _log("submitted", token_id=item["id"], request_id=request_id, capabilities=[i["capability"] for i in items], drafted_by=drafted_by)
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
            row = rows.get(key, {})
            asked = it["params"].get(name)
            params.append({"name": name, "label": row.get("label", key), "current": row.get("value"),
                           "asked": student_limits._from_store(key, asked) if asked is not None else None,
                           "minimum": row.get("minimum"), "maximum": row.get("maximum"), "integer": row.get("integer", True), "unit": row.get("unit")})
        shown.append({"capability": it["capability"], "title": spec["title"], "what": spec["what"],
                      "on": bool(rows.get(spec["switch"], {}).get("value")), "est_monthly_usd": _usd(it.get("est_monthly_micro")), "params": params})
    review = entry.get("review") or {}
    return {"id": entry["id"], "token_id": entry["token_id"], "slug": entry["slug"], "student_name": entry.get("student_name", ""),
            "state": entry["state"], "created_at": entry["created_at"], "updated_at": entry["updated_at"], "drafted_by": entry["drafted_by"],
            "justification": entry["justification"], "items": shown, "category": category(item) if item else "user",
            "review": {"reason": review.get("reason", ""), "at": review.get("at"), "adjusted": bool(review.get("adjusted_from"))}}


def teacher_list(now):
    """Waiting requests oldest first, then the 20 most recently answered."""
    import portal
    tokens = {i["id"]: i for i in portal.db().list_prefix("tok#")}
    entries = _expire_old(portal.db().list_prefix(PREFIX), now)
    waiting = sorted((e for e in entries if e["state"] in OPEN and not (tokens.get(e["token_id"]) or {}).get("revoked")), key=lambda e: e["created_at"])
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
    """Teacher: approve as asked, or with changes (`items`: the same capabilities or fewer, other numbers). Each item runs the feature's
    own save function: the switch first (if it is off), then each number. A failure leaves the request waiting; whatever was already
    saved stays saved, as with the teacher's own buttons."""
    import portal
    entry = _open_for_teacher(item, request_id)
    adjusted_from = None
    items = entry["items"]
    if body.get("items") is not None:
        items = _items(body["items"], item, now, allowed={i["capability"] for i in entry["items"]})
        if items != entry["items"]:
            adjusted_from = entry["items"]
    order = sorted(items, key=lambda i: len(CATALOGUE[i["capability"]].get("needs", [])))  # backend before jobs
    for it in order:
        spec = CATALOGUE[it["capability"]]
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
    if not _transition(entry, "approved", now, by="teacher", items=items, review=review):
        raise _error(409, "This request changed just now. Look again.")
    portal.db().update(item["pk"], {"category": "admin"})
    _log("approved", token_id=item["id"], request_id=request_id, adjusted=bool(adjusted_from), capabilities=[i["capability"] for i in items])
    return portal.get_token(item["id"])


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
