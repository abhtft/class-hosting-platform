"""The preview side of a student's backend (step 1b of the dev and prod plan; docs/PREVIEW.md).

A project with preview addresses switched on (preview.py) can also publish a backend to its preview side. It runs as its own
function, sd-<slug>_preview (an underscore never occurs in a slug, so this can never be another student's web function), and the
gateway sends a request to it when the request came in on <slug>-preview.<RootDomain> (the backend route function sets
x-class-side; see gateway.py).

State lives on the token item, inside the live backend's record: item["backend"]["preview"] = {state, function_name, runtime,
handler, pending_sha, deployed_at, error}. The teacher's switch, the run allowance and the requests-at-once limit are the live
backend's: a preview never doubles a student's runs.

What a preview function gets, each time a preview is published:
  - the student's own variables, copied from the live function (none when there is no live function yet);
  - class AI and class knowledge as on the live side (the same allowance and the same shelves);
  - class storage with its OWN key (cs_<slug>_p.<secret>), so preview data lives apart from the live data, in a space of the same size,
    with the operations allowance shared (storage.py);
  - sign-in with return addresses on the preview host (auth.py adds them to the app's client);
  - no AWS extras (capabilities.py): it runs with the plain sandbox role, so a preview can never touch a granted queue, table or bucket.
Background jobs and scheduled runs stay on the live side.
"""
import hashlib
import io
import os
import zipfile

from botocore.exceptions import ClientError

import backends
import preview as preview_mod
from portal import PortalError

SUFFIX = "_preview"


def function_name(slug):
    return backends.function_name(slug) + SUFFIX


def upload_key(slug):
    return f"uploads/{slug}-backend-preview.zip"


def settings(item):
    return dict(backends.settings(item).get("preview") or {})


def _save(item, **fields):
    return backends._save(item, preview={**settings(item), **fields})


def _require(item, now):
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform. Ask an admin.")
    backends._require_can_deploy(item, now)


def view(item):
    p = settings(item)
    return {"state": p.get("state", "none"), "runtime": p.get("runtime", ""), "deployed_at": p.get("deployed_at"), "error": p.get("error", "")}


def upload_url(item, now):
    _require(item, now)
    url = backends.client("s3").generate_presigned_url(
        "put_object", Params={"Bucket": os.environ["BUCKET"], "Key": upload_key(item["slug"])}, ExpiresIn=600)
    return {"uploadUrl": url, "maxBytes": backends.MAX_ZIP_BYTES}


def _platform_names(item):
    """Every variable name the platform sets on the live function, so the student's own variables can be told apart."""
    import ai
    import auth
    import capabilities
    import knowledge
    import storage
    names = set(ai.AI_ENV_NAMES) | set(storage.ENV_NAMES) | set(knowledge.ENV_NAMES) | set(auth.ENV_NAMES)
    names |= set(capabilities.env_for(item))
    return names


def environment(item):
    """The variables a preview function runs with (see the module notes)."""
    import ai
    import auth
    import knowledge
    import storage
    own = {}
    live = backends.settings(item).get("function_name")
    if live:
        try:
            platform = _platform_names(item)
            own = {k: v for k, v in backends._current_env(live).items() if k not in platform}
        except ClientError as e:
            print(f"could not read the live variables of {live}: {e}")  # not fatal: the preview publishes without the student's own variables
    item = storage.ensure_preview_key(item)
    item = auth.ensure_preview_addresses(item)
    return item, {**own, **ai.env_for(item), **knowledge.env_for(item), **storage.preview_env_for(item), **auth.preview_env_for(item)}


