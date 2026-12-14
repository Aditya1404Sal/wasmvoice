// Fakes for the engine and the audio workers of a conversion job.
import { encodeWav, parseWav } from "../../site/js/audio/wav.js";
import { EngineRunError } from "../../site/js/engine/run-controller.js";

/** The log tail of the fake engine's failure. */
export const FAKE_LOG_TAIL = ["[TIMING] request.line_1.wall_ms 100", "error: device lost"];

/**
 * A fake `runEngine`. Each line gives a WAV of one second at `sampleRate` whose samples hold the line's length,
 * so a test can see which line went where. `calls` records the options of every call.
 * @param {{ sampleRate: number, failAtCall?: number, started?: boolean, onCall?: (options: object, call: number) => void,
 *   wallMs?: (run: number, line: number) => number }} options `failAtCall` and `call` count from 1; `started` is the
 *   failure's EngineRunError.started
 */
export function fakeRunEngine({ sampleRate, failAtCall, started = true, onCall, wallMs = () => 100 }) {
  const calls = [];
  const runEngine = async (options) => {
    calls.push(options);
    onCall?.(options, calls.length);
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (calls.length === failAtCall) throw new EngineRunError("device lost", 1, [...FAKE_LOG_TAIL], started);
    const times = options.lines.map((line, index) => {
      const pcm = new Int16Array(sampleRate).fill(line.length);
      const ms = wallMs(calls.length - 1, index);
      options.onLine({ index, wav: encodeWav({ sampleRate, channels: 1, pcm }), wallMs: ms });
      return ms;
    });
    return { wallMs: times, initMs: 1, mountMs: 1 };
  };
  runEngine.calls = calls;
  return runEngine;
}

/**
 * A fake `encodeM4a` that acts like the encoder worker: a small M4A, the PCM's WAV when `wav` is asked, and the
 * PCM buffer moved away (the caller's copy is empty afterwards). `calls` records each input without the PCM.
 */
export function fakeEncodeM4a() {
  const calls = [];
  const encodeM4a = async ({ sampleRate, pcm, title, wav }) => {
    calls.push({ sampleRate, samples: pcm.length, title, wav });
    const answer = { m4a: new Uint8Array([1, 2, 3]), seconds: pcm.length / sampleRate };
    if (wav) answer.wav = encodeWav({ sampleRate, channels: 1, pcm });
    structuredClone(pcm.buffer, { transfer: [pcm.buffer] });
    return answer;
  };
  encodeM4a.calls = calls;
  return encodeM4a;
}

const utf8 = new TextEncoder();

/**
 * Fakes for `openSegmentEncoder` and `joinSegments`. A segment's bytes are the JSON of its pushes
 * (`["wav:<first sample>", "silence:<n>", ...]`); a join's M4A is the JSON of the decoded segments, and its
 * seconds are the number of WAV pushes. `log` records "open", "finish" and "close"; `joins` the join inputs.
 */
export function fakeAudio() {
  const log = [];
  const joins = [];
  return {
    log,
    joins,
    openSegmentEncoder({ sampleRate }) {
      log.push("open");
      const pushes = [];
      return {
        pushWav(wav) {
          const parsed = parseWav(wav);
          if (parsed.sampleRate !== sampleRate) throw new RangeError(`the audio is ${parsed.sampleRate} Hz, not ${sampleRate} Hz`);
          pushes.push(`wav:${parsed.pcm[0]}`);
          // The real encoder client transfers the buffer to its worker: the caller's view is empty afterwards.
          structuredClone(wav, { transfer: [wav.buffer] });
        },
        pushSilence(samples) {
          pushes.push(`silence:${samples}`);
        },
        async finish() {
          log.push("finish");
          return utf8.encode(JSON.stringify(pushes));
        },
        close() {
          log.push("close");
        },
      };
    },
    async joinSegments({ segments, sampleRate, title }) {
      const decoded = await Promise.all(segments.map(async (blob) => JSON.parse(await blob.text())));
      joins.push({ sampleRate, title, segments: decoded });
      const seconds = decoded.flat().filter((push) => push.startsWith("wav:")).length;
      return { m4a: utf8.encode(JSON.stringify(decoded)), seconds };
    },
  };
}
