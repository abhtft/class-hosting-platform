"""Intent classification, aggregated analytics, and hashed lead storage for Chatwoot agents (P1 + P2 + P4).

Pure standard library (+ platform_settings): no boto3 import here so every function works identically against
DynamoStore and MemoryStore in tests. No raw customer phone numbers, emails, names, or message text are
written into ChatwootTable: `lead#` keeps only a per-tenant salted SHA-256 hash (`ch_...`), opaque
Chatwoot contact id, counters, and labels, and `intentagg#` keeps only aggregate counts and anonymized
metadata references (`trace_id`) that expire via TTL.
"""
import hashlib
import re
import secrets
import time

import platform_settings

INTENT_LABELS = (
    "price",
    "availability",
    "info",
    "visit_or_book",
    "contact_share",
    "complaint",
    "human_request",
    "other",
)

LEAD_INTENTS = frozenset({"visit_or_book", "contact_share"})
LEAD_STATUSES = ("new", "warm", "hot")
STATUS_RANK = {"new": 0, "warm": 1, "hot": 2}
CONTACT_HASH_RE = re.compile(r"^ch_[0-9a-f]{12}$")

LEAD_RETENTION_DAYS = platform_settings.value("chatwoot.leadRetentionDays")
INTENT_RETENTION_DAYS = platform_settings.value("chatwoot.traceRetentionDays")
MAX_LEADS_INDEX = platform_settings.value("chatwoot.leadMaxIndex")
MAX_UNANSWERED = platform_settings.value("chatwoot.leadMaxUnanswered")
MAX_LEAD_TAGS = 10

_PHONE_RE = re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)|(?<!\d)\d{10}(?!\d)")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")

_HUMAN_PHRASES = (
    "talk to a human", "speak to a human", "talk to someone", "real person", "human agent",
    "customer care", "call me back", "connect me to", "connect to staff", "talk to staff",
    "insaan se baat", "aadmi se baat", "staff se baat", "owner se baat", "sir se baat",
    "madam se baat", "ma'am se baat", "baat karwa", "baat kara", "kisi se baat",
    "इंसान से बात", "स्टाफ से बात", "किसी से बात", "सर से बात", "मैडम से बात",
    "कस्टमर केयर", "असली इंसान", "कॉल बैक",
)

_COMPLAINT_PHRASES = (
    "complaint", "complain", "worst", "terrible", "pathetic", "useless", "rude", "cheat",
    "scam", "fraud", "waste of money", "not working", "didn't reply", "no response", "bad experience",
    "very bad", "poor service", "angry", "disappointed",
    "shikayat", "bekar", "bakwas", "ganda", "dhokha", "galat bataya", "koi reply nahi",
    "kaam nahi kar", "paise barbad", "bura laga", "pareshan", "galat hai",
    "शिकायत", "बेकार", "बकवास", "खराब", "धोखा", "गलत जानकारी", "परेशान", "गुस्सा", "बदतमीज",
)

_VISIT_BOOK_PHRASES = (
    "want to join", "want to enroll", "want to enrol", "how to join", "how to enroll",
    "book a seat", "book seat", "book demo", "book a demo", "book trial", "book appointment",
    "schedule a visit", "want to visit", "come to visit", "visit tomorrow", "visit today",
    "register me", "sign me up", "i want to buy", "want to purchase", "take admission",
    "enroll me", "enrol me", "admission lena", "join karna", "book karna", "seat book",
    "demo book", "aana hai", "aana chahta", "aana chahti", "aaunga", "aaungi", "milna hai",
    "visit karna", "khareedna hai", "lene aana", "form bharna",
    "जॉइन करना", "एडमिशन लेना", "बुक करना", "सीट बुक", "आना है", "आना चाहता", "आना चाहती",
    "मिलना है", "विजिट करना", "डेमो बुक", "खरीदना है", "रजिस्टर करना",
)

_PRICE_PHRASES = (
    "fee", "fees", "cost", "price", "pricing", "charges", "charge", "how much", "rate",
    "tuition", "discount", "scholarship", "installment", "instalment", "emi", "refund amount",
    "monthly payment", "kitni hai", "kitna hai", "kitna lagega", "kitne paise", "kitne rupaye",
    "kharcha", "paisa", "paise", "rupay", "rupees", "₹", "rs ", "rs.", "inr",
    "फीस", "कितनी है", "कितना लगेगा", "कितने पैसे", "कीमत", "दाम", "शुल्क", "खर्च", "छूट", "रुपये",
)

