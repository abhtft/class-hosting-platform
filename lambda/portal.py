"""Web portal API: deploy tokens, teacher login, student login.

Teacher (password -> signed session, 8 h):
  POST /api/teacher/login                {username, password}
  GET  /api/admin/tokens
  POST /api/admin/tokens                 {days, student_name?, slug?}   -> plaintext token
  POST /api/admin/tokens/{id}/token      show the project's master token again (master_token.py; projects made before tokens were kept: 404)
  POST /api/admin/tokens/{id}/token/new  a new master token; the old one and its sign-ins stop at once (owner only)
  GET  /api/admin/tokens/{id}/backend/logs?errors=1   the newest log lines of a project's backend, for the owner (the user's route is below)
  POST /api/admin/tokens/{id}/student-session   the teacher's student view: a 1-hour student session, marked "p" (not renewable)
  POST /api/admin/tokens/{id}/revoke
  POST /api/admin/tokens/{id}/extend     {days}
  POST /api/admin/tokens/{id}/offline    take the site offline now (archived, restorable)
  POST /api/admin/tokens/{id}/online     bring a taken-offline site back, expiry unchanged (409 if the token expired or is revoked: extend it instead)
  GET  /api/admin/playground             the Playground: is the GitHub App set up, which projects have a repo (playground.py)
  POST /api/admin/tokens/{id}/playground {enabled}, .../playground/archive|unarchive|release|delete {confirm}   a project's Playground repo
  POST /api/admin/tokens/{id}/build-levels {floor?, ceiling?}   the lowest and highest build level this student may choose; empty inherits the class (build_levels.py)
  GET|POST /api/admin/build-levels  {floor?, ceiling?}   the class-wide lowest and highest build level
  POST /api/student/build-level      {level, editor, minutes, ...}   the kit records the level of the last deploy (best effort)
  POST /api/student/kit              {version, released}   the kit records which kit version the last deploy was made with (best effort, kit versioning V3)
  GET  /api/admin/exports[/{name}?offset&limit&live&slug&status&q]   the export list; one page of sites-status, leads-short or leads-sites as CSV text (exports.py)
  GET  /api/admin/site-feedback[?slug]  POST /api/admin/site-feedback/{id}/done  POST /api/admin/tokens/{id}/site-feedback {enabled}
                                       the Feedback form on student sites: every site's messages, mark done, the per-project switch (site_feedback.py)
  GET  /api/student/site-feedback  POST /api/student/site-feedback/{id}/done   the student's own site's Feedback form messages
  POST /api/admin/tokens/{id}/public-name {name}   a second, public name for the same site (alias.py); an empty name removes it
  POST /api/admin/tokens/{id}/store {tag?, show?, agreed?, card?}   the project tag (test, internal, client, template) and its place on the store (store_list.py)
  GET  /api/store-list               public: the template and client projects the owner ticked "Show on store", as cards
  GET  /api/admin/tokens/{id}/copy   POST {keys}   Copy to dev (copies.py): what would go, and the one-time code for the other platform
  POST /api/admin/copies/look | bring | {id}/publish {from, code}   the other platform's side: bring the packed project in as a zz- copy
  POST /api/copy/look | files | keys {code}   between the two servers, with the one-time code only
  POST /api/admin/tokens/{id}/live {confirm}, .../live/save, .../live/bring-back {version, confirm}, .../release-mode {preview_first}   Make live, save what is live as a version, Bring back; release-mode is kept for older clients: "preview first" is always on (releases.py)
  POST /api/admin/tokens/{id}/release-approval {required}, .../live/approve {confirm}, .../live/decline {note?}   teacher approval of a student's Make live
  GET  /api/admin/requests               pending regeneration requests
  POST /api/admin/tokens/{id}/approve    {days}      new duration counted from now; brings an offline site back
  POST /api/admin/tokens/{id}/deny       {reason?}
  POST /api/admin/tokens/{id}/domain-access   {enabled}   switch custom domains on/off for a student
  POST /api/admin/tokens/{id}/backend    {enabled?, runs_limit?, runs_period?, inflight_per_student?}   backend on/off, run allowance, requests at once
  POST /api/admin/tokens/{id}/ai         {enabled?, limit_usd?, period?, model?, provider? (openrouter|gemini), no_fallback?}   class AI connector (ai.py); {} refreshes usage
  GET  /api/admin/ai-routes              the central AI route list, its version and history (ai_routes.py)
  PUT  /api/admin/ai-routes              {version, lists: {default: [route], images?: [route]}} or {version, reset: true}   save (409 when someone saved in between)
  POST /api/admin/ai-routes/test         {route}   ask one route a tiny question, no fallback
  POST /api/admin/tokens/{id}/storage    {enabled?, data_mb?, files_mb?, ops_limit?, ops_period?}   class storage connector (storage.py)
  POST /api/admin/tokens/{id}/storage/clear   {scope: data | files | all}   delete a student's stored data and/or files
  GET  /api/admin/storage                storage across the class: per student sizes and counts, totals (never the content)
  POST /api/admin/tokens/{id}/knowledge  {enabled?, collections?, documents?, passages?, stored_mb?, upload_mb?, searches_limit?, searches_period?, embed_tokens?}
                                         class knowledge connector (knowledge.py); POST .../knowledge/clear removes all of the student's books
  POST /api/admin/tokens/{id}/traces     {enabled?, level? (metadata|masked|full), retention_days? (30|60|90), student_view? (off|metadata|stored), daily_limit?}   trace settings (traces.py)
  GET /api/admin/worker  the compute worker (one small machine, off by default): state, settings, last run, month estimate;  POST .../worker/start {mode: run|keep}, .../worker/stop, .../worker/settings {daily_enabled, hour_utc, max_minutes}  (worker.py)
  POST /api/admin/tokens/{id}/traces/clear   delete a student's traces now (up to 100 per call: repeat while `more` is true)
  GET  /api/admin/traces/summary[?days]   the last days' numbers (answers, 'the books do not say', errors, tokens, cost) from the daily rollups
  GET  /api/admin/traces/status  how long until the oldest traces expire;  GET /api/admin/traces/export?from&to&slug&shelf&cursor  one page of an archive (whole traces)
  GET  /api/admin/traces[?slug&day&limit&before]   recent traces (summaries, newest first);  GET|DELETE /api/admin/traces/{slug}/{trace_id}   one trace with its steps
  GET  /api/admin/knowledge              the class library and this month's spending against the ceiling
  POST|DELETE /api/admin/knowledge/library/collections[/{name}[/documents[/{id}[/start]]]]   the teacher's class library (knowledge.py admin_route)

Student (the token itself is the login -> signed session, 12 h):
  POST /api/student/login                {token}
  GET  /api/student/me
  POST /api/student/regen-request        {note?}     only in the last WARN_DAYS before expiry, or after it
  POST /api/student/upload-url, /api/student/publish   deploy (handled in app.py)
  POST /api/student/github-deploy        {id_token}  a Playground repo's GitHub OIDC token -> a short deploy token mdg_... (playground.py)
  PUT/DELETE /api/student/domain, GET /api/student/domain/status   custom domain (see domains.py)
  GET/DELETE /api/student/backend, POST .../backend/upload-url|publish, PUT .../backend/env, DELETE .../backend/env/<NAME>,
  GET .../backend/env and PUT .../backend/env/all (the keys editor; also under /api/admin/tokens/{id}/backend/env),
  POST .../backend/preview/upload-url|publish, GET/DELETE .../backend/preview (the preview side, preview_backend.py; 404 unless PreviewEnabled),
  POST /api/student/release-mode {preview_first: true}   kept for kits from 2.23.0: "preview first" is always on with PreviewEnabled, so it changes nothing (releases.py),
  GET .../backend/logs?minutes=&limit=&errors=1                     the newest log lines of the student's backend (see backends.py)
  GET  /api/student/ai                   refresh the AI usage numbers (ai.py)
  POST /api/student/logo-ideas           {prompt, colors?}   one logo idea as SVG from a vector image model, on the student's own AI key (logo_ideas.py)
  GET  /api/student/storage              storage usage including the file count and size (storage.py)
  GET  /api/student/traces[?limit&before]  /{trace_id}   the student's own app's traces, only as the teacher allows (traces.py)
  GET|POST|DELETE /api/student/knowledge[/collections|/{shelf}/documents[/{id}[/start]]]   the student's own book shelf for the kit's folder sync (knowledge.py student_route)
  GET /api/student/projects, GET /{id}, POST /{id}/download|prepare|commit   project sync: source files shared through the bucket (projects.py)
  GET /api/student/sign-in, POST /api/student/sign-in {enabled}   sign-in for the app's visitors: the switch and the addresses to register on Google (auth.py)
  GET|POST /api/admin/projects, GET|POST|DELETE /api/admin/projects/{p|t}/{name}[/file|/restore|/compact]   the teacher's projects

A token is active until expires_at, "expired" (read-only) for GRACE_DAYS, then "offline".
Only a SHA-256 of each token is stored; a master token made since tokens are kept is derived from a stored nonce so the teacher can show it again (master_token.py). Teacher and student sessions use different signing keys.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import platform_settings
import trusted_ip

RESERVED = {"sites", "uploads", "archive", "deploy", "www", "api", "admin", "mail", "ftp", "app", "apps", "static", "assets", "bs", "lenden", "preview", "previews", "clients", "leads", "chat"}  # clients and leads: the client app's addresses (lead_clients.py)
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
PREVIEW_SUFFIX = "-preview"


def valid_slug(slug):
    """True when slug matches SLUG_RE, is not reserved, and does not end with '-preview' (preview host suffix)."""
    return bool(SLUG_RE.match(slug)) and slug not in RESERVED and not slug.endswith(PREVIEW_SUFFIX)
GRACE_DAYS = platform_settings.value("tokens.graceDays")
WARN_DAYS = platform_settings.value("tokens.warnDays")
MAX_DAYS = platform_settings.value("tokens.maxDays")
ROOT_DOMAIN = os.environ.get("ROOT_DOMAIN", "")
TEACHER_SESSION_SECONDS = platform_settings.hours("sessions.teacherHours")
STUDENT_SESSION_SECONDS = platform_settings.hours("sessions.studentHours")
# The teacher's student view: one hour, never renewed (docs/notes/TEACHER-STUDENT-VIEW-PLAN.md). The marker sits inside the signed payload.
STUDENT_PREVIEW_SECONDS = 3600
STUDENT_PREVIEW_MARK = "teacher"
MAX_FAILED_LOGINS = platform_settings.value("sessions.maxFailedLogins")
LOCKOUT_SECONDS = platform_settings.minutes("sessions.lockoutMinutes")
# The teacher ACCOUNT slows down too, whatever address the guesses come from: after ACCOUNT_FREE_FAILURES wrong passwords in a row the next try
# waits ACCOUNT_FIRST_WAIT seconds, doubling with each further wrong password up to ACCOUNT_MAX_WAIT. A right password (or teacher-setup) clears it.
ACCOUNT_FREE_FAILURES = platform_settings.value("sessions.accountFreeFailures")
ACCOUNT_FIRST_WAIT = platform_settings.value("sessions.accountFirstWaitSeconds")
ACCOUNT_MAX_WAIT = platform_settings.minutes("sessions.accountMaxWaitMinutes")
LOGIN_ALERT_SECONDS = platform_settings.minutes("sessions.loginAlertMinutes")
ACCOUNT_FAIL_KEY = "failacct#teacher"
DAY = 86400


class PortalError(Exception):
    def __init__(self, status, message, **extra):
        super().__init__(message)
        self.status = status
        self.extra = extra  # more fields for the error reply, such as the keys editor's "problems" list


# ---------- storage ----------
# One DynamoDB table, string key "pk":  tok#<sha256>  token record,  slug#<slug>  slug lock,  fail#<ip>  login failures.

class DynamoStore:
    def __init__(self, table_name):
        import boto3
        self.table = boto3.resource("dynamodb").Table(table_name)

    def get(self, pk, consistent=False):
        """consistent: see a write made a moment ago for certain (DynamoDB's usual read may still show the record before it)."""
        item = self.table.get_item(Key={"pk": pk}, **({"ConsistentRead": True} if consistent else {})).get("Item")
        return _plain(item) if item else None

    def put(self, item, if_absent=False):
        from botocore.exceptions import ClientError
        extra = {"ConditionExpression": "attribute_not_exists(pk)"} if if_absent else {}
        try:
            self.table.put_item(Item=item, **extra)
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
        return True

    def delete(self, pk):
        self.table.delete_item(Key={"pk": pk})

    def replace_if(self, item, field, expected):
        """Replace the item only if its `field` still equals `expected` (optimistic concurrency). True when replaced."""
        from botocore.exceptions import ClientError
        try:
            self.table.put_item(Item=item, ConditionExpression="#f = :e", ExpressionAttributeNames={"#f": field}, ExpressionAttributeValues={":e": expected})
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise
        return True

    def list_prefix(self, prefix):
        from boto3.dynamodb.conditions import Attr
        items, kwargs = [], {"FilterExpression": Attr("pk").begins_with(prefix)}
        while True:
            page = self.table.scan(**kwargs)
            items.extend(_plain(i) for i in page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return items
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def update(self, pk, fields, remove=()):
        names = {f"#f{i}": k for i, k in enumerate(fields)}
        values = {f":v{i}": v for i, v in enumerate(fields.values())}
        names.update({f"#r{i}": k for i, k in enumerate(remove)})
        expr = ("SET " + ", ".join(f"#f{i} = :v{i}" for i in range(len(fields))) if fields else "") + \
               (" REMOVE " + ", ".join(f"#r{i}" for i in range(len(remove))) if remove else "")
        args = dict(Key={"pk": pk}, UpdateExpression=expr.strip(), ExpressionAttributeNames=names,
                    ConditionExpression="attribute_exists(pk)", ReturnValues="ALL_NEW")
        if values:
            args["ExpressionAttributeValues"] = values
        return _plain(self.table.update_item(**args)["Attributes"])

    def counter_add(self, pk, delta=1, limit=None, ttl=None, now=None):
        """Atomically add to item["count"]. With a limit, the new count may never exceed it: returns the new count,
        or None when the limit would be exceeded (no overshoot, even with parallel callers)."""
        from botocore.exceptions import ClientError
        if limit is not None and limit <= 0:
            return None
        names, values = {"#c": "count", "#u": "updated_at"}, {":d": delta, ":u": int(now if now is not None else time.time())}
        update = "SET #u = :u"
        if ttl is not None:
            names["#t"], values[":t"] = "ttl", ttl
            update += ", #t = :t"
        update += " ADD #c :d"
        extra = {}
        if limit is not None:
            values[":max"] = limit - delta
            extra["ConditionExpression"] = "attribute_not_exists(#c) OR #c <= :max"
        try:
            result = self.table.update_item(Key={"pk": pk}, UpdateExpression=update, ExpressionAttributeNames=names,
                                            ExpressionAttributeValues=values, ReturnValues="UPDATED_NEW", **extra)
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise
        return int(result["Attributes"]["count"])

    def add_fields(self, pk, deltas, ttl=None, now=None):
        """Atomically add each number in `deltas` to its field (made at 0 when missing), and set updated_at (and ttl). Returns nothing."""
        names, values = {"#u": "updated_at"}, {":u": int(now if now is not None else time.time())}
        update = "SET #u = :u"
        if ttl is not None:
            names["#t"], values[":t"] = "ttl", ttl
            update += ", #t = :t"
        adds = []
        for i, (field, delta) in enumerate(deltas.items()):
            names[f"#a{i}"], values[f":a{i}"] = field, delta
            adds.append(f"#a{i} :a{i}")
        if adds:
            update += " ADD " + ", ".join(adds)
        self.table.update_item(Key={"pk": pk}, UpdateExpression=update, ExpressionAttributeNames=names, ExpressionAttributeValues=values)

    def counter_sub(self, pk, now=None):
        """Decrement item["count"] but never below zero. Returns the new count or None if it was already zero."""
        from botocore.exceptions import ClientError
        try:
            result = self.table.update_item(
                Key={"pk": pk}, UpdateExpression="SET #u = :u ADD #c :n", ConditionExpression="#c > :z",
                ExpressionAttributeNames={"#c": "count", "#u": "updated_at"},
                ExpressionAttributeValues={":n": -1, ":z": 0, ":u": int(now if now is not None else time.time())}, ReturnValues="UPDATED_NEW")
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return None
            raise
        return int(result["Attributes"]["count"])


class MemoryStore:
    """Same interface as DynamoStore; used by tests."""

    def __init__(self):
        self.items = {}
        self.lock = threading.Lock()

    def get(self, pk, consistent=False):
        return json.loads(json.dumps(self.items[pk])) if pk in self.items else None

    def put(self, item, if_absent=False):
        if if_absent and item["pk"] in self.items:
            return False
        self.items[item["pk"]] = json.loads(json.dumps(item))
        return True

    def delete(self, pk):
        self.items.pop(pk, None)

    def replace_if(self, item, field, expected):
        with self.lock:
            current = self.items.get(item["pk"])
            if not current or current.get(field) != expected:
                return False
            self.items[item["pk"]] = json.loads(json.dumps(item))
            return True

    def list_prefix(self, prefix):
        return [self.get(pk) for pk in sorted(self.items) if pk.startswith(prefix)]

    def update(self, pk, fields, remove=()):
        self.items[pk].update(json.loads(json.dumps(fields)))
        for key in remove:
            self.items[pk].pop(key, None)
        return self.get(pk)

    def counter_add(self, pk, delta=1, limit=None, ttl=None, now=None):
        with self.lock:
            if limit is not None and limit <= 0:
                return None
            item = self.items.setdefault(pk, {"pk": pk})
            count = item.get("count", 0)
            if limit is not None and count + delta > limit:
                return None
            item["count"], item["updated_at"] = count + delta, int(now if now is not None else time.time())
            if ttl is not None:
                item["ttl"] = ttl
            return item["count"]

    def add_fields(self, pk, deltas, ttl=None, now=None):
        with self.lock:
            item = self.items.setdefault(pk, {"pk": pk})
            for field, delta in deltas.items():
                item[field] = item.get(field, 0) + delta
            item["updated_at"] = int(now if now is not None else time.time())
            if ttl is not None:
                item["ttl"] = ttl

    def counter_sub(self, pk, now=None):
        with self.lock:
            item = self.items.get(pk)
            if not item or item.get("count", 0) <= 0:
                return None
            item["count"] -= 1
            item["updated_at"] = int(now if now is not None else time.time())
            return item["count"]


def _plain(value):
    from decimal import Decimal
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


_store = None

# Names already used by CLI students (their folders share sites/<name>/). app.py plugs in the real lookup.
legacy_names = lambda: set()  # noqa: E731
# Brings archive/<slug>/ back to sites/<slug>/ (set by app.py).
restore_site = lambda slug, tenant_id=None: None  # noqa: E731
pack_site = lambda slug, alias=None: None  # noqa: E731  (app.py: the live site as a zip, for releases.save_live)
seed_preview = lambda slug, site_zip_key: None  # noqa: E731  (app.py: seeds previews/<slug>/ from a saved live site zip)
archive_site = lambda slug, tenant_id=None: None  # noqa: E731  (moves sites/<slug>/ to archive/<slug>/)
apply_leads = lambda slug, tenant_id, on: 0  # noqa: E731  (app.py: adds or removes the lead card's script line in sites/<slug>/*.html)
contact_links = lambda slug, numbers=(): None  # noqa: E731  (app.py: how many call, WhatsApp and e-mail links sites/<slug>/ holds, for the leads Coverage list)
apply_site_chat = lambda slug, tenant_id, on: 0  # noqa: E731  (app.py: adds or removes the Studio chat bubble's script line in sites/<slug>/*.html)
# A public name (alias.py): its folder sites/<alias>/ is a copy of sites/<slug>/, made and removed by these two (set by app.py).
mirror_alias = lambda slug, alias, fresh=False: 0  # noqa: E731  (copies sites/<slug>/ to sites/<alias>/; fresh=True refuses a folder that already has files)
drop_alias = lambda alias: None  # noqa: E731  (deletes sites/<alias>/)


def db():
    global _store
    if _store is None:
        _store = DynamoStore(os.environ["TOKENS_TABLE"])
    return _store


# ---------- teacher account ----------
# JSON {"username", "salt", "hash", "secret", "reset_at"} (base64 values). It lives in the SSM SecureString TEACHER_SECURE_PARAM, written by
# `node admin.mjs teacher-setup` (or `teacher-migrate`, which moves an older plain record there and empties it). The plain TEACHER_PARAM is read
# only while the encrypted one does not exist yet (a platform from before the move): once it exists it is the only place, and a failure to read
# it refuses the login instead of falling back.
_teacher = {"loaded_at": 0.0, "value": {}}
MIGRATE_HINT = "Run: node admin.mjs teacher-migrate"


def _read_teacher_record(ssm):
    secure = os.environ.get("TEACHER_SECURE_PARAM", "")
    if secure:
        try:
            return ssm.get_parameter(Name=secure, WithDecryption=True)["Parameter"]["Value"]
        except Exception as error:
            if type(error).__name__ != "ParameterNotFound" and getattr(error, "response", {}).get("Error", {}).get("Code") != "ParameterNotFound":
                log("teacher_record_unreadable", error=type(error).__name__)
                raise PortalError(503, f"The owner login could not be read. {MIGRATE_HINT} (or owner-setup), then try again.")
    value = ssm.get_parameter(Name=os.environ["TEACHER_PARAM"])["Parameter"]["Value"]
    if secure and json.loads(value or "{}").get("hash"):
        log("teacher_record_plain")  # works, but the login is still in plain text: teacher-migrate moves it
    return value


def teacher_config():
    if time.time() - _teacher["loaded_at"] > 60:
        import boto3
        _teacher["value"] = json.loads(_read_teacher_record(boto3.client("ssm")) or "{}")
        _teacher["loaded_at"] = time.time()
    return _teacher["value"]


def scrypt_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)


def require_teacher_config():
    cfg = teacher_config()
    if not cfg.get("hash") or not cfg.get("secret"):
        raise PortalError(503, "Owner account is not set up yet. Run: node admin.mjs owner-setup <username>")
    return cfg


# ---------- sessions ----------
def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def signing_key(role):
    secret = unb64(require_teacher_config()["secret"])
    return hmac.new(secret, f"{role}-session".encode(), hashlib.sha256).digest()


def sign_session(role, subject, ttl, now, extra=None):
    """extra adds fields INSIDE the signed payload (the teacher's student preview marks itself with "p"). A student cannot add one: the signature would fail."""
    data = {"r": role, "s": subject, "e": int(now + ttl), **(extra or {})}
    payload = b64(json.dumps(data).encode())
    return payload + "." + b64(hmac.new(signing_key(role), payload.encode(), hashlib.sha256).digest())


def verify_session_data(role, event, now):
    """Checks the signature and expiry, and returns the whole signed payload."""
    header = (event.get("headers") or {}).get("authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else ""
    payload, _, sig = token.partition(".")
    expected = b64(hmac.new(signing_key(role), payload.encode(), hashlib.sha256).digest())
    if not payload or not hmac.compare_digest(sig.encode(), expected.encode()):
        raise PortalError(401, "Please sign in again.")
    try:
        data = json.loads(unb64(payload))
    except ValueError:
        raise PortalError(401, "Please sign in again.")
    if data.get("r") != role or data.get("e", 0) <= now:
        raise PortalError(401, "Your session has expired. Please sign in again.")
    return data


def verify_session(role, event, now):
    return verify_session_data(role, event, now)["s"]


def log(what, **details):
    """One structured line per event. Never pass a token, a session value or an e-mail address."""
    print(json.dumps({"portal": what, **details}))


# ---------- tokens ----------
def token_hash(token):
    return hashlib.sha256(token.strip().encode()).hexdigest()


def status_of(item, now):
    if item.get("revoked"):
        return "revoked"
    if item.get("archived"):  # taken offline (by the sweeper or by the teacher): uploads stay blocked until restored
        return "offline"
    if now < item["expires_at"]:
        return "active"
    if now < item["expires_at"] + GRACE_DAYS * DAY:
        return "expired"
    return "offline"


def public_slug(item):
    """The name in the site's address that people are shown: the teacher's public name when one is set, otherwise the real name."""
    return item.get("alias") or item["slug"]


def view(item, now, site_url):
    status = status_of(item, now)
    regen = item.get("regen") or {"state": "none"}
    return {
        "id": item["id"], "slug": item["slug"], "student_name": item.get("student_name", ""), "hint": item["hint"], "kind": item.get("kind", "universal"),
        "linked": bool(item.get("owner_sub")),
        "url": site_url(public_slug(item)), "alias": item.get("alias") or "", "original_url": site_url(item["slug"]),
        "status": status, "created_at": item["created_at"],
        "expires_at": item["expires_at"], "offline_at": item["expires_at"] + GRACE_DAYS * DAY,
        "last_deploy_at": item.get("last_deploy_at"), "can_deploy": status == "active",
        "warn_at": item["expires_at"] - WARN_DAYS * DAY, "regen": regen, "archived": bool(item.get("archived")),
        "archived_at": item.get("archived_at"),
        "can_request_regen": status != "revoked" and (status == "offline" or now >= item["expires_at"] - WARN_DAYS * DAY) and regen["state"] != "pending",
        "custom_domain": domain_view(item),
        "backend": backend_view(item, now),
        "ai": ai_view(item, now),
        "storage": storage_view(item, now),
        "knowledge": knowledge_view(item, now),
        "traces": traces_view(item),
        "settings": student_settings_view(item, now),
        "playground": playground_view(item),
        "leads": leads_view(item),
        "site_feedback": site_feedback_view(item),
        "site_chat": site_chat_view(item),
        "build_levels": build_levels_view(item),
        "kit": kit_view(item),
        "release": release_view(item),
        "copy": copy_view(item),
        **store_view(item, now),
        **master_token_view(item),
    }


def release_view(item):
    import releases
    return releases.view(item)


def copy_view(item):
    import copies
    return copies.view(item)


def store_view(item, now):
    """The project tag and its store card, only in answers to the owner and admins: a user's own session never carries them."""
    if not _actor["now"]:
        return {}
    import store_list
    return {"store": store_list.view(item, now)}


def master_token_view(item):
    import master_token
    return master_token.view_fields(item)


def playground_view(item):
    import playground
    return playground.view(item)


def site_feedback_view(item):
    import site_feedback
    return site_feedback.view(item)


def leads_view(item):
    import leads
    return leads.view(item)


def site_chat_view(item):
    import site_chat_switch
    return site_chat_switch.view(item)


KIT_VERSION_RE = re.compile(r"^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$")


def record_kit(item, body, now):
    """Student kit: remember which kit version the last deploy was made with. A bad report is ignored, never an error."""
    version = body.get("version") if isinstance(body, dict) else None
    if not isinstance(version, str) or not KIT_VERSION_RE.match(version):
        return {"recorded": False}
    kit = {"version": version, "released": "-" not in version, "at": now}
    db().update(item["pk"], {"kit": kit})
    return {"recorded": True, "kit": kit}


def kit_view(item):
    """The kit version of the project's last deploy, or None when the kit has not reported one yet (a kit before 2.21.0, or an upload)."""
    kit = item.get("kit")
    return {"version": kit["version"], "released": bool(kit.get("released")), "at": kit.get("at")} if isinstance(kit, dict) and kit.get("version") else None


def build_levels_view(item):
    import build_levels
    return build_levels.view(item)


def backend_view(item, now):
    import backends
    return backends.view(item, now)


def ai_view(item, now):
    import ai
    return ai.view(item, now)


def storage_view(item, now):
    import storage
    return storage.view(item, now)


def traces_view(item):
    import traces
    return traces.view_settings(item)


def student_settings_view(item, now):
    """The read-only table of the teacher's settings and the student's own requests (student_limits.py)."""
    import student_limits
    return student_limits.view(item, now)


def knowledge_view(item, now):
    import knowledge
    return knowledge.view(item, now)


DOMAIN_MESSAGES = {
    "waiting_dns": "Waiting for your DNS record. Add the CNAME shown below; this page continues on its own.",
    "issuing_certificate": "DNS found. Issuing your HTTPS certificate (usually 1-5 minutes).",
    "finishing": "Certificate ready. Finishing setup (usually 1-5 minutes).",
    "live": "Your custom domain is live.",
    "removing": "Removing your custom domain...",
}

BARE_MESSAGES = {
    "waiting_dns": "Waiting for the record of the name without www (see below). Your www address keeps working meanwhile.",
    "issuing_certificate": "Found it. Issuing one HTTPS certificate for both names (usually 1-5 minutes).",
    "finishing": "Certificate ready. Finishing setup (usually 1-5 minutes).",
    "live": "Both names are live. The name without www sends visitors to the www address.",
}


def domain_view(item):
    domain = item.get("domain", "")
    state = ("removing" if item.get("domain_removing") else item.get("domain_state") or "waiting_dns") if domain else "none"
    return {
        "available": bool(os.environ.get("TENANT_DISTRIBUTION_ID")), "enabled": bool(item.get("domain_enabled")),
        "domain": domain, "state": state, "message": DOMAIN_MESSAGES.get(state, ""),
        "cname_target": os.environ.get("ROUTING_ENDPOINT", ""), "site_url": f"https://{domain}/" if domain else "",
        "bare": bare_view(item),
    }


def bare_view(item):
    """The name without www beside a www custom domain (domains.py): possible, its state, and CloudFront's last refusal while waiting."""
    import domains
    bare = item.get("domain_alt", "")
    state = (item.get("alt_state") or "waiting_dns") if bare else "none"
    return {"possible": bool(domains.bare_of(item.get("domain", ""))) and not item.get("domain_removing"), "domain": bare, "state": state,
            "message": BARE_MESSAGES.get(state, ""), "error": item.get("alt_error", "") if state == "waiting_dns" else ""}


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:30].strip("-")


def random_slug():
    return "s-" + secrets.token_hex(3)


def claim_slug(requested, student_name, token_id):
    """Teacher-set slug > slug from student name > random. Returns the slug now reserved for token_id."""
    if requested:
        slug = requested.strip().lower()
        if not valid_slug(slug):
            raise PortalError(400, "Slug must be 1-30 lowercase letters, digits or '-', cannot end with '-preview', and must not be a reserved name.")
        if slug in legacy_names() or not db().put({"pk": f"slug#{slug}", "token": token_id}, if_absent=True):
            raise PortalError(409, f"The name '{slug}' is already taken.")
        return slug
    base = slugify(student_name)
    candidates = [base] if base and valid_slug(base) else []
    candidates += [f"{base[:23]}-{secrets.token_hex(2)}" if base else random_slug() for _ in range(5)]
    for slug in candidates:
        slug = slug.strip("-")
        if valid_slug(slug) and slug not in legacy_names() and db().put({"pk": f"slug#{slug}", "token": token_id}, if_absent=True):
            return slug
    raise PortalError(500, "Could not find a free site name. Try setting one explicitly.")


def parse_days(body):
    days = body.get("days")
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= MAX_DAYS:
        raise PortalError(400, f"days must be a whole number from 1 to {MAX_DAYS}.")
    return days


def create_token(body, now, site_url):
    days = parse_days(body)
    name = str(body.get("student_name") or "").strip()
    if len(name) > 60:
        raise PortalError(400, "User name is too long (max 60 characters).")
    import master_token
    token, nonce = master_token.new_token()  # derived, so the teacher can show it again; still only its hash is the id
    tid = token_hash(token)
    slug = claim_slug(body.get("slug"), name, tid)
    item = {
        "pk": f"tok#{tid}", "id": tid, "slug": slug, "student_name": name, "hint": token[-4:],
        "created_at": now, "expires_at": now + days * DAY, "revoked": False, "regen": {"state": "none"},
        **master_token.stored_fields(nonce),
    }
    try:
        db().put(item)
    except Exception:
        db().delete(f"slug#{slug}")
        raise
    return {"token": token, "item": view(item, now, site_url)}


def get_token(tid):
    item = db().get(f"tok#{tid}") if re.fullmatch(r"[0-9a-f]{64}", tid or "") else None
    if not item:
        raise PortalError(404, "Token not found.")
    return item


# ---------- routing ----------
# Who is behind the admin request being handled (staff.py): set by the admin routes, cleared for every request.
class _PerRequest(threading.local):
    """One value per thread: Lambda answers one request at a time, but the dev server answers several, and one ending must not clear another's."""
    now = None

    def __getitem__(self, key):
        return getattr(self, key)

    def __setitem__(self, key, value):
        setattr(self, key, value)


_actor = _PerRequest()


def actor_by():
    """How a teacher-side decision records who made it: "teacher" for the owner (as before), "admin:<address>" for an admin."""
    actor = _actor["now"]
    return f"admin:{actor['name']}" if actor and actor["role"] == "admin" else "teacher"


def handle(event, site_url, now=None):
    now = int(now if now is not None else time.time())
    method = event["requestContext"]["http"]["method"]
    path = event["rawPath"].rstrip("/")
    _actor["now"] = None
    if path.startswith("/api/teacher/") and os.environ.get("TEACHER_NEEDS_ORIGIN") == "true" and not trusted_ip.origin_ok(trusted_ip.lower_headers(event)):
        # the teacher pages are reached only through the portal's CloudFront address, never the API's own execute-api address
        log("teacher_direct_call_refused", ip=trusted_ip.ip_hash(client_ip(event)))
        return reply(403, error="Open the admin console through the portal's own address.")
    try:
        body = parse_body(event) if method in ("POST", "PUT") else {}
        result = dispatch(method, path, body, event, now, site_url)
        actor = _actor["now"]
        if actor and method != "GET" and result.get("statusCode", 500) < 400:
            import staff
            if staff.enabled():
                staff.record_route(actor, method, path, now)  # the owner's and admins' changes, in Settings, Activity
        return result
    except PortalError as e:
        return reply(e.status, error=str(e), **getattr(e, "extra", {}))
    finally:
        _actor["now"] = None


def dispatch(method, path, body, event, now, site_url):
    if (method, path) == ("POST", "/api/teacher/login"):
        return teacher_login(body, event, now)
    if path.startswith("/api/teacher/google/"):  # the owner's and admins' sign-in with Google (staff.py)
        import staff
        routed = staff.teacher_route(method, path, body, event, now)
        if routed is None:
            return reply(404, error="Unknown route.")
        return reply(routed[0], **routed[1])
    if (method, path) == ("POST", "/api/student/login"):
        return student_login(body, now, site_url)
    if path in ("/api/student/pair/start", "/api/student/pair/poll"):  # a computer asks for a pairing code, before anybody is signed in (access.py)
        import access
        routed = access.public_route(method, path, body, event, now)
        if routed is None:
            return reply(404, error="Unknown route.")
        return reply(routed[0], **routed[1])
    if (method, path) == ("POST", "/api/student/github-deploy"):  # a Playground repo's workflow trades GitHub's OIDC token for a short deploy token
        import playground
        return reply(200, **playground.deploy_token(body, now))
    if path.startswith("/api/copy/"):  # Copy to dev: the other platform's server fetches a packed project with its one-time code (copies.py)
        import copies
        result = reply(200, **copies.public_route(method, path, body, now))
        result["headers"]["cache-control"] = "no-store"
        return result
    if (method, path) == ("GET", "/api/store-list"):  # public: the projects the owner put on the store, for the store site to draw (store_list.py)
        import store_list
        result = reply(200, **store_list.public_list(now, site_url))
        result["headers"]["cache-control"] = f"public, max-age={store_list.CACHE_SECONDS}"
        return result
    if (method, path) == ("POST", "/api/site-report"):  # anyone may report a student site; the teacher reads it in the Feedback tab (site_reports.py)
        import site_reports
        code, data = site_reports.submit(event, body, now)
        return reply(code, **data)
    if (method, path) == ("POST", "/api/feedback"):
        import feedback
        code, data = feedback.add_portal_feedback(event, body, now)
        return reply(code, **data)
    if (method, path) == ("POST", "/api/student/feedback"):
        import feedback
        code, data = feedback.add_student_feedback(student_token(event, now), body, now)
        return reply(code, **data)
    if (method, path) == ("GET", "/api/student/feedback"):  # the student's own feedback, for the Inbox button
        import feedback
        return reply(200, **feedback.student_list(student_token(event, now)))
    if (method, path) == ("POST", "/api/student/feedback/upload"):  # an upload form for one screenshot (feedback.py)
        import feedback
        code, data = feedback.student_upload_form(student_token(event, now), body, now)
        return reply(code, **data)
    if (method, path) == ("POST", "/api/feedback/upload"):  # teacher or Google user; visitors send text only
        import feedback
        code, data = feedback.portal_upload_form(event, body, now)
        return reply(code, **data)
    if (method, path) == ("POST", "/api/student/release-mode"):  # kept for kits from 2.23.0; "preview first" can't be turned off (releases.py)
        import releases
        return reply(200, token=view(releases.set_preview_first(student_token(event, now), body, now, "token"), now, site_url))
    if (method, path) == ("POST", "/api/student/regen-request"):
        return regen_request(student_token(event, now), body, now, site_url)
    if (method, path) == ("POST", "/api/student/limit-requests"):  # ask the teacher to change a setting; nothing changes until approved (student_limits.py)
        import student_limits
        item = student_limits.request(student_token(event, now), body, now)
        return reply(200, token=view(item, now, site_url))
    if path == "/api/student/resource-requests" or path.startswith("/api/student/resource-requests/"):  # ask the teacher for more of the platform (resource_requests.py)
        import resource_requests
        item = student_token(event, now)
        withdraw = re.fullmatch(r"/api/student/resource-requests/([0-9a-f]{16})/withdraw", path)
        if (method, path) == ("GET", "/api/student/resource-requests"):
            return reply(200, **resource_requests.student_list(item, now))
        if (method, path) == ("POST", "/api/student/resource-requests"):
            entry = resource_requests.submit(item, body, now)
            return reply(201, request=resource_requests.student_view(entry))
        if method == "POST" and withdraw:
            return reply(200, request=resource_requests.student_view(resource_requests.withdraw(item, withdraw.group(1), now)))
        return reply(404, error="Unknown route.")
    if (method, path) == ("GET", "/api/student/site-feedback"):  # what visitors sent through the site's Feedback form (site_feedback.py)
        import site_feedback
        return reply(200, **site_feedback.student_list(student_token(event, now), now))
    sfb_own = re.fullmatch(r"/api/student/site-feedback/([0-9a-f]{16})/done", path)
    if method == "POST" and sfb_own:
        import site_feedback
        mine = student_token(event, now)
        return reply(200, **site_feedback.mark_done(sfb_own.group(1), now, slug=mine["slug"], done=(body or {}).get("done", True) is not False))
    if (method, path) == ("GET", "/api/student/leads"):  # the student's own site's leads: numbers, sources, masked contacts (leads.py)
        import leads
        return reply(200, **leads.student_view(student_token(event, now), now))
    if (method, path) == ("POST", "/api/student/kit"):  # the kit tells the portal which kit version the last deploy was made with
        return reply(200, **record_kit(student_token(event, now), body, now))
    if (method, path) == ("POST", "/api/student/build-level"):  # the kit tells the portal which build level the last deploy was made at
        import build_levels
        return reply(200, **build_levels.record(student_token(event, now), body, now))
    if (method, path) == ("GET", "/api/student/me"):
        return reply(200, token=view(student_token(event, now), now, site_url))
    if path == "/api/student/backend" or path.startswith("/api/student/backend/"):
        return student_backend(method, path, body, event, now, site_url)
    if (method, path) == ("GET", "/api/student/ai"):
        import ai
        return reply(200, token=view(ai.refresh_usage(student_token(event, now), now), now, site_url))
    if (method, path) == ("POST", "/api/student/logo-ideas"):  # an optional fourth logo idea for the kit's LOGO.md, paid from the student's AI cap
        import logo_ideas
        return reply(200, **logo_ideas.generate(student_token(event, now), body, now))
    if (method, path) == ("GET", "/api/student/storage"):
        import storage
        item = student_token(event, now)
        files = storage.files_usage(item) if storage.available() and storage.settings(item).get("enabled") else None
        return reply(200, token=view(item, now, site_url), files=files)
    if method == "GET" and (path == "/api/student/traces" or path.startswith("/api/student/traces/")):
        import traces
        item = student_token(event, now)
        if path == "/api/student/traces":
            q = event.get("queryStringParameters") or {}
            return reply(200, **traces.student_list(item, q.get("limit") or 20, int(q["before"]) if str(q.get("before", "")).isdigit() else None))
        return reply(200, **traces.student_get(item, path.rsplit("/", 1)[1]))
    if path == "/api/student/knowledge" or path.startswith("/api/student/knowledge/"):
        import knowledge
        routed = knowledge.student_route(student_token(event, now), method, path, body, now)
        if routed is None:
            return reply(404, error="Unknown route.")
        return reply(routed[0], **routed[1])
    if path.startswith("/api/client/"):  # the client app (clients.<domain>): a business's own leads, with a client session (lead_clients.py)
        import lead_clients
        cors = lead_clients.cors_headers(event)
        if method == "OPTIONS":
            return {"statusCode": 204 if cors else 403, "headers": cors, "body": ""}
        try:
            routed = lead_clients.client_route(method, path, body, event.get("queryStringParameters") or {}, event, now)
            result = reply(404, error="Unknown route.") if routed is None else reply(routed[0], **routed[1])
        except PortalError as e:
            result = reply(e.status, error=str(e))
        except Exception as e:  # noqa: BLE001 -- thrown on, the answer has no CORS headers and the client app shows only "Failed to fetch"
            log("client_route_error", route=f"{method} {path[:80]}", error=type(e).__name__)  # never the message or the body: they can hold the person's details
            result = reply(500, error="Something went wrong. Please try again.")
        result["headers"].update({"cache-control": "no-store", **cors})  # names and phone numbers
        return result
    if path.startswith("/api/student/google/"):  # the student's sign-in with Google (identity.py, docs/STUDENT_IDENTITY_PLAN.md)
        import identity
        routed = identity.student_route(method, path, body, event, now, site_url)
        if routed is None:
            return reply(404, error="Unknown route.")
        return reply(routed[0], **routed[1])
    if path == "/api/student/sign-in":  # sign-in for the apps students build (auth.py, docs/AUTH_PLAN.md)
        import auth
        code, data = auth.student_route(student_token(event, now), method, body)
        return reply(code, **data)
    if path == "/api/student/projects" or path.startswith("/api/student/projects/"):
        import projects
        routed = projects.student_route(student_token(event, now), method, path, body, now)
        if routed is None:
            return reply(404, error="Unknown route.")
        return reply(routed[0], **routed[1])
    if path in ("/api/student/domain", "/api/student/domain/status", "/api/student/domain/bare") and method in ("PUT", "DELETE", "GET"):
        import domains
        item = student_token(event, now)
        if (method, path) == ("PUT", "/api/student/domain"):
            item = domains.set_domain(item, body, now)
        elif (method, path) == ("PUT", "/api/student/domain/bare"):
            item = domains.add_bare(item)
        elif (method, path) == ("DELETE", "/api/student/domain"):
            item = domains.remove_domain(item)
        elif (method, path) == ("GET", "/api/student/domain/status"):
            item = domains.advance(item)
        else:
            return reply(404, error="Unknown route.")
        extra = {"dns": domains.dns_hint(item)} if method != "DELETE" and domain_view(item)["state"] == "waiting_dns" else {}
        return reply(200, token=view(item, now, site_url), **extra)

    if path.startswith("/api/admin/"):
        import staff
        actor = staff.current(event, now)  # the teacher session, or (with admins switched on) an admin's (staff.py)
        staff.check_route(actor, method, path)  # a short list stays the owner's
        _actor["now"] = actor
        teacher = actor["label"]
        if path.startswith("/api/admin/staff"):
            routed = staff.admin_route(method, path, body, event, actor, now)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if (method, path) == ("GET", "/api/admin/tokens"):
            items = sorted(db().list_prefix("tok#"), key=lambda i: -i["created_at"])
            return reply(200, tokens=[view(i, now, site_url) for i in items])
        if (method, path) == ("POST", "/api/admin/tokens"):
            return reply(201, **create_token(body, now, site_url))
        if path == "/api/admin/ai-routes" or path == "/api/admin/ai-routes/test":  # the central AI route list (ai_routes.py)
            import ai_routes
            routed = ai_routes.admin_route(method, path, body, "teacher", now)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if path == "/api/admin/access-requests" or path.startswith("/api/admin/access-requests/"):  # requests from Google-signed-in students (access.py)
            import access
            routed = access.admin_route(method, path, body, now, site_url)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if path == "/api/admin/identity" or path.startswith("/api/admin/identity/"):  # who may sign in with Google (identity.py)
            import identity
            routed = identity.admin_route(method, path, body, now)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if (method, path) == ("GET", "/api/admin/requests"):
            pending = [i for i in db().list_prefix("tok#") if (i.get("regen") or {}).get("state") == "pending" and not i.get("revoked")]
            pending.sort(key=lambda i: i["regen"]["requested_at"])
            import student_limits
            waiting = student_limits.teacher_pending(db().list_prefix("tok#"), now)  # setting requests (student_limits.py)
            return reply(200, requests=[view(i, now, site_url) for i in pending], limit_requests=waiting)
        if (method, path) == ("GET", "/api/admin/feedback"):
            import feedback
            return reply(200, **feedback.teacher_list(now))
        fb_status = re.fullmatch(r"/api/admin/feedback/([^/]+)/status", path)  # a report's place in the takedown queue (feedback.py)
        if method == "POST" and fb_status:
            import feedback
            code, data = feedback.set_report_status(fb_status.group(1), body, now)
            return reply(code, **data)
        fb_done = re.fullmatch(r"/api/admin/feedback/([^/]+)/done", path)
        if method == "POST" and fb_done:
            import feedback
            code, data = feedback.mark_done(fb_done.group(1), now)
            return reply(code, **data)
        fb_reply = re.fullmatch(r"/api/admin/feedback/([^/]+)/reply", path)  # a short answer the student sees in their feedback list
        if method == "POST" and fb_reply:
            import feedback
            code, data = feedback.reply(fb_reply.group(1), body, now)
            return reply(code, **data)
        people = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/people(/remove)?", path)  # who is on a project (access.py)
        if people:
            import access
            routed = access.people_route(get_token(people.group(1)), method, bool(people.group(2)), body, now)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if path == "/api/admin/exports" or path.startswith("/api/admin/exports/"):  # spreadsheet files of the portal's data (exports.py)
            import exports
            routed = exports.admin_route(method, path, event.get("queryStringParameters") or {}, now, site_url)
            if routed is None:
                return reply(404, error="Unknown route.")
            result = reply(routed[0], **routed[1])
            result["headers"]["cache-control"] = "no-store"  # a page may hold names and phone numbers
            return result
        if path == "/api/admin/leads" or path.startswith("/api/admin/leads/"):  # lead analytics: every site's leads (leads.py)
            import leads
            routed = leads.admin_route(method, path, body, event.get("queryStringParameters") or {}, now, role=actor["role"])
            if routed is None:
                return reply(404, error="Unknown route.")
            result = reply(routed[0], **routed[1])
            result["headers"]["cache-control"] = "no-store"  # names and phone numbers
            return result
        if path == "/api/admin/build-levels":  # the class-wide lowest and highest build level (build_levels.py)
            import build_levels
            routed = build_levels.admin_route(method, path, body, now)
            return reply(routed[0], **routed[1]) if routed else reply(404, error="Unknown route.")
        levels_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/build-levels", path)
        if method == "POST" and levels_set:  # this student's own lowest and highest build level
            import build_levels
            return reply(200, token=view(build_levels.set_project_limits(get_token(levels_set.group(1)), body, now), now, site_url))
        store_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/store", path)
        if method == "POST" and store_set:  # the project tag, the Show on store tick and the card (store_list.py; the owner's, staff.OWNER_ONLY)
            import store_list
            return reply(200, token=view(store_list.set_store(get_token(store_set.group(1)), body, now), now, site_url))
        copy_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/copy", path)
        if copy_route and method in ("GET", "POST"):  # Copy to dev: what would go, and the one-time code for the other platform (copies.py)
            import copies
            item = get_token(copy_route.group(1))
            result = reply(200, **(copies.offer(item) if method == "GET" else copies.start(item, body, now, teacher)))
            result["headers"]["cache-control"] = "no-store"
            return result
        incoming = re.fullmatch(r"/api/admin/copies/(look|bring|([0-9a-f]{64})/publish)", path)
        if incoming and method == "POST":  # the Bring it in page: a project another platform packed becomes a zz- copy here
            import copies
            if incoming.group(1) == "look":
                return reply(200, **copies.look(body, now))
            if incoming.group(1) == "bring":
                item, out = copies.bring(body, now, teacher, site_url)
            else:
                item, out = copies.publish(get_token(incoming.group(2)), body, now, teacher)
            return reply(200, token=view(item, now, site_url), **out)
        release_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/(live|live/save|live/bring-back|live/approve|live/decline|release-mode|release-approval)", path)
        if method == "POST" and release_route:  # the teacher's Make live, Bring back, approval of a student's request and its switch (releases.py)
            import releases
            item, action = get_token(release_route.group(1)), release_route.group(2)
            if action == "release-mode":
                return reply(200, token=view(releases.set_preview_first(item, body, now, "teacher"), now, site_url))
            if action == "release-approval":
                return reply(200, token=view(releases.set_approval(item, body, now, teacher), now, site_url))
            if action == "live/decline":
                return reply(200, token=view(releases.decline(item, body, now, f"teacher:{teacher}"), now, site_url))
            if action == "live/save":  # keep the site that is live now as a version, before the first Make live
                item, version = releases.save_live_press(item, now, f"teacher:{teacher}", teacher)
                return reply(200, token=view(item, now, site_url), saved=version)
            run = {"live": releases.make_live, "live/bring-back": releases.bring_back, "live/approve": releases.approve}[action]
            item, out = run(item, body, now, f"teacher:{teacher}", teacher)
            return reply(200, token=view(item, now, site_url), published=out)
        name_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/public-name", path)
        if method == "POST" and name_set:  # a second, public name for the same site (alias.py)
            import alias
            return reply(200, token=view(alias.set_name(get_token(name_set.group(1)), body, now), now, site_url))
        if (method, path) == ("GET", "/api/admin/site-feedback"):  # every student site's Feedback form messages (site_feedback.py)
            import site_feedback
            q = event.get("queryStringParameters") or {}
            result = reply(200, **site_feedback.teacher_list(now, slug=q.get("slug") if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,29}", q.get("slug") or "") else None))
            result["headers"]["cache-control"] = "no-store"
            return result
        sfb_done = re.fullmatch(r"/api/admin/site-feedback/([0-9a-f]{16})/done", path)
        if method == "POST" and sfb_done:
            import site_feedback
            return reply(200, **site_feedback.mark_done(sfb_done.group(1), now, done=(body or {}).get("done", True) is not False))
        sfb_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/site-feedback", path)
        if method == "POST" and sfb_set:  # the project's Feedback form switch (on by default)
            import site_feedback
            return reply(200, token=view(site_feedback.set_enabled(get_token(sfb_set.group(1)), body, now), now, site_url))
        leads_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/leads", path)
        if method == "POST" and leads_set:  # the project's lead analytics switch and card texts
            import leads
            if "origins" in body and actor["role"] != "owner":  # another site's address: the owner's own decision
                raise PortalError(403, "Only the owner can let an outside site use the lead card.")
            item, pages = leads.set_settings(get_token(leads_set.group(1)), body, now, apply_site=apply_leads, links_of=contact_links)
            return reply(200, token=view(item, now, site_url), pages=pages)
        chat_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/studio-chat", path)
        if chat_set and method in ("GET", "POST"):  # Studio chat on client sites: the switch, the linked bot and the site's audience (site_chat_switch.py)
            import site_chat_switch
            if method == "GET":
                return reply(200, **site_chat_switch.status(get_token(chat_set.group(1))))
            item, pages = site_chat_switch.set_switch(get_token(chat_set.group(1)), body, now, apply_site=apply_site_chat)
            return reply(200, token=view(item, now, site_url), pages=pages)
        if (method, path) == ("GET", "/api/admin/playground"):  # the Playground: is the GitHub App set up, and which projects have a repo
            import playground
            return reply(200, **playground.admin_overview())
        play = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/playground(?:/(archive|unarchive|release|delete))?", path)
        if play:
            import playground
            routed = playground.admin_route(get_token(play.group(1)), play.group(2) or "", method, body, now, site_url)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        backend_env = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/backend/env(/all)?", path)
        if backend_env and (method, backend_env.group(2) or "") in (("GET", ""), ("PUT", "/all")):  # the keys editor for the owner and admins (F-env-json)
            import backends
            item = get_token(backend_env.group(1))
            if method == "PUT":
                item = backends.replace_own_env(item, body.get("variables"), now)
            answer = env_reply(backends, item, now, site_url, with_token=method == "PUT")
            if method == "GET":  # the values can open other services, so opening them is in Settings, Activity like a change (a PUT is recorded by handle())
                staff.record_read(actor, method, path, now)
            return answer
        backend_logs = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/backend/logs", path)
        if method == "GET" and backend_logs:  # the backend's recent lines on the project's Overview (owner only: a line can hold what a visitor typed)
            import backends
            query = event.get("queryStringParameters") or {}
            lines = backends.logs(get_token(backend_logs.group(1)), now, minutes=query.get("minutes"), limit=query.get("limit"), errors=query.get("errors") in ("1", "true"))
            result = reply(200, **lines)
            result["headers"]["cache-control"] = "no-store"
            return result
        backend = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/backend", path)
        if method == "POST" and backend:
            import backends
            item = backends.set_backend(get_token(backend.group(1)), body, now)
            return reply(200, token=view(item, now, site_url))
        reveal_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/token(/new)?", path)
        if method == "POST" and reveal_route:  # the master token, shown again or replaced by a new one (master_token.py); never cached
            import master_token
            request_id = (event.get("requestContext") or {}).get("requestId")
            if reveal_route.group(2):
                return reply(200, token=view(master_token.renew(get_token(reveal_route.group(1)), teacher, now, request_id), now, site_url))
            shown = master_token.reveal(get_token(reveal_route.group(1)), teacher, now, request_id)
            result = reply(200, **shown)
            result["headers"]["cache-control"] = "no-store"
            return result
        preview_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/student-session", path)
        if method == "POST" and preview_route:
            return reply(200, **student_preview(get_token(preview_route.group(1)), teacher, now, site_url))
        ai_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/ai", path)
        if method == "POST" and ai_route:
            import ai
            item = ai.set_ai(get_token(ai_route.group(1)), body, now)
            return reply(200, token=view(item, now, site_url))
        if (method, path) == ("GET", "/api/admin/storage"):
            import storage
            return reply(200, **storage.overview(now))
        clear_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/storage/clear", path)
        if method == "POST" and clear_route:
            import storage
            item = get_token(clear_route.group(1))
            cleared = storage.clear(item, body.get("scope"), now)
            return reply(200, cleared=cleared, token=view(item, now, site_url))
        storage_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/storage", path)
        if method == "POST" and storage_route:
            import storage
            item = storage.set_storage(get_token(storage_route.group(1)), body, now)
            return reply(200, token=view(item, now, site_url))
        trace_set = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/traces", path)
        if method == "POST" and trace_set:
            import traces
            item = get_token(trace_set.group(1))
            traces.set_settings(item, body)
            return reply(200, token=view(db().get(item["pk"]) or item, now, site_url))
        if path == "/api/admin/projects" or path.startswith("/api/admin/projects/"):
            import projects
            routed = projects.admin_route(method, path, body, now)
            if routed is None:
                return reply(404, error="Unknown route.")
            return reply(routed[0], **routed[1])
        if path == "/api/admin/worker" and method == "GET":
            import worker
            return reply(200, **worker.view(now))
        if path == "/api/admin/worker/start" and method == "POST":
            import worker
            return reply(200, **worker.start(body.get("mode") or "run", "teacher", now))
        if path == "/api/admin/worker/stop" and method == "POST":
            import worker
            return reply(200, **worker.stop(now))
        if path == "/api/admin/worker/settings" and method == "POST":
            import worker
            worker.set_settings(body)
            return reply(200, **worker.view(now))
        trace_clear = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/traces/clear", path)
        if method == "POST" and trace_clear:
            import traces
            item = get_token(trace_clear.group(1))
            return reply(200, **traces.clear_student(item["slug"]))
        if method == "GET" and path == "/api/admin/traces":
            import traces
            q = event.get("queryStringParameters") or {}
            before = int(q["before"]) if str(q.get("before", "")).isdigit() else None
            return reply(200, **traces.list_traces(q.get("slug") or None, q.get("day") or None, q.get("limit") or 50, before))
        if method == "GET" and path == "/api/admin/traces/summary":
            import traces
            qs = event.get("queryStringParameters") or {}
            return reply(200, **traces.daily_view(now, int(qs["days"]) if str(qs.get("days", "")).isdigit() else 14))
        if method == "GET" and path == "/api/admin/traces/status":
            import traces
            return reply(200, **traces.status(now))
        if method == "GET" and path == "/api/admin/traces/export":
            import traces
            q = event.get("queryStringParameters") or {}
            cursor = None
            if q.get("cursor"):
                try:
                    cursor = json.loads(q["cursor"])
                except ValueError:
                    raise PortalError(400, "That cursor is not valid.")
            return reply(200, **traces.export_page(q.get("slug") or None, q.get("shelf") or None, q.get("from") or None, q.get("to") or None, cursor))
        trace_one = re.fullmatch(r"/api/admin/traces/([a-z0-9][a-z0-9-]{0,29}|cw:[a-z0-9][a-z0-9-]{0,39})/(tr_[0-9a-f]{16})", path)  # a student slug, or a Chatwoot business (cw:<tenant>)
        if method == "GET" and trace_one:
            import traces
            return reply(200, **traces.get_trace(trace_one.group(1), trace_one.group(2)))
        if method == "DELETE" and trace_one:
            import traces
            return reply(200, **traces.delete_trace(trace_one.group(1), trace_one.group(2)))
        know_clear = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/knowledge/clear", path)
        if method == "POST" and know_clear:
            import knowledge
            item = get_token(know_clear.group(1))
            return reply(200, cleared=knowledge.portal_call(knowledge.clear, item, now), token=view(item, now, site_url))
        know_route = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/knowledge", path)
        if method == "POST" and know_route:
            import knowledge
            item = knowledge.set_knowledge(get_token(know_route.group(1)), body, now)
            return reply(200, token=view(item, now, site_url))
        if path == "/api/admin/knowledge" or path.startswith("/api/admin/knowledge/"):
            import knowledge
            routed = knowledge.admin_route(method, path, body, now)
            if routed:
                return reply(routed[0], **routed[1])
        access = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/domain-access", path)
        if method == "POST" and access:
            import domains
            item = domains.set_access(get_token(access.group(1)), body.get("enabled"))
            return reply(200, token=view(item, now, site_url))
        match = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/(revoke|extend|offline|online|approve|deny)", path)
        if method == "POST" and match:
            return token_action(get_token(match.group(1)), match.group(2), body, now, site_url)
        if (method, path) == ("GET", "/api/admin/resource-requests"):  # requests for more of the platform (resource_requests.py)
            import resource_requests
            return reply(200, **resource_requests.teacher_list(now))
        rr_teacher = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/resource-requests", path)
        if method == "POST" and rr_teacher:  # the teacher adds an extra themselves: same request, plan and approval (phase R4)
            import resource_requests
            item = get_token(rr_teacher.group(1))
            entry = resource_requests.submit(item, body, now, by_teacher=True)
            return reply(201, request=resource_requests.teacher_view(entry, item, now))
        if (method, path) == ("POST", "/api/admin/extras/email-sender"):
            import extras
            return reply(200, **extras.set_email_sender(body, now))
        rr_answer = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/resource-requests/([0-9a-f]{16})/(approve|ask|deny)", path)
        if method == "POST" and rr_answer:
            import resource_requests
            item, request_id, verb = get_token(rr_answer.group(1)), rr_answer.group(2), rr_answer.group(3)
            if verb == "approve":
                outcome, item = resource_requests.approve(item, request_id, body, now)
                return reply(202 if outcome == "replanned" else 200, outcome=outcome, token=view(item, now, site_url))
            else:
                item = resource_requests.answer(item, request_id, body, now, "changes_requested" if verb == "ask" else "denied")
            return reply(200, token=view(item, now, site_url))
        if (method, path) == ("GET", "/api/admin/extras"):  # granted AWS extras: spend, caps, pauses, history (extras.py)
            import extras
            return reply(200, **extras.overview(now))
        if (method, path) == ("POST", "/api/admin/extras/class-cap"):
            import extras
            return reply(200, **extras.set_class_cap(body, now))
        extra_action = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/extras/([a-z]{2,20})/(pause|resume|revoke)", path)
        if method == "POST" and extra_action:
            import extras
            extras.teacher_action(get_token(extra_action.group(1)), extra_action.group(2), extra_action.group(3), now)
            return reply(200, **extras.overview(now))
        extra_app = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/(extras-cap|move-to-user)", path)
        if method == "POST" and extra_app:
            import extras
            item = get_token(extra_app.group(1))
            if extra_app.group(2) == "extras-cap":
                extras.set_app_cap(item, body, now)
            else:
                extras.move_to_user(item, now)
            return reply(200, **extras.overview(now))
        limit_answer = re.fullmatch(r"/api/admin/tokens/([0-9a-f]{64})/limit-requests/([0-9a-f]{16})/(approve|deny)", path)
        if method == "POST" and limit_answer:  # the teacher answers a setting request (student_limits.py)
            import student_limits
            answer = student_limits.approve if limit_answer.group(3) == "approve" else student_limits.deny
            item = answer(get_token(limit_answer.group(1)), limit_answer.group(2), body, now)
            return reply(200, token=view(item, now, site_url))
    return reply(404, error="Unknown route.")


def student_backend(method, path, body, event, now, site_url):
    import backends
    item = student_token(event, now)
    sub = path[len("/api/student/backend"):]
    env_name = re.fullmatch(r"/env/([A-Za-z_][A-Za-z0-9_]*)", sub)
    if (method, sub) == ("GET", ""):
        item = backends.advance(item, now)  # setup advances one step per call, like the custom-domain poll
    elif (method, sub) == ("POST", "/upload-url"):
        import releases
        releases.refuse_live_publish(item)  # with preview sites on, the live backend changes only through Make live
        return reply(200, **backends.upload_url(item, now))
    elif (method, sub) == ("POST", "/publish"):
        import releases
        releases.refuse_live_publish(item)
        item = backends.publish(item, now)
    elif (method, sub) == ("GET", "/env"):  # the keys editor (F-env-json): the user's own values, the platform's names only
        return env_reply(backends, item, now, site_url, with_token=False)
    elif (method, sub) == ("PUT", "/env/all"):  # the keys editor's save: the user's own keys become exactly these
        item = backends.replace_own_env(item, body.get("variables"), now)
        return env_reply(backends, item, now, site_url, with_token=True)
    elif (method, sub) == ("PUT", "/env"):
        item = backends.set_env(item, body.get("name"), body.get("value"), now)
    elif method == "DELETE" and env_name:
        item = backends.delete_env(item, env_name.group(1), now)
    elif (method, sub) == ("GET", "/logs"):
        query = event.get("queryStringParameters") or {}
        return reply(200, **backends.logs(item, now, minutes=query.get("minutes"), limit=query.get("limit"), errors=query.get("errors") in ("1", "true")))
    elif (method, sub) == ("DELETE", ""):
        import releases
        releases.refuse_live_publish(item, releases.LIVE_BACKEND_STAYS)  # removing the live backend changes the live site too
        item = backends.remove(item, now)
    elif sub.startswith("/preview"):  # the preview side's backend (preview_backend.py)
        import preview_backend
        if (method, sub) == ("POST", "/preview/upload-url"):
            return reply(200, **preview_backend.upload_url(item, now))
        if (method, sub) == ("POST", "/preview/publish"):
            item = preview_backend.publish(item, now)
        elif (method, sub) == ("GET", "/preview"):
            item = preview_backend.advance(item, now)
        elif (method, sub) == ("DELETE", "/preview"):
            item = preview_backend.remove(item)
        else:
            return reply(404, error="Unknown route.")
    else:
        return reply(404, error="Unknown route.")
    return reply(200, token=view(item, now, site_url))


def env_reply(backends, item, now, site_url, with_token):
    """The keys editor's answer: never cached, because it carries the user's own values."""
    out = {"env": backends.env_split(item)}
    if with_token:
        out["token"] = view(item, now, site_url)
    result = reply(200, **out)
    result["headers"]["cache-control"] = "no-store"
    return result


def parse_body(event):
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    try:
        body = json.loads(raw)
    except ValueError:
        raise PortalError(400, "Request body must be JSON.")
    if not isinstance(body, dict):
        raise PortalError(400, "Request body must be a JSON object.")
    return body


def client_ip(event):
    """The visitor's address (trusted_ip.py: x-viewer-ip only together with our origin secret)."""
    return trusted_ip.client_ip(event)


def account_wait(failures):
    """Seconds the teacher account waits after this many wrong passwords in a row: none for the first few, then doubling up to the cap."""
    if failures < ACCOUNT_FREE_FAILURES:
        return 0
    return min(ACCOUNT_FIRST_WAIT * 2 ** min(failures - ACCOUNT_FREE_FAILURES, 20), ACCOUNT_MAX_WAIT)


def _wait_words(seconds):
    minutes = max(1, -(-int(seconds) // 60))
    return f"{minutes} minute" + ("" if minutes == 1 else "s")


def alert_login_slowdown(failures, now):
    """One e-mail through the alerts topic when the account starts to slow down, at most one per LOGIN_ALERT_SECONDS. Never fails the login."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return False
    bucket = int(now) // LOGIN_ALERT_SECONDS
    if db().counter_add(f"loginalert#{bucket}", 1, limit=1, ttl=int(now) + 2 * LOGIN_ALERT_SECONDS, now=now) is None:
        return False
    try:
        import boto3
        boto3.client("sns").publish(
            TopicArn=topic, Subject="Wrong passwords on your owner login"[:99],
            Message=(f"Your owner login has had {failures} wrong passwords in a row, so each new try now has to wait (up to "
                     f"{ACCOUNT_MAX_WAIT // 60} minutes). If it was not you, someone is guessing your password: nothing is needed while it stays "
                     f"long, but a fresh one is a good idea (node admin.mjs owner-setup <username>, which also clears the wait).\n"
                     f"A right password clears the wait. No more e-mails about this for {LOGIN_ALERT_SECONDS // 60} minutes.\n"
                     f"Sent {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(now))}."))
        return True
    except Exception as error:  # an e-mail must never fail the login
        log("teacher_login_alert_failed", error=type(error).__name__)
        return False


def teacher_login(body, event, now):
    cfg = require_teacher_config()
    ip = client_ip(event)
    seen = trusted_ip.ip_hash(ip)
    reset_at = int(cfg.get("reset_at") or 0)  # teacher-setup clears every wait: counts from before it are ignored
    fail_key = f"fail#{ip}"
    record = db().get(fail_key) or {}
    if int(record.get("first_at", 0)) < reset_at:
        record = {}
    if record.get("locked_until", 0) > now:
        log("teacher_login_refused", reason="address_locked", ip=seen)
        raise PortalError(429, "Too many failed attempts from this network. Try again in a few minutes.")
    account = db().get(ACCOUNT_FAIL_KEY) or {}
    if account and int(account.get("updated_at", 0)) < reset_at:
        db().delete(ACCOUNT_FAIL_KEY)
        account = {}
    waits_until = int(account.get("updated_at", 0)) + account_wait(int(account.get("count", 0)))
    if account and waits_until > now:
        log("teacher_login_refused", reason="account_slowed", ip=seen, failures=int(account.get("count", 0)))
        raise PortalError(429, f"Too many wrong passwords for this login. Try again in {_wait_words(waits_until - now)}.")

    username, password = str(body.get("username", "")), str(body.get("password", ""))
    digest = scrypt_hash(password, unb64(cfg["salt"]))  # always computed, so timing doesn't reveal a valid username
    ok = hmac.compare_digest(username.encode(), cfg["username"].encode()) & hmac.compare_digest(digest, unb64(cfg["hash"]))
    if not ok:
        count = record.get("count", 0) + 1 if record.get("first_at", 0) > now - LOCKOUT_SECONDS else 1
        db().put({
            "pk": fail_key, "count": count, "first_at": record.get("first_at", now) if count > 1 else now,
            "locked_until": now + LOCKOUT_SECONDS if count >= MAX_FAILED_LOGINS else 0, "ttl": now + 2 * LOCKOUT_SECONDS,
        })
        failures = db().counter_add(ACCOUNT_FAIL_KEY, 1, ttl=now + 86400, now=now) or 1  # atomic: parallel guesses all count
        wait = account_wait(failures)
        log("teacher_login_failed", ip=seen, address_failures=count, failures=failures, wait_seconds=wait)
        if wait:
            alert_login_slowdown(failures, now)
        raise PortalError(401, "Wrong username or password.")
    db().delete(fail_key)
    db().delete(ACCOUNT_FAIL_KEY)
    log("teacher_login", ip=seen)
    return reply(200, session=sign_session("teacher", cfg["username"], TEACHER_SESSION_SECONDS, now),
                 expires_at=now + TEACHER_SESSION_SECONDS)


def student_login(body, now, site_url):
    item, subject, cred = token_owner(str(body.get("token", "")).strip(), now)
    ttl = STUDENT_SESSION_SECONDS
    if cred and cred.get("expires_at") is not None:  # a session never outlives a pairing
        ttl = max(1, min(ttl, cred["expires_at"] - now))
    return reply(200, session=sign_session("student", subject, ttl, now), token=view(item, now, site_url))


def token_owner(token, now):
    """The site a token opens: (item, session subject, personal credential or None). Raises 401 for a token that opens nothing.
    Used by every place a student types a token: the student page and the Claude connector's sign-in (connector.py)."""
    import master_token
    item = master_token.site_of(token_hash(token)) if token else None  # the project's own token, the newest one when it was renewed
    cred = None
    if not item and token.startswith("mdp_"):  # a personal token: a computer paired with a Google account (access.py)
        import access
        found = access.credential_login(token_hash(token), now)
        if found:
            cred, item = found
    if not item and token.startswith("mdg_"):  # a short deploy token traded for a Playground repo's GitHub OIDC token (playground.py)
        import playground
        found = playground.deploy_login(token_hash(token), now)
        if found:
            cred, item = found
    if not item or item.get("revoked"):
        raise PortalError(401, "This token is not valid. Check it or ask an admin.")
    check_owner(item)
    subject = master_token.subject(item)  # a renewed project's session names its token, so the next New token ends it
    if cred:  # the session names the personal token, so ending that token stops the session at once
        subject = f"{item['id']}.{cred.get('subject') or cred['cid']}"
    return item, subject, cred


def check_owner(item):
    """A site MADE for a Google account (kind 'personal') stops working when that account is turned off, removed from the lists, or Google sign-in is off.
    A teacher's own token that a student linked to their account is not affected: it keeps working whatever the Google settings are, so turning Google off
    always brings the platform back to how it was."""
    if item.get("kind") == "personal":
        import access
        if not access.any_member_allowed(item):
            raise PortalError(401, "Nobody on this project can sign in right now. Ask an admin.")


def site_for_subject(subject, now):
    """The site a signed subject ("<site id>" or "<site id>.<credential>") still opens. Checked on every call, so revoking a token or
    signing a computer out takes effect at once."""
    site_id, _, computer = subject.partition(".")
    item = db().get(f"tok#{site_id}")
    if not item or item.get("revoked"):
        raise PortalError(401, "This token is no longer valid.")
    if computer.startswith("g"):  # a Playground deploy (playground.py): unbinding the repo or switching it off stops the session at once
        import playground
        if not playground.deploy_ok(computer[1:], site_id, now):
            raise PortalError(401, "This deploy sign-in has ended. Run the workflow again.")
    elif not computer or computer.startswith("m"):  # signed in with the project's own token: only its newest one still counts
        import master_token
        if computer != master_token.mark(item):
            raise PortalError(401, "This project has a new token. Ask an admin for it, then sign in again.")
    elif computer:
        import access
        if not access.credential_ok(computer, site_id, now):
            raise PortalError(401, "This sign-in has ended: the token was replaced or signed out, or you are no longer on the project. Sign in again.")
    check_owner(item)
    return item


def student_token(event, now):
    data = verify_session_data("student", event, now)
    item = site_for_subject(data["s"], now)
    if data.get("p") == STUDENT_PREVIEW_MARK:  # a teacher's student view (student_preview below): every change it makes is logged
        method = event["requestContext"]["http"]["method"]
        if method in ("POST", "PUT", "DELETE"):
            log("student_preview_write", method=method, path=event.get("rawPath", ""), slug=item["slug"])
    return item


def reactivate(item, expires_at, fields):
    """Set a new expiry; if the site was already taken offline, bring it back first."""
    if item.get("archived"):
        restore_site(item["slug"], tenant_id=item.get("tenant_id"))
        fields = {**fields, "archived": False}
    return db().update(item["pk"], {**fields, "expires_at": expires_at})


def take_offline(item, now):
    """Archive the site (idempotent: safe to repeat if an earlier run died halfway)."""
    if not item.get("archived"):
        archive_site(item["slug"], tenant_id=item.get("tenant_id"))
    return db().update(item["pk"], {"archived": True, "archived_at": item.get("archived_at") or now})


def sweep(now=None):
    """Daily job: archive the site of every token that is past expiry + grace. Archives are never deleted automatically."""
    now = int(now if now is not None else time.time())
    done, failed = [], []
    for item in db().list_prefix("tok#"):
        if item.get("archived") or item.get("revoked") or status_of(item, now) != "offline":
            continue
        try:
            take_offline(item, now)
            done.append(item["slug"])
            if (item.get("playground") or {}).get("state") == "ready":  # its Playground repo stops deploying and is archived (best effort)
                import playground
                playground.on_closed(item, now)
        except Exception as e:  # one bad site must not stop the rest; it is retried tomorrow
            failed.append(f"{item['slug']}: {e}")
    removed = []
    if os.environ.get("TENANT_DISTRIBUTION_ID"):
        import domains
        removed, failed_removals = domains.finish_pending_removals()
        failed += failed_removals
    import ai
    ai_result = ai.sweep(now)  # disables the AI key of every student who is no longer active (and re-enables after an extension)
    failed += ai_result["failed"]
    import extras
    extras_result = extras.daily(now)  # granted AWS extras: measure the month's spend, apply the caps, pause at expiry, remove later
    failed += extras_result["failed"]
    result = {"archived": done, "failed": failed, "domains_removed": removed}
    if extras_result["changed"]:
        result["extras_changed"] = extras_result["changed"]
    if ai_result["changed"]:
        result["ai_keys_changed"] = ai_result["changed"]
    return result


def student_preview(item, teacher, now, site_url):
    """A session that lets the teacher see and use the student page of one project. It never includes the token itself, and a revoked project has no student view."""
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked. A user cannot sign in to it, so there is no user view.")
    import master_token
    session = sign_session("student", master_token.subject(item), STUDENT_PREVIEW_SECONDS, now, extra={"p": STUDENT_PREVIEW_MARK})
    log("student_preview_opened", teacher=teacher, slug=item["slug"], expires_in=STUDENT_PREVIEW_SECONDS)
    return {"session": session, "expires_at": now + STUDENT_PREVIEW_SECONDS, "token": view(item, now, site_url)}


def token_action(item, action, body, now, site_url):
    regen = item.get("regen") or {}
    if action == "revoke":
        item = db().update(item["pk"], {"revoked": True})
        if (item.get("playground") or {}).get("state") == "ready":  # its Playground repo stops deploying and is archived (best effort)
            import playground
            playground.on_closed(item, now)
            item = db().get(item["pk"])
    elif action == "offline":
        item = take_offline(item, now)
    elif action == "online":  # bring a taken-offline site back WITHOUT changing the expiry (an expired token needs an extension, or the sweeper would archive it again)
        if item.get("revoked"):
            raise PortalError(409, "This token is revoked.")
        if not item.get("archived"):
            raise PortalError(409, "The site is already online.")
        if now >= item["expires_at"]:
            raise PortalError(409, "This token has expired. Extend it to bring the site back.")
        item = reactivate(item, item["expires_at"], {})
    elif action == "extend":
        days = parse_days(body)
        if item.get("revoked"):
            raise PortalError(409, "This token is revoked.")
        item = reactivate(item, max(item["expires_at"], now) + days * DAY, {})
    else:
        if regen.get("state") != "pending" or item.get("revoked"):
            raise PortalError(409, "There is no pending request for this token.")
        if action == "approve":
            days = parse_days(body)
            item = reactivate(item, now + days * DAY, {"regen": {**regen, "state": "approved", "resolved_at": now, "days": days}})
        else:
            reason = str(body.get("reason") or "").strip()[:300]
            item = db().update(item["pk"], {"regen": {**regen, "state": "denied", "resolved_at": now, "reason": reason}})
    import ai
    item = ai.sync_lifecycle(item, now)  # revoke/offline/expiry disable the student's AI key; extend/approve enable it again
    return reply(200, token=view(item, now, site_url))


def regen_request(item, body, now, site_url):
    v = view(item, now, site_url)
    if v["regen"]["state"] == "pending":
        raise PortalError(409, "You already have a request waiting for an admin.")
    if not v["can_request_regen"]:
        raise PortalError(403, f"You can request regeneration in the last {WARN_DAYS} days before your token expires.")
    note = str(body.get("note") or "").strip()
    if len(note) > 300:
        raise PortalError(400, "The note is too long (max 300 characters).")
    item = db().update(item["pk"], {"regen": {"state": "pending", "requested_at": now, "note": note}})
    return reply(200, token=view(item, now, site_url))


def reply(status, **body):
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}
