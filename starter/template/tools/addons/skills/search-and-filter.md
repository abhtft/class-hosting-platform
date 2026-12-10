# Search and filter a list

Use this for a list that is longer than a screen: notes, products, questions, results. Start with the plain version.

## The plain version (up to a few hundred items)
- Load the list once, then filter in the page: lowercase both the text and the query, and test `includes`. No backend call per key press.
- Wait about 250 ms after the last key press before filtering (a small `useDebounce`), so typing stays smooth.
- Show how many items match ("12 of 87"), and a clear empty state ("Nothing matches 'robot'. Clear the search."). Keep a "Clear" button.
- Put the search text in the address (`?q=robot`) with `history.replaceState`, so a refresh or a shared link keeps it. The router in `src/platform/` does not touch the query.
- A `<input type="search">` with a visible label, and `aria-live="polite"` on the count so screen readers hear the result.

## When the list is long
- Page it: class storage returns up to 100 records at a time (`items(collection, { after })`), so load the next page on a "Show more" button, not endless scrolling.
- For real full-text search over many records, build a small index in the backend (words to ids) and save it in class storage; or use the Books add-on pattern (`class_knowledge`) when the content is documents.

## Rules
- Never put a visitor's private records into a list another visitor can search. The backend decides what a visitor may see.
- Escape the query before showing it back; React does this for text, so never use `dangerouslySetInnerHTML`.