_AVAILABILITY_PHRASES = (
    "timing", "timings", "what time", "when is", "when does", "which day", "which days",
    "schedule", "timetable", "time table", "slot", "slots", "available", "availability",
    "open today", "open on", "closed on", "holiday", "holidays", "batch start", "next batch",
    "seats left", "seat available", "in stock", "kab hai", "kab hoti", "kab khulta", "kab band",
    "kitne baje", "kaun se din", "kis din", "aaj class", "kal class", "khula hai", "band hai",
    "chhutti", "समय", "कब है", "कब होती", "कितने बजे", "किस दिन", "कौन से दिन", "छुट्टी",
    "उपलब्ध", "खुला है", "बंद है", "सीट खाली", "बैच कब",
)

_INFO_PHRASES = (
    "where is", "address", "location", "landmark", "how to reach", "syllabus", "curriculum",
    "documents", "document", "eligibility", "age limit", "refund policy", "policy", "rules",
    "certificate", "online class", "zoom", "branches", "branch", "what do you", "tell me about",
    "details", "information", "explain", "features", "subjects", "topics covered", "backup class",
    "kahan hai", "pata kya", "kya kya", "kaun se documents", "kaisa hai", "kaise hota",
    "jaankari", "syllabus kya", "kitne din ka", "saman", "parking", "hostel",
    "कहाँ है", "पता क्या", "लोकेशन", "जानकारी", "सिलेबस", "दस्तावेज़", "डॉक्यूमेंट", "पॉलिसी", "नियम", "कैसे", "क्या है",
)

_GREETING_EXACT = frozenset({
    "hi", "hii", "hello", "hey", "namaste", "namaskar", "good morning", "good evening",
    "good afternoon", "thanks", "thank you", "dhanyavaad", "shukriya", "ok", "okay",
    "theek hai", "bye", "good bye", "नमस्ते", "धन्यवाद", "शुक्रिया", "ठीक है", "हाय", "हेलो",
})

_TOPIC_KEYWORDS = (
    ("fees", ("fee", "fees", "cost", "price", "charge", "kitna", "फीस", "कीमत", "शुल्क")),
    ("schedule", ("timing", "time", "schedule", "batch", "kab", "slot", "समय", "कितने बजे", "कब")),
    ("admission", ("admission", "enroll", "enrol", "join", "register", "document", "एडमिशन", "जॉइन", "दस्तावेज़")),
    ("location", ("address", "location", "where", "kahan", "landmark", "पता", "कहाँ", "लोकेशन")),
    ("refund", ("refund", "cancel", "रिफंड")),
    ("syllabus", ("syllabus", "curriculum", "subject", "topic", "सिलेबस")),
    ("demo", ("demo", "trial", "डेमो")),
    ("support", ("complaint", "shikayat", "insaan", "staff", "शिकायत", "इंसान")),
)


def _norm(text):
    return " ".join(str(text or "").strip().lower().split())


def _has_any(text, phrases):
    return any(p in text for p in phrases)


def infer_topic(text, explicit_topic=None):
    """Return explicit quick-topic id or infer a coarse topic slug from message text."""
    if isinstance(explicit_topic, str) and explicit_topic.strip():
        return explicit_topic.strip().lower()[:40]
    low = _norm(text)
    for slug, keywords in _TOPIC_KEYWORDS:
        if any(k in low for k in keywords):
            return slug
    return ""


