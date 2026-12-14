# Your app's media (`resources/`)

Put your own pictures, videos, audio and PDFs in subfolders here (for example `resources/images/`, `resources/video/`, `resources/audio/`, `resources/docs/`), then run `npm run media` (or ask your AI assistant).

- `catalog.json` describes each file so your AI assistant knows what is in it and where to use it.
- Keep files under **5 MB** each (and images under **500 KB** when possible so pages load fast on phones).
- Put reference-only files you never want published in `resources/private/` (it is never committed to git, synced, or copied into the website).
- Never put secrets, passwords or ID cards here. Photos of children need `consent: "yes"` before they can be published; EXIF/GPS location data is stripped automatically when the site builds.
