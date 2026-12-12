"""Tests for the Playground (lambda/playground.py, lambda/github_app.py, docs/PLAYGROUND.md). In-memory store, fake clock, a fake GitHub, no network.

What is checked: the App's RS256 signing (against openssl when it is installed, and against the platform's own checker), the Playground being off
until the App is stored and switched on per project, the student's GitHub sign-in (one use, one account per student), making the repo (private,
named after the site, the next free name when taken, the kit without its PORTAL_TOKEN workflow plus the Playground's own workflow), resuming after
a failure without a second repo, invitations, the OIDC deploy (bound repo, main only, audience, expiry, switched off, unbound), the teacher's
archive / unarchive / hand over / delete, and the hooks on removing a person and revoking a project. Old ways (card tokens) keep working."""
import base64
import hashlib
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import urllib.parse

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", GITHUB_PARAM="/test/github-app")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import access  # noqa: E402
import github_app  # noqa: E402
import identity  # noqa: E402
import jwtcheck  # noqa: E402
import playground  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
AT = chr(64)
PORTAL = "https://abc.cloudfront.net"
ORG = "class-sites"
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
db = portal.db
rng = random.Random(7)


# ---------------------------------------------------------------- keys made here (never stored in the repository)
def is_probable_prime(n):
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2
        r += 1
    for _ in range(24):
        x = pow(rng.randrange(2, n - 2), d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def prime(bits):
    while True:
        c = rng.getrandbits(bits) | (1 << (bits - 1)) | (1 << (bits - 2)) | 1
        if is_probable_prime(c):
            return c


def rsa_key(bits=2048):
    e = 65537
    while True:
        p, q = prime(bits // 2), prime(bits // 2)
        phi = (p - 1) * (q - 1)
        if p != q and phi % e:
            n, d = p * q, pow(e, -1, phi)
            return {"n": n, "e": e, "d": d, "p": p, "q": q}


def der_int(v):
    b = v.to_bytes(max(1, (v.bit_length() + 8) // 8), "big")
    return b"\x02" + der_len(len(b)) + b


def der_len(n):
    return bytes([n]) if n < 128 else bytes([0x80 | ((n.bit_length() + 7) // 8)]) + n.to_bytes((n.bit_length() + 7) // 8, "big")


def der_seq(*parts):
    body = b"".join(parts)
    return b"\x30" + der_len(len(body)) + body


def pem(label, der):
    text = base64.b64encode(der).decode()
    return f"-----BEGIN {label}-----\n" + "\n".join(text[i:i + 64] for i in range(0, len(text), 64)) + f"\n-----END {label}-----\n"


def pkcs1(k):
    p, q, d = k["p"], k["q"], k["d"]
    return der_seq(der_int(0), der_int(k["n"]), der_int(k["e"]), der_int(d), der_int(p), der_int(q), der_int(d % (p - 1)), der_int(d % (q - 1)), der_int(pow(q, -1, p)))


def pkcs8(k):
    algorithm = der_seq(b"\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01", b"\x05\x00")
    inner = pkcs1(k)
    return der_seq(der_int(0), algorithm, b"\x04" + der_len(len(inner)) + inner)


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


APP_KEY = rsa_key()
OIDC_KEY = rsa_key()
APP_PEM = pem("RSA PRIVATE KEY", pkcs1(APP_KEY))

# ---------------------------------------------------------------- 1. RS256 signing with the standard library
n, e, d = github_app.parse_private_key(APP_PEM)
assert (n, e, d) == (APP_KEY["n"], APP_KEY["e"], APP_KEY["d"])
assert github_app.parse_private_key(pem("PRIVATE KEY", pkcs8(APP_KEY))) == (n, e, d), "PKCS#8 keys are read too"
message = b"header.payload"
signature = github_app.rsa_sign(n, e, d, message)
assert jwtcheck.rsa_verify(n, e, message, signature) and not jwtcheck.rsa_verify(n, e, b"other", signature)
assert github_app.rsa_sign(n, e, d, message) == signature, "PKCS#1 v1.5 is deterministic: blinding does not change the signature"
for bad in ("", "nonsense", pem("EC PRIVATE KEY", pkcs1(APP_KEY)), pem("RSA PRIVATE KEY", b"\x30\x03\x02\x01\x01")):
    try:
        github_app.parse_private_key(bad)
        raise AssertionError(f"accepted a bad key: {bad[:20]!r}")
    except ValueError:
        pass
small = rsa_key(1024)
try:
    github_app.parse_private_key(pem("RSA PRIVATE KEY", pkcs1(small)))
    raise AssertionError("a 1024-bit key was accepted")
except ValueError:
    pass
openssl = shutil.which("openssl")
if openssl:  # the same signature as openssl's own RS256 (a known answer from an independent implementation)
    with tempfile.TemporaryDirectory() as tmp:
        key_file = os.path.join(tmp, "k.pem")
        with open(key_file, "w") as f:
            f.write(APP_PEM)
        out = subprocess.run([openssl, "dgst", "-sha256", "-sign", key_file], input=message, capture_output=True)
        if out.returncode == 0:
            assert out.stdout == signature, "the platform's signature differs from openssl's"
            print("  ok  RS256: same signature as openssl")
print("  ok  RS256 signing: PKCS#1 and PKCS#8 keys, blinded, checked, deterministic; odd and short keys refused")

# ---------------------------------------------------------------- a fake GitHub
CLIENT_ID = "Iv1.testclient"
CONFIG = {"org": ORG, "app_id": "12345", "client_id": CLIENT_ID, "client_secret": "s3cret-not-real", "private_key": APP_PEM, "installation_id": 777}


class FakeGitHub:
    def __init__(self):
        self.repos, self.next_id, self.calls, self.fail = {}, 1000, [], {}
        self.collaborators, self.invitations, self.trees, self.blobs = {}, {}, {}, {}
        self.codes = {"good-code-1": {"login": "ann-gh", "id": 501}, "good-code-2": {"login": "bob-gh", "id": 502},
                      "dup-code": {"login": "ann-gh", "id": 501}, "zed-code": {"login": "zed-gh", "id": 503}}
        self.user_tokens = {}

    def answer(self, status, data=None):
        if isinstance(data, dict):
            data = {k: v for k, v in data.items() if k not in ("files", "head")}
        return status, json.dumps(data).encode() if data is not None else b""

    def __call__(self, method, url, headers, body):
        parsed = urllib.parse.urlparse(url)
        path = parsed.path
        self.calls.append((method, path))
        for key, count in list(self.fail.items()):
            if key == (method, path.split("/")[-1]) and count:
                self.fail[key] -= 1
                return self.answer(500, {"message": "boom"})
        data = json.loads(body) if body and headers.get("Content-Type") == "application/json" else None
        auth = headers.get("Authorization", "")
        if parsed.netloc == "github.com":
            form = urllib.parse.parse_qs(body.decode())
            assert form["client_id"] == [CLIENT_ID] and form["client_secret"] == ["s3cret-not-real"]
            assert form["redirect_uri"] == [PORTAL + "/github.html"]
            who = self.codes.get(form["code"][0])
            if not who:
                return self.answer(200, {"error": "bad_verification_code"})
            token = "ghu_" + form["code"][0]
            self.user_tokens[token] = who
            return self.answer(200, {"access_token": token, "token_type": "bearer"})
        if path == "/user":
            who = self.user_tokens.get(auth.removeprefix("Bearer "))
            return self.answer(200, who) if who else self.answer(401, {"message": "Bad credentials"})
        if path == "/app/installations/777/access_tokens":
            jwt = auth.removeprefix("Bearer ")
            head, payload, sig = jwt.split(".")
            assert jwtcheck.rsa_verify(APP_KEY["n"], APP_KEY["e"], f"{head}.{payload}".encode(), base64.urlsafe_b64decode(sig + "==")), "the App JWT signature"
            claims = json.loads(base64.urlsafe_b64decode(payload + "=="))
            assert claims["iss"] == CLIENT_ID and claims["exp"] - claims["iat"] <= 600
            return self.answer(201, {"token": "ghs_installation", "expires_at": "2027-01-15T08:00:00Z"})
        assert auth == "Bearer ghs_installation", f"an App call without the installation token: {method} {path}"
        parts = path.strip("/").split("/")
        if method == "GET" and parts[0] == "repositories" and len(parts) == 2:
            found = [r for r in self.repos.values() if str(r["id"]) == parts[1]]
            return self.answer(200, found[0]) if found else self.answer(404, {"message": "Not Found"})
        if method == "POST" and path == f"/orgs/{ORG}/repos":
            full = f"{ORG}/{data['name']}"
            if full in self.repos:
                return self.answer(422, {"message": "name already exists on this account"})
            assert data["private"] is True and data["auto_init"] is True
            self.next_id += 1
            self.repos[full] = {"id": self.next_id, "full_name": full, "html_url": f"https://github.com/{full}", "default_branch": "main",
                                "private": True, "archived": False, "head": "c0", "files": {"README.md": b"# init"}}
            return self.answer(201, self.repos[full])
        if parts[0] == "repos" and len(parts) >= 3:
            full = f"{parts[1]}/{parts[2]}"
            repo = self.repos.get(full)
            rest = parts[3:]
            if not repo:
                return self.answer(404, {"message": "Not Found"})
            if not rest:
                if method == "GET":
                    return self.answer(200, repo)
                if method == "PATCH":
                    repo.update(archived=data["archived"])
                    return self.answer(200, repo)
                if method == "DELETE":
                    del self.repos[full]
                    return self.answer(204)
            if rest[:3] == ["git", "ref", "heads"]:
                return self.answer(200, {"object": {"sha": repo["head"]}})
            if rest[:2] == ["git", "commits"] and method == "GET":
                return self.answer(200, {"tree": {"sha": "t-" + rest[2]}})
            if rest == ["git", "blobs"]:
                sha = hashlib.sha256(base64.b64decode(data["content"])).hexdigest()
                self.blobs[sha] = base64.b64decode(data["content"])
                return self.answer(201, {"sha": sha})
            if rest == ["git", "trees"]:
                sha = f"tree{len(self.trees)}"
                self.trees[sha] = data
                return self.answer(201, {"sha": sha})
            if rest == ["git", "commits"]:
                return self.answer(201, {"sha": "c-" + data["tree"]})
            if rest[:3] == ["git", "refs", "heads"] and method == "PATCH":
                tree = self.trees[data["sha"][2:]]
                for entry in tree["tree"]:
                    repo["files"][entry["path"]] = entry["content"].encode() if "content" in entry else self.blobs[entry["sha"]]
                repo["head"] = data["sha"]
                return self.answer(200, {"object": {"sha": data["sha"]}})
            if rest[:1] == ["collaborators"]:
                login, people = rest[1], self.collaborators.setdefault(full, set())
                if method == "PUT":
                    assert data == {"permission": "push"}, "write access, never admin"
                    if login in people:
                        return self.answer(204)
                    inv = len(self.invitations) + 1
                    self.invitations[inv] = (full, login)
                    return self.answer(201, {"id": inv, "invitee": {"login": login}})
                if method == "GET":
                    return self.answer(204) if login in people else self.answer(404, {"message": "Not Found"})
                if method == "DELETE":
                    people.discard(login)
                    return self.answer(204)
            if rest == ["invitations"]:
                return self.answer(200, [{"id": i, "invitee": {"login": lg}} for i, (f, lg) in self.invitations.items() if f == full])
            if rest[:1] == ["invitations"] and method == "DELETE":
                self.invitations.pop(int(rest[1]), None)
                return self.answer(204)
        return self.answer(404, {"message": f"fake has no {method} {path}"})

    def accept(self, full, login):
        for i, (f, lg) in list(self.invitations.items()):
            if f == full and lg == login:
                del self.invitations[i]
                self.collaborators.setdefault(full, set()).add(login)


gh = FakeGitHub()
github_app.set_transport(gh)
KIT = {"AGENTS.md": b"# rules", "portal-deploy.mjs": b"// deploy", "README.md": b"# kit", ".github/workflows/deploy.yml": b"PORTAL_TOKEN",
       "frontend/public/icon-192.png": b"\x89PNG\r\n\x1a\n\x00binary", "kit-manifest.json": b"{}"}
playground.fetch_kit = lambda url=None: dict(KIT)
ips = [0]


def call(method, path, body=None, session=None, now=T0):
    ips[0] += 1
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": f"10.9.{ips[0] // 250}.{ips[0] % 250}"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
identity.set_rules({"mode": "request", "domains": ["school.edu"], "portal_url": PORTAL}, T0)


def student(sub, local, name):
    identity.upsert_user(sub, local + AT + "school.edu", name, T0)
    return portal.sign_session("user", sub, 12 * 3600, T0)


ann, bob, cat = student("sub-ann", "ann", "Ann Lee"), student("sub-bob", "bob", "Bob Roy"), student("sub-cat", "cat", "Cat Day")

# ---------------------------------------------------------------- 2. off until the App is stored, and off per project until the teacher says so
github_app.use_config({})  # stored, but empty: not set up
assert call("GET", "/api/student/google/github", session=ann)[1] == {"available": False, "login": None, "org": ""}
assert call("POST", "/api/student/google/github/start", {}, ann)[0] == 503
assert call("POST", "/api/student/github-deploy", {"id_token": "x.y.z"})[0] == 503
github_app.use_config(CONFIG)
status, data = call("POST", "/api/student/google/requests", {"kind": "new_site", "days": 30, "slug": "robot-club", "note": "A robot club page\nwith a quiz",
                                                             "features": {"playground": {"enabled": True}}}, ann)
assert status == 201 and data["request"]["requested"]["features"] == {"playground": {"enabled": True}}
rid = data["request"]["id"]
status, data = call("POST", f"/api/admin/access-requests/{rid}/decide", {"action": "accept"}, admin)
assert status == 200 and data["request"]["state"] == "approved", data
site_id = data["request"]["site_id"] if "site_id" in data["request"] else access.get_request(rid)["site_id"]
site = db().get("tok#" + site_id)
assert site["playground"]["enabled"] is True and site["slug"] == "robot-club"
home = call("GET", "/api/student/google/home", session=ann)[1]
assert home["sites"][0]["playground"]["enabled"] is True and home["sites"][0]["playground"]["state"] == "off"
assert home["sites"][0]["playground"]["google_people"] == 1, "the Google-made project counts its signed-in person"
# a project the teacher made the old way, with no playground: untouched, and its card token still works
status, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Old"}, admin)
old_id, old_token = made["item"]["id"], made["token"]
assert made["item"]["playground"]["enabled"] is False and made["item"]["playground"]["state"] == "off"
assert made["item"]["playground"]["google_people"] == 0, "a token-only project has nobody who can use the Playground"
assert call("POST", "/api/student/login", {"token": old_token})[0] == 200, "the old token way is unchanged"
print("  ok  off until the GitHub App is stored; granted with a request (feature playground) or by the teacher; other projects untouched")

# ---------------------------------------------------------------- 3. the student's GitHub account
assert call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann)[1]["error"] == "Connect your GitHub account first."
status, data = call("POST", "/api/student/google/github/start", {}, ann)
url = urllib.parse.urlparse(data["url"])
query = urllib.parse.parse_qs(url.query)
assert status == 200 and url.netloc == "github.com" and query["client_id"] == [CLIENT_ID] and query["redirect_uri"] == [PORTAL + "/github.html"]
state = query["state"][0]
assert call("POST", "/api/student/google/github/finish", {"state": state, "code": "good-code-1"}, bob)[0] == 400, "another student's sign-in"
status, data = call("POST", "/api/student/google/github/start", {}, ann)
state = urllib.parse.parse_qs(urllib.parse.urlparse(data["url"]).query)["state"][0]
assert call("POST", "/api/student/google/github/finish", {"state": state, "code": "bad code!"}, ann)[0] == 400
status, data = call("POST", "/api/student/google/github/start", {}, ann)
state = urllib.parse.parse_qs(urllib.parse.urlparse(data["url"]).query)["state"][0]
assert call("POST", "/api/student/google/github/finish", {"state": state, "code": "good-code-1"}, ann, now=T0 + 11 * 60)[0] == 400, "too late"
status, data = call("POST", "/api/student/google/github/start", {}, ann)
state = urllib.parse.parse_qs(urllib.parse.urlparse(data["url"]).query)["state"][0]
status, data = call("POST", "/api/student/google/github/finish", {"state": state, "code": "good-code-1"}, ann)
assert status == 200 and data == {"login": "ann-gh"}
assert call("POST", "/api/student/google/github/finish", {"state": state, "code": "good-code-1"}, ann)[0] == 400, "one use"
user = db().get("usr#sub-ann")
assert user["github_login"] == "ann-gh" and user["github_id"] == 501 and "ghu_" not in json.dumps(user), "the user token is never kept"
assert call("GET", "/api/student/google/github", session=ann)[1] == {"available": True, "login": "ann-gh", "org": ORG}
status, data = call("POST", "/api/student/google/github/start", {}, cat)
state = urllib.parse.parse_qs(urllib.parse.urlparse(data["url"]).query)["state"][0]
assert call("POST", "/api/student/google/github/finish", {"state": state, "code": "dup-code"}, cat)[0] == 409, "one GitHub account, one student"
print("  ok  connecting GitHub: the App's sign-in, one use, ten minutes, only for the student who started it, one account per student, no token kept")


def connect(session, code):
    data = call("POST", "/api/student/google/github/start", {}, session)[1]
    state = urllib.parse.parse_qs(urllib.parse.urlparse(data["url"]).query)["state"][0]
    return call("POST", "/api/student/google/github/finish", {"state": state, "code": code}, session)


# ---------------------------------------------------------------- 4. making the repo
gh.repos[f"{ORG}/robot-club"] = {"id": 1, "full_name": f"{ORG}/robot-club", "html_url": "", "default_branch": "main", "head": "x", "files": {}}  # someone else's
assert call("POST", f"/api/student/google/sites/{site_id}/playground", {}, bob)[0] == 404, "not on the project"
gh.fail[("POST", "trees")] = 1  # GitHub fails half way: the repo is made, the files are not
status, data = call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann)
p = data["playground"]
assert status == 200 and p["state"] == "failed" and p["step"] == "files" and "500" in p["error"], p
assert f"{ORG}/robot-club-2" in gh.repos, "the taken name is skipped, never taken over"
status, data = call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann, now=T0 + 60)
p = data["playground"]
assert status == 200 and p["state"] == "ready" and p["repo"] == f"{ORG}/robot-club-2", p
assert sorted(r for r in gh.repos) == [f"{ORG}/robot-club", f"{ORG}/robot-club-2"], "resuming never makes a second repo"
files = gh.repos[f"{ORG}/robot-club-2"]["files"]
assert ".github/workflows/deploy.yml" not in files, "the kit's PORTAL_TOKEN workflow is left out"
wf = files[".github/workflows/playground-deploy.yml"].decode()
assert "id-token: write" in wf and f"PORTAL: {PORTAL}" in wf and "PORTAL_TOKEN=" in wf and "secrets." not in wf and "branches: [main]" in wf
assert files["AGENTS.md"] == b"# rules" and files["frontend/public/icon-192.png"] == KIT["frontend/public/icon-192.png"], "text and binary kit files"
assert json.loads(files[".devcontainer/devcontainer.json"])["forwardPorts"] == [3000, 8788]
assert b"> A robot club page\n> with a quiz" in files["PLAYGROUND.md"] and b"robot-club" in files["PLAYGROUND.md"]
assert p["people"] == {"ann-gh": "invited"} and p["editors"]["codespaces"] == f"https://codespaces.new/{ORG}/robot-club-2"
assert p["invitation_url"] == f"https://github.com/{ORG}/robot-club-2/invitations"
repo_id = gh.repos[f"{ORG}/robot-club-2"]["id"]
assert db().get(f"ghrepo#{repo_id}")["site_id"] == site_id
created = len([c for c in gh.calls if c == ("POST", f"/orgs/{ORG}/repos")])
status, data = call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann, now=T0 + 120)
assert data["playground"]["state"] == "ready" and len([c for c in gh.calls if c == ("POST", f"/orgs/{ORG}/repos")]) == created, "pressing again changes nothing"
gh.accept(f"{ORG}/robot-club-2", "ann-gh")
assert call("GET", f"/api/student/google/sites/{site_id}/playground", session=ann)[1]["playground"]["people"] == {"ann-gh": "in"}

# "Check my access": ok when on the repo; a lost access is re-invited; a renamed repo is followed by id; a deleted one says what to do
check = f"/api/student/google/sites/{site_id}/playground/check"
status, data = call("POST", check, {}, ann)
assert status == 200 and data["playground"]["access"] == "ok" and "signed in to GitHub as ann-gh" in data["playground"]["message"], data
assert "normal Claude chat" in data["playground"]["message"]
assert call("GET", check, session=ann)[0] in (404, 405), "check is POST only"
gh.collaborators[f"{ORG}/robot-club-2"].discard("ann-gh")
status, data = call("POST", check, {}, ann)
assert data["playground"]["access"] == "reinvited" and data["playground"]["people"]["ann-gh"] == "invited", data
assert "new invitation" in data["playground"]["message"]
gh.accept(f"{ORG}/robot-club-2", "ann-gh")
moved = gh.repos.pop(f"{ORG}/robot-club-2")
moved.update(full_name=f"{ORG}/robot-club-new", html_url=f"https://github.com/{ORG}/robot-club-new")
gh.repos[f"{ORG}/robot-club-new"] = moved
gh.collaborators[f"{ORG}/robot-club-new"] = set(gh.collaborators[f"{ORG}/robot-club-2"])
status, data = call("POST", check, {}, ann)
assert data["playground"]["repo"] == f"{ORG}/robot-club-new" and data["playground"]["access"] == "ok", data
assert data["playground"]["editors"]["codespaces"].endswith("/robot-club-new"), "the editor links follow the new name"
gone = gh.repos.pop(f"{ORG}/robot-club-new")
status, data = call("POST", check, {}, ann)
assert data["playground"]["access"] == "repo_missing" and "ask your teacher" in data["playground"]["message"], data
gh.repos[f"{ORG}/robot-club-2"] = {**gone, "full_name": f"{ORG}/robot-club-2", "html_url": f"https://github.com/{ORG}/robot-club-2"}
gh.collaborators[f"{ORG}/robot-club-2"] = set(gh.collaborators[f"{ORG}/robot-club-new"])
assert call("POST", check, {}, ann)[1]["playground"]["repo"] == f"{ORG}/robot-club-2", "renamed back: followed again"
assert call("POST", check, {}, bob)[0] == 404, "not on the project"
print("  ok  check my access: ok, re-invite, a renamed repo followed by id, a deleted repo explained")
# a second person on the project connects later and is added with the next press
status, _ = call("POST", f"/api/admin/tokens/{site_id}/people", {"emails": ["bob" + AT + "school.edu"]}, admin)
assert status == 200
assert connect(bob, "good-code-2")[1] == {"login": "bob-gh"}
status, data = call("POST", f"/api/student/google/sites/{site_id}/playground", {}, bob)
assert data["playground"]["people"] == {"ann-gh": "in", "bob-gh": "invited"}
print("  ok  making the repo: private, named after the site (next free name when taken), kit without its PORTAL_TOKEN workflow, Playground workflow, dev container, PLAYGROUND.md with the student's note; failure resumes without a second repo; people invited with write")

# ---------------------------------------------------------------- 5. deploying with GitHub's OIDC token
OIDC_KID = "kid-1"
jwtcheck._jwks_cache[playground.ISSUER] = (T0, [{"kty": "RSA", "kid": OIDC_KID, "n": b64url(OIDC_KEY["n"].to_bytes(256, "big")), "e": b64url(b"\x01\x00\x01")}])


def oidc(claims=None, now=T0, key=OIDC_KEY, kid=OIDC_KID):
    body = {"iss": playground.ISSUER, "aud": PORTAL, "iat": now, "exp": now + 300, "repository_id": str(repo_id), "repository": f"{ORG}/robot-club-2",
            "repository_owner": ORG, "ref": "refs/heads/main", "run_id": "42", "sha": "abc", **(claims or {})}
    head = b64url(json.dumps({"alg": "RS256", "kid": kid}).encode())
    payload = b64url(json.dumps(body).encode())
    sig = github_app.rsa_sign(key["n"], key["e"], key["d"], f"{head}.{payload}".encode())
    return f"{head}.{payload}.{b64url(sig)}"


status, data = call("POST", "/api/student/github-deploy", {"id_token": oidc()})
assert status == 200 and data["token"].startswith("mdg_") and data["site"] == "robot-club" and data["expires_at"] == T0 + playground.DEPLOY_MINUTES * 60, data
deploy = data["token"]
assert deploy not in json.dumps(db().items), "only the hash is kept"
status, login = call("POST", "/api/student/login", {"token": deploy})
assert status == 200 and login["token"]["slug"] == "robot-club"
student_session = login["session"]
assert call("GET", "/api/student/me", session=student_session)[0] == 200
for claims, code, why in (({"ref": "refs/heads/feature"}, 403, "another branch"), ({"ref": "refs/pull/3/merge"}, 403, "a pull request"),
                          ({"aud": "https://elsewhere.example"}, 401, "another audience"), ({"repository_owner": "someone-else"}, 403, "another owner"),
                          ({"repository_id": "1"}, 403, "an unbound repo"), ({"exp": T0 - 120}, 401, "expired")):
    assert call("POST", "/api/student/github-deploy", {"id_token": oidc(claims)})[0] == code, why
assert call("POST", "/api/student/github-deploy", {"id_token": oidc(key=APP_KEY)})[0] == 401, "signed by another key"
assert call("POST", "/api/student/github-deploy", {"id_token": oidc(kid="other")})[0] == 401
assert call("POST", "/api/student/github-deploy", {"id_token": "not.a.token"})[0] == 401
assert call("POST", "/api/student/login", {"token": deploy}, now=T0 + playground.DEPLOY_MINUTES * 60)[0] == 401, "the deploy token ends"
assert call("GET", "/api/student/me", session=student_session, now=T0 + playground.DEPLOY_MINUTES * 60 + 1)[0] == 401, "and so does its session"
# the teacher switches the Playground off: the next request of the running deploy stops
assert call("POST", f"/api/admin/tokens/{site_id}/playground", {"enabled": "no"}, admin)[0] == 400
status, data = call("POST", f"/api/admin/tokens/{site_id}/playground", {"enabled": False}, admin)
assert status == 200 and data["token"]["playground"]["enabled"] is False
assert call("GET", "/api/student/me", session=student_session)[0] == 401
assert call("POST", "/api/student/github-deploy", {"id_token": oidc()})[0] == 403
assert call("POST", f"/api/admin/tokens/{site_id}/playground", {"enabled": True}, admin)[0] == 200
assert call("GET", "/api/student/me", session=student_session)[0] == 200
print("  ok  OIDC deploy: a bound repo's main branch gets a short deploy token (hash only) that signs in like a token; other branches, owners, audiences, keys, unbound repos and expired tokens refused; switching off stops a running deploy")

# ---------------------------------------------------------------- 6. the teacher's controls and the hooks
status, data = call("GET", "/api/admin/playground", session=admin)
assert status == 200 and data["available"] is True and data["org"] == ORG and data["callback_url"] == PORTAL + "/github.html"
assert [x["slug"] for x in data["projects"]] == ["robot-club"]
assert call("GET", "/api/admin/playground", session=ann)[0] == 401
status, data = call("POST", f"/api/admin/tokens/{site_id}/playground/archive", {}, admin)
assert status == 200 and data["token"]["playground"]["state"] == "archived" and gh.repos[f"{ORG}/robot-club-2"]["archived"] is True
assert call("POST", "/api/student/github-deploy", {"id_token": oidc()})[0] == 403 and call("GET", "/api/student/me", session=student_session)[0] == 401
assert call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann)[0] == 409, "an archived playground is not made again"
status, data = call("POST", f"/api/admin/tokens/{site_id}/playground/unarchive", {}, admin)
assert status == 200 and data["token"]["playground"]["state"] == "ready" and call("POST", "/api/student/github-deploy", {"id_token": oidc()})[0] == 200
# taking Bob off the project takes his GitHub account off the repo, and his waiting invitation too
bob_invites = [i for i, (f, lg) in gh.invitations.items() if lg == "bob-gh"]
assert bob_invites
status, _ = call("POST", f"/api/admin/tokens/{site_id}/people/remove", {"sub": "sub-bob"}, admin)
assert status == 200 and not [i for i, (f, lg) in gh.invitations.items() if lg == "bob-gh"]
assert db().get("tok#" + site_id)["playground"]["people"] == {"ann-gh": "in"}
# hand over: deploys stop, the teacher gets the repo's settings link to transfer it
status, data = call("POST", f"/api/admin/tokens/{site_id}/playground/release", {}, admin)
assert status == 200 and data["token"]["playground"]["state"] == "released" and data["transfer_url"] == f"https://github.com/{ORG}/robot-club-2/settings"
assert call("POST", "/api/student/github-deploy", {"id_token": oidc()})[0] == 403
# delete: only with the project's name typed
assert call("POST", f"/api/admin/tokens/{site_id}/playground/delete", {"confirm": "nope"}, admin)[0] == 400
status, data = call("POST", f"/api/admin/tokens/{site_id}/playground/delete", {"confirm": "robot-club"}, admin)
assert status == 200 and data["token"]["playground"] == {**data["token"]["playground"], "state": "off", "repo": "", "enabled": True}
assert f"{ORG}/robot-club-2" not in gh.repos and db().get(f"ghrepo#{repo_id}") is None
assert call("POST", f"/api/admin/tokens/{old_id}/playground/archive", {}, admin)[0] == 409, "no repo, nothing to archive"
assert call("POST", f"/api/admin/tokens/{old_id}/playground/explode", {}, admin)[0] == 404
# a fresh playground after the delete; then revoking the project archives it and stops deploys
status, data = call("POST", f"/api/student/google/sites/{site_id}/playground", {}, ann, now=T0 + 3600)
assert data["playground"]["state"] == "ready" and data["playground"]["repo"] == f"{ORG}/robot-club-2", "the freed name is used again"
new_id = gh.repos[f"{ORG}/robot-club-2"]["id"]
assert new_id != repo_id, "a new repo, a new id: the old binding cannot come back"
status, data = call("POST", f"/api/admin/tokens/{site_id}/revoke", {}, admin)
assert status == 200 and data["token"]["playground"]["state"] == "archived" and gh.repos[f"{ORG}/robot-club-2"]["archived"] is True
assert db().get(f"ghrepo#{new_id}") is None
# GitHub down while revoking: the revoke still happens
other = db().get("tok#" + old_id)
db().update(other["pk"], {"playground": {"enabled": True, "state": "ready", "full_name": f"{ORG}/gone", "repo_id": 9}})
status, data = call("POST", f"/api/admin/tokens/{old_id}/revoke", {}, admin)
assert status == 200 and data["token"]["status"] == "revoked"
print("  ok  teacher: overview, archive and unarchive, hand over with the transfer link, delete only with the name typed; removing a person removes their repo access and invitation; revoking archives the repo (and still revokes if GitHub fails)")

# ---------------------------------------------------------------- 7. the hourly cap and disconnecting
github_app.use_config(CONFIG)
for i in range(playground.REPOS_PER_HOUR):
    db().counter_add(f"ghrate#{(T0 + 7200) // 3600}", 1, now=T0 + 7200)
status, data = call("POST", "/api/student/google/requests", {"kind": "new_site", "days": 10, "slug": "quiz-lab", "features": {"playground": {"enabled": True}}}, ann)
call("POST", f"/api/admin/access-requests/{data['request']['id']}/decide", {"action": "accept"}, admin)
quiz = next(s for s in call("GET", "/api/student/google/home", session=ann)[1]["sites"] if s["slug"] == "quiz-lab")
status, data = call("POST", f"/api/student/google/sites/{quiz['id']}/playground", {}, ann, now=T0 + 7200)
assert data["playground"]["state"] == "failed" and "hour" in data["playground"]["error"] and f"{ORG}/quiz-lab" not in gh.repos
status, data = call("POST", "/api/student/google/github/disconnect", {}, ann)
assert status == 200 and data == {"login": None} and db().get("usr#sub-ann")["github_login"] is None
print("  ok  the class-wide hourly cap; disconnecting GitHub forgets the account")

# ---------------------------------------------------------------- the teacher's three class-wide choices (settings): name prefix, auto-on, which editors
saved = (playground.REPO_PREFIX, playground.AUTO_ON, playground.EDITORS_SHOWN)
try:
    playground.EDITORS_SHOWN = "codespaces,githubdev"
    assert sorted(playground.editors("o/r")) == ["codespaces", "githubdev"], "a hidden editor is not offered"
    playground.EDITORS_SHOWN = "nonsense"
    assert sorted(playground.editors("o/r")) == ["claude", "codespaces", "githubdev"], "an unreadable list offers all three"
    playground.EDITORS_SHOWN = saved[2]
    for bad in ("Robot Club", "../x", "-x", "a" * 13, "UP"):
        playground.REPO_PREFIX = bad
        assert playground.repo_prefix() == "", f"{bad!r} is ignored"
    playground.REPO_PREFIX = "2027-"
    assert playground.repo_prefix() == "2027-"
    status, data = call("POST", "/api/student/google/requests", {"kind": "new_site", "days": 10, "slug": "prefixed"}, cat)
    assert status == 201
    playground.AUTO_ON = True
    status, data = call("POST", f"/api/admin/access-requests/{data['request']['id']}/decide", {"action": "accept"}, admin)
    assert status == 200, data
    made_site = db().get("tok#" + access.get_request(data["request"]["id"])["site_id"])
    assert made_site["playground"]["enabled"] is True, "auto-on: an accepted request that did not ask has it on"
    playground.AUTO_ON = False
    status, data = call("POST", "/api/student/google/requests", {"kind": "new_site", "days": 10, "slug": "plain"}, cat)
    status, data = call("POST", f"/api/admin/access-requests/{data['request']['id']}/decide", {"action": "accept"}, admin)
    assert db().get("tok#" + access.get_request(data["request"]["id"])["site_id"]).get("playground", {}).get("enabled") in (None, False), "auto-on off: unchanged"
    # the prefix reaches the repo name (the repo is made directly so the test needs no second GitHub account)
    repo = playground._make_repo(made_site, T0)
    assert repo["full_name"] == f"{ORG}/2027-prefixed", repo["full_name"]
finally:
    playground.REPO_PREFIX, playground.AUTO_ON, playground.EDITORS_SHOWN = saved
print("  ok  class-wide choices: repo name prefix, Playground on for every accepted request, hiding an editor")

github_app.set_transport(None)
print("test_playground.py: all checks passed")
