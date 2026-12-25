"""Sign-in for the apps students build (docs/AUTH_PLAN.md, option A, step A1).

One Amazon Cognito user pool serves the whole platform. It has one sign-in domain and one Google registration, which the teacher sets up once.
Each student app gets its own app client with its own return address, so one app's client can be removed without touching the others.
Apps use a public client with PKCE, so no client secret is stored in an app or in the database.

Records:
  platform: one item "authpool#platform": pool_id, domain, the flags of each one-time step (idempotent, so a failed run can resume).
  student:  item["auth"] on the student's token item: enabled, client_id, callback, logout, pool_id, and the app's own session key
            (a random key that signs the app's session cookie; kept like the class AI key). It never holds a Google secret.

The Google client id and secret are read from AWS Systems Manager (a SecureString named in AUTH_GOOGLE_PARAM), as the AI keys are. Nothing is written
into code or into the database.
"""
import hashlib
import json
import os
import secrets

from botocore.exceptions import ClientError

import backends
from portal import PortalError, db
import platform_settings

PLATFORM_KEY = "authpool#platform"
POOL_NAME = "class-platform-visitors"
PROVIDER = "Google"
SCOPES = ["openid", "email", "profile"]
CALLBACK_PATH = "/api/auth/callback"
PORTAL_CALLBACK_PATH = "/student.html"  # where Google sends a student back to the portal (docs/STUDENT_IDENTITY_PLAN.md)
ATTRIBUTE_MAPPING = {"email": "email", "name": "name", "username": "sub", "email_verified": "email_verified"}
ENV_NAMES = ("CLASS_AUTH_HOST", "CLASS_AUTH_CLIENT_ID", "CLASS_AUTH_ISSUER", "CLASS_AUTH_REDIRECT", "CLASS_AUTH_HOME", "CLASS_AUTH_KEY", "CLASS_AUTH_DAYS")


def google_param():
    return os.environ.get("AUTH_GOOGLE_PARAM", "/student-deploy/auth-google")


def client(name):
    return backends.client(name)


def google_credentials():
    """The Google client id and secret the teacher stored. Missing or malformed means sign-in is not set up yet."""
    try:
        raw = client("ssm").get_parameter(Name=google_param(), WithDecryption=True)["Parameter"]["Value"]
    except ClientError as e:
        if e.response["Error"]["Code"] == "ParameterNotFound":
            raise PortalError(503, "Google sign-in is not set up yet. The admin stores the Google client once (see docs/AUTH_PLAN.md).")
        raise PortalError(502, "Sign-in is temporarily unavailable. Try again in a moment.")
    try:
        data = json.loads(raw)
    except ValueError:
        data = None
    if not isinstance(data, dict) or not data.get("client_id") or not data.get("client_secret"):
        raise PortalError(500, "The stored Google sign-in setting is not valid. The admin must store it again (see docs/AUTH_PLAN.md).")
    return str(data["client_id"]), str(data["client_secret"])


def app_base(slug):
    """The address the student's app is served from (the same rule as the platform's site addresses)."""
    root = os.environ.get("ROOT_DOMAIN", "")
    if root:
        return f"https://{slug}.{root}"
    return f"https://{os.environ['DISTRIBUTION_DOMAIN']}/{slug}"


def _domain_name():
    digest = hashlib.sha256(os.environ.get("ROOT_DOMAIN", os.environ.get("DISTRIBUTION_ID", "")).encode()).hexdigest()[:8]
    return f"sd-class-{digest}"


def _save_platform(fields):
    if not db().put({"pk": PLATFORM_KEY, **fields}, if_absent=True):
        db().update(PLATFORM_KEY, fields)


