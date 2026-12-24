"""The student's read-only view of the settings the teacher made for their project, and the student's requests to change them.

The table is built here, once, from the same item fields the feature modules read and write, so it cannot disagree with them.
A student never changes a value. A request waits on the token item until the teacher answers it. Approval runs the feature's own
save function (the same one the teacher's buttons call), so range checks and side effects (keys, function updates) are the same.

Nothing in this module returns a key, a secret, a file name, a stored value or anyone else's data: only numbers, on/off switches,
dates and the student's own requests.

Requests are kept on the token item as `limit_requests`. Values are stored as whole numbers (AI spend in micro-dollars), because
DynamoDB does not take Python floats.
"""
import json
import secrets

import platform_settings

AI_CAP = "ai.defaultLimitUsd"
FEATURE_PREFIX = "feature."
KNOWLEDGE_PREFIX = "knowledge.student."

KNOWLEDGE_LABELS = {
    "collections": "Shelves",
    "documents": "Books",
    "passages": "Passages",
    "stored_mb": "Book space (MB)",
    "upload_mb": "Largest book (MB)",
    "searches_limit": "Searches allowance",
    "embed_tokens": "Reading allowance (tokens)",
}


def _log(what, **details):
    """Structured line for the platform logs. Never the note text, never a value that is a secret."""
    print(json.dumps({"level": "info", "student_limits": what, **details}))


# ---------------------------------------------------------------- rows (what the student sees)

def _switch(key, group, label, on):
    """An on/off feature. A student may ask to switch on a feature that is off; switching off is the teacher's decision."""
    return {"key": key, "group": group, "label": label, "kind": "switch", "value": bool(on), "requestable": not bool(on)}


def _number(key, group, label, value):
    """A limit the teacher sets. The range is the registry's, the same one the teacher's validators use.
    `integer` and `unit` only tell the page how to show and type the number; they do not limit anything."""
    return {"key": key, "group": group, "label": label, "kind": "number", "value": value,
            "minimum": platform_settings.minimum(key), "maximum": platform_settings.maximum(key), "requestable": True,
            "integer": _is_integer_setting(key), "unit": "usd" if key == AI_CAP else None}


def _info(group, label, value, kind="info"):
    """A fact the teacher set that is not a limit (a period, a date, a model). Shown, never requested. kind "date" is an epoch time."""
    return {"key": None, "group": group, "label": label, "kind": kind, "value": value, "requestable": False}


def rows(item, now):
    """One row per setting of this project the teacher can set, in the order the student sees them."""
    import ai
    import backends
    import jobs
    import knowledge
    import storage
    import traces

    backend, job, ai_settings = backends.settings(item), jobs.limits(item), ai.settings(item)
    store, know, trace = storage.limits(item), knowledge.limits(item), traces.settings(item)
    cap_micro = ai_settings.get("limit_micro", round(ai.default_limit_usd() * ai.MICRO))
    out = [
        _info("Access", "Expires on", item["expires_at"], kind="date"),
        _switch("feature.domain", "Access", "Own domain allowed", item.get("domain_enabled")),
        _switch("feature.backend", "Backend", "Backend switched on", backend.get("enabled")),
        _number("backend.runs", "Backend", "Runs allowance", backend.get("runs_limit", backends.DEFAULT_RUNS)),
        _info("Backend", "Runs period", backend.get("runs_period", "month")),
        _switch("feature.jobs", "Background jobs", "Jobs switched on", job["enabled"]),
        _number("jobs.perDay", "Background jobs", "Jobs per day", job["per_day"]),
        _number("jobs.concurrent", "Background jobs", "Jobs at once", job["concurrent"]),
        _number("jobs.minutes", "Background jobs", "Minutes per job", job["minutes"]),
        _switch("feature.ai", "Platform AI", "AI switched on", ai_settings.get("enabled")),
        _number(AI_CAP, "Platform AI", "Spending cap (US dollars)", cap_micro / ai.MICRO),
        _info("Platform AI", "Cap period", ai_settings.get("period", "month")),
        _info("Platform AI", "Model", ai.model_of(item)),
        _switch("feature.storage", "Storage", "Storage switched on", storage.settings(item).get("enabled")),
        _number("storage.dataMB", "Storage", "Database space (MB)", store["data_mb"]),
        _number("storage.filesMB", "Storage", "File space (MB)", store["files_mb"]),
        _number("storage.ops", "Storage", "Operations allowance", store["ops_limit"]),
        _info("Storage", "Operations period", store["ops_period"]),
        _switch("feature.knowledge", "Platform knowledge", "Books switched on", knowledge.settings(item).get("enabled")),
    ]
    out += [_number(KNOWLEDGE_PREFIX + name, "Platform knowledge", KNOWLEDGE_LABELS.get(name, name), know[name]) for name in knowledge.BOUNDS]
    out += [
        _info("Platform knowledge", "Searches period", know.get("searches_period")),
        _number("traces.dailyLimit", "Traces", "Traces per day", trace["daily_limit"]),
        _info("Traces", "Days a trace is kept", trace["retention_days"]),
    ]
    pending = _pending_by_key(item)
    for row in out:
        if row["key"] in pending:
            row["pending"] = pending[row["key"]]
    return out


