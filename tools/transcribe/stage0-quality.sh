#!/usr/bin/env bash
# Usage: tools/transcribe/stage0-quality.sh [stage-0 folder]
# Runs each clip through turbo and full Whisper, without separation and after Mel-Band-RoFormer or HTDemucs, on the
# native Metal engine. Writes quality/<kind>/<model>-<separation>.txt and .vad.txt, quality/summary.json and texts.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STAGE0="${1:-$ROOT/.superpowers/transcribe-stage-0}"
CLI="${AUDIOCPP_CLI:-$ROOT/engine/.build/native-tools/bin/audiocpp_cli}"
FFMPEG="${FFMPEG:-ffmpeg}"
WHISPER="$ROOT/engine/.build/whisper"
SEPARATE="$ROOT/engine/.build/separate"
VAD="$ROOT/site/models/silero_vad/"
OUT="$STAGE0/quality"

# <kind>:<Whisper language> for each clip.
CLIPS="chant:sa bhajan:hi marathi-song:mr english-talk:en"
sep_family() { case "$1" in roformer) echo mel_band_roformer ;; demucs) echo htdemucs ;; esac; }
sep_model() { case "$1" in roformer) echo "$SEPARATE/mel-band-roformer-q8_0.gguf" ;; demucs) echo "$SEPARATE/htdemucs-q8_0.gguf" ;; esac; }

for f in "$CLI" "$WHISPER/turbo-q8_0.gguf" "$WHISPER/full-q8_0.gguf" "$(sep_model roformer)" "$(sep_model demucs)" \
  "$VAD/silero_vad_16k.safetensors"; do
  [ -s "$f" ] || { echo "missing $f" >&2; exit 1; }
done

# Runs a step once: a finished step leaves <name>.seconds, so a rerun goes on after a failure.
step() {
  local name="$1"; shift
  [ -f "$name.seconds" ] && return 0
  local start; start="$(date +%s)"
  "$@" > "$name.log" 2>&1 < /dev/null || { echo "failed: $name (see $name.log)" >&2; exit 1; }
  echo "$(( $(date +%s) - start ))" > "$name.seconds"
  echo "${name#"$OUT"/}  $(cat "$name.seconds") s"
}

for clip in $CLIPS; do
  kind="${clip%%:*}" language="${clip#*:}"
  raw="$OUT/$kind/raw"
  mkdir -p "$raw"
  for sep in roformer demucs; do
    step "$raw/$sep-sep" "$CLI" --task sep --family "$(sep_family "$sep")" --model "$(sep_model "$sep")" \
      --backend metal --audio "$STAGE0/clips/$kind-44k.wav" --out-dir "$raw/$sep-stems"
    # The site resamples the voice stem to 16 kHz before Whisper, so the words count 16 kHz samples.
    step "$raw/$sep-resample" "$FFMPEG" -nostdin -hide_banner -loglevel error -y -i "$raw/$sep-stems/vocals.wav" \
      -ac 1 -ar 16000 -c:a pcm_s16le "$raw/$sep-16k.wav"
    rm -rf "$raw/$sep-stems"
  done
  for sep in none roformer demucs; do
    if [ "$sep" = none ]; then audio="$STAGE0/clips/$kind-16k.wav"; else audio="$raw/$sep-16k.wav"; fi
    step "$raw/$sep-vad" "$CLI" --task vad --family silero_vad --model "$VAD" --backend cpu --threads 1 \
      --audio "$audio" --segments-out "$raw/$sep-segments.json"
    for model in turbo full; do
      step "$raw/$model-$sep-asr" "$CLI" --task asr --family crisperwhisper --model "$WHISPER/$model-q8_0.gguf" \
        --backend metal --audio "$audio" --request-option "language=$language" \
        --text-out "$raw/$model-$sep.text.txt" --words-out "$raw/$model-$sep.words.json" \
        --log-file "$raw/$model-$sep.engine.log"
    done
  done
done

# Lines by the page's rules (makeLines, toTxt): <run>.txt from every word, <run>.vad.txt from the words the VAD keeps.
node --input-type=module - "$ROOT" "$OUT" "$CLIPS" <<'JS'
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const [root, out, clips] = process.argv.slice(2);
const load = (p) => import(pathToFileURL(`${root}/site/js/transcribe/${p}`).href);
const { makeLines, toTxt } = await load("lines.js");
const { parseWords, parseSegments, keepSpoken } = await load("part-run.js");
const SEPS = { none: "no separation", roformer: "Mel-Band-RoFormer", demucs: "HTDemucs" };
const read = (p, fallback) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : fallback);
const seconds = (p) => Number(read(`${p}.seconds`, "NaN"));

