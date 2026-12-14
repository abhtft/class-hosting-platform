# Student media resource folder (`resources/`)

**Status:** Phase M1 (local resource folder) built (kit only, `2.21.0-dev`, no AWS change). Design: [future/MEDIA_RESOURCE_PLAN.md](future/MEDIA_RESOURCE_PLAN.md); testing: [learning/testing/MEDIA_TESTING.md](learning/testing/MEDIA_TESTING.md).

## 1. What it is

Students put their own photos, videos, audio and PDFs inside `resources/` in their project. A single catalog file (`resources/catalog.json`) is the contract between the student, the AI editor, `npm run check`, and the build step:

- **`npm run media`** scans `resources/` (outside `resources/private/`), computes `sha256`, `bytes`, magic-byte `type`, `kind` and image `width` / `height`, reconciles with `resources/catalog.json` (matching renames by SHA-256 first, then by path, and keeping human-written descriptions), and copies approved items into `frontend/public/media/` (git-ignored) + `frontend/src/media.gen.json`.
- **Automatic build step:** `predev` and `prebuild` (in both root `package.json` and `frontend/package.json`) run `node tools/media.mjs --build`, so local `npm run dev`, `npm run build`, `npm run deploy` and GitHub Actions deploys all produce `frontend/public/media/` and `frontend/src/media.gen.json` automatically.
- **EXIF / GPS stripping:** JPEG (`APP1` EXIF/XMP/GPS, `APP12`, `APP13`, `COM`, other non-color `APPn`), PNG (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`), and WebP (`EXIF`, `XMP ` chunks + `VP8X` flags) have metadata stripped in the published copies while originals in `resources/` remain untouched.
- **Site component:** `<Media id="..." />` and `media('id')` (exported from `frontend/src/platform/`) render images (lazy-loaded with explicit dimensions and `alt`), `<video controls preload="metadata">`, `<audio controls preload="metadata">`, or PDF links.

## 2. Safety and check rules (`npm run check`)

- **Schema:** `resources/catalog.json` is validated against `tools/media/catalog.schema.json`.
- **Consent (R7):** `people: "children"` with `publish: true` is an **error** unless `consent: "yes"`. If `frontend/src/site.json` has `audience.under18: true`, any item with `people !== "none"` and `publish: true` without `consent: "yes"` is an **error**.
- **Accessibility:** Ready+published images with empty `alt` (unless `decorative: true`) are an **error**.
- **Code hygiene:** Using an unknown media `id` or hard-coding a raw `/media/...` path is an **error**.
- **File safety:** Disallowed/unsafe file extensions (`.exe`, `.html`, `.js`, `.zip`, etc.), disguised executables/HTML/ZIPs, and unsafe SVGs (scripts, event handlers, `<foreignObject>`, `<image>`, outside links) are **errors**.
- **Size limits:** Non-video files over 5 MB are an **error**; images over 500 KB warn; videos over 20 MB warn (suggesting a YouTube link); `resources/` over 50 MB warns (project sync limit).
- **Privacy exclusions:** `resources/private/` and `frontend/public/media/` are excluded in `.gitignore` and `.syncignore`.

## 3. Commands and editor tools

| Command / tool | What it does |
|---|---|
| `npm run media` / `media_scan` | Scan `resources/`, update `resources/catalog.json`, build `public/media/` + `media.gen.json`. |
| `npm run media -- status` / `media_status` | Read-only summary of catalog counts, unscanned/missing files and warnings. |
| `npm run media -- --dry-run` | Preview changes without writing files. |
| `npm run media -- --prune` | Remove catalog entries whose files were deleted on disk (asks first; `--yes` skips prompt). |

## 4. Next phases (not built yet)

- **M2a (Drive by hand):** `npm run media -- import <folder or zip> [--sheet catalog.csv]`.
- **M2b (Drive linked):** `link-drive` / `pull` via portal + Chatwoot worker (planned for after the AWS account migration).