def view(item, now):
    """The block the token view carries: the rows and the student's own requests, newest first."""
    return {"rows": rows(item, now), "requests": [_student_request(e) for e in _kept(item, now)][::-1]}


def _student_request(entry):
    """What the student sees of one of their requests. The note is their own text; the teacher's reason is shown too."""
    return {"id": entry["id"], "setting": entry["setting"], "value": _from_store(entry["setting"], entry["value"]),
            "note": entry.get("note", ""), "state": entry["state"], "created_at": entry["created_at"],
            "resolved_at": entry.get("resolved_at"), "reason": entry.get("reason", "")}


def _pending_by_key(item):
    out = {}
    for entry in item.get("limit_requests") or []:
        if entry["state"] == "pending":
            out[entry["setting"]] = {"id": entry["id"], "value": _from_store(entry["setting"], entry["value"]), "created_at": entry["created_at"]}
    return out


# ---------------------------------------------------------------- values: validation and storage form

def _is_integer_setting(key):
    return key != AI_CAP


def _checked_number(key, value):
    """A number the registry allows for this setting. Returns the value in the form the save function takes."""
    import portal
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise portal.PortalError(400, "The value must be a number.")
    if _is_integer_setting(key) and value != int(value):
        raise portal.PortalError(400, "The value must be a whole number.")
    low, high = platform_settings.minimum(key), platform_settings.maximum(key)
    if not low <= value <= high:
        raise portal.PortalError(400, f"The value must be from {low} to {high}.")
    return int(value) if _is_integer_setting(key) else float(value)


def _to_store(key, value):
    """Whole numbers only: AI spend in micro-dollars, everything else as it is. Switches are stored as true."""
    import ai
    if isinstance(value, bool):
        return value
    if key == AI_CAP:
        return round(value * ai.MICRO)
    return value


def _from_store(key, stored):
    import ai
    if isinstance(stored, bool) or stored is None:
        return stored
    if key == AI_CAP:
        return stored / ai.MICRO
    return stored


# ---------------------------------------------------------------- the student's requests

def _kept(item, now):
    """Requests still shown (pending or answered). The registry's request life applies to both, as its help text says."""
    import portal
    cutoff = now - platform_settings.value("identity.requestTtlDays") * portal.DAY
    return [e for e in (item.get("limit_requests") or []) if (e.get("resolved_at") or e["created_at"]) >= cutoff]


def _requestable(item, now):
    return {row["key"]: row for row in rows(item, now) if row["requestable"]}


def request(item, body, now):
    """Student: ask the teacher to change one setting. Changes nothing until the teacher approves."""
    import portal
    key = body.get("setting")
    note = str(body.get("note") or "").strip()
    if item.get("revoked"):
        raise portal.PortalError(409, "This project is revoked, so nothing can be requested.")
    if len(note) > 300:
        raise portal.PortalError(400, "The note is too long (max 300 characters).")
    row = _requestable(item, now).get(key)
    if row is None:
        raise portal.PortalError(400, "That setting cannot be requested. Ask an admin.")
    if row["kind"] == "switch":
        value = True
    else:
        value = _checked_number(key, body.get("value"))
        if _to_store(key, value) == _to_store(key, row["value"]):
            raise portal.PortalError(400, "That is already the value. Choose a different one.")
    if key in _pending_by_key(item):
        raise portal.PortalError(409, "You already asked for this setting. An admin will answer first.")
    entry = {"id": secrets.token_hex(8), "setting": key, "value": _to_store(key, value), "note": note,
             "state": "pending", "created_at": now}
    entries = _kept(item, now) + [entry]
    updated = portal.db().update(item["pk"], {"limit_requests": entries})
    _log("requested", token_id=item["id"], setting=key, request_id=entry["id"])
    return updated


# ---------------------------------------------------------------- the teacher's side

