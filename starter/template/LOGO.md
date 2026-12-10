# The app's logo (for the AI assistant)

Every app gets its own logo when it is created: the browser tab icon, the phone home-screen icon and the picture shown when the link is shared.
Read this when you build a **new** app, when the student asks for a logo or a new look, or when `npm run check` warns that the icons are still the
kit's defaults. Work through the steps in order. The student answers at most two questions; you do the design work, and you **look** at what you
drew before you show it.

Everything lives in two places:

| Path | What it is |
|---|---|
| `brand/brief.json` | The brief (step 1). The student's file. |
| `brand/concepts/1.svg`, `2.svg`, `3.svg` | The ideas (step 3). Keep them: they are small and record what was tried. |
| `brand/logo.svg` | **The master drawing.** Every icon is made from it. |
| `frontend/public/` | The icons `npm run icons` makes from the master (do not draw these by hand). |
| `.cache/logo/sheet.png` | The contact sheet you look at (git and project sync ignore `.cache/`). |

## Step 1: write the brief (no questions yet)

From `SPEC.md` (or what the student said), write `brand/brief.json`:

```json
{
  "name": "Leaf Notes",
  "short_name": "Leaf Notes",
  "purpose": "Short biology notes and quizzes for class 9",
  "audience": "class 9 students",
  "mood": ["calm", "fresh", "friendly"],
  "style": "symbol",
  "symbol": "a leaf; a notebook",
  "colors": { "primary": "#15803d", "background": "#f0fdf4" },
  "avoid": "",
  "chosen": "",
  "why": ""
}
```

- `short_name` is at most 12 characters (it is the name under the phone icon).
- `colors.primary` is the main colour from the spec's "Look"; `colors.background` is the colour behind the logo on a phone (a very light or very dark version of it). Both are `#rrggbb`.
- `style` is `symbol` (a simple picture), `monogram` (one or two letters drawn as shapes) or `emblem` (a symbol inside a shape such as a circle).
- If the student already has a logo they made or are allowed to use, ask for it as an SVG, save it as `brand/logo.svg` and go to step 6. A PNG or JPG cannot be used as the master; say so and offer to draw one in its style.

## Step 2: one or two questions, only if the brief is unclear

Ask them in the interview's "Look" round (`INTERVIEW.md`), not as a separate step. Always give choices and a default:

1. "For the logo: (a) a small picture, (b) your initials or the first letter, (c) a picture inside a circle. If unsure I'll pick (a)."
2. "Anything it should show or remind people of? For example a leaf, a book, a rocket. If none, I'll pick something from your app's idea."

Skip both when the spec already answers them. Never ask about colours again if the spec has them.

## Step 3: draw three different ideas

Write three SVG files to `brand/concepts/` (`1.svg`, `2.svg`, `3.svg`). They must be **different ideas**, not one idea in three colours: for
example a leaf, a notebook with a leaf, a letter L whose stem is a leaf stalk. Write the idea of each in one line in your reply.

