# Plan: stronger design and outside APIs for student projects

Status: **draft, waiting for approval. No code written.** Written 2026-12-04 against kit 2.14.0.

## Goal

Student projects built through the `class-platform` tools should look better and be able to use maps and other outside services, without weakening the add-on safety rules ([ADDONS.md](../ADDONS.md)).

## What already works (no change needed)

- Add-ons: teacher-approved skills, pinned modules and app files.
- A student backend may call public HTTPS APIs; secrets go in portal environment variables.
- The AI rules already have a short "Calling other services" section.

## Priorities

| Priority | Phase | Why this order | Size |
|---|---|---|---|
| P1 | Close the Google key gap | A real safety hole today | Small |
| P2 | Better design | Helps every student project | Medium |
| P3 | Maps and outside APIs | Helps the projects that need it | Medium |
| P4 | Release and live check | One publish for P1 to P3 | Small |

### P1: Close the Google key gap

`tools/check.mjs` does not detect Google keys (`AIza...`), so a hardcoded Gemini or Maps key passes.

- A Google key in `backend/` or any file outside the site: **error** (use a portal environment variable).
- A Google key in `frontend/`: **warning**, not an error. Some browser keys are public by design (Maps, Firebase) and the checker cannot tell them apart. The warning says to restrict the key to the project's own site and to the needed API only, or remove it.

**Done:** test fixtures prove both cases; no warning or error on the starter.

### P2: Better design

1. **Baseline first:** build three fixed prompts (portfolio, shop page, dashboard) in `test_claude` with the current kit and keep screenshots.
2. Add three skills:
   - `themes`: three or four ready colour and type themes as CSS variables.
   - `landing-page`: section order and layout recipe for a school, shop or event page.
   - `ui-review`: a checklist the AI runs on its own page before saying it is finished.
3. Point to them in the "Add-ons" section of the AI rules.

**Done:** the same three prompts, rebuilt with the new skills, look clearly better side by side (owner judges). A skill that makes no visible difference is dropped.

### P3: Maps and outside APIs

1. Skill `maps`: first choice is the keyless "share and embed" frame from Google Maps; Leaflet when the page needs its own markers; accessibility and attribution.
2. Module `leaflet` (1.9.4, BSD-2-Clause). Do **not** use `react-leaflet` (5.0.0 is Hippocratic-2.1, not an accepted licence).
3. App add-on `map`: one ready `ClassMap.tsx` using OpenStreetMap tiles with attribution. A file is needed because add-on guide text may not contain web links.
4. Skill `external-api`: backend call with a timeout, caching, loading and error states, secrets in portal variables.
5. Add one line about maps to "Calling other services" in the AI rules.

To settle while building:

- `leaflet` ships no TypeScript types: add a small declaration file in the `map` add-on, or pin the types package as a second module.
- An app add-on must change at least one line of the page or a starter file. Pick the smallest edit.
- Skill text may not contain the words "API key"; write "secret value".
- OpenStreetMap's public tiles are for light use only; the guide must say so.

**Done:** in `test_claude`, a live page shows a map with a marker, and a backend route returns data from a public API.

### P4: Release and live check

- Bump the shared version, run `node starter/addons/pin.mjs`, record the kit hash, update the add-on counts in `tests/test_addons.mjs`.
- Run the full test suite, then publish the kit (**owner approval needed**, this changes the live portal).
- Live check in `test_claude`.
- Update `docs/ADDONS.md`, `docs/STUDENT_KIT.md`, `docs/DECISIONS.md` and `CHANGELOG.md`.

**Done:** `test_claude` syncs the new kit and the P2 and P3 checks pass there.

**Cost:** no new AWS resource.

## Later, only on demand

| Item | Start when |
|---|---|
| Teacher Add-ons tab ([FUTURE.md](../FUTURE.md) section 6) | Pilot teachers ask to switch add-ons per class |
| Google Maps JavaScript API with a student's own browser key | A project needs more than embed or Leaflet; check billing and age rules first |
| Teacher-held shared Maps access (`class_maps`, like `class_ai`, with caps) | Several classes need it and the teacher accepts the cost |
| UI kit (Tailwind based) | A one-day trial shows its packages pass the pinning check |

## Not doing

- **Figma inside the platform:** a student can connect Figma's own tool server in their editor.
- **Public plugin or skill stores:** outside text would instruct the student's AI.

## Before starting

Commit or set aside the unrelated uncommitted People changes, so the kit change stays separate.
