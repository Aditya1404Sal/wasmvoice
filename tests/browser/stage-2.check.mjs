// Stage 2 (audiobooks) as browser checks.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { READY, js, mark, openTextTool, poll, waitForEnd, watchStatus } from "./helpers.mjs";
import { TEST_TEXT, TEST_TITLE } from "./texts.mjs";

const AUDIO = `document.getElementById("audio")`;
const audioTime = (page) => page.eval(`${AUDIO}.currentTime`);

/** Waits until the player plays and #play says Pause. */
const waitUntilPlaying = (page) => page.waitFor(
  `!${AUDIO}.paused && ${AUDIO}.currentTime > 0 && document.getElementById("play").textContent === "Pause"`,
  { timeout: 10_000, what: "the player to play, with #play saying Pause" });

/** Clicks a jump button on the paused player and returns the time before and after. */
async function jumpWith(page, button) {
  const before = await audioTime(page);
  await page.click(button);
  const after = await poll(() => audioTime(page), (t) => Math.abs(t - before) > 1, `${button} to move the time`, 5000);
  return { before, after };
}

const SWIFT = "/usr/bin/swift";
const READ_CHAPTERS = new URL("../helpers/read-chapters.swift", import.meta.url).pathname;
/** A valid 1x1 PNG, for the cover. */
const COVER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwTpsJAAICATNWh+JUAAAAAElFTkSuQmCC";

