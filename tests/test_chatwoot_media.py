"""The media library of an agent (lambda/chatwoot_media.py and the places that use it): the list in a version is checked (kinds, sizes, own files only, https links), the model sees only the
descriptions and may end its answer with `MEDIA: id`, an unknown id or too many are dropped, the worker sends the text first and then each item (a real attachment, a link when the
attachment is refused, nothing twice after a timeout), a file that is not what its name says is never sent, a customer's own photo or voice note hands the conversation to a person,
Studio gets an upload form for an allowed type and size only, and the suite can check which media were sent."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_core as core  # noqa: E402
import chatwoot_handover as ho  # noqa: E402
import chatwoot_media as media  # noqa: E402
import chatwoot_memory as mem  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import chatwoot_suite as suite  # noqa: E402
import chatwoot_trace as ctrace  # noqa: E402

LOGS = []
api.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot": what, **details}))
admin.log = lambda what, **details: None
api.BASE_URL = "https://chat.example.org"
api.AUTH_STYLE = "bearer"
TOKEN = "test-only-token-abc123XYZ"
NOW = 1_800_000_000
KEY_IMG = "chatwoot-media/acme/shop/" + "a" * 32 + ".jpg"
KEY_PDF = "chatwoot-media/acme/shop/" + "b" * 32 + ".pdf"
KEY_OTHER = "chatwoot-media/other/shop/" + "c" * 32 + ".jpg"
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 20
PDF = b"%PDF-1.4 test"
OFFER = {"id": "offer", "name": "Diwali offer", "kind": "image", "description": "the photo of the current offer", "key": KEY_IMG, "size": len(JPEG)}
PRICES = {"id": "price_list", "name": "Price list", "kind": "document", "description": "the pdf with all prices", "key": KEY_PDF, "size": len(PDF)}
OFFICE = {"id": "office_map", "name": "Our office", "kind": "location", "description": "where the office is, for a customer who asks the way", "url": "https://maps.google.com/?q=office"}
BASE_CONFIG = {"language": "en", "collections": ["faq"], "fallback_text": "Sorry, a person will help you soon.", "max_answer_chars": 300, "mode": "rag"}
HIT = {"doc": "faq-doc", "title": "Faq", "page": 1, "page_end": 1, "section": "", "text": "We are in Delhi.", "vector": 0.9, "collection": "faq"}


def invalid(items, tenant="acme", agent="shop"):
    try:
        media.clean_items(items, tenant, agent)
    except media.Invalid as error:
        return str(error)
    raise AssertionError(f"{items} must be refused")


# ---- the list in a version
assert media.clean_items(None) == [] and media.clean_items([]) == []
assert media.clean_items([OFFER, PRICES, OFFICE], "acme", "shop") == [OFFER, PRICES, OFFICE]
assert "another agent" in invalid([{**OFFER, "key": KEY_OTHER}]), "a file of another business is not usable"
assert "uploaded for a image" in invalid([{**OFFER, "key": KEY_PDF}]) and "uploaded for a image" in invalid([{**OFFER, "key": "chatwoot-media/acme/shop/x.jpg"}])
assert "at most" in invalid([{**OFFER, "size": media.IMAGE_MAX_BYTES + 1}]) and "at most" in invalid([{**OFFER, "size": 0}])
assert "description is required" in invalid([{**OFFER, "description": ""}]) and "name must be" in invalid([{**OFFER, "name": "x" * (media.NAME_CHARS + 1)}])
assert "id must be" in invalid([OFFER, OFFER]) and "id must be" in invalid([{**OFFER, "id": "Bad Id"}]) and "unknown field" in invalid([{**OFFER, "extra": 1}])
assert "kind must be" in invalid([{**OFFER, "kind": "audio"}]) and "a web address, not a file" in invalid([{**OFFICE, "key": KEY_IMG}]) and "is a file" in invalid([{**OFFER, "url": "https://x.example"}])
for bad in ("http://maps.example/x", "https://127.0.0.1/x", "https://localhost/x", "https://user:pw" + chr(64) + "maps.example/x", "https://maps example.com", "javascript:alert(1)", "https://x", None, 5):
    invalid([{**OFFICE, "url": bad}])
assert len(invalid([OFFER] * 2)) > 0 and "at most" in invalid([{**OFFER, "id": f"m{i}"} for i in range(media.MAX_ITEMS + 1)])
print("  ok  the media list of a version: kinds, sizes, own files only, https addresses, different ids, nothing unknown")

# ---- what is a real file
assert media.looks_like(KEY_IMG, JPEG) and not media.looks_like(KEY_IMG, b"MZ\x90\x00 a program") and media.looks_like(KEY_PDF, PDF) and not media.looks_like(KEY_PDF, JPEG)
assert media.looks_like("chatwoot-media/a/b/" + "d" * 32 + ".mp4", b"\x00\x00\x00\x18ftypmp42") and not media.looks_like("chatwoot-media/a/b/" + "d" * 32 + ".mp4", b"\x00\x00\x00\x18nope")
assert media.looks_like("chatwoot-media/a/b/" + "e" * 32 + ".webp", b"RIFF\x00\x00\x00\x00WEBPVP8 ") and not media.looks_like("chatwoot-media/a/b/" + "e" * 32 + ".webp", b"RIFF\x00\x00\x00\x00WAVE")
assert media.mime_of(KEY_IMG) == "image/jpeg" and media.file_name({"name": "Diwali offer / 2026!", "key": KEY_IMG}) == "Diwali_offer_2026.jpg" and media.file_name({"name": "///", "key": KEY_PDF}) == "file.pdf"
print("  ok  a file must look like its type (a renamed program is not a photo), with a safe name")

# ---- the model's side
assert media.prompt_part([]) == "" and "<media>" in media.prompt_part([OFFER]) and "[offer] Diwali offer: the photo" in media.prompt_part([OFFER, OFFICE]) and "MEDIA:" in media.prompt_part([OFFER])
text, picked = media.split_answer("We are at Nehru Place.\nMEDIA: office_map, offer, price_list, nothing, offer", [OFFER, PRICES, OFFICE])
assert text == "We are at Nehru Place." and [i["id"] for i in picked] == ["office_map", "offer", "price_list"][:media.MAX_PER_REPLY]
assert media.split_answer("Hello\nmedia: none", [OFFER]) == ("Hello", []) and media.split_answer("Hello", [OFFER]) == ("Hello", []) and media.split_answer("Hi\nMEDIA: ghost", [OFFER]) == ("Hi", [])
assert media.split_answer("Hi\nMEDIA: offer", None) == ("Hi", []), "an agent without media sends none, and the line is still never shown"
print("  ok  the model sees descriptions only; its MEDIA line is removed, unknown ids and more than the limit are dropped")

# ---- a version's configuration and the prompt
config = rt.clean_config({**BASE_CONFIG, "fallback_text": "Sorry.", "media": [OFFER, OFFICE]})
assert config["media"] == [OFFER, OFFICE] and "media" not in rt.clean_config({**BASE_CONFIG, "fallback_text": "Sorry."})
try:
    rt.clean_config({**BASE_CONFIG, "media": [{**OFFER, "kind": "audio"}]})
    raise AssertionError("a bad media list must be a ConfigError")
except rt.ConfigError:
    pass
messages, _ = rt.build_messages(config, "where are you", [HIT])
assert "<media>" in messages[0]["content"] and "[office_map]" in messages[0]["content"]
assert "<media>" not in rt.build_messages(rt.clean_config({**BASE_CONFIG, "fallback_text": "Sorry."}), "hi", [HIT])[0][0]["content"]


class Runtime:
    def __init__(self, answer):
        self.answer = answer
        self.search = lambda tenant, collections, query: {"hits": [HIT], "confident": True, "tokens": 5, "cost_micro": 1, "missing": []}
        self.llm = lambda messages, max_tokens, **kw: {"text": self.answer, "model": "m", "tokens": 10, "cost_micro": 2}
        self.agent = None


made = rt.respond(config, "where is your office", "acme", Runtime("We are in Delhi.\nMEDIA: office_map, ghost"))
assert made["route"] == "rag" and made["text"] == "We are in Delhi." and made["metrics"]["media"] == ["office_map"]
made = rt.respond(config, "hello", "acme", Runtime("We are in Delhi."))
assert "media" not in made["metrics"], "nothing is sent unless the model asks"
made = rt.respond(config, "what is the moon", "acme", Runtime(rt.NOT_SURE + "\nMEDIA: offer"))
assert made["route"] == "fallback" and "media" not in made["metrics"], "an answer of 'I do not know' sends no media"
print("  ok  the version's media list reaches the prompt, the answer loses the MEDIA line, and a fallback sends nothing")

# ---- the agent route offers and sends the same way
AUTO = {**config, "mode": "auto"}
NO_BOOKS = lambda tenant, collections, query: {"hits": [], "confident": False, "tokens": 0, "cost_micro": 0, "missing": []}


def agent_reply(final, text="what is the fee", context=None, cfg=AUTO):
    prompts = []

    def llm(messages, max_tokens, **kw):
        prompts.append(messages[0]["content"])
        return {"text": json.dumps({"final": final}), "model": "m", "tokens": 10, "cost_micro": 2}

    return rt.respond(cfg, text, "acme", rt.make_runtime(NO_BOOKS, llm), [], context), prompts


made, prompts = agent_reply("Here is the offer.\nMEDIA: offer, office_map, ghost")
assert made["route"] == "agent" and made["text"] == "Here is the offer." and made["metrics"]["media"] == ["offer", "office_map"], made
assert "<media>" in prompts[0] and "[offer]" in prompts[0] and "[office_map]" in prompts[0]
made, _ = agent_reply("Both.\nMEDIA: offer, office_map", context={"media_per_reply": 1})
assert made["metrics"]["media"] == ["offer"], "the same per-reply limit as the books route"
sent = {"media_owner": "shop", "sent_media": {media.sent_key("shop", "offer"): NOW - 60}, "now": NOW}
made, prompts = agent_reply("Please see the file above.\nMEDIA: offer", context=sent)
assert made["text"] == "Please see the file above." and "media" not in made["metrics"] and made["metrics"]["media_skipped"] == ["offer"], "a sent file is not sent again"
assert "<already_sent>" in prompts[0] and "[offer] Diwali offer: " not in prompts[0]
made, _ = agent_reply("Here it is.\nMEDIA: offer", text="send it again", context=sent)
assert made["metrics"]["media"] == ["offer"], "unless the customer asks for it again"
for final in (rt.NOT_SURE + "\nMEDIA: offer", "MEDIA: offer"):
    made, _ = agent_reply(final)
    assert made["route"] == "fallback" and "media" not in made["metrics"] and "MEDIA" not in made["text"], final
made, prompts = agent_reply("Hello.", cfg=rt.clean_config({**BASE_CONFIG, "fallback_text": "Sorry.", "mode": "auto"}))
assert made["text"] == "Hello." and "media" not in made["metrics"] and "MEDIA" not in prompts[0]
# a tool turn with a long list: the list is in both model calls and must not use up the turn's budget before the tool's result is answered
MANY = [{**OFFER, "id": f"photo_{n}", "description": "x" * 200} for n in range(30)]
replies = [{"tool": "calculate", "args": {"expression": "2+2"}}, {"final": "Four.\nMEDIA: photo_3"}]
per_call = rt.platform_settings.value("chatwoot.agentMaxTokens")
made = rt.respond({**AUTO, "media": MANY}, "fee?", "acme",
                  rt.make_runtime(NO_BOOKS, lambda messages, max_tokens, **kw: {"text": json.dumps(replies.pop(0)), "model": "m", "tokens": per_call, "cost_micro": 1}))
assert made["text"] == "Four." and made["metrics"]["media"] == ["photo_3"] and made["metrics"]["agent_steps"] == 2, made
print("  ok  the agent route offers the same list, keeps the limit and the no-repeat rule, never shows the MEDIA line, and a fallback sends nothing")

# ---- Chatwoot: the file request and the customer's own files
url, headers, body = core.attachment_request("https://chat.example.org", "bearer", TOKEN, 1, 12, "offer.jpg", "image/jpeg", JPEG, "Diwali offer", boundary="BND")
assert url == "https://chat.example.org/api/v1/accounts/1/conversations/12/messages" and headers["Content-Type"] == "multipart/form-data; boundary=BND" and headers["Authorization"] == "Bearer " + TOKEN
assert b'name="attachments[]"; filename="offer.jpg"' in body and b"Content-Type: image/jpeg" in body and JPEG in body and body.endswith(b"--BND--\r\n") and b'name="private"\r\n\r\nfalse' in body
assert core.attachment_kinds({"attachments": [{"file_type": "image"}, {"file_type": "image"}, {"file_type": "audio"}, {"file_type": "Bad Type!"}, "x", {}]}) == ["image", "audio"]
assert core.attachment_kinds({}) == [] and core.attachment_kinds({"attachments": "image"}) == [] and len(core.attachment_kinds({"attachments": [{"file_type": c} for c in "abcdefgh"]})) == 5
assert ho.decide("", [], list(ho.TRIGGERS), ["image"]) == "customer_media" and ho.decide("", [], list(ho.TRIGGERS), []) is None and ho.decide("", [], ["stuck"], ["image"]) is None
assert ho.decide("this is my receipt", [], list(ho.TRIGGERS), ["image"]) is None, "a photo with words is answered from the words"
assert ho.decide("", [{"c": "x", "b": "y", "h": 1}], list(ho.TRIGGERS), ["image"]) is None, "a hand-over is not repeated"
print("  ok  the attachment request is a multipart Create New Message with the same token; a customer's file is noticed by kind only, and only a file without words hands over")


# ---- the worker sends the text, then each item
class Fakes:
    def __init__(self, llm_text, files=None, media_items=(OFFER, PRICES, OFFICE), limits=None):
        self.store = api.MemoryStore()
        self.requests, self.answers, self.prompts = [], [], []
        self.llm_text = llm_text
        self.files = media.MemoryFiles()
        self.files.put(KEY_IMG, JPEG)
        self.files.put(KEY_PDF, PDF)
        for key, data in (files or {}).items():
            self.files.put(key, data)
        self.store.claim(reg.tenant_key("acme"), {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["shop"], "rev": 1, **({"limits": limits} if limits else {})})
        self.store.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1})
        self.store.claim(reg.version_key("shop", 1), {"agent_id": "shop", "tenant_id": "acme", "version": 1, "config": {**BASE_CONFIG, "media": list(media_items)}, "published_at": 1})
        self.runtime = rt.make_runtime(lambda t, c, q: {"hits": [HIT], "confident": True, "tokens": 5, "cost_micro": 1, "missing": []},
                                       lambda messages, max_tokens, **kw: (self.prompts.append(messages), {"text": self.llm_text, "model": "m", "tokens": 10, "cost_micro": 2})[1])
        secrets = api.Secrets(lambda name: json.dumps({"bot_secret": "s", "api_token": TOKEN, "account_id": 1}), api.credentials_of)
        self.deps = api.Deps(self.store, secrets, http=self.post, registry=reg.Registry(self.store, ttl=0), runtime=self.runtime, memory=mem.MemoryOnly(), files=self.files)

    def post(self, url, headers, body, timeout):
        self.requests.append((url, headers, body, timeout))
        answer = self.answers.pop(0) if self.answers else (200, b'{"id": 9001}')
        if isinstance(answer, Exception):
            raise answer
        return answer


def asked(text="where are you", attachments=()):
    return {"agent_id": "shop", "message_id": 501, "conversation_id": 12, "account_id": 1, "inbox_id": 3, "text": text, "channel": "whatsapp", "attachments": list(attachments)}


def sent_text(request):
    return json.loads(request[2])["content"]


f = Fakes("We are at Nehru Place.\nMEDIA: office_map, offer")
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["media"] == [["offer", "attached"], ["office_map", "link"]] and out["metrics"]["media_together"] == 1, out["metrics"]
assert len(f.requests) == 1, "the answer and the first file are ONE message: the customer gets both at once"
url, headers, body, timeout = f.requests[0]
assert headers["Content-Type"].startswith("multipart/form-data") and JPEG in body and timeout == api.MEDIA_TIMEOUT_SECONDS and b'filename="Diwali_offer.jpg"' in body
assert b'name="content"\r\n\r\nWe are at Nehru Place.\n\nOur office: https://maps.google.com/?q=office\r\n' in body and b"MEDIA" not in body, "the text is the caption, the place is added to it, the MEDIA line is never shown"
assert "media_items" not in out["metrics"] and "https://maps" not in json.dumps(out["metrics"]), "the stored metrics hold ids and outcomes, not addresses"

# the worker, when the agent route answered (the books are not sure, mode auto): the same combined message
f = Fakes('{"final": "We are at Nehru Place.\\nMEDIA: offer"}')
f.store.claim(reg.version_key("shop", 2), {"agent_id": "shop", "tenant_id": "acme", "version": 2, "config": {**BASE_CONFIG, "mode": "auto", "media": [OFFER]}, "published_at": 2})
f.store.put(reg.agent_key("shop"), {**f.store.get(reg.agent_key("shop")), "live_version": 2, "versions": 2})
f.runtime.search = lambda t, c, q: {"hits": [], "confident": False, "tokens": 5, "cost_micro": 1, "missing": []}
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["route"] == "agent" and out["metrics"]["media"] == [["offer", "attached"]] and len(f.requests) == 1, out["metrics"]
assert b'name="content"\r\n\r\nWe are at Nehru Place.\r\n' in f.requests[0][2] and b"MEDIA" not in f.requests[0][2]

f = Fakes("Where we are.\nMEDIA: office_map")
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["media"] == [["office_map", "link"]] and len(f.requests) == 1 and sent_text(f.requests[0]) == "Where we are.\n\nOur office: https://maps.google.com/?q=office", "links and places only: one text message"

f = Fakes("Here you go.\nMEDIA: price_list")
f.answers = [(500, b"{}"), (200, b'{"id": 1}'), (500, b"{}"), (200, b'{"id": 2}')]
out = api.answer(asked("send prices"), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["media"] == [["price_list", "link"]] and len(f.requests) == 4 and "media_together" not in out["metrics"]
assert sent_text(f.requests[1]) == "Here you go." and "files.example/" + KEY_PDF in sent_text(f.requests[3]), "Chatwoot refuses the combined message: the text first, then the file, then a short-lived link"

f = Fakes("Here you go.\nMEDIA: offer")
f.answers = [api.TimeoutFailure("timeout")]
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "failed" and out["reason"] == "timeout" and out["metrics"]["media"] == [["offer", "unknown"]] and len(f.requests) == 1, "after a timeout it may have arrived: nothing is sent twice"

api.MEDIA_CAPTION_CHARS = 10  # a text longer than a caption can be: the text first, as before
f = Fakes("Here you go.\nMEDIA: offer")
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["media"] == [["offer", "attached"]] and len(f.requests) == 2 and sent_text(f.requests[0]) == "Here you go." and "media_together" not in out["metrics"]
f = Fakes("Here you go.\nMEDIA: offer")
f.answers = [(200, b'{"id": 1}'), api.TimeoutFailure("timeout")]
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["media"] == [["offer", "unknown"]] and len(f.requests) == 2, "in the text-first way a timeout of the file is not repeated either"
api.MEDIA_CAPTION_CHARS = rt.platform_settings.value("chatwoot.mediaCaptionMaxChars")

f = Fakes("Here you go.\nMEDIA: offer", files={KEY_IMG: b"MZ a program renamed"})
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["media"] == [["offer", "failed"]] and len(f.requests) == 1 and sent_text(f.requests[0]) == "Here you go.", "a file that is not what its name says is never sent; the answer still arrives"

f = Fakes("Here you go.\nMEDIA: offer", media_items=({**OFFER, "key": KEY_OTHER},))
f.files.put(KEY_OTHER, JPEG)
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["media"] == [["offer", "failed"]] and len(f.requests) == 1, "another business's file is never read or sent, even if a version names it"

f = Fakes("Here you go.\nMEDIA: offer")
f.deps.files = None
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["media"] == [["offer", "failed"]] and len(f.requests) == 1, "no file store: the text still arrives"

f = Fakes("Both.\nMEDIA: offer, price_list")
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["media"] == [["offer", "attached"], ["price_list", "attached"]] and len(f.requests) == 2 and b'name="content"\r\n\r\nBoth.' in f.requests[0][2], "a second file follows the first message"

f = Fakes("We are in Delhi.")
out = api.answer(asked(), f.deps, NOW)
assert out["status"] == "replied" and "media" not in out["metrics"] and len(f.requests) == 1, "no MEDIA line, no media"

f = Fakes("unused")
out = api.answer(asked("", ["image"]), f.deps, NOW)
assert out["status"] == "replied" and out["metrics"]["handover"] == "customer_media" and len(f.requests) == 3, "a photo without words: the sentence, a private note and the status open"
assert json.loads(f.requests[1][2])["private"] is True and "photo, voice note, file or location" in sent_text(f.requests[1]) and f.requests[2][0].endswith("/toggle_status")
assert api.context_of({"attachments": ["image", "Bad!", 5], "channel": "web_widget"})["attachments"] == ["image"] and api.context_of({})["attachments"] == []
assert not any("https://maps" in line or KEY_IMG in line for line in LOGS), "addresses and file names never reach the log"

# ---- the same file is not sent again in one conversation (plan MEDIA-NO-REPEAT-PLAN)
def reply_to(f, text, at):
    f.requests.clear()
    f.prompts.clear()
    return api.answer(asked(text), f.deps, at)


def system_of(f):
    return f.prompts[-1][0]["content"]


f = Fakes("Here is the offer.\nMEDIA: offer")
one = reply_to(f, "offer dikhao", NOW)
assert one["metrics"]["media"] == [["offer", "attached"]] and "<already_sent>" not in system_of(f) and "[offer] Diwali offer:" in system_of(f)
assert f.deps.memory.items["mem#shop#12"]["sent"] == {"shop:offer": NOW}, "what really reached the customer is remembered, with the time"
two = reply_to(f, "offer kya hai", NOW + 60)
assert "media" not in two["metrics"] and two["metrics"]["media_skipped"] == ["offer"] and len(f.requests) == 1 and b"MEDIA" not in f.requests[0][2], "the model asked for it again: the code does not send it"
assert "<already_sent>\n[offer] Diwali offer (sent just now)\n</already_sent>" in system_of(f) and "[offer] Diwali offer:" not in system_of(f) and "[price_list]" in system_of(f), "the model is told, and cannot choose it"
assert "please see the file sent above" in system_of(f)
assert reply_to(f, "offer kya hai", NOW + 4000)["metrics"]["media_skipped"] == ["offer"] and "sent 1 hour ago" in system_of(f), "the time is worked out in code, in words"
for again in ("offer ka photo dobara bhejo", "send the offer again", "फिर से भेजिए offer"):
    three = reply_to(f, again, NOW + 5000)
    assert three["metrics"]["media"] == [["offer", "attached"]] and "<already_sent>" not in system_of(f) and "media_skipped" not in three["metrics"], again
f.llm_text = "Prices here.\nMEDIA: price_list"
assert reply_to(f, "price list", NOW + 6000)["metrics"]["media"] == [["price_list", "attached"]], "another file is still sent"
f.llm_text = "Here is the offer.\nMEDIA: offer"
assert reply_to(f, "offer?", NOW + 6100)["metrics"]["media_skipped"] == ["offer"], "an earlier file is still counted after a newer one"
late = reply_to(f, "offer?", NOW + media.NO_REPEAT_SECONDS + 7000)
assert late["metrics"]["media"] == [["offer", "attached"]], "after the memory time it is a new conversation: the file may be sent again"

f = Fakes("Here is the offer.\nMEDIA: offer", files={KEY_IMG: b"MZ a program renamed"})
assert reply_to(f, "offer", NOW)["metrics"]["media"] == [["offer", "failed"]] and not f.deps.memory.items["mem#shop#12"].get("sent")
assert reply_to(f, "offer", NOW + 30)["metrics"]["media"] == [["offer", "failed"]], "a file that did not reach the customer is tried again, not counted as sent"

f = Fakes("Where we are.\nMEDIA: office_map")
assert reply_to(f, "address", NOW)["metrics"]["media"] == [["office_map", "link"]]
assert reply_to(f, "address", NOW + 30)["metrics"]["media_skipped"] == ["office_map"] and sent_text(f.requests[0]) == "Where we are.", "a place or link is not repeated either"

mem.HOURS_SECONDS, saved_hours = 0, mem.HOURS_SECONDS
f = Fakes("Here is the offer.\nMEDIA: offer")
reply_to(f, "offer", NOW)
assert reply_to(f, "offer", NOW + 30)["metrics"]["media"] == [["offer", "attached"]], "with memory switched off nothing is remembered: the old behaviour"
mem.HOURS_SECONDS = saved_hours

# two departments of one number can both have an item called offer
assert media.split_pool([OFFER, PRICES], "library", {"digital:offer": 1}, "offer") == ([OFFER, PRICES], []) and media.split_pool([OFFER, PRICES], "digital", {"digital:offer": 1}, "offer") == ([PRICES], [OFFER])
assert media.split_pool([OFFER], "digital", {"digital:offer": 1}, "offer dobara") == ([OFFER], []) and media.split_pool([OFFER], None, {"x:offer": 1}, "offer") == ([OFFER], [])
assert media.mentioned("Here.\nMEDIA: offer, ghost, offer", [OFFER, PRICES]) == ["offer"]

# the memory item keeps what was sent when a turn is added, drops bad keys, and expires with the conversation
m = mem.MemoryOnly()
mem.note_sent(m, "shop", 7, ["shop:offer", "BAD KEY", 5], NOW)
mem.remember(m, "shop", 7, "hi", "hello", False, NOW + 5)
assert m.items["mem#shop#7"]["sent"] == {"shop:offer": NOW} and mem.load_sent(m, "shop", 7, NOW + 10, 3600) == {"shop:offer": NOW}
assert mem.load_sent(m, "shop", 7, NOW + 3601, 3600) == {} and mem.load_sent(m, "shop", 7, NOW + mem.HOURS_SECONDS + 10, 10 ** 9) == {} and mem.load_sent(m, "shop", 8, NOW, 3600) == {}
assert mem.clean([{"c": "a", "b": "b", "m": ["shop:offer", "x y", 3]}, {"c": "a", "b": "b", "m": "no"}])[0]["m"] == ["shop:offer"] and "m" not in mem.clean([{"c": "a", "b": "b", "m": ["x y"]}])[0]
assert mem.sent_from_history([{"c": "a", "b": "b", "m": ["shop:offer"], "t": 5}, {"c": "a", "b": "b"}]) == {"shop:offer": 5}

# Studio's test chat: the earlier turns say what was sent, and the result says what the next answer would send or skip
f = Fakes("Here is the offer.\nMEDIA: offer")
event = {"kind": "test", "tenant_id": "acme", "agent_id": "shop", "text": "offer dikhao", "version": 1, "history": []}
first = api.test(event, f.deps, NOW)["result"]
assert first["media"] == [{"id": "offer", "name": "Diwali offer", "kind": "image", "sent_key": "shop:offer", "key": KEY_IMG, "size": len(JPEG)}] and "media_skipped" not in first, first
second = api.test({**event, "history": [{"c": "offer dikhao", "b": first["text"], "m": [first["media"][0]["sent_key"]]}]}, f.deps, NOW)["result"]
assert second["media"] == [] and [m["id"] for m in second["media_skipped"]] == ["offer"], second
assert api.test({**event, "text": "offer phir se dikhao", "history": [{"c": "a", "b": "b", "m": ["shop:offer"]}]}, f.deps, NOW)["result"]["media"][0]["id"] == "offer", "the customer asks again: it is sent again"
assert api.test({**event, "history": [{"c": "a", "b": "b", "m": ["other:offer"]}]}, f.deps, NOW)["result"]["media"][0]["id"] == "offer", "another agent's file of the same name does not count"

# a trace says how many were skipped
spans = ctrace.build_spans({"text": "x"}, {"status": "replied", "metrics": two["metrics"]}, {"text": "x"}, 0)
assert [s for s in spans if s[0] == "media"][0][4] == {"count": 0, "together": False, "skipped": 1}
print("  ok  a photo, file, link or place is sent once in a conversation: the model is told and cannot choose it, the code drops it if it does, 'again' in Hindi, Hinglish or English sends it again, a failed one is not counted, memory off keeps the old behaviour, a test chat shows the same")
print("  ok  the answer and the first file go as ONE message (the text is the caption, places and links are added to it); Chatwoot refusing it falls back to text first; a timeout is not repeated; nothing that is not a real file is sent; a customer's photo goes to a person")

# ---- a dry run says what it would send
f = Fakes("We are in Delhi.\nMEDIA: offer")
clean = rt.clean_config({**BASE_CONFIG, "media": [OFFER]})
turn = api.dry_turn(clean, "show offer", [], {"channel": "whatsapp", "inbox_id": 3, "attachments": []}, "acme", f.deps, "usage#acme#x", NOW)
assert turn["media"] == [{"id": "offer", "name": "Diwali offer", "kind": "image", "key": OFFER["key"], "size": OFFER["size"]}] and turn["text"] == "We are in Delhi." and f.requests == [], "a test sends nothing to Chatwoot"
none = api.dry_turn(clean, "hi", [], {"channel": "whatsapp", "inbox_id": 3, "attachments": []}, "acme", Fakes("Hello there.").deps, "usage#acme#x", NOW)
assert none["media"] == []
check = suite.clean_case({"id": "office", "turns": ["where are you"], "checks": {"media_ids": ["offer"]}}, 1)
assert check["checks"] == {"media_ids": ["offer"]} and suite.evaluate(check, turn, clean) == [] and suite.evaluate(check, none, clean)[0]["check"] == "media_ids"
quiet = suite.clean_case({"id": "no-media", "turns": ["hi"], "checks": {"no_media": True}}, 1)
assert suite.evaluate(quiet, none, clean) == [] and suite.evaluate(quiet, turn, clean)[0]["check"] == "no_media"
for bad in ({"media_ids": []}, {"media_ids": ["Bad Id"]}, {"no_media": False}):
    try:
        suite.clean_case({"id": "x", "turns": ["hi"], "checks": bad}, 1)
        raise AssertionError(bad)
    except suite.Invalid:
        pass
print("  ok  a dry run lists the media it would send and sends none; the suite checks media_ids and no_media")

# ---- per-reply limit of a business
f = Fakes("We are at Nehru Place.\nMEDIA: office_map, offer", limits={"media_per_reply": 1})
out = api.answer(asked(), f.deps, NOW)
assert out["metrics"]["media"] == [["office_map", "link"]] and len(f.requests) == 1, "a business limited to one media item per reply gets one, in the order the model chose"
assert "at most 1," in rt.build_messages(rt.clean_config({**BASE_CONFIG, "media": [OFFER]}), "x", [HIT], None, {"media_per_reply": 1})[0][0]["content"]
print("  ok  the business's own limit of media per reply reaches the prompt and the sending")

# ---- limits of a business
base = media.limits_of({})
assert base["media_items"] == media.MAX_ITEMS and base["total_mb"] == media.TOTAL_MB and base["image_kb"] * 1024 == media.IMAGE_MAX_BYTES
assert media.limits_of({"limits": {"media_items": 5, "total_mb": 10 ** 9, "image_kb": 0, "video_kb": "big"}}) == {**base, "media_items": 5, "total_mb": media.ceilings()["total_mb"]}, "own where valid, never above the ceiling, else the default"
assert media.clean_limits({"media_items": 5}) == {"media_items": 5}
for bad in ({"nope": 1}, {"media_items": 0}, {"media_items": 10 ** 6}, {"media_items": "5"}, {"media_items": True}, "x"):
    try:
        media.clean_limits(bad)
        raise AssertionError(bad)
    except media.Invalid:
        pass
print("  ok  a business's limits: its own where set, the platform's otherwise, never above the ceiling; bad values refused")

# ---- Studio: an upload form, the ledger, a published version
store = api.MemoryStore()
tenant = {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["shop"], "rev": 1}
store.claim(reg.tenant_key("acme"), tenant)
store.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 0, "versions": 0, "rev": 1})
files = media.MemoryFiles()


def upload(name="Offer.JPG", size=1000, tenant=tenant, agent="shop"):
    return admin.route(store, tenant, "POST", f"/admin/agents/{agent}/media/upload-url", {"body": json.dumps({"filename": name, "size": size})}, NOW, files=files)


def refused(call):
    try:
        call()
    except reg.Invalid as error:
        return str(error)
    raise AssertionError("must be refused")


def publish(number, items, at=NOW, target=store, who=tenant):
    return admin.route(target, who, "PUT", f"/admin/agents/shop/versions/{number}", {"body": json.dumps({"config": {**BASE_CONFIG, "media": items}})}, at, files=files)


status, form = upload()
assert status == 200 and form["kind"] == "image" and form["mime"] == "image/jpeg" and form["key"].startswith("chatwoot-media/acme/shop/") and form["key"].endswith(".jpg")
assert form["upload"]["fields"]["key"] == form["key"] and form["upload"]["max_bytes"] == 1000 and form["upload"]["expires_in"] == media.UPLOAD_SECONDS
assert media.usage(store, "acme") == (1, 1000) and store.get("media#acme")["files"][form["key"]]["state"] == "pending", "the file counts from the moment the form is given"
assert upload(agent="ghost", size=5)[0] == 404 and admin.route(store, {**tenant, "tenant_id": "other"}, "POST", "/admin/agents/shop/media/upload-url", {"body": json.dumps({"filename": "a.jpg", "size": 5})}, NOW, files=files)[0] == 404
assert admin.route(store, tenant, "GET", "/admin/agents/shop/media/upload-url", {}, NOW, files=files)[0] == 405
for body in ({"filename": "run.exe", "size": 10}, {"filename": "noext", "size": 10}, {"filename": "a.jpg", "size": media.IMAGE_MAX_BYTES + 1}, {"filename": "a.jpg", "size": 0}, {"filename": "a.jpg"}, {"filename": "a.jpg", "size": 5, "x": 1}):
    refused(lambda body=body: admin.route(store, tenant, "POST", "/admin/agents/shop/media/upload-url", {"body": json.dumps(body)}, NOW, files=files))
assert media.usage(store, "acme") == (1, 1000), "a refused request counts nothing"
mine = {**OFFER, "key": form["key"], "size": len(JPEG)}
files.put(form["key"], JPEG)
status, version = publish(1, [mine, OFFICE])
assert status == 201 and version["version"] == 1 and store.get("media#acme")["files"][form["key"]]["state"] == "kept"
for bad_items in ([{**OFFER, "key": KEY_PDF}], [{**OFFER, "key": "chatwoot-media/acme/shop/" + "f" * 32 + ".jpg"}], [{**OFFER, "key": KEY_OTHER}]):
    refused(lambda items=bad_items: publish(2, items))
status, second = upload("Other.png", 2000)
assert "was not uploaded" in refused(lambda: publish(2, [{**OFFER, "key": second["key"], "size": 2000}])), "a form was given but the file never arrived"
print("  ok  Studio gets an upload form only for an allowed type and size, the file counts at once, and a version needs files that were uploaded for this agent, exist, and fit the type")

# ---- Studio's test chat: view and download a file the agent would send
def owner_link(body, agent="shop", who=tenant, method="POST"):
    return admin.route(store, who, method, f"/admin/agents/{agent}/media/link", {"body": json.dumps(body)}, NOW, files=files)


status, got = owner_link({"key": form["key"], "name": "Diwali offer!"})
assert status == 200 and got["kind"] == "image" and got["mime"] == "image/jpeg" and got["size"] == len(JPEG) and got["name"] == "Diwali_offer.jpg", got
assert got["expires_in"] == media.VIEW_SECONDS and "disposition=inline" in got["view_url"] and "disposition=attachment" in got["download_url"] and got["view_url"] != got["download_url"]
assert owner_link({"key": form["key"]})[1]["name"] == "file.jpg", "without a name the browser is offered a plain one"
assert owner_link({"key": form["key"], "name": "../../etc/passwd\r\nX: y"})[1]["name"] == "etc_passwd_X_y.jpg", "the offered name can never carry a path or a header line"
assert owner_link({"key": form["key"]}, agent="ghost")[0] == 404 and owner_link({"key": form["key"]}, who={**tenant, "tenant_id": "other"})[0] == 404 and owner_link({}, method="GET")[0] == 405
for bad in ({}, {"key": 5}, {"key": "chatwoot-media/other/shop/" + "a" * 32 + ".jpg"}, {"key": "chatwoot-media/acme/shop/../../x.jpg"}, {"key": "chatwoot-media/acme/shop/" + "b" * 32 + ".jpg"}, {"key": form["key"], "extra": 1}):
    refused(lambda bad=bad: owner_link(bad))
files.delete(form["key"])
assert "no longer stored" in refused(lambda: owner_link({"key": form["key"]})), "a file that is gone is said to be gone"
files.put(form["key"], JPEG)
described = media.describe([{**OFFER, "key": form["key"], "size": len(JPEG)}, OFFICE])
assert described[0] == {"id": OFFER["id"], "name": OFFER["name"], "kind": "image", "key": form["key"], "size": len(JPEG)} and described[1]["url"] == OFFICE["url"] and "key" not in described[1]
fake = type("S3", (), {"generate_presigned_url": lambda self, op, Params, ExpiresIn: (op, Params, ExpiresIn)})()
signed = media.S3Files(bucket="b", client=fake).link(form["key"], 300, filename="a.jpg", mime="image/jpeg", download=True)
assert signed[1]["ResponseContentDisposition"] == 'attachment; filename="a.jpg"' and signed[1]["ResponseContentType"] == "image/jpeg" and signed[2] == 300
assert "ResponseContentDisposition" not in media.S3Files(bucket="b", client=fake).link(form["key"], 300)[1], "a plain link (the customer's fallback) is unchanged"
print("  ok  the owner can get a short view and download link for a file of this business only: made-up, foreign, deleted keys refused, the offered name is safe, nothing is changed")

# ---- over the business's total
small = {**tenant, "limits": {"total_files": 2, "total_mb": 1, "image_kb": 600, "media_items": 1}}
store2 = api.MemoryStore()
store2.claim(reg.tenant_key("acme"), small)
store2.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 0, "versions": 0, "rev": 1})


def upload2(size, name="a.jpg"):
    return admin.route(store2, small, "POST", "/admin/agents/shop/media/upload-url", {"body": json.dumps({"filename": name, "size": size})}, NOW, files=files)


assert "at most 600 KB" in refused(lambda: upload2(700 * 1024)), "the kind's size for this business"
assert upload2(600 * 1024)[0] == 200 and "at most 1 MB" in refused(lambda: upload2(600 * 1024)), "the business's total space, before the second file arrives"
assert upload2(1000)[0] == 200 and "at most 2 media files" in refused(lambda: upload2(10)), "the business's total number of files"
two = [{**OFFICE, "id": "one"}, {**OFFICE, "id": "two"}]
assert "at most 1 items" in refused(lambda: publish(1, two, target=store2, who=small)), "items in one version"
print("  ok  a business over its own limits is refused in plain words: file size, total space, total files, items in a version")

# ---- retiring a version
status, v2 = publish(2, [OFFICE])
assert status == 201
assert admin.route(store, tenant, "POST", "/admin/agents/shop/live", {"body": json.dumps({"version": 2})}, NOW)[0] == 200
assert admin.route(store, tenant, "DELETE", "/admin/agents/shop/versions/2", {}, NOW)[1]["error"] == "version_live"
assert admin.route(store, tenant, "DELETE", "/admin/agents/shop/versions/9", {}, NOW)[0] == 404 and admin.route(store, {**tenant, "tenant_id": "other"}, "DELETE", "/admin/agents/shop/versions/1", {}, NOW)[0] == 404
status, gone = admin.route(store, tenant, "DELETE", "/admin/agents/shop/versions/1", {}, NOW)
assert status == 200 and gone == {"retired": 1, "left": 1} and admin.route(store, tenant, "GET", "/admin/agents/shop/versions/1", {}, NOW)[0] == 404
assert admin.route(store, tenant, "DELETE", "/admin/agents/shop/versions/1", {}, NOW)[0] == 404, "a retired version is gone"
assert admin.route(store, tenant, "POST", "/admin/agents/shop/live", {"body": json.dumps({"version": 1})}, NOW)[0] == 404, "and cannot be made live"
assert admin.route(store, tenant, "PUT", "/admin/agents/shop/versions/1", {"body": json.dumps({"config": {**BASE_CONFIG}})}, NOW)[0] == 409, "its number is not used again"
assert admin.route(store, tenant, "DELETE", "/admin/agents/shop/versions/2", {}, NOW)[0] == 409
print("  ok  a version can be retired, but not the live one, not an unknown one, not another business's, and its number is never reused")

# ---- the janitor
import chatwoot_janitor as janitor  # noqa: E402

HOUR = 3600
later = NOW + 25 * HOUR
other_key = "chatwoot-media/acme/shop/" + "9" * 32 + ".jpg"
files.put(other_key, JPEG)
media.change_ledger(store, "acme", lambda f: f.update({other_key: {"agent": "shop", "kind": "image", "size": 5, "state": "pending", "at": NOW}}), NOW)
files.put(second["key"], b"x")
result = janitor.handler(None, None, now=NOW + HOUR, store=store, files=files)
assert result == {"removed": 0, "skipped": 0} and other_key in files.objects, "nothing is touched within the first day"
result = janitor.handler(None, None, now=later, store=store, files=files)
assert result["removed"] == 3, result
assert store.get("media#acme")["files"] == {} and form["key"] not in files.objects and other_key not in files.objects and second["key"] not in files.objects, "unused uploads of a day ago and the retired version's photo leave the ledger and S3"
assert media.usage(store, "acme") == (0, 0), "and stop counting against the business"
status, kform = upload()
files.put(kform["key"], JPEG)
assert publish(3, [{**OFFER, "key": kform["key"], "size": len(JPEG)}], at=NOW + 30 * HOUR)[0] == 201
result = janitor.handler(None, None, now=NOW + 60 * HOUR, store=store, files=files)
assert result["removed"] == 0 and kform["key"] in files.objects and store.get("media#acme")["files"][kform["key"]]["state"] == "kept", "a file a version lists stays for ever"


class Broken(api.MemoryStore):
    def get(self, key):
        if key.startswith("agent#"):
            raise RuntimeError("table down")
        return super().get(key)


broken = Broken()
broken.items = store.items
seven = "chatwoot-media/acme/shop/" + "7" * 32 + ".jpg"
files.put(seven, JPEG)
media.change_ledger(store, "acme", lambda f: f.update({seven: {"agent": "shop", "kind": "image", "size": 5, "state": "pending", "at": 1}}), NOW)
result = janitor.handler(None, None, now=NOW + 90 * HOUR, store=broken, files=files)
assert result == {"removed": 0, "skipped": 1} and seven in files.objects, "when a business cannot be read the janitor deletes nothing"
print("  ok  the janitor removes what no version lists (after a day, or once the version is retired), keeps what one lists, and deletes nothing when it cannot read")

# ---- the teacher's command
sys.path.insert(0, os.path.join(root, "tools"))
import chatwoot_ctl as ctl  # noqa: E402

shown = []
cstore = api.MemoryStore()
cstore.claim(reg.tenant_key("acme"), {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": [], "rev": 1})
assert ctl.main(["set-limits", "acme", "media_items=7", "total_mb=50"], store=cstore, out=shown.append, now=NOW) == 0
assert cstore.get("tenant#acme")["limits"] == {"media_items": 7, "total_mb": 50} and any("media_items = 7  (own)" in line for line in shown) and any("image_kb" in line and "(own)" not in line for line in shown)
assert ctl.main(["set-limits", "acme", "total_mb=60"], store=cstore, out=shown.append, now=NOW) == 0 and cstore.get("tenant#acme")["limits"] == {"media_items": 7, "total_mb": 60}, "pairs are added to the business's own limits"
assert ctl.main(["set-limits", "acme"], store=cstore, out=shown.append, now=NOW) == 0 and cstore.get("tenant#acme")["rev"] == 3, "no pairs only shows"
assert ctl.main(["set-limits", "acme", "media_items=0"], store=cstore, out=shown.append, now=NOW) == 2 and ctl.main(["set-limits", "acme", "x=1"], store=cstore, out=shown.append, now=NOW) == 2 and ctl.main(["set-limits", "ghost", "total_mb=1"], store=cstore, out=shown.append, now=NOW) == 1
assert ctl.main(["set-limits", "acme", "--clear"], store=cstore, out=shown.append, now=NOW) == 0 and "limits" not in cstore.get("tenant#acme")
print("  ok  the teacher sets, adds, shows and clears a business's media limits")

# ---- Phase B: project-level shared Media library (/admin/media*)
lstore = api.MemoryStore()
lfiles = media.MemoryFiles()
ltenant = {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["alpha", "beta"], "rev": 1}
lother = {"tenant_id": "other", "enabled": True, "key_hash": "y", "agents": ["gamma"], "rev": 1}
lstore.claim(reg.tenant_key("acme"), ltenant)
lstore.claim(reg.tenant_key("other"), lother)
lstore.claim(reg.agent_key("alpha"), {"agent_id": "alpha", "tenant_id": "acme", "account_id": 1, "inbox_ids": [], "enabled": True, "versions": 0, "live_version": 0, "rev": 1})
lstore.claim(reg.agent_key("beta"), {"agent_id": "beta", "tenant_id": "acme", "account_id": 1, "inbox_ids": [], "enabled": True, "versions": 0, "live_version": 0, "rev": 1})

st, lib0 = admin.route(lstore, ltenant, "GET", "/admin/media", {}, NOW, files=lfiles)
assert st == 200 and lib0["items"] == [] and lib0["rev"] == 0 and lib0["usage"]["max_library_items"] == media.MAX_LIBRARY_ITEMS
st, lform = admin.route(lstore, ltenant, "POST", "/admin/media/upload-url", {"body": json.dumps({"filename": "brochure.jpg", "size": len(JPEG)})}, NOW, files=lfiles)
assert st == 200 and lform["key"].startswith("chatwoot-media/acme/_library/")
lfiles.put(lform["key"], JPEG)
shared_item = {"id": "brochure", "name": "Course brochure", "kind": "image", "description": "Latest course flyer", "folder": "Admissions", "key": lform["key"], "size": len(JPEG)}
link_item = {"id": "campus_map", "name": "Campus map", "kind": "location", "description": "Location pin", "folder": "Location", "url": "https://maps.google.com/?q=campus"}
st, lib1 = admin.route(lstore, ltenant, "PUT", "/admin/media", {"body": json.dumps({"items": [shared_item, link_item], "expected_rev": 0})}, NOW, files=lfiles)
assert st == 200 and lib1["rev"] == 1 and len(lib1["items"]) == 2 and lib1["items"][0]["folder"] == "Admissions"
assert admin.route(lstore, ltenant, "PUT", "/admin/media", {"body": json.dumps({"items": [], "expected_rev": 0})}, NOW, files=lfiles)[0] == 409, "stale expected_rev returns 409 conflict"
st, llink = admin.route(lstore, ltenant, "POST", "/admin/media/link", {"body": json.dumps({"key": lform["key"], "name": "Brochure"})}, NOW, files=lfiles)
assert st == 200 and llink["kind"] == "image" and "Course" not in llink["view_url"]
try:
    admin.route(lstore, lother, "POST", "/admin/media/link", {"body": json.dumps({"key": lform["key"], "name": "Steal"})}, NOW, files=lfiles)
    raise AssertionError("another tenant's link must fail")
except reg.Invalid:
    pass

# Publishing a shared library file on multiple agents works and janitor preserves library files even before publish, and after edit
lib_pub_item = {"id": "brochure", "name": "Course brochure", "kind": "image", "description": "Latest course flyer", "key": lform["key"], "size": len(JPEG)}
st, pub_a = admin.route(lstore, ltenant, "PUT", "/admin/agents/alpha/versions/1", {"body": json.dumps({"config": {**BASE_CONFIG, "media": [lib_pub_item]}})}, NOW, files=lfiles)
assert st == 201, pub_a
st, pub_b = admin.route(lstore, ltenant, "PUT", "/admin/agents/beta/versions/1", {"body": json.dumps({"config": {**BASE_CONFIG, "media": [{**lib_pub_item, "description": "Custom beta text"}]}})}, NOW, files=lfiles)
assert st == 201, pub_b
st, used = admin.route(lstore, ltenant, "GET", "/admin/media/used-by", {}, NOW, files=lfiles)
assert st == 200 and [u["name"] for u in used["used_by"]["brochure"]] == ["alpha", "beta"]
assert used["used_by"]["brochure"][0]["in_sync"] is True and used["used_by"]["brochure"][1]["in_sync"] is False

# An unused pending upload in _library expires after 25h, while kept library items stay even if not on any agent
abandoned = "chatwoot-media/acme/_library/" + "8" * 32 + ".jpg"
lfiles.put(abandoned, JPEG)
media.change_ledger(lstore, "acme", lambda f: f.update({abandoned: {"agent": "_library", "kind": "image", "size": len(JPEG), "state": "pending", "at": NOW - 30 * HOUR}}), NOW)
assert janitor.handler(None, None, now=NOW, store=lstore, files=lfiles)["removed"] == 1
assert abandoned not in lfiles.objects and lform["key"] in lfiles.objects

# Describe endpoint for library file works without naming an agent
st, desc = admin.route(lstore, ltenant, "POST", "/admin/media/describe", {"body": json.dumps({"key": lform["key"], "language": "hinglish"})}, NOW, files=lfiles, invoke=lambda p: {"result": {"description": f"AI caption ({p.get('language')})", "spent_micro": 42}})
assert st == 200 and desc["description"] == "AI caption (hinglish)"

print("  ok  Phase B project-level shared Media library: _library upload/link/describe, folders, conflict check, multi-agent publish, janitor, and used-by")

print("test_chatwoot_media.py: the media library: send photos, videos, files and links, never read them")
