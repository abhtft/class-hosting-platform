"""The project tag and the store list (docs/STORE_LIST.md, feature F-project-tag).

Every project carries a tag: test (the default), internal, client or template. A template or client project that the owner also ticks "Show on store" is in
one public JSON list, which a store or portfolio site reads to draw its cards. Nothing is in that list until the owner ticks a project.

  POST /api/admin/tokens/{id}/store  {tag?, show?, agreed?, card?}   the owner's change (staff.OWNER_ONLY); admins read it in the project view
  GET  /api/store-list                public: {"format", "items": [templates], "clients": [client work]}

On the project's item: store = {tag, show, agreed, card, at}. The ids of the shown projects are kept in one more record, storelist#index, so a visitor's
request reads that record and the few projects in it, and never the whole table.

What leaves the platform is built field by field in _template and _client: the card's own words, typed for the store, and the site's public address.
Never a token, an id, a person's name or e-mail address, a date, a limit or a setting. A project is left out, whatever its tick says, while its site is
offline or revoked, before its first publish, and when it is a copy made by Copy to dev.

Make live and Bring back work on a project's code and do not touch its tag. Copy to dev does not carry it: the copy is a new project, so it is a test.
"""
import re
import time

import platform_settings
import portal
from portal import PortalError, db

TAGS = ("test", "internal", "client", "template")
SHOWABLE = ("client", "template")  # test and internal projects are never on the store
KINDS = ("website", "bot", "website and bot")
INDEX = "storelist#index"
FORMAT = 1
MAX_SHOWN = platform_settings.value("store.maxShown")
CACHE_SECONDS = platform_settings.value("store.cacheSeconds")
TEXT = {"name": 80, "name_hi": 80, "category": 60, "line": 160, "line_hi": 160}  # the card's own text fields and their longest length
LISTS = {"languages": (6, 20), "features": (12, 80), "features_hi": (12, 80)}  # how many entries, and the longest one
MAX_ORDER = 9999
PICTURE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(svg|png|jpg|jpeg|webp)", re.I)
CONTROL = re.compile(r"[\x00-\x1f\x7f]")
PRIVATE_RE = re.compile(r"\S@\S+\.\S|(?:\d[ -]?){10,}|mds_|https?://", re.I)  # an e-mail address, a phone number, a token or a link in a card's words
NEEDED = (("name", "a name"), ("category", "a business category"), ("line", "one line about it"))

_cache = {"at": 0.0, "data": None}


# ---------- the project's own record ----------
def settings(item):
    s = item.get("store") or {}
    tag = s.get("tag") if s.get("tag") in TAGS else "test"
    return {"tag": tag, "show": tag in SHOWABLE and s.get("show") is True, "agreed": s.get("agreed") is True, "card": dict(s.get("card") or {})}


def view(item, now):
    """For the owner and admins only (portal.view leaves it out of a user's answers): the tag, the ticks, the card and what still keeps it off the list."""
    s = settings(item)
    why = _blocked(item, s, now)
    return {**s, "blocked": why, "listed": s["show"] and not why}


def _site_blocked(item, now):
    """What about the site keeps this project off the list now. These pass by themselves: the tick stays, and the project is back once the site is."""
    if item.get("copy_of"):
        return "This is a copy made by Copy to dev, so it can't be on the store."
    if portal.status_of(item, now) not in ("active", "expired"):  # expired still serves for the grace days
        return "The site is offline."
    return "" if item.get("last_deploy_at") else "Publish the site first."


def _card_blocked(s):
    """What about the tag, the agreement or the card keeps it off. Only the owner changes these."""
    if s["tag"] not in SHOWABLE:
        return "Tag it Template or Client first."
    if s["tag"] == "client" and not s["agreed"]:
        return "Tick that the business agreed to be shown."
    if s["tag"] == "template" and s["card"].get("kind") == KINDS[2]:
        return "A template is a website or a bot, not both."
    missing = [words for field, words in NEEDED if not s["card"].get(field)]
    return f"The card still needs {', '.join(missing)}." if missing else ""


