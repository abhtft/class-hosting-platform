"""class_schema: one description of each kind of data, used by the page AND the backend, so they never disagree. Standard library only.

    import class_schema

    problems = class_schema.validate("note", data)     # {} when all is well, else {"title": "Title is required."}
    if problems:
        return {"statusCode": 400, ...}                # class_app does this for you: @app.post("/notes", schema="note")

A schema is a small JSON file in backend/schemas/ (note.json for "note"), a subset of JSON Schema. The page checks the same file with the
same messages (src/platform/schema.ts, import from '@schemas/note.json'). Supported words: type, properties, required, additionalProperties
(false only), title, description, default, examples, minLength, maxLength, pattern, format (email, url, date, date-time), minimum, maximum, enum,
items, minItems, maxItems. Anything else raises SchemaError, so a rule is never silently ignored.
"""
import datetime
import json
import os
import re

KNOWN = {"type", "title", "description", "properties", "required", "additionalProperties", "minLength", "maxLength", "pattern", "format",
         "minimum", "maximum", "enum", "items", "minItems", "maxItems", "default", "examples", "$schema", "$id"}
TYPE_WORDS = {"string": "text", "number": "a number", "integer": "a whole number", "boolean": "true or false", "object": "a group of fields",
              "array": "a list", "null": "empty"}
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
URL = re.compile(r"^https?://[^\s/$.?#][^\s]*$", re.IGNORECASE)
DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
DATE_TIME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$")
HERE = os.path.dirname(os.path.abspath(__file__))
_cache = {}


class SchemaError(ValueError):
    """The schema itself is wrong (an unsupported word, a missing file): a bug to fix, not a visitor's mistake."""


def load(name):
    """The schema in backend/schemas/<name>.json (read once)."""
    if not re.match(r"^[a-z0-9][a-z0-9_-]{0,63}$", str(name)):
        raise SchemaError(f"A schema name uses lowercase letters, digits, - and _ (got {name!r}).")
    if name not in _cache:
        path = os.path.join(HERE, "schemas", f"{name}.json")
        try:
            with open(path, encoding="utf-8") as f:
                schema = json.load(f)
        except FileNotFoundError:
            raise SchemaError(f"There is no backend/schemas/{name}.json.") from None
        check_schema(schema, name)
        _cache[name] = schema
    return _cache[name]


def check_schema(schema, at="schema"):
    """Raise SchemaError when the schema uses a word this subset does not support."""
    if not isinstance(schema, dict):
        raise SchemaError(f"{at}: a schema is a JSON object.")
    for key in schema:
        if key not in KNOWN:
            raise SchemaError(f'{at}: "{key}" is not supported by the platform\'s schemas (see class_schema.py for the list).')
    if "additionalProperties" in schema and schema["additionalProperties"] is not False:
        raise SchemaError(f"{at}: additionalProperties may only be false.")
    for name, child in (schema.get("properties") or {}).items():
        check_schema(child, f"{at}.{name}")
    if "items" in schema:
        check_schema(schema["items"], f"{at}[]")


def _type_of(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "integer" if value.is_integer() else "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return "unknown"


def _fits(value, kind):
    actual = _type_of(value)
    if kind == "number":
        return actual in ("number", "integer")
    return actual == kind


def _count(n, word):
    return f"{_num(n)} {word}{'' if n == 1 else 's'}"


def _num(n):
    return str(int(n)) if isinstance(n, float) and n.is_integer() else str(n)


def _real_date(y, m, d):
    try:
        datetime.date(int(y), int(m), int(d))
        return True
    except ValueError:
        return False


def _js_string(option):
    if option is True:
        return "true"
    if option is False:
        return "false"
    if option is None:
        return "null"
    return _num(option) if isinstance(option, (int, float)) else str(option)


def _same(a, b):
    return type(a) is type(b) and a == b or (_type_of(a) in ("integer", "number") and _type_of(b) in ("integer", "number") and a == b)


def _check(schema, value, path, label, out):
    kinds = schema.get("type")
    kinds = [] if kinds is None else kinds if isinstance(kinds, list) else [kinds]
    if kinds and not any(_fits(value, k) for k in kinds):
        words = " or ".join(TYPE_WORDS[k] for k in kinds if k != "null") or "empty"
        out[path] = f"{label} must be {words}."
        return
    if value is None:
        return
    if "enum" in schema and not any(_same(option, value) for option in schema["enum"]):
        out[path] = f"{label} must be one of: {', '.join(_js_string(o) for o in schema['enum'])}."
        return
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            out[path] = f"{label} must be at least {_count(schema['minLength'], 'character')}."
        elif "maxLength" in schema and len(value) > schema["maxLength"]:
            out[path] = f"{label} must be at most {_count(schema['maxLength'], 'character')}."
        elif "pattern" in schema and not re.search(schema["pattern"], value):
            out[path] = f"{label} is not in the right form."
        elif schema.get("format") == "email" and not EMAIL.match(value):
            out[path] = f"{label} must be an e-mail address."
        elif schema.get("format") == "url" and not URL.match(value):
            out[path] = f"{label} must be a web address starting with https://."
        elif schema.get("format") == "date" and not (DATE.match(value) and _real_date(*DATE.match(value).groups()[:3])):
            out[path] = f"{label} must be a date like 2026-01-31."
        elif schema.get("format") == "date-time" and not (DATE_TIME.match(value) and _real_date(*DATE_TIME.match(value).groups()[:3])):
            out[path] = f"{label} must be a date and time like 2026-01-31T14:30."
        return
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value != value or value in (float("inf"), float("-inf")):
            out[path] = f"{label} must be a number."
        elif "minimum" in schema and value < schema["minimum"]:
            out[path] = f"{label} must be at least {_num(schema['minimum'])}."
        elif "maximum" in schema and value > schema["maximum"]:
            out[path] = f"{label} must be at most {_num(schema['maximum'])}."
        return
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            out[path] = f"{label} must have at least {_count(schema['minItems'], 'item')}."
        elif "maxItems" in schema and len(value) > schema["maxItems"]:
            out[path] = f"{label} must have at most {_count(schema['maxItems'], 'item')}."
        elif "items" in schema:
            for i, item in enumerate(value):
                _check(schema["items"], item, f"{path}.{i}" if path else str(i), f"Item {i + 1} of {label.lower()}", out)
        return
    if isinstance(value, dict):
        props = schema.get("properties") or {}
        required = schema.get("required") or []
        for name in required:
            v = value.get(name)
            if v is None or (isinstance(v, str) and v.strip() == ""):
                out[f"{path}.{name}" if path else name] = f"{(props.get(name) or {}).get('title', name)} is required."
        for name, v in value.items():
            where = f"{path}.{name}" if path else name
            if where in out:
                continue
            if name in props:
                if v == "" and name not in required:
                    continue  # an optional field left empty is fine
                _check(props[name], v, where, props[name].get("title", name), out)
            elif schema.get("additionalProperties") is False:
                out[where] = f"{name} is not an allowed field."


def validate(schema, value):
    """Every problem with value, keyed by field ("title", "tags.0"); {} means valid. schema is a dict or the name of a file in backend/schemas/."""
    if isinstance(schema, str):
        schema = load(schema)
    else:
        check_schema(schema)
    out = {}
    _check(schema, value, "", schema.get("title", "The value"), out)
    return out


def is_valid(schema, value):
    return not validate(schema, value)


def problem_response(problems):
    """The answer the page's api() understands: 400 with a short message and every field's problem."""
    first = next(iter(problems.values()), "The data is not valid.")
    body = {"error": "invalid", "message": first, "fields": problems}
    return {"statusCode": 400, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}
