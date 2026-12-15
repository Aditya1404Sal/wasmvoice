# wasmvoice: the keep-open line while a book converts

Status: approved by the owner, 2026-12-15 (dialog answer "Book view, per device", with the two texts below as shown to him).

## Intent

The owner asked whether the page should tell people to keep the browser running or keep it in the main window. The facts on this site:

- On a computer, a book keeps converting in a background or minimized tab (the engine lock; `tests/browser/background.check.mjs` proves a minimized window keeps converting). Only a closed tab, or a computer that sleeps, stops it.
- On a phone, the queue is held while the page is in the background and goes on when the page is back (`books-tool.js`, `PHONE_MESSAGE`).

So "keep the window in front" is wrong advice on a computer and right advice on a phone. The page says the right thing for the device, at the time it matters: while a book converts.

## What it says

Under the progress line of the book view (`#book-progress`), one muted small line, shown only while the shown book is converting or waiting in the queue:

- Computer: `Keep this tab open until the book is ready. It can be in the background; the computer must not sleep.`
- Phone: `Keep this page in front with the screen on. In the background the work pauses.`

The device is the site's existing `deviceClass()` (`site/js/features.js`). Nothing else changes: the "Keep the screen on while this book converts" switch, its note and the phone message stay as they are.

## Approaches

- **Book view, per device (chosen):** shown at the moment it matters, with the true advice for the device.
- **Book view and the welcome panel:** rejected by the owner's pick; the welcome panel is seen once and before any book converts.
- **Welcome panel only:** rejected; it shows before the advice is needed and is gone after a close.

## Checks (the builder's)

A browser check: on a computer, a converting book shows the computer line; a paused book hides it; with the Android user agent (the stage-2 `ANDROID_UA` emulation), a converting book shows the phone line. The stage-6 hand test guide gets one step. The deploy scan passes.