def _blocked(item, s, now):
    """Why this project can't be in the list now, in words for the owner, or ""."""
    return _card_blocked(s) or _site_blocked(item, now)


# ---------- the owner's change ----------
def _words(value, limit, label):
    if not isinstance(value, str):
        raise PortalError(400, f"{label} must be text.")
    text = re.sub(r"\s+", " ", CONTROL.sub(" ", value)).strip()
    if len(text) > limit:
        raise PortalError(400, f"{label} is too long: {limit} characters at most.")
    if PRIVATE_RE.search(text):
        raise PortalError(400, f"{label} is public on the store, so leave out e-mail addresses, phone numbers and links.")
    return text


def _label(field):
    return {"name": "The name", "name_hi": "The name in Hindi", "category": "The business category", "line": "The line", "line_hi": "The line in Hindi",
            "languages": "A language", "features": "A point in the list", "features_hi": "A point in the Hindi list"}[field]


def clean_card(body):
    """The card as it is stored: known fields only, checked, empty ones left out."""
    if not isinstance(body, dict):
        raise PortalError(400, "card must be a JSON object.")
    unknown = sorted(set(body) - set(TEXT) - set(LISTS) - {"kind", "own", "picture", "order"})
    if unknown:
        raise PortalError(400, f"The card has no field called {unknown[0][:40]}.")
    card = {f: _words(body[f], limit, _label(f)) for f, limit in TEXT.items() if f in body}
    for field, (most, longest) in LISTS.items():
        if field not in body:
            continue
        if not isinstance(body[field], list) or len(body[field]) > most:
            raise PortalError(400, f"{field} must be a list of at most {most} entries.")
        card[field] = [w for w in (_words(v, longest, _label(field)) for v in body[field]) if w]
    if len(card.get("features_hi", [])) not in (0, len(card.get("features", []))):
        raise PortalError(400, "The Hindi list needs one line for each English line, or none at all.")
    if body.get("kind", KINDS[0]) not in KINDS:
        raise PortalError(400, "kind must be website, bot or website and bot.")
    card["kind"] = body.get("kind", KINDS[0])
    if not isinstance(body.get("own", False), bool):
        raise PortalError(400, "own must be true or false.")
    card["own"] = body.get("own", False)
    picture = body.get("picture", "")
    if not isinstance(picture, str) or (picture and not PICTURE_RE.fullmatch(picture)):
        raise PortalError(400, "The picture is a file name on the store site, like shop.png.")
    card["picture"] = picture
    order = body.get("order", 0)
    if isinstance(order, bool) or not isinstance(order, int) or not 0 <= order <= MAX_ORDER:
        raise PortalError(400, f"order must be a whole number from 0 to {MAX_ORDER}.")
    card["order"] = order
    return {k: v for k, v in card.items() if v not in ("", [], False)}


def set_store(item, body, now):
    """Change the tag, the ticks or the card (a card is saved whole). A new tag always takes the project off the store: show it again on purpose."""
    before = settings(item)
    unknown = sorted(set(body) - {"tag", "show", "agreed", "card"})
    if unknown or not body:
        raise PortalError(400, "Send any of tag, show, agreed and card.")
    if "tag" in body and body["tag"] not in TAGS:
        raise PortalError(400, "tag must be test, internal, client or template.")
    for tick in ("show", "agreed"):
        if tick in body and not isinstance(body[tick], bool):
            raise PortalError(400, f"{tick} must be true or false.")
    after = {**before, **{k: body[k] for k in ("tag", "show", "agreed") if k in body}}
    if "card" in body:
        after["card"] = clean_card(body["card"])
    if after["tag"] != before["tag"]:
        after["show"] = body.get("show") is True
        after["agreed"] = body.get("agreed") is True
    if after["tag"] != "client":
        after["agreed"] = False
    if body.get("show") is True:
        why = _blocked(item, after, now)
        if why:
            raise PortalError(409, f"Not shown yet. {why}")
    elif _card_blocked(after):
        after["show"] = False  # the agreement was withdrawn or the card is no longer complete: off the store at once
    if after["show"]:
        _index(item["id"], True)  # the index first: a tick that could not be listed is an error the owner sees
    saved = db().update(item["pk"], {"store": {**after, "at": int(now)}})
    if not after["show"]:
        _index(item["id"], False)
    _cache.update(at=0.0, data=None)
    portal.log("store_set", slug=item["slug"], tag=after["tag"], show=after["show"])
    return saved


