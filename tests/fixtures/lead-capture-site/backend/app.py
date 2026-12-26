"""The test page's own form: keep the entry, then send it to the team's list of enquiries with the kit helper."""
import json
import time

import class_leads
import class_storage as storage


def handler(event, context=None):
    if event.get("rawPath") != "/enquiry":
        return answer(404, "Not found.")
    try:
        entry = {k: str(v)[:500] for k, v in json.loads(event.get("body") or "{}").items() if k in ("name", "phone", "message")}
        storage.put("enquiries", f"{int(time.time() * 1000):013d}", entry)
    except (ValueError, AttributeError):
        return answer(400, "Please fill in the form.")
    except storage.StorageError as error:
        return answer(503, str(error))
    class_leads.save(**entry, page="/")
    return answer(200, "Thank you. We will call you.")


def answer(status, message):
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps({"message": message})}
