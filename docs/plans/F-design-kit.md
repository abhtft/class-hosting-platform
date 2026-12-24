# F-design-kit: the design talk, a folder for each design, and the deploy guard

Status: **agreed with Ani on 2026-12-24, not built.** Piece 2 of [F-design-previews.md](F-design-previews.md); its decisions hold here and are not reopened.

**Run this only when piece 1 is on `develop`.** Check first: `lambda/designs.py` exists and `portal.view()` returns `designs`. If not, build nothing and end with STATUS blocked.

## Goal

At the start of a new site, the AI asks how many designs the user wants, up to the owner's number, and where they should differ. It builds them, checks that they really look different, and publishes each to its own address. After the pick in the portal, the picked design becomes the project's main code. The next deploy can't put the old one back by mistake.

## Rules for the night

- **Off by default.** While a project's number is 1, nothing is asked and every command, tool and answer is as today.
- Nothing here waits for Ani during the night. A gap is settled by the safest choice that can be undone, listed in "How to test".
- No new package, no download and no browser run at night. The screenshot step is tested with a fake browser.
- `VERSION` stays as it is. Kit files change, so record the new content hash for the current `-dev` version in `tests/kit-versions.json`, as `tests/test_kit.mjs` prints it. Never change the hash of a released version.
- Build the phases in order and commit after each one. If the night ends early, the next run continues with the first unbuilt phase.

## Phase 1: folders, build and deploy in the kit

**Files:** new `starter/template/tools/design.mjs`; `student/portal-deploy.mjs`, `starter/template/package.json`, `starter/template/platform.json` (`managedScripts`), `starter/template/tools/check.mjs`, `starter/template/tools/addons.mjs`, `starter/mcp/server.mjs`.

1. **A design is an overlay.** `designs/<n>/` holds only the files that differ from `frontend/src/`, at the same relative paths, such as `App.tsx`, `styles.css` and one page. `designs/<n>/DESIGN.md` has the agreed direction; its first line goes to the portal as the direction. The rest (logo, words, photos, site details, platform files) comes from `frontend/`, so it stays the same in every design.
2. **`npm run design`** (`tools/design.mjs`):

   | Command | What it does |
   |---|---|
   | (none) | the numbers from the portal, the folders, the addresses, the pick |
   | `-- count 2` | saves how many designs the user wants (`POST /api/student/designs`) |
   | `-- new 1 --direction "..."` | makes `designs/1/` from today's `App.tsx` and `styles.css` |
   | `-- build 1` | builds that design (below) |
   | `-- look` | pictures of every design, for the look-alike check (phase 2) |
   | `-- adopt 2` | moves the picked design into `frontend/src/` |

