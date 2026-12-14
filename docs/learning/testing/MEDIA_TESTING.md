# Testing media resources (Phase M1)

Manual checklist for Phase M1 (kit only, no AWS change). See [../../MEDIA.md](../../MEDIA.md) and [../../future/MEDIA_RESOURCE_PLAN.md](../../future/MEDIA_RESOURCE_PLAN.md).

## 0. Get a kit

In the repository:

```bash
node starter/build-kit.mjs C:\temp\media-test
cd C:\temp\media-test
npm ci --prefix frontend
```

## 1. Scan, draft, consent and check (no AWS)

1. Drop 3 photos (one phone JPEG with EXIF/GPS, one photo of children, one stock photo) and 1 PDF into `resources/images/` and `resources/docs/`.
2. Run `npm run media`:
   - Expect 4 entries added to `resources/catalog.json` with `status: "new"`, `bytes`, `type`, and image `width` / `height` filled.
   - Expect `frontend/public/media/` to have 0 files and `frontend/src/media.gen.json` to be `{}`.
3. Ask your AI editor: *"Build a home page using my photos from resources/."*
   - Expect the AI to read `resources/catalog.json` (or call `media_status`), draft `title`, `description`, `alt`, `use_when`, `people`, show you a short table, ask you to approve, and ask about `consent` for the children photo (never setting `consent: "yes"` by itself).
4. Approve two (leaving children without `consent: "yes"`, and stock without `licence`), set `status: "ready"`, and run `npm run check`:
   - Expect an **error** (`media-children-consent`) for the children photo without consent.
   - Expect a **warning** (`media-stock-licence`) for the stock photo without a licence.
5. Set `consent: "yes"` (or `publish: false`) on the children photo and add a licence on the stock photo, then run `npm run check` and `npm run dev`:
   - Expect `npm run check` to pass with no media errors.
   - Open the site in the browser and inspect the `<img>` elements: expect the real `alt`, `width`, `height`, and `/media/<id>.<ext>`.
   - Inspect the published JPEG in `frontend/public/media/` (for example with `exiftool` or a hex/EXIF viewer): expect **no EXIF or GPS metadata**, while the original in `resources/images/` still has it.
6. Rename a file in Explorer / Finder and run `npm run media`:
   - Expect `~ renamed <id>` matched by `sha256`, keeping all your descriptions and `alt` text.
7. Delete a file on disk and run `npm run media`:
   - Expect `? missing <id>` reported, entry kept in `resources/catalog.json`.
   - Run `npm run media -- --prune` and confirm: expect the entry removed from `resources/catalog.json`.
8. Deploy (`npm run deploy` and/or push to GitHub):
   - Expect `prebuild` to populate `frontend/public/media/` and `frontend/src/media.gen.json`, and the live site to display the images.
