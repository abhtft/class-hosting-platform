"""Quick topics (lambda/chatwoot_topics.py, plan docs/notes/QUICK-TOPICS-BUILD-PLAN.md): the checks on a version's topics, the numbered list the customer reads, and what a digit or a typed
label picks. Pure rules; the conversation on fakes is in test_chatwoot_orchestrator.py."""
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

import chatwoot_memory as mem  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import chatwoot_topics as topics  # noqa: E402

BASE = {"instructions": "", "language": "hinglish", "collections": ["library"], "fallback_text": "Pata nahi."}
FEES = {"id": "fees", "label": "Fees kitni hai?", "mode": "books", "ask": "library ki fees kitni hai"}
TIMING = {"id": "timing", "label": "Timing kya hai?", "mode": "fixed", "text": "Library subah 8 se raat 8 baje tak khulti hai.", "checked_at": 1_800_000_000}
CONFIG = rt.clean_config({**BASE, "topics": [FEES, TIMING]})

# ---- a version's topics
assert [t["id"] for t in CONFIG["topics"]] == ["fees", "timing"] and CONFIG["topics"][1]["checked_at"] == 1_800_000_000 and CONFIG["topics"][1]["text"].startswith("Library")
assert "topics" not in rt.clean_config(BASE) and "topics" not in rt.clean_config({**BASE, "topics": []}), "a version without topics is exactly what it was"
too_many = [{**FEES, "id": f"t{n}", "label": f"Sawal {n}?"} for n in range(topics.MAX_TOPICS + 1)]
for bad in ("fees", [{"id": "x"}], [{**FEES, "extra": 1}], [FEES, FEES], [FEES, {**TIMING, "label": "fees kitni hai"}], [{**FEES, "id": "Bad Id"}], [{**FEES, "label": ""}],
            [{**FEES, "label": "x" * (topics.LABEL_CHARS + 1)}], [{**FEES, "label": "2"}], [{**FEES, "label": "Menu"}], [{**FEES, "mode": "magic"}], [{**FEES, "text": "both"}],
            [{**TIMING, "ask": "both"}], [{**TIMING, "text": ""}], [{**TIMING, "text": "x" * (topics.TEXT_CHARS + 1)}], [{**FEES, "ask": ""}], [{**FEES, "fresh": "yes"}],
            [{**TIMING, "checked_at": -1}], [{**TIMING, "checked_at": "today"}], too_many):
    try:
        rt.clean_config({**BASE, "topics": bad})
        raise AssertionError(bad)
    except rt.ConfigError:
        pass
try:
    rt.clean_config({**BASE, "topics": [FEES], "departments": [{"id": "a", "label": "A", "agent": "a"}, {"id": "b", "label": "B", "agent": "b"}]})
    raise AssertionError("an orchestrator holds no topics")
except rt.ConfigError:
    pass
assert rt.clean_config({**BASE, "topics": [{**FEES, "fresh": True}]})["topics"][0]["fresh"] is True and "fresh" not in CONFIG["topics"][0]
print("  ok  a version's topics: a fixed text or a books question, different labels that are not a number or the word menu, the limits, nothing else, and none on an orchestrator")

# ---- what the customer reads
shown = topics.block(CONFIG)
assert shown.splitlines() == ["Common sawal (number likh kar bhejiye):", "1. Fees kitni hai?", "2. Timing kya hai?", "3. Kuch aur poochna hai", "0. Main menu"], shown
assert topics.block({**CONFIG, "language": "en"}).splitlines()[0].startswith("Common questions") and topics.block({**CONFIG, "language": "hi"}).splitlines()[-1] == "0. मुख्य मेनू"
assert topics.block(rt.clean_config(BASE)) == "" and topics.welcome("Welcome.", rt.clean_config(BASE)) == ("Welcome.", False)
text, listed = topics.welcome("Library mein swagat hai.", CONFIG)
assert listed and text.startswith("Library mein swagat hai.\n\nCommon sawal") and text.endswith("0. Main menu")
answer, listed = topics.with_list("Subah 8 baje.", CONFIG)
assert listed and answer.startswith("Subah 8 baje.\n\n") and topics.with_list("x", rt.clean_config(BASE)) == ("x", False)
print("  ok  the numbered list in the language of the desk, after the welcome and after an answer, and nothing for a desk without topics")

# ---- what a digit or the words pick
assert topics.pick("1", CONFIG) == ("topic", CONFIG["topics"][0]) and topics.pick(" 2 ", CONFIG) == ("topic", CONFIG["topics"][1])
assert topics.pick("3", CONFIG) == ("other", None) and topics.pick("0", CONFIG) == ("menu", None)
assert topics.pick("4", CONFIG) is None and topics.pick("17", CONFIG) is None and topics.pick("", CONFIG) is None and topics.pick("library ki seat kitni hai", CONFIG) is None
assert topics.pick("FEES KITNI HAI?", CONFIG) == ("topic", CONFIG["topics"][0]) and topics.pick("timing kya hai", CONFIG) == ("topic", CONFIG["topics"][1])
assert topics.pick("kuch aur poochna hai", CONFIG) == ("other", None) and topics.pick("1", rt.clean_config(BASE)) is None
print("  ok  a digit or the topic's own words pick a topic, the next number is something else, 0 is the main menu, and any other message is a question")

# ---- a digit counts only after the list was offered, and only while it is recent
now, window = 1_800_000_000, 900
offered = [{"c": "1", "b": "Welcome...", "d": "library", "o": "library", "t": now}]
assert topics.offered_desk(offered, now + 60, window) == "library" and topics.offered_desk(offered, now + window + 1, window) is None and topics.offered_desk(offered, None, window) == "library"
assert topics.offered_desk([{"c": "x", "b": "y", "d": "library", "t": now}], now, window) is None and topics.offered_desk([], now, window) is None and topics.offered_desk(offered, now, 0) is None
kept = mem.clean([{"c": "1", "b": "b", "d": "library", "o": "library", "t": now}, {"c": "2", "b": "b", "o": "Bad Id!"}, {"c": "3", "b": "b", "o": 5}])
assert kept[0]["o"] == "library" and "o" not in kept[1] and "o" not in kept[2], "memory keeps the offered desk, and nothing odd"
print("  ok  the flag that says the list was offered lives on the memory turn, is read only while recent, and nothing odd is kept")

print("test_chatwoot_topics.py: quick topics: the checks, the list and what a digit picks")
