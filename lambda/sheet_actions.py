"""Sheet linking, run inside the worker: issue the ownership code, confirm it, and try a read.

The admin function (Studio) asks for these through a synchronous call with kind "sheet". They run in the worker because
Google trusts only the worker's AWS role (lambda/google_sheets_auth.py), and the worker alone writes the ownership
records. The business is the tenant the admin function took from the caller's key, never a value from the browser.

Answers are {"result": {...}} or {"error": code, "message": plain words}. Sheet ids, codes and cell contents are never
logged.
"""

import logging
import os

import drive_catalog
import drive_media
import sheet_ownership
import sheets_tool

log = logging.getLogger("sheet_actions")

ACTIONS = ("code", "confirm", "test", "tabs", "headers", "lookup_test", "check_bound", "folder_code", "folder_confirm")
FOLDER_ACTIONS = ("folder_code", "folder_confirm")

# why a read of the sheet failed (sheets_tool.ToolHandover reasons), in words the owner can act on
READ_PROBLEMS = {
    "sheet_not_shared": "The sheet cannot be opened. Share it with the service account as a viewer, then try again.",
    "http_400": "The tab or range was not found. For linking, add a tab named 'Studio check' and write the code in cell A1.",
    "google_auth": "Google sign-in from the platform failed. Ask the teacher to look at the worker's log.",
    "network": "Google could not be reached. Try again in a moment.",
    "retries_exhausted": "Google could not be reached. Try again in a moment.",
    "sheet_not_bound": "This sheet is not linked to your business yet. Get a code and confirm it first.",
    "sheet_format": "The first row of the range must hold the column names configured for this tool.",
    "daily_cap": "Today's limit of sheet reads is used up. Try again tomorrow.",
    "bad_arguments": "Give a search value of at most 60 characters.",
}
OTHER_READ_PROBLEM = "The sheet could not be read. Try again in a moment."
PHOTO_PROBLEMS = {
    "folder_not_bound": "The photo folder is not verified yet. Verify it first (the code goes in the folder's description).",
    "photos_not_readable": "None of the first photos in the catalog could be used. Check that each file is in the shared folder, is a photo, and that its file id (not its link) is in the catalog.",
    "sheet_not_bound": "The catalog sheet is not verified yet. Verify it first.",
}


def _failure(code, message):
    return {"error": code, "message": message}


def read_problem(reason):
    """Why a read of the sheet failed, in words the owner can act on."""
    return READ_PROBLEMS.get(reason) or PHOTO_PROBLEMS.get(reason, OTHER_READ_PROBLEM)


def _code(business, sheet):
    issued = sheet_ownership.start(business, sheet)
    # the owner must share the sheet with this address, or confirming cannot read the cell
    return {"result": {**issued, "sheet": sheet, "share_with": os.environ.get("GOOGLE_SA_EMAIL", "")}}


def _confirm(business, sheet):
    try:
        confirmed = sheet_ownership.confirm(business, sheet, lambda: sheets_tool.read_code_cell(sheet))
    except sheets_tool.ToolHandover as handover:  # nothing is counted against the code when the sheet cannot be read
        log.error("sheet_actions action=confirm business=%s read_failed=%s", business, handover.reason)
        return _failure("sheet_unreadable", read_problem(handover.reason))
    return {"result": {**confirmed, "sheet": sheet}}


def _test(business, sheet, event):
    cell_range = event.get("range")
    course = event.get("course")
    outcome = sheets_tool.run({"business": business, "sheet": sheet, "range": cell_range}, {"course": course})
    message = read_problem(outcome["reason"]) if outcome["status"] == "handover" else ""
    return {"result": {**outcome, "sheet": sheet, "message": message}}


def _folder_code(business, folder):
    issued = sheet_ownership.start(business, folder, kind="folder")
    return {"result": {**issued, "folder": folder, "share_with": os.environ.get("GOOGLE_SA_EMAIL", "")}}


