# Testing the Feedback form on student sites (after the Sunday apply)

About 20 minutes. Use a test project (`test_claude`) and your phone. Guide: [../../SITE_FEEDBACK.md](../../SITE_FEEDBACK.md).

## 1. A site with no backend

- [ ] In the teacher portal, open a test project with **Backend off**. Features shows **Feedback button**, switched **on**.
- [ ] In the test project folder, run `npm run deploy`. The output lists `moved frontend/src/FeedbackButton.tsx` (only the first time, only if it was the old form).
- [ ] Open the site on a laptop. The header shows a round **Feedback** button with a speech-bubble icon.
- [ ] Click it: a centred window, dark page behind. Press **Escape**: it closes. Open again: what you typed is still there.
- [ ] Press **Send feedback** with an empty summary: a red message, the cursor goes to Summary.
- [ ] Choose **An idea**, write a summary and details, send. You see "Thank you!" and a message at the bottom right.

## 2. Phone

- [ ] Open the same site on your phone. The header shows only the speech-bubble icon.
- [ ] Tap it: a sheet slides up from the bottom; the buttons are big; the keyboard does not hide the Send button when you scroll.
- [ ] Switch the site's theme to Dark (the select in the header) and open again: readable in both.
- [ ] On Basera (EN/हिंदी switch) choose हिंदी, then open the form: all its words are in Hindi.

## 3. Teacher inbox

- [ ] Portal > **Feedback** tab. A tile **Site feedback** with the open count, and a **Site feedback** section listing both messages with the site name, type, area, page details.
- [ ] Filters: Type = Idea shows one; Site = the test site; search a word from the details.
- [ ] **Download CSV**: opens in Excel or Sheets with the Hindi text readable.
- [ ] **Mark done**: the item moves to the end; Show = Done lists it; **Reopen** brings it back.

## 4. The switch

- [ ] Drawer > **Feedback button** off. Within a minute, reload the site: no Feedback button.
- [ ] `curl -s https://<site>/api/_feedback` answers `{"enabled": false}`.
- [ ] Switch it on again: the button is back after a reload.

## 5. Student view and limits

- [ ] Log in to the student page with the test token: a card **Feedback from your site's visitors** lists the messages; Mark done works.
- [ ] Send 6 messages within a few minutes from one phone: the 6th says "You have sent a lot of feedback just now".
- [ ] Function logs (gateway): lines `{"site_feedback": "saved", ...}` with no message text, and no `AccessDenied`.

## 6. An app with its own form

- [ ] Studio: after `npm run deploy`, `frontend/src/FeedbackButton.tsx` is unchanged and its own form still works.
