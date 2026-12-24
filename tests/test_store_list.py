"""The project tag and the store list (lambda/store_list.py, docs/STORE_LIST.md): every project starts as a test and hidden, only the owner changes it,
a client needs the business's agreement, the public list holds the card's fields and nothing else, and a project leaves it by itself when its site does."""
import contextlib
import io
import json
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", STAFF_ENABLED="true")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import portal  # noqa: E402
import staff  # noqa: E402
import store_list  # noqa: E402

now = int(time.time())
AT = chr(64)  # no address is written out in the repository (tests/test_template_ops.py)
HELPER = f"helper{AT}example.org"
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"3" * 32)})
portal.db().put({"pk": "staff#" + HELPER, "email": HELPER, "role": "admin", "added_at": now})
logs = io.StringIO()


def call(method, path, body=None, session=None, at=now):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    with contextlib.redirect_stdout(logs):
        out = portal.handle(event, site_url, now=at)
    return out["statusCode"], json.loads(out["body"]), out["headers"]


owner = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]
admin = portal.sign_session("admin", HELPER, 3600, now)
assert staff.enabled()


def make(slug, person, published=True):
    made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": person, "slug": slug}, owner)[1]
    if published:
        portal.db().update(f"tok#{made['item']['id']}", {"last_deploy_at": now})
    return made["item"]["id"], made["token"]


def put(pid, body, session=owner, at=now):
    code, data, _ = call("POST", f"/api/admin/tokens/{pid}/store", body, session, at)
    return code, data


def public(at=now):
    store_list._cache.update(at=0.0, data=None)  # another copy of the function, with nothing in memory
    code, data, headers = call("GET", "/api/store-list", at=at)
    assert code == 200, data
    return data


EMPTY = {"format": 1, "items": [], "clients": []}
flat, flat_token = make("flat-demo", "Asha Private")
shop, shop_token = make("shop1", "Bilal Private")
new, _ = make("not-yet", "Chitra Private", published=False)

# ---- 1. a project starts as a test and hidden, and the list is empty ----
first = {t["id"]: t for t in call("GET", "/api/admin/tokens", session=owner)[1]["tokens"]}[flat]["store"]
assert first == {"tag": "test", "show": False, "agreed": False, "card": {}, "blocked": "Tag it Template or Client first.", "listed": False}, first
assert public() == EMPTY
assert portal.db().get(store_list.INDEX) is None  # nothing was written for anybody

# ---- 2. only the owner changes it; a user's own session never sees it ----
assert call("POST", f"/api/admin/tokens/{flat}/store", {"tag": "template"})[0] == 401
code, data = put(flat, {"tag": "template"}, admin)
assert (code, data["error"]) == (403, "Only the owner can do this."), (code, data)
assert "store" in call("GET", "/api/admin/tokens", session=admin)[1]["tokens"][0]  # an admin may read the tag
user = call("POST", "/api/student/login", {"token": flat_token})[1]["session"]
assert "store" not in call("GET", "/api/student/me", session=user)[1]["token"]
assert call("POST", f"/api/admin/tokens/{flat}/store", {"tag": "template"}, user)[0] == 401

# ---- 3. a template: the card must be complete before it shows ----
card = {"name": " Property  listing site ", "name_hi": "प्रॉपर्टी साइट", "category": "Real estate", "line": "List flats and get visits", "languages": ["English", "Hindi"],
        "features": ["Search", "Shortlist"], "features_hi": ["खोज", "पसंद"], "picture": "real-estate.svg", "order": 3}
code, data = put(flat, {"tag": "template"})
assert code == 200 and data["token"]["store"]["tag"] == "template" and not data["token"]["store"]["show"]
code, data = put(flat, {"show": True})
assert code == 409 and "a name, a business category, one line about it" in data["error"], data
assert public() == EMPTY
code, data = put(flat, {"card": card, "show": True})
assert code == 200 and data["token"]["store"]["listed"], data
assert public() == {"format": 1, "clients": [], "items": [{
    "id": "flat-demo", "type": "website", "name": {"en": "Property listing site", "hi": "प्रॉपर्टी साइट"}, "category": "Real estate",
    "line": {"en": "List flats and get visits", "hi": "List flats and get visits"}, "languages": ["English", "Hindi"],
    "features": {"en": ["Search", "Shortlist"], "hi": ["खोज", "पसंद"]}, "demo": "https://flat-demo.example.com/", "picture": "real-estate.svg", "pairs": [], "order": 3}]}