def classify_message(text, handover_reason=None, topic=None, route=None):
    """Deterministically classify a customer message into one primary intent label and coarse topic."""
    low = _norm(text)
    reason = _norm(handover_reason)
    resolved_topic = infer_topic(low, topic)

    if reason == "distress":
        return {"label": "human_request", "topic": resolved_topic, "rule": "distress_handover", "is_lead_signal": False}

    if reason == "person_asked" or _has_any(low, _HUMAN_PHRASES):
        return {"label": "human_request", "topic": resolved_topic, "rule": "human_phrase", "is_lead_signal": False}

    if reason == "complaint" or _has_any(low, _COMPLAINT_PHRASES):
        return {"label": "complaint", "topic": resolved_topic, "rule": "complaint_phrase", "is_lead_signal": False}

    if _PHONE_RE.search(low) or _EMAIL_RE.search(low) or _has_any(low, ("my number", "mera number", "call me on", "whatsapp me on", "मेरा नंबर")):
        return {"label": "contact_share", "topic": resolved_topic, "rule": "contact_pattern", "is_lead_signal": True}

    if reason == "warm_lead" or _has_any(low, _VISIT_BOOK_PHRASES):
        return {"label": "visit_or_book", "topic": resolved_topic, "rule": "visit_book_phrase", "is_lead_signal": True}

    if not low or low in _GREETING_EXACT or low.rstrip("!.?") in _GREETING_EXACT:
        return {"label": "other", "topic": resolved_topic, "rule": "greeting_or_empty", "is_lead_signal": False}

    if _has_any(low, _PRICE_PHRASES):
        return {"label": "price", "topic": resolved_topic, "rule": "price_phrase", "is_lead_signal": False}

    if _has_any(low, _AVAILABILITY_PHRASES):
        return {"label": "availability", "topic": resolved_topic, "rule": "availability_phrase", "is_lead_signal": False}

    if _has_any(low, _INFO_PHRASES):
        return {"label": "info", "topic": resolved_topic, "rule": "info_phrase", "is_lead_signal": False}

    if route == "handover" and reason == "person_asked":
        return {"label": "human_request", "topic": resolved_topic, "rule": "handover_fallback", "is_lead_signal": False}

    return {"label": "other", "topic": resolved_topic, "rule": "default_other", "is_lead_signal": False}


def salt_key(tenant_id):
    return f"leadsalt#{tenant_id}"


def intent_month_key(tenant_id, agent_id, yyyymm):
    return f"intentagg#{tenant_id}#{agent_id}#{yyyymm}"


def lead_key(tenant_id, agent_id, contact_hash):
    return f"lead#{tenant_id}#{agent_id}#{contact_hash}"


def lead_index_key(tenant_id, agent_id):
    return f"leadidx#{tenant_id}#{agent_id}"


def contact_hash_for(store, tenant_id, contact_id, now):
    """Derive a non-reversible per-tenant hash for a Chatwoot contact id using a lazily created tenant salt."""
    skey = salt_key(tenant_id)
    item = store.get(skey)
    salt = item.get("salt") if isinstance(item, dict) else None
    if not isinstance(salt, str) or not salt:
        salt = secrets.token_hex(16)
        claimed = store.claim(skey, {"tenant_id": tenant_id, "salt": salt, "created_at": int(now)})
        if not claimed:
            again = store.get(skey)
            if isinstance(again, dict) and isinstance(again.get("salt"), str) and again["salt"]:
                salt = again["salt"]
    digest = hashlib.sha256(f"{salt}:{int(contact_id)}".encode("utf8")).hexdigest()[:12]
    return "ch_" + digest


def _day_utc(ts):
    return time.strftime("%Y-%m-%d", time.gmtime(int(ts)))


def _month_utc(ts):
    return time.strftime("%Y%m", time.gmtime(int(ts)))


def _months_for_window(days, now):
    end_ts = int(now)
    start_ts = end_ts - max(0, int(days) - 1) * 86400
    months = []
    seen = set()
    cur = start_ts
    while cur <= end_ts:
        ym = _month_utc(cur)
        if ym not in seen:
            seen.add(ym)
            months.append(ym)
        cur += 86400
    end_ym = _month_utc(end_ts)
    if end_ym not in seen:
        months.append(end_ym)
    return _day_utc(start_ts), _day_utc(end_ts), months


def _merge_tags(existing, new_tag):
    tags = [t for t in (existing or []) if isinstance(t, str) and t]
    if new_tag and new_tag not in tags:
        tags.append(new_tag)
    return tags[-MAX_LEAD_TAGS:]


def _derive_status(labels, current_status=None, is_lead_signal=False, messages=1):
    candidate = "new"
    label_set = set(labels or ())
    if "contact_share" in label_set or ("visit_or_book" in label_set and "price" in label_set) or (is_lead_signal and messages >= 3):
        candidate = "hot"
    elif is_lead_signal or bool(label_set & LEAD_INTENTS):
        candidate = "warm"
    if current_status in STATUS_RANK and STATUS_RANK[current_status] > STATUS_RANK[candidate]:
        return current_status
    return candidate