3. **Building one:** run `node tools/media.mjs --build`, then make `.cache/designs/<n>/` with a copy of `frontend/` (without `node_modules` and `dist`), `platform.json` and `backend/schemas/`. Lay `designs/<n>/` over its `src/`, link `node_modules` to the real one (a junction on Windows, which needs no admin rights) and build with the normal build script, without its pre-step. `.cache/` is already left out of Git and project sync. Refuse overlay paths that leave `src/` or touch `src/platform/`.
4. **`npm run deploy -- --design 2`** (or `--design all`) builds and publishes only that design's website, with the security policy as today. It never sends a backend, and it stops before building when the number is above the user's choice, a pick was made or the site is live. `npm run deploy` without it works as today.
5. **Lettering can differ:** `npm run addons -- add type-friendly --design 2` installs the approved fonts as today and writes the preset's CSS to `designs/2/type-preset.css`; the build adds the import when the main code has none. The rule of one preset per site still holds for the main code and for each design. `addons.json` records them apart.
6. **After the pick,** a website deploy without `--design` compares `token.designs.picked` with `designs/adopted.json`. If the picked design isn't adopted, it stops: "Design 2 was picked. Run `npm run design -- adopt 2` first, or your old design replaces it." `--replace-design` skips this on purpose. After the first Make live the guard is over.
7. **`adopt`** works only for the picked number. It saves the replaced files in `.cache/designs/before-adopt/`, copies the overlay into `frontend/src/`, makes that design's lettering the site's own, writes `designs/adopted.json` (the number and the pick's time) and copies the direction into `SPEC.md`. The other folders stay until the user deletes them.
8. `npm run check` also reads `designs/` with the rules it uses for `frontend/src/`. The `status` command shows one line about designs while the number is above 1.
9. **Editor tool:** `deploy` gets an optional `design`, and a new tool `design` runs the commands above. `adopt` and `count` need `confirm: true` after the user's yes.

**Tests:** new `tests/test_design_kit.mjs` (folders, the overlay, refused paths, the guard, adopt and its saved copy) with `tests/fake_api.py` extended; `test_portal_cli_preview.mjs`, `test_type_presets.mjs`, `test_addons.mjs`, `test_mcp.mjs`, `test_kit.mjs`, `test_project_sync.mjs`.

## Phase 2: the talk and the look-alike check

**Files:** `starter/template/INTERVIEW.md`, `PROMPTS.md`, `LEVELS.md`, `starter/rules/`, `tools/design.mjs`.

1. **When:** a new app, the portal says designs are offered, and no design is made yet. At every build level. It comes after `SPEC.md` has the user's yes and before any page is built.
2. **How many, first:** "Your project can have up to 3 designs to compare. How many do you want: 1, 2 or 3? More designs use more of your AI allowance. If unsure I'll make 3." Save the answer with `count`. With 1, go on as today.
3. **Then four questions in one message.** "Use the defaults" is a full answer.
   1. Where should the designs differ: first screen, colours and mood, lettering, order of sections, movement, photos or drawings? *Default: first screen and colours.*
   2. What must stay the same? *Default: logo, words, photos and the main button.*
   3. Which site do you like, and which don't you? *Default: skip.*
   4. How far apart: close, clearly different, or one that surprises you? *Default: clearly different.*
4. **One direction for each design,** in 3 or 4 short lines in the format of "The design brief". Any two must differ in every area the user chose. Wait for a yes, then write them to `SPEC.md` and each `DESIGN.md`.
5. **Build** only the home page and one inner page of each, with the same words and photos.
6. **Look-alike check:** `npm run design -- look` builds the designs, opens them with the browser that `tools/visit.mjs` already installs, and saves phone and computer pictures of both pages in `.cache/designs/look/`. The AI looks at the phone pictures side by side and names what differs. A pair that looks alike is redone **once**; if it still does, the AI says so.
7. Publish with `--design all`, give the addresses, and say that the pick is in the portal and nothing is live. After the pick: `adopt`, then the remaining pages and the backend.

**Tests:** `test_kit.mjs` (INTERVIEW.md holds the number question, the four questions with defaults, the yes and the one redo; every rules file points to it), `test_prompts.mjs`, and the look step with a fake browser.

## Phase 3: sites built in a Claude chat

**Files:** `lambda/connector.py`, `lambda/connector_site.py`.

1. Designs are saved in the same draft as `designs/<n>/index.html` and so on, within today's limit of 50 files for everything. Each is a small site of plain pages with its own files.
2. `publish` takes an optional `design` (1 to 3) and sends only that folder, through `designs.py` with the same checks. A normal publish leaves `designs/` out.
3. New tools: `set_design_count` and `adopt_design`, both only after the user's yes. `adopt_design` copies the picked folder to the site's root in the draft, as one saved version.
4. After a pick, a normal publish answers 409 until `adopt_design` was used. Adopting also marks the preview as the chat's own, so the next publish doesn't report that it came from somewhere else.
5. `undo` leaves everything in `designs/` alone. Without this it would delete the designs from the draft, because they are never part of a normal publish.
6. `site_status` and the connector's instructions explain designs, the number question and the four questions, only while designs are offered or one was picked and not adopted.

**Tests:** `test_connector_site.py` and `test_connector.py` (save, publish one design, the limits, the guard, adopt, undo keeps `designs/`, and no change at 1).

## Phase 4: docs

`docs/STUDENT_KIT.md`, `docs/CLAUDE_CONNECTOR.md`, `docs/PREVIEW.md`, `CHANGELOG.md`, the `F-design-kit` row in `FEATURES.md`, and "How to test" below.

## Hard limits

- The kit, the editor tool and the connector can never pick a design or make anything live.
- `adopt` never deletes a design folder, and it always keeps a copy of what it replaces.
- No change to `template.yaml`, IAM or the portal's screens, and no new package in the kit.
- Projects at 1 and kits not yet updated work as today. An older kit has no guard: its next deploy replaces the picked design on the preview, never on the live site.
- `node tests/run.mjs` passes at the end.

## How to test

Outline; the night run completes it. Closing the pull request drops the whole piece.

**First, on dev:** piece 1 is merged, applied and tested. Then `plan`, `apply` and `portal-publish`, and take the development kit into a new `zz-` project (`npm run kit update -- --dev`).

1. Set the project's number to 3, start a new site with the AI and give a short idea. It asks how many designs, then the four questions, then shows one direction for each and waits.
2. Say 2. The portal shows 2, and the AI builds two.
3. **Do they really look different?** Open them side by side in the portal's phone view. Someone who hasn't seen them should be able to say in a few words how they differ. If not, note which area looked the same, and don't merge until the talk is improved.
4. Pick design 2 in the portal, then run `npm run deploy` without adopting: it stops and says what to do.
5. Adopt it and deploy. The preview looks like design 2, now from the main code.
6. Finish a page, deploy, and press Make live in the portal.
7. Repeat steps 1 to 5 in a Claude chat with the connector on another `zz-` project. Also try undo, and check that the designs are still in the draft.
8. A project at 1 is asked nothing new.

## Left out

Mixing parts of two designs, designs for a redesign, pictures in designs made in a Claude chat, and a different backend for each design.