assert call("GET", "/api/store-list")[2]["cache-control"] == "public, max-age=60"

# ---- 4. a client: named only after the agreement, and hidden the moment it is withdrawn ----
work = {"name": "Sharma Stores", "category": "Shop", "line": "A shop site with a chat bot", "kind": "website and bot", "features": ["Catalogue"]}
code, data = put(shop, {"tag": "client", "card": work, "show": True})
assert code == 409 and "agreed to be shown" in data["error"], data
assert portal.db().get(f"tok#{shop}").get("store") is None  # a refused change saves nothing
assert "Sharma" not in json.dumps(public())
assert put(shop, {"tag": "client", "card": work, "agreed": True, "show": True})[0] == 200
assert public()["clients"] == [{"name": "Sharma Stores", "own": False, "category": "Shop", "made": "website and bot", "line": {"en": work["line"], "hi": work["line"]},
                                "delivered": {"en": ["Catalogue"], "hi": ["Catalogue"]}, "link": "https://shop1.example.com/", "picture": "", "order": 0}]
code, data = put(shop, {"agreed": False})
assert code == 200 and not data["token"]["store"]["show"] and public()["clients"] == []
assert put(shop, {"agreed": True})[1]["token"]["store"]["show"] is False  # agreeing again does not show it by itself
assert put(shop, {"show": True})[0] == 200

# ---- 4b. internal: our own project, never on the store
code, data = put(shop, {"tag": "internal"})
assert code == 200 and data["token"]["store"]["tag"] == "internal" and not data["token"]["store"]["show"], data
assert put(shop, {"show": True})[0] == 409
assert put(shop, {"tag": "client", "card": work, "agreed": True, "show": True})[0] == 200  # back to where section 5 starts

# ---- 5. a new tag always hides, and asks for the agreement again ----
code, data = put(shop, {"tag": "test"})
assert data["token"]["store"]["show"] is False and public()["clients"] == [] and len(public()["items"]) == 1
code, data = put(shop, {"tag": "client"})
assert (data["token"]["store"]["show"], data["token"]["store"]["agreed"]) == (False, False) and data["token"]["store"]["card"]["name"] == "Sharma Stores"
assert put(shop, {"agreed": True, "show": True})[0] == 200

# ---- 6. only the store's fields leave: no token, id, person, e-mail address or date ----
text = json.dumps(public(), ensure_ascii=False)
for secret in ("Private", flat, shop, flat_token, shop_token, flat_token[-4:], HELPER, "teacher", "expires", "agreed", "hint"):
    assert secret not in text, f"{secret} is in the public list"
for words in ("Call 98765 43210", f"write to me{AT}shop.example", "see https://evil.example", "mds_abc"):
    code, data = put(flat, {"card": {**card, "line": words}})
    assert code == 400 and "public on the store" in data["error"], (words, code, data)
assert public()["items"][0]["line"]["en"] == card["line"]

# ---- 7. a project leaves by itself while its site is away, and comes back with it ----
assert put(new, {"tag": "template", "card": card})[1]["token"]["store"]["blocked"] == "Publish the site first."
assert put(new, {"show": True})[0] == 409
portal.db().update(f"tok#{flat}", {"archived": True})
assert public()["items"] == []
assert put(flat, {"card": {**card, "order": 1}})[1]["token"]["store"]["show"] is True  # the tick stays while the site is offline
portal.db().update(f"tok#{flat}", {"archived": False})
assert public()["items"][0]["order"] == 1
assert public(at=now + 31 * portal.DAY)["items"] and not public(at=now + 40 * portal.DAY)["items"]  # in the grace days, then offline
portal.db().update(f"tok#{flat}", {"revoked": True})
assert public()["items"] == []
portal.db().update(f"tok#{flat}", {"revoked": False})
portal.db().update(f"tok#{flat}", {"alias": "flats"})
assert (public()["items"][0]["id"], public()["items"][0]["demo"]) == ("flats", "https://flats.example.com/")
portal.db().update(f"tok#{flat}", {"domain": "www.flats.example", "domain_state": "live", "domain_enabled": True})
assert public()["items"][0]["demo"] == "https://www.flats.example/"
portal.db().update(f"tok#{flat}", {"domain_state": "waiting_dns"})
assert public()["items"][0]["demo"] == "https://flats.example.com/"