def _folder_confirm(business, folder):
    try:
        confirmed = sheet_ownership.confirm(business, folder, lambda: drive_media.folder_description(folder), kind="folder")
    except drive_media.MediaRefused as refused:  # the folder cannot be read: no code is counted against the owner
        log.error("sheet_actions action=folder_confirm business=%s read_failed=%s", business, refused.kind)
        return _failure("folder_unreadable", refused.message)
    return {"result": {**confirmed, "folder": folder}}


def _check_bound(business, sheet):
    return {"result": {"bound": sheet_ownership.is_bound(business, sheet), "sheet": sheet}}


def _tabs(business, sheet):
    if not sheet_ownership.is_bound(business, sheet):
        return _failure("sheet_not_bound", read_problem("sheet_not_bound"))
    try:
        tabs = sheets_tool.read_tabs(sheet)
    except sheets_tool.ToolHandover as handover:
        return _failure("sheet_unreadable", read_problem(handover.reason))
    return {"result": {"tabs": tabs, "sheet": sheet}}


def _headers(business, sheet, event):
    if not sheet_ownership.is_bound(business, sheet):
        return _failure("sheet_not_bound", read_problem("sheet_not_bound"))
    cell_range = str(event.get("range") or "").strip()
    if not cell_range or len(cell_range) > 100:
        return _failure("bad_input", "Choose a tab or range first.")
    try:
        headers = sheets_tool.read_headers(sheet, cell_range)
    except sheets_tool.ToolHandover as handover:
        return _failure("sheet_unreadable", read_problem(handover.reason))
    return {"result": {"headers": headers, "sheet": sheet}}


def _lookup_test(business, sheet, event):
    definition = event.get("definition")
    query = event.get("query")
    if not isinstance(definition, dict):
        return _failure("bad_event", "A tool definition is required.")
    if definition.get("type") == "drive_media":
        folder = drive_media.folder_id(event.get("folder"))
        outcome = drive_catalog.test_definition(business, folder, sheet, definition)
        message = read_problem(outcome["reason"]) if outcome["status"] == "handover" else ""
        return {"result": {**outcome, "sheet": sheet, "message": message}}
    outcome = sheets_tool.run_lookup(business, sheet, definition, query, tool_id=str(event.get("tool_id") or "sheet_lookup"))
    message = read_problem(outcome["reason"]) if outcome["status"] == "handover" else ""
    return {"result": {**outcome, "sheet": sheet, "message": message}}


def run(event):
    """Handle one {"kind": "sheet", "action": ..., "tenant_id": ..., "sheet": ...} event."""
    action, business = event.get("action"), event.get("tenant_id")
    if action not in ACTIONS or not isinstance(business, str) or not business:
        log.error("sheet_actions status=bad_event")
        return _failure("bad_event", "The request was not understood.")
    log.info("sheet_actions action=%s business=%s step=start", action, business)
    try:
        if action in FOLDER_ACTIONS:
            folder = drive_media.folder_id(event.get("folder"))
            answer = _folder_code(business, folder) if action == "folder_code" else _folder_confirm(business, folder)
            log.info("sheet_actions action=%s business=%s step=end ok=%s", action, business, "result" in answer)
            return answer
        sheet = sheet_ownership.sheet_id(event.get("sheet"))
        if action == "code":
            answer = _code(business, sheet)
        elif action == "confirm":
            answer = _confirm(business, sheet)
        elif action == "check_bound":
            answer = _check_bound(business, sheet)
        elif action == "tabs":
            answer = _tabs(business, sheet)
        elif action == "headers":
            answer = _headers(business, sheet, event)
        elif action == "lookup_test":
            answer = _lookup_test(business, sheet, event)
        else:
            answer = _test(business, sheet, event)
    except sheet_ownership.OwnershipError as refused:
        answer = _failure(refused.kind, refused.message)
    except Exception as error:  # the table or an unexpected bug: name the type only, never the sheet or the code
        log.error("sheet_actions action=%s business=%s failed=%s", action, business, type(error).__name__)
        answer = _failure("sheet_failed", "That did not work. Try again in a moment.")
    log.info("sheet_actions action=%s business=%s step=end ok=%s", action, business, "result" in answer)
    return answer
