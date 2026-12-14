// What this browser and device must have to run the site.
import { aacBitrate } from "./audio/bitrate.js";

// No "aac": the site brings its own AAC encoder. The lab calls probeAac itself.
export const FEATURES = ["webgpu", "shader-f16", "jspi", "isolation", "opfs"];

/**
 * @param {Record<string, boolean>} env
 * @returns {{ ok: boolean, missing: string[] }}
 */
export function checkFeatures(env) {
  const missing = FEATURES.filter((name) => env[name] !== true);
  return { ok: missing.length === 0, missing };
}

/**
 * @param {{ userAgent: string, userAgentData?: { mobile?: boolean } }} [nav]
 * @returns {"phone" | "computer"}
 */
export function deviceClass(nav = globalThis.navigator) {
  if (nav.userAgentData?.mobile === true) return "phone";
  return /Android|Mobi/i.test(nav.userAgent) ? "phone" : "computer";
}

/** Browser only; it never rejects. @returns {Promise<Record<string, boolean>>} */
export async function probeFeatures() {
  // A GPU request that fails counts as no WebGPU, so the page shows what is missing.
  const adapter = navigator.gpu ? await navigator.gpu.requestAdapter().catch(() => null) : null;
  return {
    webgpu: !!adapter,
    "shader-f16": !!adapter?.features.has("shader-f16"),
    jspi: typeof WebAssembly.Suspending === "function",
    isolation: self.crossOriginIsolated === true,
    opfs: await hasOpfs(),
  };
}

/**
 * Browser only: encodes one second of silence to AAC, mono.
 * @param {number} sampleRate
 * @returns {Promise<boolean>} true when at least one encoded chunk comes out
 */
export async function probeAac(sampleRate) {
  try {
    const config = { codec: "mp4a.40.2", sampleRate, numberOfChannels: 1, bitrate: aacBitrate(sampleRate) };
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return false;
    let chunks = 0;
    const encoder = new AudioEncoder({ output: () => { chunks++; }, error: () => {} });
    try {
      encoder.configure(config);
      const silence = new AudioData({
        format: "s16", sampleRate, numberOfFrames: sampleRate, numberOfChannels: 1, timestamp: 0,
        data: new Int16Array(sampleRate),
      });
      encoder.encode(silence);
      silence.close();
      await encoder.flush();
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
    return chunks > 0;
  } catch {
    return false;
  }
}

async function hasOpfs() {
  try {
    await navigator.storage.getDirectory();
    return "createWritable" in FileSystemFileHandle.prototype;
  } catch {
    return false;
  }
}
