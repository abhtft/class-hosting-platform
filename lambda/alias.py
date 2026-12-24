"""A public name for a project (guide docs/PUBLIC_NAME.md).

A project's real name (its slug) is fixed for good: it keys the files, the class storage, the backend, the usage counters, the leads and the
project sync. A student's first name for a site is often a placeholder, so the teacher can give the project a second, PUBLIC name. Nothing moves:

  * the public name is claimed like any other site name (`slug#<name>`, same rules, nobody else can take it) and points at the same project,
  * the site's files are copied to `sites/<public name>/`, so `<public name>.<root domain>` serves the same site (the CDN router needs no change),
  * `/api` on the new address reaches the same backend, because the gateway finds a site by that lock and then uses the project's real name,
  * every publish, leads change, take-offline and bring-online keeps that copy in step (app.py `mirror_site`, `drop_alias_files`).

Both addresses keep working. Removing the public name deletes the copy and the lock; the real name never changes.
"""
import portal
from portal import PortalError, db


def _check_name(item, name):
    if not portal.valid_slug(name):
        raise PortalError(400, "A public name is 1-30 lowercase letters, digits or '-' (not at the start), cannot end with '-preview', and is not a reserved name.")
    if name == item["slug"]:
        raise PortalError(400, "That is already this project's own name. Choose a different public name.")
    if name in portal.legacy_names():
        raise PortalError(409, f"The name '{name}' is already taken.")


def set_name(item, body, now):
    """Set, change or remove (an empty name) the public name. Returns the saved project item."""
    raw = body.get("name") if isinstance(body, dict) else None
    if not isinstance(raw, str):
        raise PortalError(400, "Send {name: ...}. An empty name removes the public name.")
    name, old = raw.strip().lower(), item.get("alias") or ""
    if name == old:
        return item
    if not name:
        return _remove(item, old, now)
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked, so it cannot get a public name.")
    _check_name(item, name)
    if not db().put({"pk": f"slug#{name}", "token": item["id"], "alias_of": item["slug"]}, if_absent=True):
        raise PortalError(409, f"The name '{name}' is already taken.")
    try:
        portal.mirror_alias(item["slug"], name, True)
    except Exception as error:  # nothing was saved: give the name back, leave the project as it was
        db().delete(f"slug#{name}")
        portal.log("public_name_failed", slug=item["slug"], name=name, reason=str(error)[:200])
        if isinstance(error, PortalError):
            raise
        raise PortalError(502, f"The site could not be copied to the new name ({str(error)[:150]}). Nothing was changed; try again.")
    saved = db().update(item["pk"], {"alias": name})
    portal.log("public_name_set", slug=item["slug"], name=name, replaced=old or None, at=now)
    if old:
        _release(item, old)
    return _move_signin(saved, name)


def _remove(item, old, now):
    saved = db().update(item["pk"], {}, remove=("alias",))
    portal.log("public_name_removed", slug=item["slug"], name=old, at=now)
    _release(item, old)
    return _move_signin(saved, old)


def _move_signin(saved, name):
    """Google sign-in follows the public name (auth.sync_signin_address). A failure never undoes the name change: the gateway still sends a
    login to the address the app signs in on, and the next live publish tries the move again."""
    import auth
    try:
        return auth.sync_signin_address(saved)
    except Exception as error:  # noqa: BLE001 logged, never raised
        portal.log("public_name_signin_failed", slug=saved["slug"], name=name, reason=str(error)[:200])
        return saved


def _release(item, name):
    """Give the name back and delete its folder, only when the lock really is this project's public name."""
    lock = db().get(f"slug#{name}")
    if lock and lock.get("token") == item["id"] and lock.get("alias_of") == item["slug"]:
        db().delete(f"slug#{name}")
        portal.drop_alias(name)
