# Teacher footer: a required "powered by" line for student sites

> **Status: DRAFT for owner review. No code written.** Written 2026-12-04. Execution starts only after the owner answers section 4 and approves the plan.

## 1. The request

The teacher (owner) wants:

- An **optional** footer block that the teacher can switch on in the teacher portal.
- The block holds: a text line (for example "Website developed by <company>"), a WhatsApp number, and a Google Maps link. It matches the look of the current footer in the owner's screenshot (text, then a WhatsApp icon and a location icon).
- When the switch is on, **every site a student publishes through the platform carries this block as a fixed base**, so that all work points back to one developer.
- When the switch is off, nothing changes.

## 2. What exists today (checked in the repo)

- **The footer in the screenshot is not in this repository.** Searches for "developed by", "footer", "wa.me", and "whatsapp" in `web/`, `lambda/`, and `starter/` find nothing relevant. The screenshot probably comes from a site the owner built another way. So this is **new work**; there is no code to copy.
- **Student projects** come from the starter kit (`starter/template/`). Students own `frontend/` and `backend/`. The kit owns the files listed in `starter/template/platform.json` (`AGENTS.md`, `tools/`, and others) and replaces them on sync. A teacher setting must therefore **not** live in a kit file, or the next sync would overwrite it.
- **Add-ons** (`docs/ADDONS.md`) use a teacher-approved allowlist in the signed kit. They are a good model for "the teacher approves, the student cannot widen it", but they do not fit a footer by themselves, because the footer must be enforced for every site, not only ones where the student asks for it.
- **The teacher portal** is `web/teacher.html` and `web/teacher.js`. Teacher-scope settings are designed in `docs/SETTINGS_PLAN.md` but not built (step S2).
- **Publishing:** `portal-deploy.mjs` runs on the student's machine and uploads the build to the portal. The **server-side upload handler is not yet identified**. Likely candidates are `lambda/app.py` or `lambda/storage_api.py`. This must be confirmed in phase P2 before any code is written there.
- **Conflict to fix:** `starter/template/tools/addons/skills/portfolio-page.md` tells students the footer is "the year and the name". With the teacher footer on, a student would get two footers. The skill text must say the teacher's footer is added automatically.

## 3. Recommendation

**Enforce the footer on the server at publish time, and also tell the student's AI about it.** An AI rule alone can be ignored or removed by a student. A server-side step that rewrites the uploaded `index.html` cannot be skipped by the student's own build, as long as the site is published through the platform.

What this covers and what it does not:

- **Covers:** the HTML shell of every static upload. The block sits outside the React root (`#root`), so it stays on every route of a single-page app.
- **Does not cover:** a site the student hosts somewhere else. This must be stated clearly to the owner.

## 4. Decisions the owner must make

| # | Question | Recommendation |
|---|---|---|
| 1 | Is the footer always required when the switch is on, or only suggested? | **Required.** That is the request. |
| 2 | Is the setting per teacher (all their students) or per student? | **Per teacher** for v1. Per-student override later if needed. |
| 3 | Can a student see that the footer is required? | **Yes**, read-only, with a short reason. Hidden rules feel like a trap. |
| 4 | Logo image in v1? | **No.** Text plus two links only. A logo upload needs storage, which may cost money. Ask first (CLAUDE.md AWS rule). |
| 5 | Apply to existing sites? | **Only on the next publish.** No mass re-publish. |
| 6 | If `index.html` has no `</body>`, what happens? | **Refuse the publish** with a clear message. Do not publish without the footer when it is required. |
| 7 | Tell students in the portal that a teacher's brand line is added to their site? | **Yes**, one line of plain text on the switch. Students should not be surprised. |
| 8 | Should a student be able to remove it when the teacher allows it (a "suggested" mode)? | **Not in v1.** Add later only if the owner wants it. |

## 5. Data and validation

Fields (one record per teacher; the exact store is to be confirmed in P1, see section 9):

| Field | Rule |
|---|---|
| `enabled` | boolean, default `false` |
| `text` | 1 to 80 characters, plain text, HTML-escaped on output, no markup allowed |
| `company_url` | optional; `https://` only; host must be a real host name (no IP address, no `localhost`) |
| `whatsapp` | digits only with country code, 8 to 15 digits (stored without `+` or spaces); rendered as `https://wa.me/<digits>` |
| `maps_url` | optional; `https://` only; host allowlist: `www.google.com` with path `/maps`, `maps.google.com`, `maps.app.goo.gl`, `goo.gl` with path `/maps` |