def _update_intent_agg(store, tenant_id, agent_id, cls, route, reason, trace_id, now):
    ts = int(now)
    ym = _month_utc(ts)
    day = _day_utc(ts)
    key = intent_month_key(tenant_id, agent_id, ym)
    label = cls["label"]
    topic = cls["topic"]
    is_fallback = route == "fallback"
    is_handover = route == "handover"
    is_answered = not is_fallback and not is_handover
    ttl = ts + INTENT_RETENTION_DAYS * 86400

    for _ in range(3):
        existing = store.get(key)
        base = existing if isinstance(existing, dict) and int(existing.get("ttl") or ttl) >= ts else None
        days_map = dict((base or {}).get("days") or {})
        drow = dict(days_map.get(day) or {})
        drow["messages"] = int(drow.get("messages") or 0) + 1
        drow["answered"] = int(drow.get("answered") or 0) + (1 if is_answered else 0)
        drow["fallback"] = int(drow.get("fallback") or 0) + (1 if is_fallback else 0)
        drow["handover"] = int(drow.get("handover") or 0) + (1 if is_handover else 0)
        drow["lead_signals"] = int(drow.get("lead_signals") or 0) + (1 if cls["is_lead_signal"] else 0)
        d_labels = dict(drow.get("labels") or {})
        d_labels[label] = int(d_labels.get(label) or 0) + 1
        drow["labels"] = d_labels
        if topic:
            d_topics = dict(drow.get("topics") or {})
            d_topics[topic] = int(d_topics.get(topic) or 0) + 1
            drow["topics"] = d_topics
        days_map[day] = drow

        unanswered = list((base or {}).get("unanswered") or [])
        if is_fallback or is_handover:
            entry = {
                "trace_id": trace_id or None,
                "day": day,
                "started": ts * 1000,
                "route": str(route or ""),
                "reason": str(reason or ""),
                "label": label,
                "topic": topic,
            }
            unanswered = ([entry] + unanswered)[:MAX_UNANSWERED]

        fresh = {
            "tenant_id": tenant_id,
            "agent_id": agent_id,
            "month": ym,
            "rev": (int(existing.get("rev") or 0) + 1) if isinstance(existing, dict) else 1,
            "updated_at": ts,
            "ttl": ttl,
            "days": days_map,
            "unanswered": unanswered,
        }
        if existing is not None:
            if store.replace_if(key, fresh, "rev", existing.get("rev")):
                return True
        else:
            if store.claim(key, fresh):
                return True
    return False


def _upsert_lead(store, tenant_id, agent_id, contact_id, cls, now):
    ts = int(now)
    c_hash = contact_hash_for(store, tenant_id, contact_id, ts)
    lkey = lead_key(tenant_id, agent_id, c_hash)
    ikey = lead_index_key(tenant_id, agent_id)
    ttl = ts + LEAD_RETENTION_DAYS * 86400
    display_id = f"Contact #{int(contact_id)}"

    status = "warm"
    for _ in range(3):
        existing = store.get(lkey)
        active = existing if isinstance(existing, dict) and int(existing.get("ttl") or ttl) >= ts else None
        labels = _merge_tags((active or {}).get("labels"), cls["label"])
        topics = _merge_tags((active or {}).get("topics"), cls["topic"])
        messages = int((active or {}).get("messages") or 0) + 1
        status = _derive_status(labels, (active or {}).get("status"), is_lead_signal=cls["is_lead_signal"], messages=messages)
        fresh = {
            "tenant_id": tenant_id,
            "agent_id": agent_id,
            "contact_hash": c_hash,
            "display_id": display_id,
            "chatwoot_contact_id": int(contact_id),
            "status": status,
            "first_seen": int((active or {}).get("first_seen") or ts),
            "last_seen": ts,
            "messages": messages,
            "labels": labels,
            "topics": topics,
            "rev": (int(existing.get("rev") or 0) + 1) if isinstance(existing, dict) else 1,
            "ttl": ttl,
        }
        saved = store.replace_if(lkey, fresh, "rev", existing.get("rev")) if isinstance(existing, dict) else store.claim(lkey, fresh)
        if saved:
            break

    for _ in range(3):
        idx = store.get(ikey)
        entries = dict((idx or {}).get("entries") or {}) if isinstance(idx, dict) and int(idx.get("ttl") or ttl) >= ts else {}
        entries[c_hash] = {"last_seen": ts, "status": status, "display_id": display_id}
        if len(entries) > MAX_LEADS_INDEX:
            newest = sorted(entries.items(), key=lambda kv: (-int(kv[1].get("last_seen") or 0), kv[0]))[:MAX_LEADS_INDEX]
            entries = dict(newest)
        fresh_idx = {
            "tenant_id": tenant_id,
            "agent_id": agent_id,
            "entries": entries,
            "rev": (int(idx.get("rev") or 0) + 1) if isinstance(idx, dict) else 1,
            "updated_at": ts,
            "ttl": ttl,
        }
        saved = store.replace_if(ikey, fresh_idx, "rev", idx.get("rev")) if isinstance(idx, dict) else store.claim(ikey, fresh_idx)
        if saved:
            break

    return c_hash, status


