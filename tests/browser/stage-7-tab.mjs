// Stage 7: the Transcribe tab. A link with no helper opens the setup dialog, which sees a dev helper (helper.ts from the
// repo with the fake yt-dlp, WASMVOICE_HELPER_DEV=1) start; a yt-dlp failure offers Update yt-dlp; a stored transcript
// opens with its lines and downloads; a dropped fixture becomes a transcript through stand-in engine runs, and an
// engine that cannot start pauses it; a phone sees one line. No model is downloaded: the dropped file's checks serve a
// catalogue with a small site file as Whisper.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clearWidth, closeIntro, js, mark, poll, sleep } from "./helpers.mjs";
import { FAKE_ENGINE, FILE_ENGINE, REAL_ENGINE } from "./engine-failures.mjs";
import { ANDROID_UA, ANDROID_METADATA } from "./stage-2-jobs.mjs";
import { measure } from "./stage-5-look.mjs";
import { PHONE, setWidth } from "./stage-5-phone.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HELPER_TS = join(REPO, "helper/helper.ts");
const FAKE_YTDLP = join(REPO, "helper/test/fake-yt-dlp.sh");
const PORT = 47821;
const DENO = ["/opt/homebrew/bin", ...(process.env.PATH ?? "").split(":")].map((dir) => join(dir, "deno")).find((p) => existsSync(p));
/** The fake yt-dlp's title of every video. */
const TITLE = "A fake title — ॐ, 50% & more";
const FAIL_LINE = "yt-dlp could not get this video: ERROR: [fake] fail: This video is not available";
const PHONE_LINE = "Transcribe needs a computer for now.";
const LANGUAGE_KEY = "wasmvoice.transcribeLanguage";
const CANNOT_START = "The speech-to-text engine could not start. Reload the page, then press Continue.";
const DIALOG = [
  "Get YouTube links on this computer",
  "A small helper on this computer downloads the audio with yt-dlp, through your own internet connection. Nothing goes through a wasmvoice server.",
  "Paste this line in Terminal (Mac or Linux) and press Return:",
  "curl -fsSL https://github.com/Aditya1404Sal/wasmvoice/releases/download/helper-v1/install.sh | sh",
  "It installs yt-dlp, Deno and the helper in ~/.wasmvoice-helper, with no admin password. It starts the helper now and at each login.",
  "To remove it all: sh ~/.wasmvoice-helper/uninstall.sh",
  "Chrome may ask if wasmvoice.com may connect to apps on this device. Choose Allow.",
  "Download only what you may download.",
];

/** @returns {Promise<boolean>} true when something listens on 127.0.0.1:port */
const listening = (port) => new Promise((resolve) => {
  const socket = connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});
// Another helper (an installed one) on the port would answer in place of the dev helper.
const SKIP = !DENO ? "needs deno on PATH (or /opt/homebrew/bin/deno)"
  : (await listening(PORT)) ? `port ${PORT} is in use (an installed helper?): the checks run their own dev helper there` : null;

/** @type {{ child: import("node:child_process").ChildProcess, log: string } | null} the dev helper of these checks */
let helper = null;
process.on("exit", () => helper?.child.kill());

