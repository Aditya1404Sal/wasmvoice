// Facts about an audio file from the macOS tools afinfo and afconvert, for the browser checks.
import { execFile } from "node:child_process";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseWav } from "../../site/js/audio/wav.js";

const run = promisify(execFile);

/** Below this RMS (16-bit scale) a file counts as silent. */
export const SILENCE_RMS = 100;

/**
 * Reads a 16-bit PCM WAV piece by piece, so a file of any size fits (a whole read stops at 2 GiB).
 * @param {string} path
 * @param {{ chunkBytes?: number }} [options] the bytes of one read
 * @returns {Promise<{ sampleRate: number, channels: number, samples: number, rms: number }>}
 */
export async function wavStats(path, { chunkBytes = 4 << 20 } = {}) {
  const file = await open(path);
  try {
    const read = async (position, length) => {
      const bytes = new Uint8Array(length);
      const { bytesRead } = await file.read(bytes, 0, length, position);
      return bytes.subarray(0, bytesRead);
    };
    const { size } = await file.stat();
    // Walk the chunks up to "data"; the head before it goes to parseWav with an empty data chunk.
    let at = 12;
    let dataSize = null;
    while (at + 8 <= size) {
      const header = await read(at, 8);
      const length = new DataView(header.buffer).getUint32(4, true);
      if (String.fromCharCode(...header.subarray(0, 4)) === "data") { dataSize = length; break; }
      at += 8 + length + (length & 1);
    }
    if (dataSize === null) throw new TypeError("WAV has no data chunk");
    if (dataSize > size - at - 8) throw new TypeError("the WAV data chunk is longer than the file");
    const head = await read(0, at + 8);
    new DataView(head.buffer).setUint32(at + 4, 0, true);
    const { sampleRate, channels } = parseWav(head);

    const samples = Math.floor(dataSize / 2);
    const step = Math.max(2, chunkBytes - (chunkBytes & 1));
    let sum = 0;
    for (let done = 0; done < samples * 2; done += step) {
      const bytes = await read(at + 8 + done, Math.min(step, samples * 2 - done));
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        const s = view.getInt16(i, true);
        sum += s * s;
      }
    }
    return { sampleRate, channels, samples, rms: samples ? Math.sqrt(sum / samples) : 0 };
  } finally {
    await file.close();
  }
}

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
    const { sampleRate, channels, samples, rms } = await wavStats(wavPath);
    return {
      format: head[3].trim(),
      sampleRate: Number(head[2]),
      channels: Number(head[1]),
      seconds: samples / channels / sampleRate,
      rms,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
