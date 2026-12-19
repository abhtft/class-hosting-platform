"""Build levels: the teacher's limits and the record of a project's level (guide docs/BUILD_LEVELS.md; design docs/future/CRITICALITY_LEVELS_PLAN.md).

The student's kit asks the student which build level to use (Low, Medium, High, Critical) and the AI works to that level. This module is the
teacher's side. It adds no AWS resource: everything is kept on items in the tokens table that already exists.

  * A FLOOR and a CEILING: the lowest and the highest level a student may choose. Set for the whole class (the item `buildlevels#class`) and
    optionally per project (the fields `build_floor` / `build_ceiling` on the token). A project's own value wins; an empty one inherits the class.
    With nothing set the class has floor low and ceiling critical, so nothing is limited until the teacher decides.
  * A REPORT: after a deploy the kit sends the level, the editor and a few counts (`record`). It is only a record for the teacher: the platform
    never trusts it for anything, and a bad value is ignored, not an error.

The kit reads the limits from the student's token view (`view`) and keeps them in `.build-limits.json`; the checks in `npm run check` and
`npm run level set` honour them. The limits guide the AI and the student; a student can still edit local files, so they are advice with teeth in
the kit, not a security boundary (the teacher sees what really happened in the report).
"""
import re

import portal
from portal import PortalError

LEVELS = ("low", "medium", "high", "critical")
CLASS_KEY = "buildlevels#class"
DEFAULT_FLOOR, DEFAULT_CEILING = "low", "critical"
EDITOR_RE = re.compile(r"^[a-z0-9-]{1,30}$")


def _level(value, field):
    if value in (None, ""):
        return ""
    if not isinstance(value, str) or value.strip().lower() not in LEVELS:
        raise PortalError(400, f"{field} must be one of: {', '.join(LEVELS)} (or empty to inherit).")
    return value.strip().lower()


def _order(floor, ceiling):
    if floor and ceiling and LEVELS.index(floor) > LEVELS.index(ceiling):
        raise PortalError(400, "The lowest level cannot be higher than the highest level.")


def class_limits():
    item = portal.db().get(CLASS_KEY) or {}
    floor, ceiling = item.get("floor") or DEFAULT_FLOOR, item.get("ceiling") or DEFAULT_CEILING
    if LEVELS.index(floor) > LEVELS.index(ceiling):  # a hand-edited item can never lock students out
        floor, ceiling = DEFAULT_FLOOR, DEFAULT_CEILING
    return {"floor": floor, "ceiling": ceiling}


def set_class_limits(body, now):
    floor, ceiling = _level(body.get("floor"), "floor") or DEFAULT_FLOOR, _level(body.get("ceiling"), "ceiling") or DEFAULT_CEILING
    _order(floor, ceiling)
    portal.db().put({"pk": CLASS_KEY, "floor": floor, "ceiling": ceiling, "updated_at": now})
    portal.log("build_levels_class", floor=floor, ceiling=ceiling, at=now)
    return class_limits()


def limits(item):
    """The limits in force for a project, and where each came from."""
    cls = class_limits()
    own_floor, own_ceiling = item.get("build_floor") or "", item.get("build_ceiling") or ""
    floor, ceiling = own_floor or cls["floor"], own_ceiling or cls["ceiling"]
    if LEVELS.index(floor) > LEVELS.index(ceiling):  # one own value against the class value for the other: the own one wins, the other follows it
        if own_floor and not own_ceiling:
            ceiling = floor
        else:
            floor = ceiling
    return {"floor": floor, "ceiling": ceiling, "own": {"floor": own_floor, "ceiling": own_ceiling}, "class": cls}


def set_project_limits(item, body, now):
    """Teacher: set (or clear, with an empty value) one project's floor and ceiling. Returns the saved item."""
    if not isinstance(body, dict) or not ({"floor", "ceiling"} & set(body)):
        raise PortalError(400, "Send {floor, ceiling}. An empty value inherits the platform setting.")
    floor = _level(body["floor"], "floor") if "floor" in body else item.get("build_floor") or ""
    ceiling = _level(body["ceiling"], "ceiling") if "ceiling" in body else item.get("build_ceiling") or ""
    _order(floor or class_limits()["floor"], ceiling or class_limits()["ceiling"])
    fields, drop = {}, []
    for name, value in (("build_floor", floor), ("build_ceiling", ceiling)):
        (fields.__setitem__(name, value) if value else drop.append(name))
    saved = portal.db().update(item["pk"], fields, remove=tuple(drop))
    portal.log("build_levels_project", slug=item["slug"], floor=floor or None, ceiling=ceiling or None, at=now)
    return saved


def _count(value, top):
    return min(top, value) if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0


def record(item, body, now):
    """Student kit: remember the level of the last deploy. Never an error for an odd value: a bad report is ignored."""
    if not isinstance(body, dict):
        return {"recorded": False}
    level = body.get("level")
    if level not in LEVELS:
        return {"recorded": False}
    editor = body.get("editor") if isinstance(body.get("editor"), str) and EDITOR_RE.match(body["editor"]) else ""
    gates = body.get("gates") if isinstance(body.get("gates"), dict) else {}
    report = {"level": level, "editor": editor, "minutes": _count(body.get("minutes"), 24 * 60), "questions": _count(body.get("questions"), 1000),
              "verified": bool(body.get("verified")), "gate_errors": _count(gates.get("errors"), 1000), "gate_warnings": _count(gates.get("warnings"), 1000),
              "finished": bool(body.get("finished")), "at": now}
    portal.db().update(item["pk"], {"build_report": report})
    return {"recorded": True}


def view(item):
    lim = limits(item)
    return {"floor": lim["floor"], "ceiling": lim["ceiling"], "own": lim["own"], "class": lim["class"], "report": item.get("build_report") or None,
            "levels": list(LEVELS)}


def admin_route(method, path, body, now):
    if (method, path) == ("GET", "/api/admin/build-levels"):
        return 200, {"class": class_limits(), "levels": list(LEVELS)}
    if (method, path) == ("POST", "/api/admin/build-levels"):
        return 200, {"class": set_class_limits(body if isinstance(body, dict) else {}, now), "levels": list(LEVELS)}
    return None
