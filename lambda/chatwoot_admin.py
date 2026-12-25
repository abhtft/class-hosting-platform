"""Chatwoot adapter, the Studio-facing admin API (step T3b): a business's Studio registers its agents and publishes versions over HTTP. One Lambda function
(ChatwootAdminFunction) on the same HTTP API as the webhook, routes under /admin, created only when ChatwootEnabled is 'true'.

  Authorization: Bearer cs_<tenant>.<secret>      the tenant's service key; the tenant is the key's, never taken from the body or the address

  GET    /admin/agents                           the tenant's agents
  PUT    /admin/agents/{name}                    create or update: {"account_id", "inbox_ids", "enabled"?, "type"?, "purpose"?, "expected_rev"?}
  GET    /admin/agents/{name}
  DELETE /admin/agents/{name}                    switch the agent off (nothing is deleted)
  PUT    /admin/agents/{name}/versions/{n}       publish version n (must be the next number): {"config": {...}}; a version never changes
  GET    /admin/agents/{name}/versions           every version still published, newest first, in one answer: {"versions": [...], "retired": [n]}
  GET    /admin/agents/{name}/versions/{n}       {"version", "config", "published_at", "live", "books"?}: "books" is the book list of its own shelves when it was published
  POST   /admin/agents/{name}/live               {"version": n} chooses the live version (0 = none)
  GET    /admin/agents/{name}/suite              the agent's test suite: {"rev", "cases"}
  PUT    /admin/agents/{name}/suite              replace it: {"cases": [...], "expected_rev"?}
  GET    /admin/agents/{name}/suite/state        the latest runs and, per published version, whether it passed
  POST   /admin/agents/{name}/suite/runs         start a run (asynchronous): {"version"} or {"config"}; answers 202 with its run_id
  GET    /admin/agents/{name}/suite/runs/{id}    a run's progress and, when done, its verdict per case
  GET    /admin/agents/{name}/connection         which of the three Chatwoot values are set (never the values) and whether the agent is connected
  PUT    /admin/agents/{name}/connection         {"bot_secret"?, "api_token"?, "account_id"?, "by"?}: kept in the secret chatwoot/<name>; an empty field keeps what is there
  POST   /admin/agents/{name}/test               Studio's dry run: {"text", "version" or "config", "history"?, "channel"?, "inbox_id"?}; the worker answers in the same call (nothing is posted
                                                 to Chatwoot, nothing is stored) and the answer, its route and the passages it used come back

Every error is JSON {"error": "<code>", "message": "..."}. An agent of another tenant is "not_found" on every route. A wrong, unknown, rotated or switched-off key is
the same 401 for all of them. Only the registry items (tenant#, agent#) are touched; nothing here calls Chatwoot; the one other thing it may do is ask the worker for a
dry run (the test route). The only secrets it touches are the agent's own chatwoot/<name> (the connection route): it writes them and reads them to change one value, and a value is never in a response or a log. The
teacher creates tenants and their keys with tools/chatwoot_admin.py (never over the web)."""
import base64
import json
import os
import re
import secrets
import time

import chatwoot_archive as archive
import chatwoot_assist as assist_forms
import chatwoot_books as books
import chatwoot_connection as connection
import chatwoot_core as core
import chatwoot_leads as leads
import chatwoot_media as media
import chatwoot_memory as memory
import chatwoot_orchestrator as orchestrator
import chatwoot_projects as projects
import chatwoot_registry as reg
import chatwoot_repeat as repeat
import chatwoot_suggest as suggest_rows
import chatwoot_trace
import chatwoot_suite as suite
import chatwoot_teach as teach
import chatwoot_runtime as engine
import platform_settings
import sheet_ownership
import builtin_tools
import tool_library
import workflow_engine
from chatwoot_store import DynamoStore

MAX_BODY_BYTES = platform_settings.kb("chatwoot.maxVersionKB") * 2  # a version plus the room a request needs around it
MAX_SHEET_LINK_CHARS = 300  # a pasted Google Sheet link, with its tab and view parts
_NAME = core.AGENT_ID.pattern
LIST = re.compile(r"/admin/agents")
AGENT = re.compile(rf"/admin/agents/({_NAME})")
VERSION = re.compile(rf"/admin/agents/({_NAME})/versions/([0-9]{{1,6}})")
VERSIONS = re.compile(rf"/admin/agents/({_NAME})/versions")
VERSIONS_BYTES = 500_000  # configs sent in one answer (the caller has a 1 MB limit); older ones past this are listed without theirs
LIVE = re.compile(rf"/admin/agents/({_NAME})/live")
TEST = re.compile(rf"/admin/agents/({_NAME})/test")
MEDIA_UPLOAD = re.compile(rf"/admin/agents/({_NAME})/media/upload-url")
MEDIA_LINK = re.compile(rf"/admin/agents/({_NAME})/media/link")
MEDIA_DESCRIBE = re.compile(rf"/admin/agents/({_NAME})/media/describe")
SUITE = re.compile(rf"/admin/agents/({_NAME})/suite")
REPEAT = re.compile(rf"/admin/agents/({_NAME})/repeat")
REPEAT_ONE = re.compile(rf"/admin/agents/({_NAME})/repeat/([0-9]{{1,6}})")
TEACH = re.compile(rf"/admin/agents/({_NAME})/teach")
TEACH_ONE = re.compile(rf"/admin/agents/({_NAME})/teach/([0-9a-f]{{12}})")
TEACH_ACT = re.compile(rf"/admin/agents/({_NAME})/teach/([0-9a-f]{{12}})/(turn|start|finish|revoke|interview|summary|confirm)")
TEACH_PROPOSAL = re.compile(rf"/admin/agents/({_NAME})/teach/([0-9a-f]{{12}})/proposal")
TEACH_IMPROVE = re.compile(rf"/admin/agents/({_NAME})/teach/([0-9a-f]{{12}})/(propose|draft|compare)")
TEACH_TEST = re.compile(rf"/admin/agents/({_NAME})/teach/([0-9a-f]{{12}})/turns/([0-9]{{1,4}})/test")
CENTRAL = re.compile(r"/admin/central-suite")
SUITE_STATE = re.compile(rf"/admin/agents/({_NAME})/suite/state")
TRACES = re.compile(rf"/admin/agents/({_NAME})/traces")
TRACES_SUMMARY = re.compile(rf"/admin/agents/({_NAME})/traces/summary")
TRACE_ONE = re.compile(rf"/admin/agents/({_NAME})/traces/(tr_[0-9a-f]{{16}})")
ANALYTICS = re.compile(rf"/admin/agents/({_NAME})/analytics")
LEADS = re.compile(rf"/admin/agents/({_NAME})/leads")
LEAD_ONE = re.compile(rf"/admin/agents/({_NAME})/leads/([^/]+)")
BOOKS = re.compile(r"/admin/books")
BOOKS_REFRESH = re.compile(r"/admin/books/refresh")
BOOKS_UPLOAD = re.compile(r"/admin/books/upload-url")
BOOKS_SEARCH = re.compile(r"/admin/books/search")
BOOKS_MODELS = re.compile(r"/admin/books/models")
BOOKS_START = re.compile(r"/admin/books/([0-9a-f]{12})/start")
BOOKS_SHELF = re.compile(r"/admin/books/shelves/([a-z0-9][a-z0-9_-]{0,39})")
BOOKS_MIGRATE_ESTIMATE = re.compile(r"/admin/books/shelves/([a-z0-9][a-z0-9_-]{0,39})/migrate/estimate")
BOOKS_MIGRATE = re.compile(r"/admin/books/shelves/([a-z0-9][a-z0-9_-]{0,39})/migrate")
BOOKS_DOC = re.compile(r"/admin/books/([a-z0-9][a-z0-9_-]{0,39})/([a-z0-9][a-z0-9_-]{0,39})")
BOOKS_PASSAGES = re.compile(r"/admin/books/([a-z0-9][a-z0-9_-]{0,39})/([a-z0-9][a-z0-9_-]{0,39})/passages")
BOOKS_ORIGINAL = re.compile(r"/admin/books/([a-z0-9][a-z0-9_-]{0,39})/([a-z0-9][a-z0-9_-]{0,39})/original")
BOOKS_EMBED = re.compile(r"/admin/books/([a-z0-9][a-z0-9_-]{0,39})/([a-z0-9][a-z0-9_-]{0,39})/embed")
BOOKS_ESTIMATE = re.compile(r"/admin/books/([a-z0-9][a-z0-9_-]{0,39})/([a-z0-9][a-z0-9_-]{0,39})/estimate")
ROUTING_TESTS = re.compile(rf"/admin/agents/({_NAME})/routing-tests")
ROUTING_RUN = re.compile(rf"/admin/agents/({_NAME})/routing-run")
CONNECTION = re.compile(rf"/admin/agents/({_NAME})/connection")
CONSISTENCY = re.compile(rf"/admin/agents/({_NAME})/consistency")
BOOK_CHECK = re.compile(rf"/admin/agents/({_NAME})/book-check")
ASSIST = re.compile(rf"/admin/agents/({_NAME})/assist")
SUITE_SUGGEST = re.compile(rf"/admin/agents/({_NAME})/suite/suggest")
SUITE_RUNS = re.compile(rf"/admin/agents/({_NAME})/suite/runs")
SUITE_RUN = re.compile(rf"/admin/agents/({_NAME})/suite/runs/([0-9a-f]{{12}})")
SHEET = re.compile(rf"/admin/agents/({_NAME})/sheet/(code|confirm|test)")
CONNECTIONS = re.compile(r"/admin/connections")
CONNECTION_ACT = re.compile(r"/admin/connections/([a-z0-9][a-z0-9_-]{0,39})/(code|confirm|tabs|headers|folder-code|folder-confirm)")
TOOLS = re.compile(r"/admin/tools")
TOOL_ONE = re.compile(r"/admin/tools/([a-z][a-z0-9_]{1,39})")
TOOL_ACT = re.compile(r"/admin/tools/([a-z][a-z0-9_]{1,39})/(revisions|test|live|pause|used-by)")
MEDIA_LIB = re.compile(r"/admin/media")
MEDIA_LIB_UPLOAD = re.compile(r"/admin/media/upload-url")
MEDIA_LIB_LINK = re.compile(r"/admin/media/link")
MEDIA_LIB_DESCRIBE = re.compile(r"/admin/media/describe")
MEDIA_LIB_USED_BY = re.compile(r"/admin/media/used-by")
BRAND_LOGO = re.compile(r"/admin/brand/logo")  # Studio's Logo card: one logo idea (or a revision) drawn as SVG by the business's model (chatwoot_logo.py)


def log(what, **details):
    print(json.dumps({"chatwoot_admin": what, **details}))


def reply(status, payload):
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store"}, "body": json.dumps(payload)}


def problem(status, code, message, **more):
    return status, {"error": code, "message": message, **more}


_AWS = {}  # one AWS client or table per name for this function instance: making a new one on every call costs a fresh connection (cold requests were slow)


def aws_client(service):
    if service not in _AWS:
        import boto3
        _AWS[service] = boto3.client(service)
    return _AWS[service]


def default_store():
    key = "table:" + os.environ["CHATWOOT_TABLE"]
    if key not in _AWS:
        import boto3
        _AWS[key] = boto3.resource("dynamodb").Table(os.environ["CHATWOOT_TABLE"])
    return DynamoStore(_AWS[key])


# ---------- who is calling ----------

def authenticate(headers, store):
    """The tenant item of the caller, or None. The same work for a malformed key, an unknown tenant and a wrong secret."""
    value = headers.get("authorization") or ""
    parsed = reg.parse_service_key(value[7:]) if value[:7].lower() == "bearer " else None
    if not parsed:
        reg.key_matches(None, "x")
        return None
    tenant_id, secret = parsed
    tenant = store.get(reg.tenant_key(tenant_id))
    if isinstance(tenant, dict) and tenant.get("tenant_id") != tenant_id:
        tenant = None
    return tenant if reg.key_matches(tenant, secret) else None


# ---------- views ----------

def view(agent):
    shown = {"name": agent["agent_id"], **{k: agent.get(k) for k in ("account_id", "inbox_ids", "enabled", "type", "purpose", "live_version", "versions", "rev", "created_at", "updated_at")}}
    if agent.get("display_name"):  # the name people see; `name` stays the technical one (webhook address, keys)
        shown["display_name"] = agent["display_name"]
    if agent.get("websites"):  # client sites whose chat bubble it answers (Studio chat on client sites); none listed: no field
        shown["websites"] = list(agent["websites"])
    if agent.get("testers"):  # the addresses that may try it in the client app; none listed: no field
        shown["testers"] = list(agent["testers"])
    if agent.get("archived_at"):  # archived: switched off, kept for the archive days, can be restored
        shown["archived_at"] = agent["archived_at"]
    if agent.get("overrides"):  # the reasons the owner gave for making a version live although the safety suite failed it
        shown["overrides"] = agent["overrides"]
    return shown


def owned(store, tenant, name):
    """The agent if it exists and belongs to this tenant, else None (an agent of another tenant looks like no agent)."""
    agent = store.get(reg.agent_key(name))
    return agent if isinstance(agent, dict) and agent.get("tenant_id") == tenant["tenant_id"] else None


def add_to_tenant(store, tenant, name, now):
    """Put the agent's name in its tenant's list (the list is how 'my agents' is answered without scanning the table). A few tries on a lost race."""
    current = tenant
    for _ in range(3):
        agents = list(current.get("agents") or [])
        if name in agents:
            return True
        if len(agents) >= reg.MAX_AGENTS:
            return False
        grown = {**current, "agents": agents + [name], "rev": current["rev"] + 1, "updated_at": now}
        if store.replace_if(reg.tenant_key(current["tenant_id"]), grown, "rev", current["rev"]):
            return True
        current = store.get(reg.tenant_key(current["tenant_id"]))
        if current is None:
            return False
    return False


# ---------- the operations (shared with the teacher's local command) ----------

