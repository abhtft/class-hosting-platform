# Lettering and font styles for student websites: status and plan

> **Checked 25 Dec 2026 (weekly docs run):** the lettering presets were built in #118, released in 3.0.0 and live on prod since 20 Dec. The rest of phase 2 (recipes per kind of site) is not built.

Exported from the plan doc on 17 Dec 2026 for night runs.

Yes, this is worth doing, as a small kit change after the colleague beta: give every site a heading font and an optional script accent, picked by the AI from a short list of tested type presets that fit the kind of site. Real calligraphy-style script works well for one short hero line, and badly for headings, menus or body text.

## Where it stands today

Student sites today get the device’s own font or Inter, and headings use the same font as body text. Checked on the develop branch on 17 December 2026.

- **One font token.** `tokens.css` has `--ui-font` (a system font stack) and nothing for headings. `h1` to `h3` only change size and weight, so every site’s headings look alike.
- **One approved font.** The add-on catalogue has one font module, `font-inter` (Inter, self-hosted through Fontsource, OFL licence). Inter has no Devanagari, so Hindi text falls back to the device’s font.
- **A gap in the design brief.** Since kit 2.22.0 the design brief asks the AI for “a heading font and a body font” and says any `@fontsource-variable/<name>` package is fine. But the add-on rules in `AGENTS.md` say only catalogue packages may be added. So in practice the AI either picks Inter or the device font, or breaks the add-on rule.
- **Hindi is real.** The feedback form, the two-languages skill and the Margdarshak suites already carry Hindi, and the two-languages skill tells the AI to check Devanagari support itself.
- **The guardrails exist.** The visit test already measures what fonts affect: main content within 2.5 s and layout shift 0.1 or less on a phone. The security policy allows `font-src 'self'`, so self-hosted fonts need no policy change. It still allows Google Fonts stylesheets, which no approved path uses.
- **It fits the settled plan.** Phase 2 of “Student apps: creative freedom with quality guardrails” builds recipes per kind of site (coaching, portfolio, shop first). A type preset is a natural part of each recipe.

## Verdict and timing

Worth doing, because type is the cheapest way to make sites in the same kind look different and look made for their owner. A coaching institute, a bakery and a wedding page should not share one heading style.

It is not worth doing before the colleague beta. Sites already look clean, the beta is about a week away, and dev still has portal, preview and AI-routing tests waiting. Type presets are additive and low-risk, so they fit best as the first item of phase 2, built together with the recipes.

What it is not: a free-for-all where the AI pulls any open font it likes. Free choice gives clashing pairs, heavy pages, missing Hindi letters and packages outside the approved list. A short tested list chosen by kind of site gets nearly all of the look with none of that.

## Options compared

Self-hosted open fonts from Fontsource, chosen from presets, win on every point that matters here. All fonts below are OFL-1.1, so sites may bundle and ship them.

| Option | Look | Speed | Privacy | Fits the add-on rules | Verdict |
| --- | --- | --- | --- | --- | --- |
| Google Fonts `<link>` | Any font | An extra site to connect to before text shows | Sends each visitor’s IP address to Google; a German court fined a site for this in 2022 | No: the design brief already forbids it | Rejected |
| Any Fontsource package the AI picks | Any font | Good if the AI is careful, poor if not | Good: files ship with the site | No: breaks the approved-list rule | Rejected |
| Approved Fontsource fonts, AI picks freely | Wide | Good | Good | Yes | Workable, but pairing quality varies |
| Approved Fontsource fonts in tested presets per kind | Wide enough, always paired well | Good, each preset has a size budget | Good | Yes | **Recommended** |
| Lettering drawn as SVG or images by AI | Unique | Fine | Good | Yes | Rejected: AI-drawn letters look rough, cannot be read by screen readers or search, and the logo rules already ban text in SVG |

## Recommended approach: type presets

Six tested presets, each a heading font, the device font for body text, an optional script accent and a Hindi partner. The AI offers the presets that fit the site’s kind inside the existing design brief, and the student picks one.

How it works on a site:

1. Two new tokens beside `--ui-font`: `--ui-font-display` for `h1` to `h3`, and `--ui-font-accent` for one marked hero line. Both fall back to `--ui-font`, so today’s sites look exactly the same.
2. A preset add-on brings its Fontsource packages and one small CSS file that sets those tokens and their size-matched fallbacks.
3. Fontsource splits each font by script, so a Devanagari file downloads only on a page that has Hindi letters.
4. Body text stays on the device font in five of six presets. That keeps reading text fast, and every Android phone already has a Devanagari body font.

File sizes below were measured from the Fontsource 5.3 packages on 17 December 2026, one weight, compressed WOFF2 as browsers download it.

| Preset | Fits these kinds | Headings | Script accent (optional) | Hindi headings | Heading font size, Latin / Devanagari |
| --- | --- | --- | --- | --- | --- |
| Classic and trusted | Coaching institute, tuition | Playfair Display | none | Tiro Devanagari Hindi | 38 KB / 99 KB |
| Clean and modern | Tool, dashboard, portfolio | Inter, bold (body Inter too) | none | device font | 73 KB / none |
| Warm and handmade | Shop, bakery, small business | DM Serif Display | Dancing Script (43 KB) | Kalam | 25 KB / 106 KB |
| Celebration | Event, wedding, invitation | Playfair Display | Great Vibes (43 KB) | Amita, a calligraphic Devanagari | 38 KB / 50 KB |
| Friendly and bright | Quiz, kids’ learning, community | Baloo 2 | none | Baloo 2, the same design in both scripts | 33 KB / 115 KB |
| Bold Hindi-first | Hindi coaching or local business | Rozha One | none | Rozha One, or Yatra One | 18 KB / 73 KB |

Rejected on size: Fraunces (121 KB for one Latin file) and Noto Sans Devanagari as a variable font (207 KB). The budget is 200 KB of font files on one page, counting headings, accent and Hindi together. The heaviest case, Warm and handmade on a Hindi page with its accent, comes to 174 KB. Caveat (75 KB) was dropped from that preset to stay inside it.

## Guardrails

Script lettering stays an accent, and the checks warn before a site gets slow or hard to read.

- **Where script may go:** one short line per page (a hero title or a tagline), 32 px or larger, at most about 6 words. Never body text, menus, buttons, form labels, prices or phone numbers.
- **Two families at most** on a page, not counting the device font, plus the optional accent.
- **No layout jump:** each preset ships fallback faces with size-adjust metrics worked out once at catalogue time, so text does not shift when the font arrives. Fonts use `font-display: swap`, and only the hero heading font is preloaded.
- **Hindi check:** when `<html lang>` is `hi` or the page has Devanagari, the preset must have a Devanagari partner, or the check warns.
- **Contrast and motion** stay as the visit test already checks them. Thin script on a photo is the usual contrast failure, so the hero recipe puts script on a solid or darkened band.
- **The visit test measures the result.** Its existing limits (2.5 s, 0.1 shift) stay the gate, so no new speed rule is needed.

## Decisions for you

Twelve decisions, the ones that shape the design first. Ani took option A on all twelve on 17 December 2026. Building starts only on Ani’s go, after the beta.

