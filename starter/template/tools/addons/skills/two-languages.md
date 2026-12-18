# Two languages (for example English and Hindi)

Use this when the app should work in two languages. No package is needed: a small dictionary and one setting are enough.

## How
- Keep every sentence the visitor reads in one file, `src/text.ts`: `export const text = { en: { greeting: 'Hello' }, hi: { greeting: 'नमस्ते' } }`. Pages say `t('greeting')`, never a typed-in sentence.
- A tiny `useLanguage()` hook keeps the choice: start from the saved choice, else from `navigator.language` (the first two letters), else `en`. Save it in `localStorage` under `app-language`; for a signed-in visitor also save it with `PUT /api/account/settings` with `{ theme, language }` (the account helper already stores `language`, a code such as `en` or `hi`), and read it back from `GET /api/account/settings` on load.
- Put a language switch in the header actions (a `<select>` with the language names written in their own language: English, हिन्दी).
- On every change set `document.documentElement.lang` to the code, so screen readers and translation tools use the right voice. Keep `site.json` `language` as the default.
- Use `Intl.DateTimeFormat(lang)` and `Intl.NumberFormat(lang)` for dates and numbers. Never build them by hand.

## Rules
- Translate the whole screen or none of it: a missing key falls back to English, and `npm run build` should not hide a missing key (log it in development).
- Allow more room: a sentence is often 30 percent longer. Do not fix widths on buttons.
- Fonts: the headings need Devanagari letters for Hindi. Pick a lettering preset with a Hindi partner (every one except Clean and modern); its Devanagari file downloads only on pages that show Hindi. The Inter font add-on has no Devanagari, so body Hindi then uses the device font, which is fine.
- Content written by visitors is never translated by the app. The class AI can translate a visitor's text when asked, and its answer must say it is a translation.
- The Privacy, Terms and About pages (`LegalPages.tsx`) are the student's own text: write both versions yourself, or tell visitors the page is in English only. Do not machine-translate promises about data without a person reading them.
