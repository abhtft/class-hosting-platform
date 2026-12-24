# Project tag and store list

> **Zone: Reference.** Feature F-project-tag (23 Dec 2026). Nothing shows until the owner ticks a project.

Every project has a tag: **test**, **internal**, **client** or **template**. The owner can tick **Show on store** on a template or client project. The ticked projects are in one public list that a store or portfolio site reads by itself, so a new template or client shows there without editing the store.

## Using it (owner)

1. Open the project in the portal and find **Tag and store**.
2. Choose the tag. Every project starts as Test.
3. Fill in the card: the name, the business category and one line are needed. The Hindi words, the points, the languages, the picture and the place are optional.
4. For a client, tick **The business agreed to be shown** once it has said yes.
5. Tick **Show on store**.

The list changes within about a minute. The store site may keep its own copy a little longer.

| Tag | What it means | On the store |
|---|---|---|
| Test (every project at first) | Trying something out | Never |
| Internal | Our own in-house project | Never |
| Template | A ready site or bot to sell | After the tick |
| Client | Work delivered for a business | After the agreement and the tick |

Changing the tag always takes the project off the store and clears the agreement, so nothing moves from one shelf to the other by accident. Only the owner can change the tag, the card or the ticks. Admins can see them. Users never do.

## What is public

Anyone who knows the address can read the list, so it holds only what the store shows:

- **For a template:** its public name, website or bot, the card's words (name, category, line, languages, points), the site's address, a picture's file name and its place.
- **For a client:** the card's name, whether it is our own business, the category, what was made, the card's words, the site's address, a picture's file name and its place.

It never holds a token, an id, a person's name or e-mail address, a date, a limit, a setting, a hidden project or a count of hidden projects. The portal refuses a card with an e-mail address, a phone number or a link in its words. A site's address can itself hold a person's name: give the project a public name first ([PUBLIC_NAME.md](PUBLIC_NAME.md)).

## What happens to the tag

| When | The tag and the tick |
|---|---|
| Make live, Bring back, a new deploy | Stay as they are |
| Copy to dev ([COPY_TO_DEV.md](COPY_TO_DEV.md)) | Not copied. The copy is a test, and a copy can't be shown |
| The site goes offline, expires past its grace days or is revoked | The project leaves the list by itself. Bring it back online and it returns |
| A public name or an own domain is set | The list gives the new address |
| The platform moves to another AWS account | Move with the project |

Each platform has a list of its own: dev lists dev's projects, live lists live's.

## How it works (`lambda/store_list.py`)

- **Change:** `POST /api/admin/tokens/<id>/store {tag?, show?, agreed?, card?}` (owner only, in `staff.OWNER_ONLY`; recorded in Settings, Activity). A card is saved whole.
- **Read:** `GET https://<portal>/api/store-list` gives `{"format": 1, "items": [...], "clients": [...]}`. No sign-in.
- **Stored:** `store` on the project's item, and the ids of the shown projects in `storelist#index`. A visitor's request reads that one record and the projects in it, at most once in `store.cacheSeconds` (60), and never the whole table. At most `store.maxShown` (60) projects at once.
- **No switch and no parameter:** with nothing ticked the list is empty.

```json
{
  "format": 1,
  "items": [{"id": "flats", "type": "website", "name": {"en": "Property listing site", "hi": "प्रॉपर्टी साइट"}, "category": "Real estate",
    "line": {"en": "List flats and get visits", "hi": "List flats and get visits"}, "languages": ["English"], "features": {"en": ["Search"], "hi": ["Search"]},
    "demo": "https://flats.example.com/", "picture": "", "pairs": [], "order": 3}],
  "clients": [{"name": "A tax website", "own": false, "category": "Services and agencies", "made": "website", "line": {"en": "Explains each service", "hi": "Explains each service"},
    "delivered": {"en": ["Own domain"], "hi": ["Own domain"]}, "link": "https://www.example.org/", "picture": "", "order": 1}]
}
```

Where there is no Hindi, `hi` holds the English words. `pairs` is always empty for now. `order` is small first; clients come before our own work. A new field may be added later; a change that breaks a reader raises `format`.

## Known limits

- The picture is a file name in the store site's own images folder. The platform does not send a picture.
- There are no prices in the list.
- Unticking a project takes it out of the platform's list, not out of a copy that a search engine or a visitor already has.

Tests: `tests/test_store_list.py`, `tests/test_copies.py`.