| # | Decision point | Proposed answer | Your answer | Status |
| --- | --- | --- | --- | --- |
| D1 | Where fonts come from | **A: self-hosted Fontsource packages, only through the approved add-on list.** B: a Google Fonts link. C: any Fontsource package the AI chooses. | A | Agreed |
| D2 | How the AI chooses | **A: from tested presets, the 2 or 3 that fit the site’s kind, offered in the design brief.** B: any approved font, AI pairs them. C: one fixed preset per kind, no choice. | A | Agreed |
| D3 | Tokens | **A: add `--ui-font-display` (headings) and `--ui-font-accent` (one script line), both falling back to `--ui-font`.** B: only `--ui-font-display`. C: no new tokens, the AI writes CSS. | A | Agreed |
| D4 | How a preset ships | **A: one add-on per preset (its packages plus one CSS file with tokens and fallbacks), which needs a small new add-on kind.** B: one add-on per font plus a presets guide. C: one big add-on with all presets. | A | Agreed |
| D5 | How much script lettering | **A: accent only, one short line per page, 32 px or larger, never body, menus, buttons or forms; the check warns.** B: allowed on all headings. C: no script fonts at all. | A | Agreed |
| D6 | Hindi | **A: every preset has a Devanagari heading partner, downloaded only on pages with Hindi; body Hindi uses the device font.** B: separate Hindi-only presets. C: device fonts for all Hindi. | A | Agreed |
| D7 | Layout shift | **A: fallback metrics worked out once per font at catalogue time and shipped in the preset CSS (works on old apps too).** B: the fontaine Vite plugin, which only reaches new apps because `vite.config.ts` is the student’s file. C: nothing extra. | A | Agreed |
| D8 | Checks | **A: `npm run check` warns on more than 2 families, script outside its places, missing Devanagari, and over 200 KB of fonts; the visit test stays the speed gate.** B: the same, but blocking. C: no new checks. | A | Agreed |
| D9 | Which presets first | **A: the six in this doc.** B: only the three that match phase 2’s first recipes (coaching, portfolio, shop). C: start with two and grow. | A | Agreed |
| D10 | Google Fonts in the security policy | **A: remove the `fonts.googleapis.com` allowance once presets ship.** B: remove it now. C: keep it. | A | Agreed |
| D11 | Existing sites | **A: untouched; a preset is added only on a new design brief or when the student asks.** B: offer a preset during the next kit update. C: apply a default preset by kind. | A | Agreed |
| D12 | When to build | **A: after the beta, as the first item of phase 2 beside the recipes.** B: a small step before the beta (tokens plus 3 presets). C: park it for now. | A | Agreed |

## Boundary for a later build

Written for the picks above; it changes if your answers do. Built on develop in Claude Code, released in the next kit tag.

**Hard constraints**

- Kit change only: no Lambda, AWS or portal change.
- No font loads from another site; every font is OFL-1.1 and pinned by version and checksum through `pin.mjs`.
- A site without a preset looks exactly as it does today.
- No fixed colours or blue; presets change type only.
- Old apps keep working; nothing is applied to them unasked.
- The visit test limits (2.5 s, 0.1 shift, accessibility 90) do not get worse on the starter or the recipe samples.

**Steps**

1. Add `--ui-font-display` and `--ui-font-accent` to `tokens.css`, with `h1` to `h3` using the display token.
2. Add the preset add-on kind (packages plus one CSS file) to `addons.mjs` and its catalogue test.
3. Build the six presets: pin the packages, work out fallback metrics once, write each preset’s CSS and a short guide.
4. Update `INTERVIEW.md` so each design direction names a preset, and fix the Fontsource line that conflicts with the add-on rule; update `frontend-design.md` and `two-languages.md` to match.
5. Add the `npm run check` warnings from D8.
6. Run the visit test on the starter and on one sample per preset, before and after, and record the numbers.
7. Remove the Google Fonts allowance from the security policy (D10), then release.

**Checkpoints (stop and show Ani)**

- **CP0:** one preset on the starter, with visit test numbers before and after, and screenshots on a phone in light and dark, English and Hindi.
- **CP1:** all six presets as screenshots side by side, before the guide and interview text are written.
- **CP2:** the new check warnings on a site that breaks each rule.
- **CP3:** the full visit test table and the release notes, before the kit tag.

## Sources

- The repository `abhtft/class-hosting-platform`, develop branch, read on 17 December 2026: `tokens.css`, `tools/addons/catalog.json`, `INTERVIEW.md`, `starter/rules/AGENTS.md`, `docs/ADDONS.md`, `student/portal-deploy.mjs`, `tools/visit.mjs`.
- The Claude Doc “Student apps: creative freedom with quality guardrails” (phase plan and recipes).
- Font sizes and licences: measured from the Fontsource npm packages (version 5.3.x) on 17 December 2026.
- [Fontsource: Noto Sans Devanagari package](https://www.npmjs.com/package/@fontsource-variable/noto-sans-devanagari), version 5.3.0 (subsets and licence).
- [fontaine](https://github.com/unjs/fontaine) (fallback metrics, MIT).
- [The Register: German court fines a website over Google Fonts](https://www.theregister.com/2022/01/31/website_fine_google_fonts_gdpr/).