def record_turn(store, tenant_id, agent_id, contact_id, text, topic=None, route=None, handover_reason=None, trace_id=None, now=None):
    """Classify one handled customer turn, update monthly intent aggregates, and upsert lead state on lead signals."""
    ts = int(now if now is not None else time.time())
    cls = classify_message(text, handover_reason=handover_reason, topic=topic, route=route)
    _update_intent_agg(store, tenant_id, agent_id, cls, route, handover_reason, trace_id, ts)

    valid_contact = isinstance(contact_id, int) and not isinstance(contact_id, bool) and contact_id > 0
    contact_hash = None
    lead_status = None
    if cls["is_lead_signal"] and valid_contact:
        contact_hash, lead_status = _upsert_lead(store, tenant_id, agent_id, contact_id, cls, ts)
    return {
        "label": cls["label"],
        "topic": cls["topic"],
        "rule": cls["rule"],
        "is_lead_signal": cls["is_lead_signal"],
        "contact_hash": contact_hash,
        "lead_status": lead_status,
    }


def _trace_question(trace_store, tenant_id, agent_id, trace_id):
    if trace_store is None or not trace_id:
        return ""
    try:
        import chatwoot_trace
        detail = chatwoot_trace.get_trace(trace_store, tenant_id, agent_id, trace_id)
    except Exception:
        return ""
    if not isinstance(detail, dict):
        return ""
    for span in detail.get("spans") or []:
        if isinstance(span, dict) and span.get("name") == "retrieval":
            q = (span.get("attrs") or {}).get("query")
            if isinstance(q, str) and q.strip():
                return q.strip()
    return ""


