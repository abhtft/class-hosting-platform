# F-design-previews: compare up to three designs of a new site and pick one

Status: **agreed with Ani on 2026-12-24, not built.** Checked against `develop` at `887dcf4` (3.2.0-dev). Built by night runs in two pieces, each tested on its own:

| Piece | Plan | What it gives |
|---|---|---|
| 1 | this file, `F-design-previews` | the number of designs, an address for each design, the pick, the clean-up and the portal screens. Designs can be uploaded by hand |
| 2 | [F-design-kit.md](F-design-kit.md), `F-design-kit` | the design talk in the kit and the Claude connector, a folder for each design, and the deploy guard after a pick |

Merge piece 1 before piece 2 runs. This run builds **piece 1 only**.

## Goal

For the first version of a new website, a person compares up to three real designs, each on its own private address, and picks one in the portal. The picked design becomes the project's normal preview. Make live, the 10 versions and Bring back then work exactly as today ([PREVIEW.md](../PREVIEW.md)).

## Decisions (all settled, do not reopen)

1. Each design has its own address: `<slug>-preview-1`, `-2` and `-3` under the root domain.
2. All designs share the project's one preview backend.
3. A design is the home page and one inner page, not the whole site.
4. A pick becomes the normal preview. It never goes live by itself: Make live stays the only way.
5. Each design's code has its own folder in one project (piece 2).
6. A project starts at 1, which means no designs to compare. The owner or an admin raises it to 2 or 3.
7. The talk about where designs differ happens in the AI tool; the portal shows the result (piece 2).
8. Only the latest of each design is kept. The 10 versions start with the picked design.
9. Only a person signed in to the portal picks. Never the portal token, and not the client app.
10. Designs that were not picked are deleted 30 days after the pick.
11. Designs are offered until the project's first Make live.
12. **The owner's number is a maximum, and the user may choose fewer.** The AI asks at the start of a build (piece 2), and the user can change it in their account until they pick.
13. No trial first: Ani chose on 24 Dec to build straight away. "How to test" checks whether the designs really look different.

Settled earlier and still true: a live site changes only through Make live; previews stay on for people's own development; Copy to dev copies the live version, so designs don't travel with it.

## Rules for the night

- **Off by default.** Every project has the number 1 until someone raises it. With 1, every screen, route and answer is as today. There is no new template parameter and no new AWS resource.
- Editing `template.yaml` (the two CloudFront functions named below) is part of this plan and is approved. Applying it is Ani's step.
- Nothing here waits for Ani during the night. A gap in this plan is settled by the safest choice that can be undone, listed under "Choices made at night" in "How to test".
- Build the phases in order and commit after each one. If the night ends early, the next run continues with the first unbuilt phase.
- No new package. The portal build needs `portal/node_modules`. If it is missing, write the portal sources and their tests, leave `web/app/` alone, and name the missing build in the questions.
- **Before the first apply on dev, today's preview must pass its own dev test** (the `F-preview` rows in [FEATURES.md](../../FEATURES.md)). That is Ani's step and does not hold back the build.

## Phase 1: the number, the names and the addresses

**Files:** new `lambda/designs.py`; `lambda/portal.py`, `lambda/student_limits.py`, `lambda/access.py`, `lambda/gateway.py`, `template.yaml`, `config/settings.json`, `admin.mjs`.

1. **Settings** (`config/settings.json`, then `python3 tools/gen_settings.py`): `designs.perProject` (whole number, default 1, 1 to 3) and `designs.keepDays` (default 30, 1 to 90). Copy the shape of `traces.dailyLimit`, in a new group `designs`.
2. **The record** on the project's item, `item["designs"]`:
   - `max`: the owner's number. Missing means 1.
   - `want`: how many the user chose. Missing means not chosen yet.
   - `items`: `{"1": {"at", "files", "direction"}}`, one entry for each design published.
   - `picked`: `{"n", "at", "by", "who"}`, or missing.
   - `closed_at`: when the clean-up first saw that the project went live without a pick.
3. **`designs.py`**, in the style of `preview.py` and `releases.py`:
   - `count(item)` is the smaller of `max` and `want` (or `max` when `want` is missing).
   - `offered(item)` is true when previews are on, `count` is 2 or 3, the project was never live (`last_deploy_at` and `release.history` both empty) and nothing is picked.
   - `set_max(item, n)`: 1 to 3, 409 once the project has been live. `set_want(item, n)`: 1 to `max`, 409 after a pick or once live.
   - Lowering a number deletes nothing. A design above the number can't be published again or picked, and it comes back if the number goes up again.
   - `view(item)`: `available`, `max`, `want`, `count`, `offered`, `picked`, `deleted_on`, and `items` (number, address, date, files, direction, `usable`). `portal.view()` returns it as `designs`.
