"""Conversation memory for the Chatwoot adapter: the last few turns of each conversation, kept for a limited time so the bot can follow a conversation.

A turn is what the customer wrote and what the bot answered. The worker reads the turns before it answers and writes the new turn after the reply has been posted:

    turns = load(store, agent_id, conversation_id, now)             -> [{"c": customer text, "b": bot text, "f": 1 when the bot's reply was its fallback, "h": 1 when it was a hand-over}, ...] (oldest first)
    remember(store, agent_id, conversation_id, customer, bot, fallback, now)
    note_sent(store, agent_id, conversation_id, ["library:offer"], now)  # files really sent in this conversation (after the send, once its outcome is known)
    sent = load_sent(store, agent_id, conversation_id, now, window)      -> {"library:offer": time sent}

Rules:
  * It is an OWN table (ChatwootMemoryTable) with an expiry and no point-in-time recovery, so the customer's words are not kept in backups. Nothing else holds them:
    never a message item, a log line, a metric or an event.
  * The time kept (chatwoot.memoryHours), the number of turns (chatwoot.memoryTurns) and the length of each text (chatwoot.memoryMessageChars) are settings.
    memoryHours 0 switches memory off: nothing is read and nothing is stored.
  * DynamoDB removes an expired item late (up to about two days), so an item past its expiry is treated as empty here and replaced by the next write.
  * Two messages of one conversation answered at the same moment can lose a turn (the write re-reads just before it writes, which keeps that rare). That is accepted.
  * A memory that cannot be read or written never stops an answer: the caller treats an error as "no memory".
"""
import re

import platform_settings

HOURS_SECONDS = platform_settings.hours("chatwoot.memoryHours")  # 0 = memory off
TURNS = platform_settings.value("chatwoot.memoryTurns")  # how many (customer, bot) turns are kept
MESSAGE_CHARS = platform_settings.value("chatwoot.memoryMessageChars")  # each text is cut to this many characters
MAX_SENT = 60  # media keys remembered per conversation (a business has at most 100 items; a conversation never sends this many)
SENT_KEY = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}:[a-z0-9_]{1,24}")  # <agent that owns the file>:<media id>


def enabled():
    return HOURS_SECONDS > 0


def key(agent_id, conversation_id):
    return f"mem#{agent_id}#{conversation_id}"


def cut(text):
    """One text as it is kept: plain, trimmed, cut to the setting."""
    return str(text or "").replace("\r", "").strip()[:MESSAGE_CHARS]


def clean(turns):
    """The turns in an item, checked: only well-formed ones, at most TURNS of them, newest last. Anything odd is dropped, never trusted."""
    out = []
    for turn in turns if isinstance(turns, list) else []:
        if isinstance(turn, dict) and isinstance(turn.get("c"), str) and isinstance(turn.get("b"), str):
            extra = {}
            if isinstance(turn.get("d"), str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,29}", turn["d"]):  # the department of an orchestrator that answered
                extra["d"] = turn["d"]
            if isinstance(turn.get("o"), str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,29}", turn["o"]):  # the desk whose quick topics this bot message offered (a digit that follows picks one)
                extra["o"] = turn["o"]
            if isinstance(turn.get("t"), (int, float)) and not isinstance(turn.get("t"), bool) or type(turn.get("t")).__name__ == "Decimal":  # DynamoDB gives numbers back as Decimal
                extra["t"] = int(turn["t"])
            if isinstance(turn.get("m"), list):  # the media keys this turn sent (a test chat passes them back so a test knows what the customer already has)
                keys = [k for k in turn["m"] if isinstance(k, str) and SENT_KEY.fullmatch(k)][:5]
                if keys:
                    extra["m"] = keys
            out.append({"c": cut(turn["c"]), "b": cut(turn["b"]), **({"f": 1} if turn.get("f") == 1 else {}), **({"h": 1} if turn.get("h") == 1 else {}), **extra})
    return out[-TURNS:]


def load(store, agent_id, conversation_id, now):
    """The turns of a conversation, oldest first; [] when memory is off, there is none, or it has expired."""
    if not enabled():
        return []
    item = store.get(key(agent_id, conversation_id))
    if not isinstance(item, dict) or not isinstance(item.get("ttl"), int) or item["ttl"] <= now:
        return []
    return clean(item.get("turns"))


