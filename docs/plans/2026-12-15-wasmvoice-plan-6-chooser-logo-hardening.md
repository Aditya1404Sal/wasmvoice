# wasmvoice plan 6 (the logo, the voice chooser as model cards, hardening) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new logo in the site; one voice chooser of model cards and voice chips, used by the book voice pane and inline in the Text tab; the hardening items that plan 5 parked; then the test-site deploy.

**Architecture:** The favicon is a byte copy of `docs/brand/favicon.svg`; the header mark is `docs/brand/wasmvoice-mark.svg` inlined. A pure module `site/js/ui/voice-cards.js` holds the facts of a card, the voice filters and the "N more" rule; a DOM module `site/js/ui/voice-chooser.js` draws the cards and the chips of the chosen model into a given element and plays the ready clips. The voice pane owns one chooser (in `#voice-rows`), the Text tool another (in `#text-voices`). The hardening items are local fixes in the import, shelf, queue, pane and player modules, each with its failing test first.

**Tech Stack:** Plain ES modules in the browser, Node built-ins for tests and tools (`node --test`), headless Chrome over CDP (`tools/browser/run.mjs`), pdf.js v6.5.438 (vendored in plan 5).

**Spec:** Part A: `docs/brand/README.md`. Part B: `docs/specs/2026-12-15-wasmvoice-voice-chooser-cards.md` (approved 2026-12-15, binding). Part C: `.superpowers/sdd/2026-12-14-wasmvoice-plan-5-stage-5/final-review.md` (I6, I7, m1-m4, m6-m8, m10), the ledger `progress.md` there (L203 = Task 13 M1, FW-RES1, FW-RES2, T18-WRAP, the Task 10 lines) and backlog line S3 (`.superpowers/sdd/plan-5-hardening-backlog.md:17`).

**Owner decision, 2026-12-15 (adds to the spec's Text tab):** the Text tab keeps a `Hear it` button next to `Make the audio`. It reads the first lines of the typed text in the chosen voice, or the language's sample sentence when the box is empty. It works for every voice, also OmniVoice and described voices, which have no ready clip. It replaces today's `Listen` (Task 5).

Branch: `build/plan-6` (head fccf6dd). Line numbers below are at fccf6dd.

## Global Constraints

- No npm, no Playwright/Puppeteer, no new tool or library. The one outside library stays pdf.js **v6.5.438**, vendored in plan 5; nothing is downloaded for it.
- The logo files in `docs/brand/` are the source. Copy their bytes and paths; do not redraw the mark.
- Everything is static files. The page loads nothing from a host other than the site and the pinned Hugging Face model URLs. Fonts are system fonts only; no font file is added.
- Every button, chip, select and switch is at least 44 px high. Text contrast is at least 4.5:1 in light and dark; `tests/contrast.test.mjs` gets every new colour pair.
- Book text never leaves the device. No ready clip exists for OmniVoice or for a described voice.
- `tests/no-cloning.test.mjs` words stay out of `site/` text files: `getUserMedia`, `MediaRecorder`, `--voice-ref`, `reference_text`, a quoted `"clon"`, `READ_ALOUD`. `site/privacy.html` must not contain `recording|clip|transcript|Record` (case-sensitive).
- Every served file is at most 25 MiB. The deploy scan words (`/Users/`, the user name, the private email, `.superpowers`, `Ruling: `, `P<n>-R<n>`, `subagent`, Betty, Golem, wasmCloud) never appear in `site/`.
- Never start, stop or use ports 8581 or 8590. Browser checks run with `npm run check -- --only <name>` (the runner picks a free port). Unit tests: `npm test`.
- Never run commands in `~/Desktop/wasmCloud`; never type `gl`.
- Commits: `git commit -s`, no Co-Authored-By trailer, no `#N` in messages. Nothing is pushed. The test deploy of Task 12 is approved by the owner for this round; the live wasmvoice.com is not.
- Code comments are one or two short lines. UI text: short plain sentences, like the existing messages.

## Review Focus

1. **The book pane and the Text tab opened one after the other with different choices** — each shows its own purpose's choice; choosing in one never writes the other's saved choice; a clip of the Text tab stops when the pane opens (Task 5 check `the pane and the Text tab keep their own choices`).
2. **A narration that runs while the chooser is used** — a card or chip click does not change the narration at work, a clip still plays, and the pane's `Hear it read from your book` stays off with the busy line (Task 5: `a chosen voice makes the narration` gets a clip-chip click during the narration; the pane part is stage-5-pane's `a narration blocks the book sample`, kept).
3. **A saved choice for a model that has left the catalogue, no longer speaks the language, or whose described voice is gone** — the chooser shows the same model with its default voice, else the recommended card with its default voice; exactly one card and one chip are checked; the stale choice is not overwritten until the person clicks (Task 2 unit `drawnChoice`; Task 5 check `a stale saved choice for texts falls back`).
4. **The person's described voices in the OmniVoice card** — a new one is chosen at once, a removed one falls back to `Automatic`, and a chosen one is never hidden behind `N more` (Task 2 unit `the chosen voice is never behind N more`; the stage-4 checks rewritten in Task 5).
5. **The Text tab in a language that only one model speaks** (Swahili: OmniVoice) — one card, chosen; chips `Automatic`, the described voices and `Describe a voice`; no filters (Task 5 check `one model for the language`).

## File structure

- `site/js/ui/voice-cards.js` (new, pure, Node-testable): card facts, the speed tone, the voice filters, the 10-chip rule, the drawn choice, the voice of a card click. Moves `speedText`, `languagesText`, `bookTime` out of `voice-pane.js`.
- `site/js/ui/voice-chooser.js` (new, DOM): `createVoiceChooser`, the only code that draws cards and chips and plays a clip.
- `site/js/ui/voice-pane.js`: the pane around one chooser: title, language list, the bar, the book sample. Its "text" mode goes (Task 5).
- `site/js/ui/text-tool.js`: the Text tool around one chooser. `fillLanguages`, `fillVoices`, `showLicence`, `modelLine` stay exported here (book-view.js and voice-pane.js use them).
- `site/js/app.js`: one shared "Describe a voice" form, the Text tool's chooser, the wiring.
- Browser checks: `tests/browser/stage-6.check.mjs` runs `stage-6-chooser.mjs` (`chooserChecks`), `stage-6-look.mjs` (`lookChecks`) and `stage-6-harden.mjs` (`hardenChecks`). Card helpers live in `tests/browser/stage-3-voices.mjs`, where `row`/`chip` live today.

---

### Task 1: The logo in the site

**Files:**
- Create: `site/favicon.svg` (`cp docs/brand/favicon.svg site/favicon.svg`), `tests/logo.test.mjs`
- Modify: `site/index.html:7` and `:27`, `site/notices.html:7`, `site/privacy.html:7`, `deploy/stage-site.mjs:60` (the head of the generated `/source/index.html`), `site/css/app.css:132` (drop `color: var(--accent)`; the 22 px phone size at :472 stays)
- Modify tests: `tests/notices.test.mjs:126-129`, `tests/deploy.test.mjs` (the smoke check at :386-410)

**Facts (read at fccf6dd, no change needed):** `stageSite` copies all of `site/` except `lab/`, so `/favicon.svg` is staged; the scan reads every staged file and no scan word is in the SVG; the `/*` block of `site/_headers` already sends the three isolation headers and `tools/serve.mjs` serves `.svg` as `image/svg+xml`, so `_headers` needs no line; `deploy/smoke.sh` probes every local `href` of notices.html (`links /notices.html /`), so the new head link makes it probe `/favicon.svg`. `site/lab/index.html` is not deployed and has no `<head>`: it stays.

**Interfaces:**
- Produces: in `header.top`, `<svg class="logo-mark" width="26" height="26" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` holding the four `<path …/>` elements of `docs/brand/wasmvoice-mark.svg` unchanged, then `<span class="name-text">wasmvoice</span>`. Every page head (index, notices, privacy, the source index): `<link rel="icon" type="image/svg+xml" href="/favicon.svg">` in place of `<link rel="icon" href="data:,">`. The mark keeps its own colours in light and dark.

- [ ] **Step 1: Write the failing tests**
  - logo.test.mjs `the favicon is the brand favicon`: the bytes of `site/favicon.svg` equal those of `docs/brand/favicon.svg`.
  - logo.test.mjs `the header mark is the brand mark, hidden from screen readers`: in index.html the `<svg class="logo-mark" …>` tag has `aria-hidden="true"` and `viewBox="0 0 64 64"`; the `<path [^>]*/>` matches inside it deep-equal those of `docs/brand/wasmvoice-mark.svg`; `<span class="name-text">wasmvoice</span>` follows the `</svg>`.
  - notices.test.mjs: replace :126-129 with `every page links the SVG favicon, so a visit asks for no favicon.ico`: index, notices and privacy each include `<link rel="icon" type="image/svg+xml" href="/favicon.svg">` and none includes `href="data:,"`.
  - deploy.test.mjs: `the source index links the SVG favicon` (`{ skip: NO_ENGINE }`, reads `join(out, SOURCE_INDEX)`); in `smoke.sh passes on a Workers-like site with redirects` add `assert.ok(r.stdout.includes("ok   /favicon.svg status 200"))`.
