"""Quick topics: the common questions a department offers after a customer has chosen it (plan: docs/notes/QUICK-TOPICS-BUILD-PLAN.md). Pure rules: no AWS, no network, no model.

A topic lives in a department agent's own version: config["topics"], a list of
    {"id": "fees", "label": "Fees kitni hai?", "mode": "fixed", "text": "..."}            the owner's own answer, no model is asked
    {"id": "fees", "label": "Fees kitni hai?", "mode": "books", "ask": "Library ki fees kitni hai", "fresh": false}   the question goes through the normal answer
(`checked_at` is the unix time the owner last checked a fixed text; Studio shows "check again" when it is old.)

What the customer sees is a numbered list in plain text (a buttons or list message was tried on the live inbox and it showed plain text only):
    <title>
    1. Fees kitni hai?
    2. ...
    <n + 1>. Kuch aur poochna hai
    0. Main menu
A bare digit means a topic ONLY when the last bot message offered this desk's topics (the memory turn carries `o`, the desk's id) and is recent; otherwise it keeps its meaning at the
top menu. The label typed in words picks a topic too, so a later buttons message needs no new routing (a tap arrives as the row's title).
"""
import chatwoot_core as core
import chatwoot_orchestrator as orchestrator
import platform_settings

MAX_TOPICS = platform_settings.value("chatwoot.topicsMax")
LABEL_CHARS = platform_settings.value("chatwoot.topicLabelChars")
TEXT_CHARS = platform_settings.value("chatwoot.topicTextChars")
AFTER_ANSWER = bool(platform_settings.value("chatwoot.topicsAfterAnswer"))  # the list again under the answer to a topic
MODES = ("fixed", "books")

# What the customer reads around the list, by the language of the department's version (the same three as the agent's own `language`).
WORDS = {
    "en": {"title": "Common questions (reply with a number):", "other": "Something else", "other_reply": "Please type your question.", "menu": "Main menu"},
    "hi": {"title": "आम सवाल (नंबर लिखकर भेजें):", "other": "कुछ और पूछना है", "other_reply": "अपना सवाल लिखिए।", "menu": "मुख्य मेनू"},
    "hinglish": {"title": "Common sawal (number likh kar bhejiye):", "other": "Kuch aur poochna hai", "other_reply": "Apna sawal likhiye.", "menu": "Main menu"},
}


class Invalid(ValueError):
    """The topics of a version are not usable; the text says why, in words for the owner."""


def _words(config):
    return WORDS.get(config.get("language"), WORDS["hinglish"])


def clean(topics):
    """The topics of a version as the runtime uses them ([] when there are none), or Invalid."""
    if topics is None:
        return []
    if not isinstance(topics, list) or len(topics) > MAX_TOPICS:
        raise Invalid(f"topics must be a list of at most {MAX_TOPICS} topics.")
    out, ids, labels = [], set(), set()
    for position, raw in enumerate(topics, 1):
        if not isinstance(raw, dict) or set(raw) - {"id", "label", "mode", "text", "ask", "fresh", "checked_at"}:
            raise Invalid(f"Topic {position} must be {{id, label, mode, text or ask}} and nothing else.")
        topic_id = raw.get("id")
        if not isinstance(topic_id, str) or not orchestrator._ID.fullmatch(topic_id) or topic_id in ids:
            raise Invalid(f"Topic {position}: id must be different for each topic: lowercase letters, digits, _ and - (up to 30).")
        label = raw.get("label")
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= LABEL_CHARS:
            raise Invalid(f"Topic {topic_id}: label is the text the customer reads, at most {LABEL_CHARS} characters.")
        said = orchestrator.normalise(label)
        if not said or said.isdigit() or said in orchestrator.MENU_WORDS or said in labels:
            raise Invalid(f"Topic {topic_id}: the label must be different from the other labels, from a number and from the word menu.")
        mode = raw.get("mode")
        if mode not in MODES:
            raise Invalid(f"Topic {topic_id}: mode must be fixed (your own answer) or books (the books answer the question).")
        item = {"id": topic_id, "label": label.strip(), "mode": mode}
        if mode == "fixed":
            text = raw.get("text")
            if "ask" in raw or not isinstance(text, str) or not 1 <= len(text.strip()) <= TEXT_CHARS:
                raise Invalid(f"Topic {topic_id}: a fixed topic needs its answer as text of at most {TEXT_CHARS} characters (and no question).")
            item["text"] = text.strip()
        else:
            ask = raw.get("ask")
            if "text" in raw or not isinstance(ask, str) or not 1 <= len(ask.strip()) <= core.MAX_QUESTION_CHARS:
                raise Invalid(f"Topic {topic_id}: a books topic needs the question to ask, at most {core.MAX_QUESTION_CHARS} characters (and no fixed text).")
            item["ask"] = ask.strip()
        if "fresh" in raw:
            if not isinstance(raw["fresh"], bool):
                raise Invalid(f"Topic {topic_id}: fresh is true or false.")
            if raw["fresh"]:
                item["fresh"] = True
        checked = raw.get("checked_at")
        if checked is not None:
            if not isinstance(checked, int) or isinstance(checked, bool) or checked < 0:
                raise Invalid(f"Topic {topic_id}: checked_at is a unix time (a whole number).")
            item["checked_at"] = checked
        ids.add(topic_id)
        labels.add(said)
        out.append(item)
    return out


def block(config):
    """The numbered list the customer reads ('' when the version has no topics): the title, the topics, the "something else" line and 0 for the main menu."""
    topics = config.get("topics") or []
    if not topics:
        return ""
    words = _words(config)
    lines = [words["title"]] + [f"{n}. {t['label']}" for n, t in enumerate(topics, 1)]
    lines += [f"{len(topics) + 1}. {words['other']}", f"0. {words['menu']}"]
    return "\n".join(lines)


def welcome(welcome_line, config):
    """The desk's welcome line with the list under it (just the line when the desk has no topics). Returns (text, offered: True when the list is in it)."""
    shown = block(config)
    return (f"{welcome_line}\n\n{shown}", True) if shown else (welcome_line, False)


def with_list(answer, config):
    """The answer of a topic with the list added again (setting topicsAfterAnswer). Returns (text, offered)."""
    shown = block(config) if AFTER_ANSWER else ""
    return (f"{answer}\n\n{shown}", True) if shown else (answer, False)


def other_reply(config):
    return _words(config)["other_reply"]


def offered_desk(history, now, window):
    """The id of the desk whose topics the last bot message offered, or None: the last turn carries `o` and is recent enough (`window` seconds; with no `now` the time is not checked)."""
    last = history[-1] if history else None
    desk = last.get("o") if last else None
    if not desk:
        return None
    if now is not None:
        when = last.get("t")
        if not window or not isinstance(when, int) or not 0 <= now - when <= window:
            return None
    return desk


def pick(text, config):
    """What the customer chose from the list this desk offered: ("topic", the topic) | ("other", None) | ("menu", None), or None when the message is something else (a typed question).
    The caller has already checked that the last bot message offered this list."""
    topics = config.get("topics") or []
    said = orchestrator.normalise(text)
    if not topics or not said:
        return None
    if said.isdigit():
        number = int(said)
        if 1 <= number <= len(topics):
            return "topic", topics[number - 1]
        if number == len(topics) + 1:
            return "other", None
        return ("menu", None) if number == 0 else None
    for topic in topics:
        if said == orchestrator.normalise(topic["label"]):
            return "topic", topic
    if said == orchestrator.normalise(_words(config)["other"]):
        return "other", None
    return None