def platform_pool():
    """The shared pool, created once. Each step is recorded as it finishes, so a failure part way can be finished later."""
    record = db().get(PLATFORM_KEY) or {}
    client_id, secret = google_credentials()  # checked first: nothing is created unless Google is set up
    cg = client("cognito-idp")
    if not record.get("pool_id"):
        pool_id = cg.create_user_pool(
            PoolName=POOL_NAME, UsernameAttributes=["email"], AutoVerifiedAttributes=["email"], MfaConfiguration="OFF",
            AdminCreateUserConfig={"AllowAdminCreateUserOnly": False},  # no tags: tagging needs one more permission, and the pool is named for the platform
        )["UserPool"]["Id"]
        _save_platform({"pool_id": pool_id, "domain": _domain_name(), "domain_made": False, "google_made": False})
        record = db().get(PLATFORM_KEY)
    if not record.get("domain_made"):
        cg.create_user_pool_domain(Domain=record["domain"], UserPoolId=record["pool_id"])
        _save_platform({"domain_made": True})
    if not record.get("google_made"):
        cg.create_identity_provider(
            UserPoolId=record["pool_id"], ProviderName=PROVIDER, ProviderType=PROVIDER,
            ProviderDetails={"client_id": client_id, "client_secret": secret, "authorize_scopes": " ".join(SCOPES)},
            AttributeMapping=ATTRIBUTE_MAPPING,
        )
        _save_platform({"google_made": True, "email_verified_mapped": True})
    return db().get(PLATFORM_KEY)


def ensure_portal_client(portal_url):
    """The portal's own app client in the shared pool, for the student sign-in with Google (identity.py).
    It is a separate client from every student app's, so a visitor's token for an app can never open the portal (the token names its client).
    Asking again changes nothing; a different portal address replaces the client (no 'update client' permission is needed)."""
    pool = platform_pool()
    cg = client("cognito-idp")
    try:
        if not pool.get("email_verified_mapped"):  # a pool made before this step did not carry Google's 'e-mail is verified' fact into the token
            cg.update_identity_provider(UserPoolId=pool["pool_id"], ProviderName=PROVIDER, AttributeMapping=ATTRIBUTE_MAPPING)
            _save_platform({"email_verified_mapped": True})
        callback = portal_url.rstrip("/") + PORTAL_CALLBACK_PATH
        if pool.get("portal_client_id") and pool.get("portal_callback") == callback:
            return {"client_id": pool["portal_client_id"], "callback": callback}
        if pool.get("portal_client_id"):
            try:
                cg.delete_user_pool_client(UserPoolId=pool["pool_id"], ClientId=pool["portal_client_id"])
            except ClientError as e:
                if e.response["Error"]["Code"] != "ResourceNotFoundException":
                    raise
        client_id = cg.create_user_pool_client(
            UserPoolId=pool["pool_id"], ClientName="portal", GenerateSecret=False,
            AllowedOAuthFlows=["code"], AllowedOAuthFlowsUserPoolClient=True, AllowedOAuthScopes=SCOPES,
            CallbackURLs=[callback], LogoutURLs=[callback], SupportedIdentityProviders=[PROVIDER],
            ExplicitAuthFlows=["ALLOW_REFRESH_TOKEN_AUTH"], PreventUserExistenceErrors="ENABLED", EnableTokenRevocation=True,
        )["UserPoolClient"]["ClientId"]
        _save_platform({"portal_client_id": client_id, "portal_callback": callback})
    except ClientError as e:
        raise PortalError(502, f"Could not set up sign-in for users ({e.response['Error'].get('Code', 'AWS error')}). The platform's log has the details. Nothing was turned on.")
    return {"client_id": client_id, "callback": callback}


def portal_signin_info():
    """What the portal page and the code exchange need, or None while the portal client does not exist."""
    record = db().get(PLATFORM_KEY) or {}
    if not (record.get("portal_client_id") and record.get("pool_id") and record.get("domain")):
        return None
    region = os.environ.get("AWS_REGION", "us-east-1")
    return {"host": login_host(record["domain"]), "client_id": record["portal_client_id"], "redirect_uri": record["portal_callback"],
            "issuer": f"https://cognito-idp.{region}.amazonaws.com/{record['pool_id']}"}