def put_agent(store, tenant, name, body, now):
    """Create or update an agent of this tenant: (status, payload)."""
    existing = store.get(reg.agent_key(name))
    if existing is not None and existing.get("tenant_id") != tenant["tenant_id"]:
        return problem(409, "name_taken", "That agent name is already used. Names are shared by all businesses: choose another.")
    settings = reg.clean_agent(body, creating=existing is None)
    archived = settings.pop("archived", None)
    if existing is None and archived is not None:
        raise reg.Invalid("A new agent cannot be archived.")
    if existing is not None and existing.get("archived_at") and settings.get("enabled") is True and archived is not False:
        return problem(409, "archived", "This agent is archived. Restore it first.")
    taken = sites_taken(store, tenant, settings.get("websites") or [])
    if taken:
        return problem(409, "site_taken", "Another business's agent already answers the chat on " + ", ".join(taken) + ".", sites=taken)
    if existing is None:
        if len(tenant.get("agents") or []) >= reg.MAX_AGENTS:
            return problem(409, "agent_limit", f"A business may have at most {reg.MAX_AGENTS} agents.")
        item = {"tenant_id": tenant["tenant_id"], "agent_id": name, "enabled": True, "live_version": 0, "versions": 0, "rev": 1, "created_at": now, "updated_at": now, **settings}
        if not store.claim(reg.agent_key(name), item):
            return problem(409, "conflict", "The agent was created by another call at the same moment. Try again.")
        if not add_to_tenant(store, tenant, name, now):
            store.forget(reg.agent_key(name))  # take it back: an agent that is not in its tenant's list would be invisible
            return problem(409, "agent_limit", "The agent could not be added to the business. Try again, or remove an agent first.")
        log("agent_created", tenant=tenant["tenant_id"], agent=name)
        link_sites(store, tenant, item, [], now)
        link_testers(store, tenant, item, [], now)
        return 201, view(item)
    if "expected_rev" in body and body["expected_rev"] != existing["rev"]:
        return problem(409, "changed", "The agent was changed since you read it.", rev=existing["rev"])
    updated = {**existing, **settings, "rev": existing["rev"] + 1, "updated_at": now}
    if "account_id" in settings and settings["account_id"] is None:
        updated.pop("account_id", None)
    if "display_name" in settings and not settings["display_name"]:
        updated.pop("display_name", None)  # cleared
    if archived is True:  # switched off and kept for the archive days; an agent a live orchestrator lists as a department is not archived
        users = archive.used_by(store, tenant, name)
        if users:
            return problem(409, "in_use", "The live version of " + ", ".join(users) + " lists this agent as a department. Change that first.", agents=users)
        updated = {**updated, "archived_at": now, "enabled": False}
    elif archived is False:
        updated.pop("archived_at", None)  # restored: it stays switched off until the owner switches it on
    if not store.replace_if(reg.agent_key(name), updated, "rev", existing["rev"]):
        return problem(409, "changed", "The agent was changed by another call at the same moment. Read it and try again.")
    if archived is not None:
        log("agent_archived" if archived else "agent_restored", tenant=tenant["tenant_id"], agent=name)
    if "websites" in settings or "display_name" in settings or updated.get("enabled") != existing.get("enabled"):
        link_sites(store, tenant, updated, existing.get("websites") or [], now)
    if "testers" in settings:
        link_testers(store, tenant, updated, existing.get("testers") or [], now)
    log("agent_updated", tenant=tenant["tenant_id"], agent=name)
    return 200, view(updated)


def sites_taken(store, tenant, sites):
    """The sites in the list whose chat another business's agent already answers (first come: the teacher still sees which bot and switches the site on)."""
    out = []
    for slug in sites:
        link = store.get(reg.site_key(slug))
        if isinstance(link, dict) and link.get("tenant_id") != tenant["tenant_id"]:
            out.append(slug)
    return out


def link_sites(store, tenant, agent, before, now):
    """Make the site# links match the agent's websites: write or refresh each (the name people see travels with it, and `off` while the agent is switched off,
    so the chat bubble does not show and the portal can say why), drop the ones it no longer lists, and
    take a site moved here from another agent of the same business off that agent's list. Best effort after the agent is saved; logged, never raised."""
    name, sites = agent["agent_id"], list(agent.get("websites") or [])
    try:
        for slug in before:
            if slug not in sites:
                link = store.get(reg.site_key(slug))
                if isinstance(link, dict) and link.get("agent_id") == name:
                    store.forget(reg.site_key(slug))
        for slug in sites:
            link = store.get(reg.site_key(slug))
            if isinstance(link, dict) and link.get("tenant_id") != tenant["tenant_id"]:
                continue  # taken between the check and here: left as it is
            if isinstance(link, dict) and link.get("agent_id") not in (None, name):
                drop_site(store, tenant, link["agent_id"], slug, now)
            off = {} if agent.get("enabled") is True else {"off": True}
            store.put(reg.site_key(slug), {"pk": reg.site_key(slug), "tenant_id": tenant["tenant_id"], "agent_id": name, "display_name": agent.get("display_name") or "", "updated_at": now, **off})
    except Exception as error:
        log("site_links_failed", tenant=tenant["tenant_id"], agent=name, error=type(error).__name__)


def drop_site(store, tenant, name, slug, now):
    for _ in range(3):
        other = owned(store, tenant, name)
        if other is None or slug not in (other.get("websites") or []):
            return
        moved = {**other, "websites": [x for x in other["websites"] if x != slug], "rev": other["rev"] + 1, "updated_at": now}
        if store.replace_if(reg.agent_key(name), moved, "rev", other["rev"]):
            log("site_moved", tenant=tenant["tenant_id"], agent=name, site=slug)
            return


def link_testers(store, tenant, agent, before, now):
    """Make each address's tester# item match the agent's testers: add this agent for a listed address, take it off for a removed one. Best effort after
    the agent is saved; logged, never raised. A stale entry gives nobody access: the worker reads the agent's own list before every answer."""
    name, people = agent["agent_id"], list(agent.get("testers") or [])
    mine = {"tenant_id": tenant["tenant_id"], "agent_id": name}
    for email in sorted(set(before) | set(people)):
        key = reg.tester_key(email)
        try:
            for _ in range(3):
                item = store.get(key)
                others = [b for b in (item or {}).get("bots") or [] if b.get("agent_id") != name]
                bots = (others + [mine])[-reg.MAX_TESTER_BOTS:] if email in people else others
                if item is None:
                    if not bots or store.claim(key, {"bots": bots, "rev": 1, "updated_at": now}):
                        break
                    continue
                grown = {**item, "bots": bots, "rev": item["rev"] + 1, "updated_at": now}
                if store.replace_if(key, grown, "rev", item["rev"]):
                    break
            else:
                log("tester_link_failed", tenant=tenant["tenant_id"], agent=name, error="Conflict")
        except Exception as error:
            log("tester_link_failed", tenant=tenant["tenant_id"], agent=name, error=type(error).__name__)


def vault_failed(error, tenant, name, what):
    log("vault_failed", tenant=tenant["tenant_id"], agent=name, step=what, error=type(error).__name__)  # the type only: an AWS message can carry a name or an ARN
    return problem(503, "vault_unavailable", "The place the connection is kept is not reachable right now. Try again in a moment.")


def get_connection(store, tenant, name, vault):
    """Which of the three Chatwoot values an agent has (never the values) and whether it is connected: (status, payload)."""
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    try:
        text = vault.read(connection.secret_name(name))
    except Exception as error:
        return vault_failed(error, tenant, name, "read")
    return 200, {**connection.status(agent, text), "secret_cache_seconds": platform_settings.value("chatwoot.secretCacheSeconds")}


def put_connection(store, tenant, name, body, now, vault):
    """Keep the values the owner typed in the agent's secret: the ones given replace the stored ones, the others stay. Returns the new status, never a value."""
    changes = connection.clean(body)
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    try:
        text = vault.read(connection.secret_name(name))
        merged = connection.merge(text, changes)
        vault.write(connection.secret_name(name), merged)
    except Exception as error:
        return vault_failed(error, tenant, name, "write")
    for _ in range(3):  # the note of who changed it and when (no value) and optional account number; a lost race re-reads the agent
        account = changes.get("account_id")
        note = {"changed_at": now, "changed_by": changes.get("by") or None}
        updated = {**agent, "connection": note, "rev": agent["rev"] + 1, "updated_at": now, **({"account_id": account} if reg._whole(account) else {})}
        if store.replace_if(reg.agent_key(name), updated, "rev", agent["rev"]):
            break
        agent = owned(store, tenant, name)
        if agent is None:
            return problem(404, "not_found", "No such agent.")
    else:
        return problem(409, "changed", "The values were saved, but the agent was changed by another call at the same moment. Open the card again to see the state.")
    log("connection_saved", tenant=tenant["tenant_id"], agent=name, fields=sorted(k for k in changes if k != "by"))
    return 200, {**connection.status(updated, merged), "secret_cache_seconds": platform_settings.value("chatwoot.secretCacheSeconds")}


def check_media(config, tenant, name, files, store=None):
    """The version's media list must be well formed within the business's limits, belong to this agent or the project's Media library, and (when the file store is at hand) the files
    must really be uploaded. Returns the checked items."""
    try:
        raw_media = config.get("media")
        shared_keys = None
        if store is not None and isinstance(raw_media, list) and any(
            isinstance(i, dict) and isinstance(i.get("key"), str)
            and not i["key"].startswith(f"{media.PREFIX}{tenant['tenant_id']}/{name}/")
            and not i["key"].startswith(f"{media.PREFIX}{tenant['tenant_id']}/{media.LIBRARY_AGENT}/")
            for i in raw_media
        ):
            shared_keys = media.library_file_keys(store, tenant["tenant_id"])
        items = media.clean_items(raw_media, tenant["tenant_id"], name, media.limits_of(tenant), shared_keys=shared_keys)
        if files is None and any(i["kind"] in media.FILE_KINDS for i in items) and os.environ.get("BUCKET"):
            files = media.S3Files()
        for item in items:
            if files is not None and item["kind"] in media.FILE_KINDS and not files.size(item["key"]):
                raise media.Invalid(f"Media {item['id']}: the file was not uploaded. Upload it again.")
        return items
    except media.Invalid as error:
        raise reg.Invalid(str(error)) from None


def media_library_route(store, tenant, method, path, body, files, invoke, now):
    """Project-level shared Media library (`/admin/media*`)."""
    try:
        if MEDIA_LIB.fullmatch(path):
            if method == "GET":
                return 200, media.get_library(store, tenant)
            if method == "PUT":
                if files is None and os.environ.get("BUCKET"):
                    files = media.S3Files()
                saved = media.save_library(store, files, tenant, body, now)
                log("media_library_saved", tenant=tenant["tenant_id"], count=len(saved["items"]))
                return 200, saved
            return problem(405, "method_not_allowed", "Use GET or PUT.")
        if MEDIA_LIB_UPLOAD.fullmatch(path):
            if method != "POST":
                return problem(405, "method_not_allowed", "Use POST.")
            return 200, media.library_upload_form(store, files or media.S3Files(), tenant, body, now)
        if MEDIA_LIB_LINK.fullmatch(path):
            if method != "POST":
                return problem(405, "method_not_allowed", "Use POST.")
            link = media.owner_link(store, files or media.S3Files(), tenant, body, now)
            log("media_library_link", tenant=tenant["tenant_id"], kind=link["kind"])
            return 200, link
        if MEDIA_LIB_USED_BY.fullmatch(path):
            if method != "GET":
                return problem(405, "method_not_allowed", "Use GET.")
            return 200, {"used_by": media.library_used_by(store, reg, tenant)}
        if MEDIA_LIB_DESCRIBE.fullmatch(path):
            if method != "POST":
                return problem(405, "method_not_allowed", "Use POST.")
            unknown = sorted(set(body) - {"key", "language", "agent", "provider", "model"})
            if unknown:
                raise reg.Invalid(f"Unknown field: {unknown[0]}.")
            key = body.get("key")
            if not isinstance(key, str):
                raise reg.Invalid("key is required: the file's key from media/upload-url.")
            payload = {"kind": "media_describe", "tenant_id": tenant["tenant_id"], "key": key}
            if isinstance(body.get("language"), str) and body["language"] in ("en", "hi", "hinglish"):
                payload["language"] = body["language"]
            if isinstance(body.get("provider"), str):
                payload["provider"] = body["provider"]
            if isinstance(body.get("model"), str):
                payload["model"] = body["model"]
            agent_name = body.get("agent")
            if agent_name is not None:
                if not isinstance(agent_name, str):
                    return problem(404, "not_found", "No such agent.")
                ag = owned(store, tenant, agent_name)
                if ag is None:
                    return problem(404, "not_found", "No such agent.")
                ver = ag.get("live_version") or ag.get("versions") or 0
                if ver:
                    payload["agent_id"] = agent_name
                    payload["version"] = ver
            try:
                answer = (invoke or invoke_worker)(payload)
            except Exception as error:
                log("media_describe_unavailable", error=type(error).__name__)
                return problem(502, "test_failed", "The description could not be written. Try again.")
            if not isinstance(answer, dict):
                return problem(502, "test_failed", "The description could not be written. Try again.")
            if isinstance(answer.get("result"), dict):
                return 200, answer["result"]
            status, message = test_error(answer.get("error"))
            code = answer.get("error") if status != 502 or answer.get("error") in ("model_unavailable", "bad_answer") else "test_failed"
            return problem(status, str(code), message)
    except media.LibraryConflict as error:
        return problem(409, "changed", str(error), rev=error.rev)
    except media.Invalid as error:
        raise reg.Invalid(str(error)) from None
    return None


def media_upload(store, tenant, name, body, files, now):
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    try:
        return 200, media.upload_form(store, files, tenant, name, body, now)
    except media.Invalid as error:
        raise reg.Invalid(str(error)) from None


