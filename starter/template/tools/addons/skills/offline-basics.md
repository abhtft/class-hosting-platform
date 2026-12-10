# Working with a bad connection

Use this when visitors are on phones with weak or no signal (a classroom, a bus). The app is installable already (the "Install as an app" add-on); this is about not breaking when the network drops. A full offline app with a service worker is a bigger step: ask the teacher before adding one.

## What to do now (no service worker)
- Treat every call as able to fail. `api()` throws `ApiError` with status 0 and a friendly message when the server cannot be reached: show it, keep what the visitor typed, and offer "Try again".
- Listen for `window.addEventListener('offline' | 'online', ...)` and show a small, calm banner ("You are offline. Changes will be saved when you are back.") only if the app really does that. Never promise what the code does not do.
- Save drafts in `localStorage` as the visitor types (a note, a form) and clear the draft only after the server confirmed the save. Keep drafts small (a few KB) and never store secrets or other people's data.
- Make a second try safe: sending the same save twice must not create two records (use the record's id as the key, `PUT`-style, not "add a new one").
- Keep the first screen light (see the speed warnings in `npm run check`): a small page loads on a weak signal.

## If the teacher agrees to a service worker
- Cache only the app's own files (the built `index.html`, scripts, styles, icons), never `/api/` answers and never anything about a signed-in visitor.
- Always keep a way to get the newest version (a "New version, reload" notice); an old cached app is the usual bug.
- Test with the browser's offline mode and with a fresh install, and say in the Privacy page what is stored on the device.
