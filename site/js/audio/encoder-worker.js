// Module worker: one message in { sampleRate, pcm, title }, one message out { m4a, seconds } or { error }.
import { pcmToM4a } from "./m4a-encode.js";

self.onmessage = async ({ data }) => {
  try {
    const { m4a, seconds } = await pcmToM4a(data);
    self.postMessage({ m4a, seconds }, [m4a.buffer]);
  } catch (e) {
    self.postMessage({ error: e?.message || String(e) });
  }
};