def publish(item, now, keep=True):
    _require(item, now)
    bucket, slug = os.environ["BUCKET"], item["slug"]
    key, s3 = upload_key(slug), backends.client("s3")
    try:
        size = s3.head_object(Bucket=bucket, Key=key)["ContentLength"]
    except ClientError as e:
        if e.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
            raise PortalError(400, "No upload found. Upload your backend zip first.")
        raise
    if size > backends.MAX_ZIP_BYTES:
        s3.delete_object(Bucket=bucket, Key=key)
        raise PortalError(400, f"The zip is {size // 1048576} MB; the limit is {backends.MAX_ZIP_BYTES // 1048576} MB.")
    body = s3.get_object(Bucket=bucket, Key=key)["Body"].read()
    try:
        runtime, handler = backends.inspect_zip(zipfile.ZipFile(io.BytesIO(body)))
    except zipfile.BadZipFile:
        raise PortalError(400, "Upload is not a valid zip file.")

    import ai
    p, name, lam = settings(item), function_name(slug), backends.client("lambda")
    item, variables = environment(item)
    if len(variables) > backends.MAX_ENV_VARS or sum(len(k) + len(v) for k, v in variables.items()) > backends.MAX_ENV_BYTES:
        raise PortalError(400, "Your variables are too many or too large for the preview backend. Remove some in the portal, then publish again.")
    try:
        if p.get("function_name"):
            if p.get("runtime") and p["runtime"] != runtime:
                raise PortalError(400, "You switched runtime. Remove the preview backend first, then publish again.")
            lam.update_function_code(FunctionName=name, S3Bucket=bucket, S3Key=key)
            p["env_pending"] = True  # the variables follow once the code update has finished (Lambda refuses two updates at once)
        else:
            lam.create_function(
                FunctionName=name, Runtime=runtime, Role=os.environ["SANDBOX_ROLE_ARN"], Handler=handler,
                Code={"S3Bucket": bucket, "S3Key": key}, MemorySize=backends.MEMORY_MB, Timeout=ai.timeout_for(item),
                Description=f"Student preview backend for {slug}", Tags={"managed-by": "student-deploy", "slug": slug, "side": "preview"},
                **({"Environment": {"Variables": variables}} if variables else {}))
            backends._prepare_function(name, backends.settings(item).get("enabled", False))
            p["env_pending"] = False
    except ClientError as e:
        raise PortalError(502, f"Could not deploy your preview backend: {e.response['Error'].get('Message', 'AWS error')}")
    item = _save(item, state="creating", runtime=runtime, handler=handler, function_name=name, env_pending=p["env_pending"],
                 pending_sha=hashlib.sha256(body).hexdigest(), error="")
    import releases
    if keep:
        if releases.keep_candidate(slug, "backend", key):  # what Make live publishes to the live backend (releases.py)
            item = releases.note_candidate(item, "backend", now)
    else:
        try:
            s3.delete_object(Bucket=bucket, Key=key)
        except Exception:  # noqa: BLE001 best-effort cleanup after seeding
            pass
    return item


def advance(item, now):
    """Poll step: creating -> ready (or failed). Safe to call repeatedly; the variables are written once the code update finished."""
    p = settings(item)
    if p.get("state") != "creating":
        return item
    lam = backends.client("lambda")
    try:
        config = lam.get_function(FunctionName=p["function_name"])["Configuration"]
    except ClientError as e:
        raise PortalError(502, f"Could not check your preview backend: {e.response['Error'].get('Message', 'AWS error')}")
    state, update = config.get("State"), config.get("LastUpdateStatus")
    if state == "Failed" or update == "Failed":
        return _save(item, state="failed", error=config.get("StateReason") or config.get("LastUpdateStatusReason") or "Deployment failed.")
    if state != "Active" or update not in (None, "Successful"):
        return item
    if p.get("env_pending"):
        import ai
        item, variables = environment(item)
        try:
            lam.update_function_configuration(FunctionName=p["function_name"], Environment={"Variables": variables},
                                              MemorySize=backends.MEMORY_MB, Timeout=ai.timeout_for(item))
        except ClientError as e:
            if e.response["Error"]["Code"] != "ResourceConflictException":
                raise PortalError(502, f"Could not update your preview backend: {e.response['Error'].get('Message', 'AWS error')}")
            return item  # still busy: the next poll tries again
        return _save(item, env_pending=False)  # stays "creating" until the next poll sees this update finish
    return _save(item, state="ready", deployed_at=now, code_sha256=p.get("pending_sha", ""), error="")


def remove(item):
    """Delete the preview function and its logs. Called by the student, and whenever the live backend is removed."""
    name = settings(item).get("function_name")
    if name:
        try:
            backends.client("lambda").delete_function(FunctionName=name)
        except ClientError as e:
            if e.response["Error"]["Code"] != "ResourceNotFoundException":
                raise PortalError(502, f"Could not remove your preview backend: {e.response['Error'].get('Message', 'AWS error')}")
        try:
            backends.client("logs").delete_log_group(logGroupName=f"/aws/lambda/{name}")
        except ClientError:
            pass
    b = backends.settings(item)
    b.pop("preview", None)
    from portal import db
    return db().update(item["pk"], {"backend": b})


def apply_switch(item, enabled):
    """The teacher's on/off switch reaches the preview function too."""
    name = settings(item).get("function_name")
    if name:
        backends._apply_concurrency(name, enabled)