def exchange_code(info, code, verifier, post=None):
    """Trade the one-time code (and the PKCE verifier) for the ID token at Cognito. Returns the ID token text.
    `post(url, fields)` returns the answer text (tests pass their own). Nothing from the answer except the ID token is kept or logged."""
    import urllib.error
    import urllib.parse
    import urllib.request
    fields = {"grant_type": "authorization_code", "client_id": info["client_id"], "code": code, "redirect_uri": info["redirect_uri"], "code_verifier": verifier}
    url = info["host"] + "/oauth2/token"
    try:
        if post:
            text = post(url, fields)
        else:
            request = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode(), method="POST",
                                             headers={"content-type": "application/x-www-form-urlencoded"})
            text = urllib.request.urlopen(request, timeout=8).read().decode()  # noqa: S310 (the host is the pool's own https address)
        answer = json.loads(text)
        token = answer.get("id_token") if isinstance(answer, dict) else None
    except (urllib.error.URLError, ValueError, OSError):
        raise PortalError(401, "Google sign-in was refused or timed out. Start again.")
    if not isinstance(token, str) or not token:
        raise PortalError(401, "Google sign-in did not finish. Start again.")
    return token


def signin_base(item):
    """The one address an app signs visitors in on (docs/plans/F-alias-signin.md): its public name while it has one, else its real name.
    The gateway sends a login started on the other address here first, because the sign-in cookie belongs to one host."""
    return app_base(item.get("alias") or item["slug"])


def _client_addresses(item, base):
    """Return and sign-out addresses for the app's client: the sign-in address, the real name (kept, so a login already under way when the
    address moves still finishes) and the preview host once it was added."""
    real = app_base(item["slug"])
    a = item.get("auth") or {}
    callbacks = {base + CALLBACK_PATH, real + CALLBACK_PATH} | ({a["preview_callback"]} if a.get("preview_callback") else set())
    logouts = {base + "/", real + "/"} | ({a["preview_logout"]} if a.get("preview_logout") else set())
    return sorted(callbacks), sorted(logouts)


def enable_app(item):
    """Give one student app its own client in the shared pool, with its own return address. Asking again changes nothing."""
    current = dict(item.get("auth") or {})
    if current.get("enabled") and current.get("client_id"):
        return current
    slug = item["slug"]
    try:
        pool = platform_pool()
        base = signin_base(item)
        callback = base + CALLBACK_PATH
        callbacks, logouts = _client_addresses({**item, "auth": {}}, base)
        client_id = client("cognito-idp").create_user_pool_client(
            UserPoolId=pool["pool_id"], ClientName=f"app-{slug}", GenerateSecret=False,
            AllowedOAuthFlows=["code"], AllowedOAuthFlowsUserPoolClient=True, AllowedOAuthScopes=SCOPES,
            CallbackURLs=callbacks, LogoutURLs=logouts, SupportedIdentityProviders=[PROVIDER],
            ExplicitAuthFlows=["ALLOW_REFRESH_TOKEN_AUTH"], PreventUserExistenceErrors="ENABLED", EnableTokenRevocation=True,
        )["UserPoolClient"]["ClientId"]
    except ClientError as e:  # a plain message with the AWS error code (never the details), so the teacher can find the cause in the platform's log
        raise PortalError(502, f"Could not set up sign-in ({e.response['Error'].get('Code', 'AWS error')}). Tell an admin; the platform's log has the details. Nothing was turned on.")
    auth = {"enabled": True, "client_id": client_id, "callback": callback, "logout": base + "/", "pool_id": pool["pool_id"],
            "domain": pool["domain"], "session_key": secrets.token_urlsafe(32)}
    apply_to_function(db().update(item["pk"], {"auth": auth}))
    return auth


def disable_app(item):
    """Remove the app's client, so no new sign-ins reach the app. The pool and the other apps are not touched."""
    current = dict(item.get("auth") or {})
    if current.get("client_id") and current.get("pool_id"):
        try:
            client("cognito-idp").delete_user_pool_client(UserPoolId=current["pool_id"], ClientId=current["client_id"])
        except ClientError as e:
            if e.response["Error"]["Code"] != "ResourceNotFoundException":
                raise PortalError(502, "Could not turn sign-in off just now. Try again in a moment.")
    auth = {"enabled": False}
    apply_to_function(db().update(item["pk"], {"auth": auth}))
    return auth


def is_on(item):
    return bool((item.get("auth") or {}).get("enabled"))


def preview_base(slug):
    import preview
    return preview.site_url(slug).rstrip("/")


