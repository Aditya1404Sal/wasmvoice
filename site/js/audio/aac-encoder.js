// AAC-LC mono encoder: FFmpeg's native AAC encoder in wasm (site/codec/aac, LGPL-2.1-or-later).

/** @typedef {{ data: Uint8Array, duration: number }} AacFrame raw AAC frame (no ADTS header), duration in samples */
/**
 * @typedef {object} AacEncoder
 * @property {Uint8Array} audioSpecificConfig
 * @property {number} priming samples at the start of the decoded output that are encoder delay, for the M4A edit list
 * @property {(pcm: Int16Array) => AacFrame[]} encode
 * @property {() => AacFrame[]} flush
 * @property {() => void} close
 */

const FRAME_SAMPLES = 1024;
const PACKET = 1;
const END = 2;

/**
 * `encode` takes any number of 16-bit samples and keeps the rest below one frame for the next call.
 * `flush` encodes that rest and returns the encoder's delayed frames.
 * @param {{ sampleRate: number, bitrate: number, loadModule?: () => Promise<{ default: () => Promise<any> }> }} options
 * @returns {Promise<AacEncoder>}
 */
export async function createAacEncoder({ sampleRate, bitrate, loadModule = () => import("/codec/aac/aac.js") }) {
  const { default: createAacModule } = await loadModule();
  const m = await createAacModule();
  let handle = m._aac_open(sampleRate, bitrate);
  if (!handle) throw new Error(`the AAC encoder does not take ${sampleRate} Hz at ${bitrate} bit/s`);
  const config = m._aac_extradata(handle);
  const audioSpecificConfig = m.HEAPU8.slice(config, config + m._aac_extradata_size(handle));
  const input = m._malloc(FRAME_SAMPLES * 2);
  if (!input) {
    m._aac_close(handle);
    throw new Error("the AAC encoder could not get memory for its input");
  }
  let held = 0; // samples waiting in `input`

  const check = (ret, what) => {
    if (ret < 0) throw new Error(`AAC ${what} failed (${ret})`);
  };
  // After close the handle is 0 and `input` is freed: nothing may write there.
  const checkOpen = () => {
    if (!handle) throw new Error("the encoder is closed");
  };

  /** Moves the ready packets to `out`; returns 0 when the encoder needs input, END after the last packet. */
  const receive = (out) => {
    for (;;) {
      const ret = m._aac_receive(handle);
      if (ret !== PACKET) {
        check(ret, "encoding");
        return ret;
      }
      const at = m._aac_packet_data(handle);
      out.push({ data: m.HEAPU8.slice(at, at + m._aac_packet_size(handle)), duration: m._aac_packet_duration(handle) });
    }
  };

  const send = (count, out) => {
    check(m._aac_encode(handle, input, count), "encoding");
    receive(out);
  };

  return {
    audioSpecificConfig,
    priming: 1024, // FFmpeg's AAC encoder always sets initial_padding to 1024
    encode(pcm) {
      checkOpen();
      const out = [];
      for (let at = 0; at < pcm.length; ) {
        const n = Math.min(FRAME_SAMPLES - held, pcm.length - at);
        m.HEAP16.set(pcm.subarray(at, at + n), input / 2 + held);
        held += n;
        at += n;
        if (held === FRAME_SAMPLES) {
          send(FRAME_SAMPLES, out);
          held = 0;
        }
      }
      return out;
    },
    flush() {
      checkOpen();
      const out = [];
      if (held > 0) send(held, out);
      held = 0;
      check(m._aac_flush(handle), "flush");
      if (receive(out) !== END) throw new Error("the AAC encoder did not finish its stream");
      return out;
    },
    close() {
      if (!handle) return;
      m._aac_close(handle);
      m._free(input);
      handle = 0;
    },
  };
}
