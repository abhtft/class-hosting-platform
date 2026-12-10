# Keeping the app fast

`npm run check` warns about a picture over 500 KB and a built bundle over 800 KB. This guide says what to do about it.

## Pictures
- Resize to the size they are shown at, twice that for sharp phone screens (about 1600 pixels wide at most). Save photos as `.webp` or `.jpg`, drawings as `.svg` or `.png`.
- Set `width` and `height` on every `<img>` so the page does not jump while it loads, add `loading="lazy"` below the first screen, and always write `alt` text (an empty `alt=""` for pure decoration).
- Never put a photo straight from a phone camera (3 to 8 MB) into `public/`.

## Code
- Load a big part only when it is used: `const Chart = lazy(() => import('./Chart'))` with `<Suspense fallback="Loading...">`, for a page or a chart that few visitors open.
- Remove packages you do not use (`npm run build` shows the size). Prefer the platform's own pieces (router, dialogs, toasts) over adding a second library for the same job.
- Do not load fonts or scripts from other websites: they slow the page and send the visitor's address to a stranger. Self-host (the Inter add-on does).

## Backend calls
- Call the backend once per screen, not once per item; load lists in pages of 20 to 50.
- Show something at once (a loading line, the last known data) while a call runs; the class AI can take several seconds.

## Measure
- Open the built site in the browser's developer tools: the Network tab shows sizes and the Lighthouse tab gives a score. Fix the biggest item first. Do not add a measuring package to the app unless the student asks.