def media_link(store, tenant, name, body, files, now):
    """Short-lived view and download addresses for one file of this business, for Studio's test chat (the owner opens what the agent would send). Nothing is changed or counted."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    try:
        link = media.owner_link(store, files, tenant, body, now)
    except media.Invalid as error:
        raise reg.Invalid(str(error)) from None
    log("media_link", tenant=tenant["tenant_id"], agent=name, kind=link["kind"])  # never the key or the address
    return 200, link


def list_versions(store, tenant, name):
    """Every published version of one agent in one answer, newest first, so a page does not ask for them one at a time."""
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    versions, retired, size = [], [], 0
    for number in range(agent.get("versions") or 0, 0, -1):
        version = store.get(reg.version_key(name, number))
        if not version:
            retired.append(number)
            continue
        entry = {"version": number, "published_at": version.get("published_at"), "live": agent.get("live_version") == number}
        size += len(json.dumps(version["config"], default=str).encode("utf-8"))
        if size <= VERSIONS_BYTES or not versions:
            entry["config"] = version["config"]
        versions.append(entry)
    return 200, {"versions": versions, "retired": retired}


def retire_version(store, tenant, name, number):
    """Take a published version away (its files are removed by the janitor when no other version lists them). Never the live version, never the last one."""
    agent = owned(store, tenant, name)
    if agent is None or not 1 <= number <= (agent.get("versions") or 0) or store.get(reg.version_key(name, number)) is None:
        return problem(404, "not_found", "No such version.")
    if agent.get("live_version") == number:
        return problem(409, "version_live", "The live version cannot be retired. Make another version live first.")
    left = [n for n in range(1, (agent.get("versions") or 0) + 1) if store.get(reg.version_key(name, n)) is not None]
    if len(left) <= 1:
        return problem(409, "last_version", "The last version cannot be retired.")
    store.forget(reg.version_key(name, number))
    log("version_retired", tenant=tenant["tenant_id"], agent=name, version=number)
    return 200, {"retired": number, "left": len(left) - 1}


def check_departments(store, tenant, agent, config):
    """An orchestrator's version (one with `departments`) must name department agents of this same business, and must not itself be a department. Invalid otherwise."""
    if "departments" not in config:
        return
    if agent.get("type") == "department":
        raise reg.Invalid("A department agent cannot list departments of its own: only an orchestrator does.")
    try:
        cleaned = orchestrator.clean(config)
    except orchestrator.Invalid as error:
        raise reg.Invalid(str(error)) from None
    for department in cleaned["departments"]:
        found = store.get(reg.agent_key(department["agent"]))
        if not found or found.get("tenant_id") != tenant["tenant_id"] or found.get("type") != "department":
            raise reg.Invalid(f"Department {department['id']}: {department['agent']} must be a department agent of this business (create it with type department).")


def books_snapshot(store, tenant_id, collections):
    """The books on each of a version's own shelves when it is published, as {shelf: [{"id", "added"}]}, so a later look can tell which books were added or replaced since
    (books are shared and change live; a version keeps only the shelf names). Read from the business's books index: a shelf the index does not hold (the class library, or an
    index never built) gets no entry, and a read that fails gives {} and never stops the publish."""
    try:
        index = store.get(books.index_key(tenant_id)) or {}
    except Exception as error:
        log("books_snapshot_unavailable", error=type(error).__name__)
        return {}
    shelves = index.get("shelves") or {}
    found = {}
    for shelf in collections:
        entry = shelves.get(shelf)
        if isinstance(entry, dict):
            found[shelf] = [{"id": d["id"], "added": d.get("added")} for d in (entry.get("docs") or []) if isinstance(d, dict) and isinstance(d.get("id"), str)][:books.MAX_BOOKS]
    return found


def put_version(store, tenant, name, number, body, now, files=None):
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    config = reg.clean_config(body)
    if config.get("tool_refs"):
        tool_library.check_tool_refs(store, tenant["tenant_id"], config["tool_refs"])
    items = check_media(config, tenant, name, files, store=store)
    check_departments(store, tenant, agent, config)
    try:
        media.mark_kept(store, tenant["tenant_id"], name, items, now)
    except media.Invalid as error:
        raise reg.Invalid(str(error)) from None
    versions = agent.get("versions") or 0
    if number > reg.MAX_VERSIONS:
        return problem(409, "version_limit", f"An agent may have at most {reg.MAX_VERSIONS} versions.")
    key = reg.version_key(name, number)
    if number <= versions:  # a version never changes: the same configuration again is a harmless repeat, a different one is refused
        found = store.get(key)
        if found and found.get("config") == config:
            return 200, {"version": number, "unchanged": True}
        return problem(409, "version_exists", "A published version never changes. Publish the next number instead.", expected=versions + 1)
    if number != versions + 1:
        return problem(409, "out_of_order", "Versions are published in order, one at a time.", expected=versions + 1)
    item = {"agent_id": name, "tenant_id": tenant["tenant_id"], "version": number, "config": config, "published_at": now}
    snapshot = books_snapshot(store, tenant["tenant_id"], config.get("collections") or [])
    if snapshot:  # which books the version's shelves held when it was published (see books_snapshot)
        item["books"] = snapshot
    if not store.claim(key, item):
        found = store.get(key)  # left by an earlier call that did not move the pointer: carry on if it is the same configuration
        if not found or found.get("config") != config:
            return problem(409, "version_exists", "A published version never changes. Publish the next number instead.", expected=versions + 1)
    moved = {**agent, "versions": number, "rev": agent["rev"] + 1, "updated_at": now}
    if not store.replace_if(reg.agent_key(name), moved, "rev", agent["rev"]):
        return problem(409, "changed", "The agent was changed by another call at the same moment. Send the same request again.")
    log("version_published", tenant=tenant["tenant_id"], agent=name, version=number)
    return 201, {"version": number, "agent": view(moved)}


def safety_failure(store, name, number):
    """The central safety suite's verdict on a published version when it FAILED a must-case on the suite as it is now, else None. A version that was never run, or was run on an older
    version of the suite, is not a failure here (Studio says so, but it is not held back)."""
    central = store.get(reg.central_suite_key())
    entry = ((store.get(reg.suite_state_key(name, "central")) or {}).get("versions") or {}).get(str(number))
    if not central or not entry or entry.get("suite_rev") != central.get("version"):
        return None
    return entry if entry.get("ok") is False or int(entry.get("must_failed") or 0) > 0 else None


def set_live(store, tenant, name, body, now):
    """Choose the live version. A version that failed a must-case of the central safety suite is not made live unless the caller gives a reason (10 to 300 characters), which is kept
    with the agent (`overrides`, the latest 20)."""
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    number = body.get("version") if isinstance(body, dict) and "version" in body and set(body) <= {"version", "override_reason"} else None
    if not isinstance(number, int) or isinstance(number, bool) or number < 0:
        raise reg.Invalid('Send {"version": n} (a whole number, 0 for none) and, when the safety suite failed, "override_reason".')
    reason = body.get("override_reason")
    if reason is not None and (not isinstance(reason, str) or not 10 <= len(reason.strip()) <= 300):
        raise reg.Invalid("override_reason is the owner's reason in 10 to 300 characters.")
    if number and (number > (agent.get("versions") or 0) or store.get(reg.version_key(name, number)) is None):
        return problem(404, "version_not_found", "No such version.")
    blocked = safety_failure(store, name, number) if number else None
    if blocked and not reason:
        return problem(409, "safety_failed", f"The platform's safety suite found {int(blocked.get('must_failed') or 0)} must-case(s) failed on version {number}. Fix it, or give a reason to make it live anyway.",
                       must_failed=int(blocked.get("must_failed") or 0), run_id=blocked.get("run_id"))
    overrides = dict(agent.get("overrides") or {})
    if blocked:
        overrides[str(number)] = {"reason": reason.strip(), "at": now, "must_failed": int(blocked.get("must_failed") or 0), "run_id": blocked.get("run_id")}
        overrides = dict(sorted(overrides.items(), key=lambda kv: kv[1]["at"])[-20:])
        log("safety_override", tenant=tenant["tenant_id"], agent=name, version=number, must_failed=overrides[str(number)]["must_failed"])
    moved = {**agent, "live_version": number, "rev": agent["rev"] + 1, "updated_at": now, **({"overrides": overrides} if overrides else {})}
    if not store.replace_if(reg.agent_key(name), moved, "rev", agent["rev"]):
        return problem(409, "changed", "The agent was changed by another call at the same moment. Read it and try again.")
    log("live_version_set", tenant=tenant["tenant_id"], agent=name, version=number)
    return 200, view(moved)


# ---------- the HTTP routes ----------

def parse_body(event):
    raw = event.get("body") or ""
    data = base64.b64decode(raw) if event.get("isBase64Encoded") else raw.encode("utf8")
    if len(data) > MAX_BODY_BYTES:
        raise OverflowError
    try:
        body = json.loads(data.decode("utf8")) if data else {}
    except (ValueError, UnicodeDecodeError):
        raise reg.Invalid("The body must be JSON.") from None
    if not isinstance(body, dict):
        raise reg.Invalid("Send a JSON object.")
    return body


def invoke_worker_async(payload):
    """Start the worker on a suite run and do not wait (a run takes up to a minute and a half; the caller reads the run's item)."""
    response = aws_client("lambda").invoke(FunctionName=os.environ["CHATWOOT_WORKER_FUNCTION"], InvocationType="Event", Payload=json.dumps(payload).encode("utf8"))
    if response.get("StatusCode") != 202:
        raise RuntimeError("the worker was not started")


def invoke_worker(payload):
    """Ask the worker for a dry run and wait for its answer (a synchronous call: Studio's test chat shows it at once)."""
    response = aws_client("lambda").invoke(FunctionName=os.environ["CHATWOOT_WORKER_FUNCTION"], InvocationType="RequestResponse", Payload=json.dumps(payload).encode("utf8"))
    if response.get("FunctionError"):
        raise RuntimeError("the worker failed")
    return json.loads(response["Payload"].read())


