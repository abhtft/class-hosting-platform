# F-client-add-lead: Add lead works in the client app
**PRs:** #PRNUM (plan)

Criticality: **critical**. Size: small, two checkpoints. One permission change in `template.yaml`. No kit change.

## Problem

In the client app, **Add lead** with a new phone number shows "Failed to fetch" and saves nothing. For a person already in the list it shows the same message, but the change is saved, so people press again. In the code since 3.1.0. Seen on live on 25 December 2026.

## Cause (confirmed in the code and in the live log)

- The route calls `leads.new_lead` or `leads.merge_lead` (`lambda/lead_clients.py`, lines 569 and 574). Both write with `put`: `lead#...` and `person#...` for a new lead, `person#...` after a merge.
- The portal function may put only `leadbiz#*` and `leadmember#*` items in the leads table (`template.yaml`, line 2810). It may already update and delete any lead.
- The refused write is not a `PortalError`, so the answer has no CORS header (`lambda/portal.py`, line 851) and the browser hides the reason.

## Decisions

1. **Allow the write in place:** add `lead#*` and `person#*` to that condition. The portal function can already change and delete leads, so this adds little power. Sending these through the leads function would be a bigger change for the same result.
2. **An unexpected error on a client route is answered, not thrown:** status 500, "Something went wrong. Please try again.", with the CORS headers. The log gets the route and the error's type, never the person's details.
3. **Order of writes in `new_lead` and `merge_lead` stays.** Other sources use them.

## CP1: the permission

- Change the condition and its comment in `template.yaml`.
- Follow every `put` into the leads table that the portal function can reach. List them in the PR. Add only the keys that are really written.
- New `tests/test_template_client_leads.py`: the four prefixes are there and no wildcard covers the whole table.

## CP2: errors the client can read

- In the `/api/client/` block of `lambda/portal.py`, catch other exceptions as in decision 2.
- In the client app, a failed save keeps what was typed and shows the message. Check that it does; change it only if not.
- Tests in `tests/test_lead_clients.py`: a store that refuses the write gives a 500 with CORS headers for the app's own address, none for a stranger's, and no phone number in the log.
- A new person and a known person are both saved once.

## Done when

The tests and the full suite pass, and `docs/LEADS.md` is still right.

## How to test (morning, dev)

1. Dev `plan`: one changed policy on the portal function, no data resource replaced. Then `apply`.
2. Sign in to the dev client app as a test business. **Add lead** with a new test number: the lead is in the list and in the portal's Leads tab.
3. Add the same number again with another interest: still one lead, with both interests, and no error.

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
