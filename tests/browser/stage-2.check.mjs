// Stage 2 (audiobooks) as browser checks.
import { writeFile } from "node:fs/promises";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";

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
];
