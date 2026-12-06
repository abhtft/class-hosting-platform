"""Ownership proof: a business may use a sheet only after it proves it can write to that sheet.

Phase 4 of docs/SHEETS-TOOL-BUILD-PLAN.md. All clients share one service account, which can read every sheet a
client has shared with it, so the platform must check that the business really owns the sheet before the schedule
tool reads it.

Flow:
1. start(business, sheet): the sheet must not be bound yet. Returns a one-time code, valid CODE_TTL_S seconds.
2. The owner writes the code into cell CODE_RANGE of the sheet (a tab named "Studio check", cell A1).
3. confirm(business, sheet, read_cell): reads the cell back. A match binds the sheet to this business and burns the
   code. MAX_ATTEMPTS wrong codes burn it too.

Only a digest of the code is stored, bound to the business and the sheet, so a code cannot be used for another
business or another sheet. Codes, sheet ids and cell contents never reach the logs.

The same proof serves a Drive folder (kind="folder"): the owner writes the code in the folder's description instead of
a cell, and the records use their own key prefixes, so a sheet id and a folder id never share a record.

Storage: `store` is injectable. The default is in memory, which fails closed: after a restart nothing is bound. The
worker switches to TableStore (the adapter's own table, keys sheetown#... and sheetpend#...) with use_table().
"""

import hashlib
import hmac
import logging
import re
import secrets
import threading
import time

log = logging.getLogger("sheet_ownership")

CODE_RANGE = "'Studio check'!A1"  # the cell the owner writes the code into
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0, O, 1, I or L: easy to read and type
CODE_LENGTH = 8
CODE_TTL_S = 30 * 60
MAX_ATTEMPTS = 5

_SHEET_LINK = re.compile(r"docs\.google\.com/spreadsheets/(?:u/\d+/)?d/([A-Za-z0-9_-]+)")
_SHEET_ID = re.compile(r"[A-Za-z0-9_-]{10,120}")

clock = time.time  # tests replace this to test expiry without waiting


class OwnershipError(Exception):
    """A refused step. `kind` is a short code; `message` is safe to show to the owner."""

    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind
        self.message = message


class MemoryStore:
    """Records kept in a dict. For tests and as the fail-closed default; the lock keeps one check-and-set atomic."""

    def __init__(self):
        self._items = {}
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            item = self._items.get(key)
            return dict(item) if item is not None else None

    def put(self, key, item):
        with self._lock:
            self._items[key] = dict(item)

    def put_if_absent(self, key, item):
        """Store the record only when the key is free. Returns False when another record already holds it."""
        with self._lock:
            if key in self._items:
                return False
            self._items[key] = dict(item)
            return True

    def delete(self, key):
        with self._lock:
            self._items.pop(key, None)


class TableStore:
    """The same records in the adapter's own table (the interface of chatwoot_store.DynamoStore). It never deletes: a
    removed record is overwritten by a marker that expires by itself, so the worker needs no permission to delete."""

    def __init__(self, table):
        self.table = table

    def get(self, key):
        item = self.table.get(key)
        if not item or item.get("gone"):
            return None
        item.pop("pk", None)
        return item

    def put(self, key, item):
        self.table.put(key, item)

    def put_if_absent(self, key, item):
        """Conditional write: False when another business bound the sheet first. Binding keys are never removed."""
        return self.table.claim(key, item)

    def delete(self, key):
        self.table.put(key, {"gone": True, "ttl": int(clock()) + CODE_TTL_S})


store = MemoryStore()


def use_table(table):
    """Keep the records in this table from now on. Called by the worker before it handles any event."""
    global store
    store = TableStore(table)


def sheet_id(text):
    """The sheet's id from what the owner pasted: the full link or the id itself. Raises OwnershipError otherwise."""
    value = text.strip() if isinstance(text, str) else ""
    link = _SHEET_LINK.search(value)
    if link:
        value = link.group(1)
    if not _SHEET_ID.fullmatch(value):
        raise OwnershipError("bad_input", "Paste the link of the Google Sheet, or its id.")
    return value


def _check_inputs(business, sheet):
    if not isinstance(business, str) or not business.strip() or not isinstance(sheet, str) or not sheet.strip():
        raise OwnershipError("bad_input", "A business and a sheet are needed.")


KINDS = {"sheet": ("sheetown#", "sheetpend#"), "folder": ("folderown#", "folderpend#")}
WHERE = {"sheet": f"cell {CODE_RANGE} (tab 'Studio check')", "folder": "the description of the folder"}


def _check_kind(kind):
    if kind not in KINDS:
        raise OwnershipError("bad_input", "Unknown kind of resource.")


def _sheet_key(sheet, kind="sheet"):
    return KINDS[kind][0] + hashlib.sha256(sheet.encode("utf-8")).hexdigest()


