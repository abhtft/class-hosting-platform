"""class_app: a small route table for the backend, so every route answers the same way. Standard library only.

    import class_app

    app = class_app.App()

    @app.get("/health")
    def health(req):
        return {"ok": True}                                   # a dict or list: 200 with JSON

    @app.post("/notes", schema="note", status=201)            # the body is checked against backend/schemas/note.json first
    def add_note(req):
        return {"id": "1", "text": req.body["text"]}          # 201 with JSON

    @app.get("/notes/{id}")                                   # {id} matches one part of the address: req.params["id"]
    def one_note(req):
        raise class_app.HttpError(404, "No note with that id.")

    @app.get("/me", signed_in=True)                           # 401 "Please sign in first." unless signed in; then req.user is set
    def me(req):
        return req.user

    # in handler(event, context):
    answer = app.handle(event)                                # None when no route has that address, so older routes can follow
    if answer:
        return answer

What a handler gets (req): method, path, params (from {name} parts), query (first value of each), body (the JSON object sent, {} when
none), user (the signed-in visitor or None), require_user(), request_id, event (the raw event).

What a handler returns: a dict or list (200 JSON, or the route's status=), class_app.reply(status, data, headers=None), a tuple
(status, data), None (204), or a full {"statusCode": ...} answer, which is passed through unchanged.

Errors answer the same way everywhere: {"error": "<kind>", "message": "<words a visitor can read>"}.
  raise class_app.HttpError(403, "Only the owner can do that.")     -> 403, error "forbidden"
  the body is not JSON                                               -> 400, error "bad_json"
  the body breaks the schema                                         -> 400, error "invalid", with "fields" (see class_schema)
  class storage or the class AI is not available                    -> 503 with their own kind and message
  the address exists, the method does not                            -> 405, error "method_not_allowed"
  any other exception                                                -> 500, error "server_error", logged with class_log (with the request id)
Every answer carries an x-request-id header: the same id is in the log line, so a visitor's report can be found in the Logs page.
"""
import base64
import json
import re
import time
import uuid
from urllib.parse import parse_qs, unquote

import class_log

KINDS = {400: "bad_request", 401: "sign_in_required", 403: "forbidden", 404: "not_found", 405: "method_not_allowed", 409: "conflict",
         413: "too_large", 422: "invalid", 429: "too_many_requests", 500: "server_error", 503: "unavailable"}
SLOW_MS = 3000
_PART = re.compile(r"^\{([A-Za-z_][A-Za-z0-9_]*)\}$")


class HttpError(Exception):
    """Raise it in a handler to answer with an error: HttpError(404, "No note with that id."). kind defaults from the status."""

    def __init__(self, status, message, kind=None, fields=None):
        super().__init__(message)
        self.status = int(status)
        self.message = str(message)
        self.kind = kind or KINDS.get(self.status, "error")
        self.fields = fields


class Reply:
    def __init__(self, status, data, headers=None):
        self.status, self.data, self.headers = int(status), data, dict(headers or {})


def reply(status, data=None, headers=None):
    """A handler's answer with its own status (and headers): return class_app.reply(201, note)."""
    return Reply(status, data, headers)


def json_response(status, data, headers=None):
    out = {"statusCode": int(status), "headers": {"content-type": "application/json", **(headers or {})}}
    out["body"] = "" if data is None else json.dumps(data, ensure_ascii=False, default=str)
    return out


def error_response(status, kind, message, fields=None, headers=None):
    data = {"error": kind, "message": message}
    if fields:
        data["fields"] = fields
    return json_response(status, data, headers)


def _split(path):
    return [p for p in str(path).split("/") if p]


class Request:
    def __init__(self, event, params, request_id):
        http = (event.get("requestContext") or {}).get("http") or {}
        self.event = event
        self.method = str(http.get("method", "GET")).upper()
        self.path = event.get("rawPath") or "/"
        self.params = params
        self.query = {k: v[0] for k, v in parse_qs(event.get("rawQueryString") or "").items()}
        self.request_id = request_id
        self.body = {}
        self._user = False

    @property
    def user(self):
        """The signed-in visitor as {"id", "email", "name"}, or None (class_auth.current_user)."""
        if self._user is False:
            import class_auth
            self._user = class_auth.current_user(self.event)
        return self._user

    def require_user(self):
        """The signed-in visitor, or a 401 "Please sign in first." answer."""
        if not self.user:
            raise HttpError(401, "Please sign in first.")
        return self.user


