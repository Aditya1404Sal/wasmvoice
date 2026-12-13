# wasmvoice Plan 4b: The test site. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stages 0-4 run on https://test.wasmvoice.com, with the notices and privacy pages that a public site needs, and with no private detail in any served file.

**Architecture:** The owner decided on 2026-12-13 that the test site gets the build after stage 4, and that the notices page and the deploy setup come forward from stage 5 for it. The site stays static: a deploy folder `.deploy/site` is made from `site/` (without the stage 0 lab) plus the build files that the GPL and LGPL ask for, scanned, and uploaded to the assets-only Worker `wasmvoice-test`. The live Worker `wasmvoice` gets its config now and a deploy only on the owner's word.

**Tech Stack:** HTML, CSS, Node 26 built-ins, bash, curl, the installed wrangler 4.166.0 (`~/Desktop/android-unkernel/tools/wrangler`, metrics off), Emscripten (the engine's own toolchain, for Task 1 only).

**Spec:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`: section 3 (Licences), 6.12 (Privacy and notices), 6.13 (Hosting). Read them before you start a task.

## Global Constraints

- Everything in plan 4's Global Constraints still holds.
- Deploy only to the Worker `wasmvoice-test` (test.wasmvoice.com). The live Worker `wasmvoice` (wasmvoice.com) gets a config file but no deploy (spec 6.13: deploys happen only on the owner's word; his word on 2026-12-13 covers the test site).
- The deploy wrapper refuses any Worker name except `wasmvoice` and `wasmvoice-test`. The Cloudflare values in `~/.config/wasmvoice/cloudflare.env` are read only by the wrapper and the scan; nothing prints a value (names only).
- No served file contains: a value of that env file, a Mac path (`/Users/`), the macOS user name, the owner's private email (read at run time from `git config user.email`, never written into a file), `.superpowers`, ledger words ("Ruling", "subagent"), or the names Betty, Golem or wasmCloud. The scan runs before every deploy and covers every file, `.wasm` included.
- The isolation headers on every path are the ones `tools/serve.mjs` sends: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: cross-origin`.
- One served file is at most 25 MiB (spec 6.2, 6.13).
- The stage 0 lab (`site/lab/`) is not deployed.
- No npm and no new tool. The wrangler install of 2026-12-05 is the one tool this plan uses beyond plan 4.

## Review Focus

1. A private string inside a binary file (a `.wasm` or `.bin`): the scan reads bytes, not only text lines. (Task 3: "the scan finds a path in a binary file")
2. A Worker config with another name, or no `--config`: the wrapper refuses before it reads the env file. (Task 3: "the wrapper refuses another Worker")
3. A rebuilt engine that behaves differently: every browser check passes with the rebuilt files, and each file stays under 25 MiB. (Task 1)
4. A notices link that works locally but not on the deployed site, or the reverse: every link of the notices page is checked against the deploy folder. (Task 3: "every notices link is in the deploy folder")
5. Headers missing on some path (a `.wasm`, a `.bin`, a 404): the smoke test checks the page, an engine file and the eSpeak data file. (Task 3, `deploy/smoke.sh`)

---

### Task 1: The engine files carry no Mac path

**Files:** Modify `engine/build.sh` (and the family builds it calls). Output: `site/engine/*/` (git-ignored build output).

Today each `site/engine/<family>/audiocpp_cli.wasm` holds absolute source paths of this Mac (from `__FILE__` in ggml and libespeak-ng asserts, and eSpeak-ng's compiled data directory).

- [ ] **Step 1:** Take the shared build slot `~/Desktop/golem/tmp/team/locks/build-1` (as earlier engine builds did) for the whole rebuild; free it at the end.
- [ ] **Step 2:** Make the build map the repository root to a neutral prefix: `-ffile-prefix-map=<root>=/wasmvoice` (C and C++, also for the eSpeak-ng part). A path that the map does not reach (eSpeak-ng's data directory) gets a neutral value through a build option; if no option exists, `engine/build.sh` replaces it after the link with a byte string of the same length, and says so in a comment.
- [ ] **Step 3:** Rebuild all four families. Expected: `LC_ALL=C grep -c -a /Users/ site/engine/*/*` prints 0 for every file; `node tools/check-engine-sizes.mjs` passes (each file under 25 MiB).
- [ ] **Step 4:** `node tools/browser/run.mjs` (0 failed) and the unit suite.
- [ ] **Step 5:** Commit `build: the engine files carry no path of the build machine`.

---

### Task 2: The notices and privacy pages

**Files:** Create `site/notices.html`, `site/privacy.html`, `site/licenses/` (licence texts as `.txt`). Modify `site/index.html` (a footer with `Notices` and `Privacy` links), `site/css/app.css`.

- [ ] **Step 1: Write `privacy.html`** (spec 6.12, plain sentences): no analytics, no tracking, no error reports; everything you make stays in your browser's storage on this device; your voices and recordings never leave the device; the site downloads model files from Hugging Face, so Hugging Face sees your device's address; nothing else leaves the device; the microphone is used only after you click Record.
- [ ] **Step 2: Write `notices.html`** (spec 3 and 6.12): one entry for each part, with its licence (linked to its text), its source and its credit:
  - wasmvoice's own code: Apache-2.0.
  - audio.cpp (the engine): Apache-2.0, the pinned commit, its source link.
  - eSpeak-ng: GPL-3.0-or-later, the version or commit the build used (read it from the build tree), only in the Kokoro engine file `engine/kokoro_tts/` (which is distributed under GPL-3.0 terms); the Corresponding Source: eSpeak-ng and audio.cpp at those commits, unmodified, plus our build files at `/source/`.
  - FFmpeg's native AAC encoder: LGPL-2.1-or-later, n9.1, unmodified, `codec/aac/README.txt`, our build files at `/source/`.
  - Each model of `site/catalogue.json`: name, licence, the Hugging Face repository at its pinned commit, the credit. Supertonic 3: the OpenRAIL-M use rules apply to you too (link). PocketTTS: CC-BY-4.0 credit. OmniVoice: CC-BY-NC, personal use only; its model card forbids cloning a voice without the speaker's permission.
  - Licence texts that exist in the local source trees (`engine/.src/`, `engine/.build/`, `engine/aac/`) are copied into `site/licenses/`; a licence with no local text is linked to its official page.
- [ ] **Step 3:** Both pages use `css/app.css`, link back to the start page, and have the plain style of the rest of the site.
- [ ] **Step 4:** A unit test `tests/notices.test.mjs`: every model of the catalogue is named on `notices.html`; every local link of both pages points to a file in `site/` or to a `/source/` file that Task 3's deploy folder adds (the list `SOURCE_FILES` that Task 3 exports, or a fixed list here that Task 3 then imports).
- [ ] **Step 5:** `node tools/browser/run.mjs` (0 failed; the start page still passes its checks with the footer). Commit `feat: the notices and privacy pages`.

---

### Task 3: The deploy folder, the scan, the wrapper and the smoke tests

**Files:** Create `deploy/stage-site.mjs`, `deploy/scan.mjs`, `deploy/wr.sh`, `deploy/wrangler.test.jsonc`, `deploy/wrangler.jsonc`, `deploy/smoke.sh`, `deploy/smoke-page.mjs`, `site/_headers`, `tests/deploy.test.mjs`. Modify `.gitignore` (`.deploy/`), `README.md` (a short "Deploy" section).

**Interfaces:**
- `deploy/stage-site.mjs` (Node, no arguments): removes and makes `.deploy/site` = `site/` without `lab/`, plus `/source/` with copies of `engine/build.sh`, `engine/families.json`, `engine/aac/build.sh`, `engine/aac/aac_shim.c`, `engine/aac/ffmpeg.json` (export `SOURCE_FILES`). It refuses when a file is above 25 MiB or an engine family folder is missing.
- `deploy/scan.mjs [dir]` (default `.deploy/site`): reads every file as bytes and reports `<file>: <rule name>` for each rule of the Global Constraints; prints names of env values only; exit 1 on any finding.
- `deploy/wr.sh --config <file> <wrangler args...>`: refuses (exit 2, before it reads the env file) unless the config's `name` is `wasmvoice` or `wasmvoice-test`; then runs wrangler from `deploy/` with the token and account id of `~/.config/wasmvoice/cloudflare.env` (never printed), `WRANGLER_SEND_METRICS=false`, `WRANGLER_BIN` (default: the wrangler of `~/Desktop/android-unkernel/tools/wrangler`).
- `deploy/wrangler.test.jsonc`: name `wasmvoice-test`, assets only (directory `../.deploy/site`), `workers_dev: false`, route `test.wasmvoice.com` as a custom domain. `deploy/wrangler.jsonc`: the same for `wasmvoice` and `wasmvoice.com`.
- `site/_headers`: the three isolation headers on `/*`.
- `deploy/smoke.sh <base URL>`: curl checks, each printed as `ok` or `FAIL`: the page 200 with the three headers; `/engine/kokoro_tts/audiocpp_cli.wasm` 200 with COEP and below 25 MiB; `/engine/kokoro_tts/espeak-ng-data.bin` 200; `/catalogue.json` 200; `/notices.html`, `/privacy.html`, `/source/build.sh` 200; `/lab/` not 200.
- `deploy/smoke-page.mjs <base URL>`: headless Chrome through `tools/browser/cdp.mjs` (throwaway profile): the page loads, `crossOriginIsolated` is true, the "cannot run here" message is hidden, the device test shows a result. No model download.
- [ ] **Step 1: Write the failing tests** in `tests/deploy.test.mjs`: `the deploy folder has no lab and has the source files`; `the scan finds a path in a binary file` (a temp folder with a `.wasm` file that holds `/Users/x/`); `the scan names an env value without printing it` (a temp env file through an option of `scan.mjs`); `the wrapper refuses another Worker` (a temp config named `other`; `WRANGLER_BIN=/usr/bin/true`; exit 2); `every notices link is in the deploy folder`.
- [ ] **Step 2:** Implement; the tests pass; `node deploy/stage-site.mjs && node deploy/scan.mjs` prints no finding (after Task 1).
- [ ] **Step 3:** Commit `feat: the deploy folder, the scan and the deploy wrapper`.

---

### Task 4 (the controller): deploy to test.wasmvoice.com

- [ ] `node deploy/stage-site.mjs`, `node deploy/scan.mjs` (no finding), `deploy/wr.sh --config wrangler.test.jsonc deploy`, `deploy/smoke.sh https://test.wasmvoice.com` (all ok), `node deploy/smoke-page.mjs https://test.wasmvoice.com`. Ledger: the Worker version id. A failure that needs an account change (token rights, the custom domain) goes to the owner.
