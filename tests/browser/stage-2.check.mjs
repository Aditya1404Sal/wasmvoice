// Stage 2 (audiobooks) as browser checks.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";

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
];
