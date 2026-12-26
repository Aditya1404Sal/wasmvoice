// Stage 7 (M1, M3): the lab times Whisper turbo on the stage-0 clips, without and with Mel-Band-RoFormer separation.
// It needs WASMVOICE_STAGE0, the stage-0 folder whose clips/ tools/transcribe/stage0-clips.sh made.
// WASMVOICE_STAGE0_MODEL=<gguf> times another Whisper model; WASMVOICE_STAGE0_NO_SEPARATION=1 skips the separated run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { js } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const STAGE0 = process.env.WASMVOICE_STAGE0 ? resolve(process.env.WASMVOICE_STAGE0) : null;
const WHISPER = resolve(process.env.WASMVOICE_STAGE0_MODEL ?? join(REPO, "engine/.build/whisper/turbo-q8_0.gguf"));
const MODEL = basename(WHISPER).replace(/(-q8_0)?\.gguf$/, "");
const PASSES = process.env.WASMVOICE_STAGE0_NO_SEPARATION === "1" ? [false] : [false, true];
const SEPARATE = join(REPO, "engine/.build/separate/mel-band-roformer-q8_0.gguf");
const LANGUAGE = { "english-talk": "en", bhajan: "hi", chant: "sa" };
const RESULT = /^audio ([\d.]+) s · wall ([\d.]+) s · speed ([\d.]+)× real time$/;
const RUN_TIMEOUT = 60 * 60_000;
const SKIP = STAGE0 ? null : "needs WASMVOICE_STAGE0 (the stage-0 folder)";
// Silero is tiny: on 10 min of speech the CPU took 1.6 s and WebGPU 53 s.
const VAD_BACKEND = ["--backend", "cpu", "--threads", "1"];

const clip = (kind, rate) => join(STAGE0, "clips", `${kind}-${rate}.wav`);

/** Opens the lab and waits until it is ready. */
async function openLab(page, site) {
  await page.goto(`${site}lab/`);
  await page.waitFor(`document.getElementById("status")?.textContent === "Ready."`, { what: "the lab to be ready" });
}

/** Clicks Run and waits for the result line; an error in the lab fails the check with its message and log. */
async function run(page) {
  await page.eval(`document.getElementById("stt-result").textContent = ""`);
  await page.click("#stt-run");
  const end = await page.waitFor(`(() => {
    const result = document.getElementById("stt-result").textContent;
    const status = document.getElementById("status").textContent;
    if (result) return { result, text: document.getElementById("stt-text").textContent };
    if (/failed/.test(status)) return { error: status, log: document.getElementById("log").textContent };
  })()`, { timeout: RUN_TIMEOUT, what: "the speech to text result" });
  if (end.error) throw new Error(`${end.error}\n${end.log}`);
  const [, audioSeconds, wallSeconds, speed] = end.result.match(RESULT) ?? [];
  if (!speed) throw new Error(`the result line does not match: ${end.result}`);
  return { audioSeconds: Number(audioSeconds), wallSeconds: Number(wallSeconds), speed: Number(speed), text: end.text };
}

/** Puts the entry into speed.json, in place of an earlier one of the same kind, separation and model. */
function record(entry) {
  const file = join(STAGE0, "speed.json");
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const kept = old.filter((e) => e.kind !== entry.kind || e.separate !== entry.separate ||
    (e.model ?? "turbo") !== entry.model);
  writeFileSync(file, JSON.stringify([...kept, entry], null, 2) + "\n");
}

const measure = (kind) => ({
  name: `the lab times speech to text: ${kind}`,
  skip: SKIP,
  timeout: 2 * RUN_TIMEOUT + 60_000,
  async run({ page, site, assert, log }) {
    await openLab(page, site);
    await page.setFiles("#stt-model", [WHISPER]);
    await page.fill("#stt-language", LANGUAGE[kind]);
    for (const separate of PASSES) {
      await page.setFiles("#stt-audio", [clip(kind, separate ? "44k" : "16k")]);
      await page.eval(`document.getElementById("stt-separate").checked = ${js(separate)}`);
      if (separate) await page.setFiles("#stt-separate-model", [SEPARATE]);
      const { text, ...times } = await run(page);
      assert.ok(text.trim().length > 0, `no text for ${kind} (separate: ${separate})`);
      const entry = { kind, model: MODEL, separate, ...times };
      record(entry);
      // The clip's text stays in the stage-0 folder, out of the runner's report.
      mkdirSync(join(STAGE0, "text"), { recursive: true });
      writeFileSync(join(STAGE0, "text", `${kind}-${MODEL}${separate ? "-separated" : ""}.txt`), text);
      log(`${JSON.stringify(entry)}; ${text.length} characters of text`);
    }
  },
});

export const measureChecks = [
  {
    name: "the voice detector runs in the transcribe engine",
    skip: SKIP,
    timeout: 10 * 60_000,
    async run({ page, site, assert, log }) {
      await openLab(page, site);
      await page.setFiles("#stt-audio", [clip("english-talk", "16k")]);
      const found = await page.eval(`(async () => {
        const { runEngineSingle } = await import("/js/engine/engine-client.js");
        const { vadArgs, parseSegments } = await import("/js/transcribe/part-run.js");
        const vad = await (await fetch("/models/silero_vad/silero_vad_16k.safetensors")).blob();
        const started = performance.now();
        const { files: [segments] } = await runEngineSingle({
          engineUrl: "/engine/transcribe/", args: [...vadArgs(), ...${js(VAD_BACKEND)}], collect: ["/out/segments.json"],
          files: [{ mount: "/vad/silero_vad_16k.safetensors", blob: vad },
            { mount: "/in/part.wav", blob: document.getElementById("stt-audio").files[0] }],
        });
        const list = parseSegments(new TextDecoder().decode(segments.bytes), 0);
        return { seconds: (performance.now() - started) / 1000, count: list.length,
          speech: list.reduce((sum, s) => sum + s.end - s.start, 0), first: list[0] };
      })()`);
      assert.ok(found.count > 0, "no speech found in the English talk");
      log(`voice detector: ${found.count} segments, ${found.speech.toFixed(1)} s of speech, ` +
        `first ${found.first.start.toFixed(2)}-${found.first.end.toFixed(2)} s, ${found.seconds.toFixed(1)} s wall`);
    },
  },
  ...Object.keys(LANGUAGE).map(measure),
];
