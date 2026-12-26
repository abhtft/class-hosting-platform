"""class_leads: an entry of your app's own form also becomes a lead in the team's list of enquiries. Standard library only.

    import class_leads

    class_leads.save(name=name, phone=phone, interest="Class 9 maths", message=message, page="/fees")   # {"saved": True, "outcome": "new"}

A phone number or an e-mail address is needed, the rest is optional. The contact form (class_forms, form name "contact") already does this by itself: call
save() only for a form of your own, after you kept the entry.

It never raises and never slows a page for long: when the lead card is not switched on for this site, or the platform does not answer, the answer says
{"saved": False, "outcome": "<why>"} and one log line has the reason (never what the visitor wrote). So always keep the entry in your own app first.

    new, merged     saved (merged: this person was already a lead)     off, not_installed   the lead card is not switched on for this site
    contact         no usable phone number or e-mail address           rate_contact, rate_site   too many from this person or on this site today
    not_enabled     class storage is off (it carries the key)          unavailable, error   the platform did not answer

Say it in the app: put a sentence in dataKept (src/site.json) that the enquiry reaches the team. On your computer (npm run dev) the leads are written to
.class-storage/leads.jsonl, so you can see what would be sent.
"""
import class_log
import class_storage as storage

TRACKING = ("utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid", "ref", "vid", "lang")


def save(name="", phone="", email="", interest="", message="", page="", **tracking):
    """Send one entry to the team's list of enquiries. Always returns {"saved": bool, "outcome": "..."}."""
    given = {"name": name, "phone": phone, "email": email, "interest": interest, "page": page, "note": message, **{k: tracking.get(k) for k in TRACKING}}
    lead = {k: str(v).strip()[:2000] for k, v in given.items() if v not in (None, "") and str(v).strip()}
    if not lead.get("phone") and not lead.get("email"):
        return {"saved": False, "outcome": "contact"}
    try:
        answer = storage.save_lead(lead)
        result = {"saved": answer.get("saved") is True, "outcome": str(answer.get("outcome") or "error")}
    except storage.StorageError as error:
        result = {"saved": False, "outcome": error.kind}
    except Exception:  # noqa: BLE001 (a lead is an extra: it must never break the form that sent it)
        result = {"saved": False, "outcome": "error"}
    if not result["saved"] and result["outcome"] not in ("off", "not_installed", "not_enabled"):
        class_log.warn("lead not sent", reason=result["outcome"])
    return result