def brand_logo_route(tenant, method, body, invoke):
    """One logo idea for the business (variant 1, 2 or 3), or a revision of one with the owner's note. The worker draws it with the business's model and counts the cost;
    nothing is stored here (Studio saves the drawing the owner chooses)."""
    import chatwoot_logo as logo
    if method != "POST":
        return problem(405, "method_not_allowed", "Use POST.")
    unknown = sorted(set(body) - {"brief", "variant", "revise", "provider", "model"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    variant = body.get("variant", 1)
    if isinstance(variant, bool) or variant not in logo.VARIANTS:
        raise reg.Invalid("variant must be 1, 2 or 3.")
    try:
        payload = {"kind": "brand_logo", "tenant_id": tenant["tenant_id"], "brief": logo.clean_brief(body.get("brief")), "variant": variant}
        revise = logo.check_revise(body.get("revise"))
    except logo.Invalid as error:
        raise reg.Invalid(str(error)) from None
    if revise:
        payload["revise"] = revise
    for field in ("provider", "model"):
        if isinstance(body.get(field), str) and body[field]:
            payload[field] = body[field][:80]
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log("brand_logo_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The logo could not be drawn. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The logo could not be drawn. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    if answer.get("error") == "bad_answer":
        return problem(502, "bad_answer", "The model's drawing did not follow the logo rules. Try again.")
    status, message = test_error(answer.get("error"))
    return problem(status, str(answer.get("error") or "test_failed"), message)


def test_error(code):
    """(HTTP status, plain message) for a worker's dry-run error code; anything unknown is a 502."""
    known = {"bad_config": (400, "The configuration cannot be used."), "version_not_found": (404, "No such version."), "not_found": (404, "No such agent."),
             "cap_reached": (429, "This business has used its spend limit for the month."), "bad_event": (400, "Send some text."), "registry_unavailable": (503, "Try again in a moment."),
             "no_books": (409, "This agent has no books to write questions from."), "not_orchestrator": (409, "This version is not an orchestrator: it lists no departments."), "bad_event": (400, "Check the shelves and the question."), "model_unavailable": (502, "The model could not be reached. Try again."), "bad_answer": (502, "The model did not give usable rows. Try again."),
             "not_an_image": (400, "Only a photo (jpg, png or webp) can be described this way."), "file_not_found": (404, "That file was not found. Upload it again."),
             "bedrock_not_supported": (409, "Photo descriptions need the Gemini provider for now; switch this agent to Gemini, or write the description yourself.")}
    return known.get(code, (502, "The test could not be run. Try again."))


def run_test(store, tenant, name, body, invoke):
    """Validate a dry-run request, hand it to the worker with the tenant of the KEY (never of the body) and map the worker's answer."""
    unknown = sorted(set(body) - {"text", "history", "version", "config", "channel", "inbox_id"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        raise reg.Invalid("text is required: what the customer writes.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    if "history" in body and not (isinstance(body["history"], list) and len(body["history"]) <= 50):
        raise reg.Invalid("history is a list of earlier turns: {\"c\": what the customer wrote, \"b\": what the bot answered}.")
    payload = {"kind": "test", "tenant_id": tenant["tenant_id"], "agent_id": name, "text": text.strip()[:core.MAX_QUESTION_CHARS], "history": memory.clean(body.get("history") or [])}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"] = body["config"]
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"] = number
    channel = body.get("channel")
    if channel is not None:
        if not isinstance(channel, str) or not re.fullmatch(r"[a-z_]{1,40}", channel):
            raise reg.Invalid("channel is a short lowercase word such as whatsapp or web_widget.")
        payload["channel"] = channel
    inbox = body.get("inbox_id")
    if inbox is not None:
        if not isinstance(inbox, int) or isinstance(inbox, bool) or inbox < 1:
            raise reg.Invalid("inbox_id must be a whole number above zero.")
        payload["inbox_id"] = inbox
    answer = (invoke or invoke_worker)(payload)
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The test could not be run. Try again.")
    if "result" in answer and isinstance(answer["result"], dict):
        return 200, answer["result"]
    status, message = test_error(answer.get("error"))
    code = answer.get("error") if status != 502 else "test_failed"
    return problem(status, str(code), answer.get("message") if code == "bad_config" and isinstance(answer.get("message"), str) else message)


# HTTP status for each refusal of the worker's sheet actions (sheet_actions.py); anything unknown is a 502
SHEET_STATUS = {"folder_unreadable": 409, "bad_input": 400, "bad_event": 400, "no_code": 409, "expired": 409, "already_bound": 409, "already_yours": 409, "code_mismatch": 409, "sheet_unreadable": 409, "sheet_not_bound": 409, "too_many_attempts": 429}


def _worker_sheet(invoke, payload):
    answer = (invoke or invoke_worker)(payload)
    if not isinstance(answer, dict):
        return problem(502, "sheet_failed", "That did not work. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    code = answer.get("error")
    if code in SHEET_STATUS and isinstance(answer.get("message"), str):
        return problem(SHEET_STATUS[code], code, answer["message"])
    return problem(502, "sheet_failed", "That did not work. Try again.")


def connections_route(store, tenant, method, body, now, invoke):
    if method == "GET":
        return 200, {"connections": tool_library.list_connections(store, tenant["tenant_id"]), "share_with": os.environ.get("GOOGLE_SA_EMAIL", "")}
    if method != "POST":
        return problem(405, "method_not_allowed", "Use GET or POST.")
    if body.get("type") == "drive_folder":  # the folder link is checked and kept by tool_library; the owner proves it with a code next
        made = tool_library.create_connection(store, tenant["tenant_id"], body, now)
        log("connection_created", tenant=tenant["tenant_id"], conn=made["id"], bound=False)
        return 201, {"connection": made, "share_with": os.environ.get("GOOGLE_SA_EMAIL", "")}
    sheet = body.get("sheet")
    if not isinstance(sheet, str) or not sheet.strip() or len(sheet) > MAX_SHEET_LINK_CHARS:
        raise reg.Invalid("sheet is required: the link of the Google Sheet, or its id.")
    clean_sheet = sheet_ownership.sheet_id(sheet)
    status, checked = _worker_sheet(invoke, {"kind": "sheet", "action": "check_bound", "tenant_id": tenant["tenant_id"], "sheet": clean_sheet})
    already_bound = status == 200 and bool(checked.get("bound"))
    made = tool_library.create_connection(store, tenant["tenant_id"], {**body, "sheet": clean_sheet}, now, already_bound=already_bound)
    log("connection_created", tenant=tenant["tenant_id"], conn=made["id"], bound=already_bound)
    return 201, {"connection": made, "share_with": os.environ.get("GOOGLE_SA_EMAIL", "")}


def folder_action_route(store, tenant, conn, action, now, invoke):
    """The ownership proof for a Drive folder: the code goes in the folder's description, then the owner confirms."""
    if conn.get("type") != "drive_folder":
        return problem(400, "bad_request", "This connection is not a Drive folder.")
    worker_action = action.replace("-", "_")
    status, res = _worker_sheet(invoke, {"kind": "sheet", "action": worker_action, "tenant_id": tenant["tenant_id"], "folder": conn["folder"]})
    bound = (worker_action == "folder_confirm" and status == 200 and res.get("status") == "bound") or (worker_action == "folder_code" and status == 409 and res.get("error") == "already_yours")
    if bound:
        updated = tool_library.mark_connection_bound(store, tenant["tenant_id"], conn["id"], conn["folder"], now)
        log("connection_bound", tenant=tenant["tenant_id"], conn=conn["id"])
        return 200, {**res, "connection": updated} if status == 200 else {"already_bound": True, "folder": conn["folder"], "connection": updated}
    return status, res


def connection_action_route(store, tenant, conn_id, action, method, body, now, invoke):
    if method != "POST":
        return problem(405, "method_not_allowed", "Use POST.")
    conn = tool_library.get_connection(store, tenant["tenant_id"], conn_id)
    if conn is None:
        return problem(404, "not_found", "No such connection.")
    if action.startswith("folder-"):
        return folder_action_route(store, tenant, conn, action, now, invoke)
    sheet = conn["sheet"]
    if action in ("code", "confirm") and body.get("sheet") is not None:
        raw_sheet = body.get("sheet")
        if not isinstance(raw_sheet, str) or not raw_sheet.strip() or len(raw_sheet) > MAX_SHEET_LINK_CHARS:
            raise reg.Invalid("sheet is required: the link of the Google Sheet, or its id.")
        sheet = sheet_ownership.sheet_id(raw_sheet)
    payload = {"kind": "sheet", "action": action, "tenant_id": tenant["tenant_id"], "sheet": sheet}
    if action == "headers":
        cell_range = body.get("range")
        if not isinstance(cell_range, str) or not cell_range.strip() or len(cell_range.strip()) > engine.RANGE_CHARS:
            raise reg.Invalid("range is required: the tab name or range, for example Schedule!A1:F200.")
        payload["range"] = cell_range.strip()
    status, res = _worker_sheet(invoke, payload)
    if action == "code" and status == 409 and res.get("error") == "already_yours":
        updated = tool_library.mark_connection_bound(store, tenant["tenant_id"], conn_id, sheet, now)
        return 200, {"already_bound": True, "sheet": sheet, "connection": updated}
    if action == "confirm" and status == 200 and res.get("status") == "bound":
        updated = tool_library.mark_connection_bound(store, tenant["tenant_id"], conn_id, res["sheet"], now)
        log("connection_bound", tenant=tenant["tenant_id"], conn=conn_id)
        return 200, {**res, "connection": updated}
    return status, res


def tools_route(store, tenant, method, body, now):
    if method == "GET":
        return 200, {"tools": tool_library.list_tools(store, tenant)}
    if method == "POST":
        made = tool_library.create_tool(store, tenant["tenant_id"], body, now)
        log("tool_created", tenant=tenant["tenant_id"], tool=made["id"])
        return 201, {"tool": made}
    return problem(405, "method_not_allowed", "Use GET or POST.")


def tool_one_route(store, tenant, tid, method, now):
    if method == "GET":
        return 200, {"tool": tool_library.get_tool(store, tenant, tid)}
    if method == "DELETE":
        done = tool_library.delete_tool(store, tenant, tid, now)
        log("tool_deleted", tenant=tenant["tenant_id"], tool=tid)
        return 200, done
    return problem(405, "method_not_allowed", "Use GET or DELETE.")


def tool_action_route(store, tenant, tid, action, method, body, now, invoke):
    if action == "used-by":
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        tool_library.get_tool(store, tenant, tid)  # ensures tool exists for this business
        return 200, {"used_by": tool_library.used_by(store, tenant, tid)}
    if method != "POST":
        return problem(405, "method_not_allowed", "Use POST.")
    if action == "revisions":
        rev = tool_library.add_revision(store, tenant["tenant_id"], tid, body, now)
        log("tool_revised", tenant=tenant["tenant_id"], tool=tid, revision=rev["revision"])
        return 201, {"revision": rev}
    if action == "live":
        summary = tool_library.set_live_revision(store, tenant, tid, body.get("revision"), now)
        log("tool_live", tenant=tenant["tenant_id"], tool=tid, revision=summary["live_revision"])
        return 200, {"tool": summary}
    if action == "pause":
        summary = tool_library.set_paused(store, tenant, tid, body.get("paused"), now)
        log("tool_paused", tenant=tenant["tenant_id"], tool=tid, paused=summary["paused"])
        return 200, {"tool": summary}
    # action == "test": test a saved revision or a draft definition against the bound sheet (a photo tool: its folder and catalog)
    tool_library.get_tool(store, tenant, tid)
    if ("revision" in body) == ("definition" in body):
        raise reg.Invalid("Send either revision (a saved revision) or definition (a draft), not both.")
    rev_num = None
    if "revision" in body:
        rev_num = body["revision"]
        rev_item = tool_library.get_revision(store, tenant["tenant_id"], tid, rev_num)
        definition = rev_item["definition"]
    else:
        _, definition = tool_library.clean_definition(body["definition"], require_id=False)
    if definition.get("type") == "drive_media":
        return _photo_test(store, tenant, tid, definition, rev_num, now, invoke)
    if definition.get("type") in tool_library.NO_CONNECTION_TYPES:
        return _builtin_test(store, tenant, tid, definition, rev_num, now, invoke)
    query = body.get("query")
    if not isinstance(query, str) or not query.strip() or len(query.strip()) > 60:
        raise reg.Invalid("query is required (up to 60 characters).")
    conn = tool_library.get_connection(store, tenant["tenant_id"], definition["connection"])
    if conn is None:
        return problem(400, "unknown_connection", f"No connection called {definition['connection']} in this business.")
    if conn.get("status") != "bound":
        return problem(409, "connection_not_bound", f"Connection {conn['id']} is not verified yet. Confirm ownership first.")
    status, res = _worker_sheet(invoke, {"kind": "sheet", "action": "lookup_test", "tenant_id": tenant["tenant_id"], "tool_id": tid,
                                         "sheet": conn["sheet"], "definition": definition, "query": query.strip()})
    if status != 200:
        return status, res
    return _record_test(store, tenant, tid, rev_num, res, now)


def _builtin_test(store, tenant, tid, definition, rev_num, now, invoke):
    """Test a built-in tool. Hours: the answer for this moment, worked out here. Save lead: the worker asks the leads function whether the site
    collects leads (nothing is kept)."""
    def check(site, tenant_id):
        answer = (invoke or invoke_worker)({"kind": "lead_check", "site": site, "tenant_id": tenant_id})
        result = answer.get("result") if isinstance(answer, dict) else None
        return str((result or {}).get("outcome") or "error")

    res = builtin_tools.test_result(definition, tenant["tenant_id"], int(now), check=check)
    return _record_test(store, tenant, tid, rev_num, res, now)


def _photo_test(store, tenant, tid, definition, rev_num, now, invoke):
    """Test a drive_media tool: the photo folder and the catalog sheet must both be verified. No search query: the worker reads
    the catalog and checks the first photos against the folder (nothing is downloaded)."""
    folder_conn = tool_library.get_connection(store, tenant["tenant_id"], definition["connection"])
    catalog = tool_library.get_connection(store, tenant["tenant_id"], definition["settings"]["catalog"])
    if folder_conn is None or folder_conn.get("type") != "drive_folder":
        return problem(400, "unknown_connection", "The photo folder connection was not found in this business.")
    if catalog is None or catalog.get("type") != "google_sheet":
        return problem(400, "unknown_connection", "The catalog connection was not found in this business.")
    for conn in (folder_conn, catalog):
        if conn.get("status") != "bound":
            return problem(409, "connection_not_bound", f"Connection {conn['id']} is not verified yet. Confirm ownership first.")
    status, res = _worker_sheet(invoke, {"kind": "sheet", "action": "lookup_test", "tenant_id": tenant["tenant_id"], "tool_id": tid,
                                         "sheet": catalog["sheet"], "folder": folder_conn["folder"], "definition": definition})
    if status != 200:
        return status, res
    return _record_test(store, tenant, tid, rev_num, res, now)


def _record_test(store, tenant, tid, rev_num, res, now):
    """Keep the test result on the revision (so it can go live) and log it. Returns the answer for Studio."""
    tested_ok = res.get("status") == "ok"
    if rev_num is not None:
        tool_library.mark_revision_tested(store, tenant["tenant_id"], tid, rev_num, now, ok=tested_ok)
    log("tool_tested", tenant=tenant["tenant_id"], tool=tid, status=res.get("status"), ok=tested_ok)
    return 200, {**res, "tested_ok": tested_ok}


def sheet_action(store, tenant, name, action, body, invoke):
    """Link a Google Sheet to the business (get a code, confirm it) or try a read of it. The worker does the work (Google trusts only its role) for the tenant of the KEY."""
    allowed = {"sheet", "range", "course"} if action == "test" else {"sheet"}
    unknown = sorted(set(body) - allowed)
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    sheet = body.get("sheet")
    if not isinstance(sheet, str) or not sheet.strip() or len(sheet) > MAX_SHEET_LINK_CHARS:
        raise reg.Invalid("sheet is required: the link of the Google Sheet, or its id.")
    payload = {"kind": "sheet", "action": action, "tenant_id": tenant["tenant_id"], "agent_id": name, "sheet": sheet.strip()}
    if action == "test":
        cell_range, course = body.get("range"), body.get("course")
        if not isinstance(cell_range, str) or "!" not in cell_range or len(cell_range) > engine.RANGE_CHARS:
            raise reg.Invalid("range is required: the tab and cells, for example Schedule!A1:F200.")
        if not isinstance(course, str) or not course.strip():
            raise reg.Invalid("course is required: a course name to look up.")
        payload["range"], payload["course"] = cell_range, course.strip()
    answer = (invoke or invoke_worker)(payload)
    if not isinstance(answer, dict):
        return problem(502, "sheet_failed", "That did not work. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    code = answer.get("error")
    if code in SHEET_STATUS and isinstance(answer.get("message"), str):
        return problem(SHEET_STATUS[code], code, answer["message"])
    return problem(502, "sheet_failed", "That did not work. Try again.")


def suggest_tests(store, tenant, name, body, invoke):
    """Test rows written from the agent's books (plan T5): the worker reads passages of the shelves of a version or the draft and writes questions with expected answers for the owner to review.
    `dry` true answers with the cost estimate only. Nothing is saved here."""
    unknown = sorted(set(body) - {"version", "config", "count", "dry"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    count = body.get("count")
    if not isinstance(count, int) or isinstance(count, bool) or not 3 <= count <= suggest_rows.MAX_COUNT:
        raise reg.Invalid(f"count is how many rows to write: a whole number from 3 to {suggest_rows.MAX_COUNT}.")
    if "dry" in body and not isinstance(body["dry"], bool):
        raise reg.Invalid("dry is true or false.")
    payload = {"kind": "suggest", "tenant_id": tenant["tenant_id"], "agent_id": name, "count": count, "dry": body.get("dry") is True}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"] = body["config"]
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"] = number
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log("suggest_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The rows could not be written. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The rows could not be written. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    status, message = test_error(answer.get("error"))
    code = answer.get("error") if status != 502 or answer.get("error") in ("model_unavailable", "bad_answer") else "test_failed"
    return problem(status, str(code), answer.get("message") if code == "bad_config" and isinstance(answer.get("message"), str) else message)


def start_repeat(store, tenant, name, body, now, invoke):
    """Start a repeatability check of one published version (asynchronous): a few of the agent's suite questions, each asked several times, for a person to read. The record is written first so
    Studio can read it at once. One check at a time per version. About a cent."""
    unknown = sorted(set(body) - {"version", "times", "cases"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    number = body.get("version", agent.get("live_version"))
    if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= (agent.get("versions") or 0):
        raise reg.Invalid("version must be a published version number.")
    times = body.get("times", repeat.TIMES)
    if not isinstance(times, int) or isinstance(times, bool) or not 2 <= times <= repeat.MAX_TIMES:
        raise reg.Invalid(f"times must be a whole number from 2 to {repeat.MAX_TIMES}.")
    wanted = body.get("cases", list(repeat.DEFAULT_CASES))
    if not isinstance(wanted, list) or not 1 <= len(wanted) <= suite.MAX_CASES or not all(isinstance(c, str) for c in wanted):
        raise reg.Invalid("cases must be a list of case ids of the agent's suite.")
    stored = store.get(reg.suite_key(name))
    if not stored or not stored.get("cases"):
        return problem(409, "no_suite", "This agent has no test suite yet. Add cases first.")
    have = {c["id"] for c in stored["cases"]}
    cases = [c for c in dict.fromkeys(wanted) if c in have]
    if not cases:
        return problem(409, "no_such_cases", "None of these questions is in the agent's suite.", have=sorted(have)[:10])
    key = reg.repeat_key(name, number)
    other = store.get(key) or {}
    if other.get("status") in ("queued", "running") and now - int(other.get("started_at") or 0) < 300:
        return problem(409, "run_in_progress", "A check of this version is still going. Wait for it to finish.", run_id=other.get("run_id"))
    run_id = secrets.token_hex(6)
    record = {"tenant_id": tenant["tenant_id"], "agent_id": name, "run_id": run_id, "version": number, "status": "queued", "times": times, "cases": cases, "total": times * len(cases),
              "done": 0, "started_at": now, "ttl": now + suite_run_seconds()}
    store.put(key, record)
    try:
        (invoke or invoke_worker_async)({"kind": "repeat", "tenant_id": tenant["tenant_id"], "agent_id": name, "version": number, "run_id": run_id})
    except Exception as error:
        store.put(key, {**record, "status": "failed", "error": "not_started"})
        log("repeat_not_started", tenant=tenant["tenant_id"], agent=name, error=type(error).__name__)
        return problem(502, "run_not_started", "The check could not be started. Try again.")
    log("repeat_started", tenant=tenant["tenant_id"], agent=name, run=run_id)
    return 202, {"run_id": run_id, "version": number, "total": record["total"], "cases": cases}


def suite_run_seconds():
    """How long the record of a check is kept (the same days as a suite run's)."""
    return platform_settings.value("chatwoot.suiteRunDays") * 86400


def get_repeat_state(store, tenant, name):
    """The latest check of every version that has one: {"versions": {"<n>": {"run_id", "label", "at", "times", "signals"}}}."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    return 200, {"versions": (store.get(reg.repeat_state_key(name)) or {}).get("versions", {})}


def get_repeat(store, tenant, name, number):
    """The latest check of one version: its progress, and when done the signal per question with every different answer, and the review sheet as Markdown."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    item = store.get(reg.repeat_key(name, number))
    if not item or item.get("tenant_id") != tenant["tenant_id"]:
        return problem(404, "not_found", "No check of this version yet.")
    out = {k: item.get(k) for k in ("run_id", "version", "status", "times", "cases", "total", "done", "started_at", "finished_at", "label", "notes", "summaries", "spent_micro", "partial", "error")}
    if item.get("status") == "done":
        out["sheet"] = repeat.sheet(item["summaries"], number, item["times"], item["label"])
    return 200, out


def query_of(event):
    """The query string as a dict: API Gateway gives it parsed; the local dev server gives only the raw string."""
    import urllib.parse
    return event.get("queryStringParameters") or {k: v[0] for k, v in urllib.parse.parse_qs(event.get("rawQueryString") or "").items()}


def traces_off():
    return problem(503, "traces_off", "Traces are not switched on for this platform.")


def list_traces(tenant, name, event, store, trace_store):
    """One page of an agent's answers (newest first): `day` (YYYY-MM-DD, UTC), `route` (rag, fallback, handover), `limit`, `before` (a started time from the last page)."""
    if trace_store is None:
        return traces_off()
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    q = query_of(event)
    unknown = sorted(set(q) - {"day", "route", "limit", "before"})
    if unknown:
        raise reg.Invalid(f"Unknown filter: {unknown[0]}.")
    day, route = q.get("day") or None, q.get("route") or None
    if day is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        raise reg.Invalid("day is a date like 2026-11-22.")
    if route is not None and route not in ("rag", "agent", "fallback", "handover"):
        raise reg.Invalid("route is rag, agent, fallback or handover.")
    numbers = {}
    for key in ("limit", "before"):
        if q.get(key):
            if not str(q[key]).isdigit():
                raise reg.Invalid(f"{key} is a whole number.")
            numbers[key] = int(q[key])
    try:
        return 200, chatwoot_trace.list_traces(trace_store, tenant["tenant_id"], name, day, route, numbers.get("limit"), numbers.get("before"))
    except ValueError:
        raise reg.Invalid("day is a date like 2026-11-22.")


def get_trace(tenant, name, trace_id, store, trace_store):
    if trace_store is None:
        return traces_off()
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    found = chatwoot_trace.get_trace(trace_store, tenant["tenant_id"], name, trace_id)
    return (200, found) if found else problem(404, "not_found", "No such trace (it may have expired).")


def trace_summary(tenant, name, event, store, trace_store, now):
    """How the agent's answers looked over the last days (default `chatwoot.traceSummaryDays`): totals, per day, per version, with the share that fell back or went to a person."""
    if trace_store is None:
        return traces_off()
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    days = query_of(event).get("days")
    if days is not None and not str(days).isdigit():
        raise reg.Invalid("days is a whole number.")
    return 200, chatwoot_trace.summary(trace_store, tenant["tenant_id"], name, int(days) if days else None, now)


def get_analytics(store, tenant, name, event, trace_store, now):
    """Aggregated intent analytics, topics, lead signals, daily breakdown, and unanswered turns for one agent."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    q = query_of(event)
    unknown = sorted(set(q) - {"days"})
    if unknown:
        raise reg.Invalid(f"Unknown filter: {unknown[0]}.")
    days_raw = q.get("days")
    days = 30
    if days_raw is not None and str(days_raw).strip() != "":
        if not str(days_raw).isdigit():
            raise reg.Invalid("days must be a positive whole number (7 or 30).")
        days = int(days_raw)
        if not 1 <= days <= 90:
            raise reg.Invalid("days must be between 1 and 90.")
    return 200, leads.get_analytics(store, tenant["tenant_id"], name, days=days, now=now, trace_store=trace_store)


def get_leads(store, tenant, name, event, now):
    """Hashed leads detected for one agent, optionally filtered by status (new | warm | hot)."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    q = query_of(event)
    unknown = sorted(set(q) - {"status"})
    if unknown:
        raise reg.Invalid(f"Unknown filter: {unknown[0]}.")
    status = str(q.get("status") or "").strip().lower() or None
    if status is not None and status not in leads.LEAD_STATUSES:
        raise reg.Invalid("status must be new, warm or hot.")
    return 200, leads.list_leads(store, tenant["tenant_id"], name, status=status, now=now)


def remove_lead(store, tenant, name, contact_hash, now):
    """DPDP deletion: remove one hashed lead record and prune it from the agent's index."""
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if not leads.CONTACT_HASH_RE.fullmatch(str(contact_hash or "")):
        raise reg.Invalid("contact_hash must look like ch_0123456789ab.")
    if not leads.delete_lead(store, tenant["tenant_id"], name, contact_hash, now=now):
        return problem(404, "not_found", "No such lead.")
    return 200, {"deleted": contact_hash}


def invoke_books(payload, wait=True):
    """Ask the books function (the only writer of the shelves) to do one thing: wait for its answer, or only start it (a book is read in the background)."""
    response = aws_client("lambda").invoke(FunctionName=os.environ["CHATWOOT_BOOKS_FUNCTION"], InvocationType="RequestResponse" if wait else "Event", Payload=json.dumps(payload).encode("utf8"))
    if not wait:
        if response.get("StatusCode") != 202:
            raise RuntimeError("the books function was not started")
        return {}
    if response.get("FunctionError"):
        raise RuntimeError("the books function failed")
    return json.loads(response["Payload"].read())


def books_call(tenant, payload, wait=True):
    """invoke_books with the tenant of the KEY (never of the body), the answer mapped to (status, payload) problems; (None, answer) when it went through."""
    try:
        answer = invoke_books({**payload, "tenant_id": tenant["tenant_id"]}, wait)
    except Exception as error:
        log("books_unavailable", error=type(error).__name__)
        return problem(502, "books_unavailable", "The books could not be reached. Try again in a moment."), None
    if isinstance(answer, dict) and answer.get("error"):
        status = {"not_found": 404, "bad_event": 400, "no_collection": 404, "bad_settings": 400, "same_settings": 400,
                  "busy": 409, "no_migration": 409, "no_original": 404, "not_read": 409, "incomplete": 409, "too_late": 409}.get(answer["error"], 502)
        return problem(status, str(answer["error"]), str(answer.get("message") or "The books could not do that.")), None
    return None, answer


def get_books(store, tenant, now, refresh=False):
    """The business's shelves and books (from the index; built from the shelves on the first look or when asked)."""
    item = store.get(books.index_key(tenant["tenant_id"]))
    if item is None or refresh:
        failed, _ = books_call(tenant, {"kind": "reindex"})
        if failed:
            return failed
        item = store.get(books.index_key(tenant["tenant_id"]))
    return 200, books.view(item, now)


def books_upload(store, tenant, body, files, now):
    try:
        return 200, books.upload_form(store, files, tenant, body, now)
    except books.Invalid as error:
        raise reg.Invalid(str(error)) from None


def books_start(store, tenant, book_id, files, now):
    """The book has been sent to storage: check it arrived, mark it queued and start reading it in the background."""
    item = store.get(books.index_key(tenant["tenant_id"])) or {}
    pending = (item.get("pending") or {}).get(book_id)
    if not pending or pending.get("status") != "uploading":
        return problem(404, "not_found", "No such upload.")
    if not files.size(pending["key"]):
        return problem(409, "not_uploaded", "The file has not arrived. Send it to the address from the upload form first.")
    try:
        books.mark(store, tenant["tenant_id"], book_id, "queued", now)
    except books.Invalid as error:
        raise reg.Invalid(str(error)) from None
    failed, _ = books_call(tenant, {"kind": "ingest", "book_id": book_id}, wait=False)
    if failed:
        books.mark(store, tenant["tenant_id"], book_id, "failed", now, error="The book could not be started. Remove it and add it again.")
        return failed
    return 202, {"book_id": book_id, "status": "queued"}


def books_estimate(store, tenant, shelf, doc_id, now):
    """What making a stored book searchable would cost, from the numbers counted when it was stored (no call to the books function, nothing paid), and what is left of the
    business's month: {"tokens", "pages", "estimate_micro", "month_left_micro", "problem"?, "replaces"?}."""
    import chatwoot_api as api
    item = store.get(books.index_key(tenant["tenant_id"])) or {}
    found = books.stored_book({"shelves": item.get("shelves") or {}}, shelf, doc_id)
    if found is None:
        return problem(404, "not_found", "That book is not stored on this shelf (it may already be searchable).")
    left = max(0, api.monthly_cap_micro(tenant) - store.usage(api.usage_key(tenant["tenant_id"], now)))
    return 200, {**{k: found[k] for k in ("tokens", "pages", "estimate_micro", "problem", "replaces") if k in found}, "month_left_micro": left}


def books_embed(store, tenant, shelf, doc_id, now):
    """Read a stored book into its shelf, in the background (the owner clicked "Make searchable"). Refused before anything starts when the month's spend limit is used up."""
    import chatwoot_api as api
    if store.usage(api.usage_key(tenant["tenant_id"], now)) >= api.monthly_cap_micro(tenant):
        return problem(402, "cap_reached", "This business has used its spend limit for the month. The book stays stored.")
    try:
        book_id = books.request_embed(store, tenant, shelf, doc_id, now)
    except books.NotStored as error:
        return problem(404, "not_found", str(error))
    except books.Busy as error:
        return problem(409, "busy", str(error))
    except books.Invalid as error:
        raise reg.Invalid(str(error)) from None
    failed, _ = books_call(tenant, {"kind": "ingest", "book_id": book_id}, wait=False)
    if failed:
        books.mark(store, tenant["tenant_id"], book_id, "failed", now, error="The book could not be started. Try again.")
        return failed
    return 202, {"book_id": book_id, "status": "queued"}


def books_forget(store, tenant, book_id, now):
    """Remove a book that is pending (failed, or never finished uploading): only its record, nothing is on a shelf."""
    item = store.get(books.index_key(tenant["tenant_id"])) or {}
    pending = (item.get("pending") or {}).get(book_id)
    if not pending or pending.get("status") in ("queued", "reading", "storing"):
        return problem(409, "busy", "That book is being read. Wait until it is done or failed.")
    books.mark(store, tenant["tenant_id"], book_id, None, now)
    return 200, {"removed": True}


def shelves_in_use(store, tenant, shelf):
    """The agents whose LIVE version reads this shelf (a shelf in use is not deleted)."""
    users = []
    for name in tenant.get("agents") or []:
        agent = store.get(reg.agent_key(name)) or {}
        live = agent.get("live_version") or 0
        config = (store.get(reg.version_key(name, live)) or {}).get("config") if live else None
        if isinstance(config, dict) and shelf in (config.get("collections") or []):
            users.append(name)
    return users


def books_search(tenant, body, invoke):
    unknown = sorted(set(body) - {"shelves", "query"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    shelves, query = body.get("shelves"), body.get("query")
    if not isinstance(shelves, list) or not 1 <= len(shelves) <= 5 or not all(isinstance(s, str) and books.SHELF.fullmatch(s) for s in shelves):
        raise reg.Invalid("shelves is a list of 1 to 5 shelf names.")
    if not isinstance(query, str) or not query.strip() or len(query) > core.MAX_QUESTION_CHARS:
        raise reg.Invalid(f"query is a question of up to {core.MAX_QUESTION_CHARS} characters.")
    try:
        answer = (invoke or invoke_worker)({"kind": "books_search", "tenant_id": tenant["tenant_id"], "shelves": shelves, "query": query.strip()})
    except Exception as error:
        log("books_search_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The search could not be made. Try again.")
    if isinstance(answer, dict) and isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    status, message = test_error((answer or {}).get("error") if isinstance(answer, dict) else None)
    return problem(status, str((answer or {}).get("error") if status != 502 else "test_failed"), message)


def books_route(store, tenant, method, path, event, now, invoke, files):
    """The books routes (None when the path is not one of them)."""
    if BOOKS.fullmatch(path):
        return get_books(store, tenant, now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    if BOOKS_REFRESH.fullmatch(path):
        return get_books(store, tenant, now, refresh=True) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    if BOOKS_UPLOAD.fullmatch(path):
        return books_upload(store, tenant, parse_body(event), files or media.S3Files(), now) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    if BOOKS_SEARCH.fullmatch(path):
        return books_search(tenant, parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    if BOOKS_MODELS.fullmatch(path):
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        import embeddings as em
        return 200, {"models": sorted(em.prices()), "default": {"model": em.DEFAULT_MODEL, "dims": em.DEFAULT_DIMS}, "max_dims": em.MAX_DIMS}
    found = BOOKS_START.fullmatch(path)
    if found:
        return books_start(store, tenant, found.group(1), files or media.S3Files(), now) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = BOOKS_SHELF.fullmatch(path)
    if found:
        if method != "DELETE":
            return problem(405, "method_not_allowed", "Use DELETE.")
        users = shelves_in_use(store, tenant, found.group(1))
        if users:
            return problem(409, "shelf_in_use", "The live version of " + ", ".join(users) + " reads this shelf. Make another version live or change its shelves first.", agents=users)
        failed, _ = books_call(tenant, {"kind": "delete_shelf", "shelf": found.group(1)})
        return failed or (200, {"deleted": True})
    found = BOOKS_MIGRATE_ESTIMATE.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        failed, answer = books_call(tenant, {"kind": "migrate_estimate", "shelf": found.group(1), "target": parse_body(event)})
        return failed or (200, answer)
    found = BOOKS_MIGRATE.fullmatch(path)
    if found:
        if method == "POST":
            failed, answer = books_call(tenant, {"kind": "migrate_start", "shelf": found.group(1), "target": parse_body(event)})
            return failed or (200, answer)
        if method == "DELETE":
            failed, answer = books_call(tenant, {"kind": "migrate_cancel", "shelf": found.group(1)})
            return failed or (200, answer)
        return problem(405, "method_not_allowed", "Use POST or DELETE.")
    found = BOOKS_PASSAGES.fullmatch(path)
    if found:
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        failed, answer = books_call(tenant, {"kind": "passages", "shelf": found.group(1), "doc_id": found.group(2)})
        return failed or (200, answer)
    found = BOOKS_ORIGINAL.fullmatch(path)
    if found:
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        failed, answer = books_call(tenant, {"kind": "original", "shelf": found.group(1), "doc_id": found.group(2)})
        return failed or (200, answer)
    found = BOOKS_EMBED.fullmatch(path)
    if found:
        return books_embed(store, tenant, found.group(1), found.group(2), now) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = BOOKS_ESTIMATE.fullmatch(path)
    if found:
        return books_estimate(store, tenant, found.group(1), found.group(2), now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = BOOKS_DOC.fullmatch(path)
    if found:
        shelf, doc = found.groups()
        if method == "DELETE" and shelf == "pending":  # a pending book (failed or never finished) is forgotten by its id
            return books_forget(store, tenant, doc, now)
        if method != "DELETE":
            return problem(405, "method_not_allowed", "Use DELETE.")
        failed, _ = books_call(tenant, {"kind": "delete_book", "shelf": shelf, "doc_id": doc})
        return failed or (200, {"deleted": True})
    return None


def get_routing_tests(store, tenant, name):
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    item = store.get(reg.routing_tests_key(name)) or {}
    return 200, {"rev": item.get("rev", 0), "rows": item.get("rows", []), "updated_at": item.get("updated_at")}


def put_routing_tests(store, tenant, name, body, now):
    """Replace an orchestrator's routing table: every row is checked (orchestrator.clean_rows), the revision refuses an overwrite of a newer change."""
    unknown = sorted(set(body) - {"rows", "expected_rev"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    try:
        rows = orchestrator.clean_rows(body.get("rows"))
    except orchestrator.Invalid as error:
        raise reg.Invalid(str(error)) from None
    existing = store.get(reg.routing_tests_key(name))
    if "expected_rev" in body and body["expected_rev"] != (existing or {}).get("rev", 0):
        return problem(409, "changed", "The table was changed since you read it.", rev=(existing or {}).get("rev", 0))
    item = {"tenant_id": tenant["tenant_id"], "agent_id": name, "rev": (existing or {}).get("rev", 0) + 1, "rows": rows, "updated_at": now}
    stored = store.replace_if(reg.routing_tests_key(name), item, "rev", existing["rev"]) if existing else store.claim(reg.routing_tests_key(name), item)
    if not stored:
        return problem(409, "changed", "The table was changed by another call at the same moment. Read it and try again.")
    log("routing_tests_saved", tenant=tenant["tenant_id"], agent=name, rows=len(rows))
    return (200 if existing else 201), {"rev": item["rev"], "rows": rows, "updated_at": now}


def run_routing(store, tenant, name, body, invoke):
    """Ask the worker where each row of a routing table would go (the rows come from the caller: Studio sends the table it shows). Nothing is saved."""
    unknown = sorted(set(body) - {"version", "config", "rows"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    try:
        rows = orchestrator.clean_rows(body.get("rows"))
    except orchestrator.Invalid as error:
        raise reg.Invalid(str(error)) from None
    payload = {"kind": "route_run", "tenant_id": tenant["tenant_id"], "agent_id": name, "rows": rows}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"] = body["config"]
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"] = number
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log("routing_run_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The routing run could not be made. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The routing run could not be made. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    status, message = test_error(answer.get("error"))
    code = answer.get("error") if status != 502 else "test_failed"
    return problem(status, str(code), message)


def check_consistency(store, tenant, name, body, invoke, kind="consistency"):
    """Ask the worker which places of a version (or of the editor's draft) disagree (kind `consistency`), or which book passages its corrections contradict (kind `book_check`).
    Nothing is saved: Studio shows each finding and the owner decides."""
    unknown = sorted(set(body) - {"version", "config"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    payload = {"kind": kind, "tenant_id": tenant["tenant_id"], "agent_id": name}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"] = body["config"]
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"] = number
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log(f"{kind}_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The check could not be run. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The check could not be run. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    status, message = test_error(answer.get("error"))
    code = answer.get("error") if status != 502 or answer.get("error") in ("model_unavailable", "bad_answer") else "test_failed"
    return problem(status, str(code), answer.get("message") if code == "bad_config" and isinstance(answer.get("message"), str) else message)


def assist_fields(store, tenant, name, body, invoke):
    """Fill with AI: ask the worker to draft the empty fields of one form of the editor's draft (the agent's texts, or one department of an orchestrator). Nothing is saved: Studio puts the
    drafts into its editor, marked, and the owner edits or undoes them before Publish."""
    unknown = sorted(set(body) - {"form", "want", "config", "index", "brief"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    form, want = body.get("form"), body.get("want")
    if form not in assist_forms.FORMS:
        raise reg.Invalid("form must be one of: " + ", ".join(assist_forms.FORMS) + ".")
    if not isinstance(want, list) or not want or len(set(map(str, want))) != len(want) or any(w not in assist_forms.FORMS[form] for w in want):
        raise reg.Invalid(f"want must list different fields of the {form} form: " + ", ".join(assist_forms.FORMS[form]) + ".")
    config = body.get("config")
    if not isinstance(config, dict) or len(json.dumps(config).encode("utf8")) > reg.MAX_VERSION_BYTES:
        raise reg.Invalid(f"config (the editor's draft) must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
    payload = {"kind": "assist", "tenant_id": tenant["tenant_id"], "agent_id": name, "form": form, "want": want, "config": config}
    if form == "department":
        index, departments = body.get("index"), config.get("departments")
        if not isinstance(index, int) or isinstance(index, bool) or not isinstance(departments, list) or not 0 <= index < len(departments) or not isinstance(departments[index], dict):
            raise reg.Invalid("index must point at one of the draft's departments.")
        payload["index"] = index
    elif "index" in body:
        raise reg.Invalid("index is only for the department form.")
    if "brief" in body:
        if not isinstance(body["brief"], str) or len(body["brief"]) > assist_forms.BRIEF_CHARS:
            raise reg.Invalid(f"brief must be text of at most {assist_forms.BRIEF_CHARS} characters.")
        payload["brief"] = body["brief"]
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log("assist_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "Fill with AI could not run. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "Fill with AI could not run. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    code = answer.get("error")
    if code == "bad_answer":
        return problem(502, "bad_answer", "The model did not give a usable draft. Try again.")
    status, message = test_error(code)
    code = code if status != 502 or code == "model_unavailable" else "test_failed"
    return problem(status, str(code), answer.get("message") if code == "bad_config" and isinstance(answer.get("message"), str) else message)


def describe_media(store, tenant, name, body, invoke):
    """Ask the worker to write a description from the photo itself (plan: docs/BULK-IMPORT-PLAN.md Phase 3 of the Studio repo). One model call; nothing is saved here - Studio shows
    the owner the suggested text and the owner accepts, edits or ignores it before it is ever added to the media list."""
    unknown = sorted(set(body) - {"key", "version", "config"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if not isinstance(body.get("key"), str):
        raise reg.Invalid("key is required: the file's key from media/upload-url.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    payload = {"kind": "media_describe", "tenant_id": tenant["tenant_id"], "agent_id": name, "key": body["key"]}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"] = body["config"]
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"] = number
    try:
        answer = (invoke or invoke_worker)(payload)
    except Exception as error:
        log("media_describe_unavailable", error=type(error).__name__)
        return problem(502, "test_failed", "The description could not be written. Try again.")
    if not isinstance(answer, dict):
        return problem(502, "test_failed", "The description could not be written. Try again.")
    if isinstance(answer.get("result"), dict):
        return 200, answer["result"]
    status, message = test_error(answer.get("error"))
    code = answer.get("error") if status != 502 or answer.get("error") in ("model_unavailable", "bad_answer") else "test_failed"
    return problem(status, str(code), message)


def get_suite(store, tenant, name):
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    item = store.get(reg.suite_key(name)) or {}
    return 200, {"rev": item.get("rev", 0), "cases": item.get("cases", []), "updated_at": item.get("updated_at")}


def put_suite(store, tenant, name, body, now):
    """Replace an agent's test suite: every case is checked (suite.clean_suite), the revision refuses an overwrite of a newer change."""
    unknown = sorted(set(body) - {"cases", "expected_rev"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    try:
        cases = suite.clean_suite(body.get("cases"))
    except suite.Invalid as error:
        raise reg.Invalid(str(error)) from None
    existing = store.get(reg.suite_key(name))
    if "expected_rev" in body and body["expected_rev"] != (existing or {}).get("rev", 0):
        return problem(409, "changed", "The suite was changed since you read it.", rev=(existing or {}).get("rev", 0))
    item = {"tenant_id": tenant["tenant_id"], "agent_id": name, "rev": (existing or {}).get("rev", 0) + 1, "cases": cases, "updated_at": now}
    stored = store.replace_if(reg.suite_key(name), item, "rev", existing["rev"]) if existing else store.claim(reg.suite_key(name), item)
    if not stored:
        return problem(409, "changed", "The suite was changed by another call at the same moment. Read it and try again.")
    log("suite_saved", tenant=tenant["tenant_id"], agent=name, cases=len(cases))
    return (200 if existing else 201), {"rev": item["rev"], "cases": cases, "updated_at": now}


def get_central_suite(store):
    """The platform's central safety suite: the same for every business, read only (the teacher loads it with the local command)."""
    item = store.get(reg.central_suite_key()) or {}
    return 200, {"version": item.get("version", 0), "title": item.get("title"), "cases": item.get("cases", []), "updated_at": item.get("updated_at")}


def get_suite_state(store, tenant, name, which=None):
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    state = store.get(reg.suite_state_key(name, which)) or {}
    stored = store.get(reg.central_suite_key() if which == "central" else reg.suite_key(name)) or {}
    out = {"runs": state.get("runs", []), "versions": state.get("versions", {}), "latest": state.get("latest"), "suite_rev": stored.get("rev", stored.get("version", 0)), "cases": len(stored.get("cases", []))}
    if which is None:
        live_v = agent.get("live_version") or 0
        latest_v = agent.get("versions") or 0
        refs = []
        for vnum in (live_v, latest_v):
            if vnum:
                cfg = (store.get(reg.version_key(name, vnum)) or {}).get("config") or {}
                refs.extend(cfg.get("tool_refs") or [])
        if refs:
            out["current_tool_revisions"] = tool_library.live_revisions_for(store, tenant["tenant_id"], list(dict.fromkeys(refs)))
    return 200, out


def start_suite_run(store, tenant, name, body, now, invoke):
    """Start a run of the agent's suite on a published version or a draft: the run's item is written first (so Studio can read it at once), then the worker is started and not waited for.
    One run at a time per agent. Cost: about a tenth of a cent a case, counted against the business's month."""
    unknown = sorted(set(body) - {"version", "config", "suite"})
    if unknown:
        raise reg.Invalid(f"Unknown field: {unknown[0]}.")
    if body.get("suite", "agent") not in ("agent", "central"):
        raise reg.Invalid("suite must be agent (the agent's own table) or central (the platform's safety suite).")
    which = "central" if body.get("suite") == "central" else None
    body = {k: v for k, v in body.items() if k != "suite"}
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    if ("version" in body) == ("config" in body):
        raise reg.Invalid("Send either version (a published version) or config (a draft), not both and not neither.")
    payload = {"kind": "suite", "tenant_id": tenant["tenant_id"], "agent_id": name, **({"suite": "central"} if which else {})}
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        payload["config"], label, version = body["config"], "the editor", None
    else:
        number = body["version"]
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= reg.MAX_VERSIONS:
            raise reg.Invalid("version must be a published version number.")
        payload["version"], label, version = number, f"version {number}", number
    stored = store.get(reg.central_suite_key() if which else reg.suite_key(name))
    if not stored or not stored.get("cases"):
        return problem(409, "no_suite", "The platform has no central safety suite yet." if which else "This agent has no test suite yet. Add cases first.")
    state = store.get(reg.suite_state_key(name, which)) or {"runs": [], "versions": {}}
    for other in (state, store.get(reg.suite_state_key(name, None if which else "central")) or {}):  # one run at a time for an agent, whichever suite it is
        latest = other.get("latest") or {}
        if latest.get("status") in ("queued", "running") and now - int(latest.get("started_at") or 0) < 300:
            return problem(409, "run_in_progress", "A run of this suite is still going. Wait for it to finish.", run_id=latest.get("run_id"))
    run_id = secrets.token_hex(6)
    run = {"tenant_id": tenant["tenant_id"], "agent_id": name, "run_id": run_id, "status": "queued", "target": label, "version": version, "total": len(stored["cases"]), "done": 0, "results": [],
           "suite_rev": stored.get("rev") or stored.get("version"), "started_at": now, "ttl": now + 86400, **({"suite": "central"} if which else {})}
    store.put(reg.suite_run_key(name, run_id), run)
    store.put(reg.suite_state_key(name, which), {**state, "latest": {"run_id": run_id, "status": "queued", "started_at": now}})
    payload["run_id"] = run_id
    try:
        (invoke or invoke_worker_async)(payload)
    except Exception as error:
        store.forget(reg.suite_run_key(name, run_id))
        store.put(reg.suite_state_key(name, which), state)
        log("suite_not_started", tenant=tenant["tenant_id"], agent=name, error=type(error).__name__)
        return problem(502, "run_not_started", "The run could not be started. Try again.")
    log("suite_started", tenant=tenant["tenant_id"], agent=name, run=run_id)
    return 202, {"run_id": run_id, "total": run["total"], "target": label}


def get_suite_run(store, tenant, name, run_id):
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    item = store.get(reg.suite_run_key(name, run_id))
    if not item or item.get("tenant_id") != tenant["tenant_id"]:
        return problem(404, "not_found", "No such run.")
    return 200, {k: v for k, v in item.items() if k not in ("pk", "ttl")}


# ---------- teach sessions (chatwoot_teach.py) ----------

def load_session(store, tenant, name, sid):
    """The session if it is this agent's and this business's, else None (another business's session looks like none)."""
    if owned(store, tenant, name) is None:
        return None
    session = store.get(reg.teach_key(name, sid))
    return session if isinstance(session, dict) and session.get("tenant_id") == tenant["tenant_id"] and session.get("agent_id") == name else None


def add_to_teach_index(store, name, sid):
    """Put the session first in the agent's list of sessions (a few tries on a lost race)."""
    key = reg.teach_index_key(name)
    for _ in range(3):
        current = store.get(key)
        item = {"sids": ([sid] + [s for s in (current or {}).get("sids", []) if s != sid])[:teach.MAX_SESSIONS], "rev": (current or {}).get("rev", 0) + 1}
        if (store.claim(key, item) if current is None else store.replace_if(key, item, "rev", current["rev"])):
            return


def create_teach(store, tenant, name, body, now):
    """Open a teach session on a published version (the live one unless `version` is given) or on a draft `config`. Returns the session as the owner sees it."""
    agent = owned(store, tenant, name)
    if agent is None:
        return problem(404, "not_found", "No such agent.")
    if "version" in body and "config" in body:
        raise reg.Invalid("Send either version or config, not both.")
    if "config" in body:
        if not isinstance(body["config"], dict) or len(json.dumps(body["config"]).encode("utf8")) > reg.MAX_VERSION_BYTES:
            raise reg.Invalid(f"config must be a JSON object of at most {reg.MAX_VERSION_BYTES // 1024} KB.")
        try:
            base = {"config": engine.clean_config(body["config"])}
        except engine.ConfigError as error:
            raise reg.Invalid(str(error)) from None
    else:
        number = body.get("version", agent.get("live_version"))
        if not number:
            return problem(400, "no_live_version", "This agent has no live version: name a version or send a draft config.")
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= (agent.get("versions") or 0):
            raise reg.Invalid("version must be a published version number.")
        base = {"version": number}
    session = teach.create(tenant["tenant_id"], name, teach.new_sid(), body, base, now)
    if not store.claim(reg.teach_key(name, session["sid"]), session):
        return problem(409, "try_again", "Try again.")
    add_to_teach_index(store, name, session["sid"])
    log("teach_created", tenant=tenant["tenant_id"], agent=name)
    return 201, teach.view(session, now, owner=True)


def list_teach(store, tenant, name, now):
    if owned(store, tenant, name) is None:
        return problem(404, "not_found", "No such agent.")
    sessions = [store.get(reg.teach_key(name, sid)) for sid in (store.get(reg.teach_index_key(name)) or {}).get("sids", [])]
    return 200, {"sessions": [teach.row(s, now) for s in sessions if isinstance(s, dict) and s.get("tenant_id") == tenant["tenant_id"]]}


def get_teach(store, tenant, name, sid, owner, now):
    session = load_session(store, tenant, name, sid)
    return (200, teach.view(session, now, owner)) if session else problem(404, "not_found", "No such session.")


def teach_act(store, tenant, name, sid, action, body, now, invoke):
    """start (the client's name and the moment they read the consent line), turn (ask, fact or feedback), finish, revoke."""
    session = load_session(store, tenant, name, sid)
    if session is None:
        return problem(404, "not_found", "No such session.")
    if action == "revoke":
        changed = {**session, "status": "revoked", "rev": session["rev"] + 1}
    elif action == "finish":
        if session["status"] != "open":
            return 200, teach.view(session, now, owner=False)
        changed = {**session, "status": "finished", "rev": session["rev"] + 1}
    else:
        reason = teach.closed_reason(session, now)
        if reason:
            return problem(410 if reason in ("expired", "revoked", "finished") else 429, reason, TEACH_CLOSED.get(reason, "This session is closed."), closed=reason)
        if action == "start":
            unknown = sorted(set(body) - {"client_name"})
            if unknown:
                raise reg.Invalid(f"Unknown field: {unknown[0]}.")
            name_given = body.get("client_name", session["client_name"])
            if not isinstance(name_given, str) or len(name_given.strip()) > teach.NAME_MAX:
                raise reg.Invalid(f"client_name must be text of at most {teach.NAME_MAX} characters.")
            changed = {**session, "client_name": name_given.strip(), "consent_at": session["consent_at"] or now, "rev": session["rev"] + 1}
        elif action in ("interview", "summary", "confirm"):
            if not session["consent_at"]:
                return problem(409, "not_started", "Start the session first.")
            if action == "confirm":
                unknown = sorted(set(body) - {"ok", "note"})
                if unknown:
                    raise reg.Invalid(f"Unknown field: {unknown[0]}.")
                changed = teach.confirm_summary(session, body.get("ok"), body.get("note"), now)
            else:
                waiting = teach.pending_question(session) if action == "interview" else None
                if waiting is not None:  # one open question at a time: the same one is shown again, nothing is asked of the model
                    return 200, {"n": waiting["n"], "question": waiting["q"], "topic": waiting["topic"], "closed": None, "again": True}
                topic = teach.next_topic(session) if action == "interview" else None
                if action == "interview" and topic is None:
                    return 200, {"done": True, "closed": None}
                if action == "summary" and not teach.notes(session):
                    raise reg.Invalid("Nothing has been said yet to summarise.")
                payload = {"kind": action, "tenant_id": tenant["tenant_id"], "agent_id": name, "facts": teach.notes(session), **session["base"]}
                if action == "interview":
                    payload.update(topic=topic, recent=teach.recent_talk(session), weak=weak_spots(store, name))
                made = (invoke or invoke_worker)(payload)
                if not isinstance(made, dict) or not isinstance(made.get("result"), dict):
                    status, message = test_error((made or {}).get("error") if isinstance(made, dict) else None)
                    if isinstance(made, dict) and made.get("error") in ("model_unavailable", "bad_answer"):
                        return problem(502, str(made["error"]), "The assistant could not think of a question. Try again in a moment.")
                    return problem(status, "test_failed" if status == 502 else str(made.get("error")), message)
                result = made["result"]
                changed = (teach.add_question(session, result["question"], result["topic"], result.get("spent_micro"), now) if action == "interview"
                           else teach.set_summary(session, result["text"], result.get("spent_micro"), now))
        else:
            if not session["consent_at"]:
                return problem(409, "not_started", "Start the session first.")
            event = teach.clean_turn(body)
            answer = None
            if event["kind"] == "ask":
                payload = {"kind": "test", "tenant_id": tenant["tenant_id"], "agent_id": name, "text": event["text"][:core.MAX_QUESTION_CHARS], "history": memory.clean(teach.history(session)),
                           "facts": teach.facts(session), "channel": "web_widget", **session["base"]}
                made = (invoke or invoke_worker)(payload)
                if not isinstance(made, dict) or not isinstance(made.get("result"), dict):
                    status, message = test_error((made or {}).get("error") if isinstance(made, dict) else None)
                    return problem(status, "test_failed" if status == 502 else str(made.get("error")), message)
                answer = made["result"]
            changed = teach.add_turn(session, event, now, answer)
    if not store.replace_if(reg.teach_key(name, sid), changed, "rev", session["rev"]):
        return problem(409, "changed", "The session changed at the same moment. Try again.")
    out = {"status": changed["status"], "closed": teach.closed_reason(changed, now), "seconds_left": max(changed["expires_at"] - now, 0)}
    if action in ("turn", "interview", "summary", "confirm"):
        last = changed["turns"][-1]
        out.update(n=last["n"], answer=last.get("a"))
        if action == "interview":
            out.update(question=last["q"], topic=last["topic"])
        if action == "summary":
            out.update(summary=last["text"])
    return 200, out


TEACH_CLOSED = {"expired": "This session has ended.", "revoked": "This link is no longer active.", "finished": "This session is finished.", "turn_limit": "This session is full.",
                "cap_reached": "This session reached its limit."}


def worker_result(made):
    """(result, None) from a worker's answer, or (None, (status, payload)) with a plain message for the caller."""
    if isinstance(made, dict) and isinstance(made.get("result"), dict):
        return made["result"], None
    code = made.get("error") if isinstance(made, dict) else None
    if code in ("model_unavailable", "bad_answer"):
        return None, problem(502, str(code), "The assistant could not work this out. Try again in a moment.")
    status, message = test_error(code)
    return None, problem(status, "test_failed" if status == 502 else str(code), message)


def base_config(store, name, session):
    """The configuration a session talks to: the draft it was opened on, or the stored configuration of its version."""
    if "config" in session["base"]:
        return session["base"]["config"]
    found = store.get(reg.version_key(name, session["base"]["version"]))
    if not found:
        raise reg.Invalid("The version this session talks to is no longer there.")
    return found["config"]


def teach_improve(store, tenant, name, sid, action, body, now, invoke):
    """What the owner does with a finished session: propose (the model turns what the client said into facts and instruction lines to review), draft (the accepted ones become the next
    version, with a test for every corrected answer) and compare (the same questions asked of two versions). Nothing here changes what customers see: the new version is not live."""
    session = load_session(store, tenant, name, sid)
    if session is None:
        return problem(404, "not_found", "No such session.")
    agent = owned(store, tenant, name)
    if action == "compare":
        unknown = sorted(set(body) - {"a", "b"})
        if unknown:
            raise reg.Invalid(f"Unknown field: {unknown[0]}.")
        versions = [body.get("a"), body.get("b")]
        if not all(isinstance(v, int) and not isinstance(v, bool) and 1 <= v <= (agent.get("versions") or 0) for v in versions) or versions[0] == versions[1]:
            raise reg.Invalid("a and b must be two different published versions.")
        asked = list(dict.fromkeys(t["q"] for t in session["turns"] if t["kind"] == "ask"))[:teach.COMPARE_QUESTIONS]
        if not asked:
            raise reg.Invalid("The session has no customer questions to compare.")
        result, trouble = worker_result((invoke or invoke_worker)({"kind": "compare", "tenant_id": tenant["tenant_id"], "agent_id": name, "versions": versions, "questions": asked}))
        return trouble or (200, result)
    proposal = session.get("proposal")
    if action == "propose":
        if proposal and proposal.get("version"):
            return problem(409, "already_made", "A version was already made from this session.")
        evidence = teach.evidence(session)
        if not evidence:
            raise reg.Invalid("Nothing has been said yet to learn from: answer some questions or correct an answer first.")
        result, trouble = worker_result((invoke or invoke_worker)({"kind": "distill", "tenant_id": tenant["tenant_id"], "agent_id": name, "evidence": evidence, **session["base"]}))
        if trouble:
            return trouble
        changed = teach.set_proposal(session, result, now)
        changed["spent_micro"] = session["spent_micro"] + int(result.get("spent_micro") or 0)
        extra = {}
    else:  # draft
        if not proposal:
            raise reg.Invalid("There is no proposal yet.")
        if proposal.get("version"):
            return problem(409, "already_made", f"Version {proposal['version']} was already made from this session.")
        config, facts, lines = teach.draft_config(base_config(store, name, session), session, engine.MAX_EXTRAS, engine.MAX_INSTRUCTION_CHARS, now)
        try:
            engine.clean_config(config)
        except engine.ConfigError as error:
            raise reg.Invalid(str(error)) from None
        number = (agent.get("versions") or 0) + 1
        status, made = put_version(store, tenant, name, number, {"config": config}, now)
        if status != 201:
            return status, made
        added = 0
        try:
            _, current = get_suite(store, tenant, name)
            have = {c["id"] for c in current["cases"]}
            new = [case for case, _ in teach.corrected_cases(session) if case["id"] not in have]
            if new:
                status, saved = put_suite(store, tenant, name, {"cases": current["cases"] + new, "expected_rev": current["rev"]}, now)
                added = len(new) if status in (200, 201) else 0
        except (reg.Invalid, KeyError):
            added = 0  # a full or unreadable suite must not undo a published version
        changed = {**session, "proposal": {**proposal, "version": number}, "rev": session["rev"] + 1}
        extra = {"version": number, "facts_added": facts, "instruction_lines_added": lines, "tests_added": added}
    if not store.replace_if(reg.teach_key(name, sid), changed, "rev", session["rev"]):
        return problem(409, "changed", "The session changed at the same moment. Try again.")
    log("teach_" + action, tenant=tenant["tenant_id"], agent=name)
    return 200, {**extra, "proposal": changed["proposal"]}


def save_teach_proposal(store, tenant, name, sid, body, now):
    session = load_session(store, tenant, name, sid)
    if session is None:
        return problem(404, "not_found", "No such session.")
    changed = teach.decide(session, body, now)
    if not store.replace_if(reg.teach_key(name, sid), changed, "rev", session["rev"]):
        return problem(409, "changed", "The session changed at the same moment. Try again.")
    return 200, {"proposal": changed["proposal"]}


def weak_spots(store, name):
    """Titles of the cases the agent's latest suite run got wrong (at most five): what the interviewer should ask about first. Best effort: no suite, no run, nothing."""
    try:
        latest = (store.get(reg.suite_state_key(name)) or {}).get("latest") or {}
        run = store.get(reg.suite_run_key(name, latest.get("run_id"))) if latest.get("run_id") else None
        return [str(r.get("title") or r.get("id"))[:120] for r in (run or {}).get("results", []) if not r.get("ok")][:5]
    except Exception:
        return []


def save_teach_test(store, tenant, name, sid, number, now):
    """Make a suite case from the client's correction of answer `number` (the numbers in it are the check), added to the agent's suite."""
    session = load_session(store, tenant, name, sid)
    if session is None:
        return problem(404, "not_found", "No such session.")
    case, note = teach.test_case(session, number)
    _, current = get_suite(store, tenant, name)
    cases = [c for c in current["cases"] if c["id"] != case["id"]] + [case]
    status, saved = put_suite(store, tenant, name, {"cases": cases, "expected_rev": current["rev"]} if current["rev"] else {"cases": cases}, now)
    if status not in (200, 201):
        return status, saved
    return 201, {"case": case, "note": note, "suite_rev": saved["rev"]}


def route(store, tenant, method, path, event, now, invoke=None, files=None, trace_store=None, vault=None):
    if path == "/admin/engine" or path == "/admin/jobs" or path.startswith("/admin/jobs/"):  # the workflow engine's jobs (workflow_engine.py; off unless WorkflowEngineEnabled)
        try:
            return workflow_engine.admin_route(tenant["tenant_id"], method, path, lambda: parse_body(event), now)
        except workflow_engine.Invalid as error:
            raise reg.Invalid(str(error))
    if path == "/admin/usage":  # this month's spend against the cap (any key of the business)
        return projects.usage_view(store, tenant, now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    if path == "/admin/audit":  # the recent changes made through Studio
        return projects.audit_view(store, tenant["tenant_id"], now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    if path == "/admin/books" or path.startswith("/admin/books/"):
        done = books_route(store, tenant, method, path, event, now, invoke, files)
        if done is not None:
            return done
    if LIST.fullmatch(path):
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        agents = [owned(store, tenant, name) for name in tenant.get("agents") or []]
        return 200, {"agents": [view(a) for a in agents if a]}
    found = AGENT.fullmatch(path)
    if found:
        name = found.group(1)
        if method == "GET":
            agent = owned(store, tenant, name)
            return (200, view(agent)) if agent else problem(404, "not_found", "No such agent.")
        if method == "PUT":
            return put_agent(store, tenant, name, parse_body(event), now)
        if method == "DELETE":
            agent = owned(store, tenant, name)
            if agent is None:
                return problem(404, "not_found", "No such agent.")
            return put_agent(store, tenant, name, {"enabled": False}, now)
        return problem(405, "method_not_allowed", "Use GET, PUT or DELETE.")
    found = VERSIONS.fullmatch(path)
    if found:
        return list_versions(store, tenant, found.group(1)) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = VERSION.fullmatch(path)
    if found:
        name, number = found.group(1), int(found.group(2))
        if method == "GET":
            agent = owned(store, tenant, name)
            version = store.get(reg.version_key(name, number)) if agent and 1 <= number <= (agent.get("versions") or 0) else None
            if not version:
                return problem(404, "not_found", "No such version.")
            return 200, {"version": number, "config": version["config"], "published_at": version.get("published_at"), "live": agent.get("live_version") == number,
                         **({"books": version["books"]} if version.get("books") else {})}
        if method == "PUT" and number >= 1:
            return put_version(store, tenant, name, number, parse_body(event), now, files)
        if method == "DELETE" and number >= 1:
            return retire_version(store, tenant, name, number)
        return problem(405 if number >= 1 else 404, "method_not_allowed" if number >= 1 else "not_found", "Use GET or PUT, with a version number of 1 or more.")
    found = LIVE.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return set_live(store, tenant, found.group(1), parse_body(event), now)
    found = REPEAT_ONE.fullmatch(path)
    if found:
        return get_repeat(store, tenant, found.group(1), int(found.group(2))) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = REPEAT.fullmatch(path)
    if found:
        if method == "POST":
            return start_repeat(store, tenant, found.group(1), parse_body(event), now, invoke)
        return get_repeat_state(store, tenant, found.group(1)) if method == "GET" else problem(405, "method_not_allowed", "Use GET or POST.")
    found = TEACH_PROPOSAL.fullmatch(path)
    if found:
        return save_teach_proposal(store, tenant, found.group(1), found.group(2), parse_body(event), now) if method == "PUT" else problem(405, "method_not_allowed", "Use PUT.")
    found = TEACH_IMPROVE.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return teach_improve(store, tenant, found.group(1), found.group(2), found.group(3), parse_body(event), now, invoke)
    found = TEACH_TEST.fullmatch(path)
    if found:
        return save_teach_test(store, tenant, found.group(1), found.group(2), int(found.group(3)), now) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = TEACH_ACT.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return teach_act(store, tenant, found.group(1), found.group(2), found.group(3), parse_body(event), now, invoke)
    found = TEACH_ONE.fullmatch(path)
    if found:
        if method != "GET":
            return problem(405, "method_not_allowed", "Use GET.")
        return get_teach(store, tenant, found.group(1), found.group(2), (event.get("queryStringParameters") or {}).get("view") != "client", now)
    found = TEACH.fullmatch(path)
    if found:
        if method == "POST":
            return create_teach(store, tenant, found.group(1), parse_body(event), now)
        return list_teach(store, tenant, found.group(1), now) if method == "GET" else problem(405, "method_not_allowed", "Use GET or POST.")
    found = SHEET.fullmatch(path)
    if found:
        return sheet_action(store, tenant, found.group(1), found.group(2), parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = SUITE_RUN.fullmatch(path)
    if found:
        return get_suite_run(store, tenant, found.group(1), found.group(2)) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = TRACES_SUMMARY.fullmatch(path)
    if found:
        return trace_summary(tenant, found.group(1), event, store, trace_store, now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = TRACE_ONE.fullmatch(path)
    if found:
        return get_trace(tenant, found.group(1), found.group(2), store, trace_store) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = TRACES.fullmatch(path)
    if found:
        return list_traces(tenant, found.group(1), event, store, trace_store) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = ANALYTICS.fullmatch(path)
    if found:
        return get_analytics(store, tenant, found.group(1), event, trace_store, now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = LEAD_ONE.fullmatch(path)
    if found:
        return remove_lead(store, tenant, found.group(1), found.group(2), now) if method == "DELETE" else problem(405, "method_not_allowed", "Use DELETE.")
    found = LEADS.fullmatch(path)
    if found:
        return get_leads(store, tenant, found.group(1), event, now) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = ROUTING_TESTS.fullmatch(path)
    if found:
        if method == "GET":
            return get_routing_tests(store, tenant, found.group(1))
        return put_routing_tests(store, tenant, found.group(1), parse_body(event), now) if method == "PUT" else problem(405, "method_not_allowed", "Use GET or PUT.")
    found = ROUTING_RUN.fullmatch(path)
    if found:
        return run_routing(store, tenant, found.group(1), parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = CONNECTION.fullmatch(path)
    if found:
        vault = vault or connection.SecretsVault()
        if method == "GET":
            return get_connection(store, tenant, found.group(1), vault)
        return put_connection(store, tenant, found.group(1), parse_body(event), now, vault) if method == "PUT" else problem(405, "method_not_allowed", "Use GET or PUT.")
    found = CONSISTENCY.fullmatch(path)
    if found:
        return check_consistency(store, tenant, found.group(1), parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = BOOK_CHECK.fullmatch(path)
    if found:
        return check_consistency(store, tenant, found.group(1), parse_body(event), invoke, "book_check") if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = ASSIST.fullmatch(path)
    if found:
        return assist_fields(store, tenant, found.group(1), parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = SUITE_SUGGEST.fullmatch(path)
    if found:
        return suggest_tests(store, tenant, found.group(1), parse_body(event), invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    found = SUITE_RUNS.fullmatch(path)
    if found:
        return start_suite_run(store, tenant, found.group(1), parse_body(event), now, invoke) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    if CENTRAL.fullmatch(path):
        return get_central_suite(store) if method == "GET" else problem(405, "method_not_allowed", "Use GET: only the teacher changes the central suite.")
    found = SUITE_STATE.fullmatch(path)
    if found:
        which = "central" if (event.get("queryStringParameters") or {}).get("which") == "central" else None
        return get_suite_state(store, tenant, found.group(1), which) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = SUITE.fullmatch(path)
    if found:
        if method == "GET":
            return get_suite(store, tenant, found.group(1))
        return put_suite(store, tenant, found.group(1), parse_body(event), now) if method == "PUT" else problem(405, "method_not_allowed", "Use GET or PUT.")
    found = MEDIA_UPLOAD.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return media_upload(store, tenant, found.group(1), parse_body(event), files or media.S3Files(), now)
    found = MEDIA_LINK.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return media_link(store, tenant, found.group(1), parse_body(event), files or media.S3Files(), now)
    found = MEDIA_DESCRIBE.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return describe_media(store, tenant, found.group(1), parse_body(event), invoke)
    found = TEST.fullmatch(path)
    if found:
        if method != "POST":
            return problem(405, "method_not_allowed", "Use POST.")
        return run_test(store, tenant, found.group(1), parse_body(event), invoke)
    if CONNECTIONS.fullmatch(path):
        return connections_route(store, tenant, method, parse_body(event) if method == "POST" else {}, now, invoke)
    found = CONNECTION_ACT.fullmatch(path)
    if found:
        return connection_action_route(store, tenant, found.group(1), found.group(2), method, parse_body(event) if method == "POST" else {}, now, invoke)
    if BRAND_LOGO.fullmatch(path):
        return brand_logo_route(tenant, method, parse_body(event) if method == "POST" else {}, invoke)
    if path == "/admin/media" or path.startswith("/admin/media/"):
        handled = media_library_route(store, tenant, method, path, parse_body(event) if method in ("POST", "PUT") else {}, files, invoke, now)
        if handled is not None:
            return handled
    if TOOLS.fullmatch(path):
        return tools_route(store, tenant, method, parse_body(event) if method == "POST" else {}, now)
    found = TOOL_ONE.fullmatch(path)
    if found:
        return tool_one_route(store, tenant, found.group(1), method, now)
    found = TOOL_ACT.fullmatch(path)
    if found:
        return tool_action_route(store, tenant, found.group(1), found.group(2), method, parse_body(event) if method == "POST" else {}, now, invoke)
    return problem(404, "not_found", "No such route.")


def dispatch(store, tenant, acting, headers, method, path, event, now, invoke, files, trace_store, vault):
    """Studio's gateway key first (the people routes, then the membership wall for the project the call names), then the tenant's own routes; a change made through Studio is recorded."""
    role = None
    if tenant.get("gateway") is True:  # the one key Studio holds: it must say who is asking and, for a project's routes, which project
        if acting is None:
            return problem(400, "bad_request", "Send X-Studio-User: the signed-in person's e-mail.")
        done = projects.route(store, acting, method, path, lambda: parse_body(event), now)
        if done is not None:
            return done
        target_id = (headers.get("x-studio-project") or "").strip().lower()
        target = store.get(reg.tenant_key(target_id)) if reg.TENANT_ID.fullmatch(target_id) else None
        found = projects.access(target, acting) if isinstance(target, dict) and target.get("tenant_id") == target_id else None
        if found is None:  # the same answer for a project that does not exist and one the person is not in
            return problem(404, "not_found", "No such project.")
        tenant, role = target, found[0]
    if path == "/admin/audit" and role is not None and role != "owner":
        return problem(403, "not_allowed", "Only an owner of this project may read its changes.")
    status, payload = route(store, tenant, method, path, event, now, invoke, files, trace_store, vault)
    if acting is not None and status < 300:  # Studio said who made the change (the project's own key or the gateway): keep the trail
        changed = projects.classify(method, path)
        if changed:
            projects.record(store, tenant["tenant_id"], acting, role, changed[0], changed[1], now)
    return status, payload


def handler(event, context=None, now=None, store=None, invoke=None, files=None, trace_store=None, vault=None):
    now = int(now if now is not None else time.time())
    store = store or default_store()
    headers = {name.lower(): value for name, value in (event.get("headers") or {}).items()}
    try:
        tenant = authenticate(headers, store)
    except Exception as error:
        log("store_unavailable", error=type(error).__name__)
        return reply(500, {"error": "try_again", "message": "Try again in a moment."})
    if tenant is None:
        return reply(401, {"error": "unauthorized", "message": "Send the business's service key as: Authorization: Bearer cs_..."})
    try:
        status, payload = dispatch(store, tenant, projects.actor_from(headers), headers, event["requestContext"]["http"]["method"], (event.get("rawPath") or "").rstrip("/"), event, now, invoke, files, trace_store if trace_store is not None else chatwoot_trace.default_store(), vault)
    except reg.Invalid as error:
        return reply(400, {"error": "bad_request", "message": str(error)})
    except tool_library.LibraryError as error:
        return reply(error.status, {"error": error.code, "message": error.message})
    except OverflowError:
        return reply(413, {"error": "too_large", "message": "The request is too large."})
    except Exception as error:
        log("failed", tenant=tenant["tenant_id"], error=type(error).__name__)
        return reply(500, {"error": "try_again", "message": "Try again in a moment."})
    return reply(status, payload)
