"""How interested a lead is, and in what (docs/LEADS.md, "Level and interest"). Pure rules: no AWS, no model, nothing stored.

The customer's words are read in memory to pick a level and an interest, and are never kept or logged here.
"""
import re

LEVELS = ("neutral", "interested", "hot")
RANK = {name: i for i, name in enumerate(LEVELS)}
CHANNELS = {"whatsapp": "whatsapp", "web_widget": "web_chat", "facebook_page": "messenger", "instagram": "instagram"}
_CALL = ("call me", "callback", "call back", "phone me", "call karo", "call kar", "call kijiye", "phone karo", "phone kar", "\u0915\u0949\u0932 \u0915\u0930", "\u092b\u094b\u0928 \u0915\u0930")
_DELETE = ("delete my details", "delete my number", "remove my number", "mera number hata", "mera number delete", "\u092e\u0947\u0930\u093e \u0928\u0902\u092c\u0930 \u0939\u091f\u093e")


def channel_of(word):
    """The lead channel for a Chatwoot channel word; anything unknown is "chat"."""
    return CHANNELS.get(word or "", "chat")


def higher(a, b):
    return a if RANK.get(a, -1) >= RANK.get(b, -1) else b


def _words(text):
    return set(re.findall(r"[\w\u0900-\u097F]+", str(text or "").lower().replace("'", "")))


def match_interest(text, interests):
    """The first of the business's own interests named in the text. "A / B" gives two ways to name one; every word of a way must be there."""
    said = _words(text)
    for interest in interests or []:
        for way in str(interest).split("/"):
            need = _words(way)
            if need and need <= said:
                return interest
    return ""


def read(text, interests=None, handover_reason=None):
    """{"level", "needs_reply", "interest"} for one customer message."""
    import chatwoot_leads
    low = " ".join(str(text or "").lower().split())
    label = chatwoot_leads.classify_message(low, handover_reason=handover_reason)["label"]
    interest = match_interest(low, interests)
    asks_call = any(p in low for p in _CALL)
    if asks_call or label in ("visit_or_book", "contact_share") or handover_reason == "warm_lead":
        level = "hot"
    elif interest or label in ("price", "availability"):
        level = "interested"
    else:
        level = "neutral"
    needs_reply = asks_call or label in ("complaint", "human_request") or any(p in low for p in _DELETE)
    return {"level": level, "needs_reply": needs_reply, "interest": interest}
