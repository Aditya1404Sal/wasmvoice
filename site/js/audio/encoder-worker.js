// Module worker, one task for each worker. Every message has a type; any error is answered with { error }.
//   { type: "m4a", sampleRate, pcm, title, bitrate?, wav? }     -> { m4a, seconds, wav? } (wav: true adds the PCM's WAV)
//   { type: "segment", sampleRate }, then { type: "wav", wav } and { type: "silence", samples } in any number,
//   then { type: "finish" }                                     -> { segment }
//   { type: "join", segments: Blob[], sampleRate, title }       -> { m4a, seconds }
//   { type: "m4b", chapters: { title, file: Blob }[], title, author, cover: { type, blob } | null }
//                                                               -> { head, tail, ranges: { start, end }[] }
import { pcmToM4a } from "./m4a-encode.js";
import { m4bParts } from "./m4b.js";
import { createSegmentEncoder } from "./segment-encode.js";
import { joinSegmentBytes } from "./segment.js";
import { encodeWav } from "./wav.js";
import { messageOf } from "../engine/run-controller.js";

let segmentEncoder = null;
// Messages are handled one after the other, so a wav sent right after "segment" finds the encoder.
let queue = Promise.resolve();

async function handle(data) {
  switch (data.type) {
    case "m4a": {
      const { m4a, seconds } = await pcmToM4a(data);
      if (!data.wav) {
        self.postMessage({ m4a, seconds }, [m4a.buffer]);
        break;
      }
      const wav = encodeWav({ sampleRate: data.sampleRate, channels: 1, pcm: data.pcm });
      self.postMessage({ m4a, seconds, wav }, [m4a.buffer, wav.buffer]);
      break;
    }
    case "segment":
      segmentEncoder = await createSegmentEncoder({ sampleRate: data.sampleRate });
      break;
    case "wav":
      segmentEncoder.pushWav(data.wav);
      break;
    case "silence":
      segmentEncoder.pushSilence(data.samples);
      break;
    case "finish": {
      const segment = segmentEncoder.finish();
      segmentEncoder = null;
      self.postMessage({ segment }, [segment.buffer]);
      break;
    }
    case "join": {
      const segments = await Promise.all(data.segments.map(async (blob) => new Uint8Array(await blob.arrayBuffer())));
      const { m4a, seconds } = joinSegmentBytes(segments, { sampleRate: data.sampleRate, title: data.title });
      self.postMessage({ m4a, seconds }, [m4a.buffer]);
      break;
    }
    case "m4b": {
      // Only the chapter heads are read here; the page joins the frames from the chapter files.
      const { head, tail, ranges } = await m4bParts(data);
      self.postMessage({ head, tail, ranges }, [head.buffer, tail.buffer]);
      break;
    }
    default:
      throw new Error(`unknown message type ${data.type}`);
  }
}

self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((e) => {
    segmentEncoder?.close();
    segmentEncoder = null;
    self.postMessage({ error: messageOf(e) });
  });
};