// The engine logs repair= lines before the window= line they belong to.
function repairs(log) {
  let pending = 0;
  const out = { lines: 0, windows: [], atLimit: 0 };
  for (const line of log.split("\n")) {
    const r = line.match(/\] repair=(\d+) /);
    if (r) { out.lines += 1; pending = Math.max(pending, Number(r[1])); continue; }
    const w = line.match(/\] window=\d+ .* start_sec=([\d.]+)/);
    if (w && pending) {
      out.windows.push(Number(w[1]));
      if (pending >= 3) out.atLimit += 1;
      pending = 0;
    }
  }
  return out;
}

// The most times one phrase of 1 to 8 words comes in a row: a loop shows as a high count.
function mostRepeats(words) {
  const w = words.map((x) => x.word);
  const same = (a, b, n) => w.slice(a, a + n).every((x, j) => x === w[b + j]);
  let best = { times: w.length ? 1 : 0, phrase: w[0] ?? "" };
  for (let n = 1; n <= 8; n++) {
    for (let i = 0; i + 2 * n <= w.length; i++) {
      let k = 1;
      while (i + (k + 1) * n <= w.length && same(i, i + k * n, n)) k++;
      if (k > best.times) best = { times: k, phrase: w.slice(i, i + n).join(" ") };
    }
  }
  return best;
}

function devanagariShare(text) {
  const letters = text.match(/\p{L}|\p{M}/gu) ?? [];
  const deva = text.match(/\p{Script=Devanagari}/gu) ?? [];
  return letters.length ? Math.round((100 * deva.length) / letters.length) : 0;
}

const summary = [];
const texts = [];
for (const [kind, language] of clips.split(" ").map((c) => c.split(":"))) {
  const raw = `${out}/${kind}/raw`;
  const runs = [];
  for (const model of ["turbo", "full"]) {
    for (const sep of Object.keys(SEPS)) {
      const words = parseWords(read(`${raw}/${model}-${sep}.words.json`, "[]"), 0, 16000);
      const segments = parseSegments(read(`${raw}/${sep}-segments.json`, "[]"), 0, 16000);
      const spoken = keepSpoken(words, segments);
      const lines = makeLines(words, language);
      fs.writeFileSync(`${out}/${kind}/${model}-${sep}.txt`, toTxt(lines));
      fs.writeFileSync(`${out}/${kind}/${model}-${sep}.vad.txt`, toTxt(makeLines(spoken, language)));
      const rep = repairs(read(`${raw}/${model}-${sep}.engine.log`, ""));
      const run = {
        kind, language, model, separation: sep,
        words: words.length, wordsInSpeech: spoken.length, lines: lines.length,
        repairLines: rep.lines, repairedWindows: rep.windows.length, windowsAtRepairLimit: rep.atLimit,
        repairedWindowStarts: rep.windows,
        mostRepeats: mostRepeats(words), devanagariPercent: devanagariShare(lines.map((l) => l.text).join(" ")),
        speechSeconds: segments.reduce((s, x) => s + x.end - x.start, 0),
        asrSeconds: seconds(`${raw}/${model}-${sep}-asr`),
        separationSeconds: sep === "none" ? 0 : seconds(`${raw}/${sep}-sep`),
      };
      summary.push(run);
      runs.push({ ...run, lineList: lines });
    }
  }
  texts.push(`### ${kind} (${language})\n`,
    "| Run | Words | Kept by the VAD | Loop repairs (windows, all 3 used) | Most repeats in a row | Seconds (Metal) |",
    "|---|---:|---:|---|---:|---:|");
  for (const r of runs) {
    const time = r.separationSeconds ? `${r.separationSeconds} + ${r.asrSeconds}` : `${r.asrSeconds}`;
    const { times, phrase } = r.mostRepeats;
    const repeat = times > 1 ? `${times} × ${phrase.replaceAll("|", "\\|")}` : "none";
    texts.push(`| ${r.model}, ${SEPS[r.separation]} | ${r.words} | ${r.wordsInSpeech} | ${r.repairLines} ` +
      `(${r.repairedWindows}, ${r.windowsAtRepairLimit}) | ${repeat} | ${time} |`);
  }
  texts.push("");
  // One table per minute: the six runs' lines of that minute, one row each.
  const minutes = 1 + Math.floor(Math.max(0, ...runs.flatMap((r) => r.lineList.map((l) => l.start))) / 60);
  for (let m = 0; m < minutes; m++) {
    texts.push(`#### ${kind}, minute ${m}:00 to ${m + 1}:00\n`, "| Run | Text |", "|---|---|");
    for (const r of runs) {
      const cell = r.lineList.filter((l) => Math.floor(l.start / 60) === m)
        .map((l) => toTxt([l]).trim().replaceAll("|", "\\|")).join(" ");
      texts.push(`| ${r.model}, ${SEPS[r.separation]} | ${cell || "(no words)"} |`);
    }
    texts.push("");
  }
}
fs.writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 1) + "\n");
fs.writeFileSync(`${out}/texts.md`, texts.join("\n") + "\n");
console.log(`wrote ${summary.length} runs to ${out}`);
JS