4. **Routes:**

   | Route | Who | Body |
   |---|---|---|
   | `POST /api/admin/tokens/{id}/designs` | owner and admins, like the other limits | `{"max": 1..3}` |
   | `POST /api/student/google/sites/{id}/designs` | a signed-in person on the project (`access.py`) | `{"want": 1..max}` |
   | `POST /api/student/designs` | the project's token, so an AI tool can save the user's answer | `{"want": 1..max}` |

   `create_token` also takes an optional `designs_max`, so the number can be set when a project is made.
5. **Asking for more:** `student_limits.rows` gets one number row, key `designs.perProject`, group and label "Designs to compare", only while previews are on and the project was never live. Its setter is `designs.set_max`. The request then reaches the Inbox with no other change.
6. **Reserved names:** `portal.valid_slug` also refuses names that match `-preview-[1-3]$`, for projects and public names, and the messages say so. `admin.mjs add` refuses `-preview` and `-preview-1` to `-preview-3` too. Existing names are not touched.
7. **`RouterFunction`** (`template.yaml`): with previews on, a host `<slug>-preview-<1..3>.<RootDomain>` serves `/previews/<slug>_<n>/...`, with the same single-page fallback and the same `/robots.txt` answer as a preview. Check it before the `-preview.` rule, keep `NAME.test` on the slug, and refuse a slug that ends in `-preview`. An underscore never occurs in a slug, so these folders can't be another project's. With previews off, nothing changes.
8. **`BackendRouteFunction`:** the same hosts go to `/b/<slug>/...` with `x-class-side: preview`. It always sets `x-class-design` to the number, or to `0` on every other host, so a client can't send its own. The managed origin request policy already passes every header on, as it does for `x-class-side`.
9. **Gateway:** on the preview side with a design number, `GET /auth/me` answers `{"user": null, "sign_in": "off"}` and every other `/auth/` path answers 404 `design_no_signin`. Sign-in has one return address, the normal preview's, and works after the pick.

**Tests:** new `tests/test_designs.py` (numbers, who may call what, the view, names, project creation), added as a step in `tests/run.mjs`; the router step there for the new hosts with previews on and off; `test_student_limits.py`, `test_settings.py`, `test_portal.py`, `test_alias.py`, `test_backend.py` for the gateway, `test_template_backend.py`.

**Must not change:** answers for projects at 1 (apart from the new `designs` block in the view), the live and `-preview` hosts, and custom domains.

## Phase 2: publish a design, pick one, clean up

**Files:** `lambda/designs.py`, `lambda/preview.py`, `lambda/app.py`, `lambda/releases.py`, `lambda/portal.py`, `lambda/access.py`.

1. **Publish:** `POST /api/student/designs/{n}/upload-url` and `.../publish` with `{"direction": "..."}` (optional text, 200 characters at most). Same session, active-token check and size limits as a preview publish. Refuse with 409 and a plain reason when `offered` is false or `n` is above `count`.
2. The zip goes to `uploads/preview/<slug>_<n>.zip`, the files to `previews/<slug>_<n>/`, and a private copy to `releases/<slug>/design-<n>/site.zip`. Extend `app.publish`, `preview.folder`, `upload_key`, `site_url`, `cdn_paths` and `mark` with a design number; the calls without one stay byte for byte the same. The corner label says "Design 1". Publishing the same design again replaces it.
3. A design publish never touches `previews/<slug>/`, the candidate, `last_preview_at`, the live site or the preview backend.
4. **Pick:** `POST .../designs/{n}/pick` with `{"confirm": true}`, on the admin route and on the signed-in person's route, never with the token. It needs an active token, no first Make live yet, and a design at or below `count`. It copies the design's kept zip to the normal preview's upload key, publishes it as a normal preview (`keep=True`, `last_preview_at`, `releases.note_candidate`), then saves `picked`. If the publish fails, `picked` is not saved.
5. Until the first Make live, another usable design can be picked instead while it still exists. It replaces the preview, and the 30 days start again. After a pick, designs can't be published.
6. **Unfinished site:** while `last_preview_at` equals `picked.at`, the preview is only the picked design's first pages. `releases.view` then has `design_only: true`, and `make_live` answers 409 with a plain message unless the body has `design_ok: true`. The next preview publish ends this.
7. **Clean-up:** a new `designs.sweep(now)`, called from `portal.sweep`. A project with designs that went live without a pick gets `closed_at`. `designs.keepDays` days after `picked.at` or `closed_at`, it deletes that project's `previews/<slug>_<n>/`, `archive/_previews/<slug>_<n>/` and `releases/<slug>/design-<n>/`, clears `items` and keeps `picked`. This includes the picked design's own address, because its copy is the normal preview by then. It builds each folder name from the project's own slug and a number from 1 to 3, never from stored text, and one failure doesn't stop the others.
8. **Offline and back:** `archive_site` and `restore_site` move the design folders together with the preview.
9. **After an account move**, a design address is empty until it is published again, as a preview is today. The kept zips move with `releases/`, so a pick still works.