def clean_sent(sent):
    """The media keys of an item, checked: {key: time sent}. Anything odd is dropped, never trusted."""
    out = {}
    for key_, when in (sent.items() if isinstance(sent, dict) else []):
        if isinstance(key_, str) and SENT_KEY.fullmatch(key_) and (isinstance(when, (int, float)) and not isinstance(when, bool) or type(when).__name__ == "Decimal"):  # DynamoDB gives numbers back as Decimal
            out[key_] = int(when)
    return dict(sorted(out.items(), key=lambda pair: pair[1])[-MAX_SENT:])


def live_item(store, agent_id, conversation_id, now):
    """The stored item when it has not expired, else None."""
    item = store.get(key(agent_id, conversation_id))
    return item if isinstance(item, dict) and isinstance(item.get("ttl"), int) and item["ttl"] > now else None


def remember(store, agent_id, conversation_id, customer, bot, fallback, now, handover=False, department=None, offered=None):
    """Add one turn and keep the last TURNS. Re-reads just before writing, so a turn written by a message answered at the same moment is not thrown away. The media already sent are kept."""
    if not enabled():
        return
    item = live_item(store, agent_id, conversation_id, now)
    turns = clean(item.get("turns")) if item else []
    # t: when the turn happened (for how long a department stays, and whether a short message follows it); d: the department that answered, if any
    turns.append({"c": cut(customer), "b": cut(bot), **({"f": 1} if fallback else {}), **({"h": 1} if handover else {}), **({"d": department} if department else {}), **({"o": offered} if offered else {}), "t": int(now)})
    store.put(key(agent_id, conversation_id), {"turns": turns[-TURNS:], "ttl": now + HOURS_SECONDS, "sent": clean_sent(item.get("sent")) if item else {}})


def note_sent(store, agent_id, conversation_id, keys, now):
    """Record that these media (keys "<owner>:<id>") really reached the customer, after the send. Only attached files and links count: the caller never passes a failed one."""
    keys = [k for k in keys if isinstance(k, str) and SENT_KEY.fullmatch(k)]
    if not enabled() or not keys:
        return
    item = live_item(store, agent_id, conversation_id, now)
    sent = clean_sent(item.get("sent")) if item else {}
    sent.update({k: int(now) for k in keys})
    store.put(key(agent_id, conversation_id), {"turns": clean(item.get("turns")) if item else [], "ttl": (item["ttl"] if item else now + HOURS_SECONDS), "sent": clean_sent(sent)})


def load_sent(store, agent_id, conversation_id, now, window):
    """{key: time} of the media sent in this conversation within the last `window` seconds; {} when memory is off, there is none, or it has expired."""
    if not enabled():
        return {}
    item = live_item(store, agent_id, conversation_id, now)
    return {k: t for k, t in clean_sent(item.get("sent")).items() if now - t < window} if item else {}


def sent_from_history(history):
    """The same, read from the earlier turns a test chat passes (each may carry `m`): a turn without a time counts as just sent. Used only by dry runs."""
    out = {}
    for turn in history or []:
        for k in turn.get("m") or []:
            out[k] = turn.get("t") or 0
    return out


def last_customer(turns):
    """What the customer wrote last time (for the book search), or ''."""
    return turns[-1]["c"] if turns else ""


def stuck(turns, count=2):
    """True when the last `count` turns all ended in the fallback: the bot is not getting anywhere (used by the hand-over rules)."""
    return len(turns) >= count and all(turn.get("f") == 1 for turn in turns[-count:])


class DynamoMemory:
    """The memory table: items with a partition key `pk`, the turns and an expiry `ttl` (the table removes them by itself)."""

    def __init__(self, table):
        self.table = table

    def get(self, key_):
        item = self.table.get_item(Key={"pk": key_}).get("Item")
        return {"turns": item.get("turns"), "ttl": int(item["ttl"]), "sent": item.get("sent")} if item and "ttl" in item else None

    def put(self, key_, item):
        self.table.put_item(Item={"pk": key_, "turns": item["turns"], "ttl": item["ttl"], **({"sent": item["sent"]} if item.get("sent") else {})})


class MemoryOnly:
    """The same in a dict, for tests."""

    def __init__(self):
        self.items = {}

    def get(self, key_):
        return self.items.get(key_)

    def put(self, key_, item):
        self.items[key_] = item