# ---- 8. a copy made by Copy to dev never shows; a removed project is skipped ----
portal.db().update(f"tok#{new}", {"last_deploy_at": now, "copy_of": {"slug": "x", "at": now}})
code, data = put(new, {"show": True})
assert code == 409 and "copy" in data["error"], data
index = portal.db().get(store_list.INDEX)
portal.db().put({**index, "ids": [*index["ids"], "0" * 64, new]})  # one that is gone, one that is not ticked
assert len(public()["items"]) == 1 and len(public()["clients"]) == 1

# ---- 9. checks ----
for bad in ({}, {"tag": "live"}, {"show": "yes"}, {"agreed": 1}, {"price": 5}, {"card": []}, {"card": {"price": "₹5"}}, {"card": {"name": "x" * 81}}, {"card": {"name": 5}},
            {"card": {"languages": "English"}}, {"card": {"features": ["a"] * 13}}, {"card": {"features": ["a", "b"], "features_hi": ["a"]}}, {"card": {"kind": "app"}},
            {"card": {"picture": "../x.png"}}, {"card": {"picture": "x.html"}}, {"card": {"order": -1}}, {"card": {"order": True}}, {"card": {"own": "yes"}}):
    assert put(flat, bad)[0] == 400, bad
code, data = put(flat, {"card": {**card, "kind": "website and bot"}, "show": True})
assert code == 409 and "not both" in data["error"]
code, data = put(flat, {"card": {}})  # emptying the card of a shown project takes it off
assert code == 200 and data["token"]["store"]["show"] is False and public()["items"] == []

# ---- 10. the most at once, and two changes at the same moment ----
assert put(flat, {"card": card, "show": True})[0] == 200
store_list.MAX_SHOWN = 2
third, _ = make("third", "Dev Private")
code, data = put(third, {"tag": "template", "card": card, "show": True})
assert code == 409 and "already 2 projects" in data["error"], data
assert put(shop, {"show": False})[0] == 200
assert put(third, {"tag": "template", "card": card, "show": True})[0] == 200
store_list.MAX_SHOWN = 60
real, raced = portal.db().replace_if, []


def someone_else_first(item, field, expected):
    if not raced:
        raced.append(1)
        record = portal.db().get(store_list.INDEX)
        real({**record, "ids": [*record["ids"], "f" * 64], "v": record["v"] + 1}, "v", record["v"])
    return real(item, field, expected)


portal.db().replace_if = someone_else_first
assert put(shop, {"show": True})[0] == 200
ids = portal.db().get(store_list.INDEX)["ids"]
assert shop in ids and "f" * 64 in ids and len(ids) == len(set(ids))
portal.db().replace_if = real

# ---- 11. the list is kept in memory for a while; a change on this server shows at once ----
reads = []
kept = portal.db().get
portal.db().get = lambda pk: reads.append(pk) or kept(pk)
public()
count = len(reads)
call("GET", "/api/store-list")
assert count and len(reads) == count  # answered from memory: a visitor cannot make the table work
portal.db().get = kept
assert put(third, {"show": False})[0] == 200
assert [i["id"] for i in call("GET", "/api/store-list")[1]["items"]] == ["flats"]

# ---- 12. the owner's changes are in the activity record; the log holds no card text ----
assert any(e["action"] == "POST /api/admin/tokens/{id}/store" and e["target"] == "shop1" for e in portal.db().list_prefix("act#"))
assert "store_set" in logs.getvalue() and "Sharma" not in logs.getvalue()
print("test_store_list.py: all passed")