/** Starts helper.ts from the repo with the fake yt-dlp, with the permissions of the installed helper's run.sh. */
function startHelper(tmp) {
  const log = join(tmp, "fake-yt-dlp.log");
  writeFileSync(log, "");
  const child = spawn(DENO, [
    "run", "--no-prompt", `--allow-net=127.0.0.1:${PORT}`, `--allow-run=${FAKE_YTDLP}`, `--allow-read=${tmp}`, `--allow-write=${tmp}`,
    "--allow-env=HOME,WASMVOICE_HELPER_DEV,WASMVOICE_YTDLP,WASMVOICE_DENO", HELPER_TS,
  ], {
    env: {
      ...process.env, HOME: tmp, DENO_DIR: join(tmp, "deno"), WASMVOICE_HELPER_DEV: "1", WASMVOICE_YTDLP: FAKE_YTDLP,
      WASMVOICE_DENO: "/fake/bin/deno", WASMVOICE_FAKE_LOG: log,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  helper = { child, log };
}

async function stopHelper() {
  const running = helper;
  helper = null;
  if (!running || running.child.exitCode !== null) return;
  const ended = new Promise((resolve) => running.child.once("exit", resolve));
  running.child.kill();
  await ended;
  await poll(() => listening(PORT), (on) => !on, "the dev helper to stop", 10_000);
}

/** A dev helper that answers; a restart can take more than 10 s. */
async function runningHelper(tmp) {
  if (!helper || helper.child.exitCode !== null) startHelper(tmp);
  await poll(() => listening(PORT), Boolean, "the dev helper to listen", 30_000);
  return helper;
}

/** @returns {string[][]} the fake yt-dlp's calls, each its arguments */
const fakeCalls = () => readFileSync(helper.log, "utf8").split("\n").filter(Boolean).map((line) => line.split("\x1f").slice(0, -1));
const infoCalls = (url) => fakeCalls().filter((args) => args.includes("-J") && args.at(-1) === url).length;

const visible = (id) => `(document.getElementById(${js(id)})?.getClientRects().length ?? 0) > 0`;
const ROWS = `[...document.querySelectorAll("#transcripts-list .item")].map((li) => ({
  title: li.querySelector(".item-title").textContent, state: li.querySelector(".item-state").textContent }))`;
const transcriptRows = (page) => page.eval(ROWS);
const stateOf = (title) => `((${ROWS}).find((r) => r.title === ${js(title)})?.state ?? "")`;
const rowPart = (title, part) =>
  `[...document.querySelectorAll("#transcripts-list .item")].find((li) => li.querySelector(".item-title").textContent === ${js(title)})?.querySelector(${js(part)})`;

/** Page code: the stored meta.json of every transcript with this title, oldest first. */
const stored = (title) => `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  const { createShelf } = await import("/js/store/shelf.js");
  const items = await createShelf(await createOpfsStorage()).list();
  return items.filter((i) => i.kind === "transcript" && i.title === ${js(title)}).reverse();
})()`;

/** Page code: the size of a shelf file, or null. */
const fileSize = (id, name) => `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  return (await createOpfsStorage()).size(${js(`shelf/${id}/${name}`)});
})()`;

/** Opens the page on the Transcribe tab. */
async function openTab(page, site) {
  await page.goto(site);
  await closeIntro(page);
  await page.click("#tab-transcribe");
  await page.waitFor(visible("transcribe-pane"), { timeout: 10_000, what: "the Transcribe tab" });
}

/** Removes every transcript with this title with its shelf row's Remove (the page accepts the question). */
async function removeTranscripts(page, title) {
  for (let n = 0; (await transcriptRows(page)).some((r) => r.title === title); n++) {
    const count = (await transcriptRows(page)).length;
    await page.click(await mark(page, rowPart(title, ".remove"), `transcript-remove-${n}`));
    await poll(() => transcriptRows(page), (rows) => rows.length < count, `${title} to go away`, 30_000);
  }
}

/** Page code: from now on window.__helperCalls lists the page's requests to the helper ("POST /audio"). */
const WATCH_HELPER = `(() => {
  window.__realFetch ??= window.fetch;
  const real = window.__realFetch;
  window.__helperCalls = [];
  window.fetch = (input, init) => {
    const url = String(input?.url ?? input);
    if (url.startsWith("http://127.0.0.1:${PORT}/")) window.__helperCalls.push((init?.method ?? "GET") + " " + new URL(url).pathname);
    return real(input, init);
  };
})()`;

/**
 * Serves the catalogue with a small site file as Whisper and as the separation model, so a job downloads no model.
 * @returns {() => Promise<void>} puts the real catalogue back
 */
async function smallModels(page) {
  const catalogue = JSON.parse(readFileSync(join(REPO, "site/catalogue.json"), "utf8"));
  const small = { url: "models/silero_vad/LICENSE.txt", bytes: statSync(join(REPO, "site/models/silero_vad/LICENSE.txt")).size, sha256: null };
  catalogue.transcribe.whisper.files = [{ ...small, mount: "/model.gguf" }];
  catalogue.transcribe.separate.files = [{ ...small, mount: "/separate.gguf" }];
  const body = Buffer.from(JSON.stringify(catalogue)).toString("base64");
  const off = page.on("Fetch.requestPaused", ({ requestId }) => {
    page.send("Fetch.fulfillRequest", {
      requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body,
    }).catch(() => {});
  });
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/catalogue.json" }] });
  return async () => {
    off();
    await page.send("Fetch.disable");
  };
}

/** The 6 s tone fixture, as base64. */
const toneFixture = () => readFileSync(new URL("../fixtures/transcribe/tone.wav", import.meta.url)).toString("base64");

/** Page code: removes the small stand-in Whisper that a dropped file's check stored. */
const REMOVE_STAND_IN = `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  await (await createOpfsStorage()).remove("models/whisper-large-v3-q8");
})()`;

/** Page code: drops the file (base64 bytes) on the tab's drop area, as a person drags it from the desktop. */
const dropFile = (name, type, base64) => `(() => {
  const bytes = Uint8Array.from(atob(${js(base64)}), (c) => c.charCodeAt(0));
  const data = new DataTransfer();
  data.items.add(new File([bytes], ${js(name)}, { type: ${js(type)} }));
  const zone = document.getElementById("transcribe-drop");
  for (const type of ["dragenter", "dragover", "drop"]) {
    zone.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }
})()`;

export const tabChecks = [
  {
    name: "a link with no helper opens the dialog, and the dialog sees the helper start",
    skip: SKIP,
    timeout: 3 * 60_000,
    async run({ page, site, tmp, assert, log }) {
      await stopHelper();
      await openTab(page, site);
      assert.equal(await page.eval(`document.getElementById("transcribe-get").disabled`), true, "Get is on with no link");
      await page.fill("#transcribe-link", "https://x.test/video");
      await page.click("#transcribe-get");
      await page.waitFor(`document.getElementById("helper-dialog").open && document.getElementById("helper-status").textContent === "Waiting for the helper."`,
        { timeout: 20_000, what: "the dialog, waiting for the helper" });
      const lines = await page.eval(`[...document.querySelectorAll("#helper-dialog h2, #helper-dialog p:not(:has(button)), #helper-line")]
        .map((el) => el.textContent.trim()).filter((t) => t && t !== "Waiting for the helper.")`);
      assert.deepEqual(lines, DIALOG);
      await sleep(2500);
      assert.equal(await page.text("#helper-status"), "Waiting for the helper.", "the dialog went on without a helper");

      startHelper(tmp);
      const started = Date.now();
      await page.waitFor(`document.getElementById("helper-status").textContent === "The helper is ready."`,
        { timeout: 30_000, what: "The helper is ready." });
      log(`the dialog saw the helper ${((Date.now() - started) / 1000).toFixed(1)} s after its start`);
      await page.click("#helper-close");
      await page.waitFor(`${stateOf(TITLE)} === "Choose the language"`, { timeout: 30_000, what: "the transcript of the link on the shelf" });
      assert.equal(await page.text("#transcript-title"), TITLE, "the video's title above the progress");
      const [item] = await page.eval(stored(TITLE));
      assert.deepEqual([item.state, item.source.type, item.source.url, item.source.file, item.source.seconds],
        ["choosing", "link", "https://x.test/video", "source.webm", 42.5]);
      assert.equal(await page.eval(fileSize(item.id, "source.webm")), 1024 * 1024, "the whole audio is stored");
      assert.equal(await page.eval(`document.getElementById("transcribe-link").value`), "", "the link field is empty again");
      assert.ok(fakeCalls().some((args) => args.includes("-o") && args.at(-1) === "https://x.test/video"), "yt-dlp streamed the audio");

      // A download in progress shows its bytes against the expected size. Remove stops it, and the helper takes the
      // next link (it gets one at a time).
      await page.fill("#transcribe-link", "https://x.test/endless");
      await page.click("#transcribe-get");
      await page.waitFor(`document.getElementById("transcribe-progress").textContent === "Getting the audio: 0 MB of 1 MB"`,
        { timeout: 30_000, what: "the bytes of the download" });
      assert.equal(await page.eval(`document.getElementById("transcribe-get").disabled`), true, "Get is on during a download");
      assert.equal((await transcriptRows(page)).length, 2);
      await page.click(await mark(page, `document.querySelector("#transcripts-list .item:first-child .remove")`, "endless-remove"));
      await poll(() => transcriptRows(page), (rows) => rows.length === 1, "the download in progress to go away", 30_000);
      assert.equal((await page.eval(stored(TITLE))).length, 1, "the stopped download left a transcript");
      await page.fill("#transcribe-link", "https://x.test/video");
      await page.click("#transcribe-get");
      await poll(() => transcriptRows(page), (rows) => rows.length === 2 && rows.every((r) => r.state === "Choose the language"),
        "the next link's audio", 30_000);
      await removeTranscripts(page, TITLE);
    },
  },
  {
    name: "a yt-dlp failure shows Update yt-dlp, which updates and tries again",
    skip: SKIP,
    timeout: 2 * 60_000,
    async run({ page, site, tmp, assert }) {
      await runningHelper(tmp);
      await openTab(page, site);
      await page.eval(WATCH_HELPER);
      const before = infoCalls("https://x.test/fail");
      await page.fill("#transcribe-link", "https://x.test/fail");
      await page.click("#transcribe-get");
      const shown = `document.getElementById("transcribe-status").textContent === ${js(FAIL_LINE)}
        && !document.getElementById("transcribe-update").hidden && !document.getElementById("transcribe-update").disabled`;
      await page.waitFor(shown, { timeout: 30_000, what: "the yt-dlp message with Update yt-dlp" });
      assert.equal(infoCalls("https://x.test/fail"), before + 1);
      await page.click("#transcribe-update");
      await page.waitFor(`window.__helperCalls.filter((c) => c === "POST /audio").length === 2`, { timeout: 30_000, what: "the second try" });
      await page.waitFor(shown, { timeout: 30_000, what: "the yt-dlp message again" });
      const calls = await page.eval("window.__helperCalls");
      const update = calls.indexOf("POST /update");
      assert.ok(update > calls.indexOf("POST /audio") && update < calls.lastIndexOf("POST /audio"), calls.join(", "));
      assert.equal(infoCalls("https://x.test/fail"), before + 2, "the same link once more");
      assert.deepEqual(await transcriptRows(page), [], "a failed link makes no transcript");
      await stopHelper();
    },
  },
  {
    name: "a transcript on the shelf opens in the tab with its lines",
    timeout: 2 * 60_000,
    async run({ page, site, assert }) {
      const id = "00000000-0000-4000-8000-000000000007";
      const lines = [{ start: 4.2, end: 6.1, text: "Hello from the stored lines." }, { start: 3725, end: 3727.5, text: "And one hour later." }];
      const meta = {
        id, kind: "transcript", title: "Seeded talk.wav", language: "en", modelId: "whisper-large-v3-q8", separate: false,
        source: { type: "file", name: "Seeded talk.wav" }, state: "ready", seconds: 3728, createdAt: new Date().toISOString(),
        parts: [{ start: 0, seconds: 3728, state: "ready" }],
      };
      await openTab(page, site);
      await page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        const storage = await createOpfsStorage();
        await storage.writeJson(${js(`shelf/${id}/lines.json`)}, ${js(lines)});
        await storage.writeJson(${js(`shelf/${id}/meta.json`)}, ${js(meta)});
      })()`);
      await page.reload();
      await closeIntro(page);
      await page.waitFor(`${stateOf(meta.title)} === "ready · 1 h 2 min · English"`, { timeout: 10_000, what: "the transcript on the shelf" });
      await page.click(await mark(page, rowPart(meta.title, ".item-title"), "seeded-title"));
      await page.waitFor(`${visible("transcribe-pane")} && ${visible("transcribe-lines")}`, { timeout: 10_000, what: "its lines in the tab" });
      assert.equal(await page.text("#transcript-title"), meta.title);
      assert.equal(await page.text("#transcribe-progress"), "Ready.");
      assert.deepEqual(await page.eval(`[...document.querySelectorAll("#transcribe-lines li")].map((li) => li.textContent)`),
        ["[0:00:04] Hello from the stored lines.", "[1:02:05] And one hour later."]);
      assert.deepEqual(await page.eval(`["copy", "download-txt", "download-srt", "download-vtt"].map((n) => document.getElementById("transcribe-" + n).textContent)`),
        ["Copy", "Download .txt", ".srt", ".vtt"]);

      const txt = await page.download(() => page.click("#transcribe-download-txt"));
      assert.equal(txt.name, "Seeded talk.txt");
      assert.equal(await readFile(txt.path, "utf8"), "[0:00:04] Hello from the stored lines.\n[1:02:05] And one hour later.\n");
      const srt = await page.download(() => page.click("#transcribe-download-srt"));
      assert.equal(await readFile(srt.path, "utf8"),
        "1\n00:00:04,200 --> 00:00:06,100\nHello from the stored lines.\n\n2\n01:02:05,000 --> 01:02:07,500\nAnd one hour later.\n\n");
      const vtt = await page.download(() => page.click("#transcribe-download-vtt"));
      assert.match(await readFile(vtt.path, "utf8"), /^WEBVTT\n\n00:00:04\.200 --> 00:00:06\.100\nHello from the stored lines\.\n\n/);

      // Manage lists it with the kind Transcript.
      await page.click("#manage");
      const row = await page.waitFor(`(() => {
        const li = [...document.querySelectorAll("#manage-transcripts .manage-row")].find((r) => r.querySelector(".manage-name").textContent === ${js(meta.title)});
        return li && { kind: li.querySelector(".manage-kind")?.textContent, button: li.querySelector(".manage-remove").textContent };
      })()`, { timeout: 10_000, what: "the transcript in Manage" });
      assert.deepEqual(row, { kind: "Transcript", button: "Remove" });
      await page.click("#manage-close");
      await removeTranscripts(page, meta.title);
    },
  },
  {
    name: "a dropped fixture file becomes a transcript on the shelf",
    timeout: 3 * 60_000,
    async run({ page, site, assert, log }) {
      const fixture = toneFixture();
      await openTab(page, site);
      await page.eval(`localStorage.removeItem(${js(LANGUAGE_KEY)})`);
      const realCatalogue = await smallModels(page);
      try {
        await openTab(page, site);
        // The voice detector hears speech from 0 to 6 s, and Whisper writes two words from 1 to 2 s.
        await page.eval(FILE_ENGINE({
          "/out/segments.json": JSON.stringify([{ start_sample: 0, end_sample: 96000 }]),
          "/out/words.json": JSON.stringify([
            { word: "Hello", start_sample: 16000, end_sample: 24000 }, { word: "world.", start_sample: 24000, end_sample: 32000 },
          ]),
        }));
        await page.eval(dropFile("tone.wav", "audio/wav", fixture));
        await page.waitFor(`document.getElementById("transcribe-input").textContent === "tone.wav"`, { timeout: 5_000, what: "the dropped file" });
        assert.equal(await page.eval(`document.getElementById("transcribe-start").disabled`), true, "Start is on without a language");
        assert.equal(await page.eval(`document.getElementById("transcribe-language").selectedOptions[0].textContent`), "Choose the language");
        await page.choose("#transcribe-language", "en");
        await page.click("#transcribe-start");
        await page.waitFor(`/^ready · 6 s · English$/.test(${stateOf("tone.wav")})`, { timeout: 120_000, what: "tone.wav: ready" });
        await page.waitFor(visible("transcribe-lines"), { timeout: 10_000, what: "the lines" });
        assert.deepEqual(await page.eval(`[...document.querySelectorAll("#transcribe-lines li")].map((li) => li.textContent)`), ["[0:00:01] Hello world."]);
        const calls = await page.eval("window.__engineCalls");
        log(`engine runs: ${calls.map((args) => args[args.indexOf("--task") + 1]).join(", ")}`);
        assert.deepEqual(calls.map((args) => args[args.indexOf("--task") + 1]), ["vad", "asr"]);
        assert.ok(calls[1].includes("language=en"), calls[1].join(" "));
        assert.deepEqual(await page.eval(`[...document.querySelectorAll("#books-list .item")].length`), 0, "the drop made a book");
      } finally {
        await page.eval(REAL_ENGINE);
        await realCatalogue();
      }
      // The small stand-in model goes, and the language choice stays.
      await page.eval(REMOVE_STAND_IN);
      await openTab(page, site);
      assert.equal(await page.eval(`document.getElementById("transcribe-language").value`), "en");
      await removeTranscripts(page, "tone.wav");
    },
  },
  {
    name: "an engine that cannot start pauses the transcript, in words for speech to text",
    timeout: 3 * 60_000,
    async run({ page, site, assert }) {
      const realCatalogue = await smallModels(page);
      try {
        await openTab(page, site);
        await page.eval(FAKE_ENGINE([{ type: "error", message: '{"reason":"out of memory"}', status: null, logTail: [] }]));
        await page.eval(dropFile("tone.wav", "audio/wav", toneFixture()));
        await page.waitFor(`document.getElementById("transcribe-input").textContent === "tone.wav"`, { timeout: 5_000, what: "the dropped file" });
        await page.choose("#transcribe-language", "en");
        await page.click("#transcribe-start");
        await page.waitFor(`/^paused/.test(${stateOf("tone.wav")})`, { timeout: 120_000, what: "tone.wav: paused" });
        await page.waitFor(`document.getElementById("transcribe-status").textContent === ${js(CANNOT_START)}`,
          { timeout: 10_000, what: "the could-not-start message of a transcript" });
        assert.equal(await page.eval(visible("transcribe-continue")), true, "Continue is shown");
      } finally {
        await page.eval(REAL_ENGINE);
        await realCatalogue();
      }
      await page.eval(REMOVE_STAND_IN);
      await removeTranscripts(page, "tone.wav");
    },
  },
  {
    name: "the phone message replaces the tab's controls",
    phone: true,
    timeout: 2 * 60_000,
    async run({ page, site, options, assert, log }) {
      // In Chrome on this computer the page acts as a phone; on the real phone (--phone) it is one.
      const emulate = !options.phone;
      if (emulate) {
        await page.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA, userAgentMetadata: ANDROID_METADATA });
        await setWidth(page, PHONE);
      }
      try {
        await openTab(page, site);
        assert.equal(await page.eval(`navigator.userAgentData?.mobile ?? /Android|Mobi/.test(navigator.userAgent)`), true);
        assert.equal(await page.eval(`document.getElementById("transcribe-pane").innerText.trim()`), PHONE_LINE);
        assert.deepEqual(await page.eval(`[${visible("transcribe-form")}, ${visible("transcript")}, ${visible("transcripts-list")}]`), [false, false, false]);
        const width = await page.eval(`document.documentElement.scrollWidth`);
        assert.ok(width <= await page.eval("innerWidth"), `the page is ${width} px wide`);
        await measure(page, ["app"], assert, log, "Transcribe on a phone");
      } finally {
        if (emulate) {
          await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
          await clearWidth(page);
          await page.reload();
          await closeIntro(page);
        }
      }
    },
  },
];
