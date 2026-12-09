"""Plans and applies an app's own stack (phase R2 of docs/future/ADMIN_APPROVAL_PLAN.md), the way the installer plans and applies the
platform (installer/engine.mjs): a change set that is shown, bound to a plan id, and run only with that id.

  start_plan   render the app's template from (its grants + the request) and create a change set (CloudFormation works on it in the
               background; nothing runs)
  read_plan    describe the change set: still creating, failed, or ready with its items, the checks and the plan id
  execute      only with the plan id the teacher saw: describe again, hash again, refuse on any difference, then run it
  stack_state  is the stack done (and its outputs), still working, or failed
  apply        point the app's functions at its own role and add the CLASS_RES_* variables
  sync         (phase R3) bring the stack in line with the grants as they are now: a pause, a resume, a revoked capability.
               These only take access away or give back what the teacher already approved, so they run without a new plan.
  remove       (phase R3) delete the app stack once the app is back on the sandbox role

The portal's own role may only touch stacks named `<platform>-app-*`, and CloudFormation works with the provision role, which can
create nothing but the catalogue's resource types, named `sd-*`, and roles under the app boundary.
"""
import hashlib
import json
import os

from botocore.exceptions import ClientError

import capabilities
from portal import PortalError

_clients = {}  # tests plug in fakes here


def client(name):
    if name not in _clients:
        import boto3
        _clients[name] = boto3.client(name, region_name=os.environ.get("AWS_REGION"))
    return _clients[name]


def _log(what, **details):
    print(json.dumps({"level": "info", "provisioner": what, **details}))


def _aws_message(error):
    return error.response["Error"].get("Message", "AWS error")


def _stack_status(stack):
    """The stack's status, or None when it does not exist (CloudFormation answers ValidationError)."""
    try:
        return client("cloudformation").describe_stacks(StackName=stack)["Stacks"][0]["StackStatus"]
    except ClientError as e:
        if e.response["Error"]["Code"] == "ValidationError":
            return None
        raise


def start_plan(slug, wanted, request_id, attempt=1, paused=()):
    """Create the change set for the app stack holding exactly `wanted` ({id: params}). Returns the plan record to store."""
    if not capabilities.available():
        raise PortalError(503, "This platform has no provisioning yet. The teacher must update it (plan and apply) first.")
    stack = capabilities.stack_name(slug)
    name = f"rr-{request_id}-{attempt}"
    try:
        status = _stack_status(stack)
        kind = "CREATE" if status in (None, "REVIEW_IN_PROGRESS") else "UPDATE"
        if status and status.endswith("_IN_PROGRESS") and status != "REVIEW_IN_PROGRESS":
            raise PortalError(409, "This app's resources are being changed right now. Try again in a minute.")
        created = client("cloudformation").create_change_set(
            StackName=stack, ChangeSetName=name, ChangeSetType=kind, TemplateBody=json.dumps(capabilities.render(slug, wanted, paused, _email_from(wanted))),
            RoleARN=os.environ["PROVISION_ROLE_ARN"], Capabilities=["CAPABILITY_NAMED_IAM"],
            Tags=[{"Key": "class:app", "Value": slug}], Description=f"Resource request {request_id}")
    except ClientError as e:
        raise PortalError(502, f"Could not plan the app's resources: {_aws_message(e)}")
    _log("planned", slug=slug, request_id=request_id, change_set=name, kind=kind)
    return {"status": "creating", "change_set_id": created["Id"], "stack": stack, "kind": kind,
            "wanted": wanted, "permissions": capabilities.permissions_text(wanted, slug)}


def _email_from(wanted):
    """The class's verified sender, for an app stack with `email` (phase R4). A refusal when the teacher has not set one."""
    if "email" not in wanted:
        return ""
    import extras
    sender = extras.email_sender()
    if not sender:
        raise PortalError(409, "E-mail is off: the teacher has not set a verified sender address yet.")
    return sender


def _items(described):
    out = []
    for change in described.get("Changes") or []:
        rc = change.get("ResourceChange") or {}
        out.append({"action": rc.get("Action"), "type": rc.get("ResourceType"), "id": rc.get("LogicalResourceId"),
                    "name": rc.get("PhysicalResourceId") or "", "replacement": rc.get("Replacement") or ""})
    return sorted(out, key=lambda i: (i["id"] or "", i["action"] or ""))


def check(items):
    """Problems that block a plan: a type outside the catalogue, or a data-holding resource that would be removed or replaced."""
    problems = []
    for it in items:
        if it["type"] not in capabilities.ALLOWED_TYPES:
            problems.append(f"{it['id']}: {it['type']} is not a type the catalogue allows")
        if it["type"] in capabilities.STATEFUL_TYPES and (it["action"] == "Remove" or it["replacement"] in ("True", "Conditional")):
            problems.append(f"{it['id']}: would {'remove' if it['action'] == 'Remove' else 'replace'} {it['type']} (its data would be lost)")
    return problems


def plan_id(change_set_id, items):
    return hashlib.sha256((change_set_id + json.dumps(items, sort_keys=True)).encode()).hexdigest()[:16]


