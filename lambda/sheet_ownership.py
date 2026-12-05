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


def _sheet_key(sheet):
    return "sheetown#" + hashlib.sha256(sheet.encode("utf-8")).hexdigest()


def _pending_key(business):
    return "sheetpend#" + business


def _digest(business, sheet, text):
    """Bind the code to one business and one sheet. Spaces and letter case in the cell do not matter."""
    message = f"{business}|{sheet}|{text.strip().upper()}".encode("utf-8")
    return hashlib.sha256(message).hexdigest()


def _new_code():
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def is_bound(business, sheet):
    """True only when this business has proved it owns the sheet. The schedule tool checks this before any read."""
    record = store.get(_sheet_key(sheet))
    return record is not None and record["business"] == business


def start(business, sheet):
    """Issue a one-time code for this business and sheet. Returns the code once; only its digest is kept."""
    _check_inputs(business, sheet)
    if is_bound(business, sheet):  # nothing to do: say so, instead of "connected to a business"
        log.info("sheet_ownership step=start business=%s status=already_yours", business)
        raise OwnershipError("already_yours", "This sheet is already linked to your business. You can use it now.")
    if store.get(_sheet_key(sheet)) is not None:
        log.error("sheet_ownership step=start business=%s status=already_bound", business)
        raise OwnershipError("already_bound", "This sheet is already connected to a business.")
    code = _new_code()
    expires_at = int(clock()) + CODE_TTL_S
    store.put(_pending_key(business), {
        "digest": _digest(business, sheet, code),
        "sheet_key": _sheet_key(sheet),
        "expires_at": expires_at,
        "attempts": 0,
        "ttl": expires_at + CODE_TTL_S,  # the table removes an unused code by itself
    })
    log.info("sheet_ownership step=start business=%s status=code_issued ttl_s=%d", business, CODE_TTL_S)
    return {"code": code, "expires_in_s": CODE_TTL_S, "cell": CODE_RANGE}


def confirm(business, sheet, read_cell):
    """Check the code in the sheet's cell. `read_cell()` returns the cell's text ("" when empty)."""
    _check_inputs(business, sheet)
    pending = store.get(_pending_key(business))
    if pending is None or pending["sheet_key"] != _sheet_key(sheet):
        log.error("sheet_ownership step=confirm business=%s status=no_code", business)
        raise OwnershipError("no_code", "Ask for a new code first.")
    if clock() > pending["expires_at"]:
        store.delete(_pending_key(business))
        log.error("sheet_ownership step=confirm business=%s status=expired", business)
        raise OwnershipError("expired", "The code has expired. Ask for a new one.")
    if store.get(_sheet_key(sheet)) is not None:
        store.delete(_pending_key(business))
        log.error("sheet_ownership step=confirm business=%s status=already_bound", business)
        raise OwnershipError("already_bound", "This sheet is already connected to a business.")

    written = read_cell() or ""
    if hmac.compare_digest(_digest(business, sheet, written), pending["digest"]):
        if store.put_if_absent(_sheet_key(sheet), {"business": business, "bound_at": clock()}):
            store.delete(_pending_key(business))
            log.info("sheet_ownership step=confirm business=%s status=bound", business)
            return {"status": "bound"}
        store.delete(_pending_key(business))
        log.error("sheet_ownership step=confirm business=%s status=already_bound", business)
        raise OwnershipError("already_bound", "This sheet is already connected to a business.")

    attempts = pending["attempts"] + 1
    if attempts >= MAX_ATTEMPTS:
        store.delete(_pending_key(business))
        log.error("sheet_ownership step=confirm business=%s status=too_many_attempts", business)
        raise OwnershipError("too_many_attempts", "Too many wrong codes. Ask for a new code.")
    pending["attempts"] = attempts
    store.put(_pending_key(business), pending)
    log.error("sheet_ownership step=confirm business=%s status=code_mismatch attempts=%d", business, attempts)
    raise OwnershipError("code_mismatch", "The code in the sheet does not match. Check cell A1 of the 'Studio check' tab.")