def read_body(event):
    """The JSON object sent with the request: {} when there is none. Raises HttpError 400 when it is not a JSON object."""
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            raise HttpError(400, "The request body could not be read.", "bad_json")
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        raise HttpError(400, "The request body is not valid JSON.", "bad_json")
    if not isinstance(data, dict):
        raise HttpError(400, "Send a JSON object ({...}).", "bad_json")
    return data


class App:
    def __init__(self):
        self.routes = []  # (method, parts, handler, options)

    def route(self, method, path, schema=None, status=200, signed_in=False):
        parts = _split(path)
        for part in parts:
            if "{" in part and not _PART.match(part):
                raise ValueError(f"Route {path}: a variable part is a whole part like {{id}}, not {part!r}.")
        if schema:
            import class_schema
            class_schema.load(schema)  # a missing or wrong schema fails at start, not on the first visitor

        def add(function):
            self.routes.append((method.upper(), parts, function, {"schema": schema, "status": int(status), "signed_in": signed_in}))
            return function
        return add

    def get(self, path, **options):
        return self.route("GET", path, **options)

    def post(self, path, **options):
        return self.route("POST", path, **options)

    def put(self, path, **options):
        return self.route("PUT", path, **options)

    def patch(self, path, **options):
        return self.route("PATCH", path, **options)

    def delete(self, path, **options):
        return self.route("DELETE", path, **options)

    def match(self, method, path):
        """(handler, options, params) for this method and path; (None, allowed_methods, None) when only the method is wrong; None when no route."""
        wanted = _split(path)
        allowed = []
        for route_method, parts, function, options in self.routes:
            if len(parts) != len(wanted):
                continue
            params = {}
            for part, value in zip(parts, wanted):
                name = _PART.match(part)
                if name:
                    params[name.group(1)] = unquote(value)
                elif part != value:
                    break
            else:
                if route_method == method or (method == "HEAD" and route_method == "GET"):
                    return function, options, params
                allowed.append(route_method)
        if allowed:
            return None, sorted(set(allowed)), None
        return None

    def handle(self, event):
        """The answer for this request, or None when no route has its address (so other routes can answer)."""
        http = (event.get("requestContext") or {}).get("http") or {}
        method = str(http.get("method", "GET")).upper()
        path = event.get("rawPath") or "/"
        found = self.match(method, path)
        if found is None:
            return None
        request_id = str((event.get("requestContext") or {}).get("requestId") or uuid.uuid4())
        headers = {"x-request-id": request_id}
        function, options, params = found
        if function is None:
            headers["allow"] = ", ".join(options)
            return error_response(405, "method_not_allowed", f"{path} does not answer {method}. It answers {', '.join(options)}.", headers=headers)
        started = time.monotonic()
        req = Request(event, params, request_id)
        try:
            answer = self._run(function, options, req)
        except HttpError as stop:
            answer = error_response(stop.status, stop.kind, stop.message, stop.fields, headers)
        except Exception as error:  # noqa: BLE001 - every failure must still answer in the same shape
            answer = self._failure(error, req, headers)
        answer.setdefault("headers", {}).setdefault("x-request-id", request_id)
        ms = int((time.monotonic() - started) * 1000)
        if ms >= SLOW_MS:
            class_log.warn("slow request", method=method, path=path, status=answer.get("statusCode"), ms=ms, request_id=request_id)
        return answer

    def _run(self, function, options, req):
        if options["signed_in"]:
            req.require_user()
        if req.method in ("POST", "PUT", "PATCH", "DELETE"):
            req.body = read_body(req.event)
        if options["schema"]:
            import class_schema
            problems = class_schema.validate(options["schema"], req.body)
            if problems:
                first = next(iter(problems.values()))
                raise HttpError(400, first, "invalid", problems)
        result = function(req)
        headers = {"x-request-id": req.request_id}
        if isinstance(result, Reply):
            return json_response(result.status, result.data, {**headers, **result.headers})
        if isinstance(result, dict) and "statusCode" in result:
            return result
        if isinstance(result, tuple) and len(result) == 2 and isinstance(result[0], int):
            return json_response(result[0], result[1], headers)
        if result is None:
            return {"statusCode": 204, "headers": headers, "body": ""}
        return json_response(options["status"], result, headers)

    def _failure(self, error, req, headers):
        name = type(error).__name__
        if name == "SignInRequired" and isinstance(getattr(error, "response", None), dict):
            return error.response
        if name in ("StorageError", "AiError") and getattr(error, "kind", None):
            return error_response(503, error.kind, getattr(error, "message", None) or str(error), headers=headers)
        class_log.error("request failed", method=req.method, path=req.path, request_id=req.request_id, error=str(error))
        return error_response(500, "server_error", f"Something went wrong on our side. If it keeps happening, report code {req.request_id[:8]}.",
                              headers=headers)
