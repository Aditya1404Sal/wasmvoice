# wasmvoice: the welcome panel in the empty book view

Status: approved by the owner, 2026-12-15 ("Do A": mockup A, a card with a list, on the canvas "wasmvoice welcome panel mockups").

## Intent

A first-time visitor lands on an empty Audiobooks view that says only "Drop an EPUB, PDF or TXT file on the shelf to make an audiobook." The owner wants that place to tell the visitor what wasmvoice gives them, and then let them start at once.

## What it says

In the place of `#book-empty`, a panel:

- Heading: `Turn any book into an audiobook`
- `Books of any length.`
- `Free. No sign-up and no account.`
- `Your books stay on this device. The voices run in this browser.`
- `Open source (Apache-2.0).` "Open source" links to https://github.com/Aditya1404Sal/wasmvoice (new tab, `rel="noopener noreferrer"`). The owner's decision, 2026-12-15: link GitHub now; the link works for others once the repo is public, which comes before the live site.
- Each point starts with a small check mark (a stroke icon in `--accent`, hidden from screen readers).
- Under the list, after a thin `--line` rule, the existing line, unchanged: `Drop an EPUB, PDF or TXT file on the shelf to make an audiobook.`
- A close button (×, `aria-label="Close"`, at least 44 px) at the top right.

"No character limit" from the request is written as "Books of any length": books have no limit, but the Text tab stops at 20,000 characters, so the panel speaks only of books.

## Behaviour

- The panel shows wherever `#book-empty` shows today (no book selected), until the person closes it.
- Close hides the panel and leaves the one-line hint. The choice is kept in this browser (`localStorage["wasmvoice.welcome"] = "closed"`); a storage that throws keeps it closed for this visit only.
- Nothing else changes: the first-visit dialog with the device test, the shelf, the Text tab and the book view stay as they are.

## Look

A panel from the site's own tokens, like a model card (`--panel`, 1 px `--line` border, radius 14 px); the heading in the title serif; light and dark; on a phone the panel takes the full width under the shelf. Text contrast at least 4.5:1; no new colour token, no font file.

## Approaches

- **A panel in the empty book view (chosen):** what the owner described; it is in the visitor's eye line when nothing is on the shelf, and it costs one element and one stored flag.
- **More lines in the first-visit dialog:** rejected; that dialog is about the device test, it closes on Start, and the owner asked for the empty view.
- **A banner over the page:** rejected; it covers the shelf and the tabs.

## Non-goals

No tracking or counting of closes, no "show again" control, no animation, no change to the Text tab.

## Checks (the builder's)

A browser check on a fresh profile: the panel shows with the heading, the four points and the GitHub link (its `href`, `target`, `rel`); Close hides it and the hint stays; after a reload it stays hidden; with a book selected the book view shows as before; the close button is at least 44 px; the panel text reads at 4.5:1 in light and dark. The stage-6 hand test guide gets one step for it. The deploy scan passes (the link has no blocked word).

## Amendment, 2026-12-15: no link until the repo is public

The repo is still private, and the owner approved the live site before the repo goes public; a link would give visitors a 404 page. His decision: the fourth point is plain text, `Open source (Apache-2.0).`, on the test and the live site. The link to https://github.com/Aditya1404Sal/wasmvoice (new tab, `rel="noopener noreferrer"`) comes back in one small change when he makes the repo public. The check asserts that the panel has no link.

2026-12-15, later: the repo is public; the link is back.
