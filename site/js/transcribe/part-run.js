// Engine arguments for one part, and readers for the JSON it writes.

const SEPARATION = { roformer: "mel_band_roformer", demucs: "htdemucs" };

/** Where the separation writes the voice stem. */
export const VOICE_STEM_PATH = "/out/vocals.wav";

export function asrArgs({ language }) {
  return [
    "--task", "asr", "--family", "crisperwhisper", "--model", "/model.gguf",
    "--audio", "/in/part.wav", "--request-option", `language=${language}`,
    "--text-out", "/out/text.txt", "--words-out", "/out/words.json",
  ];
}

export function vadArgs() {
  return [
    "--task", "vad", "--family", "silero_vad", "--model", "/vad/",
    "--audio", "/in/part.wav", "--segments-out", "/out/segments.json",
  ];
}

/** family: "roformer" or "demucs". */
export function separateArgs(family) {
  const engineFamily = SEPARATION[family];
  if (!engineFamily) throw new Error(`unknown separation family: ${family}`);
  return [
    "--task", "sep", "--family", engineFamily, "--model", "/separate.gguf",
    "--audio", "/in/part.wav", "--out-dir", "/out",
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
