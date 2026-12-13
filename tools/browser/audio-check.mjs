// Facts about an audio file from the macOS tools afinfo and afconvert, for the browser checks.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseWav } from "../../site/js/audio/wav.js";

const run = promisify(execFile);

/** Below this RMS (16-bit scale) a file counts as silent. */
export const SILENCE_RMS = 100;

/**
 * @param {string} path an audio file that macOS can read (M4A, M4B, WAV)
 * @returns {Promise<{ format: string, sampleRate: number, channels: number, seconds: number, rms: number }>}
 */
export async function audioFacts(path) {
  const { stdout } = await run("afinfo", [path]);
  // For example "Data format:     1 ch,  44100 Hz, 'aac ' (0x00000000) 0 bits/channel, ..."
  const line = /^Data format:\s*(.*)$/m.exec(stdout)?.[1];
  const head = line && /^(\d+) ch,\s+(\d+) Hz,\s*(.*)$/.exec(line);
  if (!head) throw new Error(`afinfo gave no data format for ${path}:\n${stdout}`);

  const dir = await mkdtemp(join(tmpdir(), "wasmvoice-audio-"));
  try {
    const wavPath = join(dir, "decoded.wav");
    await run("afconvert", ["-f", "WAVE", "-d", "LEI16", path, wavPath]);
    const { sampleRate, channels, pcm } = parseWav(new Uint8Array(await readFile(wavPath)));
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    return {
      format: head[3].trim(),
      sampleRate: Number(head[2]),
      channels: Number(head[1]),
      seconds: pcm.length / channels / sampleRate,
      rms: pcm.length ? Math.sqrt(sum / pcm.length) : 0,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