def _index(token_id, on):
    """Add or take out one id. Two changes at the same moment both count (a version number, checked by the table)."""
    for _ in range(6):
        record = db().get(INDEX)
        ids = list((record or {}).get("ids") or [])
        if (token_id in ids) == on:
            return
        if on and len(ids) >= MAX_SHOWN:  # room is made by projects that are gone or no longer ticked
            ids = [i for i in ids if settings(db().get(f"tok#{i}") or {})["show"]]
            if len(ids) >= MAX_SHOWN:
                raise PortalError(409, f"There are already {MAX_SHOWN} projects on the store. Take one off first.")
        ids = [*ids, token_id] if on else [i for i in ids if i != token_id]
        fresh = {"pk": INDEX, "ids": ids, "v": int((record or {}).get("v") or 0) + 1}
        if db().replace_if(fresh, "v", record["v"]) if record else db().put(fresh, if_absent=True):
            return
    raise PortalError(409, "Someone changed the store list at the same moment. Try again.")


# ---------- the public list ----------
def _both(card, field):
    return {"en": card.get(field, ""), "hi": card.get(field + "_hi") or card.get(field, "")}


def _both_lists(card, field):
    return {"en": card.get(field, []), "hi": card.get(field + "_hi") or card.get(field, [])}


def _address(item, site_url):
    """The address people are shown: the site's own domain once it is live, else its public name."""
    domain = portal.domain_view(item)
    return domain["site_url"] if domain["state"] == "live" else site_url(portal.public_slug(item))


def _template(item, card, address):
    name = portal.public_slug(item)
    return {"id": name if len(name) > 1 else f"site-{name}", "type": card.get("kind", KINDS[0]), "name": _both(card, "name"), "category": card["category"],
            "line": _both(card, "line"), "languages": card.get("languages", []), "features": _both_lists(card, "features"), "demo": address,
            "picture": card.get("picture", ""), "pairs": [], "order": card.get("order", 0)}


def _client(item, card, address):
    return {"name": card["name"], "own": card.get("own", False), "category": card["category"], "made": card.get("kind", KINDS[0]), "line": _both(card, "line"),
            "delivered": _both_lists(card, "features"), "link": address, "picture": card.get("picture", ""), "order": card.get("order", 0)}


def build(now, site_url):
    items, clients = [], []
    for token_id in (db().get(INDEX) or {}).get("ids") or []:
        item = db().get(f"tok#{token_id}")
        s = settings(item) if item else None
        if not s or not s["show"] or _blocked(item, s, now):
            continue
        (items if s["tag"] == "template" else clients).append((_template if s["tag"] == "template" else _client)(item, s["card"], _address(item, site_url)))
    items.sort(key=lambda c: (c["order"], c["name"]["en"]))
    clients.sort(key=lambda c: (c["own"], c["order"], c["name"]))
    return {"format": FORMAT, "items": items, "clients": clients}


def public_list(now, site_url):
    if _cache["data"] is None or time.monotonic() - _cache["at"] >= CACHE_SECONDS:
        _cache.update(data=build(now, site_url), at=time.monotonic())
    return _cache["data"]
