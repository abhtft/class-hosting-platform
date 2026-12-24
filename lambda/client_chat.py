"""A signed-in client tries their own bot in the client app (docs/CLIENT_CHAT.md), before it is connected to WhatsApp or anything else.

This module is the portal's side only. Who may try which bot is kept on the bot itself (Studio: "Who can try this bot"); the Chatwoot worker reads
it and answers as a dry run, so a test chat creates no lead, hands nobody over and stores no words. The portal passes the address from the client's
verified session, never one from the request, and counts messages per person per day. Words and addresses are never logged.
"""
import json
import os
import re
import time

import platform_settings
import portal
from portal import PortalError

PER_PERSON_DAY = platform_settings.value("clientChat.perPersonDay")
MAX_CHARS = 1000  # one message; the card's input stops there too
HISTORY_TURNS = 6  # earlier question and answer pairs sent with a message
DAY = 24 * 3600
BOT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
ERRORS = {
    "not_found": (404, "This bot is not open to you any more."),
    "no_live": (409, "This bot is not ready to try yet. Ask Margdarshak to make a version live."),
    "cap_reached": (429, "This bot has used its limit for the month. Ask Margdarshak."),
}
_client = {}


def available():
    return bool(os.environ.get("CHATWOOT_WORKER_FUNCTION"))


def ask_worker(event):
    """The worker's answer to one request, in the same call. Raises when it cannot be reached or failed."""
    if "lambda" not in _client:
        import boto3
        from botocore.config import Config
        _client["lambda"] = boto3.client("lambda", config=Config(read_timeout=28, retries={"max_attempts": 0}))  # never ask a model twice
    answer = _client["lambda"].invoke(FunctionName=os.environ["CHATWOOT_WORKER_FUNCTION"], InvocationType="RequestResponse", Payload=json.dumps(event).encode())
    if answer.get("FunctionError"):
        raise RuntimeError("worker_error")
    return json.loads(answer["Payload"].read() or b"{}")


def _asked(event, ask=None):
    """The worker's {"result"} or a PortalError with words for the client."""
    try:
        out = (ask or ask_worker)(event)
    except Exception as error:  # the type only: a message can name the function or the account
        portal.log("client_chat_unavailable", step=event.get("kind"), error=type(error).__name__)
        raise PortalError(503, "The bot did not answer. Try again in a moment.")
    if not isinstance(out, dict) or "result" not in out:
        status, words = ERRORS.get((out or {}).get("error") if isinstance(out, dict) else None, (502, "The bot could not answer. Try again."))
        raise PortalError(status, words)
    return out["result"]


def bots(email, ask=None):
    """[{id, name, live}]: the bots this address may try now. Empty when the chat adapter is not installed."""
    if not available() and ask is None:
        return []
    found = _asked({"kind": "preview_bots", "email": email}, ask)
    return found.get("bots") or []


def chat(user, body, now=None, ask=None):
    """One message from a signed-in client to one of their bots: {"reply", "route", "handover"?}."""
    now = int(now if now is not None else time.time())
    body = body if isinstance(body, dict) else {}
    bot, text = str(body.get("bot") or ""), body.get("text")
    if not BOT_RE.match(bot):
        raise PortalError(400, "Choose a bot first.")
    if not isinstance(text, str) or not text.strip():
        raise PortalError(400, "Type a message first.")
    if len(text) > MAX_CHARS:
        raise PortalError(400, f"A message may have at most {MAX_CHARS} characters.")
    history = body.get("history")
    history = [{"c": t["c"][:MAX_CHARS], "b": t["b"][:4000], **{k: t[k] for k in ("d", "o") if isinstance(t.get(k), str)}}  # the worker checks d and o (chatwoot_memory.clean)
               for t in history[-HISTORY_TURNS:] if isinstance(t, dict) and isinstance(t.get("c"), str) and isinstance(t.get("b"), str)] if isinstance(history, list) else []
    if portal.db().counter_add(f"ct#{user['sub']}#{now // DAY}", 1, limit=PER_PERSON_DAY, ttl=now + 2 * DAY, now=now) is None:
        raise PortalError(429, f"You have sent {PER_PERSON_DAY} test messages today. Try again tomorrow.")
    out = _asked({"kind": "preview", "email": user["email"], "agent_id": bot, "text": text.strip(), "history": history}, ask)
    portal.log("client_chat", person=user["sub"], bot=bot)
    return {"reply": str(out.get("reply") or ""), "route": str(out.get("route") or "answer"), **({"handover": True} if out.get("handover") else {}),
            **{name: str(out[name]) for name in ("department", "offered") if out.get(name)}}