def read_plan(plan):
    """Describe the change set. Returns an updated plan record: creating, ready (items, checks, plan id) or failed (reason)."""
    if plan.get("status") != "creating":
        return plan
    try:
        described = client("cloudformation").describe_change_set(ChangeSetName=plan["change_set_id"])
    except ClientError as e:
        return dict(plan, status="failed", error=_aws_message(e))
    status = described.get("Status")
    if status in ("CREATE_PENDING", "CREATE_IN_PROGRESS"):
        return plan
    if status == "FAILED":
        reason = described.get("StatusReason") or "CloudFormation could not plan it."
        if "didn't contain changes" in reason or "No updates are to be performed" in reason:
            return dict(plan, status="ready", items=[], problems=[], plan_id=plan_id(plan["change_set_id"], []), no_change=True)
        return dict(plan, status="failed", error=reason[:500])
    items = _items(described)
    return dict(plan, status="ready", items=items, problems=check(items), plan_id=plan_id(plan["change_set_id"], items))


def execute(plan, shown_plan_id):
    """Run the change set the teacher approved. Refuses unless the id matches what was shown AND what CloudFormation holds now."""
    if plan.get("status") != "ready":
        raise PortalError(409, "The plan is not ready yet. Look again in a few seconds.")
    if plan.get("problems"):
        raise PortalError(409, "This plan is blocked: " + "; ".join(plan["problems"]))
    if not shown_plan_id or shown_plan_id != plan.get("plan_id"):
        raise PortalError(409, "The plan you approved is not the current plan. Reload the page and look again.")
    if plan.get("no_change"):
        return dict(plan, status="executed")
    fresh = read_plan(dict(plan, status="creating"))
    if fresh.get("status") != "ready" or fresh.get("plan_id") != shown_plan_id:
        raise PortalError(409, "The plan changed since it was shown. Reload the page and look again.")
    try:
        client("cloudformation").execute_change_set(ChangeSetName=plan["change_set_id"])
    except ClientError as e:
        raise PortalError(502, f"Could not apply the plan: {_aws_message(e)}")
    _log("executed", stack=plan["stack"], plan_id=shown_plan_id)
    return dict(plan, status="executed")


def is_stale(plan):
    """True when CloudFormation can no longer run this change set (the stack changed after it was made, e.g. a pause)."""
    if not plan or not plan.get("change_set_id") or plan.get("no_change"):
        return False
    try:
        described = client("cloudformation").describe_change_set(ChangeSetName=plan["change_set_id"])
    except ClientError:
        return True
    return described.get("ExecutionStatus") in ("OBSOLETE", "UNAVAILABLE", "EXECUTE_FAILED")


def sync(item):
    """Update the app stack to the grants on the token item (their params, and which are paused). Returns "started", "unchanged",
    "busy" (the stack is changing; try again later) or "none" (no stack). Never adds a capability that was not granted."""
    stack = (item.get("app_stack") or {}).get("stack") or capabilities.stack_name(item["slug"])
    try:
        status = _stack_status(stack)
        if status is None:
            return "none"
        if status.endswith("_IN_PROGRESS"):
            return "busy"
        client("cloudformation").update_stack(
            StackName=stack, TemplateBody=json.dumps(capabilities.render(item["slug"], capabilities.granted_params(item), capabilities.paused_ids(item),
                                                                         _email_from(capabilities.granted_params(item)))),
            RoleARN=os.environ["PROVISION_ROLE_ARN"], Capabilities=["CAPABILITY_NAMED_IAM"], Tags=[{"Key": "class:app", "Value": item["slug"]}])
    except ClientError as e:
        message = _aws_message(e)
        if "No updates are to be performed" in message:
            return "unchanged"
        if "_IN_PROGRESS state" in message:
            return "busy"
        raise PortalError(502, f"Could not change the app's resources: {message}")
    _log("synced", stack=stack, paused=sorted(capabilities.paused_ids(item)))
    return "started"


def remove(stack):
    """Delete an app stack. Data that must outlive it (phase R4: a table, a bucket) is kept by its DeletionPolicy."""
    try:
        if _stack_status(stack) is None:
            return "none"
        client("cloudformation").delete_stack(StackName=stack, RoleARN=os.environ["PROVISION_ROLE_ARN"])
    except ClientError as e:
        raise PortalError(502, f"Could not remove the app's resources: {_aws_message(e)}")
    _log("removed", stack=stack)
    return "started"


def stack_state(stack):
    """("done", outputs) | ("working", None) | ("failed", reason)."""
    try:
        s = client("cloudformation").describe_stacks(StackName=stack)["Stacks"][0]
    except ClientError as e:
        return "failed", _aws_message(e)
    status = s["StackStatus"]
    if status in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
        return "done", {o["OutputKey"]: o["OutputValue"] for o in s.get("Outputs") or []}
    if status.endswith("_IN_PROGRESS"):
        return "working", None
    return "failed", f"{status}: {s.get('StackStatusReason', '')}"[:500]


def apply(item):
    """Point the app's web function (and job function) at its own role and set the CLASS_RES_* variables. A no-op until the student
    has published a backend: publish then uses the role and the variables itself (backends.publish, jobs.sync_function)."""
    import backends
    name = backends.settings(item).get("function_name")
    if not name:
        return item
    try:
        variables = backends._current_env(name)
        for var in capabilities.ENV_NAMES:
            variables.pop(var, None)
        variables.update(capabilities.env_for(item))
        backends.client("lambda").update_function_configuration(FunctionName=name, Role=capabilities.role_for(item),
                                                                Environment={"Variables": variables})
        job = backends.settings(item).get("job_function_name")
        if job:
            backends.client("lambda").update_function_configuration(FunctionName=job, Role=capabilities.role_for(item),
                                                                    Environment={"Variables": dict(variables)})
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceConflictException":
            raise PortalError(409, "The student's function is updating. Look again in a few seconds; nothing is lost.")
        raise PortalError(502, f"Could not update the student's function: {_aws_message(e)}")
    return backends._save(item, env_names=sorted(variables))
