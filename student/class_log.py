"""class_log: one JSON line per log message, so the portal's Logs page (and CloudWatch) can search them. Standard library only.

    import class_log

    class_log.info("note saved", id=note["id"])           # {"level": "info", "msg": "note saved", "id": "...", "time": "..."}
    class_log.warn("slow AI answer", ms=4200)
    class_log.error("could not save", error=str(error))   # inside except: also records the error type and where it happened

Rules: never log a secret, a password, a token or a whole request body. Fields named like a secret (password, token, secret, key,
cookie, authorization) are replaced by "[hidden]" anyway, and every value is cut to 300 characters. debug() lines appear only when the
environment variable LOG_LEVEL is "debug".
"""
import datetime
import json
import os
import re
import sys
import traceback

HIDDEN = re.compile(r"pass(word)?|token|secret|api_?key|^key$|cookie|authorization|session", re.IGNORECASE)
LEVELS = {"debug": 10, "info": 20, "warn": 30, "error": 40}
MAX = 300


def _clean(value, depth=0):
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    if isinstance(value, dict) and depth < 2:
        return {str(k): ("[hidden]" if HIDDEN.search(str(k)) else _clean(v, depth + 1)) for k, v in list(value.items())[:20]}
    if isinstance(value, (list, tuple)) and depth < 2:
        return [_clean(v, depth + 1) for v in list(value)[:20]]
    text = value if isinstance(value, str) else repr(value)
    return text if len(text) <= MAX else text[:MAX] + "..."


def _threshold():
    return LEVELS.get(os.environ.get("LOG_LEVEL", "info").strip().lower(), 20)


def line(level, msg, /, **fields):
    """The JSON text of one log line (what log() prints). Handy in tests."""
    record = {"time": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
              "level": level, "msg": _clean(str(msg))}
    for key, value in fields.items():
        if key in record:
            key = f"field_{key}"
        record[key] = "[hidden]" if HIDDEN.search(key) else _clean(value)
    return json.dumps(record, ensure_ascii=False, default=str)


def log(level, msg, /, **fields):
    if level not in LEVELS:
        level = "info"
    if LEVELS[level] < _threshold():
        return
    if level == "error" and sys.exc_info()[0] is not None and "error_type" not in fields:
        kind, _, tb = sys.exc_info()
        frames = traceback.extract_tb(tb)
        fields["error_type"] = kind.__name__
        if frames:
            last = frames[-1]
            fields["where"] = f"{os.path.basename(last.filename)}:{last.lineno} in {last.name}"
    print(line(level, msg, **fields), flush=True)


def debug(msg, /, **fields):
    log("debug", msg, **fields)


def info(msg, /, **fields):
    log("info", msg, **fields)


def warn(msg, /, **fields):
    log("warn", msg, **fields)


def error(msg, /, **fields):
    log("error", msg, **fields)