def ensure_preview_addresses(item):
    """When the app has a preview backend (preview_backend.py), its client also accepts the preview host's return addresses, so sign-in works
    on the preview side. Done once per client: the addresses stay until sign-in is turned off (which removes the client)."""
    current = dict(item.get("auth") or {})
    if not (current.get("enabled") and current.get("client_id")) or current.get("preview_callback"):
        return item
    base = preview_base(item["slug"])
    callback = base + CALLBACK_PATH
    cognito = client("cognito-idp")
    try:
        found = cognito.describe_user_pool_client(UserPoolId=current["pool_id"], ClientId=current["client_id"])["UserPoolClient"]
        keep = {k: found[k] for k in ("ClientName", "AllowedOAuthFlows", "AllowedOAuthFlowsUserPoolClient", "AllowedOAuthScopes", "SupportedIdentityProviders",
                                      "ExplicitAuthFlows", "PreventUserExistenceErrors", "EnableTokenRevocation", "RefreshTokenValidity",
                                      "AccessTokenValidity", "IdTokenValidity", "TokenValidityUnits", "ReadAttributes", "WriteAttributes") if k in found}
        # update_user_pool_client resets every setting it is not given, so the client's own settings go back with the two new addresses
        cognito.update_user_pool_client(UserPoolId=current["pool_id"], ClientId=current["client_id"], **keep,
                                        CallbackURLs=sorted(set(found.get("CallbackURLs") or []) | {callback}),
                                        LogoutURLs=sorted(set(found.get("LogoutURLs") or []) | {base + "/"}))
    except ClientError as e:
        print(f"could not add the preview addresses to the sign-in client: {e.response['Error'].get('Code')}")  # not fatal: the preview publishes without sign-in
        return item
    return db().update(item["pk"], {"auth": {**current, "preview_callback": callback, "preview_logout": base + "/"}})


CLIENT_SETTINGS = ("ClientName", "AllowedOAuthFlows", "AllowedOAuthFlowsUserPoolClient", "AllowedOAuthScopes", "SupportedIdentityProviders",
                   "ExplicitAuthFlows", "PreventUserExistenceErrors", "EnableTokenRevocation", "RefreshTokenValidity",
                   "AccessTokenValidity", "IdTokenValidity", "TokenValidityUnits", "ReadAttributes", "WriteAttributes")


def needs_signin_move(item):
    """True when sign-in is on and the app still signs in on another address than signin_base (a public name set, changed or removed)."""
    a = item.get("auth") or {}
    return bool(a.get("enabled") and a.get("client_id")) and a.get("callback") != signin_base(item) + CALLBACK_PATH


def sync_signin_address(item):
    """Move the app's sign-in to signin_base: the client accepts the new return address, the record and the function's CLASS_AUTH_* values
    follow. The client, its id and the session key stay, so nobody is signed out. A no-op when nothing has to move.
    The client first accepts the old and the new addresses together; only once the function has the new values does it drop addresses no
    longer used. If the function cannot take them (it is updating), the record is put back and the error is raised: sign-in keeps working
    on the old address, and the next try moves it."""
    if not needs_signin_move(item):
        return item
    current = dict(item["auth"])
    base = signin_base(item)
    callbacks, logouts = _client_addresses(item, base)
    cognito = client("cognito-idp")

    def set_addresses(found, cbs, outs):
        keep = {k: found[k] for k in CLIENT_SETTINGS if k in found}
        # update_user_pool_client resets every setting it is not given, so the client's own settings go back with the addresses
        cognito.update_user_pool_client(UserPoolId=current["pool_id"], ClientId=current["client_id"], **keep, CallbackURLs=cbs, LogoutURLs=outs)

    try:
        found = cognito.describe_user_pool_client(UserPoolId=current["pool_id"], ClientId=current["client_id"])["UserPoolClient"]
        set_addresses(found, sorted(set(found.get("CallbackURLs") or []) | set(callbacks)), sorted(set(found.get("LogoutURLs") or []) | set(logouts)))
    except ClientError as e:
        raise PortalError(502, f"Could not move sign-in to the new address ({e.response['Error'].get('Code', 'AWS error')}). Sign-in still works on the old one.")
    saved = db().update(item["pk"], {"auth": {**current, "callback": base + CALLBACK_PATH, "logout": base + "/"}})
    try:
        saved = apply_to_function(saved)
    except Exception:
        db().update(item["pk"], {"auth": current})  # the function still has the old values: keep the record saying so
        raise
    try:  # tidy up: an old public name's addresses go; failing here leaves one extra address on the client, nothing more
        set_addresses(found, callbacks, logouts)
    except ClientError as e:
        print(f"could not drop the old sign-in addresses: {e.response['Error'].get('Code')}")
    return saved


