// Stage 4 browser checks: a voice clip from a file's bytes or from the microphone (site/js/voices/clip.js).
// The microphone is Chrome's fake one; each check sets the permission with CDP Browser.setPermission.
import { js } from "./helpers.mjs";

/** Runs in the page: a WAV of `seconds` at 24000 Hz, a 440 Hz tone of `amplitude` (0 is silence). */
const MAKE_WAV = `async (seconds, amplitude) => {
  const { encodeWav } = await import("/js/audio/wav.js");
  const pcm = Int16Array.from({ length: Math.round(seconds * 24000) }, (_, i) => Math.round(Math.sin(i * 2 * Math.PI * 440 / 24000) * amplitude * 32767));
  return encodeWav({ sampleRate: 24000, channels: 1, pcm });
}`;

/** In the page: clipFromBytes on a made WAV (or on `bytes`), answering the clip's seconds or the error's code. */
const fromWav = (seconds, amplitude) => `(async () => {
  const { clipFromBytes } = await import("/js/voices/clip.js");
  const { parseWav } = await import("/js/audio/wav.js");
  try {
    const { wav, seconds, cut } = await clipFromBytes(await (${MAKE_WAV})(${seconds}, ${amplitude}));
    const { sampleRate, channels } = parseWav(wav);
    return { seconds, sampleRate, channels, cut };
  } catch (e) { return { code: e.code ?? null, name: e.name, message: e.message }; }
})()`;

/** Sets the microphone permission of the site's origin through CDP. */
export const setMicrophone = (ctx, setting) =>
  ctx.browser.send("Browser.setPermission", { origin: new URL(ctx.site).origin, permission: { name: "microphone" }, setting });

/** Records with seconds 15 and aborts after `abortMs`; `verify(result, assert)` judges the answer. */
async function stopCheck({ page, assert, log }, abortMs, verify) {
  const r = await page.eval(`(async () => {
    const { recordClip } = await import("/js/voices/clip.js");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ${abortMs});
    try {
      const { seconds } = await recordClip({ seconds: 15, signal: controller.signal });
      return { seconds };
    } catch (e) { return { code: e.code ?? null, name: e.name, message: e.message }; }
  })()`);
  log(js(r));
  verify(r, assert);
}

export const clipChecks = [
  {
    name: "a long clip is cut",
    async run({ page, site, assert, log }) {
      await page.goto(site);
      const r = await page.eval(fromWav(20, 0.3));
      log(`20 s in: ${js(r)}`);
      assert.deepEqual(r, { seconds: 15, sampleRate: 24000, channels: 1, cut: true });
    },
  },
  {
    name: "a short clip",
    async run({ page, assert, log }) {
      const r = await page.eval(fromWav(2, 0.3));
      log(js(r));
      assert.equal(r.code, "short");
    },
  },
  {
    name: "a file that is not audio",
    async run({ page, assert, log }) {
      const r = await page.eval(`(async () => {
        const { clipFromBytes } = await import("/js/voices/clip.js");
        try { await clipFromBytes(new TextEncoder().encode("This is not audio, only a few words of plain text.")); return { code: null }; }
        catch (e) { return { code: e.code ?? null, name: e.name, message: e.message }; }
      })()`);
      log(js(r));
      assert.equal(r.code, "audio");
      assert.equal(r.name, "ClipError");
    },
  },
  {
    name: "a silent clip",
    async run({ page, assert, log }) {
      const r = await page.eval(fromWav(5, 0));
      log(js(r));
      assert.equal(r.code, "silent");
    },
  },
  {
    name: "the microphone records",
    timeout: 60_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      await setMicrophone(ctx, "granted");
      const r = await page.eval(`(async () => {
        const { recordClip } = await import("/js/voices/clip.js");
        const { parseWav } = await import("/js/audio/wav.js");
        const ticks = [];
        try {
          const { wav, seconds } = await recordClip({ seconds: 4, onTick: (s) => ticks.push(s) });
          const { sampleRate, channels } = parseWav(wav);
          return { seconds, sampleRate, channels, ticks };
        } catch (e) { return { code: e.code ?? null, name: e.name, message: e.message, ticks }; }
      })()`);
      log(js(r));
      assert.ok(!r.name, `recording failed: ${js(r)}`);
      assert.ok(r.seconds >= 3.5 && r.seconds <= 4.6, `about 4 s, got ${r.seconds}`);
      assert.equal(r.sampleRate, 24000);
      assert.equal(r.channels, 1);
      assert.ok(r.ticks.length >= 3, `a tick about every second: ${js(r.ticks)}`);
    },
  },
  {
    name: "a stop before 3 seconds records 3 seconds",
    timeout: 60_000,
    async run(ctx) {
      await setMicrophone(ctx, "granted");
      await stopCheck(ctx, 1000, (r, assert) => {
        assert.ok(!r.name, `recording failed: ${js(r)}`);
        assert.ok(r.seconds >= 3 && r.seconds < 4.5, `at least 3 s, got ${r.seconds}`);
      });
    },
  },
  {
    name: "a stop after 3 seconds ends the clip",
    timeout: 60_000,
    async run(ctx) {
      await setMicrophone(ctx, "granted");
      await stopCheck(ctx, 4000, (r, assert) => {
        assert.ok(!r.name, `recording failed: ${js(r)}`);
        assert.ok(r.seconds >= 3.5 && r.seconds <= 5.5, `about 4 s, got ${r.seconds}`);
      });
    },
  },
  {
    name: "no microphone",
    timeout: 60_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      await setMicrophone(ctx, "denied");
      try {
        const r = await page.eval(`(async () => {
          const { recordClip } = await import("/js/voices/clip.js");
          try { await recordClip({ seconds: 4 }); return { code: null }; }
          catch (e) { return { code: e.code ?? null, name: e.name, message: e.message }; }
        })()`);
        log(js(r));
        assert.equal(r.code, "microphone");
        assert.equal(r.name, "ClipError");
      } finally {
        await setMicrophone(ctx, "granted");
      }
    },
  },
];