def get_analytics(store, tenant_id, agent_id, days=30, now=None, trace_store=None):
    """Return aggregated intent analytics over the requested window (typically 7 or 30 days) with zero table scans."""
    ts = int(now if now is not None else time.time())
    days = max(1, min(90, int(days or 30)))
    start_day, end_day, months = _months_for_window(days, ts)

    totals = {"messages": 0, "answered": 0, "fallback": 0, "handover": 0, "lead_signals": 0}
    label_counts = {lbl: 0 for lbl in INTENT_LABELS}
    topic_counts = {}
    daily = {}
    unanswered_raw = []

    for ym in months:
        item = store.get(intent_month_key(tenant_id, agent_id, ym))
        if not isinstance(item, dict) or item.get("tenant_id") != tenant_id:
            continue
        if isinstance(item.get("ttl"), int) and item["ttl"] < ts:
            continue
        for day, row in (item.get("days") or {}).items():
            if not (start_day <= day <= end_day) or not isinstance(row, dict):
                continue
            cur = daily.setdefault(day, {"day": day, "messages": 0, "answered": 0, "fallback": 0, "handover": 0, "lead_signals": 0})
            for k in totals:
                val = int(row.get(k) or 0)
                cur[k] += val
                totals[k] += val
            for lbl, cnt in (row.get("labels") or {}).items():
                if lbl in label_counts:
                    label_counts[lbl] += int(cnt or 0)
            for top, cnt in (row.get("topics") or {}).items():
                if top:
                    topic_counts[top] = topic_counts.get(top, 0) + int(cnt or 0)
        for entry in item.get("unanswered") or []:
            if isinstance(entry, dict) and start_day <= str(entry.get("day") or "") <= end_day:
                unanswered_raw.append(entry)

    unanswered_raw.sort(key=lambda r: int(r.get("started") or 0), reverse=True)
    unanswered = []
    for entry in unanswered_raw[:MAX_UNANSWERED]:
        tid = entry.get("trace_id")
        unanswered.append({
            "trace_id": tid,
            "day": str(entry.get("day") or ""),
            "started": int(entry.get("started") or 0),
            "route": str(entry.get("route") or ""),
            "reason": str(entry.get("reason") or ""),
            "label": str(entry.get("label") or "other"),
            "topic": str(entry.get("topic") or ""),
            "question": _trace_question(trace_store, tenant_id, agent_id, tid),
        })

    return {
        "days": days,
        "source": "platform",
        "platform_ready": True,
        "totals": totals,
        "labels": [{"label": k, "count": v} for k, v in sorted(label_counts.items(), key=lambda kv: (-kv[1], kv[0])) if v > 0],
        "topics": [{"topic": k, "count": v} for k, v in sorted(topic_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "daily": [daily[d] for d in sorted(daily.keys(), reverse=True)],
        "unanswered": unanswered,
    }


def list_leads(store, tenant_id, agent_id, status=None, now=None):
    """Return active hashed leads for an agent via one index GetItem plus per-lead GetItems (zero scans)."""
    ts = int(now if now is not None else time.time())
    idx = store.get(lead_index_key(tenant_id, agent_id))
    if not isinstance(idx, dict) or idx.get("tenant_id") != tenant_id or (isinstance(idx.get("ttl"), int) and idx["ttl"] < ts):
        return {"leads": [], "platform_ready": True, "retention_days": LEAD_RETENTION_DAYS}
    entries = idx.get("entries") or {}
    ordered = sorted(entries.items(), key=lambda kv: (-int((kv[1] or {}).get("last_seen") or 0), kv[0]))
    leads = []
    for c_hash, meta in ordered:
        if status and isinstance(meta, dict) and meta.get("status") != status:
            continue
        item = store.get(lead_key(tenant_id, agent_id, c_hash))
        if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("agent_id") != agent_id:
            continue
        if isinstance(item.get("ttl"), int) and item["ttl"] < ts:
            continue
        item_status = item.get("status") or "warm"
        if status and item_status != status:
            continue
        leads.append({
            "contact_hash": item["contact_hash"],
            "display_id": item.get("display_id") or item["contact_hash"],
            "status": item_status,
            "first_seen": int(item.get("first_seen") or 0),
            "last_seen": int(item.get("last_seen") or 0),
            "messages": int(item.get("messages") or 1),
            "labels": [str(x) for x in (item.get("labels") or [])],
            "topics": [str(x) for x in (item.get("topics") or [])],
            "chatwoot_contact_id": item.get("chatwoot_contact_id"),
        })
    return {"leads": leads, "platform_ready": True, "retention_days": LEAD_RETENTION_DAYS}


def delete_lead(store, tenant_id, agent_id, contact_hash, now=None):
    """DPDP deletion: remove a hashed lead item and prune it from the agent's lead index. Returns True if existed."""
    ts = int(now if now is not None else time.time())
    if not isinstance(contact_hash, str) or not CONTACT_HASH_RE.fullmatch(contact_hash):
        return False
    lkey = lead_key(tenant_id, agent_id, contact_hash)
    existing = store.get(lkey)
    in_lead = isinstance(existing, dict) and existing.get("tenant_id") == tenant_id and existing.get("agent_id") == agent_id

    ikey = lead_index_key(tenant_id, agent_id)
    in_idx = False
    for _ in range(3):
        idx = store.get(ikey)
        if not isinstance(idx, dict) or idx.get("tenant_id") != tenant_id:
            break
        entries = dict(idx.get("entries") or {})
        if contact_hash not in entries:
            break
        in_idx = True
        entries.pop(contact_hash, None)
        fresh_idx = {**idx, "entries": entries, "rev": int(idx.get("rev") or 0) + 1, "updated_at": ts}
        if store.replace_if(ikey, fresh_idx, "rev", idx.get("rev")):
            break

    if in_lead:
        store.forget(lkey)
    return in_lead or in_idx