Output rules:

- Links use `rel="noopener noreferrer"` and `target="_blank"`.
- No script, no external font, no external stylesheet. Styles are inline and scoped to one class prefix (for example `cp-footer-`) so they do not clash with the student's CSS.
- Logs record **which fields changed** (for example `whatsapp, maps_url`), never the values. A phone number is personal data.
- Store the record in the platform database. **Not** in a kit file (sync overwrites it) and **not** in git (it is the teacher's data).

## 6. Injection rules (publish time)

- A pure function `inject_footer(html, config) -> html` is the only place that builds the block. The teacher preview (P3) uses the same function, so the preview equals what is published.
- Insert once, just before `</body>`, between marker comments: `<!-- class-platform:footer start -->` and `<!-- class-platform:footer end -->`.
- **Idempotent:** if the markers already exist, replace the block between them. Never add a second one.
- **Switch off:** return the input unchanged, byte for byte. Test this.
- Apply to `index.html` only. Other assets are not changed.
- No `</body>`: refuse the publish with a clear message (decision 6).

## 7. Phases, with the "done" check for each

Per CLAUDE.md: each phase has a short smoke check. The full live test runs once, after all phases.

| Phase | What | Done when |
|---|---|---|
| **P0. Decisions** | Owner answers section 4. | Answers written into this file. |
| **P1. Data and validators** | Store, validators (section 5), get and set API for the teacher, change logging. | Unit tests pass: phone format, URL allowlist, escaping of `<script>` in `text`, length limits. The module imports. |
| **P2. Publish-time injection** | Confirm the server-side upload handler (section 2). Wire `inject_footer` into it. | Tests pass: idempotent, switch off gives identical bytes, missing `</body>` refuses, escaping holds. Smoke run on `sample-site/index.html`. |
| **P3. Teacher UI** | Card in `web/teacher.html` and `web/teacher.js`: switch, fields, live preview from the shared render function. | Manual check in the browser. Preview output equals the published output for the same input. |
| **P4. Student side and kit** | Read-only "required by your teacher" notice on the student page. Rule in `AGENTS.md` and `PATTERNS.md`. Fix the footer line in `portfolio-page.md`. Kit release. | Kit tests pass (`node tests/run.mjs`). Kit is published only after owner approval (`node setup.mjs publish`). |
| **P5. Checks and docs** | `npm run check` warns if a footer is required and the built `index.html` has no marker. Update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (why server-side), `docs/RUNBOOK.md`, `CHANGELOG.md`. | Docs updated. Check warning tested. |
| **P6. Live test** | On the `test_claude` account, real AWS (per owner's rule for AWS features). Publish with the switch on: check `/`, a deep route, and the CloudFront URL. Then switch off and publish again. | Live result recorded in `docs/RUNBOOK.md`. |

## 8. Risks

- **Student trust.** A forced brand line can feel like advertising. Decision 7 handles the disclosure; the owner decides the tone.
- **Link safety.** The teacher's links appear on every student site. The allowlist in section 5 limits what can be entered, but the teacher is a trusted operator, so this is a guard against mistakes, not against the teacher.
- **Kit sync.** Anything in a kit file is overwritten on sync. Keep the setting in the platform database.
- **Scope creep.** Logos, several contacts, per-page placement, and click analytics are out of v1.
- **AWS cost.** None expected: no new AWS resource is planned. A logo upload (not in v1) would need S3 and must be approved first.

## 9. Open points to confirm during execution

1. The exact server-side handler for static uploads (P2).
2. Where a teacher-level record is stored today: a teacher profile item, or the projects module (`lambda/projects.py`). Check before P1.
3. Whether the existing `teacher.js` settings pattern can host the new card without a new page.

## 10. Out of scope (v1)

- Logo upload.
- More than one contact line or a second map link.
- Per-student override or a "suggested" mode.
- Footer on sites hosted outside the platform.
- Click counting or any analytics.

## 11. Next step

Owner answers section 4. Then P1 starts. No code is written before that approval.