export const checks = [
  {
    name: "the audio worker makes a chapter file",
    timeout: 120_000,
    async run({ page, site, tmp, assert, audioFacts, log }) {
      await page.goto(site);
      const made = await page.eval(`(async () => {
        const { openSegmentEncoder, joinSegments } = await import("/js/audio/encoder-client.js");
        const { encodeWav } = await import("/js/audio/wav.js");
        const sampleRate = 24000;
        const pcm = new Int16Array(sampleRate);
        for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
        const segment = async (silence) => {
          const encoder = openSegmentEncoder({ sampleRate });
          try {
            if (silence) encoder.pushSilence(silence);
            encoder.pushWav(encodeWav({ sampleRate, channels: 1, pcm }));
            return await encoder.finish();
          } finally {
            encoder.close();
          }
        };
        const segments = [await segment(0), await segment(3600)];
        const { m4a, seconds } = await joinSegments({ segments: segments.map((s) => new Blob([s])), sampleRate, title: "Chapter" });
        let text = "";
        for (let i = 0; i < m4a.length; i += 0x8000) text += String.fromCharCode(...m4a.subarray(i, i + 0x8000));
        return { base64: btoa(text), seconds };
      })()`);
      const file = `${tmp}/chapter.m4a`;
      await writeFile(file, Buffer.from(made.base64, "base64"));
      const facts = await audioFacts(file);
      log(`${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.channels} ch, ${facts.seconds.toFixed(3)} s (worker said ${made.seconds.toFixed(3)} s), rms ${Math.round(facts.rms)}`);
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 24000);
      assert.equal(facts.channels, 1);
      assert.ok(Math.abs(facts.seconds - made.seconds) < 0.15, `the file has ${facts.seconds} s, the worker said ${made.seconds} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
    },
  },
  {
    name: "the audio worker makes an M4B with chapter marks",
    timeout: 180_000,
    async run({ page, site, assert, audioFacts, log }) {
      await page.goto(site);
      const made = await page.eval(`(async () => {
        const { openSegmentEncoder, joinSegments, makeM4b } = await import("/js/audio/encoder-client.js");
        const { encodeWav } = await import("/js/audio/wav.js");
        const sampleRate = 24000;
        const chapterFile = async (seconds, title) => {
          const pcm = new Int16Array(sampleRate * seconds);
          for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
          const encoder = openSegmentEncoder({ sampleRate });
          try {
            encoder.pushWav(encodeWav({ sampleRate, channels: 1, pcm }));
            const segment = await encoder.finish();
            const { m4a } = await joinSegments({ segments: [new Blob([segment])], sampleRate, title });
            return new Blob([m4a], { type: "audio/mp4" });
          } finally {
            encoder.close();
          }
        };
        const chapters = [{ title: "One", file: await chapterFile(1, "One") }, { title: "Two", file: await chapterFile(2, "Two") }];
        const png = Uint8Array.from(atob(${JSON.stringify(COVER_PNG)}), (c) => c.charCodeAt(0));
        const book = await makeM4b({
          chapters, title: "Check Book", author: "Check Writer", cover: { type: "image/png", blob: new Blob([png], { type: "image/png" }) },
        });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(book);
        link.download = "Check Book.m4b";
        link.dataset.check = "m4b";
        document.body.append(link);
        return { bytes: book.size, type: book.type };
      })()`);
      const { path, name } = await page.download(() => page.eval(`document.querySelector("[data-check=m4b]").click()`));
      const facts = await audioFacts(path);
      log(`${name}: ${made.bytes} bytes, ${made.type}; ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.seconds.toFixed(3)} s, rms ${Math.round(facts.rms)}`);
      assert.equal(name, "Check Book.m4b");
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 24000);
      assert.ok(facts.seconds >= 3.0 && facts.seconds <= 3.1, `${facts.seconds} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
      if (existsSync(SWIFT)) {
        const { stdout } = await promisify(execFile)(SWIFT, [READ_CHAPTERS, path], { timeout: 120_000 });
        const chapters = stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
        log(`AVFoundation: ${chapters.map((c) => `${c.title} at ${c.start.toFixed(3)} s`).join(", ")}`);
        assert.deepEqual(chapters.map((c) => c.title), ["One", "Two"]);
      } else {
        log("no swift: the chapter titles are not read back");
      }
    },
  },
  {
    name: "the player: play, pause, 15 seconds, speed and seek",
    timeout: 300_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await page.fill("#text", TEST_TEXT);
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 180_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);

      await waitUntilPlaying(page);
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused && document.getElementById("play").textContent === "Play"`,
        { timeout: 5000, what: "#play to pause the audio and say Play" });

      const duration = await page.eval(`${AUDIO}.duration`);
      assert.ok(duration > (await audioTime(page)) + 16, `the narration has ${duration} s, too short for a 15 s jump`);
      const ahead = await jumpWith(page, "#forward15");
      assert.ok(Math.abs(ahead.after - ahead.before - 15) <= 0.5, `forward: ${ahead.before} s -> ${ahead.after} s`);
      const behind = await jumpWith(page, "#back15");
      assert.ok(Math.abs(behind.before - behind.after - 15) <= 0.5, `back: ${behind.before} s -> ${behind.after} s`);
      log(`${duration.toFixed(1)} s; forward ${ahead.before.toFixed(2)} -> ${ahead.after.toFixed(2)} s, back -> ${behind.after.toFixed(2)} s`);

      await page.choose("#speed", "1.5");
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1.5);
      await page.reload();
      await page.waitFor(`document.getElementById("app")?.hidden === false`, { what: "the page to start again" });
      assert.equal(await page.eval(`document.getElementById("speed").selectedOptions[0].textContent`), "1.5x");
      // The reloaded player is empty: select the narration again; it plays at the stored speed.
      await page.click(await mark(page,
        `[...document.querySelectorAll("#shelf-list .item-title")].find((b) => b.textContent === ${js(TEST_TITLE)})`, "narration"));
      await waitUntilPlaying(page);
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1.5);
      await page.choose("#speed", "1");
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1);

      const max = Number(await page.eval(`document.getElementById("seek").max`));
      await page.fill("#seek", String(max / 2));
      const middle = await page.eval(`({ time: ${AUDIO}.currentTime, duration: ${AUDIO}.duration })`);
      assert.ok(Math.abs(middle.time - middle.duration / 2) <= 1, `after the seek: ${middle.time} s of ${middle.duration} s`);

      assert.equal(await page.eval(`navigator.mediaSession.metadata?.title`), TEST_TITLE);
      const clock = await page.text("#clock");
      assert.match(clock, /^\d\d:\d\d \/ \d\d:\d\d$/);
      log(`seek to ${middle.time.toFixed(2)} of ${middle.duration.toFixed(2)} s; clock ${clock}`);
    },
  },
];
