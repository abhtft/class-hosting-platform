# First-use help and empty states

Use this so a new visitor knows what to do in the first minute.

## Empty states
- An empty list is a chance to teach: one sentence on what goes here, and one button that adds the first item ("You have no notes yet. Write your first note."). Never a blank space.
- A loading state shows a short line ("Loading your notes...") within 200 ms; an error state says what happened in plain words and offers "Try again".

## A short welcome
- At most three steps, shown once: what the app is for, the one thing to try first, where help is (the Help page). Save "seen" in `localStorage` (`app-welcome-seen`) so it does not return; offer "Show the welcome again" on the Help page.
- A welcome is a normal dialog: focus moves into it, Escape closes it, focus returns to where it was (use `useConfirm` from `./platform` as the model, or the platform's dialog styles). It never blocks the page for a visitor who is only reading.
- Do not ask for permission (notifications, location) on arrival. Ask at the moment the feature is used, and say why.

## Rules
- Do not collect anything in the welcome. A name or a school class belongs in the Profile page, where the visitor can change or remove it.
- Keep the wording short enough for a phone and for a reader who has little time: a sentence of up to 15 words, a verb on every button.
- Test it with the keyboard only, and with the page zoomed to 200 percent.