- [ ] **Step 2: Run** `node --test tests/logo.test.mjs tests/notices.test.mjs tests/deploy.test.mjs` → FAIL on the new tests.
- [ ] **Step 3: Implement** the copy, the four head links, the header mark and the CSS line.
- [ ] **Step 4: Run** the same → PASS; `npm test` → pass; `npm run check -- --only stage-5` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: the wasmvoice logo in the header and as the tab icon"`

### Task 2: Card facts and voice filters

**Files:**
- Create: `site/js/ui/voice-cards.js`, `tests/voice-cards.test.mjs`
- Modify: `site/js/ui/voice-pane.js` (move `speedText` :42, `languagesText` :45-48, `bookTime` :51-55 into voice-cards.js and import them), `tests/catalogue.test.mjs`

**Interfaces:**
- Produces in `site/js/ui/voice-cards.js` (`Row` is `device/recommend.js`'s, `Choice` and `OwnVoice` are `voices/choice.js`'s):
  - `MAX_CHIPS = 10`, `QUALITY_DOTS = 4`
  - `speedText(row) -> string` (moved: `"32x real time (estimate)"`, `"speed unknown"`); `speedTone(row) -> "fast" | "slow" | "unknown"` (`kind === "unknown"` → unknown; else `fastEnough` → fast, else slow)
  - `languagesText(catalogue, entry) -> string` (moved; counts over the family); `voicesText(n) -> "1 voice" | "<n> voices"`; `qualityLabel(q) -> "Quality <q> of 4"`
  - `bookTime(seconds) -> string` (moved); `bookTimeFor({ rows, row, recommendedId, textLength, language }) -> string | null`: the rule of voice-pane.js:367-371 (only the recommended row, only when `textLength` is finite and no row is `fastEnough`)
  - `voiceTraits(label) -> { gender: "female" | "male" | null, accents: string[] }`: the comma parts of a trailing `(…)`; `female`/`male` (any case) is the gender, any other part an accent ("Heart (US, female)" → female, ["US"])
  - `voiceFilters(voices: { id, label }[]) -> { id: string, label: string }[]`: `[]` when `voices.length <= MAX_CHIPS` or no label carries a gender or an accent; else `{ id: "all", label: "All <n>" }`, then `female` "Female" and `male` "Male" when some voice has it, then `accent:<A>` "<A>" in first-seen order
  - `filterVoices(voices, filterId) -> voices` (`"all"`, `"female"`, `"male"`, `"accent:<A>"`)
  - `shownVoices(voices, { expanded, chosenId }) -> { shown, more: number }`: all when `expanded`, when `voices.length <= MAX_CHIPS`, or when the chosen voice's index is `MAX_CHIPS` or more; else the first 10 and `more = voices.length - 10`
  - `drawnChoice({ rows, recommendedId, current, language, ownVoices }) -> Choice | null`: `null` with no rows; `current`'s model when it is among the rows, with `current.voice` when `hasVoice(entry, language, voice, ownVoices)`, else `defaultVoice(entry, language)`; otherwise the recommended row (else the first) with its default voice. (Today's pane jumps to the recommended model when the voice is gone; spec goal 4 and `pickModel` keep the model.)
  - `voiceForModel({ entry, language, remembered, ownVoices }) -> string`: `remembered` when the model has it, else its default voice

- [ ] **Step 1: Write the failing tests** (voice-cards.test.mjs, with `site/catalogue.json`):
  - `speed text and tone`: `{ speed: 32.04, kind: "estimate", fastEnough: true }` → `"32x real time (estimate)"`, `"fast"`; `{ speed: 2.46, kind: "measured", fastEnough: false }` → `"2.5x real time (measured)"`, `"slow"`; `{ kind: "unknown" }` → `"speed unknown"`, `"unknown"`.
  - `languages over the family, voices and quality`: PocketTTS en entry → `"7 languages"`, Supertonic 3 → `"31 languages"`; `voicesText(1) === "1 voice"`, `voicesText(28) === "28 voices"`; `qualityLabel(3) === "Quality 3 of 4"`.
  - `book time only on the recommended card when no model is fast enough`: `bookTime(2400) === "About 40 min for this book"`, `bookTime(7500) === "About 2 h 5 min for this book"`; `bookTimeFor` gives null for a non-recommended row, for a fast row set, and without `textLength`.
  - `traits from the labels`: "Heart (US, female)" → female, ["US"]; "Dora (female)" → female, []; "M1" and "Bill_boerst" → null, [].
  - `filters only where the labels carry them`: Kokoro en (28) → labels `["All 28", "Female", "Male", "US", "UK"]`; Kokoro zh (8), PocketTTS en (26, no traits) and Supertonic 3 (10) → `[]`; `filterVoices` of Kokoro en: female 15, male 13, `accent:UK` 8, `accent:US` 20.
  - `at most 10 chips, then N more`: PocketTTS en → 10 shown, `more` 16; `expanded` → 26, 0.
  - `the chosen voice is never behind N more`: PocketTTS en with `chosenId` = its 13th voice (`giovanni`) → 26 shown, `more` 0; 12 voices of which the chosen is an own voice at index 11 → all shown.
  - `drawnChoice`: a model not in the rows → the recommended row's default voice; the model drawn with a gone own voice (`own:gone`) → the same model, default voice; a kept choice → unchanged; no rows → null.
  - `voiceForModel`: a remembered voice the model has stays; one it lacks gives the default voice.
  - catalogue.test.mjs `every model's quality is a whole number from 1 to 4`.
- [ ] **Step 2: Run** `node --test tests/voice-cards.test.mjs tests/catalogue.test.mjs` → FAIL (no module).
- [ ] **Step 3: Implement** voice-cards.js; voice-pane.js imports the three moved functions.
- [ ] **Step 4: Run** → PASS; `npm test` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: the facts of a model card and the voice filters"`

### Task 3: The chooser module

**Files:**
- Create: `site/js/ui/voice-chooser.js`, `tests/browser/stage-6-chooser.mjs` (array `chooserChecks`), `tests/browser/stage-6.check.mjs` (`export const checks = [...chooserChecks];`, later tasks append)

**Interfaces:**
- Consumes: Task 2 exports.
- Produces:
  ```
  createVoiceChooser({ root, audio, catalogue, store, recommendFor, clips, ownVoices, onSample }) -> {
    show({ purpose: "book" | "text", language, current: Choice | null, textLength?, onChoose, onDescribe? }) -> Promise<Choice | null>,
    stopClip(): void,
    clipPlaying(): boolean,
  }
  onChoose(choice: Choice, info: { entry: ModelEntry, label: string, how: "drawn" | "card" | "chip" }) -> void
  onDescribe(entry: ModelEntry) -> void
  ```
  `root` is the element it draws in (its `id` prefixes the ids it makes); `audio` is the element clips play in; `store`, `recommendFor`, `clips` and `ownVoices` are the pane's options of today (`createVoicePane` :59-65); `onSample()` runs when a clip is about to play, before `audio.src` is set.
