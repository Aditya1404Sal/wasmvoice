// Engine arguments for one part, and readers for the JSON it writes.

const SEPARATION = { roformer: "mel_band_roformer" };
const GPU = ["--backend", "webgpu", "--threads", "1"];
// Silero is about 35 times as fast on the CPU as on WebGPU.
const CPU = ["--backend", "cpu", "--threads", "1"];
const FRAME_SECONDS = 0.05;
/** On the measured song stems, words in music breaks stayed below -45 dBFS and sung words above -30. */
export const VOICE_THRESHOLD_DB = -45;

/** Where the separation writes the voice stem. */
export const VOICE_STEM_PATH = "/out/vocals.wav";

export function asrArgs({ language }) {
  return [
    "--task", "asr", "--family", "crisperwhisper", "--model", "/model.gguf",
    "--audio", "/in/part.wav", "--request-option", `language=${language}`,
    "--text-out", "/out/text.txt", "--words-out", "/out/words.json", ...GPU,
  ];
}

export function vadArgs() {
  return [
    "--task", "vad", "--family", "silero_vad", "--model", "/vad/",
    "--audio", "/in/part.wav", "--segments-out", "/out/segments.json", ...CPU,
  ];
}

/** family: "roformer", the only separation model. */
export function separateArgs(family) {
  const engineFamily = SEPARATION[family];
  if (!engineFamily) throw new Error(`unknown separation family: ${family}`);
  return [
    "--task", "sep", "--family", engineFamily, "--model", "/separate.gguf",
    "--audio", "/in/part.wav", "--out-dir", "/out", ...GPU,
  ];
}

/** Words as { word, start, end } in seconds from the file's start. */
export function parseWords(json, partStartSeconds, sampleRate = 16000) {
  return JSON.parse(json).map((w) => ({
    word: w.word,
    start: partStartSeconds + w.start_sample / sampleRate,
    end: partStartSeconds + w.end_sample / sampleRate,
  }));
}

/** Speech segments as { start, end } in seconds from the file's start. */
export function parseSegments(json, partStartSeconds, sampleRate = 16000) {
  return JSON.parse(json).map((s) => ({
    start: partStartSeconds + s.start_sample / sampleRate,
    end: partStartSeconds + s.end_sample / sampleRate,
  }));
}

/** Keeps the words whose middle lies inside a segment widened by the margin. */
export function keepSpoken(words, segments, marginSeconds = 0.3) {
  return words.filter((w) => {
    const mid = (w.start + w.end) / 2;
    return segments.some((s) => mid >= s.start - marginSeconds && mid <= s.end + marginSeconds);
  });
}

/**
 * Keeps the words near which the voice stem is loud: its loudest 50 ms within the margin reaches `thresholdDb`
 * (RMS, dBFS). `pcm` is the part's stem; word times count from the file's start.
 */
export function keepVoiced(words, pcm, partStartSeconds,
  { sampleRate = 16000, marginSeconds = 0.3, thresholdDb = VOICE_THRESHOLD_DB } = {}) {
  const size = Math.round(FRAME_SECONDS * sampleRate);
  const meanSquares = new Float64Array(Math.ceil(pcm.length / size));
  for (let f = 0; f < meanSquares.length; f++) {
    const end = Math.min(pcm.length, (f + 1) * size);
    let sum = 0;
    for (let i = f * size; i < end; i++) sum += pcm[i] * pcm[i];
    meanSquares[f] = sum / (end - f * size);
  }
  const floor = 32768 ** 2 * 10 ** (thresholdDb / 10);
  const frameAt = (seconds) => ((seconds - partStartSeconds) * sampleRate) / size;
  return words.filter((w) => {
    const from = Math.max(0, Math.floor(frameAt(w.start - marginSeconds)));
    const to = Math.min(meanSquares.length, Math.max(from + 1, Math.ceil(frameAt(w.end + marginSeconds))));
    for (let f = from; f < to; f++) if (meanSquares[f] >= floor) return true;
    return false;
  });
}