def preview_env_for(item):
    """The sign-in values for the preview function: the same client, pool and session key (a cookie belongs to one host, so a preview session
    never works on the live site) with the preview host's return addresses. Empty while sign-in is off or the preview addresses could not be added."""
    a = item.get("auth") or {}
    if not (a.get("enabled") and a.get("preview_callback")):
        return {}
    return {**env_for(item), "CLASS_AUTH_REDIRECT": a["preview_callback"], "CLASS_AUTH_HOME": a["preview_logout"]}


def reserved_name(item, name):
    """These names always belong to the platform: a student never sets the sign-in values by hand."""
    return name in ENV_NAMES


def env_for(item):
    """What the app's function needs to sign visitors in. Empty while sign-in is off."""
    a = item.get("auth") or {}
    if not a.get("enabled"):
        return {}
    region = os.environ.get("AWS_REGION", "us-east-1")
    return {
        "CLASS_AUTH_HOST": f"https://{a['domain']}.auth.{region}.amazoncognito.com",
        "CLASS_AUTH_CLIENT_ID": a["client_id"],
        "CLASS_AUTH_ISSUER": f"https://cognito-idp.{region}.amazonaws.com/{a['pool_id']}",
        "CLASS_AUTH_REDIRECT": a["callback"],
        "CLASS_AUTH_HOME": a["logout"],
        "CLASS_AUTH_KEY": a["session_key"],
        "CLASS_AUTH_DAYS": str(platform_settings.value("auth.sessionDays")),
    }


def apply_to_function(item):
    """Make the app's function match the sign-in state (its environment values). A no-op until a function exists."""
    name = backends.settings(item).get("function_name")
    if not name:
        return item
    try:
        variables = backends._current_env(name)
        for var in ENV_NAMES:
            variables.pop(var, None)
        variables.update(env_for(item))
        backends.client("lambda").update_function_configuration(FunctionName=name, Environment={"Variables": variables})
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceConflictException":
            raise PortalError(409, "Your function is updating. Try again in a few seconds; nothing is lost.")
        raise PortalError(502, "Could not update your function with the sign-in settings. Try again in a moment.")
    import jobs
    jobs.mirror_env(item, variables)
    return backends._save(item, env_names=sorted(variables))


def login_host(domain):
    """The sign-in address of the shared pool (Cognito's hosted pages on the pool's own domain)."""
    return f"https://{domain}.auth.{os.environ.get('AWS_REGION', 'us-east-1')}.amazoncognito.com"


def google_return_address(domain):
    """The address to register on the Google client: Cognito's answer page for the pool. Registered once, shared by every app.
    The domain is fixed in advance (see _domain_name), so the teacher can register it BEFORE the pool exists."""
    return login_host(domain) + "/oauth2/idpresponse"


def _addresses():
    domain = (db().get(PLATFORM_KEY) or {}).get("domain") or _domain_name()
    return {"google_return_address": google_return_address(domain), "login_host": login_host(domain)}


def student_route(item, method, body):
    """GET /api/student/sign-in: the state and the addresses. POST {enabled: true|false}: turn sign-in on or off for this app.
    Sign-in runs in the student's backend, so the backend must be on first."""
    if not backends.settings(item).get("enabled"):
        raise PortalError(403, "Sign-in needs your backend. Ask an admin to turn the backend on for you first.")
    current = dict(item.get("auth") or {})
    if method == "GET":
        return 200, {"enabled": bool(current.get("enabled")), "callback": current.get("callback"), "logout": current.get("logout"), **_addresses()}
    if method != "POST":
        raise PortalError(405, "Use GET to see sign-in, or POST with enabled true or false.")
    flag = (body or {}).get("enabled")
    if not isinstance(flag, bool):
        raise PortalError(400, "Send enabled as true or false.")
    auth_now = enable_app(item) if flag else disable_app(item)
    return 200, {"enabled": bool(auth_now.get("enabled")), "callback": auth_now.get("callback"), "logout": auth_now.get("logout"), **_addresses()}