def _pending_key(business, kind="sheet"):
    return KINDS[kind][1] + business


def _digest(business, sheet, text):
    """Bind the code to one business and one sheet. Spaces and letter case in the cell do not matter."""
    message = f"{business}|{sheet}|{text.strip().upper()}".encode("utf-8")
    return hashlib.sha256(message).hexdigest()


def _new_code():
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def is_bound(business, sheet, kind="sheet"):
    """True only when this business has proved it owns the sheet (or folder). The tools check this before any read."""
    record = store.get(_sheet_key(sheet, kind))
    return record is not None and record["business"] == business


def start(business, sheet, kind="sheet"):
    """Issue a one-time code for this business and sheet (or folder). Returns the code once; only its digest is kept."""
    _check_inputs(business, sheet)
    _check_kind(kind)
    noun = kind
    if is_bound(business, sheet, kind):  # nothing to do: say so, instead of "connected to a business"
        log.info("sheet_ownership step=start business=%s kind=%s status=already_yours", business, kind)
        raise OwnershipError("already_yours", f"This {noun} is already linked to your business. You can use it now.")
    if store.get(_sheet_key(sheet, kind)) is not None:
        log.error("sheet_ownership step=start business=%s kind=%s status=already_bound", business, kind)
        raise OwnershipError("already_bound", f"This {noun} is already connected to a business.")
    code = _new_code()
    expires_at = int(clock()) + CODE_TTL_S
    store.put(_pending_key(business, kind), {
        "digest": _digest(business, sheet, code),
        "sheet_key": _sheet_key(sheet, kind),
        "expires_at": expires_at,
        "attempts": 0,
        "ttl": expires_at + CODE_TTL_S,  # the table removes an unused code by itself
    })
    log.info("sheet_ownership step=start business=%s kind=%s status=code_issued ttl_s=%d", business, kind, CODE_TTL_S)
    return {"code": code, "expires_in_s": CODE_TTL_S, "cell": CODE_RANGE if kind == "sheet" else None, "where": WHERE[kind]}


def confirm(business, sheet, read_cell, kind="sheet"):
    """Check the code where the owner wrote it: the sheet's cell, or the folder's description. `read_cell()` returns that text ("" when empty)."""
    _check_inputs(business, sheet)
    _check_kind(kind)
    noun = kind
    pending = store.get(_pending_key(business, kind))
    if pending is None or pending["sheet_key"] != _sheet_key(sheet, kind):
        log.error("sheet_ownership step=confirm business=%s kind=%s status=no_code", business, kind)
        raise OwnershipError("no_code", "Ask for a new code first.")
    if clock() > pending["expires_at"]:
        store.delete(_pending_key(business, kind))
        log.error("sheet_ownership step=confirm business=%s kind=%s status=expired", business, kind)
        raise OwnershipError("expired", "The code has expired. Ask for a new one.")
    if store.get(_sheet_key(sheet, kind)) is not None:
        store.delete(_pending_key(business, kind))
        log.error("sheet_ownership step=confirm business=%s kind=%s status=already_bound", business, kind)
        raise OwnershipError("already_bound", f"This {noun} is already connected to a business.")

    written = read_cell() or ""
    # A cell must hold the code alone. A folder description may hold other words too, so any one word of it may be the code.
    candidates = [written] if kind == "sheet" else [written, *written.split()]
    if any(hmac.compare_digest(_digest(business, sheet, text), pending["digest"]) for text in candidates):
        if store.put_if_absent(_sheet_key(sheet, kind), {"business": business, "bound_at": clock()}):
            store.delete(_pending_key(business, kind))
            log.info("sheet_ownership step=confirm business=%s kind=%s status=bound", business, kind)
            return {"status": "bound"}
        store.delete(_pending_key(business, kind))
        log.error("sheet_ownership step=confirm business=%s kind=%s status=already_bound", business, kind)
        raise OwnershipError("already_bound", f"This {noun} is already connected to a business.")

    attempts = pending["attempts"] + 1
    if attempts >= MAX_ATTEMPTS:
        store.delete(_pending_key(business, kind))
        log.error("sheet_ownership step=confirm business=%s kind=%s status=too_many_attempts", business, kind)
        raise OwnershipError("too_many_attempts", "Too many wrong codes. Ask for a new code.")
    pending["attempts"] = attempts
    store.put(_pending_key(business, kind), pending)
    log.error("sheet_ownership step=confirm business=%s kind=%s status=code_mismatch attempts=%d", business, kind, attempts)
    hint = "Check cell A1 of the 'Studio check' tab." if kind == "sheet" else "Check the description of the folder."
    raise OwnershipError("code_mismatch", f"The code in the {noun} does not match. {hint}")