def _setter(item, key, value, now):
    """The save function the teacher's own button uses for this setting, bound to the value to set."""
    import ai
    import backends
    import domains
    import knowledge
    import portal
    import storage
    import traces
    if key.startswith(KNOWLEDGE_PREFIX):
        name = key[len(KNOWLEDGE_PREFIX):]
        return lambda: knowledge.set_knowledge(item, {name: value}, now)
    table = {
        "feature.backend": lambda: backends.set_backend(item, {"enabled": value}, now),
        "backend.runs": lambda: backends.set_backend(item, {"runs_limit": value}, now),
        "feature.jobs": lambda: backends.set_backend(item, {"jobs_enabled": value}, now),
        "jobs.perDay": lambda: backends.set_backend(item, {"jobs_per_day": value}, now),
        "jobs.concurrent": lambda: backends.set_backend(item, {"jobs_concurrent": value}, now),
        "jobs.minutes": lambda: backends.set_backend(item, {"jobs_minutes": value}, now),
        "feature.ai": lambda: ai.set_ai(item, {"enabled": value}, now),
        AI_CAP: lambda: ai.set_ai(item, {"limit_usd": value}, now),
        "feature.storage": lambda: storage.set_storage(item, {"enabled": value}, now),
        "storage.dataMB": lambda: storage.set_storage(item, {"data_mb": value}, now),
        "storage.filesMB": lambda: storage.set_storage(item, {"files_mb": value}, now),
        "storage.ops": lambda: storage.set_storage(item, {"ops_limit": value}, now),
        "feature.knowledge": lambda: knowledge.set_knowledge(item, {"enabled": value}, now),
        "traces.dailyLimit": lambda: traces.set_settings(item, {"daily_limit": value}),
        "feature.domain": lambda: domains.set_access(item, value),
    }
    if key not in table:
        raise portal.PortalError(400, "That setting cannot be changed this way.")
    return table[key]


def _find(entries, request_id):
    for entry in entries:
        if entry["id"] == request_id:
            return entry
    return None


def _answer_entry(item, request_id):
    """The stored request, or a clear error when it is missing or already answered."""
    import portal
    entry = _find(item.get("limit_requests") or [], request_id)
    if entry is None:
        raise portal.PortalError(404, "There is no such request.")
    if entry["state"] != "pending":
        raise portal.PortalError(409, "This request was already answered.")
    return entry


def approve(item, request_id, body, now):
    """Teacher: apply the requested value (or the value the teacher edited in) through the setting's own save function."""
    import portal
    if item.get("revoked"):
        raise portal.PortalError(409, "This project is revoked.")
    entry = _answer_entry(item, request_id)
    key = entry["setting"]
    if key.startswith(FEATURE_PREFIX):  # a switch is only ever requested on, so the teacher approves "on"
        value = True
    else:
        value = _checked_number(key, body["value"]) if "value" in body else _from_store(key, entry["value"])
    _setter(item, key, value, now)()
    fresh = portal.db().get(item["pk"])
    entries = fresh.get("limit_requests") or []
    answered = _find(entries, request_id)
    answered.update(state="approved", resolved_at=now, value=_to_store(key, value))
    updated = portal.db().update(item["pk"], {"limit_requests": entries})
    _log("approved", token_id=item["id"], setting=key, request_id=request_id)
    return updated


def deny(item, request_id, body, now):
    """Teacher: answer no. Nothing is changed."""
    import portal
    entry = _answer_entry(item, request_id)
    entries = portal.db().get(item["pk"]).get("limit_requests") or []
    answered = _find(entries, request_id)
    answered.update(state="declined", resolved_at=now, reason=str(body.get("reason") or "").strip()[:300])
    updated = portal.db().update(item["pk"], {"limit_requests": entries})
    _log("declined", token_id=item["id"], setting=entry["setting"], request_id=request_id)
    return updated


def teacher_pending(items, now):
    """Teacher inbox: every waiting request across the projects, oldest first, with the value that is set now."""
    waiting = []
    for item in items:
        asked = [e for e in item.get("limit_requests") or [] if e["state"] == "pending"]
        if item.get("revoked") or not asked:
            continue
        table = {row["key"]: row for row in rows(item, now) if row["key"]}
        for entry in asked:
            row = table.get(entry["setting"], {})
            waiting.append({
                "token_id": item["id"], "slug": item["slug"], "student_name": item.get("student_name", ""),
                "request": {"id": entry["id"], "setting": entry["setting"], "value": _from_store(entry["setting"], entry["value"]),
                            "note": entry.get("note", ""), "created_at": entry["created_at"]},
                "label": row.get("label", entry["setting"]), "kind": row.get("kind", "switch"), "unit": row.get("unit"),
                "integer": row.get("integer", False), "current": row.get("value"), "minimum": row.get("minimum"), "maximum": row.get("maximum"),
            })
    return sorted(waiting, key=lambda w: w["request"]["created_at"])
