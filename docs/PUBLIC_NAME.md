# A public name for a project

A project's address is set once, when the teacher accepts the request: `<name>.<your domain>`. That first name is often a placeholder (a student is given `claude1`, then builds something and wants `basera`). The teacher can give the project a **public name**. The project keeps its real name for good; the public name is a second address that serves the same site.

## Use it (teacher)

1. Open the project's drawer on the Projects tab. The **Public address** section is under the project token.
2. **Set public name…**, type the name (1 to 30 lowercase letters, digits or hyphens), **Set public name**. A few seconds later `<public name>.<your domain>` shows the site.
3. The student's card, the Playground card, the lead card's consent text and the editor tool's site address now show the public name. **Both addresses keep working.** Share only the public one.
4. **Change public name…** moves to another name (the old name is given back and its copy deleted). **Remove public name…** goes back to one address.

No redeploy is needed: setting the name copies the live site. After that every publish keeps both addresses current.

## What does and does not change for the student

| Nothing changes | Changes |
|---|---|
| The token, the Playground repo and its deploys, the backend and its allowance, class storage, knowledge, AI budget, leads, project sync, the kit | The address shown on the cards and returned by a publish, and the address Google sign-in runs on (see below) |
| The real address (`claude1…`) keeps serving the site | A student who **installed the app on a phone** from the old address keeps that installed copy |
| Class storage, backend data and the project files (they live on the server) | Anything the page keeps **in the browser** (`localStorage`) is per address, so it starts empty on the new one |

## How it works

- **The name is claimed like any site name:** `slug#<public name>` in the table, same rules (not reserved, not taken by a site or a CLI student's name). The lock records which project it belongs to (`alias_of`), so nobody else can ever take that name, and only the owning project can release it.
- **The files are a copy.** `sites/<public name>/` is a copy of `sites/<real name>/`, made when the name is set (it refuses a folder that already holds files, so it never overwrites something unrelated) and refreshed by every publish, by the lead card switch, and when the site comes back online. Taking the site offline deletes the copy; bringing it online makes it again. A failed refresh on publish is a warning to the student, never a failed publish; the next publish repairs it.
- **No router change.** CloudFront already sends `<any label>.<your domain>` to `sites/<label>/` (and `/api` to the gateway by the same label), and the wildcard DNS and certificate already cover every label. That is why this needs no new AWS resource or permission.
- **The backend answers on both names.** The gateway finds a site by its name lock and then works under the project's **real** name, so the run allowance, the counters and the logs are one set, not two.
- **Google sign-in runs on the public name.** A sign-in cookie belongs to one address and Google always returns to one address, so an app with a public name signs visitors in there (`auth.signin_base`). Setting, changing or removing the name moves it (`auth.sync_signin_address`: the same client, the same session key, so nobody is signed out); a login started on the real name is sent to the public name first by the gateway (`gateway.signin_bounce`). A site whose public name was set before this change moves on its next live publish (a publish, Make live, Bring back or Approve that includes the website). People signed in on the real name sign in once more on the public name. If a move fails the name still changes, the publish warns, and the next live publish tries again.
- **Leads:** the lead card accepts a form from either address.
- **Share tags:** a publish writes the public address into the share tags, `robots.txt` and the sitemap of an app that carries the kit baseline.

## Limits and honest risks

- **One public name per project.** Two copies of the files exist for a site with a public name (a few megabytes, cents).
- **The copy can lag** if a refresh fails (the student is told); a new publish fixes it.
- **Two addresses show one site.** Search engines may see duplicates; share only the public name. A redirect from the old address is possible later.
- **Not covered:** a project's own *custom domain* is separate and unchanged (its `/api` reaches the backend under the real name, so a login there is sent to the sign-in address too; proper sign-in on a custom domain is a later task); the real name is never renamed (it keys the stored data), so the Playground repo keeps its name unless you rename it on GitHub (the platform follows a renamed repo).
- **Proven by tests only so far** (`tests/test_alias.py`); the live checklist is in `HANDOFF.md`.

## Where it is in the code

`lambda/alias.py` (set, change, remove), the copy and hooks in `lambda/app.py` (`mirror_site`, `drop_alias_files`, `alias_of`, and `publish(..., alias=)`), the route `POST /api/admin/tokens/{id}/public-name` and `public_slug()` in `lambda/portal.py`, one line in `lambda/gateway.py`, `web/public_name.js`. Tests: `tests/test_alias.py`, `tests/test_public_name_page.mjs`.