- DOM inside `root`:
  - No row: `p.voice-none` `No voice on this <computer|phone> speaks <languageName(language)>.`; `show` resolves `null`.
  - `div.model-cards[role=radiogroup][aria-label="Voice models"]` > one `div.model-card[data-model=<id>]` for each recommend row, in its order (class `chosen` on the chosen one) > `button.model-pick[type=button][role=radio][aria-checked]` (`span.voice-name`, then `span.voice-badge` `Recommended` for `recommendedId`; `aria-describedby` = `<root.id>-facts-<i>`) and `div.model-facts#<root.id>-facts-<i>` with, in this order: `p` `span.voice-speed.<tone>` · `span.voice-size` (`decimalSize` of `filesFor(entry, defaultVoice(entry, language))`, plus ` · on this device` when stored, as today); `p` `span.voice-languages` · `span.voice-count`; `p` `span.quality-dots[role=img][aria-label=qualityLabel(q)]` > 4 `span.quality-dot` (the first `q` with class `on`); `p` `a.voice-licence[target=_blank][rel="noopener noreferrer"]`, then `span.voice-personal` `Personal use only` when `licence.personalUseOnly`; `p.voice-notes` with `span.voice-slow` `Best quality, slow on this <computer|phone>` and `span.voice-time` (`bookTimeFor`) when either exists. A click anywhere on a card except on its licence link is a click on its pick button.
  - `div.voice-voices[data-model=<chosen id>]` > `div.voice-filters[role=group][aria-label="Filter the voices"]` > `button.voice-filter[aria-pressed]` (only when `voiceFilters` gives any; `all` pressed first); `div.voice-chips[role=radiogroup][aria-label="Voices of <name>"][data-model]` > `button.voice-chip[role=radio][data-voice][aria-checked]` (built-in voices, then the described ones, from `voiceOptions`; `has-clip` with `span.voice-chip-play` `▶` when `clips.urlFor` gives a URL; `playing` and `■` while it plays: today's `chipsFor` :182-201); `button.voice-more` `<more> more` when `shownVoices` gives `more > 0`; then, for a model that `takesDescription`, `p.voice-own` > `button.voice-describe` `Describe a voice` (both hosts pass `onDescribe`), and for any other model `p.voice-no-own.muted.small` `This model cannot use a described voice.`
- Rules: `show` reads `store.isStored(entry, defaultVoice(entry, language))` for each row, then draws; a newer `show` makes an older drawing come to nothing. It draws `drawnChoice(...)` and calls `onChoose(choice, { how: "drawn" })` once. A remembered voice per model starts from `current`. A card click stops a playing clip, takes `voiceForModel({ remembered })`, redraws the voices (filter `all`, collapsed) and calls `onChoose(…, { how: "card" })`. A chip click: the playing chip stops; else `stopClip()`, the chip is checked, the model remembers it, `onChoose(…, { how: "chip" })`, and with a clip: `onSample()`, then `audio.src` = the clip URL and play (today's `pickChip` :168-180). A filter click presses it and redraws the chips collapsed; `N more` shows all chips of the filter. A filter that hides the chosen voice does not change the choice.

- [ ] **Step 1: Write `tests/browser/stage-6-chooser.mjs`.** A page-code harness `CHOOSER_HARNESS` (after `page.goto(site)` and `closeIntro`): appends `div#check-chooser` and an `audio` to `body`, imports `/js/ui/voice-chooser.js`, `/js/device/recommend.js`, `/js/voices/clips.js`, builds the chooser with the fetched catalogue, `store: { isStored: async () => false }`, `recommendFor` = `recommend(catalogue, { purpose, language, deviceClass: "computer" })`, `clips: await loadClips()`, `ownVoices: () => window.__own ?? []`, `onSample` pushing `["sample", audio.getAttribute("src")]` to `window.__log`, and `window.__show(options)` that adds `onChoose` and `onDescribe` pushing `[how, modelId, voice]` and `["describe", entry.id]`. Checks:
  - `cards in the order of the recommendation`: `book`/`en`: the `.model-card` models equal `recommend(...)`'s rows; the first has `.voice-badge` `Recommended`; one `.model-pick[aria-checked=true]`; in each card the classes `voice-name, voice-speed, voice-size, voice-languages, voice-count, quality-dots, voice-licence` come in this document order; the OmniVoice card has `Personal use only` and `aria-label` `Quality 4 of 4` with 4 `.quality-dot.on`.
  - `a card click chooses its model, with its remembered voice`: `current` Kokoro `af_bella` → its chip checked; click Supertonic 3 → `M1` checked, log `["card", "supertonic-3-f16", "M1"]`; click chip `F3`; click Kokoro → `af_bella`; click Supertonic 3 → `F3`.
  - `filters and N more`: Kokoro en filter labels `["All 28", "Female", "Male", "US", "UK"]`, `All 28` pressed, 10 chips, `.voice-more` `18 more`; `UK` → 8 chips, no `.voice-more`; `Female` → 10 chips and `5 more`; click it → 15 chips. Supertonic 3 → no `.voice-filters`, 10 chips; PocketTTS en (`purpose: "text"`) → no filters, 10 chips, `16 more`.
  - `a clip chip plays, and onSample comes before the clip`: click Kokoro `af_heart` → within 2 s the audio's `currentTime > 0` and `src` ends `/clips/kokoro-82m-q8/en/af_heart.m4a`; the logged `sample` entry's src is not the clip URL; a second click pauses it and no chip has `playing`.
  - `OmniVoice chips and Describe a voice`: `window.__own = [{ id: "v1", name: "Low voice", kind: "description" }]`; OmniVoice card → chip labels `["Automatic", "Low voice"]`, `Low voice`'s `data-voice` `own:v1`; `.voice-describe` click logs `["describe", "omnivoice-q8-16"]`; the Kokoro card shows `This model cannot use a described voice.`
  - `no model speaks the language`: `fo` → root text `No voice on this computer speaks Faroese.`, `show` resolves `null`, no `.model-card`.
  - `a stale current falls back`: `current` `{ modelId: "gone-model", voice: "x" }` → the `Recommended` card is checked with its default voice; the log's first entry is `["drawn", <recommended id>, <its default voice>]`.
- [ ] **Step 2: Run** `npm run check -- --only stage-6` → FAIL (no module).
- [ ] **Step 3: Implement** `voice-chooser.js` (no CSS yet; the 44 px button rule already applies).
- [ ] **Step 4: Run** `npm run check -- --only stage-6` → pass; `npm test` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: one voice chooser with model cards and voice chips"`

### Task 4: The voice pane on the chooser

**Files:**
- Modify: `site/js/ui/voice-pane.js` (drop `rowFor` :207-238, `chipsFor` :182-201, `ownLine` :160-165, `pickChip` :168-180, `voicesOf`/`voiceLabel` :240-244; change `stopSample` :102-114, `select` :247-254, `renderBar` :258-278, `hearChosen` :281-346, `draw` :356-378, `hide` :121-126), `site/index.html:109` (`<ul id="voice-rows" class="voice-list">` → `<div id="voice-rows" class="voice-chooser"></div>`), `site/css/app.css` (drop `.voice-list` :333, `.voice-row` :334-335 and :521)
- Modify tests: `tests/browser/stage-3-voices.mjs`, `stage-3-books.mjs`, `stage-3-speak.check.mjs`, `stage-4-form.mjs`, `stage-4-manage.mjs`, `stage-5-pane.mjs`, `stage-5-choose.mjs`, `stage-5-harden.mjs`

**Interfaces:**
- Consumes: Task 3 `createVoiceChooser`.
- Produces: `createVoicePane` and `openVoicePane` keep their signatures (the "text" mode still works; Task 5 removes it). Inside, `chooser = createVoiceChooser({ root: $("voice-rows"), audio: $("voice-audio"), catalogue, store, recommendFor, clips, ownVoices, onSample: () => { stopBookSample(); onSample(); } })`. `stopSample` becomes `stopBookSample()` and no longer touches chips; `hide()` also calls `chooser.stopClip()`. `draw` = `chooser.show({ purpose, language, current: chosen, textLength, onChoose: select, onDescribe: openDescribeForm })`; `select(choice, info)` keeps `chosen`, `info.entry` and `info.label` for the bar (`Chosen: <name> · <label>`). In `hearChosen`, a playing clip gives way to the book sample (`chooser.clipPlaying()` → `chooser.stopClip()`), any other sample stops with `Stopped.`. The chooser keeps the class names the checks read: `.voice-chips`, `.voice-chip`, `.has-clip`, `.voice-size`, `.voice-speed`, `.voice-name`, `.voice-badge`, `.voice-licence`, `.voice-describe`, `.voice-no-own`, `.voice-none`.
- Test helpers in `tests/browser/stage-3-voices.mjs`, replacing `row`, `chip` and `paneRows`: `PANE = "#voice-rows"`, `TEXT = "#text-voices"`; `card(scope, model)` → `<scope> .model-card[data-model="<model>"]`; `chipIn(scope, model, voice)` → `<scope> .voice-chips[data-model="<model>"] .voice-chip[data-voice="<voice>"]`; `pickCard(page, scope, model)` clicks the card's `.model-pick` unless checked and waits for its `.voice-chips`; `pickVoice(page, scope, model, voice)` = `pickCard`, the `All <n>` filter when one is pressed otherwise, `.voice-more` when the chip is not drawn, then the chip; `chosenIn(page, scope) -> { modelId, voice }`; `cardRows(page, scope)` → `{ model, name, badge, speed, size, languages, voices, quality, licence, text }[]` (the old `paneRows` fields plus `voices` and `quality`); `cardVoices(page, scope, model)` → the voice ids of all its chips (`pickCard`, then `.voice-more`).

- [ ] **Step 1: Rewrite the checks for the cards** (the steps of each check stay; only these lines change):
  - stage-3-voices.mjs: `openPane` waits for `#voice-rows .model-card` and returns `cardRows(page, PANE)`; every `page.click(chip(M, V))` → `pickVoice(page, PANE, M, V)`; `document.querySelector(chip(...))` reads → `chipIn(PANE, …)`.
  - stage-3-books.mjs: `openBookPane` waits for `#voice-rows .model-card, #voice-rows .voice-none`; `paneRows` → `cardRows(page, PANE)`; `rowVoices` → `Object.fromEntries` of `cardVoices(page, PANE, model)` for each card; chip clicks → `pickVoice`; the Faroese `.voice-row` count → `.model-card` count 0.
  - stage-3-speak.check.mjs: waits for `card(PANE, entry.id)`; the chip click → `pickVoice(page, PANE, entry.id, voice)`.
  - stage-4-form.mjs: `openPane` waits for `.model-card`; `openForm(page, model)` = `pickCard(page, PANE, model)` then click `#voice-rows .voice-describe`; `saveAndBack` and `ownLabels` read `chipIn`-scoped chips of the model (`ownLabels` picks the card and opens `N more` first); `only OmniVoice takes a described voice` reads, for each model after `pickCard`, `#voice-rows .voice-voices` (`.voice-no-own` text, `.voice-describe` count; `.voice-add` and `optgroup` stay absent).
  - stage-4-manage.mjs: chip clicks → `pickVoice(page, PANE, OMNI, id)`; `row(OMNI)` waits → `card(PANE, OMNI)`.
  - stage-5-pane.mjs: `paneModels` reads `.model-card` models. `chips replace the voice list` becomes `cards and chips replace the rows`: `cards > 0`, every card has a `.model-pick[role=radio]`, one checked pick, one `.voice-chips` group (radiogroup, label starts `Voices of `), `selects: 0`, `old: 0`, `small: 0`, the title, `Start the audiobook`, one checked chip. Other checks: `row(OMNI) .voice-size` → `card(PANE, OMNI) .voice-size`; `chip(…)` clicks → `pickVoice`, the clip selector → `chipIn(PANE, KOKORO, "af_heart") + ".has-clip"` after `pickCard`.
  - stage-5-choose.mjs: waits on `row(SUPERTONIC) .voice-chip` → `card(PANE, SUPERTONIC)`; chip clicks → `pickVoice`.
  - stage-5-harden.mjs: `row(OMNI)` → `card(PANE, OMNI)`.
  - stage-5-look.mjs and stage-5-phone.mjs read `#voice-rows .voice-chip` and `.voice-chip.has-clip` of the chosen card: no change.
- [ ] **Step 2: Run** `npm run check -- --only stage-5` → FAIL (no `.model-card` in the pane yet).
- [ ] **Step 3: Implement** the pane on the chooser, the HTML and the CSS removals.
- [ ] **Step 4: Run** `npm run check -- --only stage-3`, `--only stage-4`, `--only stage-5`, `--only stage-6` → pass; `npm test` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: the voice pane chooses with model cards"`

### Task 5: The Text tab on the chooser

**Files:**
- Modify: `site/index.html:139-148` (the Voice label and `p.model-line` go; after `div.choices` come `<div id="text-voices" class="voice-chooser"></div>` and `<audio id="text-voice-audio" hidden></audio>`, then `div.actions` with `#make`, then `<button id="text-hear" type="button">Hear it</button>`, then `#cancel`; after `#status` comes `<audio id="text-sample-audio" hidden></audio>`), `site/js/text/book-sample.js` (new `typedSampleText`), `site/js/ui/text-tool.js` (`createTextTool` :69-205: `useModel` :92-98, `voice.onchange` :133-139, `change-voice` :140-151, `make.onclick` :153; the header comment), `site/js/app.js` (the form and the choosers: :163-177, `showTool` :186-197, `make` :297-352), `site/js/ui/voice-pane.js` (the text mode goes: `NO_SAMPLE` :20, `hearLabel` :133, the `listen` and `saveVoice` options, the `sampleFor` import, `mode === "text"` in `renderBar`/`hearChosen`)
- Modify tests: `tests/text-tool.test.mjs`, `tests/book-sample.test.mjs`; browser: `stage-1.check.mjs:140,163`, `stage-3-language.mjs:37-39`, `stage-3-speak.check.mjs`, `stage-3-voices.mjs`, `stage-4-form.mjs`, `stage-4-manage.mjs`, `stage-5-harden.mjs`, `stage-5-pane.mjs`, `stage-5-phone.mjs`; append to `stage-6-chooser.mjs`

**Interfaces:**
- Consumes: Task 3 chooser, Task 4 pane.
- Produces:
  - `createTextTool({ catalogue, storage, ownVoices, recommendFor, chooser, openDescribe, listen, onSample, onMake, onCancel })` (`openVoicePane` goes). It keeps `entry` and `voiceId` and calls `chooser.show({ purpose: "text", language: language.value, current, onChoose, onDescribe })` where `useModel` drew the lists. `onChoose(choice, { how })` sets `entry = findModel(catalogue, choice.modelId)` and `voiceId`; `how === "card"` saves like today's `Use this voice` (`choice = picked; byHand = null; saveChoice(storage, "text", picked)`); `how === "chip"` follows today's Voice-list rule (:133-139: saved only on the saved model or when nothing is saved, else `byHand`); `how === "drawn"` saves nothing. `onDescribe(entry)` calls `openDescribe((voice) => …)`; a saved voice becomes the choice like a card click, with voice id `voiceOptions(entry, language, [voice]).own[0].id`. Returns today's methods plus `refresh()` (shows the chooser again with the shown choice) and `stopSample()`.
  - `Hear it` (owner decision above), in text-tool.js, the pane's `hearChosen` rules moved here: the text is `typedSampleText(text.value, entry, language.value)`; `null` → `#status` `No sample sentence for this language.` (`NO_SAMPLE` moves here from voice-pane.js) and no job. Else `chooser.stopClip()`, the button reads `Stop`, `#status` `Starting.`, then `listen({ entry, language, voice: voiceId, text, signal, onProgress })` (`model` phase → `modelLine(progress)`, `speech` → `Making the sample.`); the wav plays in `#text-sample-audio` (blob URL, revoked when it stops), `onSample()` first; at its end the button reads `Hear it` and `#status` is empty. A click on `Stop` while the job works aborts it: `#status` `Stopped.`, the button off until the job ends (the next job finds the engine free); a click while it plays stops it with `Stopped.`. An error → `messageFor(e)` in `#status`. `#make` is off while a sample works; `setBusy(true)` (a narration) turns `Hear it` off. `stopSample()` stops a playing sample and aborts a working one, with no status line. The button shows for every voice, also one with a ready clip (it reads the person's text, the clip a fixed sentence).
  - book-sample.js: `export function typedSampleText(text: string, entry: ModelEntry, language: string) -> string | null`: an empty or blank text → `sampleFor(language)`; else the first chunk of `splitIntoChunks(speechText(text.trim(), language), { maxChars: chunkCharsFor(entry, language), locale: language })`, the same cut as `bookSampleText` (share the cut in one local function).
  - app.js: `ownVoiceForm = createOwnVoiceForm({ save: saveVoice })`, shared; `createVoicePane({ catalogue, store, recommendFor, clips, ownVoices, form: ownVoiceForm, narrationRuns, onSample, onOpen, onClose })` (`listen` and `saveVoice` go; the pane's `onOpen` also calls `textChooser.stopClip()` and `tool.stopSample()`); `textChooser = createVoiceChooser({ root: $("text-voices"), audio: $("text-voice-audio"), catalogue, store, recommendFor, clips, ownVoices: () => ownVoices, onSample: () => { player.pause(); tool.stopSample(); } })`; `createTextTool({ …, listen, onSample: () => player.pause() })`; `openDescribe(onDone)` = `hideTools()`, then `ownVoiceForm.open({ onDone: (voice) => { showTool("text"); onDone(voice); } })`. `showTool(name)` calls `tool.refresh()` for `"text"`, and `textChooser.stopClip()` and `tool.stopSample()` otherwise; `make`'s `finally` calls `tool.refresh()` (a measured speed, a stored model).
  - The pane: `openVoicePane(options)` with `mode?: "book" | "new-book"` (default `"book"`); its text mode and its `Listen` go, because the Text tab's `Hear it` replaces them. The chips play only ready clips.

- [ ] **Step 1: Write the failing unit tests** in text-tool.test.mjs with a fake chooser (`show(options)` pushes `options` to `calls` and resolves `options.current`; `stopClip() {}`): `voiceByHand(id)` becomes `calls.at(-1).onChoose({ modelId: calls.at(-1).current.modelId, voice: id }, { how: "chip" })`; the existing test names and their `"model voice"` expectations stay. New: `a card click saves the choice for texts` (Kokoro `af_bella` by card → `stored()` deep-equals it and the next narration is `kokoro-82m-q8 af_bella`); `a drawn choice changes the next narration and saves nothing`; `the chooser gets the Text tool's purpose, language and choice` (`calls[0]` has `purpose: "text"`, `language: "en"`, `current` = `pickModel`'s); `a described voice made in the Text tab becomes the choice` (a fake `openDescribe` calls `onDone({ id: "v1", name: "Low voice", kind: "description" })` with that voice in `ownVoices` → `stored()` is `{ modelId: "omnivoice-q8-16", voice: "own:v1" }`). With a fake `listen` that records its input and resolves `{ wav: new Uint8Array(4) }`: `Hear it reads the first lines of the typed text in the chosen voice` (Kokoro `af_bella` by card, the box has three long English paragraphs → one call, `voice === "af_bella"`, `entry.id === "kokoro-82m-q8"`, its `text` is `typedSampleText` of the box and shorter than the box); `Hear it with an empty box reads the sample sentence` (`text === sampleFor("en")`); `Hear it in a language with no sample sentence and an empty box says so` (`#language` `sw` → no call, `#status` `No sample sentence for this language.`); `Hear it works for a described voice` (the voice `own:v1` chosen → one call with `voice === "own:v1"`).
  - book-sample.test: `a typed text gives its first chunk` (a text longer than `chunkCharsFor(entry, "en")` → a non-empty string, at most that long, that starts the text); `a blank text gives the sample sentence` (`"  \n"` → `sampleFor("en")`); `a blank text in a language with no sample sentence gives null` (`"sw"`).
- [ ] **Step 2: Run** `node --test tests/text-tool.test.mjs tests/book-sample.test.mjs` → FAIL.
- [ ] **Step 3: Rewrite the Text-tab checks** (`TEXT` scope; no `#change-voice`, `#voice`, `#licence`, `#voice-primary` or `#voice-close` in the Text tab):
  - stage-1.check.mjs:140 and :163: `page.choose("#voice", X)` → `pickVoice(page, TEXT, "supertonic-3-f16", X)`.
  - stage-3-language.mjs:37-39: the voice count → `#text-voices .voice-chip` count; the model → the checked card's `.voice-name`.
  - stage-3-speak.check.mjs `speak()`: `pickVoice(page, TEXT, entry.id, voice)` and `chosenIn(page, TEXT)` deep-equals `{ modelId: entry.id, voice }`.
  - stage-3-voices.mjs: `the catalogue shows the four models` reads `cardRows(page, TEXT)` (the pane title, `#voice-for`, hidden-text-pane and Close asserts go; add `voices` matches `/^\d+ voices?$/`). `a chosen voice makes the narration`: `pickVoice(page, TEXT, KOKORO, "af_bella")`; while the narration works (`#cancel` shown) click `chipIn(TEXT, KOKORO, "af_sky")` (its clip plays: `#text-voice-audio` `currentTime > 0`), then the narration item still has `af_bella`, then `pickVoice(… "af_bella")` again; after it, `cardRows(page, TEXT)` gives Kokoro `(measured)` and ` · on this device`. `the choice stays` and `a language the model does not speak`: `chosenIn(page, TEXT)` replaces `#licence`/`#voice`. The three Listen checks stay here and test the Text tab's `Hear it` (`#text-hear`, `#status`, `#text-sample-audio`; chips via `pickVoice(page, TEXT, …)`): `Hear it plays a sample` (empty box; the button reads `Stop` while it plays and `Hear it` after; no shelf item is added); `Hear it waits for a stopped sample, plays the newer choice, and is off while a narration works`; `Stop ends a sample and the next job still works`. Their steps and expected lines stay, with `Hear it` for `Listen` and `#status` for `#voice-bar-note`.
  - stage-4-form.mjs: `openPane` → `openTextChooser(page)` (`#language` `en`, waits for `#text-voices .model-card`); `openForm` → `pickCard(page, TEXT, model)` and `#text-voices .voice-describe`, waiting for `#own-voice` shown and `#text-pane` hidden; Cancel and `saveAndBack` return to `#text-pane`; the `#voice-primary` + `#voice` value step → `chosenIn(page, TEXT).voice === chosen.value` and `storedChoice(page, "text")` equals it.
  - stage-4-manage.mjs: `makeVoice` and every pane step → the TEXT versions; `Manage lists and removes a voice` and `Remove of a voice that another tab removed…` read the Text tab as `{ offered: <own chip with the name in the OmniVoice card>, voice: chosenIn(...).voice }` and expect `{ offered: false, voice: "auto" }` (the model check → `chosenIn(...).modelId === OMNI`); `an old recorded voice…` (:333-336) checks the OmniVoice card's chips. `Listen plays a sample of a described voice` becomes `Hear it plays a sample of a described voice`: the described voice chosen in the Text tab, `#text-hear`, the same steps and lines with `#status`.
  - stage-5-harden.mjs: the tabs check opens the pane from a ready book (`addReadyBook`, `#book-change-voice`) and expects `["tab-books"]` after Close; `Listen in a language with no sample sentence says so` becomes `Hear it in a language with no sample sentence says so`: Text tab, `#language` `sw`, empty box, click `#text-hear` → `#status` `No sample sentence for this language.`, the button still reads `Hear it`, no job (`#make` on); `a saved voice stays chosen when the voice list cannot be read` uses the TEXT helpers.
  - stage-5-pane.mjs: `the text tool keeps Use this voice` becomes `the Text tab has cards, chips and Hear it, and no Change voice` (`#change-voice`, `#voice`, `#licence` absent; `#text-voices .model-card` present; `#text-hear` shown with `Hear it`).
  - stage-5-phone.mjs `44 px controls at 390 px`: the pane is opened with `#book-change-voice` of the phone checks' book, not `#change-voice`.
- [ ] **Step 4: Add to `stage-6-chooser.mjs`:**
  - `the Text tab chooses inline`: `#make` follows `#text-voices` in document order; a Kokoro card click makes `storedChoice(page, "text")` `{ modelId: "kokoro-82m-q8", voice: "af_heart" }`; with a ready book's chapter playing in a loop (`addReadyBook`, now exported from stage-5-harden.mjs; `#audio.loop = true`), a Kokoro clip chip in the Text tab plays and `#audio` is paused.
  - `a stale saved choice for texts falls back` (Review Focus 3): `localStorage["wasmvoice.choice"]` text = `{ modelId: "gone-model", voice: "gone" }`, reload → one checked card, the `Recommended` one, with its default voice; `storedChoice(page, "text")` is still the stale one.
  - `one model for the language` (Review Focus 5): `#language` `sw` → one `.model-card` (`omnivoice-q8-16`), checked; the first chip `Automatic`; `.voice-describe` present; no `.voice-filters`.
  - `the pane and the Text tab keep their own choices` (Review Focus 1): book choice `{ supertonic-3-f16, M3 }` in localStorage, reload; Text tab `pickVoice(… KOKORO, "af_bella")`; click a Kokoro clip chip; drop `shortBook("Two Places")` → the pane opens, `#text-voice-audio` paused, `chosenIn(page, PANE)` is Supertonic 3 `M3`; `pickVoice(page, PANE, SUPERTONIC, "F2")`; Close; Text tab → `chosenIn(page, TEXT)` Kokoro `af_bella`; stored text Kokoro `af_bella`, stored book Supertonic 3 `M3`; remove the book.
- [ ] **Step 5: Implement** the HTML, the Text tool, the app wiring and the pane without its text mode.
- [ ] **Step 6: Run** `node --test tests/text-tool.test.mjs tests/book-sample.test.mjs` → PASS; `npm run check -- --only stage-1`, `stage-3`, `stage-4`, `stage-5`, `stage-6` → pass; `npm test` → pass.
- [ ] **Step 7: Commit:** `git commit -s -m "feat: the Text tab chooses its voice with the model cards"`

### Task 6: The cards on a computer and a phone

**Files:**
- Modify: `site/css/app.css` (the pane block :329-348 becomes the chooser's rules, used by both places; the 640 px query :460-601), `tests/contrast.test.mjs` (only for a new token or pair)
- Create: `tests/browser/stage-6-look.mjs` (array `lookChecks`, appended in stage-6.check.mjs)

**Interfaces:**
- Look, from the site's tokens only: `.model-cards` a grid of 2 equal columns (gap about 12 px), 1 column at `max-width: 640px`; `.model-card` `--panel`, 1 px `--line` border, radius 14 px, pointer; `.model-card.chosen` border `--accent` plus `inset 0 0 0 1px var(--accent)` (as `#shelf-list .item.selected`); `.model-pick` a full-width transparent button, left-aligned, ≥ 44 px; `.voice-speed.fast` `--ok`, `.voice-speed.slow` and `.voice-personal` `--error`; `.quality-dot` a 10 px circle, `.on` filled `--accent`, the others a 1.5 px `--muted` ring; `.voice-filter` pills like `.voice-chip`, `[aria-pressed=true]` `--accent` on `--on-accent`; `.voice-more` a chip-like pill. A new colour pair goes into `PAIRS` of contrast.test.mjs.

- [ ] **Step 1: Write `tests/browser/stage-6-look.mjs`**, each in light and dark (`SCHEME` of stage-5-look.mjs) where it reads colours:
  - `two cards a row on a computer`: at 1280 × 900, in `#voice-rows` (a choosing book's pane) and `#text-voices`, the first two cards have the same `top` and different `left`.
  - `one card a row on a phone`: at 390 × 844 (`mobile: true`), every card has the same `left`, tops increasing; `document.documentElement.scrollWidth <= innerWidth` in both places.
  - `44 px chooser controls`: every visible `.model-pick, .voice-filter, .voice-chip, .voice-more, .voice-describe` in both places is ≥ 44 px high, at 1280 and 390.
  - `chooser text reads at 4.5:1`: page code returns, for each element in both choosers with a non-blank text node, its computed `color` and the `background-color` of its nearest ancestor with one, as `#RRGGBB`; `contrastRatio` (tests/helpers/contrast.mjs) ≥ 4.5 for each, light and dark.
  - `speed and licence colours`: a `.voice-speed.fast` is `--ok`, a `.voice-speed.slow` and `.voice-personal` are `--error` (computed `rgb` against the token value), light and dark.
  - Screenshots `chooser-light-1280.png`, `chooser-dark-1280.png`, `chooser-light-390.png` (the Text tab).
- [ ] **Step 2: Run** `npm run check -- --only stage-6` → FAIL (cards stack in one column).
- [ ] **Step 3: Implement** the CSS.
- [ ] **Step 4: Run** `npm run check -- --only stage-6`, `--only stage-5` → pass; `node --test tests/contrast.test.mjs` → pass. Look at the three screenshots next to the spec's layout B and fix what differs in arrangement.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: the model cards on a computer and a phone"`

### Task 7: Hardening — book import (I6, m4, m10, m1, L203, m3)

**Files:**
- Modify: `site/js/ui/books-tool.js` (`addFile` :176-194, `addFiles` :199-207), `site/index.html` (:51 gets `multiple`; `<p id="drop-status" class="status small drop-status" role="status"></p>` after `div.books-row` :42-45), `site/css/app.css` (`.drop-status:empty { display: none; }`), `site/js/ui/messages.js`, `site/js/books/pdf-chapters.js` (:9-25), `site/js/books/pdf.js` (`topLevelOutline` :29-37), `site/js/books/txt.js` (`decodeText` :42-49), `site/js/store/shelf.js` (`addBook` :135-137, `readBookText` :148-152)
- Test: `tests/messages.test.mjs`, `tests/pdf-chapters.test.mjs`, `tests/pdf-error.test.mjs`, `tests/txt.test.mjs`, `tests/shelf.test.mjs`, `tests/contrast.test.mjs`; create `tests/browser/stage-6-harden.mjs` (array `hardenChecks`, appended in stage-6.check.mjs)

**Interfaces:**
- messages.js: `dropFailuresLine(failures: { name: string, error: unknown }[], total: number) -> string` = `<n> of <total> files could not be read: <name> (<reason>), …`; reasons by `BookError` code: `zip`, `epub`, `pdf-damaged` → `damaged`; `pdf`, `empty` → `no text`; `drm` → `locked`; `type` → `not EPUB, PDF or TXT`; anything else → `an error`.
- books-tool.js: `addFile(file) -> Promise<{ item: ShelfItem | null, failure: unknown }>` writes `Reading <file.name>.` into `#drop-status` before the read and does not show a read failure itself. `addFiles(files)` empties `#drop-status` first; with one file a failure shows in the book view as today (`showError`); with several, after the loop `#drop-status` gets `dropFailuresLine` with class `error`, or is emptied. Nothing else writes `#drop-status`, so the line stays until the next drop or file choice.
- `pdfChapters({ pageTexts, outline })`: outline items are `{ title, pageIndex, children?: { title, pageIndex }[] }`. The level used: the top level when its usable items (page in range) cover 2 or more pages; else the children of all top-level items, in order, when they cover 2 or more; else the 10-page rule. The span rules of today apply to the level used.
- pdf.js: `export async function outlineOf(pdf) -> Promise<{ title, pageIndex, children }[] | null>` replaces `topLevelOutline`: each top-level item and each of its direct `items`, resolved with `pageIndexOf`; items without a page or title are left out.
- txt.js: `export function decodeText(bytes: Uint8Array) -> string`: valid UTF-8 as it is; else, from a non-fatal UTF-8 decode, `bad` = the U+FFFD count and `good` = the other characters above U+007F; `good > bad` → that text with the U+FFFD removed; else Windows-1252.
- shelf.js: `addBook` writes `book.json` as `{ marks: 1, chapters }`; `readBookText(id)` returns the chapters as stored when `marks === 1`, else with each `text` through `stripMarks` (`text/marks.js`).

- [ ] **Step 1: Write the failing tests:**
  - messages.test `a drop names each file that could not be read, with a short reason`: `dropFailuresLine([{ name: "a.epub", error: new BookError("zip") }, { name: "b.pdf", error: new BookError("pdf") }], 5) === "2 of 5 files could not be read: a.epub (damaged), b.pdf (no text)"`; `[{ name: "c.docx", error: new BookError("type") }, { name: "d.txt", error: new Error("x") }], 2` → `"2 of 2 files could not be read: c.docx (not EPUB, PDF or TXT), d.txt (an error)"`.
  - pdf-chapters.test `one top-level item goes one level down`: 20 pages, `[{ title: "My Book", pageIndex: 0, children: [{ title: "One", pageIndex: 2 }, { title: "Two", pageIndex: 10 }] }]` → titles `["One", "Two"]`, the first from page 0 (front pages join it) to 9, the second 10-19; `one top-level item without children uses 10 pages` → `Pages 1–10`, `Pages 11–20`; `two top-level items keep the top level` (children ignored).
  - pdf-error.test `outlineOf reads the top level and one level down`: a fake pdf (`getOutline` → `[{ title: "Book", dest: [{ num: 1 }], items: [{ title: "One", dest: [{ num: 2 }], items: [] }] }]`, `getPageIndex: async (ref) => ref.num - 1`, `getDestination: async () => null`) → `[{ title: "Book", pageIndex: 0, children: [{ title: "One", pageIndex: 1 }] }]`.
  - txt.test `one stray byte keeps a UTF-8 file UTF-8`: the UTF-8 bytes of `“Café déjà vu”` with `0x92` after `Café` → `decodeText` gives `“Café déjà vu”` (no `Ã`, no U+FFFD); `as many bad bytes as good characters is Windows-1252`: `[0xC3, 0xA9, 0x93]` → `"Ã©“"`; the Windows-1252 test at :81 stays.
  - shelf.test `a new book's text keeps its markers`: a chapter text `markListing(["x = 1", "y = 2"])` reads back unchanged and `book.json` has `marks: 1`; `old book text without the mark loses its private-use characters`: `book.json` written as `{ chapters: [{ title: "One", text: "abc" }] }` → `readBookText` text `"abc"`.
  - contrast.test: `PAIRS` gets `["error", "bg"]` (the drop line sits on the page).
- [ ] **Step 2: Run** `node --test tests/messages.test.mjs tests/pdf-chapters.test.mjs tests/pdf-error.test.mjs tests/txt.test.mjs tests/shelf.test.mjs tests/contrast.test.mjs` → FAIL on the new tests.
- [ ] **Step 3: Write `tests/browser/stage-6-harden.mjs`:** `a drop of several files names the ones that could not be read` — a MutationObserver on `#drop-status` records its texts; `DROP_ON("#books-pane", …)` with `Good Drop.epub` (`shortBook("Good Drop")`), `broken.epub` (the bytes of `not a book`) and `scan.pdf` (`makePdf({ pages: [["x"]], noText: true })`) → the texts seen include `Reading broken.epub.`; `#drop-status` is `2 of 3 files could not be read: broken.epub (damaged), scan.pdf (no text)` with class `error`; the pane opens for `Good Drop`; after `#voice-primary` the line is unchanged; a new drop of one good file empties it. `the file button takes several files`: `#book-file` has `multiple`; `page.setFiles("#book-file", [two short books])` puts both on the shelf. Run `npm run check -- --only stage-6` → FAIL.
- [ ] **Step 4: Implement** the six items.
- [ ] **Step 5: Run** the unit tests → PASS; `npm test` → pass; `npm run check -- --only stage-6`, `--only stage-5` (PDF checks), `--only stage-2` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "fix: book import hardening: several files and their failures, PDF outlines, stray TXT bytes, old book text"`

### Task 8: Hardening — book state and queue (I7, m7, m8, the S3 repeat)

**Files:**
- Modify: `site/js/store/shelf.js` (new `backToChoosing`; `removeLost` :223-231), `site/js/ui/books-tool.js` (`changeLanguage` :320-329), `site/js/jobs/queue.js` (`writeStop` :116-133), `site/js/jobs/convert-book.js` (the catch :156-165 and the chapter loop :183-187), `site/js/engine/run-controller.js` (after `EngineStartError` :21-27), `site/js/ui/messages.js` (`messageFor` :50-61)
- Test: `tests/shelf.test.mjs`, `tests/queue.test.mjs`, `tests/convert-book.test.mjs`, `tests/messages.test.mjs`, `tests/browser/stage-6-harden.mjs`

**Interfaces:**
- `shelf.backToChoosing(id, { modelId, voice, language, chunkCounts }) -> Promise<ShelfItem>`: inside `inOrder`; only a book in `"paused"` with no work (`chapters.every((c) => c.done === 0 && c.state !== "ready")`), else throws `Error("not a paused book without work: <id>")`; writes `state: "choosing"`, the three fields and the chapters of `chaptersOf`.
- `removeLost`: when every file is older than ten minutes, `get(id)` once more before `storage.remove`; a meta.json that reads now keeps the folder.
- books-tool `changeLanguage(item, language)`: a fresh item in `"paused"`, with no work (`hasWork`), whose model is gone or does not speak its stored language (the fallback of add-book.js:39-43) takes the add rule: `pickModel(catalogue, { language, deviceClass, choice, ownVoices, recommendation: recommendFor({ purpose: "book", language }) })`; no pick → `refreshLater()`; else `shelf.backToChoosing` with the chunk counts of the new model and language, `clearError(id)`, `openChoosing(id)`. No question, no space check, no queue. Every other book goes the way of today.
- run-controller.js: `export class EngineRepeatError extends Error` (`name = "EngineRepeatError"`, message `the voice engine failed the same way in two chapters`, constructor `({ cause })`).
- convertBook: it keeps the last chapter that failed in this run and its `e.message` (a ready chapter clears it). A chapter whose started engine fails with that same message: the earlier chapter goes back to `{ state: "waiting", error: undefined }`, this one is not marked failed, and it throws `new EngineRepeatError({ cause: e })`.
- queue `writeStop`: not counted (book paused, its converting chapter waiting) for `EngineStartError`, `EngineRepeatError` and a quota error: `error?.name === "QuotaExceededError" || error?.code === "quota"`.
- messages: `EngineRepeatError` → `The voice engine failed the same way in two chapters. Reload the page, then press Continue.`

- [ ] **Step 1: Write the failing tests:**
  - shelf.test `backToChoosing turns a paused book without work into choosing` (`update(id, { state: "paused" })`, then the call → `state === "choosing"`, the new model, voice, language and counts); `backToChoosing refuses a book with work` (a chapter with `done: 1` → rejects `/not a paused book without work/`); `removeLost keeps a folder whose meta.json reads on the second try` (a storage wrapper whose `readJson` of that meta.json gives `null` once; `now` 11 minutes on → the folder and the item stay).
  - convert-book.test `two chapters that fail with the same error pause the book once` (3 chapters, `onCall` throws `new EngineRunError("out of memory", 1, ["oom"], true)` → rejects with `e.name === "EngineRepeatError" && e.cause.message === "out of memory"`; 2 engine calls; every chapter `waiting`, none has `error`); `different errors fail chapter by chapter` (message `error <call>` → `"failed"`, chapters `["failed", "failed", "failed"]`); `a ready chapter between two failures counts again` (fail calls 1 and 3 with one message → `["failed", "ready", "failed"]`).
  - queue.test `a repeated engine error pauses the book once, its chapters waiting` (`realQueue` with that `runEngine`: `paused`, chapters waiting, one change with an error; `enqueueBook` again → `paused` again, nothing failed); `a full disk is not counted twice: the chapter stays waiting` (`joinSegments` throws `new DOMException("full", "QuotaExceededError")` for `C1`; two runs → `paused` both times, chapters `["waiting", "waiting"]`).
  - messages.test `an engine that fails the same way twice asks for a reload`.
- [ ] **Step 2: Run** `node --test tests/shelf.test.mjs tests/convert-book.test.mjs tests/queue.test.mjs tests/messages.test.mjs` → FAIL.
- [ ] **Step 3: Add to `stage-6-harden.mjs`:** `a book that no model spoke waits for a voice after its language changes` — book choice `{ kokoro-82m-q8, af_bella }` in localStorage, reload; `shortBook("Faroese Wait", "fo")` → the language message; count the `/engine/` resource entries; `page.choose("#book-language", "en")` → state `choosing`, `#voice-pane` shown with `Choose a voice for "Faroese Wait"`, `#voice-chosen` `Chosen: Kokoro · Bella (US, female)`, no new `/engine/` entry within 3 s, no new dialog. Run `npm run check -- --only stage-6` → FAIL.
- [ ] **Step 4: Implement** the four items.
- [ ] **Step 5: Run** the unit tests → PASS; `npm test` → pass; `npm run check -- --only stage-6`, `--only engine`, `--only stage-2` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "fix: book state hardening: a book no model spoke, a repeated engine error, a full disk, lost folders"`

### Task 9: Hardening — pane and player (m2, m6, FW-RES2)

**Files:**
- Modify: `site/js/ui/voice-pane.js` (`openVoicePane` options, the returned object, `hearChosen`'s `onProgress`), `site/js/ui/books-tool.js` (`openChoosing` :217-232, `chooseVoice` :332-347, `remove` :365-382, the options), `site/js/app.js` (`listen` :271-294, `createBooksTool` :178-181), `site/js/ui/player.js` (`read` :170-178, `openChapter` :181-203, `playNarration` :210-234, `pause` :353-356)
- Test: `tests/player.test.mjs`, `tests/browser/stage-5-pane.mjs` (`while a book converts`), `tests/browser/stage-6-harden.mjs`

**Interfaces:**
- Pane: `openVoicePane` gets `bookId?: string` (books-tool passes the book's id in both calls); new `closeFor(bookId: string): void` closes the pane like `Close` when it is shown for that book, else does nothing. books-tool gets the option `closeVoicePane: (bookId) => void` (app.js passes `voicePane.closeFor`) and calls it in `remove` right after the question.
- m6: app.js `listen` calls `onProgress({ phase: "waiting" })` before `queue.runShort` when `queue.converting() !== null || (await lockHeld())`; the pane shows `SAMPLE_WAITING = "Waiting: a book is converting. The sample comes next."` in `#voice-bar-note` for that phase (after its `Starting.`), as the Text tool's `WAITING` (app.js:37); the Text tab's `Hear it` shows the same line in `#status`.
- Player: `pause()` also stops a Play whose file is still being read: `playing()` is false from the call; the file loads at its place when the read ends and does not play.

- [ ] **Step 1: Write the failing tests:** player.test `pause() while a Play reads its chapter: it loads and does not play` (a `readChapter` that waits on a promise; `pause()` → `playing() === false`; resolve; `audio.duration = 1`, `fire("loadedmetadata")` → `plays === 0`, `current()` is the book) and `pause() while a Play reads its narration: it loads and does not play` (the same with `playNarration`).
- [ ] **Step 2: Run** `node --test tests/player.test.mjs` → FAIL.
- [ ] **Step 3: Browser checks:** stage-6-harden `the pane closes when its book is removed beside it` (`shortBook("Removed Beside")` → pane shown; `removeBook(page, "Removed Beside")` → within 5 s `#voice-pane` hidden and `#books-pane` shown). stage-5-pane `while a book converts`: the converting book becomes `checkBook(CONVERTING)` (its long middle chapter keeps it converting); a MutationObserver records `#voice-bar-note` from before the `#voice-hear` click; at the click the book is `converting`, and the notes include `Waiting: a book is converting. The sample comes next.` Run `npm run check -- --only stage-6` and `--only stage-5` → FAIL.
- [ ] **Step 4: Implement** the three items.
- [ ] **Step 5: Run** `node --test tests/player.test.mjs` → PASS; `npm test` → pass; `npm run check -- --only stage-5`, `--only stage-6` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "fix: the pane closes for a removed book, a sample says it waits, Pause stops a Play that still reads"`

### Task 10: Hardening — one size unit and the cloth cover title (FW-RES1, T18-WRAP)

**Files:**
- Modify: `site/js/ui/bytes.js` (all), `site/js/ui/shelf-view.js` (:6, `formatBytes` :20-21, :105), `site/js/ui/manage-view.js` (:4, `voiceSize` :13-16, :116, :134), `site/js/ui/text-tool.js` (:10, `modelLine` :57), `site/js/ui/voice-pane.js` (`downloadLine` :38-39 goes; the pane uses `modelLine`), `site/css/app.css` (`.cloth-title` :241-253; if needed `#books-list .cloth-cover` :489), `docs/try/stage-1.md:25,35`
- Test: `tests/bytes.test.mjs`, `tests/manage-view.test.mjs`, `tests/one-helper.test.mjs:16`, `tests/text-tool.test.mjs`, `tests/browser/helpers.mjs` (`storageMb` :99-104), `tests/browser/stage-1.check.mjs:13`, `tests/browser/stage-2-manage.mjs:73`, `tests/browser/stage-5-look.mjs:24`

**Interfaces:**
- bytes.js exports only `decimalSize(bytes)`; its header says the page shows decimal sizes, the unit of a download.
- Storage line `${decimalSize(usage)} used in this browser`; Manage's books, narrations and models `decimalSize`; `voiceSize(bytes)` one decimal of decimal MB under 10 MB (`Math.round(bytes / 1e5)` tenths), else `decimalSize`.
- `modelLine({ loadedBytes, totalBytes })` = `Getting the voice model: ${decimalSize(loadedBytes)} of ${decimalSize(totalBytes)} (one time)` for the Text tool, the book view and the pane.
- Cloth title: at the 9 px floor the letter spacing goes to 0 before a word breaks (1 px on the shelf, 1.5 px on the book cover above the floor); the floor and the 14/21 px caps stay. If a 10-letter word still splits at 390 px, the phone shelf cover's side padding goes from 6 px to 4 px.

- [ ] **Step 1: Write the failing tests:** bytes.test: the binary test goes, the decimal one stays. manage-view.test with decimal sizes: `0` → `0.0 MB`, `720_000` → `0.7 MB`, `6_240_000` → `6.2 MB`, `9_940_000` → `9.9 MB`, `9_960_000` → `10 MB`, `12_400_000` → `12 MB`. one-helper.test: `filesWith(/\/ 1e6\b/)` → `["ui/bytes.js"]` and `filesWith(/\/ 1048576\b|1024 \*\* 3|104857\.6/)` → `[]`. text-tool.test `the model line is in decimal MB`: `modelLine({ loadedBytes: 150_000_000, totalBytes: 312_785_732 }) === "Getting the voice model: 150 MB of 313 MB (one time)"`.
- [ ] **Step 2: Run** `node --test tests/bytes.test.mjs tests/manage-view.test.mjs tests/one-helper.test.mjs tests/text-tool.test.mjs` → FAIL.
- [ ] **Step 3: Browser and guide:** `storageMb` multiplies GB by 1000; stage-1 `MODEL_LINE = /^Getting the voice model: (\d+) MB of 313 MB \(one time\)$/`; stage-2-manage :73 asserts `models[0].mb === 313`; stage-5-look `WORD_TITLES` gets `"Converting Hour"` (its 390 px pass asserts no split word); docs/try/stage-1.md :25 and :35 say `Getting the voice model: N MB of 313 MB (one time)`. Run `npm run check -- --only stage-5` → FAIL on `Converting Hour` at 390 px.
- [ ] **Step 4: Implement** the sizes and the cover rule.
- [ ] **Step 5: Run** the unit tests → PASS; `npm test` → pass; `npm run check -- --only stage-1`, `stage-2`, `stage-4`, `stage-5` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "fix: one size unit across the site, and a 10-letter word stays whole on a phone cover"`

### Task 11: The hand test guide and the README

**Files:** create `docs/try/stage-6.md`; modify `README.md` (:12 and :15 of "What it does"), `tests/try-guides.test.mjs`

- [ ] **Step 1:** `docs/try/stage-6.md` in the style of `docs/try/stage-5.md` (title `# Stage 6: the hand test`, the test site, "Before you start", numbered steps with what you should see), only the new things: the logo in the header and in the tab, light and dark; the Text tab's cards and chips (the facts in their order, the quality dots, `Personal use only` in red, a clip on a chip, `All 28` and the filters on Kokoro in English, `16 more` on PocketTTS, OmniVoice's `Automatic` and `Describe a voice`, `Make the audio`); the same chooser in a new book's pane with `Hear it read from your book` and `Start the audiobook`, and that the Text tab keeps its own choice; the phone (one card a row); then the hardening a person can see: a drop of several files with a bad one, the file button with several files, `Reading <file name>.`, a PDF whose outline has one top-level item, a book in a language no model speaks whose language he changes, a book removed while its pane is open, one size unit in Manage, the storage line and the download line, the shelf cover of a long word on the phone, the sample's waiting line while a book converts. The Text tab's `Hear it`: with an empty box it reads the sample sentence, with typed text the first lines of it, also with a described voice. A first note: the earlier guides' Text-tab `Voice` list and `Change voice` are now the cards and chips, and `Listen` is now `Hear it`. No book text.
- [ ] **Step 2:** README "What it does": the `Choose a voice, then start.` line says the models show side by side as cards (speed on this device, download size, languages, quality, licence) with the chosen model's voices as chips, a chip plays a short ready clip, and the chosen voice can read the first lines of your own book; the `Text narration.` line says you choose the model and voice in the same cards and chips.
- [ ] **Step 3:** try-guides.test `the stage 6 hand test names what the page shows`: stage-6.md includes `` `Recommended` ``, `` `Personal use only` ``, `` `Describe a voice` ``, `` `All 28` ``, `` `Make the audio` ``, `` `Start the audiobook` ``, `` `Hear it read from your book` ``, `` `Hear it` `` and `files could not be read`, and no `/\d+\.\d+x/`. `npm test` → pass.
- [ ] **Step 4: Commit:** `git commit -s -m "docs: the stage 6 hand test guide and the chooser in the README"`

### Task 11b: The welcome panel in the empty book view

Added 2026-12-15 after the owner's request; design `docs/specs/2026-12-15-wasmvoice-welcome-panel.md` (approved, mockup A on the canvas "wasmvoice welcome panel mockups"). The exact copy is in the design; use it verbatim.

**Files:**
- Create: `site/js/ui/welcome.js`, `tests/welcome.test.mjs`
- Modify: `site/index.html` (`<p id="book-empty" …>` :60 becomes the container below), `site/js/app.js` (one call), `site/css/app.css` (the panel rules), `tests/browser/stage-6-harden.mjs` (one check), `docs/try/stage-6.md` (one step, first after "Before you start"), `tests/try-guides.test.mjs`
- `site/js/ui/book-view.js` does not change: it keeps hiding and showing `#book-empty` as today.

**Interfaces:**
- HTML: `<div id="book-empty" class="book-empty">` holds `<section id="welcome" class="welcome" aria-labelledby="welcome-title">` (`button#welcome-close[type=button][aria-label="Close"]` with `×`; `h2#welcome-title`; a `ul` of the four points, each `li` starting with an inline stroke check-mark `svg[aria-hidden="true"]`; the link `a[href="https://github.com/Aditya1404Sal/wasmvoice"][target="_blank"][rel="noopener noreferrer"]` on the words `Open source`), then `<p class="book-hint muted">Drop an EPUB, PDF or TXT file on the shelf to make an audiobook.</p>`.
- `site/js/ui/welcome.js`: `export const WELCOME_KEY = "wasmvoice.welcome"`; `export function createWelcome({ storage, root, panel, close }) -> { isOpen: () => boolean }`. Open unless `storage.getItem(WELCOME_KEY) === "closed"` (a `getItem` that throws counts as open). Open: `panel.hidden = false`, `root.classList.add("welcome-open")`. A click on `close`: hidden, class removed, `storage.setItem(WELCOME_KEY, "closed")` (a throw is ignored: closed for this visit only). app.js calls it once with `localStorage`, `$("book-empty")`, `$("welcome")`, `$("welcome-close")`.
- CSS from the site's tokens only: `.book-empty.welcome-open` is the card (`--panel`, 1 px `--line` border, radius 14 px, padding about 26px 28px 24px, `max-width: 560px`, `position: relative`); the heading in `var(--serif)`, about 28 px (24 px at `max-width: 640px`); list gap about 11 px, 16 px text; the check marks in `--accent`; `#welcome-close` absolute at the top right, 44 × 44 px; `.welcome-open .book-hint` gets a 1 px `--line` top border and about 16 px space above and below it. The closed state is today's one muted line.

- [ ] **Step 1: Write the failing unit tests** (welcome.test.mjs, with small fake elements: `{ hidden, classList: { add, remove, contains }, onclick }` and a fake storage): `open by default` (`isOpen()` true, panel shown, root has `welcome-open`); `stays closed after a close` (storage `"closed"` → `isOpen()` false, panel hidden, no class); `a close hides it and remembers it` (click → hidden, class gone, storage holds `"closed"`); `a storage that throws on write still closes it for this visit`; `a storage that throws on read shows it`.
- [ ] **Step 2: Run** `node --test tests/welcome.test.mjs` → FAIL (no module).
- [ ] **Step 3: Add to `stage-6-harden.mjs`:** `the welcome panel shows until it is closed` — remove `wasmvoice.welcome` from localStorage, reload, close the intro dialog as the other checks do → `#welcome` shown; `#welcome-title` text `Turn any book into an audiobook`; the four `li` texts exactly the design's; the link's `href`, `target`, `rel`; `#welcome-close` at least 44 px high and wide; the welcome texts read at 4.5:1 on their background in light and dark (the helper of stage-6-look's contrast check); click `#welcome-close` → `#welcome` hidden and `.book-hint` shown with its text; reload → `#welcome` still hidden; drop `shortBook("Welcome Away")` → `#book-empty` hidden (the book view as before); remove the book and the key. Run `npm run check -- --only stage-6` → FAIL.
- [ ] **Step 4: Implement** the HTML, welcome.js, the app.js call and the CSS.
- [ ] **Step 5: Guide:** docs/try/stage-6.md gets the step: open the test site in a private window → the welcome panel with its heading, the four points and the GitHub link; press × → only the drop line stays; reload → it stays closed. try-guides.test adds `` `Turn any book into an audiobook` `` to the stage 6 strings.
- [ ] **Step 6: Run** `node --test tests/welcome.test.mjs` → PASS; `npm test` → pass; `npm run check -- --only stage-6`, `--only stage-5`, `--only stage-2` → pass (screenshots of stage-5-look now show the panel in the empty view: that is expected).
- [ ] **Step 7: Commit:** `git commit -s -m "feat: a welcome panel in the empty book view"`

### Task 11c: The keep-open line while a book converts

Added 2026-12-15 after the owner's question; design `docs/specs/2026-12-15-wasmvoice-keep-open-line.md` (approved). The two texts are in the design; use them verbatim.

**Files:**
- Modify: `site/index.html` (one element after `#book-progress`), `site/js/ui/book-view.js` (show, hide and text in the draw), `tests/browser/stage-6-harden.mjs` (one check), `docs/try/stage-6.md` (one step), `tests/try-guides.test.mjs`

**Interfaces:**
- HTML: `<p id="keep-open" class="keep-open muted small" hidden></p>` directly after `<p id="book-progress" class="book-progress"></p>` and before `#keep-screen`.
- `site/js/ui/book-view.js`: `export const KEEP_OPEN = { computer: "<computer text>", phone: "<phone text>" }`. In the draw, next to `keepScreen.hidden = …`: `#keep-open` is shown when the existing `converting` is true (state `converting` or `waiting`), else hidden; its text is `KEEP_OPEN[deviceClass()]` (book-view.js already imports `deviceClass`). No new CSS rule unless the line needs space above or below to sit like `#keep-screen-note`.

- [ ] **Step 1: Add to `stage-6-harden.mjs`:** `the keep-open line says what to do for the device while a book converts` — with the held engine the stage-5 phone check uses, start `shortBook("Keep Open")`; when it is converting: `#keep-open` shown with the computer text; press Pause and wait for `paused` → `#keep-open` hidden. Then with `Emulation.setUserAgentOverride` (`ANDROID_UA`, `ANDROID_METADATA` from `stage-2-jobs.mjs`), reload, start `shortBook("Keep Open Phone")`; when it is converting: `#keep-open` shown with the phone text. In `finally`: the real engine, the user agent cleared, reload; remove both books. Run `npm run check -- --only stage-6` → FAIL.
- [ ] **Step 2: Implement** the element and the draw lines.
- [ ] **Step 3: Guide:** docs/try/stage-6.md gets the step (after the step that starts a book): on a computer, while a book converts, the line under the progress says to keep the tab open and that it can be in the background; on a phone, it says to keep the page in front. try-guides.test adds `` `Keep this tab open` `` to the stage 6 strings.
- [ ] **Step 4: Run** `npm test` → pass; `npm run check -- --only stage-6`, `--only stage-5`, `--only stage-2` → pass (a screenshot of a converting book now shows the line: that is expected).
- [ ] **Step 5: Commit:** `git commit -s -m "feat: say how to keep a book converting on this device"`

### Task 12: Full checks and the test deploy

- [ ] **Step 1:** `npm test` → all pass. `npm run check` → all pass (record passed/failed/skipped). `npm run check -- --epub "<the owner's EPUB path>"` (the controller gives the path; local only, no book text anywhere) → pass. `node deploy/stage-site.mjs test && node deploy/scan.mjs --require-env` → `scan clean`; record the staged size.
- [ ] **Step 2:** The test deploy (approved for this round): `deploy/wr.sh deploy test`, then `perl -e 'alarm shift; exec @ARGV' 900 deploy/smoke.sh https://test.wasmvoice.com` and `perl -e 'alarm shift; exec @ARGV' 600 node deploy/smoke-page.mjs https://test.wasmvoice.com` → pass (the smoke now lists `ok   /favicon.svg status 200`).
- [ ] **Step 3:** Report the counts, the deploy version and `docs/try/stage-6.md` to the owner. The live wasmvoice.com waits for his word; nothing is pushed.