**Tests:** `test_designs.py` (publish, replace, refusals, pick, a second pick, a failed pick, the token refused, clean-up on days 29 and 30, offline and back, nothing outside the project's own folders is deleted), `test_preview.py`, `test_releases.py`, `test_lambda.py`.

**Must not change:** versions, Bring back, approval, Copy to dev, and a preview publish without a design number.

## Phase 3: the portal

**Files:** new `portal/src/components/project/DesignsSection.tsx`; `MyProjects.tsx`, `ProjectPage.tsx`, `details/features.tsx`, `UploadCard.tsx`, `ReleaseSection.tsx`, the New project dialog, `lib/student.ts`, `lib/strings.ts`, `portal/whats-new.md`, then the committed build in `web/app/`.

1. **Owner and admins:** a "Designs to compare" control (1, 2, 3) in the project's Features tab, and the same choice, default 1, in New project. Both are hidden while previews are off.
2. **User, in My projects:** a Designs section, shown when `max` is 2 or 3 or something was made. It says "You can compare up to 3 designs. 1 is made." and has a "How many do you want?" choice from 1 to `max`, open until a pick.
3. **A card for each design:** its number, direction and date, Open, Copy link, and **Use this design**. A Phone / Computer switch shows all designs side by side in small frames at 390 and 1280 pixels wide, loaded only when the section is open. On a phone screen the cards stack.
4. **Use this design** asks first. It says that the design replaces the current preview, that nothing goes live, and that the others are deleted after 30 days. After a pick, the picked card says "Picked" and the others show the date they are deleted.
5. **Owner's view:** the same section sits above Versions in the project's Versions tab, on the admin route.
6. **Upload by hand:** while designs are offered, the Upload card has a "Where to" choice, Preview or Design 1 to 3, with an optional direction line. The Upload card uses the token's session, so it has no pick button.
7. **Make live** on a preview that is only the picked design asks once more and then sends `design_ok: true`.
8. House rules as in [PORTAL_APP.md](../PORTAL_APP.md): all words in `strings.ts`, no blue, no inline styles, no old words (`tests/test_old_words.mjs`). Then `npm run build --prefix portal`, and commit `web/app/`.

**Tests:** `App.test.tsx` (the section at 1, 2 and 3; choosing fewer; pick and confirm; after a pick; the second question on Make live), `npm test --prefix portal`, `node tests/run.mjs`.

## Phase 4: docs

- [PREVIEW.md](../PREVIEW.md): a "Several designs" section. `docs/API_REFERENCE.md`: the routes. `CHANGELOG.md` under Unreleased, with what the owner must do. The `F-design-previews` row in `FEATURES.md`.
- "How to test" below: replace the outline with what was really built, and add the choices made at night.

## Hard limits

- Never more than three designs, and never more than the owner's number or the user's choice. The server checks both.
- The token can publish a design. It can never pick one or change the live site.
- No customer data, lead card or chat bubble on a design, and no design in a search engine.
- No change to the kit, the connector, Studio, IAM or `VERSION`.
- `node tests/run.mjs` passes at the end.

## How to test

Outline; the night run completes it. Closing the pull request drops the whole piece.

**First, on dev:**
1. Finish today's preview test (`F-preview`).
2. In the portal's Projects page, search for `-preview-`. A project or public name that ends in `-preview-1`, `-2` or `-3` would lose its address with this change, so rename it first.
3. `plan`, `apply`, `portal-publish`.

**Then, on a new `zz-` project that was never live:**
1. With the number at 1, everything looks as before.
2. Set 3 as the owner. As the user, "up to 3" shows; choose 2, and a third design is refused; choose 3 again.
3. Upload three zips as Design 1, 2 and 3. Each opens on its own address with its label, and `/robots.txt` there says `Disallow: /`.
4. **Do they really look different?** Show the three, on a phone, to someone who hasn't seen them. Ask what differs and which one they would choose. If they can't tell two apart, note which, because piece 2's talk has to fix that.
5. Press Use this design on number 2. The normal preview shows it, and the live address still shows nothing.
6. Press Make live. It asks once more, because only the first pages exist. Publish a fuller preview, and it no longer asks that.
7. After Make live, the site is version 1, and designs can't be published or picked any more.
8. Take the project offline and bring it back. The design addresses go and return with it.

The 30-day clean-up is covered by the tests, because it can't be seen in one day.

## Left out

Mixing parts of two designs, visitor voting, a pick in the client app, versions of each design, a separate backend for each design, designs for a redesign after the first Make live, and starting from a store template.