**An optional idea from an image model.** If `npm run deploy -- status` (or the `status` tool) shows **Logo ideas ✔**, the teacher has switched
on a vector image model for this student. Ask the student first ("Ask the image model for one more idea? It costs about $0.08 of your AI
allowance."), then run `npm run icons -- --idea "a leaf on an open notebook" --colors "#15803d,#bbf7d0"`. It saves `brand/concepts/idea-1.svg`
next to your three ideas, and it goes through the same rules and the same contact sheet. A model's drawing often has too much detail for 16 px:
if it wins, simplify it by hand. If Logo ideas are off, do not mention them; your own three ideas are the normal way.

### The drawing (the rules `npm run icons` checks)

- `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` and nothing before it. Square, always.
- Only shapes: `path`, `circle`, `ellipse`, `rect`, `polygon`, `line`, `g`, `linearGradient`/`radialGradient` (and `clipPath`, `mask`, `use` with `href="#id"`).
- **No `<text>`:** no fonts exist where the icons are made, so letters would vanish. Draw letters as paths. The app's name goes in the page header, as real text next to the logo.
- No `<image>`, `<script>`, `<foreignObject>`, event handlers (`onclick=`), links outside the file (only `href="#id"` and `url(#id)`), no `<style>` with imports.
- Two or three colours, at most one gradient. Under 50 KB (round numbers to one decimal place); over 150 KB is refused.
- **One idea, big and simple.** At 16 pixels (a browser tab) there are 16 by 16 dots: thin lines, small details and more than one object disappear.
- Keep the important part inside the middle 70% of the square (from 77 to 435): Android cuts the icon into a circle.
- Choose the background on purpose:
  - **Full square** (a `rect` of 512 by 512 with no rounded corners, the symbol on it): the strongest app icon. Phones and browsers round the corners themselves.
  - **See-through** (no background, just the symbol): `npm run icons` puts it on `colors.background` for the phone icons. The symbol must then read on both a white and a dark browser tab.
  - Do **not** draw a rounded square plate on a see-through background: the phone puts it on another square and it looks like a frame in a frame.
- Never copy a real brand's logo or a character, and do not draw anything that looks like one.

## Step 4: look at them

Run `npm run icons -- --sheet` (or the `make_icons` tool with `sheet: true`). It checks each drawing against the rules above (fix every ✖), then
writes `.cache/logo/sheet.png`. **Open that picture and look at it** (the tool gives it to you as an image; otherwise read the file). Each row is
one idea, numbered; left to right: on white at 16 px and 32 px (enlarged so you see the real dots), 64 px and large; the same on dark; inside a
phone's round mask; and in two tones (pure black and white).

Score each idea against this list, honestly, one line each:

| Test | Passes when |
|---|---|
| Tab size | At 16 px you can still tell what it is (not a blob). |
| One idea | You can describe it in three words. |
| Two tones | The two-tone version still shows the idea (the colours are not doing all the work). |
| Light and dark | It is clearly visible on both the white and the dark panel. |
| Round mask | Nothing important is cut off by the circle. |
| Fits the brief | It matches the mood words and the app's purpose. |
| Original | It does not resemble a known brand's logo. |

## Step 5: improve, then let the student choose

Take the best idea (or two), fix what failed, and run the sheet again. Stop after **two** rounds of fixes. Then show the student the sheet (or
describe it in one line per idea) and ask **one** question: "I suggest idea 2 (a leaf on a notebook). Use it, or pick another?" Default: your
suggestion.

Write the choice in `brand/brief.json` (`chosen` and a one-line `why`), and copy the chosen drawing to `brand/logo.svg`.

## Step 6: make the icons

Run `npm run icons` (or `make_icons`). From `brand/logo.svg` and the brief it writes, in `frontend/public/`: `favicon.svg`, `favicon-32.png`,
`icon-192.png`, `icon-512.png`, `icon-512-maskable.png` (Android), `apple-touch-icon.png` (iPhone, never see-through) and `og-image.png` (the
picture shown when the link is shared), and it updates `manifest.webmanifest` (name, short name, colours, icons) and `index.html` (icon links,
theme colour, the kit's placeholder title). It never changes anything else.

Then show the logo **in the app**: in the header, next to the app's name, with `<img src="/favicon.svg" alt="" width="32" height="32">` (the
name next to it is the text; the image is decoration, so `alt=""`). Run `npm run dev` and check the browser tab.

## Changing the logo later

Edit `brand/logo.svg` (or go through steps 3 to 5 again) and run `npm run icons`. Never edit the PNG files by hand: the next run replaces them.

## If something does not work

- **"could not download the SVG renderer":** the first run fetches the drawing engine (about 1 MB, once). It needs the internet. The `favicon.svg` and the master still work; run `npm run icons` again when online.
- **A ✖ about a drawing:** the line says what to change. Do not work around the check (for example by turning text into an embedded picture).
- **The student wants a logo made with another tool:** fine, as long as it is an SVG that follows the drawing rules and they may use it.
